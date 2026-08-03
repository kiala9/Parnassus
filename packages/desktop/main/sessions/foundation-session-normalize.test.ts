import { describe, expect, it } from 'vitest'
import {
  FOUNDATION_ANCHOR_KEYS,
  FOUNDATION_BASIS_HASH_UNKNOWN,
} from '../../shared/session'
import { appendFoundationEvidence, foundationContentHash, foundationStructuredHash } from './foundation-evidence'
import { createFoundationInterview } from './foundation-interview'
import { normalizeFoundationInterview } from './foundation-session-normalize'

const createdAt = '2026-08-02T00:00:00.000Z'
const hashA = 'a'.repeat(64)
const hashB = 'b'.repeat(64)

function basisSnapshot(fingerprint = hashA) {
  return {
    version: 1,
    revision: 1,
    fingerprint,
    capturedAt: createdAt,
    components: {
      messages: hashB,
      activeVersions: hashB,
      anchors: hashB,
      supplemental: hashB,
      comments: hashB,
      fusion: hashB,
      negativePreferences: hashB,
      readinessConflicts: hashB,
      model: hashB,
    },
  }
}

function claim(text: string) {
  return {
    text,
    decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
  }
}

function v3Fixture() {
  const base = createFoundationInterview({
    messages: [],
    providerId: 'provider-test',
    modelSlug: 'model-test',
  })
  if (!base.evidenceArchive) throw new Error('test fixture expects the current evidence archive')
  const evidence = appendFoundationEvidence(base.evidenceArchive, {
    kind: 'source_message',
    revision: 1,
    authority: 'author',
    content: '作者已确认主角必须以旧案为入口。',
  })
  const authorComment = '保留旧案入口，但不要把它写成唯一谜底。'
  const evidenceRef = {
    artifactId: evidence.artifact.artifactId,
    revision: evidence.artifact.revision,
    contentHash: evidence.artifact.contentHash,
    excerptHash: foundationContentHash(evidence.artifact.content),
    excerptSnapshot: evidence.artifact.content,
  }
  const commentResolution = {
    commentId: 'anchor:premise_hook',
    commentHash: foundationContentHash(authorComment),
    authorCommentRaw: authorComment,
    status: 'grounded',
    interpretation: '旧案是入口，不是终局答案。',
    canonicalSupplement: '主线从旧案切入，并保留后续真相翻转空间。',
    evidenceRefs: [evidenceRef],
    resolvedAt: createdAt,
    model: {
      providerId: base.model.providerId,
      modelSlug: base.model.modelSlug,
      cacheLineageId: base.cacheLineageId,
    },
  }
  const brief = {
    version: 3,
    briefId: 'brief-v3-1',
    revision: 1,
    basisFingerprint: hashA,
    reviewState: 'ready',
    unresolvedCommentIds: [],
    createdAt,
    anchors: [{
      key: 'premise_hook',
      label: base.anchors.premise_hook.label,
      status: 'custom',
      customText: '主角从一桩被注销的旧案切入神籍秩序。',
      commentResolution,
    }],
    negativePreferences: ['不写无代价逆转'],
    unresolved: FOUNDATION_ANCHOR_KEYS.filter((key) => key !== 'premise_hook'),
    synthesis: {
      projectDefinition: claim('被注销的旧案迫使主角追查神籍秩序的漏洞。'),
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: claim('每卷从一份旧档中发现新的注销矛盾。'),
        escalationPath: claim('旧档牵出的权限层级持续上升。'),
      },
      terminalPromise: claim('主角最终必须决定是否重写神籍规则。'),
      weakLinks: [{
        id: 'weak-link-1',
        kind: 'unsupported_bridge',
        statement: '旧案到神籍核心机构之间尚缺少中段压力。',
        decisionRefs: [{ kind: 'anchor', key: 'premise_hook' }],
        severity: 'watch',
        missingInformation: '需要明确谁会阻止主角调阅第二层档案。',
      }],
    },
  }
  const ref = {
    briefId: brief.briefId,
    revision: brief.revision,
    contentHash: foundationStructuredHash(brief),
  }
  const lifecycle = {
    version: 1,
    liveBasis: basisSnapshot(),
    artifacts: [{
      version: 1,
      ref,
      createdAt,
      generatedAgainstFingerprint: brief.basisFingerprint,
      brief,
    }],
    candidateRef: ref,
    confirmations: [],
    // Intentionally omitted: pre-weak-link lifecycle JSON is normalized to [].
    operation: { kind: 'idle' },
    view: {
      phase: 'candidate',
      freshness: 'unconfirmed',
      candidateState: 'ready',
      adoptable: false,
      commentGate: { kind: 'clear', commentIds: ['anchor:premise_hook'] },
      weakLinkGate: { kind: 'needs_disposition', weakLinkIds: ['weak-link-1'] },
      staleChanges: [],
      candidateBriefRef: ref,
      displayBriefRef: ref,
    },
  }
  return {
    brief,
    evidence,
    session: {
      ...base,
      version: 3,
      anchors: {
        ...base.anchors,
        premise_hook: {
          ...base.anchors.premise_hook,
          status: 'custom',
          customText: '主角从一桩被注销的旧案切入神籍秩序。',
          reason: authorComment,
        },
      },
      readinessConflicts: ['中段阻力尚待补足'],
      evidenceArchive: evidence.archive,
      briefDraft: brief,
      briefHistory: [],
      briefLifecycle: lifecycle,
    },
  }
}

function legacyV2LifecycleFixture() {
  const base = createFoundationInterview({
    messages: [],
    providerId: 'provider-test',
    modelSlug: 'model-test',
  })
  const brief = {
    version: 2,
    briefId: 'brief-v2-1',
    revision: 1,
    basisFingerprint: hashA,
    reviewState: 'ready',
    unresolvedCommentIds: [],
    createdAt,
    sourceSummary: '旧版来源摘要',
    narrativeSummary: '旧版连贯摘要',
    anchors: [],
    negativePreferences: [],
    unresolved: [],
  }
  const ref = {
    briefId: brief.briefId,
    revision: brief.revision,
    contentHash: foundationStructuredHash(brief),
  }
  return {
    ...base,
    version: 2,
    briefDraft: brief,
    briefHistory: [],
    briefLifecycle: {
      version: 1,
      liveBasis: basisSnapshot(),
      artifacts: [{
        version: 1,
        ref,
        createdAt,
        generatedAgainstFingerprint: brief.basisFingerprint,
        brief,
      }],
      candidateRef: ref,
      confirmations: [],
      operation: { kind: 'idle' },
      view: {
        phase: 'candidate',
        freshness: 'unconfirmed',
        candidateState: 'ready',
        adoptable: false,
        commentGate: { kind: 'clear', commentIds: [] },
        staleChanges: [],
      },
    },
  }
}

describe('normalizeFoundationInterview V3 persistence guard', () => {
  it('accepts structured V3 Brief artifacts and supplies legacy weak-link defaults', () => {
    const normalized = normalizeFoundationInterview(v3Fixture().session)

    expect(normalized?.briefDraft?.version).toBe(3)
    expect(normalized?.briefLifecycle?.weakLinkDispositions).toEqual([])
    expect(normalized?.readinessConflicts).toEqual(['中段阻力尚待补足'])
  })

  it('rejects duplicate model-authored supplemental IDs before they can collapse V3 aliases', () => {
    const fixture = v3Fixture()
    const first = {
      id: 'legacy-model-question-id',
      question: '第一条旧补充问题',
      status: 'custom' as const,
      customText: '第一条作者补充决定。',
      createdAt,
      updatedAt: createdAt,
    }
    const second = {
      ...first,
      question: '第二条旧补充问题',
      customText: '第二条作者补充决定。',
    }
    expect(normalizeFoundationInterview({
      ...fixture.session,
      supplementalQuestions: [first, second],
    })).toBeUndefined()
  })

  it('rejects V3 model contamination, invented decision refs, and forged evidence excerpts', () => {
    const withSummary = v3Fixture()
    expect(normalizeFoundationInterview({
      ...withSummary.session,
      briefDraft: { ...withSummary.brief, sourceSummary: '模型伪造摘要' },
    })).toBeUndefined()

    const withInventedRef = v3Fixture()
    expect(normalizeFoundationInterview({
      ...withInventedRef.session,
      briefDraft: {
        ...withInventedRef.brief,
        synthesis: {
          ...withInventedRef.brief.synthesis,
          projectDefinition: {
            ...withInventedRef.brief.synthesis.projectDefinition,
            decisionRefs: [{ kind: 'anchor', key: 'emotional_promise' }],
          },
        },
      },
    })).toBeUndefined()

    const withInvalidWeakLinkRef = v3Fixture()
    const invalidWeakLink = withInvalidWeakLinkRef.brief.synthesis.weakLinks[0]
    if (!invalidWeakLink) throw new Error('test fixture expects a V3 weak link')
    expect(normalizeFoundationInterview({
      ...withInvalidWeakLinkRef.session,
      briefDraft: {
        ...withInvalidWeakLinkRef.brief,
        synthesis: {
          ...withInvalidWeakLinkRef.brief.synthesis,
          weakLinks: [{
            ...invalidWeakLink,
            decisionRefs: [{ kind: 'supplemental', id: 'missing-decision' }],
          }],
        },
      },
    })).toBeUndefined()

    const withDuplicateWeakLink = v3Fixture()
    const originalWeakLink = withDuplicateWeakLink.brief.synthesis.weakLinks[0]
    if (!originalWeakLink) throw new Error('test fixture expects a V3 weak link')
    expect(normalizeFoundationInterview({
      ...withDuplicateWeakLink.session,
      briefDraft: {
        ...withDuplicateWeakLink.brief,
        synthesis: {
          ...withDuplicateWeakLink.brief.synthesis,
          weakLinks: [originalWeakLink, { ...originalWeakLink }],
        },
      },
    })).toBeUndefined()

    const withModelDisposition = v3Fixture()
    expect(normalizeFoundationInterview({
      ...withModelDisposition.session,
      briefDraft: {
        ...withModelDisposition.brief,
        synthesis: {
          ...withModelDisposition.brief.synthesis,
          weakLinks: [{
            ...withModelDisposition.brief.synthesis.weakLinks[0],
            disposition: { kind: 'accept_risk' },
          }],
        },
      },
    })).toBeUndefined()

    const withForgedExcerpt = v3Fixture()
    const originalAnchor = withForgedExcerpt.brief.anchors[0]
    if (!originalAnchor) throw new Error('test fixture expects a V3 anchor card')
    expect(normalizeFoundationInterview({
      ...withForgedExcerpt.session,
      briefDraft: {
        ...withForgedExcerpt.brief,
        anchors: [{
          ...originalAnchor,
          commentResolution: {
            ...originalAnchor.commentResolution,
            evidenceRefs: [{
              ...originalAnchor.commentResolution.evidenceRefs[0],
              excerptSnapshot: '伪造的证据片段',
            }],
          },
        }],
      },
    })).toBeUndefined()
  })

  it('rejects a reloaded V3 grounded resolution that cites only its current comment or decision', () => {
    for (const citedKind of ['comment', 'decision'] as const) {
      const fixture = v3Fixture()
      const reason = fixture.session.anchors.premise_hook.reason
      if (!reason) throw new Error('test fixture expects an author comment')
      const decision = appendFoundationEvidence(fixture.evidence.archive, {
        kind: 'decision',
        revision: 1,
        authority: 'author_confirmed',
        title: 'anchor:premise_hook',
        content: '当前选中的前提钩子决定。',
      })
      const comment = appendFoundationEvidence(decision.archive, {
        kind: 'comment',
        revision: 1,
        authority: 'author',
        title: 'anchor:premise_hook',
        parentRefs: [decision.artifact.artifactId],
        content: reason,
      })
      const cited = citedKind === 'comment' ? comment.artifact : decision.artifact
      const anchor = fixture.brief.anchors[0]
      if (!anchor) throw new Error('test fixture expects a V3 anchor card')
      const selfGroundedBrief = {
        ...fixture.brief,
        anchors: [{
          ...anchor,
          commentResolution: {
            ...anchor.commentResolution,
            evidenceRefs: [{
              artifactId: cited.artifactId,
              revision: cited.revision,
              contentHash: cited.contentHash,
              excerptHash: foundationContentHash(cited.content),
              excerptSnapshot: cited.content,
            }],
          },
        }],
      }

      expect(normalizeFoundationInterview({
        ...fixture.session,
        evidenceArchive: comment.archive,
        briefDraft: selfGroundedBrief,
      })).toBeUndefined()

      const lifecycleArtifact = fixture.session.briefLifecycle.artifacts[0]
      if (!lifecycleArtifact) throw new Error('test fixture expects a V3 lifecycle artifact')
      const selfGroundedRef = {
        ...lifecycleArtifact.ref,
        contentHash: foundationStructuredHash(selfGroundedBrief),
      }
      expect(normalizeFoundationInterview({
        ...fixture.session,
        evidenceArchive: comment.archive,
        briefDraft: undefined,
        briefLifecycle: {
          ...fixture.session.briefLifecycle,
          artifacts: [{
            ...lifecycleArtifact,
            ref: selfGroundedRef,
            brief: selfGroundedBrief,
          }],
          candidateRef: selfGroundedRef,
          view: {
            ...fixture.session.briefLifecycle.view,
            candidateBriefRef: selfGroundedRef,
            displayBriefRef: selfGroundedRef,
          },
        },
      })).toBeUndefined()
    }
  })

  it('keeps V1 and V2 persistence readable while defaulting old lifecycle additions', () => {
    const v1Base = createFoundationInterview({
      messages: [],
      providerId: 'provider-test',
      modelSlug: 'model-test',
    })
    const {
      evidenceArchive: ignoredEvidenceArchive,
      briefHistory: ignoredBriefHistory,
      ...v1WithoutV2Fields
    } = v1Base
    void ignoredEvidenceArchive
    void ignoredBriefHistory

    expect(normalizeFoundationInterview({ ...v1WithoutV2Fields, version: 1 })?.version).toBe(1)

    const legacyV2 = legacyV2LifecycleFixture()
    const { readinessConflicts: ignoredReadinessConflicts, ...legacyComponents } =
      legacyV2.briefLifecycle.liveBasis.components
    void ignoredReadinessConflicts
    const normalizedV2 = normalizeFoundationInterview({
      ...legacyV2,
      briefLifecycle: {
        ...legacyV2.briefLifecycle,
        liveBasis: {
          ...legacyV2.briefLifecycle.liveBasis,
          components: legacyComponents,
        },
      },
    })
    expect(normalizedV2?.version).toBe(2)
    expect(normalizedV2?.briefLifecycle?.weakLinkDispositions).toEqual([])
    expect(normalizedV2?.briefLifecycle?.liveBasis.components.readinessConflicts)
      .toBe(FOUNDATION_BASIS_HASH_UNKNOWN)
  })

  it('round-trips legacy-unknown stale changes but rejects arbitrary component hashes', () => {
    const fixture = v3Fixture()
    const staleChange = {
      id: `readinessConflicts:${hashB.slice(0, 16)}`,
      component: 'readinessConflicts',
      label: '立项冲突已变化',
      previousHash: FOUNDATION_BASIS_HASH_UNKNOWN,
      currentHash: hashB,
    }
    const withLegacySentinel = {
      ...fixture.session,
      briefLifecycle: {
        ...fixture.session.briefLifecycle,
        view: {
          ...fixture.session.briefLifecycle.view,
          staleChanges: [staleChange],
        },
      },
    }

    expect(normalizeFoundationInterview(withLegacySentinel)).toBeDefined()
    expect(normalizeFoundationInterview({
      ...withLegacySentinel,
      briefLifecycle: {
        ...withLegacySentinel.briefLifecycle,
        view: {
          ...withLegacySentinel.briefLifecycle.view,
          staleChanges: [{ ...staleChange, previousHash: 'not-a-hash' }],
        },
      },
    })).toBeUndefined()
    expect(normalizeFoundationInterview({
      ...withLegacySentinel,
      briefLifecycle: {
        ...withLegacySentinel.briefLifecycle,
        liveBasis: {
          ...withLegacySentinel.briefLifecycle.liveBasis,
          components: {
            ...withLegacySentinel.briefLifecycle.liveBasis.components,
            messages: 'not-a-hash',
          },
        },
      },
    })).toBeUndefined()
  })

  it('quarantines malformed readiness conflicts and V3 archive payloads', () => {
    const malformedConflicts = v3Fixture()
    expect(normalizeFoundationInterview({
      ...malformedConflicts.session,
      readinessConflicts: ['有效冲突', { text: '不是字符串' }],
    })).toBeUndefined()

    const malformedArchive = v3Fixture()
    const archiveAnchor = malformedArchive.brief.anchors[0]
    if (!archiveAnchor) throw new Error('test fixture expects a V3 anchor card')
    const archiveEvidenceRef = archiveAnchor.commentResolution.evidenceRefs[0]
    if (!archiveEvidenceRef) throw new Error('test fixture expects a V3 evidence ref')
    const undisclosedExcerpt = '未出现在证据档案中的伪造片段。'
    const invalidArchivedV3 = JSON.stringify({
      ...malformedArchive.brief,
      anchors: [{
        ...archiveAnchor,
        commentResolution: {
          ...archiveAnchor.commentResolution,
          evidenceRefs: [{
            ...archiveEvidenceRef,
            excerptSnapshot: undisclosedExcerpt,
            excerptHash: foundationContentHash(undisclosedExcerpt),
          }],
        },
      }],
    })
    const archived = appendFoundationEvidence(malformedArchive.evidence.archive, {
      kind: 'brief',
      revision: 2,
      authority: 'derived',
      content: invalidArchivedV3,
    }).archive
    expect(normalizeFoundationInterview({
      ...malformedArchive.session,
      evidenceArchive: archived,
    })).toBeUndefined()
  })

  it('checks evidence snapshots retained only inside immutable V3 lifecycle artifacts', () => {
    const fixture = v3Fixture()
    const lifecycleArtifact = fixture.session.briefLifecycle.artifacts[0]
    const anchor = fixture.brief.anchors[0]
    if (!lifecycleArtifact || !anchor) throw new Error('test fixture expects a V3 artifact and anchor')
    const evidenceRef = anchor.commentResolution.evidenceRefs[0]
    if (!evidenceRef) throw new Error('test fixture expects a V3 evidence ref')
    const undisclosedExcerpt = '只存在于伪造旧稿中的片段。'
    const forgedArtifactBrief = {
      ...fixture.brief,
      anchors: [{
        ...anchor,
        commentResolution: {
          ...anchor.commentResolution,
          evidenceRefs: [{
            ...evidenceRef,
            excerptSnapshot: undisclosedExcerpt,
            excerptHash: foundationContentHash(undisclosedExcerpt),
          }],
        },
      }],
    }
    const forgedRef = {
      ...lifecycleArtifact.ref,
      contentHash: foundationStructuredHash(forgedArtifactBrief),
    }
    const forgedLifecycle = {
      ...fixture.session.briefLifecycle,
      artifacts: [{
        ...lifecycleArtifact,
        ref: forgedRef,
        brief: forgedArtifactBrief,
      }],
      candidateRef: forgedRef,
      view: {
        ...fixture.session.briefLifecycle.view,
        candidateBriefRef: forgedRef,
        displayBriefRef: forgedRef,
      },
    }

    expect(normalizeFoundationInterview({
      ...fixture.session,
      briefDraft: undefined,
      briefLifecycle: forgedLifecycle,
    })).toBeUndefined()
  })

  it('keeps a stale immutable V3 artifact readable when an old supplemental card is no longer live', () => {
    const fixture = v3Fixture()
    const lifecycleArtifact = fixture.session.briefLifecycle.artifacts[0]
    if (!lifecycleArtifact) throw new Error('test fixture expects a V3 artifact')
    const historicalBrief = {
      ...fixture.brief,
      supplementalQuestions: [{
        id: 'supplemental-retired',
        question: '旧版曾追问过的补充问题',
        status: 'custom',
        customText: '这张卡只属于旧稿快照。',
      }],
    }
    const historicalRef = {
      ...lifecycleArtifact.ref,
      contentHash: foundationStructuredHash(historicalBrief),
    }
    const historicalLifecycle = {
      ...fixture.session.briefLifecycle,
      artifacts: [{
        ...lifecycleArtifact,
        ref: historicalRef,
        brief: historicalBrief,
      }],
      candidateRef: historicalRef,
      view: {
        ...fixture.session.briefLifecycle.view,
        candidateBriefRef: historicalRef,
        displayBriefRef: historicalRef,
      },
    }

    expect(normalizeFoundationInterview({
      ...fixture.session,
      briefDraft: undefined,
      briefLifecycle: historicalLifecycle,
    })).toBeDefined()
  })
})
