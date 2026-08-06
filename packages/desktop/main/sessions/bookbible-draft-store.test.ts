import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SynopsisCandidateSetRead } from '@muses/writing-contracts'
import { BookBibleDraftStore, type BookBibleDraft, normalizeBookBibleDraft } from './bookbible-draft-store'

const makeDraft = (i: number, overrides: Partial<BookBibleDraft> = {}): BookBibleDraft => ({
  index: i,
  architectOutput: {
    storyFrame: `frame-${i}`,
    volumeMap: `map-${i}`,
    roles: `roles-${i}`,
    bookRules: `rules-${i}`,
    pendingHooks: `hooks-${i}`,
  },
  auditReport: null,
  status: 'pending',
  createdAt: '2026-05-25T00:00:00.000Z',
  ...overrides,
})

const makeV2Draft = (
  i: number,
  overrides: Partial<BookBibleDraft> = {},
): BookBibleDraft => ({
  index: i,
  architectOutput: {
    schemaVersion: 2,
    story_frame: `frame-v2-${i}`,
    volume_map: `map-v2-${i}`,
    codex_entries: [
      {
        id: `codex:glossary:term-${i}`,
        kind: 'glossary',
        name: `术语 ${i}`,
        data: { fields: { definition: `定义 ${i}` } },
      },
    ],
    pending_hooks: `hooks-v2-${i}`,
  },
  auditReport: null,
  status: 'pending',
  createdAt: '2026-05-25T00:00:00.000Z',
  ...overrides,
})

const openingContractFixture = {
  schemaVersion: 1 as const,
  startChapter: 1 as const,
  endChapter: 3,
  promises: [
    {
      id: 'title',
      kind: 'title-explanation' as const,
      claim: '书名在开篇得到解释',
      architectureRefs: ['story_frame.cards[0].theme'],
      proofCriteria: ['正文解释书名'],
      dueByChapter: 1,
      targetStatus: 'introduced' as const,
    },
    {
      id: 'crisis',
      kind: 'crisis' as const,
      claim: '核心危机进入正文',
      architectureRefs: ['story_frame.cards[1].stakes'],
      proofCriteria: ['正文展示危机'],
      dueByChapter: 1,
      targetStatus: 'demonstrated' as const,
    },
    {
      id: 'cheat',
      kind: 'cheat-mechanism' as const,
      claim: '金手指机制得到演示',
      architectureRefs: ['codex_entries[0]'],
      proofCriteria: ['正文演示一次机制'],
      dueByChapter: 2,
      targetStatus: 'demonstrated' as const,
    },
    {
      id: 'hook',
      kind: 'serial-hook' as const,
      claim: '追读钩子完成落点',
      architectureRefs: ['pending_hooks.H001'],
      proofCriteria: ['正文留下未解问题'],
      dueByChapter: 3,
      targetStatus: 'established' as const,
    },
  ],
}

const v2CandidateSet: Extract<SynopsisCandidateSetRead, { schemaVersion: 2 }> = {
  schemaVersion: 2 as const,
  candidates: [
    {
      id: 'A' as const,
      presentation: 'scene' as const,
      text: 'V2 candidate A',
      coverage: {
        titleExplanation: 'title A',
        crisis: 'crisis A',
        cheatMechanism: 'cheat A',
        hook: 'hook A',
      },
    },
    {
      id: 'B' as const,
      presentation: 'progression' as const,
      text: 'V2 candidate B',
      coverage: {
        titleExplanation: 'title B',
        crisis: 'crisis B',
        cheatMechanism: 'cheat B',
        hook: 'hook B',
      },
    },
    {
      id: 'C' as const,
      presentation: 'reaction' as const,
      text: 'V2 candidate C',
      coverage: {
        titleExplanation: 'title C',
        crisis: 'crisis C',
        cheatMechanism: 'cheat C',
        hook: 'hook C',
      },
    },
  ],
}

function v3CandidateSet(digest = 'sha256:workset') {
  const candidate = (id: 'A' | 'B' | 'C', index: number) => {
    const focusRef = `ref:${index}:focus`
    return {
      id,
      text: `V3 candidate ${id}`,
      focusOrder: [focusRef],
      coverage: {
        titleExplanation: { quote: `title ${id}`, itemRefs: [focusRef] },
        crisis: { quote: `crisis ${id}`, itemRefs: [focusRef] },
        cheatMechanism: { quote: `cheat ${id}`, itemRefs: [focusRef] },
        hook: { quote: `hook ${id}`, itemRefs: [focusRef] },
      },
    }
  }
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: 'synopsis-workset@3.0.0',
      sourceRevisionRefs: ['book:1', 'draft:1:revision:1'],
      worksetDigest: digest,
    },
    candidates: [candidate('A', 0), candidate('B', 1), candidate('C', 2)] as [
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
    ],
  }
}

function v3Workset(digest = 'sha256:workset') {
  return {
    compilerVersion: 'synopsis-workset@3.0.0',
    sourceRevisionRefs: ['book:1', 'draft:1:revision:1'],
    worksetDigest: digest,
    items: [0, 1, 2].map((index) => ({
      ref: `ref:${index}:focus`,
      kind: 'story-frame' as const,
      source: 'story-frame' as const,
      label: `焦点 ${index + 1}`,
      text: `公开依据 ${index + 1}`,
      visibility: 'public' as const,
      coverageBases: [
        'titleExplanation' as const,
        'crisis' as const,
        'cheatMechanism' as const,
        'hook' as const,
      ],
      provenance: {
        sourceRevisionRef: 'draft:1:revision:1',
        path: `story_frame.cards[${index}]`,
      },
    })),
  }
}

function writeRawWorkingSidecar(
  bookRoot: string,
  index: number,
  input: {
    baseRevision: number
    content: unknown
    dirtyFields: string[]
  },
): void {
  const dir = join(bookRoot, '.swarm', 'bookbible-drafts')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, `draft-${index}.working.json`),
    `${JSON.stringify({
      ...input,
      updatedAt: '2026-07-19T00:00:00.000Z',
      clientSessionId: 'persisted-fixture',
      saveSeq: 1,
    }, null, 2)}\n`,
    'utf8',
  )
}

describe('BookBibleDraftStore', () => {
  let tmp: string
  let store: BookBibleDraftStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-'))
    store = new BookBibleDraftStore()
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('list on empty book returns nextIndex=1, finalIndex=null, no drafts', () => {
    const idx = store.list(tmp)
    expect(idx).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
  })

  it('write + read round-trip', () => {
    const d = makeDraft(1)
    store.write(tmp, d)
    const read = store.read(tmp, 1)
    expect(read).toMatchObject(d)
    expect(read?.revisions).toHaveLength(1)
    expect(read?.activeRevision).toBe(1)
    const idx = store.list(tmp)
    expect(idx.drafts).toHaveLength(1)
    expect(idx.drafts[0]!.index).toBe(1)
    expect(idx.nextIndex).toBe(2)
  })

  it('reads audited multi-revision V1 drafts when an older revision embeds rawResponse', () => {
    // Real draft-6 shape: only revisions[0].content carried legacy rawResponse;
    // strict FoundationDraft parse used to null the whole draft on open.
    const dir = join(tmp, '.swarm', 'bookbible-drafts')
    mkdirSync(dir, { recursive: true })
    const legacyBody = {
      storyFrame: 'legacy-frame',
      volumeMap: 'legacy-map',
      roles: 'legacy-roles',
      bookRules: 'legacy-rules',
      pendingHooks: 'legacy-hooks',
    }
    const activeBody = {
      storyFrame: 'active-frame',
      volumeMap: 'active-map',
      roles: 'active-roles',
      bookRules: 'active-rules',
      pendingHooks: 'active-hooks',
    }
    const auditReport = {
      passed: true,
      totalScore: 80,
      dimensions: [{ name: '核心冲突', score: 80, feedback: 'ok' }],
      overallFeedback: 'ok',
    }
    const middle = Array.from({ length: 4 }, (_, offset) => ({
      version: offset + 2,
      label: `r${offset + 2}`,
      content: legacyBody,
      createdAt: '2026-05-25T00:10:00.000Z',
      source: 'manual' as const,
    }))
    writeFileSync(
      join(dir, 'draft-6.json'),
      `${JSON.stringify({
        index: 6,
        status: 'audited',
        createdAt: '2026-05-25T00:00:00.000Z',
        activeRevision: 6,
        architectOutput: activeBody,
        auditReport,
        revisions: [
          {
            version: 1,
            label: '初稿',
            content: {
              ...legacyBody,
              rawResponse: '=== SECTION: story_frame ===\nlegacy raw',
            },
            createdAt: '2026-05-25T00:00:00.000Z',
            source: 'architect',
          },
          ...middle,
          {
            version: 6,
            label: '当前',
            content: activeBody,
            createdAt: '2026-05-25T01:00:00.000Z',
            source: 'manual',
            auditReport,
          },
        ],
      }, null, 2)}\n`,
      'utf8',
    )

    const draft = store.read(tmp, 6)
    expect(draft).not.toBeNull()
    expect(draft!.status).toBe('audited')
    expect(draft!.activeRevision).toBe(6)
    expect(draft!.revisions).toHaveLength(6)
    expect(draft!.architectOutput).toMatchObject(activeBody)
    expect(draft!.revisions![5]).toMatchObject({
      version: 6,
      content: activeBody,
    })
    const first = draft!.revisions!.find((revision) => revision.version === 1)!
    expect(first.content).toEqual(legacyBody)
    expect(first.content).not.toHaveProperty('rawResponse')

    // list + update round-trip: re-persist normalized draft so index tracks it
    store.write(tmp, draft!)
    const listed = store.list(tmp)
    expect(listed.drafts.map((entry) => entry.index)).toContain(6)
    expect(listed.drafts.find((entry) => entry.index === 6)).toMatchObject({
      index: 6,
      status: 'audited',
      auditPassed: true,
    })

    const updated = store.update(tmp, 6, {
      status: 'pending',
      auditReport: null,
    })
    expect(updated.revisions).toHaveLength(6)
    expect(updated.activeRevision).toBe(6)
    expect(updated.architectOutput).toMatchObject(activeBody)
    const reloaded = store.read(tmp, 6)
    expect(reloaded).not.toBeNull()
    expect(reloaded!.revisions).toHaveLength(6)
    expect(reloaded!.revisions!.find((revision) => revision.version === 1)!.content)
      .toEqual(legacyBody)
    expect(reloaded!.revisions!.find((revision) => revision.version === 1)!.content)
      .not.toHaveProperty('rawResponse')
    expect(store.list(tmp).drafts.find((entry) => entry.index === 6)?.status)
      .toBe('pending')
  })

  it('still rejects non-string rawResponse on a V1 revision', () => {
    expect(() => normalizeBookBibleDraft({
      index: 1,
      status: 'pending',
      createdAt: '2026-05-25T00:00:00.000Z',
      architectOutput: {
        storyFrame: 'f',
        volumeMap: 'm',
        roles: 'r',
        bookRules: 'br',
        pendingHooks: 'h',
      },
      auditReport: null,
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content: {
          storyFrame: 'f',
          volumeMap: 'm',
          roles: 'r',
          bookRules: 'br',
          pendingHooks: 'h',
          rawResponse: 123,
        },
        createdAt: '2026-05-25T00:00:00.000Z',
        source: 'architect',
      }],
    })).toThrow(/rawResponse must be a string/)
  })

  it('write multiple drafts increments nextIndex monotonically', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2))
    store.write(tmp, makeDraft(3))
    expect(store.list(tmp).nextIndex).toBe(4)
    expect(store.list(tmp).drafts).toHaveLength(3)
  })

  it('update merges patch', () => {
    store.write(tmp, makeDraft(1))
    const updated = store.update(tmp, 1, {
      status: 'audited',
      auditReport: {
        passed: true,
        totalScore: 85,
        dimensions: [{ name: '核心冲突', score: 85, feedback: 'ok' }],
        overallFeedback: 'good',
      },
    })
    expect(updated.status).toBe('audited')
    expect(updated.auditReport?.passed).toBe(true)
    const idx = store.list(tmp)
    expect(idx.drafts[0]!.status).toBe('audited')
    expect(idx.drafts[0]!.auditPassed).toBe(true)
    expect(idx.drafts[0]!.auditTotalScore).toBe(85)
  })

  it('markFinal demotes prior final to superseded', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2))
    store.markFinal(tmp, 1)
    expect(store.list(tmp).finalIndex).toBe(1)
    expect(store.read(tmp, 1)?.status).toBe('final')

    store.markFinal(tmp, 2)
    expect(store.list(tmp).finalIndex).toBe(2)
    expect(store.read(tmp, 2)?.status).toBe('final')
    expect(store.read(tmp, 1)?.status).toBe('superseded')
  })

  it('markFinal throws when target draft is not readable (missing/corrupt)', () => {
    store.write(tmp, makeDraft(1))
    // read() returns undefined for both missing and unreadable drafts, so
    // markFinal reports the broader "not readable" (set in 647c5144 harden).
    expect(() => store.markFinal(tmp, 99)).toThrow(/not readable/)
  })

  it('parentIndex preserved across update', () => {
    store.write(tmp, makeDraft(1))
    store.write(tmp, makeDraft(2, { status: 'manual-edit', parentIndex: 1 }))
    const updated = store.update(tmp, 2, { status: 'audited' })
    expect(updated.parentIndex).toBe(1)
  })

  describe('explicit V1 → V2 foundation upgrade planning', () => {
    it('preserves the V1 source as superseded and creates a blank stalled V2 checkpoint without writing', () => {
      store.write(tmp, makeDraft(1, { status: 'audited' }))

      const plan = store.planFoundationV2Upgrade(tmp, 1, {
        createdAt: '2026-07-23T00:00:00.000Z',
        runId: 'foundation-v2-upgrade',
      })

      expect(plan.sourceDraftIndex).toBe(1)
      expect(plan.draftIndex).toBe(2)
      // Planning is deliberately pure: the enclosing BookTransaction owns the write.
      expect(store.read(tmp, 1)?.status).toBe('audited')

      const file = (suffix: string): unknown => {
        const record = plan.files.find((candidate) => candidate.path.endsWith(suffix))
        expect(record).toBeDefined()
        return JSON.parse(record!.content)
      }
      expect(file('draft-1.json')).toMatchObject({ index: 1, status: 'superseded' })
      expect(file('draft-2.json')).toMatchObject({
        index: 2,
        status: 'generating',
        architectOutput: {
          schemaVersion: 2,
          story_frame: '',
          volume_map: '',
          codex_entries: [],
          pending_hooks: '',
        },
      })
      expect(file('draft-2.progress.json')).toMatchObject({
        schemaVersion: 2,
        draftIndex: 2,
        activeField: null,
        stalled: true,
      })
      expect(file('index.json')).toMatchObject({
        finalIndex: null,
        nextIndex: 3,
        drafts: [
          { index: 1, status: 'superseded' },
          { index: 2, status: 'generating' },
        ],
      })
    })

    it('accepts a stalled V1 checkpoint but refuses an actively generating source', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'live-run')
      expect(() => store.planFoundationV2Upgrade(tmp, 1, {
        createdAt: '2026-07-23T00:00:00.000Z',
        runId: 'foundation-v2-upgrade',
      })).toThrow(/discard or finish the generating V1 draft first/)

      store.updateProgress(tmp, 1, { stalled: true })
      expect(() => store.planFoundationV2Upgrade(tmp, 1, {
        createdAt: '2026-07-23T00:00:00.000Z',
        runId: 'foundation-v2-upgrade',
      })).not.toThrow()
    })
  })

  describe('BookBibleDraftStore.deletePending (B10)', () => {
    let tmp: string
    let store: BookBibleDraftStore

    beforeEach(() => {
      tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-del-'))
      store = new BookBibleDraftStore()
    })

    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true })
    })

    it('deletes a pending draft + removes from index', () => {
      store.write(tmp, makeDraft(1))
      expect(store.read(tmp, 1)).not.toBeNull()
      store.deletePending(tmp, 1)
      expect(store.read(tmp, 1)).toBeNull()
      const idx = store.list(tmp)
      expect(idx.drafts).toHaveLength(0)
      // nextIndex rewinds if the deleted index was the latest
      expect(idx.nextIndex).toBe(1)
    })

    it('rewinds nextIndex only when deleting the latest pending', () => {
      store.write(tmp, makeDraft(1, { status: 'audited' }))
      store.write(tmp, makeDraft(2))  // pending
      store.deletePending(tmp, 2)
      const idx = store.list(tmp)
      expect(idx.drafts).toHaveLength(1)
      expect(idx.drafts[0]!.index).toBe(1)
      expect(idx.nextIndex).toBe(2)  // rewound from 3 to 2
    })

    it('does not rewind nextIndex when deleting a non-latest pending', () => {
      // Edge case: caller deletes index N when N < nextIndex - 1.
      // (In practice case-b only deletes the latest, but guard the contract.)
      store.write(tmp, makeDraft(1))                     // pending
      store.write(tmp, makeDraft(2, { status: 'audited' }))
      store.write(tmp, makeDraft(3))                     // pending
      // Force-delete draft 1 (pending). nextIndex should NOT rewind below 4.
      store.deletePending(tmp, 1)
      const idx = store.list(tmp)
      expect(idx.nextIndex).toBe(4)  // unchanged
    })

    it('throws when draft does not exist', () => {
      expect(() => store.deletePending(tmp, 99)).toThrow(/not found/)
    })

    it('throws when draft status is not pending (audited)', () => {
      store.write(tmp, makeDraft(1, { status: 'audited' }))
      expect(() => store.deletePending(tmp, 1)).toThrow(/non-pending/)
    })

    it('throws when draft status is final', () => {
      store.write(tmp, makeDraft(1))
      store.markFinal(tmp, 1)
      expect(() => store.deletePending(tmp, 1)).toThrow(/non-pending/)
    })
  })

  describe('Sidecar (DraftProgress)', () => {
    it('createProgress + readProgress round-trip', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      const p = store.createProgress(tmp, 1, 'run-abc')
      expect(p.runId).toBe('run-abc')
      expect(p.sections.storyFrame.status).toBe('empty')

      const read = store.readProgress(tmp, 1)
      expect(read).not.toBeNull()
      expect(read!.draftIndex).toBe(1)
    })

    it('updateProgress merges and uses unique tmp', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      store.updateProgress(tmp, 1, {
        activeField: 'storyFrame',
        rawPartial: 'half content',
      })
      const read = store.readProgress(tmp, 1)
      expect(read!.activeField).toBe('storyFrame')
      expect(read!.rawPartial).toBe('half content')
    })

    it('read hydrates sectionProgress from sidecar', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      store.updateProgress(tmp, 1, {
        sections: {
          storyFrame: { status: 'complete', content: 'Full frame' },
          volumeMap: { status: 'partial', content: 'Half map' },
          roles: { status: 'empty', content: '' },
          bookRules: { status: 'empty', content: '' },
          pendingHooks: { status: 'empty', content: '' },
        },
      })

      const draft = store.read(tmp, 1)
      expect(draft!.sectionProgress).toEqual({
        storyFrame: 'complete',
        volumeMap: 'partial',
        roles: 'empty',
        bookRules: 'empty',
        pendingHooks: 'empty',
      })
      expect(draft!.architectOutput.storyFrame).toBe('Full frame')
      expect(draft!.architectOutput.volumeMap).toBe('Half map')
      expect(draft!.architectOutput.roles).toBe('roles-1')
    })

    it('V1 generating read projects complete progress into architectOutput and active revision', () => {
      // Real draft-7 shape: empty persisted shell + complete stalled progress sidecar.
      // Workshop prefers revisions[active].content, so hydration must fill both.
      const hooksTable = [
        '| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        '| H001 | test hook | mystery | planted | 0 | 0 | payoff | mid-arc | true | note |',
      ].join('\n')
      store.write(tmp, makeDraft(1, {
        status: 'generating',
        architectOutput: {
          storyFrame: '',
          volumeMap: '',
          roles: '',
          bookRules: '',
          pendingHooks: '',
        },
      }))
      store.createProgress(tmp, 1, 'run-draft7')
      store.updateProgress(tmp, 1, {
        stalled: true,
        sections: {
          storyFrame: {
            status: 'complete',
            content: 'Hydrated story frame',
            completedAt: '2026-07-21T11:37:27.278Z',
          },
          volumeMap: {
            status: 'complete',
            content: 'Hydrated volume map',
            completedAt: '2026-07-21T11:40:30.987Z',
          },
          roles: {
            status: 'complete',
            content: 'Hydrated roles',
            completedAt: '2026-07-21T12:02:12.526Z',
          },
          bookRules: {
            status: 'complete',
            content: 'Hydrated rules',
            completedAt: '2026-07-21T12:32:52.527Z',
          },
          pendingHooks: {
            status: 'complete',
            content: hooksTable,
            completedAt: '2026-07-21T12:33:30.541Z',
          },
        },
      })

      const draft = store.read(tmp, 1)!
      expect(draft.stalled).toBe(true)
      expect(draft.architectOutput.storyFrame).toBe('Hydrated story frame')
      expect(draft.architectOutput.pendingHooks).toContain('H001')
      expect(draft.architectOutput.pendingHooks).toMatch(/hook_id.*description.*type/)

      const active = draft.revisions?.find((revision) => revision.version === draft.activeRevision)
      expect(active?.content).toMatchObject({
        storyFrame: 'Hydrated story frame',
        volumeMap: 'Hydrated volume map',
        roles: 'Hydrated roles',
        bookRules: 'Hydrated rules',
      })
      expect(active?.content.pendingHooks).toBe(hooksTable)
      expect(active?.label).toBe('初稿')
      expect(active?.source).toBe('architect')

      // Durable file stays the empty shell — hydration is read-view only.
      const persisted = JSON.parse(
        readFileSync(join(tmp, '.swarm', 'bookbible-drafts', 'draft-1.json'), 'utf8'),
      ) as BookBibleDraft
      expect(persisted.architectOutput).toMatchObject({
        storyFrame: '',
        volumeMap: '',
        roles: '',
        bookRules: '',
        pendingHooks: '',
      })
    })

    it('foldProgress refuses when any section is incomplete', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      store.updateProgress(tmp, 1, {
        sections: {
          storyFrame: { status: 'complete', content: 'Full frame', completedAt: '2026-06-14T00:00:00Z' },
          volumeMap: { status: 'complete', content: 'Full map', completedAt: '2026-06-14T00:01:00Z' },
          roles: { status: 'partial', content: 'Half roles' },
          bookRules: { status: 'empty', content: '' },
          pendingHooks: { status: 'empty', content: '' },
        },
      })

      expect(() => store.foldProgress(tmp, 1)).toThrow(/sections not complete/)
      expect(store.read(tmp, 1)!.status).toBe('generating')
      expect(store.readProgress(tmp, 1)).not.toBeNull()
    })

    it('foldProgress copies complete sections into draft and deletes sidecar', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      store.updateProgress(tmp, 1, {
        sections: {
          storyFrame: { status: 'complete', content: 'Full frame', completedAt: '2026-06-14T00:00:00Z' },
          volumeMap: { status: 'complete', content: 'Full map', completedAt: '2026-06-14T00:01:00Z' },
          roles: { status: 'complete', content: 'Full roles', completedAt: '2026-06-14T00:02:00Z' },
          bookRules: { status: 'complete', content: 'Full rules', completedAt: '2026-06-14T00:03:00Z' },
          pendingHooks: { status: 'complete', content: 'Full hooks', completedAt: '2026-06-14T00:04:00Z' },
        },
      })
      store.foldProgress(tmp, 1)

      const draft = store.read(tmp, 1)
      expect(draft!.architectOutput.storyFrame).toBe('Full frame')
      expect(draft!.architectOutput.volumeMap).toBe('Full map')
      expect(draft!.architectOutput.roles).toBe('Full roles')
      expect(draft!.architectOutput.bookRules).toBe('Full rules')
      expect(draft!.architectOutput.pendingHooks).toBe('Full hooks')
      expect(draft!.status).toBe('pending')
      expect(store.readProgress(tmp, 1)).toBeNull()
    })

    it('hydrates and folds the exact four V2 sections with strict Codex JSON', () => {
      store.write(tmp, makeV2Draft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-v2', 2)
      store.updateProgress(tmp, 1, {
        openingContract: openingContractFixture,
        synopsisSubmission: {
          text: 'Full synopsis V2',
          coverage: {
            titleExplanation: '书名证据',
            crisis: '危机证据',
            cheatMechanism: '金手指证据',
            hook: '钩子证据',
          },
        },
        sections: {
          storyFrame: { status: 'complete', content: 'Full frame V2' },
          volumeMap: { status: 'complete', content: 'Full map V2' },
          codexEntries: {
            status: 'complete',
            content: JSON.stringify([
              {
                id: 'codex:glossary:new-term',
                kind: 'glossary',
                name: '新术语',
                data: { fields: { definition: '新定义' } },
              },
            ]),
          },
          pendingHooks: { status: 'complete', content: 'Full hooks V2' },
        },
      })

      const generating = store.read(tmp, 1)
      expect(generating?.sectionProgress).toEqual({
        storyFrame: 'complete',
        volumeMap: 'complete',
        codexEntries: 'complete',
        pendingHooks: 'complete',
      })
      expect(generating?.sectionBuffers?.codexEntries).toContain('new-term')

      store.foldProgress(tmp, 1)
      const folded = store.read(tmp, 1)
      expect(folded?.architectOutput).toEqual({
        schemaVersion: 2,
        synopsis: 'Full synopsis V2',
        opening_contract: openingContractFixture,
        story_frame: 'Full frame V2',
        volume_map: 'Full map V2',
        codex_entries: [
          {
            id: 'codex:glossary:new-term',
            kind: 'glossary',
            name: '新术语',
            data: { fields: { definition: '新定义' } },
          },
        ],
        pending_hooks: 'Full hooks V2',
      })
      expect('roles' in folded!.architectOutput).toBe(false)
      expect(store.readProgress(tmp, 1)).toBeNull()
    })

    it('fails loud on generating V2/V1 progress mismatch instead of returning null', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-mismatch', 2)
      store.updateProgress(tmp, 1, {
        sections: {
          storyFrame: { status: 'complete', content: 'Frame V2' },
          volumeMap: { status: 'empty', content: '' },
          codexEntries: { status: 'empty', content: '' },
          pendingHooks: { status: 'empty', content: '' },
        },
      })

      expect(() => store.read(tmp, 1)).toThrow(
        /progress hydration failed for generating draft 1/,
      )
    })

    it('still returns null for missing drafts', () => {
      expect(store.read(tmp, 99)).toBeNull()
    })

    it('validates V2 semantic checkpoints instead of trusting persisted casts', () => {
      store.write(tmp, makeV2Draft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-v2', 2)
      store.updateProgress(tmp, 1, {
        semanticCheckpoints: [{
          target: {
            section: 'story_frame',
            cardId: 'theme_tone',
            field: 'theme',
          },
          value: '成长',
          sectionBuffer: 'buffer',
          completedAt: '2026-07-19T00:00:00.000Z',
        }],
      })
      expect(store.readProgress(tmp, 1)).toMatchObject({
        schemaVersion: 2,
        semanticCheckpoints: [{ value: '成长' }],
      })

      expect(() => store.updateProgress(tmp, 1, {
        semanticCheckpoints: [{
          target: {
            section: 'story_frame',
            cardId: 'theme_tone',
            field: 'objective',
          },
          value: 'invalid pair',
          sectionBuffer: 'buffer',
          completedAt: '2026-07-19T00:00:00.000Z',
        } as never],
      })).toThrow()
    })

    it('rejects cross-version dirty fields in working sidecars', () => {
      store.write(tmp, makeV2Draft(1))
      expect(() => store.writeWorkingSidecar(tmp, 1, {
        baseRevision: 1,
        content: makeV2Draft(1).architectOutput,
        dirtyFields: ['roles'],
        updatedAt: '2026-07-19T00:00:00.000Z',
        clientSessionId: 'session-v2',
        saveSeq: 1,
      })).toThrow(/another foundation version/)

      store.writeWorkingSidecar(tmp, 1, {
        baseRevision: 1,
        content: makeV2Draft(1).architectOutput,
        dirtyFields: ['codexEntries'],
        updatedAt: '2026-07-19T00:00:00.000Z',
        clientSessionId: 'session-v2',
        saveSeq: 1,
      })
      expect(store.readWorkingSidecar(tmp, 1)?.dirtyFields).toEqual(['codexEntries'])
    })

    it('reads a legacy sidecar as V2 and persists both independent lanes on first write', () => {
      store.write(tmp, makeV2Draft(1))
      writeRawWorkingSidecar(tmp, 1, {
        baseRevision: 1,
        content: makeV2Draft(1).architectOutput,
        dirtyFields: [],
      })

      const legacy = store.readWorkingSidecar(tmp, 1)
      expect(legacy).toMatchObject({ schemaVersion: 2 })
      expect(legacy?.synopsisLane).toBeUndefined()

      store.writeWorkingSidecar(tmp, 1, {
        ...legacy!,
        saveSeq: 2,
        synopsisLane: {
          checkpointVersion: 3,
          checkpointText: 'checkpoint',
          workingText: 'working',
          generationOriginText: 'origin',
        },
      })

      const restored = store.readWorkingSidecar(tmp, 1)
      expect(restored).toMatchObject({
        schemaVersion: 2,
        synopsisLane: {
          checkpointVersion: 3,
          checkpointText: 'checkpoint',
          workingText: 'working',
          generationOriginText: 'origin',
        },
      })
      const persisted = JSON.parse(readFileSync(
        join(tmp, '.swarm', 'bookbible-drafts', 'draft-1.working.json'),
        'utf8',
      )) as Record<string, unknown>
      expect(persisted.schemaVersion).toBe(2)
    })

    it('rejects persisted working sidecars whose content version differs from the base revision', () => {
      store.write(tmp, makeDraft(1))
      writeRawWorkingSidecar(tmp, 1, {
        baseRevision: 1,
        content: makeV2Draft(1).architectOutput,
        dirtyFields: ['codexEntries'],
      })

      expect(store.readWorkingSidecar(tmp, 1)).toBeNull()
      expect(store.list(tmp).drafts[0]?.hasWorkingDraft).toBe(false)

      store.write(tmp, makeV2Draft(2))
      writeRawWorkingSidecar(tmp, 2, {
        baseRevision: 1,
        content: makeDraft(2).architectOutput,
        dirtyFields: ['roles'],
      })

      expect(store.readWorkingSidecar(tmp, 2)).toBeNull()
      expect(store.list(tmp).drafts[1]?.hasWorkingDraft).toBe(false)
    })

    it('rejects a persisted working sidecar without its exact base revision', () => {
      store.write(tmp, makeDraft(1))
      writeRawWorkingSidecar(tmp, 1, {
        baseRevision: 99,
        content: makeDraft(1).architectOutput,
        dirtyFields: ['roles'],
      })

      expect(store.readWorkingSidecar(tmp, 1)).toBeNull()
      expect(store.list(tmp).drafts[0]?.hasWorkingDraft).toBe(false)
    })

    it('reconcileOnStartup finds orphaned progress files and marks drafts stalled', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      store.write(tmp, makeDraft(2, { status: 'generating' }))
      store.createProgress(tmp, 2, 'run-def')

      const stalled = store.reconcileOnStartup(tmp)
      expect(stalled).toEqual([1, 2])
      expect(store.read(tmp, 1)!.stalled).toBe(true)
      expect(store.read(tmp, 2)!.stalled).toBe(true)
    })

    it('deleteProgress removes sidecar file', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')
      expect(store.readProgress(tmp, 1)).not.toBeNull()
      store.deleteProgress(tmp, 1)
      expect(store.readProgress(tmp, 1)).toBeNull()
    })

    it('deleteGenerating removes generating draft and sidecar', () => {
      store.write(tmp, makeDraft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-abc')

      store.deleteGenerating(tmp, 1)

      expect(store.read(tmp, 1)).toBeNull()
      expect(store.readProgress(tmp, 1)).toBeNull()
      expect(store.list(tmp)).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
    })

    it('deleteGenerating refuses non-generating drafts', () => {
      store.write(tmp, makeDraft(1, { status: 'pending' }))

      expect(() => store.deleteGenerating(tmp, 1)).toThrow(/non-generating/)
      expect(store.read(tmp, 1)).not.toBeNull()
    })
  })

  describe('listStrict (fail-loud index)', () => {
    let tmp: string
    let store: BookBibleDraftStore

    beforeEach(() => {
      tmp = mkdtempSync(join(tmpdir(), 'muses-bbds-strict-'))
      store = new BookBibleDraftStore()
    })

    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true })
    })

    it('missing index is legal empty for both list and listStrict', () => {
      expect(store.list(tmp)).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
      expect(store.listStrict(tmp)).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
    })

    it('list stays fail-open on corrupt JSON; listStrict throws', () => {
      const dir = join(tmp, '.swarm', 'bookbible-drafts')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'index.json'), '{not-json', 'utf-8')

      expect(store.list(tmp)).toEqual({ drafts: [], finalIndex: null, nextIndex: 1 })
      expect(() => store.listStrict(tmp)).toThrow(/index JSON invalid/i)
    })

    it('list stays fail-open on schema-shape; listStrict throws', () => {
      const dir = join(tmp, '.swarm', 'bookbible-drafts')
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, 'index.json'),
        `${JSON.stringify({ drafts: 'nope', finalIndex: 1, nextIndex: 2 }, null, 2)}\n`,
        'utf-8',
      )

      // Soft list still coerces drafts → [] and keeps numeric finalIndex.
      expect(store.list(tmp)).toEqual({
        drafts: [],
        finalIndex: 1,
        nextIndex: 2,
      })
      expect(() => store.listStrict(tmp)).toThrow(/drafts must be an array/i)
    })

    it('listStrict returns the same happy-path index as list', () => {
      store.write(tmp, makeDraft(1))
      store.markFinal(tmp, 1)
      expect(store.listStrict(tmp)).toEqual(store.list(tmp))
    })
  })

  describe('Synopsis V2/V3 persistence and consumption', () => {
    it.each([
      [{ status: 'pending' as const }, { status: 'pending' as const }],
      [{ status: 'generating' as const }, { status: 'pending' as const }],
      [{ status: 'ready' as const }, { status: 'pending' as const }],
      [
        { status: 'error' as const, message: '简介生成失败，设定稿已保留。请重试。' },
        { status: 'error' as const, message: '简介生成失败，设定稿已保留。请重试。' },
      ],
    ])('normalizes restarted Synopsis generation state $0', (synopsisGeneration, expected) => {
      store.write(tmp, makeV2Draft(1, { synopsisGeneration }))

      expect(store.read(tmp, 1)?.synopsisGeneration).toEqual(expected)
    })

    it('updates only Synopsis lifecycle while preserving the current candidates and draft body', () => {
      const candidates = v3CandidateSet('sha256:preserved')
      const original = makeV2Draft(1, {
        synopsisCandidates: candidates,
        synopsisGeneration: { status: 'ready' },
      })
      store.write(tmp, original)

      store.updateSynopsisGeneration(tmp, 1, {
        status: 'error',
        message: '简介生成失败，设定稿已保留。请重试。',
      })

      expect(store.read(tmp, 1)).toEqual(expect.objectContaining({
        architectOutput: original.architectOutput,
        synopsisCandidates: candidates,
        synopsisGeneration: { status: 'ready' },
      }))
    })

    it.each([
      { status: 'unknown' },
      { status: 'error', message: '' },
      { status: 'error', message: 42 },
    ])('fails closed on malformed Synopsis generation state %#', (synopsisGeneration) => {
      expect(() => normalizeBookBibleDraft({
        ...makeV2Draft(1),
        synopsisGeneration,
      })).toThrow(/Synopsis generation/i)
    })

    it('reads persisted V2 and V3 candidate artifacts through the compatibility union', () => {
      store.write(tmp, makeV2Draft(1, { synopsisCandidates: v2CandidateSet }))
      store.write(tmp, makeV2Draft(2, { synopsisCandidates: v3CandidateSet() }))

      expect(store.read(tmp, 1)?.synopsisCandidates).toEqual(v2CandidateSet)
      expect(store.read(tmp, 2)?.synopsisCandidates).toEqual(v3CandidateSet())
    })

    it.each([
      ['V2', { ...v2CandidateSet, candidates: v2CandidateSet.candidates.slice(0, 2) }],
      ['V3', {
        ...v3CandidateSet(),
        candidates: [
          v3CandidateSet().candidates[0],
          v3CandidateSet().candidates[0],
          v3CandidateSet().candidates[2],
        ],
      }],
    ])('fails closed on a malformed persisted %s candidate artifact', (_label, malformed) => {
      expect(() => normalizeBookBibleDraft({
        ...makeV2Draft(1),
        synopsisCandidates: malformed,
      })).toThrow()
    })

    it('folds a strict V3 checkpoint, projects candidate A, and retains the full set', () => {
      const candidates = v3CandidateSet('sha256:folded')
      store.write(tmp, makeV2Draft(1, { status: 'generating' }))
      store.createProgress(tmp, 1, 'run-v3', 2)
      store.updateProgress(tmp, 1, {
        openingContract: openingContractFixture,
        synopsisCandidateSet: candidates,
        synopsisWorkset: v3Workset('sha256:folded'),
        sections: {
          storyFrame: { status: 'complete', content: 'Frame V3' },
          volumeMap: { status: 'complete', content: 'Map V3' },
          codexEntries: { status: 'complete', content: '[]' },
          pendingHooks: { status: 'complete', content: 'Hooks V3' },
        },
      })

      store.foldProgress(tmp, 1)

      const folded = store.read(tmp, 1)
      expect(folded?.architectOutput).toEqual(expect.objectContaining({
        schemaVersion: 2,
        synopsis: 'V3 candidate A',
      }))
      expect(folded?.synopsisCandidates).toEqual(candidates)
      expect(folded?.synopsisWorkset).toEqual(v3Workset('sha256:folded'))
      expect(store.readProgress(tmp, 1)).toBeNull()
    })

    it('registers V3 candidates only for the exact active revision and Workset binding', () => {
      const oldCandidates = v3CandidateSet('sha256:old')
      const nextCandidates = v3CandidateSet('sha256:next')
      store.write(tmp, makeV2Draft(1, {
        activeRevision: 1,
        revisions: [{
          version: 1,
          label: 'Revision 1',
          content: makeV2Draft(1).architectOutput as never,
          createdAt: '2026-08-04T00:00:00.000Z',
          source: 'architect',
        }],
        synopsisCandidates: oldCandidates,
      }))

      expect(() => store.registerSynopsisCandidates(tmp, 1, {
        expectedRevision: 2,
        expectedBinding: nextCandidates.worksetBinding,
        candidateSet: nextCandidates,
        workset: v3Workset('sha256:next'),
      })).toThrow(/stale/i)
      expect(store.read(tmp, 1)?.synopsisCandidates).toEqual(oldCandidates)

      expect(() => store.registerSynopsisCandidates(tmp, 1, {
        expectedRevision: 1,
        expectedBinding: {
          ...nextCandidates.worksetBinding,
          sourceRevisionRefs: [...nextCandidates.worksetBinding.sourceRevisionRefs].reverse(),
        },
        candidateSet: nextCandidates,
        workset: v3Workset('sha256:next'),
      })).toThrow(/binding mismatch/i)
      expect(store.read(tmp, 1)?.synopsisCandidates).toEqual(oldCandidates)

      const registered = store.registerSynopsisCandidates(tmp, 1, {
        expectedRevision: 1,
        expectedBinding: nextCandidates.worksetBinding,
        candidateSet: nextCandidates,
        workset: v3Workset('sha256:next'),
      })
      expect(registered.synopsisCandidates).toEqual(nextCandidates)
      expect(registered.synopsisWorkset).toEqual(v3Workset('sha256:next'))
      expect(registered.revisions).toHaveLength(1)
    })

    it('consumes only the matching draft revision and accepted candidate text', () => {
      store.write(tmp, makeV2Draft(1, {
        activeRevision: 2,
        revisions: [{
          version: 2,
          label: 'Revision 2',
          content: makeV2Draft(1).architectOutput as never,
          createdAt: '2026-08-04T00:00:00.000Z',
          source: 'architect',
        }],
        synopsisCandidates: v3CandidateSet(),
      }))

      expect(store.consumeSynopsisCandidates(tmp, 1, {
        draftRevision: 1,
        acceptedText: 'V3 candidate B',
      })).toBe('retained')
      expect(store.read(tmp, 1)?.synopsisCandidates).toBeDefined()

      expect(store.consumeSynopsisCandidates(tmp, 1, {
        draftRevision: 2,
        acceptedText: 'not a candidate',
      })).toBe('retained')
      expect(store.read(tmp, 1)?.synopsisCandidates).toBeDefined()

      expect(store.consumeSynopsisCandidates(tmp, 1, {
        draftRevision: 2,
        acceptedText: 'V3 candidate B',
      })).toBe('consumed')
      expect(store.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
    })

    it('discards candidates only for the exact revision and V3 Workset binding', () => {
      const candidates = v3CandidateSet('sha256:discard-guard')
      store.write(tmp, makeV2Draft(1, {
        activeRevision: 2,
        revisions: [{
          version: 2,
          label: 'Revision 2',
          content: makeV2Draft(1).architectOutput as never,
          createdAt: '2026-08-04T00:00:00.000Z',
          source: 'architect',
        }],
        synopsisCandidates: candidates,
        synopsisWorkset: v3Workset('sha256:discard-guard'),
      }))

      expect(store.discardSynopsisCandidates(tmp, 1, {
        draftRevision: 1,
        guard: { schemaVersion: 3, worksetBinding: candidates.worksetBinding },
      })).toBe('retained')
      expect(store.discardSynopsisCandidates(tmp, 1, {
        draftRevision: 2,
        guard: {
          schemaVersion: 3,
          worksetBinding: {
            ...candidates.worksetBinding,
            worksetDigest: 'sha256:forged',
          },
        },
      })).toBe('retained')
      expect(store.read(tmp, 1)?.synopsisCandidates).toEqual(candidates)

      expect(store.discardSynopsisCandidates(tmp, 1, {
        draftRevision: 2,
        guard: { schemaVersion: 3, worksetBinding: candidates.worksetBinding },
      })).toBe('discarded')
      expect(store.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
      expect(store.read(tmp, 1)?.synopsisWorkset).toBeUndefined()
      expect(store.read(tmp, 1)?.synopsisGeneration).toEqual({ status: 'pending' })
    })

    it('drops transient draft and progress candidates when a new Bible revision is appended', () => {
      const candidates = v3CandidateSet('sha256:revision-1')
      store.write(tmp, makeV2Draft(1, { synopsisCandidates: candidates }))
      store.createProgress(tmp, 1, 'run-v3-revision', 2)
      store.updateProgress(tmp, 1, { synopsisCandidateSet: candidates })
      const current = store.read(tmp, 1)!

      store.appendRevision(tmp, 1, {
        version: 2,
        label: 'Revision 2',
        content: current.architectOutput as never,
        createdAt: '2026-08-04T01:00:00.000Z',
        source: 'manual',
        baseRevision: 1,
      })

      expect(store.read(tmp, 1)).toMatchObject({ activeRevision: 2 })
      expect(store.read(tmp, 1)?.synopsisCandidates).toBeUndefined()
      const progress = store.readProgress(tmp, 1)
      expect(progress && 'schemaVersion' in progress
        ? progress.synopsisCandidateSet
        : undefined).toBeUndefined()
    })
  })

  describe('revision rename / purge (version picker menu)', () => {
    let store: BookBibleDraftStore

    beforeEach(() => {
      store = new BookBibleDraftStore()
    })

    function seedThreeRevisions(root: string): void {
      store.write(root, makeV2Draft(1))
      const base = store.read(root, 1)!
      const content = base.architectOutput as BookBibleDraft['architectOutput']
      for (const version of [2, 3]) {
        store.appendRevision(root, 1, {
          version,
          label: `第 ${version} 版`,
          content: content as never,
          createdAt: `2026-07-2${version}T00:00:00.000Z`,
          source: 'manual',
        })
      }
    }

    it('renames a revision label', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-rename-'))
      seedThreeRevisions(root)

      store.renameRevision(root, 1, 2, '  定稿候选  ')

      const draft = store.read(root, 1)!
      expect(draft.revisions?.find((r) => r.version === 2)?.label).toBe('定稿候选')
    })

    it('rejects a blank rename instead of storing an unnamed version', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-rename-blank-'))
      seedThreeRevisions(root)

      expect(() => store.renameRevision(root, 1, 2, '   ')).toThrow(/空/)
      expect(store.read(root, 1)!.revisions?.find((r) => r.version === 2)?.label)
        .toBe('第 2 版')
    })

    it('purges a revision without renumbering the survivors', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-'))
      seedThreeRevisions(root)

      store.purgeRevision(root, 1, 2)

      const draft = store.read(root, 1)!
      // Holes are allowed: version numbers are identities, not positions.
      expect(draft.revisions?.map((r) => r.version)).toEqual([1, 3])
    })

    it('refuses to purge the only remaining revision', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-last-'))
      store.write(root, makeV2Draft(1))

      expect(() => store.purgeRevision(root, 1, 1)).toThrow(/最后一版|唯一/)
      expect(store.read(root, 1)!.revisions).toHaveLength(1)
    })

    it('refuses to purge the final revision', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-final-'))
      seedThreeRevisions(root)
      store.markRevisionFinal(root, 1, 3)

      expect(() => store.purgeRevision(root, 1, 3)).toThrow(/终稿/)
      expect(store.read(root, 1)!.revisions).toHaveLength(3)
    })

    it('repoints active at the newest survivor when the active revision is purged', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-active-'))
      seedThreeRevisions(root)
      expect(store.read(root, 1)!.activeRevision).toBe(3)

      store.purgeRevision(root, 1, 3)

      const draft = store.read(root, 1)!
      expect(draft.activeRevision).toBe(2)
      expect(draft.revisions?.map((r) => r.version)).toEqual([1, 2])
    })

    it('drops the purged revision states with it', () => {
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-states-'))
      seedThreeRevisions(root)
      store.update(root, 1, {
        revisionStates: {
          2: { markerIssueStates: { 'mk-1': 'accepted' } },
          3: { markerIssueStates: { 'mk-2': 'open' } },
        },
      } as never)

      store.purgeRevision(root, 1, 2)

      const states = store.read(root, 1)!.revisionStates ?? {}
      expect(states[2]).toBeUndefined()
      expect(states[3]).toBeDefined()
    })

    it('refuses to purge a revision the working sidecar is based on', () => {
      // Silently dropping it would take unsaved edits with it.
      const root = mkdtempSync(join(tmpdir(), 'bb-purge-sidecar-'))
      seedThreeRevisions(root)
      const draft = store.read(root, 1)!
      // A sidecar can only be based on the active revision, so that is the one
      // a purge would strand.
      store.writeWorkingSidecar(root, 1, {
        baseRevision: draft.activeRevision!,
        content: draft.architectOutput as never,
        dirtyFields: [],
        updatedAt: '2026-07-27T00:00:00.000Z',
        clientSessionId: 'session-x',
        saveSeq: 1,
      })

      expect(() => store.purgeRevision(root, 1, draft.activeRevision!))
        .toThrow(/未保存|草稿编辑/)
      expect(store.read(root, 1)!.revisions).toHaveLength(3)
    })
  })

})
