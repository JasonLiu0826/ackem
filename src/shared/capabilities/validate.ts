import {
  ACTIVATION_MODES,
  CAPABILITY_DOMAINS,
  CAPABILITY_KINDS,
  CAPABILITY_PERMISSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_SOURCES,
  CAPABILITY_STATUSES,
  CAPABILITY_CAPACITY,
  RESTRICTED_CATEGORIES,
  TRIGGER_MODES,
  isCapabilityVersion,
  parseCapabilityId,
  type CapabilityDescriptor,
  type CapabilityValidationIssue,
  type CapabilityValidationResult
} from './types'

const TIMEOUT_MIN = 100
const TIMEOUT_MAX = 120_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0)

const isEnumMember = (value: unknown, allowed: readonly string[]): boolean =>
  typeof value === 'string' && allowed.includes(value)

/**
 * 校验能力卡片。纯函数，不读文件、不依赖运行环境。
 * 校验通过时返回规范化后的对象（缺省可选字段补默认值）。
 */
export function validateCapabilityDescriptor(value: unknown): CapabilityValidationResult {
  const issues: CapabilityValidationIssue[] = []

  if (!isRecord(value)) {
    return { ok: false, issues: [{ path: '', message: '能力卡片必须是对象' }] }
  }

  const push = (path: string, message: string) => issues.push({ path, message })

  if (value.schemaVersion !== CAPABILITY_SCHEMA_VERSION) {
    push('schemaVersion', `schemaVersion 必须为 ${CAPABILITY_SCHEMA_VERSION}`)
  }

  if (typeof value.id !== 'string' || !parseCapabilityId(value.id)) {
    push('id', 'id 必须匹配 <source>/<slug>@<semver>，且 source 为 builtin/work/community')
  }
  if (typeof value.slug !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(value.slug)) {
    push('slug', 'slug 必须匹配 [a-z0-9][a-z0-9-]*')
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) push('name', 'name 不能为空')
  if (typeof value.description !== 'string' || value.description.trim().length === 0) {
    push('description', 'description 不能为空')
  }
  if (!isEnumMember(value.domain, CAPABILITY_DOMAINS)) push('domain', `domain 必须是 ${CAPABILITY_DOMAINS.join(' / ')} 之一`)
  if (!isEnumMember(value.kind, CAPABILITY_KINDS)) push('kind', `kind 必须是 ${CAPABILITY_KINDS.join(' / ')} 之一`)
  if (!isEnumMember(value.source, CAPABILITY_SOURCES)) push('source', 'source 必须是 builtin/work/community 之一')
  if (!isEnumMember(value.activation, ACTIVATION_MODES)) push('activation', 'activation 必须是 active/on_demand/suspended 之一')

  if (typeof value.version !== 'string' || !isCapabilityVersion(value.version)) {
    push('version', 'version 必须是 semver（x.y.z）')
  }

  const parsed = typeof value.id === 'string' ? parseCapabilityId(value.id) : null
  if (parsed) {
    if (typeof value.slug === 'string' && value.slug !== parsed.slug) push('slug', 'slug 必须与 id 中的 slug 一致')
    if (typeof value.version === 'string' && value.version !== parsed.version) {
      push('version', 'version 必须与 id 中的版本一致')
    }
  }

  // 权限
  if (!Array.isArray(value.permissions)) {
    push('permissions', 'permissions 必须是数组')
  } else {
    const invalid = value.permissions.filter((p) => !isEnumMember(p, CAPABILITY_PERMISSIONS))
    if (invalid.length > 0) push('permissions', `未知权限：${invalid.join(', ')}`)
    if (new Set(value.permissions).size !== value.permissions.length) push('permissions', 'permissions 不能重复')
  }

  // 按动作细分的权限
  if (value.permissionsByAction !== undefined) {
    if (!isRecord(value.permissionsByAction)) {
      push('permissionsByAction', 'permissionsByAction 必须是对象')
    } else {
      for (const [action, actionPermissions] of Object.entries(value.permissionsByAction)) {
        if (!Array.isArray(actionPermissions)) {
          push(`permissionsByAction.${action}`, '必须是权限数组')
          continue
        }
        const invalid = actionPermissions.filter((p) => !isEnumMember(p, CAPABILITY_PERMISSIONS))
        if (invalid.length > 0) push(`permissionsByAction.${action}`, `未知权限：${invalid.join(', ')}`)
      }
    }
  }

  // 限制
  if (!isRecord(value.limits)) {
    push('limits', 'limits 必须是对象')
  } else {
    const timeoutMs = value.limits.timeoutMs
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < TIMEOUT_MIN || timeoutMs > TIMEOUT_MAX) {
      push('limits.timeoutMs', `timeoutMs 必须在 ${TIMEOUT_MIN}–${TIMEOUT_MAX} 之间`)
    }
  }

  // 风险
  if (value.risk !== 'normal' && value.risk !== 'restricted') push('risk', 'risk 必须是 normal 或 restricted')
  if (value.risk === 'restricted') {
    if (!isEnumMember(value.restrictedCategory, RESTRICTED_CATEGORIES)) {
      push('restrictedCategory', 'restricted 必须带 restrictedCategory（email / finance / data_deletion）')
    }
  } else if (value.restrictedCategory !== undefined) {
    push('restrictedCategory', '只有 risk=restricted 才能设置 restrictedCategory')
  }

  // 触发
  if (value.triggers !== undefined) {
    if (!isRecord(value.triggers)) {
      push('triggers', 'triggers 必须是对象')
    } else {
      for (const key of ['explicit', 'keywords', 'patterns'] as const) {
        if (value.triggers[key] !== undefined && !isStringArray(value.triggers[key])) {
          push(`triggers.${key}`, `${key} 必须是字符串数组`)
        }
      }
      if (value.triggers.modes !== undefined) {
        if (!Array.isArray(value.triggers.modes) || value.triggers.modes.some((m) => !isEnumMember(m, TRIGGER_MODES))) {
          push('triggers.modes', `modes 必须是 ${TRIGGER_MODES.join(' / ')} 的子集`)
        }
      }
    }
  }

  // 形态与运行时
  if (value.kind === 'tool' && !isRecord(value.input)) push('input', 'tool 类型必须提供 input schema')
  if (value.runtime !== undefined) {
    if (!isRecord(value.runtime) || (value.runtime.type !== 'inprocess' && value.runtime.type !== 'sandbox')) {
      push('runtime', 'runtime.type 必须是 inprocess 或 sandbox')
    } else if (value.source !== 'builtin' && typeof value.runtime.entry !== 'string') {
      push('runtime.entry', 'work/community 能力必须提供 entry')
    }
  } else if (value.source !== 'builtin') {
    push('runtime', 'work/community 能力必须提供 runtime')
  }

  // 触发权威 / 工具白名单
  if (!isRecord(value.invocation)) {
    push('invocation', 'invocation 必须是对象')
  } else {
    const primary = value.invocation.primary
    if (primary !== 'model' && primary !== 'router' && primary !== 'provider') {
      push('invocation.primary', 'primary 必须是 model/router/provider')
    }
    const fallback = value.invocation.fallback
    if (fallback !== undefined && fallback !== 'model' && fallback !== 'router') {
      push('invocation.fallback', 'fallback 必须是 model/router')
    }
    if (value.invocation.allowRepeatPerTurn !== undefined && typeof value.invocation.allowRepeatPerTurn !== 'boolean') {
      push('invocation.allowRepeatPerTurn', 'allowRepeatPerTurn 必须是布尔值')
    }
    if (value.invocation.toolName !== undefined && (typeof value.invocation.toolName !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value.invocation.toolName))) {
      push('invocation.toolName', 'toolName 必须匹配 [a-z][a-z0-9_]*')
    }
    if (value.invocation.primary === 'provider' && value.kind !== 'tool') push('invocation.primary', '只有 tool 类型能力可以使用 provider 权威')
  }

  if (typeof value.exposeToModel !== 'boolean') {
    push('exposeToModel', 'exposeToModel 必须是布尔值')
  } else if (value.exposeToModel) {
    if (value.kind !== 'tool') push('exposeToModel', '只有 tool 类型能力可以进入模型工具清单')
    const primary = isRecord(value.invocation) ? value.invocation.primary : undefined
    if (primary !== 'model' && primary !== 'provider') {
      push('exposeToModel', 'exposeToModel=true 时 invocation.primary 必须是 model 或 provider')
    }
  }

  // 领域容量：单卡片不校验总量，由 Registry 在注册时校验
  if (!isEnumMember(value.domain, CAPABILITY_DOMAINS)) {
    // 已在上方记录
  }

  if (issues.length > 0) return { ok: false, issues }

  const descriptor: CapabilityDescriptor = {
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    id: value.id as string,
    slug: value.slug as string,
    name: (value.name as string).trim(),
    description: (value.description as string).trim(),
    domain: value.domain as CapabilityDescriptor['domain'],
    kind: value.kind as CapabilityDescriptor['kind'],
    source: value.source as CapabilityDescriptor['source'],
    activation: value.activation as CapabilityDescriptor['activation'],
    triggers: (value.triggers as CapabilityDescriptor['triggers']) ?? {},
    input: isRecord(value.input) ? value.input : undefined,
    output: isRecord(value.output) ? (value.output as unknown as CapabilityDescriptor['output']) : undefined,
    permissions: [...(value.permissions as CapabilityDescriptor['permissions'])],
    limits: {
      timeoutMs: (value.limits as Record<string, unknown>).timeoutMs as number,
      maxTokens: (value.limits as Record<string, unknown>).maxTokens as number | undefined,
      concurrency: (value.limits as Record<string, unknown>).concurrency as number | undefined,
      maxOutputChars: (value.limits as Record<string, unknown>).maxOutputChars as number | undefined
    },
    risk: value.risk as CapabilityDescriptor['risk'],
    permissionsByAction: isRecord(value.permissionsByAction)
      ? (value.permissionsByAction as CapabilityDescriptor['permissionsByAction'])
      : undefined,
    restrictedCategory: value.risk === 'restricted' ? (value.restrictedCategory as CapabilityDescriptor['restrictedCategory']) : undefined,
    exposeToModel: Boolean(value.exposeToModel),
    invocation: {
      primary: (value.invocation as Record<string, unknown>).primary as CapabilityDescriptor['invocation']['primary'],
      fallback: (value.invocation as Record<string, unknown>).fallback as CapabilityDescriptor['invocation']['fallback'],
      allowRepeatPerTurn: Boolean((value.invocation as Record<string, unknown>).allowRepeatPerTurn),
      toolName: typeof (value.invocation as Record<string, unknown>).toolName === 'string'
        ? ((value.invocation as Record<string, unknown>).toolName as string)
        : undefined
    },
    runtime: isRecord(value.runtime) ? (value.runtime as unknown as CapabilityDescriptor['runtime']) : undefined,
    version: value.version as string,
    integrity: typeof value.integrity === 'string' ? value.integrity : undefined,
    authoring: isRecord(value.authoring) ? (value.authoring as unknown as CapabilityDescriptor['authoring']) : undefined,
    changelog: typeof value.changelog === 'string' ? value.changelog : undefined,
    ui: isRecord(value.ui) ? (value.ui as unknown as CapabilityDescriptor['ui']) : undefined,
    deprecated: isRecord(value.deprecated) ? (value.deprecated as unknown as CapabilityDescriptor['deprecated']) : undefined
  }

  return { ok: true, value: descriptor }
}

/** 领域是否还有容量（experiment 固定 3 个槽位）。 */
export function hasDomainCapacity(
  domain: CapabilityDescriptor['domain'],
  activeCount: number
): boolean {
  const limit = domain === 'experiment' ? CAPABILITY_CAPACITY.experimentSlots : CAPABILITY_CAPACITY.maxPerDomain
  return activeCount < limit
}

export function isKnownStatus(value: string): boolean {
  return (CAPABILITY_STATUSES as readonly string[]).includes(value)
}
