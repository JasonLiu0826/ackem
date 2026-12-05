import { randomUUID } from 'node:crypto'
import type { EngineSnapshot, ExtensionEvent } from '../protocols'
import type { ExtensionsCoordinator } from '../coordinator'
import type { SkillResult } from '../skills/types'
import { recordDispatchTrigger } from './dispatchSession'
import { publishExtensionTriggeredById } from '../../extensionTriggerBus'
import { notifyExtensionInvoke } from '../extensionInvokeToast'
import { getCapabilityInvoker, getCapabilityRegistry, isCapabilityExecutionAllowed } from '../../capabilities/runtime'
import { recordLegacyFallback } from '../../capabilities/legacyFallback'

function resolveSkillContextInjection(result: SkillResult): string | undefined {
  const fromEvent = result.events.find(
    (e) => e.injectToContext && e.contextInjection?.trim()
  )?.contextInjection?.trim()
  if (fromEvent) return fromEvent
  if (result.injectToContext && result.output?.trim()) return result.output.trim()
  return undefined
}

export type DispatchExecutionResult = {
  contextInjection?: string
  ok?: boolean
  errorCode?: string
  emotionHint?: {
    affDelta?: number
    secDelta?: number
    aroDelta?: number
    domDelta?: number
  }
  events: ExtensionEvent[]
}

/** 运行面：catalog 非 active 时当作不存在（EXTENSION_AVAILABILITY_POLICY §5） */
export function isDispatchExtensionActive(
  coordinator: ExtensionsCoordinator,
  extensionId: string
): boolean {
  const entry = coordinator.getDispatchCatalog().find((e) => e.id === extensionId)
  return entry?.status === 'active'
}

/** 调度确认后执行扩展（Skill 或 Plugin beforeUserMessage） */
export async function executeDispatchedExtension(
  coordinator: ExtensionsCoordinator,
  extensionId: string,
  userMessage: string,
  sessionId: string,
  snapshot: EngineSnapshot,
  args?: Record<string, unknown>,
  turnId?: string
): Promise<DispatchExecutionResult> {
  if (!isDispatchExtensionActive(coordinator, extensionId)) {
    return { events: [], ok: false, errorCode: 'extension_inactive' }
  }

  recordDispatchTrigger(sessionId, extensionId)

  // P0-A：统一按“任意状态”解析；卡片存在但非 active 必须拒绝，禁止回退旧执行
  const capabilityRegistry = getCapabilityRegistry()
  const capabilityInvoker = getCapabilityInvoker()
  if (capabilityRegistry) {
    const resolution = capabilityRegistry.resolveForExecution(extensionId)
    if (resolution.kind === 'ambiguous') {
      return { events: [], ok: false, errorCode: 'capability_ambiguous' }
    }
    if (resolution.kind === 'inactive') {
      return { events: [], ok: false, errorCode: 'capability_unavailable' }
    }
    if (resolution.kind === 'active') {
      const kind = resolution.view.descriptor.kind
      const canInvoke = kind === 'tool' || kind === 'prompt' || kind === 'hook'
      // 多个旧实现合并到同一卡片（legacyIds）时，执行仍交给旧实现，但状态已由卡片门控
      if (canInvoke && resolution.via !== 'legacy-secondary') {
        if (!capabilityInvoker) {
          return { events: [], ok: false, errorCode: 'capability_unavailable' }
        }
        const effectiveTurnId = turnId ?? `dispatch:${sessionId}:${extensionId}:${randomUUID()}`
        const ownsTurn = !turnId
        capabilityInvoker.beginTurn(effectiveTurnId)
        try {
          const result = await capabilityInvoker.invoke({
            capabilityId: resolution.view.descriptor.id,
            input: args ?? {},
            trigger: { type: 'event', detail: 'dispatch:auto_invoke' },
            turnId: effectiveTurnId,
            sessionId,
            userMessage
          })
          if (!result.ok) {
            return { events: [], ok: false, errorCode: result.errorCode ?? 'capability_failed' }
          }
          notifyExtensionInvoke(extensionId, resolution.view.descriptor.name)
          return {
            events: [],
            ok: true,
            contextInjection: result.output?.trim() || undefined
          }
        } finally {
          if (ownsTurn) capabilityInvoker.finishTurn(effectiveTurnId)
        }
      }
    if (resolution.kind === 'active' && resolution.via === 'legacy-secondary') {
      // Legacy alias: execute through Invoker
      if (capabilityInvoker) {
        const effectiveTurnId = turnId ?? `dispatch:${sessionId}:${extensionId}:${randomUUID()}`
        const ownsTurn = !turnId
        capabilityInvoker.beginTurn(effectiveTurnId)
        try {
          const invoked = await capabilityInvoker.invokeLegacy({
            extensionId, turnId: effectiveTurnId, sessionId, userMessage,
            operation: extensionId,
            trigger: { type: 'event', detail: 'dispatch:auto_invoke' },
            input: args ?? {},
            executor: async () => {
              const ran = await coordinator.skills.execute({
                invocationId: randomUUID(), skillId: extensionId, trigger: 'keyword',
                triggerDetail: 'dispatch:auto_invoke', userMessage, snapshot, args
              })
              if (!ran.ok) throw new Error(ran.error ?? 'legacy skill failed')
              return { output: ran.output, data: ran }
            }
          })
          if (!invoked.ok) return { events: [], ok: false, errorCode: invoked.errorCode ?? 'capability_failed' }
          const legacyResult = (invoked.data ?? undefined) as
            | { events?: DispatchExecutionResult['events']; injectToContext?: boolean; contextInjection?: string }
            | undefined
          notifyExtensionInvoke(extensionId, resolution.view.descriptor.name)
          return {
            events: legacyResult?.events ?? [],
            ok: true,
            contextInjection: legacyResult ? resolveSkillContextInjection(legacyResult as never) : invoked.output?.trim() || undefined
          }
        } finally {
          if (ownsTurn) capabilityInvoker.finishTurn(effectiveTurnId)
        }
      }
      // 有卡片但 Invoker 未就绪：拒绝，禁止回退旧 handler
      return { events: [], ok: false, errorCode: 'capability_unavailable' }
    }
      }
    }

  if (capabilityRegistry) {
    recordLegacyFallback({ site: 'dispatch', ref: extensionId, reason: 'capability_unmapped' })
    return { events: [], ok: false, errorCode: 'capability_unavailable' }
  }
  const skillHandler = coordinator.getSkillHandler(extensionId)
  if (skillHandler) {
    const result = await coordinator.skills.execute({
      invocationId: randomUUID(),
      skillId: extensionId,
      trigger: 'keyword',
      triggerDetail: 'dispatch:auto_invoke',
      userMessage,
      snapshot,
      args
    })
    const events = result.events ?? []
    const contextInjection = resolveSkillContextInjection(result)
    if (result.ok) {
      const entry = coordinator.getDispatchCatalog().find((e) => e.id === extensionId)
      notifyExtensionInvoke(extensionId, entry?.name ?? extensionId)
    }
    if (contextInjection) {
      return { contextInjection, events, ok: result.ok, errorCode: result.ok ? undefined : 'plugin_failed' }
    }
    return { events, ok: result.ok, errorCode: result.ok ? undefined : 'plugin_failed' }
  }

  const pluginHooks = coordinator.plugins.get(extensionId)?.hooks
  if (pluginHooks?.beforeUserMessage) {
    try {
      const hook = await pluginHooks.beforeUserMessage(userMessage, snapshot)
      const injections = hook.contextInjections?.filter(Boolean) ?? []
      publishExtensionTriggeredById(extensionId)
      const entry = coordinator.getDispatchCatalog().find((e) => e.id === extensionId)
      notifyExtensionInvoke(extensionId, entry?.name ?? extensionId)
      return {
        contextInjection: injections.length > 0 ? injections.join('\n\n') : undefined,
        events: [],
        errorCode: 'unverified_plugin_result'
      }
    } catch (err) {
      const uplugin = coordinator.openforu.getUplugin(extensionId)
      const fallback = uplugin?.meta?.injectTemplate?.trim()
      if (fallback) {
        return { contextInjection: fallback, events: [], errorCode: 'unverified_plugin_result' }
      }
      throw err
    }
  }

  const upluginOnly = coordinator.openforu.getUplugin(extensionId)
  const metaInject = upluginOnly?.meta?.injectTemplate?.trim()
  if (metaInject) {
    publishExtensionTriggeredById(extensionId)
    return { contextInjection: metaInject, events: [], errorCode: 'unverified_plugin_result' }
  }

  return { events: [], ok: false, errorCode: 'plugin_not_executed' }
}

/** llm_function_call 类扩展不在此执行，由 LLM tools 承接 */
export function shouldExecuteImmediately(
  coordinator: ExtensionsCoordinator,
  extensionId: string
): boolean {
  if (!isDispatchExtensionActive(coordinator, extensionId)) return false
  const entry = coordinator.getDispatchCatalog().find((e) => e.id === extensionId)
  if (!entry) return false
  if (entry.dispatch.subtype === 'llm_function_call') return false
  if (coordinator.getSkillHandler(extensionId)) return true
  const plugin = coordinator.plugins.get(extensionId)
  return Boolean(plugin?.hooks?.beforeUserMessage && plugin.status === 'active')
}
