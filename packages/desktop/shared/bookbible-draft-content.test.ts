import { describe, expect, it } from 'vitest'
import type {
  FoundationDraftV1,
  FoundationDraftV2,
} from '@muses/writing-contracts'
import {
  V1_WORKSHOP_SECTION_ORDER,
  V2_WORKSHOP_SECTION_ORDER,
  assertSameFoundationVersion,
  canonicalSectionCharLength,
  isFoundationV2Content,
  parseFoundationContent,
  readWorkshopSection,
  replaceArchitectCodexEntries,
  replaceWorkshopTextSection,
  sectionFingerprint,
  workshopSectionsFor,
} from './bookbible-draft-content'

function v1Content(): FoundationDraftV1 {
  return {
    storyFrame: '故事框架',
    volumeMap: '卷纲',
    roles: '角色',
    bookRules: '规则',
    pendingHooks: '伏笔',
  }
}

function v2Content(): FoundationDraftV2 {
  return {
    schemaVersion: 2,
    story_frame: '故事框架 V2',
    volume_map: '卷纲 V2',
    codex_entries: [
      {
        id: 'codex:glossary:lingmai',
        kind: 'glossary',
        name: '灵脉',
        data: { fields: { definition: '天地灵气运行的通道' } },
      },
    ],
    pending_hooks: '伏笔 V2',
  }
}

describe('foundation workshop content adapter', () => {
  it('round-trips V1 without adding a discriminator or changing its five-field shape', () => {
    const input = v1Content()
    const parsed = parseFoundationContent(input)

    expect(parsed).toEqual(input)
    expect(Object.keys(parsed)).toEqual([
      'storyFrame',
      'volumeMap',
      'roles',
      'bookRules',
      'pendingHooks',
    ])
    expect('schemaVersion' in parsed).toBe(false)
    expect(isFoundationV2Content(parsed)).toBe(false)
    expect(workshopSectionsFor(parsed)).toEqual(V1_WORKSHOP_SECTION_ORDER)

    const changed = replaceWorkshopTextSection(parsed, 'roles', '角色已更新')
    expect(changed).toEqual({ ...input, roles: '角色已更新' })
    expect('schemaVersion' in changed).toBe(false)
  })

  it('round-trips V2 using exactly the four snake_case persisted sections', () => {
    const parsed = parseFoundationContent(v2Content())
    if (!isFoundationV2Content(parsed)) throw new Error('expected Foundation V2')

    expect(parsed).toEqual(v2Content())
    expect(Object.keys(parsed)).toEqual([
      'schemaVersion',
      'story_frame',
      'volume_map',
      'codex_entries',
      'pending_hooks',
    ])
    expect(isFoundationV2Content(parsed)).toBe(true)
    expect(workshopSectionsFor(parsed)).toEqual(V2_WORKSHOP_SECTION_ORDER)
    expect(readWorkshopSection(parsed, 'storyFrame')).toBe('故事框架 V2')
    expect(readWorkshopSection(parsed, 'codexEntries')).toBe(
      JSON.stringify(
        [
          {
            data: { fields: { definition: '天地灵气运行的通道' } },
            id: 'codex:glossary:lingmai',
            kind: 'glossary',
            name: '灵脉',
          },
        ],
        null,
        2,
      ),
    )

    const changed = replaceWorkshopTextSection(
      parsed,
      'pendingHooks',
      '伏笔已更新',
    )
    expect(changed.pending_hooks).toBe('伏笔已更新')
    expect(changed.story_frame).toBe(parsed.story_frame)
  })

  it('rejects cross-version ghost fields and unsupported discriminators', () => {
    expect(() =>
      parseFoundationContent({ ...v1Content(), story_frame: 'ghost' }),
    ).toThrow()
    expect(() =>
      parseFoundationContent({ ...v2Content(), roles: 'ghost' }),
    ).toThrow()
    expect(() =>
      parseFoundationContent({ ...v1Content(), schemaVersion: 1 }),
    ).toThrow(/Unsupported foundation schemaVersion/)

    expect(() => readWorkshopSection(v1Content(), 'codexEntries')).toThrow(
      /not available in Foundation V1/,
    )
    expect(() => readWorkshopSection(v2Content(), 'roles')).toThrow(
      /not available in Foundation V2/,
    )
    expect(() =>
      replaceWorkshopTextSection(v2Content(), 'bookRules', 'ghost'),
    ).toThrow(/not available in Foundation V2/)
  })

  it('strictly rejects hook and unknown Architect Codex entries', () => {
    const hook = {
      id: 'codex:hook:hidden-door',
      kind: 'hook',
      name: '暗门',
      data: { description: '暗门尚未开启', startChapter: 0 },
    }
    expect(() => replaceArchitectCodexEntries(v2Content(), [hook])).toThrow()

    const withUnknownKey = {
      id: 'codex:glossary:lingmai',
      kind: 'glossary',
      name: '灵脉',
      data: { fields: { definition: '定义' } },
      unknown: true,
    }
    expect(() =>
      replaceArchitectCodexEntries(v2Content(), [withUnknownKey]),
    ).toThrow()
    expect(() => replaceArchitectCodexEntries(v1Content(), [])).toThrow(
      /not available in Foundation V1/,
    )
  })

  it('replaces a valid Codex array without touching another V2 section', () => {
    const original = v2Content()
    const nextEntries = [
      {
        id: 'codex:world_rule:no-resurrection',
        kind: 'world_rule' as const,
        name: '死者不可复生',
        data: {
          ruleType: 'prohibition' as const,
          scope: 'universal' as const,
          constraints: ['死亡不可逆'],
        },
      },
    ]
    const changed = replaceArchitectCodexEntries(original, nextEntries)

    expect(changed.codex_entries).toEqual(nextEntries)
    expect(changed.story_frame).toBe(original.story_frame)
    expect(changed.pending_hooks).toBe(original.pending_hooks)
  })

  it('fingerprints canonical section content and observes deep Codex changes', () => {
    const original = v2Content()
    const reordered = {
      pending_hooks: original.pending_hooks,
      codex_entries: original.codex_entries,
      volume_map: original.volume_map,
      story_frame: original.story_frame,
      schemaVersion: 2 as const,
    }
    expect(sectionFingerprint(reordered, 'codexEntries')).toBe(
      sectionFingerprint(original, 'codexEntries'),
    )

    const deepChanged = structuredClone(original)
    const glossary = deepChanged.codex_entries[0]
    if (glossary?.kind !== 'glossary') {
      throw new Error('test fixture must contain a glossary entry')
    }
    glossary.data.fields.definition = '地下灵气运行的通道'

    expect(sectionFingerprint(deepChanged, 'codexEntries')).not.toBe(
      sectionFingerprint(original, 'codexEntries'),
    )
    expect(sectionFingerprint(deepChanged, 'storyFrame')).toBe(
      sectionFingerprint(original, 'storyFrame'),
    )
    expect(canonicalSectionCharLength(original, 'codexEntries')).toBe(
      readWorkshopSection(original, 'codexEntries').length,
    )
  })

  it('rejects cross-version revision pairing', () => {
    expect(() => assertSameFoundationVersion(v1Content(), v1Content())).not.toThrow()
    expect(() => assertSameFoundationVersion(v2Content(), v2Content())).not.toThrow()
    expect(() => assertSameFoundationVersion(v1Content(), v2Content())).toThrow(
      /Foundation version mismatch: current V1, next V2/,
    )
  })
})
