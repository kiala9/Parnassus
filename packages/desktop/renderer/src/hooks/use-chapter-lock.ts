import { useEffect, useState } from 'react'

export interface UseChapterLockProps {
  bookId: string | null
  relPath: string | null
  onReload: () => void
}

export function parseChapterNumber(relPath: string | null): number | null {
  if (!relPath) return null
  const match = relPath.match(/\.swarm[\\/]chapters[\\/](\d{4})[\\/]text\.md/)
  return match && match[1] ? parseInt(match[1], 10) : null
}

export function useChapterLock({
  bookId,
  relPath,
  onReload,
}: UseChapterLockProps) {
  const [locked, setLocked] = useState(false)
  const chapterNum = parseChapterNumber(relPath)

  useEffect(() => {
    if (!bookId || chapterNum === null) {
      setLocked(false)
      return
    }

    let active = true

    // Check initial pipeline status
    window.muses?.pipeline?.status?.().then((status) => {
      if (!active) return
      if (status.hasPipeline && status.chapter === chapterNum) {
        setLocked(true)
      }
    }).catch(() => {})

    // Subscribe to events
    const offPipelinePhase = window.muses?.events?.onPipelinePhase?.((payload) => {
      if (payload.chapter === chapterNum) {
        setLocked(true)
      }
    })

    const offRunEnded = window.muses?.events?.onRunEnded?.((payload) => {
      // Any run ended means we should unlock and trigger a reload
      setLocked(false)
      onReload()
    })

    const offRunCompleted = window.muses?.events?.onRunCompleted?.((payload) => {
      if (payload.chapter === chapterNum) {
        setLocked(false)
        onReload()
      }
    })

    const offChapterSaved = window.muses?.events?.onChapterSaved?.((payload) => {
      if (payload.chapter === chapterNum) {
        setLocked(false)
        onReload()
      }
    })

    return () => {
      active = false
      offPipelinePhase?.()
      offRunEnded?.()
      offRunCompleted?.()
      offChapterSaved?.()
    }
  }, [bookId, chapterNum, onReload])

  return { locked }
}
