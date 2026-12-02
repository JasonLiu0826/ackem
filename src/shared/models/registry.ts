/**
 * 模型槽位注册表：上限、规范化、从旧版单模型配置迁移。
 *
 * 纯函数、无副作用；主进程负责持久化，渲染层只消费结果。
 */
import {
  capabilityForStyle,
  clampLevel,
  detectStyleFromBaseUrl,
  type EffortLevel,
  type ModelKind,
  type ModelProfile,
  type ReasoningCapability,
  type ReasoningLevel,
  type ReasoningStyle,
} from '../reasoning'

/** 文本模型上限。 */
export const MAX_CHAT_MODELS = 5
/** 图片模型上限。 */
export const MAX_IMAGE_MODELS = 3
/** 总槽位上限。 */
export const MAX_MODELS = MAX_CHAT_MODELS + MAX_IMAGE_MODELS

const VALID_KINDS: readonly ModelKind[] = ['chat', 'image']
const VALID_STYLES: readonly ReasoningStyle[] = [
  'deepseek', 'openai', 'qwen', 'glm', 'kimi', 'anthropic', 'gemini', 'none',
]
const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'max']

/** 旧版设置里与模型相关的最小字段集。 */
export interface LegacyModelSettings {
  llmProvider?: string
  openaiBaseUrl?: string
  openaiApiKey?: string
  model?: string
  localChatBaseUrl?: string
  localChatModel?: string
  imageGenBaseUrl?: string
  imageGenModel?: string
}

/** 与模型选择相关的设置切片。 */
export interface ModelSettingsSlice extends LegacyModelSettings {
  chatModels?: ModelProfile[]
  activeChatModelId?: string
}

/** 新增/编辑模型时的输入。 */
export interface ModelProfileInput {
  id?: string
  kind?: ModelKind
  label: string
  baseUrl: string
  model: string
  style?: ReasoningStyle
  levels?: EffortLevel[]
  canDisable?: boolean
  contextWindow?: number
  vision?: boolean
}

function makeId(): string {
  const cryptoApi = globalThis.crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  return `model-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeLevels(input: unknown): EffortLevel[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<EffortLevel>()
  for (const level of input) {
    if (typeof level === 'string' && (EFFORT_LEVELS as readonly string[]).includes(level)) {
      seen.add(level as EffortLevel)
    }
  }
  return EFFORT_LEVELS.filter((level) => seen.has(level))
}

function normalizeCapability(input: unknown, fallbackStyle: ReasoningStyle): ReasoningCapability {
  const raw = (input ?? {}) as Partial<ReasoningCapability>
  const style = VALID_STYLES.includes(raw.style as ReasoningStyle)
    ? (raw.style as ReasoningStyle)
    : fallbackStyle
  const preset = capabilityForStyle(style)
  const levels = normalizeLevels(raw.levels)
  const effectiveLevels = levels.length > 0 ? levels : preset.levels
  return {
    style,
    levels: effectiveLevels,
    canDisable: typeof raw.canDisable === 'boolean' ? raw.canDisable : preset.canDisable,
    defaultLevel: effectiveLevels.includes(raw.defaultLevel as EffortLevel)
      ? (raw.defaultLevel as EffortLevel)
      : effectiveLevels[effectiveLevels.length - 1] ?? preset.defaultLevel,
  }
}

/** 规范化单个模型；字段缺失或非法的条目返回 null。 */
export function normalizeModelProfile(input: unknown): ModelProfile | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Partial<ModelProfile> & { style?: ReasoningStyle }
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!label || !model) return null

  const kind: ModelKind = VALID_KINDS.includes(raw.kind as ModelKind) ? (raw.kind as ModelKind) : 'chat'
  const fallbackStyle = kind === 'image' ? 'none' : detectStyleFromBaseUrl(baseUrl)
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeId(),
    kind,
    label,
    baseUrl,
    model,
    credentialId:
      typeof raw.credentialId === 'string' && raw.credentialId.trim()
        ? raw.credentialId.trim()
        : undefined,
    reasoning: kind === 'image'
      ? capabilityForStyle('none')
      : normalizeCapability(raw.reasoning, raw.style ?? fallbackStyle),
    contextWindow: typeof raw.contextWindow === 'number' && raw.contextWindow > 0 ? raw.contextWindow : undefined,
    vision: raw.vision === true,
  }
}

/** 规范化列表，并按 5 文本 + 3 图片的上限截断。 */
export function normalizeModelProfiles(input: unknown): ModelProfile[] {
  if (!Array.isArray(input)) return []
  const result: ModelProfile[] = []
  let chat = 0
  let image = 0
  for (const item of input) {
    const profile = normalizeModelProfile(item)
    if (!profile) continue
    if (profile.kind === 'chat') {
      if (chat >= MAX_CHAT_MODELS) continue
      chat += 1
    } else {
      if (image >= MAX_IMAGE_MODELS) continue
      image += 1
    }
    result.push(profile)
  }
  return result
}

/** 从旧版单一 OpenAI 兼容配置生成第一个文本模型槽位。 */
export function createProfileFromLegacy(legacy: LegacyModelSettings): ModelProfile | null {
  const baseUrl = (legacy.openaiBaseUrl ?? '').trim()
  const model = (legacy.model ?? '').trim()
  if (!baseUrl || !model) return null
  const style = detectStyleFromBaseUrl(baseUrl)
  return {
    id: 'model-legacy-chat',
    kind: 'chat',
    label: model,
    baseUrl,
    model,
    reasoning: capabilityForStyle(style),
  }
}

/** 从旧版图片生成配置生成一个图片槽位。 */
export function createImageProfileFromLegacy(legacy: LegacyModelSettings): ModelProfile | null {
  const baseUrl = (legacy.imageGenBaseUrl ?? '').trim()
  const model = (legacy.imageGenModel ?? '').trim()
  if (!baseUrl || !model) return null
  return {
    id: 'model-legacy-image',
    kind: 'image',
    label: model,
    baseUrl,
    model,
    reasoning: capabilityForStyle('none'),
  }
}

export interface ResolvedModelSettings {
  models: ModelProfile[]
  activeChatModelId?: string
}

/**
 * 得到一份可用的模型设置。
 *
 * 已有 `chatModels` 时优先使用；否则从旧字段合成，保证老用户升级后
 * 第一次启动就能正常工作，不需要先跑迁移脚本。
 */
export function resolveModelSettings(settings: ModelSettingsSlice): ResolvedModelSettings {
  const existing = normalizeModelProfiles(settings.chatModels)
  const models = existing.length > 0 ? [...existing] : []

  if (models.length === 0) {
    const legacy = createProfileFromLegacy(settings)
    if (legacy) models.push(legacy)
  }
  if (!models.some((profile) => profile.kind === 'image')) {
    const image = createImageProfileFromLegacy(settings)
    if (image) models.push(image)
  }

  const chatIds = models.filter((profile) => profile.kind === 'chat').map((profile) => profile.id)
  const activeChatModelId =
    settings.activeChatModelId && chatIds.includes(settings.activeChatModelId)
      ? settings.activeChatModelId
      : chatIds[0]

  return { models, activeChatModelId }
}

/** Workbench slots use the credential configured for their endpoint. */
export function workbenchModels(settings: ModelSettingsSlice & {
  ackemcodeIndependentLlm?: boolean
  ackemcodeBaseUrl?: string
  anthropicBaseUrl?: string
}): ModelProfile[] {
  const chatUrl = settings.llmProvider === 'anthropic'
    ? settings.anthropicBaseUrl || 'https://api.anthropic.com/v1'
    : settings.openaiBaseUrl || 'https://api.deepseek.com'
  const endpoint = settings.ackemcodeIndependentLlm && settings.ackemcodeBaseUrl
    ? settings.ackemcodeBaseUrl : chatUrl
  return resolveModelSettings(settings).models.filter(profile =>
    profile.kind === 'chat' && profile.baseUrl.replace(/\/+$/, '') === endpoint.replace(/\/+$/, '')
  )
}

/** 当前选中的文本模型；没有则返回 null。 */
export function activeChatProfile(settings: ModelSettingsSlice): ModelProfile | null {
  const { models, activeChatModelId } = resolveModelSettings(settings)
  if (!activeChatModelId) return null
  return models.find((profile) => profile.id === activeChatModelId) ?? null
}

/** 当前选中的图片模型；没有则返回 null。 */
export function activeImageProfile(settings: ModelSettingsSlice): ModelProfile | null {
  return resolveModelSettings(settings).models.find((profile) => profile.kind === 'image') ?? null
}

export interface SlotUsage {
  chat: number
  image: number
  total: number
  canAddChat: boolean
  canAddImage: boolean
}

export function slotUsage(models: readonly ModelProfile[]): SlotUsage {
  const chat = models.filter((profile) => profile.kind === 'chat').length
  const image = models.filter((profile) => profile.kind === 'image').length
  return {
    chat,
    image,
    total: chat + image,
    canAddChat: chat < MAX_CHAT_MODELS,
    canAddImage: image < MAX_IMAGE_MODELS,
  }
}

/** 选择某模型下实际生效的档位（供界面提示折叠结果）。 */
export function effectiveLevel(profile: ModelProfile, level: ReasoningLevel): ReasoningLevel {
  return clampLevel(profile.reasoning.levels, level, profile.reasoning.canDisable)
}
