// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePipelineSurfaces } from './use-pipeline-surfaces'

// Ship 3 §3b/§3d — the auto-open split (chapter run → console, BookBible run →
// drawer) must keep EXACTLY ONE surface open, never both (double-open) and never
// zero while a run is in flight (the two-way mutex double-close race momo flagged).
// Rule: chapter wins — the console is the primary chapter-run surface; the drawer
// only opens when no chapter run owns it; opening the console (any path) closes it.
describe('usePipelineSurfaces', () => {
  const setup = (c = false, b = false) =>
    renderHook(({ chapter, bookbible }) => usePipelineSurfaces(chapter, bookbible), {
      initialProps: { chapter: c, bookbible: b },
    })

  it('a chapter run opens the console, not the drawer', () => {
    const { result, rerender } = setup()
    rerender({ chapter: true, bookbible: false })
    expect(result.current.consoleOpen).toBe(true)
    expect(result.current.bookBibleDrawerOpen).toBe(false)
  })

  it('a BookBible run opens the drawer when no chapter run', () => {
    const { result, rerender } = setup()
    rerender({ chapter: false, bookbible: true })
    expect(result.current.bookBibleDrawerOpen).toBe(true)
    expect(result.current.consoleOpen).toBe(false)
  })

  it('both runs in flight → exactly one surface open (chapter wins), never both, never zero', () => {
    const { result, rerender } = setup()
    rerender({ chapter: true, bookbible: true })
    expect(result.current.consoleOpen).toBe(true)
    expect(result.current.bookBibleDrawerOpen).toBe(false)
  })

  it('opening the console closes an open BookBible drawer (single-owner mutex)', () => {
    const { result } = setup(false, true)
    expect(result.current.bookBibleDrawerOpen).toBe(true)
    act(() => result.current.setConsoleOpen(true))
    expect(result.current.consoleOpen).toBe(true)
    expect(result.current.bookBibleDrawerOpen).toBe(false)
  })

  it('when the chapter run ends, a still-running BookBible run reveals its drawer', () => {
    const { result, rerender } = setup(true, true)
    // chapter owns the console
    expect(result.current.consoleOpen).toBe(true)
    expect(result.current.bookBibleDrawerOpen).toBe(false)
    // chapter run ends, bookbible still running, console dismissed by user
    act(() => result.current.setConsoleOpen(false))
    rerender({ chapter: false, bookbible: true })
    expect(result.current.bookBibleDrawerOpen).toBe(true)
  })
})
