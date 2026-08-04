// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act, useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { RunTabsProvider, useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { RightSidebarProvider } from '../../../hooks/use-right-sidebar.js'
import {
  WorkshopAuditTabProvider,
  useWorkshopAuditTab,
} from '../../../hooks/useWorkshopAuditTab.js'
import { FoundationWeakLinksTabProvider } from '../../../hooks/useFoundationWeakLinksTab.js'
import { TranscriptDivision } from './TranscriptDivision.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 0 })
afterEach(cleanup)

vi.mock('./boards/use-boards-events.js', () => ({
  useBoardsEvents: () => ({
    chapter: 1,
    status: 'completed',
    recordingComplete: true,
    staged: undefined,
  }),
}))
vi.mock('./boards/BoardsTranscript.js', () => ({
  // Fires a fault surface on mount so the trailing chip renders — lets the
  // suite prove the chip keeps reflecting the ACTIVE RUN while audit is open.
  BoardsTranscript: ({ onFaultSurfaceChange }: {
    onFaultSurfaceChange: (s: { kind: string; count: number; active: boolean } | null) => void
  }) => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => { onFaultSurfaceChange({ kind: 'staged', count: 2, active: true }) }, [])
    return <div data-testid="boards" />
  },
}))

// Driver components expose context actions to the tests without extra UI.
let driveAudit: ReturnType<typeof useWorkshopAuditTab>
let driveRuns: ReturnType<typeof useRunTabsContext>
function Driver() {
  driveAudit = useWorkshopAuditTab()
  driveRuns = useRunTabsContext()
  return null
}

function renderDivision() {
  return render(
    <RightSidebarProvider>
      <RunTabsProvider>
        <WorkshopAuditTabProvider>
          <FoundationWeakLinksTabProvider>
            <Driver />
            <TranscriptDivision />
          </FoundationWeakLinksTabProvider>
        </WorkshopAuditTabProvider>
      </RunTabsProvider>
    </RightSidebarProvider>,
  )
}

const runEntry = {
  runId: 'run-1', bookId: 'book-1', chapter: 3,
  startedAt: Date.parse('2026-07-11T10:00:00+08:00'), status: 'completed' as const,
}

describe('TranscriptDivision audit peer tab', () => {
  it('zero runs + no audit tab: empty state, no strip', () => {
    const { container } = renderDivision()
    expect(container.querySelector('.rs-tab-strip')).toBeNull()
    expect(container.querySelector('.rs-empty')).toBeInTheDocument()
  })

  it('zero runs + openTab: one-tab strip, host visible, empty state gone', () => {
    const { container } = renderDivision()
    act(() => driveAudit.openTab('架构评审'))
    expect(screen.getByRole('button', { name: /架构评审/ })).toBeInTheDocument()
    const host = container.querySelector<HTMLElement>('.rs-audit-host')!
    expect(host).toBeVisible()
    expect(host.closest('[inert]')).toBeNull() // spec §9.4: no inert ancestor
    expect(container.querySelector('.rs-empty')).toBeNull()
  })

  it('audit activation hides but does not re-create ActiveRun', () => {
    const { container } = renderDivision()
    act(() => driveRuns.openRun(runEntry))
    const probe = screen.getByTestId('boards')
    act(() => driveAudit.openTab('架构评审'))
    expect(screen.getByTestId('boards')).toBe(probe) // node identity preserved
    expect(container.querySelector('.rs-keepalive')).toHaveClass('rs-hidden')
    expect(container.querySelector('.rs-audit-host')).toBeVisible()
  })

  it('selecting the run tab deactivates but keeps the audit tab', () => {
    const { container } = renderDivision()
    act(() => driveRuns.openRun(runEntry))
    act(() => driveAudit.openTab('架构评审'))
    fireEvent.click(screen.getByRole('button', { name: /第 0003 章/ }))
    expect(container.querySelector('.rs-audit-host')).toHaveAttribute('hidden')
    expect(container.querySelector('.rs-keepalive')).not.toHaveClass('rs-hidden')
    expect(screen.getByRole('button', { name: /架构评审/ })).toBeInTheDocument()
  })

  it('closing the audit tab with a run present focuses the active run tab', () => {
    renderDivision()
    act(() => driveRuns.openRun(runEntry))
    act(() => driveAudit.openTab('架构评审'))
    const auditTab = screen.getByRole('button', { name: /架构评审/ })
    auditTab.focus() // focus is on the active audit tab being removed
    fireEvent.click(auditTab.querySelector('.rs-tab-close')!)
    const runTab = screen.getByRole('button', { name: /第 0003 章/ })
    expect(document.activeElement).toBe(runTab)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('closing the only audit tab with zero runs focuses the empty-state fallback', () => {
    const { container } = renderDivision()
    act(() => driveAudit.openTab('架构评审'))
    const host = container.querySelector<HTMLElement>('.rs-audit-host')!
    host.tabIndex = -1
    host.focus() // focus inside the host
    const auditTab = screen.getByRole('button', { name: /架构评审/ })
    fireEvent.click(auditTab.querySelector('.rs-tab-close')!)
    const empty = container.querySelector<HTMLElement>('.rs-empty')!
    expect(empty).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement).toBe(empty)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('direct closeTab (the Workshop-unmount path) also restores host focus', () => {
    const { container } = renderDivision()
    act(() => driveRuns.openRun(runEntry))
    act(() => driveAudit.openTab('架构评审'))
    const host = container.querySelector<HTMLElement>('.rs-audit-host')!
    const probe = Object.assign(document.createElement('button'), { textContent: 'probe' })
    host.appendChild(probe)
    probe.focus()                              // focus inside the host content
    act(() => driveAudit.closeTab())           // bypasses handleClose entirely
    const runTab = screen.getByRole('button', { name: /第 0003 章/ })
    expect(document.activeElement).toBe(runTab)
    expect(document.activeElement).not.toBe(document.body)
  })

  it('Escape inside the host closes nothing', () => {
    const { container } = renderDivision()
    act(() => driveAudit.openTab('架构评审'))
    fireEvent.keyDown(container.querySelector('.rs-audit-host')!, { key: 'Escape' })
    expect(screen.getByRole('button', { name: /架构评审/ })).toBeInTheDocument()
    expect(container.querySelector('.rs-audit-host')).toBeVisible()
  })

  it('fault chip keeps reflecting the active run while audit is open', () => {
    renderDivision()
    act(() => driveRuns.openRun(runEntry))
    expect(screen.getByRole('button', { name: /事故 2 次/ })).toBeInTheDocument()
    act(() => driveAudit.openTab('架构评审'))
    expect(screen.getByRole('button', { name: /事故 2 次/ })).toBeInTheDocument()
  })

  it('controls inside the INACTIVE host are unreachable by role queries', () => {
    const { container } = renderDivision()
    act(() => driveRuns.openRun(runEntry))
    act(() => driveAudit.openTab('架构评审'))
    const host = container.querySelector<HTMLElement>('.rs-audit-host')!
    host.appendChild(Object.assign(document.createElement('button'), { textContent: 'probe' }))
    act(() => driveAudit.deactivate())     // hidden attr lands
    expect(host).toHaveAttribute('hidden')
    // [hidden] removes the subtree from the a11y tree — role queries with the
    // default hidden:false must not see the control:
    expect(within(host).queryAllByRole('button')).toHaveLength(0)
  })
})
