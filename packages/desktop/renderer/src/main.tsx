import './styles/tokens.css'
import './styles/globals.css'
// Ship 4: KaTeX stylesheet for markdown math (loaded once, after our styles
// so the .msg-content .katex size tweak in globals.css keeps the last word).
import 'katex/dist/katex.min.css'
import './styles/p1-additions.css'
import './styles/workshop.css'
import './styles/workshop-tokens.css'
import './styles/engaged-cards.css'
import './styles/console.css'
import './styles/fault-surface.css'
import './styles/lcd-font.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

// Surface uncaught renderer errors to console for diagnostics.
window.addEventListener('error', (e) => {
  console.error('[renderer error]', e.message, e.error)
})
window.addEventListener('unhandledrejection', (e) => {
  console.error('[renderer rejection]', e.reason)
})

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
