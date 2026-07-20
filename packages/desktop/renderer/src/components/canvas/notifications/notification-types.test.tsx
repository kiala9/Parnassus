import { describe, expect, it, vi } from 'vitest'
import {
  NOTIFICATION_TYPE_HANDLERS,
  sortNotificationItemsByPriority,
  type NotificationActionContext,
  type NotificationItem,
} from './notification-types.js'
import type {
  CodexChangeProposal,
  ContinuityIntervalSuggestion,
  OutlinerProposal,
} from '@muses/writing-contracts'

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

const CODEX_PROPOSAL: CodexChangeProposal = {
  id: 'cp1',
  bookId: 'book-1',
  intents: [
    {
      action: 'update',
      id: 'codex:character:lin',
      kind: 'character',
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: 'character',
        ops: [{ op: 'set', field: 'data.currentLocation', value: '皇城' }],
      },
      evidence: {
        note: 'n',
        refs: ['r'],
        field: 'data.currentLocation',
        base: '山门',
        proposed: '皇城',
      },
      sourceChapter: 7,
    },
  ],
  rationale: '林秋迁至皇城',
  status: 'pending',
  fieldDeltas: [
    { field: 'data.currentLocation', base: '山门', proposed: '皇城', evidence: 'e' },
  ],
  createdAt: '2026-07-19T00:00:00.000Z',
  generatedBy: { agent: 'reconciler' },
}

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

  it('registers codex-proposal-review (priority 30, 秘典提案待审) and opens via requestOpenCodexReview', () => {
    const handler = NOTIFICATION_TYPE_HANDLERS['codex-proposal-review']
    expect(handler).toBeDefined()
    expect(handler!.sectionLabel).toBe('秘典提案待审')
    expect(handler!.priority).toBe(30)
    const content = handler!.describe(CODEX_PROPOSAL)
    expect(content.title).toContain('林秋迁至皇城')
    expect(content.status).toBe('pending')
    expect(content.badges?.[0]?.label).toBe('reconciler')

    const conflictContent = handler!.describe({ ...CODEX_PROPOSAL, status: 'conflict' })
    expect(conflictContent.status).toBe('conflict')

    const requestOpenCodexReview = vi.fn()
    const item: NotificationItem<'codex-proposal-review', CodexChangeProposal> = {
      id: 'codex-proposal-cp1',
      kind: 'codex-proposal-review',
      createdAt: '',
      data: CODEX_PROPOSAL,
    }
    const actions = handler!.actions(item, { requestOpenCodexReview })
    expect(actions).toHaveLength(1)
    expect(actions[0]!.opens).toBe('surface')
    actions[0]!.onClick(item)
    expect(requestOpenCodexReview).toHaveBeenCalledWith('cp1', 'book-1')
    expect(requestOpenCodexReview).not.toHaveBeenCalledWith('codex-proposal-cp1')
  })

  it('sorts codex-proposal-review above outline-proposal by priority', () => {
    const items: NotificationItem[] = [
      {
        id: 'prop-1',
        kind: 'outline-proposal',
        createdAt: '2026-07-19T00:00:00.000Z',
        data: OUTLINE_PROPOSAL,
      },
      {
        id: 'codex-1',
        kind: 'codex-proposal-review',
        createdAt: '2026-07-19T00:00:01.000Z',
        data: CODEX_PROPOSAL,
      },
    ]
    expect(sortNotificationItemsByPriority(items).map((i) => i.kind)).toEqual([
      'codex-proposal-review',
      'outline-proposal',
    ])
  })

  // Restored from retired codex-seed-notification.test (cross-kind priority).
  // seed (p15) removed; chain uses remaining distinct priorities so Console
  // primary = Hub display order for mixed kinds.
  it('sort puts continuity-gate > revise-gate > outline > continuity-interval (Console primary = Hub)', () => {
    const items: NotificationItem[] = [
      { id: '1', kind: 'continuity-interval-suggestion', createdAt: 'a', data: SUGGESTION },
      {
        id: '2',
        kind: 'outline-proposal',
        createdAt: 'b',
        data: OUTLINE_PROPOSAL,
      },
      {
        id: '3',
        kind: 'revise-gate',
        createdAt: 'c',
        data: { runId: 'r1', chapter: 1, blockCount: 1 },
      },
      {
        id: '4',
        kind: 'continuity-gate',
        createdAt: 'd',
        data: { runId: 'r2', chapter: 2, pendingCount: 1 },
      },
    ]
    expect(sortNotificationItemsByPriority(items).map((i) => i.kind)).toEqual([
      'continuity-gate', // 35
      'revise-gate', // 30
      'outline-proposal', // 20
      'continuity-interval-suggestion', // 10
    ])
  })
})

describe('notification-types extensibility (P9 guard)', () => {
  it('codex-proposal-review is registered in the shared handler map (single insertion point)', () => {
    expect(NOTIFICATION_TYPE_HANDLERS['codex-proposal-review']).toBeDefined()
    expect(NOTIFICATION_TYPE_HANDLERS['continuity-interval-suggestion']).toBeDefined()
    expect(NOTIFICATION_TYPE_HANDLERS['outline-proposal']).toBeDefined()
    const handler = NOTIFICATION_TYPE_HANDLERS['codex-proposal-review']!
    const item: NotificationItem = {
      id: 'codex-proposal-cp1',
      kind: 'codex-proposal-review',
      createdAt: '',
      data: CODEX_PROPOSAL,
    }
    const actions = handler.actions(item, EMPTY_CTX)
    expect(actions.some((a) => a.opens === 'surface')).toBe(true)
  })
})

