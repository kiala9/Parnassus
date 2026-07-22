import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  stableContentHash,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  parseSemanticTarget,
  resolveSemanticIssueLocation,
  SEMANTIC_LOCATION_CONTENT_CHANGED,
  SEMANTIC_LOCATION_UNAVAILABLE,
  semanticTargetSelector,
  isStructuredSemanticIssue,
  isV2AnomalousMarkerIssue,
  type MarkerIssueWithSemantic,
} from './semantic-marker-target'

const HOOK_RAW = serializeHookDocument([
  {
    id: 'H001',
    description: '谁动了玉佩',
    type: 'mystery',
    status: 'planted',
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: '卷末揭晓',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  },
])

const STORY_DOCUMENT: StoryFrameDocumentV2 = {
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
    { id: 'stage_layers', frontstage: '江湖', backstage: '朝堂' },
    {
      id: 'ending_objective',
      finalImage: '雪落空庭',
      objective: '真相公开且主角活着',
    },
  ],
}
const STORY_RAW = encodeStoryFrameDocumentV2(STORY_DOCUMENT)

const CODEX_RAW = serializeArchitectCodexEntries([
  {
    id: 'codex:character:shen',
    name: '沈白',
    kind: 'character',
    data: {
      role: 'protagonist',
      knownInfo: ['已知'],
      unknownInfo: [],
      behavioralConstraints: [],
      motivation: { surface: '表层', hidden: '里层' },
      weaknesses: [],
      blindSpots: [],
      quirkAllowlist: [],
      signatureTics: [],
      voice: {
        forbiddenWords: [],
        catchphrases: [],
        sentenceLength: 'medium',
        formalityLevel: 3,
      },
      growthArc: {
        initialFlaw: 'flaw',
        currentStage: 'stage',
        milestoneChapters: [],
      },
    },
  },
])

const CODEX_NAME_RANGE = parseArchitectCodexEntries(CODEX_RAW).sourceMap.entries.find(
  (entry) => (
    entry.target.section === 'codex_entries'
    && entry.target.entryId === 'codex:character:shen'
    && entry.target.kind === 'character'
    && entry.target.field === 'name'
  ),
)?.range
if (!CODEX_NAME_RANGE) {
  throw new Error('expected codex name source-map entry for fixture')
}

function hookIssue(over: Partial<MarkerIssueWithSemantic> = {}): MarkerIssue {
  const issue: MarkerIssueWithSemantic = {
    id: 'i1',
    dimension: '伏笔',
    severity: 'warn',
    section: 'pendingHooks',
    evidence: '谁动了玉佩',
    description: 'desc',
    suggestion: 'sugg',
    anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
    semanticTargetAvailable: true,
    semanticTarget: {
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    },
    semanticSourceHash: stableContentHash(HOOK_RAW),
    ...over,
  }
  return issue
}

describe('parseSemanticTarget', () => {
  it('rejects Hook field id and volume field keyResults', () => {
    expect(parseSemanticTarget({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'id',
    })).toBeNull()
    expect(parseSemanticTarget({
      section: 'volume_map',
      volumeId: 'V001',
      field: 'keyResults',
    })).toBeNull()
  })

  it('rejects fractional list indexes', () => {
    expect(parseSemanticTarget({
      section: 'volume_map',
      list: 'pacingPrinciples',
      index: 1.5,
    })).toBeNull()
    expect(parseSemanticTarget({
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: -1,
    })).toBeNull()
  })

  it('accepts exact allowed Hook/volume field targets', () => {
    expect(parseSemanticTarget({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    })).toEqual({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    })
    expect(parseSemanticTarget({
      section: 'volume_map',
      volumeId: 'V001',
      field: 'theme',
    })).toEqual({
      section: 'volume_map',
      volumeId: 'V001',
      field: 'theme',
    })
  })

  it('accepts only valid Story Frame card/field pairs', () => {
    expect(parseSemanticTarget({
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'theme',
    })).toEqual({
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'theme',
    })
    expect(parseSemanticTarget({
      section: 'story_frame',
      cardId: 'theme_tone',
      field: 'objective',
    })).toBeNull()
  })

  it('accepts Codex character field targets and rejects unknown fields', () => {
    expect(parseSemanticTarget({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'name',
    })).toEqual({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'name',
    })
    expect(parseSemanticTarget({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'motivation',
    })).toBeNull()
  })
})

describe('resolveSemanticIssueLocation provenance', () => {
  it('requires modern provenance; legacy without hash stays unavailable', () => {
    expect(resolveSemanticIssueLocation(hookIssue(), HOOK_RAW)).toEqual({
      status: 'available',
      target: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
    })
    const legacy = hookIssue()
    delete (legacy as { semanticSourceHash?: string }).semanticSourceHash
    expect(resolveSemanticIssueLocation(legacy, HOOK_RAW)).toEqual({
      status: 'unavailable',
      reason: SEMANTIC_LOCATION_UNAVAILABLE,
    })
  })

  it('live-reanchors when semanticSourceHash drifts but owner evidence stays unique', () => {
    const drifted = serializeHookDocument([{
      id: 'H001',
      description: '谁动了玉佩',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓-改',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    expect(resolveSemanticIssueLocation(hookIssue(), drifted)).toEqual({
      status: 'available',
      target: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
    })
  })

  it('fail-closes field target without exact evidence or trusted marker source', () => {
    const rewritten = serializeHookDocument([{
      id: 'H001',
      description: '全新描述文案',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    expect(resolveSemanticIssueLocation(
      hookIssue({ evidence: '模糊非exact' }),
      rewritten,
    )).toEqual({
      status: 'unavailable',
      reason: SEMANTIC_LOCATION_CONTENT_CHANGED,
    })
  })

  it('remints a changed field when the marker source proves sibling continuity', () => {
    const rewritten = serializeHookDocument([{
      id: 'H001',
      description: '全新描述文案',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    expect(resolveSemanticIssueLocation(
      hookIssue({ evidence: '模糊非exact' }),
      rewritten,
      HOOK_RAW,
    )).toEqual({
      status: 'available',
      target: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
    })
  })

  it('uses content-changed when the owner record disappears', () => {
    const gone = serializeHookDocument([{
      id: 'H002',
      description: '另一条伏笔',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    expect(resolveSemanticIssueLocation(hookIssue(), gone)).toEqual({
      status: 'unavailable',
      reason: SEMANTIC_LOCATION_CONTENT_CHANGED,
    })
  })

  it('fail-closes invalid legacy JSON targets even with matching hash', () => {
    const bad = {
      ...hookIssue(),
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'id',
      },
    } as unknown as MarkerIssue
    expect(resolveSemanticIssueLocation(bad, HOOK_RAW)).toEqual({
      status: 'unavailable',
      reason: SEMANTIC_LOCATION_UNAVAILABLE,
    })
  })

  it('resolves V2 Story Frame fields while leaving V1 story issues range-owned', () => {
    const v2Issue: MarkerIssue = {
      id: 'story-v2',
      dimension: '冲突',
      severity: 'warn',
      section: 'storyFrame',
      evidence: '成长',
      description: '主题需强化',
      suggestion: '收束主题',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'story_frame',
        cardId: 'theme_tone',
        field: 'theme',
      },
      semanticSourceHash: stableContentHash(STORY_RAW),
    }
    expect(isStructuredSemanticIssue(v2Issue)).toBe(true)
    expect(resolveSemanticIssueLocation(v2Issue, STORY_RAW)).toEqual({
      status: 'available',
      target: {
        section: 'story_frame',
        cardId: 'theme_tone',
        field: 'theme',
      },
    })
    expect(semanticTargetSelector(v2Issue.semanticTarget!)).toBe(
      '[data-sf-card="theme_tone"][data-sf-field="theme"]',
    )

    const v1Issue = { ...v2Issue }
    delete v1Issue.semanticTarget
    delete v1Issue.semanticTargetAvailable
    delete v1Issue.semanticSourceHash
    expect(isStructuredSemanticIssue(v1Issue)).toBe(false)
  })

  it('resolves V2 Codex character fields when hash-aligned; fail-closes without provenance', () => {
    const codexIssue: MarkerIssue = {
      id: 'codex-1',
      dimension: '角色深度',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '沈白',
      description: '名称需更鲜明',
      suggestion: '收束命名',
      anchor: {
        matchQuality: 'exact',
        line: CODEX_NAME_RANGE.line,
        charStart: CODEX_NAME_RANGE.from,
        charEnd: CODEX_NAME_RANGE.to,
      },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
      semanticSourceHash: stableContentHash(CODEX_RAW),
    }
    expect(isStructuredSemanticIssue(codexIssue)).toBe(true)
    expect(resolveSemanticIssueLocation(codexIssue, CODEX_RAW)).toEqual({
      status: 'available',
      target: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
    })
    expect(semanticTargetSelector(codexIssue.semanticTarget!)).toBe(
      '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
    )

    const bare: MarkerIssue = {
      id: 'codex-bare',
      dimension: '角色深度',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '角色动机过浅',
      description: '补充角色深层字段',
      suggestion: '手工补全动机与弱点',
      anchor: { matchQuality: 'none' },
    }
    expect(isStructuredSemanticIssue(bare)).toBe(true)
    expect(resolveSemanticIssueLocation(bare, CODEX_RAW)).toEqual({
      status: 'unavailable',
      reason: SEMANTIC_LOCATION_UNAVAILABLE,
    })
  })
})

describe('isV2AnomalousMarkerIssue', () => {
  it('is true only for V2 roles/bookRules', () => {
    expect(isV2AnomalousMarkerIssue({ section: 'roles' }, true)).toBe(true)
    expect(isV2AnomalousMarkerIssue({ section: 'bookRules' }, true)).toBe(true)
    expect(isV2AnomalousMarkerIssue({ section: 'codexEntries' }, true)).toBe(false)
    expect(isV2AnomalousMarkerIssue({ section: 'storyFrame' }, true)).toBe(false)
  })

  it('is always false on V1 even for roles/bookRules', () => {
    expect(isV2AnomalousMarkerIssue({ section: 'roles' }, false)).toBe(false)
    expect(isV2AnomalousMarkerIssue({ section: 'bookRules' }, false)).toBe(false)
  })
})
