// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePipelineSurfaces } from './use-pipeline-surfaces'

// Chapter Console is the only global pipeline surface auto-opened by run
// state. BookBible runs must not open a drawer or toggle consoleOpen.
describe('usePipelineSurfaces', () => {
  const setup = (chapter = false) =>
    renderHook(({ chapter: c }) => usePipelineSurfaces(c), {
      initialProps: { chapter },
    })

  it('a chapter run opens the console', () => {
    const { result, rerender } = setup()
    rerender({ chapter: true })
    expect(result.current.consoleOpen).toBe(true)
  })

  it('does not expose BookBible drawer state', () => {
    const { result } = setup(true)
    expect(result.current).not.toHaveProperty('bookBibleDrawerOpen')
    expect(result.current).not.toHaveProperty('setBookBibleDrawerOpen')
  })

  it('chapter run ending does not force-close a manually opened console', () => {
    const { result, rerender } = setup(true)
    expect(result.current.consoleOpen).toBe(true)
    act(() => result.current.setConsoleOpen(true))
    rerender({ chapter: false })
    // Auto-open is one-way; user/manual close remains the close path.
    expect(result.current.consoleOpen).toBe(true)
  })

  it('manual toggle still works when no chapter run', () => {
    const { result } = setup(false)
    expect(result.current.consoleOpen).toBe(false)
    act(() => result.current.setConsoleOpen(true))
    expect(result.current.consoleOpen).toBe(true)
    act(() => result.current.setConsoleOpen(false))
    expect(result.current.consoleOpen).toBe(false)
  })
})
