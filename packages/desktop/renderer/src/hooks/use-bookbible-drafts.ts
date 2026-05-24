import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BookBibleDraft,
  BookBibleDraftIndex,
} from '../../../shared/ipc-contract'

export type DraftSummary = BookBibleDraftIndex['drafts'][number]

export interface UseBookBibleDraftsResult {
  drafts: DraftSummary[]
  finalIndex: number | null
  loading: boolean
  draftCache: Map<number, BookBibleDraft>
  openDraft: (index: number) => Promise<BookBibleDraft | null>
  refresh: () => Promise<void>
}

export function useBookBibleDrafts(bookId: string | null): UseBookBibleDraftsResult {
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [finalIndex, setFinalIndex] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const cacheRef = useRef<Map<number, BookBibleDraft>>(new Map())

  const refresh = useCallback(async () => {
    if (bookId === null) {
      setDrafts([])
      setFinalIndex(null)
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const idx = await window.muses?.pipeline.listBookBibleDrafts(bookId)
      if (idx) {
        setDrafts(idx.drafts)
        setFinalIndex(idx.finalIndex)
      }
    } finally {
      setLoading(false)
    }
  }, [bookId])

  const openDraft = useCallback(
    async (index: number): Promise<BookBibleDraft | null> => {
      if (bookId === null) return null
      const cached = cacheRef.current.get(index)
      if (cached) return cached
      const draft = await window.muses?.pipeline.readBookBibleDraft(bookId, index)
      if (draft) cacheRef.current.set(index, draft)
      return draft ?? null
    },
    [bookId],
  )

  useEffect(() => {
    void refresh()
    if (bookId === null) return
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (p.bookId !== bookId) return
      void refresh()
    })
    const offAudited = window.muses?.events.onBookBibleDraftAudited((p) => {
      if (p.bookId !== bookId) return
      cacheRef.current.delete(p.index)  // bust cache so reaudit reflects
      void refresh()
    })
    const offFinalSet = window.muses?.events.onBookBibleFinalSet((p) => {
      if (p.bookId !== bookId) return
      void refresh()
    })
    return () => {
      offCreated?.()
      offAudited?.()
      offFinalSet?.()
    }
  }, [bookId, refresh])

  return { drafts, finalIndex, loading, draftCache: cacheRef.current, openDraft, refresh }
}
