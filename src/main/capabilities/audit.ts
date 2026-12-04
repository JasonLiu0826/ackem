import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { CapabilityAuditEvent } from './invoker/types'

export interface CapabilityAuditRecord extends CapabilityAuditEvent {
  kind: 'capability.invoke'
}

/**
 * 轻量审计落盘：一行一个 JSON，便于 grep/统计；写失败不影响主流程。
 * 敏感信息（参数、密钥）不落盘，只记录能力/触发/结果/耗时。
 */
export function appendCapabilityAudit(dataRoot: string, event: CapabilityAuditEvent): void {
  try {
    const dir = join(dataRoot, 'capabilities')
    mkdirSync(dir, { recursive: true })
    const record: CapabilityAuditRecord = { kind: 'capability.invoke', ...event }
    appendFileSync(join(dir, 'audit.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')
  } catch {
    /* 审计失败不阻塞能力执行 */
  }
}
