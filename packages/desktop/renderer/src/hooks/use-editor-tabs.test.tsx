// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useEditorTabs } from './use-editor-tabs'
import type { UiState } from '../../../shared/session'

type MusesMock = {
  uiState: {
    read: ReturnType<typeof vi.fn>
    write: ReturnType<typeof vi.fn>
  }
}

let mockState: UiState
let writeCalls: UiState[]

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mockState = { openTabs: [], activeTabId: null }
  writeCalls = []
  const mock: MusesMock = {
    uiState: {
      read: vi.fn(async () => mockState),
      write: vi.fn(async (_scope, state: UiState) => {
        mockState = state
        writeCalls.push(state)
      }),
    },
  }
  ;(window as unknown as { muses: MusesMock }).muses = mock
})

afterEach(() => {
  vi.useRealTimers()
  delete (window as unknown as { muses?: MusesMock }).muses
})

describe('useEditorTabs', () => {
  it('loads initial state from ui-state IPC', async () => {
    mockState = {
      openTabs: [],
      activeTabId: null,
      editorTabs: { openFiles: [{ id: 't1', relPath: 'a.md' }], activeFileId: 't1' },
    }
    const { result } = renderHook(() =>
      useEditorTabs({ kind: 'book', bookId: 'bk1' }),
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(1))
    expect(result.current.activeTabId).toBe('t1')
  })

  it('openFile pushes new tab + sets active', async () => {
    const { result } = renderHook(() =>
      useEditorTabs({ kind: 'book', bookId: 'bk1' }),
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    expect(result.current.tabs).toHaveLength(1)
    expect(result.current.tabs[0]!.relPath).toBe('a.md')
    expect(result.current.activeTabId).toBe(result.current.tabs[0]!.id)
  })

  it('openFile on existing relPath reuses tab', async () => {
    const { result } = renderHook(() =>
      useEditorTabs({ kind: 'book', bookId: 'bk1' }),
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    const firstId = result.current.tabs[0]!.id
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    expect(result.current.tabs).toHaveLength(1)
    expect(result.current.activeTabId).toBe(firstId)
  })

  it('closeTab removes; falls back to rightmost remaining when active', async () => {
    const { result } = renderHook(() =>
      useEditorTabs({ kind: 'book', bookId: 'bk1' }),
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    act(() => result.current.openFile({ relPath: 'b.md', title: 'b.md' }))
    const [t1, t2] = result.current.tabs
    expect(result.current.activeTabId).toBe(t2!.id)
    act(() => result.current.closeTab(t2!.id))
    expect(result.current.tabs).toHaveLength(1)
    expect(result.current.activeTabId).toBe(t1!.id)
  })

  it('debounces persistence (200ms)', async () => {
    const { result } = renderHook(() =>
      useEditorTabs({ kind: 'book', bookId: 'bk1' }),
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    act(() => result.current.openFile({ relPath: 'b.md', title: 'b.md' }))
    act(() => result.current.openFile({ relPath: 'c.md', title: 'c.md' }))
    // Within debounce window: no write yet
    expect(writeCalls).toHaveLength(0)
    act(() => { vi.advanceTimersByTime(200) })
    await waitFor(() => expect(writeCalls.length).toBeGreaterThan(0))
    // Coalesced to a single write
    expect(writeCalls).toHaveLength(1)
    expect(writeCalls[0]!.editorTabs?.openFiles).toHaveLength(3)
  })

  it('bookId change reloads from new scope', async () => {
    const { result, rerender } = renderHook(
      ({ bookId }: { bookId: string }) =>
        useEditorTabs({ kind: 'book', bookId }),
      { initialProps: { bookId: 'bk1' } },
    )
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
    act(() => result.current.openFile({ relPath: 'a.md', title: 'a.md' }))
    // Swap to a "different book" — mock returns empty state
    mockState = { openTabs: [], activeTabId: null }
    rerender({ bookId: 'bk2' })
    await waitFor(() => expect(result.current.tabs).toHaveLength(0))
  })
})
