import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { TimelineView } from './timeline/TimelineView.js'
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

function WorkshopContent({ bookId, bookTitle, genre, hasStoryFrame, onBeginNextChapter }: WorkshopScreenProps) {
  const { state } = useWorkshop()
  const { doc, loading, error, reload } = useOutline(bookId)

  if (loading) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar bookTitle={bookTitle} {...(genre ? { genre } : {})} {...(onBeginNextChapter ? { onBeginNextChapter } : {})} />
        <div className="ow-loading">加载大纲中...</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="ow-screen">
        <WorkshopTopBar bookTitle={bookTitle} {...(genre ? { genre } : {})} {...(onBeginNextChapter ? { onBeginNextChapter } : {})} />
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
        <WorkshopTopBar bookTitle={bookTitle} {...(genre ? { genre } : {})} {...(onBeginNextChapter ? { onBeginNextChapter } : {})} />
        <div className="ow-empty">大纲为空</div>
      </div>
    )
  }

  const chips = deriveAdvisoryChips(doc, hasStoryFrame)

  return (
    <div className="ow-screen">
      <WorkshopTopBar bookTitle={bookTitle} {...(genre ? { genre } : {})} {...(onBeginNextChapter ? { onBeginNextChapter } : {})} />
      <AdvisoryChips chips={chips} />
      <div className="ow-view-deck">
        {state.view === 'timeline' && <TimelineView doc={doc} />}
        {state.view === 'kanban' && (
          <div className="ow-empty">Kanban — Batch 2</div>
        )}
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
