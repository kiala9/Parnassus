// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { panUpdate } from './usePointerPan.js'

describe('panUpdate', () => {
  it('returns panning=false when dx is below threshold', () => {
    // startX=100, clientX=103 → dx=3, threshold=6 → not panning.
    const result = panUpdate(100, 500, 103, 6)
    expect(result.panning).toBe(false)
  })

  it('returns panning=true and scrollLeft = startScrollLeft - dx when dx exceeds threshold', () => {
    // startX=100, clientX=140 → dx=40, threshold=6 → panning, scrollLeft=500-40=460.
    const result = panUpdate(100, 500, 140, 6)
    expect(result.panning).toBe(true)
    expect(result.scrollLeft).toBe(460)
  })

  it('inverts scroll direction for negative dx (drag left → scroll right)', () => {
    // startX=100, clientX=60 → dx=-40, threshold=6 → scrollLeft=500-(-40)=540.
    const result = panUpdate(100, 500, 60, 6)
    expect(result.panning).toBe(true)
    expect(result.scrollLeft).toBe(540)
  })

  it('treats dx exactly equal to threshold as panning', () => {
    // startX=100, clientX=106 → dx=6 === threshold=6 → panning=true.
    const result = panUpdate(100, 500, 106, 6)
    expect(result.panning).toBe(true)
  })
})
