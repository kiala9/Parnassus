// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useBookBibleDrafts } from './use-bookbible-drafts'

interface Handlers {
  created?: ((p: { bookId: string; index: number }) => void) | undefined
  audited?: ((p: { bookId: string; index: number; passed: boolean; totalScore: number }) => void) | undefined
  finalSet?: ((p: { bookId: string; index: number }) => void) | undefined
  deleted?: ((p: { bookId: string; index: number }) => void) | undefined
}

function installMocks(initial: {
  drafts: Array<{ index: number; status: string; createdAt: string }>
  finalIndex: number | null
  nextIndex: number
}): { handlers: Handlers; listMock: ReturnType<typeof vi.fn>; readMock: ReturnType<typeof vi.fn> } {
  const handlers: Handlers = {}
  const listMock = vi.fn(() => Promise.resolve(initial))
  const readMock = vi.fn((bookId: string, draftIndex: number) =>
    Promise.resolve({
      index: draftIndex,
      architectOutput: { storyFrame: 'f', volumeMap: 'm', roles: 'r', bookRules: 'br', pendingHooks: 'h' },
      auditReport: null,
      status: 'pending',
      createdAt: '2026-05-25T00:00:00.000Z',
    }),
  )
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    pipeline: {
      listBookBibleDrafts: listMock,
      readBookBibleDraft: readMock,
    },
    events: {
      onBookBibleDraftCreated: (cb: ((p: { bookId: string; index: number }) => void) | undefined) => {
        handlers.created = cb
        return () => { handlers.created = undefined }
      },
      onBookBibleDraftAudited: (cb: ((p: { bookId: string; index: number; passed: boolean; totalScore: number }) => void) | undefined) => {
        handlers.audited = cb
        return () => { handlers.audited = undefined }
      },
      onBookBibleFinalSet: (cb: ((p: { bookId: string; index: number }) => void) | undefined) => {
        handlers.finalSet = cb
        return () => { handlers.finalSet = undefined }
      },
      onBookBibleDraftDeleted: (cb: ((p: { bookId: string; index: number }) => void) | undefined) => {
        handlers.deleted = cb
        return () => { handlers.deleted = undefined }
      },
      onBookBibleMarkerUpdated: () => () => {},
    },
  } as any
  return { handlers, listMock, readMock }
}

describe('useBookBibleDrafts', () => {
  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('initial mount loads index for bookId', async () => {
    const { listMock } = installMocks({
      drafts: [
        { index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' },
        { index: 2, status: 'final', createdAt: '2026-05-25T00:10:00Z' },
      ],
      finalIndex: 2,
      nextIndex: 3,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(listMock).toHaveBeenCalledWith('bk1')
    expect(result.current.drafts).toHaveLength(2)
    expect(result.current.finalIndex).toBe(2)
  })

  it('bookId === null → empty + no IPC', async () => {
    const { listMock } = installMocks({ drafts: [], finalIndex: null, nextIndex: 1 })
    const { result } = renderHook(() => useBookBibleDrafts(null))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.drafts).toEqual([])
    expect(listMock).not.toHaveBeenCalled()
  })

  it('event:bookbible-draft-created (matching bookId) triggers refresh', async () => {
    const { handlers, listMock } = installMocks({
      drafts: [{ index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' }],
      finalIndex: null,
      nextIndex: 2,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.drafts).toHaveLength(1))
    listMock.mockResolvedValueOnce({
      drafts: [
        { index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' },
        { index: 2, status: 'pending', createdAt: '2026-05-25T01:00:00Z' },
      ],
      finalIndex: null,
      nextIndex: 3,
    })
    act(() => {
      handlers.created?.({ bookId: 'bk1', index: 2 })
    })
    await waitFor(() => expect(result.current.drafts).toHaveLength(2))
  })

  it('event for other bookId is ignored', async () => {
    const { handlers, listMock } = installMocks({
      drafts: [{ index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' }],
      finalIndex: null,
      nextIndex: 2,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.drafts).toHaveLength(1))
    const callCountBefore = listMock.mock.calls.length
    act(() => {
      handlers.created?.({ bookId: 'bk2', index: 99 })
    })
    expect(listMock.mock.calls.length).toBe(callCountBefore)
  })

  it('openDraft caches per-index reads', async () => {
    const { readMock } = installMocks({
      drafts: [{ index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' }],
      finalIndex: null,
      nextIndex: 2,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.openDraft(1)
      await result.current.openDraft(1)  // cached
    })
    expect(readMock).toHaveBeenCalledTimes(1)
  })

  it('openDraft({ force: true }) bypasses cache and re-reads', async () => {
    const { readMock } = installMocks({
      drafts: [{ index: 1, status: 'generating', createdAt: '2026-05-25T00:00:00Z' }],
      finalIndex: null,
      nextIndex: 2,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.openDraft(1)
      await result.current.openDraft(1, { force: true })
    })
    expect(readMock).toHaveBeenCalledTimes(2)
  })

  it('F6 — refreshes and clears cache when event:bookbible-draft-deleted fires', async () => {
    const { handlers, listMock } = installMocks({
      drafts: [
        { index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' },
        { index: 2, status: 'pending', createdAt: '2026-05-25T00:10:00Z' },
      ],
      finalIndex: null,
      nextIndex: 3,
    })
    const { result } = renderHook(() => useBookBibleDrafts('bk1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.drafts).toHaveLength(2)

    await act(async () => {
      await result.current.openDraft(2)
    })
    expect(result.current.draftCache.has(2)).toBe(true)

    // Update the list mock to return the post-delete state
    listMock.mockResolvedValue({
      drafts: [{ index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z' }],
      finalIndex: null,
      nextIndex: 2,
    })

    act(() => {
      handlers.deleted?.({ bookId: 'bk1', index: 2 })
    })
    await waitFor(() => expect(result.current.drafts).toHaveLength(1))
    expect(result.current.draftCache.has(2)).toBe(false)
  })
})
