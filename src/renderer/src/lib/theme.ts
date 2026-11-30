import { useSyncExternalStore } from 'react'
import { defaultThemeSettings, type ThemeSettings, type ThemeSnapshot } from '../../../shared/uiTheme'

const initialMode = new URLSearchParams(window.location.search).get('theme') === 'light' ? 'light' : 'dark'
let snapshot: ThemeSnapshot = { ...defaultThemeSettings, mode: initialMode }
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot(): ThemeSnapshot {
  return snapshot
}

export function useTheme(): ThemeSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot)
}

function applyTheme(next: ThemeSnapshot): void {
  snapshot = next
  const root = document.documentElement
  root.classList.toggle('theme-dark', next.mode === 'dark')
  root.dataset.theme = next.mode
  root.dataset.accent = next.accent
  for (const listener of listeners) listener()
}

export async function updateTheme(change: Partial<ThemeSettings>): Promise<void> {
  if (window.ackem?.ui) {
    await window.ackem.ui.setTheme(change)
    return
  }
  const settings = { ...snapshot, ...change }
  const mode = settings.preference === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : settings.preference
  applyTheme({ ...settings, mode })
}

export function toggleTheme(): Promise<void> {
  return updateTheme({ preference: snapshot.mode === 'dark' ? 'light' : 'dark' })
}

export function initThemeSync(): void {
  applyTheme(snapshot)
  const ui = window.ackem?.ui
  if (!ui) return
  let receivedUpdate = false
  ui.onThemeChanged((next) => {
    receivedUpdate = true
    applyTheme(next)
  })
  void ui.getTheme().then((next) => {
    if (!receivedUpdate) applyTheme(next)
  }).catch((error: unknown) => console.error('Theme initialization failed', error))
}
