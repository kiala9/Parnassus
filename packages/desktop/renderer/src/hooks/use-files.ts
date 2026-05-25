import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookFileSnapshot } from '../../../shared/ipc-contract'
import { useBook } from './use-book'

export function useBookFiles(): {
  snapshot: BookFileSnapshot | null
  loading: boolean
  refresh: () => Promise<void>
} {
  const { current } = useBook()
  const currentBookId = current?.bookId
  const [snapshot, setSnapshot] = useState<BookFileSnapshot | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const reqId = useRef<number>(0)

  const refresh = useCallback(async (): Promise<void> => {
    if (!currentBookId) {
      reqId.current++
      setSnapshot(null)
      setLoading(false)
      return
    }
    const id = ++reqId.current
    setLoading(true)
    try {
      const snap = await window.muses?.fs.scanBook(currentBookId)
      if (id === reqId.current && snap) setSnapshot(snap)
    } finally {
      if (id === reqId.current) setLoading(false)
    }
  }, [currentBookId])

  // Initial scan + on book change
  useEffect(() => {
    void refresh()
  }, [refresh])

  // Subscribe to chokidar events
  useEffect(() => {
    if (!currentBookId) return
    const offFiles = window.muses?.events.onBookFilesChanged((payload) => {
      if (payload.bookId === currentBookId) {
        void refresh()
      }
    })
    const offBible = window.muses?.events.onBookBibleFinalSet((payload) => {
      if (payload.bookId === currentBookId) {
        void refresh()
      }
    })
    return () => {
      offFiles?.()
      offBible?.()
    }
  }, [currentBookId, refresh])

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
