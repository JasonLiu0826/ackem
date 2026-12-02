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
    const key = await modelCredentialStore().resolve(profile.credentialId)
    if (key) return key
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
