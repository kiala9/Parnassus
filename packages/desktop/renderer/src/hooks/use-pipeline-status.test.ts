// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { usePipelineStatus, pipelineStatusLabel } from './use-pipeline-status'
import type { PipelineStatus } from '../../../shared/ipc-contract'

interface EventHandlers {
  phase?: ((p: { runId: string; phase: string; chapter: number | null }) => void) | undefined
  completed?: ((p: any) => void) | undefined
  ended?: ((p: { runId: string; kind: string; terminated: string }) => void) | undefined
  purged?: ((p: { runId: string; chapter: number; purgedRefs: number }) => void) | undefined
}

function installMocks(statusSequence: PipelineStatus[]): { handlers: EventHandlers; statusMock: ReturnType<typeof vi.fn> } {
  let idx = 0
  const handlers: EventHandlers = {}
  const statusMock = vi.fn(() => Promise.resolve(statusSequence[Math.min(idx++, statusSequence.length - 1)]))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    pipeline: { status: statusMock },
    events: {
      onPipelinePhase: (cb: any) => { handlers.phase = cb; return () => { handlers.phase = undefined } },
      onRunCompleted: (cb: any) => { handlers.completed = cb; return () => { handlers.completed = undefined } },
      onRunEnded: (cb: any) => { handlers.ended = cb; return () => { handlers.ended = undefined } },
      onRunPurged: (cb: any) => { handlers.purged = cb; return () => { handlers.purged = undefined } },
    },
  } as any
  return { handlers, statusMock }
}

describe('usePipelineStatus', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('initial mount fetches status', async () => {
    const { statusMock } = installMocks([
      { bookId: 'bk1', phase: 'planning', chapter: 1, chapterTag: null, hasPipeline: true, kind: 'chapter' },
    ])
    const { result } = renderHook(() => usePipelineStatus())
    await waitFor(() => expect(result.current.phase).toBe('planning'))
    expect(statusMock).toHaveBeenCalled()
  })

  it('refreshes when event:run-ended fires (Bug 2 fix)', async () => {
    const { handlers, statusMock } = installMocks([
      { bookId: 'bk1', phase: 'reconciling', chapter: 1, chapterTag: null, hasPipeline: true, kind: 'chapter' },
      { bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true },
    ])
    const { result } = renderHook(() => usePipelineStatus())
    await waitFor(() => expect(result.current.phase).toBe('reconciling'))

    // Simulate run error → main broadcasts event:run-ended
    act(() => {
      handlers.ended?.({ runId: 'r1', kind: 'chapter', terminated: 'errored' })
    })

    await waitFor(() => expect(result.current.phase).toBe('idle'))
    expect(statusMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes when event:run-purged fires after staged cleanup', async () => {
    const { handlers, statusMock } = installMocks([
      { bookId: 'bk1', phase: 'planning', chapter: 10, chapterTag: null, hasPipeline: true, kind: 'chapter' },
      { bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true },
    ])
    const { result } = renderHook(() => usePipelineStatus())
    await waitFor(() => expect(result.current.phase).toBe('planning'))
    expect(handlers.purged).toBeDefined()

    act(() => {
      handlers.purged?.({ runId: 'r1', chapter: 10, purgedRefs: 1 })
    })

    await waitFor(() => expect(result.current.phase).toBe('idle'))
    expect(statusMock).toHaveBeenCalledTimes(2)
  })
})

describe('pipelineStatusLabel', () => {
  it('returns 起草设定稿 for bookbible-bootstrap kind', () => {
    expect(pipelineStatusLabel({
      bookId: 'bk1', phase: 'bookbible:drafting', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-bootstrap',
    })).toBe('起草设定稿')
  })
  it('returns 重起草设定稿 for bookbible-retry kind', () => {
    expect(pipelineStatusLabel({
      bookId: 'bk1', phase: 'bookbible:redrafting', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-retry',
    })).toBe('重起草设定稿')
  })
  it('returns 重审设定稿 for bookbible-reaudit kind', () => {
    expect(pipelineStatusLabel({
      bookId: 'bk1', phase: 'bookbible:reviewing', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-reaudit',
    })).toBe('重审设定稿')
  })
  it('returns 就绪 when phase=idle', () => {
    expect(pipelineStatusLabel({
      bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true,
    })).toBe('就绪')
  })
  it('returns CH·NN · phase for chapter kind', () => {
    expect(pipelineStatusLabel({
      bookId: 'bk1', phase: 'writing', chapter: 3, chapterTag: null, hasPipeline: true, kind: 'chapter',
    })).toBe('CH·03 · writing')
  })
})
