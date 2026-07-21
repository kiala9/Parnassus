import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../shared/ipc-contract'

export type DraftSummary = BookBibleDraftIndex['drafts'][number]

export interface UseBookBibleDraftsResult {
  drafts: DraftSummary[]
  finalIndex: number | null
  loading: boolean
  draftCache: Map<number, BookBibleDraftWithDiff>
  openDraft: (
    index: number,
    options?: { force?: boolean },
  ) => Promise<BookBibleDraftWithDiff | null>
  refresh: () => Promise<void>
  /**
   * Drop a cached draft body so the next openDraft force-reads from main.
   * Required when format-gate failures persist a report without emitting
   * audited/final/created events that would otherwise bust the cache.
   */
  invalidateDraft: (index: number) => void
  /**
   * Trigger dual-reviewer reaudit. Pass revision for modern in-draft
   * revisions; omit revision for legacy manual-edit child drafts.
   */
  requestRevisionReaudit: (draftIndex: number, revision?: number) => Promise<void>
}

export function useBookBibleDrafts(bookId: string | null): UseBookBibleDraftsResult {
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [finalIndex, setFinalIndex] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const cacheRef = useRef<Map<number, BookBibleDraftWithDiff>>(new Map())
  const [cacheVersion, setCacheVersion] = useState(0)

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

  const bustCache = useCallback((index: number) => {
    cacheRef.current.delete(index)
    setCacheVersion((v) => v + 1)
  }, [])

  const openDraft = useCallback(
    async (
      index: number,
      options?: { force?: boolean },
    ): Promise<BookBibleDraftWithDiff | null> => {
      if (bookId === null) return null
      if (options?.force) {
        cacheRef.current.delete(index)
      } else {
        const cached = cacheRef.current.get(index)
        if (cached) return cached
      }
      const draft = await window.muses?.pipeline.readBookBibleDraft(bookId, index)
      if (draft) cacheRef.current.set(index, draft)
      return draft ?? null
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookId, cacheVersion],
  )

  const requestRevisionReaudit = useCallback(
    async (draftIndex: number, revision?: number): Promise<void> => {
      if (bookId === null) throw new Error('No active book')
      await window.muses?.pipeline.requestRevisionReaudit(bookId, draftIndex, revision)
      // Local cache busts via event:bookbible-draft-audited handler below.
    },
    [bookId],
  )

  useEffect(() => {
    // P2-8 hotfix: cacheRef is per-hook-instance (one useRef across all
    // bookId values for a given component). If the hook is reused with a
    // different bookId (e.g. ArchitectWorkshop without a React key prop),
    // stale entries from the previous book would be returned by openDraft.
    // Bust on every bookId change to be safe. CanvasView also keys the
    // workshop on bookId for defense in depth.
    cacheRef.current.clear()
    void refresh()
    if (bookId === null) return
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (p.bookId !== bookId) return
      bustCache(p.index)
      void refresh()
    })
    const offAudited = window.muses?.events.onBookBibleDraftAudited((p) => {
      if (p.bookId !== bookId) return
      bustCache(p.index)
      void refresh()
    })
    const offFinalSet = window.muses?.events.onBookBibleFinalSet((p) => {
      if (p.bookId !== bookId) return
      void refresh()
    })
    const offDeleted = window.muses?.events.onBookBibleDraftDeleted((p) => {
      if (p.bookId !== bookId) return
      bustCache(p.index)
      void refresh()
    })
    // F6 fix: marker completes AFTER the audited event, so the audited-event
    // bust misses the markerResult. Bust again on the marker-updated event so
    // the next openDraft picks up the markers, regardless of status.
    const offMarker = window.muses?.events.onBookBibleMarkerUpdated((p) => {
      if (p.bookId !== bookId) return
      bustCache(p.draftIndex)
      void refresh()
    })
    return () => {
      offCreated?.()
      offAudited?.()
      offFinalSet?.()
      offDeleted?.()
      offMarker?.()
    }
  }, [bookId, refresh])

  return {
    drafts,
    finalIndex,
    loading,
    draftCache: cacheRef.current,
    openDraft,
    refresh,
    invalidateDraft: bustCache,
    requestRevisionReaudit,
  }
}
