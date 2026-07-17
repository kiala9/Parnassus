import { describe, expect, it } from 'vitest'
import {
  applySectionRevisionChanges,
  changesMatchBaseline,
} from './section-revision-projection'

describe('section-revision-projection', () => {
  it('accepts matching non-overlapping hunks', () => {
    const baseline = '甲旧乙'
    expect(changesMatchBaseline(baseline, [
      { id: 'c1', from: 1, to: 2, oldText: '旧', newText: '新' },
    ])).toBe(true)
  })

  it('rejects mismatched oldText or overlapping ranges', () => {
    expect(changesMatchBaseline('甲旧乙', [
      { id: 'c1', from: 1, to: 2, oldText: '错', newText: '新' },
    ])).toBe(false)
    expect(changesMatchBaseline('甲旧乙丙', [
      { id: 'c1', from: 1, to: 2, oldText: '旧', newText: '新' },
      { id: 'c2', from: 1, to: 3, oldText: '旧乙', newText: 'X' },
    ])).toBe(false)
  })

  it('applies hunks right-to-left to produce revised source', () => {
    const baseline = '开头。旧。结尾。'
    expect(applySectionRevisionChanges(baseline, [
      { id: 'c1', from: 3, to: 4, oldText: '旧', newText: '新' },
    ])).toBe('开头。新。结尾。')
  })

  it('fail-closes when hunks do not match baseline', () => {
    expect(applySectionRevisionChanges('甲乙', [
      { id: 'c1', from: 0, to: 1, oldText: '错', newText: '新' },
    ])).toBeNull()
  })
})
