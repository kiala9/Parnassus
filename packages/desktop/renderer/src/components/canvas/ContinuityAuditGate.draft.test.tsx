// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ContinuityAuditGate } from './ContinuityAuditGate'
import { __resetGateDraftStore } from '../../hooks/use-gate-draft'

// A failure payload renders the skip-reason path (simplest surface to test the draft).
const failurePending = { failureClass: 'timeout', reason: 'slow', chapterRange: { from: 3, to: 3 } }

describe('ContinuityAuditGate draft persistence', () => {
  beforeEach(() => __resetGateDraftStore())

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
})
