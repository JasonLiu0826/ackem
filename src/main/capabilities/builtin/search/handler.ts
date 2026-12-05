import type {
  NativeSearchConnection,
  NativeSearchStatus,
  SearchOutcome,
  SearchResult
} from '../../../../shared/capabilities'
import { externalSearch } from './providers/external'
import { nativeSearch, probeNativeSearch, type NativeProbeResult } from './providers/native'
import type { ModelSearchProbeStore } from './probeStore'

export interface SearchAdapters {
  probe: (connection: NativeSearchConnection, signal?: AbortSignal) => Promise<NativeProbeResult>
  native: (connection: NativeSearchConnection, query: string, signal?: AbortSignal) => Promise<SearchResult[]>
  external: (
    query: string,
    filters?: { allowed_domains?: string[]; blocked_domains?: string[] },
    signal?: AbortSignal
  ) => Promise<SearchResult[]>
}

const DEFAULT_ADAPTERS: SearchAdapters = {
  probe: (connection, signal) => probeNativeSearch(connection, { signal }),
  native: (connection, query, signal) => nativeSearch(connection, query, { signal }),
  external: externalSearch
}

/** 同一连接同一时间只允许一个探测，避免并行 unknown 请求重复打模型接口。 */
const probeInFlight = new Map<string, Promise<NativeProbeResult>>()

function probeOnce(connection: NativeSearchConnection, adapters: SearchAdapters): Promise<NativeProbeResult> {
  const key = `${connection.baseUrl}|${connection.model}`
  const existing = probeInFlight.get(key)
  if (existing) return existing
  const promise = adapters
    .probe(connection)
    .finally(() => {
      probeInFlight.delete(key)
    })
  probeInFlight.set(key, promise)
  return promise
}

/**
 * 搜索多后端选择：
 *   supported 且健康 → 原生
 *   原生失败/无结果 → 标记 degraded，本轮降级外部
 *   unsupported / degraded / 无连接 → 外部
 *   unknown → 先探测一次（有连接时），探测失败按外部处理
 */
export async function runSearchWithProviders(input: {
  query: string
  connection?: NativeSearchConnection | null
  store: ModelSearchProbeStore
  filters?: { allowed_domains?: string[]; blocked_domains?: string[] }
  adapters?: Partial<SearchAdapters>
  signal?: AbortSignal
}): Promise<SearchOutcome> {
  const query = input.query.trim()
  if (!query) throw new Error('搜索词为空')
  if (input.signal?.aborted) throw new Error('搜索已取消')
  const adapters: SearchAdapters = { ...DEFAULT_ADAPTERS, ...input.adapters }
  const connection = input.connection ?? null

  let status: NativeSearchStatus = connection ? input.store.statusFor(connection) : 'unknown'

  // 首次未知：探测放到后台，本次请求先走外部搜索，避免让用户多等一次探测。
  if (connection && status === 'unknown') {
    void probeOnce(connection, adapters)
      .then((probe) => {
        if (probe.status !== 'unknown') {
          input.store.record(connection, probe.status, { latencyMs: probe.latencyMs, error: probe.error })
        }
      })
      .catch(() => {
        /* 探测失败保持 unknown，下次搜索再试 */
      })
  }

  if (connection && status === 'supported' && input.store.isNativeReady(connection)) {
    try {
      const results = await adapters.native(connection, query, input.signal)
      if (results.length > 0) {
        return { results, provider: 'model-native', degraded: false, nativeStatus: 'supported' }
      }
      input.store.markDegraded(connection, '原生搜索未返回带来源的结果')
      status = 'degraded'
    } catch (error) {
      // 用户取消不应被记为“原生搜索降级”
      if (input.signal?.aborted) throw error
      input.store.markDegraded(connection, error instanceof Error ? error.message : String(error))
      status = 'degraded'
    }
  }

  if (input.signal?.aborted) throw new Error('搜索已取消')
  const results = await adapters.external(query, input.filters, input.signal)
  return {
    results,
    provider: 'external-service',
    degraded: status === 'degraded',
    nativeStatus: status
  }
}
