import { useEffect, useState } from 'react'

export interface ChapterCardData {
  title: string | null
  wordCount: number | null
  revisionCount: number | null
}

/**
 * Reads chapter title, word count, and revision count for the given chapter path.
 * Each field is independently nullable — backend may not expose all sources yet.
 * Per design "no mock" rule: any source we can't read returns null, not fake data.
 */
export function useChapterCardData(chapterPath: string | null): ChapterCardData | null {
  const [data, setData] = useState<ChapterCardData | null>(null)

  useEffect(() => {
    if (chapterPath === null) {
      setData(null)
      return
    }
    let cancelled = false
    void (async () => {
      // Title: try book session lookup. If IPC method exists, use it; else null.
      // TODO[C2-INTEGRATE]: wire to real source if Step 2 audit found one
      const title: string | null = null

      // Word count: read chapter file content if accessible via IPC
      // TODO[C2-INTEGRATE]: wire to real source if Step 2 audit found one
      const wordCount: number | null = null

      // Revision count: draft store lookup if API exposes per-chapter draft history
      // TODO[C2-INTEGRATE]: wire to real source if Step 2 audit found one
      const revisionCount: number | null = null

      if (!cancelled) setData({ title, wordCount, revisionCount })
    })()
    return () => {
      cancelled = true
    }
  }, [chapterPath])

  return data
}
