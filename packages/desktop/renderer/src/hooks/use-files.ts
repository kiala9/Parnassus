import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BookFileSnapshot,
  IpcRequest,
  IpcResponse,
} from '../../../shared/ipc-contract'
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

export interface UseFileContentResult {
  content: string
  truncated: boolean
  loading: boolean
  error: Error | null
}

export function useFileContent(
  bookId: string | null,
  relPath: string | null,
  extract?: IpcRequest['fs:read-file']['extract'],
): UseFileContentResult {
  const [content, setContent] = useState<string>('')
  const [truncated, setTruncated] = useState<boolean>(false)
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<Error | null>(null)
  const reqId = useRef<number>(0)

  // Stable serialization of extract — relPath alone is not enough because the
  // same .swarm/bookbible-drafts/draft-N.json is opened multiple times with
  // different `extract.section` values (one per virtual settings row).
  const extractKey = extract ? `${extract.kind}:${extract.section}` : ''

  useEffect(() => {
    if (!bookId || !relPath) {
      setContent('')
      setTruncated(false)
      setError(null)
      setLoading(false)
      return
    }
    const id = ++reqId.current
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const res: IpcResponse['fs:read-file'] | undefined = await window.muses?.fs.readFile(
          bookId,
          relPath,
          extract,
        )
        if (id !== reqId.current) return
        if (res) {
          setContent(res.content)
          setTruncated(res.truncated)
        }
      } catch (e) {
        if (id !== reqId.current) return
        setError(e instanceof Error ? e : new Error(String(e)))
        setContent('')
        setTruncated(false)
      } finally {
        if (id === reqId.current) setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, relPath, extractKey])

  // Refetch on book-files-changed event when paths intersect (or empty = full rescan).
  useEffect(() => {
    if (!bookId || !relPath) return
    const off = window.muses?.events.onBookFilesChanged((p) => {
      if (p.bookId !== bookId) return
      const intersects = p.paths.length === 0 || p.paths.includes(relPath)
      if (!intersects) return
      const id = ++reqId.current
      setLoading(true)
      void (async () => {
        try {
          const res = await window.muses?.fs.readFile(bookId, relPath, extract)
          if (id !== reqId.current) return
          if (res) {
            setContent(res.content)
            setTruncated(res.truncated)
            setError(null)
          }
        } catch (e) {
          if (id !== reqId.current) return
          setError(e instanceof Error ? e : new Error(String(e)))
        } finally {
          if (id === reqId.current) setLoading(false)
        }
      })()
    })
    return () => off?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, relPath, extractKey])

  return { content, truncated, loading, error }
}
