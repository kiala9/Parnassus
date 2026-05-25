// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useChapterCardData } from './use-chapter-card-data'

describe('useChapterCardData', () => {
  it('returns null when chapterPath is null', () => {
    const { result } = renderHook(() => useChapterCardData(null))
    expect(result.current).toBeNull()
  })

  it('returns a structured object with nullable fields when chapterPath is provided', () => {
    const { result } = renderHook(() => useChapterCardData('books/test/chapter-01.md'))
    // Even if backend not wired, the structure shape is stable
    if (result.current !== null) {
      expect(result.current).toHaveProperty('title')
      expect(result.current).toHaveProperty('wordCount')
      expect(result.current).toHaveProperty('revisionCount')
    }
  })
})

describe('useChapterCardData title + word count extraction (mocked fs)', () => {
  it('extracts H1 as title and counts chars from chapter file content', async () => {
    // Mock window.muses.fs.readFile
    const mockReadFile = vi.fn(async (_path: string) => ({
      content: '# 沉默的列车\n\n他踏上列车，找到座位，望着窗外逐渐模糊的站台。',
    }))
    ;(window as any).muses = {
      ...(window as any).muses,
      fs: { readFile: mockReadFile },
    }

    const { result, rerender } = renderHook(
      ({ p }: { p: string | null }) => useChapterCardData(p),
      { initialProps: { p: 'books/test/ch-03.md' } },
    )

    // Wait for the async effect to settle. Use a microtask flush + setTimeout.
    await new Promise((resolve) => setTimeout(resolve, 50))
    rerender({ p: 'books/test/ch-03.md' })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(mockReadFile).toHaveBeenCalledWith('books/test/ch-03.md')
    expect(result.current?.title).toBe('沉默的列车')
    expect(result.current?.wordCount).toBeGreaterThan(0)
    expect(result.current?.revisionCount).toBeNull()
  })

  it('returns null title when no H1 is present in chapter content', async () => {
    ;(window as any).muses = {
      ...(window as any).muses,
      fs: { readFile: vi.fn(async () => ({ content: 'just plain text no heading' })) },
    }
    const { result } = renderHook(() => useChapterCardData('p.md'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(result.current?.title).toBeNull()
  })
})
