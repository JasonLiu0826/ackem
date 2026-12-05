import { getExtensionsCoordinator } from '../../../runtime'
import { buildEngineSnapshot } from '../../../snapshot'
import { loadSettings } from '../../../../settings'
import { loadState, defaultFullState } from '../../../../engine/state-persistence'
import { defaultPersonalitySlice } from '../../../../personalityPresets'
import { OFFLINE_THOUGHT_MANIFEST } from './manifest'
import { runOfflineThoughtGeneration } from './skill'
import {
  capabilityExecutionGate,
  getCapabilityInvoker,
  getCapabilityRegistry
} from '../../../../capabilities/runtime'

/** 应用退出时：Skill 已启用则走 Registry，否则跳过 */
export async function runOfflineThoughtOnExit(dataRoot: string, sessionId: string): Promise<number> {
  const coordinator = getExtensionsCoordinator()

  const settings = loadSettings()
  const state =
    loadState(dataRoot, sessionId) ?? defaultFullState(defaultPersonalitySlice(settings))
  const snapshot = buildEngineSnapshot(state, settings)

  // 退出任务也是独立事件源：能力未登记/未授权/未就绪一律不执行
  const invoker = getCapabilityInvoker()
  const registry = getCapabilityRegistry()
  if (!coordinator || !invoker || !registry) return 0
  const gate = capabilityExecutionGate(OFFLINE_THOUGHT_MANIFEST.id)
  if (!gate.allowed) return 0
  if (registry.lookup(OFFLINE_THOUGHT_MANIFEST.id).kind !== 'found') return 0

  const turnId = `offline-exit:${Date.now()}`
  try {
    const invoked = await invoker.invokeLegacy({
      extensionId: OFFLINE_THOUGHT_MANIFEST.id,
      turnId,
      sessionId,
      operation: 'app_quit',
      trigger: { type: 'event', detail: 'app_quit' },
      input: {},
      executor: async () => {
        const result = await coordinator.executeSkill({
          invocationId: `offline-exit-${Date.now()}`,
          skillId: OFFLINE_THOUGHT_MANIFEST.id,
          trigger: 'engine_event',
          triggerDetail: 'app_quit',
          snapshot
        })
        if (!result.ok) throw new Error(result.error ?? 'offline thought failed')
        return { output: result.output, data: result }
      }
    })
    if (!invoked.ok) return 0
    const skillResult = invoked.data as { data?: unknown } | undefined
    const count = skillResult?.data
    return typeof count === 'object' && count && 'count' in count
      ? Number((count as { count: number }).count)
      : 0
  } finally {
    invoker.finishTurn(turnId)
  }
}
