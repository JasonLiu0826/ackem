import { modelHttpMessage } from '../../../shared/models/errorMessage'
/**
 * 连接探测适配器：用最小请求验证 baseUrl + key 是否可用。
 *
 * 只回结果与脱敏错误，绝不把 key 写进错误信息。
 */
import type { ReasoningStyle } from '../../../shared/reasoning'
import type { ModelTestResult } from '../../../shared/models'

export interface ProbeInput {
  baseUrl: string
  apiKey: string
  model?: string
  style?: ReasoningStyle
  timeoutMs?: number
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}${path}`
}

async function withTimeout<T>(task: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await task(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export async function probeModelEndpoint(input: ProbeInput): Promise<ModelTestResult> {
  const baseUrl = input.baseUrl.trim()
  if (!baseUrl) return { ok: false, code: 'invalid_input', message: '缺少接口地址' }
  if (!input.apiKey.trim()) return { ok: false, code: 'credential_unavailable', message: '缺少 API Key' }

  const timeoutMs = input.timeoutMs ?? 8000
  const startedAt = Date.now()
  const isAnthropic = input.style === 'anthropic'

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (isAnthropic) {
    headers['x-api-key'] = input.apiKey
    headers['anthropic-version'] = '2023-06-01'
  } else {
    headers.Authorization = `Bearer ${input.apiKey}`
  }

  try {
    if (isAnthropic) {
      const response = await withTimeout(
        (signal) =>
          fetch(joinUrl(baseUrl, '/messages'), {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify({
              model: input.model || 'claude-sonnet-4-6',
              max_tokens: 1,
              messages: [{ role: 'user', content: 'ping' }],
            }),
          }),
        timeoutMs
      )
      if (!response.ok) {
        return { ok: false, code: 'test_failed', message: modelHttpMessage(response.status) }
      }
      return { ok: true, latencyMs: Date.now() - startedAt }
    }

    const response = await withTimeout(
      (signal) => fetch(joinUrl(baseUrl, '/models'), { method: 'GET', headers, signal }),
      timeoutMs
    )
    if (response.ok) return { ok: true, latencyMs: Date.now() - startedAt }

    // 部分网关不实现 /models，退化成一次最小对话请求
    const fallback = await withTimeout(
      (signal) =>
        fetch(joinUrl(baseUrl, '/chat/completions'), {
          method: 'POST',
          headers,
          signal,
          body: JSON.stringify({
            model: input.model || 'gpt-4o-mini',
            max_tokens: 1,
            messages: [{ role: 'user', content: 'ping' }],
          }),
        }),
      timeoutMs
    )
    if (fallback.ok) return { ok: true, latencyMs: Date.now() - startedAt }
    return { ok: false, code: 'test_failed', message: modelHttpMessage(fallback.status) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: 'test_failed',
      message: message.includes('aborted') ? '连接超时' : '无法连接模型服务，请检查网络和接口地址。',
    }
  }
}
