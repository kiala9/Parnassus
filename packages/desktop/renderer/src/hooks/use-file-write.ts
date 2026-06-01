import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

export interface UseFileWriteResult {
  save: (content: string) => Promise<void>
  saving: boolean
  savedAt: string | null
  error: Error | null
  scheduleAutosave: (content: string) => void
  flush: () => Promise<void>
  /** Content this mount last wrote to disk, used to recognize the watcher echo
   *  of our own write. Mount-scoped (resets on remount / file switch) so it can
   *  never leak across editor instances. */
  lastWrittenRef: MutableRefObject<string | null>
}

export function useFileWrite(
  bookId: string | null,
  relPath: string | null,
): UseFileWriteResult {
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState<Error | null>(null)

  const pendingContentRef = useRef<string | null>(null)
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null)
  const lastWrittenRef = useRef<string | null>(null)

  // Reset the echo marker whenever the target file changes — a write to file A
  // must never be mistaken for the disk echo of file B.
  useEffect(() => {
    lastWrittenRef.current = null
  }, [bookId, relPath])

  const save = useCallback(
    async (content: string): Promise<void> => {
      if (!bookId || !relPath) return
      
      // Clear any pending autosave timer since we are saving now
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      pendingContentRef.current = null

      setSaving(true)
      setError(null)
      try {
        // Mark this as our own write so the watcher echo doesn't reload/clobber.
        lastWrittenRef.current = content

        const res = await window.muses.fs.writeFile(bookId, relPath, content)
        setSavedAt(res.savedAt || new Date().toISOString())
      } catch (err) {
        setError(err instanceof Error ? err : new Error(String(err)))
      } finally {
        setSaving(false)
      }
    },
    [bookId, relPath],
  )

  const flush = useCallback(async (): Promise<void> => {
    if (pendingContentRef.current !== null) {
      const content = pendingContentRef.current
      await save(content)
    }
  }, [save])

  const scheduleAutosave = useCallback(
    (content: string) => {
      pendingContentRef.current = content
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        void save(content)
      }, 1500)
    },
    [save],
  )

  // Flush on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      if (pendingContentRef.current !== null) {
        // We cannot reliably await async in unmount, but we trigger the write immediately
        const content = pendingContentRef.current
        if (bookId && relPath) {
          lastWrittenRef.current = content
          void window.muses.fs.writeFile(bookId, relPath, content).catch(() => {})
        }
      }
    }
  }, [bookId, relPath])

  return {
    save,
    saving,
    savedAt,
    error,
    scheduleAutosave,
    flush,
    lastWrittenRef,
  }
}
