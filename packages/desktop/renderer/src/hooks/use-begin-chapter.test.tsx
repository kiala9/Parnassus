// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useBeginChapter } from './use-begin-chapter'

/**
 * P5-4 T3 — cost accumulation contracts:
 *   1. RunState renames costUsd → cost; INITIAL has cost: 0 (no costUsd).
 *   2. costByPhase accumulates per `event.stage` (NOT s.phase — race-free
 *      by construction; see spec §10#6 / writing-contracts/events.ts:44).
 *   3. Missing cost on event contributes 0; llmCallCount still increments.
 */

type MockEmitter = {
  emit: (e: unknown) => void
  emitPhase: (e: { runId: string; phase: string; chapter: number | null }) => void
  emitGateAutoApproved: (e: {
    runId: string
    gate: 'plan' | 'consolidation' | 'chapter-proposal' | 'book-bible'
    chapter: number
    storyConflictWarnings?: unknown[]
    riskBrief?: unknown
  }) => void
  emitReviseGate: (e: {
    runId: string
    chapter: number
    auditReport: { totalIssues: number; moduleResults: unknown[] }
    suggestedReviseMode: 'spot-fix' | 'tighten' | 'rewrite' | 'instruct'
    reviseIssues?: ReadonlyArray<{
      id: string
      severity: 'block' | 'warn' | 'info'
      dimension: string
      description: string
      userAdded?: boolean
      repairLevel?: string
    }>
    storyConflictWarnings?: unknown[]
    riskBrief?: unknown
    continuityAuditDue?: boolean
    continuitySettled?: boolean
  }) => void
  emitContinuityGate: (e: {
    runId: string
    chapter: number
    phase: string
    pending: unknown
    delegatedContinuityIssueIds?: string[]
  }) => void
  emitRunError: (e: { runId: string; phase: string; message: string; retriable: boolean }) => void
  emitRunEnded: (e: { runId: string; kind: string; terminated: string }) => void
  emitRunStaged: (e: {
    runId: string
    chapter: number
    reason: 'user-cancelled' | 'stage-error' | 'contract-violation' | 'manual-pause'
    phase: string
    recoverable: boolean
    availableActions: ['purge']
  }) => void
  emitStageReleased: (e: {
    runId: string
    chapter: number
    stage: string
    attempt: number
    reason: string
    productRef: string
  }) => void
  emitRunPurged: (e: { runId: string; chapter: number; purgedRefs: number }) => void
}

function setupMuses(options: { exposeRunPurgedEvent?: boolean } = {}): MockEmitter {
  const exposeRunPurgedEvent = options.exposeRunPurgedEvent ?? true
  let museCb: ((e: unknown) => void) | null = null
  let phaseCb: ((e: { runId: string; phase: string; chapter: number | null }) => void) | null = null
  let gateAutoApprovedCb: ((e: {
    runId: string
    gate: 'plan' | 'consolidation' | 'chapter-proposal' | 'book-bible'
    chapter: number
    storyConflictWarnings?: unknown[]
    riskBrief?: unknown
  }) => void) | null = null
  let reviseGateCb: ((e: {
    runId: string
    chapter: number
    auditReport: { totalIssues: number; moduleResults: unknown[] }
    suggestedReviseMode: 'spot-fix' | 'tighten' | 'rewrite' | 'instruct'
    reviseIssues?: ReadonlyArray<{
      id: string
      severity: 'block' | 'warn' | 'info'
      dimension: string
      description: string
      userAdded?: boolean
      repairLevel?: string
    }>
    storyConflictWarnings?: unknown[]
    riskBrief?: unknown
    continuityAuditDue?: boolean
    continuitySettled?: boolean
  }) => void) | null = null
  let continuityGateCb: ((e: {
    runId: string
    chapter: number
    phase: string
    pending: unknown
    delegatedContinuityIssueIds?: string[]
  }) => void) | null = null
  let runErrorCb: ((e: { runId: string; phase: string; message: string; retriable: boolean }) => void) | null = null
  let runEndedCb: ((e: { runId: string; kind: string; terminated: string }) => void) | null = null
  let stageReleasedCb: ((e: {
    runId: string
    chapter: number
    stage: string
    attempt: number
    reason: string
    productRef: string
  }) => void) | null = null
  let runStagedCb: ((e: {
    runId: string
    chapter: number
    reason: 'user-cancelled' | 'stage-error' | 'contract-violation' | 'manual-pause'
    phase: string
    recoverable: boolean
    availableActions: ['purge']
  }) => void) | null = null
  let runPurgedCb: ((e: { runId: string; chapter: number; purgedRefs: number }) => void) | null = null
  ;(window as unknown as { muses: unknown }).muses = {
    events: {
      onMusesEvent: (fn: (e: unknown) => void) => {
        museCb = fn
        return () => { museCb = null }
      },
      // Other event subscriptions used by the hook need at least an
      // empty unsubscribe-returning shim so the hook's useEffect cleanup
      // path doesn't crash on `off?.()` calls.
      onPipelinePhase: (fn: typeof phaseCb) => {
        phaseCb = fn
        return () => { phaseCb = null }
      },
      onComposerContext: () => () => {},
      onGateAutoApproved: (fn: typeof gateAutoApprovedCb) => {
        gateAutoApprovedCb = fn
        return () => { gateAutoApprovedCb = null }
      },
      onStagedOutlineClaimed: () => () => {},
      onReviseGatePending: (fn: typeof reviseGateCb) => {
        reviseGateCb = fn
        return () => { reviseGateCb = null }
      },
      onRunError: (fn: typeof runErrorCb) => {
        runErrorCb = fn
        return () => { runErrorCb = null }
      },
      onRunCompleted: () => () => {},
      onRunEnded: (fn: typeof runEndedCb) => {
        runEndedCb = fn
        return () => { runEndedCb = null }
      },
      onRunStaged: (fn: typeof runStagedCb) => {
        runStagedCb = fn
        return () => { runStagedCb = null }
      },
      onStageReleased: (fn: typeof stageReleasedCb) => {
        stageReleasedCb = fn
        return () => { stageReleasedCb = null }
      },
      ...(exposeRunPurgedEvent
        ? {
            onRunPurged: (fn: typeof runPurgedCb) => {
              runPurgedCb = fn
              return () => { runPurgedCb = null }
            },
          }
        : {}),
      onChapterSaved: () => () => {},
    },
    continuityAudit: {
      onGateUpdated: (fn: typeof continuityGateCb) => {
        continuityGateCb = fn
        return () => { continuityGateCb = null }
      },
    },
    pipeline: {
      beginChapterFullRun: vi.fn(async () => ({ runId: 'run-1' })),
      resolveReviseGate: vi.fn(),
      resolveStoryConflict: vi.fn(async () => ({ pendingDecisions: [] })),
      abort: vi.fn(),
      takeoverStagedRun: vi.fn(async () => ({
        runId: 'staged-run-1',
        phase: 'writing',
        attempt: 2,
        degraded: false,
      })),
    },
    // SP-K T8: begin/takeover pin the run's book for the muses-event filter.
    book: {
      getCurrent: vi.fn(async () => ({ bookId: 'book-1' })),
    },
  }
  return {
    emit: (e: unknown) => { museCb?.(e) },
    emitPhase: (e) => { phaseCb?.(e) },
    emitGateAutoApproved: (e) => { gateAutoApprovedCb?.(e) },
    emitReviseGate: (e) => { reviseGateCb?.(e) },
    emitContinuityGate: (e) => { continuityGateCb?.(e) },
    emitRunError: (e) => { runErrorCb?.(e) },
    emitRunEnded: (e) => { runEndedCb?.(e) },
    emitRunStaged: (e) => { runStagedCb?.(e) },
    emitStageReleased: (e) => { stageReleasedCb?.(e) },
    emitRunPurged: (e) => { runPurgedCb?.(e) },
  }
}

const baseEvent = {
  type: 'llm.call' as const,
  eventId: 'evt-1',
  timestamp: '2026-05-28T14:32:00.000Z',
  bookId: 'book-1',
  agent: 'writer',
  route: {
    matched: true,
    matchedIndex: 0,
    provider: 'mock',
    model: 'mock-model',
    temperature: 0.7,
  },
  promptHash: 'h',
  durationMs: 500,
  status: 'success' as const,
}

const storyConflictWarning = {
  id: 'scw-1',
  kind: 'missing_transition',
  severity: 'warn',
  subject: '林烬',
  predicateFamily: 'possession',
  oldFactIds: ['tf-old'],
  newFactIds: ['tf-new'],
  chapters: [1, 3],
  oldObject: '木剑',
  newObject: '黑钥匙',
  explanation: '缺少过渡桥段',
  suggestedAction: '补桥段',
}

describe('useBeginChapter cost accumulation (P5-4 T3)', () => {
  let emitter: MockEmitter

  beforeEach(() => {
    emitter = setupMuses()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('INITIAL renames cost (was costUsd) — costUsd is no longer in state', () => {
    const { result } = renderHook(() => useBeginChapter())
    expect(result.current.state.cost).toBe(0)
    // Type-level: TS guarantees costUsd no longer exists; runtime cross-check:
    expect((result.current.state as unknown as Record<string, unknown>).costUsd).toBeUndefined()
  })

  it('INITIAL has costByPhase as an empty object', () => {
    const { result } = renderHook(() => useBeginChapter())
    expect(result.current.state.costByPhase).toEqual({})
  })

  it('INITIAL has empty storyConflictWarnings and low riskBrief', () => {
    const { result } = renderHook(() => useBeginChapter())
    expect(result.current.state.storyConflictWarnings).toEqual([])
    expect(result.current.state.riskBrief).toEqual({ riskLevel: 'low', reasons: [] })
  })

  it('accumulates cost by event.stage across two phases (race-free)', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      emitter.emit({ ...baseEvent, stage: 'planning', cost: 0.001 })
      emitter.emit({ ...baseEvent, eventId: 'evt-2', stage: 'planning', cost: 0.002 })
      emitter.emit({ ...baseEvent, eventId: 'evt-3', stage: 'writing', cost: 0.005 })
    })
    expect(result.current.state.cost).toBeCloseTo(0.008, 6)
    expect(result.current.state.costByPhase.planning).toBeCloseTo(0.003, 6)
    expect(result.current.state.costByPhase.writing).toBeCloseTo(0.005, 6)
    expect(result.current.state.llmCallCount).toBe(3)
  })

  it('event.cost === undefined contributes 0 (no throw, no NaN); llmCallCount still increments', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      emitter.emit({
        ...baseEvent,
        eventId: 'evt-nocost',
        stage: 'writing',
        // cost intentionally absent
      })
    })
    expect(result.current.state.cost).toBe(0)
    expect(result.current.state.costByPhase.writing).toBe(0)
    expect(result.current.state.llmCallCount).toBe(1)
  })

  it('SP-K T8: llm.call from another book does not pollute this run\u2019s counters', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(1)
    })
    // Flush the book.getCurrent microtask that pins runBookIdRef.
    await act(async () => { await Promise.resolve() })
    act(() => {
      emitter.emit({ ...baseEvent, stage: 'writing', cost: 0.005 })                    // own book (book-1)
      emitter.emit({ ...baseEvent, eventId: 'evt-foreign', bookId: 'book-other', stage: 'writing', cost: 5 })
    })
    expect(result.current.state.cost).toBeCloseTo(0.005, 6)
    expect(result.current.state.llmCallCount).toBe(1)
    expect(result.current.state.costByPhase.writing).toBeCloseTo(0.005, 6)
  })

  it('SP-K T8: without a pinned book (no begin), events accumulate as before (legacy degradation)', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      emitter.emit({ ...baseEvent, stage: 'writing', cost: 0.001 })
      emitter.emit({ ...baseEvent, eventId: 'evt-2', bookId: 'book-other', stage: 'writing', cost: 0.002 })
    })
    expect(result.current.state.llmCallCount).toBe(2)
    expect(result.current.state.cost).toBeCloseTo(0.003, 6)
  })

  it('SP-K T8 (review minor 1): a new begin clears the stale book pin — early events are not dropped', async () => {
    const { result } = renderHook(() => useBeginChapter())
    // Run 1 pins book-1.
    await act(async () => { await result.current.begin(1) })
    await act(async () => { await Promise.resolve() })
    // Run 2 begins while book.getCurrent hangs (switched to book-2, slow IPC).
    const muses = (window as unknown as {
      muses: { book: { getCurrent: ReturnType<typeof vi.fn> } }
    }).muses
    muses.book.getCurrent.mockImplementationOnce(() => new Promise(() => {}))
    await act(async () => { await result.current.begin(2) })
    // Early events of run 2 (book-2) arrive before the pin resolves — they
    // must COUNT (stale book-1 pin cleared at begin start).
    act(() => {
      emitter.emit({ ...baseEvent, eventId: 'evt-early', bookId: 'book-2', stage: 'planning', cost: 0.004 })
    })
    expect(result.current.state.llmCallCount).toBe(1)
    expect(result.current.state.cost).toBeCloseTo(0.004, 6)
  })

  it('ignores non-llm.call events (e.g. pipeline.transition does not bump cost)', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      emitter.emit({
        type: 'pipeline.transition',
        eventId: 'pt-1',
        timestamp: '2026-05-28T14:32:01.000Z',
        bookId: 'book-1',
        from: 'idle',
        to: 'awaiting_plan',
        trigger: 'user-invoke',
      })
    })
    expect(result.current.state.cost).toBe(0)
    expect(result.current.state.costByPhase).toEqual({})
    expect(result.current.state.llmCallCount).toBe(0)
  })

  it('adds readable logTail entries for degraded/failed llm.call and degradation events', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      emitter.emit({
        ...baseEvent,
        eventId: 'evt-degraded',
        stage: 'writing',
        status: 'degraded',
        stopReason: 'length',
      })
      emitter.emit({
        ...baseEvent,
        eventId: 'evt-failed',
        stage: 'revision',
        status: 'failed',
        errorMessage: 'quota exhausted',
      })
      emitter.emit({
        type: 'degradation',
        eventId: 'deg-1',
        timestamp: '2026-05-28T14:32:02.000Z',
        bookId: 'book-1',
        source: 'pi-runner.missingFinishReasonRecovery',
        reason: 'Stream ended without finish_reason',
        attemptedAction: 'stream',
        fallbackAction: 'use accumulated text',
      })
    })
    expect(result.current.state.logTail).toEqual([
      'llm degraded · writer: length',
      'llm failed · writer: quota exhausted',
      'degradation · pi-runner.missingFinishReasonRecovery: Stream ended without finish_reason',
    ])
  })

  it('forwards the selected composer model override when beginning a chapter', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(8, 'buildup', {
        modelOverride: 'opencode-go::deepseek-v4-flash',
      })
    })

    expect(window.muses.pipeline.beginChapterFullRun).toHaveBeenCalledWith({
      chapter: 8,
      tag: 'buildup',
      modelOverride: 'opencode-go::deepseek-v4-flash',
    })
  })

  it('seeds chapter and first phase immediately after begin result', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    expect(result.current.state).toMatchObject({
      runId: 'run-1',
      status: 'running',
      chapter: 10,
      phase: 'awaiting_plan',
    })
  })

  // point-2: backend completed (run-ended terminated:completed) but the drawer
  // stuck at '完成 · 进行中' because run-ended/run-completed was missed/raced.
  // The SM reaching the 'completed' phase is itself terminal — flip status here.
  it('flips status to completed when the pipeline phase reaches completed', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })
    expect(result.current.state.status).toBe('running')

    act(() => {
      emitter.emitPhase({ runId: 'run-1', phase: 'completed', chapter: 10 })
    })

    expect(result.current.state.status).toBe('completed')
    expect(result.current.state.phase).toBe('completed')
  })

  it('keeps a revise gate that arrives before begin hydrates runId', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      beginChapterFullRun: ReturnType<typeof vi.fn>
    }
    pipeline.beginChapterFullRun.mockImplementationOnce(async () => {
      emitter.emitPhase({
        runId: 'begin-race-run',
        chapter: 10,
        phase: 'awaiting_decisions',
      })
      emitter.emitReviseGate({
        runId: 'begin-race-run',
        chapter: 10,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'medium', reasons: ['early begin gate'] },
      })
      return { runId: 'begin-race-run' }
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    expect(result.current.state.runId).toBe('begin-race-run')
    expect(result.current.state.phase).toBe('awaiting_decisions')
    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.reviseGate?.auditReport.totalIssues).toBe(1)
  })

  it('sets story conflict warnings from revise gate payloads', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'medium', reasons: ['林烬 possession 冲突'] },
      })
    })

    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
    expect(result.current.state.riskBrief).toEqual({
      riskLevel: 'medium',
      reasons: ['林烬 possession 冲突'],
    })
  })

  it('resolveStoryConflict(accept-new) calls the IPC and shows 已选 from the authoritative return (card stays)', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'low', reasons: [] },
      })
    })
    // The handler is authoritative: it returns the updated pending decisions.
    window.muses.pipeline.resolveStoryConflict = vi.fn(async () => ({
      pendingDecisions: [{ warningId: 'scw-1', action: 'accept-new' as const }],
    }))
    await act(async () => {
      await result.current.resolveStoryConflict('scw-1', 'accept-new')
    })
    expect(window.muses.pipeline.resolveStoryConflict).toHaveBeenCalledWith({
      runId: 'run-1',
      warningId: 'scw-1',
      action: 'accept-new',
    })
    // accept-new does NOT hide; the card stays + reflects the 已选 state from the return.
    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
    expect(result.current.state.storyConflictDecisions).toEqual([
      { warningId: 'scw-1', action: 'accept-new' },
    ])
  })

  it('accept-new swallows an IPC rejection (no unhandled throw; card + state intact)', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'low', reasons: [] },
      })
    })
    window.muses.pipeline.resolveStoryConflict = vi.fn(async () => {
      throw new Error('boom')
    })
    await act(async () => {
      // The callback catches the rejection internally — it must resolve, not throw.
      await expect(
        result.current.resolveStoryConflict('scw-1', 'accept-new'),
      ).resolves.toBeUndefined()
    })
    expect(result.current.state.storyConflictDecisions).toEqual([])
    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
  })

  it('resolveStoryConflict(rewrite-chapter) stays at the gate and marks rewrittenConflicts', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'low', reasons: [] },
      })
    })
    await act(async () => {
      await result.current.resolveStoryConflict('scw-1', 'rewrite-chapter')
    })
    expect(window.muses.pipeline.resolveStoryConflict).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-1',
        warningId: 'scw-1',
        action: 'rewrite-chapter',
        instruction: expect.stringContaining('木剑'),
      }),
    )
    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.reviseGate).not.toBeNull()
    expect(result.current.rewrittenConflicts.has('scw-1')).toBe(true)
  })

  describe('user-issue re-broadcast preserves local state (SP1 identity)', () => {
    const warningB = { ...storyConflictWarning, id: 'scw-2', subject: '另一人' }
    const baseGate = {
      runId: 'run-1',
      chapter: 10,
      auditReport: { totalIssues: 1, moduleResults: [] },
      reviseIssues: [
        { id: 'iss-1', severity: 'block' as const, dimension: 'pacing', description: 'gap' },
      ],
      suggestedReviseMode: 'instruct' as const,
      storyConflictWarnings: [storyConflictWarning, warningB],
      riskBrief: { riskLevel: 'low' as const, reasons: [] },
    }

    it('keeps rewrittenConflicts after a user-issue re-broadcast', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      await act(async () => {
        await result.current.resolveStoryConflict('scw-1', 'rewrite-chapter')
      })
      act(() => {
        emitter.emitReviseGate({
          ...baseGate,
          reviseIssues: [
            { id: 'iss-1', severity: 'block' as const, dimension: 'pacing', description: 'gap' },
            {
              id: 'ui-1',
              severity: 'warn' as const,
              dimension: '改本章',
              description: '补写林烬从木剑到黑钥匙的过渡',
              userAdded: true,
            },
          ],
        })
      })
      expect(result.current.rewrittenConflicts.has('scw-1')).toBe(true)
    })

    it('preserves 两说待定 on conflict A when 改本章 on conflict B re-broadcasts a user issue', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      act(() => {
        result.current.dismissStoryConflict('scw-1')
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])

      await act(async () => {
        await result.current.resolveStoryConflict('scw-2', 'rewrite-chapter')
      })
      act(() => {
        emitter.emitReviseGate({
          ...baseGate,
          reviseIssues: [
            { id: 'iss-1', severity: 'block' as const, dimension: 'pacing', description: 'gap' },
            {
              id: 'ui-2',
              severity: 'warn' as const,
              dimension: '改本章',
              description: '补写另一人从木剑到黑钥匙的过渡',
              userAdded: true,
            },
          ],
        })
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])
      expect(result.current.rewrittenConflicts.has('scw-2')).toBe(true)
    })
  })

  it('revokeStoryConflict calls the IPC with action:revoke and clears 已选 from the return', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'low', reasons: [] },
      })
    })
    // Accept first (return carries the decision), then revoke (return is empty).
    window.muses.pipeline.resolveStoryConflict = vi.fn(async () => ({
      pendingDecisions: [{ warningId: 'scw-1', action: 'accept-new' as const }],
    }))
    await act(async () => {
      await result.current.resolveStoryConflict('scw-1', 'accept-new')
    })
    expect(result.current.state.storyConflictDecisions).toEqual([
      { warningId: 'scw-1', action: 'accept-new' },
    ])

    window.muses.pipeline.resolveStoryConflict = vi.fn(async () => ({ pendingDecisions: [] }))
    await act(async () => {
      await result.current.revokeStoryConflict('scw-1')
    })
    expect(window.muses.pipeline.resolveStoryConflict).toHaveBeenCalledWith({
      runId: 'run-1',
      warningId: 'scw-1',
      action: 'revoke',
    })
    expect(result.current.state.storyConflictDecisions).toEqual([])
  })

  it('dismissStoryConflict hides the card locally without calling the IPC', async () => {
    const { result } = renderHook(() => useBeginChapter())
    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 10,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'low', reasons: [] },
      })
    })
    act(() => {
      result.current.dismissStoryConflict('scw-1')
    })
    expect(result.current.state.storyConflictWarnings).toEqual([])
    expect(window.muses.pipeline.resolveStoryConflict).not.toHaveBeenCalled()
  })

  it('sets story conflict warnings from clean-audit auto-approve payloads', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitGateAutoApproved({
        runId: 'run-1',
        gate: 'chapter-proposal',
        chapter: 10,
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'medium', reasons: ['林烬 possession 冲突'] },
      })
    })

    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
    expect(result.current.state.riskBrief).toEqual({
      riskLevel: 'medium',
      reasons: ['林烬 possession 冲突'],
    })
  })

  it('run-error pins phase to the failing phase so progress does not reset to 0/17', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(9)
    })

    act(() => {
      emitter.emitPhase({ runId: 'run-1', phase: 'failed', chapter: 9 })
      emitter.emitRunError({
        runId: 'run-1',
        phase: 'reconciling',
        message: 'schema validation failed',
        retriable: true,
      })
    })

    expect(result.current.state.status).toBe('errored')
    expect(result.current.state.phase).toBe('reconciling')
  })

  it('event:run-ended(staged) overrides a prior run-error terminal state', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(9)
    })

    act(() => {
      emitter.emitRunError({
        runId: 'run-1',
        phase: 'auditing',
        message: 'auditor JSON failed',
        retriable: true,
      })
      emitter.emitRunEnded({ runId: 'run-1', kind: 'chapter', terminated: 'staged' })
    })

    expect(result.current.state.status).toBe('staged')
  })

  it('event:run-purged resets the purged chapter run state', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitPhase({ runId: 'run-1', phase: 'planning', chapter: 10 })
      emitter.emitRunEnded({ runId: 'run-1', kind: 'chapter', terminated: 'staged' })
      emitter.emitRunPurged({ runId: 'run-1', chapter: 10, purgedRefs: 1 })
    })

    expect(result.current.state.status).toBe('idle')
    expect(result.current.state.runId).toBeNull()
    expect(result.current.state.chapter).toBeNull()
  })

  it('event:stage-released resumes the run from extracting', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitRunStaged({
        runId: 'run-1',
        chapter: 10,
        reason: 'contract-violation',
        phase: 'writing',
        recoverable: true,
        availableActions: ['purge'],
      })
      emitter.emitStageReleased({
        runId: 'run-1',
        chapter: 10,
        stage: 'writing',
        attempt: 1,
        reason: 'writer below softMin',
        productRef: 'checkpoints/writing-attempt-1.json',
      })
    })

    expect(result.current.state.status).toBe('running')
    expect(result.current.state.phase).toBe('extracting')
    expect(result.current.state.error).toBeNull()
  })

  it('does not resurrect a purged run if stale staged events arrive later', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitRunStaged({
        runId: 'run-1',
        chapter: 10,
        reason: 'user-cancelled',
        phase: 'writing',
        recoverable: true,
        availableActions: ['purge'],
      })
      emitter.emitRunPurged({ runId: 'run-1', chapter: 10, purgedRefs: 1 })
      emitter.emitRunEnded({ runId: 'run-1', kind: 'chapter', terminated: 'staged' })
      emitter.emitRunStaged({
        runId: 'run-1',
        chapter: 10,
        reason: 'user-cancelled',
        phase: 'writing',
        recoverable: true,
        availableActions: ['purge'],
      })
    })

    expect(result.current.state.status).toBe('idle')
    expect(result.current.state.runId).toBeNull()
    expect(result.current.state.chapter).toBeNull()
  })

  it('resets when a same-renderer purge notification fires without preload run-purged support', async () => {
    emitter = setupMuses({ exposeRunPurgedEvent: false })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })

    act(() => {
      emitter.emitRunStaged({
        runId: 'run-1',
        chapter: 10,
        reason: 'user-cancelled',
        phase: 'writing',
        recoverable: true,
        availableActions: ['purge'],
      })
    })
    expect(result.current.state.status).toBe('staged')

    act(() => {
      window.dispatchEvent(new CustomEvent('parnassus:run-purged', {
        detail: { runId: 'run-1', chapter: 10, purgedRefs: 1 },
      }))
    })

    expect(result.current.state.status).toBe('idle')
    expect(result.current.state.runId).toBeNull()
    expect(result.current.state.chapter).toBeNull()
  })

  it('aborts defensively when the backend returns without a run-ended event', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })
    await act(async () => {
      await result.current.abort()
    })

    expect(window.muses.pipeline.abort).toHaveBeenCalled()
    expect(result.current.state.status).toBe('aborted')
    expect(result.current.state.reviseGate).toBeNull()
    expect(result.current.state.continuityGate).toBeNull()
  })

  it('hydrates run state from staged takeover even after local drawer reset', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(10)
    })
    act(() => {
      result.current.reset()
    })

    await act(async () => {
      await result.current.takeover(10)
    })

    expect(result.current.state.runId).toBe('staged-run-1')
    expect(result.current.state.status).toBe('running')
    expect(result.current.state.phase).toBe('writing')
    expect(result.current.state.chapter).toBe(10)
  })

  // Takeover re-captures the composer's current model pick (boss 2026-07-05):
  // the override must reach the IPC call and show on the run ticket, instead
  // of the staged run's original model being silently inherited.
  it('forwards the composer model override through takeover and into run state', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(10, 'p1::deepseek-v4-pro')
    })

    expect(window.muses.pipeline.takeoverStagedRun).toHaveBeenCalledWith(10, 'p1::deepseek-v4-pro')
    expect(result.current.state.modelOverride).toBe('p1::deepseek-v4-pro')
  })

  it('takeover without an override leaves state.modelOverride untouched', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(10)
    })

    expect(window.muses.pipeline.takeoverStagedRun).toHaveBeenCalledWith(10, undefined)
    expect(result.current.state.modelOverride).toBeUndefined()
  })

  it('opens takeover runs in Transcript history', async () => {
    const onOpenRun = vi.fn()
    window.addEventListener('parnassus:open-run', onOpenRun)
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(10)
    })

    expect(onOpenRun).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({
        runId: 'staged-run-1',
        chapter: 10,
        status: 'running',
      }),
    }))
    window.removeEventListener('parnassus:open-run', onOpenRun)
  })

  it('keeps a revise gate that arrives before takeover hydrates runId', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    pipeline.takeoverStagedRun.mockImplementationOnce(async () => {
      emitter.emitPhase({
        runId: 'race-gate-run',
        chapter: 12,
        phase: 'awaiting_decisions',
      })
      emitter.emitReviseGate({
        runId: 'race-gate-run',
        chapter: 12,
        auditReport: { totalIssues: 2, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'high', reasons: ['race'] },
      })
      return {
        runId: 'race-gate-run',
        phase: 'auditing',
        attempt: 2,
        degraded: true,
      }
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.runId).toBe('race-gate-run')
    expect(result.current.state.phase).toBe('awaiting_decisions')
    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.reviseGate?.auditReport.totalIssues).toBe(2)
    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
  })

  it('replays an early continuity gate over an early revise gate during takeover', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    const pending = {
      reviewId: 'ca-race',
      issues: [{ id: 'ci-1', severity: 'warn' }],
      acceptances: [],
    }
    pipeline.takeoverStagedRun.mockImplementationOnce(async () => {
      emitter.emitPhase({
        runId: 'continuity-race-run',
        chapter: 12,
        phase: 'awaiting_decisions',
      })
      emitter.emitReviseGate({
        runId: 'continuity-race-run',
        chapter: 12,
        auditReport: { totalIssues: 2, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'high', reasons: ['race'] },
      })
      emitter.emitPhase({
        runId: 'continuity-race-run',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
      })
      emitter.emitContinuityGate({
        runId: 'continuity-race-run',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        pending,
      })
      return {
        runId: 'continuity-race-run',
        phase: 'auditing',
        attempt: 2,
        degraded: true,
      }
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.runId).toBe('continuity-race-run')
    expect(result.current.state.phase).toBe('awaiting_continuity_acceptance')
    expect(result.current.state.status).toBe('running')
    expect(result.current.state.continuityGate).toEqual({
      runId: 'continuity-race-run',
      chapter: 12,
      phase: 'awaiting_continuity_acceptance',
      pending,
    })
  })

  it('clears buffered gate events after run-ended before reusing a runId', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    pipeline.takeoverStagedRun.mockImplementationOnce(async () => {
      emitter.emitReviseGate({
        runId: 'same-run',
        chapter: 12,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'medium', reasons: ['first'] },
      })
      return {
        runId: 'same-run',
        phase: 'auditing',
        attempt: 1,
        degraded: true,
      }
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })
    expect(result.current.state.status).toBe('awaiting-revise-decision')

    act(() => {
      emitter.emitRunEnded({ runId: 'same-run', kind: 'chapter', terminated: 'aborted' })
    })
    pipeline.takeoverStagedRun.mockResolvedValueOnce({
      runId: 'same-run',
      phase: 'writing',
      attempt: 2,
      degraded: true,
    })

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.status).toBe('running')
    expect(result.current.state.phase).toBe('writing')
    expect(result.current.state.reviseGate).toBeNull()
  })

  it('clears buffered gate events when run-ended arrives before runId hydration', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    pipeline.takeoverStagedRun.mockImplementationOnce(async () => {
      emitter.emitReviseGate({
        runId: 'ended-before-hydration',
        chapter: 12,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'medium', reasons: ['first'] },
      })
      emitter.emitRunEnded({
        runId: 'ended-before-hydration',
        kind: 'chapter',
        terminated: 'aborted',
      })
      return {
        runId: 'ended-before-hydration',
        phase: 'writing',
        attempt: 1,
        degraded: true,
      }
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.status).toBe('running')
    expect(result.current.state.phase).toBe('writing')
    expect(result.current.state.reviseGate).toBeNull()
  })

  it('hydrates revise gate metadata from staged takeover', async () => {
    const onOpenRun = vi.fn()
    window.addEventListener('parnassus:open-run', onOpenRun)
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    pipeline.takeoverStagedRun.mockResolvedValueOnce({
      runId: 'gate-run-1',
      phase: 'awaiting_decisions',
      attempt: 1,
      degraded: false,
      gateSurface: {
        runId: 'gate-run-1',
        chapter: 12,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'high', reasons: ['conflict'] },
        continuityAuditDue: true,
      },
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.reviseGate?.auditReport.totalIssues).toBe(1)
    expect(result.current.state.storyConflictWarnings).toEqual([storyConflictWarning])
    expect(result.current.state.riskBrief).toEqual({ riskLevel: 'high', reasons: ['conflict'] })
    expect(result.current.state.continuityAuditDue).toBe(true)
    expect(onOpenRun).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({
        runId: 'gate-run-1',
        chapter: 12,
        status: 'staged',
      }),
    }))
    window.removeEventListener('parnassus:open-run', onOpenRun)
  })

  it('hydrates continuity gate from staged takeover', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    const pending = {
      kind: 'sidecar-settled',
      candidateToken: 'candidate-1',
    }
    pipeline.takeoverStagedRun.mockResolvedValueOnce({
      runId: 'continuity-gate-run',
      phase: 'awaiting_continuity_acceptance',
      attempt: 1,
      degraded: false,
      gateSurface: {
        runId: 'continuity-gate-run',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        pending,
        delegatedContinuityIssueIds: ['ci-direct'],
      },
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.status).toBe('running')
    expect(result.current.state.continuityGate).toEqual({
      runId: 'continuity-gate-run',
      chapter: 12,
      phase: 'awaiting_continuity_acceptance',
      pending,
      delegatedContinuityIssueIds: ['ci-direct'],
    })
  })

  it('surfaces continuitySettled from revise-gate-pending and updates on re-broadcast', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(12)
    })

    const pending = {
      reviewId: 'ca-coexist',
      issues: [{ id: 'ci-1', severity: 'warn', kind: 'missing_transition', title: 'gap', description: '需要确认', evidence: [{ chapter: 12, source: 'chapter' }], suggestedAction: '接受' }],
      acceptances: [],
      chapterRange: { from: 1, to: 12 },
    }

    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 12,
        auditReport: { totalIssues: 2, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [],
        riskBrief: { riskLevel: 'low', reasons: [] },
        continuityAuditDue: true,
        continuitySettled: false,
      })
    })
    expect(result.current.state.continuitySettled).toBe(false)

    act(() => {
      emitter.emitContinuityGate({
        runId: 'run-1',
        chapter: 12,
        phase: 'awaiting_decisions',
        pending,
      })
    })
    expect(result.current.state.reviseGate).not.toBeNull()
    expect(result.current.state.continuityGate?.pending).toEqual(pending)
    expect(result.current.state.continuitySettled).toBe(false)

    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 12,
        auditReport: { totalIssues: 2, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [],
        riskBrief: { riskLevel: 'low', reasons: [] },
        continuityAuditDue: true,
        continuitySettled: true,
      })
    })
    expect(result.current.state.continuitySettled).toBe(true)
  })

  it('lands delegated overlay and matching userAdded revise row on dual events', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(12)
    })

    const pending = {
      reviewId: 'ca-coexist',
      issues: [{
        id: 'ci-1',
        severity: 'warn',
        kind: 'missing_transition',
        title: 'gap',
        description: '需要确认',
        evidence: [{ chapter: 12, source: 'chapter' }],
        suggestedAction: '接受',
      }],
      acceptances: [],
      chapterRange: { from: 1, to: 12 },
    }

    act(() => {
      emitter.emitContinuityGate({
        runId: 'run-1',
        chapter: 12,
        phase: 'awaiting_decisions',
        pending,
        delegatedContinuityIssueIds: ['ci-1'],
      })
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 12,
        auditReport: { totalIssues: 1, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [],
        riskBrief: { riskLevel: 'low', reasons: [] },
        continuityAuditDue: true,
        continuitySettled: false,
        reviseIssues: [{
          id: 'ca-revise:ca-coexist:ci-1',
          severity: 'warn',
          dimension: '连续性',
          description: '需要确认',
          userAdded: true,
          repairLevel: 'continuity_patch',
        }],
      })
    })

    expect(result.current.state.continuityGate?.delegatedContinuityIssueIds).toEqual(['ci-1'])
    expect(result.current.state.reviseGate?.reviseIssues?.[0]).toMatchObject({
      dimension: '连续性',
      userAdded: true,
      repairLevel: 'continuity_patch',
    })

    act(() => {
      emitter.emitContinuityGate({
        runId: 'run-1',
        chapter: 12,
        phase: 'awaiting_decisions',
        pending,
        delegatedContinuityIssueIds: [],
      })
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 12,
        auditReport: { totalIssues: 0, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [],
        riskBrief: { riskLevel: 'low', reasons: [] },
        continuityAuditDue: true,
        continuitySettled: false,
        reviseIssues: [],
      })
    })

    expect(result.current.state.continuityGate?.delegatedContinuityIssueIds).toEqual([])
    expect(result.current.state.reviseGate?.reviseIssues ?? []).toHaveLength(0)
  })

  it('hydrates coexisting-gates composite surface from staged takeover', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    const pending = {
      reviewId: 'ca-staged',
      issues: [{ id: 'ci-1', severity: 'warn', kind: 'missing_transition', title: 'gap', description: '需要确认', evidence: [{ chapter: 12, source: 'chapter' }], suggestedAction: '接受' }],
      acceptances: [],
      chapterRange: { from: 1, to: 12 },
    }
    pipeline.takeoverStagedRun.mockResolvedValueOnce({
      runId: 'coexist-run',
      phase: 'awaiting_decisions',
      attempt: 1,
      degraded: false,
      gateSurface: {
        kind: 'coexisting-gates',
        continuitySettled: false,
        reviseGate: {
          runId: 'coexist-run',
          chapter: 12,
          auditReport: { totalIssues: 1, moduleResults: [] },
          suggestedReviseMode: 'instruct',
          storyConflictWarnings: [],
          riskBrief: { riskLevel: 'low', reasons: [] },
          continuityAuditDue: true,
          continuitySettled: false,
        },
        continuityGate: {
          runId: 'coexist-run',
          chapter: 12,
          phase: 'awaiting_decisions',
          pending,
          delegatedContinuityIssueIds: ['ci-1'],
        },
      },
    })
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(12)
    })

    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.phase).toBe('awaiting_decisions')
    expect(result.current.state.continuitySettled).toBe(false)
    expect(result.current.state.reviseGate?.continuitySettled).toBe(false)
    expect(result.current.state.continuityGate?.pending).toEqual(pending)
    expect(result.current.state.continuityGate?.delegatedContinuityIssueIds).toEqual(['ci-1'])
  })

  it('clears stale revise gate when continuity park phase arrives before continuity-audit-gate', async () => {
    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.begin(12)
    })

    act(() => {
      emitter.emitReviseGate({
        runId: 'run-1',
        chapter: 12,
        auditReport: { totalIssues: 2, moduleResults: [] },
        suggestedReviseMode: 'instruct',
        storyConflictWarnings: [storyConflictWarning],
        riskBrief: { riskLevel: 'high', reasons: ['audit done'] },
        continuityAuditDue: true,
      })
    })
    expect(result.current.state.status).toBe('awaiting-revise-decision')
    expect(result.current.state.phase).toBe('awaiting_decisions')
    expect(result.current.state.reviseGate).not.toBeNull()

    act(() => {
      emitter.emitPhase({
        runId: 'run-1',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
      })
    })

    // Sidecar parked: revise resolver is dead, but continuity payload has not landed.
    expect(result.current.state.status).toBe('running')
    expect(result.current.state.reviseGate).toBeNull()
    expect(result.current.state.phase).toBe('awaiting_continuity_acceptance')
    expect(result.current.state.continuityGate).toBeNull()

    const pending = {
      reviewId: 'ca-live-race',
      issues: [{ id: 'ci-1', severity: 'warn', kind: 'missing_transition', title: 'gap', description: '需要确认', evidence: [{ chapter: 12, source: 'chapter' }], suggestedAction: '接受' }],
      acceptances: [],
      chapterRange: { from: 1, to: 12 },
    }
    act(() => {
      emitter.emitContinuityGate({
        runId: 'run-1',
        chapter: 12,
        phase: 'awaiting_continuity_acceptance',
        pending,
      })
    })

    expect(result.current.state.continuityGate).toEqual({
      runId: 'run-1',
      chapter: 12,
      phase: 'awaiting_continuity_acceptance',
      pending,
    })
  })

  describe('dismissed conflict preservation on in-place gate re-broadcast (F3)', () => {
    const warningB = { ...storyConflictWarning, id: 'scw-2', subject: '另一人' }
    const baseGate = {
      runId: 'run-1',
      chapter: 10,
      auditReport: { totalIssues: 1, moduleResults: [] },
      reviseIssues: [
        { id: 'iss-1', severity: 'block' as const, dimension: 'pacing', description: 'gap' },
      ],
      suggestedReviseMode: 'instruct' as const,
      storyConflictWarnings: [storyConflictWarning, warningB],
      riskBrief: { riskLevel: 'low' as const, reasons: [] },
    }

    it('preserves 两说待定 dismissals on same gate identity re-broadcast', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      act(() => {
        result.current.dismissStoryConflict('scw-1')
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])

      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])
    })

    it('resets dismissals when a new gate identity arrives', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      act(() => {
        result.current.dismissStoryConflict('scw-1')
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])

      act(() => {
        emitter.emitReviseGate({
          ...baseGate,
          chapter: 11,
          reviseIssues: [
            { id: 'iss-2', severity: 'block' as const, dimension: 'voice', description: 'new' },
          ],
        })
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-1', 'scw-2'])
    })

    it('resets dismissals after resolveRevise before a fresh same-identity gate', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      act(() => {
        result.current.dismissStoryConflict('scw-1')
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])

      await act(async () => {
        await result.current.resolveRevise('run')
      })
      act(() => {
        emitter.emitReviseGate({
          ...baseGate,
          auditReport: { totalIssues: 2, moduleResults: [] },
        })
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-1', 'scw-2'])
    })

    it('resets dismissals when a new run begins before a same-chapter same-issue gate', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate(baseGate)
      })
      act(() => {
        result.current.dismissStoryConflict('scw-1')
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-2'])

      ;(window.muses.pipeline.beginChapterFullRun as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ runId: 'run-2' })
      await act(async () => {
        await result.current.begin(10)
      })
      act(() => {
        emitter.emitReviseGate({
          ...baseGate,
          runId: 'run-2',
        })
      })
      expect(result.current.state.storyConflictWarnings.map((w) => w.id)).toEqual(['scw-1', 'scw-2'])
      expect(result.current.rewrittenConflicts.size).toBe(0)
    })
  })

  describe('resolveRevise selectedIssueIds forwarding (P7-3 B4)', () => {
    it('forwards selectedIssueIds on run', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      await act(async () => {
        await result.current.resolveRevise('run', ['x'])
      })
      expect(window.muses.pipeline.resolveReviseGate).toHaveBeenCalledWith({
        runId: 'run-1',
        chapter: 10,
        action: 'run',
        selectedIssueIds: ['x'],
      })
    })

    it('omits selectedIssueIds on skip', async () => {
      const { result } = renderHook(() => useBeginChapter())
      await act(async () => {
        await result.current.begin(10)
      })
      await act(async () => {
        await result.current.resolveRevise('skip')
      })
      const call = (window.muses.pipeline.resolveReviseGate as ReturnType<typeof vi.fn>).mock
        .calls[0]![0] as Record<string, unknown>
      expect(call).toEqual({ runId: 'run-1', chapter: 10, action: 'skip' })
      expect(call).not.toHaveProperty('selectedIssueIds')
    })
  })

  it('surfaces staged takeover failure in run state', async () => {
    const pipeline = window.muses.pipeline as unknown as {
      takeoverStagedRun: ReturnType<typeof vi.fn>
    }
    pipeline.takeoverStagedRun.mockRejectedValueOnce(new Error('no staged run'))

    const { result } = renderHook(() => useBeginChapter())

    await act(async () => {
      await result.current.takeover(11)
    })

    expect(result.current.state.status).toBe('errored')
    expect(result.current.state.runId).toBeNull()
    expect(result.current.state.phase).toBe('takeover')
    expect(result.current.state.chapter).toBe(11)
    expect(result.current.state.error).toEqual({
      phase: 'takeover',
      message: 'no staged run',
      retriable: true,
    })
  })

  it('handles modelOverride during begin() and reset() lifecycle (SP-C)', async () => {
    const pipeline = (window as any).muses.pipeline
    pipeline.beginChapterFullRun.mockResolvedValueOnce({ runId: 'run-override-123' })

    const { result } = renderHook(() => useBeginChapter())

    // 1. With modelOverride metadata
    await act(async () => {
      await result.current.begin(3, undefined, { modelOverride: 'openai::gpt-5.5' })
    })
    expect(result.current.state.modelOverride).toBe('openai::gpt-5.5')
    expect(pipeline.beginChapterFullRun).toHaveBeenCalledWith(expect.objectContaining({
      modelOverride: 'openai::gpt-5.5',
    }))

    // 2. Reset clears it
    act(() => {
      result.current.reset()
    })
    expect(result.current.state.modelOverride).toBeUndefined()

    // 3. Without modelOverride metadata
    pipeline.beginChapterFullRun.mockResolvedValueOnce({ runId: 'run-normal-123' })
    await act(async () => {
      await result.current.begin(3)
    })
    expect(result.current.state.modelOverride).toBeUndefined()
  })
})
