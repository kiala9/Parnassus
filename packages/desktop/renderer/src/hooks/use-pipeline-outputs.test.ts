// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { usePipelineOutputs } from './use-pipeline-outputs'

describe('usePipelineOutputs', () => {
  it('returns an empty array when chapterPath is null', () => {
    const { result } = renderHook(() => usePipelineOutputs(null))
    expect(result.current).toEqual([])
  })

  it('returns an array (possibly empty) when chapterPath is provided', () => {
    const { result } = renderHook(() => usePipelineOutputs('books/test/ch-01'))
    expect(Array.isArray(result.current)).toBe(true)
  })
})
