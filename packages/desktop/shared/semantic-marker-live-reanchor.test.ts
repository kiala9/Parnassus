import { describe, expect, it } from 'vitest'
import {
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import type { MarkerIssue } from './ipc-contract'
import {
  LIVE_REANCHOR_CONTENT_CHANGED,
  LIVE_REANCHOR_UNAVAILABLE,
  canSameIndexRemintListTarget,
  isSemanticOwnerCompatible,
  reanchorSemanticMarkerIssue,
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

  it('allows in-place rewrite of the target KR', () => {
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
    })).toBe(true)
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

  it('remints field target on sibling drift without requiring exact evidence', () => {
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

    // Fuzzy / non-exact evidence still remints when the field target exists.
    const result = reanchorSemanticMarkerIssue(
      hookIssue({ evidence: '玉佩相关' }),
      drifted,
    )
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

  it('remints same-index after in-place KR rewrite when marker source is trusted', () => {
    const original = volumeRaw(['独有证据句', '另一条'])
    const rewritten = volumeRaw(['独有证据句-改写', '另一条'])
    const issue = krIssue(0, '模糊非 exact', original)

    const result = reanchorSemanticMarkerIssue({
      issue,
      sectionText: rewritten,
      markerSourceText: original,
    })
    expect(result.status).toBe('reanchored')
    if (result.status === 'unavailable') return
    expect(result.target).toEqual({
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: 0,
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

  it('remints same field when evidence text appears in a different field', () => {
    const drifted = serializeHookDocument([{
      id: 'H001',
      description: '别的描述',
      type: 'mystery',
      status: 'planted',
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: '谁动了玉佩',
      payoffTiming: 'mid-arc',
      coreHook: true,
      notes: '',
    }])
    const result = reanchorSemanticMarkerIssue(hookIssue(), drifted)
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
})
