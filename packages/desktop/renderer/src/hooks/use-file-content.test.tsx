// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useFileContent } from './use-files'

type FsMock = {
  readFile: ReturnType<typeof vi.fn>
}
type EventsMock = {
  onBookFilesChanged: ReturnType<typeof vi.fn>
}

let fileCalls: Array<{ bookId: string; relPath: string }>
let eventSubscribers: Array<(p: { bookId: string; paths: string[] }) => void>

beforeEach(() => {
  fileCalls = []
  eventSubscribers = []
  const fs: FsMock = {
    readFile: vi.fn(async (bookId: string, relPath: string) => {
      fileCalls.push({ bookId, relPath })
      return { relPath, content: `# hello\nfrom ${relPath}`, truncated: false }
    }),
  }
  const events: EventsMock = {
    onBookFilesChanged: vi.fn((cb) => {
      eventSubscribers.push(cb)
      return () => {
        eventSubscribers = eventSubscribers.filter((s) => s !== cb)
      }
    }),
  }
  ;(window as unknown as { muses: { fs: FsMock; events: EventsMock } }).muses = {
    fs,
    events,
  }
})

afterEach(() => {
  delete (window as unknown as { muses?: unknown }).muses
})

describe('useFileContent', () => {
  it('fetches initial content', async () => {
    const { result } = renderHook(() =>
      useFileContent('bk1', '.swarm/chapters/0001/text.md'),
    )
    await waitFor(() => expect(result.current.content).toContain('hello'))
    expect(result.current.truncated).toBe(false)
    expect(result.current.error).toBeNull()
    expect(fileCalls).toHaveLength(1)
  })

  it('refetches on event:book-files-changed when paths include relPath', async () => {
    const { result } = renderHook(() =>
      useFileContent('bk1', '.swarm/chapters/0001/text.md'),
    )
    await waitFor(() => expect(fileCalls).toHaveLength(1))
    act(() => {
      for (const s of eventSubscribers) {
        s({ bookId: 'bk1', paths: ['.swarm/chapters/0001/text.md'] })
      }
    })
    await waitFor(() => expect(fileCalls).toHaveLength(2))
  })

  it('does NOT refetch when changed paths exclude relPath', async () => {
    renderHook(() =>
      useFileContent('bk1', '.swarm/chapters/0001/text.md'),
    )
    await waitFor(() => expect(fileCalls).toHaveLength(1))
    act(() => {
      for (const s of eventSubscribers) {
        s({ bookId: 'bk1', paths: ['.swarm/chapters/0002/text.md'] })
      }
    })
    // Give microtask a chance
    await new Promise((r) => setTimeout(r, 10))
    expect(fileCalls).toHaveLength(1)
  })

  it('refetches on empty paths (full rescan signal)', async () => {
    renderHook(() =>
      useFileContent('bk1', '.swarm/chapters/0001/text.md'),
    )
    await waitFor(() => expect(fileCalls).toHaveLength(1))
    act(() => {
      for (const s of eventSubscribers) {
        s({ bookId: 'bk1', paths: [] })
      }
    })
    await waitFor(() => expect(fileCalls).toHaveLength(2))
  })

  it('cancels in-flight on unmount / relPath change', async () => {
    const { result, rerender, unmount } = renderHook(
      ({ relPath }: { relPath: string }) => useFileContent('bk1', relPath),
      { initialProps: { relPath: 'a.md' } },
    )
    await waitFor(() => expect(result.current.content).toContain('hello'))
    rerender({ relPath: 'b.md' })
    await waitFor(() => expect(result.current.content).toContain('b.md'))
    unmount()
  })

  it('surfaces error from fs.readFile', async () => {
    ;(window as unknown as { muses: { fs: { readFile: ReturnType<typeof vi.fn> }; events: EventsMock } }).muses.fs.readFile = vi
      .fn(async () => {
        throw new Error('PathEscape')
      })
    const { result } = renderHook(() => useFileContent('bk1', 'evil/../escape'))
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.error?.message).toBe('PathEscape')
  })
})
