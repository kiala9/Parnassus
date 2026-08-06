import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  ChapterTagLite,
  ProviderProfile,
} from '../../../../shared/ipc-contract'
import type { ChatMessageMetadata, ModelOverrideKey, Session } from '../../../../shared/session'
import { useBook } from '../../hooks/use-book'
import { useSession } from '../../hooks/use-session'
import { useProviders } from '../../hooks/use-providers'
import { AdoptToBookBanner } from './AdoptToBookBanner'
import { ArchitectWorkshop } from './architect-workshop'
import { WorkshopScreen } from './outline-workshop/WorkshopScreen'
import { CodexScreen } from './outline-workshop/CodexScreen'
import { runWorkshopDirtyGuard } from './outline-workshop/workshop-dirty-registry.js'
import { CanvasUtilityBar } from './CanvasUtilityBar'
import { PipelineCertGuardModal } from './PipelineCertGuardModal'
import { PipelinePlanGateModal } from './PipelinePlanGateModal'
import { resolveChapterCertState, type ChapterCertState } from './resolve-chapter-cert-state'
import { computePlanState } from './plan-state'
import type { StagedChapterRun } from './BeginChapterButton'
import { Composer } from './Composer'
import { AskQuestionPanel, FoundationBriefPanel } from './AskQuestionPanel'
import { FoundationWeakLinksPanel } from './FoundationWeakLinksPanel'
import { useFoundationWeakLinksTab } from '../../hooks/useFoundationWeakLinksTab'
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
  isRoutingOpen: boolean
  onToggleRouting: () => void
  onBeginChapter: (
    chapter: number,
    tag: ChapterTagLite,
    metadata?: ChatMessageMetadata,
    opts?: { ignorePlan?: boolean; usePlan?: boolean },
  ) => void
  runInFlight: boolean
  runningChapter?: number | null | undefined
  onOpenBookPicker: () => void
  onOpenNewBookWizard: () => void
  onOpenSettings: () => void
  noActiveSessionProps: NoActiveSessionStateProps
  onAdopt: (session: Session) => void
  stagedRuns?: ReadonlyArray<StagedChapterRun>
  onTakeoverStagedRun?: (chapter: number, modelOverride?: ModelOverrideKey) => void
  outlineWorkshopOpen: boolean
  onOpenOutlineWorkshop: () => void
  onCloseOutlineWorkshop: () => void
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
  outlineWorkshopOpen,
  onOpenOutlineWorkshop,
  onCloseOutlineWorkshop,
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
  // The workshop stays reopenable after writing starts so the author can
  // revise the synopsis independently. Finalized BookBible canon remains
  // locked inside ArchitectWorkshop; reopening must not unlock other fields.
  const [workshopReopened, setWorkshopReopened] = useState(false)
  // A non-final draft used to force a permanent Workshop takeover. Keep the
  // initial takeover, but let authors return to their current book session and
  // re-enter through the utility bar. This state is navigation-only: it never
  // upgrades an audited draft into canonical BookBible state.
  const [workshopDismissed, setWorkshopDismissed] = useState(false)
  // outlineWorkshopOpen is now owned by App (hoisted) so the
  // NotificationCenterPanel can trigger it. CanvasView reads it as a prop.
  const [codexOpen, setCodexOpen] = useState(false)
  const [briefReviewOpen, setBriefReviewOpen] = useState(false)
  const [dismissedBriefKey, setDismissedBriefKey] = useState<string | null>(null)
  const foundationInterview = sessionState.session?.foundationInterview
  const weakLinksTab = useFoundationWeakLinksTab()
  const briefPanelKey = foundationInterview
    ? `${sessionState.session?.id ?? ''}:${foundationInterview.briefDraft?.createdAt ?? 'none'}:${foundationInterview.status}`
    : 'none'
  const autoOpenBrief = Boolean(
    foundationInterview
    && foundationInterview.status !== 'paused'
    && foundationInterview.status !== 'confirmed'
    && (foundationInterview.status === 'ready' || foundationInterview.status === 'error'),
  )
  const showBriefPanel = Boolean(
    foundationInterview
    && (briefReviewOpen || (autoOpenBrief && dismissedBriefKey !== briefPanelKey)),
  )
  const currentAsk = (() => {
    const current = foundationInterview?.currentQuestion
    if (current && foundationInterview?.status !== 'paused') {
      const message = sessionState.session?.messages.find((candidate) => candidate.id === current.messageId)
      const segment = message?.segments?.find(
        (candidate) => candidate.kind === 'askQuestion'
          && candidate.questionId === current.questionId
          && candidate.revision === current.revision,
      )
      if (segment?.kind === 'askQuestion') return { messageId: message!.id, segment }
    }
    if (foundationInterview && foundationInterview.status !== 'confirmed') return null
    const messages = [...(sessionState.session?.messages ?? [])].reverse()
    for (const message of messages) {
      const segment = [...(message.segments ?? [])].reverse().find(
        (candidate) => candidate.kind === 'askQuestion' && candidate.state === 'waiting',
      )
      if (segment?.kind === 'askQuestion') return { messageId: message.id, segment }
    }
    return null
  })()
  /** Deep-link target; book-scoped + generation token so stale guards cannot clobber newer requests. */
  const [requestedCodex, setRequestedCodex] = useState<{
    bookId: string
    proposalId: string
    token: number
  } | null>(null)
  const bookIdRef = useRef(current?.bookId ?? null)
  bookIdRef.current = current?.bookId ?? null
  const codexOpenRef = useRef(codexOpen)
  codexOpenRef.current = codexOpen
  const deepLinkTokenRef = useRef(0)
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
  // Pre-launch plan gate — opens when 开始第X章 hits a certified chapter that
  // already has an approved persisted plan (use this plan / ignore it / cancel).
  const [planGate, setPlanGate] = useState<{
    chapter: number
    tag: ChapterTagLite | undefined
    isTakeover?: boolean
  } | null>(null)
  const chapter1Started = (current?.currentChapter ?? null) !== null

  // BookBible canon is locked once writing starts, but the workshop remains
  // the host for the independently persisted synopsis viewer/editor.
  // Only a book switch closes the takeover.
  useEffect(() => {
    setWorkshopReopened(false)
    setWorkshopDismissed(false)
    onCloseOutlineWorkshop()
    setCodexOpen(false)
    deepLinkTokenRef.current += 1
    setRequestedCodex(null)
  }, [current?.bookId, onCloseOutlineWorkshop])

  useEffect(() => {
    const onOpenCodexProposal = (event: Event) => {
      const detail = (event as CustomEvent<{
        proposalId?: unknown
        bookId?: unknown
      }>).detail
      const proposalId = detail?.proposalId
      const bookId = detail?.bookId
      if (typeof proposalId !== 'string' || proposalId.length === 0) return
      if (typeof bookId !== 'string' || bookId.length === 0) return

      const token = ++deepLinkTokenRef.current

      void (async () => {
        // Ignore deep-links for a different book than the one currently open.
        if (bookIdRef.current !== bookId) return
        if (token !== deepLinkTokenRef.current) return

        // Switching onto Codex unmounts Workshop (and any other surface).
        // Refuse the switch when the active workshop/codex dirty guard declines.
        if (!codexOpenRef.current) {
          if (!(await runWorkshopDirtyGuard())) return
          // Guard may have taken time; book / newer request may have changed.
          if (bookIdRef.current !== bookId) return
          if (token !== deepLinkTokenRef.current) return
        } else if (token !== deepLinkTokenRef.current) {
          return
        }

        setRequestedCodex({ bookId, proposalId, token })
        setCodexOpen(true)
      })()
    }
    window.addEventListener('parnassus:open-codex-proposal', onOpenCodexProposal)
    return () => {
      window.removeEventListener('parnassus:open-codex-proposal', onOpenCodexProposal)
    }
  }, [])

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
      // Cert passes — but if the chapter already has an approved persisted
      // plan, gate the launch (use / ignore / cancel) instead of beginning
      // immediately. Reuse the already-loaded doc; no second outline.load.
      const planNode = doc
        ? Object.values(doc.nodes).find(
            (n) => n.type === 'chapter' && n.pipelineChapter === chapter,
          )
        : undefined
      const planState = computePlanState(doc, planNode?.id)
      if (planState === 'stale') {
        setPlanGate({ chapter, tag })
        return
      }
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

  const handleTakeoverStagedRun = async (chapter: number) => {
    // Takeover re-captures the composer's current model pick (same semantics
    // as a fresh begin) instead of silently inheriting the staged run's
    // original override.
    const takeoverModel = composerMetadataRef.current?.modelOverride
    const bookId = current?.bookId
    if (!bookId || !onTakeoverStagedRun) {
      onTakeoverStagedRun?.(chapter, takeoverModel)
      return
    }
    let doc
    try {
      doc = await window.muses?.outline?.load(bookId)
    } catch {
      // fail-open
    }
    const planNode = doc
      ? Object.values(doc.nodes).find(
          (n) => n.type === 'chapter' && n.pipelineChapter === chapter,
        )
      : undefined
    const planState = computePlanState(doc, planNode?.id)
    if (planState === 'stale') {
      setPlanGate({ chapter, tag: undefined, isTakeover: true })
      return
    }
    onTakeoverStagedRun(chapter, takeoverModel)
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

  const reopenWorkshop = () => {
    setCodexOpen(false)
    if (outlineWorkshopOpen) onCloseOutlineWorkshop()
    setWorkshopDismissed(false)
    setWorkshopReopened(true)
  }

  const closeWorkshop = () => {
    setWorkshopReopened(false)
    setWorkshopDismissed(true)
  }

  const openCodex = () => {
    setWorkshopReopened(false)
    setWorkshopDismissed(true)
    onCloseOutlineWorkshop()
    setCodexOpen(true)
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

  const planGateModal = planGate ? (
    <PipelinePlanGateModal
      chapter={planGate.chapter}
      onUsePlan={() => {
        const { chapter, tag, isTakeover } = planGate
        setPlanGate(null)
        if (isTakeover) {
          onTakeoverStagedRun?.(chapter, composerMetadataRef.current?.modelOverride)
        } else {
          // Explicit reuse: the backend only auto-promotes approved plans,
          // so a consumed/stale plan needs the usePlan flag to be honored.
          onBeginChapter(chapter, tag!, composerMetadataRef.current, { usePlan: true })
        }
      }}
      onIgnorePlan={() => {
        const { chapter, tag, isTakeover } = planGate
        setPlanGate(null)
        if (isTakeover) {
          onTakeoverStagedRun?.(chapter, composerMetadataRef.current?.modelOverride)
        } else {
          onBeginChapter(chapter, tag!, composerMetadataRef.current, { ignorePlan: true })
        }
      }}
      onCancel={() => setPlanGate(null)}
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
            ? { onResumeStagedRun: handleTakeoverStagedRun }
            : {})}
        />
        <NoBookEmptyState
          onOpenExisting={onOpenBookPicker}
          onCreateNew={onOpenNewBookWizard}
        />
        {guardModal}{planGateModal}
      </main>
    )
  }

  // P3-1: Book loaded but no bookBible yet → ArchitectWorkshop takeover.
  // Also takeover when the user explicitly re-opens the workshop. After Ch1
  // this is a read-only BookBible surface with synopsis-only editing.
  // (workshopReopened state, set by CanvasUtilityBar 重审设定稿 button).
  // Takes precedence over no-active-session on first entry. The author can
  // explicitly dismiss it without finalizing; chapter launch remains locked.
  if (
    current
    && !codexOpen
    && !outlineWorkshopOpen
    && ((!hasBookBible && !workshopDismissed) || workshopReopened)
  ) {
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
          onReopenWorkshop={reopenWorkshop}
          onOpenOutlineWorkshop={() => {
            setWorkshopReopened(false)
            setWorkshopDismissed(true)
            setCodexOpen(false)
            onOpenOutlineWorkshop()
          }}
          onOpenCodex={openCodex}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: handleTakeoverStagedRun }
            : {})}
        />
        {/* P2-8 hotfix: key on bookId forces remount when switching books, so
            no stale activeIndex/activeDraft/edit-state leaks across books.
            Defense in depth — useBookBibleDrafts also busts its cacheRef
            on bookId change (see hook impl).
            navigation dismissal never changes canonical BookBible state. */}
        <ArchitectWorkshop
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          foundationVersion={current.foundationVersion ?? 1}
          canUpgradeFoundation={!chapter1Started}
          currentChapter={current.currentChapter}
          synopsisVersion={current.synopsisVersion ?? (current.synopsis?.length ? 1 : 0)}
          {...(current.synopsis !== undefined
            ? { canonicalSynopsis: current.synopsis }
            : {})}
          {...(current.synopsisPhase
            ? { synopsisPhase: current.synopsisPhase }
            : {})}
          {...(current.synopsisSource
            ? { synopsisSource: current.synopsisSource }
            : {})}
          onClose={closeWorkshop}
        />
        {guardModal}{planGateModal}
      </main>
    )
  }

  if (current && codexOpen) {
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
          onReopenWorkshop={reopenWorkshop}
          onOpenOutlineWorkshop={onOpenOutlineWorkshop}
          onOpenCodex={openCodex}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: handleTakeoverStagedRun }
            : {})}
        />
        <CodexScreen
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          targetChapters={current.targetChapters}
          onClose={() => setCodexOpen(false)}
          requestedProposalId={
            requestedCodex && requestedCodex.bookId === current.bookId
              ? requestedCodex.proposalId
              : null
          }
          requestedProposalToken={
            requestedCodex && requestedCodex.bookId === current.bookId
              ? requestedCodex.token
              : null
          }
          onClearRequestedProposal={(cleared) => {
            setRequestedCodex((prev) => {
              if (!prev) return null
              if (
                cleared
                && (prev.proposalId !== cleared.proposalId
                  || prev.token !== cleared.token)
              ) {
                return prev
              }
              return null
            })
          }}
        />
        {guardModal}{planGateModal}
      </main>
    )
  }

  // P8-1: outline-workshop takeover when the user explicitly opens it.
  // Sits after ArchitectWorkshop and
  // before the default composer view. Remount on bookId so per-book
  // state in the Workshop tree never bleeds across switches.
  if (current && outlineWorkshopOpen) {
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
          onReopenWorkshop={reopenWorkshop}
          onOpenOutlineWorkshop={onOpenOutlineWorkshop}
          onOpenCodex={openCodex}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: handleTakeoverStagedRun }
            : {})}
        />
        <WorkshopScreen
          key={current.bookId}
          bookId={current.bookId}
          bookTitle={current.bookTitle}
          genre={current.genre}
          hasStoryFrame={hasBookBible}
          onClose={onCloseOutlineWorkshop}
          onNavigateArchitect={() => {
            // The "参考积累" advisory chip takes the author back into
            // the Architect Workshop so they can finish (or revise)
            // the bookBible. Close the outline overlay first so the
            // CanvasView ArchitectWorkshop conditional takes over.
            onCloseOutlineWorkshop()
            setWorkshopDismissed(false)
            setWorkshopReopened(true)
          }}
        />
        {guardModal}{planGateModal}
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
          onReopenWorkshop={reopenWorkshop}
          onOpenOutlineWorkshop={onOpenOutlineWorkshop}
          onOpenCodex={openCodex}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onTakeoverStagedRun !== undefined
            ? { onResumeStagedRun: handleTakeoverStagedRun }
            : {})}
        />
        <NoActiveSessionState {...noActiveSessionProps} />
        {guardModal}{planGateModal}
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
        onReopenWorkshop={reopenWorkshop}
        onOpenOutlineWorkshop={onOpenOutlineWorkshop}
        onOpenCodex={openCodex}
        {...(stagedRuns !== undefined ? { stagedRuns } : {})}
        {...(onTakeoverStagedRun !== undefined
          ? { onResumeStagedRun: handleTakeoverStagedRun }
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
          onReview={() => setBriefReviewOpen(true)}
          onRecoverFoundation={sessionState.recoverFoundation}
          recoveryBusy={sessionState.sending}
          recoveryActionError={sessionState.error}
        />
      )}
      {currentAsk ? (
        <AskQuestionPanel
          messageId={currentAsk.messageId}
          segment={currentAsk.segment}
          {...(currentAsk.segment.interviewId && foundationInterview
            ? { interview: foundationInterview }
            : {})}
          sending={sessionState.sending}
          error={sessionState.error}
          onAnswer={(response) =>
            sessionState.answerQuestion(
              currentAsk.messageId,
              currentAsk.segment.questionId,
              currentAsk.segment.revision,
              response,
            )}
          onCommand={sessionState.foundationCommand}
        />
      ) : foundationInterview && showBriefPanel ? (
          <FoundationBriefPanel
            interview={foundationInterview}
            sending={sessionState.sending}
            error={sessionState.error}
            onCommand={sessionState.foundationCommand}
            onOpenWeakLinks={() => weakLinksTab.openTab('薄弱环节')}
            onClose={() => {
              setBriefReviewOpen(false)
              setDismissedBriefKey(briefPanelKey)
            }}
          />
        ) : (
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
        )}
      {guardModal}{planGateModal}
      {weakLinksTab.tab && weakLinksTab.hostElement && foundationInterview
        ? createPortal(
            <FoundationWeakLinksPanel
              interview={foundationInterview}
              sending={sessionState.sending}
              error={sessionState.error}
              onCommand={sessionState.foundationCommand}
            />,
            weakLinksTab.hostElement,
          )
        : null}
    </main>
  )
}
