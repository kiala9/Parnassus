import { describe, expect, it } from 'vitest'
import type { FoundationBriefV1 } from './session'
import { renderFoundationBriefMarkdown } from './foundation-brief-markdown'

function baseBrief(): FoundationBriefV1 {
  return {
    version: 2,
    briefId: 'brief-1',
    revision: 1,
    basisFingerprint: 'basis-1',
    reviewState: 'ready',
    unresolvedCommentIds: [],
    createdAt: '2026-08-02T00:00:00.000Z',
    sourceSummary: '神权秩序正在崩解。',
    narrativeSummary: '逃祭者追查神籍。',
    anchors: [{
      key: 'protagonist_core',
      label: '主角身份与欲望',
      status: 'answered',
      value: '逃祭活牲\n方案正文：主角从祭典逃生。\n长期影响/代价：神父持续追捕。',
      reason: '1号作队友，神父作中期对手。',
      commentResolution: {
        commentId: 'anchor:protagonist_core',
        commentHash: 'a'.repeat(64),
        authorCommentRaw: '1号作队友，神父作中期对手。',
        status: 'grounded',
        interpretation: '作者在分配角色关系。',
        canonicalSupplement: '神籍司弃吏作为前期队友，旧神父作为中期对手。',
        evidenceRefs: [{
          artifactId: 'artifact-1',
          revision: 1,
          contentHash: 'b'.repeat(64),
          excerptHash: 'c'.repeat(64),
        }],
        resolvedAt: '2026-08-02T00:00:01.000Z',
        model: {
          providerId: 'codex',
          modelSlug: 'gpt-5.6',
          cacheLineageId: 'cache-1',
        },
      },
    }],
    negativePreferences: [],
    unresolved: [],
  }
}

describe('renderFoundationBriefMarkdown', () => {
  it('hands Architect the full selected card and only the grounded canonical supplement', () => {
    const markdown = renderFoundationBriefMarkdown(baseBrief())
    expect(markdown).toContain('方案正文：主角从祭典逃生。')
    expect(markdown).toContain('长期影响/代价：神父持续追捕。')
    expect(markdown).toContain('作者补充决定：神籍司弃吏作为前期队友，旧神父作为中期对手。')
    expect(markdown).toContain('补充决定状态：已检索落证')
    expect(markdown).not.toContain('作者在分配角色关系。')
    expect(markdown).not.toContain('1号作队友，神父作中期对手。')
  })

  it('does not leak unresolved author text into the canonical handoff', () => {
    const brief = baseBrief()
    const anchor = brief.anchors[0]!
    const {
      canonicalSupplement: _canonicalSupplement,
      ...resolutionWithoutCanon
    } = anchor.commentResolution!
    void _canonicalSupplement
    const markdown = renderFoundationBriefMarkdown({
      ...brief,
      reviewState: 'needs_review',
      unresolvedCommentIds: ['anchor:protagonist_core'],
      anchors: [{
        ...anchor,
        commentResolution: {
          ...resolutionWithoutCanon,
          authorCommentRaw: '第九张里的主教照旧。',
          status: 'unresolved',
          evidenceRefs: [],
          unresolvedReason: '档案中没有第九张。',
        },
      }],
    })
    expect(markdown).not.toContain('第九张里的主教')
    expect(markdown).not.toContain('档案中没有第九张')
  })

  it('does not fall back to raw reasons when a malformed V2 item lacks a resolution', () => {
    const brief = baseBrief()
    const anchor = brief.anchors[0]!
    const { commentResolution: _commentResolution, ...withoutResolution } = anchor
    void _commentResolution
    const markdown = renderFoundationBriefMarkdown({
      ...brief,
      anchors: [withoutResolution],
    })
    expect(markdown).not.toContain('1号作队友，神父作中期对手。')
  })

  it('preserves the legacy V1 selection-reason handoff', () => {
    const brief: FoundationBriefV1 = {
      ...baseBrief(),
      version: 1,
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'custom',
        value: '神籍可以被注销。',
        reason: '调查味要重。',
      }],
    }
    expect(renderFoundationBriefMarkdown(brief)).toContain('选择理由：调查味要重。')
  })
})
