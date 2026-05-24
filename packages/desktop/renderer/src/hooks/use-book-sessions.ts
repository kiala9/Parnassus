import { useCallback, useEffect, useState } from 'react'
import type { SessionRef } from '../../../shared/session'

export interface UseBookSessionsResult {
  refs: SessionRef[]
  loading: boolean
  refresh: () => Promise<void>
}

function sortByUpdatedDesc(refs: SessionRef[]): SessionRef[] {
  return [...refs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function useBookSessions(bookId: string | null): UseBookSessionsResult {
  const [refs, setRefs] = useState<SessionRef[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (bookId === null) {
      setRefs([])
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const list = (await window.muses?.session.listByBook(bookId)) ?? []
      setRefs(sortByUpdatedDesc(list))
    } finally {
      setLoading(false)
    }
  }, [bookId])

  useEffect(() => {
    void refresh()
    if (bookId === null) return
    const offCreated = window.muses?.events.onSessionCreated((p) => {
      if (p.ref.scope !== 'book' || p.ref.bookId !== bookId) return
      setRefs((prev) =>
        sortByUpdatedDesc([...prev.filter((r) => r.id !== p.ref.id), p.ref]),
      )
    })
    const offUpdated = window.muses?.events.onSessionUpdated((p) => {
      if (p.ref.scope !== 'book' || p.ref.bookId !== bookId) return
      setRefs((prev) =>
        sortByUpdatedDesc(prev.map((r) => (r.id === p.ref.id ? p.ref : r))),
      )
    })
    const offDeleted = window.muses?.events.onSessionDeleted((p) => {
      if (p.scope !== 'book' || p.bookId !== bookId) return
      setRefs((prev) => prev.filter((r) => r.id !== p.id))
    })
    return () => {
      offCreated?.()
      offUpdated?.()
      offDeleted?.()
    }
  }, [bookId, refresh])

  return { refs, loading, refresh }
}
