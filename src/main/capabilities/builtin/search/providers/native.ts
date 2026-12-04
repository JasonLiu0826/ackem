import type {
  NativeSearchConnection,
  NativeSearchStatus,
  SearchResult
} from '../../../../../shared/capabilities'

/**
 * 模型原生搜索 provider。
 *
 * 契约：使用当前模型 API 的“服务端搜索工具”完成一次搜索并返回带来源的结果。
 * 不同厂商/网关的参数形态不同，这里按 style 选择已知形态：
 * - anthropic：/messages + tools:[{ type: 'web_search_20250305', name: 'web_search' }]
 * - 其他（OpenAI 兼容）：/chat/completions + tools:[{ type: 'web_search' }]
 *
 * 若接口拒绝该工具，探测结果为 unsupported，自动降级到外部搜索；
 * 后续接入新厂商只需扩展 payload/parse，不改能力层。
 */

const DEFAULT_TIMEOUT_MS = 20_000
const PROBE_TIMEOUT_MS = 15_000
const PROBE_QUERY = 'Ackem 搜索能力探测：请用一句话回答今天的日期，并附上一个来源链接。'

type FetchLike = typeof fetch

export interface NativeProbeResult {
  status: 'supported' | 'unsupported' | 'unknown'
  latencyMs: number
  error?: string
}

function isAnthropic(connection: NativeSearchConnection): boolean {
  const style = (connection.style ?? '').toLowerCase()
  if (style.includes('anthropic')) return true
  return /anthropic|claude/i.test(`${connection.baseUrl} ${connection.model}`)
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}${path}`
}

function buildHeaders(connection: NativeSearchConnection): Record<string, string> {
  if (isAnthropic(connection)) {
    return {
      'content-type': 'application/json',
      'x-api-key': connection.apiKey,
      'anthropic-version': '2023-06-01'
    }
  }
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${connection.apiKey}`
  }
}

function buildProbePayload(connection: NativeSearchConnection): { path: string; body: Record<string, unknown> } {
  if (isAnthropic(connection)) {
    return {
      path: '/messages',
      body: {
        model: connection.model,
        max_tokens: 64,
        messages: [{ role: 'user', content: PROBE_QUERY }],
        tools: [{ type: 'web_search_20250305', name: 'web_search' }]
      }
    }
  }
  return {
    path: '/chat/completions',
    body: {
      model: connection.model,
      max_tokens: 64,
      messages: [{ role: 'user', content: PROBE_QUERY }],
      tools: [{ type: 'web_search' }]
    }
  }
}

function buildSearchPayload(
  connection: NativeSearchConnection,
  query: string
): { path: string; body: Record<string, unknown> } {
  const prompt = `搜索并回答：${query}\n请给出简洁要点，并附上 1–5 个来源链接。`
  if (isAnthropic(connection)) {
    return {
      path: '/messages',
      body: {
        model: connection.model,
        max_tokens: 1024,
        messages: [{ role: 'user', content: prompt }],
        tools: [{ type: 'web_search_20250305', name: 'web_search' }]
      }
    }
  }
  return {
    path: '/chat/completions',
    body: {
      model: connection.model,
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
      tools: [{ type: 'web_search' }]
    }
  }
}

export async function probeNativeSearch(
  connection: NativeSearchConnection,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<NativeProbeResult> {
  const startedAt = Date.now()
  const fetchImpl = options.fetchImpl ?? fetch
  const { path, body } = buildProbePayload(connection)
  try {
    const response = await fetchImpl(joinUrl(connection.baseUrl, path), {
      method: 'POST',
      headers: buildHeaders(connection),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? PROBE_TIMEOUT_MS)
    })
    const latencyMs = Date.now() - startedAt
    const text = await response.text()
    if (!response.ok) {
      return {
        status: 'unsupported',
        latencyMs,
        error: text.slice(0, 300)
      }
    }
    const urls = extractUrls(text)
    return urls.length > 0
      ? { status: 'supported', latencyMs }
      : { status: 'unsupported', latencyMs, error: '模型接口未返回带来源的搜索结果' }
  } catch (error) {
    return {
      status: 'unknown',
      latencyMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function nativeSearch(
  connection: NativeSearchConnection,
  query: string,
  options: { timeoutMs?: number; fetchImpl?: FetchLike } = {}
): Promise<SearchResult[]> {
  const fetchImpl = options.fetchImpl ?? fetch
  const { path, body } = buildSearchPayload(connection, query)
  const response = await fetchImpl(joinUrl(connection.baseUrl, path), {
    method: 'POST',
    headers: buildHeaders(connection),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`原生搜索失败：HTTP ${response.status} ${text.slice(0, 200)}`)
  return parseNativeSearchResponse(text)
}

/** 从模型响应中尽量提取带来源的结果；提取不到就返回空数组，由上层降级。 */
export function parseNativeSearchResponse(raw: string): SearchResult[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const results: SearchResult[] = []
  const seen = new Set<string>()

  const push = (url: string, title?: string, snippet?: string) => {
    const clean = url.trim().replace(/[),.;'"]+$/, '')
    if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return
    seen.add(clean)
    results.push({
      title: title?.trim() || titleFromUrl(clean),
      url: clean,
      snippet: snippet?.trim() ?? ''
    })
  }

  const visit = (value: unknown, depth = 0): void => {
    if (!value || depth > 8) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const url = typeof record.url === 'string' ? record.url : typeof record.uri === 'string' ? record.uri : null
    if (url) {
      push(
        url,
        typeof record.title === 'string' ? record.title : undefined,
        typeof record.snippet === 'string' ? record.snippet : typeof record.page_age === 'string' ? record.page_age : undefined
      )
    }
    for (const child of Object.values(record)) visit(child, depth + 1)
  }
  visit(parsed)

  // 兜底：从文本内容里抽 URL（只作为来源，不臆造摘要）
  const textBlob = JSON.stringify(parsed)
  for (const url of extractUrls(textBlob)) {
    const index = textBlob.indexOf(url)
    push(url, undefined, textBlob.slice(Math.max(0, index - 160), index).replace(/\\n|\\"|[[\]{}]/g, ' ').trim())
  }

  return results.slice(0, 12)
}

export function extractUrls(text: string): string[] {
  const found =
    text.match(/https?:\/\/[^\s"'<>\\，。；：、）】」『』《》\u3000-\u303f]+/gi) ?? []
  const cleaned = found
    .map((url) => url.replace(/[),.;:!?'"]+$/g, ''))
    .filter((url) => url.length > 'https://'.length)
  return [...new Set(cleaned)]
}

function titleFromUrl(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}
