// @vitest-environment jsdom
// use-run-events.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useRunEvents } from './use-run-events.js'
import type { RunMeta } from '@muses/writing-contracts'

const histMeta: RunMeta = { runId: 'rH', chapter: 9, bookId: 'b1', startedAt: 100, status: 'completed', recordingComplete: true }
let streamCb: ((p: { runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number }) => void) | null = null
let doneCb: ((p: { runId: string; ok: boolean; error?: string }) => void) | null = null

beforeEach(() => {
  streamCb = null; doneCb = null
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
      onPipelinePhase: () => () => {},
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
})
