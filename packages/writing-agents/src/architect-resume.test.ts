import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import {
  trimToCleanBoundary,
  trimSectionForResume,
  buildResumePrefill,
} from './architect-resume'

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

describe('trimToCleanBoundary', () => {
  it('trims to last paragraph break when available past 50%', () => {
    const raw = '第一段内容。\n\n第二段内容。\n\n第三段开头写到一'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('第一段内容。\n\n第二段内容。')
  })

  it('falls back to Chinese period when no late paragraph break', () => {
    const raw = '这是一个很长的段落。第二句话。第三句写到一半'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('这是一个很长的段落。第二句话。')
  })

  it('handles exclamation and question marks', () => {
    const raw = '角色大喊道！然后他问了一个问题？接下来的内容被截'
    const result = trimToCleanBoundary(raw)
    expect(result).toBe('角色大喊道！然后他问了一个问题？')
  })

  it('returns raw when no clean boundary found', () => {
    const raw = '短文'
    expect(trimToCleanBoundary(raw)).toBe('短文')
  })

  it('returns empty string for empty input', () => {
    expect(trimToCleanBoundary('')).toBe('')
  })
})

describe('buildResumePrefill', () => {
  it('builds prefill with completed sections + trimmed partial', () => {
    const sections = {
      storyFrame: { status: 'complete' as const, content: 'Frame content' },
      volumeMap: { status: 'complete' as const, content: 'Volume content' },
      roles: { status: 'partial' as const, content: '角色描述。第一段写完了。\n\n第二段写到一半被截' },
      bookRules: { status: 'empty' as const, content: '' },
      pendingHooks: { status: 'empty' as const, content: '' },
    }
    const result = buildResumePrefill(sections)

    expect(result).toContain('=== SECTION: story_frame ===')
    expect(result).toContain('Frame content')
    expect(result).toContain('=== SECTION: volume_map ===')
    expect(result).toContain('Volume content')
    expect(result).toContain('=== SECTION: roles ===')
    expect(result).toContain('角色描述。第一段写完了。')
    expect(result).not.toContain('被截')
    expect(result).not.toContain('book_rules')
    expect(result).not.toContain('pending_hooks')
  })

  it('returns empty string when all sections are empty', () => {
    const sections = {
      storyFrame: { status: 'empty' as const, content: '' },
      volumeMap: { status: 'empty' as const, content: '' },
      roles: { status: 'empty' as const, content: '' },
      bookRules: { status: 'empty' as const, content: '' },
      pendingHooks: { status: 'empty' as const, content: '' },
    }
    expect(buildResumePrefill(sections)).toBe('')
  })
})

describe('buildResumePrefill V2', () => {
  it('includes complete SF + volume, omits half JSON codex and later hooks', () => {
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const result = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
        codexEntries: { status: 'partial', content: '[{"id":"c1","kind":"glossary"' },
        pendingHooks: { status: 'complete', content: CANONICAL_HOOKS },
      },
      { mode: 'v2' },
    )

    expect(result).toContain('=== SECTION: story_frame ===')
    expect(result).toContain('---END_STORY_FRAME---')
    expect(result).toContain('=== SECTION: volume_map ===')
    expect(result).toContain('---END_VOLUME_MAP---')
    expect(result).toContain('V001')
    expect(result).not.toContain('codex_entries')
    expect(result).not.toContain('pending_hooks')
    expect(result).not.toContain('H001')
  })

  it('story_frame partial trims to last END_FIELD / END_CARD', () => {
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const cut = sf.indexOf('---END_CARD---') + '---END_CARD---'.length
    const partial = sf.slice(0, cut) + '\n---CARD---\nid: conflict_stakes\n---FIELD coreConflict---\nhalf'
    const cleaned = trimSectionForResume('storyFrame', partial, 'v2')
    expect(cleaned).toContain('---END_CARD---')
    expect(cleaned).not.toContain('half')

    const prefill = buildResumePrefill(
      {
        storyFrame: { status: 'partial', content: partial },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
      },
      { mode: 'v2' },
    )
    expect(prefill).toContain('story_frame')
    expect(prefill).not.toContain('volume_map')
    expect(prefill).not.toContain('V001')
  })

  it('valid complete codex JSON can be the trailing partial/canonical resume piece', () => {
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const json = JSON.stringify([
      { id: 'codex:glossary:ling', kind: 'glossary', name: '灵', data: { fields: { 灵: '气' } } },
    ])
    const result = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
        codexEntries: { status: 'complete', content: json },
        pendingHooks: { status: 'empty', content: '' },
      },
      { mode: 'v2' },
    )
    expect(result).toContain('codex_entries')
    expect(result).toContain('codex:glossary:ling')
    expect(result).toContain('volume_map')
  })

  it('V2 empty mid-order gap stops — later completes are not stitched', () => {
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const result = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'empty', content: '' },
        codexEntries: { status: 'complete', content: '[]' },
        pendingHooks: { status: 'complete', content: CANONICAL_HOOKS },
      },
      { mode: 'v2' },
    )
    expect(result).toContain('story_frame')
    expect(result).not.toContain('codex_entries')
    expect(result).not.toContain('pending_hooks')
    expect(result).not.toContain('H001')
  })

  it('V2 pseudo-complete SF/codex stop — raw fake content is not echoed', () => {
    const fakeSf = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: 'not a real story frame' },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
      },
      { mode: 'v2' },
    )
    expect(fakeSf).toBe('')

    const sf = encodeStoryFrameDocumentV2(fullStory)
    const fakeCodex = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
        codexEntries: { status: 'complete', content: '[{"id":"half"' },
        pendingHooks: { status: 'complete', content: CANONICAL_HOOKS },
      },
      { mode: 'v2' },
    )
    expect(fakeCodex).toContain('story_frame')
    expect(fakeCodex).toContain('volume_map')
    expect(fakeCodex).toContain('V001')
    expect(fakeCodex).not.toContain('codex_entries')
    expect(fakeCodex).not.toContain('[{"id":"half"')
    expect(fakeCodex).not.toContain('pending_hooks')
    expect(fakeCodex).not.toContain('H001')
  })

  it('V2 malformed volume_map / pending_hooks marked complete are not included in prefill', () => {
    const sf = encodeStoryFrameDocumentV2(fullStory)

    const badVolume = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'complete', content: 'Vol.' },
        codexEntries: { status: 'complete', content: '[]' },
        pendingHooks: { status: 'complete', content: CANONICAL_HOOKS },
      },
      { mode: 'v2' },
    )
    expect(badVolume).toContain('story_frame')
    expect(badVolume).not.toContain('volume_map')
    expect(badVolume).not.toContain('Vol.')
    expect(badVolume).not.toContain('codex_entries')
    expect(badVolume).not.toContain('pending_hooks')

    const badHooks = buildResumePrefill(
      {
        storyFrame: { status: 'complete', content: sf },
        volumeMap: { status: 'complete', content: CANONICAL_VOLUME },
        codexEntries: {
          status: 'complete',
          content: JSON.stringify([
            {
              id: 'codex:glossary:g',
              kind: 'glossary',
              name: '灵',
              data: { fields: { 灵: '气' } },
            },
          ]),
        },
        pendingHooks: { status: 'complete', content: 'Hooks.' },
      },
      { mode: 'v2' },
    )
    expect(badHooks).toContain('story_frame')
    expect(badHooks).toContain('volume_map')
    expect(badHooks).toContain('codex_entries')
    expect(badHooks).not.toContain('pending_hooks')
    expect(badHooks).not.toContain('Hooks.')
  })
})
