import { describe, expect, it } from 'vitest'
import { isOracleSlash, parseOracleSlash } from './oracle-parse.js'

describe('oracle slash parse', () => {
  it('detects /oracle and /扫榜 including Unicode', () => {
    expect(isOracleSlash('/oracle')).toBe(true)
    expect(isOracleSlash('/oracle 起点')).toBe(true)
    expect(isOracleSlash('/扫榜')).toBe(true)
    expect(isOracleSlash('/扫榜 番茄 都市')).toBe(true)
    expect(isOracleSlash('/planner')).toBe(false)
  })

  it('no-arg with book → comparable-title benchmark query', () => {
    const input = parseOracleSlash('/oracle', {
      hasActiveBook: true,
      bookId: 'b1',
      bookTitle: '星海余烬',
      bookGenre: '科幻',
    })
    expect(input.intent).toBe('benchmark')
    expect(input.bookId).toBe('b1')
    expect(input.query).toContain('星海余烬')
    expect(input.timeWindow).toBe('week')
  })

  it('no-arg without book → weekly cross-platform genre scan', () => {
    const input = parseOracleSlash('/扫榜', { hasActiveBook: false })
    expect(input.intent).toBe('topic_scan')
    expect(input.board).toBe('genre_hot')
    expect(input.timeWindow).toBe('week')
    expect(input.query).toMatch(/跨平台|题材/)
  })

  it('maps 番茄/fanqie aliases to tomato', () => {
    expect(parseOracleSlash('/oracle 番茄 玄幻 畅销').platform).toBe('tomato')
    expect(parseOracleSlash('/扫榜 fanqie 都市').platform).toBe('tomato')
    expect(parseOracleSlash('/oracle 起点 新书榜 本周').platform).toBe('qidian')
    expect(parseOracleSlash('/oracle 起点 新书榜 本周').board).toBe('new_book')
  })
})
