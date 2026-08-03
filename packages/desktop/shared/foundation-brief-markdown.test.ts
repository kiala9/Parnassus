import { describe, expect, it } from 'vitest'
import type {
  FoundationBriefV1,
  FoundationBriefV3,
  FoundationWeakLinkDispositionV1,
} from './session'
import {
  createFoundationContract,
  renderFoundationBriefMarkdown,
} from './foundation-brief-markdown'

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

  it('projects V3 evidence to audit metadata before the Architect contract boundary', () => {
    const rawExcerpt = 'SOURCE_ONLY_SENTINEL：神父在旧档案里藏着被抹去的神籍册。'
    const skippedQuestion = 'SKIPPED_QUESTION_SENTINEL：既然神父保管注销册，该如何处置？'
    const supplementalId = 'MODEL_SUPPLEMENT_ID_SENTINEL'
    const optionId = 'MODEL_OPTION_ID_SENTINEL'
    const slotId = 'MODEL_SLOT_ID_SENTINEL'
    const fusionOptionId = 'MODEL_FUSION_OPTION_ID_SENTINEL'
    const fusionSlotId = 'MODEL_FUSION_SLOT_ID_SENTINEL'
    const skippedSupplementalId = 'MODEL_SKIPPED_SUPPLEMENT_ID_SENTINEL'
    const brief: FoundationBriefV3 = {
      version: 3,
      briefId: 'brief-v3',
      revision: 2,
      basisFingerprint: 'basis-v3',
      reviewState: 'needs_review',
      unresolvedCommentIds: [`supplemental:${skippedSupplementalId}`],
      createdAt: '2026-08-02T00:00:00.000Z',
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'custom',
        customText: '神籍可以被注销。',
        commentResolution: {
          commentId: 'anchor:premise_hook',
          commentHash: 'a'.repeat(64),
          authorCommentRaw: '旧神父照旧追捕主角。',
          status: 'grounded',
          canonicalSupplement: '旧神父持续追捕主角。',
          evidenceRefs: [{
            artifactId: 'artifact-source-1',
            revision: 1,
            contentHash: 'b'.repeat(64),
            excerptHash: 'c'.repeat(64),
            excerptSnapshot: rawExcerpt,
          }],
          resolvedAt: '2026-08-02T00:00:01.000Z',
          model: {
            providerId: 'codex',
            modelSlug: 'gpt-5.6',
            cacheLineageId: 'cache-v3',
          },
        },
      }],
      supplementalQuestions: [{
        id: supplementalId,
        question: 'MODEL_SUPPLEMENT_QUESTION_SENTINEL：主角如何兑现注销誓言？',
        status: 'answered',
        option: {
          id: optionId,
          slotId,
          label: '公开注销神籍',
          description: '主角当众注销一名旧神的神籍。',
          consequence: '旧神权会立刻组织反扑。',
        },
        fusion: {
          generation: 2,
          sourceOptions: [{
            id: fusionOptionId,
            slotId: fusionSlotId,
            label: '公开仪式',
            description: '让城民见证注销结果。',
          }],
          strategy: 'causal',
        },
        commentResolution: {
          commentId: `supplemental:${supplementalId}`,
          commentHash: 'f'.repeat(64),
          authorCommentRaw: '主角要把公开仪式做成连载循环。',
          status: 'self_contained',
          canonicalSupplement: '每次公开注销都会迫使新的旧神权势力现身。',
          evidenceRefs: [],
          resolvedAt: '2026-08-02T00:00:01.000Z',
          model: {
            providerId: 'codex',
            modelSlug: 'gpt-5.6',
            cacheLineageId: 'cache-v3',
          },
        },
      }, {
        id: skippedSupplementalId,
        question: skippedQuestion,
        status: 'skipped',
        commentResolution: {
          commentId: `supplemental:${skippedSupplementalId}`,
          commentHash: 'f'.repeat(64),
          authorCommentRaw: 'SKIPPED_COMMENT_SENTINEL：沿用注销册设定。',
          status: 'unresolved',
          evidenceRefs: [],
          unresolvedReason: 'SKIPPED_SUPPLEMENT_SENTINEL：神父保管注销册。',
          resolvedAt: '2026-08-02T00:00:01.000Z',
          model: {
            providerId: 'codex',
            modelSlug: 'gpt-5.6',
            cacheLineageId: 'cache-v3',
          },
        },
      }],
      negativePreferences: [],
      unresolved: [],
      synthesis: {
        projectDefinition: {
          text: '以注销神籍挑战神权秩序。',
          decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
        },
        coherenceClaims: [{
          text: '公开注销能把每次胜利转成下一轮反扑。',
          decisionRefs: [{ kind: 'supplemental', id: supplementalId }],
        }],
        serializationLogic: {
          repeatableLoop: {
            text: '每次注销都会引发新的反扑。',
            decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          },
          escalationPath: {
            text: '注销对象逐步升级。',
            decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          },
        },
        terminalPromise: {
          text: '主角最终决定是否保留神权。',
          decisionRefs: [{ kind: 'supplemental', id: supplementalId }],
        },
        weakLinks: [{
          id: 'risk-1',
          kind: 'unsupported_bridge',
          statement: '中段反扑层级尚未明确。',
          decisionRefs: [{ kind: 'supplemental', id: supplementalId }],
          severity: 'watch',
        }],
      },
    }
    const dispositions: FoundationWeakLinkDispositionV1[] = [{
      version: 1,
      briefRef: {
        briefId: brief.briefId,
        revision: brief.revision,
        contentHash: 'd'.repeat(64),
      },
      weakLinkId: 'risk-1',
      disposition: 'accept_risk',
      disposedAt: '2026-08-02T00:00:02.000Z',
    }, {
      version: 1,
      briefRef: {
        briefId: brief.briefId,
        revision: brief.revision,
        contentHash: 'e'.repeat(64),
      },
      weakLinkId: 'risk-1',
      disposition: 'accept_risk',
      disposedAt: '2026-08-02T00:00:03.000Z',
    }]

    const contract = createFoundationContract(brief, dispositions, 'e'.repeat(64))

    if (!contract) throw new Error('test fixture expects a V3 Foundation Contract')

    expect(contract).toMatchObject({
      provenance: {
        briefId: 'brief-v3',
        revision: 2,
        contentHash: 'e'.repeat(64),
      },
      acceptedRisks: [{ id: 'risk-1' }],
    })
    const supplementalDecision = contract.canonicalDecisions.find(
      (decision) => decision.ref.kind === 'supplemental',
    )
    expect(supplementalDecision).toMatchObject({
      ref: { kind: 'supplemental', id: 'supplemental-01' },
      option: {
        id: 'supplemental-01-selected',
        label: '公开注销神籍',
      },
      fusion: {
        sourceOptions: [{ id: 'supplemental-01-fusion-source-01' }],
      },
    })
    expect(supplementalDecision?.option).not.toHaveProperty('slotId')
    expect(supplementalDecision?.fusion?.sourceOptions[0]).not.toHaveProperty('slotId')
    expect(contract.groundedSupplements).toEqual(expect.arrayContaining([
      expect.objectContaining({
        decisionRef: { kind: 'anchor', key: 'premise_hook' },
        evidenceRefs: [expect.objectContaining({
          artifactId: 'artifact-source-1',
          contentHash: 'b'.repeat(64),
          excerptHash: 'c'.repeat(64),
        })],
      }),
      expect.objectContaining({
        decisionRef: { kind: 'supplemental', id: 'supplemental-01' },
        text: '每次公开注销都会迫使新的旧神权势力现身。',
      }),
    ]))
    expect(contract.derivedSynthesis.coherenceClaims).toEqual([
      expect.objectContaining({
        decisionRefs: [{ kind: 'supplemental', id: 'supplemental-01' }],
      }),
    ])
    expect(contract.acceptedRisks).toEqual([
      expect.objectContaining({
        decisionRefs: [{ kind: 'supplemental', id: 'supplemental-01' }],
      }),
    ])
    expect(contract.unresolved).toEqual(['supplemental-unresolved-01'])

    const serializedContract = JSON.stringify(contract)
    expect(serializedContract).not.toContain(rawExcerpt)
    expect(serializedContract).not.toContain('excerptSnapshot')
    expect(serializedContract).not.toContain(skippedQuestion)
    expect(serializedContract).not.toContain('SKIPPED_SUPPLEMENT_SENTINEL')
    expect(serializedContract).not.toContain(supplementalId)
    expect(serializedContract).not.toContain(optionId)
    expect(serializedContract).not.toContain(slotId)
    expect(serializedContract).not.toContain(fusionOptionId)
    expect(serializedContract).not.toContain(fusionSlotId)
    expect(serializedContract).not.toContain(skippedSupplementalId)
    expect(serializedContract).not.toContain('"slotId"')
  })

  it('routes mark_non_blocking weak links to deferredCreativeDecisions, never to acceptedRisks', () => {
    const brief: FoundationBriefV3 = {
      version: 3,
      briefId: 'brief-v3-deferred',
      revision: 3,
      basisFingerprint: 'basis-v3',
      reviewState: 'ready',
      unresolvedCommentIds: [],
      createdAt: '2026-08-02T00:00:00.000Z',
      anchors: [{
        key: 'premise_hook',
        label: '前提钩子',
        status: 'custom',
        customText: '神籍可以被注销。',
      }],
      supplementalQuestions: [],
      negativePreferences: [],
      unresolved: [],
      synthesis: {
        projectDefinition: {
          text: '以注销神籍挑战神权秩序。',
          decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
        },
        coherenceClaims: [],
        serializationLogic: {
          repeatableLoop: {
            text: '每次注销都会引发新的反扑。',
            decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          },
          escalationPath: {
            text: '注销对象逐步升级。',
            decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          },
        },
        terminalPromise: {
          text: '主角最终决定是否保留神权。',
          decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
        },
        weakLinks: [{
          id: 'risk-accepted',
          kind: 'unsupported_bridge',
          statement: '中段反扑层级尚未明确。',
          decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          severity: 'watch',
        }, {
          id: 'gap-deferred',
          kind: 'serialization_gap',
          statement: '九道神籍的升级顺序尚未闭合。',
          decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
          severity: 'blocking',
          missingInformation: '各卷对应的注销目标。',
        }],
      },
    }
    const briefRef = {
      briefId: brief.briefId,
      revision: brief.revision,
      contentHash: 'e'.repeat(64),
    }
    const dispositions: FoundationWeakLinkDispositionV1[] = [{
      version: 1,
      briefRef,
      weakLinkId: 'risk-accepted',
      disposition: 'accept_risk',
      disposedAt: '2026-08-02T00:00:02.000Z',
    }, {
      version: 1,
      briefRef,
      weakLinkId: 'gap-deferred',
      disposition: 'mark_non_blocking',
      note: '交给 Architect 排布九卷节奏。',
      disposedAt: '2026-08-02T00:00:03.000Z',
    }, {
      version: 1,
      // Recorded against an older Brief revision; must never carry over.
      briefRef: { ...briefRef, contentHash: 'd'.repeat(64) },
      weakLinkId: 'gap-deferred',
      disposition: 'mark_non_blocking',
      note: 'STALE_DELEGATION_SENTINEL：旧 revision 的委托。',
      disposedAt: '2026-08-02T00:00:01.000Z',
    }]

    const contract = createFoundationContract(brief, dispositions, 'e'.repeat(64))
    if (!contract) throw new Error('test fixture expects a V3 Foundation Contract')

    expect(contract.acceptedRisks.map((risk) => risk.id)).toEqual(['risk-accepted'])
    expect(contract.deferredCreativeDecisions).toEqual([
      expect.objectContaining({
        id: 'gap-deferred',
        kind: 'serialization_gap',
        statement: '九道神籍的升级顺序尚未闭合。',
        decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
        missingInformation: '各卷对应的注销目标。',
        disposition: expect.objectContaining({
          kind: 'mark_non_blocking',
          note: '交给 Architect 排布九卷节奏。',
        }),
      }),
    ])
    expect(JSON.stringify(contract)).not.toContain('STALE_DELEGATION_SENTINEL')

    // A delegation that only exists on an older revision leaves no region.
    const staleOnly = createFoundationContract(brief, [dispositions[2]!], 'e'.repeat(64))
    expect(staleOnly).not.toHaveProperty('deferredCreativeDecisions')
  })
})
