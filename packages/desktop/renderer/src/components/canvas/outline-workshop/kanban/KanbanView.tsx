import { useEffect, useMemo, useRef, useState } from 'react'
import { KanbanAmbient } from './KanbanAmbient.js'
import { KanbanCard, type KanbanProsePreview } from './KanbanCard.js'
import type { OutlineDocument } from '@muses/writing-contracts'
import { usePointerPan } from '../hooks/usePointerPan.js'

// Module-level constant so the render-time scope-mismatch fallback
// doesn't allocate a fresh literal each render.
const EMPTY_PREVIEWS: Record<string, KanbanProsePreview> = {}

interface KanbanViewProps {
  readonly doc: OutlineDocument
  readonly onStartPlanning?: (nodeId: string) => void
  readonly onOpenEditor?: (nodeId: string) => void
  readonly onSendToChat?: (nodeId: string) => void
  readonly onReplan?: (nodeId: string) => void
  readonly onAddChapter?: () => void
}

export function KanbanView({
  doc,
  onStartPlanning,
  onOpenEditor,
  onSendToChat,
  onReplan,
  onAddChapter,
}: KanbanViewProps) {
  // Horizontal drag-to-pan (same hook the timeline uses). Kanban only
  // scrolls on the x-axis, so panUpdate's scrollLeft-only behavior fits.
  const kbRef = useRef<HTMLDivElement>(null)
  usePointerPan(kbRef)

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

  // bela #738 fix: previews state carries the bookId it was fetched
  // for. Rendering only consumes previews when the stored bookId
  // matches the doc currently being shown — so when the user navigates
  // between books that share chapter node ids (very common in this
  // schema), book A's prose never paints onto book B's card while
  // B's request is pending or after B's request rejects.
  type PreviewsForBook = {
    readonly bookId: string
    readonly previews: Record<string, KanbanProsePreview>
  }
  const [previewsState, setPreviewsState] = useState<PreviewsForBook>({
    bookId: '',
    previews: {},
  })

  // Stable string fingerprint so the effect dep array doesn't re-fire
  // every time the parent re-renders (useMemo's identity churns with doc).
  const writtenKey = writtenChapterIds.join('|')

  useEffect(() => {
    if (writtenChapterIds.length === 0) return
    const api = window.muses?.outline?.chapterPreviews
    // Hide-on-undef: in browser-only dev (Vite 5173 without Electron) or
    // very-early renders the preload bridge isn't there. Skip silently
    // — cards render the existing outline cascade until next mount.
    if (typeof api !== 'function') return

    // Each effect run owns its own `cancelled` closure. React's cleanup
    // runs BEFORE the next effect invocation, so on every dep change
    // the prior closure flips cancelled=true and its pending IPC's
    // settlement is dropped. That's the entire stale-response guard.
    const requestBookId = doc.bookId
    let cancelled = false
    // maxChars: 0 = unlimited. The Kanban card renders the full chapter
    // body in its own scroll region (see .ow-kb-card-scroll in
    // workshop.css), so we ask main for the whole text instead of the
    // 140-char preview summary. buildChapterPreview treats <= 0 as
    // "no truncation" and returns the text with truncated=false.
    void api({ bookId: requestBookId, nodeIds: writtenChapterIds, maxChars: 0 })
      .then((res) => {
        if (cancelled) return
        setPreviewsState({ bookId: requestBookId, previews: res.previews ?? {} })
      })
      .catch(() => {
        if (cancelled) return
        // Failure path: if the previous successful state belongs to
        // THIS book, keep showing it (better than the outline cascade
        // for a transient blip). If it belongs to a previous book,
        // flush it so the cross-book leak window closes even on a
        // failed new request.
        setPreviewsState((prev) =>
          prev.bookId === requestBookId ? prev : { bookId: requestBookId, previews: {} },
        )
      })
    return () => {
      cancelled = true
    }
    // writtenChapterIds itself is unstable across re-renders; the
    // joined key string is the genuine identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.bookId, writtenKey])

  // Render-time scope gate: only consume previews when they were
  // fetched for the doc currently being rendered. This is the
  // load-bearing line — without it a chapter id reused across books
  // would surface book A's prose on book B's card during the gap
  // between bookId change and the new response landing.
  const visiblePreviews =
    previewsState.bookId === doc.bookId ? previewsState.previews : EMPTY_PREVIEWS

  return (
    <div className="ow-kb-scroll" ref={kbRef}>
      <div className="ow-kb-track">
        <KanbanAmbient />
        {chapters.map((chId) => {
          const node = doc.nodes[chId]
          if (!node) return null
          const preview = visiblePreviews[chId]
          const cardProps = {
            node,
            ...(preview ? { prosePreview: preview } : {}),
            ...(onStartPlanning ? { onStartPlanning } : {}),
            ...(onOpenEditor ? { onOpenEditor } : {}),
            ...(onSendToChat ? { onSendToChat } : {}),
            ...(onReplan ? { onReplan } : {}),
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
