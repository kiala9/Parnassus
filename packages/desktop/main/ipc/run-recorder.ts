/**
 * RunRecorder - one per pipeline run (P6-3a). Bridges agent deltas to both
 * the live UI (throttled event:pipeline-stream) and disk (events.jsonl via
 * RunArchiveStore). Same merged segment goes to both sinks, so live and
 * replay are byte-identical.
 *
 * Throttle: deltas of the same (stage,kind) accumulate; a scheduled flush
 * (~33ms ~= 30fps) emits the merged segment. finalize() force-flushes.
 *
 * Resilience: recording is best-effort, and record() never throws.
 */
import type {
  AuditReport,
  Phase1GuardrailSnapshot,
  RunStagedInfo,
  WriterContextLaunchModeV0,
  WriterContextLaunchTelemetryV0,
} from '@muses/writing-contracts'
import type {
  AgentDelta,
  RunArchiveEvent,
  RunArchiveStore,
  RunArchiveWriteOutcome,
  RunCheckpointInput,
  RunMeta,
} from '@muses/writing-core'
import type { RendererEvents } from '../../shared/ipc-contract.js'

type RendererEventName = keyof RendererEvents
type Broadcast = <T extends RendererEventName>(channel: T, payload: RendererEvents[T]) => void

export interface RunRecorderOptions {
  readonly runId: string
  readonly chapter: number
  readonly bookId: string
  readonly store: RunArchiveStore
  readonly broadcast: Broadcast
  readonly tag?: string
  readonly modelOverride?: string
  /** Canonical per-run rollout authority. New runs persist an explicit LEGACY default. */
  readonly writerContextLaunchMode?: WriterContextLaunchModeV0
  /** epoch ms; injectable for tests. Default Date.now. */
  readonly now?: () => number
  /** Existing run start time when reopening a staged run for retry. */
  readonly startedAt?: number
  /** Sticky completeness from archived metadata when reconstructing a recorder. */
  readonly priorRecordingComplete?: boolean
  /** schedule a flush; default setTimeout(fn, 33). Injectable for tests. */
  readonly scheduleFlush?: (fn: () => void) => NodeJS.Timeout
  readonly clearFlush?: (h: NodeJS.Timeout) => void
  readonly initialSeq?: number
}

interface PendingSeg {
  stage: string
  agent: string
  kind: 'text' | 'thinking'
  text: string
}

type SequencedArchiveEvent = RunArchiveEvent & { seq: number }
type EditOpEvent = Extract<RunArchiveEvent, { type: 'edit-op' }>
type DraftAttemptEvent = Extract<RunArchiveEvent, { type: 'draft-attempt' }>
type EditOpInput = Omit<EditOpEvent, 'type' | 't' | 'runId' | 'seq'>
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never
type DraftAttemptInput = DistributiveOmit<DraftAttemptEvent, 'type' | 't' | 'runId' | 'seq'>
type AuditReportInput = { readonly attemptId?: string }

function archiveWriteFailed(
  outcome: void | RunArchiveWriteOutcome,
): outcome is Extract<RunArchiveWriteOutcome, { readonly ok: false }> {
  return outcome !== undefined && !outcome.ok
}

function buildDraftAttemptEvent(
  input: DraftAttemptInput,
  base: Pick<DraftAttemptEvent, 't' | 'runId' | 'seq'>,
): DraftAttemptEvent {
  switch (input.status) {
    case 'working':
      return { type: 'draft-attempt', ...base, ...input }
    case 'committed':
      return { type: 'draft-attempt', ...base, ...input }
    case 'failed':
      return { type: 'draft-attempt', ...base, ...input }
    case 'aborted':
      return { type: 'draft-attempt', ...base, ...input }
  }
}

function nextSeqFromArchive(store: RunArchiveStore, runId: string): number {
  try {
    let max = -1
    const events = store.readEvents(runId)
    for (const event of events) {
      const seq = (event as { seq?: unknown }).seq
      if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) {
        max = Math.max(max, seq)
      }
    }
    return Math.max(max + 1, events.length)
  } catch {
    return 0
  }
}

export class RunRecorder {
  private readonly o: Required<Pick<RunRecorderOptions, 'now' | 'scheduleFlush' | 'clearFlush'>> &
    RunRecorderOptions
  private readonly startedAt: number
  private seq = 0
  private pending: PendingSeg | null = null
  private flushHandle: NodeJS.Timeout | null = null
  private flushScheduled = false
  private recordingComplete: boolean
  private store: RunArchiveStore
  private pendingPhaseMirror: { phase: string; seq: number } | null = null
  private latestCommittedDraftAttemptId: string | undefined

  constructor(options: RunRecorderOptions) {
    this.o = {
      now: options.now ?? (() => Date.now()),
      scheduleFlush: options.scheduleFlush ?? ((fn) => setTimeout(fn, 33)),
      clearFlush: options.clearFlush ?? ((h) => clearTimeout(h)),
      ...options,
    }
    this.store = options.store
    this.startedAt = options.startedAt ?? this.o.now()
    this.recordingComplete = options.priorRecordingComplete ?? true
    this.seq = Math.max(0, options.initialSeq ?? nextSeqFromArchive(options.store, options.runId))
  }

  private rel(): number {
    return Math.max(0, this.o.now() - this.startedAt)
  }

  private append(event: RunArchiveEvent): void {
    try {
      if (archiveWriteFailed(this.store.appendEvent(this.o.runId, event))) {
        this.recordingComplete = false
      }
    } catch {
      this.recordingComplete = false
    }
  }

  private safeBroadcast<T extends RendererEventName>(channel: T, payload: RendererEvents[T]): void {
    try {
      this.o.broadcast(channel, payload)
    } catch {
      this.recordingComplete = false
    }
  }

  begin(): void {
    const meta: RunMeta = {
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      ...(this.o.tag !== undefined ? { tag: this.o.tag } : {}),
      ...(this.o.modelOverride !== undefined ? { modelOverride: this.o.modelOverride } : {}),
      writerContextLaunchMode: this.o.writerContextLaunchMode ?? 'LEGACY',
      runArchiveProtocol: 'writer-context-launch-v0' as const,
      startedAt: this.startedAt,
      status: 'running',
      recordingComplete: true,
    }
    try {
      if (archiveWriteFailed(this.store.beginRun(meta))) {
        this.recordingComplete = false
      }
    } catch {
      this.recordingComplete = false
    }
    this.appendSequenced({
      type: 'run-started',
      t: 0,
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
    })
  }

  stageEntered(stage: string, agent: string): void {
    this.flush()
    const event = this.appendSequenced({ type: 'stage-entered', t: this.rel(), stage, agent })
    this.pendingPhaseMirror = { phase: stage, seq: event.seq }
  }

  stageExited(
    stage: string,
    meta: { model?: string; tokens?: { prompt: number; completion: number }; cost?: number },
  ): void {
    this.flush()
    const event = this.appendSequenced({
      type: 'stage-exited',
      t: this.rel(),
      stage,
      ...(meta.model ? { model: meta.model } : {}),
      ...(meta.tokens ? { tokens: meta.tokens } : {}),
      ...(meta.cost !== undefined ? { cost: meta.cost } : {}),
    })
    this.safeBroadcast('event:pipeline-stage-exited', {
      runId: this.o.runId,
      stage,
      seq: event.seq,
    })
  }

  auditReport(report: AuditReport, input: AuditReportInput = {}): void {
    this.flush()
    const attemptId = input.attemptId ?? this.latestCommittedDraftAttemptId
    const event = this.appendSequenced({
      type: 'audit-report',
      t: this.rel(),
      report,
      ...(attemptId !== undefined ? { attemptId } : {}),
    })
    this.safeBroadcast('event:pipeline-audit-report', {
      runId: this.o.runId,
      report,
      seq: event.seq,
      ...(event.attemptId !== undefined ? { attemptId: event.attemptId } : {}),
    })
  }

  private nextSeq(): number {
    return this.seq++
  }

  private appendSequenced<T extends RunArchiveEvent>(
    event: T,
    seq = this.nextSeq(),
  ): T & SequencedArchiveEvent {
    const sequenced = { ...event, seq } as T & SequencedArchiveEvent
    this.append(sequenced)
    return sequenced
  }

  phaseChanged(input: { phase: string; chapter: number | null }): void {
    this.flush()
    const pending = this.pendingPhaseMirror
    if (pending?.phase !== input.phase) return
    this.pendingPhaseMirror = null
    this.safeBroadcast('event:pipeline-phase', {
      runId: this.o.runId,
      phase: input.phase,
      chapter: input.chapter,
      seq: pending.seq,
    })
  }

  checkpoint(input: RunCheckpointInput): void {
    try {
      this.store.writeCheckpoint(this.o.runId, input)
    } catch {
      this.recordingComplete = false
    }
    this.appendSequenced({
      type: 'checkpoint-written',
      t: this.rel(),
      runId: this.o.runId,
      stage: input.checkpoint.stage,
      attempt: input.checkpoint.attempt,
      productKind: input.checkpoint.productKind,
      productRef: input.checkpoint.productRef,
      status: input.checkpoint.status,
    })
  }

  phase1Guardrail(snapshot: Phase1GuardrailSnapshot): void {
    this.flush()
    this.appendSequenced({
      type: 'phase1-guardrail',
      t: this.rel(),
      snapshot,
    })
  }

  writerContextLaunchTelemetry(telemetry: WriterContextLaunchTelemetryV0): void {
    this.flush()
    this.appendSequenced({
      type: 'writer-context-launch-telemetry',
      t: this.rel(),
      telemetry,
    })
  }

  editOp(input: EditOpInput): void {
    this.flush()
    const seq = this.nextSeq()
    const event: EditOpEvent = {
      type: 'edit-op',
      t: this.rel(),
      runId: this.o.runId,
      seq,
      ...input,
    }
    this.append(event)
    const range = event.range !== undefined
      ? {
          baselineRevision: event.range.baselineRevision,
          charStart: event.range.charStart,
          charEnd: event.range.charEnd,
          ...(event.range.lineStart !== undefined ? { lineStart: event.range.lineStart } : {}),
          ...(event.range.lineEnd !== undefined ? { lineEnd: event.range.lineEnd } : {}),
        }
      : undefined
    this.safeBroadcast('event:pipeline-edit-op', {
      runId: this.o.runId,
      stage: event.stage,
      agent: event.agent,
      attemptId: event.attemptId,
      attempt: event.attempt,
      opId: event.opId,
      seq,
      state: event.state,
      tool: event.tool,
      issueIds: event.issueIds,
      summary: event.summary,
      ...(range !== undefined ? { range } : {}),
      ...(event.oldSnippet !== undefined ? { oldSnippet: event.oldSnippet } : {}),
      ...(event.newSnippet !== undefined ? { newSnippet: event.newSnippet } : {}),
      ...(event.stats !== undefined ? { stats: event.stats } : {}),
      ...(event.error !== undefined ? { error: event.error } : {}),
    })
  }

  draftAttempt(input: DraftAttemptInput): void {
    this.flush()
    const seq = this.nextSeq()
    const event = buildDraftAttemptEvent(input, {
      t: this.rel(),
      runId: this.o.runId,
      seq,
    })
    this.append(event)
    if (event.status === 'committed') {
      this.latestCommittedDraftAttemptId = event.attemptId
    }
    this.safeBroadcast('event:pipeline-draft-attempt', {
      runId: this.o.runId,
      chapter: event.chapter,
      attemptId: event.attemptId,
      seq,
      ...(event.parentAttemptId !== undefined ? { parentAttemptId: event.parentAttemptId } : {}),
      ...(event.revision !== undefined ? { revision: event.revision } : {}),
      ...(event.parentRevision !== undefined ? { parentRevision: event.parentRevision } : {}),
      agent: event.agent,
      stage: event.stage,
      status: event.status,
      issueIds: event.issueIds,
      ...(event.reason !== undefined ? { reason: event.reason } : {}),
      ...(event.causeCategory !== undefined ? { causeCategory: event.causeCategory } : {}),
    })
  }

  /** Force-flush buffered delta segments to the archive. Ship 1 uses this
   *  before reconstructing a writing partial from events.jsonl at stage time —
   *  the ~33ms throttle may still be holding the tail of the stream. */
  flushPending(): void {
    this.flush()
  }

  record(d: AgentDelta): void {
    try {
      // Flush on stage, AGENT, or kind change. The agent check matters when two
      // agents share a phase concurrently — the common auditor ('auditor') and
      // the continuity sidecar ('auditor-consistency') both stream 'auditing'
      // 'thinking' deltas at once. Without it the second agent's deltas append
      // to the first's pending segment and inherit the wrong agent tag, so the
      // sidecar's reasoning lands on the common-auditor capsule (and vice versa)
      // in both the live stream and the archive.
      if (
        this.pending &&
        (this.pending.stage !== d.stage ||
          this.pending.agent !== d.agent ||
          this.pending.kind !== d.kind)
      ) {
        this.flush()
      }
      if (!this.pending) {
        this.pending = { stage: d.stage, agent: d.agent, kind: d.kind, text: '' }
      }
      this.pending.text += d.delta
      if (!this.flushScheduled) {
        this.flushScheduled = true
        const handle = this.o.scheduleFlush(() => this.flush())
        if (this.flushScheduled) {
          this.flushHandle = handle
        }
      }
    } catch {
      this.recordingComplete = false
    }
  }

  private flush(): void {
    if (this.flushHandle !== null) {
      this.o.clearFlush(this.flushHandle)
      this.flushHandle = null
    }
    this.flushScheduled = false

    const seg = this.pending
    if (!seg || seg.text.length === 0) {
      this.pending = null
      return
    }
    this.pending = null
    const t = this.rel()
    const event = this.appendSequenced({
      type: 'delta',
      t,
      stage: seg.stage,
      agent: seg.agent,
      kind: seg.kind,
      text: seg.text,
    })
    this.safeBroadcast('event:pipeline-stream', {
      runId: this.o.runId,
      stage: seg.stage,
      agent: seg.agent,
      kind: seg.kind,
      delta: seg.text,
      seq: event.seq,
    })
  }

  finalize(
    terminated: 'completed' | 'aborted' | 'errored',
    totals: { tokens: { prompt: number; completion: number }; cost: number; durationMs: number },
  ): void {
    this.flush()
    this.appendSequenced({ type: 'run-ended', t: this.rel(), terminated, totals })
    const endedAt = this.o.now()
    this.finalizeMeta({
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      ...(this.o.tag !== undefined ? { tag: this.o.tag } : {}),
      ...(this.o.modelOverride !== undefined ? { modelOverride: this.o.modelOverride } : {}),
      writerContextLaunchMode: this.o.writerContextLaunchMode ?? 'LEGACY',
      runArchiveProtocol: 'writer-context-launch-v0' as const,
      startedAt: this.startedAt,
      endedAt,
      status: terminated,
      totals,
      recordingComplete: this.recordingComplete,
    })
    this.safeBroadcast('event:pipeline-stream-done', {
      runId: this.o.runId,
      ok: terminated === 'completed',
      ...(terminated !== 'completed' ? { error: terminated } : {}),
    })
  }

  stage(
    staged: RunStagedInfo,
    totals: { tokens: { prompt: number; completion: number }; cost: number; durationMs: number },
  ): void {
    this.flush()
    const at = this.o.now()
    const event = this.appendSequenced({
      type: 'run-staged',
      t: this.rel(),
      runId: this.o.runId,
      at,
      ...staged,
    })
    this.safeBroadcast('event:run-staged', {
      runId: this.o.runId,
      chapter: this.o.chapter,
      seq: event.seq,
      at,
      ...staged,
    })
    this.appendSequenced({ type: 'run-ended', t: this.rel(), terminated: 'staged', totals })
    const endedAt = this.o.now()
    this.finalizeMeta({
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      ...(this.o.tag !== undefined ? { tag: this.o.tag } : {}),
      ...(this.o.modelOverride !== undefined ? { modelOverride: this.o.modelOverride } : {}),
      writerContextLaunchMode: this.o.writerContextLaunchMode ?? 'LEGACY',
      runArchiveProtocol: 'writer-context-launch-v0' as const,
      startedAt: this.startedAt,
      endedAt,
      status: 'staged',
      staged,
      totals,
      recordingComplete: this.recordingComplete,
    })
    this.safeBroadcast('event:pipeline-stream-done', {
      runId: this.o.runId,
      ok: false,
      error: 'staged',
    })
  }

  reopenForRetry(input: { stage: string; previousAttempt: number; nextAttempt: number }): void {
    this.flush()
    const event = this.appendSequenced({
      type: 'stage-retry-started',
      t: this.rel(),
      runId: this.o.runId,
      stage: input.stage,
      previousAttempt: input.previousAttempt,
      nextAttempt: input.nextAttempt,
    })
    this.safeBroadcast('event:stage-retry-started', {
      runId: this.o.runId,
      chapter: this.o.chapter,
      seq: event.seq,
      stage: input.stage,
      previousAttempt: input.previousAttempt,
      nextAttempt: input.nextAttempt,
    })
    this.finalizeMeta({
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      ...(this.o.tag !== undefined ? { tag: this.o.tag } : {}),
      ...(this.o.modelOverride !== undefined ? { modelOverride: this.o.modelOverride } : {}),
      writerContextLaunchMode: this.o.writerContextLaunchMode ?? 'LEGACY',
      runArchiveProtocol: 'writer-context-launch-v0' as const,
      startedAt: this.startedAt,
      status: 'running',
      recordingComplete: this.recordingComplete,
    })
  }

  reopenForResume(input: { stage: string; attempt: number; degraded: boolean }): void {
    this.flush()
    const event = this.appendSequenced({
      type: 'stage-resume-started',
      t: this.rel(),
      runId: this.o.runId,
      stage: input.stage,
      attempt: input.attempt,
      degraded: input.degraded,
    })
    this.safeBroadcast('event:stage-resume-started', {
      runId: this.o.runId,
      chapter: this.o.chapter,
      seq: event.seq,
      stage: input.stage,
      attempt: input.attempt,
      degraded: input.degraded,
    })
    this.finalizeMeta({
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      ...(this.o.tag !== undefined ? { tag: this.o.tag } : {}),
      ...(this.o.modelOverride !== undefined ? { modelOverride: this.o.modelOverride } : {}),
      writerContextLaunchMode: this.o.writerContextLaunchMode ?? 'LEGACY',
      runArchiveProtocol: 'writer-context-launch-v0' as const,
      startedAt: this.startedAt,
      status: 'running',
      recordingComplete: this.recordingComplete,
    })
  }

  private finalizeMeta(meta: RunMeta): void {
    try {
      const outcome = this.store.finalizeRun(meta)
      if (!archiveWriteFailed(outcome)) return
      this.recordingComplete = false
    } catch {
      this.recordingComplete = false
    }

    // A transient terminal-meta failure must never leave a later successful
    // write certifying an incomplete event stream as complete. Retry once with
    // the degraded bit already set; recording remains best-effort/nonthrowing.
    try {
      this.store.finalizeRun({ ...meta, recordingComplete: false })
    } catch {
      // Best-effort archive only.
    }
  }
}
