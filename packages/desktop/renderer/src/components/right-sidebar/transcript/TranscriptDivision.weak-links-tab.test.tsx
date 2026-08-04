// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act, useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RunTabsProvider, useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { RightSidebarProvider } from '../../../hooks/use-right-sidebar.js'
import {
  WorkshopAuditTabProvider,
  useWorkshopAuditTab,
} from '../../../hooks/useWorkshopAuditTab.js'
import {
  FoundationWeakLinksTabProvider,
  useFoundationWeakLinksTab,
} from '../../../hooks/useFoundationWeakLinksTab.js'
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
  BoardsTranscript: () => {
    useEffect(() => {}, [])
    return <div data-testid="boards" />
  },
}))

// Driver components expose context actions to the tests without extra UI.
let driveWeakLinks: ReturnType<typeof useFoundationWeakLinksTab>
let driveAudit: ReturnType<typeof useWorkshopAuditTab>
let driveRuns: ReturnType<typeof useRunTabsContext>
function Driver() {
  driveWeakLinks = useFoundationWeakLinksTab()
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

describe('TranscriptDivision weak-links peer tab', () => {
  it('zero runs + openTab: one-tab strip, host visible, empty state gone', () => {
    const { container } = renderDivision()
    expect(container.querySelector('.rs-empty')).toBeInTheDocument()
    act(() => driveWeakLinks.openTab('薄弱环节'))
    expect(screen.getByRole('button', { name: /薄弱环节/ })).toBeInTheDocument()
    const host = container.querySelector<HTMLElement>('.rs-weak-links-host')!
    expect(host).toBeVisible()
    expect(host.closest('[inert]')).toBeNull()
    expect(container.querySelector('.rs-empty')).toBeNull()
  })

  it('activation hides but does not re-create ActiveRun; selecting the run tab deactivates', () => {
    const { container } = renderDivision()
    act(() => driveRuns.openRun(runEntry))
    const probe = screen.getByTestId('boards')
    act(() => driveWeakLinks.openTab('薄弱环节'))
    expect(screen.getByTestId('boards')).toBe(probe)
    expect(container.querySelector('.rs-keepalive')).toHaveClass('rs-hidden')
    expect(container.querySelector('.rs-weak-links-host')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /第 0003 章/ }))
    expect(container.querySelector('.rs-weak-links-host')).toHaveAttribute('hidden')
    expect(container.querySelector('.rs-keepalive')).not.toHaveClass('rs-hidden')
    expect(screen.getByRole('button', { name: /薄弱环节/ })).toBeInTheDocument()
  })

  it('audit and weak-links tabs coexist; selecting one deactivates the other', () => {
    const { container } = renderDivision()
    act(() => driveAudit.openTab('架构评审'))
    act(() => driveWeakLinks.openTab('薄弱环节'))
    // Both providers are active now; the strip resolves to one visible host
    // (audit priority) instead of splitting the surface between two hosts.
    expect(container.querySelector('.rs-audit-host')).toBeVisible()
    expect(container.querySelector('.rs-weak-links-host')).toHaveAttribute('hidden')

    fireEvent.click(screen.getByRole('button', { name: /薄弱环节/ }))
    expect(container.querySelector('.rs-weak-links-host')).toBeVisible()
    expect(container.querySelector('.rs-audit-host')).toHaveAttribute('hidden')
    expect(screen.getByRole('button', { name: /架构评审/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /架构评审/ }))
    expect(container.querySelector('.rs-audit-host')).toBeVisible()
    expect(container.querySelector('.rs-weak-links-host')).toHaveAttribute('hidden')
    expect(screen.getByRole('button', { name: /薄弱环节/ })).toBeInTheDocument()
  })

  it('closing the weak-links tab removes it and falls back to the empty state', () => {
    const { container } = renderDivision()
    act(() => driveWeakLinks.openTab('薄弱环节'))
    fireEvent.click(
      screen.getByRole('button', { name: /薄弱环节/ }).querySelector('.rs-tab-close')!,
    )
    expect(screen.queryByRole('button', { name: /薄弱环节/ })).toBeNull()
    expect(container.querySelector('.rs-weak-links-host')).toBeNull()
    expect(container.querySelector('.rs-empty')).toBeInTheDocument()
  })
})
