// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  cleanSectionContent,
  parseRolesSection,
  parseBookRulesContent,
} from './workshop-parsers'

describe('cleanSectionContent', () => {
  it('strips --- END OF OUTPUT --- trailer', () => {
    const input = 'Hello world\n\n--- END OF OUTPUT ---\n'
    expect(cleanSectionContent(input)).toBe('Hello world')
  })

  it('strips variant with extra dashes and whitespace', () => {
    const input = 'Content\n  ----- END OF OUTPUT -----  '
    expect(cleanSectionContent(input)).toBe('Content')
  })

  it('preserves content without trailer', () => {
    const input = 'No trailer here\nSecond line'
    expect(cleanSectionContent(input)).toBe('No trailer here\nSecond line')
  })

  it('returns empty string for empty input', () => {
    expect(cleanSectionContent('')).toBe('')
  })
})

describe('parseRolesSection', () => {
  it('parses multiple ---ROLE--- blocks with meta + content', () => {
    const raw = `Some preamble text.
---ROLE---
tier: major
name: 夜无涯
archetype: 复仇者
---CONTENT---
## 核心标签
孤傲, 冷面
---ROLE---
tier: minor
name: 林晓
---CONTENT---
配角描述`
    const { roles, preamble } = parseRolesSection(raw)
    expect(preamble).toBe('Some preamble text.')
    expect(roles).toHaveLength(2)
    expect(roles[0]!.name).toBe('夜无涯')
    expect(roles[0]!.tier).toBe('major')
    expect(roles[0]!.meta['archetype']).toBe('复仇者')
    expect(roles[0]!.content).toContain('核心标签')
    expect(roles[1]!.name).toBe('林晓')
    expect(roles[1]!.tier).toBe('minor')
  })

  it('returns empty roles + full input as preamble when no markers', () => {
    const raw = 'Just plain text, no markers.'
    const { roles, preamble } = parseRolesSection(raw)
    expect(roles).toHaveLength(0)
    expect(preamble).toBe('Just plain text, no markers.')
  })

  it('handles empty input', () => {
    const { roles, preamble } = parseRolesSection('')
    expect(roles).toHaveLength(0)
    expect(preamble).toBe('')
  })

  it('defaults name to (未命名) when meta missing', () => {
    const raw = `---ROLE---
tier: cameo
---CONTENT---
Body text`
    const { roles } = parseRolesSection(raw)
    expect(roles[0]!.name).toBe('(未命名)')
  })
})

describe('parseBookRulesContent', () => {
  it('splits YAML prefix from markdown body', () => {
    const raw = `genre: 仙侠
tone: 热血
prohibitions: [抄袭, 水文]
- 禁止出现现代词汇
- 禁止打破第四面墙`
    const { entries, mdBody } = parseBookRulesContent(raw)
    expect(entries).toHaveLength(3)
    expect(entries[0]).toEqual({ key: 'genre', value: '仙侠' })
    expect(entries[1]).toEqual({ key: 'tone', value: '热血' })
    expect(entries[2]).toEqual({ key: 'prohibitions', value: ['抄袭', '水文'] })
    expect(mdBody).toContain('禁止出现现代词汇')
  })

  it('returns pure markdown when no YAML detected', () => {
    const raw = `- Rule one
- Rule two
## Heading`
    const { entries, mdBody } = parseBookRulesContent(raw)
    expect(entries).toHaveLength(0)
    expect(mdBody).toContain('Rule one')
  })

  it('handles empty input', () => {
    const { entries, mdBody } = parseBookRulesContent('')
    expect(entries).toHaveLength(0)
    expect(mdBody).toBe('')
  })

  it('handles section headers (empty value)', () => {
    const raw = `metadata:
genre: 仙侠`
    const { entries } = parseBookRulesContent(raw)
    expect(entries[0]).toEqual({ key: 'metadata', value: '' })
    expect(entries[1]).toEqual({ key: 'genre', value: '仙侠' })
  })

  it('does not split on colons inside quoted scalar values', () => {
    const raw = `note: "formal: casual"
genre: 仙侠`
    const { entries } = parseBookRulesContent(raw)
    expect(entries).toHaveLength(2)
    expect(entries[0]).toEqual({ key: 'note', value: 'formal: casual' })
    expect(entries[1]).toEqual({ key: 'genre', value: '仙侠' })
  })
})
