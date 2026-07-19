import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import {
  SectionBoundaryDetector,
  type SectionCheckpoint,
  type EditableField,
  type StoryFrameFieldCheckpoint,
} from './section-boundary-detector'
import { extractCompletedStoryFrameFields } from './architect-section-complete'

/** Minimal codec-valid volume map for V2 completion expectations. */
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

/** Minimal codec-valid 10-column hook table for V2 completion expectations. */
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

function makeCallbacks() {
  const completed: SectionCheckpoint[] = []
  const partials: Array<{ field: EditableField; buffer: string }> = []
  const semantics: StoryFrameFieldCheckpoint[] = []
  return {
    completed,
    partials,
    semantics,
    callbacks: {
      onSectionComplete: (cp: SectionCheckpoint) => completed.push(cp),
      onPartialUpdate: (field: EditableField, buffer: string) => partials.push({ field, buffer }),
      onSemanticCheckpoint: (cp: StoryFrameFieldCheckpoint) => semantics.push(cp),
    },
  }
}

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

describe('SectionBoundaryDetector', () => {
  it('emits 5 sections from a complete response fed in small chunks', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    const response = [
      '=== SECTION: story_frame ===\n',
      'World setting content here.\n',
      '=== SECTION: volume_map ===\n',
      'Volume outline content.\n',
      '=== SECTION: roles ===\n',
      'Character descriptions.\n',
      '=== SECTION: book_rules ===\n',
      'Rules content.\n',
      '=== SECTION: pending_hooks ===\n',
      'Hooks table here.\n',
    ]
    for (const chunk of response) det.feed(chunk)
    det.flush()

    expect(completed).toHaveLength(5)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('World setting content here.')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[2]!.field).toBe('roles')
    expect(completed[3]!.field).toBe('bookRules')
    expect(completed[4]!.field).toBe('pendingHooks')
    expect(completed[4]!.content).toBe('Hooks table here.')
  })

  it('handles marker split across two chunks', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nContent A.\n=== SECT')
    det.feed('ION: volume_map ===\nContent B.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('Content A.')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Content B.')
  })

  it('flushPartial emits the in-progress section as partial when interrupted', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nComplete frame.\n')
    det.feed('=== SECTION: volume_map ===\nHalf volume...')
    det.flushPartial()

    expect(completed).toHaveLength(1)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(partials).toHaveLength(1)
    expect(partials[0]!.field).toBe('volumeMap')
    expect(partials[0]!.buffer).toBe('Half volume...')
  })

  it('flush (normal end) emits the last section as complete', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\nFrame.\n')
    det.feed('=== SECTION: volume_map ===\nVolume.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Volume.')
  })

  it('emits nothing when no section markers are present', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('Just some random text without markers.')
    det.flush()

    expect(completed).toHaveLength(0)
  })

  it('handles extra whitespace in markers', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('===  SECTION: story_frame  ===\nContent.\n')
    det.feed('===   SECTION: volume_map   ===\nMore.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[1]!.field).toBe('volumeMap')
  })

  it('resume mode: skips already-complete fields', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, {
      alreadyComplete: ['storyFrame', 'volumeMap'],
      activeField: null,
      activeBuffer: '',
    })
    // V1 HEAD: completed only seeded when activeField is set
    expect(det.completedFields()).toEqual([])

    det.feed('=== SECTION: story_frame ===\nPrefilled frame.\n')
    det.feed('=== SECTION: volume_map ===\nPrefilled volume.\n')
    det.feed('=== SECTION: roles ===\nNew roles content.\n')
    det.flush()

    expect(completed).toHaveLength(1)
    expect(completed[0]!.field).toBe('roles')
    expect(completed[0]!.content).toBe('New roles content.')
    // Drain still records closed skip sections into completedFields (HEAD)
    expect(det.completedFields()).toEqual(['storyFrame', 'volumeMap', 'roles'])
    expect(new Set(det.completedFields()).size).toBe(3)
  })

  it('V1 resume with activeField seeds completedFields from alreadyComplete', () => {
    const { callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, {
      alreadyComplete: ['storyFrame'],
      activeField: 'volumeMap',
      activeBuffer: 'Half volume',
    })
    expect(det.completedFields()).toEqual(['storyFrame'])
    expect(det.currentField()).toBe('volumeMap')
  })

  it('V1 inline SECTION marker still splits (non-anchored HEAD regex)', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed(
      '=== SECTION: story_frame ===\nSee === SECTION: volume_map === inline then more.\n',
    )
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'volumeMap'])
    expect(completed[0]!.content).toBe('See')
    expect(completed[1]!.content).toBe('inline then more.')
  })

  it('V1 unknown marker drops textBefore with marker (HEAD discard-to-after-marker)', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed(
      '=== SECTION: story_frame ===\nKeepA\n=== SECTION: not_a_real ===\nLeakB\n=== SECTION: volume_map ===\nVolC\n',
    )
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'volumeMap'])
    // textBefore "KeepA" was discarded with the unknown marker; LeakB attached to story_frame
    expect(completed[0]!.content).toBe('LeakB')
    expect(completed[0]!.content).not.toContain('KeepA')
    expect(completed[1]!.content).toBe('VolC')
  })

  it('currentField and completedFields track state correctly', () => {
    const { callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    expect(det.currentField()).toBeNull()
    expect(det.completedFields()).toEqual([])

    det.feed('=== SECTION: story_frame ===\nContent.\n')
    expect(det.currentField()).toBe('storyFrame')

    det.feed('=== SECTION: volume_map ===\nMore.\n')
    expect(det.currentField()).toBe('volumeMap')
    expect(det.completedFields()).toEqual(['storyFrame'])

    det.flush()
    expect(det.completedFields()).toEqual(['storyFrame', 'volumeMap'])
  })

  it('handles empty section (marker immediately followed by next marker)', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks)

    det.feed('=== SECTION: story_frame ===\n=== SECTION: volume_map ===\nVolume.\n')
    det.flush()

    expect(completed).toHaveLength(2)
    expect(completed[0]!.field).toBe('storyFrame')
    expect(completed[0]!.content).toBe('')
    expect(completed[1]!.field).toBe('volumeMap')
    expect(completed[1]!.content).toBe('Volume.')
  })
})

describe('SectionBoundaryDetector V2', () => {
  it('accepts only four V2 sections; discards unknown bodies until next known', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: roles ===\nShould ignore.\n')
    det.feed('=== SECTION: book_rules ===\nIgnore too.\n')
    det.feed(
      '=== SECTION: codex_entries ===\n[{"id":"codex:glossary:ling","kind":"glossary","name":"灵","data":{"fields":{"灵":"气"}}}]\n',
    )
    det.feed(`=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])
    // Legal section content must stay intact — unknown bodies never splice in.
    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain('V001')
    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain(
      '---END_VOLUME_MAP---',
    )
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('Should ignore')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('Ignore too')
    expect(completed.find((c) => c.field === 'pendingHooks')!.content).toContain('H001')
    expect(det.foundationMode()).toBe('v2')
  })

  it('unknown V2 marker mid-stream does not drop leading legal body into next section', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(
      `=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n=== SECTION: roles ===\njunk-body\n`,
    )
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.flush()

    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain('V001')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).toBe('[]')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('junk-body')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('V001')
  })

  it('fail-closed on duplicate known V2 marker — no further completes', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: volume_map ===\nVol-dup\n')
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'volumeMap'])
    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain('V001')
    expect(completed.some((c) => c.content.includes('Vol-dup'))).toBe(false)
    expect(completed.some((c) => c.field === 'codexEntries')).toBe(false)
  })

  it('fail-closed on out-of-order known V2 marker — skipped section never completes', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame'])
    expect(completed.some((c) => c.field === 'pendingHooks')).toBe(false)
    expect(completed.some((c) => c.field === 'volumeMap')).toBe(false)
  })

  it('V2 resume replay of alreadyComplete prefix does not fail-closed on expectedIndex', () => {
    const { completed, callbacks } = makeCallbacks()
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const det = new SectionBoundaryDetector(
      callbacks,
      {
        alreadyComplete: ['storyFrame', 'volumeMap'],
        activeField: null,
        activeBuffer: '',
      },
      { mode: 'v2' },
    )

    // Prefill replay — must absorb, not trip fail-closed.
    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.feed(`=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['codexEntries', 'pendingHooks'])
    expect(completed.find((c) => c.field === 'pendingHooks')!.content).toContain('H001')
    expect(completed.some((c) => c.field === 'storyFrame')).toBe(false)
    expect(completed.some((c) => c.field === 'volumeMap')).toBe(false)
    // skipFields replay must not duplicate alreadyComplete entries
    expect(det.completedFields()).toEqual([
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])
    expect(new Set(det.completedFields()).size).toBe(det.completedFields().length)
  })

  it('captures Unicode / hyphen unknown SECTION as discard boundary', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: 角色-表 ===\nunicode-junk\n')
    det.feed('=== SECTION: foo-bar ===\nhyphen-junk\n')
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.flush()

    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain('V001')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).toBe('[]')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('unicode-junk')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('hyphen-junk')
    expect(completed.find((c) => c.field === 'volumeMap')!.content).not.toContain('unicode-junk')
  })

  it('does not treat inline SECTION literal inside narrative/JSON as a marker', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const json = JSON.stringify([
      {
        id: 'codex:glossary:note',
        kind: 'glossary',
        name: '注',
        data: { fields: { note: 'inline === SECTION: fake === stays literal' } },
      },
    ])
    // Embed lookalike inside a codec-valid volume field so volume still completes.
    const volumeWithInline = serializeVolumeMapDocument({
      volumes: [1, 2, 3, 4, 5].map((i) => ({
        id: `V00${i}`,
        title: `卷${i}`,
        theme: i === 1 ? 'See === SECTION: fake === inline.' : 't',
        emotionalArc: 'e',
        objective: 'o',
        keyResults: ['a', 'b', 'c'],
        bridgePromise: 'b',
        irreversibleEvent: 'i',
      })),
      pacingPrinciples: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    })

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${volumeWithInline}\n`)
    det.feed(`=== SECTION: codex_entries ===\n${json}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'volumeMap', 'codexEntries'])
    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain(
      '=== SECTION: fake ===',
    )
    expect(completed.find((c) => c.field === 'codexEntries')!.content).toContain(
      '=== SECTION: fake ===',
    )
  })

  it('chunk-split Unicode unknown marker still isolates without leaking', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const blob =
      `=== SECTION: story_frame ===\n${sf}` +
      `=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n` +
      '=== SECTION: 未知-段 ===\njunk\n' +
      '=== SECTION: codex_entries ===\n[]\n'
    for (let i = 0; i < blob.length; i += 5) det.feed(blob.slice(i, i + 5))
    det.flush()

    expect(completed.find((c) => c.field === 'volumeMap')!.content).toContain('V001')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).toBe('[]')
    expect(completed.find((c) => c.field === 'codexEntries')!.content).not.toContain('junk')
  })

  it('emits story_frame card/field semantic checkpoints while streaming', () => {
    const { semantics, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    // Feed first card only in chunks
    const firstCardEnd = sf.indexOf('---END_CARD---') + '---END_CARD---'.length
    const head = sf.slice(0, firstCardEnd)
    det.feed('=== SECTION: story_frame ===\n')
    for (const ch of head) det.feed(ch)

    expect(semantics.length).toBeGreaterThanOrEqual(4)
    expect(semantics[0]!.target).toEqual({
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'theme',
    })
    expect(semantics.map((s) => s.target.field)).toContain('protagonistDirection')
    expect(
      semantics.every(
        (s) =>
          !s.sectionBuffer.includes('=== SECTION: volume_map ===') &&
          !s.sectionBuffer.includes('=== SECTION: codex_entries ==='),
      ),
    ).toBe(true)
  })

  it('does not complete story_frame until full sentinel-v2 document', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const half = sf.slice(0, sf.indexOf('---END_CARD---') + '---END_CARD---'.length)

    det.feed(`=== SECTION: story_frame ===\n${half}`)
    // Standalone marker lines require a leading newline after non-terminated body.
    det.feed(`\n=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['volumeMap'])
    expect(partials.some((p) => p.field === 'storyFrame')).toBe(true)
    expect(completed.some((c) => c.field === 'storyFrame')).toBe(false)
  })

  it('keeps raw codex_entries partial; half JSON never completes on marker switch or flush', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: codex_entries ===\n[{"id":"c1","kind":"glossary","name":"灵"')
    det.feed(`\n=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'pendingHooks',
    ])
    const codexPartial = partials.find((p) => p.field === 'codexEntries')
    expect(codexPartial).toBeTruthy()
    expect(codexPartial!.buffer).toContain('[{"id":"c1"')
    expect(completed.some((c) => c.field === 'codexEntries')).toBe(false)
  })

  it('completes codex_entries only for strict ArchitectCodexEntries JSON array', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const json = JSON.stringify([
      { id: 'codex:glossary:ling', kind: 'glossary', name: '灵', data: { fields: { 灵: '气' } } },
    ])

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed(`=== SECTION: codex_entries ===\n${json}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toContain('codexEntries')
    const entry = completed.find((c) => c.field === 'codexEntries')!
    expect(JSON.parse(entry.content)).toHaveLength(1)
  })

  it('rejects hook kind inside codex_entries (stays partial)', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const bad = JSON.stringify([
      {
        id: 'codex:hook:h1',
        kind: 'hook',
        name: 'hook',
        data: { description: 'x', startChapter: 0 },
      },
    ])

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed(`=== SECTION: codex_entries ===\n${bad}\n`)
    det.flush()

    expect(completed.some((c) => c.field === 'codexEntries')).toBe(false)
    expect(partials.some((p) => p.field === 'codexEntries')).toBe(true)
  })

  it('flushPartial on half codex JSON emits partial only', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: codex_entries ===\n[{"id":')
    det.flushPartial()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'volumeMap'])
    expect(partials.some((p) => p.field === 'codexEntries' && p.buffer.includes('[{"id":'))).toBe(
      true,
    )
  })

  it('chunk-split V2 markers still complete valid sections', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const blob =
      `=== SECTION: story_frame ===\n${sf}` +
      `=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n` +
      '=== SECTION: codex_entries ===\n[]\n' +
      `=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`
    for (let i = 0; i < blob.length; i += 7) det.feed(blob.slice(i, i + 7))
    det.flush()
    expect(completed.map((c) => c.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])
  })

  it('malformed volume_map / pending_hooks stay partial (codec gate)', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)

    det.feed(`=== SECTION: story_frame ===\n${sf}`)
    det.feed('=== SECTION: volume_map ===\nVol.\n')
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.feed('=== SECTION: pending_hooks ===\nHooks.\n')
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['storyFrame', 'codexEntries'])
    expect(completed.some((c) => c.field === 'volumeMap')).toBe(false)
    expect(completed.some((c) => c.field === 'pendingHooks')).toBe(false)
    expect(partials.some((p) => p.field === 'volumeMap' && p.buffer.includes('Vol.'))).toBe(true)
    expect(partials.some((p) => p.field === 'pendingHooks' && p.buffer.includes('Hooks.'))).toBe(
      true,
    )
  })

  it('accepts CRLF V2 marker and codec line endings canonically', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const blob = [
      '=== SECTION: story_frame ===',
      encodeStoryFrameDocumentV2(fullStory),
      '=== SECTION: volume_map ===',
      CANONICAL_VOLUME,
      '=== SECTION: codex_entries ===',
      '[]',
      '=== SECTION: pending_hooks ===',
      CANONICAL_HOOKS,
    ].join('\n').replace(/\n/g, '\r\n')
    det.feed(blob)
    det.flush()
    expect(completed.map((c) => c.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])
  })

  it('does not consume an end-of-chunk marker candidate before its line terminates', () => {
    const { completed, partials, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(callbacks, undefined, { mode: 'v2' })
    const sf = encodeStoryFrameDocumentV2(fullStory)
    det.feed(`=== SECTION: story_frame ===\n${sf}\n=== SECTION: volume_map ===`)
    expect(det.currentField()).toBe('storyFrame')

    det.feed(' suffix makes this a narrative line\n')
    det.flush()
    expect(completed.some((c) => c.field === 'volumeMap')).toBe(false)
    expect(partials.some((p) => p.field === 'storyFrame')).toBe(true)
  })

  it('fails closed when a skipped replay section appears again after new output begins', () => {
    const { completed, callbacks } = makeCallbacks()
    const det = new SectionBoundaryDetector(
      callbacks,
      {
        alreadyComplete: ['storyFrame', 'volumeMap'],
        activeField: null,
        activeBuffer: '',
      },
      { mode: 'v2' },
    )
    const sf = encodeStoryFrameDocumentV2(fullStory)
    det.feed(`=== SECTION: story_frame ===\n${sf}\n`)
    det.feed(`=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.feed('=== SECTION: codex_entries ===\n[]\n')
    det.feed(`=== SECTION: story_frame ===\n${sf}\n`)
    det.feed(`=== SECTION: pending_hooks ===\n${CANONICAL_HOOKS}\n`)
    det.flush()

    expect(completed.map((c) => c.field)).toEqual(['codexEntries'])
    expect(completed.some((c) => c.field === 'pendingHooks')).toBe(false)
  })

  it('resume seeds saved Story Frame semantic keys without re-emitting them', () => {
    const { completed, semantics, callbacks } = makeCallbacks()
    const sf = encodeStoryFrameDocumentV2(fullStory)
    const cut = sf.indexOf('---END_CARD---') + '---END_CARD---'.length
    const savedPrefix = sf.slice(0, cut)
    expect(extractCompletedStoryFrameFields(savedPrefix)).toHaveLength(4)
    expect(extractCompletedStoryFrameFields(sf)).toHaveLength(12)
    const det = new SectionBoundaryDetector(
      callbacks,
      {
        alreadyComplete: [],
        activeField: 'storyFrame',
        activeBuffer: savedPrefix,
      },
      { mode: 'v2' },
    )

    expect(semantics).toEqual([])
    det.feed(`${sf.slice(cut)}\n=== SECTION: volume_map ===\n${CANONICAL_VOLUME}\n`)
    det.flush()

    expect(completed.some((checkpoint) => checkpoint.field === 'storyFrame')).toBe(true)
    expect(semantics.length).toBeGreaterThan(0)
    expect(semantics.every((checkpoint) => checkpoint.target.cardId !== 'theme_tone')).toBe(
      true,
    )
  })
})
