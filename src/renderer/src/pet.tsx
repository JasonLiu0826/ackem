import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { CompactView } from './components/CompactView'
import { ErrorBoundary } from './ErrorBoundary'
import { useAppStore, normalizeChatRow, type ChatRow } from './store/appStore'
import { initThemeSync } from './lib/theme'
import './assets/main.css'

initThemeSync()

function PetRoot(): JSX.Element {
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const setSettings = useAppStore((s) => s.setSettings)

  useEffect(() => {
    void (async () => {
      try {
        if (typeof window.ackem === 'undefined') {
          setErr('未检测到主进程桥接')
          return
        }
        const s = await window.ackem.getSettings()
        setSettings(s)
        const h = await window.ackem.loadChatHistory()
        if (h?.length) {
          const rows = h.map(normalizeChatRow).filter((r): r is ChatRow => r != null)
          if (rows.length) useAppStore.getState().setChatRows(rows)
        }
        setReady(true)
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [setSettings])

  if (err) {
    return <div className="p-4 text-xs text-danger">{err}</div>
  }
  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center text-xs text-ink-muted">连接中…</div>
    )
  }
  return <CompactView />
}

const el = document.getElementById('root')
if (el) {
  ReactDOM.createRoot(el).render(
    <React.StrictMode>
      <ErrorBoundary>
        <PetRoot />
      </ErrorBoundary>
    </React.StrictMode>
  )
}
