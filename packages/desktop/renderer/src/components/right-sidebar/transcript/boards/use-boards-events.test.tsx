// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceBoardsView } from './boards-view'
import { useBoardsEvents } from './use-boards-events'

const LIVE_META: RunMeta = {
  runId: 'rL', chapter: 21, bookId: 'b1', startedAt: 100, status: 'running', recordingComplete: false,
}

let streamCb: ((p: {
  runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number
}) => void) | null = null
let phaseCb: ((p: { runId: string; phase: string; chapter: number | null; seq?: number }) => void) | null = null
let stageExitedCb: ((p: { runId: string; stage: string; seq: number }) => void) | null = null
let auditReportCb: ((p: {
  runId: string
  seq?: number
  attemptId?: string
  report: Extract<RunArchiveEvent, { type: 'audit-report' }>['report']
}) => void) | null = null
let stagedCb: ((p: {
  runId: string
  chapter: number
  reason: 'stage-error'
  phase: string
  message?: string
  recoverable: boolean
  availableActions: Array<'resume' | 'retry' | 'purge'>
  seq?: number
}) => void) | null = null
let resumeCb: ((p: {
  runId: string
  chapter: number
  seq?: number
  stage: string
  attempt: number
  degraded: boolean
}) => void) | null = null

let resolveRead: ((value: { meta: RunMeta; events: RunArchiveEvent[] }) => void) | null = null

beforeEach(() => {
  streamCb = null
  phaseCb = null
  stageExitedCb = null
  auditReportCb = null
  stagedCb = null
  resumeCb = null
  resolveRead = null
  ;(window as unknown as { muses: unknown }).muses = {
    runs: {
      read: vi.fn(() => new Promise<{ meta: RunMeta; events: RunArchiveEvent[] }>((resolve) => {
        resolveRead = resolve
      })),
    },
    events: {
      onPipelineStream: (cb: typeof streamCb) => { streamCb = cb; return () => {} },
      onPipelinePhase: (cb: typeof phaseCb) => { phaseCb = cb; return () => {} },
      onPipelineStageExited: (cb: typeof stageExitedCb) => { stageExitedCb = cb; return () => {} },
      onPipelineStreamDone: () => () => {},
      onPipelineEditOp: () => () => {},
      onPipelineDraftAttempt: () => () => {},
      onPipelineAuditReport: (cb: typeof auditReportCb) => { auditReportCb = cb; return () => {} },
      onRunStaged: (cb: typeof stagedCb) => { stagedCb = cb; return () => {} },
      onStageResumeStarted: (cb: typeof resumeCb) => { resumeCb = cb; return () => {} },
      onStageRetryStarted: () => () => {},
    },
  } as never
})

function seedArchive(events: RunArchiveEvent[], meta: RunMeta = LIVE_META): void {
  act(() => { resolveRead?.({ meta, events }) })
}

describe('useBoardsEvents live catch-up', () => {
  it('flushes buffered mirrors when runs.read rejects for a not-yet-archived run', async () => {
    const readMock = vi.fn().mockRejectedValue(new Error('ENOENT: meta.json'))
    const muses = (window as unknown as { muses: { runs: { read: typeof readMock } } }).muses
    muses.runs.read = readMock

    const { result } = renderHook(() => useBoardsEvents('rNew', { live: true }))

    act(() => {
      phaseCb?.({ runId: 'rNew', phase: 'writing', chapter: 21, seq: 0 })
      streamCb?.({
        runId: 'rNew', stage: 'writing', agent: 'writer', kind: 'text', delta: '全新', seq: 1,
      })
    })

    await waitFor(() => {
      expect(result.current?.prose.attemptText['legacy-stage-1']).toEqual(['全新'])
    })
    expect(readMock).toHaveBeenCalled()
  })

  it('monotonic seed preserves file-order view on mixed-seq archives', async () => {
    const mixedEvents: RunArchiveEvent[] = [
      { type: 'stage-entered', t: 0, stage: 'planning', agent: 'planner' },
      { type: 'delta', t: 1, stage: 'planning', agent: 'planner', kind: 'text', text: '纲' },
      { type: 'stage-exited', t: 2, stage: 'planning' },
      { type: 'stage-entered', t: 3, stage: 'writing', agent: 'writer', seq: 0 } as RunArchiveEvent,
      { type: 'delta', t: 4, stage: 'writing', agent: 'writer', kind: 'text', text: '正文', seq: 0 } as RunArchiveEvent,
    ]
    const expected = reduceBoardsView(mixedEvents, LIVE_META)
    const readMock = vi.fn().mockResolvedValue({ meta: LIVE_META, events: mixedEvents })
    const muses = (window as unknown as { muses: { runs: { read: typeof readMock } } }).muses
    muses.runs.read = readMock

    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    await waitFor(() => {
      expect(result.current?.plan.blocks[0]?.textLines).toEqual(expected.plan.blocks[0]?.textLines)
      expect(result.current?.prose.attemptText['legacy-stage-1']).toEqual(expected.prose.attemptText['legacy-stage-1'])
    })
  })

  it('seeds archived writing stage and folds live deltas after resume race', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    act(() => {
      streamCb?.({
        runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '直播', seq: 2,
      })
    })

    seedArchive([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer', seq: 0 } as RunArchiveEvent,
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '归档', seq: 1 } as RunArchiveEvent,
    ])

    await waitFor(() => {
      expect(result.current?.prose.attempts).toHaveLength(1)
      expect(result.current?.prose.attemptText['legacy-stage-1']).toEqual(['归档直播'])
    })
  })

  it('dedups buffered mirrors already covered by the archive snapshot', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    act(() => {
      streamCb?.({
        runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '一次', seq: 5,
      })
    })

    seedArchive([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer', seq: 0 } as RunArchiveEvent,
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '一次', seq: 5 } as RunArchiveEvent,
    ])

    await waitFor(() => {
      expect(result.current?.prose.attemptText['legacy-stage-1']).toEqual(['一次'])
    })
  })

  it('adopts chapter and bookId from runs.read meta instead of LIVE_META placeholder', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    seedArchive([
      { type: 'stage-entered', t: 0, stage: 'planning', agent: 'planner', seq: 0 } as RunArchiveEvent,
    ])

    await waitFor(() => {
      expect(result.current?.chapter).toBe(21)
      expect(result.current?.bookId).toBe('b1')
    })
  })

  it('appends live extracting deltas after archived planning and writing history', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    seedArchive([
      { type: 'stage-entered', t: 0, stage: 'planning', agent: 'planner', seq: 0 } as RunArchiveEvent,
      { type: 'delta', t: 1, stage: 'planning', agent: 'planner', kind: 'text', text: '纲', seq: 1 } as RunArchiveEvent,
      { type: 'stage-exited', t: 2, stage: 'planning', seq: 2 } as RunArchiveEvent,
      { type: 'stage-entered', t: 3, stage: 'writing', agent: 'writer', seq: 3 } as RunArchiveEvent,
      { type: 'delta', t: 4, stage: 'writing', agent: 'writer', kind: 'text', text: '文', seq: 4 } as RunArchiveEvent,
      { type: 'stage-exited', t: 5, stage: 'writing', seq: 5 } as RunArchiveEvent,
    ])

    await waitFor(() => expect(result.current?.plan.blocks[0]?.textLines).toEqual(['纲']))

    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'extracting', chapter: 21, seq: 6 })
      streamCb?.({
        runId: 'rL', stage: 'extracting', agent: 'extractor', kind: 'text', delta: '取', seq: 7,
      })
    })

    await waitFor(() => {
      expect(result.current?.review.blocks.at(-1)?.textLines).toEqual(['取'])
      expect(result.current?.plan.blocks[0]?.running).toBe(false)
    })
  })

  it('folds stage-exited mirrors so live review blocks can finish', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    seedArchive([
      { type: 'stage-entered', t: 0, stage: 'auditing', agent: 'auditor', seq: 0 } as RunArchiveEvent,
      { type: 'delta', t: 1, stage: 'auditing', agent: 'auditor', kind: 'text', text: '审', seq: 1 } as RunArchiveEvent,
    ])

    await waitFor(() => expect(result.current?.review.blocks[0]?.running).toBe(true))

    act(() => {
      stageExitedCb?.({ runId: 'rL', stage: 'auditing', seq: 2 })
    })

    await waitFor(() => expect(result.current?.review.blocks[0]?.running).toBe(false))
  })

  it('preserves attemptId from live audit report mirrors', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

    seedArchive([
      {
        type: 'draft-attempt', t: 0, runId: 'rL', chapter: 21, attemptId: 'attempt-000001', seq: 0,
        agent: 'writer', stage: 'writing', status: 'committed', revision: 'sha256:a', issueIds: [],
      } as RunArchiveEvent,
      {
        type: 'draft-attempt', t: 1, runId: 'rL', chapter: 21, attemptId: 'attempt-000002', seq: 1,
        agent: 'reviser', stage: 'revising', status: 'committed', revision: 'sha256:b', issueIds: [],
      } as RunArchiveEvent,
    ])

    await waitFor(() => expect(result.current?.prose.headAttemptId).toBe('attempt-000002'))

    act(() => {
      auditReportCb?.({
        runId: 'rL',
        seq: 2,
        attemptId: 'attempt-000001',
        report: auditReport('live-audit'),
      })
    })

    await waitFor(() => {
      expect(result.current?.review.audits[0]).toMatchObject({
        againstAttemptId: 'attempt-000001',
        stale: true,
      })
    })
  })
})

function auditReport(reportId: string): Extract<RunArchiveEvent, { type: 'audit-report' }>['report'] {
  return {
    reportId,
    generatedAt: '',
    chapter: 21,
    passed: false,
    issues: [],
    summary: '',
    generatedBy: {
      agent: { name: 'auditor', version: '1' },
      promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
      model: 'm',
      provider: 'p',
    },
  }
}

describe('useBoardsEvents resume/retry mirrors', () => {
  it('flips status back to running and clears staged after stage-resume-started', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))
    seedArchive([])

    act(() => {
      stagedCb?.({
        runId: 'rL',
        chapter: 21,
        reason: 'stage-error',
        phase: 'revising',
        recoverable: true,
        availableActions: ['resume', 'retry', 'purge'],
      })
    })
    await waitFor(() => expect(result.current?.status).toBe('staged'))
    expect(result.current?.staged?.phase).toBe('revising')

    act(() => {
      resumeCb?.({
        runId: 'rL',
        chapter: 21,
        seq: 42,
        stage: 'revising',
        attempt: 2,
        degraded: false,
      })
    })

    await waitFor(() => expect(result.current?.status).toBe('running'))
    expect(result.current?.staged).toBeUndefined()
  })
})

describe('SP-K T7 — bookId scoping', () => {
  it('passes the tab bookId through to runs.read (history mode)', async () => {
    const muses = (window as unknown as { muses: { runs: { read: ReturnType<typeof vi.fn> } } }).muses
    renderHook(() => useBoardsEvents('r-foreign', { live: false, bookId: 'book-other' }))
    await waitFor(() => {
      expect(muses.runs.read).toHaveBeenCalledWith('r-foreign', 'book-other')
    })
  })

  it('omits bookId when not provided (current-book regression)', async () => {
    const muses = (window as unknown as { muses: { runs: { read: ReturnType<typeof vi.fn> } } }).muses
    renderHook(() => useBoardsEvents('r-local', { live: false }))
    await waitFor(() => {
      expect(muses.runs.read).toHaveBeenCalledWith('r-local', undefined)
    })
  })
})
