/**
 * 主进程侧的凭证解析：把"选中模型 → 密钥"这件事收在一处。
 *
 * 优先用模型自己的凭证；没有则回退旧版全局 openaiApiKey，保证存量用户可用。
 */
import { activeChatProfile, resolveModelSettings } from '../../shared/models'
import type { AppSettings } from '../settings'
import { FileCredentialStore } from './adapters/credentialStore'

let cachedStore: FileCredentialStore | null = null

export function modelCredentialStore(): FileCredentialStore {
  cachedStore ??= new FileCredentialStore()
  return cachedStore
}

/** 聊天请求用的密钥。 */
export async function resolveChatApiKey(settings: AppSettings): Promise<string> {
  const profile = activeChatProfile(settings)
  if (profile?.credentialId) {
    // 已绑定独立凭证的模型不再回退全局 key，避免静默用错凭证
    return (await modelCredentialStore().resolve(profile.credentialId)) ?? ''
  }
  return (settings.openaiApiKey ?? '').trim()
}

/** 工作页内核同步用的模型与密钥（同步读取，供守护进程启动时使用）。 */
export function resolveWorkbenchModel(settings: AppSettings): {
  profile: ReturnType<typeof resolveModelSettings>['models'][number] | null
  apiKey: string | null
} {
  const state = resolveModelSettings(settings)
  const profile =
    state.models.find(
      (item) => item.kind === 'chat' && item.id === settings.workbenchModelId
    ) ?? null
  const key = profile?.credentialId ? modelCredentialStore().resolveSync(profile.credentialId) : null
  return { profile, apiKey: key }
}

/** Snapshot the workbench connection for both intent classification and conversational replies. */
export function workbenchRequestSettings(settings: AppSettings): AppSettings {
  const { profile, apiKey } = resolveWorkbenchModel(settings)
  const independent = settings.ackemcodeIndependentLlm ? (settings.ackemcodeApiKey ?? '').trim() : ''
  // 绑定了独立凭证的模型不允许回退到全局 key，否则会静默用错凭证
  const key = profile?.credentialId ? apiKey || '' : independent || (settings.openaiApiKey ?? '').trim()
  if (!key) throw Error('该模型缺少可用的 API Key，请到「设置 → 模型与 API」重新填写。')
  const model = profile?.model || (independent && settings.ackemcodeModel) || settings.model
  const baseUrl = profile?.baseUrl || (independent && settings.ackemcodeBaseUrl) || settings.openaiBaseUrl
  return {
    ...settings,
    activeChatModelId: profile?.id,
    chatModels: profile ? [profile] : [],
    // 工作页默认 High，而不是聊天的 off
    chatThinkingLevel: settings.workbenchThinkingLevel ?? 'high',
    model,
    openaiBaseUrl: baseUrl,
    openaiApiKey: key,
  }
}
