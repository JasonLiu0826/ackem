import { broadcastToRenderers } from './rendererBroadcast'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'

import type { AppSettings, DataRootMode, LlmProvider, PresetGender } from '../shared/types'
import { isReasoningLevel } from '../shared/reasoning'
import { normalizeModelProfiles, resolveModelSettings } from '../shared/models'
import { clampOpenForUTemperature, OPENFORU_DEFAULT_MAX_TOKENS } from '../shared/openforuConfig'
import { decryptSecret, encryptSecret, isSecretEncryptionAvailable } from './security/safeStorageCodec'
import { writeFileAtomic } from './storage/atomicWrite'
export type { AppSettings, DataRootMode, LlmProvider, PresetGender }

type SettingsFile = AppSettings & {
  _encryptedApiKey?: string
  _encryptedAckemcodeApiKey?: string
}

const ENCRYPTED_PLACEHOLDER = '[encrypted]'

const defaultSettings: AppSettings = {
  dataRootMode: 'portable',
  llmProvider: 'openai',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: '',
  anthropicBaseUrl: 'https://api.anthropic.com/v1',
  anthropicApiVersion: '2023-06-01',
  outputTokensAuto: true,
  anthropicMaxTokens: 8192,
  model: 'gpt-4o-mini',
  chatThinkingLevel: 'off',
  workbenchThinkingLevel: 'high',
  timeoutMs: 120_000,
  ageConfirmed18: false,
  adultContentMode: false,
  adultPrivacyLevel: 'enhanced',
  tierBDiaryDays: 7,
  singleFileSoftLimitBytes: 120_000,
  memoryBudgetChars: 8000,
  companionName: '伴侣',
  companionSystemHint: '温柔、真诚，用「我」指代自己（AI 伴侣），不用「我」指代用户。',
  companionGender: 'male',
  personalityPresetId: 'boy_next_door',
  personalityConfigMode: 'manual',
  inferenceConsentVersion: 1,
  apiKeyHeaderMode: 'bearer',
  llmExtraHeadersJson: '',
  disableChatTools: false,
  openforuBaseUrl: '',
  openforuApiKey: '',
  openforuModel: '',
  openforuTemperature: 0.2,
  openforuMaxTokens: 128_000,
  openforuAgentCoreEnabled: true,
  openforuGenerateStrategy: 'auto',
  ackemcodeIndependentLlm: false,
  ackemcodeBaseUrl: '',
  ackemcodeApiKey: '',
  ackemcodeModel: '',
  locale: 'zh',
  embeddingActiveModel: 'bge-small-zh',
  asyncMultiMessageEnabled: false,
  localChatEnabled: false,
  localChatBaseUrl: 'http://127.0.0.1:11434/v1',
  localChatModel: 'qwen2.5:7b',
  localChatMaxTokens: 80,
  weixinChannelEnabled: false,
  qqChannelEnabled: false,
  qqProactiveEnabled: false,
  qzoneAutoEnabled: false,
  qzoneDryRun: true,
  qzoneDailyLimit: 2,
  qzoneMinIntervalMinutes: 150,
  qzoneActiveStartHour: 9,
  qzoneActiveEndHour: 23,
  qzoneVisibility: 'public',
  qzoneStyle: 'auto',
  qzoneWithImage: false,
  qzoneSyncToChat: false,
  qzoneInteractEnabled: false,
  qzoneLikeProb: 0.25,
  qzoneCommentProb: 0.05,
  workRemoteChannelsEnabled: false,
  channelOwnerQqId: '',
  channelOwnerPendingQqId: '',
  channelOwnerWeixinId: '',
  channelOwnerPendingWeixinId: '',
  ackemcodePermissionMode: 'bypassPermissions',
  companionHarassEnabled: false,
  proactiveFrequency: 'medium',
  proactiveDisplayMode: 'both',
  proactiveContextRatio: 0.7,
  proactiveUserQuietMs: 60_000,
  proactiveEnabled: true,
  companionInteractionMode: 'assistant',
  companionshipProactiveEnabled: false,
  companionshipQuietHours: true,
  weixinMirrorEnabled: true,
  llmProfiles: [],
  activeChatProfileId: '',
  activeOpenForUProfileId: '__follow_chat__',
  activeImageGenProfileId: '',
  imageGenEnabled: false,
  imageGenProvider: 'unset',
  imageGenBaseUrl: '',
  imageGenModel: '',
  imageGenApiKey: '',
  imageGenDefaultSize: '1024x1024',
  imageGenPromptEnhancementEnabled: false,
}

function settingsPath(): string {
  if (typeof app?.getPath !== 'function') {
    return join(process.cwd(), '.test-cache', 'ackem-app-settings.json')
  }
  return join(app.getPath('userData'), 'ackem-app-settings.json')
}

/** Kairos → Ackem 重命名前的 Electron userData 设置路径 */
function legacySettingsPaths(): string[] {
  if (typeof app?.getPath !== 'function') return []
  const roaming = dirname(app.getPath('userData'))
  return [
    join(roaming, 'kairos', 'kairos-app-settings.json'),
    join(app.getPath('userData'), 'kairos-app-settings.json')
  ]
}

function readRawSettingsFile(path: string): SettingsFile | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf-8')) as SettingsFile
  } catch {
    return null
  }
}

function resolveStoredKey(
  parsed: SettingsFile,
  encryptedField: '_encryptedApiKey' | '_encryptedAckemcodeApiKey',
  plainField: 'openaiApiKey' | 'ackemcodeApiKey'
): string {
  const encrypted = parsed[encryptedField]
  if (encrypted && isSecretEncryptionAvailable()) {
    return decryptSecret(encrypted) ?? ''
  }
  if (encrypted) {
    return ''
  }
  const plain = (parsed[plainField] || '').trim()
  if (plain && plain !== ENCRYPTED_PLACEHOLDER) {
    return plain
  }
  return ''
}

function hasStoredApiKey(parsed: SettingsFile): boolean {
  if (parsed._encryptedApiKey) return true
  const plain = (parsed.openaiApiKey || '').trim()
  return Boolean(plain && plain !== ENCRYPTED_PLACEHOLDER)
}

/** Keep the existing remote-work grant while retiring the old assistant configuration. */
function migrateWorkSettings<T extends Partial<AppSettings>>(input: T): T {
  const result = { ...input } as T & Record<string, unknown>
  if (typeof result.workRemoteChannelsEnabled !== 'boolean' && typeof result.desktopAgentRemoteChannelsEnabled === 'boolean') {
    result.workRemoteChannelsEnabled = result.desktopAgentRemoteChannelsEnabled
  }
  for (const key of Object.keys(result)) {
    if (key.startsWith('desktopAgent')) delete result[key]
  }
  return result
}

/**
 * 模型与思考档位的迁移。
 *
 * 老用户没有 `chatModels` 时，用旧的单一 OpenAI 兼容配置合成第一个槽位；
 * 老版本的 `mainChatThinking` 迁移为 `chatThinkingLevel`。
 * 聊天默认关闭思考，工作页默认 High。
 */
function migrateModelSettings(settings: AppSettings): AppSettings {
  const raw = settings as AppSettings & { mainChatThinking?: unknown }
  const legacyThinking = isReasoningLevel(raw.mainChatThinking) ? raw.mainChatThinking : undefined
  const chatThinkingLevel = isReasoningLevel(settings.chatThinkingLevel)
    ? settings.chatThinkingLevel
    : legacyThinking ?? 'off'
  const workbenchThinkingLevel = isReasoningLevel(settings.workbenchThinkingLevel)
    ? settings.workbenchThinkingLevel
    : 'high'
  const { models, activeChatModelId } = resolveModelSettings(settings)
  const { mainChatThinking: _legacy, ...rest } = raw
  void _legacy
  return {
    ...rest,
    chatModels: normalizeModelProfiles(models),
    activeChatModelId,
    chatThinkingLevel,
    workbenchThinkingLevel,
  }
}

function normalizeSettingsFile(parsed: SettingsFile): AppSettings {
  const openaiApiKey = resolveStoredKey(parsed, '_encryptedApiKey', 'openaiApiKey')
  const ackemcodeApiKey = resolveStoredKey(parsed, '_encryptedAckemcodeApiKey', 'ackemcodeApiKey')
  const { _encryptedApiKey: _drop, _encryptedAckemcodeApiKey: _dropCode, ...rest } = migrateWorkSettings(parsed)
  void _drop
  void _dropCode
  return migrateModelSettings({
    ...defaultSettings,
    ...rest,
    openaiApiKey,
    ackemcodeApiKey,
    asyncMultiMessageEnabled: false,
    openforuMaxTokens: OPENFORU_DEFAULT_MAX_TOKENS
  } as AppSettings)
}

function sealSecret(args: {
  merged: SettingsFile
  rawOnDisk: SettingsFile | null
  currentPlain: string
  patchValue: string | undefined
  plainField: 'openaiApiKey' | 'ackemcodeApiKey'
  encryptedField: '_encryptedApiKey' | '_encryptedAckemcodeApiKey'
}): void {
  const { merged, rawOnDisk, currentPlain, patchValue, plainField, encryptedField } = args
  const keyInput = patchValue !== undefined ? patchValue : currentPlain
  const trimmedKey = (keyInput || '').trim()

  if (trimmedKey && trimmedKey !== ENCRYPTED_PLACEHOLDER && isSecretEncryptionAvailable()) {
    merged[encryptedField] = encryptSecret(trimmedKey) ?? undefined
    merged[plainField] = ENCRYPTED_PLACEHOLDER
    return
  }
  if (trimmedKey === ENCRYPTED_PLACEHOLDER || !trimmedKey) {
    const stored = rawOnDisk?.[encryptedField]
    if (stored) {
      merged[encryptedField] = stored
      merged[plainField] = ENCRYPTED_PLACEHOLDER
    } else if (currentPlain && isSecretEncryptionAvailable()) {
      merged[encryptedField] = encryptSecret(currentPlain) ?? undefined
      merged[plainField] = ENCRYPTED_PLACEHOLDER
    } else if (currentPlain) {
      delete merged[encryptedField]
      merged[plainField] = currentPlain
    } else {
      delete merged[encryptedField]
      merged[plainField] = ''
    }
    return
  }
  delete merged[encryptedField]
  merged[plainField] = trimmedKey
}

function writeSettingsFile(parsed: SettingsFile): void {
  // 原子替换：崩溃时不会留下半截 JSON
  writeFileAtomic(settingsPath(), JSON.stringify(parsed, null, 2))
}

function migrateLegacySettingsIfNeeded(currentRaw: SettingsFile | null): SettingsFile | null {
  if (currentRaw && hasStoredApiKey(currentRaw)) {
    return currentRaw
  }

  for (const legacyPath of legacySettingsPaths()) {
    const legacy = readRawSettingsFile(legacyPath)
    if (!legacy || !hasStoredApiKey(legacy)) continue

    const migrated: SettingsFile = {
      ...defaultSettings,
      ...legacy,
      openaiApiKey: legacy.openaiApiKey === ENCRYPTED_PLACEHOLDER ? ENCRYPTED_PLACEHOLDER : legacy.openaiApiKey,
      _encryptedApiKey: legacy._encryptedApiKey
    }
    writeSettingsFile(migrated)
    return migrated
  }

  return currentRaw
}

export function loadSettings(): AppSettings {
  const p = settingsPath()
  try {
    let raw = readRawSettingsFile(p)
    if (!raw) {
      raw = migrateLegacySettingsIfNeeded(null)
      if (!raw) return migrateModelSettings({ ...defaultSettings })
    } else {
      raw = migrateLegacySettingsIfNeeded(raw)
      if (!raw) return migrateModelSettings({ ...defaultSettings })
    }
    return normalizeSettingsFile(raw)
  } catch {
    return migrateModelSettings({ ...defaultSettings })
  }
}

function trimSettingsFields(input: Partial<AppSettings>): Partial<AppSettings> {
  const out: Partial<AppSettings> = { ...input }
  if (typeof out.openaiBaseUrl === 'string') out.openaiBaseUrl = out.openaiBaseUrl.trim()
  if (typeof out.anthropicBaseUrl === 'string') out.anthropicBaseUrl = out.anthropicBaseUrl.trim()
  if (typeof out.openforuBaseUrl === 'string') out.openforuBaseUrl = out.openforuBaseUrl.trim()
  if (typeof out.openforuModel === 'string') out.openforuModel = out.openforuModel.trim()
  if (typeof out.model === 'string') out.model = out.model.trim()
  if (typeof out.openforuApiKey === 'string') out.openforuApiKey = out.openforuApiKey.trim()
  if (typeof out.ackemcodeBaseUrl === 'string') out.ackemcodeBaseUrl = out.ackemcodeBaseUrl.trim()
  if (typeof out.ackemcodeModel === 'string') out.ackemcodeModel = out.ackemcodeModel.trim()
  if (typeof out.ackemcodeApiKey === 'string') out.ackemcodeApiKey = out.ackemcodeApiKey.trim()
  if (typeof out.llmExtraHeadersJson === 'string') out.llmExtraHeadersJson = out.llmExtraHeadersJson.trim()
  return migrateWorkSettings(out)
}

export function saveSettings(next: Partial<AppSettings>): AppSettings {
  const patch = trimSettingsFields(next)
  const rawOnDisk = readRawSettingsFile(settingsPath())
  const current = loadSettings()
  const merged: SettingsFile = {
    ...defaultSettings,
    ...current,
    ...patch,
    openforuTemperature: clampOpenForUTemperature(
      patch.openforuTemperature ?? current.openforuTemperature ?? defaultSettings.openforuTemperature
    ),
    openforuMaxTokens: OPENFORU_DEFAULT_MAX_TOKENS
  }

  sealSecret({
    merged,
    rawOnDisk,
    currentPlain: current.openaiApiKey,
    patchValue: patch.openaiApiKey,
    plainField: 'openaiApiKey',
    encryptedField: '_encryptedApiKey'
  })
  sealSecret({
    merged,
    rawOnDisk,
    currentPlain: current.ackemcodeApiKey ?? '',
    patchValue: patch.ackemcodeApiKey,
    plainField: 'ackemcodeApiKey',
    encryptedField: '_encryptedAckemcodeApiKey'
  })

  writeSettingsFile(merged)
  const saved = normalizeSettingsFile(merged)
  if ('chatModels' in patch || saved.activeChatModelId !== current.activeChatModelId ||
      saved.workbenchModelId !== current.workbenchModelId ||
      JSON.stringify(saved.chatModels) !== JSON.stringify(current.chatModels)) {
    broadcastToRenderers('models:changed', {
      chatModels: saved.chatModels,
      activeChatModelId: saved.activeChatModelId,
      workbenchModelId: saved.workbenchModelId
    })
  }
  return saved
}
