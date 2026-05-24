import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { useChat } from '../../hooks/use-chat'
import { CanvasUtilityBar } from './CanvasUtilityBar'
import { Composer } from './Composer'
import { Thread } from './Thread'
import { NoBookEmptyState } from '../empty-state/NoBookEmptyState'

export interface CanvasViewProps {
  sessionId: string
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  onBeginChapter: (chapter: number, tag: ChapterTagLite) => void
  runInFlight: boolean
  onOpenBookPicker: () => void
  onOpenNewBookWizard: () => void
}

export function CanvasView({
  sessionId,
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  onBeginChapter,
  runInFlight,
  onOpenBookPicker,
  onOpenNewBookWizard,
}: CanvasViewProps) {
  const { current } = useBook()
  const { messages, send, sending } = useChat(sessionId)

  if (!current) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          onBeginChapter={onBeginChapter}
          runInFlight={runInFlight}
        />
        <NoBookEmptyState
          onOpenExisting={onOpenBookPicker}
          onCreateNew={onOpenNewBookWizard}
        />
      </main>
    )
  }

  return (
    <main className="canvas" aria-label="Writing canvas">
      <CanvasUtilityBar
        onToggleRightSidebar={onToggleRightSidebar}
        isRightSidebarVisible={isRightSidebarVisible}
        onTogglePipeline={onTogglePipeline}
        isPipelineOpen={isPipelineOpen}
        onBeginChapter={onBeginChapter}
        runInFlight={runInFlight}
      />
      <Thread messages={messages} />
      <Composer onSend={send} disabled={sending} />
    </main>
  )
}
