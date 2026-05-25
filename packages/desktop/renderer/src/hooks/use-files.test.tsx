// @vitest-environment jsdom

import { describe, expect, it, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { BookFileSnapshot } from '../../../shared/ipc-contract'
import { useBookFiles } from './use-files'

const useBookMock = vi.hoisted(() => ({
  result: { current: null as null | { bookId: string } },
}))

vi.mock('./use-book', () => ({
  useBook: () => ({ current: useBookMock.result.current }),
}))

const fileEventCallbacks: Array<(payload: { bookId: string; paths: string[] }) => void> = []

const musesMock = {
  fs: {
    scanBook: vi.fn(async (bookId: string): Promise<BookFileSnapshot> => ({
      bookId,
      chapters: [],
      truthFiles: [],
      settings: [],
      scannedAt: new Date().toISOString(),
    })),
  },
  events: {
    onBookFilesChanged: (cb: (payload: { bookId: string; paths: string[] }) => void) => {
      fileEventCallbacks.push(cb)
      return () => {
        const i = fileEventCallbacks.indexOf(cb)
        if (i >= 0) fileEventCallbacks.splice(i, 1)
      }
    },
  },
}

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as unknown as { muses?: typeof musesMock }).muses = musesMock
  useBookMock.result.current = null
  fileEventCallbacks.length = 0
  musesMock.fs.scanBook.mockClear()
})

describe('useBookFiles', () => {
  it('returns null snapshot when no book is open', async () => {
    const { result } = renderHook(() => useBookFiles())
    expect(result.current.snapshot).toBeNull()
    expect(result.current.loading).toBe(false)
    expect(musesMock.fs.scanBook).not.toHaveBeenCalled()
  })

  it('scans the book on mount when a book is current', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    const { result } = renderHook(() => useBookFiles())
    await waitFor(() => expect(result.current.snapshot).not.toBeNull())
    expect(musesMock.fs.scanBook).toHaveBeenCalledWith('book-1')
    expect(result.current.snapshot!.bookId).toBe('book-1')
  })

  it('rescans when event:book-files-changed fires for the current book', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    const { result } = renderHook(() => useBookFiles())
    await waitFor(() => expect(result.current.snapshot).not.toBeNull())
    musesMock.fs.scanBook.mockClear()
    await act(async () => {
      for (const cb of fileEventCallbacks) cb({ bookId: 'book-1', paths: ['x'] })
    })
    await waitFor(() => expect(musesMock.fs.scanBook).toHaveBeenCalledTimes(1))
  })

  it('ignores event:book-files-changed for a different book', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    const { result } = renderHook(() => useBookFiles())
    await waitFor(() => expect(result.current.snapshot).not.toBeNull())
    musesMock.fs.scanBook.mockClear()
    await act(async () => {
      for (const cb of fileEventCallbacks) cb({ bookId: 'other-book', paths: ['x'] })
    })
    expect(musesMock.fs.scanBook).not.toHaveBeenCalled()
  })
})
