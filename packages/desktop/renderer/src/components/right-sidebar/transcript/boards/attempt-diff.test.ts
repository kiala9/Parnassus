import { describe, expect, it } from 'vitest'
import { diffLines } from './attempt-diff'

describe('diffLines', () => {
  it('marks unchanged, removed, and added lines', () => {
    const rows = diffLines(
      ['第一段。', '第二段拖沓。', '第三段。'],
      ['第一段。', '第二段利落。', '第三段。'],
    )
    expect(rows).toEqual([
      { kind: 'same', text: '第一段。' },
      { kind: 'del', text: '第二段拖沓。' },
      { kind: 'add', text: '第二段利落。' },
      { kind: 'same', text: '第三段。' },
    ])
  })

  it('handles pure insertions and deletions at the edges', () => {
    expect(diffLines([], ['新行'])).toEqual([{ kind: 'add', text: '新行' }])
    expect(diffLines(['旧行'], [])).toEqual([{ kind: 'del', text: '旧行' }])
    expect(diffLines(['a', 'b'], ['x', 'a', 'b', 'y'])).toEqual([
      { kind: 'add', text: 'x' },
      { kind: 'same', text: 'a' },
      { kind: 'same', text: 'b' },
      { kind: 'add', text: 'y' },
    ])
  })
})
