import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodexEntry, CodexEntryInput } from '@muses/writing-contracts'

export interface UseCodexResult {
  readonly entries: CodexEntry[]
  readonly loading: boolean
  readonly error: string | null
  readonly reload: () => Promise<void>
  readonly upsert: (entry: CodexEntryInput) => Promise<CodexEntry | null>
  readonly remove: (id: string) => Promise<boolean>
  readonly seed: () => Promise<number>
}

export function useCodex(bookId: string | null): UseCodexResult {
  const [entries, setEntries] = useState<CodexEntry[]>([])
  const [loading, setLoading] = useState<boolean>(bookId != null)
  const [error, setError] = useState<string | null>(null)
  const bookIdRef = useRef(bookId)
  bookIdRef.current = bookId

  const reload = useCallback(async () => {
    const id = bookIdRef.current
    if (!id || !window.muses?.codex) {
      setEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const loaded = await window.muses.codex.list(id)
      if (bookIdRef.current === id) {
        setEntries(loaded)
        setError(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [bookId, reload])

  useEffect(() => {
    if (!bookId || !window.muses?.codex) return
    const unsub = window.muses.codex.onChange((payload) => {
      if (payload.bookId === bookId) void reload()
    })
    return () => unsub?.()
  }, [bookId, reload])

  const upsert = useCallback(
    async (entry: CodexEntryInput) => {
      const id = bookIdRef.current
      if (!id || !window.muses?.codex) return null
      const saved = await window.muses.codex.upsert(id, entry)
      await reload()
      return saved
    },
    [reload],
  )

  const remove = useCallback(
    async (entryId: string) => {
      const id = bookIdRef.current
      if (!id || !window.muses?.codex) return false
      const res = await window.muses.codex.delete(id, entryId)
      await reload()
      return res.deleted
    },
    [reload],
  )

  const seed = useCallback(async () => {
    const id = bookIdRef.current
    if (!id || !window.muses?.codex) return 0
    const res = await window.muses.codex.seed(id)
    if (!res.ok) {
      const msg = res.error ?? res.code ?? 'seed failed'
      setError(msg)
      throw new Error(msg)
    }
    await reload()
    return res.seeded
  }, [reload])

  return { entries, loading, error, reload, upsert, remove, seed }
}
