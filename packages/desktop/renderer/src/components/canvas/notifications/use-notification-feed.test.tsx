// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../contexts/run-gate-store'
import { emptySlice, type RunGateSlice } from '../../../contexts/gate-slice-reducer'
import { useNotificationFeed } from './use-notification-feed'

const mockUseContinuityNotifications = vi.fn()
const mockUseOutlinerRunCtx = vi.fn()
const mockUseRuns = vi.fn()
const mockUseLiveRuns = vi.fn()

vi.mock('../../../hooks/use-continuity-notifications.js', () => ({
  useContinuityNotifications: () => mockUseContinuityNotifications()
}))
vi.mock('../outline-workshop/OutlinerRunContext.js', () => ({
  useOutlinerRunCtx: () => mockUseOutlinerRunCtx(),
  OutlinerRunProvider: ({ children }: any) => children
}))
vi.mock('./codex-seed-notification-context.js', () => ({
  CodexSeedNotificationProvider: ({ children }: any) => children,
  useCodexSeedNotification: () => ({
    bookId: null,
    lastOpenedAt: null,
    status: null,
    visible: false,
    refresh: vi.fn(),
    requestSeedImport: vi.fn(),
    dismissSeedLater: vi.fn(),
  }),
}))

const mockUseCodexProposalNotification = vi.fn()
vi.mock('./codex-proposal-notification-context.js', () => ({
  CodexProposalNotificationProvider: ({ children }: any) => children,
  useCodexProposalNotification: () => mockUseCodexProposalNotification(),
}))
vi.mock('../../../hooks/use-runs.js', () => ({
  useRuns: () => mockUseRuns()
}))
vi.mock('../../../hooks/use-live-runs.js', () => ({
  useLiveRuns: () => mockUseLiveRuns()
}))

describe('useNotificationFeed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseContinuityNotifications.mockReturnValue({
      pendingIntervalSuggestions: [],
      resolveIntervalSuggestion: vi.fn(),
    })
    mockUseOutlinerRunCtx.mockReturnValue({
      pendingProposals: [],
      requestOpenProposal: vi.fn(),
    })
    mockUseRuns.mockReturnValue({ runs: [] })
    mockUseLiveRuns.mockReturnValue({ runs: [] })
    mockUseCodexProposalNotification.mockReturnValue({
      bookId: null,
      reviewableProposals: [],
      reload: vi.fn(),
    })
  })

  const sliceFor = (over: Partial<RunGateSlice> & { runId: string }): RunGateSlice => ({
    ...emptySlice(over.runId),
    chapter: 1,
    ...over,
  })

  function renderFeed(slices: RunGateSlice[]) {
    const initial = new Map(slices.map((s) => [s.runId, s]))
    return renderHook(() => useNotificationFeed(), {
      wrapper: ({ children }) => (
        <RunGateStoreProvider initialGates={initial}>{children}</RunGateStoreProvider>
      ),
    })
  }

  it('yields revise-gate item when active (gate-parked reviseGate)', () => {
    const { result } = renderFeed([
      sliceFor({
        runId: 'r1',
        chapter: 3,
        status: 'awaiting-revise-decision',
        reviseGate: { runId: 'r1', chapter: 3, auditReport: { totalIssues: 2, severityCounts: { block: 2 } } } as any,
      }),
    ])
    const item = result.current.items.find((i) => i.kind === 'revise-gate')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 3, blockCount: 2 })
  })

  it('yields continuity-gate item when active with unresolved count', () => {
    const { result } = renderFeed([
      sliceFor({
        runId: 'r1',
        chapter: 4,
        continuityGate: {
          runId: 'r1',
          chapter: 4,
          phase: 'awaiting_continuity_acceptance',
          pending: {
            issues: [
              { id: 'i1', severity: 'block' },
              { id: 'i2', severity: 'warn' },
              { id: 'i3', severity: 'info' },
            ],
            acceptances: [{ issueId: 'i1' }],
          },
          delegatedContinuityIssueIds: [],
        } as any,
      }),
    ])
    const item = result.current.items.find((i) => i.kind === 'continuity-gate')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 4, pendingCount: 1 })
  })

  it('yields story-conflict item when warnings are present', () => {
    const { result } = renderFeed([
      sliceFor({ runId: 'r1', chapter: 5, storyConflictWarnings: [{ id: 'w1' }] as any }),
    ])
    const item = result.current.items.find((i) => i.kind === 'story-conflict')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 5, warningCount: 1 })
  })

  it('SP-D: aggregates gate items across MULTIPLE runs (not just the current one)', () => {
    const { result } = renderFeed([
      sliceFor({
        runId: 'r1',
        chapter: 3,
        reviseGate: { runId: 'r1', chapter: 3, auditReport: { totalIssues: 1, severityCounts: { block: 1 } } } as any,
      }),
      sliceFor({ runId: 'r2', chapter: 7, storyConflictWarnings: [{ id: 'w9' }] as any }),
    ])
    const revise = result.current.items.find((i) => i.kind === 'revise-gate' && (i.data as any).runId === 'r1')
    const conflict = result.current.items.find((i) => i.kind === 'story-conflict' && (i.data as any).runId === 'r2')
    expect(revise).toBeDefined()
    expect(conflict).toBeDefined()
  })

  it('aggregates proposals, interval suggestions, and gates', () => {
    mockUseOutlinerRunCtx.mockReturnValue({
      pendingProposals: [{ id: 'p1', createdAt: '2026-06-22T00:00:00Z', items: [] }],
      requestOpenProposal: vi.fn(),
    })
    mockUseContinuityNotifications.mockReturnValue({
      pendingIntervalSuggestions: [{ id: 'cis-1', triggerPasses: 3, currentIntervalChapters: 10, suggestedIntervalChapters: 20, createdAt: '' }],
      resolveIntervalSuggestion: vi.fn(),
    })
    const { result } = renderFeed([
      sliceFor({
        runId: 'r1',
        chapter: 3,
        reviseGate: { runId: 'r1', chapter: 3, auditReport: { totalIssues: 2, severityCounts: { block: 2 } } } as any,
      }),
    ])
    expect(result.current.items).toHaveLength(3)
    expect(result.current.items.map((i) => i.kind)).toContain('outline-proposal')
    expect(result.current.items.map((i) => i.kind)).toContain('continuity-interval-suggestion')
    expect(result.current.items.map((i) => i.kind)).toContain('revise-gate')
  })

  it('includes pending/conflict codex proposals, sorts by priority, and bumps unreadCount', () => {
    mockUseCodexProposalNotification.mockReturnValue({
      bookId: 'book-1',
      reviewableProposals: [
        {
          id: 'cp1',
          bookId: 'book-1',
          status: 'pending',
          createdAt: '2026-07-19T00:00:00.000Z',
          intents: [],
          generatedBy: { agent: 'reconciler' },
        },
      ],
      reload: vi.fn(),
    })
    mockUseOutlinerRunCtx.mockReturnValue({
      pendingProposals: [{ id: 'p1', createdAt: '2026-06-22T00:00:00Z', items: [] }],
      requestOpenProposal: vi.fn(),
    })
    const { result } = renderFeed([])
    expect(result.current.items.map((i) => i.kind)).toEqual([
      'codex-proposal-review',
      'outline-proposal',
    ])
    expect(result.current.unreadCount).toBe(2)
    expect(result.current.items[0]?.id).toBe('codex-proposal-cp1')
  })

  it('requestOpenCodexReview dispatches parnassus:open-codex-proposal with bookId', () => {
    const { result } = renderFeed([])
    const spy = vi.fn()
    window.addEventListener('parnassus:open-codex-proposal', spy as EventListener)
    result.current.actionContext.requestOpenCodexReview?.('cp9', 'book-9')
    window.removeEventListener('parnassus:open-codex-proposal', spy as EventListener)
    expect(spy).toHaveBeenCalledTimes(1)
    expect((spy.mock.calls[0]![0] as CustomEvent).detail).toEqual({
      proposalId: 'cp9',
      bookId: 'book-9',
    })
  })
})
