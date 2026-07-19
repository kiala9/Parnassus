import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  escapeStoryFrameNarrative,
  parseHookDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import {
  extractCompletedStoryFrameFields,
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
  trimPendingHooksToCleanPartial,
  trimStoryFrameToCleanPartial,
  trimVolumeMapToCleanPartial,
} from './architect-section-complete.js'

/** Minimal codec-valid volume map (5×3 + 6 pacing). */
const CANONICAL_VOLUME = serializeVolumeMapDocument({
  volumes: [1, 2, 3, 4, 5].map((i) => ({
    id: `V00${i}`,
    title: `卷${i}`,
    theme: 't',
    emotionalArc: 'e',
    objective: 'o',
    keyResults: ['a', 'b', 'c'],
    bridgePromise: 'b',
    irreversibleEvent: 'i',
  })),
  pacingPrinciples: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
})

/** Minimal codec-valid 10-column hook table (≥3 rows). */
const CANONICAL_HOOKS = serializeHookDocument([
  {
    id: 'H001',
    description: 'd1',
    type: 'mystery',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: 'p1',
    payoffTiming: 'slow-burn',
    coreHook: true,
    notes: '',
  },
  {
    id: 'H002',
    description: 'd2',
    type: 'promise',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: 'p2',
    payoffTiming: 'mid-arc',
    coreHook: false,
    notes: '',
  },
  {
    id: 'H003',
    description: 'd3',
    type: 'debt',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: 'p3',
    payoffTiming: 'near-term',
    coreHook: false,
    notes: '',
  },
])

const fullStory: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '从逃到直面',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '灭门案',
      stakes: '身家',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    },
    {
      id: 'stage_layers',
      frontstage: '江湖',
      backstage: '朝堂',
    },
    {
      id: 'ending_objective',
      finalImage: '雪落空庭',
      objective: '真相公开且主角活着',
    },
  ],
}

describe('extractCompletedStoryFrameFields', () => {
  it('emits unescaped values from a canonical prefix', () => {
    const withEscape: StoryFrameDocumentV2 = {
      ...fullStory,
      cards: [
        {
          ...fullStory.cards[0],
          theme: '含---分隔与\\反斜杠',
        },
        fullStory.cards[1],
        fullStory.cards[2],
        fullStory.cards[3],
      ],
    }
    const encoded = encodeStoryFrameDocumentV2(withEscape)
    // Prove the wire form is escaped
    expect(encoded).toContain(escapeStoryFrameNarrative('含---分隔与\\反斜杠'))

    const fields = extractCompletedStoryFrameFields(encoded)
    const theme = fields.find((f) => f.target.field === 'theme')
    expect(theme?.value).toBe('含---分隔与\\反斜杠')
  })

  it('stops before out-of-order card (no later checkpoints)', () => {
    const bad =
      '---CARD---\n' +
      'id: conflict_stakes\n' +
      '---FIELD coreConflict---\n' +
      'x\n' +
      '---END_FIELD---\n' +
      '---END_CARD---\n'
    expect(extractCompletedStoryFrameFields(bad)).toEqual([])
  })

  it('stops before wrong field on a card (no bogus target)', () => {
    const bad =
      '---CARD---\n' +
      'id: theme_tone\n' +
      '---FIELD objective---\n' +
      'nope\n' +
      '---END_FIELD---\n'
    expect(extractCompletedStoryFrameFields(bad)).toEqual([])
  })

  it('stops before duplicate field', () => {
    const bad =
      '---CARD---\n' +
      'id: theme_tone\n' +
      '---FIELD theme---\n' +
      'a\n' +
      '---END_FIELD---\n' +
      '---FIELD theme---\n' +
      'b\n' +
      '---END_FIELD---\n'
    const fields = extractCompletedStoryFrameFields(bad)
    // First theme closed is valid; second duplicate aborts — only one theme
    expect(fields.filter((f) => f.target.field === 'theme')).toHaveLength(1)
    expect(fields.some((f) => f.target.field === 'tone')).toBe(false)
  })

  it('empty / whitespace-only field is not a checkpoint and does not extend clean prefix', () => {
    const withEmptyTone =
      '---CARD---\n' +
      'id: theme_tone\n' +
      '---FIELD theme---\n' +
      '成长\n' +
      '---END_FIELD---\n' +
      '---FIELD tone---\n' +
      '   \n' +
      '---END_FIELD---\n' +
      '---FIELD emotionalPromise---\n' +
      '破局\n' +
      '---END_FIELD---\n'
    const fields = extractCompletedStoryFrameFields(withEmptyTone)
    expect(fields.map((f) => f.target.field)).toEqual(['theme'])
    expect(fields.some((f) => f.target.field === 'tone')).toBe(false)
    expect(fields.some((f) => f.target.field === 'emotionalPromise')).toBe(false)

    const trimmed = trimStoryFrameToCleanPartial(withEmptyTone)
    expect(trimmed).toContain('---FIELD theme---')
    expect(trimmed).toContain('成长')
    expect(trimmed).not.toContain('---FIELD tone---')
    expect(trimmed).not.toContain('emotionalPromise')
  })

  it('does not emit an incomplete trailing field', () => {
    const head = encodeStoryFrameDocumentV2(fullStory)
    const firstEnd = head.indexOf('---END_FIELD---') + '---END_FIELD---'.length
    // after first field of first card, open tone without END
    const partial =
      head.slice(0, firstEnd) +
      '\n---FIELD tone---\n' +
      'half tone without end'
    const fields = extractCompletedStoryFrameFields(partial)
    expect(fields.map((f) => f.target.field)).toEqual(['theme'])
  })
})

describe('trimStoryFrameToCleanPartial', () => {
  it('returns longest codec-acceptable prefix — not merely last sentinel cut', () => {
    const goodTheme =
      '---CARD---\n' +
      'id: theme_tone\n' +
      '---FIELD theme---\n' +
      '成长\n' +
      '---END_FIELD---\n'
    const wrongFieldTail =
      '---FIELD objective---\n' +
      'should-not-resume\n' +
      '---END_FIELD---\n'
    const raw = goodTheme + wrongFieldTail
    const trimmed = trimStoryFrameToCleanPartial(raw)
    expect(trimmed).toBe(goodTheme.trimEnd())
    expect(trimmed).not.toContain('objective')
    expect(trimmed).not.toContain('should-not-resume')
    // Naïve last-sentinel cut would keep the wrong field:
    expect(raw.lastIndexOf('---END_FIELD---')).toBeGreaterThan(trimmed.length)
  })

  it('drops out-of-order card even when it has closed sentinels', () => {
    const bad =
      '---CARD---\n' +
      'id: conflict_stakes\n' +
      '---FIELD coreConflict---\n' +
      'x\n' +
      '---END_FIELD---\n' +
      '---END_CARD---\n'
    expect(trimStoryFrameToCleanPartial(bad)).toBe('')
  })
})

describe('tryComplete*', () => {
  it('story frame complete only for full doc', () => {
    const full = encodeStoryFrameDocumentV2(fullStory)
    expect(tryCompleteStoryFrameSection(full).complete).toBe(true)
    expect(tryCompleteStoryFrameSection(full.slice(0, 80)).complete).toBe(false)
  })

  it('codex entries reject half JSON and hook kinds', () => {
    expect(tryCompleteCodexEntriesSection('[{"id":').complete).toBe(false)
    expect(
      tryCompleteCodexEntriesSection(
        JSON.stringify([
          {
            id: 'codex:hook:h1',
            kind: 'hook',
            name: 'h',
            data: { description: 'd', startChapter: 0 },
          },
        ]),
      ).complete,
    ).toBe(false)
    expect(
      tryCompleteCodexEntriesSection(
        JSON.stringify([
          {
            id: 'codex:glossary:g',
            kind: 'glossary',
            name: '灵',
            data: { fields: { 灵: '气' } },
          },
        ]),
      ).complete,
    ).toBe(true)
  })

  it('codex entries reject markdown fences (bare JSON only, align parse)', () => {
    const body = JSON.stringify([
      {
        id: 'codex:glossary:g',
        kind: 'glossary',
        name: '灵',
        data: { fields: { 灵: '气' } },
      },
    ])
    expect(tryCompleteCodexEntriesSection('```json\n' + body + '\n```').complete).toBe(
      false,
    )
    expect(tryCompleteCodexEntriesSection('```\n' + body + '\n```').complete).toBe(false)
  })

  it('volume_map completes only for official codec-valid documents', () => {
    const ok = tryCompleteVolumeMapSection(CANONICAL_VOLUME)
    expect(ok.complete).toBe(true)
    if (ok.complete) {
      expect(ok.canonical).toContain('---VOLUME---')
      expect(ok.canonical).toContain('---END_VOLUME_MAP---')
      expect(ok.canonical).toContain('V001')
    }
    expect(tryCompleteVolumeMapSection('Vol.').complete).toBe(false)
    expect(tryCompleteVolumeMapSection('---VOLUME---\nid: V001\n---END_VOLUME---').complete).toBe(
      false,
    )
    expect(tryCompleteVolumeMapSection(CANONICAL_VOLUME.slice(0, 40)).complete).toBe(false)
  })

  it('volume_map completion enforces Architect 5×3×6 and V001..V005 order', () => {
    const makeVolume = (id: string, keyResults = ['a', 'b', 'c']) => ({
      id,
      title: id,
      theme: 't',
      emotionalArc: 'e',
      objective: 'o',
      keyResults,
      bridgePromise: 'b',
      irreversibleEvent: 'i',
    })
    const ids = ['V001', 'V002', 'V003', 'V004', 'V005']
    const serialize = (
      volumes: ReturnType<typeof makeVolume>[],
      pacingPrinciples = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    ) => serializeVolumeMapDocument({ volumes, pacingPrinciples })

    expect(
      tryCompleteVolumeMapSection(serialize([makeVolume('V001')])).complete,
    ).toBe(false)
    expect(
      tryCompleteVolumeMapSection(
        serialize(ids.map((id) => makeVolume(id, id === 'V003' ? ['a', 'b'] : undefined))),
      ).complete,
    ).toBe(false)
    expect(
      tryCompleteVolumeMapSection(
        serialize(ids.map((id) => makeVolume(id)), ['p1', 'p2', 'p3', 'p4', 'p5']),
      ).complete,
    ).toBe(false)
    expect(
      tryCompleteVolumeMapSection(
        serialize(
          ['V002', 'V001', 'V003', 'V004', 'V005'].map((id) => makeVolume(id)),
        ),
      ).complete,
    ).toBe(false)
  })

  it('pending_hooks completes only for official 10-column hook codec documents', () => {
    const ok = tryCompletePendingHooksSection(CANONICAL_HOOKS)
    expect(ok.complete).toBe(true)
    if (ok.complete) {
      expect(ok.canonical).toContain('H001')
      expect(ok.canonical).toContain('hook_id')
    }
    expect(tryCompletePendingHooksSection('Hooks.').complete).toBe(false)
    expect(tryCompletePendingHooksSection('| hook_id |\n| H001 |').complete).toBe(false)
    expect(tryCompletePendingHooksSection(CANONICAL_HOOKS + '\ntrailing junk').complete).toBe(
      false,
    )
  })

  it('pending_hooks completion enforces at least three zero-counter generation rows', () => {
    const lines = CANONICAL_HOOKS.split('\n')
    expect(tryCompletePendingHooksSection(lines.slice(0, 3).join('\n')).complete).toBe(
      false,
    )
    const parsed = parseHookDocument(CANONICAL_HOOKS).document
    expect(
      tryCompletePendingHooksSection(
        serializeHookDocument([
          { ...parsed[0]!, startChapter: 7, lastAdvancedChapter: 9 },
          ...parsed.slice(1),
        ]),
      ).complete,
    ).toBe(false)
  })

  it('volume partial trim ignores inline sentinel lookalikes', () => {
    const malformed = [
      '---VOLUME---',
      'id: V001',
      'title: 卷一',
      '---THEME---',
      '正文里出现 ---END_VOLUME--- 但不是独立标记',
      '---EMOTIONAL_ARC---',
      '尚未完成',
    ].join('\n')
    expect(trimVolumeMapToCleanPartial(malformed)).toBe('')
  })

  it('volume partial trim stops before an irreparable closed volume invariant', () => {
    const invalidSecond = serializeVolumeMapDocument({
      volumes: [
        {
          id: 'V001',
          title: '一',
          theme: 't',
          emotionalArc: 'e',
          objective: 'o',
          keyResults: ['a', 'b', 'c'],
          bridgePromise: 'b',
          irreversibleEvent: 'i',
        },
        {
          id: 'V002',
          title: '二',
          theme: 't',
          emotionalArc: 'e',
          objective: 'o',
          keyResults: ['only', 'two'],
          bridgePromise: 'b',
          irreversibleEvent: 'i',
        },
      ],
      pacingPrinciples: ['p'],
    })
    const clean = trimVolumeMapToCleanPartial(invalidSecond)
    expect(clean).toContain('id: V001')
    expect(clean).not.toContain('id: V002')
  })

  it('volume partial trim preserves sequential clean pacing rows', () => {
    const partial = CANONICAL_VOLUME.replace(
      '3. p3\n4. p4\n5. p5\n6. p6\n---END_VOLUME_MAP---',
      '3. ',
    )
    const clean = trimVolumeMapToCleanPartial(partial)
    expect(clean).toContain('---PACING_PRINCIPLES---')
    expect(clean).toContain('1. p1')
    expect(clean).toContain('2. p2')
    const pacing = clean.slice(clean.indexOf('---PACING_PRINCIPLES---'))
    expect(pacing).not.toContain('\n3. ')
    expect(clean).not.toContain('---END_VOLUME_MAP---')
  })

  it('hook partial trim preserves only codec-valid complete rows', () => {
    const lines = CANONICAL_HOOKS.split('\n')
    const partial = [...lines.slice(0, 3), '| broken |', ''].join('\n')
    const clean = trimPendingHooksToCleanPartial(partial)
    expect(clean).toContain('H001')
    expect(clean).not.toContain('H002')
    expect(clean).not.toContain('broken')
    expect(() => parseHookDocument(clean)).not.toThrow()
    expect(tryCompletePendingHooksSection(clean).complete).toBe(false)
  })

  it('hook partial trim stops before a nonzero generation counter row', () => {
    const parsed = parseHookDocument(CANONICAL_HOOKS).document
    const partial = serializeHookDocument([
      parsed[0]!,
      { ...parsed[1]!, startChapter: 7 },
      parsed[2]!,
    ])
    const clean = trimPendingHooksToCleanPartial(partial)
    expect(clean).toContain('H001')
    expect(clean).not.toContain('H002')
    expect(clean).not.toContain('H003')
  })
})
