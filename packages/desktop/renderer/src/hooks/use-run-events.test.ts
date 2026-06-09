// @vitest-environment jsdom
// use-run-events.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useRunEvents } from './use-run-events.js'
import type { AuditReport, RunMeta } from '@muses/writing-contracts'

const histMeta: RunMeta = { runId: 'rH', chapter: 9, bookId: 'b1', startedAt: 100, status: 'completed', recordingComplete: true }
let streamCb: ((p: { runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number }) => void) | null = null
let doneCb: ((p: { runId: string; ok: boolean; error?: string }) => void) | null = null
let auditCb: ((p: { runId: string; report: AuditReport }) => void) | null = null
let stagedCb: ((p: {
  runId: string
  chapter: number
  reason: 'stage-error'
  phase: string
  message?: string
  recoverable: boolean
  availableActions: ['purge']
}) => void) | null = null
let purgedCb: ((p: { runId: string; chapter: number; purgedRefs: number }) => void) | null = null
let gateCb: ((p: { runId: string; chapter: number; phase: string; pending: unknown }) => void) | null = null

const auditReport: AuditReport = {
  reportId: 'a1',
  generatedAt: '2026-01-01T00:00:00Z',
  chapter: 9,
  passed: false,
  issues: [
    {
      id: 'i1',
      severity: 'block',
      dimension: 'HOOK',
      description: 'hook 账兑现不足',
      anchor: { line: 1, matchQuality: 'exact' },
    },
  ],
  summary: 's',
  generatedBy: {
    agent: { name: 'auditor', version: '1' },
    promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
    model: 'm',
    provider: 'p',
  },
}

beforeEach(() => {
  streamCb = null; doneCb = null; auditCb = null; stagedCb = null; purgedCb = null; gateCb = null
  ;(window as unknown as { muses: unknown }).muses = {
    runs: {
      read: vi.fn().mockResolvedValue({
        meta: histMeta,
        events: [
          { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
          { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '历史正文' },
        ],
      }),
    },
    events: {
      onPipelineStream: (cb: typeof streamCb) => { streamCb = cb; return () => {} },
      onPipelineStreamDone: (cb: typeof doneCb) => { doneCb = cb; return () => {} },
      onPipelineAuditReport: (cb: typeof auditCb) => { auditCb = cb; return () => {} },
      onRunStaged: (cb: typeof stagedCb) => { stagedCb = cb; return () => {} },
      onRunPurged: (cb: typeof purgedCb) => { purgedCb = cb; return () => {} },
      onPipelinePhase: () => () => {},
    },
    continuityAudit: {
      onGateUpdated: (cb: typeof gateCb) => { gateCb = cb; return () => {} },
    },
  } as never
})

describe('useRunEvents', () => {
  it('history mode reads runs.read and reduces to a RunView', async () => {
    const { result } = renderHook(() => useRunEvents('rH', { live: false }))
    await waitFor(() => expect(result.current?.stages.length).toBe(1))
    expect(result.current!.stages[0]!.textLines).toEqual(['历史正文'])
  })

  it('live mode accumulates filtered pipeline-stream deltas', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '夜', seq: 0 })
      streamCb?.({ runId: 'OTHER', stage: 'writing', agent: 'writer', kind: 'text', delta: 'X', seq: 0 })
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '色', seq: 1 })
    })
    await waitFor(() => expect(result.current?.stages[0]?.textLines.join('')).toBe('夜色'))
  })

  it('live done marks status', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '夜', seq: 0 })
      doneCb?.({ runId: 'rL', ok: false, error: 'aborted' })
    })
    await waitFor(() => expect(result.current?.status).toBe('aborted'))
  })

  it('live done maps staged runs to staged status', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      doneCb?.({ runId: 'rL', ok: false, error: 'staged' })
    })
    await waitFor(() => expect(result.current?.status).toBe('staged'))
  })

  it('live mode folds run-staged details into the view', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      stagedCb?.({
        runId: 'rL',
        chapter: 9,
        reason: 'stage-error',
        phase: 'auditing',
        message: 'auditor JSON failed',
        recoverable: true,
        availableActions: ['purge'],
      })
    })
    await waitFor(() => expect(result.current?.status).toBe('staged'))
    expect(result.current?.staged?.message).toBe('auditor JSON failed')
  })

  it('live mode tombstones staged details when the run is purged', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      stagedCb?.({
        runId: 'rL',
        chapter: 9,
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['purge'],
      })
    })
    await waitFor(() => expect(result.current?.status).toBe('staged'))

    act(() => {
      purgedCb?.({ runId: 'rL', chapter: 9, purgedRefs: 1 })
    })

    await waitFor(() => expect(result.current?.status).toBe('purged'))
    expect(result.current?.staged).toBeUndefined()
  })

  it('marks the continuity sidecar stage done when its gate review lands', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'auditing', agent: 'auditor-consistency', kind: 'thinking', delta: '思考…', seq: 0 })
    })
    await waitFor(() =>
      expect(result.current?.stages.find((s) => s.agent === 'auditor-consistency')?.running).toBe(true),
    )
    act(() => {
      gateCb?.({ runId: 'rL', chapter: 9, phase: 'awaiting_decisions', pending: { issues: [], acceptances: [] } })
    })
    await waitFor(() =>
      expect(result.current?.stages.find((s) => s.agent === 'auditor-consistency')?.running).toBe(false),
    )
  })

  it('live mode folds audit reports before the run ends', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '正文第一行', seq: 0 })
      auditCb?.({ runId: 'rL', report: auditReport })
    })
    await waitFor(() => expect(result.current?.stages[0]?.inlineIssues).toHaveLength(1))
    expect(result.current?.totals.issues.block).toBe(1)
  })
})
