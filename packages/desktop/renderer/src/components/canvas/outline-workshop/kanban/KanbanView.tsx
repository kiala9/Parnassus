import { useEffect, useMemo, useState } from 'react'
import { KanbanAmbient } from './KanbanAmbient.js'
import { KanbanCard, type KanbanProsePreview } from './KanbanCard.js'
import type { OutlineDocument } from '@muses/writing-contracts'

interface KanbanViewProps {
  readonly doc: OutlineDocument
  readonly onStartPlanning?: (nodeId: string) => void
  readonly onOpenEditor?: (nodeId: string) => void
  readonly onSendToChat?: (nodeId: string) => void
  readonly onAddChapter?: () => void
}

export function KanbanView({
  doc,
  onStartPlanning,
  onOpenEditor,
  onSendToChat,
  onAddChapter,
}: KanbanViewProps) {
  const chapters = useMemo(() => {
    const root = doc.nodes[doc.rootId]
    if (!root) return []
    const result: string[] = []
    for (const volId of root.children) {
      const vol = doc.nodes[volId]
      if (!vol) continue
      if (vol.type === 'volume') {
        for (const chId of vol.children) {
          if (doc.nodes[chId]?.type === 'chapter') result.push(chId)
        }
      } else if (vol.type === 'chapter') {
        result.push(volId)
      }
    }
    return result
  }, [doc])

  // Only chapters whose draft has landed can have prose on disk; planned
  // / outline-only chapters always render the beat/summary cascade.
  const writtenChapterIds = useMemo(() => {
    const out: string[] = []
    for (const chId of chapters) {
      const node = doc.nodes[chId]
      if (!node) continue
      if (
        node.contentStatus === 'drafted' ||
        node.contentStatus === 'revised' ||
        node.contentStatus === 'completed'
      ) {
        out.push(chId)
      }
    }
    return out
  }, [chapters, doc])

  const [previews, setPreviews] = useState<Record<string, KanbanProsePreview>>({})

  // Stable string fingerprint so the effect dep array doesn't re-fire
  // every time the parent re-renders (useMemo's identity churns with doc).
  const writtenKey = writtenChapterIds.join('|')

  useEffect(() => {
    if (writtenChapterIds.length === 0) {
      // Functional setter so the empty-mount common case doesn't enqueue
      // a no-op re-render (Object.is({}, {}) is false → fresh empty
      // literal would defeat React's bail-out).
      setPreviews((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }
    const api = window.muses?.outline?.chapterPreviews
    // Hide-on-undef: in browser-only dev (Vite 5173 without Electron) or
    // very-early renders the preload bridge isn't there. Skip silently
    // — cards render the existing outline cascade until next mount.
    if (typeof api !== 'function') return

    // Each effect run owns its own `cancelled` closure. React's cleanup
    // runs BEFORE the next effect invocation, so on every dep change
    // the prior closure flips cancelled=true and its pending IPC's
    // settlement is dropped. That's the entire stale-response guard.
    let cancelled = false
    void api({ bookId: doc.bookId, nodeIds: writtenChapterIds })
      .then((res) => {
        if (cancelled) return
        setPreviews(res.previews ?? {})
      })
      .catch(() => {
        if (cancelled) return
        // Failure path: keep cards on the outline cascade. Don't
        // clear previews — a previous success for the same set of
        // chapters is still a better display than the fallback.
      })
    return () => {
      cancelled = true
    }
    // writtenChapterIds itself is unstable across re-renders; the
    // joined key string is the genuine identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.bookId, writtenKey])

  return (
    <div className="ow-kb-scroll">
      <div className="ow-kb-track">
        <KanbanAmbient />
        {chapters.map((chId) => {
          const node = doc.nodes[chId]
          if (!node) return null
          const preview = previews[chId]
          const cardProps = {
            node,
            ...(preview ? { prosePreview: preview } : {}),
            ...(onStartPlanning ? { onStartPlanning } : {}),
            ...(onOpenEditor ? { onOpenEditor } : {}),
            ...(onSendToChat ? { onSendToChat } : {}),
          }
          return <KanbanCard key={chId} {...cardProps} />
        })}
        {onAddChapter && (
          <button
            type="button"
            className="ow-kb-add"
            aria-label="新章节"
            onClick={onAddChapter}
          >
            <span style={{ fontSize: 24 }} aria-hidden="true">+</span>
            <span>新章节</span>
          </button>
        )}
      </div>
    </div>
  )
}
