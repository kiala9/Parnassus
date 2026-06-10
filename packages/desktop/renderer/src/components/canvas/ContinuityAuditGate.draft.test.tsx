// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { ContinuityAuditGate } from './ContinuityAuditGate'
import { continuitySurfaceSig } from './continuity-surface-sig'
import { __resetGateDraftStore } from '../../hooks/use-gate-draft'

// A failure payload renders the skip-reason path (simplest surface to test the draft).
const failurePending = { failureClass: 'timeout', reason: 'slow', chapterRange: { from: 3, to: 3 } }

describe('ContinuityAuditGate draft persistence', () => {
  beforeEach(() => __resetGateDraftStore())
  afterEach(() => {
    cleanup()
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('keeps the typed skip reason across unmount + remount for the same run', async () => {
    const props = { runId: 'run-1', chapter: 3, phase: 'awaiting_continuity_acceptance', pending: failurePending }
    const view = render(<ContinuityAuditGate {...props} />)
    // Wait for disk hydration + surface seeding before interacting.
    await waitFor(() => {
      fireEvent.click(screen.getByText('接受风险·本次跳过'))
      expect(screen.getByLabelText('跳过原因 (必填):')).toBeTruthy()
    })
    fireEvent.change(screen.getByLabelText('跳过原因 (必填):'), { target: { value: '剧情需要' } })
    expect((screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement).value).toBe('剧情需要')
    view.unmount()

    render(<ContinuityAuditGate {...props} />)
    await waitFor(() => {
      expect((screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement).value).toBe('剧情需要')
    })
  })

  it('discards the draft when a NEW continuity surface appears in the same run', async () => {
    const surfaceA = { failureClass: 'timeout', reason: 'slow', chapterRange: { from: 3, to: 3 } }
    const surfaceB = { failureClass: 'parse', reason: 'bad output', chapterRange: { from: 3, to: 3 } }
    const base = { runId: 'run-1', chapter: 3, phase: 'awaiting_continuity_acceptance' }

    const view = render(<ContinuityAuditGate {...base} pending={surfaceA} />)
    await waitFor(() => {
      fireEvent.click(screen.getByText('接受风险·本次跳过'))
      expect(screen.getByLabelText('跳过原因 (必填):')).toBeTruthy()
    })
    fireEvent.change(screen.getByLabelText('跳过原因 (必填):'), { target: { value: '剧情需要' } })
    view.unmount()

    // Same run, DIFFERENT surface → stale skip draft must NOT reappear.
    render(<ContinuityAuditGate {...base} pending={surfaceB} />)
    expect(screen.queryByLabelText('跳过原因 (必填):')).toBeNull()
    expect(screen.getByText('接受风险·本次跳过')).toBeTruthy()
  })

  it('restores a disk skip draft through the real gate after hydration', async () => {
    const gateDraft = {
      read: vi.fn().mockResolvedValue({
        reviseSelection: [],
        reviseSelectionSig: null,
        continuitySig: continuitySurfaceSig(failurePending),
        continuitySkipReason: '磁盘理由',
        continuityShowSkipInput: true,
        continuityNoteInputs: {},
      }),
      save: vi.fn().mockResolvedValue({ ok: true }),
      clear: vi.fn().mockResolvedValue({ ok: true }),
    }
    ;(window as unknown as { muses: unknown }).muses = { gateDraft }

    const props = {
      runId: 'run-1',
      chapter: 3,
      phase: 'awaiting_continuity_acceptance',
      pending: failurePending,
    }
    render(<ContinuityAuditGate {...props} />)
    await waitFor(() => {
      const input = screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement
      expect(input.value).toBe('磁盘理由')
    })
  })
})
