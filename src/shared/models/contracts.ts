/**
 * 模型注册的 IPC 契约与 DTO。
 *
 * 主进程与渲染层引用同一份类型；这里不允许出现明文密钥。
 */
import type { ModelKind, ModelProfile } from '../reasoning'
import type { ModelProfileInput } from './registry'

/** 对外暴露的模型视图：密钥只以掩码形式出现。 */
export interface ModelProfileDto extends ModelProfile {
  hasKey: boolean
  /** 例如 `sk-••••e21f`；没有凭证时为 null。 */
  keyMask: string | null
}

export interface ModelsSnapshot {
  profiles: ModelProfileDto[]
  activeChatModelId?: string
  workbenchModelId?: string
  limits: {
    chat: number
    image: number
    total: number
  }
}

export type ModelErrorCode =
  | 'invalid_input'
  | 'slot_limit'
  | 'not_found'
  | 'credential_unavailable'
  | 'test_failed'
  | 'internal'

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ModelErrorCode; message?: string }

export interface ModelUpsertInput {
  profile: ModelProfileInput
  /** 仅当用户填写新密钥时传入；不传表示保持原凭证。 */
  apiKey?: string
}

export interface ModelTestInput {
  id?: string
  kind?: ModelKind
  baseUrl?: string
  model?: string
  apiKey?: string
}

export interface ModelTestResult {
  ok: boolean
  latencyMs?: number
  code?: ModelErrorCode
  message?: string
  /** 模型测试时顺带探测的原生搜索能力 */
  nativeSearch?: 'supported' | 'unsupported' | 'unknown'
  nativeSearchMessage?: string
}

/** IPC 通道名集中定义，避免字符串散落。 */
export const MODEL_IPC = {
  list: 'models:list',
  upsert: 'models:upsert',
  remove: 'models:remove',
  setDefault: 'models:set-default',
  test: 'models:test',
} as const

export type ModelIpcChannel = (typeof MODEL_IPC)[keyof typeof MODEL_IPC]

/** 默认选择的两种作用域。 */
export type ModelDefaultScope = 'chat' | 'workbench'
