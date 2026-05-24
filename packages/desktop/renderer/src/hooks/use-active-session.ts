import { useCallback, useEffect, useState } from 'react'

export interface UseActiveSessionResult {
  activeSessionId: string | null
  loading: boolean
  error: string | null
  retry: () => Promise<void>
}

/**
 * Transitional bridge hook: P2-2 only.
 *
 * On mount, list scratch sessions. If any exist, take the most recent (refs
 * are pre-sorted by updatedAt desc by SessionStore.listScratch). If none,
 * call createScratch to make one. Either way, the resulting id becomes the
 * single global active session for the window.
 *
 * P2-3 deletes this hook when useTabs({kind: 'scratch'}) provides the
 * activeSessionId from persisted ui-state.
 */
export function useActiveSession(): UseActiveSessionResult {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const init = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const refs = (await window.muses?.session.listScratch()) ?? []
      if (refs.length > 0) {
        // refs are pre-sorted by updatedAt desc; first is most recent
        setActiveSessionId(refs[0]!.id)
      } else {
        const ref = await window.muses?.session.createScratch()
        if (ref) setActiveSessionId(ref.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setActiveSessionId(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void init()
  }, [init])

  const retry = useCallback(async () => {
    await init()
  }, [init])

  return { activeSessionId, loading, error, retry }
}
