// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SectionPanel } from './SectionPanel'

const issue: MarkerIssue = {
  id: 'issue-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: 'old role',
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 8 },
}

const markerResult: MarkerResult = {
  issues: [issue],
  runId: 'run-rail-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

function MarkersLoader({
  children,
  startStream = false,
  issues = [issue],
  issueStates = { 'issue-1': 'open' },
}: {
  children: ReactNode
  startStream?: boolean
  issues?: readonly MarkerIssue[]
  issueStates?: MarkerIssueStates
}) {
  const { dispatch } = useMarkerRevision()
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: { ...markerResult, issues: [...issues] },
      issueStates,
    })
    if (startStream) {
      dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        sessionId: 'session-lock',
        baselineRevision: 'baseline-1',
      })
    }
  }, [dispatch, issueStates, issues, startStream])
  return <>{children}</>
}

function harness(opts?: {
  isActive?: boolean
  markerIssues?: readonly MarkerIssue[]
  startStream?: boolean
  controlledActive?: boolean
  issueStates?: MarkerIssueStates
}) {
  const issues = opts?.markerIssues ?? [issue]
  const isActive = opts?.isActive ?? true
  const initialIssueStates = opts?.issueStates ?? Object.fromEntries(
    issues.map((item) => [item.id, 'open' as const]),
  )

  function Controlled() {
    const [active, setActive] = useState(isActive)
    const { state } = useMarkerRevision()
    const issueStates = state.mode === 'loaded' ? state.issueStates : initialIssueStates
    return (
      <>
        <button type="button" data-testid="deactivate" onClick={() => setActive(false)}>
          deactivate
        </button>
        <button type="button" data-testid="outside">
          outside
        </button>
        <SectionPanel
          field="roles"
          value="role body content for panel"
          isActive={opts?.controlledActive === false ? active : active}
          isEditing={false}
          editValue={null}
          onEditChange={vi.fn()}
          onToggleEdit={vi.fn()}
          collapsible={false}
          disabled={false}
          markerIssues={issues}
          markerIssueStates={issueStates}
          bookId="book-1"
        />
      </>
    )
  }

  return (
    <MarkerRevisionProvider>
      <MarkersLoader
        startStream={opts?.startStream ?? false}
        issues={issues}
        issueStates={initialIssueStates}
      >
        <Controlled />
      </MarkersLoader>
    </MarkerRevisionProvider>
  )
}

function getRail(): HTMLElement {
  const rail = document.querySelector<HTMLElement>('.aw-comment-rail')
  if (!rail) throw new Error('missing rail')
  return rail
}

function getAnnotBtn(): HTMLElement {
  return screen.getByRole('button', { name: /打开批注模式|关闭批注模式|切换为/ })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
})

describe('SectionPanel comment rail disclosure', () => {
  it('keeps one rail mounted with data-open false initially', () => {
    render(harness())
    const rails = document.querySelectorAll('.aw-comment-rail')
    expect(rails).toHaveLength(1)
    expect(getRail()).toHaveAttribute('data-open', 'false')
  })

  it('opens preview on pointer enter of the annotation trigger', () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    expect(getRail()).toHaveAttribute('data-open', 'true')
  })

  it('does not close immediately on leave; rail enter cancels the 160ms close', () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.pointerLeave(getAnnotBtn())
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.pointerEnter(getRail())
    act(() => {
      vi.advanceTimersByTime(160)
    })
    expect(getRail()).toHaveAttribute('data-open', 'true')
  })

  it('closes at exactly 160ms after leaving both when unpinned', () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    fireEvent.pointerLeave(getAnnotBtn())
    fireEvent.pointerLeave(getRail())
    act(() => {
      vi.advanceTimersByTime(159)
    })
    expect(getRail()).toHaveAttribute('data-open', 'true')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(getRail()).toHaveAttribute('data-open', 'false')
  })

  it('opens on trigger focus; rail focus keeps open; leaving both closes after 160ms', () => {
    render(harness())
    fireEvent.focus(getAnnotBtn())
    expect(getRail()).toHaveAttribute('data-open', 'true')
    const pin = within(getRail()).getByRole('button', { name: /固定|取消固定/ })
    fireEvent.focus(pin)
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.blur(pin, { relatedTarget: screen.getByTestId('outside') })
    act(() => {
      vi.advanceTimersByTime(160)
    })
    expect(getRail()).toHaveAttribute('data-open', 'false')
  })

  it('ArrowDown opens and focuses pin or data-rail-entry', async () => {
    render(harness())
    fireEvent.focus(getAnnotBtn())
    fireEvent.keyDown(getAnnotBtn(), { key: 'ArrowDown' })
    expect(getRail()).toHaveAttribute('data-open', 'true')
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    const focused = document.activeElement as HTMLElement | null
    expect(
      focused?.hasAttribute('data-rail-entry') || focused?.hasAttribute('data-rail-pin'),
    ).toBe(true)
  })

  it('pin sets aria-pressed and survives outside pointer/focus', async () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    const pin = within(getRail()).getByRole('button', { name: /固定|取消固定/ })
    fireEvent.click(pin)
    expect(pin).toHaveAttribute('aria-pressed', 'true')
    fireEvent.pointerDown(screen.getByTestId('outside'))
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.pointerLeave(getRail())
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(getRail()).toHaveAttribute('data-open', 'true')
  })

  it('Escape unpins, closes, and returns focus to the annotation trigger', async () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    const pin = within(getRail()).getByRole('button', { name: /固定|取消固定/ })
    fireEvent.click(pin)
    fireEvent.focus(pin)
    fireEvent.keyDown(getRail(), { key: 'Escape' })
    expect(getRail()).toHaveAttribute('data-open', 'false')
    expect(getRail()).toHaveAttribute('data-pinned', 'false')
    expect(document.activeElement).toBe(getAnnotBtn())
  })

  it('Escape on the open trigger closes preview and leaves focus on the trigger', () => {
    render(harness())
    const btn = getAnnotBtn()
    btn.focus()
    fireEvent.focus(btn)
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(getRail()).toHaveAttribute('data-open', 'false')
    expect(document.activeElement).toBe(btn)
  })

  it('outside pointer-down closes only an unpinned overlay', () => {
    render(harness())
    fireEvent.pointerEnter(getAnnotBtn())
    fireEvent.pointerDown(screen.getByTestId('outside'))
    expect(getRail()).toHaveAttribute('data-open', 'false')
  })

  it('clearing isActive closes preview and pin', async () => {
    render(harness({ controlledActive: false }))
    fireEvent.pointerEnter(getAnnotBtn())
    const pin = within(getRail()).getByRole('button', { name: /固定|取消固定/ })
    fireEvent.click(pin)
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.click(screen.getByTestId('deactivate'))
    expect(getRail()).toHaveAttribute('data-open', 'false')
    expect(getRail()).toHaveAttribute('data-pinned', 'false')
  })

  it('clicking annotation trigger still toggles aria-pressed inline mode', () => {
    render(harness())
    const btn = getAnnotBtn()
    // open issues auto-enable annotationMode
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-pressed', 'true')
  })

  it('active stream replaces edit/AI/dismiss with progress but still permits disclosure and selection', async () => {
    render(harness({ startStream: true }))
    const btn = getAnnotBtn()
    expect(btn).not.toBeDisabled()
    fireEvent.pointerEnter(btn)
    expect(getRail()).toHaveAttribute('data-open', 'true')
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    const rail = getRail()
    // Range-section rail: AI-active swaps the action row for progress (not disabled buttons).
    expect(within(rail).queryByRole('button', { name: '忽略' })).toBeNull()
    expect(within(rail).queryByRole('button', { name: 'AI 改' })).toBeNull()
    expect(within(rail).queryByRole('button', { name: '手动改' })).toBeNull()
    expect(rail.querySelector('[data-ai-progress="true"]')).not.toBeNull()
    const select = rail.querySelector<HTMLElement>('[data-rail-entry]')
    expect(select).not.toBeNull()
    expect(select).not.toBeDisabled()
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(getRail()).toHaveAttribute('data-open', 'false')
  })

  it('opens and focuses the matching Rail entry when AI revise becomes active', () => {
    render(harness({ startStream: true }))
    act(() => {
      vi.advanceTimersByTime(20)
    })

    const rail = getRail()
    const entry = rail.querySelector<HTMLElement>(
      '.aw-marker-card-rail[data-issue-id="issue-1"] [data-rail-entry]',
    )
    expect(rail).toHaveAttribute('data-open', 'true')
    expect(entry).not.toBeNull()
    expect(entry).toHaveFocus()
  })

  it('switches between pending and closed cards without locating closed history', () => {
    const closedIssue: MarkerIssue = {
      ...issue,
      id: 'issue-closed',
      description: 'closed history body',
    }
    render(harness({
      markerIssues: [issue, closedIssue],
      issueStates: { 'issue-1': 'open', 'issue-closed': 'dismissed' },
    }))
    fireEvent.pointerEnter(getAnnotBtn())

    const rail = getRail()
    expect(within(rail).getByRole('tab', { name: '待处理 (1)' }))
      .toHaveAttribute('aria-selected', 'true')
    expect(within(rail).getByText('needs stronger contrast')).toBeInTheDocument()
    fireEvent.click(within(rail).getByRole('tab', { name: '已关闭 (1)' }))

    expect(rail).toHaveAttribute('data-history-view', 'closed')
    expect(within(rail).getByText('closed history body')).toBeInTheDocument()
    expect(
      within(rail).getByRole('button', { name: /closed history body/i }),
    ).toBeDisabled()
  })

  it('opens an all-closed section directly in history and returns a reopened item to pending', async () => {
    render(harness({ issueStates: { 'issue-1': 'dismissed' } }))

    const historyButton = screen.getByRole('button', { name: '查看已关闭评论' })
    fireEvent.click(historyButton)
    const rail = getRail()
    expect(rail).toHaveAttribute('data-open', 'true')
    expect(rail).toHaveAttribute('data-pinned', 'true')
    expect(rail).toHaveAttribute('data-history-view', 'closed')
    expect(within(rail).getByText('已忽略')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(within(rail).getByRole('button', { name: '重新打开' }))
      await Promise.resolve()
    })
    expect(rail).toHaveAttribute('data-history-view', 'open')
    expect(within(rail).getByRole('tab', { name: '待处理 (1)' }))
      .toHaveAttribute('aria-selected', 'true')
    expect(within(rail).getByText('needs stronger contrast')).toBeInTheDocument()
  })

  it('zero issues: no annotation trigger, empty rail still mounted', () => {
    render(harness({ markerIssues: [] }))
    expect(document.querySelector('.aw-section-annot-btn')).toBeNull()
    expect(document.querySelectorAll('.aw-comment-rail')).toHaveLength(1)
    expect(getRail().querySelector('.aw-comment-rail-empty')).not.toBeNull()
  })
})
