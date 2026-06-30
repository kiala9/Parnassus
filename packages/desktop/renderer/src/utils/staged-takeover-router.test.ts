import { describe, it, expect, vi } from 'vitest'
import type { RunIndexEntry } from '@muses/writing-contracts'
import {
  isGateTakeoverPhase,
  findStagedRunForChapter,
  routeStagedResume,
} from './staged-takeover-router'

function stagedRun(
  over: Partial<Omit<RunIndexEntry, 'staged'>> & { phase?: string } = {},
): RunIndexEntry {
  const { phase, ...rest } = over
  const base: RunIndexEntry = {
    runId: 'r1',
    bookId: 'b1',
    chapter: 5,
    startedAt: 1000,
    status: 'staged',
  }
  return {
    ...base,
    ...rest,
    ...(phase !== undefined
      ? {
          staged: {
            reason: 'manual-pause',
            phase,
            recoverable: true,
            availableActions: ['purge'],
          },
        }
      : {}),
  }
}

describe('isGateTakeoverPhase', () => {
  it('is true for the decision-gate phases', () => {
    expect(isGateTakeoverPhase('awaiting_decisions')).toBe(true)
    expect(isGateTakeoverPhase('awaiting_continuity_acceptance')).toBe(true)
  })
  it('is false for resumable / unknown phases', () => {
    expect(isGateTakeoverPhase('writing')).toBe(false)
    expect(isGateTakeoverPhase('revising')).toBe(false)
    expect(isGateTakeoverPhase('auditing')).toBe(false)
    expect(isGateTakeoverPhase(undefined)).toBe(false)
  })
})

describe('findStagedRunForChapter', () => {
  it('matches a staged run by book + chapter', () => {
    const runs = [stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'writing' })]
    expect(findStagedRunForChapter(runs, 5, 'b1')?.runId).toBe('rs')
  })
  it('ignores staged runs from a different book', () => {
    const runs = [stagedRun({ runId: 'rs', chapter: 5, bookId: 'b-other', phase: 'writing' })]
    expect(findStagedRunForChapter(runs, 5, 'b1')).toBeUndefined()
  })
  it('ignores non-staged runs', () => {
    const runs = [{ ...stagedRun({ chapter: 5, bookId: 'b1' }), status: 'completed' as const }]
    expect(findStagedRunForChapter(runs, 5, 'b1')).toBeUndefined()
  })
  it('returns undefined when bookId is undefined', () => {
    const runs = [stagedRun({ chapter: 5, bookId: 'b1', phase: 'writing' })]
    expect(findStagedRunForChapter(runs, 5, undefined)).toBeUndefined()
  })
})

describe('routeStagedResume', () => {
  // 止血 reversed (2026-06-30): takeover was proven non-destructive — it halts
  // at the decision gate and re-emits the revise gate (4 real-pipeline tests +
  // teeth proof), and the chapter-count ghost-snapshot bug (138f41c4/64b71c84)
  // that mis-targeted "继续" is fixed. surface could never restore decisions
  // (a staged snapshot can't accept gate resolutions), so the "恢复决策" button
  // routed to surface was a dead no-op. Gate-phase runs now take over.
  it('TAKES OVER a gate-phase (awaiting_decisions) staged run so the live gate reopens', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    const runs = [
      stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'awaiting_decisions' }),
    ]
    await routeStagedResume(5, { runs, bookId: 'b1', takeover, surface })

    expect(surface).not.toHaveBeenCalled()
    expect(takeover).toHaveBeenCalledWith(5)
  })

  it('TAKES OVER a continuity-acceptance gate-phase staged run', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    const runs = [
      stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'awaiting_continuity_acceptance' }),
    ]
    await routeStagedResume(5, { runs, bookId: 'b1', takeover, surface })

    expect(surface).not.toHaveBeenCalled()
    expect(takeover).toHaveBeenCalledWith(5)
  })

  it('TAKES OVER a non-gate-phase (resumable) staged run — no regression', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    const runs = [
      stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'writing' }),
    ]
    await routeStagedResume(5, { runs, bookId: 'b1', takeover, surface })

    expect(surface).not.toHaveBeenCalled()
    expect(takeover).toHaveBeenCalledWith(5)
  })

  it('TAKES OVER when no staged run is found (preserve existing behavior)', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    await routeStagedResume(5, { runs: [], bookId: 'b1', takeover, surface })

    expect(surface).not.toHaveBeenCalled()
    expect(takeover).toHaveBeenCalledWith(5)
  })
})
