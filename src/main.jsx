import React from 'react'
import { initializeAppearance } from '@/lib/theme'
import { ThemeProvider } from '@/lib/ThemeContext'
import ReactDOM from 'react-dom/client'
import App from '@/App.jsx'
import '@/index.css'
import '@/i18n'
import { initializeClientGlitchTip } from '@/lib/glitchtip'
import { initializeConsentMode } from '@/lib/consent-mode'
import { readCookieConsent } from '@/lib/cookie-consent'
import { captureSnapshot } from '@/lib/prerender-snapshot'

initializeConsentMode(Boolean(readCookieConsent()?.analytics))
initializeAppearance()
initializeClientGlitchTip()

const rootElement = document.getElementById('root')
captureSnapshot(rootElement)
ReactDOM.createRoot(rootElement).render(
  <ThemeProvider><App /></ThemeProvider>
)
