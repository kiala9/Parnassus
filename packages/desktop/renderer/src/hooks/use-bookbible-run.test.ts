// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBookBibleRun } from './use-bookbible-run'

interface Handlers {
  status?: (() => void) | undefined
  phase?: ((p: any) => void) | undefined
  ended?: ((p: any) => void) | undefined
  created?: ((p: any) => void) | undefined
  audited?: ((p: any) => void) | undefined
  error?: ((p: any) => void) | undefined
}

function installMocks(statusSequence: any[]): { handlers: Handlers; statusMock: ReturnType<typeof vi.fn> } {
  let idx = 0
  const handlers: Handlers = {}
  const statusMock = vi.fn(() => Promise.resolve(statusSequence[Math.min(idx++, statusSequence.length - 1)]))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    pipeline: { status: statusMock },
    events: {
      onPipelinePhase: (cb: any) => { handlers.phase = cb; return () => { handlers.phase = undefined } },
      onRunEnded: (cb: any) => { handlers.ended = cb; return () => { handlers.ended = undefined } },
      onBookBibleDraftCreated: (cb: any) => { handlers.created = cb; return () => { handlers.created = undefined } },
      onBookBibleDraftAudited: (cb: any) => { handlers.audited = cb; return () => { handlers.audited = undefined } },
      onRunError: (cb: any) => { handlers.error = cb; return () => { handlers.error = undefined } },
    },
  } as any
  return { handlers, statusMock }
}

describe('useBookBibleRun', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('returns null when no active run', async () => {
    installMocks([{ bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true }])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).toBeNull())
  })

  it('returns running state when status reports a bookbible kind', async () => {
    installMocks([{ bookId: 'bk1', phase: 'bookbible:drafting', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-bootstrap' }])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).not.toBeNull())
    expect(result.current?.kind).toBe('bookbible-bootstrap')
    expect(result.current?.status).toBe('running')
    expect(result.current?.bookId).toBe('bk1')
  })

  it('F3 — transitions stage from architect to reviewer on event:bookbible-draft-created', async () => {
    const { handlers } = installMocks([{ bookId: 'bk1', phase: 'bookbible:drafting', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-bootstrap' }])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current?.stage).toBe('architect'))

    act(() => { handlers.created?.({ bookId: 'bk1', index: 1 }) })
    await waitFor(() => expect(result.current?.stage).toBe('reviewer'))
  })

  it('F4 — returns null after event:run-ended', async () => {
    const { handlers } = installMocks([
      { bookId: 'bk1', phase: 'bookbible:drafting', chapter: null, chapterTag: null, hasPipeline: true, kind: 'bookbible-bootstrap' },
      { bookId: 'bk1', phase: 'idle', chapter: null, chapterTag: null, hasPipeline: true },
    ])
    const { result } = renderHook(() => useBookBibleRun())
    await waitFor(() => expect(result.current).not.toBeNull())

    act(() => { handlers.ended?.({ runId: 'r1', kind: 'bookbible-bootstrap', terminated: 'completed' }) })
    await waitFor(() => expect(result.current).toBeNull())
  })
})
