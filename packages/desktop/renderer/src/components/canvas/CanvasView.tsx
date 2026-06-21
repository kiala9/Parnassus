import { useEffect, useRef, useState } from 'react'
import type {
  ChapterTagLite,
  ProviderProfile,
} from '../../../../shared/ipc-contract'
import type { ChatMessageMetadata, Session } from '../../../../shared/session'
import { useBook } from '../../hooks/use-book'
import { useSession } from '../../hooks/use-session'
import { useProviders } from '../../hooks/use-providers'
import { AdoptToBookBanner } from './AdoptToBookBanner'
import { ArchitectWorkshop } from './architect-workshop'
import { WorkshopScreen } from './outline-workshop/WorkshopScreen'
import { CodexManagerModal } from './outline-workshop/CodexManagerModal'
import { CanvasUtilityBar } from './CanvasUtilityBar'
import { LiveBibleEditScreen } from './LiveBibleEditScreen'
import { PipelineCertGuardModal } from './PipelineCertGuardModal'
import { resolveChapterCertState, type ChapterCertState } from './resolve-chapter-cert-state'
import type { StagedChapterRun } from './BeginChapterButton'
import { Composer } from './Composer'
import { Thread } from './Thread'
import { NoBookEmptyState } from '../empty-state/NoBookEmptyState'
import {
  NoActiveSessionState,
  NoActiveSessionStateProps,
} from '../empty-state/NoActiveSessionState'

// P8-3 scope, hidden 2026-06-20 per user: the live 设定稿 editor diverges from the
// architect workshop and is rarely re-entered post-architect. Flip to true to restore.
const LIVE_BIBLE_EDIT_ENABLED = false

export interface CanvasViewProps {
  activeSessionId: string | null
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  isRoutingOpen: boolean
  onToggleRouting: () => void
  onBeginChapter: (
    chapter: number,
    tag: ChapterTagLite,
    metadata?: ChatMessageMetadata,
  ) => void
  runInFlight: boolean
  runningChapter?: number | null | undefined
  onOpenBookPicker: () => void
  onOpenNewBookWizard: () => void
  onOpenSettings: () => void
  noActiveSessionProps: NoActiveSessionStateProps
  onAdopt: (session: Session) => void
  stagedRuns?: ReadonlyArray<StagedChapterRun>
  onTakeoverStagedRun?: (chapter: number) => void
}

export function CanvasView({
  activeSessionId,
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  isRoutingOpen,
  onToggleRouting,
  onBeginChapter,
  runInFlight,
  runningChapter,
  onOpenBookPicker,
  onOpenNewBookWizard,
  onOpenSettings,
  noActiveSessionProps,
  onAdopt,
  stagedRuns,
  onTakeoverStagedRun,
}: CanvasViewProps) {
  const { current } = useBook()
  const hasBookBible = current?.hasBookBible === true
  const sessionState = useSession(activeSessionId)
  const composerMetadataRef = useRef<ChatMessageMetadata | undefined>(undefined)
  const { profiles } = useProviders()
  const hasActiveProvider = profiles.some((p: ProviderProfile) => p.isEnabled)
  const [composerInjection, setComposerInjection] = useState<string | null>(
    null,
  )
  // P2-8: user can re-enter the ArchitectWorkshop after final is set, as
  // long as Chapter 1 has not started. CanvasUtilityBar's "重审设定稿"
  // button flips this to true; ArchitectWorkshop's "返回写作" button (via
  // onClose) flips it back to false.
  const [workshopReopened, setWorkshopReopened] = useState(false)
  // P8-1: outline-workshop overlay. Decoupled from ArchitectWorkshop —
  // opens only when bookBible is already final. Resets on book switch
  // so a stale "open" state from book A doesn't bleed into book B.
  const [outlineWorkshopOpen, setOutlineWorkshopOpen] = useState(false)
  const [liveBibleEditOpen, setLiveBibleEditOpen] = useState(false)
  const [codexManagerOpen, setCodexManagerOpen] = useState(false)
  // Pipeline safety valve: when the user tries to begin a chapter whose
  // outline node is not yet certified, surface a modal instead of
  // immediately firing onBeginChapter. Stores the pending begin context
  // + the cert state so the modal can offer certify / begin-anyway /
  // cancel. Cleared on modal close (any path).
  const [guardState, setGuardState] = useState<{
    chapter: number
    tag: ChapterTagLite
    nodeId: string
    version: number
    error?: string
  } | null>(null)
  const chapter1Started = (current?.currentChapter ?? null) !== null

  // If chapter starts (e.g. user begins Ch 1 from another path), force-close
  // the workshop override — bookBible is now locked and the takeover would
  // be meaningless. Also close when bookId changes (different book).
  useEffect(() => {
    if (workshopReopened && chapter1Started) {
      setWorkshopReopened(false)
    }
  }, [workshopReopened, chapter1Started])
  useEffect(() => {
    setWorkshopReopened(false)
    setOutlineWorkshopOpen(false)
    setLiveBibleEditOpen(false)
    setCodexManagerOpen(false)
  }, [current?.bookId])

  const handleRewind = async (messageId: string) => {
    const target = sessionState.session?.messages.find(
      (m) => m.id === messageId,
    )
    if (!target) return
    await sessionState.rewindTo(messageId)
    setComposerInjection(target.content)
  }

  const handleBeginChapter = async (chapter: number, tag: ChapterTagLite) => {
    const bookId = current?.bookId
    // No book context → skip the valve (no outline to check).
    if (!bookId) {
      onBeginChapter(chapter, tag, composerMetadataRef.current)
      return
    }
    let doc
    try {
      doc = await window.muses?.outline?.load(bookId)
    } catch {
      // load failed → skip valve, let begin proceed (fail-open)
    }
    const st: ChapterCertState = doc
      ? resolveChapterCertState(doc, chapter)
      : { kind: 'none' }
    if (st.kind === 'none' || st.kind === 'certified') {
      onBeginChapter(chapter, tag, composerMetadataRef.current)
      return
    }
    // uncertified → open the guard modal
    setGuardState({
      chapter,
      tag,
      nodeId: st.nodeId,
      version: st.version,
    })
  }

  const handleGuardBeginAnyway = () => {
    if (!guardState) return
    const { chapter, tag } = guardState
    setGuardState(null)
    onBeginChapter(chapter, tag, composerMetadataRef.current)
  }

  const handleGuardCertifyAndBegin = async () => {
    if (!guardState) return
    const { chapter, tag, nodeId, version } = guardState
    const bookId = current?.bookId
    if (!bookId) {
      setGuardState(null)
      onBeginChapter(chapter, tag, composerMetadataRef.current)
      return
    }
    try {
      await window.muses?.outline?.certify({
        bookId,
        nodeId,
        expectedVersion: version,
      })
      setGuardState(null)
      onBeginChapter(chapter, tag, composerMetadataRef.current)
    } catch (e) {
      setGuardState((prev) =>
        prev
          ? { ...prev, error: e instanceof Error ? e.message : '认证失败' }
          : null,
      )
    }
  }

  const openLiveBibleEdit = () => {
    setCodexManagerOpen(false)
    setLiveBibleEditOpen(true)
  }

  const liveBibleEditHandler = LIVE_BIBLE_EDIT_ENABLED ? openLiveBibleEdit : undefined

  const openCodexManager = () => {
    setLiveBibleEditOpen(false)
    setCodexManagerOpen(true)
  }

  // Pipeline safety valve modal — extracted so it can be placed in every
  // branch that wires onBeginChapter={handleBeginChapter}. The modal is
  // position:fixed (viewport overlay) so it renders correctly from any branch.
  const guardModal = guardState ? (
    <PipelineCertGuardModal
      chapter={guardState.chapter}
      onCertifyAndBegin={() => { void handleGuardCertifyAndBegin() }}
      onBeginAnyway={handleGuardBeginAnyway}
      onCancel={() => setGuardState(null)}
      {...(guardState.error ? { error: guardState.error } : {})}
    />
  ) : null

  if (noActiveSessionProps.scope.kind === 'book' && !current && !activeSessionId) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        <NoBookEmptyState
          onOpenExisting={onOpenBookPicker}
          onCreateNew={onOpenNewBookWizard}
        />
        {guardModal}
      </main>
    )
  }

  // P3-1: Book loaded but no bookBible yet → ArchitectWorkshop takeover.
  // P2-8: also takeover when user explicitly re-opens workshop pre-Ch1
  // (workshopReopened state, set by CanvasUtilityBar 重审设定稿 button).
  // Takes precedence over no-active-session: a fresh book may have neither
  // bookBible nor sessions, and the user must complete the workshop first.
  if (current && (!hasBookBible || workshopReopened)) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        {/* P2-8 hotfix: key on bookId forces remount when switching books, so
            no stale activeIndex/activeDraft/edit-state leaks across books.
            Defense in depth — useBookBibleDrafts also busts its cacheRef
            on bookId change (see hook impl).
            onClose only when reopened (already-final flow); fresh-book flow
            has no exit (must finalize first). */}
        <ArchitectWorkshop
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          {...(workshopReopened
            ? { onClose: () => setWorkshopReopened(false) }
            : {})}
        />
        {guardModal}
      </main>
    )
  }

  if (current && hasBookBible && liveBibleEditOpen) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          onReopenWorkshop={() => setWorkshopReopened(true)}
          onOpenOutlineWorkshop={() => setOutlineWorkshopOpen(true)}
          {...(liveBibleEditHandler ? { onOpenLiveBibleEdit: liveBibleEditHandler } : {})}
          onOpenCodex={openCodexManager}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        <LiveBibleEditScreen
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          onClose={() => setLiveBibleEditOpen(false)}
        />
        {guardModal}
      </main>
    )
  }

  if (current && hasBookBible && codexManagerOpen) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          onReopenWorkshop={() => setWorkshopReopened(true)}
          onOpenOutlineWorkshop={() => setOutlineWorkshopOpen(true)}
          {...(liveBibleEditHandler ? { onOpenLiveBibleEdit: liveBibleEditHandler } : {})}
          onOpenCodex={openCodexManager}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        <CodexManagerModal
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          onClose={() => setCodexManagerOpen(false)}
        />
        {guardModal}
      </main>
    )
  }

  // P8-1: outline-workshop takeover when the user explicitly opens it.
  // Sits after ArchitectWorkshop (which gates on missing bookBible) and
  // before the default composer view. Remount on bookId so per-book
  // state in the Workshop tree never bleeds across switches.
  if (current && hasBookBible && outlineWorkshopOpen) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          onReopenWorkshop={() => setWorkshopReopened(true)}
          onOpenOutlineWorkshop={() => setOutlineWorkshopOpen(true)}
          {...(liveBibleEditHandler ? { onOpenLiveBibleEdit: liveBibleEditHandler } : {})}
          onOpenCodex={openCodexManager}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        <WorkshopScreen
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          genre={current.genre}
          hasStoryFrame={hasBookBible}
          onClose={() => setOutlineWorkshopOpen(false)}
          onNavigateArchitect={() => {
            // The "参考积累" advisory chip takes the author back into
            // the Architect Workshop so they can finish (or revise)
            // the bookBible. Close the outline overlay first so the
            // CanvasView ArchitectWorkshop conditional takes over.
            setOutlineWorkshopOpen(false)
            setWorkshopReopened(true)
          }}
        />
        {guardModal}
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
          isRoutingOpen={isRoutingOpen}
          onToggleRouting={onToggleRouting}
          onBeginChapter={handleBeginChapter}
          runInFlight={runInFlight}
          runningChapter={runningChapter}
          hasBookBible={hasBookBible}
          onReopenWorkshop={() => setWorkshopReopened(true)}
          onOpenOutlineWorkshop={() => setOutlineWorkshopOpen(true)}
          {...(liveBibleEditHandler ? { onOpenLiveBibleEdit: liveBibleEditHandler } : {})}
          onOpenCodex={openCodexManager}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: onTakeoverStagedRun }
            : {})}
        />
        <NoActiveSessionState {...noActiveSessionProps} />
        {guardModal}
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
        isRoutingOpen={isRoutingOpen}
        onToggleRouting={onToggleRouting}
        onBeginChapter={handleBeginChapter}
        runInFlight={runInFlight}
        runningChapter={runningChapter}
        hasBookBible={hasBookBible}
        onReopenWorkshop={() => setWorkshopReopened(true)}
        onOpenOutlineWorkshop={() => setOutlineWorkshopOpen(true)}
        {...(liveBibleEditHandler ? { onOpenLiveBibleEdit: liveBibleEditHandler } : {})}
        onOpenCodex={openCodexManager}
        {...(stagedRuns !== undefined ? { stagedRuns } : {})}
        {...(onTakeoverStagedRun !== undefined
          ? { onResumeStagedRun: onTakeoverStagedRun }
          : {})}
      />
      <Thread
        messages={sessionState.session?.messages ?? []}
        messageGroups={sessionState.messageGroups}
        sending={sessionState.sending}
        onRetry={() => sessionState.regenerate()}
        onRewind={handleRewind}
        onEdit={(messageId, newContent, metadata) =>
          sessionState.editAndResend(messageId, newContent, metadata ?? composerMetadataRef.current)
        }
        onSetActiveVersion={(groupId, versionIndex) =>
          sessionState.setActiveVersion(groupId, versionIndex)
        }
        onResolveToolCall={sessionState.resolveToolCall}
        actionsDisabled={sessionState.sending}
      />
      {sessionState.session?.scope === 'scratch' && (
        <AdoptToBookBanner
          session={sessionState.session}
          onAdopt={() => onAdopt(sessionState.session!)}
        />
      )}
      <Composer
        sessionId={activeSessionId}
        onSend={sessionState.appendMessage}
        onClearMessages={sessionState.clearMessages}
        sending={sessionState.sending}
        error={sessionState.error}
        onClearError={sessionState.clearError}
        onOpenSettings={onOpenSettings}
        hasActiveProvider={hasActiveProvider}
        injectedText={composerInjection}
        onInjectedTextConsumed={() => setComposerInjection(null)}
        composerMetadataRef={composerMetadataRef}
      />
      {guardModal}
    </main>
  )
}
