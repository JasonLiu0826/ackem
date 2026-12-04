import type { MemoryRecallItem } from '../../adapters/legacyMemory'

export interface MemoryCapabilityPort {
  remember(content: string): { id: string; summary: string }
  recall(query: string, limit?: number): MemoryRecallItem[]
}

export interface MemoryExecutionResult {
  ok: boolean
  output: string
  data?: Record<string, unknown>
  error?: string
}

export function executeMemoryAction(
  port: MemoryCapabilityPort,
  args: Record<string, unknown>
): MemoryExecutionResult {
  const action = String(args.action ?? 'recall')
  if (action === 'remember') {
    const content = typeof args.content === 'string' ? args.content : ''
    if (!content.trim()) return { ok: false, output: '', error: '缺少要记住的内容' }
    try {
      const fact = port.remember(content)
      return { ok: true, output: `记住了：${fact.summary}`, data: { action, fact } }
    } catch (error) {
      return { ok: false, output: '', error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (action !== 'recall') return { ok: false, output: '', error: `未知记忆动作：${action}` }
  const query = typeof args.query === 'string' ? args.query : ''
  if (!query.trim()) return { ok: false, output: '', error: '缺少要回忆的关键词' }
  const items = port.recall(query, typeof args.limit === 'number' ? args.limit : undefined)
  if (items.length === 0) return { ok: true, output: `没有找到与「${query}」相关的记忆。`, data: { action, items: [] } }
  return {
    ok: true,
    output: items.map((item) => `· ${item.summary}`).join('\n'),
    data: { action, items }
  }
}
