import {
  CAPABILITY_SCHEMA_VERSION,
  buildCapabilityId,
  parseCapabilityId,
  type CapabilityDescriptor,
  type CapabilityDomain,
  type CapabilityKind,
  type CapabilityPermission,
  type CapabilityState,
  type CapabilityStatus,
  type CapabilityView
} from '../../../shared/capabilities'
import type { SkillInstance } from '../../extensions/skills/types'
import type { PluginInstance } from '../../extensions/plugins/types'

/**
 * 安装记录 → 统一能力卡片的适配层。
 *
 * 过渡期规则：
 * - 只读旧注册表，不改变旧行为
 * - 能力 id 沿用旧 manifest id（本就需要形如 ackem/<slug>@<version>）
 * - 状态与权限尽量映射；无法映射的权限丢弃，避免越权
 */

const DOMAIN_BY_SLUG: Record<string, CapabilityDomain> = {
  'web-search': 'info',
  search: 'info',
  'knowledge-presentation': 'info',
  'weather-sense': 'info',
  'markdown-table': 'creation',
  'plan-document': 'creation',
  'fun-profile': 'creation',
  'dream-generator': 'creation',
  'light-schedule': 'schedule',
  'sedentary-reminder': 'health',
  'drink-water-reminder': 'health',
  'late-night-reminder': 'health',
  'focus-mode-sync': 'health',
  'mood-diary-detail': 'memory',
  'diary-auto': 'memory',
  'birthday-detect': 'memory',
  'ambient-recall': 'memory',
  'procedural-memory': 'memory',
  'offline-thought': 'system',
  'growth-unlock': 'system',
  'media-co-watch': 'communication',
  'emergency-companion': 'system',
  'file-ops': 'action',
  'voice-pipeline': 'action',
  'desktop-companion': 'system',
  'theme-toggle': 'system',
  'foreground-detect': 'system'
}

const VALID_PERMISSIONS = new Set<CapabilityPermission>([
  'readonly',
  'network_outbound',
  'data_write',
  'engine_read',
  'engine_inject',
  'system_notification'
])

/**
 * P2 工具白名单：只有这些旧技能继续暴露给模型（其余走路由/按需）。
 * 控制常驻工具 schema 预算（≤6，含核心 append_memory/read_file/extract_facts）。
 */
const MODEL_TOOL_SKILL_IDS = new Set<string>([
  'ackem/web-search@1.0.0',
  'ackem/weather-sense@0.0.1',
  'ackem/light-schedule@0.0.1'
])

/** P3 快速通道：旧技能显式命令，命中即跳过路由分类模型。 */
const EXPLICIT_COMMANDS_BY_LEGACY_ID: Record<string, string[]> = {
  'ackem/web-search@1.0.0': ['/search', '/搜索'],
  'ackem/weather-sense@0.0.1': ['/weather', '/天气'],
  'ackem/light-schedule@0.0.1': ['/schedule', '/日程'],
  'ackem/plan-document@1.0.0': ['/plan', '/计划']
}

function domainFor(id: string, name: string): CapabilityDomain {
  const parsed = parseCapabilityId(id)
  const slug = parsed?.slug ?? id.replace(/^.*\//, '').replace(/@.*$/, '')
  if (DOMAIN_BY_SLUG[slug]) return DOMAIN_BY_SLUG[slug]
  if (/搜索|天气|信息|知识|资料/.test(name)) return 'info'
  if (/提醒|日程|时间/.test(name)) return 'schedule'
  if (/日记|记忆|回忆|生日/.test(name)) return 'memory'
  if (/文件|命令|语音|操作/.test(name)) return 'action'
  if (/写|表格|计划|梦|档案|创作/.test(name)) return 'creation'
  if (/健康|久坐|喝水|专注/.test(name)) return 'health'
  if (/消息|沟通|共看/.test(name)) return 'communication'
  return 'system'
}

function slugOf(id: string): string {
  const parsed = parseCapabilityId(id)
  return parsed?.slug ?? id.replace(/^.*\//, '').replace(/@.*$/, '')
}

function versionOf(id: string, fallback: string): string {
  const parsed = parseCapabilityId(id)
  return parsed?.version ?? fallback
}

function sourceOf(id: string): 'builtin' | 'work' | 'community' {
  const parsed = parseCapabilityId(id)
  if (parsed?.source === 'work') return 'work'
  if (parsed?.source === 'community') return 'community'
  return 'builtin'
}

function safeId(id: string, version: string): string {
  if (parseCapabilityId(id)) return id
  const source = id.startsWith('u/') ? 'work' : id.startsWith('community/') ? 'community' : 'builtin'
  return buildCapabilityId(source, slugOf(id), version)
}

function mapPermissions(raw: readonly string[]): CapabilityPermission[] {
  const mapped = raw.filter((permission): permission is CapabilityPermission =>
    VALID_PERMISSIONS.has(permission as CapabilityPermission)
  )
  return mapped.length > 0 ? Array.from(new Set(mapped)) : ['readonly']
}

function mapSkillStatus(status: SkillInstance['status']): CapabilityStatus {
  switch (status) {
    case 'active':
      return 'active'
    case 'disabled':
      return 'disabled'
    case 'error':
      return 'error'
    case 'planned':
    case 'installed':
    default:
      return 'pending'
  }
}

function mapPluginStatus(status: PluginInstance['status']): CapabilityStatus {
  switch (status) {
    case 'active':
      return 'active'
    case 'disabled':
      return 'disabled'
    case 'deprecated':
      return 'deprecated'
    case 'error':
      return 'error'
    case 'planned':
    case 'installed':
    default:
      return 'pending'
  }
}

function activationFor(status: CapabilityStatus): CapabilityDescriptor['activation'] {
  if (status === 'active') return 'active'
  if (status === 'disabled') return 'suspended'
  return 'on_demand'
}

function makeState(
  slug: string,
  status: CapabilityStatus,
  version: string,
  installedAt: string,
  grantedPermissions: CapabilityPermission[],
  extras: { lastUsedAt?: string; useCount?: number; lastError?: string; world?: string } = {}
): CapabilityState {
  return {
    slug,
    status,
    activeVersion: version,
    versions: [version],
    grantedPermissions,
    autoAllow: false,
    lastUsedAt: extras.lastUsedAt,
    useCount: extras.useCount ?? 0,
    installedAt,
    lastError: extras.lastError,
    history: [{ version, activatedAt: installedAt }]
  }
}

export function adaptLegacySkill(instance: SkillInstance): CapabilityView {
  const manifest = instance.manifest
  const version = versionOf(manifest.id, manifest.version)
  const id = safeId(manifest.id, version)
  const slug = slugOf(id)
  const status = mapSkillStatus(instance.status)
  const permissions = mapPermissions(manifest.permissions ?? [])
  const kind: CapabilityKind = manifest.functionDef
    ? 'tool'
    : manifest.skillType === 'proactive'
      ? 'service'
      : 'prompt'
  const modes = manifest.dispatch?.mode
    ? [manifest.dispatch.mode as CapabilityDescriptor['triggers']['modes'] extends Array<infer M> ? M : never]
    : undefined

  const descriptor: CapabilityDescriptor = {
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    id,
    slug,
    name: manifest.name,
    description: manifest.description,
    domain: domainFor(id, manifest.name),
    kind,
    source: sourceOf(id),
    activation: activationFor(status),
    triggers: {
      explicit: [
        ...new Set([
          ...(manifest.dispatch?.slash ? [...manifest.dispatch.slash] : []),
          ...(EXPLICIT_COMMANDS_BY_LEGACY_ID[manifest.id] ?? [])
        ])
      ],
      keywords: [...new Set([...(manifest.keywords ?? []), ...(manifest.dispatch?.keywords ?? [])])],
      modes
    },
    input: manifest.functionDef
      ? (manifest.functionDef.parameters as unknown as Record<string, unknown>)
      : undefined,
    permissions,
    limits: { timeoutMs: manifest.timeoutMs ?? 10_000 },
    risk: 'normal',
    exposeToModel: Boolean(manifest.functionDef) && status === 'active' && MODEL_TOOL_SKILL_IDS.has(manifest.id),
    invocation: manifest.functionDef
      ? { primary: 'model', fallback: 'router', allowRepeatPerTurn: false, toolName: manifest.functionDef.name }
      : { primary: 'router', allowRepeatPerTurn: false },
    runtime: sourceOf(id) === 'builtin'
      ? { type: 'inprocess', engine: 'ackem', legacyId: manifest.id }
      : { type: 'sandbox', engine: 'ackem', legacyId: manifest.id, entry: manifest.id },
    version,
    authoring: { by: sourceOf(id) === 'builtin' ? 'builtin' : 'work', createdAt: instance.installedAt },
    ui: { group: domainFor(id, manifest.name) }
  }

  const state = makeState(slug, status, version, instance.installedAt, status === 'active' ? permissions : [], {
    lastUsedAt: instance.lastExecutedAt,
    useCount: instance.executionCount,
    lastError: instance.lastError
  })

  return { descriptor, state, available: status === 'active' }
}

export function adaptLegacyPlugin(instance: PluginInstance): CapabilityView {
  const manifest = instance.manifest
  const version = versionOf(manifest.id, manifest.version)
  const id = safeId(manifest.id, version)
  const slug = slugOf(id)
  const status = mapPluginStatus(instance.status)
  const permissions = mapPermissions(manifest.permissions ?? [])
  const kind: CapabilityKind = instance.hooks?.beforeUserMessage ? 'hook' : 'service'

  const descriptor: CapabilityDescriptor = {
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    id,
    slug,
    name: manifest.name,
    description: manifest.description,
    domain: domainFor(id, manifest.name),
    kind,
    source: sourceOf(id),
    activation: activationFor(status),
    triggers: {
      keywords: [...new Set([...(manifest.keywords ?? [])])]
    },
    permissions,
    limits: { timeoutMs: 15_000 },
    risk: 'normal',
    exposeToModel: false,
    invocation: { primary: 'router', allowRepeatPerTurn: false },
    runtime: sourceOf(id) === 'builtin'
      ? { type: 'inprocess', engine: 'ackem', legacyId: manifest.id }
      : { type: 'sandbox', engine: 'ackem', legacyId: manifest.id, entry: manifest.id },
    version,
    authoring: { by: sourceOf(id) === 'builtin' ? 'builtin' : 'work', createdAt: instance.installedAt },
    ui: { group: domainFor(id, manifest.name) }
  }

  const state = makeState(slug, status, version, instance.installedAt, mapPermissions(instance.grantedPermissions ?? []), {
    lastUsedAt: instance.lastActiveAt,
    lastError: instance.lastError
  })

  return { descriptor, state, available: status === 'active' }
}

export function adaptLegacyExtensions(skills: SkillInstance[], plugins: PluginInstance[]): CapabilityView[] {
  return [...skills.map(adaptLegacySkill), ...plugins.map(adaptLegacyPlugin)]
}
