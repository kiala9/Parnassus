import { useState } from 'react'
import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import type { Session } from '../../../../shared/session'
import { useBook } from '../../hooks/use-book'
import { useSession } from '../../hooks/use-session'
import { useProviders } from '../../hooks/use-providers'
import { AdoptToBookBanner } from './AdoptToBookBanner'
import { ArchitectWorkshop } from './ArchitectWorkshop'
import { CanvasUtilityBar } from './CanvasUtilityBar'
import { Composer } from './Composer'
import { Thread } from './Thread'
import { NoBookEmptyState } from '../empty-state/NoBookEmptyState'
import {
  NoActiveSessionState,
  NoActiveSessionStateProps,
} from '../empty-state/NoActiveSessionState'

export interface CanvasViewProps {
  activeSessionId: string | null
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  onBeginChapter: (chapter: number, tag: ChapterTagLite) => void
  runInFlight: boolean
  onOpenBookPicker: () => void
  onOpenNewBookWizard: () => void
  onOpenSettings: () => void
  noActiveSessionProps: NoActiveSessionStateProps
  onAdopt: (session: Session) => void
}

export function CanvasView({
  activeSessionId,
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  onBeginChapter,
  runInFlight,
  onOpenBookPicker,
  onOpenNewBookWizard,
  onOpenSettings,
  noActiveSessionProps,
  onAdopt,
}: CanvasViewProps) {
  const { current } = useBook()
  const hasBookBible = current?.hasBookBible ?? true
  const sessionState = useSession(activeSessionId)
  const { providers } = useProviders()
  const hasActiveProvider = providers.some((p) => p.isActive)
  const [composerInjection, setComposerInjection] = useState<string | null>(
    null,
  )

  const handleRewind = async (messageId: string) => {
    const target = sessionState.session?.messages.find(
      (m) => m.id === messageId,
    )
    if (!target) return
    await sessionState.rewindTo(messageId)
    setComposerInjection(target.content)
  }

  if (noActiveSessionProps.scope.kind === 'book' && !current && !activeSessionId) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          onBeginChapter={onBeginChapter}
          runInFlight={runInFlight}
          hasBookBible={hasBookBible}
        />
        <NoBookEmptyState
          onOpenExisting={onOpenBookPicker}
          onCreateNew={onOpenNewBookWizard}
        />
      </main>
    )
  }

  // P3-1: Book loaded but no bookBible yet → ArchitectWorkshop takeover.
  // Takes precedence over no-active-session: a fresh book may have neither
  // bookBible nor sessions, and the user must complete the workshop first.
  if (current && !hasBookBible) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          onBeginChapter={onBeginChapter}
          runInFlight={runInFlight}
          hasBookBible={hasBookBible}
        />
        {/* P2-8 hotfix: key on bookId forces remount when switching books, so
            no stale activeIndex/activeDraft/edit-state leaks across books.
            Defense in depth — useBookBibleDrafts also busts its cacheRef
            on bookId change (see hook impl). */}
        <ArchitectWorkshop
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
        />
      </main>
    )
  }

  if (activeSessionId === null) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          onBeginChapter={onBeginChapter}
          runInFlight={runInFlight}
          hasBookBible={hasBookBible}
        />
        <NoActiveSessionState {...noActiveSessionProps} />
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
        hasBookBible={hasBookBible}
      />
      <Thread
        messages={sessionState.session?.messages ?? []}
        messageGroups={sessionState.messageGroups}
        sending={sessionState.sending}
        onRetry={() => sessionState.regenerate()}
        onRewind={handleRewind}
        onEdit={(messageId, newContent) =>
          sessionState.editAndResend(messageId, newContent)
        }
        onSetActiveVersion={(groupId, versionIndex) =>
          sessionState.setActiveVersion(groupId, versionIndex)
        }
        actionsDisabled={sessionState.sending}
      />
      {sessionState.session?.scope === 'scratch' && (
        <AdoptToBookBanner
          session={sessionState.session}
          onAdopt={() => onAdopt(sessionState.session!)}
        />
      )}
      <Composer
        onSend={sessionState.appendMessage}
        sending={sessionState.sending}
        error={sessionState.error}
        onClearError={sessionState.clearError}
        onOpenSettings={onOpenSettings}
        hasActiveProvider={hasActiveProvider}
        injectedText={composerInjection}
        onInjectedTextConsumed={() => setComposerInjection(null)}
      />
    </main>
  )
}
