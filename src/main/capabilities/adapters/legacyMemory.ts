import { FactStore, defaultFactsPath } from '../../memory/factStore'

export interface MemoryRecallItem {
  id: string
  subject: string
  summary: string
  confidence: number
}

/**
 * 过渡期记忆端口：复用现有 FactStore（SQLite 优先、JSON 兜底）。
 * 能力层只拿到 remember/recall 两个动作，不直接依赖记忆引擎实现。
 */
export function rememberMemoryFact(dataRoot: string, content: string): { id: string; summary: string } {
  const summary = content.trim()
  if (!summary) throw new Error('记忆内容为空')
  const store = new FactStore(defaultFactsPath(dataRoot))
  store.load()
  const fact = store.addFact({
    domain: 'DAILY_LIFE',
    subcategory: 'NOW',
    subject: '用户',
    summary,
    confidence: 0.8,
    sourceSessionId: 'capability',
    sourceTurnIndex: 0,
    emotionalContext: {
      valence: 0,
      intensity: 0.4,
      relStage: 'STRANGER',
      trust: 50,
      atmosphere: 'CALM'
    } as never
  })
  return { id: fact.id, summary: fact.summary }
}

export function recallMemoryFacts(dataRoot: string, query: string, limit = 8): MemoryRecallItem[] {
  const q = query.trim()
  if (!q) return []
  const store = new FactStore(defaultFactsPath(dataRoot))
  store.load()
  const byFts = store.searchByFts(q, limit)
  const fallback =
    byFts.length > 0
      ? byFts
      : store
          .listActive()
          .filter((fact) => fact.summary.includes(q) || fact.subject.includes(q))
          .slice(0, limit)
  const seen = new Set<string>()
  return fallback
    .filter((fact) => {
      if (seen.has(fact.id)) return false
      seen.add(fact.id)
      return true
    })
    .map((fact) => ({
      id: fact.id,
      subject: fact.subject,
      summary: fact.summary,
      confidence: fact.confidence
    }))
}
