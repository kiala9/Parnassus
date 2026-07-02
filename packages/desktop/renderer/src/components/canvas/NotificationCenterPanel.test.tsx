// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NotificationCenterPanel } from './NotificationCenterPanel'
import { OutlinerRunProvider } from './outline-workshop/OutlinerRunContext'

const PENDING_SUGGESTION = {
  id: 'cis-1',
  kind: 'continuity_interval_suggestion' as const,
  status: 'pending' as const,
  triggerPasses: 3,
  currentIntervalChapters: 10,
  suggestedIntervalChapters: 20,
  createdAt: '2026-06-06T00:00:00.000Z',
}

type NotificationTestMuses = {
  continuityAudit: Pick<
    Window['muses']['continuityAudit'],
    'getState' | 'resolveIntervalSuggestion' | 'onGateUpdated'
  >
  events: Pick<Window['muses']['events'], 'onMusesEvent' | 'onRunEnded'>
  outline: Pick<
    Window['muses']['outline'],
    'load' | 'onChange' | 'runOutliner' | 'cancelOutliner' | 'onOutlinerComplete' | 'onOutlinerFailed'
  >
  runs: {
    list: () => Promise<unknown[]>
  }
  liveRuns: {
    list: () => Promise<unknown[]>
    onChanged?: any
  }
}

function installWindow(
  getState: ReturnType<typeof vi.fn>,
  resolveIntervalSuggestion: ReturnType<typeof vi.fn>,
) {
  ;(window as unknown as { muses: NotificationTestMuses }).muses = {
    continuityAudit: {
      getState,
      resolveIntervalSuggestion,
      onGateUpdated: vi.fn(() => () => undefined),
    },
    events: {
      onMusesEvent: vi.fn(() => () => undefined),
      onRunEnded: vi.fn(() => () => undefined),
    },
    outline: {
      load: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        bookId: 'b1',
        version: 0,
        rootId: 'root',
        nodes: { root: { id: 'root', type: 'book', children: [], title: '', synopsis: { synopsisTemplate: 'book-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' }, contentStatus: 'planned', provenance: { source: 'human' }, wordCount: 0, createdAt: '', updatedAt: '' } },
        plans: {}, certifications: {}, proposals: {}, transactionJournals: {}, proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {}, createdAt: '', updatedAt: '',
      }),
      onChange: vi.fn(() => () => undefined),
      runOutliner: vi.fn().mockResolvedValue({ runId: 'run-1' }),
      cancelOutliner: vi.fn().mockResolvedValue(undefined),
      onOutlinerComplete: vi.fn(() => () => undefined),
      onOutlinerFailed: vi.fn(() => () => undefined),
    },
    runs: {
      list: vi.fn().mockResolvedValue([]),
    },
    liveRuns: {
      list: vi.fn().mockResolvedValue({ snapshotVersion: 0, runs: [] }),
      onChanged: vi.fn(() => () => undefined),
    },
  }
}

import { RunGateProvider } from '../../contexts/run-gate'
import { RunGateStoreProvider } from '../../contexts/run-gate-store'
import { emptySlice } from '../../contexts/gate-slice-reducer'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (window as unknown as { muses?: unknown }).muses
})

const DEFAULT_RUN_GATE_VALUE = {
  state: {
    runId: null,
    chapter: null,
    status: 'idle' as const,
    reviseGate: null,
    continuityGate: null,
    storyConflictWarnings: [],
  },
  rewrittenConflicts: new Set<string>(),
  begin: vi.fn(),
  resolveRevise: vi.fn(),
  abort: vi.fn(),
  takeover: vi.fn(),
  reset: vi.fn(),
  resolveStoryConflict: vi.fn(),
  dismissStoryConflict: vi.fn(),
  revokeStoryConflict: vi.fn(),
}

function renderNC(props?: { onClose?: () => void; onOpenWorkshop?: () => void }) {
  return render(
    <OutlinerRunProvider bookId="b1">
      <RunGateProvider value={DEFAULT_RUN_GATE_VALUE as any}>
        <RunGateStoreProvider
          initialGates={
            (DEFAULT_RUN_GATE_VALUE as any)?.state?.runId
              ? (new Map([[(DEFAULT_RUN_GATE_VALUE as any).state.runId, { ...emptySlice((DEFAULT_RUN_GATE_VALUE as any).state.runId), ...(DEFAULT_RUN_GATE_VALUE as any).state }]]) as any)
              : undefined
          }
        >
          <NotificationCenterPanel
            onClose={props?.onClose ?? vi.fn()}
            onOpenWorkshop={props?.onOpenWorkshop ?? vi.fn()}
          />
        </RunGateStoreProvider>
      </RunGateProvider>
    </OutlinerRunProvider>,
  )
}

describe('NotificationCenterPanel', () => {
  it('shows empty state when there are no pending notifications', async () => {
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      }),
      vi.fn(),
    )
    renderNC()
    await waitFor(() => expect(screen.getByText('暂无通知')).toBeInTheDocument())
  })

  it('renders a pending interval suggestion and accepts it', async () => {
    const resolveIntervalSuggestion = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalOverride: 20,
      continuityIntervalSuggestions: [],
    })
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [PENDING_SUGGESTION],
      }),
      resolveIntervalSuggestion,
    )
    renderNC()

    await waitFor(() => {
      expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '允许' }))

    await waitFor(() => {
      expect(resolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'accept',
      })
    })
    expect(screen.getByText('已为本书调大审计间隔')).toBeInTheDocument()
  })

  it('dismisses a pending interval suggestion', async () => {
    const resolveIntervalSuggestion = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
    })
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 3,
        continuityIntervalSuggestions: [PENDING_SUGGESTION],
      }),
      resolveIntervalSuggestion,
    )
    renderNC()

    await waitFor(() => {
      expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '忽略' }))

    await waitFor(() => {
      expect(resolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'dismiss',
      })
    })
  })

  // Integration guard (halo/bela): outline「审查→」calls requestOpenProposal
  // with the BARE proposalId (not namespaced 'prop-xxx') + onOpenWorkshop.
  // This prevents ctx dispatcher no-op regressions (missing fill = silent skip).
  it('outline proposal review→ calls requestOpenProposal with bare id + onOpenWorkshop', async () => {
    installWindow(
      vi.fn().mockResolvedValue({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      }),
      vi.fn(),
    )
    // Override the outline.load mock to return a doc with a pending proposal
    const docWithProposal = {
      schemaVersion: 1,
      bookId: 'b1',
      version: 1,
      rootId: 'root',
      nodes: {
        root: {
          id: 'root',
          type: 'book',
          children: [],
          title: '',
          synopsis: { synopsisTemplate: 'book-default', summary: '', beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: 'human_draft' },
          contentStatus: 'planned',
          provenance: { source: 'human' },
          wordCount: 0,
          createdAt: '',
          updatedAt: '',
        },
      },
      plans: {}, certifications: {}, transactionJournals: {},
      proposalImpacts: {}, codexLinks: {}, synopsisTemplates: {},
      proposals: {
        p1: {
          id: 'p1',
          status: 'pending',
          mode: 'volume-expand',
          baseDocumentVersion: 0,
          items: [{ id: 'i1', kind: 'create', targetNodeId: null, patch: {} }],
          usedContext: {},
          createdAt: '2026-06-22T00:00:00Z',
        },
      },
      createdAt: '',
      updatedAt: '',
    }
    ;(window as unknown as { muses: NotificationTestMuses }).muses.outline.load = vi
      .fn()
      .mockResolvedValue(docWithProposal)

    const onOpenWorkshop = vi.fn()
    renderNC({ onOpenWorkshop })

    await waitFor(() => {
      expect(screen.getByText('卷展开建议')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '审查→' }))

    // requestOpenProposal is internal to the provider — we assert the
    // observable side effect: onOpenWorkshop was called (the NC「审查→」
    // triggers both requestOpenProposal + onOpenWorkshop). The bare-id
    // correctness is already unit-tested in notification-types.test.tsx
    // (outline handler uses item.data.id, not item.id).
    await waitFor(() => {
      expect(onOpenWorkshop).toHaveBeenCalled()
    })
  })
})