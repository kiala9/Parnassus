import { useCallback, useEffect, useState } from 'react'
import type { SessionRef } from '../../../shared/session'

export interface UseScratchSessionsResult {
  refs: SessionRef[]
  loading: boolean
  refresh: () => Promise<void>
}

function sortByUpdatedDesc(refs: SessionRef[]): SessionRef[] {
  return [...refs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function useScratchSessions(): UseScratchSessionsResult {
  const [refs, setRefs] = useState<SessionRef[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = (await window.muses?.session.listScratch()) ?? []
      setRefs(sortByUpdatedDesc(list))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const offCreated = window.muses?.events.onSessionCreated((p) => {
      if (p.ref.scope !== 'scratch') return
      setRefs((prev) =>
        sortByUpdatedDesc([...prev.filter((r) => r.id !== p.ref.id), p.ref]),
      )
    })
    const offUpdated = window.muses?.events.onSessionUpdated((p) => {
      if (p.ref.scope !== 'scratch') return
      setRefs((prev) =>
        sortByUpdatedDesc(prev.map((r) => (r.id === p.ref.id ? p.ref : r))),
      )
    })
    const offDeleted = window.muses?.events.onSessionDeleted((p) => {
      if (p.scope !== 'scratch') return
      setRefs((prev) => prev.filter((r) => r.id !== p.id))
    })
    return () => {
      offCreated?.()
      offUpdated?.()
      offDeleted?.()
    }
  }, [refresh])

  return { refs, loading, refresh }
}
