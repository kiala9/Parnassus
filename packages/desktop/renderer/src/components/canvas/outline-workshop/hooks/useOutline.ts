import { useState, useEffect, useCallback, useRef } from 'react'
import type { OutlineDocument } from '@muses/writing-contracts'

export interface OutlineError {
  readonly type: 'load'
  readonly message: string
}

export interface UseOutlineResult {
  readonly doc: OutlineDocument | null
  readonly loading: boolean
  readonly error: OutlineError | null
  readonly reload: () => Promise<void>
}

export function useOutline(bookId: string | null): UseOutlineResult {
  const [doc, setDoc] = useState<OutlineDocument | null>(null)
  const [loading, setLoading] = useState<boolean>(bookId != null)
  const [error, setError] = useState<OutlineError | null>(null)
  const versionRef = useRef<number>(-1)
  const bookIdRef = useRef<string | null>(bookId)
  bookIdRef.current = bookId

  const reload = useCallback(async () => {
    if (!bookId) return
    const currentBookId = bookId
    setLoading(true)
    setError(null)
    try {
      const loaded = await window.muses?.outline.load(currentBookId)
      if (loaded && currentBookId === bookIdRef.current) {
        versionRef.current = loaded.version
        setDoc(loaded)
      }
    } catch (err) {
      if (currentBookId === bookIdRef.current) {
        setError({
          type: 'load',
          message: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      if (currentBookId === bookIdRef.current) {
        setLoading(false)
      }
    }
  }, [bookId])

  useEffect(() => {
    versionRef.current = -1
    setDoc(null)
    setError(null)
    if (!bookIdRef.current) {
      setLoading(false)
      return
    }
    void reload()
  }, [reload])

  useEffect(() => {
    if (!bookId) return
    const unsub = window.muses?.outline.onChange((newDoc: OutlineDocument) => {
      if (newDoc.bookId !== bookId) return
      if (newDoc.version <= versionRef.current) return
      versionRef.current = newDoc.version
      setDoc(newDoc)
    })
    return () => {
      unsub?.()
    }
  }, [bookId])

  return { doc, loading, error, reload }
}
