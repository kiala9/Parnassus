import { useCallback } from 'react'
import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { TimelineView } from './timeline/TimelineView.js'
import { KanbanView } from './kanban/KanbanView.js'
import { AdvisoryChips } from './AdvisoryChips.js'
import { ScratchpadDrawer } from './scratchpad/ScratchpadDrawer.js'
import { deriveAdvisoryChips, type AdvisoryChip } from './derive-node-state.js'
import { useOutline } from './hooks/useOutline.js'
import { useScratchpad } from './hooks/useScratchpad.js'

interface WorkshopScreenProps {
  readonly bookId: string
  readonly bookTitle: string
  readonly genre?: string
  readonly hasStoryFrame: boolean
  readonly onClose?: () => void
  readonly onBeginNextChapter?: () => void
  /**
   * Used by the "参考积累" advisory chip — switches the canvas back
   * out of the outline-workshop and into the Architect Workshop so
   * the author can finish their bookBible. CanvasView wires this to
   * its setOutlineWorkshopOpen(false) + setWorkshopReopened(true)
   * pair.
   */
  readonly onNavigateArchitect?: () => void
}

function WorkshopContent({
  bookId,
  bookTitle,
  genre,
  hasStoryFrame,
  onBeginNextChapter,
  onClose,
  onNavigateArchitect,
}: WorkshopScreenProps) {
  const { state, dispatch } = useWorkshop()
  const { doc, loading, error, reload } = useOutline(bookId)
  const { notes, loading: scratchpadLoading, setNotes } = useScratchpad(bookId)

  // Advisory chip navigation: each chip pins (or routes to) the
  // node the author should fill in next. handler is a no-op when
  // doc isn't loaded yet so spurious clicks during the loading state
  // don't dispatch with stale data.
  const handleChipNavigate = useCallback(
    (chipId: AdvisoryChip['id']) => {
      if (!doc) return
      switch (chipId) {
        case 'reference':
          onNavigateArchitect?.()
          return
        case 'premise':
          dispatch({ type: 'PIN_NODE', nodeId: doc.rootId })
          return
        case 'setting': {
          const firstVol = Object.values(doc.nodes).find((n) => n.type === 'volume')
          if (firstVol) dispatch({ type: 'PIN_NODE', nodeId: firstVol.id })
          return
        }
        case 'outline': {
          const firstCertified = Object.values(doc.nodes).find(
            (n) => n.type === 'chapter' && n.synopsis.reviewState === 'certified',
          )
          if (firstCertified) dispatch({ type: 'PIN_NODE', nodeId: firstCertified.id })
          return
        }
        case 'firstChapter': {
          const chapters = Object.values(doc.nodes)
            .filter((n) => n.type === 'chapter')
            .sort(
              (a, b) =>
                (a.pipelineChapter ?? Infinity) - (b.pipelineChapter ?? Infinity),
            )
          if (chapters[0]) dispatch({ type: 'PIN_NODE', nodeId: chapters[0].id })
          return
        }
      }
    },
    [doc, dispatch, onNavigateArchitect],
  )

  // "开始下一章" is navigation-only: pin the first chapter that is
  // certified but not yet drafted so the author lands inside the
  // pipeline starting point. The actual Pipeline trigger sits inside
  // ChapterPanel.Pipeline (Batch 3); this button never starts a
  // long-running task on its own. Hidden when no eligible chapter
  // exists so it doesn't ship as a clickable no-op.
  const nextChapterId = doc
    ? Object.values(doc.nodes)
        .filter(
          (n) =>
            n.type === 'chapter' &&
            n.synopsis.reviewState === 'certified' &&
            n.contentStatus === 'planned',
        )
        .sort(
          (a, b) =>
            (a.pipelineChapter ?? Infinity) - (b.pipelineChapter ?? Infinity),
        )[0]?.id ?? null
    : null
  const handleStartNextChapter = useCallback(() => {
    if (nextChapterId) {
      dispatch({ type: 'PIN_NODE', nodeId: nextChapterId })
    }
  }, [nextChapterId, dispatch])

  const effectiveBeginNextChapter =
    onBeginNextChapter ?? (nextChapterId ? handleStartNextChapter : undefined)

  const topBarProps = {
    bookTitle,
    ...(genre ? { genre } : {}),
    ...(effectiveBeginNextChapter ? { onBeginNextChapter: effectiveBeginNextChapter } : {}),
    ...(onClose ? { onClose } : {}),
  }

  if (loading) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-loading">加载大纲中...</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-error">
          加载失败：{error.message}
          <button className="ow-error-reload" onClick={() => void reload()}>重试</button>
        </div>
      </div>
    )
  }

  if (!doc) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar {...topBarProps} />
        <div className="ow-empty">大纲为空</div>
      </div>
    )
  }

  const chips = deriveAdvisoryChips(doc, hasStoryFrame)

  return (
    <div className="ow-screen">
      <WorkshopTopBar {...topBarProps} />
      <AdvisoryChips chips={chips} onChipClick={(chip) => handleChipNavigate(chip.id)} />
      <div className="ow-view-deck">
        {/* key={bookId} forces unmount on book switch so per-book local
            state (dismissedProposals, hover/scroll position) resets
            cleanly instead of bleeding between books. */}
        {state.view === 'timeline' && (
          <TimelineView key={bookId} doc={doc} bookId={bookId} onReload={reload} />
        )}
        {state.view === 'kanban' && <KanbanView doc={doc} />}
      </div>
      <ScratchpadDrawer notes={notes} onNotesChange={setNotes} loading={scratchpadLoading} />
    </div>
  )
}

export function WorkshopScreen(props: WorkshopScreenProps) {
  return (
    <WorkshopProvider>
      <WorkshopContent {...props} />
    </WorkshopProvider>
  )
}
