import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executeReadTool } from './orchestrator-read-tools'
import { emptyRuntimeState, type ChapterSummary, type CodexEntry, type OutlineDocument, type RuntimeState, type TemporalFact } from '@muses/writing-contracts'

function fact(o: Partial<TemporalFact> = {}): TemporalFact {
  return { id: 'f', subject: '林烬', predicate: '拥有', object: '黑钥匙', validFrom: 1, validUntil: null, sourceChapter: 1, provenance: 'extracted', confidence: 0.8, status: 'canonical', ...o }
}
function state(o: Partial<RuntimeState> = {}): RuntimeState {
  return { ...emptyRuntimeState(), worldClock: { currentChapter: 8 },
    characters: [{ id: 'char_lin', name: '林烬', role: 'protagonist', tags: [], aliases: ['小林'], knownInfo: [], unknownInfo: [] }],
    ...o }
}


function codexEntries(): CodexEntry[] {
  return [
    {
      id: 'codex:hook:h1', kind: 'hook', name: '新伏笔', version: 1, aliases: [], tags: [], status: 'active', links: [], source: 'migrated', legacyKeys: ['hooks/h1'], createdAt: 't', updatedAt: 't',
      data: { description: '新伏笔', type: 'mystery', startChapter: 1, expectedPayoff: 'x', payoffTiming: 'near-term', hookStatus: 'progressing', lastAdvancedChapter: 6 },
    },
    {
      id: 'codex:secret:s1', kind: 'secret', name: '新秘密', version: 1, aliases: [], tags: [], status: 'active', links: [], source: 'migrated', legacyKeys: ['secrets/s1'], createdAt: 't', updatedAt: 't',
      data: { text: '新秘密', secretKind: 'culprit', revealChapter: 12, status: 'hidden', clues: [], authorApproved: false },
    },
  ] as CodexEntry[]
}

/** Shape the legacy→Codex migration writes for bookBible.bookRules. */
function bookRulesEntry(raw: string, revealChapter?: number): CodexEntry {
  return {
    id: 'codex:world_rule:book-rules', kind: 'world_rule', name: 'Book Rules', version: 1,
    aliases: [], tags: [], status: 'active', links: [], source: 'migrated',
    legacyKeys: ['bookBible/bookRules'], sourceChapter: 0, createdAt: 't', updatedAt: 't',
    ...(revealChapter !== undefined ? { revealChapter } : {}),
    data: { ruleType: 'general', scope: 'universal', constraints: [], raw },
  } as CodexEntry
}

function protagonistEntry(name: string, revealChapter?: number): CodexEntry {
  return {
    id: `codex:character:${name}`, kind: 'character', name, version: 1,
    aliases: [], tags: [], status: 'active', links: [], source: 'migrated',
    legacyKeys: [`characters/${name}`], sourceChapter: 0, createdAt: 't', updatedAt: 't',
    ...(revealChapter !== undefined ? { revealChapter } : {}),
    data: {
      role: 'protagonist', currentState: '', knownInfo: [], unknownInfo: [],
      behavioralConstraints: [],
    },
  } as CodexEntry
}

function summary(chapter: number, events: string): ChapterSummary {
  return { chapter, title: `Chapter ${chapter}`, characters: [], events, kind: 'chapter' }
}

function outlineDocWithSummary(item: ChapterSummary): OutlineDocument {
  const now = '2026-06-19T00:00:00.000Z'
  return {
    schemaVersion: 1,
    bookId: 'b1',
    version: 0,
    rootId: 'root',
    nodes: {
      root: {
        id: 'root',
        type: 'book',
        version: 0,
        title: 'Book',
        synopsis: {
          synopsisTemplate: 'volume-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: ['ch-4'],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      },
      'ch-4': {
        id: 'ch-4',
        type: 'chapter',
        version: 0,
        title: 'Chapter 4',
        synopsis: {
          synopsisTemplate: 'chapter-default',
          summary: '',
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: 'human_draft',
        },
        contentStatus: 'planned',
        provenance: { source: 'human' },
        children: [],
        pipelineChapter: item.chapter,
        wordCount: 0,
        aiSummary: item,
        createdAt: now,
        updatedAt: now,
      },
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
  }
}

describe('executeReadTool readModel routing', () => {
  it('uses Codex entries for hooks/secrets even when RuntimeState is stale', () => {
    const s = state({
      hooks: [{ id: 'old', description: '旧伏笔', status: 'progressing', type: 'mystery', startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: 'x', payoffTiming: 'near-term', promoted: false, coreHook: false, dependsOn: [] }],
      secrets: [{ id: 'old-secret', text: '旧秘密', revealChapter: 9, status: 'hidden', clues: [], createdAt: 't' }],
    })
    const hooks = executeReadTool('readHooksNear', {}, { state: s, currentChapter: 9, codexEntries: codexEntries() })
    const secrets = executeReadTool('getSecrets', {}, { state: s, currentChapter: 9, codexEntries: codexEntries() })
    expect(hooks.text).toContain('新伏笔')
    expect(hooks.text).not.toContain('旧伏笔')
    expect(secrets.text).toContain('新秘密')
    expect(secrets.text).not.toContain('旧秘密')
  })

  it('fails loud when codexEntries are missing', () => {
    const s = state({})
    expect(() => executeReadTool('getSecrets', {}, { state: s, currentChapter: 9 })).toThrow(/codexEntries required/)
  })

  it('uses outline summaries for project context', () => {
    const s = state({
      summaries: [summary(4, 'legacy stale event')],
    })
    const r = executeReadTool('getProjectContext', {}, {
      state: s,
      currentChapter: 9,
      codexEntries: codexEntries(),
      outlineDocument: outlineDocWithSummary(summary(4, 'outline canonical event')),
    })
    expect(r.text).toContain('outline canonical event')
    expect(r.text).not.toContain('legacy stale event')
  })
})

describe('executeReadTool getFactsAbout', () => {
  it('returns ranked-fact text + usedFactIds, never future/expired (spoiler-safe)', () => {
    const s = state({ temporalFacts: [
      fact({ id: 'live', validFrom: 2, sourceChapter: 6 }),
      fact({ id: 'future', validFrom: 12, sourceChapter: 12, object: '真相' }),
    ] })
    const r = executeReadTool('getFactsAbout', { subject: '小林' }, {
      state: s,
      currentChapter: 8,
      codexEntries: [],
    })
    expect(r.usedFactIds).toContain('live')
    expect(r.usedFactIds).not.toContain('future')
    expect(r.text.length).toBeGreaterThan(0)
  })
})

describe('executeReadTool getProjectContext', () => {
  it('returns compiled three-layer text + usedFactIds from fact items', () => {
    const s = state({ bookBible: { storyFrame: '少年逆袭', volumeMap: '', roles: '', bookRules: '灵脉不可逆流', rawPendingHooks: '' },
      temporalFacts: [fact({ id: 'wr', predicate: '规则', object: '灵脉不可逆流', provenance: 'authored' })] })
    const r = executeReadTool('getProjectContext', {}, {
      state: s,
      currentChapter: 8,
      codexEntries: [],
    })
    expect(r.text).toContain('灵脉')
    expect(Array.isArray(r.usedFactIds)).toBe(true)
  })
})

describe('executeReadTool readBible + readHooksNear', () => {
  it('readBible renders story frame from bookBible and rules/roles from Codex', () => {
    // Legacy prose is populated on purpose — it must NOT be what surfaces.
    const s = state({ bookBible: { storyFrame: '少年逆袭', volumeMap: '', roles: 'LEGACY_ROLES_MUST_NOT_LEAK', bookRules: 'LEGACY_RULES_MUST_NOT_LEAK', rawPendingHooks: '' } })
    const r = executeReadTool('readBible', {}, {
      state: s,
      currentChapter: 8,
      codexEntries: [bookRulesEntry('灵脉不可逆流'), protagonistEntry('林烬')],
    })
    // Story frame stays an author document.
    expect(r.text).toContain('少年逆袭')
    expect(r.text).toContain('灵脉不可逆流')
    expect(r.text).toContain('林烬')
    expect(r.text).not.toContain('LEGACY_RULES_MUST_NOT_LEAK')
    expect(r.text).not.toContain('LEGACY_ROLES_MUST_NOT_LEAK')
    expect(r.usedFactIds).toEqual([])
  })

  it('readBible omits Codex-sourced sections when no entries are supplied', () => {
    const s = state({ bookBible: { storyFrame: '少年逆袭', volumeMap: '', roles: 'LEGACY_ROLES_MUST_NOT_LEAK', bookRules: 'LEGACY_RULES_MUST_NOT_LEAK', rawPendingHooks: '' } })
    const r = executeReadTool('readBible', {}, { state: s, currentChapter: 8 })
    expect(r.text).toContain('少年逆袭')
    // No silent fall back to the legacy prose.
    expect(r.text).not.toContain('LEGACY_RULES_MUST_NOT_LEAK')
    expect(r.text).not.toContain('LEGACY_ROLES_MUST_NOT_LEAK')
    expect(r.text).not.toContain('## 世界规则')
    expect(r.text).not.toContain('## 角色')
  })

  it('readBible hides not-yet-revealed Codex rules and roles', () => {
    const s = state({ bookBible: { storyFrame: '少年逆袭', volumeMap: '', roles: '', bookRules: '', rawPendingHooks: '' } })
    const r = executeReadTool('readBible', {}, {
      state: s,
      currentChapter: 8,
      codexEntries: [
        bookRulesEntry('FUTURE_RULE_MUST_NOT_LEAK', 99),
        protagonistEntry('FUTURE_ROLE_MUST_NOT_LEAK', 99),
      ],
    })
    expect(r.text).not.toContain('FUTURE_RULE_MUST_NOT_LEAK')
    expect(r.text).not.toContain('FUTURE_ROLE_MUST_NOT_LEAK')
  })
  it('readHooksNear lists active hooks from Codex projection only', () => {
    const s = state({
      hooks: [
        { id: 'act', description: '黑伞人身份', status: 'near_payoff', type: 'mystery', startChapter: 1, lastAdvancedChapter: 5, expectedPayoff: 'x', payoffTiming: 'mid-arc', promoted: false, coreHook: false, dependsOn: [] },
        { id: 'done', description: '旧伤', status: 'resolved', type: 'mystery', startChapter: 1, lastAdvancedChapter: 2, expectedPayoff: 'y', payoffTiming: 'near-term', promoted: false, coreHook: false, dependsOn: [] },
      ],
    })
    const r = executeReadTool('readHooksNear', {}, {
      state: s,
      currentChapter: 8,
      codexEntries: [
        {
          id: 'codex:hook:act', kind: 'hook', name: '黑伞', version: 1, aliases: [], tags: [], status: 'active', links: [],
          source: 'migrated', legacyKeys: ['hooks/act'], createdAt: 't', updatedAt: 't',
          data: {
            description: '黑伞人身份', type: 'mystery', startChapter: 1, expectedPayoff: 'x', payoffTiming: 'mid-arc',
            hookStatus: 'near_payoff', lastAdvancedChapter: 5,
          },
        },
        {
          id: 'codex:hook:done', kind: 'hook', name: '旧伤', version: 1, aliases: [], tags: [], status: 'active', links: [],
          source: 'migrated', legacyKeys: ['hooks/done'], createdAt: 't', updatedAt: 't',
          data: {
            description: '旧伤', type: 'mystery', startChapter: 1, expectedPayoff: 'y', payoffTiming: 'near-term',
            hookStatus: 'resolved', lastAdvancedChapter: 2,
          },
        },
      ] as CodexEntry[],
    })
    expect(r.text).toContain('黑伞人身份')
    expect(r.text).not.toContain('旧伤')
  })
})

it("PM-5a getRecentDecisions returns active decisions newest-first", () => {
  const state = { ...emptyRuntimeState(), decisions: [
    { id: "d1", text: "老决策", kind: "process" as const, status: "active" as const, decidedAtChapter: 2, sessionId: "s", createdAt: "2026-06-01T00:00:00Z" },
    { id: "d2", text: "新决策", kind: "narrative" as const, status: "active" as const, decidedAtChapter: 7, sessionId: "s", createdAt: "2026-06-02T00:00:00Z" },
    { id: "d3", text: "废弃", kind: "process" as const, status: "superseded" as const, decidedAtChapter: 9, sessionId: "s", createdAt: "2026-06-02T00:00:00Z" },
  ] };
  const out = executeReadTool("getRecentDecisions", {}, { state, currentChapter: 9 });
  expect(out.text).toContain("新决策");
  expect(out.text.indexOf("新决策")).toBeLessThan(out.text.indexOf("老决策"));
  expect(out.text).not.toContain("废弃"); // default status filter = active
});

it("PM-5b getTasteRules returns active rules text", () => {
  const state = { ...emptyRuntimeState(), tasteRules: [
    { id: "t1", text: "控AI腔", category: "ai-tell" as const, severity: "hard" as const,
      bannedTokens: ["仿佛"], source: "seeded" as const, status: "active" as const, createdAt: "t" },
    { id: "t2", text: "废弃口味", category: "diction" as const, severity: "soft" as const,
      bannedTokens: [], source: "seeded" as const, status: "retracted" as const, createdAt: "t" },
  ] };
  const out = executeReadTool("getTasteRules", {}, { state, currentChapter: 9 });
  expect(out.text).toContain("控AI腔");
  expect(out.text).toContain("仿佛");
  expect(out.text).not.toContain("废弃口味");
});

it("PM-5b getTasteRules returns computed corpus rules when the ledger is empty", () => {
  const out = executeReadTool("getTasteRules", {}, { state: emptyRuntimeState(), currentChapter: 9 });
  expect(out.text).toContain("禁用 AI 腔单字");
  expect(out.text).toContain("涌");
});

it('PM-6 getSecrets returns empty ledger message', () => {
  const out = executeReadTool('getSecrets', {}, {
    state: emptyRuntimeState(),
    currentChapter: 9,
    codexEntries: [],
  })
  expect(out.text).toBe('（暂无秘密账本）')
  expect(out.usedFactIds).toEqual([])
})

it('PM-6 getSecrets renders id, reveal chapter, and clue text', () => {
  const out = executeReadTool('getSecrets', {}, {
    state: emptyRuntimeState(),
    currentChapter: 9,
    codexEntries: [
      {
        id: 'codex:secret:secret-1',
        kind: 'secret',
        name: '凶手',
        version: 1,
        aliases: [],
        tags: [],
        status: 'active',
        links: [],
        source: 'migrated',
        legacyKeys: ['secrets/secret-1'],
        createdAt: 't',
        updatedAt: 't',
        data: {
          text: '凶手是管家老周',
          secretKind: 'culprit',
          status: 'hidden',
          revealChapter: 12,
          clues: [{ id: 'clue-1', text: '鞋印方向不对', plantedChapter: 3 }],
          authorApproved: false,
        },
      },
    ] as CodexEntry[],
  })

  expect(out.text).toContain('id=secret-1')
  expect(out.text).toContain('第12章揭')
  expect(out.text).toContain('鞋印方向不对')
})

it('PM-6 getSecrets filters by status', () => {
  const out = executeReadTool('getSecrets', { status: 'revealed' }, {
    state: emptyRuntimeState(),
    currentChapter: 9,
    codexEntries: [
      {
        id: 'codex:secret:secret-hidden',
        kind: 'secret',
        name: '隐',
        version: 1,
        aliases: [],
        tags: [],
        status: 'active',
        links: [],
        source: 'migrated',
        legacyKeys: ['secrets/secret-hidden'],
        createdAt: 't',
        updatedAt: 't',
        data: {
          text: '未揭晓秘密',
          secretKind: 'other',
          status: 'hidden',
          revealChapter: 12,
          clues: [],
          authorApproved: false,
        },
      },
      {
        id: 'codex:secret:secret-revealed',
        kind: 'secret',
        name: '显',
        version: 1,
        aliases: [],
        tags: [],
        status: 'active',
        links: [],
        source: 'migrated',
        legacyKeys: ['secrets/secret-revealed'],
        createdAt: 't',
        updatedAt: 't',
        data: {
          text: '已揭晓秘密',
          secretKind: 'other',
          status: 'revealed',
          revealChapter: 5,
          clues: [],
          authorApproved: false,
        },
      },
    ] as CodexEntry[],
  })

  expect(out.text).toContain('已揭晓秘密')
  expect(out.text).not.toContain('未揭晓秘密')
})

describe('Ship 2 chapter tools (readChapter / searchChapters)', () => {
  let tmp: string
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-read-chapters-'))
  })
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  function writeChapter(bookRoot: string, chapter: number, text: string): void {
    const dir = join(bookRoot, '.swarm', 'chapters', String(chapter).padStart(4, '0'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'text.md'), text, 'utf8')
  }

  function ctx(bookRoot?: string) {
    return {
      state: emptyRuntimeState(),
      currentChapter: 9,
      ...(bookRoot !== undefined ? { bookRoot } : {}),
    }
  }

  it('readChapter returns the chapter text', () => {
    writeChapter(tmp, 3, '第三章正文内容')
    const out = executeReadTool('readChapter', { chapter: 3 }, ctx(tmp))
    expect(out.text).toBe('第三章正文内容')
    expect(out.usedFactIds).toEqual([])
  })

  it('readChapter reports a missing chapter without throwing', () => {
    const out = executeReadTool('readChapter', { chapter: 42 }, ctx(tmp))
    expect(out.text).toContain('第 42 章')
    expect(out.text).toContain('不存在')
  })

  it('readChapter without a book root returns a clear not-bound error', () => {
    const out = executeReadTool('readChapter', { chapter: 3 }, ctx())
    expect(out.text).toContain('未绑定书籍')
  })

  it('readChapter rejects a non-positive / non-integer chapter arg', () => {
    expect(executeReadTool('readChapter', { chapter: 0 }, ctx(tmp)).text).toContain('正整数章节号')
    expect(executeReadTool('readChapter', { chapter: 'x' }, ctx(tmp)).text).toContain('正整数章节号')
  })

  it('readChapter truncates a very long chapter with a marker', () => {
    writeChapter(tmp, 1, '长'.repeat(5000))
    const out = executeReadTool('readChapter', { chapter: 1 }, ctx(tmp))
    expect(out.text.length).toBeLessThan(5000)
    expect(out.text).toContain('截断')
  })

  it('searchChapters ranks by hit count and respects the limit', () => {
    writeChapter(tmp, 1, '黑衣人出现了。后来黑衣人离开。')
    writeChapter(tmp, 2, '没有相关内容')
    writeChapter(tmp, 3, '黑衣人。黑衣人。黑衣人。')
    writeChapter(tmp, 4, '黑衣人一次')
    const out = executeReadTool('searchChapters', { query: '黑衣人', limit: 2 }, ctx(tmp))
    const lines = out.text.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('第 3 章')
    expect(lines[0]).toContain('3 次')
    expect(lines[1]).toContain('第 1 章')
  })

  it('searchChapters clamps an oversized model-supplied limit', () => {
    for (let chapter = 1; chapter <= 25; chapter += 1) {
      writeChapter(tmp, chapter, `共同关键词 · 第 ${chapter} 章`)
    }
    const out = executeReadTool(
      'searchChapters',
      { query: '共同关键词', limit: 1_000_000_000 },
      ctx(tmp),
    )
    expect(out.text.split('\n')).toHaveLength(20)
  })

  it('searchChapters includes a snippet around the first hit', () => {
    writeChapter(tmp, 5, '前文铺垫。关键台词在此出现。后文发展。')
    const out = executeReadTool('searchChapters', { query: '关键台词' }, ctx(tmp))
    expect(out.text).toContain('第 5 章')
    expect(out.text).toContain('关键台词')
  })

  it('searchChapters with no match returns a clean message', () => {
    writeChapter(tmp, 1, '一些正文')
    expect(executeReadTool('searchChapters', { query: '不存在词' }, ctx(tmp)).text).toContain('没有章节')
  })

  it('searchChapters rejects an empty query', () => {
    expect(executeReadTool('searchChapters', { query: '  ' }, ctx(tmp)).text).toContain('关键词')
  })

  it('searchChapters without a book root returns a clear not-bound error', () => {
    expect(executeReadTool('searchChapters', { query: 'x' }, ctx()).text).toContain('未绑定书籍')
  })
})
