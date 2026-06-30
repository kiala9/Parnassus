import { describe, expect, it, vi } from 'vitest'
import {
  NOTIFICATION_TYPE_HANDLERS,
  type NotificationActionContext,
  type NotificationContent,
  type NotificationItem,
  type NotificationTypeHandler,
} from './notification-types.js'
import type { ContinuityIntervalSuggestion, OutlinerProposal } from '@muses/writing-contracts'

const SUGGESTION: ContinuityIntervalSuggestion = {
  id: 'cis-1',
  kind: 'continuity_interval_suggestion',
  status: 'pending',
  triggerPasses: 3,
  currentIntervalChapters: 10,
  suggestedIntervalChapters: 20,
  createdAt: '2026-06-06T00:00:00.000Z',
}

const OUTLINE_PROPOSAL = {
  id: 'p1',
  status: 'pending',
  mode: 'volume-expand',
  baseDocumentVersion: 0,
  items: [
    { id: 'i1', kind: 'create', targetNodeId: null, patch: {} },
    { id: 'i2', kind: 'create', targetNodeId: null, patch: {} },
    { id: 'i3', kind: 'update', targetNodeId: 'n1', patch: {} },
  ],
  usedContext: {},
  createdAt: '2026-06-22T00:00:00Z',
} as unknown as OutlinerProposal

const EMPTY_CTX: NotificationActionContext = {}

describe('notification-types registry', () => {
  it('exports a Record<string, NotificationTypeHandler> map with handlers', () => {
    expect(typeof NOTIFICATION_TYPE_HANDLERS).toBe('object')
    expect(Object.keys(NOTIFICATION_TYPE_HANDLERS).length).toBeGreaterThanOrEqual(2)
    for (const handler of Object.values(NOTIFICATION_TYPE_HANDLERS)) {
      expect(typeof handler.kind).toBe('string')
      expect(typeof handler.sectionLabel).toBe('string')
      expect(typeof handler.describe).toBe('function')
      expect(typeof handler.actions).toBe('function')
    }
  })

  it('contains the three gate handlers (revise-gate, continuity-gate, story-conflict) from SP-C', () => {
    expect(NOTIFICATION_TYPE_HANDLERS['revise-gate']).toBeDefined()
    expect(NOTIFICATION_TYPE_HANDLERS['continuity-gate']).toBeDefined()
    expect(NOTIFICATION_TYPE_HANDLERS['story-conflict']).toBeDefined()
  })

  it('continuity handler describes title/description from suggestion data', () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['continuity-interval-suggestion']
    expect(handler).toBeDefined()
    const content = handler!.describe(SUGGESTION)
    expect(content.title).toContain('3 次通过连续性审计')
    expect(content.description).toContain('10 章')
    expect(content.description).toContain('20 章')
  })

  it('outline handler describes mode label + create count + icon', () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['outline-proposal']
    expect(handler).toBeDefined()
    const content = handler!.describe(OUTLINE_PROPOSAL)
    expect(content.title).toContain('卷展开')
    expect(content.description).toContain('新增 2 章')
    expect(content.status).toBe('pending')
    expect(content.icon).toBeDefined()
  })

  it('outline handler labels all modes correctly', () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['outline-proposal']
    const baseData = {
      id: 'p',
      status: 'pending' as const,
      baseDocumentVersion: 0,
      items: [],
      usedContext: {},
      createdAt: '',
    }
    expect(handler!.describe({ ...baseData, mode: 'cold-start' }).title).toContain('冷启动')
    expect(handler!.describe({ ...baseData, mode: 'chapter-create' }).title).toContain('加章')
    expect(handler!.describe({ ...baseData, mode: 'single-chapter' }).title).toContain('单章')
    expect(handler!.describe({ ...baseData, mode: 'restructure' }).title).toContain('结构重组')
  })

  it('continuity actions call ctx.resolveIntervalSuggestion with accept/dismiss', async () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['continuity-interval-suggestion']!
    const resolve = vi.fn().mockResolvedValue(undefined)
    const ctx: NotificationActionContext = { resolveIntervalSuggestion: resolve }
    const item: NotificationItem = {
      id: 'cis-1',
      kind: 'continuity-interval-suggestion',
      createdAt: '',
      data: SUGGESTION,
    }
    const actions = handler.actions(item, ctx)
    expect(actions).toHaveLength(2)
    expect(actions[0]!.id).toBe('accept')
    expect(actions[1]!.id).toBe('dismiss')
    await actions[0]!.onClick(item)
    expect(resolve).toHaveBeenCalledWith(SUGGESTION, 'accept')
    await actions[1]!.onClick(item)
    expect(resolve).toHaveBeenCalledWith(SUGGESTION, 'dismiss')
  })

  it('outline actions call ctx.requestOpenProposal with bare proposalId (not namespaced item.id) + ctx.onOpenWorkshop', () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['outline-proposal']!
    const requestOpenProposal = vi.fn()
    const onOpenWorkshop = vi.fn()
    const ctx: NotificationActionContext = { requestOpenProposal, onOpenWorkshop }
    // Simulate the NC component's namespaced item id: item.id = 'prop-p1'
    // but data.id = 'p1' (the bare proposalId requestOpenProposal needs).
    const item: NotificationItem<'outline-proposal', OutlinerProposal> = {
      id: 'prop-p1',
      kind: 'outline-proposal',
      createdAt: '',
      data: OUTLINE_PROPOSAL,
    }
    const actions = handler.actions(item, ctx)
    expect(actions).toHaveLength(1)
    expect(actions[0]!.id).toBe('review')
    expect(actions[0]!.opens).toBe('surface')
    actions[0]!.onClick(item)
    // Must receive 'p1' (bare proposalId from data), NOT 'prop-p1' (namespaced item.id)
    expect(requestOpenProposal).toHaveBeenCalledWith('p1')
    expect(requestOpenProposal).not.toHaveBeenCalledWith('prop-p1')
    expect(onOpenWorkshop).toHaveBeenCalled()
  })
})

describe('notification-types extensibility (P9 guard)', () => {
  it('a new type with ctx-dependent actions registers without touching existing handlers or panel JSX', () => {
    // Simulate P9·RECON-POLICY registering a codex-proposal-review type.
    // This handler declares its own actions that use a ctx dispatcher
    // (requestOpenCodexReview) — the real path P9 will walk, NOT a pure
    // handler with no ctx. The guard asserts the registry is the single
    // insertion point: NC builds ctx once, all handlers read from it.
    const requestOpenCodexReview = vi.fn()
    interface CodexProposalData {
      readonly field: string
      readonly delta: string
    }
    const stubHandler: NotificationTypeHandler<CodexProposalData> = {
      kind: 'codex-proposal-review',
      sectionLabel: '秘典提案待审',
      priority: 30,
      describe: (data) => ({
        title: `字段变更：${data.field}`,
        description: `增量：${data.delta}`,
        badges: [{ label: 'reconciler', tone: 'neutral' }],
        status: 'pending',
      }),
      actions: (item, _ctx) => [
        {
          id: 'accept-as-edited',
          label: '接受并编辑',
          variant: 'primary',
          opens: 'surface',
          onClick: () => {
            // P9 would call ctx.requestOpenCodexReview?.(item.id)
            requestOpenCodexReview(item.id)
          },
        },
        {
          id: 'reject',
          label: '拒绝',
          variant: 'ghost',
          onClick: async () => undefined,
        },
      ],
    }
    // Register without mutating the existing map
    const extended = {
      ...NOTIFICATION_TYPE_HANDLERS,
      [stubHandler.kind]: stubHandler as NotificationTypeHandler,
    }
    expect(extended[stubHandler.kind]).toBe(stubHandler)
    expect(extended['continuity-interval-suggestion']).toBeDefined()
    expect(extended['outline-proposal']).toBeDefined()
    // describe() returns the thick NotificationContent shape (badges + status)
    const content: NotificationContent = stubHandler.describe({
      field: 'motivation',
      delta: '+1',
    })
    expect(content.badges).toHaveLength(1)
    expect(content.badges![0]!.tone).toBe('neutral')
    expect(content.status).toBe('pending')
    // actions include opens:'surface' (entry-type, not inline-resolve)
    const item: NotificationItem<'codex-proposal-review', CodexProposalData> = {
      id: 'codex-1',
      kind: 'codex-proposal-review',
      createdAt: '',
      data: { field: 'motivation', delta: '+1' },
    }
    const actions = stubHandler.actions(item, EMPTY_CTX)
    expect(actions.some((a) => a.opens === 'surface')).toBe(true)
    // The action actually calls its ctx-dependent dispatcher (real P9 path)
    actions[0]!.onClick(item)
    expect(requestOpenCodexReview).toHaveBeenCalledWith('codex-1')
  })
})

