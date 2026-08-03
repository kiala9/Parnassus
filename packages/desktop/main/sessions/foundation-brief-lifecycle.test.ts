import { describe, expect, it } from 'vitest'
import { FOUNDATION_ANCHOR_KEYS } from '../../shared/session'
import type {
  ChatMessage,
  FoundationBriefV2,
  FoundationBriefV3,
  FoundationInterviewV1,
  Session,
} from '../../shared/session'
import { createFoundationInterview } from './foundation-interview'
import {
  appendFoundationEvidence,
  foundationBriefBasisFingerprint,
  foundationContentHash,
  foundationStructuredHash,
} from './foundation-evidence'
import {
  addFoundationBriefConfirmation,
  addFoundationWeakLinkDisposition,
  reconcileFoundationBriefLifecycle,
} from './foundation-brief-lifecycle'

const createdAt = '2026-08-02T00:00:00.000Z'

function message(id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    role: 'user',
    content,
    createdAt,
    ...extra,
  }
}

function confirmedSession(messages: ChatMessage[], activeVersionByGroup: Record<string, number> = {}): Session {
  const base = createFoundationInterview({
    messages,
    providerId: 'provider-1',
    modelSlug: 'gpt',
  })
  const anchors = Object.fromEntries(FOUNDATION_ANCHOR_KEYS.map((key, index) => [key, {
    ...base.anchors[key],
    status: 'custom' as const,
    customText: `决定 ${index + 1}`,
  }])) as FoundationInterviewV1['anchors']
  const prepared: FoundationInterviewV1 = { ...base, anchors }
  const basisFingerprint = foundationBriefBasisFingerprint(
    prepared,
    messages,
    activeVersionByGroup,
  )
  const brief: FoundationBriefV2 = {
    version: 2,
    briefId: 'brief-1',
    revision: 1,
    basisFingerprint,
    reviewState: 'ready',
    unresolvedCommentIds: [],
    createdAt,
    sourceSummary: '来源摘要',
    narrativeSummary: '连贯摘要',
    anchors: FOUNDATION_ANCHOR_KEYS.map((key, index) => ({
      key,
      label: anchors[key].label,
      status: 'custom' as const,
      value: `决定 ${index + 1}`,
    })),
    negativePreferences: [],
    unresolved: [],
  }
  return {
    id: 'session-1',
    title: 'Scratch',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt,
    updatedAt: createdAt,
    messages,
    events: [],
    activeVersionByGroup,
    foundationInterview: {
      ...prepared,
      version: 2,
      status: 'confirmed',
      briefDraft: brief,
      confirmedBrief: brief,
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        artifacts: [],
        nextSequence: 1,
      },
      briefHistory: [],
    },
  }
}

function v3Session(options: {
  readonly commentEvidence?: 'self' | 'external' | 'none'
  readonly unresolved?: FoundationBriefV3['unresolved']
  readonly withWeakLink?: boolean
} = {}): Session {
  const commentEvidence = options.commentEvidence ?? 'none'
  const base = createFoundationInterview({
    messages: [],
    providerId: 'provider-1',
    modelSlug: 'gpt',
  })
  if (!base.evidenceArchive) throw new Error('test fixture expects an evidence archive')
  const reason = '作者要求保留旧案入口，但不能把它当作唯一谜底。'
  const external = appendFoundationEvidence(base.evidenceArchive, {
    kind: 'source_message',
    revision: 1,
    authority: 'author',
    content: '作者先前确认旧案只是进入神籍秩序的入口。',
  })
  const decision = appendFoundationEvidence(external.archive, {
    kind: 'decision',
    revision: 1,
    authority: 'author_confirmed',
    title: 'anchor:premise_hook',
    content: '当前选中的旧案入口决定。',
  })
  const comment = appendFoundationEvidence(decision.archive, {
    kind: 'comment',
    revision: 1,
    authority: 'author',
    title: 'anchor:premise_hook',
    parentRefs: [decision.artifact.artifactId],
    content: reason,
  })
  const anchors = Object.fromEntries(FOUNDATION_ANCHOR_KEYS.map((key, index) => [key, {
    ...base.anchors[key],
    status: 'custom' as const,
    customText: `决定 ${index + 1}`,
    ...(key === 'premise_hook' && commentEvidence !== 'none' ? { reason } : {}),
  }])) as FoundationInterviewV1['anchors']
  const prepared: FoundationInterviewV1 = {
    ...base,
    version: 3,
    status: 'confirmed',
    anchors,
    evidenceArchive: comment.archive,
    briefHistory: [],
  }
  const premise = anchors.premise_hook
  const decisionHash = foundationStructuredHash({
    label: premise.label,
    status: premise.status,
    option: premise.option,
    customText: premise.customText,
    fusion: premise.fusion,
  })
  const cited = commentEvidence === 'self' ? comment.artifact : external.artifact
  const commentResolution = commentEvidence === 'none' ? undefined : {
    commentId: 'anchor:premise_hook',
    commentHash: foundationContentHash(reason),
    decisionHash,
    authorCommentRaw: reason,
    status: 'grounded' as const,
    interpretation: '旧案是入口，而不是提前封死的唯一谜底。',
    canonicalSupplement: '主线以旧案切入，但后续真相需要保留翻转空间。',
    evidenceRefs: [{
      artifactId: cited.artifactId,
      revision: cited.revision,
      contentHash: cited.contentHash,
      excerptHash: foundationContentHash(cited.content),
      excerptSnapshot: cited.content,
    }],
    resolvedAt: createdAt,
    model: {
      providerId: prepared.model.providerId,
      modelSlug: prepared.model.modelSlug,
      cacheLineageId: prepared.cacheLineageId,
    },
  }
  const claim = (text: string) => ({
    text,
    decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
  })
  const basisFingerprint = foundationBriefBasisFingerprint(prepared, [])
  const brief: FoundationBriefV3 = {
    version: 3,
    briefId: 'brief-v3-1',
    revision: 1,
    basisFingerprint,
    reviewState: 'ready',
    unresolvedCommentIds: [],
    createdAt,
    anchors: FOUNDATION_ANCHOR_KEYS.map((key) => ({
      key,
      label: anchors[key].label,
      status: 'custom' as const,
      customText: anchors[key].customText ?? '已确认决定',
      ...(key === 'premise_hook' && commentResolution ? { commentResolution } : {}),
    })),
    negativePreferences: [],
    unresolved: options.unresolved ?? [],
    synthesis: {
      projectDefinition: claim('旧案迫使主角追查神籍秩序的漏洞。'),
      coherenceClaims: [],
      serializationLogic: {
        repeatableLoop: claim('每卷从一份旧档中发现新的注销矛盾。'),
        escalationPath: claim('旧档牵出的权限层级持续上升。'),
      },
      terminalPromise: claim('主角最终必须决定是否重写神籍规则。'),
      weakLinks: options.withWeakLink ? [{
        id: 'weak-link-1',
        kind: 'unsupported_bridge' as const,
        statement: '旧案到神籍核心机构之间尚缺少中段压力。',
        decisionRefs: [{ kind: 'anchor' as const, key: 'premise_hook' as const }],
        severity: 'watch' as const,
      }] : [],
    },
  }
  return {
    id: 'session-v3',
    title: 'Scratch',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt,
    updatedAt: createdAt,
    messages: [],
    events: [],
    activeVersionByGroup: {},
    foundationInterview: {
      ...prepared,
      briefDraft: brief,
      confirmedBrief: brief,
    },
  }
}

describe('Foundation Brief lifecycle', () => {
  it('marks a confirmed Brief stale after a normal active Scratch message while retaining the old artifact', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!
    expect(fresh.briefLifecycle.view.freshness).toBe('fresh')

    const changed = reconcileFoundationBriefLifecycle({
      ...original,
      messages: [...original.messages, message('message-2', '再追问一个书名方向')],
      foundationInterview: fresh,
    })!

    expect(changed.briefLifecycle.view.freshness).toBe('stale')
    expect(changed.briefLifecycle.view.staleChanges.map((change) => change.component)).toContain('messages')
    expect(changed.briefLifecycle.artifacts).toHaveLength(1)
    expect(changed.briefLifecycle.view.displayBriefRef?.briefId).toBe('brief-1')
    expect(changed.confirmedBrief).toMatchObject({
      version: 2,
      narrativeSummary: '连贯摘要',
    })
  })

  it('does not stale a Brief when only host-owned archive bookkeeping changes', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!
    const changed = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...fresh,
        evidenceArchive: {
          ...fresh.evidenceArchive,
          nextSequence: 99,
        },
      },
    })!

    expect(changed.briefLifecycle.view.freshness).toBe('fresh')
    expect(changed.briefLifecycle.liveBasis.fingerprint)
      .toBe(fresh.briefLifecycle.liveBasis.fingerprint)
  })

  it('marks a confirmed Brief stale when host readiness conflicts change', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!

    const changed = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...fresh,
        readinessConflicts: ['中段阻力尚待补足'],
      },
    })!

    expect(changed.briefLifecycle.view.freshness).toBe('stale')
    expect(changed.briefLifecycle.view.staleChanges.map((change) => change.component))
      .toContain('readinessConflicts')
  })

  it('ignores an inactive sibling message but stales when the active version changes', () => {
    const active = message('message-v1', '当前版本', { versionGroupId: 'group-1', versionIndex: 0 })
    const original = confirmedSession([active], { 'group-1': 0 })
    const fresh = reconcileFoundationBriefLifecycle(original)!
    const inactive = message('message-v2', '未激活版本', { versionGroupId: 'group-1', versionIndex: 1 })

    const withInactive = reconcileFoundationBriefLifecycle({
      ...original,
      messages: [active, inactive],
      foundationInterview: fresh,
    })!
    expect(withInactive.briefLifecycle.view.freshness).toBe('fresh')

    const switched = reconcileFoundationBriefLifecycle({
      ...original,
      messages: [active, inactive],
      activeVersionByGroup: { 'group-1': 1 },
      foundationInterview: withInactive,
    })!
    expect(switched.briefLifecycle.view.freshness).toBe('stale')
    expect(switched.briefLifecycle.view.staleChanges.map((change) => change.component))
      .toEqual(expect.arrayContaining(['messages', 'activeVersions']))
  })

  it('carries the exact artifact forward against the live basis without model usage', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!
    const stale = reconcileFoundationBriefLifecycle({
      ...original,
      messages: [...original.messages, message('message-2', '新增标题讨论')],
      foundationInterview: fresh,
    })!
    const beforeUsage = stale.usage
    const ref = stale.briefLifecycle.view.activeConfirmation!.briefRef
    const carried = addFoundationBriefConfirmation(stale, {
      briefRef: ref,
      mode: 'carry_forward',
      acknowledgedChangeIds: stale.briefLifecycle.view.staleChanges.map((change) => change.id),
      operationId: 'carry-test-operation',
      previousConfirmationId: stale.briefLifecycle.activeConfirmationId ?? null,
    })

    expect(carried.briefLifecycle.view.freshness).toBe('fresh')
    expect(carried.briefLifecycle.view.activeConfirmation?.briefRef).toEqual(ref)
    expect(carried.briefLifecycle.view.activeConfirmation?.mode).toBe('carry_forward')
    expect(carried.usage).toEqual(beforeUsage)
  })

  it('keeps the old confirmed artifact on display when a distinct generated candidate becomes stale', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!
    const currentBrief = fresh.briefDraft as FoundationBriefV2
    const candidate: FoundationBriefV2 = {
      ...currentBrief,
      briefId: 'brief-2',
      revision: 2,
      narrativeSummary: '新版候选摘要',
    }
    const ready = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...fresh,
        status: 'ready',
        briefDraft: candidate,
      },
    })!
    expect(ready.briefLifecycle.view.candidateState).toBe('ready')
    expect(ready.briefLifecycle.view.displayBriefRef?.briefId).toBe('brief-2')

    const stale = reconcileFoundationBriefLifecycle({
      ...original,
      messages: [...original.messages, message('message-2', '候选生成后又追加材料')],
      foundationInterview: ready,
    })!

    expect(stale.briefLifecycle.view.freshness).toBe('stale')
    expect(stale.briefLifecycle.view.candidateState).toBe('stale')
    expect(stale.briefLifecycle.view.phase).toBe('confirmed')
    expect(stale.briefLifecycle.view.displayBriefRef?.briefId).toBe('brief-1')
  })

  it('blocks Adopt while a distinct ready candidate is still awaiting confirmation', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const fresh = reconcileFoundationBriefLifecycle(original)!
    const candidate: FoundationBriefV2 = {
      ...(fresh.briefDraft as FoundationBriefV2),
      briefId: 'brief-2',
      revision: 2,
      narrativeSummary: '新版候选摘要',
    }
    const ready = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: { ...fresh, status: 'ready', briefDraft: candidate },
    })!

    expect(ready.briefLifecycle.view.phase).toBe('candidate')
    expect(ready.briefLifecycle.view.candidateState).toBe('ready')
    expect(ready.briefLifecycle.view.adoptable).toBe(false)
  })

  it('keeps a legacy V2 comment resolution valid when its visible selected decision is unchanged', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const interview = original.foundationInterview!
    const reason = '沿用前面调查味重的方案'
    const withComment: FoundationInterviewV1 = {
      ...interview,
      anchors: {
        ...interview.anchors,
        premise_hook: { ...interview.anchors.premise_hook, reason },
      },
    }
    const basisFingerprint = foundationBriefBasisFingerprint(withComment, original.messages)
    const priorBrief = interview.confirmedBrief as FoundationBriefV2
    const brief: FoundationBriefV2 = {
      ...priorBrief,
      basisFingerprint,
      anchors: priorBrief.anchors.map((anchor) => anchor.key === 'premise_hook'
        ? {
            ...anchor,
            reason,
            commentResolution: {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash(reason),
              authorCommentRaw: reason,
              status: 'self_contained',
              interpretation: '作者要求保留调查基调。',
              canonicalSupplement: '保留调查审判基调。',
              evidenceRefs: [],
              resolvedAt: createdAt,
              model: {
                providerId: withComment.model.providerId,
                modelSlug: withComment.model.modelSlug,
                cacheLineageId: withComment.cacheLineageId,
              },
            },
          }
        : anchor),
    }
    const legacy = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...withComment,
        status: 'confirmed',
        briefDraft: brief,
        confirmedBrief: brief,
      },
    })!

    expect(legacy.briefLifecycle.view.commentGate.kind).toBe('clear')

    const changed = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...legacy,
        anchors: {
          ...legacy.anchors,
          premise_hook: { ...legacy.anchors.premise_hook, customText: '改变后的决定' },
        },
      },
    })!
    expect(changed.briefLifecycle.view.commentGate.kind).toBe('needs_resolution')
  })

  it('keeps a legacy V2 answered-card comment valid against the full persisted card value', () => {
    const original = confirmedSession([message('message-1', '原始立项材料')])
    const interview = original.foundationInterview!
    const reason = '保留这张调查案'
    const option = {
      id: 'option-investigation',
      label: '执律审神',
      description: '沿证据链调查并公开审判神籍。',
      consequence: '调查过程会暴露主角身份。',
    }
    const { customText: _customText, ...premiseWithoutCustom } = interview.anchors.premise_hook
    void _customText
    const withComment: FoundationInterviewV1 = {
      ...interview,
      anchors: {
        ...interview.anchors,
        premise_hook: {
          ...premiseWithoutCustom,
          status: 'answered',
          option,
          reason,
        },
      },
    }
    const basisFingerprint = foundationBriefBasisFingerprint(withComment, original.messages)
    const priorBrief = interview.confirmedBrief as FoundationBriefV2
    const brief: FoundationBriefV2 = {
      ...priorBrief,
      basisFingerprint,
      anchors: priorBrief.anchors.map((anchor) => anchor.key === 'premise_hook'
        ? {
            ...anchor,
            status: 'answered',
            value: [
              option.label,
              `方案正文：${option.description}`,
              `长期影响/代价：${option.consequence}`,
            ].join('\n'),
            reason,
            commentResolution: {
              commentId: 'anchor:premise_hook',
              commentHash: foundationContentHash(reason),
              authorCommentRaw: reason,
              status: 'self_contained',
              interpretation: '作者确认保留调查方案。',
              canonicalSupplement: '保留调查审判主线。',
              evidenceRefs: [],
              resolvedAt: createdAt,
              model: {
                providerId: withComment.model.providerId,
                modelSlug: withComment.model.modelSlug,
                cacheLineageId: withComment.cacheLineageId,
              },
            },
          }
        : anchor),
    }
    const legacy = reconcileFoundationBriefLifecycle({
      ...original,
      foundationInterview: {
        ...withComment,
        status: 'confirmed',
        briefDraft: brief,
        confirmedBrief: brief,
      },
    })!

    expect(legacy.briefLifecycle.view.commentGate.kind).toBe('clear')
  })

  it('does not let a self-grounded V3 comment clear the lifecycle gate on reconciliation', () => {
    const reconciled = reconcileFoundationBriefLifecycle(v3Session({
      commentEvidence: 'self',
      unresolved: [],
    }))!

    expect(reconciled.briefLifecycle.view.freshness).toBe('fresh')
    expect(reconciled.briefLifecycle.view.commentGate).toEqual({
      kind: 'needs_resolution',
      commentIds: ['anchor:premise_hook'],
    })
    expect(reconciled.briefLifecycle.view.adoptable).toBe(false)

    const active = reconciled.briefLifecycle.view.activeConfirmation
    if (!active) throw new Error('test fixture expects an active confirmation')
    const reconfirmed = addFoundationBriefConfirmation(reconciled, {
      briefRef: active.briefRef,
      mode: 'carry_forward',
      operationId: 'self-grounded-reconfirm',
      previousConfirmationId: reconciled.briefLifecycle.activeConfirmationId ?? null,
    })
    expect(reconfirmed.briefLifecycle.view.commentGate.kind).toBe('needs_resolution')
    expect(reconfirmed.briefLifecycle.view.adoptable).toBe(false)
  })

  it('keeps a force-generated V3 Brief preview-only while decisions remain unresolved', () => {
    const reconciled = reconcileFoundationBriefLifecycle(v3Session({
      commentEvidence: 'external',
      unresolved: ['conflict_mechanism'],
    }))!
    const active = reconciled.briefLifecycle.view.activeConfirmation
    if (!active) throw new Error('test fixture expects an active confirmation')

    expect(reconciled.briefLifecycle.view.commentGate.kind).toBe('clear')
    expect(reconciled.briefLifecycle.view.weakLinkGate.kind).toBe('clear')
    expect(reconciled.briefLifecycle.view.adoptable).toBe(false)

    const reconfirmed = addFoundationBriefConfirmation(reconciled, {
      briefRef: active.briefRef,
      mode: 'carry_forward',
      operationId: 'force-generated-preview',
      previousConfirmationId: reconciled.briefLifecycle.activeConfirmationId ?? null,
    })
    expect(reconfirmed.briefLifecycle.view.adoptable).toBe(false)
  })

  it('does not apply an accepted-risk disposition from a different Brief content hash', () => {
    const session = v3Session({ commentEvidence: 'none', unresolved: [], withWeakLink: true })
    const reconciled = reconcileFoundationBriefLifecycle(session)!
    const ref = reconciled.briefLifecycle.view.displayBriefRef
    if (!ref) throw new Error('test fixture expects a displayed V3 Brief')
    const withForeignDisposition = addFoundationWeakLinkDisposition(reconciled, {
      briefRef: { ...ref, contentHash: 'f'.repeat(64) },
      weakLinkId: 'weak-link-1',
      disposition: 'accept_risk',
    })
    const afterReconcile = reconcileFoundationBriefLifecycle({
      ...session,
      foundationInterview: withForeignDisposition,
    })!

    expect(afterReconcile.briefLifecycle.view.weakLinkGate).toEqual({
      kind: 'needs_disposition',
      weakLinkIds: ['weak-link-1'],
    })
    expect(afterReconcile.briefLifecycle.view.adoptable).toBe(false)
  })
})
