import { loadSettings } from '../../../../../settings'
import { resolveDataRoot } from '../../../../../paths'
import {
  formatSearchResults,
  type SearchResult
} from '../../../../plugins/builtin/knowledge-presentation/presentation/search.js'
import type { SkillHandler, SkillInvocation, SkillResult } from '../../../types.js'
import { enrichQueryForRecency } from '../../../../plugins/builtin/knowledge-presentation/presentation/recencyContext.js'
import { WEB_SEARCH_MANIFEST } from './manifest.js'
import { runSearchWithProviders } from '../../../../../capabilities/builtin/search/handler'
import { getModelSearchProbeStore } from '../../../../../capabilities/builtin/search/probeStore'
import { resolveActiveChatConnection } from '../../../../../models/connections'

/** 原生搜索优先；无连接/不支持/失败时自动降级外部搜索，行为与旧版兼容。 */
async function execute(invocation: SkillInvocation): Promise<SkillResult> {
  const start = Date.now()
  const rawQuery = typeof invocation.args?.query === 'string' ? invocation.args.query.trim() : ''
  const query = enrichQueryForRecency(rawQuery)

  if (!query) {
    return {
      ok: false,
      output: '未提供搜索关键词',
      error: 'query 为空',
      injectToContext: false,
      events: [],
      durationMs: Date.now() - start
    }
  }

  try {
    const settings = loadSettings()
    const dataRoot = resolveDataRoot(settings)
    const connection = await resolveActiveChatConnection().catch(() => null)
    const outcome = await runSearchWithProviders({
      query,
      connection,
      store: getModelSearchProbeStore(dataRoot),
      filters: {
        allowed_domains: invocation.args?.allowed_domains as string[] | undefined,
        blocked_domains: invocation.args?.blocked_domains as string[] | undefined
      }
    })
    const durationMs = Date.now() - start
    const engine = outcome.provider
    const results = outcome.results
    const output =
      results.length === 0
        ? `【${engine}】未找到与「${query}」相关的结果，请换关键词重试。`
        : `【${engine} 搜索「${query}」】共 ${results.length} 条\n\n${formatSearchResults(results as SearchResult[])}`
    return {
      ok: true,
      output,
      data: {
        query,
        engine,
        degraded: outcome.degraded,
        nativeStatus: outcome.nativeStatus,
        resultCount: results.length,
        results
      },
      injectToContext: true,
      events: [],
      durationMs
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      output: `web-search 未取得结果：${msg}。不得据此编造新闻或声称已经搜索成功。`,
      error: msg,
      injectToContext: false,
      events: [],
      durationMs: Date.now() - start
    }
  }
}

export const webSearchSkill: SkillHandler = {
  manifest: WEB_SEARCH_MANIFEST,
  execute
}
