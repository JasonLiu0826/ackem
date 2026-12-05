import { createLogger } from '../../logger'
import type { EngineSnapshot } from '../protocols'
import type { DispatchCatalogEntry } from '../protocols'
import type { ExtensionsCoordinator } from '../coordinator'
import { recordDispatchTrigger } from './dispatchSession'
import { recordProactiveMessage } from '../policy/attentionBudget'
import {
  capabilityExecutionGate,
  getCapabilityInvoker,
  getCapabilityRegistry
} from '../../capabilities/runtime'

const log = createLogger('dispatch-scheduler')

export async function tickAutonomousPluginEntry(
  coordinator: ExtensionsCoordinator,
  sessionId: string,
  entry: DispatchCatalogEntry,
  snapshot: EngineSnapshot,
  dataRoot: string,
  now: number,
  policyReason: string
): Promise<boolean> {
  if (entry.category !== 'plugin') return false
  const gate = capabilityExecutionGate(entry.id)
  if (!gate.allowed) return false

  try {
    const invoker = getCapabilityInvoker()
    const registry = getCapabilityRegistry()
    const lookup = registry?.lookup(entry.id)
    let ok = false
    if (lookup?.kind === 'found') {
      if (!invoker) return false
      const result = await invoker.invokeLegacy({
        extensionId: entry.id,
        turnId: `plugin-tick:${entry.id}:${now}`,
        sessionId,
        trigger: { type: 'event', detail: 'plugin-tick' },
        input: {},
        executor: async () => {
          const ran = await coordinator.plugins.invokeOnEngineUpdate(entry.id, snapshot)
          if (!ran?.ok) throw new Error('plugin hook failed')
          return { output: undefined, data: ran }
        }
      })
      ok = result.ok
    } else {
      const result = await coordinator.plugins.invokeOnEngineUpdate(entry.id, snapshot)
      ok = Boolean(result?.ok)
    }
    if (!ok) return false

    recordDispatchTrigger(sessionId, entry.id)
    recordProactiveMessage(dataRoot, now)
    log.info('autonomous plugin tick', {
      extensionId: entry.id,
      policyReason
    })
    return true
  } catch (err) {
    log.warn('autonomous plugin tick failed', { extensionId: entry.id, err })
    return false
  }
}
