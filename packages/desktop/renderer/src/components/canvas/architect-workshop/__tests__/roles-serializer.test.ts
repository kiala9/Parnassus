import { describe, expect, it } from 'vitest'
import { parseRolesSection, serializeRoles } from '../workshop-parsers'

const FIXTURES: Array<[label: string, raw: string]> = [
  [
    'basic single role',
    '---ROLE---\nname: 林述\ntier: protagonist\n---CONTENT---\n主角，记者出身。',
  ],
  [
    'multiple roles with preamble',
    '前言文字\n---ROLE---\nname: 林述\ntier: protagonist\n---CONTENT---\n主角\n---ROLE---\nname: 沈砚舟\ntier: antagonist\n---CONTENT---\n反派',
  ],
  [
    // sumi-recommended: content with the reserved delimiter literally
    // present (escaped with a leading backslash).
    'content with escaped reserved delimiter',
    '---ROLE---\nname: 测试\ntier: test\n---CONTENT---\n这段包含 \\---ROLE--- 的文字',
  ],
  [
    'empty content body',
    '---ROLE---\nname: 空角色\ntier: minor\n---CONTENT---\n',
  ],
  [
    'extra meta fields beyond name/tier',
    '---ROLE---\nname: 老张\ntier: support\nage: 52\nrole_function: mentor\n---CONTENT---\n林述的引路人。',
  ],
  [
    'preamble only — no roles',
    '这是 roles 段的开篇导言，没有具体角色块。',
  ],
]

describe('serializeRoles round-trip', () => {
  it.each(FIXTURES)('%s', (_label, raw) => {
    const parsed = parseRolesSection(raw)
    const serialized = serializeRoles(parsed.roles, parsed.preamble)
    const reparsed = parseRolesSection(serialized)
    expect(reparsed).toEqual(parsed)
  })
})

describe('serializeRoles direct shape', () => {
  it('emits ---ROLE--- header per role', () => {
    const out = serializeRoles(
      [
        {
          name: 'A',
          tier: 'p',
          meta: { name: 'A', tier: 'p' },
          content: 'a content',
        },
        {
          name: 'B',
          tier: 'a',
          meta: { name: 'B', tier: 'a' },
          content: 'b content',
        },
      ],
      '',
    )
    expect(out.split(/^---ROLE---$/m).length - 1).toBe(2)
  })

  it('round-trips a literal ---CONTENT--- line embedded in content', () => {
    // The parser handles multiple ---CONTENT--- per role block by
    // re-joining the slices after the first split, so an embedded
    // delimiter survives without explicit escaping.
    const role = {
      name: 'A',
      tier: 'p',
      meta: { name: 'A', tier: 'p' },
      content: 'preamble\n---CONTENT---\nfooled the parser?',
    }
    const out = serializeRoles([role], '')
    const reparsed = parseRolesSection(out)
    expect(reparsed.roles[0]?.content).toBe(role.content)
  })

  it('escapes a literal ---ROLE--- line embedded in content', () => {
    const role = {
      name: 'A',
      tier: 'p',
      meta: { name: 'A', tier: 'p' },
      content: 'preamble\n---ROLE---\nfooled the parser?',
    }
    const out = serializeRoles([role], '')
    expect(out).toContain('\\---ROLE---')
    // Round trip: parse(out) gives a single role with the embedded delimiter
    // preserved (parser leaves the leading backslash on a non-delimiter line).
    const reparsed = parseRolesSection(out)
    expect(reparsed.roles).toHaveLength(1)
    expect(reparsed.roles[0]?.content).toBe(
      'preamble\n\\---ROLE---\nfooled the parser?',
    )
  })

  it('omits preamble when blank', () => {
    const out = serializeRoles([], '   \n\n  ')
    expect(out).toBe('')
  })
})
