/**
 * useActivityState — TBO Ship 2 B5: assembles the ActivitySnapshot from
 * renderer-reachable signals and derives the heartbeat state once per second
 * while a live run is in flight.
 *
 * Signal plumbing (no new data-plane events):
 * - `event:pipeline-stream` (runId-filtered): receipt timestamps for text /
 *   thinking deltas + a thinking char accumulator for the current stage.
 *   Needed directly because writing-stage thinking deltas are not folded
 *   into any BoardsView field (boards-view.ts routes prose deltas text-only).
 * - `event:pipeline-edit-op` (runId-filtered): receipt timestamp; the applied
 *   count itself comes from the view (per-attempt EditOpCard state).
 * - `llm.health` via useLlmHealth(bookId): model-at-work states, retry
 *   counters, and rewrite detection — each runtime call (initial, corrective
 *   self-repair execute, length continuation) opens with a `connecting`
 *   transition at attempt=1, so counting those per stage+agent gives a live
 *   "call N in flight" signal. `repairCallCount` = that count; the deriver
 *   flags 'repairing' only when the stream has also gone quiet (streamDone),
 *   which keeps visibly-streaming continuation rounds classified as
 *   streaming, not repairing.
 * - streamDone: writing stage + at least one text delta seen + last text
 *   delta older than FRESH_WINDOW_MS. (`event:pipeline-stream-done` only
 *   fires at run finalization, and streamingAttemptId stays non-null across
 *   the whole self-repair loop, so neither works as a per-stage signal.)
 */
import { useEffect, useMemo, useReducer, useRef } from 'react'
import { useLlmHealth } from '../../../../hooks/use-llm-health'
import type { BoardsView } from './boards-view'
import {
  deriveActivity,
  FRESH_WINDOW_MS,
  type ActivitySnapshot,
  type ActivityState,
} from './activity-state'

/** ch32 E24 Bug C: phases where the USER holds the run. */
const HUMAN_GATE_PHASES = new Set(['awaiting_decisions', 'awaiting_continuity_acceptance'])

interface SignalRefs {
  runId: string | null
  stageKey: string | null
  lastThinkingAt: number | null
  thinkingChars: number
  lastTextAt: number | null
  streamedChars: number
  lastEditOpAt: number | null
  callStarts: number
  phaseStartedAt: number
}

function freshSignals(runId: string | null, now: number): SignalRefs {
  return {
    runId,
    stageKey: null,
    lastThinkingAt: null,
    thinkingChars: 0,
    lastTextAt: null,
    streamedChars: 0,
    lastEditOpAt: null,
    callStarts: 0,
    phaseStartedAt: now,
  }
}

/** Current stage+agent: the working attempt wins, else the last running block. */
function currentStageAgent(view: BoardsView): { stage: string; agent: string } | null {
  const working = [...view.prose.attempts].reverse().find((a) => a.status === 'working')
  if (working) return { stage: working.stage, agent: working.agent }
  const blocks = [...view.plan.blocks, ...view.review.blocks].filter((b) => b.running)
  if (blocks.length === 0) return null
  const last = blocks.reduce((a, b) => (b.t >= a.t ? b : a))
  return { stage: last.stage, agent: last.agent }
}

export function useActivityState(
  view: BoardsView | null,
  opts: { live: boolean; bookId: string | null },
): ActivityState | null {
  const running = opts.live && view !== null && view.status === 'running'
  const runId = view?.runId ?? null
  const health = useLlmHealth(running ? opts.bookId : null)
  const signals = useRef<SignalRefs>(freshSignals(runId, Date.now()))
  const [, bump] = useReducer((n: number) => n + 1, 0)

  if (signals.current.runId !== runId) {
    signals.current = freshSignals(runId, Date.now())
  }

  const current = useMemo(
    () => (view !== null && running ? currentStageAgent(view) : null),
    [view, running],
  )
  const stageKey = current ? `${current.stage}:${current.agent}` : null

  // Stage/agent boundary: restart the elapsed base and per-stage counters.
  if (signals.current.stageKey !== stageKey) {
    const s = signals.current
    s.stageKey = stageKey
    s.phaseStartedAt = Date.now()
    s.thinkingChars = 0
    s.streamedChars = 0
    s.callStarts = 0
    s.lastThinkingAt = null
    s.lastTextAt = null
    s.lastEditOpAt = null
  }

  // Delta / edit-op receipt stamps (runId-filtered mirror subscriptions).
  useEffect(() => {
    if (!running || runId === null) return
    const events = window.muses?.events
    const offStream = events?.onPipelineStream?.((p) => {
      if (p.runId !== runId) return
      const s = signals.current
      if (p.kind === 'thinking') {
        s.lastThinkingAt = Date.now()
        s.thinkingChars += p.delta.length
      } else {
        s.lastTextAt = Date.now()
        s.streamedChars += p.delta.length
      }
    })
    const offEditOp = events?.onPipelineEditOp?.((p) => {
      if (p.runId !== runId) return
      signals.current.lastEditOpAt = Date.now()
    })
    return () => {
      offStream?.()
      offEditOp?.()
    }
  }, [running, runId])

  // Call-start counting: every runtime call opens with connecting@attempt=1.
  const healthLatest = health.latest
  const countedHealth = useRef<unknown>(null)
  if (
    healthLatest !== null
    && healthLatest !== countedHealth.current
    && healthLatest.state === 'connecting'
    && healthLatest.attempt === 1
    && current !== null
    && healthLatest.stage === current.stage
    && healthLatest.agent === current.agent
  ) {
    signals.current.callStarts += 1
  }
  countedHealth.current = healthLatest

  // 1s heartbeat tick while in flight — the only re-render driver during
  // quiet periods (deltas already re-render via the owner's view updates).
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => bump(), 1_000)
    return () => clearInterval(timer)
  }, [running])

  if (!running || view === null) return null

  const now = Date.now()
  const s = signals.current

  const workingAttempt = [...view.prose.attempts].reverse().find((a) => a.status === 'working')
  const editsApplied = workingAttempt
    ? (view.prose.editOps[workingAttempt.attemptId] ?? []).filter((op) => op.state === 'applied').length
    : 0

  const streamDone =
    current?.stage === 'writing'
    && s.lastTextAt !== null
    && now - s.lastTextAt > FRESH_WINDOW_MS

  const lastVisibleOutputAt = Math.max(
    s.phaseStartedAt,
    s.lastTextAt ?? 0,
    s.lastThinkingAt ?? 0,
    s.lastEditOpAt ?? 0,
  )

  const snap: ActivitySnapshot = {
    running: true,
    atHumanGate: view.livePhase !== null && HUMAN_GATE_PHASES.has(view.livePhase),
    stage: current?.stage ?? null,
    healthState: healthLatest?.state ?? null,
    healthAttempt: healthLatest?.attempt ?? null,
    healthMaxAttempts: healthLatest?.maxAttempts ?? null,
    lastThinkingAt: s.lastThinkingAt,
    thinkingChars: s.thinkingChars,
    lastTextAt: s.lastTextAt,
    streamedChars: s.streamedChars,
    streamDone,
    editsApplied,
    lastEditOpAt: s.lastEditOpAt,
    repairCallCount: s.callStarts,
    phaseStartedAt: s.phaseStartedAt,
    lastVisibleOutputAt,
  }

  return deriveActivity(snap, now)
}
