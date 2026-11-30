// [factStore] — L4 事实库
// 职责：facts.v2.json CRUD、检索、memoirTrust、memoryEcho
// 输入：文件路径
// 输出：MemoryFact 集合操作
// 引用：./taxonomy, ../engine/types, ../engine/ackemParams

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  MEMORY_ECHO_AFF_WEIGHT,
  MEMORY_ECHO_CAP,
  MEMORY_ECHO_SEC_NEGATIVE,
  MEMORY_ECHO_SEC_POSITIVE,
  MOOD_CONGRUENT_BOOST,
  MOOD_CONGRUENT_VALENCE_DIFF,
  MOOD_CONGRUENT_EXTREME_THRESHOLD,
  MOOD_CONGRUENT_EXTREME_BOOST,
  MEMOIR_TRUST_FLOOR,
  CONSOLIDATED_DECAY_LAMBDA,
  CORE_SCORE_THRESHOLD,
  FACT_DEDUP_THRESHOLD,
  RECENCY_BOOST_WINDOW_HOURS,
  RECENCY_BOOST_FACTOR,
  MEMORY_ECHO_ARO_INTENSITY_WEIGHT,
  MEMORY_ECHO_DOM_TRUST_WEIGHT,
  CORE_MEMORY_WEIGHT_THRESHOLD,
  CORE_MEMORY_MAX_COUNT,
  AUTO_COMPACT_RETENTION_DAYS,
  FACTSTORE_WRITE_BUFFER_MS,
  FACT_DEDUP_WEIGHT_BOOST
} from '../engine/ackemParams'

/** Embedding 去重阈值：同 domain + 同 subcategory 时，cosine > 此值视为语义重复 */
const EMBEDDING_DEDUP_THRESHOLD = 0.85
import type { EmotionalContext, MemoryEcho } from '../engine/types'
import type { FactLayer, MemoryFact, MemoryTier } from './semantic/types.js'
import { normalizeConfidence } from '../../shared/confidence'
import {
  countFactsInDb,
  loadFactsFromDb,
  replaceFactsInDb,
  insertFact,
  updateFactInDb,
  deleteFactFromDb
} from '../db/repos/memoryFacts'
import {
  getCurrentAgentId,
  getCurrentInteractionSurface
} from '../social/agents/withAgentContext'
import {
  isInteractionSurface,
  validateProvenance,
  type InteractionSurface
} from './provenance'
import { isPrimaryCompanion } from '../social/agents/guards'
import { searchFactIdsFts } from '../db/repos/fts'
import { getDatabase } from '../db/database'
import { dataRootFromFactsPath } from '../db/paths'
import { CATEGORY_META, type Subcategory, isValidSubcategory } from './taxonomy'
import { cosineSimilarity } from './factEmbeddingCache'
import { emptyFactChangeSet, noteFactChange } from './semantic/changeSet.js'
import type { FactChangeKind, FactChangeSet, FactIndexPendingEntry } from './semantic/types.js'
import { evaluateFactMerge } from './semantic/factMergePolicy.js'
import { canMergeMemoryFact, canReadMemorySources } from './accessScope.js'
import { personalFacts } from './personalFacts.js'
import { getClock } from './temporal/clock.js'

type FactsFile = { version: string; facts: MemoryFact[] }

/**
 * 巩固后的有效衰减 λ。
 *
 * 巩固的语义是「沉淀下来、更耐久」，所以它只应让记忆衰减得更慢，绝不能更快。
 * 旧实现无条件取 CONSOLIDATED_DECAY_LAMBDA(0.003)，于是 λ=0 的 COMMITMENTS
 * （承诺永不遗忘）一旦被巩固，反而开始以约 231 天半衰期衰减，语义被反转。
 * 取 min 后：原本更慢的（0 / 0.001 / 0.003）保持不变，原本更快的（0.05 / 0.1）被减速。
 */
export function effectiveDecayLambda(factLayer: FactLayer | undefined, baseLambda: number): number {
  return factLayer === 'consolidated' ? Math.min(baseLambda, CONSOLIDATED_DECAY_LAMBDA) : baseLambda
}

export function getFactDecayLambda(fact: Pick<MemoryFact, 'subcategory' | 'factLayer'>): number {
  const meta = isValidSubcategory(fact.subcategory) ? CATEGORY_META[fact.subcategory] : undefined
  return effectiveDecayLambda(fact.factLayer, meta?.decayLambda ?? 0.005)
}


function mostRestrictivePrivacy(
  a?: MemoryFact['privacyLevel'],
  b?: MemoryFact['privacyLevel']
): MemoryFact['privacyLevel'] {
  const rank = { normal: 0, intimate: 1, explicit: 2 } as const
  const aa = a ?? 'normal'
  const bb = b ?? 'normal'
  return rank[bb] > rank[aa] ? bb : aa
}

export interface AddFactResult {
  fact: MemoryFact
  isNew: boolean
  mergedWith?: string
}

export class FactStore {
  private facts: MemoryFact[] = []
  private byId = new Map<string, MemoryFact>()
  /** 外部注入的 Embedding 缓存引用（用于去重时查已有事实的 embedding） */
  _embeddingCache?: Map<string, number[]>
  private readonly path: string
  private dirty = false
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  /** Phase 3: DB 可用时走增量写入，不再全表重写 */
  private useDb = false
  private pendingIndexChanges: FactChangeSet = emptyFactChangeSet()
  private pendingIndexEntries: FactIndexPendingEntry[] = []
  private indexProjectionQueued = false

  constructor(filePath: string) {
    this.path = filePath
  }

  /** SQLite dataRoot（memory/facts/... → 项目 data 根目录） */
  getDataRoot(): string {
    return dataRootFromFactsPath(this.path)
  }

  /** O(1) 按 ID 查找事实 */
  getById(id: string): MemoryFact | undefined {
    return this.byId.get(id)
  }

  private get dataRoot(): string {
    return dataRootFromFactsPath(this.path)
  }

  private assertDbWritable(): void {
    if (this.useDb && !getDatabase(this.dataRoot)) throw new Error('MEMORY_DB_UNAVAILABLE')
  }

  load(): void {
    this.flushLegacy()
    const dataRoot = this.dataRoot

    const dbAvailable = getDatabase(dataRoot) !== null
    if (!dbAvailable && process.env.VITEST !== 'true') throw new Error('MEMORY_DB_UNAVAILABLE')
    // An empty but healthy DB is still the production source of truth. Do not
    // switch a new profile into JSON mode until its first fact is written.
    this.useDb = dbAvailable

    const dbCount = countFactsInDb(dataRoot)
    if (dbCount > 0) {
      this.facts = loadFactsFromDb(dataRoot)
      this.rebuildIdIndex()
      this.dirty = false
      this.useDb = true
      return
    }

    if (!existsSync(this.path)) {
      this.facts = []
      this.byId.clear()
      return
    }
    try {
      const j = JSON.parse(readFileSync(this.path, 'utf-8')) as FactsFile
      this.facts = Array.isArray(j.facts) ? j.facts : []
      let migrated = false
      for (const f of this.facts) {
        const n = normalizeConfidence(f.confidence)
        if (n !== f.confidence) {
          f.confidence = n
          migrated = true
        }
      }
      if (this.facts.length > 0) {
        replaceFactsInDb(dataRoot, this.facts)
        // The import may skip tombstoned IDs. Never keep those stale JSON
        // rows active in the in-memory view after the database accepted it.
        if (dbAvailable) this.facts = loadFactsFromDb(dataRoot)
      }
      if (migrated) {
        this.dirty = true
        this.flushLegacy()
      }
    } catch {
      this.facts = []
    }
    this.rebuildIdIndex()
  }

  /** Phase 3: DB 模式下不再需要 persist/flush（增量操作已实时写 DB） */
  private rebuildIdIndex(): void {
    this.byId.clear()
    for (const f of this.facts) {
      this.byId.set(f.id, f)
    }
  }

  private persist(): void {
    if (this.useDb) return // 增量操作已在各方法中直接写 DB
    this.dirty = true
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => this.flushLegacy(), FACTSTORE_WRITE_BUFFER_MS)
  }

  /** 仅用于 JSON 回退模式 */
  private flushLegacy(): void {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null }
    if (!this.dirty) return
    this.dirty = false
    mkdirSync(dirname(this.path), { recursive: true })
    const body: FactsFile = { version: '2.0', facts: this.facts }
    writeFileSync(this.path, JSON.stringify(body, null, 2), 'utf-8')
    // JSON is only a legacy fallback. Never replace a populated ledger-backed
    // database with a possibly stale JSON snapshot after SQLite recovers.
    if (countFactsInDb(this.dataRoot) === 0) replaceFactsInDb(this.dataRoot, this.facts)
  }

  /** 兼容外部调用（如 postChatTurn） */
  flush(): void {
    this.flushLegacy()
  }

  /** SQLite 可用时走增量 DB 写入（导入/批量写入前调用） */
  preferDbWrites(): void {
    if (getDatabase(this.dataRoot)) {
      this.useDb = true
    }
  }

  /** Index projections (Task 10): consume after a write batch. */
  takePendingIndexChanges(): FactChangeSet {
    const out = this.pendingIndexChanges
    this.pendingIndexChanges = emptyFactChangeSet()
    return out
  }

  takePendingIndexEntries(): FactIndexPendingEntry[] {
    const out = this.pendingIndexEntries
    this.pendingIndexEntries = []
    this.pendingIndexChanges = emptyFactChangeSet()
    return out
  }

  private trackIndexChange(kind: FactChangeKind, factId: string): void {
    noteFactChange(this.pendingIndexChanges, kind, factId)
    const revision = this.getById(factId)?.indexRevision ?? 1
    this.pendingIndexEntries.push({ factId, kind, revision })
    this.queueIndexProjection()
  }

  private queueIndexProjection(): void {
    if (!this.useDb || this.indexProjectionQueued) return
    this.indexProjectionQueued = true
    queueMicrotask(() => {
      this.indexProjectionQueued = false
      void import('./semantic/semanticMemory.js').then(({ flushFactStoreIndexProjections }) =>
        flushFactStoreIndexProjections(this).catch(() => undefined)
      )
    })
  }

  /** 移除超过保留期的退役瞬时状态（仅 NOW/PLANS/WORLD），真实记忆永远保留 */
  compactFacts(): number {
    this.assertDbWritable()
    const cutoff = new Date(Date.now() - AUTO_COMPACT_RETENTION_DAYS * 86400000).toISOString()
    // 只物理删除瞬时状态（NOW/PLANS/WORLD），其他退役事实（矛盾检测、降权等）永远保留
    const TRANSIENT_SUBS = new Set(['NOW', 'PLANS', 'WORLD'])
    const toRemove = this.facts.filter(f =>
      f.status !== 'active' &&
      TRANSIENT_SUBS.has(f.subcategory) &&
      new Date(f.updatedAt).getTime() < new Date(cutoff).getTime()
    )
    if (toRemove.length === 0) return 0
    const removeIds = new Set(toRemove.map(f => f.id))
    this.facts = this.facts.filter(f => !removeIds.has(f.id))
    for (const id of removeIds) this.byId.delete(id)
    if (this.useDb) {
      for (const id of removeIds) deleteFactFromDb(this.dataRoot, id)
      for (const id of removeIds) this.trackIndexChange('retired', id)
    } else {
      this.persist()
    }
    return toRemove.length
  }

  listActive(): MemoryFact[] {
    return this.facts.filter((f) => f.status === 'active')
  }

  /** Phase 2：FTS5 关键词检索（DB 可用时） */
  searchByFts(query: string, topK: number, allowedFactIds?: ReadonlySet<string>): MemoryFact[] {
    const dataRoot = dataRootFromFactsPath(this.path)
    const ids = searchFactIdsFts(dataRoot, query, topK, allowedFactIds)
    if (ids.length === 0) return []
    const idSet = new Set(ids)
    return this.listActive().filter((f) => idSet.has(f.id))
  }

  countSharedBondFacts(): number {
    return personalFacts(this).filter(f => f.subcategory === 'OUR_BOND').length
  }

  computeMemoirTrust(): number | null {
    const ours = personalFacts(this).filter(f => f.subcategory === 'OUR_BOND')
    if (ours.length === 0) return null
    let w = 0
    let s = 0
    const now = Date.now()
    for (const f of ours) {
      const days = Math.max(0, (now - new Date(f.createdAt).getTime()) / 86400000)
      const meta = isValidSubcategory(f.subcategory) ? CATEGORY_META[f.subcategory] : null
      const lam = meta?.decayLambda ?? 0.01
      const decay = Math.exp(-lam * days)
      const wgt = f.weight * decay * f.confidence
      w += wgt
      s += f.emotionalContext.trust * wgt
    }
    if (w <= 0) return null
    const raw = s / w
    // 下限保护：防止长期低信任导致 memoir_trust 无限下降
    // 确保"破冰"机制有机会生效（ICE_BREAK_TRUST_THRESHOLD=15）
    return Math.max(raw, MEMOIR_TRUST_FLOOR)
  }

  scoreRelevance(f: MemoryFact, now: number, currentValence?: number, currentAff?: number, queryEmbed?: number[]): number {
    const meta = isValidSubcategory(f.subcategory) ? CATEGORY_META[f.subcategory] : CATEGORY_META.MOOD
    const days = Math.max(0, (now - new Date(f.createdAt).getTime()) / 86400000)
    // consolidated 洞察用更慢的 λ；巩固只减速、不加速
    const lambda = effectiveDecayLambda(f.factLayer, meta.decayLambda)
    const decay = Math.exp(-lambda * days)
    const ei = f.emotionalContext.intensity
    let score =
      f.weight * decay * f.selfRelevance * (1 + ei * 0.5)
    if (
      currentValence !== undefined &&
      Math.abs(f.emotionalContext.valence - currentValence) < MOOD_CONGRUENT_VALENCE_DIFF
    ) {
      // 极端情绪时降低同调加权，防止负向强化螺旋
      // aff < -50 或 aff > 50 时，boost 从 1.5 降到 1.2
      const isExtreme = currentAff !== undefined && Math.abs(currentAff) >= MOOD_CONGRUENT_EXTREME_THRESHOLD
      const boost = isExtreme ? MOOD_CONGRUENT_EXTREME_BOOST : MOOD_CONGRUENT_BOOST
      score *= boost
    }
    // O2: 近因加权 — 最近更新的事实获得额外加成
    const hoursSinceUpdate = (now - new Date(f.updatedAt).getTime()) / 3600000
    if (hoursSinceUpdate < RECENCY_BOOST_WINDOW_HOURS) {
      score *= RECENCY_BOOST_FACTOR
    }
    // Embedding 情绪对齐（可选）：语义层面匹配当前消息和记忆事实
    if (queryEmbed && this._embeddingCache) {
      const factEmbed = this._embeddingCache.get(f.id)
      if (factEmbed && factEmbed.length > 0) {
        const alignment = cosineSimilarity(queryEmbed, factEmbed)
        score *= (1 + alignment * 0.3)
      }
    }
    return score
  }

  searchByTriggers(userMessage: string): MemoryFact[] {
    const m = userMessage.toLowerCase()
    return this.listActive().filter((f) => f.triggers.some((t) => m.includes(t.toLowerCase())))
  }

  selectForInjection(
    budgetChars: number,
    minConfidence: number,
    currentValence?: number,
    opts?: { adultMode?: boolean; allowedIds?: ReadonlySet<string> }
  ): { facts: MemoryFact[]; chars: number } {
    const now = Date.now()
    const includeAdult = opts?.adultMode === true
    const ranked = this.listActive()
      .filter(f => !opts?.allowedIds || opts.allowedIds.has(f.id))
      .filter((f) => f.confidence >= minConfidence)
      .filter((f) => includeAdult || (f.privacyLevel ?? 'normal') === 'normal')
      .map((f) => ({ f, s: this.scoreRelevance(f, now, currentValence) }))
      .sort((a, b) => b.s - a.s)

    const out: MemoryFact[] = []
    let chars = 0
    for (const { f } of ranked) {
      const block = f.summary.length + 40
      if (chars + block > budgetChars) break
      out.push(f)
      chars += block
    }
    return { facts: out, chars }
  }

  computeMemoryEcho(facts: MemoryFact[]): MemoryEcho {
    if (facts.length === 0) return { aff: 0, sec: 0, aro: 0, dom: 0 }
    const now = Date.now()
    let sumW = 0
    let aff = 0
    let sec = 0
    let aro = 0
    let dom = 0
    for (const f of facts) {
      const meta = isValidSubcategory(f.subcategory) ? CATEGORY_META[f.subcategory] : CATEGORY_META.MOOD
      const days = Math.max(0, (now - new Date(f.createdAt).getTime()) / 86400000)
      const decay = Math.exp(-meta.decayLambda * days)
      const w = f.emotionalContext.intensity * decay * f.selfRelevance * (f.weight / 3)
      sumW += w
      aff += f.emotionalContext.valence * w * MEMORY_ECHO_AFF_WEIGHT
      sec += (f.emotionalContext.trust > 50 ? MEMORY_ECHO_SEC_POSITIVE : MEMORY_ECHO_SEC_NEGATIVE) * w
      // O4: 计算 aro（唤醒度=强度×权重）和 dom（支配度=信任/气氛信号）
      aro += f.emotionalContext.intensity * w * MEMORY_ECHO_ARO_INTENSITY_WEIGHT
      const domTrust = f.emotionalContext.trust > 50 ? 0.3 : -0.3
      const domAtm = f.emotionalContext.atmosphere === 'warm' ? 0.2 : f.emotionalContext.atmosphere === 'cool' ? -0.2 : 0
      dom += (domTrust + domAtm) * w * MEMORY_ECHO_DOM_TRUST_WEIGHT
    }
    if (sumW <= 0) return { aff: 0, sec: 0, aro: 0, dom: 0 }
    let ea = aff / sumW
    let es = sec / sumW
    let eAr = aro / sumW
    let eDom = dom / sumW
    ea = Math.max(-MEMORY_ECHO_CAP, Math.min(MEMORY_ECHO_CAP, ea))
    es = Math.max(-MEMORY_ECHO_CAP, Math.min(MEMORY_ECHO_CAP, es))
    eAr = Math.max(-MEMORY_ECHO_CAP, Math.min(MEMORY_ECHO_CAP, eAr))
    eDom = Math.max(-MEMORY_ECHO_CAP, Math.min(MEMORY_ECHO_CAP, eDom))
    return { aff: ea, sec: es, aro: eAr, dom: eDom }
  }

  findSimilarFacts(
    subcategory: string,
    subject: string,
    summary: string,
    threshold?: number,
    ownerAgentId?: string
  ): MemoryFact[] {
    const thresh = threshold ?? FACT_DEDUP_THRESHOLD
    const charSet = (s: string) => {
      const set = new Set<string>()
      for (const ch of s.toLowerCase()) {
        if (ch !== ' ') set.add(ch)
      }
      return set
    }
    const qSet = charSet(`${subject} ${summary}`)
    if (qSet.size < 2) return []
    const owner = ownerAgentId?.trim()

    const results: MemoryFact[] = []
    for (const f of this.facts) {
      if (f.status !== 'active' || f.subcategory !== subcategory) continue
      if (owner) {
        const factOwner = f.ownerAgentId ?? 'default'
        if (owner === 'default') {
          if (factOwner !== 'default') continue
        } else if (factOwner !== owner) {
          continue
        }
      }
      const fSet = charSet(`${f.subject} ${f.summary}`)
      if (fSet.size < 2) continue
      let intersect = 0
      for (const ch of qSet) {
        if (fSet.has(ch)) intersect++
      }
      const union = new Set([...qSet, ...fSet])
      const sim = intersect / union.size
      if (sim >= thresh) results.push(f)
    }
    return results
  }

  getCoreFacts(): MemoryFact[] {
    return this.facts.filter(f => f.status === 'active' && f.tier === 'core')
  }

  promoteToCore(id: string): boolean {
    const f = this.facts.find(x => x.id === id)
    if (!f || f.status !== 'active') return false
    this.assertDbWritable()
    f.tier = 'core'
    f.updatedAt = getClock().now().toISOString()
    this.autoDemoteExcessCores()
    if (this.useDb) {
      updateFactInDb(this.dataRoot, f)
      this.trackIndexChange('updated', id)
    } else {
      this.persist()
    }
    return true
  }

  /** 计算衰减后分数（用于 core 席位竞争和排序） */
  private computeDecayedScore(f: MemoryFact): number {
    const now = Date.now()
    const days = Math.max(0, (now - new Date(f.createdAt).getTime()) / 86400000)
    const lambda = getFactDecayLambda(f)
    return f.weight * Math.exp(-lambda * days) * f.selfRelevance
  }

  autoDemoteExcessCores(): void {
    this.assertDbWritable()
    const cores = this.facts.filter(f => f.status === 'active' && f.tier === 'core')
    if (cores.length <= CORE_MEMORY_MAX_COUNT) return
    // 按 decayedScore 排序（而非裸 weight），僵尸核心记忆优胜劣汰
    cores.sort((a, b) => this.computeDecayedScore(a) - this.computeDecayedScore(b))
    const toDemote = cores.slice(0, cores.length - CORE_MEMORY_MAX_COUNT)
    for (const f of toDemote) {
      f.tier = 'archival'
      f.updatedAt = getClock().now().toISOString()
      if (this.useDb) {
        updateFactInDb(this.dataRoot, f)
      }
    }
  }

  private findSimilarFact(
    subcategory: string,
    subject: string,
    summary: string,
    domain?: string,
    embedding?: number[],
    embeddingCache?: Map<string, number[]>,
    ownerAgentId?: string,
    allowed?: (fact: MemoryFact) => boolean
  ): MemoryFact | null {
    const charSet = (s: string) => {
      const set = new Set<string>()
      for (const ch of s.toLowerCase()) {
        if (ch !== ' ') set.add(ch)
      }
      return set
    }
    const qSet = charSet(`${subject} ${summary}`)
    if (qSet.size < 2 && !embedding) return null
    const owner = ownerAgentId?.trim()

    let bestMatch: MemoryFact | null = null
    let bestSim = 0

    for (const f of this.facts) {
      if (allowed && !allowed(f)) continue
      if (f.status !== 'active' || f.subcategory !== subcategory) continue
      if (domain && f.domain !== domain) continue  // 同 domain 约束
      if (owner) {
        const factOwner = f.ownerAgentId ?? 'default'
        if (owner === 'default') {
          if (factOwner !== 'default') continue
        } else if (factOwner !== owner) {
          continue
        }
      }

      // Embedding 去重（优先，语义更准）
      if (embedding && embeddingCache) {
        const fEmbed = embeddingCache.get(f.id)
        if (fEmbed) {
          const cosine = cosineSimilarity(embedding, fEmbed)
          if (cosine >= EMBEDDING_DEDUP_THRESHOLD) {
            return f  // 高置信直接返回
          }
        }
      }

      // Jaccard 去重（兜底）
      const fSet = charSet(`${f.subject} ${f.summary}`)
      if (fSet.size < 2) continue
      let intersect = 0
      for (const ch of qSet) {
        if (fSet.has(ch)) intersect++
      }
      const union = new Set([...qSet, ...fSet])
      const sim = intersect / union.size
      if (sim >= FACT_DEDUP_THRESHOLD && sim > bestSim) {
        bestMatch = f
        bestSim = sim
      }
    }
    return bestMatch
  }

  /** 详细版：返回 AddFactResult（含 isNew/mergedWith），用于 ingest 管线 */
  addFactDetailed(raw: {
    domain: string
    subcategory: string
    subject: string
    summary: string
    weight?: number
    confidence?: number
    selfRelevance?: number
    triggers?: string[]
    sourceSessionId: string
    sourceTurnIndex: number
    emotionalContext: EmotionalContext
    derivedFrom?: string[]
    factLayer?: FactLayer
    embedding?: number[]
    privacyLevel?: MemoryFact['privacyLevel']
    sensitivity?: MemoryFact['sensitivity']
    ageMeta?: { age: number; birthdayMMDD?: string; birthYear?: number; recordedAt: string; isEstimate: boolean }
    ownerAgentId?: string
    interactionSurface?: MemoryFact['interactionSurface']
    counterpartyKind?: MemoryFact['counterpartyKind']
    counterpartyId?: string | null
    involvesUser?: boolean
    occurredAt?: string
    scheduledFor?: string
    contextJson?: Record<string, unknown>
    sourceEventIds?: string[]
  }): AddFactResult {
    return this._addFactImpl(raw)
  }

  /** 向后兼容：返回 MemoryFact，用于测试和旧调用方 */
  addFact(raw: {
    domain: string
    subcategory: string
    subject: string
    summary: string
    weight?: number
    confidence?: number
    selfRelevance?: number
    triggers?: string[]
    sourceSessionId: string
    sourceTurnIndex: number
    emotionalContext: EmotionalContext
    derivedFrom?: string[]
    factLayer?: FactLayer
    privacyLevel?: MemoryFact['privacyLevel']
    sensitivity?: MemoryFact['sensitivity']
  }): MemoryFact {
    return this._addFactImpl(raw).fact
  }

  private _addFactImpl(raw: {
    domain: string
    subcategory: string
    subject: string
    summary: string
    weight?: number
    confidence?: number
    selfRelevance?: number
    triggers?: string[]
    sourceSessionId: string
    sourceTurnIndex: number
    emotionalContext: EmotionalContext
    derivedFrom?: string[]
    factLayer?: FactLayer
    embedding?: number[]
    privacyLevel?: MemoryFact['privacyLevel']
    sensitivity?: MemoryFact['sensitivity']
    ageMeta?: { age: number; birthdayMMDD?: string; birthYear?: number; recordedAt: string; isEstimate: boolean }
    ownerAgentId?: string
    interactionSurface?: string
    counterpartyKind?: string
    counterpartyId?: string | null
    involvesUser?: boolean
    occurredAt?: string
    scheduledFor?: string
    contextJson?: Record<string, unknown>
    sourceEventIds?: string[]
  }): AddFactResult {
    this.assertDbWritable()
    const sub = raw.subcategory as Subcategory
    const meta = isValidSubcategory(sub) ? CATEGORY_META[sub] : CATEGORY_META.MOOD
    const now = getClock().now().toISOString()
    const incomingConfidence = normalizeConfidence(raw.confidence ?? meta.defaultConfidence)
    const scopeDb = this.useDb ? getDatabase(this.dataRoot) : null
    const incomingSources = raw.sourceEventIds ?? []
    if (scopeDb && !canReadMemorySources(scopeDb, incomingSources)) throw Error('Memory source access revoked')
    const compatible = (f: MemoryFact) => !raw.derivedFrom?.length && (!scopeDb || canMergeMemoryFact(scopeDb, f.id, f.sourceSessionId, incomingSources))

    // O1: 事实去重 — Embedding + Jaccard 双条件（同 owner 内）
    const dedupeOwner = raw.ownerAgentId ?? getCurrentAgentId()
    const existing = this.findSimilarFact(
      sub,
      raw.subject,
      raw.summary,
      raw.domain,
      raw.embedding,
      this._embeddingCache,
      dedupeOwner,
      compatible
    )
    if (existing) {
      Object.assign(existing, {
        weight: Math.max(existing.weight, raw.weight ?? meta.defaultWeight) + FACT_DEDUP_WEIGHT_BOOST,
        confidence: Math.max(normalizeConfidence(existing.confidence), incomingConfidence),
        triggers: [...new Set([...existing.triggers, ...(raw.triggers ?? [])])],
        summary: raw.summary.length > existing.summary.length ? raw.summary : existing.summary,
        emotionalContext: raw.emotionalContext,
        privacyLevel: mostRestrictivePrivacy(existing.privacyLevel, raw.privacyLevel),
        sensitivity: existing.sensitivity === 'avoid' || raw.sensitivity === 'avoid' ? 'avoid' : 'normal',
        updatedAt: now,
        updateTrail: [...existing.updateTrail, now]
      })
      if (!existing.tier || existing.tier !== 'core') {
        if (existing.weight >= CORE_MEMORY_WEIGHT_THRESHOLD) {
          existing.tier = 'core'
          this.autoDemoteExcessCores()
        }
      }
      if (this.useDb) {
        updateFactInDb(this.dataRoot, existing)
      } else {
        this.persist()
      }
      this.trackIndexChange('updated', existing.id)
      return { fact: existing, isNew: false, mergedWith: existing.id }
    }

    const policyDecision = evaluateFactMerge(this.listActive().filter(compatible), raw, { ownerAgentId: dedupeOwner })
    if (policyDecision.action === 'update') {
      const target = this.byId.get(policyDecision.targetId)
      if (target) {
        Object.assign(target, policyDecision.patch)
        if (target.tier === 'core') this.autoDemoteExcessCores()
        if (this.useDb) updateFactInDb(this.dataRoot, target)
        else this.persist()
        this.trackIndexChange('updated', target.id)
        return { fact: target, isNew: false, mergedWith: target.id }
      }
    }

    // 溯源：显式入参 > ALS 当前场景 > primary/social 默认
    const agentId = raw.ownerAgentId ?? getCurrentAgentId()
    const fromAls = getCurrentInteractionSurface()
    const rawSurface = raw.interactionSurface
    const interactionSurface: InteractionSurface = isInteractionSurface(rawSurface)
      ? rawSurface
      : fromAls ?? (isPrimaryCompanion(agentId) ? 'desktop_main' : 'social_private')
    const counterpartyKind =
      raw.counterpartyKind ?? (interactionSurface === 'import' ? 'none' : 'user')
    const involvesUser =
      raw.involvesUser ??
      (interactionSurface !== 'import' &&
        interactionSurface !== 'system' &&
        interactionSurface !== 'social_tick')

    validateProvenance(agentId, {
      ownerAgentId: agentId,
      interactionSurface,
      counterpartyKind: (counterpartyKind as 'user' | 'agent' | 'group' | 'none' | 'system') ?? 'user',
      counterpartyId: raw.counterpartyId ?? null,
      involvesUser,
    })

    const fact: MemoryFact = {
      id: randomUUID(),
      domain: raw.domain,
      subcategory: raw.subcategory,
      subject: raw.subject,
      summary: raw.summary,
      weight: raw.weight ?? meta.defaultWeight,
      confidence: incomingConfidence,
      status: 'active',
      emotionalContext: raw.emotionalContext,
      selfRelevance: raw.selfRelevance ?? meta.selfRelevance,
      triggers: raw.triggers ?? [],
      updateTrail: [now],
      sourceSessionId: raw.sourceSessionId,
      sourceTurnIndex: raw.sourceTurnIndex,
      createdAt: now,
      updatedAt: now,
      derivedFrom: raw.derivedFrom,
      factLayer: raw.factLayer ?? 'raw',
      tier: raw.factLayer === 'consolidated' ? 'core' : undefined,
      privacyLevel: raw.privacyLevel ?? 'normal',
      sensitivity: raw.sensitivity ?? 'normal',
      ageMeta: raw.ageMeta,
      ownerAgentId: agentId,
      interactionSurface,
      counterpartyKind,
      counterpartyId: raw.counterpartyId ?? null,
      involvesUser,
      occurredAt: raw.occurredAt,
      scheduledFor: raw.scheduledFor,
      contextJson: incomingSources.length ? { ...raw.contextJson, sourceEventIds: incomingSources } : raw.contextJson,
    }
    // B: 自动提升——高权重事实自动成为核心记忆
    if (!fact.tier && fact.weight >= CORE_MEMORY_WEIGHT_THRESHOLD) {
      fact.tier = 'core'
      this.autoDemoteExcessCores()
    }
    this.facts.push(fact)
    this.byId.set(fact.id, fact)
    if (this.useDb) {
      insertFact(this.dataRoot, fact)
    } else {
      this.persist()
    }
    this.trackIndexChange('inserted', fact.id)
    return { fact, isNew: true }
  }

  updateFact(
    id: string,
    patch: Partial<Pick<MemoryFact, 'summary' | 'weight' | 'confidence' | 'triggers' | 'sensitivity' | 'tier' | 'privacyLevel'>>
  ): boolean {
    const f = this.facts.find((x) => x.id === id)
    if (!f) return false
    this.assertDbWritable()
    const normalized = patch.confidence !== undefined
      ? { ...patch, confidence: normalizeConfidence(patch.confidence) }
      : patch
    if (normalized.privacyLevel) {
      normalized.privacyLevel = mostRestrictivePrivacy(f.privacyLevel, normalized.privacyLevel)
    }
    Object.assign(f, normalized, { updatedAt: getClock().now().toISOString() })
    if (this.useDb) {
      updateFactInDb(this.dataRoot, f)
    } else {
      this.persist()
    }
    this.trackIndexChange('updated', id)
    return true
  }

  retireFact(id: string): boolean {
    const f = this.facts.find((x) => x.id === id)
    if (!f) return false
    this.assertDbWritable()
    f.status = 'retired'
    f.updatedAt = getClock().now().toISOString()
    if (this.useDb) {
      updateFactInDb(this.dataRoot, f)
    } else {
      this.persist()
    }
    this.trackIndexChange('retired', id)
    return true
  }

  /** 名字降权：新增名字时，同 subject 的旧名字 weight-1 */
  downgradeNameFacts(subject: string): void {
    this.assertDbWritable()
    for (const f of personalFacts(this)) {
      if (
        f.subcategory === 'BASIC_PROFILE' &&
        (f.subject === '用户姓名' || f.subject === '用户昵称') &&
        f.subject === subject &&
        f.weight > 0 &&
        f.status === 'active'
      ) {
        f.weight = Math.max(0, f.weight - 1)
        f.updatedAt = getClock().now().toISOString()
        if (this.useDb) {
          updateFactInDb(this.dataRoot, f)
        }
      }
    }
    if (!this.useDb) this.persist()
  }

  autoRetireExpired(): void {
    this.assertDbWritable()
    const now = Date.now()
    for (const f of this.facts) {
      if (f.status !== 'active') continue
      const meta = isValidSubcategory(f.subcategory as string) ? CATEGORY_META[f.subcategory as Subcategory] : null
      const days = meta?.autoRetireDays
      if (!days) continue
      const age = (now - new Date(f.createdAt).getTime()) / 86400000
      if (age >= days && ['NOW', 'PLANS', 'WORLD'].includes(f.subcategory)) {
        f.status = 'retired'
        f.updatedAt = getClock().now().toISOString()
        if (this.useDb) {
          updateFactInDb(this.dataRoot, f)
          this.trackIndexChange('retired', f.id)
        }
      }
    }
    if (!this.useDb) this.persist()
  }
}

export function defaultFactsPath(dataRoot: string): string {
  return join(dataRoot, 'memory', 'facts', 'facts.v2.json')
}
