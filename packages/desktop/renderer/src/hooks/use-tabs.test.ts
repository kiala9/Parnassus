// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useTabs } from './use-tabs'
import type { SessionRef, ScopeRef, UiState } from '../../../shared/session'

const scratchRef = (id: string, updatedAt: string): SessionRef => ({
  id,
  title: `scratch-${id}`,
  scope: 'scratch',
  bookId: null,
  updatedAt,
  messageCount: 0,
})

const bookRef = (bookId: string, id: string, updatedAt: string): SessionRef => ({
  id,
  title: `book-${id}`,
  scope: 'book',
  bookId,
  updatedAt,
  messageCount: 0,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

interface MockState {
  uiStateByScope: Map<string, UiState>
  writeCalls: Array<{ scope: ScopeRef; state: UiState }>
  scratchRefs: SessionRef[]
  bookRefsByBook: Map<string, SessionRef[]>
  eventHandlers: {
    created?: ((p: { ref: SessionRef }) => void) | undefined
    updated?: ((p: { id: string; ref: SessionRef }) => void) | undefined
    deleted?: ((p: { id: string; scope: 'scratch' | 'book'; bookId: string | null }) => void) | undefined
  }
}

interface MockOptions extends Partial<MockState> {
  listScratch?: () => Promise<SessionRef[]>
  listByBook?: (bookId: string) => Promise<SessionRef[]>
  uiStateRead?: (scope: ScopeRef) => Promise<UiState>
}

function scopeKey(s: ScopeRef): string {
  return s.kind === 'scratch' ? 'scratch' : `book:${s.bookId}`
}

function installMocks(initial: MockOptions = {}): MockState {
  const state: MockState = {
    uiStateByScope: initial.uiStateByScope ?? new Map(),
    writeCalls: [],
    scratchRefs: initial.scratchRefs ?? [],
    bookRefsByBook: initial.bookRefsByBook ?? new Map(),
    eventHandlers: {},
  }
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    session: {
      listScratch: vi.fn(() =>
        initial.listScratch ? initial.listScratch() : Promise.resolve(state.scratchRefs),
      ),
      listByBook: vi.fn((bookId: string) =>
        initial.listByBook
          ? initial.listByBook(bookId)
          : Promise.resolve(state.bookRefsByBook.get(bookId) ?? []),
      ),
      createScratch: vi.fn(() =>
        Promise.resolve(scratchRef(`new-${state.scratchRefs.length}`, '2026-05-24T12:00:00Z')),
      ),
    },
    uiState: {
      read: vi.fn((scope: ScopeRef) =>
        initial.uiStateRead
          ? initial.uiStateRead(scope)
          : Promise.resolve(
              state.uiStateByScope.get(scopeKey(scope)) ?? { openTabs: [], activeTabId: null },
            ),
      ),
      write: vi.fn((scope: ScopeRef, ui: UiState) => {
        state.writeCalls.push({ scope, state: ui })
        state.uiStateByScope.set(scopeKey(scope), ui)
        return Promise.resolve()
      }),
    },
    events: {
      onSessionCreated: (cb: (p: { ref: SessionRef }) => void) => {
        state.eventHandlers.created = cb
        return () => { state.eventHandlers.created = undefined }
      },
      onSessionUpdated: (cb: (p: { id: string; ref: SessionRef }) => void) => {
        state.eventHandlers.updated = cb
        return () => { state.eventHandlers.updated = undefined }
      },
      onSessionDeleted: (cb: (p: { id: string; scope: 'scratch' | 'book'; bookId: string | null }) => void) => {
        state.eventHandlers.deleted = cb
        return () => { state.eventHandlers.deleted = undefined }
      },
    },
  }
  return state
}

describe('useTabs', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('empty ui-state → tabs=[] activeTabId=null', async () => {
    installMocks()
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))
    await waitFor(() => expect(result.current.tabs).toEqual([]))
    expect(result.current.activeTabId).toBeNull()
  })

  it('cold-start restore waits for refs and prunes stale persisted ids before exposing active id', async () => {
    const scratchList = deferred<SessionRef[]>()
    const mocks = installMocks({
      uiStateByScope: new Map([
        ['scratch', { openTabs: ['missing', 'a'], activeTabId: 'missing' }],
      ]),
      listScratch: () => scratchList.promise,
    })
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))

    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.activeTabId).toBeNull()
    expect(result.current.tabs).toEqual([])

    await act(async () => {
      scratchList.resolve([scratchRef('a', '2026-05-24T10:00:00Z')])
      await scratchList.promise
    })

    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(['a']))
    expect(result.current.activeTabId).toBe('a')

    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    expect(mocks.writeCalls).toHaveLength(1)
    expect(mocks.writeCalls[0]!.state).toEqual({ openTabs: ['a'], activeTabId: 'a' })
  })

  it('openSession adds to openTabs + setActive + debounced ui-state:write', async () => {
    const mocks = installMocks({
      scratchRefs: [scratchRef('a', '2026-05-24T10:00:00Z')],
    })
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))
    await waitFor(() => expect(result.current.tabs).toEqual([]))

    act(() => result.current.openSession('a'))
    expect(result.current.activeTabId).toBe('a')
    expect(result.current.tabs.map((t) => t.id)).toEqual(['a'])
    expect(mocks.writeCalls).toHaveLength(0)  // not flushed yet

    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    expect(mocks.writeCalls).toHaveLength(1)
    expect(mocks.writeCalls[0]!.state).toEqual({ openTabs: ['a'], activeTabId: 'a' })
  })

  it('openSession keeps a new id active until refs catch up', async () => {
    const mocks = installMocks()
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))
    await waitFor(() => expect(result.current.activeTabId).toBeNull())

    act(() => result.current.openSession('new-id'))
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.activeTabId).toBe('new-id')
    expect(result.current.tabs).toEqual([])

    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    expect(mocks.writeCalls).toHaveLength(1)
    expect(mocks.writeCalls[0]!.state).toEqual({ openTabs: ['new-id'], activeTabId: 'new-id' })

    act(() => {
      mocks.eventHandlers.created?.({
        ref: scratchRef('new-id', '2026-05-24T12:00:00Z'),
      })
    })
    expect(result.current.tabs.map((t) => t.id)).toEqual(['new-id'])
  })

  it('closeTab last → activeTabId falls to right neighbor / null when empty', async () => {
    installMocks({
      uiStateByScope: new Map([
        ['scratch', { openTabs: ['a', 'b', 'c'], activeTabId: 'b' }],
      ]),
      scratchRefs: [
        scratchRef('a', '2026-05-24T10:00:00Z'),
        scratchRef('b', '2026-05-24T11:00:00Z'),
        scratchRef('c', '2026-05-24T12:00:00Z'),
      ],
    })
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))
    await waitFor(() => expect(result.current.tabs.length).toBe(3))

    act(() => result.current.closeTab('b'))
    expect(result.current.tabs.map((t) => t.id)).toEqual(['a', 'c'])
    expect(result.current.activeTabId).toBe('c')

    act(() => result.current.closeTab('a'))
    expect(result.current.activeTabId).toBe('c')

    act(() => result.current.closeTab('c'))
    expect(result.current.activeTabId).toBeNull()
  })

  it('scope change → flush old scope write + read new scope state', async () => {
    const mocks = installMocks({
      uiStateByScope: new Map([
        ['scratch', { openTabs: ['a'], activeTabId: 'a' }],
        ['book:bk1', { openTabs: ['x'], activeTabId: 'x' }],
      ]),
      scratchRefs: [scratchRef('a', '2026-05-24T10:00:00Z')],
      bookRefsByBook: new Map([
        ['bk1', [{
          id: 'x',
          title: 'book-x',
          scope: 'book',
          bookId: 'bk1',
          updatedAt: '2026-05-24T10:00:00Z',
          messageCount: 0,
        }]],
      ]),
    })
    const { result, rerender } = renderHook(
      ({ scope }: { scope: ScopeRef }) => useTabs(scope),
      { initialProps: { scope: { kind: 'scratch' } as ScopeRef } },
    )
    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(['a']))

    // schedule a write but don't flush
    act(() => result.current.openSession('a'))
    expect(mocks.writeCalls).toHaveLength(0)

    // scope change should flush scratch's pending write + load book ui-state
    rerender({ scope: { kind: 'book', bookId: 'bk1' } })
    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(['x']))

    // verify scratch flush happened
    expect(mocks.writeCalls.some((c) => c.scope.kind === 'scratch')).toBe(true)
  })

  it('scope change waits for current book refs before restoring and does not write an empty book state', async () => {
    const bookList = deferred<SessionRef[]>()
    const mocks = installMocks({
      uiStateByScope: new Map([
        ['scratch', { openTabs: ['a'], activeTabId: 'a' }],
        ['book:bk1', { openTabs: ['x'], activeTabId: 'x' }],
      ]),
      scratchRefs: [scratchRef('a', '2026-05-24T10:00:00Z')],
      listByBook: (bookId: string) =>
        bookId === 'bk1' ? bookList.promise : Promise.resolve([]),
    })
    const { result, rerender } = renderHook(
      ({ scope }: { scope: ScopeRef }) => useTabs(scope),
      { initialProps: { scope: { kind: 'scratch' } as ScopeRef } },
    )
    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(['a']))

    rerender({ scope: { kind: 'book', bookId: 'bk1' } })
    expect(result.current.activeTabId).toBeNull()

    await act(async () => {
      await Promise.resolve()
      vi.advanceTimersByTime(250)
    })
    expect(mocks.writeCalls.some((c) => c.scope.kind === 'book')).toBe(false)

    await act(async () => {
      bookList.resolve([bookRef('bk1', 'x', '2026-05-24T10:00:00Z')])
      await bookList.promise
    })

    await waitFor(() => expect(result.current.tabs.map((t) => t.id)).toEqual(['x']))
    expect(result.current.activeTabId).toBe('x')
    expect(mocks.writeCalls.some((c) => c.scope.kind === 'book')).toBe(false)
  })

  it('event:session-updated triggers tab title refresh', async () => {
    const mocks = installMocks({
      uiStateByScope: new Map([
        ['scratch', { openTabs: ['a'], activeTabId: 'a' }],
      ]),
      scratchRefs: [scratchRef('a', '2026-05-24T10:00:00Z')],
    })
    const { result } = renderHook(() => useTabs({ kind: 'scratch' }))
    await waitFor(() => expect(result.current.tabs[0]?.title).toBe('scratch-a'))

    act(() => {
      mocks.eventHandlers.updated?.({
        id: 'a',
        ref: { ...scratchRef('a', '2026-05-24T11:00:00Z'), title: 'renamed' },
      })
    })
    expect(result.current.tabs[0]?.title).toBe('renamed')
  })
})
