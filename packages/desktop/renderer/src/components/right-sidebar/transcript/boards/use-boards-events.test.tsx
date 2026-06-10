// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useBoardsEvents } from './use-boards-events'

let stagedCb: ((p: {
  runId: string
  chapter: number
  reason: 'stage-error'
  phase: string
  message?: string
  recoverable: boolean
  availableActions: Array<'resume' | 'retry' | 'purge'>
}) => void) | null = null
let resumeCb: ((p: {
  runId: string
  chapter: number
  seq?: number
  stage: string
  attempt: number
  degraded: boolean
}) => void) | null = null

beforeEach(() => {
  stagedCb = null
  resumeCb = null
  ;(window as unknown as { muses: unknown }).muses = {
    runs: { read: vi.fn() },
    events: {
      onPipelineStream: () => () => {},
      onPipelinePhase: () => () => {},
      onPipelineStreamDone: () => () => {},
      onPipelineEditOp: () => () => {},
      onPipelineDraftAttempt: () => () => {},
      onPipelineAuditReport: () => () => {},
      onRunStaged: (cb: typeof stagedCb) => { stagedCb = cb; return () => {} },
      onStageResumeStarted: (cb: typeof resumeCb) => { resumeCb = cb; return () => {} },
      onStageRetryStarted: () => () => {},
    },
  } as never
})

describe('useBoardsEvents resume/retry mirrors', () => {
  it('flips status back to running and clears staged after stage-resume-started', async () => {
    const { result } = renderHook(() => useBoardsEvents('rL', { live: true }))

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
