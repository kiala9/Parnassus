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
  it('SURFACES (does NOT take over) a gate-phase staged run', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    const runs = [
      stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'awaiting_decisions' }),
    ]
    await routeStagedResume(5, { runs, bookId: 'b1', takeover, surface })

    expect(takeover).not.toHaveBeenCalled()
    expect(surface).toHaveBeenCalledWith({
      runId: 'rs',
      bookId: 'b1',
      chapter: 5,
      startedAt: 1000,
    })
  })

  it('SURFACES a continuity-acceptance gate-phase staged run', async () => {
    const takeover = vi.fn()
    const surface = vi.fn()
    const runs = [
      stagedRun({ runId: 'rs', chapter: 5, bookId: 'b1', phase: 'awaiting_continuity_acceptance' }),
    ]
    await routeStagedResume(5, { runs, bookId: 'b1', takeover, surface })

    expect(takeover).not.toHaveBeenCalled()
    expect(surface).toHaveBeenCalledTimes(1)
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
