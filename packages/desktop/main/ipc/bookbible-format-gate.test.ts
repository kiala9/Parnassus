import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
} from '@muses/writing-formats'
import type {
  ArchitectOpeningContract,
  StoryFrameDocumentV2,
} from '@muses/writing-contracts'
import type {
  BookBibleDraftContent,
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
  BookBibleDraftEditableContent,
} from '../../shared/ipc-contract.js'
import {
  BookBibleFormatGateError,
  gateArchitectBookBible,
  gateWorkshopBookBible,
  requireWorkshopBookBible,
} from './bookbible-format-gate.js'

function hooks(count = 3): string {
  return serializeHookDocument(Array.from({ length: count }, (_, index) => ({
    id: `H${String(index + 1).padStart(3, '0')}`,
    description: `伏笔 ${index + 1}`,
    type: 'mystery',
    status: 'planted' as const,
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: `回收 ${index + 1}`,
    payoffTiming: 'mid-arc' as const,
    coreHook: index === 0,
    notes: '',
  })))
}

function volumeMap(volumeCount = 5, keyResultCount = 3, pacingCount = 6): string {
  const volumes = Array.from({ length: volumeCount }, (_, volumeIndex) => {
    const ordinal = volumeIndex + 1
    const id = `V${String(ordinal).padStart(3, '0')}`
    return [
      '---VOLUME---',
      `id: ${id}`,
      `title: 第${ordinal}卷`,
      '---THEME---',
      `主题 ${ordinal}`,
      '---EMOTIONAL_ARC---',
      `压抑 ${ordinal} → 反抗 ${ordinal}`,
      '---OBJECTIVE---',
      `完成目标 ${ordinal}`,
      '---KEY_RESULTS---',
      ...Array.from({ length: keyResultCount }, (_, index) => `${index + 1}. 结果 ${ordinal}-${index + 1}`),
      '---BRIDGE_PROMISE---',
      `进入下一卷 ${ordinal}`,
      '---IRREVERSIBLE_EVENT---',
      `事件 ${ordinal} 不可逆`,
      '---END_VOLUME---',
      '',
    ].join('\n')
  })
  return [
    ...volumes,
    '---PACING_PRINCIPLES---',
    ...Array.from({ length: pacingCount }, (_, index) => `${index + 1}. 节奏 ${index + 1}`),
    '---END_VOLUME_MAP---',
  ].join('\n')
}

function content(
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 {
  return {
    storyFrame: '故事框架',
    volumeMap: volumeMap(),
    roles: '---ROLE---\ntier: major\nname: 主角\n---CONTENT---\n人物正文',
    bookRules: 'genre: 仙侠',
    pendingHooks: hooks(),
    ...overrides,
  }
}

const STORY_FRAME_V2: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '从逃避到直面',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '灭门案',
      stakes: '身家性命',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    },
    {
      id: 'stage_layers',
      frontstage: '江湖追凶',
      backstage: '朝堂夺权',
    },
    {
      id: 'ending_objective',
      finalImage: '雪落空庭',
      objective: '真相公开且主角存活',
    },
  ],
}

const OPENING_CONTRACT: ArchitectOpeningContract = {
  schemaVersion: 1,
  startChapter: 1,
  endChapter: 3,
  promises: [
    {
      id: 'opening:title',
      kind: 'title-explanation',
      claim: '雪落空庭的书名意象在首章落地',
      architectureRefs: ['story_frame.theme_tone'],
      proofCriteria: ['正文出现雪落空庭并赋予其案件含义'],
      dueByChapter: 1,
      targetStatus: 'introduced',
    },
    {
      id: 'opening:crisis',
      kind: 'crisis',
      claim: '主角必须在夺权前公开灭门案真相',
      architectureRefs: ['story_frame.conflict_stakes'],
      proofCriteria: ['明确失败将导致凶手夺权'],
      dueByChapter: 1,
      targetStatus: 'established',
    },
    {
      id: 'opening:cheat',
      kind: 'cheat-mechanism',
      claim: '灵脉能看见被抹去的痕迹但会暴露行踪',
      architectureRefs: ['codex:glossary:lingmai'],
      proofCriteria: ['展示一次见痕能力', '展示暴露行踪的代价'],
      dueByChapter: 2,
      targetStatus: 'demonstrated',
    },
    {
      id: 'opening:hook',
      kind: 'serial-hook',
      claim: '证人与下一具尸体的身份悬念持续推进',
      architectureRefs: ['pending_hooks.H001'],
      proofCriteria: ['留下证人身份未决的章末追读问题'],
      dueByChapter: 3,
      targetStatus: 'introduced',
    },
  ],
}

function v2Content(
  overrides: Partial<BookBibleDraftContentV2> = {},
): BookBibleDraftContentV2 {
  return {
    schemaVersion: 2,
    synopsis: '《雪落空庭》写的是一场被雪掩埋的灭门案。沈砚必须在凶手夺权前公开真相；灵脉能让他看见被抹去的痕迹，却也会暴露行踪。雪停以后，空庭中等待他的究竟是证人还是下一具尸体，仍无人知道。',
    story_frame: encodeStoryFrameDocumentV2(STORY_FRAME_V2),
    volume_map: volumeMap(),
    codex_entries: [
      {
        id: 'codex:glossary:lingmai',
        kind: 'glossary',
        name: '灵脉',
        data: { fields: { definition: '天地灵气运行的通道' } },
      },
    ],
    pending_hooks: hooks(),
    ...overrides,
  }
}

function asArchitectPayload(input: unknown): BookBibleDraftContent {
  return input as BookBibleDraftContent
}

function asWorkshopPayload(input: unknown): BookBibleDraftEditableContent {
  return input as BookBibleDraftEditableContent
}

describe('gateArchitectBookBible', () => {
  it('accepts canonical complete output and enforces generation counts', () => {
    const result = gateArchitectBookBible(content())

    expect(result.status).toBe('valid')
    expect(result.content.volumeMap).toBe(volumeMap())
    expect(result.content.pendingHooks).toBe(hooks())
    expect(result.formatReport.status).toBe('valid')
  })

  it('materializes deterministic repairs before review and preserves originals in the report', () => {
    const rawHooks = hooks().replace('planted', 'PLANTED').replace('true', 'YES')
    const rawVolumeMap = volumeMap().replace('---VOLUME---', '---volume---')
    const result = gateArchitectBookBible(content({
      pendingHooks: rawHooks,
      volumeMap: rawVolumeMap,
    }))

    expect(result.status).toBe('repaired')
    expect(result.content.pendingHooks).toBe(hooks())
    expect(result.content.volumeMap).toBe(volumeMap())
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({ originalSource: rawHooks }))
    expect(result.formatReport.volumeMap).toEqual(expect.objectContaining({ originalSource: rawVolumeMap }))
  })

  it('returns needs_input without canonicalizing when generation counts are incomplete', () => {
    const original = content({
      pendingHooks: hooks(2),
      volumeMap: volumeMap(4, 2, 5),
    })
    const result = gateArchitectBookBible(original)

    expect(result.status).toBe('needs_input')
    expect(result.content).toEqual(original)
    expect(result.formatReport.pendingHooks.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'generation.hook_count' })]),
    )
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({
      partialDocument: expect.any(Array),
      originalSource: original.pendingHooks,
    }))
    expect(result.formatReport.volumeMap.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'generation.volume_count' }),
        expect.objectContaining({ code: 'generation.key_result_count' }),
        expect.objectContaining({ code: 'generation.pacing_count' }),
      ]),
    )
  })

  it('returns invalid and retains the raw section on duplicate IDs', () => {
    const duplicateHooks = hooks().replace('H002', 'H001')
    const original = content({ pendingHooks: duplicateHooks })
    const result = gateArchitectBookBible(original)

    expect(result.status).toBe('invalid')
    expect(result.content).toEqual(original)
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({ originalSource: duplicateHooks }))
  })

  it('gates all four V2 sections and preserves strict snake_case output', () => {
    const result = gateArchitectBookBible(v2Content())

    expect(result.status).toBe('valid')
    expect(result.content).toEqual(v2Content())
    expect(result.formatReport.storyFrame?.status).toBe('valid')
    expect(result.formatReport.codexEntries?.status).toBe('valid')
    expect('roles' in result.content).toBe(false)
    expect('bookRules' in result.content).toBe(false)
  })

  it('preserves the Architect opening contract while canonicalizing V2 sections', () => {
    const result = gateArchitectBookBible(v2Content({
      opening_contract: OPENING_CONTRACT,
      volume_map: volumeMap().replace('---VOLUME---', '---volume---'),
    }))

    expect(result.status).toBe('repaired')
    expect(result.content).toEqual(expect.objectContaining({
      opening_contract: OPENING_CONTRACT,
    }))
  })

  it('fills codexEntries sourceMap with character field targets (not empty)', () => {
    const result = gateArchitectBookBible(v2Content({
      codex_entries: [
        {
          id: 'codex:character:shen',
          kind: 'character',
          name: '沈砚',
          data: {
            role: 'protagonist',
            behavioralConstraints: [],
            knownInfo: [],
            unknownInfo: [],
          },
        },
        {
          id: 'codex:glossary:lingmai',
          kind: 'glossary',
          name: '灵脉',
          data: { fields: { definition: '天地灵气运行的通道' } },
        },
      ],
    }))
    const map = result.formatReport.codexEntries?.sourceMap
    expect(map).toBeDefined()
    expect(map!.entries.length).toBeGreaterThan(0)
    expect(
      map!.entries.every(
        (e) => e.target.section === 'codex_entries' && e.target.kind === 'character',
      ),
    ).toBe(true)
    expect(
      map!.entries.some(
        (e) =>
          e.target.section === 'codex_entries'
          && e.target.entryId === 'codex:character:shen'
          && e.target.field === 'name',
      ),
    ).toBe(true)
    // glossary must not appear as character semantic targets
    expect(
      map!.entries.some(
        (e) =>
          e.target.section === 'codex_entries'
          && e.target.entryId === 'codex:glossary:lingmai',
      ),
    ).toBe(false)
  })

  it('fails closed when V2 codex_entries contains a hook', () => {
    const invalid = {
      ...v2Content(),
      codex_entries: [{
        id: 'codex:hook:hidden-door',
        kind: 'hook',
        name: '暗门',
        data: { description: '尚未开启', startChapter: 0 },
      }],
    } as unknown as BookBibleDraftContent
    const result = gateArchitectBookBible(invalid)

    expect(result.status).toBe('invalid')
    expect(result.content).toBe(invalid)
    expect(result.formatReport.codexEntries).toEqual(expect.objectContaining({
      status: 'invalid',
      originalSource: expect.stringContaining('hidden-door'),
    }))
  })

  it('preserves the V1-only rawResponse compatibility envelope', () => {
    const input = content({ rawResponse: 'architect transcript' })

    const result = gateArchitectBookBible(input)

    expect(result.status).toBe('valid')
    expect(result.content).toEqual(input)
  })

  it.each([
    ['V2 roles', { ...v2Content(), roles: 'must not be discarded' }],
    ['V2 rawResponse', { ...v2Content(), rawResponse: 'must not be discarded' }],
    ['V1 snake_case', { ...content(), story_frame: 'must not be discarded' }],
    ['V1 unknown field', { ...content(), unexpected: 'must not be discarded' }],
  ])('fails closed on a non-canonical outer payload: %s', (_label, input) => {
    expect(() => gateArchitectBookBible(asArchitectPayload(input))).toThrow()
  })
})

describe('gateWorkshopBookBible', () => {
  it('does not enforce Architect generation counts', () => {
    const result = gateWorkshopBookBible(content({
      pendingHooks: hooks(1),
      volumeMap: volumeMap(1, 1, 1),
    }))

    expect(result.status).toBe('valid')
    expect(result.content.pendingHooks).toBe(hooks(1))
    expect(result.content.volumeMap).toBe(volumeMap(1, 1, 1))
  })

  it('repairs representation-only noise and fail-closes on invalid structure', () => {
    const rawHooks = hooks(1).replace('planted', 'PLANTED')
    const repaired = gateWorkshopBookBible(content({
      pendingHooks: rawHooks,
      volumeMap: volumeMap(1, 1, 1),
    }))
    expect(repaired.status).toBe('repaired')
    expect(repaired.content.pendingHooks).toBe(hooks(1))

    const broken = gateWorkshopBookBible(content({
      pendingHooks: hooks(1).replace('| H001 |', '| HX |'),
      volumeMap: volumeMap(1, 1, 1),
    }))
    expect(broken.status).toBe('needs_input')
    expect(broken.content.pendingHooks).toContain('| HX |')

    expect(() => requireWorkshopBookBible(content({ pendingHooks: 'not a table', volumeMap: 'nope' })))
      .toThrow(BookBibleFormatGateError)
  })

  it('keeps V2 workshop validation format-only while validating Story Frame and Codex', () => {
    const result = gateWorkshopBookBible(v2Content({
      pending_hooks: hooks(1),
      volume_map: volumeMap(1, 1, 1),
    }))

    expect(result.status).toBe('valid')
    expect(result.formatReport.storyFrame?.status).toBe('valid')
    expect(result.formatReport.codexEntries?.status).toBe('valid')
  })

  it.each([
    ['V2 roles', { ...v2Content(), roles: 'must not be discarded' }],
    ['V2 rawResponse', { ...v2Content(), rawResponse: 'must not be discarded' }],
    ['V1 snake_case', { ...content(), story_frame: 'must not be discarded' }],
    ['V1 rawResponse', { ...content(), rawResponse: 'architect-only envelope' }],
    ['V1 unknown field', { ...content(), unexpected: 'must not be discarded' }],
  ])('fails closed on a non-canonical outer payload: %s', (_label, input) => {
    expect(() => gateWorkshopBookBible(asWorkshopPayload(input))).toThrow()
  })
})
