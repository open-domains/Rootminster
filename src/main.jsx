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

initializeConsentMode(Boolean(readCookieConsent()?.analytics))
initializeAppearance()
initializeClientGlitchTip()

ReactDOM.createRoot(document.getElementById('root')).render(
  <ThemeProvider><App /></ThemeProvider>
)
