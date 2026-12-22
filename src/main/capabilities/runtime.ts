import { randomUUID } from 'node:crypto'
import type { SkillInvocation } from '../extensions/skills/types'
import type { SkillInstance } from '../extensions/skills/types'
import type { PluginInstance } from '../extensions/plugins/types'
import { adaptLegacyExtensions } from './adapters/legacy'
import { materializeLegacyCards } from './registry/materialize'
import { migrateSplitReminderState } from './registry/splitMigration'
import { BUILTIN_CAPABILITY_DESCRIPTORS } from './builtin'
import { LEGACY_COMPAT_CAPABILITY_DESCRIPTORS } from './builtin/legacyCatalog'
import { executeScheduleAction } from './builtin/schedule/handler'
import { executeMemoryAction } from './builtin/memory/handler'
import { executeSearchCapability } from './builtin/search/executor'
import { getModelSearchProbeStore } from './builtin/search/probeStore'
import { resolveActiveChatConnection } from '../models/connections'
import { recallMemoryFacts, rememberMemoryFact } from './adapters/legacyMemory'
import { CapabilityRegistry } from './registry'
import { broadcastToRenderers } from '../rendererBroadcast'
import { CapabilityInvoker } from './invoker'
import { recordLegacyFallback } from './legacyFallback'
import { ARCHIVED_PLUGIN_IDS, ARCHIVED_SKILL_IDS } from '../../shared/archivedExtensions'
import type { CapabilityExecutor } from './invoker/types'
import { appendCapabilityAudit } from './audit'

let currentRegistry: CapabilityRegistry | null = null
let currentInvoker: CapabilityInvoker | null = null
type CapabilityBootStatus = 'booting' | 'ready' | 'failed'
let currentBootStatus: CapabilityBootStatus = 'booting'

let currentBootWarnings: Array<{ id: string; error: string }> = []

export function capabilityBootWarnings(): Array<{ id: string; error: string }> {
  return currentBootWarnings
}
export function capabilityBootStatus(): CapabilityBootStatus {
  return currentBootStatus
}

export function getCapabilityRegistry(): CapabilityRegistry | null {
  return currentRegistry
}

export function setCapabilityRegistry(registry: CapabilityRegistry | null): void {
  currentRegistry = registry
}

export function getCapabilityInvoker(): CapabilityInvoker | null {
  return currentInvoker
}

export function setCapabilityInvoker(invoker: CapabilityInvoker | null): void {
  currentInvoker = invoker
}

/**
 * 后台调度/旧执行路径的能力开关检查：
 * 若某旧能力被统一卡片覆盖（legacyId/legacyIds），以卡片状态为准；
 * 未映射时禁止执行。
 */
/** 后台/旧入口的统一执行门控：状态 + 权限 + 高风险放行。 */
export function capabilityExecutionGate(
  extensionId: string,
  options: { interactive?: boolean } = {}
): { allowed: boolean; reason?: string } {
  const registry = currentRegistry
  // P0：注册表未就绪时 fail-closed，后台/旧入口不得默认放行
  if (!registry) {
    return { allowed: false, reason: currentBootStatus === 'failed' ? 'capability_boot_failed' : 'capability_booting' }
  }
  const result = registry.lookup(extensionId)
  if (result.kind === 'ambiguous') return { allowed: false, reason: 'capability_ambiguous' }
  if (result.kind === 'missing') return { allowed: false, reason: 'capability_unmapped' }
  const view = result.view
  if (view.state.status !== 'active') return { allowed: false, reason: 'capability_inactive' }
  const granted = new Set(view.state.grantedPermissions)
  const missing = view.descriptor.permissions.filter((permission) => !granted.has(permission))
  if (missing.length > 0) return { allowed: false, reason: 'permission_denied' }
  // 交互式入口交给 Invoker 按实际动作决定是否申请单次审批；无人值守入口直接拒绝
  if (!options.interactive && view.descriptor.risk === 'restricted' && !view.state.autoAllow) {
    return { allowed: false, reason: 'approval_required' }
  }
  return { allowed: true }
}

/** 卸载/归档/删除入口调用：立即禁用对应能力卡，旧审批与新调用都失效。 */
export async function disableCapabilityForExtension(
  extensionId: string
): Promise<{ ok: boolean; error?: string }> {
  const registry = currentRegistry
  if (!registry) return { ok: false, error: 'capability_registry_not_ready' }
  const lookup = registry.lookup(extensionId)
  if (lookup.kind !== 'found') return { ok: false, error: 'capability_unmapped' }
  const capabilityId = lookup.view.descriptor.id
  try {
    if (lookup.view.state.status !== 'disabled') {
      const result = await registry.disable(capabilityId)
      if ('error' in result) {
        registry.forceInvalidateInMemory(capabilityId)
        return { ok: false, error: `disable_failed: ${result.error}` }
      }
    }
    const invalidated = await registry.invalidateInstallation(capabilityId)
    if ('error' in invalidated) {
      registry.forceInvalidateInMemory(capabilityId)
      return { ok: false, error: `invalidate_failed: ${invalidated.error}` }
    }
    return { ok: true }
  } catch (error) {
    registry.forceInvalidateInMemory(capabilityId)
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 启动时把 archived 扩展对应的能力卡置为 disabled，避免重启复活。 */
async function disableArchivedCapabilities(registry: CapabilityRegistry): Promise<void> {
  const archived = new Set<string>([...ARCHIVED_SKILL_IDS, ...ARCHIVED_PLUGIN_IDS])
  for (const view of registry.list()) {
    if (view.state.status === 'disabled') continue
    const legacyId = view.descriptor.runtime?.legacyId
    if (archived.has(view.descriptor.id) || (legacyId && archived.has(legacyId))) {
      await registry.disable(view.descriptor.id).catch(() => {})
    }
  }
}
export function isCapabilityExecutionAllowed(extensionId: string): boolean {
  return capabilityExecutionGate(extensionId).allowed
}

/** Publish a new sandbox deployment without interrupting other sessions. */
export function publishUserExtension(dataRoot: string, bindings: import('./bindings').CapabilityBindings,
  skills: SkillInstance[], plugins: PluginInstance[]): boolean {
  const registry = currentRegistry
  const invoker = currentInvoker
  const [view] = adaptLegacyExtensions(skills, plugins)
  const id = view?.descriptor.runtime?.legacyId
  if (!registry || !invoker || !id?.startsWith('u/') || !view || skills.length + plugins.length !== 1) return false
  const migration = materializeLegacyCards(dataRoot, [view])
  if (migration.errors.length || !migration.written) return false
  const attached = registry.attachSource(view.descriptor)
  if (!attached) return false
  const descriptor = attached.descriptor
  if (descriptor.kind !== 'service') {
    invoker.registerExecutor(descriptor.id, bindings.executor(id, descriptor.kind === 'hook', registry))
  }
  return true
}

/**
 * 后台/旧技能执行的统一门控桥：
 * - 先按能力状态 fail-closed
 * - 执行后写审计（旧实现没有 Invoker 时至少可追溯）
 * 后续旧 executor 迁移完成后，这里应替换为 Invoker。
 */
export async function executeScheduledLegacySkill(
  coordinator: { executeSkill: (invocation: SkillInvocation) => Promise<{ ok: boolean; output?: string; error?: string }> },
  invocation: SkillInvocation,
  dataRoot: string
): Promise<{ ok: boolean; output?: string; error?: string }> {
  const registry = currentRegistry
  if (!registry) return { ok: false, error: 'capability_registry_not_ready' }
  const gate = capabilityExecutionGate(invocation.skillId)
  if (!gate.allowed && gate.reason !== 'capability_unmapped') return { ok: false, error: gate.reason }

  const invoker = currentInvoker
  const lookup = registry.lookup(invocation.skillId)
  if (lookup.kind === 'found') {
    if (!invoker) return { ok: false, error: 'capability_invoker_not_ready' }
    const turnId = `event:${invocation.skillId}:${randomUUID()}`
    try {
      const result = await invoker.invokeLegacy({
        extensionId: invocation.skillId,
        turnId,
        sessionId: invocation.trigger === 'engine_event' ? invocation.snapshot.sessionId : '__autonomous__',
        trigger: { type: 'event', detail: invocation.triggerDetail ?? 'scheduler' },
        operation: String(invocation.skillId),
        input: isRecord(invocation.args) ? invocation.args : {},
        executor: async () => {
          const ran = await coordinator.executeSkill(invocation)
          if (!ran.ok) throw new Error(ran.error ?? 'legacy skill failed')
          return { output: ran.output, data: ran }
        }
      })
      return { ok: result.ok, output: result.output, error: result.errorMessage }
    } finally {
      invoker.finishTurn(turnId)
    }
  }

  // 未登记能力的过渡回退：仍写审计，便于后续迁移
  recordLegacyFallback({ site: 'scheduler', ref: String(invocation.skillId ?? 'unknown'), reason: 'capability_unmapped' })
  return { ok: false, error: 'capability_unmapped' }
}

/** 供渠道/旧入口调用的受治理 legacy 执行；未映射或 Invoker 未就绪返回可识别错误，由调用方决定是否过渡回退。 */
export async function invokeMappedLegacy(input: {
  extensionId: string
  turnId: string
  sessionId: string
  trigger: { type: 'explicit' | 'keyword' | 'semantic' | 'tool_call' | 'event'; detail: string }
  userMessage?: string
  operation?: string
  input?: unknown
  executor: CapabilityExecutor
}): Promise<{ ok: boolean; output?: string; error?: string }> {
  if (!currentRegistry || !currentInvoker) {
    return { ok: false, error: 'capability_invoker_not_ready' }
  }
  const gate = capabilityExecutionGate(input.extensionId)
  if (!gate.allowed) return { ok: false, error: gate.reason ?? 'capability_unavailable' }
  const lookup = currentRegistry.lookup(input.extensionId)
  if (lookup.kind !== 'found') return { ok: false, error: 'capability_unmapped' }
  const invoker = currentInvoker
  const result = await invoker.invokeLegacy({
    extensionId: input.extensionId,
    turnId: input.turnId,
    sessionId: input.sessionId,
    trigger: input.trigger,
    operation: input.operation,
    userMessage: input.userMessage,
    input: input.input,
    executor: input.executor
  })
  return { ok: result.ok, output: result.output, error: result.errorMessage }
}

interface BootInput {
  dataRoot: string
  skills: SkillInstance[]
  plugins: PluginInstance[]
  bindings?: import('./bindings').CapabilityBindings
}

export async function bootCapabilityRegistry(input: BootInput): Promise<{ registry: CapabilityRegistry; invoker: CapabilityInvoker }> {
  currentBootStatus = 'booting'
  try {
    return await bootCapabilityRegistryInternal(input)
  } catch (error) {
    currentBootStatus = 'failed'
    setCapabilityRegistry(null)
    setCapabilityInvoker(null)
    throw error
  }
}

async function bootCapabilityRegistryInternal(input: BootInput): Promise<{ registry: CapabilityRegistry; invoker: CapabilityInvoker }> {
  const registry = new CapabilityRegistry(input.dataRoot, undefined, input.bindings?.declareSchedules.bind(input.bindings))
  const builtinDescriptors = [...BUILTIN_CAPABILITY_DESCRIPTORS, ...LEGACY_COMPAT_CAPABILITY_DESCRIPTORS]
  const legacyViews = adaptLegacyExtensions(input.skills, input.plugins)
  const reminderTargets = builtinDescriptors
    .filter((descriptor) => /(?:sedentary|drink-water|late-night)-reminder@/.test(descriptor.id))
    .map((descriptor) => ({ capabilityId: descriptor.id, slug: descriptor.slug, version: descriptor.version }))
  const splitMigration = migrateSplitReminderState(input.dataRoot, reminderTargets, { slug: 'schedule' })
  const materialized = materializeLegacyCards(input.dataRoot, legacyViews, builtinDescriptors)
  currentBootWarnings = [...splitMigration.errors, ...materialized.errors]
  if (currentBootWarnings.length > 0) {
    const detail = currentBootWarnings.map((item) => item.id + ': ' + item.error).join('; ')
    throw new Error('能力迁移失败，已终止本次启动：' + detail)
  }
  // 磁盘卡片是唯一注册来源；旧 views 只用于本次物化，不再进入 Registry 状态
  try {
    await registry.boot([], builtinDescriptors)
  } catch (error) {
    currentBootStatus = 'failed'
    throw error
  }
  // 能力列表/状态变化推送到渲染层，设置·能力页与路由面板共用
  registry.onChange((views) => {
    try {
      broadcastToRenderers('capabilities:changed', views)
    } catch {
      /* 渲染层未就绪时忽略 */
    }
  })

  const invoker = new CapabilityInvoker({
    registry,
    onAudit: (event) => appendCapabilityAudit(input.dataRoot, event)
  })

  for (const view of registry.list()) {
    if (view.descriptor.kind !== 'tool' && view.descriptor.kind !== 'prompt' && view.descriptor.kind !== 'hook') continue
    if (view.descriptor.id === 'builtin/search@1.0.0') {
      const searchExecutor: CapabilityExecutor = async ({ request }) => {
        const result = await executeSearchCapability({
          dataRoot: input.dataRoot,
          args: isRecord(request.input) ? request.input : {},
          userMessage: request.userMessage,
          getConnection: () => resolveActiveChatConnection().catch(() => null),
          store: getModelSearchProbeStore(input.dataRoot),
          signal: request.signal
        })
        if (!result.ok) throw new Error(result.error ?? '搜索失败')
        return { output: result.output, data: result.data, sources: result.sources }
      }
      invoker.registerExecutor(view.descriptor.id, searchExecutor)
      invoker.registerCompatibleExecutor('builtin/search', searchExecutor)
      continue
    }
    if (view.descriptor.id === 'builtin/schedule@1.0.0') {
      // 统一日程服务：与旧 light-schedule skill 共用同一份 storage
      const scheduleExecutor: CapabilityExecutor = async ({ request }) => {
        const result = executeScheduleAction({
          dataRoot: input.dataRoot,
          args: isRecord(request.input) ? request.input : {},
          userMessage: request.userMessage
        })
        if (!result.ok) throw new Error(result.error ?? '日程操作失败')
        return { output: result.output, data: result.data }
      }
      invoker.registerExecutor(view.descriptor.id, scheduleExecutor)
      invoker.registerCompatibleExecutor('builtin/schedule', scheduleExecutor)
      continue
    }
    if (view.descriptor.id === 'builtin/memory@1.0.0') {
      const memoryExecutor: CapabilityExecutor = async ({ request }) => {
        const result = executeMemoryAction(
          {
            remember: (content) => rememberMemoryFact(input.dataRoot, content),
            recall: (query, limit) => recallMemoryFacts(input.dataRoot, query, limit)
          },
          isRecord(request.input) ? request.input : {}
        )
        if (!result.ok) throw new Error(result.error ?? '记忆操作失败')
        return { output: result.output, data: result.data }
      }
      invoker.registerExecutor(view.descriptor.id, memoryExecutor)
      invoker.registerCompatibleExecutor('builtin/memory', memoryExecutor)
      continue
    }
    if (input.bindings) {
      const id = view.descriptor.runtime?.legacyId
      if (id) invoker.registerExecutor(view.descriptor.id, input.bindings.executor(id, view.descriptor.kind === 'hook', registry))
      continue
    }
  }

  await disableArchivedCapabilities(registry)
  setCapabilityRegistry(registry)
  setCapabilityInvoker(invoker)
  currentBootStatus = 'ready'
  return { registry, invoker }
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
