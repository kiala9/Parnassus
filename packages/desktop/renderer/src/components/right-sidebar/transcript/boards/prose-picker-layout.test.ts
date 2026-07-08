import { describe, expect, it } from 'vitest'
import {
  bestAttemptId,
  edgeIndicator,
  trackLayout,
  type PickerAttempt,
} from './prose-picker-layout'

function pick(over: Partial<PickerAttempt> & { attemptId: string }): PickerAttempt {
  return {
    status: 'committed',
    score: undefined,
    passed: false,
    ...over,
  }
}

describe('bestAttemptId — 最优稿判定（通过稿里 overallScore 最大者）', () => {
  it('picks the highest-scoring passed draft', () => {
    const attempts = [
      pick({ attemptId: 'a1', passed: true, score: 72 }),
      pick({ attemptId: 'a2', passed: true, score: 96 }),
      pick({ attemptId: 'a3', passed: true, score: 88 }),
    ]
    expect(bestAttemptId(attempts)).toBe('a2')
  })

  it('ignores un-passed drafts even if they score higher', () => {
    const attempts = [
      pick({ attemptId: 'a1', passed: false, score: 99 }), // kicked, not eligible
      pick({ attemptId: 'a2', passed: true, score: 80 }),
    ]
    expect(bestAttemptId(attempts)).toBe('a2')
  })

  it('returns null when no draft has passed', () => {
    const attempts = [
      pick({ attemptId: 'a1', passed: false, score: 60 }),
      pick({ attemptId: 'a2', status: 'working' }),
    ]
    expect(bestAttemptId(attempts)).toBeNull()
  })

  it('ignores passed drafts without a score', () => {
    const attempts = [
      pick({ attemptId: 'a1', passed: true, score: undefined }),
      pick({ attemptId: 'a2', passed: true, score: 55 }),
    ]
    expect(bestAttemptId(attempts)).toBe('a2')
  })

  it('breaks ties toward the earliest draft (deterministic)', () => {
    const attempts = [
      pick({ attemptId: 'a1', passed: true, score: 90 }),
      pick({ attemptId: 'a2', passed: true, score: 90 }),
    ]
    expect(bestAttemptId(attempts)).toBe('a1')
  })

  it('returns null for an empty list', () => {
    expect(bestAttemptId([])).toBeNull()
  })
})

describe('trackLayout — 容量/窗口（全可视上限 10，分离态 9）', () => {
  it('shows every draft when within the normal cap of 10', () => {
    expect(trackLayout(6, false)).toEqual({ windowed: false, visibleSlots: 6, edges: false })
    expect(trackLayout(10, false)).toEqual({ windowed: false, visibleSlots: 10, edges: false })
  })

  it('enters windowed mode past 10 normal drafts (7 slots + two edges)', () => {
    expect(trackLayout(11, false)).toEqual({ windowed: true, visibleSlots: 7, edges: true })
    expect(trackLayout(14, false)).toEqual({ windowed: true, visibleSlots: 7, edges: true })
  })

  it('drops the cap to 9 when a distinct viewport also claims a digit cell', () => {
    expect(trackLayout(9, true)).toEqual({ windowed: false, visibleSlots: 9, edges: false })
    expect(trackLayout(10, true)).toEqual({ windowed: true, visibleSlots: 6, edges: true })
  })
})

describe('edgeIndicator — 指示格模型（主形态 + 可叠角标）', () => {
  it('has no indicator when nothing is folded on that side', () => {
    expect(
      edgeIndicator({
        count: 0,
        currentFolded: false,
        viewportFolded: false,
        workingFolded: false,
        bestFolded: false,
      }),
    ).toBeNull()
  })

  it('is a plain count when only ordinary drafts are folded', () => {
    expect(
      edgeIndicator({
        count: 3,
        currentFolded: false,
        viewportFolded: false,
        workingFolded: false,
        bestFolded: false,
      }),
    ).toEqual({ form: 'count', count: 3, hasWorking: false, hasBest: false })
  })

  it('upgrades to a recenter form when the current draft scrolled out of scope', () => {
    expect(
      edgeIndicator({
        count: 2,
        currentFolded: true,
        viewportFolded: false,
        workingFolded: false,
        bestFolded: false,
      }),
    ).toMatchObject({ form: 'recenter' })
  })

  it('prefers current over viewport when both are folded on the same side', () => {
    expect(
      edgeIndicator({
        count: 4,
        currentFolded: true,
        viewportFolded: true,
        workingFolded: false,
        bestFolded: false,
      }),
    ).toMatchObject({ form: 'recenter' })
  })

  it('uses the viewport form when only the viewport draft is folded', () => {
    expect(
      edgeIndicator({
        count: 2,
        currentFolded: false,
        viewportFolded: true,
        workingFolded: false,
        bestFolded: false,
      }),
    ).toMatchObject({ form: 'viewport' })
  })

  it('carries working + best as stackable badges on top of any form', () => {
    expect(
      edgeIndicator({
        count: 5,
        currentFolded: false,
        viewportFolded: false,
        workingFolded: true,
        bestFolded: true,
      }),
    ).toEqual({ form: 'count', count: 5, hasWorking: true, hasBest: true })
  })
})
