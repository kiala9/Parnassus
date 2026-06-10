// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ContinuityAuditGate } from './ContinuityAuditGate'
import { __resetGateDraftStore } from '../../hooks/use-gate-draft'

// A failure payload renders the skip-reason path (simplest surface to test the draft).
const failurePending = { failureClass: 'timeout', reason: 'slow', chapterRange: { from: 3, to: 3 } }

describe('ContinuityAuditGate draft persistence', () => {
  beforeEach(() => __resetGateDraftStore())
  afterEach(() => cleanup())

  it('keeps the typed skip reason across unmount + remount for the same run', () => {
    const props = { runId: 'run-1', chapter: 3, phase: 'awaiting_continuity_acceptance', pending: failurePending }
    const view = render(<ContinuityAuditGate {...props} />)
    // Reveal the skip-reason input, then type.
    fireEvent.click(screen.getByText('接受风险·本次跳过'))
    fireEvent.change(screen.getByLabelText('跳过原因 (必填):'), { target: { value: '剧情需要' } })
    expect((screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement).value).toBe('剧情需要')
    view.unmount()

    render(<ContinuityAuditGate {...props} />)
    // Input is still revealed (showSkipInput persisted) and keeps the text.
    expect((screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement).value).toBe('剧情需要')
  })

  it('discards the draft when a NEW continuity surface appears in the same run', () => {
    const surfaceA = { failureClass: 'timeout', reason: 'slow', chapterRange: { from: 3, to: 3 } }
    const surfaceB = { failureClass: 'parse', reason: 'bad output', chapterRange: { from: 3, to: 3 } }
    const base = { runId: 'run-1', chapter: 3, phase: 'awaiting_continuity_acceptance' }

    const view = render(<ContinuityAuditGate {...base} pending={surfaceA} />)
    fireEvent.click(screen.getByText('接受风险·本次跳过'))
    fireEvent.change(screen.getByLabelText('跳过原因 (必填):'), { target: { value: '剧情需要' } })
    view.unmount()

    // Same run, DIFFERENT surface → stale skip draft must NOT reappear.
    render(<ContinuityAuditGate {...base} pending={surfaceB} />)
    expect(screen.queryByLabelText('跳过原因 (必填):')).toBeNull()
    expect(screen.getByText('接受风险·本次跳过')).toBeTruthy()
  })
})
