import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseHookDocument,
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import { bookBibleDraftStore, type BookBibleDraft } from '../sessions/bookbible-draft-store'
import type { BookBibleDraftContent, BookSummary, MarkerIssue } from '../../shared/ipc-contract'
import {
  enrichMarkerIssuesWithSemanticTargets,
  handleRunBookBibleMarker,
} from './bookbible-marker-handler'
import { filterActionableMarkerIssues } from '../../shared/actionable-marker-issues'
import { readWorkshopSection } from '../../shared/bookbible-draft-content.js'

const validHooks = serializeHookDocument([{
  id: 'H001',
  description: '父亲名字旁的红点',
  type: 'mystery',
  status: 'planted',
  startChapter: 0,
  lastAdvancedChapter: 0,
  expectedPayoff: '查清父亲案卷',
  payoffTiming: 'mid-arc',
  coreHook: true,
  notes: '',
}])

const validVolume = serializeVolumeMapDocument({
  volumes: [{
    id: 'V001',
    title: '潮起',
    theme: '主题正文',
    emotionalArc: '弧',
    objective: '目标',
    keyResults: ['KR甲'],
    bridgePromise: '桥',
    irreversibleEvent: '不可逆',
  }],
  pacingPrinciples: ['节奏甲'],
})

const content: BookBibleDraftContent = {
  storyFrame: '主角发现星门正在崩塌。',
  volumeMap: validVolume,
  roles: '主角：林澈。',
  bookRules: '星门只能在午夜开启。',
  pendingHooks: validHooks,
}

function makeDraft(index: number): BookBibleDraft {
  return {
    index,
    architectOutput: content,
    auditReport: {
      passed: false,
      totalScore: 72,
      dimensions: [{ name: '核心冲突', score: 55, feedback: '冲突压力不足。' }],
      overallFeedback: '需要强化核心冲突。',
    },
    status: 'audited',
    createdAt: '2026-06-14T00:00:00Z',
  }
}

function makeSummary(bookId: string, root: string): BookSummary {
  return {
    path: root,
    bookId,
    bookTitle: 'Test Book',
    genre: 'fantasy',
    platform: 'test',
    targetChapters: 120,
    chapterWordCount: 2000,
    lastOpenedAt: '2026-06-14T00:00:00Z',
    currentChapter: null,
    currentPhase: 'idle',
    totalChapters: 0,
    hasBookBible: false,
  }
}

describe('handleRunBookBibleMarker', () => {
  let tmp: string
  const bookId = 'book-marker'

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-marker-handler-'))
    bookBibleDraftStore.write(tmp, makeDraft(1))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('runs marker dispatch, stores result on revision, and broadcasts update', async () => {
    const issue: MarkerIssue = {
      id: 'mk-test',
      dimension: '核心冲突',
      severity: 'block',
      section: 'storyFrame',
      evidence: '主角发现星门正在崩塌。',
      description: '压力不足。',
      suggestion: '补倒计时。',
      anchor: { matchQuality: 'exact', line: 1, charStart: 0, charEnd: 11 },
    }
    const dispatchStandalone = vi.fn(async () => [issue])
    const broadcast = vi.fn()

    const result = await handleRunBookBibleMarker({
      bookId,
      draftIndex: 1,
      revision: 1,
    }, {
      requireActiveBook: () => ({
        summary: makeSummary(bookId, tmp),
        pipeline: {
          router: {
            resolve: vi.fn(() => ({
              matched: true,
              provider: 'test-provider',
              model: 'test-model',
              temperature: 0.2,
            })),
          },
          dispatchStandalone,
        },
      }),
      broadcast,
    })

    expect(result).toEqual({ issueCount: 1, markerStatus: 'complete' })
    expect(dispatchStandalone).toHaveBeenCalledWith(expect.objectContaining({
      agent: 'marker',
      stage: 'idle',
      input: expect.objectContaining({
        // dimensions carry the audit score as marker context (mapped from
        // revision.auditReport.dimensions: { name, feedback, score }).
        dimensions: [{ name: '核心冲突', feedback: '冲突压力不足。', score: 55 }],
        sections: content,
      }),
    }))
    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(draft?.revisions?.[0]?.markerResult).toMatchObject({
      issues: [issue],
      model: 'test-model',
      provider: 'test-provider',
      markerStatus: 'complete',
      promptRef: 'marker-agent-v1',
    })
    expect(broadcast).toHaveBeenCalledWith(null, 'event:bookbible-marker-updated', {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueCount: 1,
      status: 'complete',
    })
  })

  it('stores failed marker result without changing auditReport', async () => {
    const dispatchStandalone = vi.fn(async () => {
      throw new Error('marker model down')
    })
    const broadcast = vi.fn()

    const result = await handleRunBookBibleMarker({
      bookId,
      draftIndex: 1,
      revision: 1,
    }, {
      requireActiveBook: () => ({
        summary: makeSummary(bookId, tmp),
        pipeline: {
          router: {
            resolve: vi.fn(() => ({
              matched: false,
              provider: 'fallback-provider',
              model: 'fallback-model',
              temperature: 0.2,
            })),
          },
          dispatchStandalone,
        },
      }),
      broadcast,
    })

    const draft = bookBibleDraftStore.read(tmp, 1)
    expect(result).toEqual({ issueCount: 0, markerStatus: 'failed' })
    expect(draft?.auditReport?.totalScore).toBe(72)
    expect(draft?.revisions?.[0]?.markerResult).toMatchObject({
      issues: [],
      markerStatus: 'failed',
      error: 'marker model down',
    })
    expect(broadcast).toHaveBeenCalledWith(null, 'event:bookbible-marker-updated', {
      bookId,
      draftIndex: 1,
      revision: 1,
      issueCount: 0,
      status: 'failed',
    })
  })
})

describe('enrichMarkerIssuesWithSemanticTargets', () => {
  it('attaches unique semanticTarget + semanticSourceHash for Hook/volume', () => {
    const hookParsed = parseHookDocument(validHooks)
    const desc = hookParsed.sourceMap.entries.find(
      (entry) => entry.target.section === 'pending_hooks' && entry.target.field === 'description',
    )!
    const issues: MarkerIssue[] = [
      {
        id: 'mk-hook',
        dimension: '伏笔',
        severity: 'warn',
        section: 'pendingHooks',
        evidence: '父亲名字旁的红点',
        description: '伏笔孤立',
        suggestion: '补回收',
        anchor: {
          matchQuality: 'exact',
          charStart: desc.range.from,
          charEnd: desc.range.to,
        },
      },
      {
        id: 'mk-role',
        dimension: '角色',
        severity: 'info',
        section: 'roles',
        evidence: '主角：林澈。',
        description: 'ok',
        suggestion: 'ok',
        anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
      },
    ]
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
      formatReport: {
        status: 'valid' as const,
        pendingHooks: {
          status: 'valid' as const,
          section: 'pending_hooks' as const,
          diagnostics: [],
          sourceMap: hookParsed.sourceMap,
          operations: [],
          beforeHash: hookParsed.sourceMap.contentHash,
          afterHash: hookParsed.sourceMap.contentHash,
          document: hookParsed.document,
          canonical: validHooks,
        },
        volumeMap: {
          status: 'valid' as const,
          section: 'volume_map' as const,
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash(validVolume), entries: [] },
          operations: [],
          beforeHash: stableContentHash(validVolume),
          afterHash: stableContentHash(validVolume),
          document: {
            volumes: [],
            pacingPrinciples: [],
          },
          canonical: validVolume,
        },
      },
    }

    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      id: 'mk-hook',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
      semanticSourceHash: hookParsed.sourceMap.contentHash,
    })
    // non-structured section untouched
    expect(enriched[1]?.semanticTargetAvailable).toBeUndefined()
    expect(enriched[1]?.semanticTarget).toBeUndefined()
  })

  it('drops Hook/volume issues that lack an exact usable anchor (audit-feedback-only)', () => {
    // Draft #7 v3 shape: evidence lives in audit feedback, not Volume Map text.
    const issues: MarkerIssue[] = [{
      id: 'mk-704c0fb5fb5c',
      dimension: '伏笔',
      severity: 'warn',
      section: 'volumeMap',
      evidence: 'V001实验期、V004大学研究期、V005迷宫决策陷阱期',
      description: '无法定位',
      suggestion: '换证据',
      anchor: { matchQuality: 'none' },
    }]
    const revision = {
      version: 3,
      label: '修订',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
    }
    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      id: 'mk-704c0fb5fb5c',
      semanticTargetAvailable: false,
    })
    expect(filterActionableMarkerIssues(enriched)).toEqual([])
  })

  it('drops Hook issues enrichment marked unavailable without inventing a target', () => {
    const issues: MarkerIssue[] = [{
      id: 'mk-miss',
      dimension: '伏笔',
      severity: 'warn',
      section: 'pendingHooks',
      evidence: '不存在的证据',
      description: '无法定位',
      suggestion: '换证据',
      anchor: { matchQuality: 'none' },
    }]
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
    }
    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]?.semanticTargetAvailable).toBe(false)
    expect(enriched[0]?.semanticTarget).toBeUndefined()
    expect(filterActionableMarkerIssues(enriched)).toEqual([])
  })

  it('stamps semanticSourceHash from sectionText even when knownMap hash is stale', () => {
    const hookParsed = parseHookDocument(validHooks)
    const desc = hookParsed.sourceMap.entries.find(
      (entry) => entry.target.section === 'pending_hooks' && entry.target.field === 'description',
    )!
    const issues: MarkerIssue[] = [{
      id: 'mk-stale-map',
      dimension: '伏笔',
      severity: 'warn',
      section: 'pendingHooks',
      evidence: '父亲名字旁的红点',
      description: '伏笔',
      suggestion: '补',
      anchor: {
        matchQuality: 'exact',
        charStart: desc.range.from,
        charEnd: desc.range.to,
      },
    }]
    const liveHash = stableContentHash(validHooks)
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
      formatReport: {
        status: 'valid' as const,
        pendingHooks: {
          status: 'valid' as const,
          section: 'pending_hooks' as const,
          diagnostics: [],
          // stale known map hash — resolver re-parses live text
          sourceMap: { ...hookParsed.sourceMap, contentHash: 'fnv1a64:deadbeefdeadbeef' },
          operations: [],
          beforeHash: liveHash,
          afterHash: liveHash,
          document: hookParsed.document,
          canonical: validHooks,
        },
        volumeMap: {
          status: 'valid' as const,
          section: 'volume_map' as const,
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash(validVolume), entries: [] },
          operations: [],
          beforeHash: stableContentHash(validVolume),
          afterHash: stableContentHash(validVolume),
          document: { volumes: [], pacingPrinciples: [] },
          canonical: validVolume,
        },
      },
    }

    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      semanticTargetAvailable: true,
      semanticSourceHash: liveHash,
    })
    // Must NOT stamp the stale known-map hash.
    expect(enriched[0]?.semanticSourceHash).not.toBe('fnv1a64:deadbeefdeadbeef')
  })

  it('attaches a unique semanticTarget for a structural V1 Volume Map marker', () => {
    const volumeParsed = parseVolumeMapDocument(validVolume)
    const theme = volumeParsed.sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'volume_map'
        && 'field' in entry.target
        && entry.target.field === 'theme'
      ),
    )!
    const issues: MarkerIssue[] = [{
      id: 'mk-volume-theme',
      dimension: '结构',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '主题正文',
      description: '主题偏虚',
      suggestion: '补具体冲突',
      anchor: {
        matchQuality: 'exact',
        charStart: theme.range.from,
        charEnd: theme.range.to,
      },
    }]
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
      formatReport: {
        status: 'valid' as const,
        pendingHooks: {
          status: 'valid' as const,
          section: 'pending_hooks' as const,
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash(validHooks), entries: [] },
          operations: [],
          beforeHash: stableContentHash(validHooks),
          afterHash: stableContentHash(validHooks),
          document: [],
          canonical: validHooks,
        },
        volumeMap: {
          status: 'valid' as const,
          section: 'volume_map' as const,
          diagnostics: [],
          sourceMap: volumeParsed.sourceMap,
          operations: [],
          beforeHash: volumeParsed.sourceMap.contentHash,
          afterHash: volumeParsed.sourceMap.contentHash,
          document: volumeParsed.document,
          canonical: validVolume,
        },
      },
    }

    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      id: 'mk-volume-theme',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'theme',
      },
      semanticSourceHash: volumeParsed.sourceMap.contentHash,
    })
  })

  it('re-parses structural Volume Map text when formatReport sourceMap entries are empty', () => {
    // Real Workshop/store fixtures often stamp contentHash + entries:[] while the
    // section text is already canonical. Trusting that knownMap skips re-parse
    // and marks every Volume Map issue 位置不可用.
    const volumeParsed = parseVolumeMapDocument(validVolume)
    const objective = volumeParsed.sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'volume_map'
        && 'field' in entry.target
        && entry.target.field === 'objective'
      ),
    )!
    const issues: MarkerIssue[] = [{
      id: 'mk-volume-empty-map',
      dimension: '结构',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '目标',
      description: '目标不够硬',
      suggestion: '补代价',
      anchor: {
        matchQuality: 'exact',
        charStart: objective.range.from,
        charEnd: objective.range.to,
      },
    }]
    const liveHash = stableContentHash(validVolume)
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
      formatReport: {
        status: 'valid' as const,
        pendingHooks: {
          status: 'valid' as const,
          section: 'pending_hooks' as const,
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash(validHooks), entries: [] },
          operations: [],
          beforeHash: stableContentHash(validHooks),
          afterHash: stableContentHash(validHooks),
          document: [],
          canonical: validHooks,
        },
        volumeMap: {
          status: 'valid' as const,
          section: 'volume_map' as const,
          diagnostics: [],
          sourceMap: { contentHash: liveHash, entries: [] },
          operations: [],
          beforeHash: liveHash,
          afterHash: liveHash,
          document: volumeParsed.document,
          canonical: validVolume,
        },
      },
    }

    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      id: 'mk-volume-empty-map',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
      semanticSourceHash: liveHash,
    })
  })

  it('keeps Volume Map markers fail-closed when the anchor has no unique range', () => {
    const issues: MarkerIssue[] = [{
      id: 'mk-volume-none',
      dimension: '结构',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '不存在的卷纲证据',
      description: '无法定位',
      suggestion: '换证据',
      anchor: { matchQuality: 'none' },
    }]
    const revision = {
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
    }
    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      id: 'mk-volume-none',
      semanticTargetAvailable: false,
    })
    expect(enriched[0]?.semanticTarget).toBeUndefined()
    expect(filterActionableMarkerIssues(enriched)).toEqual([])
  })

  it('attaches codexEntries character target from native JSON (not projected roles)', () => {
    const v2Content = {
      schemaVersion: 2 as const,
      story_frame: 'sf',
      volume_map: validVolume,
      codex_entries: [
        {
          id: 'codex:character:shen',
          kind: 'character' as const,
          name: '沈砚',
          data: {
            role: 'protagonist' as const,
            behavioralConstraints: [],
            knownInfo: [],
            unknownInfo: [],
          },
        },
      ],
      pending_hooks: validHooks,
    }
    const sectionText = readWorkshopSection(v2Content, 'codexEntries')
    const nameToken = JSON.stringify('沈砚')
    const charStart = sectionText.indexOf(nameToken)
    expect(charStart).toBeGreaterThanOrEqual(0)
    const issues: MarkerIssue[] = [{
      id: 'mk-codex-name',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '沈砚',
      description: '角色名可强化',
      suggestion: '补称号',
      anchor: {
        matchQuality: 'exact',
        charStart,
        charEnd: charStart + nameToken.length,
      },
    }]
    const revision = {
      version: 1,
      label: 'V2',
      content: v2Content,
      createdAt: '2026-06-14T00:00:00Z',
      source: 'architect' as const,
    }
    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, revision)
    expect(enriched[0]).toMatchObject({
      section: 'codexEntries',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
    })
    expect(enriched[0]?.semanticSourceHash).toBe(stableContentHash(sectionText))
    expect(filterActionableMarkerIssues(enriched)).toHaveLength(1)
  })

  it('drops codexEntries issues without unique semantic target from actionable rail', () => {
    const v2Content = {
      schemaVersion: 2 as const,
      story_frame: 'sf',
      volume_map: validVolume,
      codex_entries: [
        {
          id: 'codex:character:shen',
          kind: 'character' as const,
          name: '沈砚',
          data: {
            role: 'protagonist' as const,
            behavioralConstraints: [],
            knownInfo: [],
            unknownInfo: [],
          },
        },
      ],
      pending_hooks: validHooks,
    }
    const issues: MarkerIssue[] = [{
      id: 'mk-codex-none',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '不在 JSON 里的反馈散文',
      description: '无锚点',
      suggestion: '换证据',
      anchor: { matchQuality: 'none' },
    }]
    const enriched = enrichMarkerIssuesWithSemanticTargets(issues, {
      version: 1,
      label: 'V2',
      content: v2Content,
      createdAt: 't',
      source: 'architect' as const,
    })
    expect(enriched[0]?.semanticTargetAvailable).toBe(false)
    expect(filterActionableMarkerIssues(enriched)).toEqual([])
  })

  it('enriches description, notes, and data.role exact anchors to matching character fields', () => {
    const v2Content = {
      schemaVersion: 2 as const,
      story_frame: 'sf',
      volume_map: validVolume,
      codex_entries: [
        {
          id: 'codex:character:shen',
          kind: 'character' as const,
          name: '沈砚',
          description: '观风者传记',
          notes: '冷静克制',
          data: {
            role: 'protagonist' as const,
            behavioralConstraints: [],
            knownInfo: [],
            unknownInfo: [],
            currentLocation: '山门',
          },
        },
      ],
      pending_hooks: validHooks,
    }
    const sectionText = readWorkshopSection(v2Content, 'codexEntries')
    const hash = stableContentHash(sectionText)
    const fieldCases = [
      { field: 'description' as const, token: JSON.stringify('观风者传记'), evidence: '观风者传记' },
      { field: 'notes' as const, token: JSON.stringify('冷静克制'), evidence: '冷静克制' },
      { field: 'data.role' as const, token: JSON.stringify('protagonist'), evidence: 'protagonist' },
    ]
    for (const { field, token, evidence } of fieldCases) {
      const charStart = sectionText.indexOf(token)
      expect(charStart).toBeGreaterThanOrEqual(0)
      const issues: MarkerIssue[] = [{
        id: `mk-codex-${field}`,
        dimension: '角色',
        severity: 'warn',
        section: 'codexEntries',
        evidence,
        description: `定位 ${field}`,
        suggestion: '改字段',
        anchor: {
          matchQuality: 'exact',
          charStart,
          charEnd: charStart + token.length,
        },
      }]
      const enriched = enrichMarkerIssuesWithSemanticTargets(issues, {
        version: 1,
        label: 'V2',
        content: v2Content,
        createdAt: 't',
        source: 'architect' as const,
      })
      expect(enriched[0]).toMatchObject({
        semanticTargetAvailable: true,
        semanticTarget: {
          section: 'codex_entries',
          entryId: 'codex:character:shen',
          kind: 'character',
          field,
        },
        semanticSourceHash: hash,
      })
      // Must not collapse every span to name
      expect(enriched[0]?.semanticTarget).not.toMatchObject({ field: 'name' })
      expect(filterActionableMarkerIssues(enriched)).toHaveLength(1)
    }
  })
})
