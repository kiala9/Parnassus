import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyRuntimeState, type CodexEntry, type RuntimeState } from '@muses/writing-contracts'

const handlers: Record<string, (...a: unknown[]) => unknown> = {}
const bindingState = vi.hoisted(() => ({ draftRevision: 1, synopsisVersion: 0 }))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (ch: string, fn: (...a: unknown[]) => unknown) => {
      handlers[ch] = fn
    },
  },
}))

let root = ''
let bookId = 'b1'
// Legacy narrative fields are populated on purpose: characters and rules must
// now come from Codex, so anything sourced from here would be a regression.
const runtime = {
  ...emptyRuntimeState(),
  characters: [{ id: 'legacy', name: 'LEGACY_CHAR_MUST_NOT_LEAK', role: 'protagonist' }],
  hooks: [],
  summaries: [],
  worldClock: { currentChapter: 1 },
  bookBible: {
    storyFrame: '修真世界',
    volumeMap: '',
    roles: '',
    bookRules: 'LEGACY_RULES_MUST_NOT_LEAK',
    rawPendingHooks: '',
  },
} as unknown as RuntimeState

/** Migrated shapes: legacyKeys keep the runtime-facing ids stable ('c1'). */
const codex = [
  {
    id: 'codex:character:c1', kind: 'character', name: '林远', version: 1,
    aliases: [], tags: [], status: 'active', links: [], source: 'migrated',
    legacyKeys: ['characters/c1'], sourceChapter: 0, createdAt: 't', updatedAt: 't',
    data: { role: 'protagonist', currentState: '', knownInfo: [], unknownInfo: [] },
  },
  {
    id: 'codex:world_rule:book-rules', kind: 'world_rule', name: 'Book Rules', version: 1,
    aliases: [], tags: [], status: 'active', links: [], source: 'migrated',
    legacyKeys: ['bookBible/bookRules'], sourceChapter: 0, createdAt: 't', updatedAt: 't',
    data: { ruleType: 'general', scope: 'universal', constraints: [], raw: '灵气复苏' },
  },
] as unknown as CodexEntry[]

vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: () => ({
      summary: { bookId, path: root },
      pipeline: { runtimeState: () => runtime },
      codexStore: { list: () => codex },
    }),
  },
}))

const fakePrompt = { id: 'p1', body: '改写：{选区}\n角色：{相关角色}\n设定：{世界观}' }
vi.mock('../ipc/prompts-handlers', () => ({
  getPromptStore: () => ({
    get: async (id: string) => id === 'p1'
      ? fakePrompt
      : id === 'synopsis-only'
        ? { id, surface: 'synopsis', body: '{选区}' }
        : null,
  }),
}))

vi.mock('../sessions/bookbible-draft-store', () => ({
  bookBibleDraftStore: {
    read: () => ({
      activeRevision: bindingState.draftRevision,
      architectOutput: {},
      revisions: [{ version: 1, content: {} }],
    }),
  },
}))

vi.mock('../book/synopsis-store', () => ({
  SynopsisStore: class {
    read() { return { state: { activeVersion: bindingState.synopsisVersion }, text: '' } }
  },
}))

vi.mock('../../shared/bookbible-draft-content.js', () => ({
  parseEditableFoundationContent: () => ({
    story_frame: {}, volume_map: {}, codex_entries: [], pending_hooks: [],
  }),
  isFoundationV2Content: () => true,
}))

vi.mock('@muses/writing-formats', () => ({
  parseStoryFrameDocumentV2: () => ({ document: { version: 2, cards: [] } }),
  parseVolumeMapDocument: () => ({ document: { volumes: [{}] } }),
  parseHookDocument: () => ({ document: [] }),
}))

vi.mock('@muses/writing-agents', () => ({
  compileSynopsisWorkset: () => ({
    compilerVersion: 'test', sourceRevisionRefs: ['draft'], worksetDigest: 'digest',
    items: [{
      ref: 'char', kind: 'codex', source: 'codex', label: '林远',
      text: 'protagonist', visibility: 'public', coverageBases: [],
      provenance: { sourceRevisionRef: 'draft', path: 'codex' },
    }],
  }),
}))

import { wireEditorPromptHandlers } from '../ipc/editor-prompt-handlers'

const call = (input: unknown) =>
  (handlers['editor-prompt:assemble'] as (e: unknown, i: unknown) => Promise<{
    system: string
    user: string
    matchedCharacters: Array<{ id: string }>
  }>)(null, input)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ep-'))
  mkdirSync(join(root, '.swarm', 'chapters', '0001'), { recursive: true })
  writeFileSync(
    join(root, '.swarm', 'chapters', '0001', 'text.md'),
    '前情提要。林远站在崖边。这是选中段落。后文继续。',
    'utf-8',
  )
  bookId = 'b1'
  bindingState.draftRevision = 1
  bindingState.synopsisVersion = 0
  wireEditorPromptHandlers()
})

describe('editor-prompt:assemble handler', () => {
  it('assembles system + user with related characters and worldview', async () => {
    const r = await call({
      bookId: 'b1',
      promptId: 'p1',
      chapter: 1,
      selection: '这是选中段落',
    })
    expect(r.user).toContain('这是选中段落')
    // Character comes from the Codex projection, not RuntimeState.characters.
    expect(r.user).toContain('林远 · protagonist')
    expect(r.user).not.toContain('LEGACY_CHAR_MUST_NOT_LEAK')
    // Story frame is still the author document; rules come from Codex.
    expect(r.user).toContain('修真世界')
    expect(r.user).toContain('灵气复苏')
    expect(r.user).not.toContain('LEGACY_RULES_MUST_NOT_LEAK')
    expect(r.system.length).toBeGreaterThan(0)
    expect(r.matchedCharacters).toEqual([
      { id: 'c1', name: '林远', role: 'protagonist' },
    ])
  })

  it('throws when no active book matches the bookId', async () => {
    await expect(
      call({ bookId: 'other', promptId: 'p1', chapter: 1, selection: 'x' }),
    ).rejects.toThrow()
  })

  it('throws when the prompt is not found', async () => {
    await expect(
      call({ bookId: 'b1', promptId: 'nope', chapter: 1, selection: 'x' }),
    ).rejects.toThrow(/not found/)
  })

  it('assembles a Synopsis selection from the exact document range', async () => {
    const documentText = '简介前文。林远陷入危机。简介后文。'
    const selection = '林远陷入危机'
    const from = documentText.indexOf(selection)
    const r = await call({
      bookId: 'b1',
      promptId: 'p1',
      target: 'synopsis',
      draftIndex: 2,
      draftRevision: 1,
      synopsisVersion: 0,
      documentText,
      selection,
      range: { from, to: from + selection.length },
    })

    expect(r.user).toContain(selection)
    expect(r.user).toContain('林远：protagonist')
  })

  it('rejects a forged Synopsis selection or range', async () => {
    const documentText = '真实简介正文'
    await expect(call({
      bookId: 'b1',
      promptId: 'p1',
      target: 'synopsis',
      draftIndex: 2,
      draftRevision: 1,
      synopsisVersion: 0,
      documentText,
      selection: '伪造选区',
      range: { from: 0, to: 4 },
    })).rejects.toThrow(/selection/i)

    await expect(call({
      bookId: 'b1',
      promptId: 'p1',
      target: 'synopsis',
      draftIndex: 2,
      draftRevision: 1,
      synopsisVersion: 0,
      documentText,
      selection: '正文',
      range: { from: 4, to: 99 },
    })).rejects.toThrow(/selection|range/i)
  })

  it('supports a true freeform Chapter prompt without a fake custom id', async () => {
    const r = await call({
      bookId: 'b1', chapter: 1, selection: '这是选中段落', instruction: '压紧节奏',
    })
    expect(r.user).toContain('压紧节奏')
    expect(r.user).toContain('这是选中段落')
  })

  it('rejects a Synopsis preset forged onto the Chapter surface', async () => {
    await expect(call({
      bookId: 'b1', chapter: 1, promptId: 'synopsis-only', selection: '这是选中段落',
    })).rejects.toThrow(/belongs to synopsis/)
  })

  it('rejects stale draft and Synopsis version bindings', async () => {
    bindingState.synopsisVersion = 2
    await expect(call({
      bookId: 'b1', target: 'synopsis', draftIndex: 2,
      draftRevision: 1, synopsisVersion: 0,
      documentText: '真实简介正文', selection: '简介', range: { from: 2, to: 4 },
    })).rejects.toThrow(/StaleBinding/)
  })
})
