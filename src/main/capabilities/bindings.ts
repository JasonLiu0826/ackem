import { randomUUID } from 'node:crypto'
import type { EngineSnapshot, ExtensionEvent, DispatchCatalogEntry } from '../extensions/protocols'
import type { PluginInstance } from '../extensions/plugins/types'
import type { SkillHandler, SkillInvocation, SkillResult } from '../extensions/skills/types'
import type { RuntimeContext } from '../context/types'
import type { CapabilityDescriptor, CapabilitySchedule } from '../../shared/capabilities'
import { getCapabilityRegistry } from './runtime'
import type { CapabilityRegistry } from './registry'
import type { CapabilityExecutor } from './invoker/types'
import { getLastTriggeredAt, isRejectedInSession } from '../extensions/dispatch/dispatchSession'
import { mergeInvocationLists } from '../channel/invocationHarvest'

interface Host {
  snapshot(): EngineSnapshot | null
  context(snapshot: EngineSnapshot): RuntimeContext
  emit(event: ExtensionEvent): void
  executed(invocation: SkillInvocation, handler: SkillHandler): void
  phrases(id: string): string[] | undefined
}

/** Only executable objects live here. Persisted installation records alone never create a binding. */
export class CapabilityBindings {
  readonly skills = new Map<string, SkillHandler>()
  readonly plugins = new Map<string, PluginInstance>()

  constructor(private readonly host: Host) {}

  /** Normalize installation-time declarations once, before publishing the card. */
  declareSchedules(descriptor: CapabilityDescriptor): CapabilityDescriptor {
    const { legacyId, legacyIds = [] } = descriptor.runtime ?? {}
    const schedules: CapabilitySchedule[] = []
    for (const operation of new Set([legacyId, ...legacyIds])) {
      if (!operation) continue
      const manifest = this.skills.get(operation)?.manifest ?? this.plugins.get(operation)?.manifest
      const time = manifest?.dispatch?.mode === 'autonomous' ? manifest.dispatch.time : undefined
      const schedule = time?.schedule
      if (!schedule || schedule.ruleType === 'cron') continue
      schedules.push({ operation, ruleType: schedule.ruleType, rule: schedule.rule, active_hours: time?.active_hours })
    }
    return { ...descriptor, triggers: { ...descriptor.triggers, schedules } }
  }

  scheduled(registry: CapabilityRegistry): DispatchCatalogEntry[] {
    const entries = new Map(this.catalog(registry).map(entry => [entry.id, entry]))
    const result: DispatchCatalogEntry[] = []
    for (const { descriptor, state } of registry.list()) {
      if (state.status !== 'active') continue
      for (const schedule of descriptor.triggers.schedules ?? []) {
        const entry = entries.get(schedule.operation)
        if (entry?.status !== 'active' || entry.dispatch.mode !== 'autonomous') continue
        if (registry.resolve(entry.id)?.descriptor.id !== descriptor.id) continue
        const { active_hours, rule, ruleType } = schedule
        result.push({ ...entry, dispatch: { ...entry.dispatch, time: {
          ...entry.dispatch.time, active_hours, schedule: { rule, ruleType }
        } } })
      }
    }
    return result
  }

  currentCatalog(sessionId?: string): DispatchCatalogEntry[] {
    const registry = getCapabilityRegistry()
    return registry ? this.catalog(registry, sessionId) : []
  }

  catalog(registry: CapabilityRegistry, sessionId?: string): DispatchCatalogEntry[] {
    const entries: DispatchCatalogEntry[] = []
    for (const { descriptor, state } of registry.list()) {
      const { legacyId, legacyIds = [] } = descriptor.runtime ?? {}
      for (const id of new Set([legacyId, ...legacyIds])) {
        if (!id || registry.get(id)?.descriptor.id !== descriptor.id) continue
        const skill = this.skills.get(id)
        const plugin = this.plugins.get(id)
        const manifest = skill?.manifest ?? plugin?.manifest
        if (!manifest?.dispatch || (skill && plugin)) continue
        const dispatch = manifest.dispatch
        const primary = id === legacyId
        const invocation = mergeInvocationLists(dispatch.invocation, plugin && this.host.phrases(id))
        const available = state.status === 'active' && (!plugin || plugin.status === 'active')
          && descriptor.permissions.every(p => state.grantedPermissions.includes(p))
        entries.push({
          id, category: skill ? 'skill' : 'plugin',
          name: primary ? descriptor.name : manifest.name,
          status: available ? 'active' : 'disabled',
          dispatch: {
            ...dispatch,
            keywords: [...new Set([...(dispatch.keywords ?? []), ...(primary ? descriptor.triggers.keywords ?? [] : [])])],
            slash: [...new Set([...(dispatch.slash ?? []), ...(primary ? descriptor.triggers.explicit ?? [] : [])])],
            invocation: mergeInvocationLists(invocation, primary ? descriptor.triggers.patterns : undefined)
          },
          ...(sessionId ? {
            lastTriggeredAt: getLastTriggeredAt(sessionId, id),
            rejectedInSession: isRejectedInSession(sessionId, id)
          } : {})
        })
      }
    }
    return entries
  }

  executor(id: string, hook: boolean, registry: CapabilityRegistry): CapabilityExecutor {
    return async ({ request, view }) => {
      const snapshot = request.snapshot ?? this.host.snapshot()
      if (!snapshot || snapshot.sessionId !== request.sessionId) throw new Error('缺少本会话上下文')
      if (registry.resolve(id)?.descriptor.id !== view.descriptor.id) throw new Error('能力绑定已失效')
      if (hook) {
        const plugin = this.plugins.get(id)
        if (plugin?.status !== 'active' || !plugin.hooks.beforeUserMessage) throw new Error('插件 hook 不可用')
        const result = await plugin.hooks.beforeUserMessage(request.userMessage ?? '', snapshot)
        return { output: result.contextInjections?.filter(Boolean).join('\n\n') }
      }
      const result = await this.runSkill({
        skillId: id, invocationId: randomUUID(), snapshot,
        trigger: request.trigger.type === 'tool_call' ? 'llm_function_call' : 'keyword',
        triggerDetail: view.descriptor.invocation.toolName ?? request.trigger.detail,
        userMessage: request.userMessage,
        args: request.input as Record<string, unknown>
      }, registry)
      if (!result.ok) throw new Error(result.error ?? '能力执行失败')
      return { output: result.output, data: result.data }
    }
  }

  /** Called inside the Invoker, including scheduled and secondary operations. */
  async runSkill(invocation: SkillInvocation, registry: CapabilityRegistry): Promise<SkillResult> {
    const handler = this.skills.get(invocation.skillId)
    if (!handler || !registry.resolve(invocation.skillId)) throw new Error('能力未绑定或未启用')
    if (handler.manifest.conflicts?.some(id => registry.resolve(id))) throw new Error('存在冲突能力')
    const full = { ...invocation, runtime: invocation.runtime ?? this.host.context(invocation.snapshot) }
    const result = await handler.execute(full)
    if (result.ok) this.host.executed(full, handler)
    for (const event of result.events) this.host.emit(event)
    return result
  }

  async engineUpdate(id: string, snapshot: EngineSnapshot) {
    const instance = this.plugins.get(id)
    if (instance?.status !== 'active' || !instance.grantedPermissions.includes('engine_read')) return null
    if (!instance.hooks.onEngineUpdate) return null
    try {
      return await instance.hooks.onEngineUpdate(snapshot)
    } catch (error) {
      instance.status = 'error'
      instance.lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
  }
}
