// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useScratchpad } from './useScratchpad.js'

const mockLoad = vi.fn()
const mockSave = vi.fn()
const mockOnChange = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mockLoad.mockResolvedValue({ schemaVersion: 1, notes: 'loaded notes', updatedAt: '' })
  mockSave.mockResolvedValue({ schemaVersion: 1, notes: 'loaded notes', updatedAt: '' })
  mockOnChange.mockReturnValue(() => {})

  Object.defineProperty(window, 'muses', {
    value: { scratchpad: { load: mockLoad, save: mockSave, onChange: mockOnChange } },
    writable: true,
    configurable: true,
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useScratchpad', () => {
  it('loads notes on mount', async () => {
    const { result } = renderHook(() => useScratchpad('book1'))
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(mockLoad).toHaveBeenCalledWith('book1')
    expect(result.current.notes).toBe('loaded notes')
  })

  it('debounces save by 300ms', async () => {
    const { result } = renderHook(() => useScratchpad('book1'))
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    act(() => {
      result.current.setNotes('edit 1')
    })
    act(() => {
      result.current.setNotes('edit 2')
    })
    expect(mockSave).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(mockSave).toHaveBeenCalledWith('book1', 'edit 2')
  })

  it('flushes pending save on unmount', async () => {
    const { result, unmount } = renderHook(() => useScratchpad('book1'))
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    act(() => {
      result.current.setNotes('unsaved')
    })
    unmount()
    expect(mockSave).toHaveBeenCalledWith('book1', 'unsaved')
  })

  it('flushes pending save to old book on book switch (no cross-book leak)', async () => {
    const { result, rerender } = renderHook(
      ({ bookId }) => useScratchpad(bookId),
      { initialProps: { bookId: 'bookA' as string | null } },
    )
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    act(() => {
      result.current.setNotes('notes for A')
    })
    await act(async () => {
      rerender({ bookId: 'bookB' })
    })
    expect(mockSave).toHaveBeenCalledWith('bookA', 'notes for A')
  })

  it('stale load from old book does not overwrite current notes', async () => {
    let resolveBookA: ((doc: any) => void) | null = null
    mockLoad.mockImplementation((bookId: string) => {
      if (bookId === 'bookA') {
        return new Promise((resolve) => {
          resolveBookA = resolve
        })
      }
      return Promise.resolve({ schemaVersion: 1, notes: 'B notes', updatedAt: '' })
    })

    const { result, rerender } = renderHook(
      ({ bookId }) => useScratchpad(bookId),
      { initialProps: { bookId: 'bookA' as string | null } },
    )

    await act(async () => {
      rerender({ bookId: 'bookB' })
    })
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(result.current.notes).toBe('B notes')

    await act(async () => {
      resolveBookA?.({ schemaVersion: 1, notes: 'stale A notes', updatedAt: '' })
    })
    expect(result.current.notes).toBe('B notes')
  })

  it('returns empty notes and loading=false when bookId is null', async () => {
    const { result } = renderHook(() => useScratchpad(null))
    expect(result.current.loading).toBe(false)
    expect(result.current.notes).toBe('')
  })

  it('filters onChange events by bookId', async () => {
    let changeCallback: ((bookId: string, doc: any) => void) | null = null
    mockOnChange.mockImplementation((cb: any) => {
      changeCallback = cb
      return () => {}
    })

    const { result } = renderHook(() => useScratchpad('book1'))
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    act(() => {
      changeCallback?.('book2', { notes: 'wrong book' })
    })
    expect(result.current.notes).toBe('loaded notes')

    act(() => {
      changeCallback?.('book1', { notes: 'right book' })
    })
    expect(result.current.notes).toBe('right book')
  })
})
