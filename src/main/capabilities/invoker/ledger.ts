import { createHash } from 'node:crypto'
import type { CapabilityInvokeResult } from './types'

interface TurnLedger {
  executions: Map<string, Map<string, CapabilityInvokeResult>>
}

/**
 * 单轮执行账本：同轮、同能力、同参数默认只执行一次。
 * 不同参数（例如两次不同关键词搜索）允许执行；allowRepeatPerTurn 的能力完全绕过去重。
 */
export class ExecutionLedger {
  private turns = new Map<string, TurnLedger>()
  private closedTurns = new Set<string>()
  private closedOrder: string[] = []
  private static readonly MAX_CLOSED = 1000

  /** 新一轮：若该 turn 已关闭，保持关闭；调用方应使用新 turnId。 */
  beginTurn(turnId: string): void {
    if (!this.turns.has(turnId)) this.turns.set(turnId, { executions: new Map() })
  }

  isClosed(turnId: string): boolean {
    return this.closedTurns.has(turnId)
  }

  lookup(turnId: string, capabilityId: string, inputHash: string): CapabilityInvokeResult | null {
    if (this.closedTurns.has(turnId)) return null
    return this.turns.get(turnId)?.executions.get(capabilityId)?.get(inputHash) ?? null
  }

  record(turnId: string, capabilityId: string, inputHash: string, result: CapabilityInvokeResult): void {
    // 轮次关闭后迟到结果不能重建账本
    if (this.closedTurns.has(turnId)) return
    const turn = this.turns.get(turnId) ?? { executions: new Map() }
    const byHash = turn.executions.get(capabilityId) ?? new Map<string, CapabilityInvokeResult>()
    byHash.set(inputHash, result)
    turn.executions.set(capabilityId, byHash)
    this.turns.set(turnId, turn)
  }

  finishTurn(turnId: string): void {
    if (!this.closedTurns.has(turnId)) {
      this.closedTurns.add(turnId)
      this.closedOrder.push(turnId)
      while (this.closedOrder.length > ExecutionLedger.MAX_CLOSED) {
        const oldest = this.closedOrder.shift()
        if (oldest) this.closedTurns.delete(oldest)
      }
    }
    this.turns.delete(turnId)
  }

  clear(): void {
    this.turns.clear()
    this.closedTurns.clear()
    this.closedOrder = []
  }
}

/** 稳定序列化输入并取哈希（对象 key 顺序不影响结果）。 */
export function hashInvokeInput(input: unknown): string {
  return createHash('sha256').update(stableStringify(input)).digest('hex').slice(0, 24)
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}
