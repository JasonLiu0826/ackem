import type { CapabilityView } from '../../../shared/capabilities'

export type CapabilityErrorCode =
  | 'capability_unavailable'
  | 'permission_denied'
  | 'approval_required'
  | 'invalid_input'
  | 'timeout'
  | 'provider_error'
  | 'sandbox_error'
  | 'rate_limited'
  | 'cancelled'
  | 'internal'

export interface CapabilityInvokeTrigger {
  type: 'explicit' | 'keyword' | 'semantic' | 'tool_call' | 'event'
  detail: string
}

export interface CapabilityInvokeRequest {
  capabilityId: string
  input: unknown
  trigger: CapabilityInvokeTrigger
  turnId: string
  sessionId: string
  signal?: AbortSignal
  /** 聊天工具调用时附带的用户消息，供 prompt/tool 能力理解上下文 */
  userMessage?: string
}

export interface CapabilityInvokeResult {
  ok: boolean
  output?: string
  data?: unknown
  sources?: Array<{ title: string; url: string; snippet?: string }>
  errorCode?: CapabilityErrorCode
  errorMessage?: string
  durationMs: number
  /** 同轮同参数命中缓存时为 true */
  deduped?: boolean
  auditId?: string
}

export type CapabilityExecutor = (input: {
  view: CapabilityView
  request: CapabilityInvokeRequest
}) => Promise<{ output?: string; data?: unknown; sources?: CapabilityInvokeResult['sources'] }>

export interface CapabilityAuditEvent {
  capabilityId: string
  capabilityVersion?: string
  turnId: string
  sessionId: string
  trigger: CapabilityInvokeTrigger
  ok: boolean
  errorCode?: CapabilityErrorCode
  durationMs: number
  deduped?: boolean
  auditId?: string
  at: string
}
