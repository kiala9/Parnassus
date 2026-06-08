import { describe, it, expect } from 'vitest'
import {
  shouldShowStoryConflicts,
  shouldRenderStoryConflictCards,
  isContinuityAuditFailurePending,
} from './story-conflict-visibility'

describe('shouldShowStoryConflicts (NAK ↔ CA overlap rule)', () => {
  it('shows NAK when the continuity audit is not due this chapter', () => {
    expect(
      shouldShowStoryConflicts({ hasWarnings: true, continuityAuditDue: false, continuityAuditFailed: false }),
    ).toBe(true)
  })

  it('hides NAK when the continuity audit is due and has not failed (held / pass / block)', () => {
    expect(
      shouldShowStoryConflicts({ hasWarnings: true, continuityAuditDue: true, continuityAuditFailed: false }),
    ).toBe(false)
  })

  it('falls back to showing NAK when the due continuity audit failed closed', () => {
    expect(
      shouldShowStoryConflicts({ hasWarnings: true, continuityAuditDue: true, continuityAuditFailed: true }),
    ).toBe(true)
  })

  it('never shows when there are no warnings, regardless of audit state', () => {
    expect(
      shouldShowStoryConflicts({ hasWarnings: false, continuityAuditDue: false, continuityAuditFailed: false }),
    ).toBe(false)
    expect(
      shouldShowStoryConflicts({ hasWarnings: false, continuityAuditDue: true, continuityAuditFailed: true }),
    ).toBe(false)
  })
})

describe('shouldRenderStoryConflictCards (revise-gate surface gate)', () => {
  it('hides cards while revising even when warnings persist in state', () => {
    expect(
      shouldRenderStoryConflictCards({
        status: 'running',
        continuityGatePending: null,
        hasWarnings: true,
        continuityAuditDue: false,
        continuityAuditFailed: false,
      }),
    ).toBe(false)
  })

  it('shows cards at awaiting-revise-decision when overlap rules allow', () => {
    expect(
      shouldRenderStoryConflictCards({
        status: 'awaiting-revise-decision',
        continuityGatePending: null,
        hasWarnings: true,
        continuityAuditDue: false,
        continuityAuditFailed: false,
      }),
    ).toBe(true)
  })

  it('still shows cards during continuity-audit failure fallback while running', () => {
    expect(
      shouldRenderStoryConflictCards({
        status: 'running',
        continuityGatePending: { failureClass: 'timeout' },
        hasWarnings: true,
        continuityAuditDue: true,
        continuityAuditFailed: true,
      }),
    ).toBe(true)
  })
})

describe('isContinuityAuditFailurePending', () => {
  it('is true when the pending gate carries a failureClass', () => {
    expect(isContinuityAuditFailurePending({ failureClass: 'timeout', reason: 'x' })).toBe(true)
  })

  it('is false for a normal review pending (no failureClass)', () => {
    expect(isContinuityAuditFailurePending({ issues: [], acceptances: [] })).toBe(false)
  })

  it('is false for null / undefined pending', () => {
    expect(isContinuityAuditFailurePending(null)).toBe(false)
    expect(isContinuityAuditFailurePending(undefined)).toBe(false)
  })
})
