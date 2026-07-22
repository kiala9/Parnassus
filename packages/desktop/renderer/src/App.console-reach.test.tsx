// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import React, { useState } from 'react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { RunGateProvider } from './contexts/run-gate'
import { RunGateStoreProvider } from './contexts/run-gate-store'
import { emptySlice } from './contexts/gate-slice-reducer'
import { OutlinerRunProvider } from './components/canvas/outline-workshop/OutlinerRunContext'
import { ConsolePanel } from './components/canvas/ConsolePanel'
import type { LiveRun } from '../../shared/ipc-contract'

// Why a host, not a full <App/>: booting the real App subscribes to the entire
// window.muses IPC surface and never settles in jsdom (the render hangs). App.tsx's
// console wiring is verified structurally in review instead — <ConsolePanel> is
// mounted INSIDE <OutlinerRunProvider>, the flag's handleTogglePipeline toggles
// `consoleOpen`, and after the Ship 3 cutover the console (not the drawer / NC
// popover) is the chapter-run surface. This test proves the REACHABILITY PATH that
// wiring enables — flag opens the console, a pending gate is a real clickable card
// there, and its CTA dispatches parnassus:open-run — via a minimal host mirroring
// that structure on the same mocked provider boundary as ConsolePanel.test.tsx.

const mockUseContinuityNotifications = vi.fn()
const mockUseOutlinerRunCtx = vi.fn()
const mockUseRuns = vi.fn()
const mockUseLiveRuns = vi.fn()

vi.mock('./hooks/use-continuity-notifications.js', () => ({
  useContinuityNotifications: () => mockUseContinuityNotifications(),
}))
vi.mock('./components/canvas/outline-workshop/OutlinerRunContext.js', () => ({
  useOutlinerRunCtx: () => mockUseOutlinerRunCtx(),
  OutlinerRunProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('./components/canvas/notifications/codex-proposal-notification-context.js', () => ({
  CodexProposalNotificationProvider: ({ children }: { children: React.ReactNode }) => children,
  useCodexProposalNotification: () => ({
    bookId: null,
    reviewableProposals: [],
    reload: vi.fn(),
  }),
}))
vi.mock('./hooks/use-runs.js', () => ({ useRuns: () => mockUseRuns() }))
vi.mock('./hooks/use-live-runs.js', () => ({ useLiveRuns: () => mockUseLiveRuns() }))

vi.mock('./hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [],
  }),
}))

vi.mock('./contexts/SettingsContext', () => ({
  useSettings: () => ({ openSettings: vi.fn(), closeSettings: vi.fn() }),
  SettingsProvider: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('./hooks/use-routing-config', () => ({
  useRoutingConfig: () => ({
    config: {
      schemaVersion: 2,
      agents: {},
      defaults: { provider: 'openai', model: 'gpt-4o', temperature: 0.7 },
      allowStyleClassMixing: false,
    },
    updateAgentConfig: vi.fn(),
  }),
}))

type GateValue = ReturnType<typeof reviseGateValue>
function reviseGateValue(overrides: Record<string, unknown> = {}) {
  return {
    state: {
      runId: null,
      chapter: null,
      status: 'idle',
      reviseGate: null,
      continuityGate: null,
      storyConflictWarnings: [],
      ...overrides,
    },
    rewrittenConflicts: new Set(),
    begin: vi.fn(),
    resolveRevise: vi.fn(),
    abort: vi.fn(),
    takeover: vi.fn(),
    reset: vi.fn(),
    resolveStoryConflict: vi.fn(),
    dismissStoryConflict: vi.fn(),
    revokeStoryConflict: vi.fn(),
  }
}

// Mirrors App.tsx's additive flag -> consoleOpen -> <ConsolePanel> wiring
// (App.tsx:455-501) on the real provider boundary.
function ConsoleHost({ gateValue }: { gateValue: GateValue }) {
  const [open, setOpen] = useState(false)
  return (
    <OutlinerRunProvider bookId="b1">
      <RunGateProvider value={gateValue as never}>
        <RunGateStoreProvider
          initialGates={
            (gateValue as any)?.state?.runId
              ? (new Map([[(gateValue as any).state.runId, { ...emptySlice((gateValue as any).state.runId), ...(gateValue as any).state }]]) as any)
              : undefined
          }
        >
          <button type="button" onClick={() => setOpen((o) => !o)}>通知中心</button>
          {open && <ConsolePanel onClose={() => setOpen(false)} />}
        </RunGateStoreProvider>
      </RunGateProvider>
    </OutlinerRunProvider>
  )
}

describe('App console reachability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseContinuityNotifications.mockReturnValue({ pendingIntervalSuggestions: [], resolveIntervalSuggestion: vi.fn() })
    mockUseOutlinerRunCtx.mockReturnValue({ pendingProposals: [], requestOpenProposal: vi.fn() })
    mockUseRuns.mockReturnValue({ runs: [] })
    mockUseLiveRuns.mockReturnValue({ runs: [] })
  })
  afterEach(() => cleanup())

  it('a pending revise gate is reachable via the console and 查看审计 dispatches open-run (status staged)', async () => {
    const gateValue = reviseGateValue({
      runId: 'r1',
      chapter: 3,
      status: 'awaiting-revise-decision',
      reviseGate: {
        runId: 'r1',
        chapter: 3,
        auditReport: {
          totalIssues: 2,
          severityCounts: { block: 2 },
          moduleResults: [],
        },
      },
    })
    // resolveRunReviewEntry resolves r1 via the blocked live run -> status mapped blocked->staged.
    const blockedLiveRun = { id: 'r1', type: 'revise', bookId: 'b1', chapter: 3, startedAt: 10, status: 'blocked' } as LiveRun
    mockUseLiveRuns.mockReturnValue({ runs: [blockedLiveRun] })

    const spy = vi.fn()
    window.addEventListener('parnassus:open-run', spy)

    render(<ConsoleHost gateValue={gateValue} />)

    // Console closed initially -> the gate CTA is NOT reachable.
    expect(screen.queryByRole('button', { name: '查看审计' })).toBeNull()

    // Flag opens the console; the pending gate is a real clickable card.
    fireEvent.click(screen.getByRole('button', { name: '通知中心' }))
    fireEvent.click(await screen.findByRole('button', { name: '查看审计' }))

    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect((spy.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ runId: 'r1', chapter: 3, status: 'staged' })
    window.removeEventListener('parnassus:open-run', spy)
  })

  it('Ship 3 cutover — NC popover retired, global BookBible drawer retired, gate listeners repointed', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const appSrc = readFileSync(join(here, 'App.tsx'), 'utf8')
    // NC popover fully retired — the console replaces it.
    expect(appSrc).not.toContain('NotificationCenterPanel')
    // BookBible global PipelineRunDrawer path fully retired — Workshop-only surface.
    expect(appSrc).not.toContain('bookBibleDrawerOpen')
    expect(appSrc).not.toContain('PipelineRunDrawer')
    // Chapter Console remains the sole global auto-open surface (chapter only).
    expect(appSrc).toContain('usePipelineSurfaces(chapterRunInFlight)')
    expect(appSrc).toContain('isPipelineOpen={consoleOpen}')
    expect(appSrc).not.toMatch(/isPipelineOpen=\{[^}]*bookbible/i)
    // Gate listeners repointed onto the run-tab, not the removed drawer (§3c).
    expect(appSrc).toContain('useGateListenerRepoint')
    // Console mounted inside the OutlinerRunProvider boundary.
    expect(appSrc).toContain('<ConsolePanel')
  })

  it('BookBible active keeps runInFlight true without global PipelineRunDrawer', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const appSrc = readFileSync(join(here, 'App.tsx'), 'utf8')
    // Concurrency guard: BookBible running still blocks chapter-start via runInFlight.
    expect(appSrc).toContain("from './hooks/use-bookbible-run'")
    expect(appSrc).toContain('const bookbibleState = useBookBibleRun()')
    expect(appSrc).toContain("const bookbibleRunInFlight = bookbibleState?.status === 'running'")
    expect(appSrc).toMatch(
      /const runInFlight =\s*chapterRunInFlight\s*\|\|\s*bookbibleRunInFlight/,
    )
    // Visual retirement stays: no drawer mount, no BookBible-driven layout yield.
    expect(appSrc).not.toContain('PipelineRunDrawer')
    expect(appSrc).not.toContain('bookBibleDrawerOpen')
    expect(appSrc).toContain('isPipelineOpen={consoleOpen}')
    expect(appSrc).toContain('runInFlight={runInFlight}')
  })
})
