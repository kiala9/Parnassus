import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { TimelineView } from './timeline/TimelineView.js'
import { KanbanView } from './kanban/KanbanView.js'
import { AdvisoryChips } from './AdvisoryChips.js'
import { deriveAdvisoryChips } from './derive-node-state.js'
import { useOutline } from './hooks/useOutline.js'

interface WorkshopScreenProps {
  readonly bookId: string
  readonly bookTitle: string
  readonly genre?: string
  readonly hasStoryFrame: boolean
  readonly onClose?: () => void
  readonly onBeginNextChapter?: () => void
}

function WorkshopContent({
  bookId,
  bookTitle,
  genre,
  hasStoryFrame,
  onBeginNextChapter,
  onClose,
}: WorkshopScreenProps) {
  const { state } = useWorkshop()
  const { doc, loading, error, reload } = useOutline(bookId)
  const topBarProps = {
    bookTitle,
    ...(genre ? { genre } : {}),
    ...(onBeginNextChapter ? { onBeginNextChapter } : {}),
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
      <AdvisoryChips chips={chips} />
      <div className="ow-view-deck">
        {/* key={bookId} forces unmount on book switch so per-book local
            state (dismissedProposals, hover/scroll position) resets
            cleanly instead of bleeding between books. */}
        {state.view === 'timeline' && (
          <TimelineView key={bookId} doc={doc} bookId={bookId} onReload={reload} />
        )}
        {state.view === 'kanban' && <KanbanView doc={doc} />}
      </div>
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
