import { describe, it, expect } from 'vitest'
import { continuitySurfaceSig } from './continuity-surface-sig'

describe('continuitySurfaceSig', () => {
  it('keys a review surface by reviewId', () => {
    expect(continuitySurfaceSig({ reviewId: 'rv-1', issues: [] })).toBe('review:rv-1')
    expect(continuitySurfaceSig({ reviewId: 'rv-2', issues: [] })).toBe('review:rv-2')
  })

  it('keys a failure surface by failureClass + chapter range + reason hash', () => {
    expect(
      continuitySurfaceSig({ failureClass: 'timeout', chapterRange: { from: 3, to: 5 } }),
    ).toMatch(/^fail:timeout:3-5:/)
  })

  it('distinguishes failures with the same class+range but different reasons', () => {
    const a = continuitySurfaceSig({
      failureClass: 'timeout',
      reason: 'slow',
      chapterRange: { from: 3, to: 5 },
    })
    const b = continuitySurfaceSig({
      failureClass: 'timeout',
      reason: 'timed out again',
      chapterRange: { from: 3, to: 5 },
    })
    expect(a).not.toBe(b)
    expect(a).toMatch(/^fail:timeout:3-5:/)
    expect(b).toMatch(/^fail:timeout:3-5:/)
  })

  it('is stable for the same failure reason', () => {
    const pending = {
      failureClass: 'timeout',
      reason: 'slow',
      chapterRange: { from: 3, to: 5 },
    }
    expect(continuitySurfaceSig(pending)).toBe(continuitySurfaceSig(pending))
  })

  it('falls back to the issue-id list when a review has no reviewId', () => {
    expect(continuitySurfaceSig({ issues: [{ id: 'a' }, { id: 'b' }] })).toBe('issues:a,b')
  })

  it('is stable for null/undefined', () => {
    expect(continuitySurfaceSig(null)).toBe('none')
    expect(continuitySurfaceSig(undefined)).toBe('none')
  })
})
