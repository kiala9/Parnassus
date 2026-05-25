import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookFileSnapshot } from '../../../shared/ipc-contract'
import { useBook } from './use-book'

export function useBookFiles(): {
  snapshot: BookFileSnapshot | null
  loading: boolean
  refresh: () => Promise<void>
} {
  const { current } = useBook()
  const [snapshot, setSnapshot] = useState<BookFileSnapshot | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const reqId = useRef<number>(0)

  const refresh = useCallback(async (): Promise<void> => {
    if (!current) {
      setSnapshot(null)
      return
    }
    const id = ++reqId.current
    setLoading(true)
    try {
      const snap = await window.muses?.fs.scanBook(current.bookId)
      if (id === reqId.current && snap) setSnapshot(snap)
    } finally {
      if (id === reqId.current) setLoading(false)
    }
  }, [current])

  // Initial scan + on book change
  useEffect(() => {
    void refresh()
  }, [refresh])

  // Subscribe to chokidar events
  useEffect(() => {
    if (!current) return
    const off = window.muses?.events.onBookFilesChanged((payload) => {
      if (payload.bookId === current.bookId) {
        void refresh()
      }
    })
    return () => off?.()
  }, [current, refresh])

  return { snapshot, loading, refresh }
}

export function useChapterText(chapter: number | null) {
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (chapter === null) {
      setText(null)
      return
    }
    void window.muses?.fs.readChapter(chapter).then((t) => {
      if (!cancelled) setText(t)
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [chapter])

  return text
}
