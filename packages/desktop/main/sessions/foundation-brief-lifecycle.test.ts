import { describe, expect, it } from 'vitest'
import { FOUNDATION_ANCHOR_KEYS } from '../../shared/session'
import type {
  ChatMessage,
  FoundationBriefV2,
  FoundationInterviewV1,
  Session,
} from '../../shared/session'
import { createFoundationInterview } from './foundation-interview'
import { foundationBriefBasisFingerprint, foundationContentHash } from './foundation-evidence'
import {
  addFoundationBriefConfirmation,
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
    expect(changed.confirmedBrief?.narrativeSummary).toBe('连贯摘要')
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
})
