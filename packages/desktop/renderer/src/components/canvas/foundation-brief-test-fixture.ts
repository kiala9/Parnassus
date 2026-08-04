import type { FoundationInterviewV1 } from '../../../../shared/session'

// Shared fixture for Foundation Brief panel + weak-links peer-tab panel tests.

export function interview(): FoundationInterviewV1 {
  const usage = {
    calls: 3,
    promptTokens: 320,
    completionTokens: 70,
    costReportedCalls: 1,
    cacheReadReportedCalls: 1,
    cacheWriteReportedCalls: 0,
    cacheReadTokens: 180,
    costUsd: 0.03,
  }
  return {
    version: 1,
    id: 'foundation-1',
    status: 'active',
    sourceSnapshot: 'source',
    sourceHash: 'hash',
    sourceMessageIds: [],
    model: { providerId: 'openai', modelSlug: 'gpt-5' },
    cacheLineageId: 'cache-1',
    anchors: {
      premise_hook: { key: 'premise_hook', label: '前提钩子', status: 'unanswered' },
      protagonist_core: { key: 'protagonist_core', label: '主角身份与欲望', status: 'unanswered' },
      conflict_mechanism: { key: 'conflict_mechanism', label: '冲突机制', status: 'unanswered' },
      win_loss_conditions: { key: 'win_loss_conditions', label: '胜负条件', status: 'unanswered' },
      irreversible_cost: { key: 'irreversible_cost', label: '不可逆代价', status: 'unanswered' },
      long_term_opponent: { key: 'long_term_opponent', label: '长期对手', status: 'unanswered' },
      escalation_engine: { key: 'escalation_engine', label: '连载升级引擎', status: 'unanswered' },
      emotional_promise: { key: 'emotional_promise', label: '情绪承诺与最终去向', status: 'unanswered' },
    },
    negativePreferences: [],
    usage,
    usageLineages: [{
      id: 'cache-1',
      providerId: 'openai',
      modelSlug: 'gpt-5',
      usage,
      createdAt: '2026-07-30T00:00:00.000Z',
    }],
    currentQuestion: { messageId: 'message-1', questionId: 'q-1', revision: 1 },
    createdAt: '2026-07-30T00:00:00.000Z',
    updatedAt: '2026-07-30T00:00:00.000Z',
  }
}

export function v3BriefLifecycleState(options: {
  weakLinkGate?: 'clear' | 'needs_disposition'
  weakLinkCount?: 0 | 1 | 2
  dispositions?: ReadonlyArray<{
    weakLinkId: string
    disposition: 'revise' | 'accept_risk' | 'mark_non_blocking'
    note?: string
  }>
} = {}): {
  state: FoundationInterviewV1
  candidateRef: { briefId: string; revision: number; contentHash: string }
} {
  const base = interview()
  const candidateRef = {
    briefId: 'brief-candidate',
    revision: 2,
    contentHash: 'c'.repeat(64),
  }
  const confirmedRef = {
    briefId: 'brief-confirmed',
    revision: 1,
    contentHash: 'd'.repeat(64),
  }
  const evidenceContent = JSON.stringify({
    label: '档案方案卡',
    description: '精确摘录中的方案正文。',
    consequence: '每次裁决都会暴露新的制度债。',
    comment: '先让制度受益，再让它反噬主角。',
    internal: 'not-for-raw-render',
  })
  const evidenceArtifact = {
    artifactId: 'artifact-card',
    sequence: 1,
    kind: 'card' as const,
    revision: 1,
    contentHash: 'e'.repeat(64),
    capturedAt: '2026-08-02T00:00:00.000Z',
    parentRefs: [],
    authority: 'model_proposal' as const,
    title: '01号 · 档案方案卡',
    content: evidenceContent,
  }
  const commentResolution = {
    commentId: 'supplemental:supplemental-v3',
    commentHash: 'f'.repeat(64),
    authorCommentRaw: '让公议庭先解决一案，再暴露制度债。',
    status: 'grounded' as const,
    canonicalSupplement: '公议庭的公开裁决会把地方利益带入长期制度冲突。',
    evidenceRefs: [{
      artifactId: evidenceArtifact.artifactId,
      revision: evidenceArtifact.revision,
      contentHash: evidenceArtifact.contentHash,
      excerptHash: 'a'.repeat(64),
      excerptSnapshot: evidenceContent,
    }],
    resolvedAt: '2026-08-02T00:00:00.000Z',
    model: { providerId: 'openai', modelSlug: 'gpt-5', cacheLineageId: 'cache-1' },
  }
  const bridgeWeakLink = {
    id: 'weak-v3-bridge',
    kind: 'unsupported_bridge' as const,
    statement: '地方利益为何愿意服从首轮公议庭尚未被证明。',
    decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
    severity: 'blocking' as const,
    missingInformation: '第一座城市接受公开裁决的直接交换条件。',
  }
  const paceWeakLink = {
    id: 'weak-v3-pace',
    kind: 'serialization_gap' as const,
    statement: '连载升级引擎只闭合了首卷循环，后续卷次的压力来源尚未落实。',
    decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
    severity: 'watch' as const,
  }
  const weakLinks = options.weakLinkCount === 0
    ? []
    : options.weakLinkCount === 2
      ? [bridgeWeakLink, paceWeakLink]
      : [bridgeWeakLink]
  const candidateBrief = {
    version: 3 as const,
    briefId: candidateRef.briefId,
    revision: candidateRef.revision,
    basisFingerprint: 'basis-candidate',
    reviewState: 'ready' as const,
    unresolvedCommentIds: [],
    createdAt: '2026-08-02T00:00:00.000Z',
    anchors: [{
      key: 'premise_hook' as const,
      label: '前提钩子',
      status: 'answered' as const,
      option: {
        id: 'candidate-premise',
        label: '注销令公议庭',
        description: '公开裁决罪神，并让地方共同承担后果。',
        consequence: '每次胜利都会累积制度债。',
      },
    }],
    supplementalQuestions: [{
      id: 'supplemental-v3',
      question: '公议庭如何把一案扩展成长期制度冲突？',
      status: 'answered' as const,
      option: {
        id: 'candidate-supplemental',
        label: '巡回公议庭',
        description: '各地代表轮值审理神权遗案。',
        consequence: '公开裁决会持续侵蚀地方既得利益。',
      },
      commentResolution,
    }],
    negativePreferences: [],
    unresolved: [],
    synthesis: {
      projectDefinition: {
        text: '主角以公开注销令逼迫旧神权交出裁决权。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      coherenceClaims: [{
        text: '公议庭把个案胜利变成持续的制度债。',
        decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
      }],
      serializationLogic: {
        repeatableLoop: {
          text: '每卷以一桩神权遗案开局，再让裁决反噬主角。',
          decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        },
        escalationPath: {
          text: '从一地公议庭升级到全国裁决秩序。',
          decisionRefs: [{ kind: 'supplemental' as const, id: 'supplemental-v3' }],
        },
      },
      terminalPromise: {
        text: '主角必须决定是否用新的制度复制旧神权。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
      },
      weakLinks,
    },
  }
  const confirmedBrief = {
    ...candidateBrief,
    briefId: confirmedRef.briefId,
    revision: confirmedRef.revision,
    basisFingerprint: 'basis-confirmed',
    synthesis: {
      ...candidateBrief.synthesis,
      projectDefinition: {
        ...candidateBrief.synthesis.projectDefinition,
        text: '主角秘密注销罪神，避免地方公开参与裁决。',
      },
    },
  }
  const liveBasis = {
    version: 1 as const,
    revision: 8,
    fingerprint: 'basis-live',
    capturedAt: '2026-08-02T00:00:00.000Z',
    components: {
      messages: 'messages',
      activeVersions: 'versions',
      anchors: 'anchors',
      supplemental: 'supplemental',
      comments: 'comments',
      fusion: 'fusion',
      negativePreferences: 'negative',
      model: 'model',
    },
  }
  const confirmation = {
    version: 1 as const,
    confirmationId: 'confirmation-confirmed',
    briefRef: confirmedRef,
    confirmedAgainst: { ...liveBasis, revision: 7, fingerprint: 'basis-confirmed' },
    confirmedAt: '2026-08-01T00:00:00.000Z',
    mode: 'confirm_generated' as const,
    acknowledgedChangeIds: [],
  }
  const needsDisposition = options.weakLinkGate === 'needs_disposition'
  const disposedWeakLinkIds = new Set((options.dispositions ?? []).map((entry) => entry.weakLinkId))
  const pendingWeakLinkIds = weakLinks
    .map((weakLink) => weakLink.id)
    .filter((id) => !disposedWeakLinkIds.has(id))
  const weakLinkDispositions = (options.dispositions ?? []).map((entry, index) => ({
    version: 1 as const,
    briefRef: candidateRef,
    weakLinkId: entry.weakLinkId,
    disposition: entry.disposition,
    ...(entry.note ? { note: entry.note } : {}),
    disposedAt: `2026-08-02T00:10:0${index}.000Z`,
  }))
  return {
    candidateRef,
    state: {
      ...base,
      version: 3,
      status: 'ready',
      anchors: {
        ...base.anchors,
        premise_hook: {
          key: 'premise_hook',
          label: '前提钩子',
          status: 'answered',
          option: candidateBrief.anchors[0]!.option,
        },
      },
      supplementalQuestions: [{
        id: 'supplemental-v3',
        question: '公议庭如何把一案扩展成长期制度冲突？',
        status: 'answered',
        option: candidateBrief.supplementalQuestions[0]!.option,
        createdAt: '2026-08-02T00:00:00.000Z',
        updatedAt: '2026-08-02T00:00:00.000Z',
      }],
      briefDraft: candidateBrief,
      confirmedBrief,
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        artifacts: [evidenceArtifact],
        nextSequence: 2,
      },
      briefHistory: [confirmedBrief],
      briefLifecycle: {
        version: 1,
        liveBasis,
        artifacts: [{
          version: 1,
          ref: candidateRef,
          createdAt: candidateBrief.createdAt,
          generatedAgainstFingerprint: candidateBrief.basisFingerprint,
          brief: candidateBrief,
        }, {
          version: 1,
          ref: confirmedRef,
          createdAt: confirmedBrief.createdAt,
          generatedAgainstFingerprint: confirmedBrief.basisFingerprint,
          brief: confirmedBrief,
        }],
        candidateRef,
        confirmations: [confirmation],
        weakLinkDispositions,
        activeConfirmationId: confirmation.confirmationId,
        operation: { kind: 'idle' },
        view: {
          phase: 'candidate',
          freshness: 'unconfirmed',
          candidateState: 'ready',
          adoptable: false,
          commentGate: { kind: 'clear', commentIds: [] },
          weakLinkGate: needsDisposition
            ? { kind: 'needs_disposition', weakLinkIds: pendingWeakLinkIds }
            : { kind: 'clear', weakLinkIds: [] },
          staleChanges: [],
          confirmedBriefRef: confirmedRef,
          candidateBriefRef: candidateRef,
          displayBriefRef: candidateRef,
          activeConfirmation: confirmation,
        },
      },
    } as FoundationInterviewV1,
  }
}
