/**
 * 主聊天请求的推理参数装配。
 *
 * 唯一入口：所有需要思考参数的请求（首轮、工具后答、续写、搜索综合）
 * 都从这里取，避免某一处漏传导致行为不一致。
 */
import type { AppSettings } from '../settings'
import { activeChatProfile } from '../../shared/models'
import { buildReasoningParams, type ReasoningRequestParams } from '../../shared/reasoning'
import type { ModelProfile, ReasoningLevel } from '../../shared/reasoning'

export interface ChatReasoning {
  profile: ModelProfile | null
  /** 生效档位（已按模型能力折叠）。 */
  level: ReasoningLevel
  params: ReasoningRequestParams
}

/** 解析当前主聊天使用的模型与档位。 */
export function resolveChatReasoning(settings: AppSettings): ChatReasoning {
  const profile = activeChatProfile(settings)
  if (!profile || profile.kind !== 'chat') {
    return { profile: null, level: 'off', params: {} }
  }
  const requested = settings.chatThinkingLevel ?? 'off'
  return {
    profile,
    level: requested,
    params: buildReasoningParams(profile.reasoning, requested),
  }
}

/** 便捷入口：只要请求体参数。 */
export function chatReasoningParams(settings: AppSettings): ReasoningRequestParams {
  return resolveChatReasoning(settings).params
}

/**
 * 把"当前选中的模型"投影到一份请求用设置上。
 *
 * 请求装配只认这份设置，因此换模型不需要改任何调用点的结构：
 * URL 与 model 都从模型槽位来，其余字段（密钥、超时、输出上限）保持不变。
 */
export function chatRequestSettings(settings: AppSettings): AppSettings {
  const profile = activeChatProfile(settings)
  if (!profile || profile.kind !== 'chat') return settings
  return {
    ...settings,
    model: profile.model || settings.model,
    openaiBaseUrl: profile.baseUrl || settings.openaiBaseUrl,
  }
}
