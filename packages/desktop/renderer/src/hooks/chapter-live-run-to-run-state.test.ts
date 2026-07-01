import { describe, it, expect } from 'vitest'
import { chapterLiveRunToRunState } from './use-begin-chapter'

// Ship 3 follow-up — after abort+resume (or any Kanban/registry-driven run),
// useBeginChapter's runState can be idle while the chapter run is live in the
// LiveRunRegistry. The console reads runState, so it went blank ("panel 罢工")
// even though the pipeline was running. This maps a live chapter run into a
// RunState so the console shows a (degraded — no cost/sources) live ticket
// instead of the blank 未有排场 state.
describe('chapterLiveRunToRunState', () => {
  it('maps a running chapter live run to a running RunState with elapsed derived from startedAt', () => {
    const s = chapterLiveRunToRunState(
      { id: 'r1', chapter: 5, phase: 'writing', status: 'running', startedAt: 1000 },
      4000,
    )
    expect(s.status).toBe('running')
    expect(s.runId).toBe('r1')
    expect(s.chapter).toBe(5)
    expect(s.phase).toBe('writing')
    expect(s.durationMs).toBe(3000)
    // base defaults so ConsoleTicket renders without cost/sources it can't know
    expect(s.sources).toEqual([])
    expect(s.costByPhase).toEqual({})
  })

  it('maps a blocked (gate-parked) live run to awaiting-revise-decision so the ticket stays active, not blank', () => {
    const s = chapterLiveRunToRunState({ id: 'r2', chapter: 3, status: 'blocked', startedAt: 0 }, 100)
    expect(s.status).toBe('awaiting-revise-decision')
    expect(s.chapter).toBe(3)
  })

  it('falls back to the 写作 phase when the live run has no phase yet', () => {
    const s = chapterLiveRunToRunState({ id: 'r3', chapter: 1, status: 'running', startedAt: 0 }, 0)
    expect(s.phase).toBe('writing')
    expect(s.durationMs).toBe(0)
  })

  it('never returns a negative elapsed (clock skew guard)', () => {
    const s = chapterLiveRunToRunState({ id: 'r4', chapter: 2, status: 'running', startedAt: 9000 }, 1000)
    expect(s.durationMs).toBe(0)
  })
})
