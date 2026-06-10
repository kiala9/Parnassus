// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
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
