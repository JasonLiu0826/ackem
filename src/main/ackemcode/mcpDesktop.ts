import type { McpDesktopResult, McpDesktopServer } from '../../shared/mcpDesktop'
import { ackemCodeBaseUrl, ensureDaemon } from './ensureDaemon'

const validName = (s: unknown): s is string => typeof s === 'string' && /^[\w-]{1,64}$/.test(s)
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0

/** Project only the fields needed by settings. Never relay auth URLs, errors or elicitation payloads. */
export function desktopSnapshot(payload: unknown): Extract<McpDesktopResult, { ok: true }> {
  const data = payload as { servers?: unknown; tools?: unknown }
  if (!Array.isArray(data?.servers) || !Array.isArray(data.tools)) throw new Error('invalid MCP response')
  const servers: McpDesktopServer[] = []
  for (const row of data.servers) {
    if (!validName(row?.name)) continue
    servers.push({
      name: row.name,
      state: ['connected', 'error', 'disconnected', 'disabled', 'needs_auth'].includes(row.state) ? row.state : 'unknown',
      transport: ['stdio', 'http', 'sse'].includes(row.transport) ? row.transport : 'unknown',
      toolCount: count(row.toolCount),
      resourceCount: count(row.resourceCount)
    })
  }
  const tools = data.tools.filter(t => typeof t === 'string' && /^mcp__[\w-]{1,64}__[\w-]{1,64}$/.test(t))
  return { ok: true, servers, tools }
}

const reconnecting = new Set<string>()

export async function manageMcp(name?: unknown): Promise<McpDesktopResult> {
  if (name !== undefined && !validName(name)) return { ok: false, error: '无效的服务名称' }
  if (name && reconnecting.has(name)) return { ok: false, error: '服务正在重连' }
  if (name) reconnecting.add(name)
  try {
    const base = new URL(ackemCodeBaseUrl())
    if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
      || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
      return { ok: false, error: '桌面 MCP 管理仅支持本地 AckemCode 内核' }
    }
    if (!(await ensureDaemon()).ok) return { ok: false, error: '无法连接 AckemCode 内核' }
    const request = async (path: string, method = 'GET') => {
      const res = await fetch(base.origin + '/api/mcp/' + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(30000)
      })
      if (!res.ok) throw new Error('MCP request failed')
      return res.json()
    }
    const current = desktopSnapshot(await request('status'))
    if (!name) return current
    if (!current.servers.some(s => s.name === name && s.state !== 'disabled' && s.state !== 'unknown')) {
      return { ok: false, error: '服务不存在或已停用，请刷新' }
    }
    const result = await request(name + '/reconnect', 'POST')
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) return { ok: false, error: '重连失败，请刷新状态' }
    return desktopSnapshot(result)
  } catch {
    return { ok: false, error: '无法获取 MCP 状态，请检查内核连接后刷新' }
  } finally {
    if (name) reconnecting.delete(name)
  }
}
