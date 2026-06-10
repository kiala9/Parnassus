// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ReviseGate, type AuditReport } from './ReviseGate'
import { __resetGateDraftStore } from '../../hooks/use-gate-draft'

const auditReport = {
  passed: false,
  overallScore: 60,
  totalIssues: 2,
  severityCounts: { block: 1, warn: 1, info: 0 },
  moduleResults: [],
} as unknown as AuditReport

const reviseIssues = [
  { id: 'iss-a', severity: 'block', dimension: 'HOOK', description: 'a', userAdded: false },
  { id: 'iss-b', severity: 'warn', dimension: 'PACE', description: 'b', userAdded: false },
] as never

describe('ReviseGate hydration gating', () => {
  beforeEach(() => __resetGateDraftStore())
  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('disables picker and actions until draft hydration completes', async () => {
    let resolveRead: (v: unknown) => void = () => {}
    const gateDraft = {
      read: vi.fn(() => new Promise((r) => { resolveRead = r })),
      save: vi.fn().mockResolvedValue({ ok: true }),
      clear: vi.fn().mockResolvedValue({ ok: true }),
    }
    ;(window as unknown as { muses: unknown }).muses = { gateDraft }

    const auditWithRevert = {
      ...auditReport,
      prev: { overallScore: 55, severityCounts: { block: 0, warn: 1, info: 0 } },
      best: { overallScore: 80, severityCounts: { block: 0, warn: 0, info: 0 } },
    } as unknown as AuditReport

    render(
      <ReviseGate
        auditReport={auditWithRevert}
        reviseIssues={reviseIssues}
        runId="run-1"
        onResolve={vi.fn()}
        continuitySettled
      />,
    )

    const checkbox = screen.getAllByRole('checkbox')[0] as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
    expect(screen.getByRole('button', { name: '回到上一稿' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: /回到最优稿/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '接受现稿' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '运行 Revise' }).hasAttribute('disabled')).toBe(true)

    await act(async () => {
      resolveRead(null)
    })
    await waitFor(() => expect(checkbox.disabled).toBe(false))
    expect(screen.getByRole('button', { name: '运行 Revise' }).hasAttribute('disabled')).toBe(false)
  })
})

describe('ReviseGate draft persistence', () => {
  beforeEach(() => __resetGateDraftStore())

  it('keeps the user toggle across unmount + remount for the same run', () => {
    const props = { auditReport, reviseIssues, runId: 'run-1', onResolve: vi.fn() }
    const view = render(<ReviseGate {...props} />)
    // Both default-checked (block+warn). Uncheck the first.
    const boxes = () => screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes()[0]!.checked).toBe(true)
    fireEvent.click(boxes()[0]!)
    expect(boxes()[0]!.checked).toBe(false)
    view.unmount()

    render(<ReviseGate {...props} />)
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(false)
  })

  it('re-seeds to defaults when the issue set (signature) changes', async () => {
    const onResolve = vi.fn()
    const view = render(
      <ReviseGate auditReport={auditReport} reviseIssues={reviseIssues} runId="run-1" onResolve={onResolve} />,
    )
    await waitFor(() => expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true))
    fireEvent.click((screen.getAllByRole('checkbox')[0] as HTMLInputElement)) // uncheck
    view.unmount()

    const nextIssues = [
      { id: 'iss-c', severity: 'block', dimension: 'HOOK', description: 'c', userAdded: false },
    ] as never
    render(
      <ReviseGate auditReport={auditReport} reviseIssues={nextIssues} runId="run-1" onResolve={onResolve} />,
    )
    // New signature → default-checked again (after hydration + deferred seeding).
    await waitFor(() => expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true))
  })
})
