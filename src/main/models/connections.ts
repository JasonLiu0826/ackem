import { activeChatProfile, resolveModelSettings } from '../../shared/models'
import type { ModelTestInput } from '../../shared/models'
import type { NativeSearchConnection } from '../../shared/capabilities'
import { loadSettings } from '../settings'
import { modelCredentialStore } from './credentials'

async function keyForProfile(
  credentialId: string | undefined,
  fallbackKey: string | undefined
): Promise<string> {
  if (credentialId) return (await modelCredentialStore().resolve(credentialId)) ?? ''
  return (fallbackKey ?? '').trim()
}

/** 当前选中的聊天模型连接；缺失 key/model 时返回 null（搜索会走外部 provider）。 */
export async function resolveActiveChatConnection(): Promise<NativeSearchConnection | null> {
  const settings = loadSettings()
  const profile = activeChatProfile(settings)
  if (!profile?.baseUrl || !profile.model) return null
  const apiKey = await keyForProfile(profile.credentialId, settings.openaiApiKey)
  if (!apiKey) return null
  return {
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey,
    style: profile.reasoning.style
  }
}

/** 模型测试弹窗里用户填写的连接（可能尚未保存）。 */
export async function resolveConnectionForTest(
  input: ModelTestInput
): Promise<NativeSearchConnection | null> {
  const settings = loadSettings()
  const state = resolveModelSettings(settings)
  const profile = input.id ? state.models.find((item) => item.id === input.id) : undefined
  const baseUrl = input.baseUrl?.trim() || profile?.baseUrl || ''
  const model = input.model?.trim() || profile?.model || ''
  if (!baseUrl || !model) return null
  const apiKey =
    input.apiKey?.trim() ||
    (await keyForProfile(profile?.credentialId, settings.openaiApiKey))
  if (!apiKey) return null
  return {
    baseUrl,
    model,
    apiKey,
    style: profile?.reasoning.style
  }
}
