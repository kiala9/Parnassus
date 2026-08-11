// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'
import { emptySlice } from '../../../../contexts/gate-slice-reducer'
import { ReviewBoardGates } from './ReviewBoardGates'

// Mock ContinuityAuditGate to verify it renders with correct props
vi.mock('../../../canvas/ContinuityAuditGate', () => {
  return {
    ContinuityAuditGate: (props: any) => (
      <div data-testid="mock-continuity-gate" data-props={JSON.stringify(props)}>
        Mock Continuity Gate
      </div>
    ),
  }
})

import React from 'react'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const wrap = (value: any, view: any, live: boolean) => {
  const s = value.state
  const initial = new Map([[s.runId, { ...emptySlice(s.runId), ...s }]]) as any
  return render(
      <RunGateStoreProvider initialGates={initial}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={() => {}} />
      </RunGateStoreProvider>
  )
}

describe('ReviewBoardGates continuity gate integration', () => {
  it('renders ContinuityAuditGate when shouldRenderContinuityGate is true', () => {
    const liveValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        phase: 'awaiting_continuity_acceptance',
        chapter: 99,
        continuityGate: {
          phase: 'c-phase',
          pending: { some: 'data' },
          delegatedContinuityIssueIds: ['issue-a'],
          lengthValidation: {
            coverage: 'AVAILABLE', valid: false, actualCount: 2071, subjectHash: 'short',
            contract: { target: 2500, minAcceptable: 2125, metric: 'CJK_CONTENT_CHARS', includePunctuation: false, countingPolicyVersion: 'cjk-content-chars-v1' },
            violation: { code: 'LENGTH_FAIL', evidenceSpans: [], overridePolicy: 'NEVER' },
          },
        },
      },
    } as any

    const view = {
      runId: 'r1',
      chapter: 3,
      prose: { attempts: [] },
      review: { blocks: [], audits: [] },
    } as any

    wrap(liveValue, view, true)

    const gate = screen.getByTestId('mock-continuity-gate')
    expect(gate).toBeInTheDocument()

    const props = JSON.parse(gate.getAttribute('data-props') || '{}')
    expect(props.runId).toBe('r1')
    // Authoritative chapter comes from BoardsView (view.chapter=3), NOT
    // state.chapter (deliberately 99) — proves Round 6 Finding A source.
    expect(props.chapter).toBe(3)
    expect(props.phase).toBe('c-phase')
    expect(props.pending).toEqual({ some: 'data' })
    expect(props.delegatedContinuityIssueIds).toEqual(['issue-a'])
    expect(props.lengthValidation).toMatchObject({ actualCount: 2071, valid: false })
  })

  it('SP-D: renders staged continuity gate (status staged, hydrated pending)', () => {
    // Regression (luga F2): staged runs hydrate a continuity gate from
    // gateSurface and must be resolvable in ReviewBoard; the visibility helper
    // previously rejected status='staged'.
    const stagedValue = {
      state: {
        runId: 'r1',
        status: 'staged',
        phase: 'awaiting_continuity_acceptance',
        chapter: 3,
        continuityGate: { phase: 'c-phase', pending: { some: 'data' } },
      },
    } as any
    const view = { runId: 'r1', chapter: 3, prose: { attempts: [] }, review: { blocks: [], audits: [] } } as any
    wrap(stagedValue, view, false)
    expect(screen.getByTestId('mock-continuity-gate')).toBeInTheDocument()
  })

  it('does NOT render ContinuityAuditGate when phase is revising', () => {
    const liveValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        phase: 'revising',
        chapter: 3,
        continuityGate: {
          phase: 'c-phase',
          pending: { some: 'data' },
        },
      },
    } as any

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: { blocks: [], audits: [] },
    } as any

    wrap(liveValue, view, true)

    expect(screen.queryByTestId('mock-continuity-gate')).not.toBeInTheDocument()
  })
})
