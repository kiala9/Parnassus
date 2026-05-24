import { useEffect, useState } from 'react'
import type { Theme } from '../../../shared/ipc-contract'

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>('dark')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const t = await window.muses?.settings.getTheme()
        if (!cancelled && t) setThemeState(t)
      } catch {
        // ignore — keeps default dark
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!loaded) return
    document.documentElement.setAttribute('data-theme', theme)
    try {
      void window.muses?.settings.setTheme(theme).catch(() => undefined)
    } catch {
      // ignore — non-critical
    }
  }, [theme, loaded])

  const setTheme = (t: Theme) => setThemeState(t)
  const toggle = () => setThemeState((t) => (t === 'dark' ? 'light' : 'dark'))

  return { theme, setTheme, toggle }
}
