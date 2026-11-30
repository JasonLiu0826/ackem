import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defaultThemeSettings, isThemeAccent, isThemePreference, themeBackground,
  type ThemeMode, type ThemePreference, type ThemeSettings, type ThemeSnapshot
} from '../shared/uiTheme'
import { broadcastToRenderers } from './rendererBroadcast'

let settings = defaultThemeSettings
let initialized = false
let lastMode: ThemeMode | undefined
const themedWindows = new Set<BrowserWindow>()

function themeFilePath(): string {
  return join(app.getPath('userData'), 'ui-theme.json')
}

export function initUiThemeFromDisk(): void {
  if (initialized) return
  initialized = true
  try {
    const path = themeFilePath()
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, 'utf8'))
      const preference = raw?.preference ?? raw?.mode
      settings = {
        preference: isThemePreference(preference) ? preference : defaultThemeSettings.preference,
        accent: isThemeAccent(raw?.accent) ? raw.accent : defaultThemeSettings.accent
      }
    }
  } catch {
    // Use defaults if the theme file cannot be read.
  }
  lastMode = resolveMode()
  nativeTheme.on('updated', () => {
    if (settings.preference === 'system' && lastMode !== getUiTheme()) publishTheme()
  })
}

function resolveMode(): ThemeMode {
  if (settings.preference !== 'system') return settings.preference
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function getUiTheme(): ThemeMode {
  initUiThemeFromDisk()
  return resolveMode()
}

export function getUiThemeSnapshot(): ThemeSnapshot {
  const mode = getUiTheme()
  return { ...settings, mode }
}

export function trackThemeWindow(win: BrowserWindow): void {
  themedWindows.add(win)
  win.once('closed', () => themedWindows.delete(win))
}

function publishTheme(): void {
  const snapshot = getUiThemeSnapshot()
  lastMode = snapshot.mode
  for (const win of themedWindows) {
    if (!win.isDestroyed()) win.setBackgroundColor(themeBackground(snapshot.mode))
  }
  broadcastToRenderers('ui:themeChanged', snapshot)
}

export function updateUiTheme(change: Partial<ThemeSettings>): ThemeSnapshot {
  initUiThemeFromDisk()
  settings = { ...settings, ...change }
  try {
    writeFileSync(themeFilePath(), JSON.stringify(settings), 'utf8')
  } catch {
    // The current session can still use the new theme.
  }
  publishTheme()
  return getUiThemeSnapshot()
}

export function setUiTheme(preference: ThemePreference): void {
  updateUiTheme({ preference })
}

export function themedUrl(url: string): string {
  const target = new URL(url)
  target.searchParams.set('theme', getUiTheme())
  return target.href
}
