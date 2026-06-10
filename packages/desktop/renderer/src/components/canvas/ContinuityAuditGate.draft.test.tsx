// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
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

  it('disables interactive controls until draft hydration completes', async () => {
    let resolveRead: (v: unknown) => void = () => {}
    const gateDraft = {
      read: vi.fn(() => new Promise((r) => { resolveRead = r })),
      save: vi.fn().mockResolvedValue({ ok: true }),
      clear: vi.fn().mockResolvedValue({ ok: true }),
    }
    ;(window as unknown as { muses: unknown }).muses = {
      gateDraft,
      continuityAudit: { resolveGate: vi.fn().mockResolvedValue(undefined) },
    }

    const reviewPending = {
      issues: [
        {
          id: 'iss-1',
          severity: 'block' as const,
          kind: 'consistency',
          title: 'Gap',
          description: 'Missing bridge.',
          evidence: [],
          suggestedAction: 'Fix',
        },
        {
          id: 'iss-2',
          severity: 'warn' as const,
          kind: 'theme',
          title: 'Drift',
          description: 'Slight drift.',
          evidence: [],
          suggestedAction: 'Align',
        },
      ],
      acceptances: [],
      chapterRange: { from: 3, to: 5 },
    }

    render(
      <ContinuityAuditGate
        runId="run-1"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={reviewPending}
      />,
    )

    const noteInput = screen.getAllByPlaceholderText('添加批注/裁决说明 (可选)...')[0] as HTMLInputElement
    expect(noteInput.disabled).toBe(true)
    expect(screen.getAllByRole('button', { name: '接受风险' })[0]!.hasAttribute('disabled')).toBe(true)
    expect(screen.getAllByRole('button', { name: /交给 reviser/ })[0]!.hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '全部接受' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '继续' }).hasAttribute('disabled')).toBe(true)

    await act(async () => {
      resolveRead(null)
    })
    await waitFor(() => expect(noteInput.disabled).toBe(false))
    expect(screen.getAllByRole('button', { name: '接受风险' })[0]!.hasAttribute('disabled')).toBe(false)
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
