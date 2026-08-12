import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'
import type {
  DraftStore,
  EventBus,
  Pipeline,
  PipelineDraftEvent,
  PipelineRouteOverride,
  RunArchiveStore,
  SnapshotStore,
} from '@muses/writing-core'
import {
  addUserIssue,
  ContractViolationError,
  ExtractionWorkspace,
  FeedDogQueue,
  FsRunArchiveStore,
  PipelineAbortError,
  STAGE_ORDER,
  SPAN_PRESERVATION_THRESHOLD,
  applyDelta,
  applyChapterApproval,
  applyWordCountIssue,
  createDefaultLengthContract,
  addPlan,
  buildNarrativeReadModel,
  buildPlannerInput,
  buildWatchdogClips,
  changedRegionAnchor,
  computeReplacementRatio,
  continuityIssueToAuditIssue,
  convertPlannerOutputToPlan,
  deriveChapterNumberProbe,
  discoverOutlinePlan,
  findByPipelineChapter,
  foldUsageEvents,
  hashString,
  mergeScopedReaudit,
  renderExtractionSlice,
  resolveAuditScope,
  resolveDisplayChapterTag,
  stampFeedDogMemo,
  stageOrdinal,
  synthesizeSmallCaMemoDraft,
  synthesizeTargetedAudit,
  setActivePlan,
  setPlanDerivedVersion,
  updateNode,
  writeApprovedSummariesToOutline,
  type FactUsageEvent,
} from '@muses/writing-core'
import {
  ArchitectOpeningContractSchema,
  FoundationDraftV1Schema,
  FoundationDraftV2Schema,
  StoryFrameDocumentV2Schema,
  SynopsisCandidateSetReadSchema,
  SynopsisCandidateSetV3Schema,
  SynopsisWorksetSchema,
  synopsisWorksetBinding,
  normalizeSynopsisComparisonText,
  StatePatchProposalSchema,
  ContinuityAuditReviewSchema,
  ContinuityPatchContextSchema,
  ContinuityPatchGuardResultSchema,
  continuityIssueRevisableInChapter,
  openingPromiseStatusAtLeast,
  ChapterTagSchema,
} from '@muses/writing-contracts'
import type {
  ArchitectOpeningContract,
  AuditIssue,
  AuditModule,
  AuditReport,
  CandidateToken,
  ChapterSummary,
  ChapterTag,
  CodexEntry,
  ContinuityAuditReview,
  ContinuityAuditIssue,
  ContinuityPatchGuardResult,
  CheckpointProductKind,
  CpfSuppressionMask,
  LlmCallEvent,
  OutlineDocument,
  OpeningContractTask,
  Phase1GuardrailSnapshot,
  PipelinePhase,
  RuleWritebackPatch,
  RunArchiveEvent,
  RunMeta,
  RunStageCheckpoint,
  RunStagedInfo,
  RuntimeState,
  RuntimeStateDelta,
  RiskBrief,
  StatePatchProposal,
  StagedAction,
  StagedOutline,
  StoryConflictWarning,
  FoundationDraft,
  FoundationDraftV1,
  FoundationDraftV2,
  SynopsisCandidateSetRead,
  SynopsisCandidateSetV3,
  SynopsisWorksetBinding,
  SynopsisWorkset,
  WriterContextLaunchModeV0,
} from '@muses/writing-contracts'
import type {
  ArchitectInput,
  ArchitectOutput,
  ArchitectOutputV2,
  AuditorInput,
  ComposerInput,
  ComposerOutput,
  ConsolidatorInput,
  ExtractorInput,
  ExtractorOutput,
  PlannerInput,
  PlannerOutput,
  ReconcilerInput,
  ReviserInput,
  ReviserOutput,
  SynopsisInput,
  WriterInput,
  WriterOutput,
} from '@muses/writing-agents'
import {
  ArchitectToolsUnsupportedError,
  apiSupportsTools,
  architectBookRulesText,
  architectRolesText,
  buildResumePrefill,
  isReviseMode,
  trimSectionForResume,
  compileSynopsisWorkset,
  preflightSynopsisWorkset,
  SynopsisWorksetPreflightError,
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
} from '@muses/writing-agents'
import {
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
} from '@muses/writing-formats'
import { buildRuntimeModelResolution } from '../providers/adapter/runtime-resolution'
import { bookManager } from '../book/book-manager'
import { SynopsisStore } from '../book/synopsis-store'
import { loadOutlineBridgeDocument, type PipelineOutlineBridge } from './outline-bridge-shared.js'
import {
  admitStagedRunBeforeTakeoverV0,
  assertWriterContextArchiveReadBindingV0,
  bindWriterContextRecoveryBeforeArchiveReadV0,
  createWriterContextBoundArchiveStoreV0,
  prepareWriterContextRecoveryBeforeRehydrateV0,
  type WriterContextArchiveReadBindingV0,
} from './writer-context-run-recovery.js'
import { resolvePlannerDisplayChapterTag } from './planner-display-chapter-tag.js'
import { PipelineHost } from '../pipeline-host'
import { providerStore } from '../providers/provider-store'
import { computeDiffStats, checkHarness } from '../../shared/bookbible-diff'
import {
  bookBibleDraftStore,
  type BookBibleDraft,
  type BookBibleDraftContent,
  type DraftProgress,
  type DraftProgressV2,
} from '../sessions/bookbible-draft-store'
import type {
  ActiveRunKind,
  AuditGateSummary,
  BookBibleDraftEditableContent,
  BookBibleReviewResult,
  IpcRequest,
  IpcResponse,
  LogLine,
  PipelineStatus,
  RendererEvents,
  CoexistingGateSurface,
  ReviseIssueDigest,
  SynopsisGenerationState,
  WorkingSidecar,
  WorkshopSectionId,
} from '../../shared/ipc-contract'
import {
  isFoundationV2Content,
  parseEditableFoundationContent,
  parseFoundationContent,
  replaceArchitectCodexEntries,
} from '../../shared/bookbible-draft-content.js'
import { RunRecorder } from './run-recorder.js'
import { bridgeDraftEventsToRecorder } from './draft-event-bridge.js'
import {
  pickBestRoundIndex,
  reviseGateView,
  rehydrateRounds,
  type RoundSnapshot,
} from './revise-history.js'
import {
  clearGateDraftFile,
  readGateDraftFile,
  writeGateDraftFile,
} from './gate-draft-handlers.js'
import { handleDraftsReadAttempt } from './drafts-handlers.js'
import {
  PLANNING_RUN_PREFIX,
  handlePurgeStagedRun,
  handleRunsList,
  handleRunsRead,
} from './runs-handlers.js'
import { LiveRunRegistry, type LiveRun } from '../runs/live-run-registry.js'
import {
  handleRunBookBibleMarker,
  triggerBookBibleMarker,
} from './bookbible-marker-handler.js'
import {
  findActiveBookBibleRevisionSession,
  hasActiveBookBibleRevisionSessionForDraft,
  isBookBibleRevisionSessionCurrent,
  snapshotBookBibleRevisionSession,
  startBookBibleRevisionStream,
  stopBookBibleRevisionStream,
  acceptBookBibleRevisionForIpc,
  type BookBibleRevisionStreamDeps,
} from './bookbible-revision-stream.js'
import {
  BookBibleFormatGateError,
  gateArchitectBookBible,
  gateWorkshopBookBible,
} from './bookbible-format-gate.js'
import { toBibleSnapshotRef } from '../sessions/bible-snapshot-projection.js'
import { finalizeArchitectDraft } from '../sessions/architect-finalization.js'
import {
  allocateServerOwnedSaveSeq,
  buildWorkingSidecar,
  findDraftRevision,
  requireFinalBibleDraft as requireFinalBibleDraftByRoot,
} from '../sessions/live-bible-edit.js'
import {
  buildResumeFromCheckpoints,
  extractStagePartial,
  isReleasableDraft,
  latestCheckpoint,
  latestPhase1GuardrailFromArchive,
  stageProductKind,
  type ResumePlan,
} from './retry-staged.js'
import { flushReadUsageAtApprove } from './session-handlers'
import { readRunMetaBookId, readRunMetaBookIdFull, assertGateActionAuthority, type GateAuthorityDeps, type GateAuthorityResult } from './gate-resolve-guard.js'

type BeginFullRunInput = IpcRequest['pipeline:begin-chapter-full-run']
type GeneratePlanRequest = IpcRequest['outline:generate-plan']
type GeneratePlanResponse = IpcResponse['outline:generate-plan']
type ReviseGateAction = IpcRequest['pipeline:resolve-revise-gate']['action']
type GateDecision =
  | ReviseGateAction
  | 'abort'
  | { kind: 'run'; selectedIssueIds?: string[] }
type GateResolver = (decision: GateDecision) => void
type StoryConflictDecisionSnapshot = IpcResponse['pipeline:resolve-story-conflict']['pendingDecisions']
type RendererEventName = keyof RendererEvents
type RunEndedTermination = RendererEvents['event:run-ended']['terminated']
type CurrentBook = NonNullable<ReturnType<typeof bookManager.getCurrent>>
type IpcMainLike = Pick<typeof ipcMain, 'handle'>
type ContinuityGateSource = 'serial-gate' | 'sidecar'
type ReviseGateContinuityPatchGuard = NonNullable<
  RendererEvents['event:revise-gate-pending']['continuityPatchGuard']
>

interface ContinuityGateResumePlan extends ResumePlan {
  readonly fromStage: 'awaiting_continuity_acceptance'
  readonly targetPhase: 'awaiting_continuity_acceptance'
  readonly rehydrate: ResumePlan['rehydrate'] & {
    readonly targetPhase: 'awaiting_continuity_acceptance'
    readonly reconcilerProposal: StatePatchProposal
    readonly auditReport: AuditReport
  }
  readonly continuityGate: {
    readonly review: ContinuityAuditReview
  }
}

type ChapterResumePlan = ResumePlan | ContinuityGateResumePlan

const EMPTY_RISK_BRIEF: RiskBrief = { riskLevel: 'low', reasons: [] }
const activeBookBibleRevisionBatches: BookBibleRevisionStreamDeps['activeBatches'] = new Map()
const bookBibleRevisionSessions: BookBibleRevisionStreamDeps['revisionSessions'] = new Map()
const bookBibleRevisionRuns = new Map<string, Promise<unknown>>()
let bookBibleRevisionSaveSeq = Date.now()

interface PipelineHandlerDependencies {
  readonly requireActiveBook?: (bookId: string) => CurrentBook
  readonly broadcast?: typeof broadcast
  readonly outlineHandlers?: PipelineOutlineBridge
  readonly liveRuns?: LiveRunRegistry
  /** SP-D: resolves a bookId to its on-disk root (for cross-book gate resolve). */
  readonly resolveBookRoot?: (bookId: string) => string | null
  readonly finalizeArchitectDraft?: typeof finalizeArchitectDraft
}

interface GeneratePlanDeps {
  readonly current?: {
    readonly summary: {
      readonly bookId: string
      readonly chapterWordCount?: number
      readonly path?: string
    }
    readonly pipeline: {
      runtimeState(): RuntimeState
      /** Real Pipeline rebuilds planner recentSummaries from this.outlineDocument. */
      setOutlineDocument(doc: OutlineDocument | undefined): void
      dispatchStandalone(input: {
      agent: 'planner'
      stage: 'planning'
      input: PlannerInput
      chapter: number
      signal?: AbortSignal
    }): Promise<unknown>
    }
    readonly codexStore?: { list(): readonly CodexEntry[] }
  } | null
  loadDoc(bookId: string): Promise<OutlineDocument>
  persist(doc: OutlineDocument): Promise<OutlineDocument>
  needsBookBible?(state: RuntimeState): boolean
}

const generatePlanBookQueues = new Map<string, Promise<void>>()
const generatePlanAbortByBook = new Map<string, AbortController>()
const abortRequestedBooks = new Set<string>()

export function abortGeneratePlan(bookId: string): { ok: boolean } {
  const activeController = generatePlanAbortByBook.get(bookId)
  if (activeController) {
    abortRequestedBooks.add(bookId)
    activeController.abort()
    return { ok: true }
  }
  if (generatePlanBookQueues.has(bookId)) {
    abortRequestedBooks.add(bookId)
    return { ok: true }
  }
  return { ok: false }
}

async function runGeneratePlanForBook<T>(bookId: string, operation: () => Promise<T>): Promise<T> {
  const previous = generatePlanBookQueues.get(bookId)?.catch(() => undefined) ?? Promise.resolve()
  let releaseCurrent: () => void = () => {}
  const current = previous.then(() => new Promise<void>((resolve) => {
    releaseCurrent = resolve
  }))
  generatePlanBookQueues.set(bookId, current)

  await previous
  try {
    return await operation()
  } finally {
    releaseCurrent()
    if (generatePlanBookQueues.get(bookId) === current) {
      generatePlanBookQueues.delete(bookId)
      abortRequestedBooks.delete(bookId)
    }
  }
}

interface StagedSource {
  readonly source: 'runtime' | 'persisted' | 'none'
  readonly staged?: StagedOutline
  readonly outlinePlan?: NonNullable<ReturnType<typeof discoverOutlinePlan>>
}

export function detectStagedSource(
  input: Pick<BeginFullRunInput, 'chapter' | 'ignorePlan' | 'usePlan'>,
  state: RuntimeState,
  doc?: OutlineDocument,
): StagedSource {
  const runtimeStaged = state.stagedOutlines?.find((outline) =>
    outline.chapter === input.chapter && outline.status === 'staged')
  if (runtimeStaged) {
    return { source: 'runtime', staged: runtimeStaged }
  }

  // usePlan = the user explicitly confirmed 用旧计划 in the plan gate, so
  // a consumed/stale active plan is honored too — without it only an
  // approved plan is promoted (implicit path).
  const outlinePlan = !input.ignorePlan && doc
    ? discoverOutlinePlan(doc, input.chapter, { reuse: input.usePlan === true })
    : undefined
  if (outlinePlan) {
    return { source: 'persisted', staged: outlinePlan.staged, outlinePlan }
  }

  return { source: 'none' }
}

type GeneratePlanTargetResult =
  | { outcome: 'resolved'; node: OutlineDocument['nodes'][string]; target: number }
  | { outcome: 'needs-pipeline-chapter' }
  | { outcome: 'chapter-conflict' }
  | { outcome: 'chapter-mismatch' }

function resolveGeneratePlanTarget(doc: OutlineDocument, nodeId: string): GeneratePlanTargetResult {
  const node = doc.nodes[nodeId]
  if (!node || node.type !== 'chapter') {
    return { outcome: 'chapter-mismatch' }
  }

  const target = node.pipelineChapter
  if (target !== undefined) {
    return { outcome: 'resolved', node, target }
  }

  const probe = deriveChapterNumberProbe(doc, nodeId)
  if (probe.conflict) {
    return { outcome: 'chapter-conflict' }
  }
  if (probe.confidence !== 'high' || probe.candidate === undefined) {
    return { outcome: 'needs-pipeline-chapter' }
  }

  const occupied = findByPipelineChapter(doc, probe.candidate)
  if (occupied && occupied.id !== nodeId) {
    return { outcome: 'chapter-conflict' }
  }

  return { outcome: 'resolved', node, target: probe.candidate }
}

function safeBackfillPipelineChapter(
  doc: OutlineDocument,
  nodeId: string,
  target: number,
): { outcome: 'applied'; doc: OutlineDocument; node: OutlineDocument['nodes'][string] } | { outcome: 'chapter-conflict' } {
  const node = doc.nodes[nodeId]
  if (!node || node.type !== 'chapter') {
    return { outcome: 'chapter-conflict' }
  }
  if (node.pipelineChapter === target) {
    return { outcome: 'applied', doc, node }
  }
  if (node.pipelineChapter !== undefined && node.pipelineChapter !== target) {
    return { outcome: 'chapter-conflict' }
  }

  try {
    const backfilled = updateNode(doc, nodeId, { pipelineChapter: target })
    const backfilledNode = backfilled.nodes[nodeId]
    if (!backfilledNode || backfilledNode.type !== 'chapter') {
      return { outcome: 'chapter-conflict' }
    }
    return { outcome: 'applied', doc: backfilled, node: backfilledNode }
  } catch (error) {
    if (isPipelineChapterBackfillValidationError(error)) {
      return { outcome: 'chapter-conflict' }
    }
    throw error
  }
}

function isPipelineChapterBackfillValidationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const candidate = error as { name?: unknown; issues?: unknown; message?: unknown }
  if (candidate.name !== 'ZodError') {
    return false
  }
  const messages = Array.isArray(candidate.issues)
    ? candidate.issues.map((issue) =>
      typeof issue === 'object' && issue !== null && 'message' in issue
        ? String((issue as { message?: unknown }).message)
        : '')
    : [String(candidate.message ?? '')]

  return messages.some((message) =>
    message.includes('pipelineChapter')
    || message.includes('openingScore is only valid on an opening chapter'))
}

function revalidateGeneratePlanTarget(
  doc: OutlineDocument,
  nodeId: string,
  target: number,
): { outcome: 'applied'; node: OutlineDocument['nodes'][string] } | { outcome: 'chapter-conflict' } | { outcome: 'chapter-mismatch' } {
  const node = doc.nodes[nodeId]
  if (!node || node.type !== 'chapter') {
    return { outcome: 'chapter-mismatch' }
  }
  if (node.pipelineChapter !== undefined && node.pipelineChapter !== target) {
    return { outcome: 'chapter-conflict' }
  }
  const occupied = findByPipelineChapter(doc, target)
  if (occupied && occupied.id !== nodeId) {
    return { outcome: 'chapter-conflict' }
  }
  return { outcome: 'applied', node }
}

export function registerGeneratePlanHandler(deps: GeneratePlanDeps) {
  return async function generatePlan(input: GeneratePlanRequest): Promise<GeneratePlanResponse> {
    return runGeneratePlanForBook(input.bookId, async () => {
      if (abortRequestedBooks.delete(input.bookId)) {
        return { outcome: 'aborted' }
      }
      const controller = new AbortController()
      generatePlanAbortByBook.set(input.bookId, controller)
      try {
        const current = deps.current
        if (!current || current.summary.bookId !== input.bookId) {
          return { outcome: 'no-active-book' }
        }

        const state = current.pipeline.runtimeState()
        if ((deps.needsBookBible ?? needsBookBible)(state)) {
          return { outcome: 'needs-book-bible' }
        }

        const doc0 = await deps.loadDoc(input.bookId)
        const target0 = resolveGeneratePlanTarget(doc0, input.nodeId)
        if (target0.outcome !== 'resolved') {
          return { outcome: target0.outcome }
        }
        const { target } = target0
        const plannerBackfill = safeBackfillPipelineChapter(doc0, input.nodeId, target)
        if (plannerBackfill.outcome === 'chapter-conflict') {
          return { outcome: 'chapter-conflict' }
        }
        const nodeVersion = plannerBackfill.node.version

        let planInput: NonNullable<GeneratePlanRequest['pregenerated']>
        if (input.pregenerated) {
          planInput = {
            ...input.pregenerated,
            nodeId: input.nodeId,
          }
        } else {
          if (!current.codexStore) {
            throw new Error('generatePlan: CodexStore unavailable')
          }
          // Real Pipeline.dispatchStandalone(planner) strips caller recentSummaries
          // and rebuilds from this.outlineDocument — set before building/dispatch.
          current.pipeline.setOutlineDocument(plannerBackfill.doc)
          const readModel = buildNarrativeReadModel({
            state,
            codexEntries: current.codexStore.list(),
            outlineDocument: plannerBackfill.doc,
          })
          const plannerInput: PlannerInput = {
            ...buildPlannerInput(
              state,
              target,
              {
              ...(input.brief !== undefined ? { brief: input.brief } : {}),
              ...(typeof current.summary.chapterWordCount === 'number' && current.summary.chapterWordCount > 0
                ? { wordBudget: current.summary.chapterWordCount }
                : {}),
              },
              readModel,
            ),
            openingContractTasks: current.summary.path
              ? new SynopsisStore(current.summary.path).openingTasksForChapter(target)
              : [],
          }
          const out = await current.pipeline.dispatchStandalone({
            agent: 'planner',
            stage: 'planning',
            input: plannerInput,
            chapter: target,
            signal: controller.signal,
          }) as PlannerOutput
          if (out.frontmatter.chapter !== target) {
            return { outcome: 'chapter-mismatch' }
          }
          planInput = convertPlannerOutputToPlan(out, input.nodeId, nodeVersion, {
            ...(input.brief !== undefined ? { brief: input.brief } : {}),
            ...(state.worldClock.currentChapter !== undefined
              ? { createdAtChapter: state.worldClock.currentChapter }
              : {}),
          })
        }

        const doc1 = await deps.loadDoc(input.bookId)
        if (doc1.version !== input.baseVersion) {
          return { outcome: 'stale-base', plan: planInput, currentVersion: doc1.version }
        }

        const target1 = resolveGeneratePlanTarget(doc1, input.nodeId)
        if (target1.outcome !== 'resolved') {
          return { outcome: target1.outcome }
        }
        if (target1.target !== target) {
          return { outcome: 'chapter-conflict' }
        }
        const revalidated = revalidateGeneratePlanTarget(doc1, input.nodeId, target)
        if (revalidated.outcome !== 'applied') {
          return { outcome: revalidated.outcome }
        }
        const commitBackfill = safeBackfillPipelineChapter(doc1, input.nodeId, target)
        if (commitBackfill.outcome === 'chapter-conflict') {
          return { outcome: 'chapter-conflict' }
        }

        const planIdsBefore = new Set(Object.keys(commitBackfill.doc.plans))
        const normalizedPlanInput = {
          ...planInput,
          nodeId: input.nodeId,
        }
        const added = addPlan(commitBackfill.doc, input.nodeId, normalizedPlanInput)
        const planId = Object.keys(added.plans).find((candidate) => !planIdsBefore.has(candidate))
        if (!planId) {
          return { outcome: 'chapter-mismatch' }
        }
        const activated = setActivePlan(added, input.nodeId, planId)
        const aligned = setPlanDerivedVersion(activated, planId, activated.nodes[input.nodeId]!.version)
        const saved = await deps.persist(aligned)
        return { outcome: 'applied', doc: saved }
      } catch (error) {
        if (isPipelineAbortError(error)) {
          return { outcome: 'aborted' }
        }
        throw error
      } finally {
        if (generatePlanAbortByBook.get(input.bookId) === controller) {
          generatePlanAbortByBook.delete(input.bookId)
        }
      }
    })
  }
}

interface PipelineInternals {
  readonly bus: EventBus
  readonly runArchiveStore: RunArchiveStore
  readonly snapshotStore: SnapshotStore
  /** Pipeline's DraftStore (runtime-visible despite the TS `private`; same
   *  structural-cast access as runArchiveStore). Absent on legacy setups. */
  readonly draftStore?: DraftStore
  state: RuntimeState
}

interface ActiveRunInfo {
  readonly runId: string
  readonly bookId: string
  readonly kind: ActiveRunKind
  readonly startedAt: number  // Date.now()
  /** Last non-empty text/thinking delta; mutable for BookBible quiet timer. */
  lastOutputAt: number
  readonly controller: AbortController  // P3-2-1.5: hard abort signal source
  // chapter-specific
  readonly chapter?: number
  readonly tag?: string | null
  // bookbible-reaudit-specific
  readonly draftIndex?: number
}

interface TokenTotals {
  prompt: number
  completion: number
}

interface RunTotals {
  tokens: TokenTotals
  cost: number
  durationMs: number
}

function proposalStoryConflicts(proposal: unknown): {
  storyConflictWarnings: ReadonlyArray<StoryConflictWarning>
  riskBrief: RiskBrief
} {
  if (typeof proposal !== 'object' || proposal === null) {
    return { storyConflictWarnings: [], riskBrief: EMPTY_RISK_BRIEF }
  }
  const record = proposal as {
    storyConflictWarnings?: unknown
    riskBrief?: unknown
  }
  const storyConflictWarnings = Array.isArray(record.storyConflictWarnings)
    ? record.storyConflictWarnings as ReadonlyArray<StoryConflictWarning>
    : []
  const riskBrief = (
    typeof record.riskBrief === 'object' &&
    record.riskBrief !== null &&
    Array.isArray((record.riskBrief as { reasons?: unknown }).reasons)
  )
    ? record.riskBrief as RiskBrief
    : EMPTY_RISK_BRIEF
  return { storyConflictWarnings, riskBrief }
}

function snapshotStoryConflictDecisions(pipeline: Pipeline): StoryConflictDecisionSnapshot {
  const p = pipeline as unknown as Partial<PipelineWithStoryConflictDecisions>
  if (!p.snapshotStoryConflictDecisions) return []
  return [...p.snapshotStoryConflictDecisions()]
}

function currentStoryConflictWarnings(pipeline: Pipeline): ReadonlyArray<StoryConflictWarning> {
  const p = pipeline as unknown as Partial<PipelineWithStoryConflictDecisions>
  return p.currentStoryConflictWarnings?.() ?? []
}

function storyConflictDecisionsFromGateSurface(surface: unknown): StoryConflictDecisionSnapshot {
  if (typeof surface !== 'object' || surface === null) return []
  const surfaceRecord = surface as { kind?: unknown; reviseGate?: unknown; pendingDecisions?: unknown }
  const decisionSurface =
    surfaceRecord.kind === 'coexisting-gates'
      && typeof surfaceRecord.reviseGate === 'object'
      && surfaceRecord.reviseGate !== null
      ? surfaceRecord.reviseGate as { pendingDecisions?: unknown }
      : surfaceRecord
  const pending = decisionSurface.pendingDecisions
  if (!Array.isArray(pending)) return []
  return pending
    .filter((candidate): candidate is { warningId: string; action: 'accept-new' } => {
      if (typeof candidate !== 'object' || candidate === null) return false
      const record = candidate as { warningId?: unknown; action?: unknown }
      return typeof record.warningId === 'string' && record.action === 'accept-new'
    })
    .map((decision) => ({ ...decision }))
}

function countChapterTextCharacters(content: string): number {
  const text = content
    .replace(/^#+\s+/gm, '')
    .replace(/[\s　]+/gu, '')
  return Array.from(text).length
}

function rehydrateStoryConflictDecisionsFromGateSurface(
  pipeline: Pipeline,
  surface: unknown,
): void {
  const decisions = storyConflictDecisionsFromGateSurface(surface)
  if (decisions.length === 0) return
  const p = pipeline as unknown as Partial<PipelineWithStoryConflictDecisions>
  p.rehydrateStoryConflictDecisions?.(decisions)
}

function reviseGateFromGateSurface(
  surface: unknown,
): RendererEvents['event:revise-gate-pending'] | undefined {
  if (typeof surface !== 'object' || surface === null) return undefined
  const surfaceRecord = surface as { kind?: unknown; reviseGate?: unknown; reviseIssues?: unknown }
  const candidate = surfaceRecord.kind === 'coexisting-gates'
    ? surfaceRecord.reviseGate
    : surface
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const reviseGate = candidate as Partial<RendererEvents['event:revise-gate-pending']>
  return Array.isArray(reviseGate.reviseIssues)
    ? reviseGate as RendererEvents['event:revise-gate-pending']
    : undefined
}

function assertStagedGateArtifactAcceptable(
  pipeline: Pipeline,
  meta: RunMeta | undefined,
  store: RunArchiveStore,
): void {
  if (!meta?.staged?.gateSurface) {
    pipeline.assertArtifactAcceptable()
    return
  }
  const surface = meta.staged.gateSurface as {
    kind?: unknown
    reviseGate?: unknown
    lengthValidation?: unknown
  }
  const candidate = surface.kind === 'coexisting-gates'
    ? surface.reviseGate
    : surface
  const validation = typeof candidate === 'object' && candidate !== null
    ? (candidate as { lengthValidation?: unknown }).lengthValidation
    : undefined
  if (typeof validation !== 'object' || validation === null) {
    // Compatibility-only archived gates predate the invariant and remain
    // explicitly coverage-unavailable rather than being fabricated as valid.
    pipeline.assertArtifactAcceptable()
    return
  }
  const record = validation as { coverage?: unknown; contract?: unknown; subjectHash?: unknown }
  if (record.coverage !== 'AVAILABLE' || record.contract === undefined) {
    pipeline.assertArtifactAcceptable()
    return
  }
  pipeline.pinLengthContract(record.contract)
  const checkpoints = store.readCheckpoints(meta.runId)
  const product = (kind: CheckpointProductKind): unknown => {
    const checkpoint = latestCheckpoint(checkpoints, kind)
    return checkpoint ? store.readCheckpointProduct(meta.runId, checkpoint.productRef) : undefined
  }
  const text = latestBaseTextFromCheckpoints(product)
  if (text === undefined) {
    throw new Error(`LENGTH_FAIL: staged run ${meta.runId} has no current draft text to validate`)
  }
  const current = pipeline.currentLengthValidation(text)
  if (
    record.subjectHash !== undefined
    && (current.coverage !== 'AVAILABLE' || current.subjectHash !== record.subjectHash)
  ) {
    throw new Error(
      `LENGTH_FAIL: staged run ${meta.runId} validation is bound to a different draft candidate`,
    )
  }
  pipeline.assertArtifactAcceptable(text)
}

/**
 * SP-D round-3 Important C: extract the archived reviseIssues from a staged
 * run's meta.gateSurface (for validating selectedIssueIds on staged `run`).
 * Returns [] if the meta/gateSurface is missing — callers treat empty as
 * "no known issues" so any selectedIssueId is rejected (NoSilentFallback).
 */
function locateArchivedReviseIssues(
  meta: RunMeta | undefined,
  runId: string,
): ReadonlyArray<{ id: string }> {
  if (!meta || !meta.staged?.gateSurface) {
    throw new Error(
      `pipeline:resolve-revise-gate: staged run ${runId} has no archived gateSurface to validate selectedIssueIds`,
    )
  }
  const reviseGate = reviseGateFromGateSurface(meta.staged.gateSurface)
  return reviseGate?.reviseIssues ?? []
}

function reviseInputFromRecovery(input: unknown): ReviserInput | undefined {
  if (!isRecord(input)) return undefined
  if (!isReviseMode(input.mode)) return undefined
  if (typeof input.chapterText !== 'string') return undefined
  if (typeof input.chapterNumber !== 'number') return undefined
  if (typeof input.chapterTitle !== 'string') return undefined
  if (input.mode === 'instruct') {
    return typeof input.instruction === 'string'
      ? input as unknown as ReviserInput
      : undefined
  }
  return Array.isArray(input.issues)
    ? input as unknown as ReviserInput
    : undefined
}

function continuityGateFromGateSurface(
  surface: unknown,
): RendererEvents['event:continuity-audit-gate'] | undefined {
  if (typeof surface !== 'object' || surface === null) return undefined
  const surfaceRecord = surface as {
    kind?: unknown
    continuityGate?: unknown
    pending?: unknown
    delegatedContinuityIssueIds?: unknown
  }
  const candidate = surfaceRecord.kind === 'coexisting-gates'
    ? surfaceRecord.continuityGate
    : surface
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const gate = candidate as Partial<RendererEvents['event:continuity-audit-gate']>
  return 'pending' in gate
    ? gate as RendererEvents['event:continuity-audit-gate']
    : undefined
}

function sourceContinuityIssueIdFromBridgeId(id: string): string | undefined {
  const prefix = 'ca-revise:'
  if (!id.startsWith(prefix)) return undefined
  const rest = id.slice(prefix.length)
  const separator = rest.indexOf(':')
  if (separator < 0 || separator === rest.length - 1) return undefined
  return rest.slice(separator + 1)
}

function proposalIdForCandidate(proposal: unknown): string {
  if (typeof proposal !== 'object' || proposal === null) return 'unknown-proposal'
  const proposalId = (proposal as { proposalId?: unknown }).proposalId
  return typeof proposalId === 'string' && proposalId.length > 0
    ? proposalId
    : 'unknown-proposal'
}

function candidateHashFor(proposal: unknown, chapterText: string): string {
  try {
    return hashString(JSON.stringify({ proposal, chapterText }) ?? chapterText)
  } catch {
    return hashString(chapterText)
  }
}

function buildChapterCandidateToken(args: {
  runId: string
  roundIndex: number
  chapterIndex: number
  proposal: unknown
  chapterText: string
}): CandidateToken {
  return {
    runId: args.runId,
    roundIndex: Math.max(0, args.roundIndex),
    chapterIndex: args.chapterIndex,
    proposalId: proposalIdForCandidate(args.proposal),
    candidateHash: candidateHashFor(args.proposal, args.chapterText),
  }
}

export function buildReinforcementDelta(
  state: RuntimeState,
  events: FactUsageEvent[],
): RuntimeStateDelta {
  return foldUsageEvents(state, events)
}

class ReportedPipelineError extends Error {
  constructor() {
    super('pipeline error already reported')
    this.name = 'ReportedPipelineError'
    Object.setPrototypeOf(this, ReportedPipelineError.prototype)
  }
}

export class HarnessViolationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HarnessViolationError'
    Object.setPrototypeOf(this, HarnessViolationError.prototype)
  }
}

const pendingReviseGates = new Map<string, GateResolver>()
const pendingReviseGatePayloads = new Map<string, RendererEvents['event:revise-gate-pending']>()
const pendingUserIssues = new Map<string, Map<string, AuditIssue>>()
const continuityDelegations = new Map<string, Set<string>>()
const pendingContinuityGates = new Map<string, (action: 'approve' | 'retry' | 'abort') => void>()
const pendingContinuityGatePayloads = new Map<string, RendererEvents['event:continuity-audit-gate']>()

/**
 * SP-D Fatal1: Seeded gate decisions for staged resolve (fusion takeover).
 *
 * When a staged run is resolved (no live resolver), the handler seeds the
 * decision here, then triggers launchRecoveryRun. The resumed runFullChapter
 * naturally reaches the gate phase, and the gate-wait function checks this map
 * first — if a seed exists, it consumes it immediately (no park, no broadcast,
 * no new resolver) and returns the decision. This fuses takeover + resolve
 * into a single user action ("就地直裁").
 *
 * Lifecycle: consumed-on-read by gate-wait, or cleared on run terminal state
 * / abort. Never leaks across runs.
 */
interface SeededGateDecision {
  readonly gate: 'revise' | 'continuity'
  readonly decision: GateDecision | 'approve' | 'retry'
  /**
   * SP-D round-3 Important D: for staged continuity `skip-once`, the reason is
   * seeded so the re-entry path can call `skipContinuityGateOnce(reason)`
   * before consuming the 'approve' decision (reproducing live semantics).
   */
  readonly skipOnceReason?: string
}
const seededGateDecisions = new Map<string, SeededGateDecision>()

function clearSeededGateDecision(runId: string): void {
  seededGateDecisions.delete(runId)
}

function clearPendingReviseGate(runId: string): void {
  pendingReviseGates.delete(runId)
  pendingReviseGatePayloads.delete(runId)
}

function userIssuesFor(runId: string): AuditIssue[] {
  return Array.from((pendingUserIssues.get(runId) ?? new Map<string, AuditIssue>()).values())
}

function setUserIssue(runId: string, warningId: string, issue: AuditIssue): void {
  const issues = pendingUserIssues.get(runId) ?? new Map<string, AuditIssue>()
  issues.set(warningId, issue)
  pendingUserIssues.set(runId, issues)
}

function deleteUserIssue(runId: string, issueKey: string): void {
  const issues = pendingUserIssues.get(runId)
  if (!issues) return
  issues.delete(issueKey)
  if (issues.size === 0) pendingUserIssues.delete(runId)
}

function clearUserIssues(runId: string): void {
  pendingUserIssues.delete(runId)
  continuityDelegations.delete(runId)
}

function delegatedContinuityIssueIdsFor(runId: string): string[] {
  return [...(continuityDelegations.get(runId) ?? new Set<string>())]
}

function delegateContinuityIssue(runId: string, issueId: string): void {
  const delegated = continuityDelegations.get(runId) ?? new Set<string>()
  delegated.add(issueId)
  continuityDelegations.set(runId, delegated)
}

function revokeContinuityDelegation(runId: string, issueId: string): void {
  const delegated = continuityDelegations.get(runId)
  if (!delegated) return
  delegated.delete(issueId)
  if (delegated.size === 0) continuityDelegations.delete(runId)
}

function rebuildReviseGatePayloadWithUserIssues(
  runId: string,
): RendererEvents['event:revise-gate-pending'] | undefined {
  const payload = pendingReviseGatePayloads.get(runId)
  if (!payload) return undefined
  const auditDigests = payload.reviseIssues.filter((digest) => !digest.userAdded)
  const merged: RendererEvents['event:revise-gate-pending'] = {
    ...payload,
    reviseIssues: [
      ...auditDigests,
      ...toReviseIssueDigests(userIssuesFor(runId)),
    ],
  }
  pendingReviseGatePayloads.set(runId, merged)
  return merged
}

function continuityPatchUserIssuesFor(runId: string): AuditIssue[] {
  return userIssuesFor(runId).filter((issue) =>
    issue.userAdded === true && issue.repairLevel === 'continuity_patch',
  )
}

function toReviseGateContinuityPatchGuard(
  value: unknown,
): ReviseGateContinuityPatchGuard | undefined {
  const parsed = ContinuityPatchGuardResultSchema.safeParse(value)
  if (!parsed.success) return undefined
  return {
    status: parsed.data.status,
    unresolved: parsed.data.unresolved.map((entry) => ({
      issueId: entry.issueId,
      reason: entry.reason,
      detail: entry.detail,
    })),
  }
}

function rehydrateContinuityDelegationsFromGateSurface(
  runId: string,
  surface: unknown,
): void {
  const reviseGate = reviseGateFromGateSurface(surface)
  if (!reviseGate) return
  const continuityGate = continuityGateFromGateSurface(surface)
  const delegatedIds = new Set(
    Array.isArray(continuityGate?.delegatedContinuityIssueIds)
      ? continuityGate.delegatedContinuityIssueIds
      : [],
  )
  for (const digest of reviseGate.reviseIssues) {
    if (!digest.userAdded || digest.repairLevel !== 'continuity_patch') continue
    const sourceIssueId = sourceContinuityIssueIdFromBridgeId(digest.id)
    if (!sourceIssueId) continue
    if (delegatedIds.size > 0 && !delegatedIds.has(sourceIssueId)) continue
    const continuityPatchContext = continuityPatchContextFromDigest(digest)
    const issue: AuditIssue = {
      id: digest.id,
      severity: digest.severity,
      dimension: digest.dimension,
      description: digest.description,
      ...(digest.suggestion !== undefined ? { suggestion: digest.suggestion } : {}),
      ...(digest.evidence !== undefined ? { evidence: digest.evidence } : {}),
      ...(digest.module !== undefined ? { module: digest.module } : {}),
      ...(digest.majorCategory !== undefined ? { majorCategory: digest.majorCategory } : {}),
      ...(digest.repairLevel !== undefined ? { repairLevel: digest.repairLevel } : {}),
      ...(continuityPatchContext !== undefined
        ? { continuityPatchContext }
        : {}),
      ...(digest.userAdded ? { userAdded: true } : {}),
    }
    setUserIssue(runId, sourceIssueId, issue)
    delegateContinuityIssue(runId, sourceIssueId)
  }
}

function continuityPatchContextFromDigest(
  digest: ReviseIssueDigest,
): AuditIssue['continuityPatchContext'] | undefined {
  if (digest.continuityPatchContext === undefined) return undefined
  const parsed = ContinuityPatchContextSchema.safeParse(digest.continuityPatchContext)
  return parsed.success ? parsed.data : undefined
}

function continuityReviewFromUnknown(value: unknown): ContinuityAuditReview | undefined {
  const parsed = ContinuityAuditReviewSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

function findContinuityIssueForDelegation(
  pipeline: Pipeline,
  issueId: string,
): { review: ContinuityAuditReview; issue: ContinuityAuditIssue } | undefined {
  const p = pipeline as unknown as PipelineWithContinuity
  const pendingReview = continuityReviewFromUnknown(p.pendingContinuityAudit)
  const attachedReview = p.caAttempt()?.review
  for (const review of [pendingReview, attachedReview]) {
    if (!review) continue
    const issue = review.issues.find((candidate) => candidate.id === issueId)
    if (issue) return { review, issue }
  }
  return undefined
}

function acceptNonDelegatedWarnContinuity(pipeline: Pipeline, runId: string): void {
  const delegated = new Set(delegatedContinuityIssueIdsFor(runId))
  if (delegated.size === 0) {
    pipeline.acceptAllWarnContinuity()
    return
  }
  const p = pipeline as unknown as PipelineWithContinuity
  const review = continuityReviewFromUnknown(p.pendingContinuityAudit) ?? p.caAttempt()?.review
  if (!review) {
    pipeline.acceptAllWarnContinuity()
    return
  }
  for (const issue of review.issues) {
    if (issue.severity !== 'warn' || delegated.has(issue.id)) continue
    pipeline.acceptContinuityIssue(issue.id)
  }
}

function clearPendingContinuityGate(runId: string): void {
  pendingContinuityGates.delete(runId)
  pendingContinuityGatePayloads.delete(runId)
}

function replayPendingGateForStatus(
  run: ActiveRunInfo,
  phase: string,
  send: typeof broadcast,
): void {
  if (run.kind !== 'chapter') return
  if (phase === 'awaiting_decisions') {
    const revisePayload = pendingReviseGatePayloads.get(run.runId)
    if (revisePayload) send(null, 'event:revise-gate-pending', revisePayload)
    const continuityPayload = pendingContinuityGatePayloads.get(run.runId)
    if (continuityPayload) send(null, 'event:continuity-audit-gate', continuityPayload)
    return
  }
  if (phase === 'awaiting_continuity_acceptance') {
    const payload = pendingContinuityGatePayloads.get(run.runId)
    if (payload) send(null, 'event:continuity-audit-gate', payload)
  }
}

interface PipelineWithContinuity {
  readonly pendingContinuityAudit: unknown
  readonly pendingContinuityPreflightWarnings: StoryConflictWarning[]
  readonly pendingContinuityFailure: {
    readonly failureClass: string
    readonly reason?: string
    readonly chapterRange: { from: number; to: number }
    readonly modelTrace: unknown
  } | undefined
  readonly continuitySkipped: boolean
  readonly continuitySkipReason: string | undefined
  continuityAuditIntervalChapters: number
  isContinuityAuditDue(): boolean
  requestContinuityReauditForNextCandidate(): void
  consumeContinuityReauditRequest(): boolean
  continuitySettled(): boolean
  continuityAuditWindow(): { from: number; to: number }
  runContinuityGate(
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ): Promise<{ blocked: boolean }>
  setCurrentCandidateToken(token: CandidateToken): void
  preselectAuditDecision(action: string, token: CandidateToken): void
  currentCandidateToken(): CandidateToken | undefined
  caAttempt():
    | {
        candidateToken: CandidateToken
        status: string
        review?: ContinuityAuditReview
      }
    | undefined
  pendingAuditDecision():
    | {
        action: string
        candidateToken: CandidateToken
        status: string
      }
    | undefined
  requiresSecondConfirmation(): boolean
  isNextChapterCaDue(): boolean
  confirmPendingAfterCaSettle(token: CandidateToken): void
  overrideCaUnavailable(token: CandidateToken): void
  rehydrateContinuityGate(input: {
    chapter: number
    tag?: ChapterTag
    chapterTitle?: string
    chapterText?: string
    extractorCandidates?: unknown
    reconcilerProposal: StatePatchProposal
    auditReport: AuditReport
    continuityReview: ContinuityAuditReview
    preflightWarnings?: readonly StoryConflictWarning[]
  }): void
  runContinuitySidecar(
    token: CandidateToken,
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ): Promise<{ attached: boolean }>
  acceptContinuityIssue(issueId: string, note?: string): void
  revokeContinuityAcceptance(issueId: string): void
  acceptAllWarnContinuity(): void
  skipContinuityGateOnce(reason: string): void
  retryContinuityGate(): void
  ensureContinuityGateParked(): void
}

interface PipelineWithStoryConflictDecisions {
  currentStoryConflictWarnings(): ReadonlyArray<StoryConflictWarning>
  resolveStoryConflict(warningId: string, action: 'accept-new' | 'revoke'): void
  snapshotStoryConflictDecisions(): StoryConflictDecisionSnapshot
  rehydrateStoryConflictDecisions(decisions: StoryConflictDecisionSnapshot): void
}
const abortedRunIds = new Set<string>()
let activeRun: ActiveRunInfo | null = null
let activeRecorder: RunRecorder | null = null
let activeAuditedDraftAttemptId: string | undefined
// LiveRunRegistry projection. Default no-op broadcast; registerPipelineHandlers
// resolves the real instance (injected for tests, or a fresh LiveRunRegistry in
// production — wired to broadcast via T3's live-runs handlers).
let liveRuns: LiveRunRegistry = new LiveRunRegistry(() => {})

export function getLiveRunsRegistry(): LiveRunRegistry {
  return liveRuns
}

export function hasPendingReviseGate(runId: string): boolean {
  return pendingReviseGates.has(runId)
}

export function hasPendingContinuityGate(runId: string): boolean {
  return pendingContinuityGates.has(runId)
}

/**
 * SP-D round-3 test helpers — exported for integration tests. Not for
 * production use (they poke module-private state).
 */
export function setTestRunInFlight(inFlight: boolean): void {
  bookManager.markRunInFlight(inFlight)
}

export function seedTestGateDecision(
  runId: string,
  seed: { gate: 'revise' | 'continuity'; decision: GateDecision | 'approve' | 'retry'; skipOnceReason?: string },
): void {
  seededGateDecisions.set(runId, seed)
}

export function getTestSeededGateDecision(
  runId: string,
): { gate: 'revise' | 'continuity'; decision: GateDecision | 'approve' | 'retry'; skipOnceReason?: string } | undefined {
  return seededGateDecisions.get(runId)
}

let pipelineDeps: PipelineHandlerDependencies = {}

/**
 * SP-D Task 4: Build GateAuthorityDeps for the authority predicate.
 * Assembles the locator deps (liveRuns + bookManager + resolveBookRoot) and
 * the archive readMeta + pending-gate sets from the handler module state.
 */
function buildGateAuthorityDeps(runArchiveStore: RunArchiveStore): GateAuthorityDeps {
  const resolveBookRoot = pipelineDeps.resolveBookRoot
    ?? ((bookId: string) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId === bookId) return current.summary.path
      return null
    })
  return {
    liveRuns,
    resolveBookRoot,
    getCurrentBook: () => {
      const current = bookManager.getCurrent()
      if (!current) return null
      return {
        pipeline: current.pipeline,
        bookId: current.summary.bookId,
        bookRoot: current.summary.path,
      }
    },
    readArchiveMetaBookId: (bookRoot: string, runId: string) => {
      // Re-open a fresh FsRunArchiveStore for the target book root to read
      // the meta bookId. This avoids mutating the current book's archive store and
      // works cross-book. Falls back to the current store when bookRoot
      // matches the current book's path.
      const current = bookManager.getCurrent()
      if (current && current.summary.path === bookRoot) {
        return readRunMetaBookId(runArchiveStore, runId)
      }
      try {
        const store = new FsRunArchiveStore({ rootDir: bookRoot })
        return readRunMetaBookId(store, runId)
      } catch {
        return undefined
      }
    },
    readArchiveMeta: (bookRoot: string, runId: string) => {
      // Read the FULL RunMeta from the target book's archive (cross-book aware).
      // Falls back to the current store when bookRoot matches the current book.
      const current = bookManager.getCurrent()
      if (current && current.summary.path === bookRoot) {
        return readRunMetaBookIdFull(runArchiveStore, runId)
      }
      try {
        const store = new FsRunArchiveStore({ rootDir: bookRoot })
        return readRunMetaBookIdFull(store, runId)
      } catch {
        return undefined
      }
    },
    materializeBookInstance: async (bookRoot: string) => {
      // SP-K T4: background materialization — the current book is untouched.
      const view = await bookManager.materializeBackground(bookRoot)
      return { pipeline: view.pipeline, bookId: view.summary.bookId }
    },
    pendingReviseGateRunIds: new Set(pendingReviseGates.keys()),
    pendingContinuityGateRunIds: new Set(pendingContinuityGates.keys()),
  }
}

/**
 * SP-D round-3 Fatal A: Launch a fusion takeover for a staged gate resolve.
 *
 * Uses the located pipeline + bookId from the authority result. If the
 * current book is not the run's book (cross-book staged run), opens the
 * target book first so launchRecoveryRun has the correct CurrentBook.
 *
 * Note (seed cleanup): the caller (resolve handler) owns seed cleanup — it
 * sets the seed then `await`s this function inside a try/catch that clears
 * the seed on failure. This function does NOT clear the seed itself; the
 * comments below do not claim to. If a future caller forgets the try/catch,
 * a leaked seed is the caller's bug, not this function's.
 */
async function launchStagedRecovery(
  runId: string,
  located: GateAuthorityResult,
  chapter: number,
): Promise<void> {
  if (bookManager.isRunInFlight()) {
    throw new Error('pipeline:staged-resolve: run in flight — cannot launch recovery')
  }
  if (!providerStore.getActive()) {
    throw new Error('pipeline:staged-resolve: no active provider')
  }

  // SP-K T4 (was: open-and-switch): locate the run's book WITHOUT touching
  // UI focus. Cross-book staged resolve runs in the background book; the
  // user stays where they are (boss E6).
  let current = bookManager.getCurrent()
  if (!current || current.summary.bookId !== located.bookId) {
    if (!located.bookRoot) {
      throw new Error(`pipeline:staged-resolve: cannot open run's book (no bookRoot for ${located.bookId})`)
    }
    current = await bookManager.materializeBackground(located.bookRoot)
    if (current.summary.bookId !== located.bookId) {
      throw new Error(`pipeline:staged-resolve: failed to open book ${located.bookId}`)
    }
  }

  const internals = current.pipeline as unknown as PipelineInternals
  const meta = internals.runArchiveStore.readMeta(runId)
  if (meta.status !== 'staged') {
    throw new Error(`pipeline:staged-resolve: run ${runId} is not staged (status: ${meta.status})`)
  }

  const archiveAuthority = writerContextRecoveryArchiveAuthority(internals.runArchiveStore)
  // Caller context: seed/IPC runId + focused/located book + IPC chapter.
  // Never copy chapter from archive meta (mutable self-attest surface).
  const expected = recoveryExpectedIdentityFromCaller({
    runId,
    bookId: current.summary.bookId,
    meta,
    chapter,
  })
  let candidate: ReturnType<typeof buildTakeoverCandidate>
  let binding: WriterContextArchiveReadBindingV0
  try {
    const admitted = admitStagedRunBeforeTakeoverV0({
      pipeline: current.pipeline,
      meta,
      expected,
      archive: archiveAuthority,
      buildTakeoverCandidate: (readBinding) =>
        buildTakeoverCandidate(internals.runArchiveStore, readBinding, meta, internals.draftStore),
    })
    candidate = admitted.candidate
    binding = admitted.binding
  } catch (error) {
    clearIdleRecoveryBinding(current.pipeline)
    throw error
  }
  void binding
  if (!candidate) {
    throw new Error(`pipeline:staged-resolve: no takeover candidate for run ${runId}`)
  }

  // Gate-phase takeover (kind === 'gate') has no resume plan — the pipeline
  // just needs to re-enter the gate. For gate-reentry and worker phases,
  // launchRecoveryRun handles the resume.
  if (candidate.kind === 'gate') {
    // Pure gate-phase: the staged gateSurface is enough to re-enter.
    // We need a gate-reentry candidate to actually re-run the gate via
    // runFullChapter. If buildTakeoverCandidate returned 'gate' (no resume),
    // the checkpoints are insufficient for re-entry — the seed cannot be
    // consumed. Clear the seed and throw.
    throw new Error(
      `pipeline:staged-resolve: run ${runId} has a gate-phase staged run without re-entry checkpoints — cannot auto-resolve`,
    )
  }

  if (candidate.kind === 'gate-reentry') {
    launchRecoveryRun({
      runId: candidate.meta.runId,
      meta: candidate.meta,
      current,
      dependencies: pipelineDeps,
      resume: candidate.resume,
      fromStage: candidate.fromStage,
      previousAttempt: candidate.previousAttempt,
      nextAttempt: candidate.nextAttempt,
      preRunEvent: { kind: 'gate' },
      expected,
    })
    return
  }

  // Worker takeover (resume/retry) — shouldn't normally happen for gate
  // resolve, but handle defensively.
  launchRecoveryRun({
    runId: candidate.meta.runId,
    meta: candidate.meta,
    current,
    dependencies: pipelineDeps,
    resume: candidate.resume,
    fromStage: candidate.fromStage,
    previousAttempt: candidate.previousAttempt,
    nextAttempt: candidate.nextAttempt,
    preRunEvent:
      candidate.kind === 'retry'
        ? { kind: 'retry' }
        : { kind: 'resume', degraded: candidate.degraded },
    expected,
  })
}

export function abortActiveRun(targetRunId?: string): void {
  // SP-K T6 (NoSilentFallback): a TARGETED abort that cannot hit its run is
  // an error, not a silent no-op — the kanban used to render a dead button.
  if (targetRunId !== undefined && activeRun?.runId !== targetRunId) {
    throw new Error(`pipeline:abort: no abortable run ${targetRunId}`)
  }
  if (!activeRun) return
  activeRun.controller.abort()
  abortedRunIds.add(activeRun.runId)
  clearSeededGateDecision(activeRun.runId)
  const resolver = pendingReviseGates.get(activeRun.runId)
  if (resolver) {
    clearUserIssues(activeRun.runId)
    clearPendingReviseGate(activeRun.runId)
    resolver('abort')
  }
  const continuityResolver = pendingContinuityGates.get(activeRun.runId)
  if (continuityResolver) {
    clearPendingContinuityGate(activeRun.runId)
    continuityResolver('abort')
  }
}

/**
 * SP-K T6: locate the run's archive store WITHOUT materializing an instance —
 * for pure archive mutations (purge). Same bookId resolution as
 * locateRunBookView; foreign books get a fresh FsRunArchiveStore handle.
 */
function locateRunArchiveStore(runId: string): { store: RunArchiveStore; bookId: string } {
  const current = bookManager.getCurrent()

  const card = liveRuns.list().runs.find((r) => r.id === runId)
  let bookId: string | undefined = card?.bookId
  if (!bookId && current) {
    try {
      const internals = current.pipeline as unknown as PipelineInternals
      bookId = internals.runArchiveStore.readMeta(runId).bookId
    } catch {
      // fall through to the throw below
    }
  }
  if (!bookId) {
    throw new Error(`cannot determine book for run ${runId} (not in registry, not in current archive)`)
  }

  if (current && current.summary.bookId === bookId) {
    const internals = current.pipeline as unknown as PipelineInternals
    return { store: internals.runArchiveStore, bookId }
  }

  const bookRoot = pipelineDeps.resolveBookRoot ? pipelineDeps.resolveBookRoot(bookId) : null
  if (!bookRoot) {
    throw new Error(`cannot resolve book root for book ${bookId} (run ${runId})`)
  }
  // Foreign-book locate is read/mutate of existing archive only. The public
  // FsRunArchiveStore constructor has no issuance capability — beginRun/stamp
  // minting remains unreachable from this reopen path.
  return { store: new FsRunArchiveStore({ rootDir: bookRoot }), bookId }
}

/**
 * SP-K gate-draft fix: soft-locate the run's book ROOT for per-run sidecar
 * files (gate-draft.json). Resolution mirrors locateRunArchiveStore, but
 * degrades to the CURRENT book (pre-fix behavior) instead of throwing —
 * gate-draft persistence is a nicety and must never block adjudication.
 */
function locateRunBookRootSoft(runId: string): string | null {
  const current = bookManager.getCurrent()

  const card = liveRuns.list().runs.find((r) => r.id === runId)
  let bookId: string | undefined = card?.bookId
  if (!bookId && current) {
    try {
      const internals = current.pipeline as unknown as PipelineInternals
      bookId = internals.runArchiveStore.readMeta(runId).bookId
    } catch {
      // unknown run — legacy current-book fallback below
    }
  }
  if (!bookId) return current?.summary.path ?? null
  if (current && current.summary.bookId === bookId) return current.summary.path
  const bookRoot = pipelineDeps.resolveBookRoot ? pipelineDeps.resolveBookRoot(bookId) : null
  return bookRoot ?? current?.summary.path ?? null
}

/**
 * SP-K T5b: locate the getCurrent()-shaped view of the book a run belongs to,
 * WITHOUT switching focus. bookId comes from the registry card (kanban
 * reality) or, failing that, the current book's archive. Cross-book →
 * background materialization. NoSilentFallback: unknown run throws.
 */
async function locateRunBookView(runId: string): Promise<CurrentBook> {
  const current = bookManager.getCurrent()

  const card = liveRuns.list().runs.find((r) => r.id === runId)
  let bookId: string | undefined = card?.bookId
  if (!bookId && current) {
    try {
      const internals = current.pipeline as unknown as PipelineInternals
      bookId = internals.runArchiveStore.readMeta(runId).bookId
    } catch {
      // fall through to the throw below
    }
  }
  if (!bookId) {
    throw new Error(`cannot determine book for run ${runId} (not in registry, not in current archive)`)
  }

  if (current && current.summary.bookId === bookId) return current

  const resolveBookRoot = pipelineDeps.resolveBookRoot
  const bookRoot = resolveBookRoot ? resolveBookRoot(bookId) : null
  if (!bookRoot) {
    throw new Error(`cannot resolve book root for book ${bookId} (run ${runId})`)
  }
  return bookManager.materializeBackground(bookRoot)
}

export async function resumeStagedRun(input: IpcRequest['pipeline:resume-staged-run']): Promise<IpcResponse['pipeline:resume-staged-run']> {
  if (!providerStore.getActive()) throw new Error('no active provider')
  if (bookManager.isRunInFlight()) throw new Error('run in flight')
  // SP-K T5b: validate + launch against the run's OWN book (background if
  // foreign); the current book is never consulted for the archive, never
  // switched.
  const current = await locateRunBookView(input.runId)
  const internals = current.pipeline as unknown as PipelineInternals
  // Meta-only read is allowed for selection; checkpoint/product reads require
  // a live binding whose expected identity comes from IPC + book state.
  const meta = internals.runArchiveStore.readMeta(input.runId)
  if (meta.status !== 'staged') throw new Error('pipeline:resume-staged-run: only staged runs can resume')
  const fromStage = meta.staged?.phase as PipelinePhase | undefined
  if (!fromStage || !RESUMABLE_STAGES.includes(fromStage) || !meta.staged?.availableActions.includes('resume')) {
    throw new Error('pipeline:resume-staged-run: staged run is not resumable')
  }
  // Caller context: IPC runId + chapter + located book. Registry card is a
  // secondary source when IPC omits chapter (should not happen for UI paths).
  const expected = recoveryExpectedIdentityFromCaller({
    runId: input.runId,
    bookId: current.summary.bookId,
    meta,
    chapter: input.chapter,
  })
  let resume: ResumePlan
  let nextAttempt: number
  try {
    const admitted = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline: current.pipeline,
      meta,
      expected,
      archive: writerContextRecoveryArchiveAuthority(internals.runArchiveStore),
      readArchive: (binding) => {
        const gated = createWriterContextBoundArchiveStoreV0(internals.runArchiveStore, binding)
        const baseResume = buildResumeFromCheckpoints(gated, input.runId, fromStage)
        const partial = resolveResumePartial(gated, internals.draftStore, meta, fromStage)
        const checkpoint = latestCheckpoint(gated.readCheckpoints(input.runId), stageProductKind(fromStage))
        return {
          resume: { ...baseResume, continuation: { stage: fromStage, ...partial } } satisfies ResumePlan,
          nextAttempt: (checkpoint?.attempt ?? 0) + 1,
        }
      },
    }).archive
    resume = admitted.resume
    nextAttempt = admitted.nextAttempt
  } catch (error) {
    clearIdleRecoveryBinding(current.pipeline)
    throw error
  }
  const degraded = true
  launchRecoveryRun({
    runId: input.runId,
    meta,
    current,
    dependencies: pipelineDeps,
    resume,
    fromStage,
    previousAttempt: nextAttempt - 1,
    nextAttempt,
    preRunEvent: { kind: 'resume', degraded },
    expected,
  })
  return { runId: input.runId, stage: fromStage, attempt: nextAttempt, degraded }
}

export async function retryStagedStage(input: IpcRequest['pipeline:retry-staged-stage']): Promise<IpcResponse['pipeline:retry-staged-stage']> {
  if (!providerStore.getActive()) throw new Error('no active provider')
  if (bookManager.isRunInFlight()) throw new Error('run in flight')
  // SP-K T5b: same background-locate semantics as resumeStagedRun.
  const current = await locateRunBookView(input.runId)
  const internals = current.pipeline as unknown as PipelineInternals
  const meta = internals.runArchiveStore.readMeta(input.runId)
  if (meta.status !== 'staged') throw new Error('pipeline:retry-staged-stage: only staged runs can retry')
  const fromStage = meta.staged?.phase as PipelinePhase | undefined
  if (!fromStage || !STAGE_ORDER.includes(fromStage) || !meta.staged?.availableActions.includes('retry')) {
    throw new Error('pipeline:retry-staged-stage: staged run is not retriable')
  }
  const expected = recoveryExpectedIdentityFromCaller({
    runId: input.runId,
    bookId: current.summary.bookId,
    meta,
    chapter: input.chapter,
  })
  let resume: ResumePlan
  let nextAttempt: number
  try {
    const admitted = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline: current.pipeline,
      meta,
      expected,
      archive: writerContextRecoveryArchiveAuthority(internals.runArchiveStore),
      readArchive: (binding) => {
        const gated = createWriterContextBoundArchiveStoreV0(internals.runArchiveStore, binding)
        const built = buildResumeFromCheckpoints(gated, input.runId, fromStage)
        const checkpoint = latestCheckpoint(gated.readCheckpoints(input.runId), stageProductKind(fromStage))
        return {
          resume: built,
          nextAttempt: (checkpoint?.attempt ?? 0) + 1,
        }
      },
    }).archive
    resume = admitted.resume
    nextAttempt = admitted.nextAttempt
  } catch (error) {
    clearIdleRecoveryBinding(current.pipeline)
    throw error
  }
  launchRecoveryRun({
    runId: input.runId,
    meta,
    current,
    dependencies: pipelineDeps,
    resume,
    fromStage,
    previousAttempt: nextAttempt - 1,
    nextAttempt,
    preRunEvent: { kind: 'retry' },
    expected,
  })
  return { runId: input.runId, stage: fromStage, nextAttempt }
}
const RESUMABLE_STAGES: readonly PipelinePhase[] = ['writing', 'revising']

/** ch32 E24 Bug A: how long a stage-error finalize waits for an in-flight
 *  extraction chain to complete naturally before falling back to the orphan
 *  abort. Generous — extractor+reconciler run minutes; each inner LLM call is
 *  already bounded by its own watch hard cap. */
const EXTRACTION_DRAIN_CAP_MS = 10 * 60_000
const TAKEOVER_GATE_PHASES = [
  'awaiting_decisions',
  'awaiting_continuity_acceptance',
] as const

const ORPHAN_WAITING_PHASE_TARGETS: Readonly<Record<string, PipelinePhase>> = {
  awaiting_plan: 'planning',
  awaiting_plan_review: 'composing',
  awaiting_compose: 'composing',
  awaiting_write: 'writing',
  awaiting_review: 'extracting',
  awaiting_extract: 'extracting',
  awaiting_reconcile: 'reconciling',
  awaiting_audit: 'auditing',
  awaiting_revise: 'revising',
  applying: 'awaiting_decisions',
}

/**
 * A staged run is takeover-capable when:
 * - status === 'staged'
 * - staged.recoverable is true (it is not in a terminal failure state)
 * - chapter matches the requested chapter
 *
 * Unlike resume, takeover does NOT require availableActions to include 'resume'.
 * Gate-phase runs (awaiting_decisions / awaiting_continuity_acceptance) are
 * included even though they do not have 'resume' in availableActions.
 */
function isTakeoverCapable(meta: RunMeta, chapter: number): boolean {
  if (meta.status !== 'staged') return false
  if (!meta.staged) return false
  if (!meta.staged.recoverable) return false
  if (meta.chapter !== chapter) return false
  return true
}

function isTakeoverGatePhase(phase: string): boolean {
  return (TAKEOVER_GATE_PHASES as readonly string[]).includes(phase)
}

function isPipelinePhase(phase: string): phase is PipelinePhase {
  return STAGE_ORDER.includes(phase as PipelinePhase)
}

function normalizeOrphanPhase(phase: string | undefined): PipelinePhase | null {
  if (!phase) return null
  if (isPipelinePhase(phase) || isTakeoverGatePhase(phase)) return phase as PipelinePhase
  return ORPHAN_WAITING_PHASE_TARGETS[phase] ?? null
}

function latestRecordedPhase(events: readonly RunArchiveEvent[]): PipelinePhase | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (!event) continue
    if (
      event.type === 'stage-entered'
      || event.type === 'stage-retry-started'
      || event.type === 'stage-resume-started'
    ) {
      return normalizeOrphanPhase(event.stage)
    }
  }
  return null
}

function inferOrphanedRunningPhase(store: RunArchiveStore, meta: RunMeta): PipelinePhase {
  try {
    const fromEvents = latestRecordedPhase(store.readEvents(meta.runId))
    if (fromEvents) return fromEvents
  } catch {
    // Corrupt or missing events should not strand the run forever. Falling
    // back to planning lets takeover retry from the safest start point.
  }
  return 'planning'
}

function makeManualPauseStagedInfo(phase: PipelinePhase): RunStagedInfo {
  return {
    reason: 'manual-pause',
    phase,
    message: 'application closed while this run was active',
    recoverable: true,
    availableActions: stagedActionsFor(phase),
  }
}

/**
 * Ship 1 (resume-draft-continuity): a run staging out of the writing phase
 * loses its in-flight prose unless we pin it — pipeline.write() only commits a
 * draft attempt on success, so the flushed deltas in events.jsonl are the sole
 * survivor. Reconstruct them and persist an `aborted` writer attempt; the
 * staged snapshot carries the attempt id + revision so resume is deterministic.
 * Returns null (no-op) when there is no draft store, no flushed prose, or the
 * store write fails — staging must never be blocked by materialization.
 */
function materializeWritingPartial(
  store: RunArchiveStore,
  draftStore: DraftStore | undefined,
  runId: string,
  chapter: number,
): { partialAttemptId: string; partialHash: string } | null {
  if (!draftStore) return null
  try {
    const partial = extractStagePartial(store, runId, 'writing')
    if (!partial) return null
    const pinned = draftStore.createWriterAttempt({
      runId,
      chapter,
      text: partial,
      status: 'aborted',
    })
    return { partialAttemptId: pinned.attemptId, partialHash: pinned.revision }
  } catch (error) {
    console.warn('[pipeline] failed to materialize writing partial:', { runId, error })
    return null
  }
}

/**
 * Ship 2 T2.1: resume prefers the materialized partial attempt over
 * re-extracting deltas — deterministic (no re-extraction drift) and carries
 * the attempt id for lineage. Falls back to extractStagePartial for archives
 * predating Ship 1 or when the attempt is unreadable.
 */
function resolveResumePartial(
  store: RunArchiveStore,
  draftStore: DraftStore | undefined,
  meta: RunMeta,
  fromStage: PipelinePhase,
): { partialOutput: string; partialAttemptId?: string } {
  const partialAttemptId = meta.staged?.partialAttemptId
  if (fromStage === 'writing' && partialAttemptId && draftStore) {
    try {
      const attempt = draftStore.readAttempt(meta.chapter, partialAttemptId)
      return { partialOutput: attempt.text, partialAttemptId }
    } catch (error) {
      console.warn('[pipeline] resume: materialized partial unreadable, re-extracting:', {
        runId: meta.runId,
        partialAttemptId,
        error,
      })
    }
  }
  return { partialOutput: extractStagePartial(store, meta.runId, fromStage) }
}

function stageOrphanedRunningRun(store: RunArchiveStore, meta: RunMeta, draftStore?: DraftStore): void {
  const phase = inferOrphanedRunningPhase(store, meta)
  let staged = makeManualPauseStagedInfo(phase)
  if (phase === 'writing') {
    const materialized = materializeWritingPartial(store, draftStore, meta.runId, meta.chapter)
    if (materialized) staged = { ...staged, ...materialized }
  }
  const endedAt = Date.now()
  store.appendEvent(meta.runId, {
    type: 'run-staged',
    t: Math.max(0, endedAt - meta.startedAt),
    runId: meta.runId,
    at: endedAt,
    ...staged,
  })
  store.finalizeRun({
    ...meta,
    endedAt,
    status: 'staged',
    staged,
    recordingComplete: false,
  })
}

function stageOrphanedRunningRuns(store: RunArchiveStore, draftStore?: DraftStore): void {
  const activeRunId = activeRun?.runId ?? null
  for (const entry of store.list()) {
    if (entry.status !== 'running') continue
    if (entry.runId === activeRunId) continue
    if (entry.runId.startsWith(PLANNING_RUN_PREFIX)) continue
    try {
      const meta = store.readMeta(entry.runId)
      if (meta.status !== 'running') continue
      stageOrphanedRunningRun(store, meta, draftStore)
    } catch {
      // Preserve list/read/takeover resilience: corrupt running archives should
      // not block healthy runs from surfacing.
    }
  }
}

interface GateTakeoverCandidate {
  readonly kind: 'gate'
  readonly meta: RunMeta
  readonly fromStage: string
  readonly attempt: number
}

interface GateReentryCandidate {
  readonly kind: 'gate-reentry'
  readonly meta: RunMeta
  readonly fromStage: PipelinePhase
  readonly resume: ChapterResumePlan
  readonly previousAttempt: number
  readonly nextAttempt: number
  readonly degraded: boolean
}

interface WorkerTakeoverCandidate {
  readonly kind: 'resume' | 'retry'
  readonly meta: RunMeta
  readonly fromStage: PipelinePhase
  readonly resume: ResumePlan
  readonly previousAttempt: number
  readonly nextAttempt: number
  readonly degraded: boolean
}

type TakeoverCandidate = GateTakeoverCandidate | GateReentryCandidate | WorkerTakeoverCandidate

/**
 * Build a takeover candidate only after launch-mode binding proof exists.
 * Checkpoint/product reads go through a binding-gated archive view so call
 * sites cannot bypass bind-before-read by invoking this helper directly.
 */
function buildTakeoverCandidate(
  store: RunArchiveStore,
  binding: WriterContextArchiveReadBindingV0,
  meta: RunMeta,
  draftStore?: DraftStore,
): TakeoverCandidate | null {
  assertWriterContextArchiveReadBindingV0(binding)
  if (
    binding.runId !== meta.runId
    || binding.bookId !== meta.bookId
    || binding.chapter !== meta.chapter
  ) {
    throw Object.assign(
      new Error('ABORTED_RESTART_REQUIRED: takeover binding does not match RunMeta identity'),
      { code: 'ABORTED_RESTART_REQUIRED' as const },
    )
  }
  const gated = createWriterContextBoundArchiveStoreV0(store, binding)
  const fromStage = meta.staged?.phase
  if (!fromStage) return null

  if (fromStage === 'awaiting_continuity_acceptance') {
    const continuityGate = buildContinuityGateResumeCandidate(gated, meta)
    if (continuityGate) return continuityGate

    const checkpoints = gated.readCheckpoints(meta.runId)
    const lastCheckpoint = checkpoints[checkpoints.length - 1]
    return {
      kind: 'gate',
      meta,
      fromStage,
      attempt: lastCheckpoint?.attempt ?? 0,
    }
  }

  if (isTakeoverGatePhase(fromStage)) {
    const checkpoints = gated.readCheckpoints(meta.runId)
    if (fromStage === 'awaiting_decisions') {
      try {
        const resume = buildDecisionGateResumeFromCheckpoints(gated, meta)
        const checkpoint =
          latestCheckpoint(checkpoints, 'audit-report')
          ?? checkpoints[checkpoints.length - 1]
        const attempt = checkpoint?.attempt ?? 0
        return {
          kind: 'gate-reentry',
          meta,
          fromStage,
          resume,
          previousAttempt: attempt,
          nextAttempt: attempt,
          degraded: false,
        }
      } catch {
        // Old/incomplete staged gate archives may not have enough checkpoints
        // to restore the live resolver. Return a read-only surface instead of
        // re-running auditor just to manufacture a gate.
      }
    }
    const lastCheckpoint = checkpoints[checkpoints.length - 1]
    return {
      kind: 'gate',
      meta,
      fromStage,
      attempt: lastCheckpoint?.attempt ?? 0,
    }
  }

  if (!isPipelinePhase(fromStage)) return null

  const availableActions = meta.staged?.availableActions ?? []
  const canResume =
    RESUMABLE_STAGES.includes(fromStage) &&
    availableActions.includes('resume')
  const canRetry = availableActions.includes('retry')

  if (!canResume && !canRetry) return null

  const baseResume = buildResumeFromCheckpoints(gated, meta.runId, fromStage)
  const checkpoint = latestCheckpoint(
    gated.readCheckpoints(meta.runId),
    stageProductKind(fromStage),
  )
  const nextAttempt = (checkpoint?.attempt ?? 0) + 1

  if (canResume) {
    const partial = resolveResumePartial(gated, draftStore, meta, fromStage)
    return {
      kind: 'resume',
      meta,
      fromStage,
      resume: {
        ...baseResume,
        continuation: { stage: fromStage, ...partial },
      },
      previousAttempt: nextAttempt - 1,
      nextAttempt,
      degraded: true,
    }
  }

  return {
    kind: 'retry',
    meta,
    fromStage,
    resume: baseResume,
    previousAttempt: nextAttempt - 1,
    nextAttempt,
    degraded: false,
  }
}

function writerContextRecoveryArchiveAuthority(
  store: RunArchiveStore,
): {
  readonly resolveAttestedLaunchMode: (meta: RunMeta) => WriterContextLaunchModeV0
} {
  return {
    resolveAttestedLaunchMode: (meta: RunMeta) => {
      const candidate = store as unknown as {
        resolveAttestedLaunchMode?: (value: RunMeta) => WriterContextLaunchModeV0
      }
      if (typeof candidate.resolveAttestedLaunchMode === 'function') {
        return candidate.resolveAttestedLaunchMode(meta)
      }
      throw Object.assign(
        new Error('ABORTED_RESTART_REQUIRED: run archive lacks journal-attested launch authority'),
        { code: 'ABORTED_RESTART_REQUIRED' as const },
      )
    },
  }
}

function clearIdleRecoveryBinding(pipeline: {
  phase(): string
  setActiveRunId(runId: string | null, archivedMode?: WriterContextLaunchModeV0): void
}): void {
  if (pipeline.phase() === 'idle' || pipeline.phase() === 'completed' || pipeline.phase() === 'failed') {
    pipeline.setActiveRunId(null)
  }
}

/**
 * Live-run-triage E3 (2026-07-04): the base text a gate rebuild must restore
 * is the LATEST committed revision, not the writer original. Reading only
 * 'chapter-draft' silently rolled the base back after any abort→resume that
 * followed a committed revise round — every later audit/revise then ran
 * against a stale draft (and the reviser's verbatim locate-by-text edits
 * failed wholesale). Within one run, writing always precedes revising, so
 * any revision-draft checkpoint is textually newer than any chapter-draft
 * (including a softMin-released one).
 */
function latestBaseTextFromCheckpoints(
  product: (kind: CheckpointProductKind) => unknown,
): string | undefined {
  const revisionProduct = product('revision-draft') as
    | { revisedText?: string }
    | undefined
  const writerProduct = product('chapter-draft') as
    | { chapterText?: string }
    | undefined
  return revisionProduct?.revisedText ?? writerProduct?.chapterText
}

function buildDecisionGateResumeFromCheckpoints(
  store: RunArchiveStore,
  meta: RunMeta,
): ResumePlan {
  const checkpoints = store.readCheckpoints(meta.runId)
  const product = (kind: CheckpointProductKind): unknown => {
    const cp = latestCheckpoint(checkpoints, kind)
    return cp ? store.readCheckpointProduct(meta.runId, cp.productRef) : undefined
  }
  const planProduct = product('plan') as { body?: string } | undefined
  const composerProduct = product('composer-context')
  const writerProduct = product('chapter-draft') as
    | { chapterTitle?: string; chapterText?: string }
    | undefined
  const baseText = latestBaseTextFromCheckpoints(product)
  const extractorProduct = product('extractor-output')
  const rawReconcilerProduct = product('reconciler-proposal')
  const reconcilerProduct = rawReconcilerProduct === undefined
    ? undefined
    : StatePatchProposalSchema.parse(rawReconcilerProduct)
  const auditProduct = product('audit-report') as AuditReport | undefined

  if (baseText === undefined) {
    throw new Error('takeover: missing required checkpoint (chapter-draft) for decision gate')
  }
  if (auditProduct === undefined) {
    throw new Error('takeover: missing required checkpoint (audit-report) for decision gate')
  }

  const rehydrate: ResumePlan['rehydrate'] = {
    chapter: meta.chapter,
    targetPhase: 'awaiting_decisions',
    auditReport: auditProduct,
  }
  if (writerProduct?.chapterTitle !== undefined) {
    rehydrate.chapterTitle = writerProduct.chapterTitle
  }
  rehydrate.chapterText = baseText
  if (extractorProduct !== undefined) {
    rehydrate.extractorCandidates = extractorProduct
  }
  if (reconcilerProduct !== undefined) {
    rehydrate.reconcilerProposal = reconcilerProduct
  }

  const products: ResumePlan['products'] = {}
  if (planProduct?.body !== undefined) products.memo = planProduct.body
  if (composerProduct !== undefined) products.composerOutput = composerProduct
  if (writerProduct?.chapterTitle !== undefined) products.chapterTitle = writerProduct.chapterTitle
  products.chapterText = baseText
  if (extractorProduct !== undefined) products.extractorCandidates = extractorProduct

  return {
    runId: meta.runId,
    chapter: meta.chapter,
    fromStage: 'awaiting_decisions',
    targetPhase: 'awaiting_decisions',
    rehydrate,
    products,
  }
}

type PipelineWithResumeContinuation = Pipeline & {
  setResumeContinuation(partial: string | null, partialAttemptId?: string | null): void
}

export function wirePipelineHandlers(dependencies: PipelineHandlerDependencies = {}): void {
  registerPipelineHandlers(ipcMain, dependencies)
}

export function registerPipelineHandlers(
  handlerIpcMain: IpcMainLike = ipcMain,
  dependencies: PipelineHandlerDependencies = {},
): void {
  pipelineDeps = dependencies
  const requireActiveBookForHandler =
    dependencies.requireActiveBook ?? requireActiveBook
  const broadcastForHandler = dependencies.broadcast ?? broadcast
  const finalizeArchitectDraftForHandler =
    dependencies.finalizeArchitectDraft ?? finalizeArchitectDraft
  if (dependencies.liveRuns) liveRuns = dependencies.liveRuns

  handlerIpcMain.handle('pipeline:status', async (): Promise<PipelineStatus> => {
    const current = bookManager.getCurrent()
    if (!current) {
      return {
        bookId: null,
        phase: 'idle',
        chapter: null,
        chapterTag: null,
        hasPipeline: false,
      }
    }

    // KEY FIX (Bug 1): activeRun is the canonical "is work running" signal —
    // pipeline.phase() does not reset after a run ends, so it can be stale.
    if (activeRun === null || activeRun.bookId !== current.summary.bookId) {
      return {
        bookId: current.summary.bookId,
        phase: 'idle',
        chapter: null,
        chapterTag: null,
        hasPipeline: true,
      }
    }

    const phase = activeRun.kind === 'chapter'
      ? current.pipeline.phase()
      : activeRunKindToPhase(activeRun.kind)
    replayPendingGateForStatus(activeRun, phase, broadcastForHandler)

    return {
      bookId: current.summary.bookId,
      phase,
      chapter: activeRun.chapter ?? null,
      chapterTag: activeRun.tag ?? null,
      hasPipeline: true,
      kind: activeRun.kind,
      runId: activeRun.runId,
      startedAt: activeRun.startedAt,
      lastOutputAt: activeRun.lastOutputAt,
    }
  })

  handlerIpcMain.handle('runs:list', async (): Promise<IpcResponse['runs:list']> => {
    const current = bookManager.getCurrent()
    if (!current) return []
    const internals = current.pipeline as unknown as PipelineInternals
    stageOrphanedRunningRuns(internals.runArchiveStore, internals.draftStore)
    return handleRunsList(internals.runArchiveStore)
  })

  handlerIpcMain.handle(
    'runs:read',
    async (
      _event,
      input: IpcRequest['runs:read'],
    ): Promise<IpcResponse['runs:read']> => {
      const current = bookManager.getCurrent()
      // SP-K T7: a foreign-book read goes straight to that book's archive
      // (fresh store, read-normalized the same way) — no focus switch.
      if (input.bookId !== undefined && current?.summary.bookId !== input.bookId) {
        const bookRoot = pipelineDeps.resolveBookRoot ? pipelineDeps.resolveBookRoot(input.bookId) : null
        if (!bookRoot) {
          throw new Error(`runs:read: cannot resolve book root for book ${input.bookId}`)
        }
        const store = new FsRunArchiveStore({ rootDir: bookRoot })
        stageOrphanedRunningRuns(store)
        return handleRunsRead(store, input)
      }
      if (!current) throw new Error('no active book')
      const internals = current.pipeline as unknown as PipelineInternals
      stageOrphanedRunningRuns(internals.runArchiveStore, internals.draftStore)
      return handleRunsRead(internals.runArchiveStore, input)
    },
  )

  handlerIpcMain.handle(
    'drafts:read-attempt',
    async (
      _event,
      input: IpcRequest['drafts:read-attempt'],
    ): Promise<IpcResponse['drafts:read-attempt']> => {
      const current = bookManager.getCurrent()
      // SP-K: the board passes the RUN's bookId — a foreign-book run's
      // attempt snapshot reads that book's draft store directly (same
      // pattern as runs:read; no focus switch). Previously this threw
      // 'no active book matching <bookId>' → 快照加载失败 in ProseBoard.
      if (current?.summary.bookId !== input.bookId) {
        const bookRoot = pipelineDeps.resolveBookRoot ? pipelineDeps.resolveBookRoot(input.bookId) : null
        if (!bookRoot) {
          throw new Error(`drafts:read-attempt: cannot resolve book root for book ${input.bookId}`)
        }
        return handleDraftsReadAttempt(bookRoot, input.bookId, input)
      }
      return handleDraftsReadAttempt(current.summary.path, current.summary.bookId, input)
    },
  )

  handlerIpcMain.handle(
    'gate-draft:read',
    async (_event, input: IpcRequest['gate-draft:read']): Promise<IpcResponse['gate-draft:read']> => {
      // SP-K: the sidecar lives in the RUN's book dir — locate by runId
      // (registry card / archive meta), soft-fallback to the current book.
      const bookRoot = locateRunBookRootSoft(input.runId)
      if (!bookRoot) return null
      return readGateDraftFile(bookRoot, input.runId)
    },
  )

  handlerIpcMain.handle(
    'gate-draft:save',
    async (_event, input: IpcRequest['gate-draft:save']): Promise<IpcResponse['gate-draft:save']> => {
      const bookRoot = locateRunBookRootSoft(input.runId)
      if (!bookRoot) return { ok: false }
      return { ok: writeGateDraftFile(bookRoot, input.runId, input.draft) }
    },
  )

  handlerIpcMain.handle(
    'gate-draft:clear',
    async (_event, input: IpcRequest['gate-draft:clear']): Promise<IpcResponse['gate-draft:clear']> => {
      const bookRoot = locateRunBookRootSoft(input.runId)
      if (!bookRoot) return { ok: false }
      return { ok: clearGateDraftFile(bookRoot, input.runId) }
    },
  )

  handlerIpcMain.handle(
    'pipeline:purge-staged-run',
    async (
      _event,
      input: IpcRequest['pipeline:purge-staged-run'],
    ): Promise<IpcResponse['pipeline:purge-staged-run']> => {
      // SP-K T6: purge is a pure archive mutation — operate on the run's OWN
      // book archive directly (no instance, no focus switch). Partial-attempt
      // draft cleanup (Ship 1 T1.3) stays best-effort: only wired when the
      // run's book is the currently focused one, since draftStore (unlike
      // FsRunArchiveStore) has no foreign-book construction path yet.
      const { store, bookId } = locateRunArchiveStore(input.runId)
      const current = bookManager.getCurrent()
      const draftStore =
        current && current.summary.bookId === bookId
          ? (current.pipeline as unknown as PipelineInternals).draftStore
          : undefined
      const meta = store.readMeta(input.runId)
      const result = handlePurgeStagedRun(store, input, draftStore)
      liveRuns.unbindPipeline(input.runId)
      bookManager.releaseIfUnbound(bookId)
      broadcastForHandler(null, 'event:run-purged', {
        runId: input.runId,
        chapter: meta.chapter,
        purgedRefs: result.purgedRefs,
      })
      return result
    },
  )

  handlerIpcMain.handle(
    'pipeline:retry-staged-stage',
    async (
      _event,
      input: IpcRequest['pipeline:retry-staged-stage'],
    ): Promise<IpcResponse['pipeline:retry-staged-stage']> => {
      // SP-K T5b (luga round-3 nit): delegate to the exported fn — the inline
      // body was a verbatim duplicate (pipelineDeps === the wiring deps).
      return retryStagedStage(input)
    },
  )

  handlerIpcMain.handle(
    'pipeline:resume-staged-run',
    async (
      _event,
      input: IpcRequest['pipeline:resume-staged-run'],
    ): Promise<IpcResponse['pipeline:resume-staged-run']> => {
      // SP-K T5b (luga minor 5): delegate to the exported fn — the inline
      // body was a verbatim duplicate (pipelineDeps === the wiring deps).
      // fix/resume-draft-continuity's materialized-partial resume logic
      // (resolveResumePartial) already lives inside resumeStagedRun — it
      // merged there automatically outside this conflict hunk (see :1387-1409).
      return resumeStagedRun(input)
    },
  )

  handlerIpcMain.handle(
    'pipeline:takeover-staged-run',
    async (
      _event,
      input: IpcRequest['pipeline:takeover-staged-run'],
    ): Promise<IpcResponse['pipeline:takeover-staged-run']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      if (!providerStore.getActive()) throw new Error('no active provider')
      if (bookManager.isRunInFlight()) throw new Error('run in flight')

      const internals = current.pipeline as unknown as PipelineInternals
      stageOrphanedRunningRuns(internals.runArchiveStore, internals.draftStore)

      // Find the latest takeover-capable staged run for this chapter. A raw
      // staged meta is not enough: worker phases also need a valid retry/resume
      // action and the prerequisite checkpoints required to rehydrate the run.
      // Launch-mode binding is per-candidate and must succeed before any
      // checkpoint/product read; failed bindings never leak into the next try.
      const allEntries = internals.runArchiveStore.list()
      const candidates = allEntries
        .filter((e) => !e.runId.startsWith('planrun-'))
        .map((e) => {
          try {
            return internals.runArchiveStore.readMeta(e.runId)
          } catch {
            return null
          }
        })
        .filter((m): m is RunMeta => m !== null && isTakeoverCapable(m, input.chapter))
        .sort((a, b) => b.startedAt - a.startedAt)

      const archiveAuthority = writerContextRecoveryArchiveAuthority(internals.runArchiveStore)

      let candidate: TakeoverCandidate | null = null
      let retainedBinding: WriterContextArchiveReadBindingV0 | null = null
      let lastAdmissionError: unknown
      for (const meta of candidates) {
        // Caller context: IPC chapter + active book. runId from enumeration
        // index entry (list/readMeta selection), not copied from mode fields.
        const expected = {
          runId: meta.runId,
          bookId: current.summary.bookId,
          chapter: input.chapter,
        }
        try {
          const admitted = admitStagedRunBeforeTakeoverV0({
            pipeline: current.pipeline,
            meta,
            expected,
            archive: archiveAuthority,
            buildTakeoverCandidate: (binding) =>
              buildTakeoverCandidate(
                internals.runArchiveStore,
                binding,
                meta,
                internals.draftStore,
              ),
          })
          candidate = admitted.candidate
          retainedBinding = admitted.binding
          if (candidate) break
          // Bind succeeded but this archive cannot be taken over — clear before
          // the next candidate so no stale binding leaks across iterations.
          retainedBinding = null
          clearIdleRecoveryBinding(current.pipeline)
        } catch (error) {
          lastAdmissionError = error
          retainedBinding = null
          clearIdleRecoveryBinding(current.pipeline)
          candidate = null
        }
      }

      if (!candidate || retainedBinding === null) {
        if (lastAdmissionError !== undefined && candidates.length > 0) {
          throw lastAdmissionError
        }
        throw new Error(
          `pipeline:takeover-staged-run: no takeover-capable staged run for chapter ${input.chapter}`,
        )
      }

      const gatedArchive = createWriterContextBoundArchiveStoreV0(
        internals.runArchiveStore,
        retainedBinding,
      )
      const expected = {
        runId: candidate.meta.runId,
        bookId: current.summary.bookId,
        chapter: input.chapter,
      }

      let result: IpcResponse['pipeline:takeover-staged-run']

      if (candidate.kind === 'gate') {
        // Gate-phase takeover: restore gate surface from staged metadata.
        // No resume plan needed — the pipeline just needs to re-enter the gate;
        // the worker-only helpers (buildResumeFromCheckpoints / extractStagePartial
        // / stageProductKind / latestCheckpoint) do not handle gate phases and
        // would throw here. Product reads must stay on the bound archive view.
        result = {
          runId: candidate.meta.runId,
          phase: candidate.fromStage,
          gateSurface: buildTakeoverGateSurface(gatedArchive, candidate.meta),
          attempt: candidate.attempt,
          degraded: false,
        }
      } else {
        const gateSurface =
          candidate.kind === 'gate-reentry'
            ? buildTakeoverGateSurface(gatedArchive, candidate.meta)
            : undefined
        // Takeover re-captures the composer's current model pick: patching the
        // meta here threads it through the recovery run's recorder (which
        // rewrites meta.json on reopen), runInput, and finalize in one place.
        // Absent → inherit the staged run's original override unchanged.
        const meta: RunMeta = input.modelOverride !== undefined
          ? { ...candidate.meta, modelOverride: input.modelOverride }
          : candidate.meta
        launchRecoveryRun({
          runId: candidate.meta.runId,
          meta,
          current,
          dependencies,
          resume: candidate.resume,
          fromStage: candidate.fromStage,
          previousAttempt: candidate.previousAttempt,
          nextAttempt: candidate.nextAttempt,
          preRunEvent: candidate.kind === 'retry'
            ? { kind: 'retry' }
            : candidate.kind === 'gate-reentry' && candidate.fromStage === 'awaiting_decisions'
              ? { kind: 'gate' }
              : { kind: 'resume', degraded: candidate.degraded },
          expected,
        })

        result = {
          runId: candidate.meta.runId,
          phase: candidate.fromStage,
          ...(gateSurface !== undefined ? { gateSurface } : {}),
          attempt: candidate.nextAttempt,
          degraded: candidate.degraded,
        }
      }

      return result
    },
  )

  handlerIpcMain.handle(
    'pipeline:release-staged-stage',
    async (
      _event,
      input: IpcRequest['pipeline:release-staged-stage'],
    ): Promise<IpcResponse['pipeline:release-staged-stage']> => {
      if (!providerStore.getActive()) throw new Error('no active provider')
      if (bookManager.isRunInFlight()) throw new Error('run in flight')

      // SP-K T6: release continues the run (launchRecoveryRun) — an EXECUTION
      // command. Locate the run's book in the background like resume/retry.
      const current = await locateRunBookView(input.runId)
      const internals = current.pipeline as unknown as PipelineInternals
      const meta = internals.runArchiveStore.readMeta(input.runId)
      if (meta.status !== 'staged') {
        throw new Error('pipeline:release-staged-stage: only staged runs can release')
      }
      if (!meta.staged?.availableActions.includes('release')) {
        throw new Error('pipeline:release-staged-stage: staged run is not releasable')
      }

      const expected = recoveryExpectedIdentityFromCaller({
        runId: input.runId,
        bookId: current.summary.bookId,
        meta,
        chapter: input.chapter,
      })
      let draftCp: RunStageCheckpoint
      let product: { chapterTitle?: string; chapterText: string }
      let resume: ResumePlan
      let nextAttempt: number
      try {
        const admitted = bindWriterContextRecoveryBeforeArchiveReadV0({
          pipeline: current.pipeline,
          meta,
          expected,
          archive: writerContextRecoveryArchiveAuthority(internals.runArchiveStore),
          readArchive: (binding) => {
            const gated = createWriterContextBoundArchiveStoreV0(internals.runArchiveStore, binding)
            const checkpoint = latestCheckpoint(gated.readCheckpoints(input.runId), 'chapter-draft')
            if (!checkpoint) {
              throw new Error('pipeline:release-staged-stage: no draft checkpoint to release')
            }
            const draftProduct = gated.readCheckpointProduct(input.runId, checkpoint.productRef)
            if (!isReleasableDraft(draftProduct)) {
              throw new Error('pipeline:release-staged-stage: draft is not releasable')
            }
            const builtResume = buildResumeFromCheckpoints(gated, input.runId, 'auditing')
            const auditAttempt = (
              latestCheckpoint(gated.readCheckpoints(input.runId), 'audit-report')?.attempt ?? 0
            ) + 1
            return {
              draftCp: checkpoint,
              product: draftProduct,
              resume: builtResume,
              nextAttempt: auditAttempt,
            }
          },
        }).archive
        draftCp = admitted.draftCp
        product = admitted.product
        resume = admitted.resume
        nextAttempt = admitted.nextAttempt
      } catch (error) {
        clearIdleRecoveryBinding(current.pipeline)
        throw error
      }

      const releasedCheckpoint = { ...draftCp, status: 'released' as const }
      Object.assign(draftCp as { status: 'released' }, { status: 'released' })
      internals.runArchiveStore.writeCheckpoint(input.runId, {
        checkpoint: releasedCheckpoint,
        productJson: product,
        productText: product.chapterText,
      })

      const reason = meta.staged.message ?? 'released below softMin'
      internals.runArchiveStore.appendEvent(input.runId, {
        type: 'stage-released',
        t: 0,
        runId: input.runId,
        stage: 'writing',
        attempt: draftCp.attempt,
        reason,
        productRef: draftCp.productRef,
      })

      const focusedWindow = BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows()[0]
        ?? null
      try {
        broadcast(focusedWindow, 'event:stage-released', {
          runId: input.runId,
          chapter: meta.chapter,
          stage: 'writing',
          attempt: draftCp.attempt,
          reason,
          productRef: draftCp.productRef,
        })
      } catch {
        // UI release notifications are best-effort; archive boundaries must stand.
      }
      launchRecoveryRun({
        runId: input.runId,
        meta,
        current,
        dependencies,
        resume,
        fromStage: 'auditing',
        previousAttempt: nextAttempt - 1,
        nextAttempt,
        preRunEvent: { kind: 'retry' },
        expected,
      })

      return { runId: input.runId, stage: 'writing', productRef: draftCp.productRef }
    },
  )

  handlerIpcMain.handle(
    'pipeline:begin-chapter-full-run',
    async (
      _event,
      input: BeginFullRunInput,
    ): Promise<IpcResponse['pipeline:begin-chapter-full-run']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      if (!providerStore.getActive()) throw new Error('no active provider')
      if (bookManager.isRunInFlight()) throw new Error('run in flight')

      const runId = randomUUID()
      const controller = new AbortController()
      const startedAt = Date.now()
      activeRun = {
        runId,
        bookId: current.summary.bookId,
        kind: 'chapter',
        startedAt,
        lastOutputAt: startedAt,
        controller,
        chapter: input.chapter,
        tag: input.tag ?? null,
      }
      abortedRunIds.delete(runId)
      bookManager.markRunInFlight(true)
      liveRuns.upsert({
        type: 'chapter-write',
        id: runId,
        bookId: current.summary.bookId,
        chapter: input.chapter,
        status: 'running',
        startedAt,
      })
      liveRuns.bindPipeline(runId, current.pipeline, current.summary.bookId)

      const focusedWindow = BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows()[0]
        ?? null
      const internals = current.pipeline as unknown as PipelineInternals
      const writerContextLaunchMode = current.pipeline.writerContextHostLaunchMode()
      const recorder = new RunRecorder({
        runId,
        chapter: input.chapter,
        bookId: current.summary.bookId,
        store: internals.runArchiveStore,
        broadcast: (channel, payload) => broadcast(focusedWindow, channel, payload),
        ...(input.tag !== undefined ? { tag: input.tag } : {}),
        ...(input.modelOverride !== undefined ? { modelOverride: input.modelOverride } : {}),
        writerContextLaunchMode,
      })
      recorder.begin()
      current.pipeline.setStreamSink((delta) => recorder.record(delta))
      current.pipeline.setActiveRunId(runId, writerContextLaunchMode)
      activeAuditedDraftAttemptId = undefined
      current.pipeline.setDraftEventSink(bridgeDraftEventsWithAuditAttemptTracking(recorder))
      activeRecorder = recorder
      void runFullChapter(
        runId,
        input,
        current,
        focusedWindow,
        controller.signal,
        undefined,
        undefined,
        dependencies,
      ).finally(() => {
        bookManager.markRunInFlight(false)
        if (activeRun?.runId === runId) activeRun = null
        activeAuditedDraftAttemptId = undefined
      })

      return { runId }
    },
  )

  handlerIpcMain.handle(
    'outline:generate-plan',
    async (
      event,
      input: GeneratePlanRequest,
    ): Promise<GeneratePlanResponse> => {
      const current = bookManager.getCurrent()
      const outlineBridge = dependencies.outlineHandlers
      const handler = registerGeneratePlanHandler({
        current,
        loadDoc: async (bookId) => {
          if (!outlineBridge) {
            throw new Error('outline:generate-plan: outline bridge unavailable')
          }
          return outlineBridge.getLoadedDoc(bookId) ?? await outlineBridge.load(bookId)
        },
        persist: async (doc) => {
          if (!outlineBridge) {
            throw new Error('outline:generate-plan: outline bridge unavailable')
          }
          await outlineBridge.persistBridgeUpdate(input.bookId, doc, event.sender)
          return doc
        },
      })
      // Book-singleton live-run card: same id per book so a second node's
      // generate-plan upserts (replaces) the same card rather than spawning a
      // parallel one. runningNodeId tracks which node is active. A per-request
      // token guards finish/remove so an older request cannot delete a newer
      // replacement card while the second same-book request is queued.
      const liveRunId = `gp-${input.bookId}`
      const requestNodeId = input.nodeId
      liveRuns.upsert({
        type: 'generate-plan',
        id: liveRunId,
        bookId: input.bookId,
        runningNodeId: requestNodeId,
        status: 'running',
        startedAt: Date.now(),
      })
      try {
        const result = await handler(input)
        const succeeded = result.outcome === 'applied'
        // Only finish+remove if this request is still the active card (no
        // newer same-book request has replaced it via upsert).
        const current = liveRuns.list().runs.find((r) => r.id === liveRunId)
        if (
          current &&
          current.type === 'generate-plan' &&
          current.runningNodeId === requestNodeId
        ) {
          liveRuns.finish(liveRunId, succeeded ? 'done' : 'failed')
          liveRuns.remove(liveRunId)
        }
        return result
      } catch (err) {
        const current = liveRuns.list().runs.find((r) => r.id === liveRunId)
        if (
          current &&
          current.type === 'generate-plan' &&
          current.runningNodeId === requestNodeId
        ) {
          liveRuns.finish(
            liveRunId,
            'failed',
            ...(err instanceof Error ? [err.message] : []),
          )
          liveRuns.remove(liveRunId)
        }
        throw err
      }
    },
  )

  handlerIpcMain.handle(
    'outline:abort-generate-plan',
    async (
      _event,
      input: IpcRequest['outline:abort-generate-plan'],
    ): Promise<IpcResponse['outline:abort-generate-plan']> =>
      abortGeneratePlan(input.bookId),
  )

  handlerIpcMain.handle(
    'pipeline:resolve-revise-gate',
    async (
      _event,
      input: IpcRequest['pipeline:resolve-revise-gate'],
    ): Promise<void> => {
      // SP-D round-3 Fatal A: authority returns the located pipeline; handler
      // uses it全程 (no getCurrent() recapture). The pre-authority current is
      // only used to build the authority deps (archive store for fallback).
      const preCurrent = bookManager.getCurrent()
      if (!preCurrent) throw new Error('no active book')
      const preInternals = preCurrent.pipeline as unknown as PipelineInternals
      const located = await assertGateActionAuthority(
        buildGateAuthorityDeps(preInternals.runArchiveStore),
        input.runId,
      )
      const pipeline = located.pipeline
      const locatedInternals = pipeline as unknown as PipelineInternals

      const resolver = pendingReviseGates.get(input.runId)
      if (resolver) {
        // Live resolver — existing path (unchanged behavior).
        const payload = pendingReviseGatePayloads.get(input.runId)
        if (input.action === 'skip') pipeline.assertArtifactAcceptable()
        if (
          input.action === 'skip'
          && payload?.continuityAuditDue
          && !continuitySettledForReviseGate(pipeline, payload.continuityAuditDue)
        ) {
          refreshReviseGateContinuityState(input.runId, null, pipeline)
          throw new Error('pipeline:resolve-revise-gate: continuity gate is not settled')
        }
        if (input.action === 'skip' && payload?.continuityAuditDue) {
          confirmSettledSidecarDecisionIfNeeded(pipeline)
        }
        if (input.action === 'run' && input.selectedIssueIds && input.selectedIssueIds.length > 0) {
          const known = new Set((payload?.reviseIssues ?? []).map((issue) => issue.id))
          const unknown = input.selectedIssueIds.filter((id) => !known.has(id))
          if (unknown.length > 0) {
            throw new Error(
              `pipeline:resolve-revise-gate: stale selectedIssueIds (no match: ${unknown.join(',')})`,
            )
          }
          clearPendingReviseGate(input.runId)
          resolver({ kind: 'run', selectedIssueIds: input.selectedIssueIds })
        } else {
          clearPendingReviseGate(input.runId)
          resolver(input.action)
        }
        return
      }

      if (input.action === 'skip') {
        assertStagedGateArtifactAcceptable(
          pipeline,
          located.meta,
          locatedInternals.runArchiveStore,
        )
      }

      // SP-D round-3 Important C: staged revise `run` must validate
      // selectedIssueIds against the archived gateSurface (NoSilentFallback —
      // forged/stale selections must not silently become approval).
      if (input.action === 'run' && input.selectedIssueIds && input.selectedIssueIds.length > 0) {
        const archivedIssues = locateArchivedReviseIssues(located.meta, input.runId)
        const known = new Set(archivedIssues.map((issue) => issue.id))
        const unknown = input.selectedIssueIds.filter((id) => !known.has(id))
        if (unknown.length > 0) {
          throw new Error(
            `pipeline:resolve-revise-gate: stale selectedIssueIds (no match in archived gate: ${unknown.join(',')})`,
          )
        }
      }

      // SP-D Fatal B: reject duplicate seed (in-flight recovery for this runId).
      if (seededGateDecisions.has(input.runId)) {
        throw new Error(
          `pipeline:resolve-revise-gate: a staged resolve is already in flight for run ${input.runId}`,
        )
      }

      // SP-D Fatal1: staged resolve — no live resolver. Seed the decision and
      // trigger a fusion takeover (resume-to-gate + auto-consume seed).
      const decision: GateDecision =
        input.action === 'run' && input.selectedIssueIds && input.selectedIssueIds.length > 0
          ? { kind: 'run', selectedIssueIds: input.selectedIssueIds }
          : input.action
      seededGateDecisions.set(input.runId, { gate: 'revise', decision })
      try {
        await launchStagedRecovery(input.runId, located, input.chapter)
      } catch (error) {
        // SP-D Fatal B: clear the seed if recovery failed to launch (run in
        // flight / no provider / not staged) — do not leak a seed that a
        // concurrent resolve could overwrite or a recovery could consume stale.
        clearSeededGateDecision(input.runId)
        throw error
      }
    },
  )

  handlerIpcMain.handle(
    'pipeline:resolve-story-conflict',
    async (
      _event,
      input: IpcRequest['pipeline:resolve-story-conflict'],
    ): Promise<IpcResponse['pipeline:resolve-story-conflict']> => {
      // SP-D round-3 Fatal A: authority returns located; handler uses it全程.
      const preCurrent = bookManager.getCurrent()
      if (!preCurrent) throw new Error('no active book')
      const preInternals = preCurrent.pipeline as unknown as PipelineInternals
      const located = await assertGateActionAuthority(
        buildGateAuthorityDeps(preInternals.runArchiveStore),
        input.runId,
      )
      const pipeline = located.pipeline

      // story-conflict resolve requires a live pipeline at awaiting_decisions.
      // SP-D round-3: staged story-conflict resolve is explicitly out of product
      // scope — the story-conflict state is carried by the revise gate's fusion
      // takeover. A staged run has no live pipeline at this phase; the user must
      // resolve the revise gate instead (which re-enters and consumes the seed).
      // This is a deliberate scope boundary, not an omission.
      if (activeRun?.runId !== input.runId && !pendingReviseGates.has(input.runId)) {
        throw new Error(
          'pipeline:resolve-story-conflict: staged story-conflict resolve is not supported (product scope) — resolve the revise gate instead',
        )
      }
      if (pipeline.phase() !== 'awaiting_decisions') {
        throw new Error('pipeline:resolve-story-conflict: not at awaiting_decisions')
      }
      if (input.action === 'revoke') {
        const p = pipeline as unknown as PipelineWithStoryConflictDecisions
        p.resolveStoryConflict(input.warningId, 'revoke')
        return { pendingDecisions: snapshotStoryConflictDecisions(pipeline) }
      }
      const warnings = currentStoryConflictWarnings(pipeline)
      if (!warnings.some((warning) => warning.id === input.warningId)) {
        throw new Error(
          `pipeline:resolve-story-conflict: no such story conflict warning ${input.warningId}`,
        )
      }

      if (input.action === 'accept-new') {
        const p = pipeline as unknown as PipelineWithStoryConflictDecisions
        p.resolveStoryConflict(input.warningId, 'accept-new')
      } else {
        const instruction = input.instruction?.trim()
        if (!instruction) {
          throw new Error('pipeline:resolve-story-conflict: instruction required for rewrite-chapter')
        }
        if (!pendingReviseGates.has(input.runId)) {
          throw new Error('pipeline:resolve-story-conflict: no pending revise gate')
        }
        const payload = pendingReviseGatePayloads.get(input.runId)
        if (!payload) {
          throw new Error('pipeline:resolve-story-conflict: missing pending revise gate payload')
        }
        // Deterministic id: the ch28 forced-feed backstop matches selected
        // issues against `smallca:${warning.id}` to know a fact-level 小CA
        // conflict was worked on this round (so the dog gets fed even when
        // the reviser declares no entityImpact).
        const issue: AuditIssue = {
          ...addUserIssue(instruction),
          id: `smallca:${input.warningId}`,
          dimension: '改本章',
        }
        setUserIssue(input.runId, input.warningId, issue)
        const auditDigests = payload.reviseIssues.filter((digest) => !digest.userAdded)
        const merged = {
          ...payload,
          reviseIssues: [
            ...auditDigests,
            ...toReviseIssueDigests(userIssuesFor(input.runId)),
          ],
        }
        pendingReviseGatePayloads.set(input.runId, merged)
        refreshReviseGateContinuityState(input.runId, null, pipeline)
        broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
      }

      const pendingDecisions = snapshotStoryConflictDecisions(pipeline)
      const payload = pendingReviseGatePayloads.get(input.runId)
      if (payload) {
        pendingReviseGatePayloads.set(input.runId, { ...payload, pendingDecisions })
      }
      return { pendingDecisions }
    },
  )

  handlerIpcMain.handle(
    'pipeline:abort',
    async (_event, input?: IpcRequest['pipeline:abort']): Promise<void> => {
      // SP-K T6: optional runId targets a specific run (typed error on miss);
      // omitted keeps the legacy semantics (abort whatever is active).
      abortActiveRun(input?.runId)
    },
  )

  handlerIpcMain.handle(
    'continuity:resolve-gate',
    async (
      _event,
      input: IpcRequest['continuity:resolve-gate'],
    ): Promise<void> => {
      // SP-D round-3 Fatal A: authority returns located; handler uses it全程.
      const preCurrent = bookManager.getCurrent()
      if (!preCurrent) throw new Error('no active book')
      const preInternals = preCurrent.pipeline as unknown as PipelineInternals
      const located = await assertGateActionAuthority(
        buildGateAuthorityDeps(preInternals.runArchiveStore),
        input.runId,
      )
      const pipeline = located.pipeline
      const locatedInternals = pipeline as unknown as PipelineInternals

      const continuityResolver = pendingContinuityGates.get(input.runId)

      // ── Terminal actions that resolve the gate ──
      // These work for both live and staged runs:
      // - Live: call the resolver directly (existing behavior)
      // - Staged: seed the decision + launch fusion takeover
      const isTerminalAction =
        input.action === 'skip-once'
        || input.action === 'retry'
        || input.action === 'approve'
      const isTerminalAcceptance = input.action === 'skip-once' || input.action === 'approve'

      if (isTerminalAcceptance) {
        if (continuityResolver) pipeline.assertArtifactAcceptable()
        else assertStagedGateArtifactAcceptable(
          pipeline,
          located.meta,
          locatedInternals.runArchiveStore,
        )
      }

      if (continuityResolver) {
        // Live resolver — existing path.
        if (input.action === 'delegate-to-reviser') {
          if (!input.issueId) throw new Error('issueId required')
          if (!pendingReviseGatePayloads.has(input.runId)) {
            throw new Error('continuity:resolve-gate: no pending revise gate')
          }
          const found = findContinuityIssueForDelegation(pipeline, input.issueId)
          if (!found) {
            throw new Error(`continuity:resolve-gate: no such continuity issue ${input.issueId}`)
          }
          if (found.issue.severity !== 'block' && found.issue.severity !== 'warn') {
            throw new Error('continuity:resolve-gate: only block/warn issues can be delegated')
          }
          // The reviser only edits the current chapter — an issue whose
          // evidence is anchored entirely upstream (truth/summary/rules or
          // earlier-chapter quotes) re-fires on every re-audit regardless of
          // how this chapter is revised (遗老 incident: 5 wasted rounds).
          if (!continuityIssueRevisableInChapter(found.issue, pipeline.chapter())) {
            throw new Error(
              'continuity:resolve-gate: 该问题的证据全部来自上游（truth/摘要/更早章节），改本章稿子消不掉它——请用「接受风险」附批注放行，或修正上游数据后重审',
            )
          }
          setUserIssue(
            input.runId,
            input.issueId,
            continuityIssueToAuditIssue(found.review.reviewId, found.issue),
          )
          delegateContinuityIssue(input.runId, input.issueId)
          rebuildReviseGatePayloadWithUserIssues(input.runId)
          refreshReviseGateContinuityState(input.runId, null, pipeline)
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
        } else if (input.action === 'revoke-delegation') {
          if (!input.issueId) throw new Error('issueId required')
          deleteUserIssue(input.runId, input.issueId)
          revokeContinuityDelegation(input.runId, input.issueId)
          rebuildReviseGatePayloadWithUserIssues(input.runId)
          refreshReviseGateContinuityState(input.runId, null, pipeline)
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
        } else if (input.action === 'accept-issue') {
          if (!input.issueId) throw new Error('issueId required')
          pipeline.acceptContinuityIssue(input.issueId, input.note)
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        } else if (input.action === 'revoke-issue') {
          if (!input.issueId) throw new Error('issueId required')
          pipeline.revokeContinuityAcceptance(input.issueId)
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        } else if (input.action === 'accept-all-warn') {
          acceptNonDelegatedWarnContinuity(pipeline, input.runId)
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        } else if (input.action === 'skip-once') {
          if (!input.reason) throw new Error('reason required')
          pipeline.skipContinuityGateOnce(input.reason)
          clearPendingContinuityGate(input.runId)
          continuityResolver('approve')
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        } else if (input.action === 'retry') {
          pipeline.retryContinuityGate()
          clearPendingContinuityGate(input.runId)
          continuityResolver('retry')
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        } else if (input.action === 'approve') {
          clearPendingContinuityGate(input.runId)
          continuityResolver('approve')
          broadcastContinuityGateState(input.runId, null, pipeline, pipeline.chapter())
          refreshReviseGateContinuityState(input.runId, null, pipeline)
        }
        return
      }

      // SP-D Fatal1: staged resolve — no live resolver.
      if (!isTerminalAction) {
        // Incremental actions (delegate/accept/revoke) need a live pipeline.
        throw new Error(
          `continuity:resolve-gate: staged resolve only supports terminal actions (skip-once/retry/approve); action '${input.action}' requires a live run`,
        )
      }

      // SP-D Fatal B: reject duplicate seed (in-flight recovery for this runId).
      if (seededGateDecisions.has(input.runId)) {
        throw new Error(
          `continuity:resolve-gate: a staged resolve is already in flight for run ${input.runId}`,
        )
      }

      // Seed the terminal decision and launch fusion takeover.
      if (input.action === 'skip-once') {
        if (!input.reason) throw new Error('reason required')
        // SP-D round-3 Important D: seed the reason so the re-entry path
        // (waitForContinuityGate) can call skipContinuityGateOnce(reason)
        // before resolving 'approve' — reproducing live semantics.
        seededGateDecisions.set(input.runId, {
          gate: 'continuity',
          decision: 'approve',
          skipOnceReason: input.reason,
        })
      } else if (input.action === 'retry') {
        seededGateDecisions.set(input.runId, { gate: 'continuity', decision: 'retry' })
      } else {
        seededGateDecisions.set(input.runId, { gate: 'continuity', decision: 'approve' })
      }
      try {
        await launchStagedRecovery(input.runId, located, input.chapter)
      } catch (error) {
        // SP-D Fatal B: clear the seed if recovery failed to launch.
        clearSeededGateDecision(input.runId)
        throw error
      }
    },
  )

  handlerIpcMain.handle(
    'continuity:resolve-sidecar',
    async (
      _event,
      input: IpcRequest['continuity:resolve-sidecar'],
    ): Promise<IpcResponse['continuity:resolve-sidecar']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      const pipeline = current.pipeline
      const continuityPipeline = pipeline as unknown as PipelineWithContinuity
      const token = input.token ?? continuityPipeline.currentCandidateToken()
      if (!token) throw new Error('continuity:resolve-sidecar: no current candidate token')

      if (input.action === 'confirm') {
        continuityPipeline.confirmPendingAfterCaSettle(token)
      } else if (input.action === 'override-unavailable') {
        continuityPipeline.overrideCaUnavailable(token)
      } else {
        throw new Error(`continuity:resolve-sidecar: unsupported action ${input.action}`)
      }

      return continuityRuntimeOverview(pipeline)
    },
  )

  handlerIpcMain.handle(
    'continuity:apply-rule-patch',
    async (
      _event,
      input: IpcRequest['continuity:apply-rule-patch'],
    ): Promise<IpcResponse['continuity:apply-rule-patch']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      if (bookManager.isRunInFlight()) throw new Error('run in flight')
      applyRuleWritebackPatch(
        {
          pipeline: current.pipeline,
          bookId: current.summary.bookId,
          broadcastCodexChanged: (bookId, changedIds) => {
            broadcastForHandler(null, 'event:codex-changed', {
              bookId,
              changedIds: [...changedIds],
              reason: 'batch',
            })
          },
        },
        input.patchId,
      )
      return continuityRuntimeOverview(current.pipeline)
    },
  )

  handlerIpcMain.handle(
    'continuity:reject-rule-patch',
    async (
      _event,
      input: IpcRequest['continuity:reject-rule-patch'],
    ): Promise<IpcResponse['continuity:reject-rule-patch']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      if (bookManager.isRunInFlight()) throw new Error('run in flight')
      rejectRuleWritebackPatch(current.pipeline, input.patchId)
      return continuityRuntimeOverview(current.pipeline)
    },
  )

  handlerIpcMain.handle('continuity:get-config', async () => {
    return providerStore.getContinuityConfig()
  })

  handlerIpcMain.handle('continuity:set-config', async (_evt, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null || !('intervalChapters' in payload)) {
      throw new Error('invalid payload')
    }
    const p = payload as { intervalChapters: number }
    const intervalChapters = Math.max(1, Math.min(20, Math.floor(p.intervalChapters)))
    providerStore.setContinuityConfig({ intervalChapters })

    const current = bookManager.getCurrent()
    if (current) {
      current.pipeline.setContinuityInterval(intervalChapters)
    }

    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('event:continuity-config-updated', { intervalChapters })
    }
    return { ok: true }
  })

  handlerIpcMain.handle('continuity:get-state', async () => {
    const current = bookManager.getCurrent()
    if (!current) return emptyContinuityRuntimeOverview()
    return continuityRuntimeOverview(current.pipeline)
  })

  handlerIpcMain.handle(
    'continuity:resolve-interval-suggestion',
    async (
      _evt,
      input: IpcRequest['continuity:resolve-interval-suggestion'],
    ): Promise<IpcResponse['continuity:resolve-interval-suggestion']> => {
      const current = bookManager.getCurrent()
      if (!current) throw new Error('no active book')
      if (input.action === 'accept') {
        current.pipeline.acceptContinuityIntervalSuggestion(input.suggestionId)
      } else {
        current.pipeline.dismissContinuityIntervalSuggestion(input.suggestionId)
      }
      return continuityRuntimeOverview(current.pipeline)
    },
  )

  handlerIpcMain.handle('continuity:run-now', async () => {
    const current = bookManager.getCurrent()
    if (!current) throw new Error('请先打开一本书再运行连续性审计')
    const pipeline = current.pipeline
    // runContinuityGate only runs while a chapter is parked at a decision point.
    // When idle there is no draft to audit — surface a friendly, actionable
    // message instead of leaking the raw "only allowed at ..." precondition.
    const phase = pipeline.phase()
    if (phase !== 'awaiting_decisions' && phase !== 'awaiting_continuity_acceptance') {
      throw new Error(
        '当前没有待审的章节草稿：手动审计需要有一章正处于“等待决策”阶段（写作 + 校对完成后）。请先推进一章到决策点，再运行连续性审计。',
      )
    }
    const signal = activeRun?.controller.signal
    const preflightWarnings: StoryConflictWarning[] = []
    const result = await pipeline.runContinuityGate(preflightWarnings, signal)
    if (activeRun) {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null
      broadcastContinuityGateState(activeRun.runId, win, pipeline, activeRun.chapter ?? pipeline.chapter())
    }
    return result
  })

  handlerIpcMain.handle(
    'pipeline:bootstrap-architect-cycle',
    async (
      _event,
      input: IpcRequest['pipeline:bootstrap-architect-cycle'],
    ): Promise<IpcResponse['pipeline:bootstrap-architect-cycle']> => {
      const current = requireActiveBookForHandler(input.bookId)
      if ((current.summary.foundationVersion ?? 1) === 2) {
        return runStreamingArchitectCycle(input.bookId, undefined, {
          requireActiveBook: requireActiveBookForHandler,
          broadcast: broadcastForHandler,
        })
      }
      return runBookBibleCycleWithAbort(
        input.bookId,
        'bookbible-bootstrap',
        false,
        undefined,
        {
          requireActiveBook: requireActiveBookForHandler,
          broadcast: broadcastForHandler,
        },
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:stream-architect-cycle',
    async (
      _event,
      input: IpcRequest['pipeline:stream-architect-cycle'],
    ): Promise<IpcResponse['pipeline:stream-architect-cycle']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const reviewFeedback = input.reviewFeedback ?? getMostRecentAuditFeedback(current.summary.path)
      return runStreamingArchitectCycle(input.bookId, reviewFeedback, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:revise-book-synopsis',
    async (
      _event,
      input: IpcRequest['pipeline:revise-book-synopsis'],
    ): Promise<IpcResponse['pipeline:revise-book-synopsis']> => {
      return runSynopsisRevision(input, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:retry-book-synopsis',
    async (
      _event,
      input: IpcRequest['pipeline:retry-book-synopsis'],
    ): Promise<IpcResponse['pipeline:retry-book-synopsis']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      return runSynopsisRevision({
        bookId: input.bookId,
        draftIndex: input.draftIndex,
        baseRevision: synopsisDraftRevision(draft),
      }, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:save-author-synopsis',
    async (
      _event,
      input: IpcRequest['pipeline:save-author-synopsis'],
    ): Promise<IpcResponse['pipeline:save-author-synopsis']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const synopsisStore = new SynopsisStore(current.summary.path)
      if (input.source === 'synopsis') {
        assertSynopsisCandidateSaveProvenance(current.summary, input, synopsisStore)
      }
      const saved = synopsisStore.appendVersion({
        text: input.text,
        expectedVersion: input.expectedVersion,
        source: input.source,
        phase: current.summary.synopsisPhase ?? 'pre-bible',
        ...(input.source === 'synopsis'
          ? {
              draftIndex: input.draftIndex,
              draftRevision: input.draftRevision,
            }
          : {}),
      })

      let candidateCleanupPending = false
      let generation: SynopsisGenerationState | undefined
      if (input.source === 'synopsis') {
        try {
          candidateCleanupPending = bookBibleDraftStore.consumeSynopsisCandidates(
            current.summary.path,
            input.draftIndex,
            {
              draftRevision: input.draftRevision,
              acceptedText: input.text,
            },
          ) === 'retained'
        } catch (error) {
          candidateCleanupPending = true
          console.warn('Saved synopsis candidate cleanup pending:', error)
        }
        generation = { status: 'ready' }
        try {
          bookBibleDraftStore.updateSynopsisGeneration(
            current.summary.path,
            input.draftIndex,
            generation,
          )
        } catch (error) {
          candidateCleanupPending = true
          console.warn('Saved synopsis generation normalization pending:', error)
        }
      }

      bookManager.refreshMetadataFromDisk?.(input.bookId)
      broadcastForHandler(null, 'event:book-changed', null)
      broadcastForHandler(null, 'event:bookshelf-updated', undefined)

      return {
        synopsis: {
          text: saved.text,
          phase: saved.state.phase,
          activeVersion: saved.state.activeVersion,
          versions: saved.state.versions,
          proposals: saved.state.pendingProposals.map((proposal) => ({
            ...proposal,
            stale: proposal.baseVersion !== saved.state.activeVersion,
          })),
        },
        ...(generation ? { generation } : {}),
        ...(candidateCleanupPending ? { candidateCleanupPending: true } : {}),
      }
    },
  )

  handlerIpcMain.handle(
    'pipeline:discard-book-synopsis-candidates',
    async (
      _event,
      input: IpcRequest['pipeline:discard-book-synopsis-candidates'],
    ): Promise<IpcResponse['pipeline:discard-book-synopsis-candidates']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const result = bookBibleDraftStore.discardSynopsisCandidates(
        current.summary.path,
        input.draftIndex,
        { draftRevision: input.draftRevision, guard: input.guard },
      )
      if (result === 'retained') {
        throw new Error('Synopsis candidate stale: the active candidate set changed')
      }
      broadcastForHandler(null, 'event:bookbible-synopsis-status', {
        bookId: input.bookId,
        index: input.draftIndex,
        state: { status: 'pending' },
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:resume-architect',
    async (
      _event,
      input: IpcRequest['pipeline:resume-architect'],
    ): Promise<IpcResponse['pipeline:resume-architect']> => {
      return runResumingArchitectCycle(input.bookId, input.draftIndex, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:discard-generating-draft',
    async (
      _event,
      input: IpcRequest['pipeline:discard-generating-draft'],
    ): Promise<IpcResponse['pipeline:discard-generating-draft']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      if (draft.status !== 'generating') {
        throw new Error(`Refuse to discard non-generating draft ${input.draftIndex}`)
      }
      bookBibleDraftStore.deleteGenerating(current.summary.path, input.draftIndex)
      broadcastForHandler(null, 'event:bookbible-draft-deleted', {
        bookId: input.bookId,
        index: input.draftIndex,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:retry-architect',
    async (
      _event,
      input: IpcRequest['pipeline:retry-architect'],
    ): Promise<IpcResponse['pipeline:retry-architect']> => {
      const current = requireActiveBookForHandler(input.bookId)
      if ((current.summary.foundationVersion ?? 1) === 2) {
        return runStreamingArchitectCycle(
          input.bookId,
          getMostRecentAuditFeedback(current.summary.path),
          {
            requireActiveBook: requireActiveBookForHandler,
            broadcast: broadcastForHandler,
          },
        )
      }
      return runBookBibleCycleWithAbort(
        input.bookId,
        'bookbible-retry',
        true,
        getMostRecentAuditFeedback(current.summary.path),
        {
          requireActiveBook: requireActiveBookForHandler,
          broadcast: broadcastForHandler,
        },
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:save-manual-bookbible-edit',
    async (
      _event,
      input: IpcRequest['pipeline:save-manual-bookbible-edit'],
    ): Promise<IpcResponse['pipeline:save-manual-bookbible-edit']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draftIndex = input.draftIndex ?? input.fromDraftIndex
      if (typeof draftIndex !== 'number') {
        throw new Error('draftIndex is required')
      }
      const draft = bookBibleDraftStore.read(current.summary.path, draftIndex)
      if (!draft) throw new Error(`Draft ${draftIndex} not found`)
      if (draft.status === 'final') {
        throw new Error(
          'Final BookBible canon is read-only; save the synopsis through the independent SynopsisStore',
        )
      }
      const activeRevision = draft.activeRevision ?? 1
      const previousSidecar = bookBibleDraftStore.readWorkingSidecar(
        current.summary.path,
        draftIndex,
      )
      if (
        !input.isAutoSave &&
        Array.from(bookBibleRevisionSessions.values()).some((session) =>
          session.bookRoot === current.summary.path &&
          session.draftIndex === draftIndex &&
          (session.status === 'running' || session.status === 'reviewing'))
      ) {
        throw new Error('BookBible revision in progress: explicit save is locked')
      }

      // Autosave: ungated incomplete form OK; never carry a stale formatReport
      // (buildWorkingSidecar omits report unless the caller passes one).
      // Explicit renderer saveSeq passes through (stale → fail-closed). Missing
      // seq is server-owned: allocate > max(committedSeq, existing.saveSeq).
      if (input.isAutoSave) {
        const baseRevision = input.baseRevision ?? activeRevision
        const saveSeq = resolveManualBookBibleSaveSeq(
          current.summary.path,
          draftIndex,
          draft,
          input.saveSeq,
        )
        const sidecar = withRequestedSynopsisLane(input.synopsisLane, preserveSidecarAcceptanceProvenance(
          previousSidecar,
          buildWorkingSidecar(
            draft,
            baseRevision,
            input.edited,
            input.clientSessionId,
            saveSeq,
          ),
        ))
        bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, sidecar)
        return { draftIndex, revision: baseRevision }
      }

      // Explicit commit: when client proves a base (baseRevision/saveSeq),
      // reject stale proofs — never silently substitute activeRevision or
      // allocate a fresh seq over a provided stale floor. Legacy callers that
      // omit both still resolve against current active (renderer will send
      // known values separately).
      assertExplicitManualSaveNotStale({
        draft,
        previousSidecar,
        baseRevision: input.baseRevision,
        saveSeq: input.saveSeq,
        activeRevision,
      })
      const baseRevision = input.baseRevision ?? activeRevision

      // Explicit commit: gate first, then content-aligned sidecar report.
      const gate = gateWorkshopBookBible(input.edited)
      if (gate.status === 'needs_input' || gate.status === 'invalid') {
        // Keep original edited content + report in sidecar; do not commit;
        // do not stamp baseRevision.
        const saveSeq = resolveManualBookBibleSaveSeq(
          current.summary.path,
          draftIndex,
          draft,
          input.saveSeq,
        )
        const failSidecar = withRequestedSynopsisLane(input.synopsisLane, preserveSidecarAcceptanceProvenance(
          previousSidecar,
          buildWorkingSidecar(
            draft,
            baseRevision,
            input.edited,
            input.clientSessionId,
            saveSeq,
            gate.formatReport,
          ),
        ))
        bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, failSidecar)
        throw new BookBibleFormatGateError(gate.status, gate.formatReport)
      }

      const saveSeq = resolveManualBookBibleSaveSeq(
        current.summary.path,
        draftIndex,
        draft,
        input.saveSeq,
      )
      const sidecar = withRequestedSynopsisLane(input.synopsisLane, preserveSidecarAcceptanceProvenance(
        previousSidecar,
        buildWorkingSidecar(
          draft,
          baseRevision,
          gate.content,
          input.clientSessionId,
          saveSeq,
          gate.formatReport,
        ),
      ))
      bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, sidecar)

      const revision = bookBibleDraftStore.commitSidecar(
        current.summary.path,
        draftIndex,
        input.label?.trim() || '手动修改',
        'manual',
      )
      const synopsisLane = sidecar.synopsisLane
      let retainedSidecarSaveSeq: number | undefined
      if (synopsisLane && synopsisLane.workingText !== synopsisLane.checkpointText) {
        const committedDraft = bookBibleDraftStore.read(current.summary.path, draftIndex)
        if (!committedDraft) throw new Error(`Draft ${draftIndex} not found after commit`)
        const committedContent = findDraftRevision(committedDraft, revision).content
        const rebasedSeq = allocateServerOwnedSaveSeq({
          committedSeq: committedDraft.committedSeq,
          candidate: nextBookBibleRevisionSaveSeq(),
        })
        retainedSidecarSaveSeq = rebasedSeq
        bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, {
          schemaVersion: 2,
          baseRevision: revision,
          content: committedContent,
          dirtyFields: [],
          updatedAt: new Date().toISOString(),
          clientSessionId: sidecar.clientSessionId,
          saveSeq: rebasedSeq,
          synopsisLane,
        })
      }
      // formatReport inherited from sidecar via commitSidecar — no separate stamp.
      broadcastForHandler(null, 'event:bookbible-draft-created', {
        bookId: input.bookId,
        index: draftIndex,
      })
      return {
        draftIndex,
        revision,
        ...(retainedSidecarSaveSeq !== undefined ? { retainedSidecarSaveSeq } : {}),
      }
    },
  )

  handlerIpcMain.handle(
    'pipeline:list-bible-revisions',
    async (
      _event,
      input: IpcRequest['pipeline:list-bible-revisions'],
    ): Promise<IpcResponse['pipeline:list-bible-revisions']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const { draft } = requireFinalBibleDraft(current)
      return [...(draft.revisions ?? [])]
        .sort((a, b) => a.version - b.version)
        .map(toBibleSnapshotRef)
    },
  )

  handlerIpcMain.handle(
    'pipeline:restore-bible-revision',
    async (
      _event,
      input: IpcRequest['pipeline:restore-bible-revision'],
    ): Promise<IpcResponse['pipeline:restore-bible-revision']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const { draftIndex, draft } = requireFinalBibleDraft(current)
      const target = findDraftRevision(draft, input.revision)
      const activeRevision = draft.activeRevision ?? 1
      const active = findDraftRevision(draft, activeRevision)

      const safetyPrevious = bookBibleDraftStore.readWorkingSidecar(current.summary.path, draftIndex)
      const safetySaveSeq = allocateServerOwnedSaveSeq({
        committedSeq: draft.committedSeq,
        existingSaveSeq: safetyPrevious?.saveSeq,
        candidate: nextBookBibleRevisionSaveSeq(),
      })
      const safetySidecar = buildWorkingSidecar(
        draft,
        activeRevision,
        active.content,
        undefined,
        safetySaveSeq,
      )
      bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, safetySidecar)
      const safetyRevision = bookBibleDraftStore.commitSidecar(
        current.summary.path,
        draftIndex,
        '回退前自动存档',
        'user-live-edit',
      )

      const safetyDraft = bookBibleDraftStore.read(current.summary.path, draftIndex)
      if (!safetyDraft) throw new Error(`Draft ${draftIndex} not found`)
      const restorePrevious = bookBibleDraftStore.readWorkingSidecar(current.summary.path, draftIndex)
      const restoreSaveSeq = allocateServerOwnedSaveSeq({
        committedSeq: safetyDraft.committedSeq,
        existingSaveSeq: restorePrevious?.saveSeq,
        candidate: nextBookBibleRevisionSaveSeq(),
      })
      const restoreSidecar = buildWorkingSidecar(
        safetyDraft,
        safetyRevision,
        target.content,
        undefined,
        restoreSaveSeq,
      )
      bookBibleDraftStore.writeWorkingSidecar(current.summary.path, draftIndex, restoreSidecar)
      const revision = bookBibleDraftStore.commitSidecar(
        current.summary.path,
        draftIndex,
        `回退到 v${input.revision}`,
        'user-live-edit',
      )
      current.pipeline.applyLiveBibleEdit(
        toRuntimeBookBibleProjection(target.content),
        'user',
        isFoundationV2Content(target.content) ? 2 : 1,
      )
      broadcastForHandler(null, 'event:bookbible-live-edited', {
        bookId: input.bookId,
        revision,
      })
      return { revision }
    },
  )

  handlerIpcMain.handle(
    'pipeline:reaudit-draft',
    async (
      _event,
      input: IpcRequest['pipeline:reaudit-draft'],
    ): Promise<IpcResponse['pipeline:reaudit-draft']> => {
      return runWithActiveRun(
        input.bookId,
        'bookbible-reaudit',
        input.draftIndex,
        async (runId, signal) => {
          const current = requireActiveBookForHandler(input.bookId)
          const draft = bookBibleDraftStore.read(
            current.summary.path,
            input.draftIndex,
          )
          if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
          const revision = input.revision ?? draft.activeRevision ?? 1
          const targetRevision = findDraftRevision(draft, revision)
          // foundation mode: always fresh FoundationReviewer on this revision
          // (补全并审核 over unaudited needs_input base). Default auto keeps
          // revision-relevance when baseRevision is present.
          const useRelevancePath =
            input.mode !== 'foundation' && targetRevision.baseRevision !== undefined
          if (useRelevancePath) {
            await reAuditBookBibleRevision({
              bookId: input.bookId,
              bookRoot: current.summary.path,
              pipeline: current.pipeline,
              draftIndex: input.draftIndex,
              revision,
              runId,
              signal,
              requireActiveBook: requireActiveBookForHandler,
              broadcast: broadcastForHandler,
              skipHarness: true,
            })
            return
          }

          const gated = applyWorkshopFormatGateToRevision(
            current.summary.path,
            input.draftIndex,
            revision,
            targetRevision.content,
          )

          const auditReport = await invokeFoundationReviewer(
            current.pipeline,
            toReviewerArchitectOutput(gated, draft.rawResponse),
            signal,
          )
          bookBibleDraftStore.updateRevisionAuditReport(
            current.summary.path,
            input.draftIndex,
            revision,
            auditReport,
          )
          broadcastForHandler(null, 'event:bookbible-draft-audited', {
            bookId: input.bookId,
            index: input.draftIndex,
            passed: auditReport.passed,
            totalScore: auditReport.totalScore,
          })
          triggerMarkerAfterAudit(
            input.bookId,
            current.summary.path,
            input.draftIndex,
            revision,
            {
              requireActiveBook: requireActiveBookForHandler,
              broadcast: broadcastForHandler,
            },
          )
        },
        {
          requireActiveBook: requireActiveBookForHandler,
          broadcast: broadcastForHandler,
        },
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:request-revision-reaudit',
    async (
      _event,
      input: IpcRequest['pipeline:request-revision-reaudit'],
    ): Promise<IpcResponse['pipeline:request-revision-reaudit']> => {
      const draftIndex = input.draftIndex ?? input.childDraftIndex
      return runWithActiveRun(
        input.bookId,
        'bookbible-reaudit',
        draftIndex,
        async (runId, signal) => {
          const current = requireActiveBookForHandler(input.bookId)
          if (input.draftIndex !== undefined && input.revision !== undefined) {
            await reAuditBookBibleRevision({
              bookId: input.bookId,
              bookRoot: current.summary.path,
              pipeline: current.pipeline,
              draftIndex: input.draftIndex,
              revision: input.revision,
              runId,
              signal,
              requireActiveBook: requireActiveBookForHandler,
              broadcast: broadcastForHandler,
            })
            return
          }
          if (input.childDraftIndex === undefined) {
            throw new Error('draftIndex and revision are required')
          }

          const child = bookBibleDraftStore.read(
            current.summary.path,
            input.childDraftIndex,
          )
          if (!child || child.parentIndex === undefined) {
            throw new Error('Not a manual-edit child draft')
          }
          const parent = bookBibleDraftStore.read(
            current.summary.path,
            child.parentIndex,
          )
          if (!parent) throw new Error('Parent draft not found')
          if (parent.auditReport === null) {
            throw new Error(
              'Parent draft is unaudited; cannot evaluate revision relevance',
            )
          }

          const gatedChild = applyWorkshopFormatGateToRevision(
            current.summary.path,
            input.childDraftIndex,
            child.activeRevision ?? 1,
            child.architectOutput,
          )

          const diffStats = computeDiffStats(
            parent.architectOutput,
            gatedChild,
          )
          const harness = checkHarness(diffStats)
          if (!harness.passed) {
            throw new HarnessViolationError(harness.reason ?? 'harness failed')
          }

          const reviewerSettled = Promise.allSettled([
            invokeFoundationReviewer(
              current.pipeline,
              toReviewerArchitectOutput(gatedChild, child.rawResponse),
              signal,
            ),
            invokeRevisionRelevanceReviewer(
              current.pipeline,
              {
                parent: {
                  dimensions: parent.auditReport.dimensions,
                  overallFeedback: parent.auditReport.overallFeedback,
                },
                diffStats,
                child: gatedChild,
              },
              signal,
            ),
          ])
          const abortRace = new Promise<never>((_, reject) => {
            const rejectAbort = (): void => reject(new PipelineAbortError())
            if (signal.aborted) {
              rejectAbort()
              return
            }
            signal.addEventListener('abort', rejectAbort, { once: true })
          })
          const [mainSettled, relevanceSettled] = await Promise.race([
            reviewerSettled,
            abortRace,
          ])

          if (abortedRunIds.has(runId)) return

          if (mainSettled.status === 'rejected') throw mainSettled.reason
          const mainResult = mainSettled.value

          const relevance = relevanceSettled.status === 'fulfilled'
            ? {
                passed: relevanceSettled.value.passed,
                rationale: relevanceSettled.value.rationale,
                diffStats,
              }
            : {
                passed: false,
                rationale: '审核失败，未生成针对性评估',
                diffStats,
              }

          const merged: BookBibleReviewResult = {
            ...mainResult,
            revisionRelevance: relevance,
          }
          bookBibleDraftStore.update(
            current.summary.path,
            input.childDraftIndex,
            {
              auditReport: merged,
              status: 'audited',
            },
          )
          broadcastForHandler(null, 'event:bookbible-draft-audited', {
            bookId: input.bookId,
            index: input.childDraftIndex,
            passed: merged.passed,
            totalScore: merged.totalScore,
            revisionRelevancePassed: relevance.passed,
          })
          triggerMarkerAfterAudit(
            input.bookId,
            current.summary.path,
            input.childDraftIndex,
            child.activeRevision ?? 1,
            {
              requireActiveBook: requireActiveBookForHandler,
              broadcast: broadcastForHandler,
            },
          )
        },
        {
          requireActiveBook: requireActiveBookForHandler,
          broadcast: broadcastForHandler,
        },
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:rename-bookbible-revision',
    async (
      _event,
      input: IpcRequest['pipeline:rename-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:rename-bookbible-revision']> => {
      const current = requireActiveBookForHandler(input.bookId)
      bookBibleDraftStore.renameRevision(
        current.summary.path,
        input.draftIndex,
        input.revision,
        input.label,
      )
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      broadcastForHandler(null, 'event:bookbible-revisions-changed', {
        bookId: input.bookId,
        index: input.draftIndex,
        activeRevision: draft?.activeRevision ?? input.revision,
      })
      return { ok: true }
    },
  )

  handlerIpcMain.handle(
    'pipeline:approve-bookbible-secret',
    async (
      _event,
      input: IpcRequest['pipeline:approve-bookbible-secret'],
    ): Promise<IpcResponse['pipeline:approve-bookbible-secret']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(
        current.summary.path,
        input.draftIndex,
      )
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      const revision = input.revision ?? draft.activeRevision ?? 1
      const targetRevision = findDraftRevision(draft, revision)
      // 作者确认是元数据 sign-off：就地 patch 当前 revision 内容，
      // 不 fork 新版本、不进编辑态。
      const parsed = parseFoundationContent(targetRevision.content)
      if (!isFoundationV2Content(parsed)) {
        throw new Error('Secret approval requires Foundation V2 content')
      }
      const entry = parsed.codex_entries.find((e) => e.id === input.entryId)
      if (!entry || entry.kind !== 'secret') {
        throw new Error(`Secret entry not found: ${input.entryId}`)
      }
      if (
        input.approved
        && (entry.data.revealSchedule?.trim() ?? '').length === 0
      ) {
        // 与 writing-contracts 的 authorApproved 约束同源：UI 之外的双保险
        throw new Error('secret_not_approvable: revealSchedule is empty')
      }
      const nextEntries = parsed.codex_entries.map((e) =>
        e.id === input.entryId && e.kind === 'secret'
          ? { ...e, data: { ...e.data, authorApproved: input.approved } }
          : e,
      )
      const nextContent = replaceArchitectCodexEntries(
        targetRevision.content,
        nextEntries,
      )
      bookBibleDraftStore.patchRevision(
        current.summary.path,
        input.draftIndex,
        revision,
        { content: nextContent },
      )
      broadcastForHandler(null, 'event:bookbible-revisions-changed', {
        bookId: input.bookId,
        index: input.draftIndex,
        activeRevision: draft.activeRevision ?? revision,
      })
      return { ok: true }
    },
  )

  handlerIpcMain.handle(
    'pipeline:purge-bookbible-revision',
    async (
      _event,
      input: IpcRequest['pipeline:purge-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:purge-bookbible-revision']> => {
      const current = requireActiveBookForHandler(input.bookId)
      // Every guard (last revision, final revision, stranded sidecar) lives in
      // the store so the rules hold for any caller, not just this handler.
      bookBibleDraftStore.purgeRevision(
        current.summary.path,
        input.draftIndex,
        input.revision,
      )
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      const activeRevision = draft?.activeRevision ?? 1
      broadcastForHandler(null, 'event:bookbible-revisions-changed', {
        bookId: input.bookId,
        index: input.draftIndex,
        activeRevision,
      })
      return { ok: true, activeRevision }
    },
  )

  handlerIpcMain.handle(
    'pipeline:set-bookbible-final',
    async (
      _event,
      input: IpcRequest['pipeline:set-bookbible-final'],
    ): Promise<IpcResponse['pipeline:set-bookbible-final']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(
        current.summary.path,
        input.draftIndex,
      )
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      const revision = input.revision ?? draft.activeRevision ?? 1

      // Non-mutating finalizability precheck BEFORE any runtime apply.
      // markRevisionFinal also enforces these, but must not run after apply.
      if (hasActiveBookBibleRevisionSessionForDraft(
        { draftIndex: input.draftIndex },
        {
          bookRoot: current.summary.path,
          revisionSessions: bookBibleRevisionSessions,
        },
      )) {
        throw new Error('Cannot finalize while an AI revision is running or awaiting review')
      }
      if (bookBibleDraftStore.readWorkingSidecar(current.summary.path, input.draftIndex)) {
        throw new Error('Cannot finalize while working sidecar exists')
      }
      const targetRevision = findDraftRevision(draft, revision)
      const revisionContent = targetRevision.content

      // Format gate before any final/runtime mutation. Force/long-press may
      // skip audit upstream, but cannot bypass this validation.
      const gate = gateWorkshopBookBible(revisionContent)
      if (gate.status === 'needs_input' || gate.status === 'invalid') {
        bookBibleDraftStore.updateRevisionFormatReport(
          current.summary.path,
          input.draftIndex,
          revision,
          gate.formatReport,
        )
        throw new BookBibleFormatGateError(gate.status, gate.formatReport)
      }
      const chapter = current.pipeline.chapter()
      let baseBibleRevision: number | undefined
      if (chapter >= 1) {
        const { draft: finalDraft } = requireFinalBibleDraftByRoot(current.summary.path)
        baseBibleRevision = finalDraft.activeRevision ?? finalDraft.finalRevision ?? 1
        if (gate.status === 'repaired') {
          bookBibleDraftStore.patchRevision(
            current.summary.path,
            input.draftIndex,
            revision,
            { content: gate.content, formatReport: gate.formatReport },
          )
        } else {
          bookBibleDraftStore.updateRevisionFormatReport(
            current.summary.path,
            input.draftIndex,
            revision,
            gate.formatReport,
          )
        }
      }

      const result = finalizeArchitectDraftForHandler(
        {
          bookId: input.bookId,
          bookRoot: current.summary.path,
          draftIndex: input.draftIndex,
          revision,
          revisionCreatedAt: targetRevision.createdAt,
          revisionSource: targetRevision.source,
          chapter,
          ...(current.summary.foundationVersion !== undefined
            ? { expectedFoundationVersion: current.summary.foundationVersion }
            : {}),
          content: gate.content,
          formatReport: gate.formatReport,
          runtimeProjection: toRuntimeBookBibleProjection(gate.content),
          ...(baseBibleRevision !== undefined ? { baseBibleRevision } : {}),
          expectedSynopsisVersion: input.expectedSynopsisVersion,
        },
        {
          pipeline: current.pipeline,
          codexStore: current.codexStore,
          codexProposalStore: current.codexProposalStore,
          editProposalStore: current.editProposalStore,
          draftStore: bookBibleDraftStore,
          // Chapter 0 only — retained coordinator/manifest (not BookView).
          ...(chapter === 0
            ? {
                transaction:
                  bookManager.architectFinalizationTransaction(input.bookId),
              }
            : {}),
        },
      )

      if (result.mode === 'applied') {
        current.summary.hasBookBible = true
        if (result.changedIds.length > 0) {
          broadcastForHandler(null, 'event:codex-changed', {
            bookId: input.bookId,
            changedIds: result.changedIds,
            reason: 'batch',
          })
        }
        broadcastForHandler(null, 'event:bookbible-final-set', {
          bookId: input.bookId,
          index: input.draftIndex,
        })
      } else {
        for (const proposalId of result.bibleProposalIds) {
          const proposal = current.editProposalStore.read(proposalId)
          if (!proposal) continue
          broadcastForHandler(null, 'event:edit-proposal-updated', {
            bookId: input.bookId,
            proposalId,
            proposal,
            reason: 'create',
          })
        }
        if (result.codexProposalId) {
          const proposal = current.codexProposalStore.read(result.codexProposalId)
          if (proposal) {
            const changedIds = proposal.intents.flatMap((intent) => {
              if (intent.action === 'create') {
                return intent.entry.id ? [intent.entry.id] : []
              }
              return [intent.id]
            })
            broadcastForHandler(null, 'event:codex-changed', {
              bookId: input.bookId,
              changedIds: [...new Set(changedIds)],
              reason: 'proposal-pending',
            })
          }
        }
      }
      if (
        result.mode === 'applied'
        || (result.mode === 'proposed' && result.synopsisProposalId !== undefined)
      ) {
        bookManager.refreshMetadataFromDisk?.(input.bookId)
        broadcastForHandler(null, 'event:bookshelf-updated', undefined)
      }
      return result
    },
  )

  handlerIpcMain.handle(
    'pipeline:list-bookbible-drafts',
    async (
      _event,
      input: IpcRequest['pipeline:list-bookbible-drafts'],
    ): Promise<IpcResponse['pipeline:list-bookbible-drafts']> => {
      const current = requireActiveBookForHandler(input.bookId)
      return bookBibleDraftStore.list(current.summary.path)
    },
  )

  handlerIpcMain.handle(
    'pipeline:read-bookbible-draft',
    async (
      _event,
      input: IpcRequest['pipeline:read-bookbible-draft'],
    ): Promise<IpcResponse['pipeline:read-bookbible-draft']> => {
      const current = requireActiveBookForHandler(input.bookId)
      let draft = bookBibleDraftStore.read(
        current.summary.path,
        input.draftIndex,
      )
      if (!draft) return null
      draft = reconcilePersistedSynopsisCandidates(
        current.summary,
        input.draftIndex,
        draft,
      )
      if (draft.parentIndex !== undefined) {
        const parent = bookBibleDraftStore.read(
          current.summary.path,
          draft.parentIndex,
        )
        if (parent) {
          const diffStats = computeDiffStats(
            parent.architectOutput,
            draft.architectOutput,
          )
          return { ...draft, diffAgainstParent: diffStats }
        }
      }
      return draft
    },
  )

  handlerIpcMain.handle(
    'pipeline:read-working-sidecar',
    async (
      _event,
      input: IpcRequest['pipeline:read-working-sidecar'],
    ): Promise<IpcResponse['pipeline:read-working-sidecar']> => {
      const current = requireActiveBookForHandler(input.bookId)
      return bookBibleDraftStore.readWorkingSidecar(
        current.summary.path,
        input.draftIndex,
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:discard-working-sidecar',
    async (
      _event,
      input: IpcRequest['pipeline:discard-working-sidecar'],
    ): Promise<IpcResponse['pipeline:discard-working-sidecar']> => {
      const current = requireActiveBookForHandler(input.bookId)
      discardWorkingSidecarRollingBackAcceptances(
        current.summary.path,
        input.draftIndex,
      )
    },
  )

  handlerIpcMain.handle(
    'pipeline:set-bookbible-marker-issue-state',
    async (
      _event,
      input: IpcRequest['pipeline:set-bookbible-marker-issue-state'],
    ): Promise<IpcResponse['pipeline:set-bookbible-marker-issue-state']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)

      const revision = findDraftRevision(draft, input.revision)
      if (!revision.markerResult?.issues.some((issue) => issue.id === input.issueId)) {
        throw new Error(
          `Marker issue ${input.issueId} not found in revision ${input.revision}`,
        )
      }
      if (input.state !== 'open' && input.state !== 'dismissed') {
        throw new Error(`Invalid user-managed marker issue state: ${String(input.state)}`)
      }

      const revisionStates = draft.revisionStates ?? {}
      const markerIssueStates = revisionStates[input.revision]?.markerIssueStates ?? {}
      if (markerIssueStates[input.issueId] === 'accepted') {
        throw new Error(`Accepted marker issue ${input.issueId} is immutable`)
      }
      bookBibleDraftStore.update(current.summary.path, input.draftIndex, {
        revisionStates: {
          ...revisionStates,
          [input.revision]: {
            markerIssueStates: {
              ...markerIssueStates,
              [input.issueId]: input.state,
            },
          },
        },
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:run-bookbible-marker',
    async (
      _event,
      input: IpcRequest['pipeline:run-bookbible-marker'],
    ): Promise<IpcResponse['pipeline:run-bookbible-marker']> => {
      return handleRunBookBibleMarker(input, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
    },
  )

  handlerIpcMain.handle(
    'pipeline:start-bookbible-revision-stream',
    async (
      _event,
      input: IpcRequest['pipeline:start-bookbible-revision-stream'],
    ): Promise<IpcResponse['pipeline:start-bookbible-revision-stream']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      if (draft.status === 'final') {
        throw new Error(
          'Final BookBible canon is read-only; revise the synopsis through the independent SynopsisStore',
        )
      }
      const activeRevision = draft.activeRevision ?? 1
      if (input.baseRevision !== activeRevision) {
        throw new Error(
          `Revision conflict: inactive revision is read-only (requested ${input.baseRevision}, active ${activeRevision})`,
        )
      }
      const idleDeps = buildBookBibleRevisionStreamDeps(current, broadcastForHandler)
      const activeRevisionRecord = draft.revisions?.find(
        (revision) => revision.version === input.baseRevision,
      )
      if (!activeRevisionRecord) {
        throw new Error(`Revision ${input.baseRevision} not found`)
      }
      const sectionSession = findActiveBookBibleRevisionSession(
        { draftIndex: input.draftIndex, section: input.section },
        idleDeps,
      )
      if (
        sectionSession &&
        (
          sectionSession.baseRevision !== input.baseRevision ||
          !isBookBibleRevisionSessionCurrent(sectionSession, activeRevisionRecord)
        )
      ) {
        const staleRun = bookBibleRevisionRuns.get(sectionSession.sessionId)
        stopBookBibleRevisionStream(
          { bookId: input.bookId, sessionId: sectionSession.sessionId },
          idleDeps,
        )
        if (staleRun) await staleRun.catch(() => undefined)
      }
      const existing = findActiveBookBibleRevisionSession(input, idleDeps)
      if (existing && isBookBibleRevisionSessionCurrent(existing, activeRevisionRecord)) {
        // Reuse path: return full snapshot so a fresh renderer reconstructs
        // phase/candidate without depending on event rebroadcast.
        return snapshotBookBibleRevisionSession(existing)
      }
      if (bookManager.isRunInFlight()) {
        throw new Error('pipeline: run in flight')
      }
      const responseHolder: {
        current: IpcResponse['pipeline:start-bookbible-revision-stream'] | null
      } = { current: null }
      const run = runWithActiveRun(input.bookId, 'bookbible-revise', input.draftIndex, async (_runId, signal) => {
        const started = startBookBibleRevisionStream(
          input,
          buildBookBibleRevisionStreamDeps(current, broadcastForHandler, signal),
        )
        responseHolder.current = {
          sessionId: started.sessionId,
          baselineRevision: started.baselineRevision,
          issueId: started.issueId,
          status: started.status,
          candidate: started.candidate,
          changes: started.changes,
          lastOpIndex: started.lastOpIndex,
          ...(started.reason ? { reason: started.reason } : {}),
        }
        await started.done
      }, {
        requireActiveBook: requireActiveBookForHandler,
        broadcast: broadcastForHandler,
      })
      run.catch((error) => {
        console.warn('[bookbible-revision] stream failed:', error)
      })
      const response = responseHolder.current
      if (!response) throw new Error('bookbible revision session failed to start')
      const sessionId = response.sessionId
      bookBibleRevisionRuns.set(sessionId, run)
      void run.finally(() => {
        if (bookBibleRevisionRuns.get(sessionId) === run) {
          bookBibleRevisionRuns.delete(sessionId)
        }
      }).catch(() => undefined)
      return response
    },
  )

  handlerIpcMain.handle(
    'pipeline:start-bookbible-batch-revision',
    async (
      _event,
      _input: IpcRequest['pipeline:start-bookbible-batch-revision'],
    ): Promise<IpcResponse['pipeline:start-bookbible-batch-revision']> => {
      throw new Error('批量修改将在原生 Reviser 批处理适配后恢复')
    },
  )

  handlerIpcMain.handle(
    'pipeline:stop-bookbible-revision-stream',
    async (
      _event,
      input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
    ): Promise<IpcResponse['pipeline:stop-bookbible-revision-stream']> => {
      const current = requireActiveBookForHandler(input.bookId)
      const run = input.sessionId
        ? bookBibleRevisionRuns.get(input.sessionId)
        : undefined
      stopBookBibleRevisionStream(input, {
        bookRoot: current.summary.path,
        revisionSessions: bookBibleRevisionSessions,
        activeBatches: activeBookBibleRevisionBatches,
      })
      if (run) await run.catch(() => undefined)
    },
  )

  handlerIpcMain.handle(
    'pipeline:accept-bookbible-revision',
    async (
      _event,
      input: IpcRequest['pipeline:accept-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:accept-bookbible-revision']> => {
      const current = requireActiveBookForHandler(input.bookId)
      return acceptBookBibleRevisionForIpc(
        input,
        buildBookBibleRevisionStreamDeps(current, broadcastForHandler),
      )
    },
  )
}

type BookBibleActiveRunKind = Extract<
  ActiveRunKind,
  'bookbible-bootstrap' | 'bookbible-retry' | 'bookbible-reaudit' | 'bookbible-revise'
>

interface BookBibleRunOptions {
  readonly requireActiveBook?: (bookId: string) => CurrentBook
  readonly broadcast?: typeof broadcast
}

function buildBookBibleRevisionStreamDeps(
  current: CurrentBook,
  broadcaster: typeof broadcast,
  parentSignal?: AbortSignal,
): BookBibleRevisionStreamDeps {
  return {
    bookRoot: current.summary.path,
    runtime: PipelineHost.get().buildAgentRuntime(),
    bus: current.pipeline.eventBus,
    ...(parentSignal ? { parentSignal } : {}),
    resolveRoute: () => current.pipeline.router.resolve({ agent: 'reviser' }),
    broadcast: (channel, payload) => {
      broadcaster(null, channel, payload)
    },
    genId: () => randomUUID(),
    nextSaveSeq: nextBookBibleRevisionSaveSeq,
    revisionSessions: bookBibleRevisionSessions,
    activeBatches: activeBookBibleRevisionBatches,
  }
}

function nextBookBibleRevisionSaveSeq(): number {
  bookBibleRevisionSaveSeq += 1
  return bookBibleRevisionSaveSeq
}

/** Explicit renderer seq passes through; missing → server-owned > floor. */
function resolveManualBookBibleSaveSeq(
  bookRoot: string,
  draftIndex: number,
  draft: Pick<BookBibleDraft, 'committedSeq'>,
  explicit: number | undefined,
): number {
  if (typeof explicit === 'number') return explicit
  const previous = bookBibleDraftStore.readWorkingSidecar(bookRoot, draftIndex)
  return allocateServerOwnedSaveSeq({
    committedSeq: draft.committedSeq,
    existingSaveSeq: previous?.saveSeq,
    candidate: nextBookBibleRevisionSaveSeq(),
  })
}

/**
 * Explicit commit only: when the client supplies baseRevision/saveSeq that prove
 * an older base, reject. Do not rewrite base to activeRevision or replace a
 * provided stale saveSeq with a fresh allocation. Omitted fields stay legacy-safe.
 */
function assertExplicitManualSaveNotStale(input: {
  readonly draft: Pick<BookBibleDraft, 'committedSeq'>
  readonly previousSidecar: WorkingSidecar | null
  readonly baseRevision: number | undefined
  readonly saveSeq: number | undefined
  readonly activeRevision: number
}): void {
  if (
    typeof input.baseRevision === 'number'
    && input.baseRevision !== input.activeRevision
  ) {
    throw new Error(
      `Stale explicit save: baseRevision ${input.baseRevision} is not activeRevision ${input.activeRevision}`,
    )
  }
  if (typeof input.saveSeq !== 'number') return
  const floor = Math.max(
    input.draft.committedSeq ?? 0,
    input.previousSidecar?.saveSeq ?? 0,
  )
  if (input.saveSeq <= floor) {
    throw new Error(
      `Stale explicit save: saveSeq ${input.saveSeq} must exceed ${floor}`,
    )
  }
}

/** Carry AI-accept provenance across manual/autosave sidecar rewrites. */
function withRequestedSynopsisLane(
  requested: WorkingSidecar['synopsisLane'],
  sidecar: WorkingSidecar,
): WorkingSidecar {
  return requested ? { ...sidecar, synopsisLane: requested } : sidecar
}

function resolveStagedDisplayChapterTag(staged: StagedOutline): string | undefined {
  return resolveDisplayChapterTag({
    chapterNumber: staged.chapter,
    isGoldenOpening: staged.isGoldenOpening,
    ...(staged.chapterTag === undefined ? {} : { storedLegacyTag: staged.chapterTag }),
  })
}

function stagedPlanTranscriptText(staged: StagedOutline): string {
  const displayChapterTag = resolveStagedDisplayChapterTag(staged)
  return [
    '---',
    `chapter: ${staged.chapter}`,
    `goal: ${JSON.stringify(staged.goal)}`,
    `isGoldenOpening: ${staged.isGoldenOpening}`,
    ...(displayChapterTag ? [`chapterTag: ${displayChapterTag}`] : []),
    `threadRefs: ${JSON.stringify(staged.threadRefs)}`,
    '---',
    '',
    staged.memo,
  ].join('\n')
}

function preserveSidecarAcceptanceProvenance(
  previous: WorkingSidecar | null,
  next: WorkingSidecar,
): WorkingSidecar {
  const prior = previous?.acceptedIssueIds ?? []
  const own = next.acceptedIssueIds ?? []
  const synopsisLane = next.synopsisLane ?? previous?.synopsisLane
  if (prior.length === 0 && own.length === 0) {
    return synopsisLane ? { ...next, synopsisLane } : next
  }
  return {
    ...next,
    ...(synopsisLane ? { synopsisLane } : {}),
    acceptedIssueIds: Array.from(new Set([...prior, ...own])),
  }
}

/**
 * Drop working sidecar and reopen only issues accepted into that sidecar's
 * provenance (acceptedIssueIds). Unrelated accepted states stay put.
 */
function discardWorkingSidecarRollingBackAcceptances(
  bookRoot: string,
  draftIndex: number,
): void {
  const sidecar = bookBibleDraftStore.readWorkingSidecar(bookRoot, draftIndex)
  if (!sidecar) return
  const acceptedIds = sidecar.acceptedIssueIds ?? []
  if (acceptedIds.length === 0) {
    bookBibleDraftStore.deleteWorkingSidecar(bookRoot, draftIndex)
    return
  }

  const draft = bookBibleDraftStore.read(bookRoot, draftIndex)
  if (!draft) {
    throw new Error(`Draft ${draftIndex} not found while rolling back accepted issues`)
  }
  const base = sidecar.baseRevision
  const revisionState = draft.revisionStates?.[base]
  const states = { ...(revisionState?.markerIssueStates ?? {}) }
  let changed = false
  for (const issueId of acceptedIds) {
    if (states[issueId] === 'accepted') {
      states[issueId] = 'open'
      changed = true
    }
  }
  if (changed) {
    bookBibleDraftStore.update(bookRoot, draftIndex, {
      revisionStates: {
        ...(draft.revisionStates ?? {}),
        [base]: {
          markerIssueStates: states,
        },
      },
    })
  }
  // Keep the sidecar (including acceptedIssueIds provenance) until the draft
  // rollback has durably succeeded. A failed update can then be retried.
  bookBibleDraftStore.deleteWorkingSidecar(bookRoot, draftIndex)
}

function requireFinalBibleDraft(current: CurrentBook): { draftIndex: number; draft: BookBibleDraft } {
  return requireFinalBibleDraftByRoot(current.summary.path)
}

async function reAuditBookBibleRevision(input: {
  readonly bookId: string
  readonly bookRoot: string
  readonly pipeline: Pipeline
  readonly draftIndex: number
  readonly revision: number
  readonly runId: string
  readonly signal: AbortSignal
  readonly requireActiveBook: (bookId: string) => CurrentBook
  readonly broadcast: typeof broadcast
  readonly skipHarness?: boolean
}): Promise<void> {
  const draft = bookBibleDraftStore.read(input.bookRoot, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  const child = findDraftRevision(draft, input.revision)
  const baseRevision = child.baseRevision
  if (baseRevision === undefined) {
    throw new Error('Revision has no baseRevision')
  }
  const parent = findDraftRevision(draft, baseRevision)
  if (!parent.auditReport) {
    throw new Error('Base revision is unaudited; cannot evaluate revision relevance')
  }

  const gatedChild = applyWorkshopFormatGateToRevision(
    input.bookRoot,
    input.draftIndex,
    input.revision,
    child.content,
  )

  const diffStats = computeDiffStats(parent.content, gatedChild)
  if (!input.skipHarness) {
    const harness = checkHarness(diffStats)
    if (!harness.passed) {
      throw new HarnessViolationError(harness.reason ?? 'harness failed')
    }
  }

  const reviewerSettled = Promise.allSettled([
    invokeFoundationReviewer(
      input.pipeline,
      toReviewerArchitectOutput(gatedChild, draft.rawResponse),
      input.signal,
    ),
    invokeRevisionRelevanceReviewer(
      input.pipeline,
      {
        parent: {
          dimensions: parent.auditReport.dimensions,
          overallFeedback: parent.auditReport.overallFeedback,
        },
        diffStats,
        child: gatedChild,
      },
      input.signal,
    ),
  ])
  const abortRace = new Promise<never>((_, reject) => {
    const rejectAbort = (): void => reject(new PipelineAbortError())
    if (input.signal.aborted) {
      rejectAbort()
      return
    }
    input.signal.addEventListener('abort', rejectAbort, { once: true })
  })
  const [mainSettled, relevanceSettled] = await Promise.race([
    reviewerSettled,
    abortRace,
  ])

  if (abortedRunIds.has(input.runId)) return

  if (mainSettled.status === 'rejected') throw mainSettled.reason
  const mainResult = mainSettled.value

  const relevance = relevanceSettled.status === 'fulfilled'
    ? {
        passed: relevanceSettled.value.passed,
        rationale: relevanceSettled.value.rationale,
        diffStats,
      }
    : {
        passed: false,
        rationale: '审核失败，未生成针对性评估',
        diffStats,
      }

  const merged: BookBibleReviewResult = {
    ...mainResult,
    revisionRelevance: relevance,
  }
  bookBibleDraftStore.updateRevisionAuditReport(
    input.bookRoot,
    input.draftIndex,
    input.revision,
    merged,
  )
  input.broadcast(null, 'event:bookbible-draft-audited', {
    bookId: input.bookId,
    index: input.draftIndex,
    passed: merged.passed,
    totalScore: merged.totalScore,
    revisionRelevancePassed: relevance.passed,
  })
  triggerMarkerAfterAudit(
    input.bookId,
    input.bookRoot,
    input.draftIndex,
    input.revision,
    {
      requireActiveBook: input.requireActiveBook,
      broadcast: input.broadcast,
    },
  )
}

function triggerMarkerAfterAudit(
  bookId: string,
  bookRoot: string,
  draftIndex: number,
  revision?: number,
  options: BookBibleRunOptions = {},
): void {
  const draft = bookBibleDraftStore.read(bookRoot, draftIndex)
  const targetRevision = revision ?? draft?.activeRevision ?? 1
  triggerBookBibleMarker(
    { bookId, draftIndex, revision: targetRevision },
    {
      requireActiveBook: options.requireActiveBook ?? requireActiveBook,
      broadcast: options.broadcast ?? broadcast,
    },
  )
}

async function runWithActiveRun<T>(
  bookId: string,
  kind: BookBibleActiveRunKind,
  draftIndex: number | undefined,
  body: (runId: string, signal: AbortSignal) => Promise<T>,
  options: BookBibleRunOptions = {},
): Promise<T> {
  if (bookManager.isRunInFlight()) {
    throw new Error('pipeline: run in flight')
  }

  const requireCurrent = options.requireActiveBook ?? requireActiveBook
  const current = requireCurrent(bookId)
  const runId = randomUUID()
  const controller = new AbortController()
  const startedAt = Date.now()
  activeRun = {
    runId,
    bookId: current.summary.bookId,
    kind,
    startedAt,
    lastOutputAt: startedAt,
    controller,
    ...(draftIndex !== undefined ? { draftIndex } : {}),
  }
  abortedRunIds.delete(runId)
  bookManager.markRunInFlight(true)
  liveRuns.upsert({
    type: 'bookbible',
    id: runId,
    bookId: current.summary.bookId,
    kind,
    status: 'running',
    startedAt,
  })
  liveRuns.bindPipeline(runId, current.pipeline, current.summary.bookId)

  const win = BrowserWindow.getFocusedWindow()
    ?? BrowserWindow.getAllWindows()[0]
    ?? null
  const broadcaster = options.broadcast ?? broadcast
  let streamSeq = 0
  // BookBible has no RunRecorder archive — still emit live pipeline-stream
  // for the Architect quiet timer / header control.
  current.pipeline.setActiveRunId(runId)
  current.pipeline.setStreamSink((delta) => {
    if (delta.delta.length === 0) return
    if (activeRun?.runId !== runId) return
    activeRun.lastOutputAt = Date.now()
    streamSeq += 1
    try {
      broadcaster(win, 'event:pipeline-stream', {
        runId,
        stage: delta.stage,
        agent: delta.agent,
        kind: delta.kind,
        delta: delta.delta,
        seq: streamSeq,
      })
    } catch {
      // Observability only — never break the agent stream.
    }
  })

  let errorReported = false
  let errorWasAbort = false
  try {
    return await body(runId, controller.signal)
  } catch (error) {
    if (isPipelineAbortError(error)) {
      errorWasAbort = true
    } else {
      errorReported = true
    }

    throw error
  } finally {
    const terminated: 'completed' | 'aborted' | 'errored' =
      (errorWasAbort || abortedRunIds.has(runId)) ? 'aborted'
      : errorReported ? 'errored'
      : 'completed'
    resetPipelineForRetry(current.pipeline, runId, terminated)
    try {
      current.pipeline.setStreamSink(null)
      clearWriterContextLaunchBinding(current.pipeline)
    } catch {
      // best-effort cleanup
    }
    // P3-2-1.5 BC1: clear active state BEFORE broadcasting event:run-ended.
    // Renderer's usePipelineStatus refreshes on event:run-ended and calls
    // pipeline:status which derives 'idle' from activeRun===null (P3-2-1 T2).
    // If we broadcast first, the renderer reads stale activeRun and the chip
    // sticks on the last phase indefinitely.
    abortedRunIds.delete(runId)
    bookManager.markRunInFlight(false)
    if (activeRun?.runId === runId) activeRun = null
    liveRuns.finish(
      runId,
      terminated === 'completed' ? 'done' : 'failed',
      ...(errorReported && !errorWasAbort ? ['run failed'] : []),
    )
    // SP-K T3: terminal → release the pipeline binding (card stays) and let
    // an unbound background book instance go.
    liveRuns.unbindPipeline(runId)
    bookManager.releaseIfUnbound(current.summary.bookId)
    emitRunEnded(
      runId,
      kind,
      win,
      terminated,
      broadcaster,
    )
  }
}

async function runBookBibleCycleWithAbort(
  bookId: string,
  kind: Extract<
    BookBibleActiveRunKind,
    'bookbible-bootstrap' | 'bookbible-retry'
  >,
  useExistingBrief: boolean,
  reviewFeedback: string | undefined,
  options: BookBibleRunOptions = {},
): Promise<IpcResponse['pipeline:bootstrap-architect-cycle']> {
  const requireCurrent = options.requireActiveBook ?? requireActiveBook
  const broadcaster = options.broadcast ?? broadcast

  return runWithActiveRun(bookId, kind, undefined, async (runId, signal) => {
    const current = requireCurrent(bookId)
    const { summary, pipeline } = current

    if (kind === 'bookbible-retry') {
      pipeline.resetBookBibleForRetry()
    }

    const architectInput: ArchitectInput = {
      bookTitle: summary.bookTitle,
      genre: summary.genre,
      platform: summary.platform,
      targetChapters: summary.targetChapters,
      chapterWordCount: summary.chapterWordCount,
      ...(useExistingBrief && summary.brief !== undefined
        ? { brief: summary.brief }
        : {}),
      ...(summary.foundationContract !== undefined
        ? { foundationContract: summary.foundationContract }
        : {}),
      ...(summary.synopsis !== undefined ? { synopsis: summary.synopsis } : {}),
      ...(reviewFeedback ? { reviewFeedback } : {}),
      foundationVersion: 1,
    }

    // Legacy StatePatchProposal flow is V1-only; createBook fail-loud rejects V2.
    const proposal = await pipeline.createBook(architectInput, signal, 1)

    if (abortedRunIds.has(runId)) {
      return { draftIndex: -1 }
    }

    const architectOutput = extractArchitectOutput(
      proposal.jsonDelta.bookBiblePatch,
    )
    pipeline.rejectBookBible('superseded-by-workshop', 'system')

    const draft: BookBibleDraft = {
      index: bookBibleDraftStore.list(summary.path).nextIndex,
      architectOutput,
      auditReport: null,
      status: 'pending',
      createdAt: nowIso(),
    }
    bookBibleDraftStore.write(summary.path, draft)
    broadcaster(null, 'event:bookbible-draft-created', {
      bookId,
      index: draft.index,
    })

    if (abortedRunIds.has(runId)) {
      bookBibleDraftStore.deletePending(summary.path, draft.index)
      broadcaster(null, 'event:bookbible-draft-deleted', {
        bookId,
        index: draft.index,
      })
      return { draftIndex: -1 }
    }

    const reviewInput = applyArchitectFormatGate(summary.path, draft.index, architectOutput)
    if (!reviewInput) {
      return { draftIndex: draft.index }
    }

    // Foundation review has no start signal of its own: draft-created fires at
    // architect start and draft-audited only after review finishes, so without
    // this the renderer keeps showing the architect quiet ring through review.
    broadcaster(null, 'event:bookbible-run-stage', {
      runId,
      bookId,
      stage: 'reviewing',
    })
    const auditReport = await invokeFoundationReviewer(
      pipeline,
      toReviewerArchitectOutput(reviewInput, draft.rawResponse),
      signal,
    )

    if (abortedRunIds.has(runId)) {
      return { draftIndex: draft.index }
    }

    bookBibleDraftStore.update(summary.path, draft.index, {
      auditReport,
      status: 'audited',
    })
    broadcaster(null, 'event:bookbible-draft-audited', {
      bookId,
      index: draft.index,
      passed: auditReport.passed,
      totalScore: auditReport.totalScore,
    })
    triggerMarkerAfterAudit(bookId, summary.path, draft.index, undefined, options)

    return { draftIndex: draft.index }
  }, options)
}

type ArchitectField = WorkshopSectionId

const ARCHITECT_FIELDS_V1 = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
] as const satisfies readonly ArchitectField[]

/** Pre-stream snapshot of V1 already-complete section contents (exact bytes). */
type ImmutableV1CheckpointSnapshot = Readonly<
  Partial<Record<(typeof ARCHITECT_FIELDS_V1)[number], string>>
>

const ARCHITECT_FIELDS_V2 = [
  'storyFrame',
  'volumeMap',
  'codexEntries',
  'pendingHooks',
] as const satisfies readonly ArchitectField[]

interface ArchitectSectionCheckpoint {
  readonly field: ArchitectField
  readonly content: string
}

interface ArchitectSectionCallbacks {
  readonly onSectionComplete: (checkpoint: ArchitectSectionCheckpoint) => void
  readonly onOpeningContractComplete?: (contract: ArchitectOpeningContract) => void
  readonly onSynopsisComplete?: (
    set: SynopsisCandidateSetV3,
    workset: SynopsisWorkset,
  ) => void
  readonly onPartialUpdate: (
    field: ArchitectField,
    buffer: string,
    options?: { force?: boolean },
  ) => void
  readonly onSemanticCheckpoint?: (checkpoint: {
    field: 'storyFrame'
    target: import('@muses/writing-contracts').StoryFrameSemanticTarget
    value: string
    sectionBuffer: string
  }) => void
}

const SYNOPSIS_GENERATION_ERROR_MESSAGE = '简介生成失败，设定稿已保留。请重试。'

function publishSynopsisGenerationState(
  bookRoot: string,
  bookId: string,
  draftIndex: number,
  state: import('../../shared/ipc-contract.js').SynopsisGenerationState,
  broadcaster: typeof broadcast,
): void {
  const updated = bookBibleDraftStore.updateSynopsisGeneration(bookRoot, draftIndex, state)
  broadcaster(null, 'event:bookbible-synopsis-status', {
    bookId,
    index: draftIndex,
    state: updated.synopsisGeneration ?? state,
  })
}

const SYNOPSIS_BASIS_LABELS = {
  titleExplanation: '书名成立',
  crisis: '具体危机',
  cheatMechanism: '能力／核心玩法',
  hook: '追读钩子',
} as const

function synopsisGenerationFailureState(
  error: unknown,
): import('../../shared/ipc-contract.js').SynopsisGenerationState {
  if (error instanceof SynopsisWorksetPreflightError) {
    return {
      status: 'error',
      code: 'preflight-missing-bases',
      missingBases: [...error.missingBases],
      message: `生成前缺少依据：${error.missingBases.map((basis) => SYNOPSIS_BASIS_LABELS[basis]).join('、')}。请返回 Architect 补充结构。`,
    }
  }
  return {
    status: 'error',
    code: 'generation-failed',
    message: SYNOPSIS_GENERATION_ERROR_MESSAGE,
  }
}

async function runSynopsisRevision(
  input: IpcRequest['pipeline:revise-book-synopsis'],
  options: BookBibleRunOptions = {},
): Promise<IpcResponse['pipeline:revise-book-synopsis']> {
  const requireCurrent = options.requireActiveBook ?? requireActiveBook
  const broadcaster = options.broadcast ?? broadcast

  return runWithActiveRun(
    input.bookId,
    'bookbible-revise',
    input.draftIndex,
    async (runId, signal) => {
      const current = requireCurrent(input.bookId)
      const { summary, pipeline } = current
      const draft = bookBibleDraftStore.read(summary.path, input.draftIndex)
      if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
      assertSynopsisDraftCurrent(summary.path, input.draftIndex, draft)

      const activeRevision = draft.activeRevision ?? 1
      if (input.baseRevision !== activeRevision) {
        throw new Error(
          `Revision conflict: requested ${input.baseRevision}, active ${activeRevision}`,
        )
      }

      const revision = findDraftRevision(draft, activeRevision)
      const content = parseEditableFoundationContent(revision.content)
      if (!isFoundationV2Content(content)) {
        throw new Error('Synopsis revision requires a Foundation V2 draft')
      }
      const synopsisSnapshot = new SynopsisStore(summary.path).read('pre-bible')
      const hasIndependentSynopsis = synopsisSnapshot.state.activeVersion > 0
      const intentText = input.intentText?.trim() ?? ''
      if (
        intentText.length === 0
        && hasIndependentSynopsis
        && synopsisSnapshot.text.trim().length === 0
      ) {
        throw new Error('A non-empty synopsis is required to revise the active synopsis')
      }
      const currentSynopsis = intentText || (hasIndependentSynopsis
        ? synopsisSnapshot.text.trim()
        : content.synopsis?.trim() ?? '')
      const parsedStoryFrame = parseStoryFrameDocumentV2(content.story_frame)
      if ('incomplete' in parsedStoryFrame.document) {
        throw new Error('Synopsis revision requires a complete Story Frame')
      }
      const parsedVolumeMap = parseVolumeMapDocument(content.volume_map)
      const openingVolume = parsedVolumeMap.document.volumes[0]
      if (!openingVolume) {
        throw new Error('Synopsis revision requires at least one volume')
      }
      const instruction = input.instruction?.trim() ?? ''
      const synopsisRevisionRef = intentText
        ? `synopsis:${summary.bookId}:intent:sha256:${hashString(normalizeSynopsisComparisonText(intentText))}`
        : hasIndependentSynopsis
          ? `synopsis:${summary.bookId}:version:${synopsisSnapshot.state.activeVersion}`
          : undefined
      const openingContract = content.opening_contract !== undefined
        ? ArchitectOpeningContractSchema.parse(content.opening_contract)
        : undefined
      const bookMetadataRevision = synopsisBookMetadataRevisionRef(summary)
      const workset = compileSynopsisWorkset({
        bookTitle: summary.bookTitle,
        ...(currentSynopsis ? { currentSynopsis } : {}),
        ...(instruction ? { instruction } : {}),
        storyFrameDocument: parsedStoryFrame.document,
        ...(openingContract ? { openingContract } : {}),
        openingVolume,
        codexEntries: content.codex_entries,
        pendingHooks: parseHookDocument(content.pending_hooks).document,
        revisionRefs: {
          book: bookMetadataRevision,
          draft: `draft:${input.draftIndex}:revision:${activeRevision}`,
          ...(synopsisRevisionRef ? { synopsis: synopsisRevisionRef } : {}),
          ...(instruction
            ? {
                instruction:
                  `instruction:sha256:${hashString(normalizeSynopsisComparisonText(instruction))}`,
              }
            : {}),
        },
      })
      if (draft.synopsisCandidates) {
        const discarded = bookBibleDraftStore.discardSynopsisCandidates(
          summary.path,
          input.draftIndex,
          {
            draftRevision: activeRevision,
            guard: draft.synopsisCandidates.schemaVersion === 3
              ? {
                  schemaVersion: 3,
                  worksetBinding: draft.synopsisCandidates.worksetBinding,
                }
              : { schemaVersion: 2 },
          },
        )
        if (discarded === 'retained') {
          throw new Error('Synopsis candidates changed before generation started')
        }
      }
      try {
        preflightSynopsisWorkset(workset)
      } catch (error) {
        publishSynopsisGenerationState(
          summary.path,
          input.bookId,
          input.draftIndex,
          synopsisGenerationFailureState(error),
          broadcaster,
        )
        throw error
      }
      const synopsisInput: SynopsisInput = {
        bookTitle: summary.bookTitle,
        genre: summary.genre,
        platform: summary.platform,
        ...(openingContract ? { openingContract } : {}),
        workset,
        outputSchemaVersion: 3,
      }
      publishSynopsisGenerationState(
        summary.path,
        input.bookId,
        input.draftIndex,
        { status: 'generating' },
        broadcaster,
      )
      broadcaster(null, 'event:bookbible-run-stage', {
        runId,
        bookId: input.bookId,
        stage: 'synopsis',
      })
      try {
        const candidateSet = SynopsisCandidateSetV3Schema.parse(
          await pipeline.generateSynopsis(synopsisInput, signal),
        )
        if (!synopsisBindingMatchesWorkset(candidateSet, workset)) {
          throw new Error('Synopsis provider returned a mismatched Workset binding')
        }

        const latest = requireCurrent(input.bookId)
        if (
          latest.summary.path !== summary.path
          || synopsisBookMetadataRevisionRef(latest.summary)
            !== bookMetadataRevision
        ) {
          throw new Error('Synopsis provider response stale: active book context changed')
        }
        const latestDraft = bookBibleDraftStore.read(latest.summary.path, input.draftIndex)
        if (!latestDraft) throw new Error(`Draft ${input.draftIndex} not found`)
        assertSynopsisDraftCurrent(latest.summary.path, input.draftIndex, latestDraft)
        const latestRevision = synopsisDraftRevision(latestDraft)
        if (latestRevision !== activeRevision) {
          throw new Error(
            `Synopsis provider response stale: expected draft revision ${activeRevision}, current ${latestRevision}`,
          )
        }
        const latestSynopsis = new SynopsisStore(latest.summary.path).read('pre-bible')
        if (
          latestSynopsis.state.activeVersion !== synopsisSnapshot.state.activeVersion
          || latestSynopsis.text !== synopsisSnapshot.text
        ) {
          throw new Error('Synopsis provider response stale: active synopsis context changed')
        }

        bookBibleDraftStore.registerSynopsisCandidates(latest.summary.path, input.draftIndex, {
          expectedRevision: activeRevision,
          expectedBinding: synopsisWorksetBinding(workset),
          candidateSet,
          workset,
        })
        publishSynopsisGenerationState(
          latest.summary.path,
          input.bookId,
          input.draftIndex,
          { status: 'ready' },
          broadcaster,
        )
        return { candidateSet, workset }
      } catch (error) {
        let ownsGenerationLifecycle = activeRun?.runId === runId
        if (ownsGenerationLifecycle) {
          try {
            const latest = requireCurrent(input.bookId)
            const latestDraft = latest.summary.path === summary.path
              && synopsisBookMetadataRevisionRef(latest.summary) === bookMetadataRevision
              ? bookBibleDraftStore.read(latest.summary.path, input.draftIndex)
              : null
            const latestSynopsis = latestDraft
              ? new SynopsisStore(latest.summary.path).read('pre-bible')
              : null
            ownsGenerationLifecycle = latestDraft !== null
              && synopsisDraftRevision(latestDraft) === activeRevision
              && (
                latestDraft.synopsisGeneration?.status === 'generating'
                || latestDraft.synopsisGeneration?.status === 'pending'
              )
              && latestSynopsis !== null
              && latestSynopsis.state.activeVersion === synopsisSnapshot.state.activeVersion
              && latestSynopsis.text === synopsisSnapshot.text
          } catch {
            ownsGenerationLifecycle = false
          }
        }
        if (ownsGenerationLifecycle) {
          publishSynopsisGenerationState(
            summary.path,
            input.bookId,
            input.draftIndex,
            synopsisGenerationFailureState(error),
            broadcaster,
          )
        }
        throw error
      }
    },
    options,
  )
}

interface SynopsisBookContext {
  readonly bookId: string
  readonly bookTitle: string
  readonly genre: string
  readonly platform: string
  readonly currentSynopsis?: string
  readonly synopsisVersion: number
  readonly draftIndex: number
  readonly draftRevision: number
}

function synopsisBookMetadataRevisionRef(book: Pick<
  SynopsisBookContext,
  'bookId' | 'bookTitle' | 'genre' | 'platform'
>): string {
  const metadataDigest = hashString(JSON.stringify({
    bookTitle: normalizeSynopsisComparisonText(book.bookTitle),
    genre: normalizeSynopsisComparisonText(book.genre),
    platform: normalizeSynopsisComparisonText(book.platform),
  }))
  return `book:${book.bookId}:metadata:sha256:${metadataDigest}`
}

function synopsisDraftRevision(draft: BookBibleDraft): number {
  if (draft.activeRevision !== undefined) return draft.activeRevision
  return draft.revisions?.reduce(
    (latest, revision) => Math.max(latest, revision.version),
    1,
  ) ?? 1
}

function assertSynopsisDraftCurrent(
  bookRoot: string,
  draftIndex: number,
  draft: Pick<BookBibleDraft, 'status'>,
): void {
  const tracker = bookBibleDraftStore.listStrict(bookRoot)
  const currentDraftIndex = tracker.finalIndex
    ?? [...tracker.drafts]
      .reverse()
      .find((candidate) => candidate.status !== 'superseded')
      ?.index
  if (
    draft.status === 'superseded'
    || currentDraftIndex === undefined
    || currentDraftIndex !== draftIndex
  ) {
    throw new Error(
      `Synopsis draft stale: draft ${draftIndex} is not the current BookBible draft`,
    )
  }
}

function buildSynopsisInputFromArchitectContent(
  book: SynopsisBookContext,
  content: FoundationDraftV2,
): SynopsisInput {
  const currentSynopsis = book.currentSynopsis?.trim() ?? ''
  if (book.synopsisVersion > 0 && currentSynopsis.length === 0) {
    throw new Error('A non-empty synopsis is required when an active synopsis version exists')
  }
  const parsedStoryFrame = parseStoryFrameDocumentV2(content.story_frame)
  if ('incomplete' in parsedStoryFrame.document) {
    throw new Error('Synopsis generation requires a complete Story Frame')
  }
  const parsedVolumeMap = parseVolumeMapDocument(content.volume_map)
  const openingVolume = parsedVolumeMap.document.volumes[0]
  if (!openingVolume) {
    throw new Error('Synopsis generation requires at least one volume')
  }
  const openingContract = ArchitectOpeningContractSchema.parse(content.opening_contract)
  const workset = compileSynopsisWorkset({
    bookTitle: book.bookTitle,
    ...(currentSynopsis
      ? { currentSynopsis }
      : {}),
    storyFrameDocument: parsedStoryFrame.document,
    openingContract,
    openingVolume,
    codexEntries: content.codex_entries,
    pendingHooks: parseHookDocument(content.pending_hooks).document,
    revisionRefs: {
      book: synopsisBookMetadataRevisionRef(book),
      draft: `draft:${book.draftIndex}:revision:${book.draftRevision}`,
      ...(book.synopsisVersion > 0
        ? { synopsis: `synopsis:${book.bookId}:version:${book.synopsisVersion}` }
        : {}),
    },
  })
  preflightSynopsisWorkset(workset)
  return {
    bookTitle: book.bookTitle,
    genre: book.genre,
    platform: book.platform,
    openingContract,
    workset,
    outputSchemaVersion: 3,
  }
}

function synopsisBindingMatchesWorkset(
  candidateSet: SynopsisCandidateSetV3,
  workset: SynopsisInput['workset'],
): boolean {
  return synopsisBindingsEqual(candidateSet.worksetBinding, synopsisWorksetBinding(workset))
}

function synopsisBindingsEqual(
  actual: SynopsisWorksetBinding,
  expected: SynopsisWorksetBinding,
): boolean {
  return actual.compilerVersion === expected.compilerVersion
    && actual.worksetDigest === expected.worksetDigest
    && actual.sourceRevisionRefs.length === expected.sourceRevisionRefs.length
    && actual.sourceRevisionRefs.every(
      (ref, index) => ref === expected.sourceRevisionRefs[index],
    )
}

function reconcilePersistedSynopsisCandidates(
  summary: {
    readonly path: string
    readonly bookId: string
    readonly bookTitle: string
    readonly genre: string
    readonly platform: string
  },
  draftIndex: number,
  draft: BookBibleDraft,
): BookBibleDraft {
  const candidateSet = draft.synopsisCandidates
  if (!candidateSet) return draft

  const synopsisSnapshot = new SynopsisStore(summary.path).read('pre-bible')
  const activeSynopsisText = normalizeSynopsisComparisonText(synopsisSnapshot.text)
  const alreadyAccepted = activeSynopsisText.length > 0
    && candidateSet.candidates.some(
      (candidate) => normalizeSynopsisComparisonText(candidate.text) === activeSynopsisText,
    )
  const activeRevision = synopsisDraftRevision(draft)
  const sidecar = bookBibleDraftStore.readWorkingSidecar(summary.path, draftIndex)

  let bindingValid = candidateSet.schemaVersion === 2
    ? synopsisSnapshot.state.activeVersion === 0 && activeRevision === 1
    : false
  if (candidateSet.schemaVersion === 3) {
    const workset = draft.synopsisWorkset
    const refs = candidateSet.worksetBinding.sourceRevisionRefs
    const bookRefs = refs.filter((ref) => ref.startsWith('book:'))
    const draftRefs = refs.filter((ref) => ref.startsWith('draft:'))
    const synopsisRefs = refs.filter((ref) => ref.startsWith('synopsis:'))
    const expectedVersionRef = synopsisSnapshot.state.activeVersion > 0
      ? 'synopsis:' + summary.bookId + ':version:' + String(synopsisSnapshot.state.activeVersion)
      : null
    const intentItem = workset?.items.find(
      (item) => item.kind === 'current-synopsis' && item.visibility === 'public',
    )
    const intentTextMatches = intentItem !== undefined
      && sidecar?.synopsisLane !== undefined
      && normalizeSynopsisComparisonText(intentItem.text)
        === normalizeSynopsisComparisonText(sidecar.synopsisLane.workingText)
    const expectedIntentRef = intentTextMatches && intentItem
      ? 'synopsis:' + summary.bookId + ':intent:sha256:' + hashString(
          normalizeSynopsisComparisonText(intentItem.text),
        )
      : null
    const synopsisContextValid = synopsisRefs.length === 0
      ? expectedVersionRef === null && expectedIntentRef === null
      : synopsisRefs.length === 1
        && (synopsisRefs[0] === expectedVersionRef || synopsisRefs[0] === expectedIntentRef)
    bindingValid = workset !== undefined
      && synopsisBindingsEqual(
        candidateSet.worksetBinding,
        synopsisWorksetBinding(workset),
      )
      && bookRefs.length === 1
      && bookRefs[0] === synopsisBookMetadataRevisionRef(summary)
      && draftRefs.length === 1
      && draftRefs[0] === 'draft:' + String(draftIndex) + ':revision:' + String(activeRevision)
      && synopsisContextValid
  }

  if (!alreadyAccepted && bindingValid) return draft

  try {
    bookBibleDraftStore.discardSynopsisCandidates(summary.path, draftIndex, {
      draftRevision: activeRevision,
      guard: candidateSet.schemaVersion === 3
        ? { schemaVersion: 3, worksetBinding: candidateSet.worksetBinding }
        : { schemaVersion: 2 },
    })
    return bookBibleDraftStore.read(summary.path, draftIndex) ?? draft
  } catch (error) {
    console.warn('Synopsis candidate reconciliation cleanup pending:', error)
    return draft
  }
}

function assertSynopsisCandidateSaveProvenance(
  summary: {
    readonly path: string
    readonly bookId: string
    readonly bookTitle: string
    readonly genre: string
    readonly platform: string
  },
  input: Extract<
    IpcRequest['pipeline:save-author-synopsis'],
    { readonly source: 'synopsis' }
  >,
  synopsisStore: SynopsisStore,
): void {
  const synopsisSnapshot = synopsisStore.read('pre-bible')
  if (synopsisSnapshot.state.activeVersion !== input.expectedVersion) {
    throw new Error(
      `Synopsis candidate stale: expected synopsis version ${input.expectedVersion}, current ${synopsisSnapshot.state.activeVersion}`,
    )
  }

  const draft = bookBibleDraftStore.read(summary.path, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  assertSynopsisDraftCurrent(summary.path, input.draftIndex, draft)
  const activeRevision = synopsisDraftRevision(draft)
  if (activeRevision !== input.draftRevision) {
    throw new Error(
      `Synopsis candidate stale: expected draft revision ${input.draftRevision}, current ${activeRevision}`,
    )
  }

  const candidateSet = draft.synopsisCandidates
  if (!candidateSet) throw new Error('Synopsis candidate stale: candidate set is no longer active')
  if (candidateSet.schemaVersion !== input.candidateProvenance.schemaVersion) {
    throw new Error('Synopsis candidate stale: candidate schema changed')
  }
  const candidate = candidateSet.candidates.find(
    (item) => item.id === input.candidateProvenance.candidateId,
  )
  if (!candidate || candidate.text !== input.text) {
    throw new Error('Synopsis candidate stale: selected candidate text changed')
  }

  if (candidateSet.schemaVersion === 2) {
    if (input.draftRevision !== 1 || input.expectedVersion !== 0) {
      throw new Error('Synopsis candidate stale: legacy V2 provenance is no longer current')
    }
    return
  }
  if (input.candidateProvenance.schemaVersion !== 3) {
    throw new Error('Synopsis candidate stale: missing V3 provenance')
  }
  if (!synopsisBindingsEqual(
    candidateSet.worksetBinding,
    input.candidateProvenance.worksetBinding,
  )) {
    throw new Error('Synopsis candidate stale: Workset binding changed')
  }

  const refs = candidateSet.worksetBinding.sourceRevisionRefs
  const expectedBookRef = synopsisBookMetadataRevisionRef(summary)
  const expectedDraftRef = `draft:${input.draftIndex}:revision:${input.draftRevision}`
  const bookRefs = refs.filter((ref) => ref.startsWith('book:'))
  const draftRefs = refs.filter((ref) => ref.startsWith('draft:'))
  const synopsisPrefix = `synopsis:${input.bookId}:version:`
  const synopsisIntentPrefix = `synopsis:${input.bookId}:intent:sha256:`
  const synopsisRefs = refs.filter((ref) => ref.startsWith('synopsis:'))
  const expectedSynopsisRef = input.expectedVersion > 0
    ? `${synopsisPrefix}${input.expectedVersion}`
    : null
  const persistedWorkset = draft.synopsisWorkset
  const intentItems = persistedWorkset?.items.filter(
    (item) => item.kind === 'current-synopsis' && item.visibility === 'public',
  ) ?? []
  const expectedIntentRef = persistedWorkset
    && synopsisBindingsEqual(candidateSet.worksetBinding, synopsisWorksetBinding(persistedWorkset))
    && intentItems.length === 1
    ? `${synopsisIntentPrefix}${hashString(
      normalizeSynopsisComparisonText(intentItems[0]!.text),
    )}`
    : null
  const synopsisContextMatches = synopsisRefs.length === 1
    && (synopsisRefs[0] === expectedSynopsisRef || synopsisRefs[0] === expectedIntentRef)
  if (
    bookRefs.length !== 1
    || bookRefs[0] !== expectedBookRef
    || draftRefs.length !== 1
    || draftRefs[0] !== expectedDraftRef
    || (synopsisRefs.length > 0
      ? !synopsisContextMatches
      : expectedSynopsisRef !== null)
  ) {
    throw new Error('Synopsis candidate stale: Workset context no longer matches the book')
  }
}

async function completeArchitectOutputWithSynopsis(
  pipeline: Pipeline,
  book: SynopsisBookContext,
  output: RequiredArchitectOutput,
  callbacks: ArchitectSectionCallbacks,
  signal: AbortSignal,
  existingCandidateSet?: SynopsisCandidateSetRead,
): Promise<RequiredArchitectOutput> {
  if (!isFoundationV2Content(output.content)) return output

  const synopsisInput = buildSynopsisInputFromArchitectContent(book, output.content)
  const persistedCandidateSet = existingCandidateSet === undefined
    ? undefined
    : SynopsisCandidateSetReadSchema.parse(existingCandidateSet)
  const reusableCandidateSet = persistedCandidateSet?.schemaVersion === 3
    && synopsisBindingMatchesWorkset(persistedCandidateSet, synopsisInput.workset)
    ? persistedCandidateSet
    : undefined
  const generatedCandidateSet = reusableCandidateSet
    ? undefined
    : SynopsisCandidateSetV3Schema.parse(
        await pipeline.generateSynopsis(synopsisInput, signal),
      )
  if (
    generatedCandidateSet
    && !synopsisBindingMatchesWorkset(generatedCandidateSet, synopsisInput.workset)
  ) {
    throw new Error('Synopsis provider returned a mismatched Workset binding')
  }
  const candidateSet = reusableCandidateSet ?? generatedCandidateSet
  if (!candidateSet) throw new Error('Synopsis candidate generation did not return a set')
  callbacks.onSynopsisComplete?.(candidateSet, synopsisInput.workset)
  const selected = candidateSet.candidates[0]
  return {
    rawResponse: output.rawResponse,
    content: FoundationDraftV2Schema.parse({
      ...output.content,
      synopsis: selected.text.trim(),
    }),
  }
}

async function runStreamingArchitectCycle(
  bookId: string,
  reviewFeedback: string | undefined,
  options: BookBibleRunOptions = {},
): Promise<IpcResponse['pipeline:stream-architect-cycle']> {
  const requireCurrent = options.requireActiveBook ?? requireActiveBook
  const broadcaster = options.broadcast ?? broadcast

  return runWithActiveRun(bookId, 'bookbible-bootstrap', undefined, async (runId, signal) => {
    const current = requireCurrent(bookId)
    const { summary, pipeline } = current

    if (bookBibleDraftStore.list(summary.path).drafts.some((draft) => draft.status === 'generating')) {
      throw new Error('pipeline:stream-architect-cycle: generating draft already exists')
    }

    const draftIndex = bookBibleDraftStore.list(summary.path).nextIndex
    const foundationVersion = summary.foundationVersion ?? 1
    const draft: BookBibleDraft = {
      index: draftIndex,
      architectOutput: foundationVersion === 2
        ? {
            schemaVersion: 2,
            story_frame: '',
            volume_map: '',
            codex_entries: [],
            pending_hooks: '',
          }
        : {
            storyFrame: '',
            volumeMap: '',
            roles: '',
            bookRules: '',
            pendingHooks: '',
          },
      auditReport: null,
      status: 'generating',
      createdAt: nowIso(),
      ...(foundationVersion === 2
        ? { synopsisGeneration: { status: 'pending' } as const }
        : {}),
    }
    bookBibleDraftStore.write(summary.path, draft)
    bookBibleDraftStore.createProgress(
      summary.path,
      draftIndex,
      runId,
      foundationVersion,
    )
    broadcaster(null, 'event:bookbible-draft-created', {
      bookId,
      index: draftIndex,
    })

    const callbacks = buildArchitectProgressCallbacks(
      summary.path,
      bookId,
      draftIndex,
      broadcaster,
    )
    const architectInput: ArchitectInput = {
      bookTitle: summary.bookTitle,
      genre: summary.genre,
      platform: summary.platform,
      targetChapters: summary.targetChapters,
      chapterWordCount: summary.chapterWordCount,
      ...(summary.brief !== undefined ? { brief: summary.brief } : {}),
      ...(summary.foundationContract !== undefined
        ? { foundationContract: summary.foundationContract }
        : {}),
      ...(summary.synopsis !== undefined ? { synopsis: summary.synopsis } : {}),
      ...(reviewFeedback ? { reviewFeedback } : {}),
      foundationVersion,
    }

    let architectOutput: RequiredArchitectOutput
    try {
      const structuralOutput = requireArchitectOutput(
        await pipeline.streamArchitect(
          architectInput,
          callbacks,
          undefined,
          signal,
        ),
        foundationVersion,
      )
      if (foundationVersion === 2) {
        const durableStructure = bookBibleDraftStore.readProgress(summary.path, draftIndex)
        if (!durableStructure) {
          throw new Error(`Draft ${draftIndex} progress disappeared before synopsis generation`)
        }
        assertArchitectCheckpointCandidateMatches(
          requireCompleteArchitectStructuralCheckpointCandidate(durableStructure),
          structuralOutput.content,
        )
      }
      try {
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            { status: 'generating' },
            broadcaster,
          )
          broadcaster(null, 'event:bookbible-run-stage', {
            runId,
            bookId,
            stage: 'synopsis',
          })
        }
        architectOutput = await completeArchitectOutputWithSynopsis(
          pipeline,
          {
            bookId: summary.bookId,
            bookTitle: summary.bookTitle,
            genre: summary.genre,
            platform: summary.platform,
            ...(summary.synopsis?.trim()
              ? { currentSynopsis: summary.synopsis.trim() }
                : {}),
            synopsisVersion: summary.synopsisVersion ?? 0,
            draftIndex,
            draftRevision: synopsisDraftRevision(draft),
          },
          structuralOutput,
          callbacks,
          signal,
        )
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            { status: 'ready' },
            broadcaster,
          )
        }
      } catch (synopsisError) {
        // Synopsis is an independently routed review artifact. A provider
        // failure leaves Section 0 pending; it must not invalidate or stall the
        // already completed Architect revision.
        architectOutput = structuralOutput
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            synopsisGenerationFailureState(synopsisError),
            broadcaster,
          )
        }
        console.warn('Synopsis candidate generation failed; Architect structure retained:', synopsisError)
      }
    } catch (error) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      throw withToolCapableCandidates(error)
    }

    if (abortedRunIds.has(runId)) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      return { draftIndex }
    }

    try {
      const durableProgress = bookBibleDraftStore.readProgress(summary.path, draftIndex)
      if (!durableProgress) {
        throw new Error(`Draft ${draftIndex} progress disappeared before folding`)
      }
      assertArchitectCheckpointCandidateMatches(
        requireCompleteArchitectCheckpointCandidate(durableProgress),
        architectOutput.content,
      )
    } catch (error) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      throw error
    }

    bookBibleDraftStore.foldProgress(summary.path, draftIndex)
    const foldedDraft = bookBibleDraftStore.read(summary.path, draftIndex)
    if (!foldedDraft) throw new Error(`Draft ${draftIndex} not found after folding progress`)
    const completedContent = attachArchitectRawResponse(
      foldedDraft.architectOutput,
      architectOutput.rawResponse,
    )
    bookBibleDraftStore.update(summary.path, draftIndex, {
      rawResponse: architectOutput.rawResponse,
      architectOutput: completedContent,
    })
    const reviewInput = applyArchitectFormatGate(
      summary.path,
      draftIndex,
      completedContent,
    )
    if (!reviewInput) {
      return { draftIndex }
    }
    // Foundation review has no start signal of its own: draft-created fires at
    // architect start and draft-audited only after review finishes, so without
    // this the renderer keeps showing the architect quiet ring through review.
    broadcaster(null, 'event:bookbible-run-stage', {
      runId,
      bookId,
      stage: 'reviewing',
    })
    const auditReport = await invokeFoundationReviewer(
      pipeline,
      toReviewerArchitectOutput(reviewInput, architectOutput.rawResponse),
      signal,
    )

    if (abortedRunIds.has(runId)) {
      return { draftIndex }
    }

    bookBibleDraftStore.update(summary.path, draftIndex, {
      auditReport,
      status: 'audited',
    })
    broadcaster(null, 'event:bookbible-draft-audited', {
      bookId,
      index: draftIndex,
      passed: auditReport.passed,
      totalScore: auditReport.totalScore,
    })
    triggerMarkerAfterAudit(bookId, summary.path, draftIndex, undefined, options)

    return { draftIndex }
  }, options)
}

async function runResumingArchitectCycle(
  bookId: string,
  draftIndex: number,
  options: BookBibleRunOptions = {},
): Promise<IpcResponse['pipeline:resume-architect']> {
  const requireCurrent = options.requireActiveBook ?? requireActiveBook
  const broadcaster = options.broadcast ?? broadcast

  return runWithActiveRun(bookId, 'bookbible-bootstrap', draftIndex, async (runId, signal) => {
    const current = requireCurrent(bookId)
    const { summary, pipeline } = current
    const draft = bookBibleDraftStore.read(summary.path, draftIndex)
    if (!draft) throw new Error(`Draft ${draftIndex} not found`)
    if (draft.status !== 'generating') {
      throw new Error(`pipeline:resume-architect: draft ${draftIndex} is not generating`)
    }
    const progress = bookBibleDraftStore.readProgress(summary.path, draftIndex)
    if (!progress) {
      throw new Error(`pipeline:resume-architect: progress for draft ${draftIndex} not found`)
    }
    const foundationVersion = 'schemaVersion' in progress ? 2 : 1
    if ((summary.foundationVersion ?? 1) !== foundationVersion) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      throw new Error('pipeline:resume-architect: book and progress foundation versions differ')
    }

    const callbacks = buildArchitectProgressCallbacks(
      summary.path,
      bookId,
      draftIndex,
      broadcaster,
    )
    const architectInput: ArchitectInput = {
      bookTitle: summary.bookTitle,
      genre: summary.genre,
      platform: summary.platform,
      targetChapters: summary.targetChapters,
      chapterWordCount: summary.chapterWordCount,
      ...(summary.brief !== undefined ? { brief: summary.brief } : {}),
      ...(summary.foundationContract !== undefined
        ? { foundationContract: summary.foundationContract }
        : {}),
      ...(summary.synopsis !== undefined ? { synopsis: summary.synopsis } : {}),
      foundationVersion,
    }
    let architectOutput: RequiredArchitectOutput
    /**
     * V1 only: field→content snapshot taken **before** streamArchitect.
     * These exact checkpoint bytes are SSOT for already-complete sections
     * (detector skipFields). Must not re-read post-stream durableProgress.
     */
    let immutableV1CheckpointSnapshot: ImmutableV1CheckpointSnapshot = {}
    try {
      const architectFields = foundationVersion === 2
        ? ARCHITECT_FIELDS_V2
        : ARCHITECT_FIELDS_V1
      const progressSections = progress.sections as Record<
        ArchitectField,
        { status: 'empty' | 'partial' | 'complete'; content: string }
      >
      const alreadyComplete = architectFields.filter(
        (field) => progressSections[field].status === 'complete',
      )
      if (foundationVersion === 1) {
        immutableV1CheckpointSnapshot = captureImmutableV1CheckpointSnapshot(
          progressSections,
          alreadyComplete,
        )
      }
      const partialField = architectFields.find(
        (field) => progressSections[field].status === 'partial',
      ) ?? null
      const snapshotActiveField = progress.activeField ?? partialField
      const snapshotActiveBuffer = snapshotActiveField
        ? (
            progress.trimmedPartial
            || trimSectionForResume(
              snapshotActiveField,
              progressSections[snapshotActiveField].content,
              'v1',
            )
          )
        : ''

      // V2 resumes by replaying accepted sections as tool results, so it needs
      // the completed slice of progress.sections verbatim — no prefill text, no
      // key renaming (architect maps camelCase field -> section name itself).
      // V1 keeps the prefill + resumeState contract unchanged.
      const resume = foundationVersion === 2
        ? {
            completedSections: Object.fromEntries(
              alreadyComplete.map((field) => [field, progressSections[field].content]),
            ),
            ...('schemaVersion' in progress && progress.synopsisSubmission
              ? { synopsisSubmission: progress.synopsisSubmission }
              : {}),
            ...('schemaVersion' in progress && progress.openingContract
              ? { openingContract: progress.openingContract }
              : {}),
          }
        : {
            prefill: buildResumePrefill(progress.sections, { mode: 'v1' }),
            resumeState: {
              alreadyComplete,
              activeField: snapshotActiveField,
              activeBuffer: snapshotActiveBuffer,
            },
          }

      const structuralOutput = requireArchitectOutput(
        await pipeline.streamArchitect(
          architectInput,
          callbacks,
          resume,
          signal,
        ),
        foundationVersion,
      )
      if (foundationVersion === 2) {
        const durableStructure = bookBibleDraftStore.readProgress(summary.path, draftIndex)
        if (!durableStructure) {
          throw new Error(`Draft ${draftIndex} progress disappeared before synopsis generation`)
        }
        assertArchitectCheckpointCandidateMatches(
          requireCompleteArchitectStructuralCheckpointCandidate(durableStructure),
          structuralOutput.content,
        )
      }
      try {
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            { status: 'generating' },
            broadcaster,
          )
          broadcaster(null, 'event:bookbible-run-stage', {
            runId,
            bookId,
            stage: 'synopsis',
          })
        }
        architectOutput = await completeArchitectOutputWithSynopsis(
          pipeline,
          {
            bookId: summary.bookId,
            bookTitle: summary.bookTitle,
            genre: summary.genre,
            platform: summary.platform,
            ...(summary.synopsis?.trim()
              ? { currentSynopsis: summary.synopsis.trim() }
                : {}),
            synopsisVersion: summary.synopsisVersion ?? 0,
            draftIndex,
            draftRevision: synopsisDraftRevision(draft),
          },
          structuralOutput,
          callbacks,
          signal,
          'schemaVersion' in progress
            && ARCHITECT_FIELDS_V2.every(
              (field) => progress.sections[field].status === 'complete',
            )
            ? progress.synopsisCandidateSet
            : undefined,
        )
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            { status: 'ready' },
            broadcaster,
          )
        }
      } catch (synopsisError) {
        architectOutput = structuralOutput
        if (foundationVersion === 2) {
          publishSynopsisGenerationState(
            summary.path,
            bookId,
            draftIndex,
            { status: 'error', message: SYNOPSIS_GENERATION_ERROR_MESSAGE },
            broadcaster,
          )
        }
        console.warn('Synopsis candidate generation failed; Architect structure retained:', synopsisError)
      }
    } catch (error) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      throw withToolCapableCandidates(error)
    }

    if (abortedRunIds.has(runId)) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      return { draftIndex }
    }

    try {
      const durableProgress = bookBibleDraftStore.readProgress(summary.path, draftIndex)
      if (!durableProgress) {
        throw new Error(`Draft ${draftIndex} progress disappeared before folding`)
      }
      // Re-bind returned content to pre-stream snapshot bytes for immutable
      // fields only; still compare against post-stream durableProgress so any
      // mid-resume drift of old complete fields fail-closes.
      const contentForCheckpoint = applyImmutableResumeV1Checkpoints(
        architectOutput.content,
        immutableV1CheckpointSnapshot,
      )
      assertArchitectCheckpointCandidateMatches(
        requireCompleteArchitectCheckpointCandidate(durableProgress),
        contentForCheckpoint,
      )
    } catch (error) {
      markGeneratingDraftStalledAndRefresh(summary.path, bookId, draftIndex, broadcaster)
      throw error
    }

    bookBibleDraftStore.foldProgress(summary.path, draftIndex)
    const foldedDraft = bookBibleDraftStore.read(summary.path, draftIndex)
    if (!foldedDraft) throw new Error(`Draft ${draftIndex} not found after folding progress`)
    const completedContent = attachArchitectRawResponse(
      foldedDraft.architectOutput,
      architectOutput.rawResponse,
    )
    bookBibleDraftStore.update(summary.path, draftIndex, {
      rawResponse: architectOutput.rawResponse,
      architectOutput: completedContent,
    })
    const reviewInput = applyArchitectFormatGate(
      summary.path,
      draftIndex,
      completedContent,
    )
    if (!reviewInput) {
      return { draftIndex }
    }
    // Foundation review has no start signal of its own: draft-created fires at
    // architect start and draft-audited only after review finishes, so without
    // this the renderer keeps showing the architect quiet ring through review.
    broadcaster(null, 'event:bookbible-run-stage', {
      runId,
      bookId,
      stage: 'reviewing',
    })
    const auditReport = await invokeFoundationReviewer(
      pipeline,
      toReviewerArchitectOutput(reviewInput, architectOutput.rawResponse),
      signal,
    )

    if (abortedRunIds.has(runId)) {
      return { draftIndex }
    }

    bookBibleDraftStore.update(summary.path, draftIndex, {
      auditReport,
      status: 'audited',
    })
    broadcaster(null, 'event:bookbible-draft-audited', {
      bookId,
      index: draftIndex,
      passed: auditReport.passed,
      totalScore: auditReport.totalScore,
    })
    triggerMarkerAfterAudit(bookId, summary.path, draftIndex, undefined, options)

    return { draftIndex }
  }, options)
}

function applyArchitectFormatGate(
  bookRoot: string,
  draftIndex: number,
  architectOutput: BookBibleDraftContent,
): BookBibleDraftContent | null {
  const gate = gateArchitectBookBible(architectOutput)
  const activeRevision = bookBibleDraftStore.read(bookRoot, draftIndex)?.activeRevision ?? 1

  if (gate.status === 'needs_input' || gate.status === 'invalid') {
    bookBibleDraftStore.updateRevisionFormatReport(
      bookRoot,
      draftIndex,
      activeRevision,
      gate.formatReport,
    )
    return null
  }

  bookBibleDraftStore.update(bookRoot, draftIndex, {
    architectOutput: gate.content,
    status: 'pending',
  })
  if (gate.status === 'repaired') {
    bookBibleDraftStore.updateRevisionFormatReport(
      bookRoot,
      draftIndex,
      activeRevision,
      gate.formatReport,
    )
  }
  return gate.content
}

/**
 * Workshop / re-review format gate for an existing revision.
 * needs_input/invalid → persist formatReport (content unchanged), skip
 * Reviewer/Marker by throwing BookBibleFormatGateError so the IPC/active-run
 * path surfaces failure (not silent success).
 * valid/repaired → persist canonical content when repaired; always refresh report.
 */
function applyWorkshopFormatGateToRevision(
  bookRoot: string,
  draftIndex: number,
  revision: number,
  content: BookBibleDraftEditableContent,
): BookBibleDraftEditableContent {
  const gate = gateWorkshopBookBible(content)
  if (gate.status === 'needs_input' || gate.status === 'invalid') {
    bookBibleDraftStore.updateRevisionFormatReport(
      bookRoot,
      draftIndex,
      revision,
      gate.formatReport,
    )
    throw new BookBibleFormatGateError(gate.status, gate.formatReport)
  }
  if (gate.status === 'repaired') {
    bookBibleDraftStore.patchRevision(bookRoot, draftIndex, revision, {
      content: gate.content,
      formatReport: gate.formatReport,
    })
  } else {
    bookBibleDraftStore.updateRevisionFormatReport(
      bookRoot,
      draftIndex,
      revision,
      gate.formatReport,
    )
  }
  return gate.content
}

function markGeneratingDraftStalledAndRefresh(
  bookRoot: string,
  bookId: string,
  draftIndex: number,
  broadcaster: typeof broadcast,
): void {
  const draft = bookBibleDraftStore.read(bookRoot, draftIndex)
  if (!draft || draft.status !== 'generating') return
  const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
  if (!progress) return
  bookBibleDraftStore.updateProgress(bookRoot, draftIndex, { stalled: true })
  broadcaster(null, 'event:bookbible-draft-created', {
    bookId,
    index: draftIndex,
  })
}


/**
 * writing-agents throws ArchitectToolsUnsupportedError with an empty candidate
 * list — it cannot see which models the user enabled. Only here can we name
 * them, and "switch to a model that supports tools" is useless advice without
 * the list.
 */
function withToolCapableCandidates(error: unknown): unknown {
  if (!(error instanceof ArchitectToolsUnsupportedError) || error.candidates.length > 0) {
    return error
  }
  const candidates: string[] = []
  for (const profile of providerStore.listWithKeys()) {
    if (!profile.isEnabled) continue
    for (const model of profile.models) {
      if (!model.enabled) continue
      let api: string | undefined
      try {
        api = buildRuntimeModelResolution(profile, model.slug).api
      } catch {
        // allow-silent-fallback: a profile we cannot even resolve is not a
        // model we should be recommending as the fix.
        continue
      }
      if (apiSupportsTools(api)) {
        candidates.push(`${profile.label}/${model.slug}`)
      }
    }
  }
  return new ArchitectToolsUnsupportedError(error.api, candidates)
}

function buildArchitectProgressCallbacks(
  bookRoot: string,
  bookId: string,
  draftIndex: number,
  broadcaster: typeof broadcast,
): ArchitectSectionCallbacks {
  let lastPartialWriteMs = 0
  return {
    onOpeningContractComplete: (contract) => {
      const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
      if (!progress || !('schemaVersion' in progress)) {
        throw new Error('Opening contract checkpoint requires Foundation V2')
      }
      bookBibleDraftStore.updateProgress(bookRoot, draftIndex, {
        activeField: null,
        rawPartial: '',
        trimmedPartial: '',
        openingContract: ArchitectOpeningContractSchema.parse(contract),
      })
    },
    onSynopsisComplete: (candidateSet, workset) => {
      const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
      if (!progress || !('schemaVersion' in progress)) {
        throw new Error('Synopsis checkpoint is only valid for a Foundation V2 draft')
      }
      bookBibleDraftStore.updateProgress(bookRoot, draftIndex, {
        activeField: null,
        rawPartial: '',
        trimmedPartial: '',
        synopsisCandidateSet: SynopsisCandidateSetV3Schema.parse(candidateSet),
        synopsisWorkset: SynopsisWorksetSchema.parse(workset),
      })
    },
    onSectionComplete: (checkpoint) => {
      const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
      if (!progress) return
      const allowedFields = 'schemaVersion' in progress
        ? ARCHITECT_FIELDS_V2
        : ARCHITECT_FIELDS_V1
      if (!(allowedFields as readonly ArchitectField[]).includes(checkpoint.field)) {
        throw new Error(`Architect checkpoint ${checkpoint.field} is invalid for this draft`)
      }
      bookBibleDraftStore.updateProgress(bookRoot, draftIndex, {
        activeField: null,
        rawPartial: '',
        trimmedPartial: '',
        sections: {
          ...progress.sections,
          [checkpoint.field]: {
            status: 'complete',
            content: checkpoint.content,
            completedAt: nowIso(),
          },
        },
      })
      broadcaster(null, 'event:bookbible-section-completed', {
        bookId,
        index: draftIndex,
        field: checkpoint.field,
        content: checkpoint.content,
      })
    },
    onPartialUpdate: (field, buffer, options) => {
      const now = Date.now()
      if (!options?.force && now - lastPartialWriteMs <= 5000) return
      lastPartialWriteMs = now
      const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
      if (!progress) return
      const mode = 'schemaVersion' in progress ? 'v2' : 'v1'
      const allowedFields = mode === 'v2' ? ARCHITECT_FIELDS_V2 : ARCHITECT_FIELDS_V1
      if (!(allowedFields as readonly ArchitectField[]).includes(field)) {
        throw new Error(`Architect partial ${field} is invalid for this draft`)
      }
      // V2 resumes by replaying accepted sections as tool results, so nothing
      // reads trimmedPartial there any more. The key stays (disk format is
      // frozen) but the value is pinned to '' rather than left as a plausible
      // prefix nobody validates. V1 still resumes from it.
      const trimmedPartial = mode === 'v1'
        ? trimSectionForResume(
            field as (typeof ARCHITECT_FIELDS_V1)[number],
            buffer,
            'v1',
          )
        : ''
      bookBibleDraftStore.updateProgress(bookRoot, draftIndex, {
        activeField: field,
        rawPartial: buffer,
        trimmedPartial,
        sections: {
          ...progress.sections,
          [field]: {
            status: 'partial',
            content: buffer,
          },
        },
      })
      // Shares the 5s throttle with the disk write on purpose: the write
      // frequency is what the throttle was sized for, and the unthrottled
      // semantic checkpoints below already carry the fine-grained updates.
      broadcaster(null, 'event:bookbible-section-progress', {
        bookId,
        index: draftIndex,
        field,
        buffer,
      })
    },
    onSemanticCheckpoint: (checkpoint) => {
      const progress = bookBibleDraftStore.readProgress(bookRoot, draftIndex)
      if (!progress || !('schemaVersion' in progress)) return
      const completedAt = nowIso()
      const semanticCheckpoints = [
        ...(progress.semanticCheckpoints ?? []).filter(
          (existing) => !(
            existing.target.cardId === checkpoint.target.cardId
            && existing.target.field === checkpoint.target.field
          ),
        ),
        {
          target: checkpoint.target,
          value: checkpoint.value,
          sectionBuffer: checkpoint.sectionBuffer,
          completedAt,
        },
      ]
      bookBibleDraftStore.updateProgress(bookRoot, draftIndex, {
        activeField: 'storyFrame',
        rawPartial: checkpoint.sectionBuffer,
        // V2 only: see onPartialUpdate — no reader left, pin to ''.
        trimmedPartial: '',
        semanticCheckpoints,
        sections: {
          ...progress.sections,
          storyFrame: {
            status: progress.sections.storyFrame.status === 'complete'
              ? 'complete'
              : 'partial',
            content: checkpoint.sectionBuffer,
          },
        },
      })
      // Unthrottled: one per settled field is exactly the granularity the
      // Draft Viewer needs to grow field by field.
      broadcaster(null, 'event:bookbible-section-progress', {
        bookId,
        index: draftIndex,
        field: 'storyFrame',
        buffer: checkpoint.sectionBuffer,
        target: checkpoint.target,
      })
    },
  }
}

interface RequiredArchitectOutput {
  readonly content: BookBibleDraftContent
  readonly rawResponse: string
}

function attachArchitectRawResponse(
  content: BookBibleDraftContent,
  rawResponse: string,
): BookBibleDraftContent {
  return isFoundationV2Content(content)
    ? content
    : { ...content, rawResponse }
}


function requireArchitectOutput(
  value: unknown,
  expectedVersion: 1 | 2,
): RequiredArchitectOutput {
  if (!isRecord(value)) {
    throw new Error('ArchitectAgent returned invalid output')
  }
  const rawResponse = requireOutputString(value.rawResponse, 'rawResponse')
  if (expectedVersion === 2) {
    if (value.foundationVersion !== 2) {
      throw new Error('ArchitectAgent returned V1 output for a V2 book')
    }
    const returnedDraft = FoundationDraftV2Schema.parse(value.draft)
    // Architect owns structure only. Strip any synopsis emitted by an older
    // combined prompt so the independently routed Synopsis agent is always the
    // sole source of reader-facing copy.
    const draft = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      opening_contract: returnedDraft.opening_contract,
      story_frame: returnedDraft.story_frame,
      volume_map: returnedDraft.volume_map,
      codex_entries: returnedDraft.codex_entries,
      pending_hooks: returnedDraft.pending_hooks,
    })
    const storyFrameDocument = StoryFrameDocumentV2Schema.parse(value.storyFrameDocument)
    const parsedStoryFrame = parseStoryFrameDocumentV2(draft.story_frame)
    if ('incomplete' in parsedStoryFrame.document) {
      throw new Error('ArchitectAgent V2 output contains an incomplete Story Frame')
    }
    if (
      requireOutputString(value.storyFrame, 'storyFrame') !== draft.story_frame
      || requireOutputString(value.volumeMap, 'volumeMap') !== draft.volume_map
      || requireOutputString(value.pendingHooks, 'pendingHooks') !== draft.pending_hooks
      || JSON.stringify(value.codexEntries) !== JSON.stringify(draft.codex_entries)
      || JSON.stringify(value.openingContract) !== JSON.stringify(draft.opening_contract)
      || JSON.stringify(storyFrameDocument) !== JSON.stringify(parsedStoryFrame.document)
    ) {
      throw new Error('ArchitectAgent V2 output and canonical draft disagree')
    }
    return {
      content: draft,
      rawResponse,
    }
  }
  if (value.foundationVersion !== undefined && value.foundationVersion !== 1) {
    throw new Error('ArchitectAgent returned non-V1 output for a V1 book')
  }
  const draft = FoundationDraftV1Schema.parse({
    storyFrame: requireOutputString(value.storyFrame, 'storyFrame'),
    volumeMap: requireOutputString(value.volumeMap, 'volumeMap'),
    roles: requireOutputString(value.roles, 'roles'),
    bookRules: requireOutputString(value.bookRules, 'bookRules'),
    pendingHooks: requireOutputString(value.pendingHooks, 'pendingHooks'),
  })
  return {
    content: { ...draft, rawResponse },
    rawResponse,
  }
}

function persistedFoundationContent(content: BookBibleDraftContent): FoundationDraft {
  if (isFoundationV2Content(content)) return parseFoundationContent(content)
  const { rawResponse: _rawResponse, ...v1 } = content
  return parseFoundationContent(v1)
}

/**
 * V1 checkpoint vs final-draft compare: per-field `.trim()` only.
 * Durable complete bytes can retain trailing padding while final
 * `extractSection` trims — avoid that narrow false-positive without
 * accepting body rewrites.
 */
function canonicalizeV1FoundationForCheckpointCompare(
  draft: FoundationDraftV1,
): FoundationDraftV1 {
  return FoundationDraftV1Schema.parse({
    storyFrame: draft.storyFrame.trim(),
    volumeMap: draft.volumeMap.trim(),
    roles: draft.roles.trim(),
    bookRules: draft.bookRules.trim(),
    pendingHooks: draft.pendingHooks.trim(),
  })
}

function captureImmutableV1CheckpointSnapshot(
  progressSections: Record<
    ArchitectField,
    { status: 'empty' | 'partial' | 'complete'; content: string }
  >,
  alreadyComplete: readonly ArchitectField[],
): ImmutableV1CheckpointSnapshot {
  const snapshot: Partial<Record<(typeof ARCHITECT_FIELDS_V1)[number], string>> = {}
  for (const field of alreadyComplete) {
    if (!(ARCHITECT_FIELDS_V1 as readonly string[]).includes(field)) continue
    const section = progressSections[field]
    if (section?.status !== 'complete') continue
    // Exact durable bytes at resume start — not re-read after stream.
    snapshot[field as (typeof ARCHITECT_FIELDS_V1)[number]] = section.content
  }
  return snapshot
}

/**
 * V1 resume only: re-bind returned draft fields that were already complete
 * before this resume to the pre-stream checkpoint snapshot. Fields completed
 * during this resume are absent from the snapshot and stay under
 * assertArchitectCheckpointCandidateMatches fail-closed. Fresh runs never call.
 * rawResponse is preserved for provider forensics.
 */
function applyImmutableResumeV1Checkpoints(
  returned: BookBibleDraftContent,
  snapshot: ImmutableV1CheckpointSnapshot,
): BookBibleDraftContent {
  if (isFoundationV2Content(returned)) return returned
  if (Object.keys(snapshot).length === 0) return returned

  const base = persistedFoundationContent(returned)
  if (isFoundationV2Content(base)) return returned
  const merged = FoundationDraftV1Schema.parse({
    ...base,
    ...snapshot,
  })
  return typeof (returned as { rawResponse?: unknown }).rawResponse === 'string'
    ? { ...merged, rawResponse: (returned as { rawResponse: string }).rawResponse }
    : merged
}

/**
 * V2 checkpoint vs final-draft compare: reuse detector canonicalizers so
 * trailing whitespace / codec-equivalent forms do not false-positive.
 * If a section cannot canonicalize, keep the raw value (real drift stays fail-closed).
 */
function canonicalizeV2FoundationForCheckpointCompare(
  draft: FoundationDraftV2,
): FoundationDraftV2 {
  const story = tryCompleteStoryFrameSection(draft.story_frame)
  const volume = tryCompleteVolumeMapSection(draft.volume_map)
  const hooks = tryCompletePendingHooksSection(draft.pending_hooks)
  const codex = tryCompleteCodexEntriesSection(
    JSON.stringify(draft.codex_entries, null, 2),
  )
  let codexEntries = draft.codex_entries
  if (codex.complete) {
    try {
      codexEntries = JSON.parse(codex.canonical) as FoundationDraftV2['codex_entries']
    } catch {
      // retain raw object when pretty-canonical is not re-parsable
    }
  }
  return FoundationDraftV2Schema.parse({
    schemaVersion: 2,
    ...(draft.synopsis !== undefined ? { synopsis: draft.synopsis } : {}),
    ...(draft.opening_contract !== undefined
      ? { opening_contract: draft.opening_contract }
      : {}),
    story_frame: story.complete ? story.canonical : draft.story_frame,
    volume_map: volume.complete ? volume.canonical : draft.volume_map,
    pending_hooks: hooks.complete ? hooks.canonical : draft.pending_hooks,
    codex_entries: codexEntries,
  })
}

function requireCompleteArchitectStructuralCheckpointCandidate(
  progress: DraftProgress,
): BookBibleDraftContent {
  if ('schemaVersion' in progress) {
    const incomplete = ARCHITECT_FIELDS_V2.filter(
      (field) => progress.sections[field].status !== 'complete',
    )
    if (incomplete.length > 0) {
      throw new Error(
        `Architect checkpoints incomplete before folding: ${incomplete.join(', ')}`,
      )
    }
    let codexEntries: unknown
    try {
      codexEntries = JSON.parse(progress.sections.codexEntries.content)
    } catch {
      throw new Error('Architect codexEntries checkpoint is not valid JSON')
    }
    if (!progress.openingContract) {
      throw new Error('Architect opening contract checkpoint is incomplete before folding')
    }
    return FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      opening_contract: progress.openingContract,
      story_frame: progress.sections.storyFrame.content,
      volume_map: progress.sections.volumeMap.content,
      codex_entries: codexEntries,
      pending_hooks: progress.sections.pendingHooks.content,
    })
  }

  const incomplete = ARCHITECT_FIELDS_V1.filter(
    (field) => progress.sections[field].status !== 'complete',
  )
  if (incomplete.length > 0) {
    throw new Error(
      `Architect checkpoints incomplete before folding: ${incomplete.join(', ')}`,
    )
  }
  return FoundationDraftV1Schema.parse({
    storyFrame: progress.sections.storyFrame.content,
    volumeMap: progress.sections.volumeMap.content,
    roles: progress.sections.roles.content,
    bookRules: progress.sections.bookRules.content,
    pendingHooks: progress.sections.pendingHooks.content,
  })
}

function requireCompleteArchitectCheckpointCandidate(
  progress: DraftProgress,
): BookBibleDraftContent {
  const structure = requireCompleteArchitectStructuralCheckpointCandidate(progress)
  if (!('schemaVersion' in progress)) return structure
  if (!isFoundationV2Content(structure)) {
    throw new Error('Foundation V2 progress produced a V1 checkpoint candidate')
  }
  return FoundationDraftV2Schema.parse({
    ...structure,
    ...(progress.synopsisCandidateSet
      ? { synopsis: progress.synopsisCandidateSet.candidates[0].text.trim() }
      : progress.synopsisSubmission
        ? { synopsis: progress.synopsisSubmission.text.trim() }
        : {}),
  })
}

function assertArchitectCheckpointCandidateMatches(
  checkpointCandidate: BookBibleDraftContent,
  returned: BookBibleDraftContent,
): void {
  const checkpointContent = persistedFoundationContent(checkpointCandidate)
  const returnedContent = persistedFoundationContent(returned)
  if (isFoundationV2Content(checkpointContent) && isFoundationV2Content(returnedContent)) {
    const normalizedCheckpoint = canonicalizeV2FoundationForCheckpointCompare(checkpointContent)
    const normalizedReturned = canonicalizeV2FoundationForCheckpointCompare(returnedContent)
    if (JSON.stringify(normalizedCheckpoint) !== JSON.stringify(normalizedReturned)) {
      throw new Error('Architect checkpoints disagree with the final returned draft')
    }
    return
  }
  if (!isFoundationV2Content(checkpointContent) && !isFoundationV2Content(returnedContent)) {
    const normalizedCheckpoint = canonicalizeV1FoundationForCheckpointCompare(checkpointContent)
    const normalizedReturned = canonicalizeV1FoundationForCheckpointCompare(returnedContent)
    const differing = (
      ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks'] as const
    ).filter((field) => normalizedCheckpoint[field] !== normalizedReturned[field])
    if (differing.length > 0) {
      throw new Error(
        `Architect checkpoints disagree with the final returned draft (${differing.join(', ')})`,
      )
    }
    return
  }
  if (JSON.stringify(checkpointContent) !== JSON.stringify(returnedContent)) {
    throw new Error('Architect checkpoints disagree with the final returned draft')
  }
}

function toReviewerArchitectOutput(
  content: BookBibleDraftContent,
  rawResponse: string | undefined,
): ArchitectOutput {
  if (isFoundationV2Content(content)) {
    const parsedStoryFrame = parseStoryFrameDocumentV2(content.story_frame)
    if ('incomplete' in parsedStoryFrame.document) {
      throw new Error('Cannot review an incomplete V2 Story Frame')
    }
    return {
      foundationVersion: 2,
      synopsis: content.synopsis ?? '',
      openingContract: ArchitectOpeningContractSchema.parse(content.opening_contract),
      storyFrame: content.story_frame,
      volumeMap: content.volume_map,
      pendingHooks: content.pending_hooks,
      codexEntries: content.codex_entries,
      storyFrameDocument: parsedStoryFrame.document,
      draft: FoundationDraftV2Schema.parse(content),
      rawResponse: rawResponse ?? '',
    } satisfies ArchitectOutputV2
  }
  return {
    storyFrame: content.storyFrame,
    volumeMap: content.volumeMap,
    roles: content.roles,
    bookRules: content.bookRules,
    pendingHooks: content.pendingHooks,
    rawResponse: rawResponse ?? content.rawResponse ?? '',
  }
}

function toRuntimeBookBibleProjection(
  content: BookBibleDraftEditableContent,
): Parameters<Pipeline['applyBookBibleDraftTransaction']>[0] {
  const architectOutput = toReviewerArchitectOutput(content, undefined)
  return {
    storyFrame: architectOutput.storyFrame,
    volumeMap: architectOutput.volumeMap,
    roles: architectRolesText(architectOutput),
    bookRules: architectBookRulesText(architectOutput),
    pendingHooks: architectOutput.pendingHooks,
  }
}

function requireOutputString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`ArchitectAgent output missing ${field}`)
  }
  return value
}

function requireActiveBook(bookId: string): CurrentBook {
  const current = bookManager.getCurrent()
  if (!current || current.summary.bookId !== bookId) {
    throw new Error(`No active book matching ${bookId}`)
  }
  return current
}

function extractArchitectOutput(
  patch: Awaited<
    ReturnType<Pipeline['createBook']>
  >['jsonDelta']['bookBiblePatch'],
): BookBibleDraftContent {
  if (!patch) {
    throw new Error('Architect proposal did not include bookBiblePatch')
  }
  return {
    storyFrame: requirePatchString(patch.storyFrame, 'storyFrame'),
    volumeMap: requirePatchString(patch.volumeMap, 'volumeMap'),
    roles: requirePatchString(patch.roles, 'roles'),
    bookRules: requirePatchString(patch.bookRules, 'bookRules'),
    pendingHooks:
      typeof patch.rawPendingHooks === 'string' ? patch.rawPendingHooks : '',
  }
}

function requirePatchString(value: string | undefined, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Architect proposal missing ${field}`)
  }
  return value
}

async function invokeFoundationReviewer(
  pipeline: Pipeline,
  architectOutput: ArchitectOutput,
  signal?: AbortSignal,
): Promise<BookBibleReviewResult> {
  const result = await pipeline.invokeFoundationReviewer(
    architectOutput,
    'original',
    signal,
  )
  if (!isBookBibleReviewResult(result)) {
    throw new Error('FoundationReviewer returned invalid review result')
  }
  return result
}

async function invokeRevisionRelevanceReviewer(
  pipeline: Pipeline,
  input: {
    parent: {
      dimensions: ReadonlyArray<{
        name: string
        score: number
        feedback: string
      }>
      overallFeedback: string
    }
    diffStats: ReadonlyArray<{
      field: WorkshopSectionId
      added: number
      removed: number
    }>
    child: BookBibleDraftContent
  },
  signal?: AbortSignal,
): Promise<{ passed: boolean; rationale: string }> {
  const reviewerOutput = toReviewerArchitectOutput(input.child, undefined)
  const structuralDiffStats = input.diffStats.filter(
    (
      stat,
    ): stat is {
      field: Exclude<WorkshopSectionId, 'synopsis'>
      added: number
      removed: number
    } => stat.field !== 'synopsis',
  )
  const result = await pipeline.invokeRevisionRelevanceReviewer({
    parent: input.parent,
    diffStats: structuralDiffStats,
    child: {
      storyFrame: reviewerOutput.storyFrame,
      volumeMap: reviewerOutput.volumeMap,
      roles: architectRolesText(reviewerOutput),
      bookRules: architectBookRulesText(reviewerOutput),
      pendingHooks: reviewerOutput.pendingHooks,
    },
  }, signal)
  return result as { passed: boolean; rationale: string }
}

function getMostRecentAuditFeedback(bookRoot: string): string | undefined {
  const index = bookBibleDraftStore.list(bookRoot)
  const newestFirst = [...index.drafts].sort((a, b) => b.index - a.index)
  for (const summary of newestFirst) {
    const draft = bookBibleDraftStore.read(bookRoot, summary.index)
    if (draft?.auditReport) return formatReviewFeedback(draft.auditReport)
  }
  return undefined
}

function formatReviewFeedback(report: BookBibleReviewResult): string {
  const lines = [
    `Total score: ${report.totalScore}`,
    `Passed: ${report.passed ? 'yes' : 'no'}`,
    `Overall feedback: ${report.overallFeedback}`,
    'Dimension feedback:',
    ...report.dimensions.map(
      (dimension) =>
        `- ${dimension.name}: ${dimension.score} - ${dimension.feedback}`,
    ),
  ]
  return lines.join('\n')
}

function isBookBibleReviewResult(
  value: unknown,
): value is BookBibleReviewResult {
  if (!isRecord(value)) return false
  return typeof value.passed === 'boolean'
    && typeof value.totalScore === 'number'
    && Number.isFinite(value.totalScore)
    && typeof value.overallFeedback === 'string'
    && Array.isArray(value.dimensions)
    && value.dimensions.every(isBookBibleReviewDimension)
}

function isBookBibleReviewDimension(
  value: unknown,
): value is BookBibleReviewResult['dimensions'][number] {
  if (!isRecord(value)) return false
  return typeof value.name === 'string'
    && typeof value.score === 'number'
    && Number.isFinite(value.score)
    && typeof value.feedback === 'string'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bridgeDraftEventsWithAuditAttemptTracking(
  recorder: RunRecorder,
): (event: PipelineDraftEvent) => void {
  const bridge = bridgeDraftEventsToRecorder(recorder)
  return (event) => {
    if (event.kind === 'draft-attempt' && event.status === 'committed') {
      activeAuditedDraftAttemptId = event.attemptId
    }
    bridge(event)
  }
}

function auditReportAttemptInput(): { attemptId?: string } {
  return activeAuditedDraftAttemptId !== undefined
    ? { attemptId: activeAuditedDraftAttemptId }
    : {}
}

function nowIso(): string {
  return new Date().toISOString()
}

function isPipelineAbortError(error: unknown): boolean {
  return error instanceof PipelineAbortError
    || (typeof error === 'object' && error !== null
      && (
        (error as { name?: unknown }).name === 'PipelineAbortError'
        || (error as { name?: unknown }).name === 'AbortError'
      ))
}

function resetPipelineForRetry(
  pipeline: Pipeline,
  runId: string,
  terminated: 'completed' | 'aborted' | 'errored',
): void {
  if (terminated === 'completed') return

  try {
    pipeline.resetAfterAbort()
  } catch (error) {
    console.warn('[pipeline] resetAfterAbort failed:', {
      runId,
      terminated,
      error,
    })
  }
}

/**
 * Clear the Writer-context launch fence only after the pipeline is idle or
 * terminal. Mid-run clears fail closed; hosts must reset/abort first.
 */
function clearWriterContextLaunchBinding(pipeline: Pipeline): void {
  const phase = pipeline.phase()
  if (phase !== 'idle' && phase !== 'completed' && phase !== 'failed') {
    pipeline.resetAfterAbort()
  }
  pipeline.setActiveRunId(null)
}

function activeRunKindToPhase(
  k: Exclude<ActiveRunKind, 'chapter'>,
): string {
  switch (k) {
    case 'bookbible-bootstrap': return 'bookbible:drafting'
    case 'bookbible-retry':     return 'bookbible:redrafting'
    case 'bookbible-reaudit':   return 'bookbible:reviewing'
    case 'bookbible-revise':    return 'bookbible:revising'
  }
}

/**
 * Caller-sourced recovery identity. runId/bookId come from IPC / book state;
 * chapter prefers the IPC-supplied chapter, then the in-memory liveRuns card.
 * Archive meta.chapter is never used — that would let a migrated pre-v0
 * archive self-attest chapter after restart (no LiveRun hydration).
 */
function recoveryExpectedIdentityFromCaller(input: {
  readonly runId: string
  readonly bookId: string
  readonly meta: RunMeta
  readonly chapter?: number
}): {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
} {
  if (input.chapter !== undefined) {
    return { runId: input.runId, bookId: input.bookId, chapter: input.chapter }
  }
  const card = liveRuns.list().runs.find((run) => run.id === input.runId)
  const cardChapter =
    card !== undefined
    && 'chapter' in card
    && typeof card.chapter === 'number'
      ? card.chapter
      : undefined
  if (cardChapter !== undefined) {
    return { runId: input.runId, bookId: input.bookId, chapter: cardChapter }
  }
  // Never fall back to archive meta.chapter — that lets a migrated pre-v0
  // archive self-attest chapter when no LiveRun card exists.
  throw Object.assign(
    new Error(
      'ABORTED_RESTART_REQUIRED: recovery chapter identity requires IPC chapter or a LiveRun registry card',
    ),
    { code: 'ABORTED_RESTART_REQUIRED' as const },
  )
}

function launchRecoveryRun(args: {
  readonly runId: string
  readonly meta: RunMeta
  readonly current: CurrentBook
  readonly dependencies: PipelineHandlerDependencies
  readonly resume: ChapterResumePlan
  readonly fromStage: PipelinePhase
  readonly previousAttempt: number
  readonly nextAttempt: number
  readonly preRunEvent:
    | { readonly kind: 'retry' }
    | { readonly kind: 'resume'; readonly degraded: boolean }
    | { readonly kind: 'gate' }
  /** Must come from IPC / book / registry context — never copied from archive meta alone. */
  readonly expected: {
    readonly runId: string
    readonly bookId: string
    readonly chapter: number
  }
}): void {
  const { runId, meta, expected } = args
  let recoveryBinding: {
    readonly mode: NonNullable<RunMeta['writerContextLaunchMode']>
    readonly archive: Phase1GuardrailSnapshot | undefined
  }
  try {
    recoveryBinding = bindWriterContextRecoveryBeforeArchiveReadV0({
      pipeline: args.current.pipeline,
      meta,
      expected,
      archive: writerContextRecoveryArchiveAuthority(
        (args.current.pipeline as unknown as PipelineInternals).runArchiveStore,
      ),
      readArchive: (binding) => {
        const store = createWriterContextBoundArchiveStoreV0(
          (args.current.pipeline as unknown as PipelineInternals).runArchiveStore,
          binding,
        )
        return latestPhase1GuardrailFromArchive(
          store,
          runId,
          expected.chapter,
        )
      },
    })
  } catch (error) {
    clearIdleRecoveryBinding(args.current.pipeline)
    throw error
  }
  const writerContextLaunchMode = recoveryBinding.mode
  const archivedPhase1Guardrail = recoveryBinding.archive
  const resume = archivedPhase1Guardrail === undefined
    ? args.resume
    : { ...args.resume, phase1Guardrail: archivedPhase1Guardrail }
  const controller = new AbortController()
  const startedAt = Date.now()
  activeRun = {
    runId,
    bookId: args.current.summary.bookId,
    kind: 'chapter',
    startedAt,
    lastOutputAt: startedAt,
    controller,
    chapter: meta.chapter,
    tag: meta.tag ?? null,
  }
  abortedRunIds.delete(runId)
  bookManager.markRunInFlight(true)
  // ch32 E24 Bug B: staging finished the chapter-write card (liveRuns.finish
  // → terminal status), and reviving the run without reviving the card left
  // the ConsolePanel on the blank 未有排场 state — the App-side "panel 罢工
  // fix" fallback only accepts registry cards in running/blocked. Re-upsert
  // the card for every recovery flavour (retry / resume / gate) before
  // binding, mirroring the fresh-run launch path.
  liveRuns.upsert({
    type: 'chapter-write',
    id: runId,
    bookId: args.current.summary.bookId,
    chapter: meta.chapter,
    status: 'running',
    startedAt: meta.startedAt,
  })
  liveRuns.bindPipeline(runId, args.current.pipeline, args.current.summary.bookId)

  let focusedWindow: BrowserWindow | null = null
  try {
    focusedWindow = BrowserWindow.getFocusedWindow()
      ?? BrowserWindow.getAllWindows()[0]
      ?? null
    const internals = args.current.pipeline as unknown as PipelineInternals
    const recorder = new RunRecorder({
      runId,
      chapter: meta.chapter,
      bookId: meta.bookId,
      store: internals.runArchiveStore,
      broadcast: (channel, payload) => broadcast(focusedWindow, channel, payload),
      startedAt: meta.startedAt,
      priorRecordingComplete: meta.recordingComplete,
      ...(meta.tag !== undefined ? { tag: meta.tag } : {}),
      ...(meta.modelOverride !== undefined ? { modelOverride: meta.modelOverride } : {}),
      writerContextLaunchMode,
    })
    args.current.pipeline.setStreamSink((delta) => recorder.record(delta))
    activeAuditedDraftAttemptId = undefined
    args.current.pipeline.setDraftEventSink(bridgeDraftEventsWithAuditAttemptTracking(recorder))
    activeRecorder = recorder
    if (args.preRunEvent.kind === 'retry') {
      recorder.reopenForRetry({
        stage: args.fromStage,
        previousAttempt: args.previousAttempt,
        nextAttempt: args.nextAttempt,
      })
    } else if (args.preRunEvent.kind === 'resume') {
      recorder.reopenForResume({
        stage: args.fromStage,
        attempt: args.nextAttempt,
        degraded: args.preRunEvent.degraded,
      })
    } else {
      internals.runArchiveStore.finalizeRun({
        runId,
        chapter: meta.chapter,
        bookId: meta.bookId,
        ...(meta.tag !== undefined ? { tag: meta.tag } : {}),
        ...(meta.modelOverride !== undefined ? { modelOverride: meta.modelOverride } : {}),
        writerContextLaunchMode,
        startedAt: meta.startedAt,
        status: 'running',
        recordingComplete: meta.recordingComplete,
      })
    }
  } catch (error) {
    bookManager.markRunInFlight(false)
    if (activeRun?.runId === runId) activeRun = null
    if (activeRecorder) activeRecorder = null
    activeAuditedDraftAttemptId = undefined
    try {
      args.current.pipeline.setStreamSink(null)
      clearWriterContextLaunchBinding(args.current.pipeline)
      args.current.pipeline.setDraftEventSink(null)
    } catch {
      // Best-effort cleanup; preserve the original setup failure.
    }
    try {
      const internals = args.current.pipeline as unknown as PipelineInternals
      internals.runArchiveStore.finalizeRun(meta)
    } catch {
      // Best-effort cleanup; preserve the original setup failure.
    }
    throw error
  }

  const runInput: BeginFullRunInput = {
    chapter: meta.chapter,
    ...(meta.tag !== undefined ? { tag: meta.tag as NonNullable<BeginFullRunInput['tag']> } : {}),
    ...(meta.modelOverride !== undefined ? { modelOverride: meta.modelOverride as NonNullable<BeginFullRunInput['modelOverride']> } : {}),
  }
  void runFullChapter(
    runId,
    runInput,
    args.current,
    focusedWindow,
    controller.signal,
    resume,
    meta.staged?.gateSurface,
    args.dependencies,
  ).finally(() => {
    bookManager.markRunInFlight(false)
    if (activeRun?.runId === runId) activeRun = null
  })
}

/**
 * Trailing run of deterministic (zero-LLM) synthesized rounds — input to
 * the consecutive-targeted fuse (Re-audit Strictness Fix §7): two trailing
 * synthesized rounds force the 3rd targeted resolution up to a scoped
 * regression. Counts from rounds[] so it survives resume rehydration.
 */
function countTrailingSynthesizedRounds(
  rounds: ReadonlyArray<{ readonly audit: AuditReport }>,
): number {
  let n = 0
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    if (rounds[i]?.audit.synthesized === true) n += 1
    else break
  }
  return n
}

export async function runFullChapter(
  runId: string,
  input: BeginFullRunInput,
  // SP-K T5 (luga MAJOR 1): the run's book is an explicit parameter — the
  // entire run executes against THIS book's pipeline/stores. runFullChapter
  // used to recapture bookManager.getCurrent() (entry + planner read-model +
  // chapter-save), which under free book switching / background recovery
  // would silently execute against whichever book the USER is looking at.
  book: CurrentBook,
  win: BrowserWindow | null,
  signal?: AbortSignal,
  resume?: ChapterResumePlan,
  stagedGateSurface?: unknown,
  dependencies: PipelineHandlerDependencies = {},
): Promise<void> {
  const startedAt = Date.now()
  const totalTokens: TokenTotals = { prompt: 0, completion: 0 }
  let totalCostUsd = 0
  let terminalTotals: RunTotals | null = null
  let errorReported = false
  let errorWasAbort = false
  let stagedInfo: RunStagedInfo | null = null
  let releasableProduct: { chapterTitle: string; chapterText: string } | null = null
  // Bug 2026-07-02: the background extraction chain is fire-and-forget until
  // the revise gate awaits it. When the run staged BEFORE the gate (audit
  // provider error), the orphan chain kept streaming and the retry relaunched
  // a second one — interleaved extractor/reconciler deltas in the transcript
  // plus an adoptProposal race against the retried run's state. The chain
  // gets its own linked controller so a staged teardown can kill it.
  let extractionChainPromise: Promise<void> | undefined
  const extractionChainAbort = new AbortController()
  if (signal?.aborted) extractionChainAbort.abort()
  else signal?.addEventListener('abort', () => extractionChainAbort.abort(), { once: true })

  const { summary, pipeline } = book
  const internals = pipeline as unknown as PipelineInternals
  const routeOverride = resolveFullRunRouteOverride(input.modelOverride)
  if (routeOverride) pipeline.setRouteOverrideForRun(routeOverride)
  const continuityGateResumePlan = isContinuityGateResumePlan(resume) ? resume : undefined
  const continuityGateResume = continuityGateResumePlan?.continuityGate
  const decisionGateResume = resume?.fromStage === 'awaiting_decisions'
  const fromOrdinal = resume ? stageOrdinal(resume.fromStage) : 0
  const shouldRun = (stage: PipelinePhase): boolean =>
    !resume || stageOrdinal(stage) >= fromOrdinal
  const resumeCheckpoints = resume
    ? internals.runArchiveStore.readCheckpoints(runId)
    : []
  const nextAttemptByProductKind = new Map<CheckpointProductKind, number>()
  const nextAttemptFor = (productKind: CheckpointProductKind): number => {
    // revise-loop v2: increment per productKind even within a single fresh
    // run, so each audit→revise→re-audit round writes a DISTINCT checkpoint
    // (audit-report attempt 1/2/3, revision-draft 1/2…) instead of clobbering
    // attempt-1. This keeps every round's draft on disk — the foundation for
    // "存最优稿 + 改坏可回退".
    const cached = nextAttemptByProductKind.get(productKind)
    const attempt = cached
      ?? (resume ? (latestCheckpoint(resumeCheckpoints, productKind)?.attempt ?? 0) + 1 : 1)
    nextAttemptByProductKind.set(productKind, attempt + 1)
    return attempt
  }

  const stageExitMeta = new Map<PipelinePhase, {
    model?: string
    tokens?: TokenTotals
    cost?: number
  }>()
  let activeStage: PipelinePhase | null = null
  // Component 5 v4: the background extraction chain invokes extractor/
  // reconciler OFF the phase machine — their llm.calls arrive while
  // activeStage is e.g. 'auditing'. Let their stage meta accumulate anyway;
  // the chain settle hook flushes the synthetic stage-exited.
  const OFF_PHASE_CHAIN_STAGES: ReadonlySet<string> = new Set(['extracting', 'reconciling'])
  const accumulateStageExit = (event: LlmCallEvent): void => {
    if (
      activeStage !== null
      && event.stage !== activeStage
      && !OFF_PHASE_CHAIN_STAGES.has(event.stage)
    ) return

    const meta = stageExitMeta.get(event.stage) ?? {}
    const model = event.route?.model
    if (model) meta.model = model
    if (event.tokens) {
      if (!meta.tokens) meta.tokens = { prompt: 0, completion: 0 }
      addTokens(meta.tokens, event)
    }
    if (event.cost !== undefined) {
      meta.cost = (meta.cost ?? 0) + event.cost
    }
    stageExitMeta.set(event.stage, meta)
  }
  const flushStageExit = (stage: PipelinePhase): void => {
    const meta = stageExitMeta.get(stage)
    if (!meta) return
    activeRecorder?.stageExited(stage, {
      ...(meta.model ? { model: meta.model } : {}),
      ...(meta.tokens ? { tokens: meta.tokens } : {}),
      ...(meta.cost !== undefined ? { cost: meta.cost } : {}),
    })
    stageExitMeta.delete(stage)
  }
  const flushPendingStageExits = (): void => {
    for (const stage of [...stageExitMeta.keys()]) {
      flushStageExit(stage)
    }
  }

  const unsubscribeLlm = internals.bus.on('llm.call', (event) => {
    if (event.chapter !== undefined && event.chapter !== input.chapter) return
    addTokens(totalTokens, event)
    totalCostUsd += event.cost ?? 0
    accumulateStageExit(event)
  })
  const unsubscribePhase = internals.bus.on('pipeline.transition', (event) => {
    flushStageExit(event.from)
    activeStage = event.to
    activeRecorder?.stageEntered(event.to, agentForPhase(event.to))
    if (activeRecorder) {
      activeRecorder.phaseChanged({ phase: event.to, chapter: event.chapter ?? null })
    } else {
      broadcast(win, 'event:pipeline-phase', {
        runId,
        phase: event.to,
        chapter: event.chapter ?? null,
      })
    }
  })
  const unsubscribeComposerContext = internals.bus.on(
    'pipeline.composerContext',
    (event) => {
      if (event.runId !== runId) return
      broadcast(win, 'event:composer-context', {
        runId: event.runId,
        sources: event.sources,
      })
    },
  )
  const unsubscribePhase1Guardrail = internals.bus.on(
    'pipeline.phase1Guardrail',
    (event) => {
      if (event.snapshot.runId !== runId) return
      activeRecorder?.phase1Guardrail(event.snapshot)
    },
  )
  const unsubscribeWriterContextLaunchTelemetry = internals.bus.on(
    'pipeline.writerContextLaunchTelemetry',
    (event) => {
      if (event.telemetry.runId !== runId) return
      activeRecorder?.writerContextLaunchTelemetry(event.telemetry)
    },
  )

  const reportPipelineError = (error: unknown): void => {
    errorReported = true
    releasableProduct = readReleasableProduct(error) ?? releasableProduct
    const phase = safePhase(pipeline)
    const message = messageFromUnknown(error)
    stagedInfo = makeStageErrorInfo(phase, message)
    broadcast(win, 'event:run-error', {
      runId,
      phase,
      message,
      retriable: isRetriableError(error),
    })
  }

  const readReleasableProduct = (
    error: unknown,
  ): { chapterTitle: string; chapterText: string } | null => {
    if (
      error instanceof ContractViolationError
      && error.releasable
      && isReleasableDraft(error.product)
    ) {
      return error.product
    }
    return null
  }

  const callPipeline = async <T>(
    operation: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await operation()
    } catch (error) {
      if (isPipelineAbortError(error)) {
        throw error
      }
      reportPipelineError(error)
      throw new ReportedPipelineError()
    }
  }

  const callPipelineSync = <T>(operation: () => T): T => {
    try {
      return operation()
    } catch (error) {
      reportPipelineError(error)
      throw new ReportedPipelineError()
    }
  }

  const recordCheckpoint = (
    stage: PipelinePhase,
    agent: string,
    productKind: CheckpointProductKind,
    productJson: unknown,
    productText?: string,
  ): void => {
    const attempt = nextAttemptFor(productKind)
    const productRef = productKind === 'continuity-patch-guard' || productKind === 'length-validation'
      ? `checkpoints/${stage}-${productKind}-attempt-${attempt}.json`
      : `checkpoints/${stage}-attempt-${attempt}.json`
    activeRecorder?.checkpoint({
      checkpoint: {
        runId,
        chapter: input.chapter,
        stage,
        agent,
        attempt,
        status: 'completed',
        productKind,
        productRef,
        startedAt: 0,
        endedAt: Math.max(0, Date.now() - startedAt),
      },
      productJson,
      ...(productText !== undefined ? { productText } : {}),
    })
  }

  let currentProposal: unknown = resume?.rehydrate.reconcilerProposal
  let currentAudit: AuditReport | undefined
  let currentReviseInput: ReviserInput | undefined
  let latestContinuityPatchGuard: ReviseGateContinuityPatchGuard | undefined
  const rounds: RoundSnapshot[] = []
  let currentIndex = -1

  try {
    if (needsBookBible(pipeline.runtimeState())) {
      throw new Error(
        'pipeline:begin-chapter-full-run: book has no bookBible — bootstrap via Architect Workshop first',
      )
    }

    const synopsisStore = new SynopsisStore(summary.path)
    if (input.chapter === 1 && !resume) {
      const synopsisSnapshot = synopsisStore.read('pre-chapter-one')
      if (synopsisSnapshot.state.phase !== 'canonical') {
        synopsisStore.advanceToCanonical({
          expectedVersion: synopsisSnapshot.state.activeVersion,
        })
        bookManager.refreshMetadataFromDisk?.(summary.bookId)
        broadcast(win, 'event:bookshelf-updated', undefined)
      }
    }
    const synopsisSnapshot = synopsisStore.read(
      input.chapter >= 1 ? 'canonical' : 'pre-chapter-one',
    )
    const expectedSynopsisVersion = synopsisSnapshot.state.activeVersion
    const openingContractTasks = synopsisStore.openingTasksForChapter(input.chapter)

    if (emitAbortIfRequested(runId, win, pipeline)) return

    const outlineDocForReadModel = await loadOutlineBridgeDocument(
      dependencies.outlineHandlers,
      summary.bookId,
      'begin-chapter-read-model',
    )
    callPipelineSync(() => {
      pipeline.setOutlineDocument(outlineDocForReadModel)
    })
    const stagedSource: StagedSource = !resume
      ? detectStagedSource(input, pipeline.runtimeState(), outlineDocForReadModel)
      : { source: 'none' }
    const staged = stagedSource.staged
    const outlinePlan = stagedSource.outlinePlan

    if (resume) {
      callPipelineSync(() => prepareWriterContextRecoveryBeforeRehydrateV0({
        pipeline,
        chapter: input.chapter,
        rehydrate: () => {
          pipeline.resetAfterAbort()
          if (continuityGateResume) {
            const continuityPipeline = pipeline as unknown as PipelineWithContinuity
            const storyConflicts = proposalStoryConflicts(
              continuityGateResumePlan.rehydrate.reconcilerProposal,
            )
            continuityPipeline.rehydrateContinuityGate({
              ...continuityGateResumePlan.rehydrate,
              ...(input.tag !== undefined ? { tag: input.tag as ChapterTag } : {}),
              continuityReview: continuityGateResume.review,
              preflightWarnings: storyConflicts.storyConflictWarnings,
            })
          } else {
            pipeline.rehydrateForRetry({
              ...resume.rehydrate,
              ...(input.tag !== undefined ? { tag: input.tag as ChapterTag } : {}),
            })
          }
          if (resume.phase1Guardrail !== undefined) {
            pipeline.rehydratePhase1GuardrailSnapshot(resume.phase1Guardrail)
          }
          rehydrateStoryConflictDecisionsFromGateSurface(pipeline, stagedGateSurface)
          rehydrateContinuityDelegationsFromGateSurface(runId, stagedGateSurface)
          if (resume.continuation) {
            ;(pipeline as PipelineWithResumeContinuation).setResumeContinuation(
              resume.continuation.partialOutput,
              resume.continuation.partialAttemptId ?? null,
            )
          }
        },
      }))
    } else if (staged) {
      callPipelineSync(() => {
        pipeline.skipPlanning(input.chapter, input.tag as ChapterTag | undefined)
        if (outlinePlan) {
          pipeline.applyStagedOutlineDelta({
            chapter: input.chapter,
            summaryAppends: [],
            summaryConsolidations: [],
            notes: [],
            stagedOutlineOps: { upsert: [outlinePlan.staged], setStatus: [] },
          })
        }
      })
    } else {
      callPipelineSync(() =>
        pipeline.beginChapter(input.chapter, input.tag as ChapterTag | undefined),
      )
    }

    // Restore the invariant before deciding whether writing itself is skipped.
    if (typeof summary.chapterWordCount === 'number' && summary.chapterWordCount > 0) {
      callPipelineSync(() =>
        pipeline.pinLengthContract(createDefaultLengthContract(summary.chapterWordCount)),
      )
    }

    if (emitAbortIfRequested(runId, win, pipeline)) return

    const runPlanning = shouldRun('planning') && stagedSource.source === 'none'
    const plannerOutput: PlannerOutput = runPlanning
      ? await callPipeline(
          () => {
            const state = pipeline.runtimeState()
            // SP-K T5: the planner reads THIS run's book — not UI focus.
            const readModel = buildNarrativeReadModel({
              state,
              codexEntries: book.codexStore.list(),
              ...(outlineDocForReadModel
                ? { outlineDocument: outlineDocForReadModel }
                : {}),
            })
            const plannerInput: PlannerInput = {
              ...buildPlannerInput(
                state,
                input.chapter,
                {
                ...(input.chapter > 1
                  ? previousChapterExcerpt(internals.snapshotStore, input.chapter)
                  : {}),
                ...(typeof summary.chapterWordCount === 'number' && summary.chapterWordCount > 0
                  ? { wordBudget: summary.chapterWordCount }
                  : {}),
                },
                readModel,
              ),
              openingContractTasks,
            }
            return pipeline.plan(plannerInput, signal) as Promise<PlannerOutput>
          },
        )
      : staged
        ? ({
            body: staged.memo,
            frontmatter: {
              chapter: staged.chapter,
              goal: staged.goal,
              isGoldenOpening: staged.isGoldenOpening,
              threadRefs: staged.threadRefs,
              wordBudget: staged.wordBudget,
            },
            rawResponse: stagedPlanTranscriptText(staged),
          } as PlannerOutput)
      : ({ body: resume?.products.memo ?? '' } as PlannerOutput)
    if (staged && !runPlanning) {
      // skipPlanning advances the state machine without an agent stream. Mirror
      // the already-approved plan into the run archive/event plane so the
      // Transcript planning board is populated instead of blank.
      activeRecorder?.record({
        stage: 'planning',
        agent: 'planner',
        kind: 'text',
        delta: plannerOutput.rawResponse,
      })
    }
    if (runPlanning || staged) {
      recordCheckpoint('planning', 'planner', 'plan', plannerOutput, plannerOutput.body)
    }

    const displayChapterTag = resolvePlannerDisplayChapterTag(
      plannerOutput.frontmatter,
      plannerOutput.chapterSpecCandidate,
      input.tag ?? staged?.chapterTag ?? activeRun?.tag,
      input.chapter,
    )
    if (activeRun?.runId === runId) {
      activeRun = { ...activeRun, tag: displayChapterTag ?? null }
    }

    if (emitAbortIfRequested(runId, win, pipeline)) return

    if (runPlanning) {
      callPipelineSync(() => pipeline.approvePlanMemo('system'))
      broadcast(win, 'event:gate-auto-approved', {
        runId,
        gate: 'plan',
        chapter: input.chapter,
      })
    } else if (staged) {
      broadcast(win, 'event:staged-outline-claimed', {
        runId,
        chapter: input.chapter,
      })
      callPipelineSync(() => pipeline.markStagedOutlineConsumed(input.chapter))
    }

    const composerInput: ComposerInput & { runId: string } = {
      runId,
      plan: plannerOutput,
      runtimeState: pipeline.runtimeState(),
      openingContractTasks,
    }
    const composerOutput: ComposerOutput = shouldRun('composing')
      ? await callPipeline(
          () => pipeline.compose(composerInput, signal) as Promise<ComposerOutput>,
        )
      : (resume?.products.composerOutput as ComposerOutput)
    if (shouldRun('composing')) {
      recordCheckpoint('composing', 'composer', 'composer-context', composerOutput)
    }

    if (emitAbortIfRequested(runId, win, pipeline)) return

    const writerInput: WriterInput = {
      context: composerOutput,
      memo: plannerOutput.body,
      targetWords: summary.chapterWordCount,
    }
    const writerOutput: WriterOutput = shouldRun('writing')
      ? await callPipeline(
          () => pipeline.write(writerInput, signal) as Promise<WriterOutput>,
        )
      : ({
          chapterTitle: resume?.products.chapterTitle ?? '',
          chapterText: resume?.products.chapterText ?? '',
        } as WriterOutput)
    if (shouldRun('writing')) {
      recordCheckpoint('writing', 'writer', 'chapter-draft', writerOutput, writerOutput.chapterText)
      recordCheckpoint('writing', 'length-validator', 'length-validation', pipeline.currentLengthValidation())
    }

    if (emitAbortIfRequested(runId, win, pipeline)) return

    // Audit Token Economy v1 (spec §7): audit-first critical path. The audit
    // runs straight on the draft; extract/reconcile moved to the approve
    // path below — state writes happen once, on the audited final text.
    // currentProposal (hoisted at the top) and the candidates mirror are
    // seeded from resume products only; fresh runs derive both at approve.
    let currentExtractorCandidates: unknown = resume?.products.extractorCandidates

    // ── Component 5 v4 (spec §7.1): streaming-watchdog flow on normal
    // chapters. 大CA-due chapters keep the v3 shape (post-release
    // extraction; that conflict gate IS 小CA, later placement).
    const watchdogFlow = !pipeline.isContinuityAuditDue()
    const extractionWorkspace = new ExtractionWorkspace()
    let latestRevisingText: string | undefined
    const watchdogQueue = new FeedDogQueue({
      ...(signal ? { signal } : {}),
      processor: async (batch) => {
        // Degraded chain / stray memos outside a round: nothing to edit —
        // the repair lane (or post extraction on 大CA chapters) re-derives
        // everything from scratch anyway.
        if (!extractionWorkspace.hasOpenScratch()) return
        const scratchProposal = extractionWorkspace.scratchProposal()
        if (!scratchProposal) return
        const clips = buildWatchdogClips(batch, latestRevisingText ?? effectiveChapterText)
        const out = (await pipeline.dispatchStandalone({
          agent: 'reconciler-watchdog',
          stage: 'revising',
          chapter: input.chapter,
          input: {
            chapterNumber: input.chapter,
            memos: batch,
            clips,
            extractionSlice: renderExtractionSlice(scratchProposal, batch),
          },
          ...(signal ? { signal } : {}),
        })) as { ops: never[]; parseWarnings: string[] }
        const applied = extractionWorkspace.applyEdits(out.ops)
        if (out.parseWarnings.length > 0 || applied.rejected.length > 0) {
          console.warn('[watchdog] degraded increments:', {
            runId,
            parseWarnings: out.parseWarnings,
            rejected: applied.rejected.map((r) => r.reason),
          })
        }
      },
      onError: (err) => {
        console.warn('[watchdog] batch failed; 小CA re-check remains the backstop:', {
          runId,
          error: messageFromUnknown(err),
        })
      },
    })
    if (!decisionGateResume && watchdogFlow && pipeline.extractionChainState().status === 'idle'
      && pipeline.phase() !== 'applying' && pipeline.phase() !== 'completed') {
      extractionChainPromise = callPipeline(() =>
        pipeline.runExtractionChain(
          {
            chapterNumber: input.chapter,
            chapterTitle: writerOutput.chapterTitle,
            chapterText: writerOutput.chapterText,
          },
          extractionChainAbort.signal,
        ),
      ).then(() => {
        const adopted = pipeline.pendingProposalView()
        if (pipeline.extractionChainState().status === 'fresh' && adopted !== undefined) {
          // canonProposal mirrors the chain's adopted pendingProposal so
          // watchdog rounds edit the same delta the gate validates.
          extractionWorkspace.seed(pipeline.latestExtractorCandidatesView(), adopted)
          currentExtractorCandidates = pipeline.latestExtractorCandidatesView()
          currentProposal = adopted
        }
        // Off-phase stages get no pipeline.transition — synthesize their
        // stage-exited (with accumulated llm meta) so the review board's
        // extractor/reconciler blocks stop spinning 思考中 forever.
        for (const stage of ['extracting', 'reconciling'] as const) {
          if (stageExitMeta.has(stage)) flushStageExit(stage)
          else activeRecorder?.stageExited(stage, {})
        }
      })
    }

    let effectiveChapterText = writerOutput.chapterText
    let forcedRunFromResume = resume?.fromStage === 'revising'
    let forcedReviseInput = forcedRunFromResume
      ? reviseInputFromRecovery(resume?.recoveryReviseInput)
      : undefined
    // revise-loop: append-only history of every round produced this run.
    // "回到上一稿" steps one round back (multi-level — survives a revert because
    // a subsequent revise re-appends), and "回到最优稿" jumps to the highest-
    // scoring round. currentIndex points at the live round.
    type ContinuitySidecarJob = {
      token: CandidateToken
      preflightWarnings: StoryConflictWarning[]
      promise: Promise<{ attached: boolean }>
    }
    if (resume) {
      // Rebuild the draft history from disk so 回到上一稿 / 回到最优稿 survive a
      // restart/resume — the in-memory rounds[] would otherwise start empty,
      // which is why the revert affordance vanished after a restart. Drop the
      // last rehydrated round: the current draft is re-derived fresh by the
      // resumed stages below and (re-)appended by seedRound after audit.
      const priorEvents = internals.runArchiveStore.readEvents(runId)
      const rehydrated = rehydrateRounds(priorEvents, (ref) =>
        internals.runArchiveStore.readCheckpointProduct(runId, ref),
      )
      rounds.push(...rehydrated.slice(0, -1))
      currentIndex = rounds.length - 1
    }
    // Component 5 v3: 大CA is candidate-blind — it reviews the historical
    // range and needs nothing from extract/reconcile, so it launches at
    // round 1 in parallel with the first audit and races the gate exactly
    // like before. The token is text-hash based (no proposal exists yet);
    // its verdict is range-scoped and survives revisions and reverts.
    const startContinuitySidecar = (
      roundIndex: number,
      opts?: { forcedOnly?: boolean },
    ): ContinuitySidecarJob | undefined => {
      const continuityPipeline = pipeline as unknown as PipelineWithContinuity
      const forced = continuityPipeline.consumeContinuityReauditRequest()
      if (!forced && (opts?.forcedOnly === true || !pipeline.isContinuityAuditDue())) {
        return undefined
      }
      const storyConflicts = proposalStoryConflicts(currentProposal)
      const preflightWarnings = [...storyConflicts.storyConflictWarnings]
      const token = buildChapterCandidateToken({
        runId,
        roundIndex,
        chapterIndex: input.chapter,
        proposal: currentProposal,
        chapterText: effectiveChapterText,
      })
      callPipelineSync(() => {
        continuityPipeline.setCurrentCandidateToken(token)
        continuityPipeline.preselectAuditDecision('approve', token)
      })
      return {
        token,
        preflightWarnings,
        promise: callPipeline(() =>
          continuityPipeline.runContinuitySidecar(token, preflightWarnings, signal),
        ),
      }
    }
    let continuitySidecarMonitor: Promise<void> | undefined
    const monitorContinuitySidecar = async (
      job: ContinuitySidecarJob,
    ): Promise<void> => {
      const continuityPipeline = pipeline as unknown as PipelineWithContinuity
      let sidecarPromise = job.promise
      for (;;) {
        const sidecarResult = await sidecarPromise
        const gatePending = continuityGateIsPending(pipeline)
        if (!sidecarResult.attached && !gatePending) {
          throw new Error('Continuity sidecar did not attach to the current candidate')
        }
        refreshReviseGateContinuityState(runId, win, pipeline)
        if (!gatePending) return

        const decision = await waitForContinuityGate(runId, win, pipeline, input.chapter)
        refreshReviseGateContinuityState(runId, win, pipeline)
        if (decision === 'abort' || emitAbortIfRequested(runId, win, pipeline)) return
        if (decision === 'retry') {
          sidecarPromise = callPipeline(() =>
            continuityPipeline.runContinuitySidecar(
              job.token,
              job.preflightWarnings,
              signal,
            ),
          )
          refreshReviseGateContinuityState(runId, win, pipeline)
          continue
        }
        return
      }
    }
    const ensureContinuitySidecarMonitor = (job: ContinuitySidecarJob): Promise<void> => {
      if (!continuitySidecarMonitor) {
        continuitySidecarMonitor = monitorContinuitySidecar(job).catch((error) => {
          if (errorReported || abortedRunIds.has(runId)) return
          errorReported = true
          broadcast(win, 'event:run-error', {
            runId,
            phase: safePhase(pipeline),
            message: messageFromUnknown(error),
            retriable: isRetriableError(error),
          })
        })
      }
      return continuitySidecarMonitor
    }

    // ── audit + user-driven revise loop (Bug 3+4 fix) ─────────────────
    // Each audit is followed by a decision gate. Choosing "run" revises
    // with THIS audit's block+warn issues via an audit-driven mode, then
    // re-audits per the verification scope and loops back to the gate — so
    // a still-failing revised draft can never be silently approved.
    // Component 5 v3: 大CA launches HERE, in parallel with the first audit
    // (candidate-blind, range-scoped) and races the gate exactly as before.
    let continuitySidecar = !forcedRunFromResume && !continuityGateResume
      ? startContinuitySidecar(rounds.length)
      : undefined
    if (shouldRun('auditing') && pipeline.phase() === 'awaiting_review') {
      callPipelineSync(() => pipeline.auditOnly())
    }
    // Word-count governance (chapter-end/self-repair overhaul): every fresh
    // audit report is re-governed from the actual count — inject/refresh/
    // resolve the deterministic wc-001 first-priority issue. The resume
    // branch is NOT wrapped: the rehydrated report was governed when recorded.
    currentAudit = shouldRun('auditing')
      ? applyWordCountIssue(
          await auditChapter(
            pipeline,
            input,
            writerOutput.chapterTitle,
            effectiveChapterText,
            plannerOutput.body,
            openingContractTasks,
            callPipeline,
            signal,
            undefined,
            displayChapterTag,
          ),
          effectiveChapterText,
          summary.chapterWordCount,
        )
      : applyWordCountIssue(
          resume?.rehydrate.auditReport as AuditReport,
          effectiveChapterText,
          summary.chapterWordCount,
        )
    if (currentAudit === undefined) {
      throw new Error('pipeline:runFullChapter: missing audit report for revise gate')
    }
    if (shouldRun('auditing')) {
      activeRecorder?.auditReport(currentAudit, auditReportAttemptInput())
      recordCheckpoint('auditing', 'auditor', 'audit-report', currentAudit)
    }

    const seedRound = (): void => {
      // Audit Token Economy v1: rounds carry (text, audit) — plus, on the
      // v4 watchdog flow, the extraction canon snapshot so 回到上一稿
      // restores extraction state by swap, never by reverse edits.
      const audit = currentAudit
      if (audit === undefined) return
      const extraction = watchdogFlow ? extractionWorkspace.snapshot() : undefined
      rounds.push({
        chapterText: effectiveChapterText,
        audit,
        ...(extraction !== undefined ? { extraction } : {}),
      })
      currentIndex = rounds.length - 1
    }
    const restoreRound = (index: number): void => {
      const snap = rounds[index]
      if (!snap) return
      const restoredAudit = applyWordCountIssue(
        snap.audit,
        snap.chapterText,
        summary.chapterWordCount,
      )
      callPipelineSync(() => pipeline.loadRevisionSnapshot({ ...snap, audit: restoredAudit }))
      effectiveChapterText = snap.chapterText
      currentAudit = restoredAudit
      if (watchdogFlow && snap.extraction !== undefined) {
        extractionWorkspace.restore(snap.extraction)
        const restored = extractionWorkspace.canonProposal()
        if (restored !== undefined && pipeline.pendingProposalView() !== undefined) {
          currentProposal = callPipelineSync(() =>
            pipeline.replacePendingProposal(restored),
          )
        }
      }
      currentIndex = index
      // A restore selects a new exact current candidate even though its text
      // originated in an older round. Persist that choice in event order so a
      // staged retry/crash cannot recover the later discarded revision.
      recordCheckpoint(
        'revising',
        'revision-restore',
        'revision-draft',
        { revisedText: snap.chapterText },
        snap.chapterText,
      )
      recordCheckpoint('auditing', 'revision-restore', 'audit-report', restoredAudit)
      recordCheckpoint(
        'revising',
        'length-validator',
        'length-validation',
        pipeline.currentLengthValidation(),
      )
    }
    seedRound() // current round (round 0 on a fresh run; resumed draft on resume)

    const settleResumedContinuityGate = async (): Promise<boolean> => {
      const continuityPipeline = pipeline as unknown as PipelineWithContinuity
      for (;;) {
        const decision = await waitForContinuityGate(runId, win, pipeline, input.chapter)
        if (decision === 'abort' || emitAbortIfRequested(runId, win, pipeline)) {
          return false
        }
        if (decision !== 'retry') {
          return true
        }
        const storyConflicts = proposalStoryConflicts(currentProposal)
        const result = await callPipeline(() =>
          continuityPipeline.runContinuityGate(
            [...storyConflicts.storyConflictWarnings],
            signal,
          ),
        )
        if (!result.blocked) return true
      }
    }

    const runRevisionRound = async (reviseInput: ReviserInput): Promise<void> => {
      currentReviseInput = reviseInput
      // Component 5 v4: open the round's extraction scratch + arm the
      // feed-dog sink so per-edit entity-impact memos stream into the
      // coalescing queue while the reviser is still working. A chain that
      // never went fresh has no scratch — the sink stays off and the
      // repair lane re-derives extraction wholesale.
      const watchdogActive =
        watchdogFlow && extractionWorkspace.hasCanon() && !extractionWorkspace.hasOpenScratch()
      // Ch28 backstop bookkeeping: entities the dog actually got fed this
      // round (declared per-edit or via the whole-round fallback), plus the
      // round's starting text for the changed-region anchor.
      const roundStartText = effectiveChapterText
      const roundFedEntities = new Set<string>()
      if (watchdogActive) {
        extractionWorkspace.begin(rounds.length)
        pipeline.setFeedDogSink((draft, liveText) => {
          latestRevisingText = liveText
          for (const entity of draft.entities) roundFedEntities.add(entity)
          watchdogQueue.enqueue(stampFeedDogMemo(draft, rounds.length))
        })
      }
      let reviserOutput: ReviserOutput
      try {
        reviserOutput = await callPipeline(
          () => pipeline.revise(reviseInput, signal) as Promise<ReviserOutput>,
        )
      } catch (error) {
        if (watchdogActive) {
          pipeline.setFeedDogSink(undefined)
          extractionWorkspace.discard() // dead round — scratch edits die with it
        }
        // currentReviseInput intentionally stays SET on a throw: the staging
        // machinery captures it as recoveryReviseInput so a retry replays
        // the originally selected issue subset (P6-3c Ship 3 contract).
        throw error
      }
      currentReviseInput = undefined
      if (watchdogActive) {
        pipeline.setFeedDogSink(undefined)
        // Whole-round fallback (store-less / instruct paths): the reviser
        // self-report rides the output instead of the tool host.
        for (const impact of reviserOutput.entityImpacts ?? []) {
          for (const entity of impact.entities) roundFedEntities.add(entity)
          watchdogQueue.enqueue({ ...impact, roundIndex: rounds.length })
        }
        // Ch28 field bug (2026-06-12): a round that fixes a fact-level 小CA
        // issue (e.g. inserting the missing transition) may declare no
        // entityImpact — the dog starves, extraction never updates, and the
        // deterministic re-check re-flags the same warning forever. Selected
        // 小CA warnings whose subject got no memo are force-fed from the
        // warning itself + the round's changed text region.
        const selectedIssueIds = new Set(
          (reviseInput.issues ?? []).map((issue) => issue.id),
        )
        for (const warning of pipeline.currentStoryConflictWarnings()) {
          if (!selectedIssueIds.has(`smallca:${warning.id}`)) continue
          if (roundFedEntities.has(warning.subject)) continue
          const anchor = changedRegionAnchor(roundStartText, reviserOutput.revisedText)
          watchdogQueue.enqueue(
            stampFeedDogMemo(synthesizeSmallCaMemoDraft(warning, anchor), rounds.length),
          )
        }
      }
      effectiveChapterText = reviserOutput.revisedText
      latestRevisingText = reviserOutput.revisedText
      recordCheckpoint('revising', 'reviser', 'revision-draft', reviserOutput, reviserOutput.revisedText)
      recordCheckpoint('revising', 'length-validator', 'length-validation', pipeline.currentLengthValidation())
      latestContinuityPatchGuard = toReviseGateContinuityPatchGuard(
        reviserOutput.continuityPatchGuard,
      )
      if (reviserOutput.continuityPatchGuard !== undefined) {
        const continuityPatchGuard: ContinuityPatchGuardResult = reviserOutput.continuityPatchGuard
        recordCheckpoint(
          'revising',
          'reviser',
          'continuity-patch-guard',
          continuityPatchGuard,
        )
      }
      if (emitAbortIfRequested(runId, win, pipeline)) return

      // Component 5 v4: drain the dog before the gate — queue empty ∧ round
      // published ⇒ scratch merges into canon ⇒ deterministic 小CA re-check
      // rewrites the proposal's conflict surface for the next gate showing.
      if (watchdogActive) {
        await watchdogQueue.idle()
        if (emitAbortIfRequested(runId, win, pipeline)) return
        if (extractionWorkspace.hasOpenScratch()) {
          extractionWorkspace.publish()
          const merged = extractionWorkspace.canonProposal()
          // Guard mirrors restoreRound above: on a RESUMED run the pipeline's
          // pendingProposal was cleared at staging (resetAfterAbort) or never
          // seeded on a rehydrated instance, while the workspace scratch was
          // restored from checkpoints — replacePendingProposal would throw
          // 'chain never seeded' and stage the run as stage-error (field bug
          // 2026-07-03, run 1b8feb29). Skip the deterministic re-check; the
          // merged canon still lives in the workspace for later rounds.
          if (merged !== undefined && pipeline.pendingProposalView() !== undefined) {
            currentProposal = callPipelineSync(() =>
              pipeline.replacePendingProposal(merged),
            )
          }
        }
      }

      // Audit Token Economy v1: revise rounds are revise → scoped re-audit
      // only. No per-round extract/reconcile (approve path) and no per-round
      // CA sidecar (runs once against the accepted final candidate).
      callPipelineSync(() => pipeline.auditOnly())
      // Spec §3: scope the re-audit by the verification level the revise
      // derived. targeted → no LLM call, deterministic evidence-verbatim
      // 核销; regression → module union of the selected issues; full →
      // unchanged 5-module audit.
      const scope = pipeline.verificationScope()
        ?? { level: 'full_audit' as const, modules: [] }
      const previousAudit = currentAudit
      let effectiveScope = scope
      if (scope.level === 'targeted') {
        // Re-audit Strictness Fix §5.1/§7: two deterministic escalations a
        // targeted resolution can't opt out of — a near-total rewrite
        // (span-guard) and a 3rd consecutive zero-LLM round (fuse). Both
        // re-scope to the selected issues' module union via resolveAuditScope
        // (which itself escalates unmappable selections to full).
        const ratio = computeReplacementRatio(reviseInput.chapterText, effectiveChapterText)
        const consecutiveSynthesized = countTrailingSynthesizedRounds(rounds)
        if (ratio > SPAN_PRESERVATION_THRESHOLD || consecutiveSynthesized >= 2) {
          effectiveScope = resolveAuditScope('full_regression_scan', reviseInput.issues ?? [])
        }
      }
      if (effectiveScope.level === 'targeted') {
        if (previousAudit === undefined) {
          throw new Error(
            'pipeline:runRevisionRound: targeted round without a previous audit report',
          )
        }
        // Governed before installation: synthesizeTargetedAudit drops the
        // evidence-less wc-001 "on trust" — applyWordCountIssue re-injects
        // or resolves it from the actual revised count.
        const synthesized = applyWordCountIssue(
          synthesizeTargetedAudit(
            previousAudit,
            reviseInput.issues ?? [],
            effectiveChapterText,
          ),
          effectiveChapterText,
          summary.chapterWordCount,
        )
        currentAudit = callPipelineSync(() =>
          pipeline.installSynthesizedAudit(synthesized),
        )
      } else {
        const scoped =
          effectiveScope.level === 'full_regression_scan' && effectiveScope.modules.length > 0
        const fresh = await auditChapter(
          pipeline,
          input,
          writerOutput.chapterTitle,
          effectiveChapterText,
          plannerOutput.body,
          openingContractTasks,
          callPipeline,
          signal,
          scoped ? effectiveScope.modules : undefined,
          displayChapterTag,
        )
        // Re-audit Strictness Fix §4: a subset re-audit merges with the
        // previous report — modules it didn't run keep their issues.
        currentAudit = applyWordCountIssue(
          scoped && previousAudit !== undefined
            ? mergeScopedReaudit(previousAudit, fresh, effectiveScope.modules, effectiveChapterText)
            : fresh,
          effectiveChapterText,
          summary.chapterWordCount,
        )
      }
      activeRecorder?.auditReport(currentAudit, auditReportAttemptInput())
      recordCheckpoint('auditing', 'auditor', 'audit-report', currentAudit)
      seedRound() // append the freshly revised round → currentIndex = end
    }

    // Opening-contract misses are not another optional picker suggestion.
    // Give the existing Reviser loop one automatic repair round before the
    // user gate. A miss that survives this round remains a visible block and
    // can only advance via an explicit force-accept at the gate.
    if (!resume && shouldRun('auditing')) {
      const contractIssues = currentAudit.issues.filter(
        (issue) =>
          issue.severity === 'block'
          && issue.module === 'memo-compliance'
          && issue.dimension === '简介契约',
      )
      if (contractIssues.length > 0) {
        broadcast(win, 'event:log', makeLogLine(
          'info',
          `opening contract: ${contractIssues.length} 个到期项未兑现，进入自动回修`,
        ))
        await runRevisionRound({
          mode: 'auto',
          issues: contractIssues,
          chapterText: effectiveChapterText,
          chapterNumber: input.chapter,
          chapterTitle: writerOutput.chapterTitle,
          chapterMemo: plannerOutput.body,
        })
      }
    }

    // Audit Token Economy v1: a run staged inside the approve path already
    // carries an accepted draft — skip the revise gate, go straight back to
    // the approve-path stages below.
    const resumedIntoApprovePath =
      resume !== undefined && !decisionGateResume && fromOrdinal > stageOrdinal('revising')
    if (continuityGateResume) {
      const settled = await settleResumedContinuityGate()
      if (!settled) return
    } else if (!resumedIntoApprovePath) {
      for (;;) {
      // v3: the range-scoped sidecar persists across revise rounds (its
      // verdict is candidate-blind). Lazy start covers resume paths that
      // skipped the round-1 launch; once started it is never restarted —
      // a forced re-audit request (delegation) stays unconsumed here and
      // is honored by the post-accept verification pass instead.
      if (!forcedRunFromResume && !continuitySidecar) {
        continuitySidecar = startContinuitySidecar(currentIndex)
      }
      const sidecarForGate = continuitySidecar
      if (sidecarForGate && continuityGateIsPending(pipeline)) {
        void ensureContinuitySidecarMonitor(sidecarForGate)
      }
      // Component 5 v4: the gate waits for the 小CA verdict before showing
      // (boss design: revise AND accept both wait). Broadcast a non-actionable
      // pending gate first so awaiting_decisions never looks like a missing UI.
      const view = reviseGateView(rounds, currentIndex)
      const gateAuditSummary = buildAuditGateSummary(currentAudit, view.prev, view.best)
      const gateReviseIssues = toReviseIssueDigests([
        ...currentAudit.issues,
        ...userIssuesFor(runId),
      ])
      if (watchdogFlow && extractionChainPromise) {
        const chainState = pipeline.extractionChainState()
        if (chainState.status === 'running') {
          publishReviseGatePayload(
            runId,
            win,
            buildReviseGatePayload(
              runId,
              input.chapter,
              pipeline,
              gateAuditSummary,
              gateReviseIssues,
              currentProposal,
              pipeline.isContinuityAuditDue(),
              latestContinuityPatchGuard,
              { status: 'pending', conflicts: chainState.conflicts },
            ),
          )
        }
        await extractionChainPromise
        if (emitAbortIfRequested(runId, win, pipeline)) return
      }
      let gateDecision: GateDecision
      if (forcedRunFromResume) {
        gateDecision = 'run'
      } else {
        // v4: on normal chapters the proposal DOES exist during gate rounds
        // (background chain) — passing it lights up the StoryConflictCards
        // conflict gate alongside the picker (boss 2026-06-12: 跟大CA对齐,
        // 改本章 sends the conflict into the picker instead of auto-listing
        // smallca entries). 大CA chapters keep the v3 shape: currentProposal
        // is still undefined at gate time there, cards stay dark, and the
        // post-release conflict gate remains the authority.
        const chainState = pipeline.extractionChainState()
        const gatePromise = waitForReviseGate(
            runId,
            win,
            input.chapter,
            pipeline,
            gateAuditSummary,
            gateReviseIssues,
            currentProposal,
            pipeline.isContinuityAuditDue(),
            latestContinuityPatchGuard,
            watchdogFlow
              ? {
                  status: chainState.status === 'fresh'
                    ? 'fresh'
                    : chainState.status === 'running' ? 'pending' : 'degraded',
                  conflicts: chainState.conflicts,
                }
              : undefined,
          )
        if (sidecarForGate) {
          const first = await Promise.race([
            gatePromise.then((decision) => ({ kind: 'gate' as const, decision })),
            sidecarForGate.promise.then(() => ({ kind: 'sidecar' as const })),
          ])
          if (first.kind === 'sidecar') {
            void ensureContinuitySidecarMonitor(sidecarForGate)
            gateDecision = await gatePromise
          } else {
            gateDecision = first.decision
          }
        } else {
          gateDecision = await gatePromise
        }
      }
      forcedRunFromResume = false

      if (gateDecision === 'abort' || emitAbortIfRequested(runId, win, pipeline)) {
        return
      }
      if (gateDecision === 'revert') {
        // 回到上一稿: step to the chronologically previous round. Append-only —
        // nothing is dropped, so reverting then revising re-appends a round and
        // the affordance comes back (the bug this fixes).
        if (currentIndex > 0) restoreRound(currentIndex - 1)
        latestContinuityPatchGuard = undefined
        clearUserIssues(runId)
        continue
      }
      if (gateDecision === 'revert-best') {
        // 回到最优稿: jump straight to the highest-scoring round so far.
        const best = pickBestRoundIndex(rounds)
        if (best >= 0 && best !== currentIndex) restoreRound(best)
        latestContinuityPatchGuard = undefined
        clearUserIssues(runId)
        continue
      }
      const isRun =
        gateDecision === 'run' ||
        (typeof gateDecision === 'object' && gateDecision.kind === 'run')
      if (!isRun) {
        break // 'skip' → accept the current draft
      }
      if (forcedReviseInput) {
        const reviseInput = forcedReviseInput
        forcedReviseInput = undefined
        await runRevisionRound(reviseInput)
        clearUserIssues(runId)
        continue
      }
      const pickedIds =
        typeof gateDecision === 'object' && gateDecision.kind === 'run'
          ? gateDecision.selectedIssueIds
          : undefined

      const userIssues = userIssuesFor(runId)
      // 小CA conflicts enter the pool only via the conflict card's 改本章
      // (setUserIssue with a smallca:-prefixed id) — userIssues carries them.
      const issuePool = [...currentAudit.issues, ...userIssues]
      const selectedReviseIssues =
        pickedIds && pickedIds.length > 0
          ? issuePool.filter((issue) => pickedIds.includes(issue.id))
          : selectReviseIssues(currentAudit.issues)
      const continuityPatchIssues = continuityPatchUserIssuesFor(runId)
      const selectedIds = new Set(selectedReviseIssues.map((issue) => issue.id))
      const reviseIssues = [
        ...selectedReviseIssues,
        ...continuityPatchIssues.filter((issue) => !selectedIds.has(issue.id)),
      ]
      if (reviseIssues.length === 0) {
        const lengthValidation = pipeline.currentLengthValidation(effectiveChapterText)
        if (lengthValidation.coverage === 'AVAILABLE' && !lengthValidation.valid) {
          throw new Error(
            `LENGTH_FAIL: revise action has no deterministic repair issue for current candidate`,
          )
        }
        break // nothing actionable (audit clean) → accept
      }
      if (continuityPatchIssues.some((issue) =>
        reviseIssues.some((selected) => selected.id === issue.id),
      )) {
        const continuityPipeline = pipeline as unknown as PipelineWithContinuity
        continuityPipeline.requestContinuityReauditForNextCandidate()
        // The delegated issues are now reviser input and the stale CA state was
        // just cleared. Tear the round-1 gate down so the re-audit owns the next
        // decision point (ghost-gate + soft-lock fix):
        //  1. release the parked waitForContinuityGate so its monitor exits
        //     ('approve' here has no pipeline side effects — the pending review
        //     it guarded is already void) instead of dangling on a resolver
        //     whose accept/skip actions would throw against cleared state,
        //  2. drop the resolver + replay payload so window reloads cannot
        //     resurrect the ghost gate,
        //  3. reset the sidecar job + monitor locals so the loop's lazy start
        //     relaunches the CA on the revised candidate (consuming the forced
        //     re-audit request instead of deferring it past an unreachable
        //     post-accept pass),
        //  4. broadcast the cleared gate so the renderer stops rendering the
        //     round-1 verdict.
        const parkedResolver = pendingContinuityGates.get(runId)
        clearPendingContinuityGate(runId)
        parkedResolver?.('approve')
        continuityDelegations.delete(runId)
        continuitySidecar = undefined
        continuitySidecarMonitor = undefined
        broadcastContinuityGateState(runId, win, pipeline, input.chapter)
      }

      const reviseInput: ReviserInput = {
        mode: 'auto',
        issues: reviseIssues,
        chapterText: effectiveChapterText,
        chapterNumber: input.chapter,
        chapterTitle: writerOutput.chapterTitle,
        chapterMemo: plannerOutput.body,
      }
      await runRevisionRound(reviseInput)
      clearUserIssues(runId)
      // loop back → show the gate again with the fresh audit (+ trend / best)
      }
    }

    // ── Approve path ───────────────────────────────────────────────────
    // Component 5 v4: on the watchdog flow with a fresh chain, the proposal
    // was built round-1 and incrementally maintained — accept applies it
    // directly and the chapter ends (no post-processing segment). The block
    // below remains as (a) the 大CA-chapter v3 shape and (b) the degraded-
    // chain repair lane: extract → reconcile from checkpoints → conflict
    // gate (= 小CA, later placement) → apply.
    if (emitAbortIfRequested(runId, win, pipeline)) return
    const chainFresh =
      watchdogFlow && pipeline.extractionChainState().status === 'fresh'
        && pipeline.pendingProposalView() !== undefined
    if (chainFresh) {
      currentProposal = pipeline.pendingProposalView()
    }
    if (!chainFresh
      && pipeline.phase() !== 'applying' && pipeline.phase() !== 'completed') {
      if (
        shouldRun('extracting')
        || (currentExtractorCandidates === undefined && currentProposal === undefined)
      ) {
        currentExtractorCandidates = await extractChapter(
          pipeline,
          input.chapter,
          writerOutput.chapterTitle,
          effectiveChapterText,
          callPipeline,
          signal,
        )
        recordCheckpoint('extracting', 'extractor', 'extractor-output', currentExtractorCandidates)
      }
      if (emitAbortIfRequested(runId, win, pipeline)) return
      if (shouldRun('reconciling') || currentProposal === undefined) {
        currentProposal = await reconcileChapter(
          pipeline,
          input.chapter,
          currentExtractorCandidates as ExtractorOutput,
          callPipeline,
          signal,
        )
        recordCheckpoint('reconciling', 'reconciler', 'reconciler-proposal', currentProposal)
      }
      if (emitAbortIfRequested(runId, win, pipeline)) return
      if (pipeline.phase() !== 'awaiting_decisions') {
        callPipelineSync(() => pipeline.returnToDecisions())
      }

      // v3 delegation-verify: a forced re-audit request (delegate-to-reviser)
      // could not be honored mid-loop — fresh preflight signals only exist
      // after the post-accept extraction. Run the verification 大CA pass
      // here, with the new proposal's signals; forcedOnly guards against
      // double-running the round-1 range review.
      const verifySidecar = startContinuitySidecar(currentIndex, { forcedOnly: true })
      if (verifySidecar) {
        await monitorContinuitySidecar(verifySidecar)
        if (emitAbortIfRequested(runId, win, pipeline)) return
        // settled-but-present reviews (all block/warn accepted) proceed;
        // a genuinely unsettled gate stages the run for later takeover.
        if (!continuitySettledForReviseGate(pipeline, pipeline.isContinuityAuditDue())) {
          return
        }
        confirmSettledSidecarDecisionIfNeeded(pipeline)
      }
      if (emitAbortIfRequested(runId, win, pipeline)) return
    }

    const chapterApprovalDelta = (currentProposal as StatePatchProposal | undefined)?.jsonDelta
    let approvedState: RuntimeState
    if (pipeline.phase() === 'applying' || pipeline.phase() === 'completed') {
      approvedState = pipeline.runtimeState()
    } else {
      approvedState = callPipelineSync(() => pipeline.approve('system'))
      // P9·CONTRACT: one batch codex-changed after durable approve success.
      const changedIds =
        typeof (pipeline as { getLastApproveCodexChangedIds?: () => string[] })
          .getLastApproveCodexChangedIds === 'function'
          ? (pipeline as { getLastApproveCodexChangedIds: () => string[] }).getLastApproveCodexChangedIds()
          : []
      if (changedIds.length > 0) {
        broadcast(win, 'event:codex-changed', {
          bookId: summary.bookId,
          changedIds,
          reason: 'batch',
        })
      }
    }
    const reinforce = flushReadUsageAtApprove(summary.bookId, approvedState, input.chapter)
    if (reinforce) {
      const reinforced = applyDelta(approvedState, reinforce)
      callPipelineSync(() => {
        const approvedSnapshot = internals.snapshotStore.get(input.chapter)
        if (!approvedSnapshot) {
          throw new Error(
            `PM-4 reinforcement: approved snapshot missing for chapter ${input.chapter}`,
          )
        }
        internals.snapshotStore.commit({
          ...approvedSnapshot,
          truth: reinforced,
        })
        internals.state = reinforced
      })
    }
    if (openingContractTasks.length > 0) {
      const assessments = currentAudit.openingContractAssessments
        ?? openingContractTasks.map((task) => ({
          promiseId: task.promiseId,
          status: task.currentStatus,
        }))
      synopsisStore.recordOpeningContractChapter({
        chapter: input.chapter,
        expectedSynopsisVersion,
        assessments,
        forcedAcceptPromiseIds: unmetDueOpeningPromiseIds(
          openingContractTasks,
          assessments,
        ),
      })
      bookManager.refreshMetadataFromDisk?.(summary.bookId)
      broadcast(win, 'event:bookshelf-updated', undefined)
    }
    const storyConflicts = proposalStoryConflicts(currentProposal)
    broadcast(win, 'event:gate-auto-approved', {
      runId,
      gate: 'chapter-proposal',
      chapter: input.chapter,
      storyConflictWarnings: storyConflicts.storyConflictWarnings,
      riskBrief: storyConflicts.riskBrief,
    })

    const consolidateResult = await maybeConsolidate(
      runId,
      input.chapter,
      pipeline,
      win,
      callPipeline,
      callPipelineSync,
      signal,
    )
    if (consolidateResult !== null) {
      recordCheckpoint(
        pipeline.phase(),
        'consolidator',
        'consolidation-proposal',
        consolidateResult,
      )
    }

    // SP-K T5: the chapter file lands in THIS run's book directory — under
    // free switching, getCurrent() here could be a DIFFERENT book.
    const chapterPath = path.join(
      book.summary.path,
      '.swarm',
      'chapters',
      String(input.chapter).padStart(4, '0'),
      'text.md',
    )

    broadcast(win, 'event:chapter-saved', {
      chapter: input.chapter,
      path: chapterPath,
    })
    const approveOutlineDoc = await loadOutlineBridgeDocument(
      dependencies.outlineHandlers,
      summary.bookId,
      'chapter-approve',
    )
    if (approveOutlineDoc && dependencies.outlineHandlers) {
      const wordCount = countChapterTextCharacters(effectiveChapterText)
      const chapterSummary = chapterApprovalDelta?.summaryAppends.find(
        (item) =>
          item.chapter === input.chapter &&
          (item.kind === undefined || item.kind === 'chapter') &&
          item.coversRange === undefined,
      )
      const approvedTitle = chapterSummary?.title?.trim() || writerOutput.chapterTitle?.trim()
      const approvedOutlineDoc = applyChapterApproval(approveOutlineDoc, input.chapter, wordCount, {
        createIfMissing: true,
        ...(chapterSummary !== undefined ? { summary: chapterSummary } : {}),
        ...(approvedTitle ? { title: approvedTitle } : {}),
      })
      const summaryWrite = writeApprovedSummariesToOutline(
        approvedOutlineDoc,
        chapterApprovalDelta,
        consolidateResult?.jsonDelta,
      )
      const updatedOutlineDoc = summaryWrite.doc
      if (updatedOutlineDoc !== approveOutlineDoc) {
        try {
          await dependencies.outlineHandlers.persistBridgeUpdate(
            summary.bookId,
            updatedOutlineDoc,
            win?.webContents,
          )
          callPipelineSync(() => {
            pipeline.setOutlineDocument(updatedOutlineDoc)
          })
        } catch (error) {
          console.warn('[pipeline] outline bridge persist failed:', {
            bookId: summary.bookId,
            chapter: input.chapter,
            error,
          })
        }
      }
    }
    const completedTotals = makeRunTotals(startedAt, totalTokens, totalCostUsd)
    terminalTotals = completedTotals
    broadcast(win, 'event:run-completed', {
      runId,
      chapter: input.chapter,
      chapterPath,
      durationMs: completedTotals.durationMs,
      totalTokens: completedTotals.tokens,
      totalCostUsd: completedTotals.cost,
    })
  } catch (error) {
    if (isPipelineAbortError(error)) {
      errorWasAbort = true
      stagedInfo = makeCancelledStagedInfo(safePhase(pipeline))
    } else if (!(error instanceof ReportedPipelineError) && !errorReported) {
      errorReported = true
      releasableProduct = readReleasableProduct(error) ?? releasableProduct
      const phase = safePhase(pipeline)
      const message = messageFromUnknown(error)
      stagedInfo = makeStageErrorInfo(phase, message)
      broadcast(win, 'event:run-error', {
        runId,
        phase,
        message,
        retriable: isRetriableError(error),
      })
    }
  } finally {
    pipeline.setRouteOverrideForRun(undefined)
    const shouldStage = terminalTotals === null
    if (shouldStage && (errorWasAbort || abortedRunIds.has(runId))) {
      stagedInfo ??= makeCancelledStagedInfo(safePhase(pipeline))
    } else if (shouldStage) {
      stagedInfo ??= makeStageErrorInfo(
        safePhase(pipeline),
        errorReported ? 'pipeline run failed' : 'pipeline run stopped before completion',
      )
    }
    const terminated: 'completed' | 'staged' = shouldStage ? 'staged' : 'completed'
    const totals = terminalTotals ?? makeRunTotals(startedAt, totalTokens, totalCostUsd)
    if (terminated === 'staged' && extractionChainPromise !== undefined) {
      const cancelled = errorWasAbort || abortedRunIds.has(runId)
      let drained = false
      if (!cancelled) {
        // ch32 E24 Bug A: on a stage error (e.g. audit 503) let the in-flight
        // background chain FINISH before we finalize — its products adopt into
        // this pipeline instance and land in the B3 cache, so the retry
        // re-enters with chainState=fresh/cache-hit instead of re-running the
        // extractor from scratch (observed: full 7k-thinking rerun per retry).
        // The drain cap is a stuck-provider backstop; the per-agent watch
        // hard caps settle the promise long before it in practice.
        drained = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), EXTRACTION_DRAIN_CAP_MS)
          void extractionChainPromise!.catch(() => {}).finally(() => {
            clearTimeout(timer)
            resolve(true)
          })
        })
      }
      if (!drained) {
        // User cancel — or a chain still pending after the drain cap: kill
        // the orphan before archiving. It must not keep streaming into a
        // future retry's recorder nor adopt its proposal into the retried
        // run's state. The chain never rejects (runExtractionChain catches
        // internally); the timeout is a backstop against a provider that
        // ignores its AbortSignal.
        extractionChainAbort.abort()
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 10_000)
          void extractionChainPromise!.catch(() => {}).finally(() => {
            clearTimeout(timer)
            resolve()
          })
        })
      }
    }
    flushPendingStageExits()
    pipeline.setStreamSink(null)
    // Capture live gate surfaces BEFORE clearing the Writer-context launch
    // fence. clearWriterContextLaunchBinding may resetAfterAbort() → idle, and
    // buildContinuityGatePayload reads pipeline.phase() into the archived
    // continuityGate — capturing after the clear would stamp phase:'idle' into
    // coexisting/continuity staged surfaces (Task 19 abort-order regression).
    // Fence revoke lives in the inner `finally` so finalize/attach/materialize/
    // stage throws cannot leave an ended run's launch binding alive (fail-open).
    pipeline.setDraftEventSink(null)
    activeAuditedDraftAttemptId = undefined
    if (terminated === 'staged' && releasableProduct) {
      const attempt = (
        latestCheckpoint(
          internals.runArchiveStore.readCheckpoints(runId),
          'chapter-draft',
        )?.attempt ?? 0
      ) + 1
      activeRecorder?.checkpoint({
        checkpoint: {
          runId,
          chapter: input.chapter,
          stage: 'writing',
          agent: 'writer',
          attempt,
          status: 'failed',
          productKind: 'chapter-draft',
          productRef: `checkpoints/writing-attempt-${attempt}.json`,
          startedAt: 0,
          endedAt: Math.max(0, Date.now() - startedAt),
        },
        productJson: releasableProduct,
        productText: releasableProduct.chapterText,
      })
      if (stagedInfo && !stagedInfo.availableActions.includes('release')) {
        stagedInfo = {
          ...stagedInfo,
          availableActions: [...stagedInfo.availableActions, 'release'],
        }
      }
    }
    try {
      if (terminated === 'completed') {
        activeRecorder?.finalize('completed', totals)
      } else {
        const info = stagedInfo ?? makeStageErrorInfo(
          safePhase(pipeline),
          'pipeline run stopped before completion',
        )
        const infoWithRecoverySurface = attachRevisingRecoverySurface(
          info,
          currentReviseInput,
        )
        const infoWithCoexistingSurface = attachCoexistingGateSurface(
          infoWithRecoverySurface,
          pipeline,
          runId,
          input.chapter,
          currentAudit,
          currentProposal,
          rounds,
          currentIndex,
          latestContinuityPatchGuard,
        )
        const infoWithReviseSurface = attachReviseGateSurface(
          infoWithCoexistingSurface,
          pipeline,
          runId,
          input.chapter,
          currentAudit,
          currentProposal,
          rounds,
          currentIndex,
          latestContinuityPatchGuard,
        )
        let infoWithGateSurface = attachContinuityGateSurface(
          infoWithReviseSurface,
          pipeline,
          runId,
          input.chapter,
        )
        // Keep the launch fence bound through materializeWritingPartial + stage:
        // bind-before-read permits archive/draft reads while bound. Today
        // materialize uses the raw RunArchiveStore (readEvents) + DraftStore
        // writes, but staging still happens under the ended run's authority
        // window; revoke only after those complete (or throw) via finally.
        if (infoWithGateSurface.phase === 'writing' && !releasableProduct) {
          activeRecorder?.flushPending()
          const materialized = materializeWritingPartial(
            internals.runArchiveStore,
            internals.draftStore,
            runId,
            input.chapter,
          )
          if (materialized) {
            infoWithGateSurface = { ...infoWithGateSurface, ...materialized }
          }
        }
        if (activeRecorder) {
          activeRecorder.stage(infoWithGateSurface, totals)
        } else {
          broadcast(win, 'event:run-staged', {
            runId,
            chapter: input.chapter,
            ...infoWithGateSurface,
          })
        }
      }
    } catch (error) {
      // Fence revoke is already guaranteed by the inner `finally` below — this
      // catch exists so a snapshot/finalize throw cannot propagate out of the
      // OUTER finally and skip markRunInFlight / liveRuns.finish / emitRunEnded
      // / unsubscribe* / gate clears. Mark the card failed so a swallowed
      // archive/gate snapshot error cannot report as a clean 'done'.
      errorReported = true
      console.warn('[pipeline] terminal gate/archive snapshot failed:', { runId, error })
    } finally {
      try {
        clearWriterContextLaunchBinding(pipeline)
      } catch {
        // Best-effort fence revoke; do not skip activeRecorder cleanup.
      }
      activeRecorder = null
    }
    // P6-3c fix: a staged chapter run archives its evidence (above) but MUST
    // release the shared pipeline state machine back to idle. runFullChapter
    // previously left the pipeline mid-phase (e.g. 'writing' / 'auditing'), so
    // the NEXT beginChapter() threw "only allowed at idle" and the new chapter
    // immediately re-staged ("creates a new staged instance"). Ship-1 has no
    // resume, so the preserved mid-phase state is unused; the durable staged
    // record lives in the RunArchiveStore independent of this reset.
    if (terminated === 'staged') {
      try {
        pipeline.resetAfterAbort()
      } catch (error) {
        console.warn('[pipeline] resetAfterAbort after stage failed:', { runId, error })
      }
    }
    // P3-2-1.5 BC1: clear active state BEFORE broadcasting event:run-ended.
    // Without this, renderer's pipeline:status refresh reads stale activeRun
    // and the chip sticks on the last phase. Mirrors fix in runWithActiveRun.
    // (Outer handler .finally also clears activeRun + markRunInFlight; both
    // are idempotent via the runId guard, so duplicate is safe.)
    bookManager.markRunInFlight(false)
    if (activeRun?.runId === runId) activeRun = null
    abortedRunIds.delete(runId)
    liveRuns.finish(
      runId,
      (errorReported || errorWasAbort) ? 'failed' : 'done',
      ...(errorReported && !errorWasAbort ? ['chapter run failed'] : []),
    )
    // SP-K T3: a terminal run releases its pipeline binding (card stays for
    // kanban history); a STAGED run keeps it — its gate is still adjudicable.
    // Once the book has no bindings left, its background instance is evicted.
    if (terminated !== 'staged') {
      liveRuns.unbindPipeline(runId)
      bookManager.releaseIfUnbound(summary.bookId)
    }
    emitRunEnded(runId, 'chapter', win, terminated)
    unsubscribeLlm()
    unsubscribePhase()
    unsubscribeComposerContext()
    unsubscribePhase1Guardrail()
    unsubscribeWriterContextLaunchTelemetry()
    clearUserIssues(runId)
    clearPendingReviseGate(runId)
    clearPendingContinuityGate(runId)
    clearSeededGateDecision(runId)
  }
}

async function extractChapter(
  pipeline: Pipeline,
  chapter: number,
  chapterTitle: string,
  chapterText: string,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
  signal?: AbortSignal,
): Promise<ExtractorOutput> {
  const extractorInput: ExtractorInput = {
    chapterNumber: chapter,
    chapterTitle,
    chapterText,
  }
  return callPipeline(
    () => pipeline.extract(extractorInput, signal) as Promise<ExtractorOutput>,
  )
}

async function reconcileChapter(
  pipeline: Pipeline,
  chapter: number,
  candidates: ExtractorOutput,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
  signal?: AbortSignal,
): Promise<unknown> {
  const reconcilerInput: ReconcilerInput = {
    chapterNumber: chapter,
    candidates,
    currentTruth: pipeline.runtimeState(),
  }
  const result = await callPipeline(() => pipeline.reconcile(reconcilerInput, signal))
  return result ?? { applied: true }
}

async function auditChapter(
  pipeline: Pipeline,
  input: BeginFullRunInput,
  chapterTitle: string,
  chapterText: string,
  memo: string,
  openingContractTasks: readonly OpeningContractTask[],
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
  signal?: AbortSignal,
  // Audit Token Economy v1: explicit re-audit module subset (regression
  // scan). undefined → first-audit behavior, full profile + auto-upgrade.
  modules?: ReadonlyArray<AuditModule>,
  displayChapterTag?: string,
): Promise<AuditReport> {
  const parsedDisplayTag = displayChapterTag === undefined
    ? undefined
    : ChapterTagSchema.safeParse(displayChapterTag)
  const auditorInput: AuditorInput = {
    chapterNumber: input.chapter,
    chapterTitle,
    chapterText,
    memo,
    currentTruth: pipeline.runtimeState(),
    profile: 'full',
    openingContractTasks,
    ...(parsedDisplayTag?.success ? { chapterTag: parsedDisplayTag.data } : {}),
    ...(modules !== undefined && modules.length > 0 ? { modules } : {}),
  }
  return callPipeline(
    () => pipeline.audit(auditorInput, signal) as Promise<AuditReport>,
  )
}

function unmetDueOpeningPromiseIds(
  tasks: readonly OpeningContractTask[],
  assessments: NonNullable<AuditReport['openingContractAssessments']>,
): string[] {
  const assessmentById = new Map(
    assessments.map((assessment) => [assessment.promiseId, assessment] as const),
  )
  return tasks.flatMap((task) => {
    if (!task.due && !task.overdue) return []
    const status = assessmentById.get(task.promiseId)?.status ?? task.currentStatus
    return openingPromiseStatusAtLeast(status, task.targetStatus)
      ? []
      : [task.promiseId]
  })
}

async function waitForReviseGate(
  runId: string,
  win: BrowserWindow | null,
  chapter: number,
  pipeline: Pipeline,
  auditReport: AuditGateSummary,
  reviseIssues: ReviseIssueDigest[],
  currentProposal: unknown,
  continuityAuditDue: boolean,
  continuityPatchGuard?: ReviseGateContinuityPatchGuard,
  smallCa?: { status: 'fresh' | 'pending' | 'degraded'; conflicts: number },
): Promise<GateDecision> {
  // SP-D Fatal1: check for a seeded decision (staged resolve fusion).
  // If present, consume it immediately — no park, no broadcast, no new resolver.
  const seed = seededGateDecisions.get(runId)
  if (seed && seed.gate === 'revise') {
    seededGateDecisions.delete(runId)
    return seed.decision as GateDecision
  }
  return new Promise<GateDecision>((resolve) => {
    pendingReviseGates.set(runId, resolve)
    publishReviseGatePayload(
      runId,
      win,
      buildReviseGatePayload(
        runId,
        chapter,
        pipeline,
        auditReport,
        reviseIssues,
        currentProposal,
        continuityAuditDue,
        continuityPatchGuard,
        smallCa,
      ),
    )
  })
}

function buildReviseGatePayload(
  runId: string,
  chapter: number,
  pipeline: Pipeline,
  auditReport: AuditGateSummary,
  reviseIssues: ReviseIssueDigest[],
  currentProposal: unknown,
  continuityAuditDue: boolean,
  continuityPatchGuard?: ReviseGateContinuityPatchGuard,
  smallCa?: NonNullable<RendererEvents['event:revise-gate-pending']['smallCa']>,
): RendererEvents['event:revise-gate-pending'] {
  const storyConflicts = proposalStoryConflicts(currentProposal)
  const lengthValidation = pipeline.currentLengthValidation()
  return {
    runId,
    chapter,
    auditReport,
    reviseIssues,
    storyConflictWarnings: storyConflicts.storyConflictWarnings,
    pendingDecisions: snapshotStoryConflictDecisions(pipeline),
    riskBrief: storyConflicts.riskBrief,
    continuitySettled: continuitySettledForReviseGate(pipeline, continuityAuditDue),
    availableActions: reviseGateAvailableActions(lengthValidation),
    lengthValidation,
    ...(continuityPatchGuard !== undefined ? { continuityPatchGuard } : {}),
    continuityAuditDue,
    ...(smallCa !== undefined ? { smallCa } : {}),
    // NOTE: vestigial renderer hint — the handler now builds the revise
    // input itself (audit-driven 'auto' mode); the renderer no longer
    // picks a mode. Kept at a contract-valid value; not consumed.
    suggestedReviseMode: 'instruct',
  }
}

function reviseGateAvailableActions(
  lengthValidation: ReturnType<Pipeline['currentLengthValidation']>,
): NonNullable<RendererEvents['event:revise-gate-pending']['availableActions']> {
  return lengthValidation.coverage === 'AVAILABLE' && !lengthValidation.valid
    ? ['run', 'revert', 'revert-best']
    : ['run', 'revert', 'revert-best', 'skip']
}

function publishReviseGatePayload(
  runId: string,
  win: BrowserWindow | null,
  payload: RendererEvents['event:revise-gate-pending'],
): void {
  pendingReviseGatePayloads.set(runId, payload)
  broadcast(win, 'event:revise-gate-pending', payload)
}

function broadcastContinuityGateState(
  runId: string,
  win: BrowserWindow | null,
  pipeline: Pipeline,
  chapter: number,
): RendererEvents['event:continuity-audit-gate'] {
  const p = pipeline as unknown as PipelineWithContinuity
  const pending = p.pendingContinuityAudit ?? p.pendingContinuityFailure
  const payload: RendererEvents['event:continuity-audit-gate'] = {
    runId,
    chapter,
    phase: pipeline.phase(),
    pending,
    delegatedContinuityIssueIds: delegatedContinuityIssueIdsFor(runId),
    lengthValidation: pipeline.currentLengthValidation(),
  }
  if (pendingContinuityGates.has(runId)) {
    pendingContinuityGatePayloads.set(runId, payload)
  }
  broadcast(win, 'event:continuity-audit-gate', payload)
  return payload
}

function refreshReviseGateContinuityState(
  runId: string,
  win: BrowserWindow | null,
  pipeline: Pipeline,
): RendererEvents['event:revise-gate-pending'] | undefined {
  const existing = pendingReviseGatePayloads.get(runId)
  if (!existing) return undefined
  const lengthValidation = pipeline.currentLengthValidation()
  const payload: RendererEvents['event:revise-gate-pending'] = {
    ...existing,
    pendingDecisions: snapshotStoryConflictDecisions(pipeline),
    continuitySettled: continuitySettledForReviseGate(pipeline, existing.continuityAuditDue),
    availableActions: reviseGateAvailableActions(lengthValidation),
    lengthValidation,
  }
  pendingReviseGatePayloads.set(runId, payload)
  broadcast(win, 'event:revise-gate-pending', payload)
  return payload
}

function buildTakeoverGateSurface(store: RunArchiveStore, meta: RunMeta): unknown {
  if (meta.staged?.gateSurface !== undefined) {
    return meta.staged.gateSurface
  }
  if (meta.staged?.phase === 'awaiting_decisions') {
    return buildArchivedReviseGateSurface(store, meta) ?? meta.staged
  }
  return meta.staged ?? null
}

// Pure-revise archives can reconstruct a revise gate from round checkpoints.
// Coexisting continuity+revise archives must persist an explicit composite
// gateSurface because the continuity pending payload is not derivable from
// revise-history checkpoints alone.
function buildArchivedReviseGateSurface(
  store: RunArchiveStore,
  meta: RunMeta,
): RendererEvents['event:revise-gate-pending'] | undefined {
  const rounds = rehydrateRounds(store.readEvents(meta.runId), (ref) =>
    store.readCheckpointProduct(meta.runId, ref),
  )
  const currentIndex = rounds.length - 1
  const currentRound = currentIndex >= 0 ? rounds[currentIndex] : undefined
  if (!currentRound) return undefined

  const view = reviseGateView(rounds, currentIndex)
  const storyConflicts = proposalStoryConflicts(currentRound.proposal)
  const continuityPatchGuard = latestContinuityPatchGuardFromArchive(store, meta.runId)
  return {
    runId: meta.runId,
    chapter: meta.chapter,
    auditReport: buildAuditGateSummary(currentRound.audit, view.prev, view.best),
    reviseIssues: toReviseIssueDigests(currentRound.audit.issues),
    storyConflictWarnings: storyConflicts.storyConflictWarnings,
    pendingDecisions: storyConflictDecisionsFromGateSurface(meta.staged?.gateSurface),
    riskBrief: storyConflicts.riskBrief,
    continuitySettled: true,
    ...(continuityPatchGuard !== undefined ? { continuityPatchGuard } : {}),
    continuityAuditDue: false,
    suggestedReviseMode: 'instruct',
  }
}

function latestContinuityPatchGuardFromArchive(
  store: RunArchiveStore,
  runId: string,
): ReviseGateContinuityPatchGuard | undefined {
  const events = store.readEvents(runId)
  let latestAuditEventIndex = -1
  for (const [index, event] of events.entries()) {
    if (
      event.type === 'checkpoint-written'
      && event.productKind === 'audit-report'
      && event.productRef
    ) {
      latestAuditEventIndex = index
    }
  }
  if (latestAuditEventIndex < 0) return undefined

  let latestRevisionEventIndex = -1
  for (let index = 0; index < latestAuditEventIndex; index += 1) {
    const event = events[index]
    if (
      event?.type === 'checkpoint-written'
      && event.productKind === 'revision-draft'
      && event.productRef
    ) {
      latestRevisionEventIndex = index
    }
  }
  if (latestRevisionEventIndex < 0) return undefined

  let productRef: string | undefined
  for (let index = latestRevisionEventIndex + 1; index < latestAuditEventIndex; index += 1) {
    const event = events[index]
    if (
      event?.type === 'checkpoint-written'
      && event.productKind === 'continuity-patch-guard'
      && event.productRef
    ) {
      productRef = event.productRef
    }
  }
  if (!productRef) return undefined

  return toReviseGateContinuityPatchGuard(
    store.readCheckpointProduct(runId, productRef),
  )
}

function attachReviseGateSurface(
  info: RunStagedInfo,
  pipeline: Pipeline,
  runId: string,
  chapter: number,
  currentAudit: AuditReport | undefined,
  currentProposal: unknown,
  rounds: readonly RoundSnapshot[],
  currentIndex: number,
  continuityPatchGuard?: ReviseGateContinuityPatchGuard,
): RunStagedInfo {
  if (info.gateSurface !== undefined || info.phase !== 'awaiting_decisions') {
    return info
  }
  const gateSurface = buildLiveReviseGateSurface(
    pipeline,
    runId,
    chapter,
    currentAudit,
    currentProposal,
    rounds,
    currentIndex,
    continuityPatchGuard,
  )
  if (!gateSurface) return info
  return {
    ...info,
    gateSurface,
  }
}

function attachRevisingRecoverySurface(
  info: RunStagedInfo,
  reviseInput: ReviserInput | undefined,
): RunStagedInfo {
  if (info.gateSurface !== undefined || info.phase !== 'revising' || !reviseInput) {
    return info
  }
  return {
    ...info,
    gateSurface: {
      kind: 'revising-recovery',
      reviseInput,
    },
  }
}

function attachCoexistingGateSurface(
  info: RunStagedInfo,
  pipeline: Pipeline,
  runId: string,
  chapter: number,
  currentAudit: AuditReport | undefined,
  currentProposal: unknown,
  rounds: readonly RoundSnapshot[],
  currentIndex: number,
  continuityPatchGuard?: ReviseGateContinuityPatchGuard,
): RunStagedInfo {
  if (info.gateSurface !== undefined || info.phase !== 'awaiting_decisions') {
    return info
  }
  const reviseGate = buildLiveReviseGateSurface(
    pipeline,
    runId,
    chapter,
    currentAudit,
    currentProposal,
    rounds,
    currentIndex,
    continuityPatchGuard,
  )
  const continuityGate = buildContinuityGatePayload(pipeline, runId, chapter)
  if (!reviseGate || !continuityGate) return info
  const continuitySettled = reviseGate.continuitySettled
  const gateSurface: CoexistingGateSurface = {
    kind: 'coexisting-gates',
    reviseGate: { ...reviseGate, continuitySettled },
    continuityGate,
    continuitySettled,
  }
  return {
    ...info,
    gateSurface,
  }
}

function buildLiveReviseGateSurface(
  pipeline: Pipeline,
  runId: string,
  chapter: number,
  currentAudit: AuditReport | undefined,
  currentProposal: unknown,
  rounds: readonly RoundSnapshot[],
  currentIndex: number,
  continuityPatchGuard?: ReviseGateContinuityPatchGuard,
): RendererEvents['event:revise-gate-pending'] | undefined {
  // Component 5 v3: gate rounds carry no proposal (extract/reconcile are
  // post-accept 后处理) — the audit alone defines the live gate surface.
  if (currentAudit === undefined) return undefined
  const view = reviseGateView(rounds, currentIndex)
  const storyConflicts = proposalStoryConflicts(currentProposal)
  const continuityAuditDue = pipeline.isContinuityAuditDue()
  const lengthValidation = pipeline.currentLengthValidation()
  return {
    runId,
    chapter,
    auditReport: buildAuditGateSummary(currentAudit, view.prev, view.best),
    reviseIssues: toReviseIssueDigests([...currentAudit.issues, ...userIssuesFor(runId)]),
    storyConflictWarnings: storyConflicts.storyConflictWarnings,
    pendingDecisions: snapshotStoryConflictDecisions(pipeline),
    riskBrief: storyConflicts.riskBrief,
    continuitySettled: continuitySettledForReviseGate(pipeline, continuityAuditDue),
    availableActions: reviseGateAvailableActions(lengthValidation),
    lengthValidation,
    ...(continuityPatchGuard !== undefined ? { continuityPatchGuard } : {}),
    continuityAuditDue,
    suggestedReviseMode: 'instruct',
  }
}

function buildContinuityGatePayload(
  pipeline: Pipeline,
  runId: string,
  chapter: number,
): RendererEvents['event:continuity-audit-gate'] | undefined {
  const p = pipeline as unknown as PipelineWithContinuity
  const pending = p.pendingContinuityAudit ?? p.pendingContinuityFailure
  if (pending === undefined) return undefined
  return {
    runId,
    chapter,
    phase: pipeline.phase(),
    pending,
    delegatedContinuityIssueIds: delegatedContinuityIssueIdsFor(runId),
    lengthValidation: pipeline.currentLengthValidation(),
  }
}

function attachContinuityGateSurface(
  info: RunStagedInfo,
  pipeline: Pipeline,
  runId: string,
  chapter: number,
): RunStagedInfo {
  if (info.gateSurface !== undefined || info.phase !== 'awaiting_continuity_acceptance') {
    return info
  }
  const p = pipeline as unknown as PipelineWithContinuity
  const gatePayload = buildContinuityGatePayload(pipeline, runId, chapter)
  if (!gatePayload) return info
  const sidecarAttempt = p.caAttempt()
  const source: ContinuityGateSource = sidecarAttempt !== undefined
    ? 'sidecar'
    : 'serial-gate'
  return {
    ...info,
    gateSurface: {
      runId,
      chapter,
      phase: info.phase,
      source,
      requiresSecondConfirmation: p.requiresSecondConfirmation(),
      pending: gatePayload.pending,
      delegatedContinuityIssueIds: delegatedContinuityIssueIdsFor(runId),
    },
  }
}

function continuityGateIsPending(pipeline: Pipeline): boolean {
  const p = pipeline as unknown as PipelineWithContinuity
  return p.pendingContinuityAudit !== undefined
    || p.pendingContinuityFailure !== undefined
}

function continuitySettledForReviseGate(
  pipeline: Pipeline,
  continuityAuditDue: boolean,
): boolean {
  const p = pipeline as unknown as Partial<PipelineWithContinuity & {
    continuitySettled: () => boolean
  }>
  if (typeof p.continuitySettled === 'function') {
    return p.continuitySettled()
  }
  if (!continuityAuditDue) return true
  return false
}

function confirmSettledSidecarDecisionIfNeeded(pipeline: Pipeline): void {
  const p = pipeline as unknown as PipelineWithContinuity
  if (!p.requiresSecondConfirmation()) return
  const token = p.currentCandidateToken()
  if (!token) throw new Error('continuity:resolve-gate: no current sidecar candidate token')
  p.confirmPendingAfterCaSettle(token)
}

function findRuleWritebackPatch(
  state: RuntimeState,
  patchId: string,
): RuleWritebackPatch {
  const patch = (state.ruleWritebackPatches ?? []).find((candidate) => candidate.id === patchId)
  if (!patch) throw new Error(`continuity:rule-patch: no patch ${patchId}`)
  if (patch.status !== 'pending') {
    throw new Error(`continuity:rule-patch: patch ${patchId} is ${patch.status}`)
  }
  return patch
}

function sourceMasksForPatch(
  state: RuntimeState,
  patch: RuleWritebackPatch,
): CpfSuppressionMask[] {
  const masks = state.cpfSuppressionMasks ?? []
  const byId = new Map(masks.map((mask) => [mask.maskId, mask]))
  return patch.sourceMaskIds.map((maskId) => {
    const mask = byId.get(maskId)
    if (!mask) throw new Error(`continuity:rule-patch: missing source mask ${maskId}`)
    return mask
  })
}

/**
 * Apply a rule-writeback patch: the rule becomes a canonical Codex world_rule
 * entry, and the runtime only records lifecycle (patch applied, source masks
 * expired). `bookBible.bookRules` is no longer written at all.
 *
 * THERE IS NO ORDERING WINDOW: the Codex entry and the runtime lifecycle land in
 * ONE transaction manifest, so either both are durable or neither is. Do not
 * re-introduce a two-step sequence here — the earlier Codex-then-runtime design
 * is exactly what this replaced, because a fault between the steps left the rule
 * on disk with the patch still `pending` (or, reversed, a patch reading
 * `applied` with no rule at all, which the pending-only guard then refused to
 * retry).
 *
 * What makes a retry safe is the frozen payload, not the ordering: Pipeline
 * caches the exact prepareInput and replays those bytes, so an interrupted
 * attempt resumes the same transaction instead of re-planning a divergent one.
 */
/**
 * Route a rule-writeback apply into the Pipeline-owned durable transaction.
 *
 * This layer validates the patch and its masks and then gets out of the way.
 * It deliberately does NOT pre-commit Codex or classify an existing entry:
 * doing either before Pipeline has consulted its frozen cache and the manifest
 * is how a partially committed transaction gets mistaken for fresh work.
 * Codex entry and runtime lifecycle land in one manifest, so there is no
 * ordering window left to get wrong here.
 */
function applyRuleWritebackPatch(
  deps: {
    readonly pipeline: Pipeline
    readonly bookId: string
    readonly broadcastCodexChanged: (bookId: string, changedIds: readonly string[]) => void
  },
  patchId: string,
): void {
  const { pipeline } = deps
  const state = pipeline.runtimeState()
  const patch = findRuleWritebackPatch(state, patchId)
  const sourceMasks = sourceMasksForPatch(state, patch)
  if (sourceMasks.length === 0) {
    throw new Error(`continuity:rule-patch: patch ${patch.id} has no source masks`)
  }
  const inactiveMask = sourceMasks.find((mask) => mask.status !== 'active')
  if (inactiveMask) {
    throw new Error(`continuity:rule-patch: source mask ${inactiveMask.maskId} is ${inactiveMask.status}`)
  }

  const result = pipeline.applyRuleWritebackTransaction({
    patch,
    sourceMaskIds: sourceMasks.map((mask) => mask.maskId),
  })

  // Durable and reloaded by the time we get here — including a recovery that
  // finished a previously interrupted transaction.
  //
  // Best-effort on purpose: the transaction is already committed and the frozen
  // cache is gone, so a throwing renderer send must not turn a successful write
  // into a reported failure. A caller that retried on that error would find the
  // patch already applied and could never re-emit the event anyway.
  if (result.changedIds.length > 0) {
    try {
      deps.broadcastCodexChanged(deps.bookId, result.changedIds)
    } catch {
      // Swallowed deliberately; the durable outcome stands.
    }
  }
}

/**
 * Reject is only legal while nothing durable exists for this patch.
 *
 * Once a transaction has been prepared, is committing, or has committed, the
 * rule may already be on disk; flipping the patch to `rejected` would strand
 * that rule as truth nobody points at. So those states fail closed and stay
 * recovery-required rather than falling back to a "safe" reject — a failed
 * resume is exactly when we know least about what landed.
 */
function rejectRuleWritebackPatch(pipeline: Pipeline, patchId: string): void {
  const state = pipeline.runtimeState()
  const patch = findRuleWritebackPatch(state, patchId)
  const sourceMasks = sourceMasksForPatch(state, patch)
  // Durable, not applyDecisionDelta: that path mutates memory before the
  // snapshot commits, so a snapshot fault would leave memory `rejected` while
  // disk stayed `pending` — and the pending-only lookup above would then refuse
  // every retry. Pipeline also owns the rejectability verdict, so the handler
  // never inspects Codex or the manifest itself.
  pipeline.rejectRuleWritebackTransaction({ patchId: patch.id, masks: sourceMasks })
}

function continuityRuntimeOverview(
  pipeline: Pipeline,
): IpcResponse['continuity:get-state'] {
  const state = pipeline.runtimeState()
  const continuityPipeline = pipeline as unknown as Partial<PipelineWithContinuity>
  const currentToken = continuityPipeline.currentCandidateToken?.()
  const attempt = continuityPipeline.caAttempt?.()
  const pendingDecision = continuityPipeline.pendingAuditDecision?.()
  return {
    consecutiveContinuityPasses: state.consecutiveContinuityPasses ?? 0,
    ...(state.continuityIntervalOverride !== undefined
      ? { continuityIntervalOverride: state.continuityIntervalOverride }
      : {}),
    continuityIntervalSuggestions: state.continuityIntervalSuggestions ?? [],
    caSidecar: {
      ...(currentToken !== undefined ? { currentToken } : {}),
      ...(attempt !== undefined
        ? {
          attempt: {
            candidateToken: attempt.candidateToken,
            status: attempt.status,
            ...(attempt.review !== undefined ? { review: attempt.review } : {}),
          },
        }
        : {}),
      ...(pendingDecision !== undefined ? { pendingDecision } : {}),
      requiresSecondConfirmation: continuityPipeline.requiresSecondConfirmation?.() ?? false,
      nextChapterCaDue: continuityPipeline.isNextChapterCaDue?.() ?? false,
    },
    cpfSuppressionMasks: state.cpfSuppressionMasks ?? [],
    ruleWritebackPatches: state.ruleWritebackPatches ?? [],
  }
}

function emptyContinuityRuntimeOverview(): IpcResponse['continuity:get-state'] {
  return {
    consecutiveContinuityPasses: 0,
    continuityIntervalSuggestions: [],
    cpfSuppressionMasks: [],
    ruleWritebackPatches: [],
  }
}

async function waitForContinuityGate(
  runId: string,
  win: BrowserWindow | null,
  pipeline: Pipeline,
  chapter: number,
): Promise<'approve' | 'retry' | 'abort'> {
  // SP-D Fatal1: check for a seeded decision (staged resolve fusion).
  const seed = seededGateDecisions.get(runId)
  if (seed && seed.gate === 'continuity') {
    seededGateDecisions.delete(runId)
    // SP-D round-3 Important D: reproduce live `skip-once` semantics — call
    // skipContinuityGateOnce(reason) before resolving, so the one-run skip +
    // reason are not lost on staged re-entry.
    if (seed.decision === 'approve' && seed.skipOnceReason !== undefined) {
      const continuityPipeline = pipeline as unknown as PipelineWithContinuity
      continuityPipeline.skipContinuityGateOnce(seed.skipOnceReason)
    }
    return seed.decision as 'approve' | 'retry'
  }
  return new Promise<'approve' | 'retry' | 'abort'>((resolve) => {
    pendingContinuityGates.set(runId, resolve)
    broadcastContinuityGateState(runId, win, pipeline, chapter)
  })
}

async function maybeConsolidate(
  runId: string,
  chapter: number,
  pipeline: Pipeline,
  win: BrowserWindow | null,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
  callPipelineSync: <T>(operation: () => T) => T,
  signal?: AbortSignal,
): Promise<StatePatchProposal | null> {
  const unconsolidated = pipeline
    .runtimeState()
    .summaries
    .filter((summary): summary is ChapterSummary => summary.kind === 'chapter')
    .sort((a, b) => a.chapter - b.chapter)

  if (unconsolidated.length < 10) return null

  for (let start = 0; start <= unconsolidated.length - 10; start += 1) {
    const window = unconsolidated.slice(start, start + 10)
    const first = window[0]
    const last = window[window.length - 1]
    if (!first || !last) continue
    if (last.chapter - first.chapter !== 9) continue

    const consolidatorInput: ConsolidatorInput = {
      rangeStart: first.chapter,
      rangeEnd: last.chapter,
      summaries: window,
      currentTruth: pipeline.runtimeState(),
    }
    const consolidateResult = await callPipeline(() => pipeline.consolidate(consolidatorInput, signal))
    callPipelineSync(() => pipeline.approveConsolidation('system'))
    broadcast(win, 'event:gate-auto-approved', {
      runId,
      gate: 'consolidation',
      chapter,
    })
    return consolidateResult
  }

  broadcast(win, 'event:log', makeLogLine(
    'info',
    'consolidate skipped: no contiguous 10-window in unconsolidated summaries',
  ))
  return null
}

function buildContinuityGateResumeCandidate(
  store: RunArchiveStore,
  meta: RunMeta,
): GateReentryCandidate | null {
  const review = parsePersistedContinuityGateReview(meta)
  if (!review) return null

  try {
    const resume = buildContinuityGateResumeFromCheckpoints(
      store,
      meta,
      review,
    )
    const checkpoint = latestCheckpoint(store.readCheckpoints(meta.runId), 'audit-report')
    const nextAttempt = (checkpoint?.attempt ?? 0) + 1
    return {
      kind: 'gate-reentry',
      meta,
      fromStage: 'awaiting_continuity_acceptance',
      resume,
      previousAttempt: nextAttempt - 1,
      nextAttempt,
      degraded: true,
    }
  } catch {
    return null
  }
}

function parsePersistedContinuityGateReview(
  meta: RunMeta,
): ContinuityAuditReview | null {
  const surface = meta.staged?.gateSurface
  if (typeof surface !== 'object' || surface === null) return null
  const record = surface as {
    pending?: unknown
    source?: unknown
    requiresSecondConfirmation?: unknown
  }
  if (record.source === 'sidecar' || record.requiresSecondConfirmation === true) {
    return null
  }
  const parsed = ContinuityAuditReviewSchema.safeParse(record.pending)
  if (!parsed.success) return null
  return parsed.data
}

function buildContinuityGateResumeFromCheckpoints(
  store: RunArchiveStore,
  meta: RunMeta,
  review: ContinuityAuditReview,
): ContinuityGateResumePlan {
  const checkpoints = store.readCheckpoints(meta.runId)
  const product = (kind: CheckpointProductKind): unknown => {
    const checkpoint = latestCheckpoint(checkpoints, kind)
    return checkpoint ? store.readCheckpointProduct(meta.runId, checkpoint.productRef) : undefined
  }
  const planProduct = product('plan') as { body?: string } | undefined
  const composerProduct = product('composer-context')
  const writerProduct = product('chapter-draft') as
    | { chapterTitle?: string; chapterText?: string }
    | undefined
  const extractorProduct = product('extractor-output')
  const rawReconcilerProduct = product('reconciler-proposal')
  const reconcilerProduct = rawReconcilerProduct === undefined
    ? undefined
    : StatePatchProposalSchema.parse(rawReconcilerProduct)
  const auditProduct = product('audit-report') as AuditReport | undefined

  if (planProduct?.body === undefined) {
    throw new Error('continuity gate resume: missing plan checkpoint')
  }
  if (composerProduct === undefined) {
    throw new Error('continuity gate resume: missing composer checkpoint')
  }
  const baseText = latestBaseTextFromCheckpoints(product)
  if (baseText === undefined) {
    throw new Error('continuity gate resume: missing chapter draft checkpoint')
  }
  if (extractorProduct === undefined) {
    throw new Error('continuity gate resume: missing extractor checkpoint')
  }
  if (reconcilerProduct === undefined) {
    throw new Error('continuity gate resume: missing reconciler checkpoint')
  }
  if (auditProduct === undefined) {
    throw new Error('continuity gate resume: missing audit checkpoint')
  }

  return {
    runId: meta.runId,
    chapter: meta.chapter,
    fromStage: 'awaiting_continuity_acceptance',
    targetPhase: 'awaiting_continuity_acceptance',
    rehydrate: {
      chapter: meta.chapter,
      targetPhase: 'awaiting_continuity_acceptance',
      ...(meta.tag !== undefined ? { tag: meta.tag } : {}),
      ...(writerProduct?.chapterTitle !== undefined ? { chapterTitle: writerProduct.chapterTitle } : {}),
      chapterText: baseText,
      extractorCandidates: extractorProduct,
      reconcilerProposal: reconcilerProduct,
      auditReport: auditProduct,
    },
    products: {
      memo: planProduct.body,
      composerOutput: composerProduct,
      ...(writerProduct?.chapterTitle !== undefined ? { chapterTitle: writerProduct.chapterTitle } : {}),
      chapterText: baseText,
      extractorCandidates: extractorProduct,
    },
    continuityGate: { review },
  }
}

function isContinuityGateResumePlan(
  resume: ChapterResumePlan | undefined,
): resume is ContinuityGateResumePlan {
  return resume?.fromStage === 'awaiting_continuity_acceptance' && 'continuityGate' in resume
}

function previousChapterExcerpt(
  snapshotStore: SnapshotStore,
  chapter: number,
): { previousChapterExcerpt?: string } {
  const previous = snapshotStore.get(chapter - 1)
  if (!previous) return {}
  return { previousChapterExcerpt: previous.text.slice(-500) }
}

function resolveFullRunRouteOverride(
  modelOverride: BeginFullRunInput['modelOverride'],
): PipelineRouteOverride | undefined {
  if (!modelOverride) return undefined
  const sepAt = modelOverride.indexOf('::')
  if (sepAt <= 0 || sepAt + 2 >= modelOverride.length) return undefined

  const providerId = modelOverride.slice(0, sepAt)
  const modelSlug = modelOverride.slice(sepAt + 2)
  const profile = providerStore
    .listWithKeys()
    .find((candidate) => candidate.id === providerId && candidate.isEnabled)
  if (!profile) return undefined
  const model = profile.models.find(
    (candidate) => candidate.slug === modelSlug && candidate.enabled,
  )
  if (!model) return undefined

  return {
    provider: profile.id,
    model: model.slug,
    temperature: profile.temperature,
  }
}

function needsBookBible(state: RuntimeState): boolean {
  const maybeState = state as {
    readonly bookBible?: {
      readonly storyFrame?: unknown
      readonly story_frame?: unknown
    }
  }
  const bookBible = maybeState.bookBible
  if (!bookBible) return true
  const storyFrame = bookBible.storyFrame ?? bookBible.story_frame
  return typeof storyFrame !== 'string' || storyFrame.trim().length === 0
}

/**
 * Bug 3 fix: pick the audit issues the reviser should act on. Feed
 * block + warn (real problems); skip info-level nits (AI-tell density,
 * transition-word frequency, paragraph breathing…) so the reviser stays
 * focused and doesn't churn the whole chapter. If the audit produced
 * ONLY info issues, fall back to the full set so a user who explicitly
 * clicked "运行 Revise" still gets work done (reviser rejects empty issues).
 */
function selectReviseIssues(
  issues: ReadonlyArray<AuditIssue>,
): ReadonlyArray<AuditIssue> {
  const actionable = issues.filter(
    (i) => i.severity === 'block' || i.severity === 'warn',
  )
  return actionable.length > 0 ? actionable : issues
}

function toReviseIssueDigests(
  issues: ReadonlyArray<AuditIssue>,
): ReviseIssueDigest[] {
  return issues.map((issue) => ({
    id: issue.id,
    severity: issue.severity,
    dimension: issue.dimension,
    description: issue.description,
    ...(issue.suggestion !== undefined ? { suggestion: issue.suggestion } : {}),
    ...(issue.evidence !== undefined ? { evidence: issue.evidence } : {}),
    ...(issue.module !== undefined ? { module: issue.module } : {}),
    ...(issue.majorCategory !== undefined ? { majorCategory: issue.majorCategory } : {}),
    ...(issue.repairLevel !== undefined ? { repairLevel: issue.repairLevel } : {}),
    ...(issue.continuityPatchContext !== undefined
      ? { continuityPatchContext: issue.continuityPatchContext }
      : {}),
    ...(issue.userAdded ? { userAdded: true } : {}),
  }))
}

function countSeverity(report: AuditReport, severity: AuditIssue['severity']): number {
  return report.issues.filter((issue) => issue.severity === severity).length
}

function buildAuditGateSummary(
  report: AuditReport,
  prevReport?: AuditReport,
  bestReport?: AuditReport,
): AuditGateSummary {
  const modules: readonly AuditModule[] = [
    'prose-surface',
    'memo-compliance',
    'continuity',
    'structural',
    'fair-play',
  ]
  return {
    moduleResults: modules.map((module) => {
      const issues = report.issues.filter((issue) => issue.module === module)
      return {
        module,
        passed: issues.every((issue) => issue.severity !== 'block'),
        issueCount: issues.length,
        topIssues: issues.slice(0, 5).map((issue) =>
          truncateIssueSummary(
            `[${issue.severity}] ${issue.dimension}: ${issue.description}`,
          ),
        ),
      }
    }),
    totalIssues: report.issues.length,
    // revise-loop v2: pass/fail verdict + severity breakdown + trend vs the
    // previous round, so the gate shows ✓通过/✗未通过 and can offer 回退.
    passed: report.passed,
    overallScore: report.overallScore ?? 0,
    severityCounts: {
      block: countSeverity(report, 'block'),
      warn: countSeverity(report, 'warn'),
      info: countSeverity(report, 'info'),
    },
    ...(prevReport !== undefined
      ? {
          prev: {
            overallScore: prevReport.overallScore ?? 0,
            blockCount: countSeverity(prevReport, 'block'),
          },
        }
      : {}),
    ...(bestReport !== undefined
      ? {
          best: {
            overallScore: bestReport.overallScore ?? 0,
            blockCount: countSeverity(bestReport, 'block'),
          },
        }
      : {}),
  }
}

function truncateIssueSummary(summary: string): string {
  if (summary.length <= 80) return summary
  return `${summary.slice(0, 77)}...`
}

function emitAbortIfRequested(
  runId: string,
  win: BrowserWindow | null,
  pipeline: Pipeline,
): boolean {
  if (!abortedRunIds.has(runId)) return false
  broadcast(win, 'event:run-error', {
    runId,
    phase: safePhase(pipeline),
    message: 'aborted',
    retriable: false,
  })
  return true
}

function emitRunEnded(
  runId: string,
  kind: ActiveRunKind,
  win: BrowserWindow | null,
  terminated: RunEndedTermination,
  broadcaster: typeof broadcast = broadcast,
): void {
  broadcaster(win, 'event:run-ended', { runId, kind, terminated })
}

function addTokens(totalTokens: TokenTotals, event: LlmCallEvent): void {
  if (!event.tokens) return
  totalTokens.prompt += event.tokens.prompt
  totalTokens.completion += event.tokens.completion
}

function makeRunTotals(
  startedAt: number,
  tokens: TokenTotals,
  cost: number,
): RunTotals {
  return {
    tokens: { ...tokens },
    cost,
    durationMs: Date.now() - startedAt,
  }
}

function agentForPhase(phase: PipelinePhase): string {
  switch (phase) {
    case 'planning':
      return 'planner'
    case 'composing':
      return 'composer'
    case 'writing':
      return 'writer'
    case 'revising':
      return 'reviser'
    case 'auditing':
      return 'auditor'
    case 'extracting':
      return 'extractor'
    case 'reconciling':
      return 'reconciler'
    default:
      return phase
  }
}

function safePhase(pipeline: Pipeline): PipelinePhase {
  return pipeline.phase()
}

function makeCancelledStagedInfo(phase: PipelinePhase): RunStagedInfo {
  return {
    reason: 'user-cancelled',
    phase,
    message: 'cancelled by user',
    recoverable: true,
    availableActions: stagedActionsFor(phase),
  }
}

function makeStageErrorInfo(phase: PipelinePhase, message: string): RunStagedInfo {
  const recoveryPhase = stageErrorRecoveryPhase(phase, message)
  return {
    reason: isContractViolationMessage(message) ? 'contract-violation' : 'stage-error',
    phase: recoveryPhase,
    message,
    recoverable: true,
    availableActions: stagedActionsFor(recoveryPhase),
  }
}

function stageErrorRecoveryPhase(
  phase: PipelinePhase,
  message: string,
): PipelinePhase {
  if (
    (phase === 'awaiting_decisions' || phase === 'applying')
    && (
      message.includes(
        'pre-P9 versionless Codex checkpoint requires proposal regeneration before approval',
      )
      || message.includes('version_mismatch:')
    )
  ) {
    return 'reconciling'
  }
  return phase
}

function stagedActionsFor(phase: PipelinePhase): StagedAction[] {
  const actions: StagedAction[] = []
  if (RESUMABLE_STAGES.includes(phase) || isTakeoverGatePhase(phase)) actions.push('resume')
  if (STAGE_ORDER.includes(phase)) actions.push('retry')
  actions.push('purge')
  return actions
}

function isContractViolationMessage(message: string): boolean {
  const lower = message.toLowerCase()
  return lower.includes('softmin')
    || lower.includes('contract')
    || lower.includes('schema validation')
}

function isRetriableError(error: unknown): boolean {
  const lower = messageFromUnknown(error).toLowerCase()
  return lower.includes('rate limited')
    || lower.includes('upstream 5')
    || lower.includes('network')
}

function messageFromUnknown(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function makeLogLine(level: 'info' | 'debug' | 'warn' | 'error', text: string): LogLine {
  return {
    kind: 'text',
    time: new Date().toISOString().slice(11, 19),
    level,
    text,
  }
}

function broadcast<TName extends RendererEventName>(
  win: BrowserWindow | null,
  channel: TName,
  payload: RendererEvents[TName],
): void {
  const windows = new Set<BrowserWindow>(BrowserWindow.getAllWindows())
  if (win) windows.add(win)

  for (const window of windows) {
    if (window.isDestroyed()) continue
    window.webContents.send(channel, payload)
  }
}
