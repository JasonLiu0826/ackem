import { runSharedWebSearch } from '../../../../ackemcode/webSearch'
import type { SearchResult } from '../../../../../shared/capabilities'

/**
 * 外部搜索 provider：复用 AckemCode 已有的 web-search 服务商与配置，
 * 不在这里解析搜索 HTML，也不直接读密钥。
 */
export async function externalSearch(
  query: string,
  filters?: { allowed_domains?: string[]; blocked_domains?: string[] }
): Promise<SearchResult[]> {
  const q = query.trim()
  if (!q) return []
  const result = await runSharedWebSearch({ query: q, ...filters })
  if (!result.ok) throw new Error(result.output)
  return (result.hits ?? []).map((hit) => ({
    title: hit.title,
    url: hit.url,
    snippet: hit.snippet ?? ''
  }))
}
