import { describe, it, expect } from 'vitest'
import { parseMd } from './parse-md'

describe('parseMd', () => {
  it('parses h1 / h2 / quote / p / blank', () => {
    const src = `# Title\n\n## Sub\n\n> blockquote\n\nplain paragraph\nline two\n`
    expect(parseMd(src)).toEqual([
      { kind: 'h1', text: 'Title' },
      { kind: 'blank' },
      { kind: 'h2', text: 'Sub' },
      { kind: 'blank' },
      { kind: 'quote', text: 'blockquote' },
      { kind: 'blank' },
      { kind: 'p', text: 'plain paragraph line two' },
    ])
  })

  it('flushes paragraph before heading', () => {
    const src = `first line\nsecond line\n# Title`
    expect(parseMd(src)).toEqual([
      { kind: 'p', text: 'first line second line' },
      { kind: 'h1', text: 'Title' },
    ])
  })

  it('returns empty array for empty input', () => {
    expect(parseMd('')).toEqual([])
  })
})
