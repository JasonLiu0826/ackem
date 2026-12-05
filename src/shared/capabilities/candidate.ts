/** 能力候选箱：把“值得做成能力”的线索先收集，不直接注册执行。 */

export type CapabilityIdeaStatus = 'new' | 'accepted' | 'rejected'

export interface CapabilityIdea {
  id: string
  title: string
  description: string
  domain: string
  reason: string
  evidenceCount: number
  lastSeenAt: string
  status: CapabilityIdeaStatus
  createdAt: string
  updatedAt: string
}

export interface CapabilityIdeaInput {
  title: string
  description?: string
  domain?: string
  reason?: string
  evidenceCount?: number
}
