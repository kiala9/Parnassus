// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue, MarkerResult } from '../../../../../shared/ipc-contract'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SectionIssueCard } from './SectionIssueCard'

const issue: MarkerIssue = {
  id: 'issue-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role text',
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 13 },
}

const markerResult: MarkerResult = {
  issues: [issue],
  runId: 'run-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

function StateProbe() {
  const ctx = useMarkerRevision()
  if (ctx.state.mode !== 'loaded') return null
  return (
    <output data-testid="marker-state">
      {JSON.stringify({
        selectedIssueId: ctx.state.selectedIssueId,
        streamingIssueId: ctx.state.streaming?.issueId ?? null,
        streamId: ctx.state.streaming?.streamId ?? null,
        streamStatus: ctx.state.streaming?.status ?? null,
        batchId: ctx.state.batch?.batchId ?? null,
        issueState: ctx.state.issueStates['issue-1'] ?? 'open',
      })}
    </output>
  )
}

function MarkersLoader({ children }: { children: ReactNode }) {
  const { dispatch } = useMarkerRevision()
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult,
      issueStates: { 'issue-1': 'open' },
    })
  }, [dispatch])
  return <>{children}</>
}

function withMarkers(ui: ReactNode) {
  return (
    <MarkerRevisionProvider>
      <MarkersLoader>
        {ui}
        <StateProbe />
      </MarkersLoader>
    </MarkerRevisionProvider>
  )
}

function readState(): {
  selectedIssueId: string | null
  streamingIssueId: string | null
  streamId: string | null
  streamStatus: string | null
  batchId: string | null
  issueState: string
} {
  return JSON.parse(screen.getByTestId('marker-state').textContent ?? '{}')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubGlobal('muses', {
    pipeline: {
      startBookBibleRevisionStream: vi.fn(async () => ({ streamId: 'stream-1' })),
      acceptBookBibleRevision: vi.fn(async () => undefined),
      stopBookBibleRevisionStream: vi.fn(async () => undefined),
    },
  })
})

describe('SectionIssueCard shared controller', () => {
  it('renders rail severity, dimension, description, suggestion, and actions', () => {
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={vi.fn()}
        />,
      ),
    )

    const card = screen.getByRole('article')
    expect(within(card).getByText('建议')).toBeInTheDocument()
    expect(within(card).getByText('角色区分度')).toBeInTheDocument()
    expect(within(card).getByText('needs stronger contrast')).toBeInTheDocument()
    expect(within(card).getByText('rewrite role tags')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '手动改' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'AI 改' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '忽略' })).toBeInTheDocument()
  })

  it('selects the issue and ensures inline when the rail body is clicked', async () => {
    const onEnsureInline = vi.fn()
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={vi.fn()}
          onEnsureInline={onEnsureInline}
        />,
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: /needs stronger contrast/i }))
    expect(onEnsureInline).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(readState().selectedIssueId).toBe('issue-1')
    })
  })

  it('starts AI revise from rail with suggestion prompt and marks both variants active', async () => {
    const onEnsureInline = vi.fn()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      withMarkers(
        <>
          <SectionIssueCard
            issue={issue}
            status="open"
            variant="rail"
            field="roles"
            bookId="book-1"
            onManualEdit={vi.fn()}
            onEnsureInline={onEnsureInline}
          />
          <SectionIssueCard
            issue={issue}
            status="open"
            variant="inline"
            field="roles"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
        </>,
      ),
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    expect(onEnsureInline).toHaveBeenCalled()
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          bookId: 'book-1',
          draftIndex: 0,
          baseRevision: 1,
          section: 'roles',
          issueId: 'issue-1',
          prompt: 'rewrite role tags',
        }),
      )
    })
    await waitFor(() => {
      expect(readState().streamingIssueId).toBe('issue-1')
      expect(readState().selectedIssueId).toBe('issue-1')
    })
    const railCard = document.querySelector('.aw-marker-card-rail')
    const inlineCard = document.querySelector('.aw-marker-card')
    expect(railCard?.getAttribute('data-ai-active')).toBe('true')
    expect(inlineCard?.getAttribute('data-ai-active')).toBe('true')
  })

  it('shows complete stream candidate only on the inline card', async () => {
    function CompleteDriver({ children }: { children: ReactNode }) {
      const { dispatch, state } = useMarkerRevision()
      const doneRef = useRef(false)
      useEffect(() => {
        if (doneRef.current) return
        if (state.mode !== 'loaded' || !state.streaming) return
        if (state.streaming.status !== 'streaming') return
        doneRef.current = true
        const streamId = state.streaming.streamId
        dispatch({
          type: 'AI_REVISE_DELTA',
          streamId,
          delta: 'new role text',
        })
        dispatch({
          type: 'AI_REVISE_DONE',
          streamId,
          status: 'complete',
        })
      }, [dispatch, state])
      return <>{children}</>
    }

    render(
      <MarkerRevisionProvider>
        <MarkersLoader>
          <CompleteDriver>
            <SectionIssueCard
              issue={issue}
              status="open"
              variant="rail"
              field="roles"
              bookId="book-1"
              onManualEdit={vi.fn()}
            />
            <SectionIssueCard
              issue={issue}
              status="open"
              variant="inline"
              field="roles"
              bookId="book-1"
              sectionText="old role text more"
              onManualEdit={vi.fn()}
            />
          </CompleteDriver>
          <StateProbe />
        </MarkersLoader>
      </MarkerRevisionProvider>,
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
    await waitFor(() => {
      expect(screen.getByText('new role text')).toBeInTheDocument()
    })
    const rail = document.querySelector('.aw-marker-card-rail')
    expect(rail?.textContent).not.toContain('new role text')
    expect(rail?.querySelector('.aw-marker-stream')).toBeNull()
    expect(document.querySelector('.aw-marker-card .aw-marker-stream')).not.toBeNull()
  })

  it('dismiss clears selection through the shared reducer', async () => {
    render(
      withMarkers(
        <SectionIssueCard
          issue={issue}
          status="open"
          variant="rail"
          field="roles"
          onManualEdit={vi.fn()}
          onEnsureInline={vi.fn()}
        />,
      ),
    )

    await userEvent.click(screen.getByRole('button', { name: /needs stronger contrast/i }))
    await waitFor(() => expect(readState().selectedIssueId).toBe('issue-1'))
    await userEvent.click(screen.getByRole('button', { name: '忽略' }))
    await waitFor(() => {
      expect(readState().issueState).toBe('dismissed')
      expect(readState().selectedIssueId).toBeNull()
    })
  })

  it('disables stateful rail controls when marker context is absent', () => {
    render(
      <SectionIssueCard
        issue={issue}
        status="open"
        variant="rail"
        field="roles"
        onManualEdit={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /needs stronger contrast/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: '手动改' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'AI 改' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '忽略' })).toBeDisabled()
  })

  it.each(['complete', 'error', 'aborted'] as const)(
    'locks rail mutations while stream is terminal %s; selection stays open; no second start IPC',
    async (terminal) => {
      function TerminalDriver({ children }: { children: ReactNode }) {
        const { dispatch, state } = useMarkerRevision()
        const doneRef = useRef(false)
        useEffect(() => {
          if (doneRef.current) return
          if (state.mode !== 'loaded' || !state.streaming) return
          if (state.streaming.status !== 'streaming') return
          doneRef.current = true
          const streamId = state.streaming.streamId
          if (terminal === 'complete') {
            dispatch({ type: 'AI_REVISE_DELTA', streamId, delta: 'candidate body' })
          }
          dispatch({
            type: 'AI_REVISE_DONE',
            streamId,
            status: terminal,
            ...(terminal === 'error' ? { error: 'boom' } : {}),
          })
        }, [dispatch, state])
        return <>{children}</>
      }

      const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
      render(
        <MarkerRevisionProvider>
          <MarkersLoader>
            <TerminalDriver>
              <SectionIssueCard
                issue={issue}
                status="open"
                variant="rail"
                field="roles"
                bookId="book-1"
                onManualEdit={vi.fn()}
              />
              <SectionIssueCard
                issue={issue}
                status="open"
                variant="inline"
                field="roles"
                bookId="book-1"
                sectionText="old role text more"
                onManualEdit={vi.fn()}
              />
            </TerminalDriver>
            <StateProbe />
          </MarkersLoader>
        </MarkerRevisionProvider>,
      )

      await userEvent.click(screen.getAllByRole('button', { name: 'AI 改' })[0]!)
      await waitFor(() => {
        expect(readState().streamingIssueId).toBe('issue-1')
      })
      await waitFor(() => {
        const rail = document.querySelector('.aw-marker-card-rail')
        expect(rail?.getAttribute('data-ai-active')).toBe('true')
        const select = rail?.querySelector<HTMLButtonElement>('[data-rail-entry]')
        expect(select).not.toBeNull()
        expect(select).not.toBeDisabled()
        expect(within(rail as HTMLElement).getByRole('button', { name: '手动改' })).toBeDisabled()
        expect(within(rail as HTMLElement).getByRole('button', { name: 'AI 改' })).toBeDisabled()
        expect(within(rail as HTMLElement).getByRole('button', { name: '忽略' })).toBeDisabled()
        expect(rail?.querySelector('.aw-marker-stream')).toBeNull()
        expect(
          within(rail as HTMLElement).queryByRole('button', { name: '采纳' }),
        ).toBeNull()
      })

      if (terminal === 'complete') {
        expect(document.querySelector('.aw-marker-card .aw-marker-stream')).not.toBeNull()
        expect(screen.getByRole('button', { name: '采纳' })).toBeInTheDocument()
      }

      const callsBefore = start.mock.calls.length
      await userEvent.click(within(document.querySelector('.aw-marker-card-rail') as HTMLElement).getByRole('button', { name: 'AI 改' }))
      expect(start.mock.calls.length).toBe(callsBefore)

      const aiBtn = document.querySelector(
        '.aw-marker-card-rail .aw-marker-btn-primary[data-ai-active="true"]',
      )
      expect(aiBtn).not.toBeNull()
    },
  )

  it.each(['error', 'aborted'] as const)(
    'inline Retry after terminal %s clears the slot and starts a second stream IPC',
    async (terminal) => {
      function TerminalDriver({ children }: { children: ReactNode }) {
        const { dispatch, state } = useMarkerRevision()
        const doneRef = useRef(false)
        useEffect(() => {
          if (doneRef.current) return
          if (state.mode !== 'loaded' || !state.streaming) return
          if (state.streaming.status !== 'streaming') return
          // Only terminalize the first stream id.
          if (state.streaming.streamId !== 'stream-1') return
          doneRef.current = true
          dispatch({
            type: 'AI_REVISE_DONE',
            streamId: 'stream-1',
            status: terminal,
            ...(terminal === 'error' ? { error: 'boom' } : {}),
          })
        }, [dispatch, state])
        return <>{children}</>
      }

      const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
      start
        .mockResolvedValueOnce({ streamId: 'stream-1' })
        .mockResolvedValueOnce({ streamId: 'stream-2' })

      render(
        <MarkerRevisionProvider>
          <MarkersLoader>
            <TerminalDriver>
              <SectionIssueCard
                issue={issue}
                status="open"
                variant="inline"
                field="roles"
                bookId="book-1"
                sectionText="old role text more"
                onManualEdit={vi.fn()}
              />
            </TerminalDriver>
            <StateProbe />
          </MarkersLoader>
        </MarkerRevisionProvider>,
      )

      // Inline AI opens a prompt first; confirm to start the stream.
      await userEvent.click(screen.getByRole('button', { name: 'AI 改' }))
      await userEvent.click(screen.getByRole('button', { name: '开始改写' }))
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
      })
      expect(start).toHaveBeenCalledTimes(1)

      await userEvent.click(screen.getByRole('button', { name: '重试' }))
      await waitFor(() => {
        expect(start).toHaveBeenCalledTimes(2)
      })
      await waitFor(() => {
        const state = readState()
        expect(state.streamingIssueId).toBe('issue-1')
        expect(state.streamId).toBe('stream-2')
        expect(state.streamStatus).toBe('streaming')
      })
    },
  )

  it('disables AI start on every card while any stream slot is live (two-issue)', async () => {
    const issueB: MarkerIssue = {
      ...issue,
      id: 'issue-2',
      description: 'second issue',
      suggestion: 'other suggestion',
    }

    function LoadTwo({ children }: { children: ReactNode }) {
      const { dispatch } = useMarkerRevision()
      const loadedRef = useRef(false)
      useEffect(() => {
        if (loadedRef.current) return
        loadedRef.current = true
        dispatch({
          type: 'MARKERS_LOADED',
          draftIndex: 0,
          revision: 1,
          markerResult: {
            ...markerResult,
            issues: [issue, issueB],
          },
          issueStates: { 'issue-1': 'open', 'issue-2': 'open' },
        })
      }, [dispatch])
      return <>{children}</>
    }

    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      <MarkerRevisionProvider>
        <LoadTwo>
          <SectionIssueCard
            issue={issue}
            status="open"
            variant="rail"
            field="roles"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <SectionIssueCard
            issue={issueB}
            status="open"
            variant="rail"
            field="roles"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <StateProbe />
        </LoadTwo>
      </MarkerRevisionProvider>,
    )

    const aiButtons = screen.getAllByRole('button', { name: 'AI 改' })
    expect(aiButtons).toHaveLength(2)
    await userEvent.click(aiButtons[0]!)
    await waitFor(() => expect(readState().streamingIssueId).toBe('issue-1'))

    const after = screen.getAllByRole('button', { name: 'AI 改' })
    expect(after.every((btn) => (btn as HTMLButtonElement).disabled)).toBe(true)
    const calls = start.mock.calls.length
    await userEvent.click(after[1]!)
    expect(start.mock.calls.length).toBe(calls)
  })

  it('disables AI start outside a live batch and never fires start IPC', async () => {
    const storyIssue: MarkerIssue = {
      id: 'story-1',
      dimension: '世界一致性',
      severity: 'warn',
      section: 'storyFrame',
      evidence: 'world',
      description: 'outside batch section',
      suggestion: 'tweak world',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    }

    function LoadWithRolesBatch({ children }: { children: ReactNode }) {
      const { dispatch } = useMarkerRevision()
      const loadedRef = useRef(false)
      useEffect(() => {
        if (loadedRef.current) return
        loadedRef.current = true
        dispatch({
          type: 'MARKERS_LOADED',
          draftIndex: 0,
          revision: 1,
          markerResult: {
            ...markerResult,
            issues: [issue, storyIssue],
          },
          issueStates: { 'issue-1': 'open', 'story-1': 'open' },
        })
        dispatch({
          type: 'START_BATCH',
          batchId: 'batch-roles',
          issueIds: ['issue-1'],
          sections: ['roles'],
        })
      }, [dispatch])
      return <>{children}</>
    }

    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    render(
      <MarkerRevisionProvider>
        <LoadWithRolesBatch>
          <SectionIssueCard
            issue={storyIssue}
            status="open"
            variant="rail"
            field="storyFrame"
            bookId="book-1"
            onManualEdit={vi.fn()}
          />
          <StateProbe />
        </LoadWithRolesBatch>
      </MarkerRevisionProvider>,
    )

    await waitFor(() => {
      expect(readState().batchId).toBe('batch-roles')
    })
    const ai = screen.getByRole('button', { name: 'AI 改' })
    expect(ai).toBeDisabled()
    const calls = start.mock.calls.length
    await userEvent.click(ai)
    expect(start.mock.calls.length).toBe(calls)
  })
})
