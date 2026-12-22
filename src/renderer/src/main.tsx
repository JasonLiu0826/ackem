import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { BootSplash } from './components/BootSplash'
import { ErrorBoundary } from './ErrorBoundary'
import './assets/main.css'
import './companionSkin/registerBuiltins'
import { initThemeSync } from './lib/theme'
import { dismissBootSplash, markBootSplashBooting } from './lib/bootSplash'

initThemeSync()
markBootSplashBooting()

const splashMount = document.getElementById('ackem-boot-splash')
if (splashMount) {
  ReactDOM.createRoot(splashMount).render(
    <React.StrictMode>
      <BootSplash />
    </React.StrictMode>
  )
}

const rootEl = document.getElementById('root')
if (!rootEl) {
  dismissBootSplash()
  const message = document.createElement('p')
  message.style.cssText = 'font-family:system-ui;padding:24px;color:var(--color-ink);background:var(--color-surface)'
  message.textContent = 'Missing #root in index.html'
  document.body.replaceChildren(message)
} else {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  )
}
