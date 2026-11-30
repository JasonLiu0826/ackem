import { themeBackground } from '../shared/uiTheme'
import { getUiTheme, themedUrl } from './uiTheme'
import { app, BrowserWindow } from 'electron'
import { resolveRendererHtml } from './outPaths'
import { loadWindowIcon } from './appIcon'

let splashWindow: BrowserWindow | null = null
let splashOpened = false

/** 在主进程大 chunk 加载前尽早展示开屏（独立静态页 + 进度条） */
export function openStartupSplash(): void {
  if (splashOpened) return
  splashOpened = true
  if (app.isReady()) {
    void showSplashWindow()
  } else {
    void app.whenReady().then(() => showSplashWindow())
  }
}

async function showSplashWindow(): Promise<void> {
  if (splashWindow && !splashWindow.isDestroyed()) return

  const icon = loadWindowIcon()
  const win = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 900,
    minHeight: 620,
    title: 'Ackem',
    icon: icon.isEmpty() ? undefined : icon,
    show: false,
    backgroundColor: themeBackground(getUiTheme()),
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  splashWindow = win
  win.on('closed', () => {
    if (splashWindow === win) splashWindow = null
  })

  try {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && !app.isPackaged) {
      await win.loadURL(themedUrl(new URL('startup.html', devUrl).href))
    } else {
      await win.loadFile(resolveRendererHtml('startup.html'), { query: { theme: getUiTheme() } })
    }
    win.show()
    win.focus()
  } catch (e) {
    console.error('[Ackem] startup splash failed:', e)
    if (!win.isDestroyed()) win.close()
    splashWindow = null
  }
}

export function closeStartupSplash(): void {
  const win = splashWindow
  splashWindow = null
  if (win && !win.isDestroyed()) {
    win.close()
  }
}
