// activity-state.test.ts — TBO Ship 2 B5 waiting-period heartbeat deriver.
// Pure: (snapshot, now) → ActivityState | null. The >60s waiting fallback is
// the acceptance essence: a run in flight never renders zero feedback.
import { describe, it, expect } from 'vitest'
import {
  deriveActivity,
  activityStripLabel,
  activityBarLabel,
  activityHoverLabel,
  WAITING_AFTER_MS,
  FRESH_WINDOW_MS,
  type ActivitySnapshot,
} from './activity-state'

const NOW = 1_000_000_000

function snap(over: Partial<ActivitySnapshot> = {}): ActivitySnapshot {
  return {
    running: true,
    stage: 'writing',
    healthState: null,
    healthAttempt: null,
    healthMaxAttempts: null,
    lastThinkingAt: null,
    thinkingChars: 0,
    lastTextAt: null,
    streamedChars: 0,
    atHumanGate: false,
    streamDone: false,
    editsApplied: 0,
    lastEditOpAt: null,
    repairCallCount: 0,
    phaseStartedAt: NOW - 30_000,
    lastVisibleOutputAt: NOW - 30_000,
    ...over,
  }
}

describe('deriveActivity — waiting fallback (B5 acceptance essence)', () => {
  it('running + 61s without visible output ⇒ waiting with elapsed since last output', () => {
    const state = deriveActivity(
      snap({ phaseStartedAt: NOW - 90_000, lastVisibleOutputAt: NOW - 61_000 }),
      NOW,
    )
    expect(state).toEqual({
      phase: 'waiting',
      elapsedSec: 61,
      counters: {},
    })
  })

  it('59s without output ⇒ not waiting yet', () => {
    const state = deriveActivity(
      snap({ phaseStartedAt: NOW - 90_000, lastVisibleOutputAt: NOW - 59_000 }),
      NOW,
    )
    expect(state?.phase).not.toBe('waiting')
  })

  it('waiting threshold is exactly WAITING_AFTER_MS', () => {
    const at = deriveActivity(
      snap({ lastVisibleOutputAt: NOW - WAITING_AFTER_MS }),
      NOW,
    )
    expect(at?.phase).toBe('waiting')
  })

  it('not running ⇒ null even after a long silence', () => {
    const state = deriveActivity(
      snap({ running: false, lastVisibleOutputAt: NOW - 300_000 }),
      NOW,
    )
    expect(state).toBeNull()
  })
})

describe('deriveActivity — phase resolution', () => {
  it('fresh thinking deltas ⇒ thinking with char counter, elapsed from phaseStartedAt', () => {
    const state = deriveActivity(
      snap({
        lastThinkingAt: NOW - 2_000,
        thinkingChars: 1234,
        phaseStartedAt: NOW - 42_000,
        lastVisibleOutputAt: NOW - 2_000,
      }),
      NOW,
    )
    expect(state).toEqual({
      phase: 'thinking',
      elapsedSec: 42,
      counters: { thinkingChars: 1234 },
    })
  })

  it('fresh visible text deltas ⇒ streaming', () => {
    const state = deriveActivity(
      snap({ lastTextAt: NOW - 1_000, lastVisibleOutputAt: NOW - 1_000 }),
      NOW,
    )
    expect(state?.phase).toBe('streaming')
  })

  it('fresh edit-op wins over everything ⇒ editing with editsApplied', () => {
    const state = deriveActivity(
      snap({
        stage: 'revising',
        lastEditOpAt: NOW - 3_000,
        editsApplied: 3,
        lastThinkingAt: NOW - 1_000,
        lastVisibleOutputAt: NOW - 1_000,
      }),
      NOW,
    )
    expect(state?.phase).toBe('editing')
    expect(state?.counters.editsApplied).toBe(3)
  })

  it('stale edit-op (beyond FRESH_WINDOW_MS) no longer counts as editing', () => {
    const state = deriveActivity(
      snap({
        stage: 'revising',
        lastEditOpAt: NOW - FRESH_WINDOW_MS - 1_000,
        editsApplied: 3,
        lastVisibleOutputAt: NOW - 5_000,
      }),
      NOW,
    )
    expect(state?.phase).not.toBe('editing')
  })

  it('writing stage + stream done + >1 llm.call ⇒ repairing with rewriteAttempt', () => {
    const state = deriveActivity(
      snap({
        stage: 'writing',
        streamDone: true,
        repairCallCount: 2,
        lastVisibleOutputAt: NOW - 20_000,
      }),
      NOW,
    )
    expect(state?.phase).toBe('repairing')
    expect(state?.counters.rewriteAttempt).toBe(1)
  })

  it('stream done with only the initial call ⇒ not repairing', () => {
    const state = deriveActivity(
      snap({
        stage: 'writing',
        streamDone: true,
        repairCallCount: 1,
        lastVisibleOutputAt: NOW - 20_000,
      }),
      NOW,
    )
    expect(state?.phase).not.toBe('repairing')
  })

  it('health retrying ⇒ retry counters populated regardless of phase', () => {
    const state = deriveActivity(
      snap({
        healthState: 'retrying',
        healthAttempt: 2,
        healthMaxAttempts: 4,
        lastThinkingAt: NOW - 2_000,
        thinkingChars: 10,
        lastVisibleOutputAt: NOW - 2_000,
      }),
      NOW,
    )
    expect(state?.counters.retryAttempt).toBe(2)
    expect(state?.counters.retryMax).toBe(4)
  })

  it('no fresh signals, health connecting, under waiting threshold ⇒ thinking (model at work)', () => {
    const state = deriveActivity(
      snap({ healthState: 'connecting', lastVisibleOutputAt: NOW - 30_000 }),
      NOW,
    )
    expect(state?.phase).toBe('thinking')
  })

  it('no fresh signals, no health signal, under waiting threshold ⇒ null (nothing to say)', () => {
    const state = deriveActivity(
      snap({ lastVisibleOutputAt: NOW - 30_000 }),
      NOW,
    )
    expect(state).toBeNull()
  })

  it('pure: same inputs ⇒ same output', () => {
    const s = snap({ lastThinkingAt: NOW - 2_000, thinkingChars: 5, lastVisibleOutputAt: NOW - 2_000 })
    expect(deriveActivity(s, NOW)).toEqual(deriveActivity(s, NOW))
  })
})

describe('labels', () => {
  // LCD A2: char counts move into the hover face — the strip label stays short.
  it('strip: thinking drops the char tail (hover face owns it)', () => {
    expect(
      activityStripLabel({ phase: 'thinking', elapsedSec: 42, counters: { thinkingChars: 1234 } }),
    ).toBe('思考中 · 42s')
  })

  it('strip: repairing has no denominator (maxSelfRepairs not on the event plane)', () => {
    expect(
      activityStripLabel({ phase: 'repairing', elapsedSec: 18, counters: { rewriteAttempt: 2 } }),
    ).toBe('第 2 次重写中 · 18s')
  })

  it('strip: waiting', () => {
    expect(
      activityStripLabel({ phase: 'waiting', elapsedSec: 73, counters: {} }),
    ).toBe('等待模型响应 · 73s')
  })

  // LCD A2: streaming becomes a visible 输出中 state on the strip (the board
  // bar keeps its silent-streaming behaviour — visible prose is feedback there).
  it('strip: streaming shows 输出中 with streamed char tally', () => {
    expect(
      activityStripLabel({ phase: 'streaming', elapsedSec: 42, counters: { streamedChars: 1200 } }),
    ).toBe('输出中 · 42s · 1.2k 字')
  })

  it('strip: streaming before the first delta omits the char tail', () => {
    expect(activityStripLabel({ phase: 'streaming', elapsedSec: 5, counters: {} })).toBe('输出中 · 5s')
  })

  it('bar: streaming stays silent (regression — board bar unchanged)', () => {
    expect(activityBarLabel({ phase: 'streaming', elapsedSec: 5, counters: {} })).toBe('')
  })

  it('strip: long durations switch to m/s form', () => {
    expect(
      activityStripLabel({ phase: 'waiting', elapsedSec: 373, counters: {} }),
    ).toBe('等待模型响应 · 6m13s')
  })

  it('bar: editing detail', () => {
    expect(
      activityBarLabel({ phase: 'editing', elapsedSec: 12, counters: { editsApplied: 3 } }),
    ).toBe('修订中 · 已应用 3 处编辑 · 12s')
  })

  it('bar: repairing detail carries the word-gate framing', () => {
    expect(
      activityBarLabel({ phase: 'repairing', elapsedSec: 18, counters: { rewriteAttempt: 2 } }),
    ).toBe('字数不足自修 · 第 2 次重写中 · 18s')
  })

  it('bar: retry counters append to thinking copy', () => {
    expect(
      activityBarLabel({
        phase: 'thinking',
        elapsedSec: 30,
        counters: { retryAttempt: 2, retryMax: 4 },
      }),
    ).toBe('思考中 · 30s · 重试 2/4')
  })
})

// LCD A2: hover face — per-phase char tally, null ⇒ host renders no flip
// structure (dead-control).
describe('activityHoverLabel', () => {
  it('thinking with chars ⇒ 思考 face', () => {
    expect(
      activityHoverLabel({ phase: 'thinking', elapsedSec: 42, counters: { thinkingChars: 3200 } }),
    ).toBe('思考 3.2k 字')
  })

  it('thinking without chars (reasoning not exposed) ⇒ null', () => {
    expect(activityHoverLabel({ phase: 'thinking', elapsedSec: 42, counters: {} })).toBeNull()
  })

  it('streaming with chars ⇒ 输出 face', () => {
    expect(
      activityHoverLabel({ phase: 'streaming', elapsedSec: 10, counters: { streamedChars: 5800 } }),
    ).toBe('输出 5.8k 字')
  })

  it('streaming before first delta ⇒ null (no empty face flash)', () => {
    expect(
      activityHoverLabel({ phase: 'streaming', elapsedSec: 1, counters: { streamedChars: 0 } }),
    ).toBeNull()
  })

  it('other phases ⇒ null', () => {
    expect(activityHoverLabel({ phase: 'waiting', elapsedSec: 70, counters: {} })).toBeNull()
    expect(
      activityHoverLabel({ phase: 'editing', elapsedSec: 12, counters: { editsApplied: 3 } }),
    ).toBeNull()
    expect(
      activityHoverLabel({ phase: 'repairing', elapsedSec: 18, counters: { rewriteAttempt: 2 } }),
    ).toBeNull()
  })
})

// ch32 E24 Bug C: a HUMAN gate (awaiting_decisions / continuity acceptance)
// must never read as 「等待模型响应」 — the model is done, the user is the
// one holding the run.
describe('deriveActivity — human gate (gated phase)', () => {
  it('atHumanGate wins over the waiting fallback', () => {
    const state = deriveActivity(
      snap({ atHumanGate: true, lastVisibleOutputAt: NOW - 400_000 }),
      NOW,
    )
    expect(state?.phase).toBe('gated')
    expect(state?.elapsedSec).toBe(400)
  })

  it('strip + bar copy say 等待决策, hover face is null', () => {
    const gated = { phase: 'gated' as const, elapsedSec: 447, counters: {} }
    expect(activityStripLabel(gated)).toBe('等待决策 · 7m27s')
    expect(activityBarLabel(gated)).toBe('等待决策 · 7m27s')
    expect(activityHoverLabel(gated)).toBeNull()
  })

  it('not at a gate: waiting fallback unchanged (regression)', () => {
    const state = deriveActivity(
      snap({ lastVisibleOutputAt: NOW - 61_000 }),
      NOW,
    )
    expect(state?.phase).toBe('waiting')
  })
})
