import { createLogger } from '../../logger'
import type { EngineSnapshot } from '../protocols'
import type { DispatchCatalogEntry } from '../protocols'
import type { ExtensionsCoordinator } from '../coordinator'
import { recordDispatchTrigger } from './dispatchSession'
import { recordProactiveMessage } from '../policy/attentionBudget'
import { recordLegacyFallback } from '../../capabilities/legacyFallback'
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
  if (!gate.allowed && gate.reason !== 'capability_unmapped') return false

  try {
    const invoker = getCapabilityInvoker()
    const registry = getCapabilityRegistry()
    const lookup = registry?.lookup(entry.id)
    let ok = false
    if (lookup?.kind === 'found') {
      if (!invoker) return false
      const turnId = `plugin-tick:${entry.id}:${now}`
      try {
        const result = await invoker.invokeLegacy({
          extensionId: entry.id,
          turnId,
          sessionId,
          trigger: { type: 'event', detail: 'plugin-tick' },
          operation: entry.id,
          input: {},
          executor: async () => {
            const ran = await coordinator.bindings.engineUpdate(entry.id, snapshot)
            if (!ran?.ok) throw new Error('plugin hook failed')
            return { output: undefined, data: ran }
          }
        })
        ok = result.ok
      } finally {
        invoker.finishTurn(turnId)
      }
    } else {
      // 未登记/解析冲突：后台 hook 一律零执行，禁止直调旧插件
      recordLegacyFallback({ site: 'plugin-tick', ref: entry.id, reason: 'capability_unmapped' })
      return false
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
