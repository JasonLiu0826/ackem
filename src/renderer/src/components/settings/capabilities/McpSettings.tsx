import { useState } from 'react'
import type { McpDesktopResult } from '../../../../../shared/mcpDesktop'

const labels = {
  connected: '已连接', disabled: '已停用', error: '连接失败', disconnected: '已断开',
  needs_auth: '需在 AckemCode 授权', unknown: '未知'
}

export function McpSettings(): JSX.Element {
  const [result, setResult] = useState<McpDesktopResult>()
  const [pending, setPending] = useState<string>()
  async function refresh(name?: string) {
    if (pending !== undefined) return
    setPending(name ?? '')
    try {
      setResult(await window.ackem.capabilities.mcp(name))
    } catch {
      setResult({ ok: false, error: '无法读取 MCP 状态' })
    } finally {
      setPending(undefined)
    }
  }
  return (
    <section className="settings-section capability-section" aria-busy={pending !== undefined}>
      <header className="settings-section-head">
        <div>
          <h2>MCP 服务</h2>
          <p>刷新会按需启动本地 AckemCode。添加服务和授权请在内核中完成。</p>
        </div>
        <button className="settings-btn" type="button" disabled={pending !== undefined} onClick={() => void refresh()}>
          {pending === '' ? '读取中…' : '刷新状态'}
        </button>
      </header>
      {result && !result.ok && <p role="alert" className="settings-callout-warn">{result.error}</p>}
      {result?.ok && (result.servers.length ? (
        <ul className="capability-list">
          {result.servers.map(server => (
            <li key={server.name} className="settings-section-head">
              <div>
                <strong>{server.name}</strong> · {server.transport} · {labels[server.state]}
                <p>{server.toolCount} 个工具 · {server.resourceCount} 个资源</p>
              </div>
              <button className="settings-btn" type="button"
                disabled={pending !== undefined || server.state === 'disabled' || server.state === 'unknown'}
                onClick={() => void refresh(server.name)}>
                {pending === server.name ? '重连中…' : '重连'}
              </button>
            </li>
          ))}
        </ul>
      ) : <p>内核暂无 MCP 服务。</p>)}
      {result?.ok && result.tools.length > 0 && (
        <details className="settings-details">
          <summary>内核工具列表（{result.tools.length}）</summary>
          <ul>{result.tools.map(tool => <li key={tool}><code>{tool}</code></li>)}</ul>
        </details>
      )}
    </section>
  )
}
