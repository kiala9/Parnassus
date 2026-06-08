import { describe, it, expect } from 'vitest'
import { shouldRenderContinuityGate } from './continuity-gate-visibility'

describe('shouldRenderContinuityGate', () => {
  it('shows at the awaiting-revise decision point when a review is pending', () => {
    expect(
      shouldRenderContinuityGate({
        status: 'awaiting-revise-decision',
        phase: 'awaiting_decisions',
        pending: { issues: [], acceptances: [] },
      }),
    ).toBe(true)
  })

  it('shows during the legacy continuity-sidecar park (status running)', () => {
    expect(
      shouldRenderContinuityGate({
        status: 'running',
        phase: 'awaiting_decisions',
        pending: { issues: [], acceptances: [] },
      }),
    ).toBe(true)
  })

  it('hides while the reviser is running even when the gate payload lingers', () => {
    expect(
      shouldRenderContinuityGate({
        status: 'running',
        phase: 'revising',
        pending: { issues: [], acceptances: [] },
      }),
    ).toBe(false)
  })

  it('hides when there is no pending payload', () => {
    expect(
      shouldRenderContinuityGate({
        status: 'awaiting-revise-decision',
        phase: 'awaiting_decisions',
        pending: null,
      }),
    ).toBe(false)
  })
})
