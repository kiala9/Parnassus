/**
 * Activity-state deriver — TBO Ship 2 B5 waiting-period heartbeat.
 *
 * Pure: (ActivitySnapshot, now) → ActivityState | null. Both heartbeat hosts
 * (BoardStrip trailing chip + per-attempt board bar) consume the same derived
 * state; `useActivityState` assembles the snapshot from renderer-reachable
 * signals only (no new data-plane events — Ship 2 scope guard).
 *
 * Hard rule (B5 acceptance essence): a run in flight that has produced no
 * visible output for WAITING_AFTER_MS must derive `waiting` — quiet periods
 * never render zero feedback.
 *
 * Phase resolution order (first match wins):
 *   1. not running                                → null
 *   1b. at a human gate (awaiting_decisions…)     → gated (等待决策)
 *   2. edit-op fresh                              → editing
 *   3. writing stage + stream done + >1 llm.call  → repairing
 *   4. text delta fresh                           → streaming (board bar
 *      hides — visible output is feedback there; LCD strip shows 输出中)
 *   5. thinking delta fresh                       → thinking
 *   6. silence ≥ WAITING_AFTER_MS                 → waiting
 *   7. llm.health shows the model at work         → thinking (no counters)
 *   8. otherwise                                  → null
 *
 * Copy notes: rewrite counter has no denominator — maxSelfRepairs lives in
 * writing-agents and is not carried on any event; thinking counter is a char
 * count (StageBlock.thinkingTokens is delta text length), so the label says
 * 「字」, never「tok」.
 */
import type { LlmHealthState } from '@muses/writing-contracts'

export type ActivityPhase =
  | 'thinking'
  | 'streaming'
  | 'editing'
  | 'repairing'
  | 'waiting'
  | 'gated'

export interface ActivitySnapshot {
  /** view.status === 'running' — the "agent 在场" gate. */
  running: boolean
  /** ch32 E24 Bug C: pipeline sits at a HUMAN gate (awaiting_decisions /
   *  awaiting_continuity_acceptance) — the run is held by the user, not the
   *  model; 「等待模型响应」 would blame the wrong party. */
  atHumanGate: boolean
  /** Currently running stage id, null when unknown. */
  stage: string | null
  healthState: LlmHealthState | null
  healthAttempt: number | null
  healthMaxAttempts: number | null
  /** Receipt timestamp of the last thinking delta, null if none seen. */
  lastThinkingAt: number | null
  /** Running StageBlock.thinkingTokens (char-count proxy). */
  thinkingChars: number
  /** Receipt timestamp of the last visible text delta. */
  lastTextAt: number | null
  /** Accumulated visible-text delta length for the current stage (LCD A2). */
  streamedChars: number
  /** streamingAttemptId flipped non-null → null while the stage still runs. */
  streamDone: boolean
  /** Applied edit-ops on the working attempt. */
  editsApplied: number
  lastEditOpAt: number | null
  /** Completed llm.call count for the running agent+stage (1 = initial call). */
  repairCallCount: number
  /** When the current stage/attempt began — elapsed base for active phases. */
  phaseStartedAt: number
  /** Last user-visible change (text delta / edit-op / thinking tick). */
  lastVisibleOutputAt: number
}

export interface ActivityState {
  phase: ActivityPhase
  elapsedSec: number
  counters: {
    thinkingChars?: number
    streamedChars?: number
    editsApplied?: number
    rewriteAttempt?: number
    retryAttempt?: number
    retryMax?: number
  }
}

export const WAITING_AFTER_MS = 60_000
export const FRESH_WINDOW_MS = 10_000

/** Health states meaning "the model is actively being worked" (not terminal). */
const HEALTH_AT_WORK: readonly LlmHealthState[] = [
  'connecting',
  'streaming',
  'settling',
  'retrying',
]

export function deriveActivity(
  snap: ActivitySnapshot,
  now: number,
): ActivityState | null {
  if (!snap.running) return null

  const fresh = (t: number | null): boolean =>
    t !== null && now - t <= FRESH_WINDOW_MS
  const elapsedFrom = (t: number): number =>
    Math.max(0, Math.floor((now - t) / 1000))

  // Human gate outranks every model-activity signal: nothing the model does
  // matters while the user holds the run.
  if (snap.atHumanGate) {
    return {
      phase: 'gated',
      elapsedSec: elapsedFrom(snap.lastVisibleOutputAt),
      counters: {},
    }
  }

  const retryCounters: ActivityState['counters'] =
    snap.healthState === 'retrying'
    && snap.healthAttempt !== null
    && snap.healthMaxAttempts !== null
      ? { retryAttempt: snap.healthAttempt, retryMax: snap.healthMaxAttempts }
      : {}

  if (fresh(snap.lastEditOpAt)) {
    return {
      phase: 'editing',
      elapsedSec: elapsedFrom(snap.phaseStartedAt),
      counters: { editsApplied: snap.editsApplied, ...retryCounters },
    }
  }

  if (snap.stage === 'writing' && snap.streamDone && snap.repairCallCount > 1) {
    return {
      phase: 'repairing',
      elapsedSec: elapsedFrom(snap.phaseStartedAt),
      counters: { rewriteAttempt: snap.repairCallCount - 1, ...retryCounters },
    }
  }

  if (fresh(snap.lastTextAt)) {
    return {
      phase: 'streaming',
      elapsedSec: elapsedFrom(snap.phaseStartedAt),
      counters: {
        ...(snap.streamedChars > 0 ? { streamedChars: snap.streamedChars } : {}),
        ...retryCounters,
      },
    }
  }

  if (fresh(snap.lastThinkingAt)) {
    return {
      phase: 'thinking',
      elapsedSec: elapsedFrom(snap.phaseStartedAt),
      counters: {
        ...(snap.thinkingChars > 0 ? { thinkingChars: snap.thinkingChars } : {}),
        ...retryCounters,
      },
    }
  }

  if (now - snap.lastVisibleOutputAt >= WAITING_AFTER_MS) {
    return {
      phase: 'waiting',
      elapsedSec: elapsedFrom(snap.lastVisibleOutputAt),
      counters: { ...retryCounters },
    }
  }

  if (snap.healthState !== null && HEALTH_AT_WORK.includes(snap.healthState)) {
    return {
      phase: 'thinking',
      elapsedSec: elapsedFrom(snap.phaseStartedAt),
      counters: {
        ...(snap.thinkingChars > 0 ? { thinkingChars: snap.thinkingChars } : {}),
        ...retryCounters,
      },
    }
  }

  return null
}

function formatElapsed(sec: number): string {
  if (sec < 120) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}m${s}s`
}

function formatChars(chars: number): string {
  if (chars >= 1000) {
    const k = chars / 1000
    return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`
  }
  return String(chars)
}

/** Short heartbeat copy for the BoardStrip LCD window. '' ⇒ host hides.
 *  LCD A2: streaming is a visible 输出中 state here (the strip's LCD window
 *  is far from the prose pane, so "visible output is its own feedback" no
 *  longer holds for this host); char tallies moved into the hover face
 *  (activityHoverLabel), keeping the marquee short. */
export function activityStripLabel(state: ActivityState): string {
  const t = formatElapsed(state.elapsedSec)
  switch (state.phase) {
    case 'streaming': {
      const chars = state.counters.streamedChars
      return chars !== undefined
        ? `输出中 · ${t} · ${formatChars(chars)} 字`
        : `输出中 · ${t}`
    }
    case 'thinking':
      return `思考中 · ${t}`
    case 'editing':
      return `已应用 ${state.counters.editsApplied ?? 0} 处编辑 · ${t}`
    case 'repairing':
      return `第 ${state.counters.rewriteAttempt ?? 1} 次重写中 · ${t}`
    case 'waiting':
      return `等待模型响应 · ${t}`
    case 'gated':
      return `等待决策 · ${t}`
  }
}

/** LCD A2 hover face — the LED "message swap" shown while hovering the LCD
 *  window: the current phase's char tally. null ⇒ the host renders no flip
 *  structure at all (dead-control: no data, no affordance). Counters are
 *  char counts, so the copy says 「字」, never 「tok」. */
export function activityHoverLabel(state: ActivityState): string | null {
  switch (state.phase) {
    case 'thinking': {
      const chars = state.counters.thinkingChars
      return chars !== undefined && chars > 0 ? `思考 ${formatChars(chars)} 字` : null
    }
    case 'streaming': {
      const chars = state.counters.streamedChars
      return chars !== undefined && chars > 0 ? `输出 ${formatChars(chars)} 字` : null
    }
    default:
      return null
  }
}

/** Detailed copy for the per-attempt board activity bar. '' ⇒ host hides. */
export function activityBarLabel(state: ActivityState): string {
  const t = formatElapsed(state.elapsedSec)
  const retry =
    state.counters.retryAttempt !== undefined
    && state.counters.retryMax !== undefined
      ? ` · 重试 ${state.counters.retryAttempt}/${state.counters.retryMax}`
      : ''
  switch (state.phase) {
    case 'streaming':
      return ''
    case 'thinking': {
      const chars = state.counters.thinkingChars
      const tail = chars !== undefined ? ` · ${formatChars(chars)} 字` : ''
      return `思考中 · ${t}${tail}${retry}`
    }
    case 'editing':
      return `修订中 · 已应用 ${state.counters.editsApplied ?? 0} 处编辑 · ${t}${retry}`
    case 'repairing':
      return `字数不足自修 · 第 ${state.counters.rewriteAttempt ?? 1} 次重写中 · ${t}${retry}`
    case 'waiting':
      return `等待模型响应 · ${t}${retry}`
    case 'gated':
      return `等待决策 · ${t}`
  }
}
