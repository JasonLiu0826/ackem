import type { NativeSearchConnection, SearchResult } from '../../../../shared/capabilities'
import { runSearchWithProviders } from './handler'
import type { ModelSearchProbeStore } from './probeStore'

export interface SearchCapabilityExecutionResult {
  ok: boolean
  output: string
  data?: Record<string, unknown>
  sources?: SearchResult[]
  error?: string
}

/**
 * 统一搜索能力的独立执行器：不再依赖旧 web-search skill。
 * provider 选择（原生/外部/降级）仍由 handler 负责。
 */
export async function executeSearchCapability(input: {
  dataRoot: string
  args: Record<string, unknown>
  userMessage?: string
  getConnection: () => Promise<NativeSearchConnection | null>
  store: ModelSearchProbeStore
  signal?: AbortSignal
}): Promise<SearchCapabilityExecutionResult> {
  if (input.signal?.aborted) return { ok: false, output: '', error: '搜索已取消' }
  const query =
    (typeof input.args.query === 'string' && input.args.query.trim()) ||
    (input.userMessage ?? '').trim()
  if (!query) return { ok: false, output: '', error: '缺少搜索关键词' }

  try {
    const connection = await input.getConnection().catch(() => null)
    const outcome = await runSearchWithProviders({
      query,
      connection,
      store: input.store,
      signal: input.signal,
      filters: {
        allowed_domains: Array.isArray(input.args.allowed_domains)
          ? (input.args.allowed_domains as string[])
          : undefined,
        blocked_domains: Array.isArray(input.args.blocked_domains)
          ? (input.args.blocked_domains as string[])
          : undefined
      }
    })
    const output =
      outcome.results.length === 0
        ? `未找到与「${query}」相关的结果。`
        : outcome.results
            .map((result, index) => `${index + 1}. ${result.title}\n   ${result.url}\n   ${result.snippet}`)
            .join('\n\n')
    return {
      ok: true,
      output,
      sources: outcome.results,
      data: { query, provider: outcome.provider, degraded: outcome.degraded, nativeStatus: outcome.nativeStatus }
    }
  } catch (error) {
    return { ok: false, output: '', error: error instanceof Error ? error.message : String(error) }
  }
}
