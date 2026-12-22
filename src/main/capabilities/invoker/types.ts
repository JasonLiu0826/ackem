import type { CapabilityView } from '../../../shared/capabilities'
import type { ApprovalRequest, CapabilityInvokeResult } from '../../../shared/capabilities/approval'

export type { ApprovalRequest, CapabilityInvokeResult }

export type CapabilityErrorCode =
  | 'capability_unavailable'
  | 'permission_denied'
  | 'approval_required'
  | 'trigger_not_allowed'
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
  snapshot?: import('../../extensions/protocols').EngineSnapshot
  signal?: AbortSignal
  /** 聊天工具调用时附带的用户消息，供 prompt/tool 能力理解上下文 */
  userMessage?: string
  /** 同一卡片下的具体动作；参与去重/审批/未知写入区分 */
  operation?: string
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
  operation?: string
  ok: boolean
  errorCode?: CapabilityErrorCode
  durationMs: number
  deduped?: boolean
  auditId?: string
  approvalId?: string
  at: string
}
