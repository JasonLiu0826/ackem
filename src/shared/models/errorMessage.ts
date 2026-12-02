/**
 * 视觉层与主进程共用的错误文案翻译。
 *
 * 目标：不把厂商原始响应（可能含 key、request id、HTML）直接给用户；
 * 同时保留本地应用自己写的中文提示。
 */

const REMOTE_PREFIX = /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/

const STATUS_PATTERNS = [
  /\b(?:HTTP|LLM)\s+(\d{3})\b/i,
  /\bstatus(?:\s*code)?\s*[:=]?\s*(\d{3})\b/i,
  /\b(\d{3})\s+(?:Unauthorized|Forbidden|Too Many Requests|Bad Request|Internal Server Error)\b/i,
]

/** 常见鉴权/额度类状态码数字直接出现时也识别（例如 "401 invalid api key"）。 */
const BARE_STATUS = /\b(401|402|403|404|408|413|422|429|500|502|503|504)\b/

const NETWORK_FAILURE =
  /fetch failed|failed to fetch|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|network error|socket hang up|aborted/i

export function modelHttpMessage(status: number): string {
  switch (status) {
    case 401: return 'API Key 无效或已过期，请在模型设置中更新。'
    case 402: return '模型账户余额不足，请检查余额或切换模型。'
    case 403: return '当前凭证无权使用此模型，请检查授权。'
    case 404: return '找不到模型或接口，请核对模型 ID 和接口地址。'
    case 408:
    case 504: return '模型响应超时，请稍后重试。'
    case 413: return '发送的内容过长，请缩短后重试。'
    case 429: return '模型请求受限，请稍后重试或检查可用额度。'
    case 400:
    case 422: return '模型未接受请求，请检查模型设置和输入内容。'
    default: return status >= 500
      ? '模型服务暂时不可用，请稍后重试。'
      : '模型请求失败，请检查接口地址和模型设置。'
  }
}

/**
 * 把任意错误文本转成用户能看懂的提示。
 * 无法识别时返回原文（本地中文提示会原样保留），但拒绝把 JSON 响应体直接抛给用户。
 */
export function modelDisplayMessage(message: string): string {
  const text = String(message ?? '').replace(REMOTE_PREFIX, '').trim()
  if (!text) return '模型请求失败，请稍后重试。'

  for (const pattern of STATUS_PATTERNS) {
    const match = pattern.exec(text)
    if (match) return modelHttpMessage(Number(match[1]))
  }
  const bare = BARE_STATUS.exec(text)
  if (bare && /auth|unauthor|invalid|api key|token|quota|rate|limit|timeout|bad request/i.test(text)) {
    return modelHttpMessage(Number(bare[1]))
  }
  if (NETWORK_FAILURE.test(text)) return '无法连接模型服务，请检查网络和接口地址。'

  // 仍像原始响应体（JSON / HTML）的，不再透传
  if (/^\s*[{[]/.test(text) || /"error"\s*:/.test(text) || /<\/?[a-z][\s\S]*>/i.test(text)) {
    return '模型请求失败，请检查接口地址和模型设置。'
  }
  return text
}
