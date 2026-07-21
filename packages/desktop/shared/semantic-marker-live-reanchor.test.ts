import { describe, expect, it } from 'vitest'
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import type { BookBibleSemanticTarget } from '@muses/writing-contracts'
import type { MarkerIssue } from './ipc-contract'
import {
  LIVE_REANCHOR_CONTENT_CHANGED,
  LIVE_REANCHOR_UNAVAILABLE,
  canSameIndexRemintListTarget,
  isSemanticOwnerCompatible,
  reanchorSemanticMarkerIssue,
  semanticTargetsEqual,
} from './semantic-marker-live-reanchor'

const HOOK_RAW = serializeHookDocument([{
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
}])

function volumeRaw(keyResults: readonly string[]): string {
  return serializeVolumeMapDocument({
    volumes: [{
      id: 'V001',
      title: '第一卷',
      theme: '主题',
      emotionalArc: '弧',
      objective: '目标',
      keyResults: [...keyResults],
      bridgePromise: '桥',
      irreversibleEvent: '不可逆',
    }],
    pacingPrinciples: ['节奏一'],
  })
}

function storyFrameRaw(theme = '身份与代价'): string {
  return encodeStoryFrameDocumentV2({
    schemaVersion: 2,
    cards: [
      {
        id: 'theme_tone',
        theme,
        tone: '克制',
        emotionalPromise: '每次胜利都有损失',
        protagonistDirection: '从逃避走向承担',
      },
      {
        id: 'conflict_stakes',
        coreConflict: '主角必须对抗旧秩序',
        stakes: '失败会失去故乡',
        protagonistEntryId: 'CHAR-P',
        opponentEntryIds: ['CHAR-A', 'CHAR-B'],
      },
      { id: 'stage_layers', frontstage: '争夺资格', backstage: '身份被篡改' },
      { id: 'ending_objective', finalImage: '黎明后的空城', objective: '主角公开真相' },
    ],
  })
}

function serializeCodex(entries: Parameters<typeof serializeArchitectCodexEntries>[0]): string {
  return serializeArchitectCodexEntries(entries)
}

function codexEntriesRaw(name = '沈砚'): string {
  return serializeCodex([
    {
      id: 'codex:character:shen',
      kind: 'character',
      name,
      data: {
        role: 'protagonist',
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: [],
      },
    },
  ])
}

function codexNameIssue(raw: string, over: Partial<MarkerIssue> = {}): MarkerIssue {
  const map = parseArchitectCodexEntries(raw).sourceMap
  const entry = map.entries.find((row) => (
    row.target.section === 'codex_entries'
    && row.target.kind === 'character'
    && row.target.field === 'name'
  ))!
  return {
    id: 'i-codex-name',
    dimension: '角色',
    severity: 'warn',
    section: 'codexEntries',
    evidence: '沈砚',
    description: '角色名可强化',
    suggestion: '补称号',
    anchor: {
      matchQuality: 'exact',
      charStart: entry.range.from,
      charEnd: entry.range.to,
    },
    semanticTargetAvailable: true,
    semanticTarget: entry.target,
    semanticSourceHash: stableContentHash(raw),
    ...over,
  }
}

function storyIssue(raw: string): MarkerIssue {
  const entry = parseStoryFrameDocumentV2(raw).sourceMap.entries.find((row) => (
    row.target.section === 'story_frame'
    && row.target.cardId === 'theme_tone'
    && row.target.field === 'theme'
  ))!
  return {
    id: 'i-story-theme',
    dimension: '主题',
    severity: 'warn',
    section: 'storyFrame',
    evidence: '身份与代价',
    description: '主题需更明确',
    suggestion: '收紧主题',
    anchor: {
      matchQuality: 'exact',
      charStart: entry.range.from,
      charEnd: entry.range.to,
    },
    semanticTargetAvailable: true,
    semanticTarget: entry.target,
    semanticSourceHash: stableContentHash(raw),
  }
}

function hookIssue(over: Partial<MarkerIssue> = {}): MarkerIssue {
  return {
    id: 'i-hook',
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
}

function krIssue(
  index: number,
  evidence: string,
  raw: string,
  over: Partial<MarkerIssue> = {},
): MarkerIssue {
  const parsed = parseVolumeMapDocument(raw)
  const entry = parsed.sourceMap.entries.find((row) => (
    'list' in row.target
    && row.target.list === 'keyResults'
    && row.target.volumeId === 'V001'
    && row.target.index === index
  ))!
  return {
    id: `i-kr-${index}`,
    dimension: '卷纲',
    severity: 'warn',
    section: 'volumeMap',
    evidence,
    description: 'kr',
    suggestion: 'fix',
    anchor: {
      matchQuality: 'exact',
      charStart: entry.range.from,
      charEnd: entry.range.to,
    },
    semanticTargetAvailable: true,
    semanticTarget: {
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index,
    },
    semanticSourceHash: stableContentHash(raw),
    ...over,
  }
}

describe('isSemanticOwnerCompatible', () => {
  it('keeps Hook/volume field identity immutable and allows KR index shift', () => {
    expect(isSemanticOwnerCompatible(
      { section: 'pending_hooks', recordId: 'H001', field: 'description' },
      { section: 'pending_hooks', recordId: 'H001', field: 'description' },
    )).toBe(true)
    expect(isSemanticOwnerCompatible(
      { section: 'pending_hooks', recordId: 'H001', field: 'description' },
      { section: 'pending_hooks', recordId: 'H001', field: 'notes' },
    )).toBe(false)
    expect(isSemanticOwnerCompatible(
      { section: 'volume_map', volumeId: 'V001', list: 'keyResults', index: 0 },
      { section: 'volume_map', volumeId: 'V001', list: 'keyResults', index: 2 },
    )).toBe(true)
    expect(isSemanticOwnerCompatible(
      { section: 'volume_map', volumeId: 'V001', list: 'keyResults', index: 0 },
      { section: 'volume_map', volumeId: 'V002', list: 'keyResults', index: 0 },
    )).toBe(false)
  })

  it('keeps Story Frame card and field identity immutable', () => {
    expect(isSemanticOwnerCompatible(
      { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
      { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
    )).toBe(true)
    expect(isSemanticOwnerCompatible(
      { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
      { section: 'story_frame', cardId: 'theme_tone', field: 'tone' },
    )).toBe(false)
  })
})

describe('semanticTargetsEqual', () => {
  it('compares Hook, KR, and pacing targets structurally regardless of key order', () => {
    expect(semanticTargetsEqual(
      { section: 'pending_hooks', recordId: 'H001', field: 'status' },
      { field: 'status', recordId: 'H001', section: 'pending_hooks' },
    )).toBe(true)
    expect(semanticTargetsEqual(
      { section: 'volume_map', volumeId: 'V001', list: 'keyResults', index: 2 },
      { index: 2, list: 'keyResults', volumeId: 'V001', section: 'volume_map' },
    )).toBe(true)
    expect(semanticTargetsEqual(
      { section: 'volume_map', list: 'pacingPrinciples', index: 1 },
      { index: 1, list: 'pacingPrinciples', section: 'volume_map' },
    )).toBe(true)
    expect(semanticTargetsEqual(
      { section: 'volume_map', list: 'pacingPrinciples', index: 1 },
      { index: 0, list: 'pacingPrinciples', section: 'volume_map' },
    )).toBe(false)
  })

  it('rejects persisted targets that mix field and list variants', () => {
    const mixed = {
      section: 'volume_map',
      volumeId: 'V001',
      field: 'theme',
      list: 'keyResults',
      index: 0,
    } as unknown as BookBibleSemanticTarget
    const field = {
      section: 'volume_map',
      volumeId: 'V001',
      field: 'theme',
    } as const
    const item = {
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: 0,
    } as const

    expect(semanticTargetsEqual(mixed, field)).toBe(false)
    expect(semanticTargetsEqual(mixed, item)).toBe(false)
    expect(isSemanticOwnerCompatible(mixed, field)).toBe(false)
    expect(isSemanticOwnerCompatible(mixed, item)).toBe(false)
  })
})

describe('canSameIndexRemintListTarget', () => {
  it('allows unchanged sibling after another KR rewrite', () => {
    const marker = parseVolumeMapDocument(volumeRaw(['甲', '乙'])).document
    const live = parseVolumeMapDocument(volumeRaw(['甲-改', '乙'])).document
    expect(canSameIndexRemintListTarget({
      previousTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 1,
      },
      markerDoc: marker,
      liveDoc: live,
    })).toBe(true)
  })

  it('rejects same-index target replacement without operation provenance', () => {
    const marker = parseVolumeMapDocument(volumeRaw(['甲', '乙'])).document
    const live = parseVolumeMapDocument(volumeRaw(['甲-改', '乙'])).document
    expect(canSameIndexRemintListTarget({
      previousTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      markerDoc: marker,
      liveDoc: live,
    })).toBe(false)
  })

  it('rejects duplicate unchanged text for sibling path A', () => {
    const marker = parseVolumeMapDocument(volumeRaw(['同文', '同文'])).document
    const live = parseVolumeMapDocument(volumeRaw(['同文-改', '同文'])).document
    expect(canSameIndexRemintListTarget({
      previousTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 1,
      },
      markerDoc: marker,
      liveDoc: live,
    })).toBe(false)
  })

  it('fails closed on delete / length change', () => {
    const marker = parseVolumeMapDocument(volumeRaw(['甲', '乙'])).document
    const live = parseVolumeMapDocument(volumeRaw(['乙'])).document
    expect(canSameIndexRemintListTarget({
      previousTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 0,
      },
      markerDoc: marker,
      liveDoc: live,
    })).toBe(false)
  })
})

describe('reanchorSemanticMarkerIssue', () => {
  it('aligns and safely remints V2 Story Frame card/field targets', () => {
    const original = storyFrameRaw()
    const issue = storyIssue(original)
    expect(reanchorSemanticMarkerIssue(issue, original)).toMatchObject({
      status: 'aligned',
      target: { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
    })

    const rewritten = storyFrameRaw('责任与代价')
    expect(reanchorSemanticMarkerIssue({
      issue: { ...issue, evidence: '不依赖 evidence' },
      sectionText: rewritten,
      markerSourceText: original,
    })).toMatchObject({
      status: 'reanchored',
      target: { section: 'story_frame', cardId: 'theme_tone', field: 'theme' },
    })
  })
  it('keeps aligned modern issues when live hash matches', () => {
    const result = reanchorSemanticMarkerIssue(hookIssue(), HOOK_RAW)
    expect(result.status).toBe('aligned')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    })
  })

  it('remints an unchanged field on sibling drift when exact evidence proves identity', () => {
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
    expect(stableContentHash(drifted)).not.toBe(stableContentHash(HOOK_RAW))

    const result = reanchorSemanticMarkerIssue({
      issue: hookIssue(),
      sectionText: drifted,
      markerSourceText: HOOK_RAW,
    })
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.issue.semanticSourceHash).toBe(stableContentHash(drifted))
    expect(result.target).toEqual({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    })
    expect(result.issue.anchor.matchQuality).toBe('exact')
  })

  it('fails closed when a deleted Hook id is reused by a different record', () => {
    const replacement = serializeHookDocument([{
      id: 'H001',
      description: '全新伏笔',
      type: 'threat',
      status: 'progressing',
      startChapter: 8,
      lastAdvancedChapter: 9,
      expectedPayoff: '新回收',
      payoffTiming: 'near-term',
      coreHook: false,
      notes: '新记录',
    }])

    expect(reanchorSemanticMarkerIssue({
      issue: hookIssue(),
      sectionText: replacement,
      markerSourceText: HOOK_RAW,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('does not treat an unchanged Hook target value as reused-id identity proof', () => {
    const replacement = serializeHookDocument([{
      id: 'H001',
      description: '谁动了玉佩',
      type: 'threat',
      status: 'progressing',
      startChapter: 8,
      lastAdvancedChapter: 9,
      expectedPayoff: '新回收',
      payoffTiming: 'near-term',
      coreHook: false,
      notes: '新记录',
    }])

    expect(reanchorSemanticMarkerIssue({
      issue: hookIssue({ evidence: '模糊非 exact' }),
      sectionText: replacement,
      markerSourceText: HOOK_RAW,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('fails closed when a deleted Volume id is reused by a different record', () => {
    const original = volumeRaw(['甲'])
    const titleEntry = parseVolumeMapDocument(original).sourceMap.entries.find((row) => (
      'field' in row.target
      && row.target.section === 'volume_map'
      && row.target.volumeId === 'V001'
      && row.target.field === 'title'
    ))!
    const issue: MarkerIssue = {
      id: 'i-volume-title',
      dimension: '卷纲',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '第一卷',
      description: 'volume title',
      suggestion: 'fix',
      anchor: {
        matchQuality: 'exact',
        charStart: titleEntry.range.from,
        charEnd: titleEntry.range.to,
      },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'title',
      },
      semanticSourceHash: stableContentHash(original),
    }
    const replacement = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '新卷',
        theme: '新主题',
        emotionalArc: '新情绪弧',
        objective: '新目标',
        keyResults: ['新 KR'],
        bridgePromise: '新桥',
        irreversibleEvent: '新不可逆',
      }],
      pacingPrinciples: ['新节奏'],
    })

    expect(reanchorSemanticMarkerIssue({
      issue,
      sectionText: replacement,
      markerSourceText: original,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('remints unchanged list sibling with non-exact evidence when marker source is trusted', () => {
    const original = volumeRaw(['甲关键结果', '乙关键结果'])
    const rewritten = volumeRaw(['甲关键结果-改写', '乙关键结果'])
    const sibling = krIssue(1, '乙的模糊证据', original)

    const withoutSource = reanchorSemanticMarkerIssue(sibling, rewritten)
    expect(withoutSource.status).toBe('unavailable')

    const result = reanchorSemanticMarkerIssue({
      issue: sibling,
      sectionText: rewritten,
      markerSourceText: original,
    })
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: 1,
    })
    expect(result.issue.semanticSourceHash).toBe(stableContentHash(rewritten))
  })

  it('fails closed on same-index KR replacement without operation provenance', () => {
    const original = volumeRaw(['甲', '乙'])
    const rewritten = volumeRaw(['甲', '丙'])
    const issue = krIssue(1, '模糊非 exact', original)

    const result = reanchorSemanticMarkerIssue({
      issue,
      sectionText: rewritten,
      markerSourceText: original,
    })
    expect(result).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('reanchors KR index after a preceding insert when evidence stays unique', () => {
    const original = volumeRaw(['独有证据句', '另一条'])
    const issue = krIssue(0, '独有证据句', original)
    const shifted = volumeRaw(['插入在前', '独有证据句', '另一条'])

    const result = reanchorSemanticMarkerIssue(issue, shifted)
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: 1,
    })
    expect(result.issue.semanticSourceHash).toBe(stableContentHash(shifted))
  })

  it('fails closed when duplicate KR evidence maps to multiple owner entries', () => {
    const original = volumeRaw(['重复文案', '其它'])
    const issue = krIssue(0, '重复文案', original)
    const duped = volumeRaw(['重复文案', '重复文案'])

    const result = reanchorSemanticMarkerIssue(issue, duped)
    expect(result).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('fails closed when duplicate marker evidence becomes unique after one duplicate is deleted', () => {
    const original = volumeRaw(['同文', '同文'])
    const issue = krIssue(0, '同文', original)
    const oneSurvivor = volumeRaw(['同文'])

    expect(reanchorSemanticMarkerIssue({
      issue,
      sectionText: oneSurvivor,
      markerSourceText: original,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('fails closed when target KR is deleted', () => {
    const original = volumeRaw(['独有证据句', '另一条'])
    const issue = krIssue(0, '独有证据句', original)
    const gone = volumeRaw(['另一条'])

    expect(reanchorSemanticMarkerIssue({
      issue,
      sectionText: gone,
      markerSourceText: original,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('fails closed when evidence no longer exists and list cannot remint', () => {
    const original = volumeRaw(['独有证据句', '另一条'])
    const issue = krIssue(0, '独有证据句', original)
    const gone = volumeRaw(['完全不同', '别的也不同'])

    expect(reanchorSemanticMarkerIssue(issue, gone)).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('does not revive legacy issues missing provenance', () => {
    const legacy = hookIssue()
    delete (legacy as { semanticSourceHash?: string }).semanticSourceHash
    expect(reanchorSemanticMarkerIssue(legacy, HOOK_RAW)).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_UNAVAILABLE,
    })

    const unavailable = hookIssue({ semanticTargetAvailable: false })
    expect(reanchorSemanticMarkerIssue(unavailable, HOOK_RAW)).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_UNAVAILABLE,
    })
  })

  it('remints a legitimate in-place Hook field rewrite when marker source is trusted', () => {
    const drifted = serializeHookDocument([{
      id: 'H001',
      description: '别的描述',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '卷末揭晓',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    const result = reanchorSemanticMarkerIssue({
      issue: hookIssue({ evidence: '模糊非 exact' }),
      sectionText: drifted,
      markerSourceText: HOOK_RAW,
    })
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'pending_hooks',
      recordId: 'H001',
      field: 'description',
    })
  })

  it('ignores untrusted markerSourceText whose hash drifts from issue', () => {
    const original = volumeRaw(['甲', '乙'])
    const rewritten = volumeRaw(['甲-改', '乙'])
    const sibling = krIssue(1, '模糊', original)
    const untrusted = volumeRaw(['完全另一份', '文档'])

    expect(reanchorSemanticMarkerIssue({
      issue: sibling,
      sectionText: rewritten,
      markerSourceText: untrusted,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('keeps aligned codex_character_field when live hash matches', () => {
    const raw = codexEntriesRaw()
    const issue = codexNameIssue(raw)
    expect(reanchorSemanticMarkerIssue(issue, raw)).toMatchObject({
      status: 'aligned',
      target: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
    })
  })

  it('reanchors codex_character_field on JSON key-order drift when value token is unchanged', () => {
    const original = codexEntriesRaw()
    // Same semantic entries, non-canonical key order / spacing
    const drifted = `[
  {
    "name": "沈砚",
    "kind": "character",
    "id": "codex:character:shen",
    "data": {
      "role": "protagonist",
      "behavioralConstraints": [],
      "knownInfo": [],
      "unknownInfo": []
    }
  }
]`
    expect(stableContentHash(drifted)).not.toBe(stableContentHash(original))
    const issue = codexNameIssue(original)
    const result = reanchorSemanticMarkerIssue({
      issue,
      sectionText: drifted,
      markerSourceText: original,
    })
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'name',
    })
    expect(result.issue.semanticSourceHash).toBe(stableContentHash(drifted))
  })

  it('fail-closes codex reanchor when entryId changes', () => {
    const original = codexEntriesRaw()
    const issue = codexNameIssue(original)
    const otherEntry = serializeCodex([
      {
        id: 'codex:character:other',
        kind: 'character',
        name: '沈砚',
        data: {
          role: 'ally',
          behavioralConstraints: [],
          knownInfo: [],
          unknownInfo: [],
        },
      },
    ])
    expect(reanchorSemanticMarkerIssue({
      issue,
      sectionText: otherEntry,
      markerSourceText: original,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })
  })

  it('fail-closes codex trusted remint when target field disagrees with name anchor (same entry, JSON drift)', () => {
    const original = codexEntriesRaw()
    // Same entry/values; only key order / spacing drifts so hash changes and
    // trusted remint is attempted (not the aligned short-circuit).
    const drifted = `[
  {
    "name": "沈砚",
    "kind": "character",
    "id":"codex:character:shen",
    "data": {
      "currentLocation": "山门",
      "role": "protagonist",
      "behavioralConstraints": [],
      "knownInfo": [],
      "unknownInfo": []
    }
  }
]`
    expect(stableContentHash(drifted)).not.toBe(stableContentHash(original))
    const nameIssue = codexNameIssue(original)
    // Corrupt persist: still the name exact anchor/evidence, but claims data.role.
    // role token is unchanged — old remint only checked target token equality.
    const corruptField: MarkerIssue = {
      ...nameIssue,
      semanticTarget: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'data.role',
      },
    }
    expect(reanchorSemanticMarkerIssue({
      issue: corruptField,
      sectionText: drifted,
      markerSourceText: original,
    })).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_CONTENT_CHANGED,
    })

    // Same corruption with matching hash (aligned path) must also fail closed.
    expect(reanchorSemanticMarkerIssue(corruptField, original)).toMatchObject({
      status: 'unavailable',
      reason: LIVE_REANCHOR_UNAVAILABLE,
    })
  })
})
