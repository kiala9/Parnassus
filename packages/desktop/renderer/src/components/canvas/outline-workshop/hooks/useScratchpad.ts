import { useState, useEffect, useCallback, useRef } from 'react'

const DEBOUNCE_MS = 300

export interface UseScratchpadResult {
  readonly notes: string
  readonly loading: boolean
  readonly setNotes: (notes: string) => void
}

interface PendingSave {
  bookId: string
  notes: string
}

export function useScratchpad(bookId: string | null): UseScratchpadResult {
  const [notes, setNotesState] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(bookId != null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<PendingSave | null>(null)
  const bookIdRef = useRef<string | null>(bookId)
  bookIdRef.current = bookId

  const flushPending = useCallback(() => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const pending = pendingRef.current
    if (pending) {
      pendingRef.current = null
      void window.muses?.scratchpad.save(pending.bookId, pending.notes)
    }
  }, [])

  useEffect(() => {
    flushPending()
    if (!bookId) {
      setNotesState('')
      setLoading(false)
      return
    }
    setLoading(true)
    const currentBookId = bookId
    let cancelled = false
    window.muses?.scratchpad
      .load(currentBookId)
      .then((doc) => {
        if (!cancelled) setNotesState(doc.notes)
      })
      .catch(() => {
        if (!cancelled) setNotesState('')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [bookId, flushPending])

  useEffect(() => {
    if (!bookId) return
    const unsub = window.muses?.scratchpad.onChange((evBookId: string, doc: { notes: string }) => {
      if (evBookId !== bookId) return
      setNotesState(doc.notes)
    })
    return () => {
      unsub?.()
    }
  }, [bookId])

  useEffect(() => {
    return () => {
      flushPending()
    }
  }, [flushPending])

  const setNotes = useCallback((newNotes: string) => {
    setNotesState(newNotes)
    const targetBookId = bookIdRef.current
    if (!targetBookId) return
    pendingRef.current = { bookId: targetBookId, notes: newNotes }
    if (timerRef.current != null) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      const pending = pendingRef.current
      if (pending) {
        pendingRef.current = null
        void window.muses?.scratchpad.save(pending.bookId, pending.notes)
      }
    }, DEBOUNCE_MS)
  }, [])

  return { notes, loading, setNotes }
}
