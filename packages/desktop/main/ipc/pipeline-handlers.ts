import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'
import type {
  EventBus,
  Pipeline,
  SnapshotStore,
} from '@muses/writing-core'
import type {
  AuditModule,
  AuditReport,
  ChapterSummary,
  ChapterTag,
  LlmCallEvent,
  PipelinePhase,
  RuntimeState,
} from '@muses/writing-contracts'
import type {
  ArchitectInput,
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
  WriterInput,
  WriterOutput,
} from '@muses/writing-agents'
import { bookManager } from '../book/book-manager'
import { providerStore } from '../providers/provider-store'
import type {
  AuditGateSummary,
  IpcRequest,
  IpcResponse,
  LogLine,
  PipelineStatus,
  RendererEvents,
} from '../../shared/ipc-contract'

type BeginFullRunInput = IpcRequest['pipeline:begin-chapter-full-run']
type ReviseGateAction = IpcRequest['pipeline:resolve-revise-gate']['action']
type GateDecision = ReviseGateAction | 'abort'
type GateResolver = (decision: GateDecision) => void
type RendererEventName = keyof RendererEvents

interface PipelineInternals {
  readonly bus: EventBus
  readonly snapshotStore: SnapshotStore
}

interface ActiveRunInfo {
  readonly runId: string
  readonly bookId: string
  readonly chapter: number
  readonly tag: string | null
}

interface TokenTotals {
  prompt: number
  completion: number
}

class ReportedPipelineError extends Error {
  constructor() {
    super('pipeline error already reported')
    this.name = 'ReportedPipelineError'
    Object.setPrototypeOf(this, ReportedPipelineError.prototype)
  }
}

const pendingReviseGates = new Map<string, GateResolver>()
const abortedRunIds = new Set<string>()
let activeRun: ActiveRunInfo | null = null

export function wirePipelineHandlers(): void {
  ipcMain.handle('pipeline:status', async (): Promise<PipelineStatus> => {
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

    const chapter = current.pipeline.chapter()
    const chapterTag =
      activeRun?.bookId === current.summary.bookId
        && activeRun.chapter === chapter
        ? activeRun.tag
        : null

    return {
      bookId: current.summary.bookId,
      phase: current.pipeline.phase(),
      chapter: chapter > 0 ? chapter : null,
      chapterTag,
      hasPipeline: true,
    }
  })

  ipcMain.handle(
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
      activeRun = {
        runId,
        bookId: current.summary.bookId,
        chapter: input.chapter,
        tag: input.tag ?? null,
      }
      abortedRunIds.delete(runId)
      bookManager.markRunInFlight(true)

      const focusedWindow = BrowserWindow.getFocusedWindow()
        ?? BrowserWindow.getAllWindows()[0]
        ?? null
      void runFullChapter(runId, input, focusedWindow).finally(() => {
        bookManager.markRunInFlight(false)
        if (activeRun?.runId === runId) activeRun = null
      })

      return { runId }
    },
  )

  ipcMain.handle(
    'pipeline:resolve-revise-gate',
    async (
      _event,
      input: IpcRequest['pipeline:resolve-revise-gate'],
    ): Promise<void> => {
      const resolver = pendingReviseGates.get(input.runId)
      if (!resolver) throw new Error('no pending gate')
      pendingReviseGates.delete(input.runId)
      resolver(input.action)
    },
  )

  ipcMain.handle('pipeline:abort', async (): Promise<void> => {
    if (!activeRun) return
    abortedRunIds.add(activeRun.runId)
    const resolver = pendingReviseGates.get(activeRun.runId)
    if (resolver) {
      pendingReviseGates.delete(activeRun.runId)
      resolver('abort')
    }
  })
}

export async function runFullChapter(
  runId: string,
  input: BeginFullRunInput,
  win: BrowserWindow | null,
): Promise<void> {
  const startedAt = Date.now()
  const totalTokens: TokenTotals = { prompt: 0, completion: 0 }
  let totalCostUsd = 0
  let errorReported = false

  const current = bookManager.getCurrent()
  if (!current) {
    broadcast(win, 'event:run-error', {
      runId,
      phase: 'idle',
      message: 'no active book',
      retriable: false,
    })
    return
  }

  const { summary, pipeline } = current
  const internals = pipeline as unknown as PipelineInternals

  const unsubscribeLlm = internals.bus.on('llm.call', (event) => {
    if (event.chapter !== undefined && event.chapter !== input.chapter) return
    addTokens(totalTokens, event)
    if (event.costUsd !== undefined) totalCostUsd += event.costUsd
  })
  const unsubscribePhase = internals.bus.on('pipeline.transition', (event) => {
    broadcast(win, 'event:pipeline-phase', {
      runId,
      phase: event.to,
      chapter: event.chapter ?? null,
    })
  })

  const reportPipelineError = (error: unknown): void => {
    errorReported = true
    broadcast(win, 'event:run-error', {
      runId,
      phase: safePhase(pipeline),
      message: messageFromUnknown(error),
      retriable: isRetriableError(error),
    })
  }

  const callPipeline = async <T>(
    operation: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await operation()
    } catch (error) {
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

  try {
    if (needsBookBible(pipeline.runtimeState())) {
      const architectInput: ArchitectInput = {
        bookTitle: summary.bookTitle,
        genre: summary.genre,
        platform: summary.platform,
        targetChapters: summary.targetChapters,
        chapterWordCount: summary.chapterWordCount,
        ...(summary.brief !== undefined ? { brief: summary.brief } : {}),
      }
      await callPipeline(() => pipeline.createBook(architectInput))
      callPipelineSync(() => pipeline.approveBookBible('system'))
      broadcast(win, 'event:gate-auto-approved', {
        runId,
        gate: 'book-bible',
        chapter: input.chapter,
      })
    }

    if (emitAbortIfRequested(runId, win, pipeline)) return

    callPipelineSync(() =>
      pipeline.beginChapter(input.chapter, input.tag as ChapterTag | undefined),
    )

    const plannerInput: PlannerInput = {
      chapterNumber: input.chapter,
      ...(input.chapter > 1
        ? previousChapterExcerpt(internals.snapshotStore, input.chapter)
        : {}),
    }
    const plannerOutput = await callPipeline(
      () => pipeline.plan(plannerInput) as Promise<PlannerOutput>,
    )

    callPipelineSync(() => pipeline.approvePlanMemo('system'))
    broadcast(win, 'event:gate-auto-approved', {
      runId,
      gate: 'plan',
      chapter: input.chapter,
    })

    const composerInput: ComposerInput = {
      plan: plannerOutput,
      runtimeState: pipeline.runtimeState(),
    }
    const composerOutput = await callPipeline(
      () => pipeline.compose(composerInput) as Promise<ComposerOutput>,
    )

    const writerInput: WriterInput = {
      context: composerOutput,
      memo: plannerOutput.body,
      targetWords: summary.chapterWordCount,
    }
    const writerOutput = await callPipeline(
      () => pipeline.write(writerInput) as Promise<WriterOutput>,
    )

    if (emitAbortIfRequested(runId, win, pipeline)) return

    const extractorOutput = await extractChapter(
      pipeline,
      input.chapter,
      writerOutput.chapterTitle,
      writerOutput.chapterText,
      callPipeline,
    )
    await reconcileChapter(
      pipeline,
      input.chapter,
      extractorOutput,
      callPipeline,
    )
    const auditReport = await auditChapter(
      pipeline,
      input,
      writerOutput.chapterTitle,
      writerOutput.chapterText,
      plannerOutput.body,
      callPipeline,
    )

    const gateDecision = await waitForReviseGate(
      runId,
      win,
      input.chapter,
      buildAuditGateSummary(auditReport),
    )
    if (gateDecision === 'abort' || emitAbortIfRequested(runId, win, pipeline)) {
      return
    }

    let effectiveChapterText = writerOutput.chapterText

    if (gateDecision === 'run') {
      const reviseInput: ReviserInput = {
        mode: 'instruct',
        instruction: 'address audit issues',
        chapterText: writerOutput.chapterText,
        chapterNumber: input.chapter,
        chapterTitle: writerOutput.chapterTitle,
      }
      const reviserOutput = await callPipeline(
        () => pipeline.revise(reviseInput) as Promise<ReviserOutput>,
      )
      effectiveChapterText = reviserOutput.revisedText

      const revisedExtractorOutput = await extractChapter(
        pipeline,
        input.chapter,
        writerOutput.chapterTitle,
        effectiveChapterText,
        callPipeline,
      )
      await reconcileChapter(
        pipeline,
        input.chapter,
        revisedExtractorOutput,
        callPipeline,
      )
      await auditChapter(
        pipeline,
        input,
        writerOutput.chapterTitle,
        effectiveChapterText,
        plannerOutput.body,
        callPipeline,
      )
    }

    callPipelineSync(() => pipeline.approve('system'))
    broadcast(win, 'event:gate-auto-approved', {
      runId,
      gate: 'chapter-proposal',
      chapter: input.chapter,
    })

    await maybeConsolidate(
      runId,
      input.chapter,
      pipeline,
      win,
      callPipeline,
      callPipelineSync,
    )

    const currentAtSave = bookManager.getCurrent()
    if (!currentAtSave) throw new Error('no active book')
    const chapterPath = path.join(
      currentAtSave.summary.path,
      '.swarm',
      'chapters',
      String(input.chapter).padStart(4, '0'),
      'text.md',
    )

    broadcast(win, 'event:chapter-saved', {
      chapter: input.chapter,
      path: chapterPath,
    })
    broadcast(win, 'event:run-completed', {
      runId,
      chapter: input.chapter,
      chapterPath,
      durationMs: Date.now() - startedAt,
      totalTokens,
      totalCostUsd,
    })
  } catch (error) {
    if (!(error instanceof ReportedPipelineError) && !errorReported) {
      broadcast(win, 'event:run-error', {
        runId,
        phase: safePhase(pipeline),
        message: messageFromUnknown(error),
        retriable: isRetriableError(error),
      })
    }
  } finally {
    unsubscribeLlm()
    unsubscribePhase()
    pendingReviseGates.delete(runId)
    abortedRunIds.delete(runId)
  }
}

async function extractChapter(
  pipeline: Pipeline,
  chapter: number,
  chapterTitle: string,
  chapterText: string,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
): Promise<ExtractorOutput> {
  const extractorInput: ExtractorInput = {
    chapterNumber: chapter,
    chapterTitle,
    chapterText,
  }
  return callPipeline(
    () => pipeline.extract(extractorInput) as Promise<ExtractorOutput>,
  )
}

async function reconcileChapter(
  pipeline: Pipeline,
  chapter: number,
  candidates: ExtractorOutput,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
): Promise<void> {
  const reconcilerInput: ReconcilerInput = {
    chapterNumber: chapter,
    candidates,
    currentTruth: pipeline.runtimeState(),
  }
  await callPipeline(() => pipeline.reconcile(reconcilerInput))
}

async function auditChapter(
  pipeline: Pipeline,
  input: BeginFullRunInput,
  chapterTitle: string,
  chapterText: string,
  memo: string,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
): Promise<AuditReport> {
  const auditorInput: AuditorInput = {
    chapterNumber: input.chapter,
    chapterTitle,
    chapterText,
    memo,
    currentTruth: pipeline.runtimeState(),
    profile: 'full',
    ...(input.tag !== undefined ? { chapterTag: input.tag } : {}),
  }
  return callPipeline(
    () => pipeline.audit(auditorInput) as Promise<AuditReport>,
  )
}

async function waitForReviseGate(
  runId: string,
  win: BrowserWindow | null,
  chapter: number,
  auditReport: AuditGateSummary,
): Promise<GateDecision> {
  return new Promise<GateDecision>((resolve) => {
    pendingReviseGates.set(runId, resolve)
    broadcast(win, 'event:revise-gate-pending', {
      runId,
      chapter,
      auditReport,
      suggestedReviseMode: 'instruct',
    })
  })
}

async function maybeConsolidate(
  runId: string,
  chapter: number,
  pipeline: Pipeline,
  win: BrowserWindow | null,
  callPipeline: <T>(operation: () => Promise<T>) => Promise<T>,
  callPipelineSync: <T>(operation: () => T) => T,
): Promise<void> {
  const unconsolidated = pipeline
    .runtimeState()
    .summaries
    .filter((summary): summary is ChapterSummary => summary.kind === 'chapter')
    .sort((a, b) => a.chapter - b.chapter)

  if (unconsolidated.length < 10) return

  let foundWindow = false
  for (let start = 0; start <= unconsolidated.length - 10; start += 1) {
    const window = unconsolidated.slice(start, start + 10)
    const first = window[0]
    const last = window[window.length - 1]
    if (!first || !last) continue
    if (last.chapter - first.chapter !== 9) continue

    foundWindow = true
    const consolidatorInput: ConsolidatorInput = {
      rangeStart: first.chapter,
      rangeEnd: last.chapter,
      summaries: window,
      currentTruth: pipeline.runtimeState(),
    }
    await callPipeline(() => pipeline.consolidate(consolidatorInput))
    callPipelineSync(() => pipeline.approveConsolidation('system'))
    broadcast(win, 'event:gate-auto-approved', {
      runId,
      gate: 'consolidation',
      chapter,
    })
    break
  }

  if (!foundWindow) {
    broadcast(win, 'event:log', makeLogLine(
      'info',
      'consolidate skipped: no contiguous 10-window in unconsolidated summaries',
    ))
  }
}

function previousChapterExcerpt(
  snapshotStore: SnapshotStore,
  chapter: number,
): { previousChapterExcerpt?: string } {
  const previous = snapshotStore.get(chapter - 1)
  if (!previous) return {}
  return { previousChapterExcerpt: previous.text.slice(-500) }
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

function buildAuditGateSummary(report: AuditReport): AuditGateSummary {
  const modules: readonly AuditModule[] = [
    'prose-surface',
    'memo-compliance',
    'continuity',
    'structural',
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

function addTokens(totalTokens: TokenTotals, event: LlmCallEvent): void {
  if (!event.tokens) return
  totalTokens.prompt += event.tokens.prompt
  totalTokens.completion += event.tokens.completion
}

function safePhase(pipeline: Pipeline): PipelinePhase {
  return pipeline.phase()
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

function makeLogLine(level: LogLine['level'], text: string): LogLine {
  return {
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
