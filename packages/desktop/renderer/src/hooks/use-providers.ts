import { useCallback, useEffect, useState } from 'react'
import type {
  ProviderProfile,
  ProviderTestResult,
} from '../../../shared/ipc-contract'

export function useProviders() {
  const [providers, setProviders] = useState<ProviderProfile[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = (await window.muses?.provider.list()) ?? []
      setProviders(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    // Subscribe to main-side broadcast so every useProviders instance
    // (titlebar ProviderBadge, CanvasView's hasActiveProvider banner,
    // settings ProviderList, BeginChapterButton) refreshes on any mutation —
    // not just when the caller manually invokes refresh().
    const off = window.muses?.events.onProviderChanged(() => {
      void refresh()
    })
    return () => {
      off?.()
    }
  }, [refresh])

  const add = useCallback(
    async (profile: ProviderProfile) => {
      const saved = await window.muses?.provider.add(profile)
      await refresh()
      return saved
    },
    [refresh],
  )

  const remove = useCallback(
    async (id: string) => {
      await window.muses?.provider.remove(id)
      await refresh()
    },
    [refresh],
  )

  const setActive = useCallback(
    async (id: string) => {
      await window.muses?.provider.setActive(id)
      await refresh()
    },
    [refresh],
  )

  const test = useCallback(async (id: string): Promise<ProviderTestResult> => {
    const result = await window.muses?.provider.test(id)
    return (
      result ?? {
        ok: false,
        latencyMs: 0,
        error: 'preload bridge unavailable',
      }
    )
  }, [])

  const active = providers.find((p) => p.isActive) ?? null
  const hasActive = active !== null

  return { providers, active, hasActive, loading, error, refresh, add, remove, setActive, test }
}
