import { describe, it, expect } from 'vitest'
import { continuitySurfaceSig } from './continuity-surface-sig'

describe('continuitySurfaceSig', () => {
  it('keys a review surface by reviewId', () => {
    expect(continuitySurfaceSig({ reviewId: 'rv-1', issues: [] })).toBe('review:rv-1')
    expect(continuitySurfaceSig({ reviewId: 'rv-2', issues: [] })).toBe('review:rv-2')
  })

  it('keys a failure surface by failureClass + chapter range', () => {
    expect(
      continuitySurfaceSig({ failureClass: 'timeout', chapterRange: { from: 3, to: 5 } }),
    ).toBe('fail:timeout:3-5')
  })

  it('falls back to the issue-id list when a review has no reviewId', () => {
    expect(continuitySurfaceSig({ issues: [{ id: 'a' }, { id: 'b' }] })).toBe('issues:a,b')
  })

  it('is stable for null/undefined', () => {
    expect(continuitySurfaceSig(null)).toBe('none')
    expect(continuitySurfaceSig(undefined)).toBe('none')
  })
})
