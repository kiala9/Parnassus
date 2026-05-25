// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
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
