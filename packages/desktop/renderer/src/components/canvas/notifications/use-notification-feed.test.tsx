// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { RunGateProvider } from '../../../contexts/run-gate'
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
    mockUseRuns.mockReturnValue({
      runs: [],
    })
    mockUseLiveRuns.mockReturnValue({
      runs: [],
    })
  })

  const mockGateValue = (stateOverrides: any = {}) => ({
    state: {
      runId: null,
      chapter: null,
      status: 'idle',
      reviseGate: null,
      continuityGate: null,
      storyConflictWarnings: [],
      ...stateOverrides,
    },
    rewrittenConflicts: new Set(),
    begin: vi.fn(),
    resolveRevise: vi.fn(),
    abort: vi.fn(),
    takeover: vi.fn(),
    reset: vi.fn(),
    resolveStoryConflict: vi.fn(),
    dismissStoryConflict: vi.fn(),
    revokeStoryConflict: vi.fn(),
  })

  function renderFeed(gateValue: any) {
    return renderHook(() => useNotificationFeed(), {
      wrapper: ({ children }) => (
        <RunGateProvider value={gateValue}>
          {children}
        </RunGateProvider>
      )
    })
  }

  it('yields revise-gate item when active (gate-parked reviseGate)', () => {
    const val = mockGateValue({
      runId: 'r1',
      chapter: 3,
      status: 'awaiting-revise-decision',
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: {
          totalIssues: 2,
          severityCounts: { block: 2 }
        }
      }
    })
    const { result } = renderFeed(val)
    const item = result.current.items.find((i) => i.kind === 'revise-gate')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 3, blockCount: 2 })
  })

  it('yields continuity-gate item when active with unresolved count', () => {
    const val = mockGateValue({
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
            { id: 'i3', severity: 'info' } // info is ignored
          ],
          acceptances: [
            { issueId: 'i1' } // resolved
          ]
        },
        delegatedContinuityIssueIds: []
      }
    })
    const { result } = renderFeed(val)
    const item = result.current.items.find((i) => i.kind === 'continuity-gate')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 4, pendingCount: 1 }) // only i2 is unresolved
  })

  it('yields story-conflict item when warnings are present', () => {
    const val = mockGateValue({
      runId: 'r1',
      chapter: 5,
      storyConflictWarnings: [
        { id: 'w1', text: 'conf1' }
      ]
    })
    const { result } = renderFeed(val)
    const item = result.current.items.find((i) => i.kind === 'story-conflict')!
    expect(item).toBeDefined()
    expect(item.data).toEqual({ runId: 'r1', chapter: 5, warningCount: 1 })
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
    const val = mockGateValue({
      runId: 'r1',
      chapter: 3,
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: {
          totalIssues: 2,
          severityCounts: { block: 2 }
        }
      }
    })
    const { result } = renderFeed(val)
    expect(result.current.items).toHaveLength(3)
    expect(result.current.items.map(i => i.kind)).toContain('outline-proposal')
    expect(result.current.items.map(i => i.kind)).toContain('continuity-interval-suggestion')
    expect(result.current.items.map(i => i.kind)).toContain('revise-gate')
  })
})
