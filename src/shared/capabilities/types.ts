/**
 * 能力卡片与运行状态的共享类型。
 *
 * 设计约束：
 * - 本文件只依赖纯 TypeScript，不 import electron / node:fs / react
 * - 卡片（Descriptor）由创作方写、只读；状态（State）由 Ackem Registry 写
 * - 详见 _design/能力体系-完整开发文档-v1.1.md
 */

export const CAPABILITY_SCHEMA_VERSION = 1 as const

export const CAPABILITY_DOMAINS = [
  'info',
  'memory',
  'schedule',
  'action',
  'creation',
  'health',
  'communication',
  'system',
  'experiment'
] as const

export type CapabilityDomain = (typeof CAPABILITY_DOMAINS)[number]

export const CAPABILITY_KINDS = ['prompt', 'tool', 'hook', 'service'] as const
export type CapabilityKind = (typeof CAPABILITY_KINDS)[number]

export const CAPABILITY_SOURCES = ['builtin', 'work', 'community'] as const
export type CapabilitySource = (typeof CAPABILITY_SOURCES)[number]

export const ACTIVATION_MODES = ['active', 'on_demand', 'suspended'] as const
export type ActivationMode = (typeof ACTIVATION_MODES)[number]

export const CAPABILITY_STATUSES = [
  'draft',
  'pending',
  'active',
  'suspended',
  'disabled',
  'deprecated',
  'error'
] as const
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number]

export const CAPABILITY_PERMISSIONS = [
  'readonly',
  'network_outbound',
  'data_write',
  'engine_read',
  'engine_inject',
  'system_notification'
] as const
export type CapabilityPermission = (typeof CAPABILITY_PERMISSIONS)[number]

export const RESTRICTED_CATEGORIES = ['email', 'finance', 'data_deletion'] as const
export type RestrictedCategory = (typeof RESTRICTED_CATEGORIES)[number]

export const TRIGGER_MODES = [
  'dispatched',
  'autonomous',
  'manual',
  'engine_event',
  'scheduled'
] as const
export type CapabilityTriggerMode = (typeof TRIGGER_MODES)[number]

export type InvocationPrimary = 'model' | 'router' | 'provider'

export interface CapabilityInvocationPolicy {
  /** 该能力的主触发权威；一轮内只能有一个权威真正执行 */
  primary: InvocationPrimary
  /** 主权威不可用时才启用的回退触发者 */
  fallback?: 'model' | 'router'
  /** 同一轮允许重复调用（默认 false，只对确需重复的能力开启） */
  allowRepeatPerTurn?: boolean
  /** 模型工具名（exposeToModel=true 时必填；保持旧工具名以兼容执行器） */
  toolName?: string
}

export interface CapabilitySchedule {
  operation: string
  ruleType: 'interval_ms' | 'daily_at'
  rule: number | string
  active_hours?: string
}

export interface CapabilityTriggers {
  /** One card may own several independently timed operations. */
  schedules?: CapabilitySchedule[]
  explicit?: string[]
  keywords?: string[]
  patterns?: string[]
  semanticTag?: string
  modes?: CapabilityTriggerMode[]
}

export interface CapabilityRuntime {
  type: 'inprocess' | 'sandbox'
  entry?: string
  engine?: 'ackem' | 'ackemcode'
  /** 过渡期：旧 Skill/Plugin manifest id（迁移完成后删除） */
  legacyId?: string
  /** 过渡期：被这张卡片合并的其它旧能力 id（例如多个提醒技能） */
  legacyIds?: string[]
}

export interface CapabilityLimits {
  timeoutMs: number
  maxTokens?: number
  concurrency?: number
  maxOutputChars?: number
}

export interface CapabilityOutputSpec {
  format: 'text' | 'markdown' | 'json'
  schema?: Record<string, unknown>
}

export interface CapabilityAuthoring {
  by: 'builtin' | 'work'
  taskId?: string
  sessionId?: string
  createdAt: string
}

export interface CapabilityUi {
  group?: string
  icon?: string
  docPath?: string
}

export interface CapabilityDeprecated {
  at: string
  replacedBy?: string
  reason?: string
}

/** 能力卡片：纯数据，只读。 */
export interface CapabilityDescriptor {
  schemaVersion: typeof CAPABILITY_SCHEMA_VERSION

  // 身份
  id: string
  slug: string
  name: string
  description: string
  domain: CapabilityDomain

  // 形态
  kind: CapabilityKind
  source: CapabilitySource
  activation: ActivationMode

  // 触发
  triggers: CapabilityTriggers

  // 输入输出
  input?: Record<string, unknown>
  output?: CapabilityOutputSpec

  // 权限与限制
  permissions: CapabilityPermission[]
  /** 按 action 细分的权限；未声明时回退 permissions */
  permissionsByAction?: Record<string, CapabilityPermission[]>
  limits: CapabilityLimits

  // 风险（仅三类受限）
  risk: 'normal' | 'restricted'
  restrictedCategory?: RestrictedCategory

  // 是否进入模型工具清单（白名单）
  exposeToModel: boolean

  /** 单轮能力计划：主触发权威 */
  invocation: CapabilityInvocationPolicy

  // 运行时
  runtime?: CapabilityRuntime

  // 版本与审计
  version: string
  integrity?: string
  authoring?: CapabilityAuthoring
  changelog?: string

  // 展示与弃用
  ui?: CapabilityUi
  deprecated?: CapabilityDeprecated
}

export interface CapabilityHistoryEntry {
  version: string
  activatedAt: string
  replacedAt?: string
}

/** 每个能力目录下 Ackem 写的 state.json。 */
export interface CapabilityState {
  slug: string
  status: CapabilityStatus
  activeVersion: string
  versions: string[]
  grantedPermissions: CapabilityPermission[]
  /** 授权来源：用于旧版本迁移审计 */
  authorizedBy?: 'builtin-preset' | 'user-grant' | 'legacy-migrated'
  /** 高风险能力单独放行；仅 restricted 使用 */
  autoAllow: boolean
  lastUsedAt?: string
  useCount: number
  installedAt: string
  sourceTaskId?: string
  lastError?: string
  history: CapabilityHistoryEntry[]
}

export interface CapabilityView {
  descriptor: CapabilityDescriptor
  state: CapabilityState
  /** 是否可被路由/执行（active） */
  available: boolean
}

export interface CapabilityCandidate {
  id: string
  intent: string
  evidence: { count: number; days: number }
  proposedBy: 'ackem' | 'work'
  risk: 'normal' | 'restricted'
  engineering?: { cost?: 'low' | 'medium' | 'high' }
  status: 'new' | 'accepted' | 'rejected' | 'deferred'
  createdAt: string
}

export interface CapabilityValidationIssue {
  path: string
  message: string
}

export type CapabilityValidationResult =
  | { ok: true; value: CapabilityDescriptor }
  | { ok: false; issues: CapabilityValidationIssue[] }

export type CapabilityOperationResult = { ok: true; view: CapabilityView } | { ok: false; error: string }

/** 领域容量与工具白名单的上限（写进文档，代码共用）。 */
export const CAPABILITY_CAPACITY = {
  maxPerDomain: 10,
  experimentSlots: 3,
  maxExposedTools: 6
} as const

const ID_RE = /^(builtin|work|community)\/[a-z0-9][a-z0-9-]*@\d+\.\d+\.\d+$/
const SEMVER_RE = /^\d+\.\d+\.\d+$/

export function buildCapabilityId(source: CapabilitySource, slug: string, version: string): string {
  return `${source}/${slug}@${version}`
}

export function parseCapabilityId(id: string): { source: CapabilitySource; slug: string; version: string } | null {
  if (!ID_RE.test(id)) return null
  const at = id.lastIndexOf('@')
  const left = id.slice(0, at)
  const version = id.slice(at + 1)
  const slash = left.indexOf('/')
  const source = left.slice(0, slash) as CapabilitySource
  const slug = left.slice(slash + 1)
  return { source, slug, version }
}

export function isCapabilityVersion(version: string): boolean {
  return SEMVER_RE.test(version)
}

export function isCapabilityDomain(value: string): value is CapabilityDomain {
  return (CAPABILITY_DOMAINS as readonly string[]).includes(value)
}

export function isCapabilityStatus(value: string): value is CapabilityStatus {
  return (CAPABILITY_STATUSES as readonly string[]).includes(value)
}
