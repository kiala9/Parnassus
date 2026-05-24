import { useCallback, useEffect, useState } from 'react'
import type { SessionRef } from '../../../shared/session'

export interface UsePinnedSessionsResult {
  refs: SessionRef[]
  loading: boolean
  refresh: () => Promise<void>
}

export function usePinnedSessions(recentBookIds: string[]): UsePinnedSessionsResult {
  const [refs, setRefs] = useState<SessionRef[]>([])
  const [loading, setLoading] = useState(true)

  const bookIdsKey = recentBookIds.join(',')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      // 1. Fetch scratch sessions
      const scratch = (await window.muses?.session.listScratch()) ?? []
      
      // 2. Fetch sessions for all recent books
      const ids = bookIdsKey ? bookIdsKey.split(',') : []
      const bookSessionsPromises = ids.map((id) =>
        window.muses?.session.listByBook(id),
      )
      const bookSessionsLists = await Promise.all(bookSessionsPromises)
      
      // Combine all
      const all = [...scratch, ...bookSessionsLists.flat().filter(Boolean)]
      
      // Filter pinned and sort by updatedAt desc
      const pinned = all
        .filter((r) => r.pinned)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        
      setRefs(pinned)
    } catch (err) {
      console.error('Failed to load pinned sessions:', err)
    } finally {
      setLoading(false)
    }
  }, [bookIdsKey])

  useEffect(() => {
    void refresh()
    
    // Listen to session events to stay reactively synced!
    const offCreated = window.muses?.events.onSessionCreated(() => {
      void refresh()
    })
    const offUpdated = window.muses?.events.onSessionUpdated(() => {
      void refresh()
    })
    const offDeleted = window.muses?.events.onSessionDeleted(() => {
      void refresh()
    })
    
    return () => {
      offCreated?.()
      offUpdated?.()
      offDeleted?.()
    }
  }, [refresh])

  return { refs, loading, refresh }
}
