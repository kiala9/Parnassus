import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { PipelinePhase, RiskBrief, StoryConflictWarning } from '@muses/writing-contracts'
import type {
  ChapterTagLite,
  CoexistingGateSurface,
  IpcResponse,
  RendererEvents,
} from '../../../shared/ipc-contract'
import type { ChatMessageMetadata, ModelOverrideKey } from '../../../shared/session'
import { onRendererRunPurged } from '../utils/run-purge-notification'
import { clearGateDraft } from './use-gate-draft'
import { shouldClearGateDraftOnRunEnd } from '../utils/dismiss-policy'

export type RunStatus =
  | 'idle'
  | 'running'
  | 'awaiting-revise-decision'
  | 'aborting'    // P3-2-1.5 BC7: transient state between user click and event:run-ended
  | 'completed'
  | 'errored'
  | 'aborted'
  | 'staged'

export interface RunState {
  runId: string | null
  status: RunStatus
  phase: string
  chapter: number | null
  tokensPrompt: number
  tokensCompletion: number
  llmCallCount: number
  modelOverride?: ModelOverrideKey
  /**
   * P5-4: cumulative USD cost across all LLM calls in this run. Sums
   * `event.cost ?? 0`; events without cost contribute 0. Unified `cost`
   * field matches LlmCallEventSchema after T1's alias drop.
   */
  cost: number
  /**
   * P5-4: per-phase cost attribution. Keyed by `LlmCallEvent.stage` at
   * emit time (NOT `state.phase` from reducer state — reading the
   * event-intrinsic stage is race-free by construction; see spec §10#6).
   * Partial because phases with zero LLM calls have no entry — UI
   * renders "—" for missing keys.
   */
  costByPhase: Partial<Record<PipelinePhase, number>>
  durationMs: number
  logTail: string[]
  sources: RendererEvents['event:composer-context']['sources']
  reviseGate: RendererEvents['event:revise-gate-pending'] | null
  continuityGate: ContinuityGateEvent | null
  /**
   * P7-2: narrative-consistency conflicts the Reconciler flagged this run.
   * Detection is wired end-to-end; one-click truth writeback remains deferred.
   */
  storyConflictWarnings: ReadonlyArray<StoryConflictWarning>
  /**
   * P7-2-WRITEBACK: backend-authoritative pending accept-new decisions for the
   * shown conflicts (sourced from the IPC return / revise-gate event /
   * staged-takeover surface). Drives each card's "已选:采纳本章" state and
   * survives staged→resume. Committed to the truth ledger on approve.
   */
  storyConflictDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }>
  riskBrief: RiskBrief
  /**
   * P7-2: whether a continuity audit is due at this chapter's decision point.
   * When due, the audit is the sole authority and the NAK StoryConflict cards
   * are held (see story-conflict-visibility). Set at the revise-gate surface.
   */
  continuityAuditDue: boolean
  /**
   * Backend-authoritative: whether continuity gate is settled enough to accept-draft.
   * Sourced from revise-gate-pending payload; default true when no revise gate.
   */
  continuitySettled: boolean
  error: { phase: string; message: string; retriable: boolean } | null
  chapterPath: string | null
}

const LOW_RISK_BRIEF: RiskBrief = { riskLevel: 'low', reasons: [] }

const INITIAL: RunState = {
  runId: null,
  status: 'idle',
  phase: 'idle',
  chapter: null,
  tokensPrompt: 0,
  tokensCompletion: 0,
  llmCallCount: 0,
  cost: 0,
  costByPhase: {},
  durationMs: 0,
  logTail: [],
  sources: [],
  reviseGate: null,
  continuityGate: null,
  storyConflictWarnings: [],
  storyConflictDecisions: [],
  riskBrief: LOW_RISK_BRIEF,
  continuityAuditDue: false,
  continuitySettled: true,
  error: null,
  chapterPath: null,
}

/**
 * Ship 3 follow-up — map a live chapter run (LiveRunRegistry) into a RunState so
 * the console can show a live ticket when useBeginChapter's own runState is idle
 * (e.g. after abort+resume the resumed run lives in the registry under a different
 * runId, and this hook's runState was reset by event:run-purged). Degraded: no
 * cost/sources/tokens — the registry snapshot doesn't carry them — but progress,
 * chapter, and elapsed render instead of the blank 未有排场 state.
 */
export function chapterLiveRunToRunState(
  live: {
    id: string
    chapter: number
    phase?: string
    status: 'running' | 'blocked' | 'done' | 'failed'
    startedAt: number
  },
  nowMs: number,
): RunState {
  const status: RunStatus =
    live.status === 'blocked'
      ? 'awaiting-revise-decision'
      : live.status === 'done'
        ? 'completed'
        : live.status === 'failed'
          ? 'errored'
          : 'running'
  return {
    ...INITIAL,
    runId: live.id,
    chapter: live.chapter,
    phase: live.phase ?? 'writing',
    status,
    durationMs: Math.max(0, nowMs - live.startedAt),
  }
}

const TAIL_MAX = 6

type PipelinePhaseEvent = RendererEvents['event:pipeline-phase']
type ReviseGateEvent = RendererEvents['event:revise-gate-pending']
type ContinuityGateEvent = RendererEvents['event:continuity-audit-gate']

function reviseGateIdentity(gate: ReviseGateEvent): string {
  // User-added issues (改本章) must not change identity — same audit round.
  const auditIssueIds = (gate.reviseIssues ?? [])
    .filter((i) => !i.userAdded)
    .map((i) => i.id)
    .join(',')
  return `${gate.runId}:${gate.chapter}:${auditIssueIds}`
}

interface BufferedRunEvents {
  phase?: PipelinePhaseEvent
  reviseGate?: ReviseGateEvent
  continuityGate?: ContinuityGateEvent
}

function withReviseGateState(state: RunState, gate: ReviseGateEvent): RunState {
  return {
    ...state,
    status: 'awaiting-revise-decision',
    phase: 'awaiting_decisions',
    chapter: gate.chapter,
    reviseGate: gate,
    storyConflictWarnings: gate.storyConflictWarnings,
    storyConflictDecisions: gate.pendingDecisions ?? [],
    riskBrief: gate.riskBrief,
    continuityAuditDue: gate.continuityAuditDue,
    continuitySettled: gate.continuitySettled,
  }
}

function withContinuityGateState(state: RunState, gate: ContinuityGateEvent): RunState {
  return {
    ...state,
    status: state.status === 'awaiting-revise-decision' ? state.status : 'running',
    phase: gate.phase,
    chapter: gate.chapter,
    continuityGate: gate,
  }
}

function compactEventReason(
  value: string | undefined,
  fallback = 'unknown',
): string {
  const trimmed = value?.trim()
  if (!trimmed) return fallback
  return trimmed.length > 96 ? `${trimmed.slice(0, 93)}...` : trimmed
}

function optionalStringField<T extends object>(
  value: T,
  key: string,
): string | undefined {
  const field = (value as Record<string, unknown>)[key]
  return typeof field === 'string' ? field : undefined
}

export function useBeginChapter() {
  const [state, setState] = useState<RunState>(INITIAL)
  // P7-2-WRITEBACK: warningIds the user chose 两说待定 on — hidden for this run
  // only (re-flags next chapter). Front-end state; reset when a fresh revise
  // gate arrives so a new decision surface re-shows everything.
  const [dismissedConflicts, setDismissedConflicts] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  // SP1: warningIds the user queued via 改本章 — drives the conflict-card feedback.
  const [rewrittenConflicts, setRewrittenConflicts] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const startTimeRef = useRef<number>(0)
  // SP-K T8: the book THIS hook's run belongs to. llm.call events carry
  // bookId but no runId; under free book switching a background run's events
  // interleave with the current book's — the cost/token counters must only
  // accumulate this run's book. Captured at begin/takeover; null (no filter)
  // when the book channel is unavailable (degrades to legacy behavior).
  const runBookIdRef = useRef<string | null>(null)
  const pendingPhaseEventsRef = useRef(new Map<string, PipelinePhaseEvent>())
  const pendingReviseGatesRef = useRef(new Map<string, ReviseGateEvent>())
  const pendingContinuityGatesRef = useRef(new Map<string, ContinuityGateEvent>())
  const lastReviseGateIdentityRef = useRef<string | null>(null)

  const bufferedEventsForRun = useCallback((runId: string): BufferedRunEvents => {
    const phase = pendingPhaseEventsRef.current.get(runId)
    const reviseGate = pendingReviseGatesRef.current.get(runId)
    const continuityGate = pendingContinuityGatesRef.current.get(runId)
    return {
      ...(phase ? { phase } : {}),
      ...(reviseGate ? { reviseGate } : {}),
      ...(continuityGate ? { continuityGate } : {}),
    }
  }, [])

  const clearBufferedEventsForRun = useCallback((runId: string): void => {
    pendingPhaseEventsRef.current.delete(runId)
    pendingReviseGatesRef.current.delete(runId)
    pendingContinuityGatesRef.current.delete(runId)
  }, [])

  useEffect(() => {
    const offs: Array<() => void> = []

    const pushTail = (line: string) =>
      setState((s) => ({
        ...s,
        logTail: [...s.logTail, line].slice(-TAIL_MAX),
      }))

    const offPhase = window.muses?.events.onPipelinePhase((p) => {
      pendingPhaseEventsRef.current.set(p.runId, p)
      setState((s) => {
        if (s.runId !== p.runId) return s
        // Legacy serial continuity: park flips phase before continuity-audit-gate
        // lands — revise resolver is dead. Coexistence flow stays at
        // awaiting_decisions and keeps reviseGate; this branch only runs for the
        // legacy park phase.
        if (p.phase === 'awaiting_continuity_acceptance' && !s.continuityGate) {
          return {
            ...s,
            status: 'running',
            reviseGate: null,
            phase: p.phase,
            chapter: p.chapter,
          }
        }
        // point-2: terminal-phase fallback. The SM reaching 'completed' is a
        // terminal signal; if event:run-completed/run-ended was missed or raced,
        // the drawer used to stick at '完成 · 进行中'. Flip to terminal here too.
        if (
          p.phase === 'completed' &&
          (s.status === 'running' ||
            s.status === 'awaiting-revise-decision' ||
            s.status === 'aborting')
        ) {
          return {
            ...s,
            status: 'completed',
            phase: p.phase,
            chapter: p.chapter,
            reviseGate: null,
            continuityGate: null,
          }
        }
        return { ...s, phase: p.phase, chapter: p.chapter }
      })
      pushTail(`phase → ${p.phase}`)
    })
    if (offPhase) offs.push(offPhase)

    const offSources = window.muses?.events.onComposerContext((c) => {
      setState((s) =>
        s.runId === c.runId
          ? { ...s, sources: c.sources }
          : s,
      )
    })
    if (offSources) offs.push(offSources)

    const offGate = window.muses?.events.onGateAutoApproved((g) => {
      setState((s) =>
        s.runId === g.runId
          ? {
              ...s,
              logTail: s.logTail.slice(-TAIL_MAX + 1),
              ...(g.storyConflictWarnings !== undefined
                ? {
                    storyConflictWarnings: g.storyConflictWarnings,
                    riskBrief: g.riskBrief ?? s.riskBrief,
                  }
                : {}),
            }
          : s,
      )
      pushTail(`auto-approve · ${g.gate}`)
    })
    if (offGate) offs.push(offGate)

    const offStagedClaimed = window.muses?.events.onStagedOutlineClaimed((c) => {
      pushTail(`用了预存细纲 · 第 ${c.chapter} 章（跳过 planner）`)
    })
    if (offStagedClaimed) offs.push(offStagedClaimed)

    const offRevise = window.muses?.events.onReviseGatePending((r) => {
      pendingReviseGatesRef.current.set(r.runId, r)
      setState((s) =>
        s.runId === r.runId ? withReviseGateState(s, r) : s,
      )
      const identity = reviseGateIdentity(r)
      if (lastReviseGateIdentityRef.current !== identity) {
        setDismissedConflicts(new Set())
        setRewrittenConflicts(new Set())
      }
      lastReviseGateIdentityRef.current = identity
      pushTail(`revise gate · ${r.auditReport.totalIssues} issues`)
    })
    if (offRevise) offs.push(offRevise)

    const offContinuity = window.muses?.continuityAudit?.onGateUpdated((g) => {
      pendingContinuityGatesRef.current.set(g.runId, g)
      setState((s) =>
        s.runId === g.runId ? withContinuityGateState(s, g) : s,
      )
      pushTail(`continuity gate updated · phase: ${g.phase}`)
    })
    if (offContinuity) offs.push(offContinuity)

    const offError = window.muses?.events.onRunError((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: e.message === 'aborted' ? 'aborted' : 'errored',
              phase: e.phase,
              error: {
                phase: e.phase,
                message: e.message,
                retriable: e.retriable,
              },
            }
          : s,
      )
      pushTail(`error · ${e.phase}: ${e.message}`)
    })
    if (offError) offs.push(offError)

    const offStaged = window.muses?.events.onRunStaged?.((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: 'staged',
              phase: e.phase,
              chapter: e.chapter,
              reviseGate: null,
              continuityGate: null,
              continuityAuditDue: false,
            }
          : s,
      )
      pushTail(`staged · ${e.phase}`)
    })
    if (offStaged) offs.push(offStaged)

    const offRetryStarted = window.muses?.events.onStageRetryStarted?.((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: 'running',
              phase: e.stage,
              chapter: e.chapter,
              reviseGate: null,
              continuityGate: null,
              error: null,
            }
          : s,
      )
      pushTail(`retry · ${e.stage}`)
    })
    if (offRetryStarted) offs.push(offRetryStarted)

    const offResumeStarted = window.muses?.events.onStageResumeStarted?.((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: 'running',
              phase: e.stage,
              chapter: e.chapter,
              reviseGate: null,
              continuityGate: null,
              error: null,
            }
          : s,
      )
      pushTail(`resume · ${e.stage}`)
    })
    if (offResumeStarted) offs.push(offResumeStarted)

    const offStageReleased = window.muses?.events.onStageReleased?.((e) => {
      setState((s) =>
        s.runId === e.runId
          ? {
              ...s,
              status: 'running',
              phase: 'extracting',
              chapter: e.chapter,
              reviseGate: null,
              continuityGate: null,
              error: null,
            }
          : s,
      )
      pushTail('release · extracting')
    })
    if (offStageReleased) offs.push(offStageReleased)

    const handlePurged = (e: RendererEvents['event:run-purged']) => {
      clearBufferedEventsForRun(e.runId)
      setState((s) => (s.runId === e.runId ? { ...INITIAL } : s))
      setDismissedConflicts(new Set())
      setRewrittenConflicts(new Set())
      lastReviseGateIdentityRef.current = null
      pushTail(`purged · chapter ${e.chapter}`)
    }
    const offPurged = window.muses?.events.onRunPurged?.(handlePurged)
    if (offPurged) offs.push(offPurged)
    offs.push(onRendererRunPurged(handlePurged))

    const offCompleted = window.muses?.events.onRunCompleted((c) => {
      clearBufferedEventsForRun(c.runId)
      setState((s) =>
        s.runId === c.runId
          ? {
              ...s,
              status: 'completed',
              phase: 'completed',
              chapterPath: c.chapterPath,
              durationMs: c.durationMs,
              tokensPrompt: c.totalTokens.prompt,
              tokensCompletion: c.totalTokens.completion,
              // IPC payload `totalCostUsd` is unchanged by P5-4 (main
              // process IPC contract). We map it to the renamed local
              // state field `cost` here. costByPhase keeps the
              // incremental entries built up via onMusesEvent below.
              cost: c.totalCostUsd,
            }
          : s,
      )
      pushTail(`completed · ${c.chapterPath}`)
    })
    if (offCompleted) offs.push(offCompleted)

    const offEnded = window.muses?.events.onRunEnded((e) => {
      // P3-2-1.5 BC2: hard abort via PipelineAbortError exits through this
      // event (not event:run-error). Without this subscription, the drawer
      // never transitions out of 'running' state after a hard abort.
      clearBufferedEventsForRun(e.runId)
      if (e.kind === 'chapter' && shouldClearGateDraftOnRunEnd(e.terminated)) {
        clearGateDraft(e.runId)
      }
      setState((s) => {
        if (s.runId !== e.runId) return s
        if (e.kind !== 'chapter') return s  // bookbible cycles have their own hook
        if (e.terminated === 'staged') {
          return {
            ...s,
            status: 'staged',
            reviseGate: null,
          }
        }
        // If we already received event:run-completed, status is already 'completed'.
        // If we already received event:run-error, status is already 'errored'/'aborted'.
        // event:run-ended is the universal post-cycle event, so ONLY transition if
        // status is still 'running' / 'awaiting-revise-decision' (no terminal event seen yet).
        if (
          s.status !== 'running' &&
          s.status !== 'awaiting-revise-decision' &&
          s.status !== 'aborting'
        ) return s
        const newStatus: RunStatus =
          e.terminated === 'aborted' ? 'aborted'
          : e.terminated === 'errored' ? 'errored'
          : 'completed'
        return {
          ...s,
          status: newStatus,
          // Clear reviseGate if was awaiting (abort while at gate must drop it)
          reviseGate: null,
          continuityGate: null,
          // Don't blank phase — leave whatever last phase was so log tail still readable.
          // The drawer's own auto-dismiss handles the 4s timeout for 'completed'.
        }
      })
      pushTail(`run-ended · ${e.terminated}`)
    })
    if (offEnded) offs.push(offEnded)

    const offChapter = window.muses?.events.onChapterSaved((c) => {
      pushTail(`chapter saved · ${c.path}`)
    })
    if (offChapter) offs.push(offChapter)

    // Aggregate token/cost from raw muses LLM events.
    //
    // CRITICAL: phase attribution reads `event.stage` (the LlmCallEvent's
    // intrinsic stage field, declared as required at
    // writing-contracts/events.ts:44). It does NOT read `s.phase` from
    // reducer state — that would be a race (s.phase only catches up to a
    // new phase after the phase-transition event lands, but an LLM event
    // for the new phase can arrive before that transition flushes through
    // React's batched updates). Reading event.stage is race-free by
    // construction: the stage is stamped at emit time in writing-core,
    // atomic with the cost value.
    const offMuses = window.muses?.events.onMusesEvent((event) => {
      // SP-K T8: drop events from other books (background runs / interleaved
      // activity). Filter only when both sides are known — NoSilentFallback
      // to legacy accumulate-everything when the run's book is unknown.
      const runBookId = runBookIdRef.current
      const eventBookId = (event as { bookId?: string }).bookId
      if (runBookId && eventBookId && eventBookId !== runBookId) return
      if (event.type === 'llm.call') {
        const stage = event.stage  // required per LlmCallEventSchema
        const delta = event.cost ?? 0
        setState((s) => ({
          ...s,
          llmCallCount: s.llmCallCount + 1,
          tokensPrompt: s.tokensPrompt + (event.tokens?.prompt ?? 0),
          tokensCompletion: s.tokensCompletion + (event.tokens?.completion ?? 0),
          cost: s.cost + delta,
          costByPhase: {
            ...s.costByPhase,
            [stage]: (s.costByPhase[stage] ?? 0) + delta,
          },
        }))
        if (event.status === 'degraded' || event.status === 'failed') {
          const stopReason = optionalStringField(event, 'stopReason')
          pushTail(
            `llm ${event.status} · ${event.agent}: ${
              compactEventReason(stopReason ?? event.errorMessage)
            }`,
          )
        }
        return
      }
      if (event.type === 'degradation') {
        pushTail(
          `degradation · ${event.source}: ${compactEventReason(event.reason)}`,
        )
      }
    })
    if (offMuses) offs.push(offMuses)

    return () => {
      for (const off of offs) off()
    }
  }, [])

  // Duration ticker while running
  useEffect(() => {
    if (
      state.status !== 'running' &&
      state.status !== 'awaiting-revise-decision' &&
      state.status !== 'aborting'
    )
      return
    const interval = window.setInterval(() => {
      setState((s) => ({
        ...s,
        durationMs: Date.now() - startTimeRef.current,
      }))
    }, 250)
    return () => window.clearInterval(interval)
  }, [state.status])

  const begin = useCallback(async (
    chapter: number,
    tag?: ChapterTagLite,
    metadata?: ChatMessageMetadata,
    opts?: { ignorePlan?: boolean; usePlan?: boolean },
  ) => {
    startTimeRef.current = Date.now()
    // SP-K T8 (luga review minor 1): clear the stale book pin from the
    // previous run BEFORE the async re-pin below — otherwise the new run's
    // early llm.call events are dropped against the old book until
    // book.getCurrent resolves. null = filter off (accumulate everything).
    runBookIdRef.current = null
    setDismissedConflicts(new Set())
    setRewrittenConflicts(new Set())
    lastReviseGateIdentityRef.current = null
    setState({
      ...INITIAL,
      status: 'running',
      phase: 'awaiting_plan',
      chapter,
      ...(metadata?.modelOverride !== undefined ? { modelOverride: metadata.modelOverride } : {}),
    })
    try {
      const result = await window.muses?.pipeline.beginChapterFullRun({
        chapter,
        ...(tag !== undefined ? { tag } : {}),
        ...(metadata?.modelOverride !== undefined
          ? { modelOverride: metadata.modelOverride }
          : {}),
        ...(opts?.ignorePlan ? { ignorePlan: true } : {}),
        ...(opts?.usePlan ? { usePlan: true } : {}),
      })
      if (!result) throw new Error('preload unavailable')
      // SP-K T8: begin always runs on the current book — pin it for the
      // muses-event book filter.
      void window.muses?.book?.getCurrent?.().then((cur) => {
        runBookIdRef.current = cur?.bookId ?? null
      }).catch(() => { runBookIdRef.current = null })
      const buffered = bufferedEventsForRun(result.runId)
      setState((s) => ({
        ...s,
        runId: result.runId,
        status: 'running',
        chapter,
        phase: buffered.phase?.phase ?? (s.phase === 'idle' ? 'awaiting_plan' : s.phase),
      }))
      if (buffered.reviseGate || buffered.continuityGate) {
        setState((s) => {
          let next = s
          if (buffered.reviseGate) next = withReviseGateState(next, buffered.reviseGate)
          if (buffered.continuityGate) {
            next = withContinuityGateState(next, buffered.continuityGate)
          }
          return next
        })
      }
      clearBufferedEventsForRun(result.runId)
    } catch (e) {
      setState((s) => ({
        ...s,
        status: 'errored',
        error: {
          phase: 'pre-flight',
          message: e instanceof Error ? e.message : String(e),
          retriable: false,
        },
      }))
    }
  }, [])

  const resolveRevise = useCallback(
    async (
      action: 'skip' | 'run' | 'revert' | 'revert-best',
      selectedIssueIds?: string[],
    ) => {
      if (!state.runId) return
      // 'revert'/'revert-best' clear the gate too; the handler re-broadcasts a
      // fresh revise-gate-pending for the restored round.
      setDismissedConflicts(new Set())
      setRewrittenConflicts(new Set())
      lastReviseGateIdentityRef.current = null
      setState((s) => ({ ...s, status: 'running', reviseGate: null }))
      if (state.chapter === null) {
        throw new Error('pipeline:resolve-revise-gate: chapter identity is required')
      }
      await window.muses?.pipeline.resolveReviseGate({
        runId: state.runId,
        chapter: state.chapter,
        action,
        ...(action === 'run' && selectedIssueIds ? { selectedIssueIds } : {}),
      })
    },
    [state.runId, state.chapter],
  )

  const resolveStoryConflict = useCallback(
    async (warningId: string, action: 'accept-new' | 'rewrite-chapter') => {
      const runId = state.runId
      if (!runId) return
      if (action === 'rewrite-chapter') {
        const w = state.storyConflictWarnings.find((x) => x.id === warningId)
        const instruction = w
          ? `补写${w.subject}从${w.oldObject ?? '前一状态'}到${w.newObject ?? '本章状态'}的过渡`
          : '补写缺失的过渡桥段'
        // SP1: backend injects a user issue into the picker and re-broadcasts
        // revise-gate-pending; we stay at the gate (no optimistic close).
        try {
          await window.muses?.pipeline.resolveStoryConflict({
            runId,
            warningId,
            action,
            instruction,
          })
          setRewrittenConflicts((s) => new Set(s).add(warningId))
        } catch (e) {
          console.error('resolveStoryConflict(rewrite-chapter) failed', e)
        }
        return
      }
      // accept-new: record a pending ledger decision (committed on approve). Keep
      // the card visible in a "已选" state driven by the handler-authoritative
      // pendingDecisions return — do NOT hide it (the gate stays open to change).
      try {
        const res = await window.muses?.pipeline.resolveStoryConflict({
          runId,
          warningId,
          action,
        })
        if (res) {
          setState((s) =>
            s.runId === runId ? { ...s, storyConflictDecisions: res.pendingDecisions } : s,
          )
        }
      } catch (e) {
        console.error('resolveStoryConflict(accept-new) failed', e)
      }
    },
    [state.runId, state.storyConflictWarnings],
  )

  const dismissStoryConflict = useCallback((warningId: string) => {
    setDismissedConflicts((s) => new Set(s).add(warningId))
  }, [])

  const revokeStoryConflict = useCallback(
    async (warningId: string) => {
      const runId = state.runId
      if (!runId) return
      // Undo a pending 采纳本章 before approve; backend removes the decision and
      // returns the updated authoritative pendingDecisions (card returns to undecided).
      try {
        const res = await window.muses?.pipeline.resolveStoryConflict({
          runId,
          warningId,
          action: 'revoke',
        })
        if (res) {
          setState((s) =>
            s.runId === runId ? { ...s, storyConflictDecisions: res.pendingDecisions } : s,
          )
        }
      } catch (e) {
        console.error('revokeStoryConflict failed', e)
      }
    },
    [state.runId],
  )

  const abort = useCallback(async () => {
    // P3-2-1.5 BC7: optimistically transition to 'aborting' so UI ack is immediate.
    // event:run-ended will arrive shortly after backend processes the abort,
    // transitioning to 'aborted' via the existing onRunEnded subscription (BC2).
    setState((s) =>
      s.status === 'running' || s.status === 'awaiting-revise-decision'
        ? { ...s, status: 'aborting' }
        : s,
    )
    await window.muses?.pipeline.abort()
    setState((s) =>
      s.status === 'aborting'
        ? {
            ...s,
            status: 'aborted',
            reviseGate: null,
            continuityGate: null,
            continuityAuditDue: false,
          }
        : s,
    )
  }, [])

  const takeover = useCallback(async (chapter: number, modelOverride?: ModelOverrideKey) => {
    startTimeRef.current = Date.now()
    runBookIdRef.current = null // SP-K T8: clear stale pin (see begin())
    setDismissedConflicts(new Set())
    setRewrittenConflicts(new Set())
    lastReviseGateIdentityRef.current = null
    try {
      const result = await window.muses?.pipeline.takeoverStagedRun(chapter, modelOverride)
      if (!result) throw new Error('preload unavailable')
      // SP-K T8: takeover is current-book by contract — pin the book filter.
      void window.muses?.book?.getCurrent?.().then((cur) => {
        runBookIdRef.current = cur?.bookId ?? null
      }).catch(() => { runBookIdRef.current = null })
      const buffered = bufferedEventsForRun(result.runId)
      hydrateTakeoverResult(chapter, result, setState, buffered, modelOverride)
      clearBufferedEventsForRun(result.runId)
      window.dispatchEvent(new CustomEvent('parnassus:open-run', {
        detail: {
          runId: result.runId,
          chapter,
          startedAt: Date.now(),
          status: takeoverTabStatus(result),
        },
      }))
    } catch (e) {
      setState((s) => ({
        ...s,
        runId: null,
        status: 'errored',
        phase: 'takeover',
        chapter,
        reviseGate: null,
        continuityGate: null,
        error: {
          phase: 'takeover',
          message: e instanceof Error ? e.message : String(e),
          retriable: true,
        },
      }))
    }
  }, [])

  const reset = useCallback(() => setState({ ...INITIAL }), [])

  // 两说待定-dismissed conflicts are hidden from the surfaced state this run.
  const visibleState: RunState =
    dismissedConflicts.size === 0
      ? state
      : {
          ...state,
          storyConflictWarnings: state.storyConflictWarnings.filter(
            (w) => !dismissedConflicts.has(w.id),
          ),
        }

  return {
    state: visibleState,
    rewrittenConflicts,
    begin,
    resolveRevise,
    abort,
    takeover,
    reset,
    resolveStoryConflict,
    dismissStoryConflict,
    revokeStoryConflict,
  }
}

function isStaticTakeoverGate(
  result: IpcResponse['pipeline:takeover-staged-run'],
): boolean {
  return (
    result.phase === 'awaiting_decisions' ||
    result.phase === 'awaiting_continuity_acceptance'
  )
}

function takeoverTabStatus(
  result: IpcResponse['pipeline:takeover-staged-run'],
): 'running' | 'staged' {
  return isStaticTakeoverGate(result) ? 'staged' : 'running'
}

function isCoexistingGateSurface(surface: unknown): surface is CoexistingGateSurface {
  return (
    typeof surface === 'object'
    && surface !== null
    && (surface as Record<string, unknown>).kind === 'coexisting-gates'
  )
}

function hydrateTakeoverResult(
  chapter: number,
  result: IpcResponse['pipeline:takeover-staged-run'],
  setState: Dispatch<SetStateAction<RunState>>,
  buffered: BufferedRunEvents = {},
  modelOverride?: ModelOverrideKey,
): void {
  const gateSurface = result.gateSurface
  const gateSurfaceRecord =
    typeof gateSurface === 'object' && gateSurface !== null
      ? gateSurface as Record<string, unknown>
      : null
  const directContinuityDelegatedIdsCandidate =
    gateSurfaceRecord?.delegatedContinuityIssueIds
  const directContinuityDelegatedIds = Array.isArray(directContinuityDelegatedIdsCandidate)
    ? (directContinuityDelegatedIdsCandidate as readonly unknown[]).filter(
        (id): id is string => typeof id === 'string',
      )
    : undefined
  const coexistingSurface = isCoexistingGateSurface(gateSurface) ? gateSurface : null
  const surfaceContinuityGate = coexistingSurface
    ? coexistingSurface.continuityGate
    : result.phase === 'awaiting_continuity_acceptance'
      && gateSurfaceRecord
      && 'pending' in gateSurfaceRecord
      ? {
          runId: result.runId,
          chapter,
          phase: result.phase,
          pending: gateSurfaceRecord.pending,
          ...(directContinuityDelegatedIds !== undefined
            ? { delegatedContinuityIssueIds: directContinuityDelegatedIds }
            : {}),
        }
      : null
  const continuityGate = buffered.continuityGate ?? surfaceContinuityGate
  const surfaceReviseGate = coexistingSurface
    ? coexistingSurface.reviseGate
    : result.phase === 'awaiting_decisions'
      && gateSurfaceRecord
      && 'auditReport' in gateSurfaceRecord
      ? gateSurface as RendererEvents['event:revise-gate-pending']
      : null
  const reviseGate = buffered.reviseGate ?? surfaceReviseGate
  const phase =
    coexistingSurface
      ? 'awaiting_decisions'
      : buffered.continuityGate?.phase
        ?? (buffered.phase?.phase === 'awaiting_continuity_acceptance'
          ? buffered.phase.phase
          : buffered.reviseGate
            ? 'awaiting_decisions'
            : buffered.phase?.phase)
        ?? result.phase
  const status: RunStatus =
    reviseGate && phase !== 'awaiting_continuity_acceptance'
      ? 'awaiting-revise-decision'
      : continuityGate || phase === 'awaiting_continuity_acceptance'
        ? 'running'
        : isStaticTakeoverGate(result)
          ? 'staged'
          : 'running'
  const storyConflictWarnings = reviseGate?.storyConflictWarnings ?? []
  const storyConflictDecisions = reviseGate?.pendingDecisions ?? []
  const riskBrief = reviseGate?.riskBrief ?? LOW_RISK_BRIEF
  const continuityAuditDue = reviseGate?.continuityAuditDue ?? false
  const continuitySettled =
    coexistingSurface?.continuitySettled
    ?? reviseGate?.continuitySettled
    ?? true

  // A launched (non-static-gate) takeover re-captured the composer model, so
  // the ticket credit must show it. Static gate re-entries launch nothing —
  // keep whatever the previous run state carried.
  const launchedWithOverride = modelOverride !== undefined && !isStaticTakeoverGate(result)

  setState((s) => ({
    ...s,
    runId: result.runId,
    status,
    phase,
    chapter,
    ...(launchedWithOverride ? { modelOverride } : {}),
    reviseGate,
    continuityGate,
    storyConflictWarnings,
    storyConflictDecisions,
    riskBrief,
    continuityAuditDue,
    continuitySettled,
    error: null,
  }))
}
