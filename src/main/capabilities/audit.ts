import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { CapabilityAuditEvent } from './invoker/types'

export interface CapabilityAuditRecord extends CapabilityAuditEvent {
  kind: 'capability.invoke'
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024

/**
 * 轻量审计落盘：一行一个 JSON，便于 grep/统计；写失败不影响主流程。
 * 敏感信息（参数、密钥）不落盘，只记录能力/触发/结果/耗时。
 * P1：超过阈值时轮转为 audit.jsonl.1（保留上一份，避免无限增长）。
 */
export function appendCapabilityAudit(
  dataRoot: string,
  event: CapabilityAuditEvent,
  options: { maxBytes?: number } = {}
): void {
  try {
    const dir = join(dataRoot, 'capabilities')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'audit.jsonl')
    rotateIfNeeded(path, options.maxBytes ?? DEFAULT_MAX_BYTES)
    const record: CapabilityAuditRecord = { kind: 'capability.invoke', ...event }
    appendFileSync(path, `${JSON.stringify(record)}\n`, 'utf8')
  } catch {
    /* 审计失败不阻塞能力执行 */
  }
}

function rotateIfNeeded(path: string, maxBytes: number): void {
  if (maxBytes <= 0 || !existsSync(path)) return
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    return
  }
  if (size < maxBytes) return
  const rotated = `${path}.1`
  try {
    rmSync(rotated, { force: true })
    renameSync(path, rotated)
  } catch {
    /* 轮转失败时继续追加，不丢当前记录 */
  }
}
