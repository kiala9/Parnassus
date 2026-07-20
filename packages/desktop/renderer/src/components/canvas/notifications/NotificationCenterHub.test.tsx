// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { NotificationCenterHub } from './NotificationCenterHub.js'
import {
  NOTIFICATION_TYPE_HANDLERS,
  type NotificationActionContext,
  type NotificationItem,
  type NotificationTypeHandler,
} from './notification-types.js'

const SUGGESTION = {
  id: 'cis-1',
  kind: 'continuity_interval_suggestion' as const,
  status: 'pending' as const,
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
  ],
  usedContext: {},
  createdAt: '2026-06-22T00:00:00Z',
} as unknown as import('@muses/writing-contracts').OutlinerProposal

const EMPTY_CTX: NotificationActionContext = {}

function makeCtx(overrides: Partial<NotificationActionContext> = {}): NotificationActionContext {
  return {
    resolveIntervalSuggestion: vi.fn().mockResolvedValue(undefined),
    requestOpenProposal: vi.fn(),
    onOpenWorkshop: vi.fn(),
    ...overrides,
  }
}

describe('NotificationCenterHub', () => {
  afterEach(() => cleanup())

  it('renders a continuity interval suggestion with section label', () => {
    const ctx = makeCtx()
    const items: NotificationItem[] = [
      { id: 'cis-1', kind: 'continuity-interval-suggestion', createdAt: SUGGESTION.createdAt, data: SUGGESTION },
    ]
    render(
      <NotificationCenterHub
        items={items}
        handlers={NOTIFICATION_TYPE_HANDLERS}
        actionContext={ctx}
      />,
    )
    expect(screen.getByText('连续性审计')).toBeInTheDocument()
    expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '允许' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '忽略' })).toBeInTheDocument()
  })

  it('renders empty state when no items', () => {
    render(
      <NotificationCenterHub items={[]} handlers={NOTIFICATION_TYPE_HANDLERS} actionContext={EMPTY_CTX} />,
    )
    expect(screen.getByText('暂无通知')).toBeInTheDocument()
  })

  it('renders an outline proposal with review action', () => {
    const ctx = makeCtx()
    const items: NotificationItem[] = [
      { id: 'prop-p1', kind: 'outline-proposal', createdAt: '', data: OUTLINE_PROPOSAL },
    ]
    render(
      <NotificationCenterHub
        items={items}
        handlers={NOTIFICATION_TYPE_HANDLERS}
        actionContext={ctx}
      />,
    )
    expect(screen.getByText('大纲提案待审')).toBeInTheDocument()
    expect(screen.getByText('卷展开建议')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '审查→' })).toBeInTheDocument()
  })

  it('sections sorted by priority (outline 20 > continuity 10)', () => {
    const ctx = makeCtx()
    const items: NotificationItem[] = [
      { id: 'cis-1', kind: 'continuity-interval-suggestion', createdAt: '', data: SUGGESTION },
      { id: 'prop-p1', kind: 'outline-proposal', createdAt: '', data: OUTLINE_PROPOSAL },
    ]
    const { container } = render(
      <NotificationCenterHub
        items={items}
        handlers={NOTIFICATION_TYPE_HANDLERS}
        actionContext={ctx}
      />,
    )
    const labels = container.querySelectorAll('.ncp-section-label')
    expect(labels).toHaveLength(2)
    expect(labels[0]!.textContent).toBe('大纲提案待审')
    expect(labels[1]!.textContent).toBe('连续性审计')
  })

  it('clicking an action calls onClick and shows busy while pending', async () => {
    let resolveClick: () => void = () => undefined
    const onClick = vi.fn(() => new Promise<void>((resolve) => { resolveClick = resolve }))
    // Custom handler with a slow action
    const slowHandler: NotificationTypeHandler = {
      kind: 'test-slow',
      sectionLabel: '测试',
      priority: 5,
      describe: () => ({ title: '慢动作', description: '等 resolve' }),
      actions: () => [{ id: 'go', label: '执行', variant: 'primary', onClick }],
    }
    const handlers = { 'test-slow': slowHandler }
    const items: NotificationItem[] = [
      { id: 's1', kind: 'test-slow', createdAt: '', data: {} },
    ]
    render(
      <NotificationCenterHub items={items} handlers={handlers} actionContext={EMPTY_CTX} />,
    )
    const btn = screen.getByRole('button', { name: '执行' })
    fireEvent.click(btn)
    await waitFor(() => expect(btn).toBeDisabled())
    expect(onClick).toHaveBeenCalled()
    resolveClick()
    await waitFor(() => expect(btn).not.toBeDisabled())
  })

  it('action error surfaces in item error display + calls onActionError', async () => {
    const onClick = vi.fn(() => Promise.reject(new Error('IPC failed')))
    const onActionError = vi.fn()
    const errHandler: NotificationTypeHandler = {
      kind: 'test-err',
      sectionLabel: '错误测试',
      priority: 5,
      describe: () => ({ title: '会出错', description: '' }),
      actions: () => [{ id: 'go', label: '执行', variant: 'primary', onClick }],
    }
    const handlers = { 'test-err': errHandler }
    const items: NotificationItem[] = [
      { id: 'e1', kind: 'test-err', createdAt: '', data: {} },
    ]
    render(
      <NotificationCenterHub
        items={items}
        handlers={handlers}
        actionContext={EMPTY_CTX}
        onActionError={onActionError}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '执行' }))
    await waitFor(() => expect(onActionError).toHaveBeenCalled())
    expect(screen.getByText(/IPC failed/)).toBeInTheDocument()
  })

  it('renders a stub P9 codex-proposal-review type using ctx dispatcher (real P9 path)', () => {
    const requestOpenCodexReview = vi.fn()
    const stubHandler: NotificationTypeHandler<{ field: string }> = {
      kind: 'codex-proposal-review',
      sectionLabel: '秘典提案待审',
      priority: 30,
      describe: (data) => ({
        title: `字段变更：${data.field}`,
        description: '增量预览',
        badges: [{ label: 'reconciler', tone: 'neutral' }],
        status: 'pending',
      }),
      actions: (item, ctx) => [
        {
          id: 'review',
          label: '审查→',
          variant: 'primary',
          opens: 'surface',
          onClick: () => {
            // P9 handler reads its dispatcher from ctx — this is the template
            // P9 will copy. The ctx type will be extended with
            // requestOpenCodexReview when P9·RECON-POLICY lands.
            const extendedCtx = ctx as NotificationActionContext & {
              requestOpenCodexReview?: (id: string) => void
            }
            extendedCtx.requestOpenCodexReview?.(item.id)
          },
        },
        { id: 'reject', label: '拒绝', variant: 'ghost', onClick: async () => undefined },
      ],
    }
    const extendedHandlers: Record<string, NotificationTypeHandler> = {
      ...NOTIFICATION_TYPE_HANDLERS,
      [stubHandler.kind]: stubHandler as NotificationTypeHandler,
    }
    const items: NotificationItem[] = [
      { id: 'codex-1', kind: 'codex-proposal-review', createdAt: '', data: { field: 'motivation' } },
    ]
    // ctx carries the P9 dispatcher (stub) — this is the real registration path
    const ctx: NotificationActionContext & { requestOpenCodexReview?: (id: string) => void } = {
      ...EMPTY_CTX,
      requestOpenCodexReview,
    }
    render(
      <NotificationCenterHub
        items={items}
        handlers={extendedHandlers}
        actionContext={ctx}
      />,
    )
    expect(screen.getByText('秘典提案待审')).toBeInTheDocument()
    expect(screen.getByText('字段变更：motivation')).toBeInTheDocument()
    expect(screen.getByText('reconciler')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '审查→' })).toBeInTheDocument()
    // Clicking review calls the ctx dispatcher (real P9 path via ctx, not closure)
    fireEvent.click(screen.getByRole('button', { name: '审查→' }))
    expect(requestOpenCodexReview).toHaveBeenCalledWith('codex-1')
  })

  it('emits cc-tone class from content.tone and data-kind, default when tone absent', () => {
    const handlers = {
      demo: {
        kind: 'demo',
        sectionLabel: 'Demo',
        describe: () => ({ title: 't', description: 'd', tone: 'warn' }),
        actions: () => [],
      } as any
    }
    render(<NotificationCenterHub items={[{ id: 'x', kind: 'demo', createdAt: '', data: {} }]} handlers={handlers} actionContext={EMPTY_CTX} />)
    const root = screen.getByText('t').closest('[data-kind="demo"]')!
    expect(root).toHaveClass('cc-tone-warn')
  })

  it('existing outline-proposal handler renders unchanged (no tone → no cc-tone-* required)', () => {
    const items = [
      { id: 'prop-p1', kind: 'outline-proposal', createdAt: '', data: OUTLINE_PROPOSAL },
    ]
    const { container } = render(
      <NotificationCenterHub items={items} handlers={NOTIFICATION_TYPE_HANDLERS} actionContext={EMPTY_CTX} />
    )
    const root = container.querySelector('[data-kind="outline-proposal"]')!
    expect(root.className).not.toContain('cc-tone-')
  })

  it('marks the first ordered item is-primary and the rest collapsed (Hub-derived stack, spec §2.1)', () => {
    const handlers = {
      demo: {
        kind: 'demo',
        sectionLabel: 'Demo',
        describe: () => ({ title: 't', description: 'd' }),
        actions: () => [],
      } as any
    }
    const items = [
      { id: 'a', kind: 'demo', createdAt: '', data: {} },
      { id: 'b', kind: 'demo', createdAt: '', data: {} },
    ]
    render(<NotificationCenterHub items={items} handlers={handlers} actionContext={EMPTY_CTX} />)
    const roots = document.querySelectorAll('[data-kind="demo"]')
    expect(roots[0]).toHaveClass('is-primary')       // non-vacuous: first item primary
    expect(roots[1]).not.toHaveClass('is-primary')   // siblings are not primary (collapsed stack)
  })

  // Restored from retired codex-seed-notification.test — same-kind ordered
  // list is not enough: Hub must pick primary from *display* order across
  // sections when input arrives unsorted.
  it('unsorted cross-kind input still marks highest-priority displayed card is-primary', () => {
    const items: NotificationItem[] = [
      {
        id: 'low',
        kind: 'continuity-interval-suggestion',
        createdAt: '2026-01-01T00:00:00Z',
        data: SUGGESTION,
      },
      {
        id: 'high',
        kind: 'revise-gate',
        createdAt: '2026-01-01T00:00:01Z',
        data: { runId: 'r1', chapter: 1, blockCount: 1 },
      },
    ]
    render(
      <NotificationCenterHub
        items={items}
        handlers={NOTIFICATION_TYPE_HANDLERS}
        actionContext={EMPTY_CTX}
      />,
    )
    const high = document.querySelector('[data-kind="revise-gate"]')
    const low = document.querySelector('[data-kind="continuity-interval-suggestion"]')
    expect(high).toHaveClass('is-primary')
    expect(low).not.toHaveClass('is-primary')
  })
})
