import { describe, expect, it } from 'vitest'
import {
  parseBookRulesContent,
  serializeBookRules,
} from '../workshop-parsers'

const FIXTURES: Array<[label: string, raw: string]> = [
  [
    'basic kv pairs',
    'tone: 冷峻\nstance: 第三人称\nrhythm: 张弛有度',
  ],
  [
    'array value',
    'pov_chars: [林述, 沈砚舟, 老张]\ntone: 克制',
  ],
  [
    'kv then markdown body',
    'tone: 冷峻\nstance: 第三人称\n\n- 体制内对话保持术语精度\n- 私下用语可以放松',
  ],
  [
    'markdown body only',
    '- 章节平均 3500-4500 字\n- 重要冲突章可至 6000 字',
  ],
  [
    'empty value',
    'tone:\nstance: 第三人称',
  ],
  // sumi-recommended extras:
  [
    'value containing comma (single string, comma-bearing)',
    'banned_phrases: "他, 她"',
  ],
  [
    'array with multi-word items',
    'allowed_tools: [phone, voice recorder, notebook]',
  ],
]

describe('serializeBookRules round-trip', () => {
  it.each(FIXTURES)('%s', (_label, raw) => {
    const parsed = parseBookRulesContent(raw)
    const serialized = serializeBookRules(parsed.entries, parsed.mdBody)
    const reparsed = parseBookRulesContent(serialized)
    expect(reparsed).toEqual(parsed)
  })
})

describe('serializeBookRules direct shape', () => {
  it('serializes an empty result as empty string', () => {
    expect(serializeBookRules([], '')).toBe('')
  })

  it('joins kv block + md body with a blank line', () => {
    const out = serializeBookRules(
      [{ key: 'tone', value: '冷峻' }],
      '- 章节平均 3500 字',
    )
    expect(out.split('\n')).toEqual([
      'tone: 冷峻',
      '',
      '- 章节平均 3500 字',
    ])
  })

  it('serializes empty value as bare colon', () => {
    const out = serializeBookRules([{ key: 'tone', value: '' }], '')
    expect(out).toBe('tone:')
  })

  it('serializes array value with comma-separated bracket form', () => {
    const out = serializeBookRules(
      [{ key: 'pov', value: ['林述', '沈砚舟'] }],
      '',
    )
    expect(out).toBe('pov: [林述, 沈砚舟]')
  })

  it('quotes scalar values with an internal colon', () => {
    // The serializer wraps values that contain a colon in double quotes
    // so they survive a write to disk visually. Note that the v1 parser
    // is NOT quote-aware — KEY_RE will still match the inner `key:` and
    // chop the value at that point. A future parser pass needs to skip
    // matches inside paired quotes for full round-trip parity. For now
    // we only assert the serializer emits the quoted form.
    const out = serializeBookRules(
      [{ key: 'note', value: 'tone: cold' }],
      '',
    )
    expect(out).toContain('"tone: cold"')
  })
})
