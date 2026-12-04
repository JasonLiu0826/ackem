import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  ModelSearchProbeEntry,
  NativeSearchConnection,
  NativeSearchStatus
} from '../../../../shared/capabilities'

const FILE_NAME = 'model-capabilities.json'
const DEGRADE_MS = 10 * 60 * 1000

const cachedStores = new Map<string, ModelSearchProbeStore>()

/** 按数据根缓存，避免每次搜索都重新读/解析探测状态。 */
export function getModelSearchProbeStore(dataRoot: string): ModelSearchProbeStore {
  const cached = cachedStores.get(dataRoot)
  if (cached) return cached
  const store = new ModelSearchProbeStore(dataRoot)
  cachedStores.set(dataRoot, store)
  return store
}

interface FileShape {
  version: 1
  entries: Record<string, ModelSearchProbeEntry>
}

/**
 * 每个模型配置的原生搜索探测状态。
 *
 * key = sha256(baseUrl|model|sha256(apiKey))：换端点、换模型、换 key 都会自然失效。
 * 只缓存探测结论，不落盘密钥。
 */
export class ModelSearchProbeStore {
  private loaded: FileShape | null = null

  constructor(
    private readonly dataRoot: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  keyFor(connection: NativeSearchConnection): string {
    const keyFingerprint = createHash('sha256').update(connection.apiKey).digest('hex').slice(0, 16)
    const raw = `${connection.baseUrl.trim().replace(/\/+$/, '')}|${connection.model.trim()}|${keyFingerprint}`
    return createHash('sha256').update(raw).digest('hex').slice(0, 32)
  }

  get(connection: NativeSearchConnection): ModelSearchProbeEntry | null {
    return this.load().entries[this.keyFor(connection)] ?? null
  }

  statusFor(connection: NativeSearchConnection): NativeSearchStatus {
    const entry = this.get(connection)
    if (!entry) return 'unknown'
    if (entry.status === 'supported' && entry.degradedUntil) {
      if (new Date(entry.degradedUntil).getTime() > this.now().getTime()) return 'degraded'
      return 'supported'
    }
    return entry.status
  }

  isNativeReady(connection: NativeSearchConnection): boolean {
    const entry = this.get(connection)
    if (!entry || entry.status !== 'supported') return false
    if (entry.degradedUntil && new Date(entry.degradedUntil).getTime() > this.now().getTime()) return false
    return true
  }

  record(
    connection: NativeSearchConnection,
    status: Exclude<NativeSearchStatus, 'degraded'>,
    meta: { latencyMs?: number; error?: string } = {}
  ): ModelSearchProbeEntry {
    const key = this.keyFor(connection)
    const entry: ModelSearchProbeEntry = {
      key,
      baseUrl: connection.baseUrl,
      model: connection.model,
      keyFingerprint: key,
      status,
      checkedAt: this.now().toISOString(),
      latencyMs: meta.latencyMs,
      error: meta.error,
      degradedUntil: undefined
    }
    this.load().entries[key] = entry
    this.persist()
    return entry
  }

  markDegraded(connection: NativeSearchConnection, error?: string): void {
    const key = this.keyFor(connection)
    const entry = this.load().entries[key]
    if (!entry) return
    entry.degradedUntil = new Date(this.now().getTime() + DEGRADE_MS).toISOString()
    entry.error = error
    this.persist()
  }

  private load(): FileShape {
    if (this.loaded) return this.loaded
    const path = this.path()
    if (!existsSync(path)) {
      this.loaded = { version: 1, entries: {} }
      return this.loaded
    }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as FileShape
      this.loaded = parsed && typeof parsed === 'object' && parsed.entries ? parsed : { version: 1, entries: {} }
    } catch {
      this.loaded = { version: 1, entries: {} }
    }
    return this.loaded
  }

  private persist(): void {
    if (!this.loaded) return
    const path = this.path()
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, JSON.stringify(this.loaded, null, 2), 'utf8')
    try {
      renameSync(tmp, path)
    } catch {
      try {
        rmSync(path, { force: true })
      } catch {
        /* ignore */
      }
      renameSync(tmp, path)
    }
  }

  private path(): string {
    return join(this.dataRoot, FILE_NAME)
  }
}
