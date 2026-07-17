import { describe, expect, it } from 'vitest'
import { serializeHookDocument, stableContentHash } from '@muses/writing-formats'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  parseSemanticTarget,
  resolveSemanticIssueLocation,
  SEMANTIC_LOCATION_CONTENT_CHANGED,
  SEMANTIC_LOCATION_UNAVAILABLE,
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
})
