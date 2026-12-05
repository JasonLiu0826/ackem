/** 能力调用结果与单次审批的跨进程 DTO（主进程/预加载/渲染层共用）。 */

export interface ApprovalRequest {
  approvalId: string
  capabilityId: string
  capabilityVersion: string
  operationHash: string
  turnId: string
  sessionId: string
  summary: string
  expiresAt: string
}

export interface CapabilityInvokeResult {
  ok: boolean
  output?: string
  data?: unknown
  sources?: Array<{ title: string; url: string; snippet?: string }>
  errorCode?: string
  errorMessage?: string
  durationMs: number
  deduped?: boolean
  auditId?: string
  approvalRequest?: ApprovalRequest
}
