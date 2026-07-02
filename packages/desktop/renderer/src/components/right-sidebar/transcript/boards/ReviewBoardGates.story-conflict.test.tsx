// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'
import { emptySlice } from '../../../../contexts/gate-slice-reducer'
import { ReviewBoardGates } from './ReviewBoardGates'

// Mock StoryConflictCards to verify it renders with correct props
vi.mock('../../../canvas/StoryConflictCards', () => {
  return {
    StoryConflictCards: (props: any) => (
      <div
        data-testid="mock-story-conflict-gate"
        data-props={JSON.stringify({
          ...props,
          rewrittenConflicts: props.rewrittenConflicts ? Array.from(props.rewrittenConflicts) : undefined
        })}
      >
        Mock Story Conflict Cards
      </div>
    ),
  }
})

import React from 'react'
import { BoardsModeProvider } from '../../../../contexts/boards-mode'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.removeItem('parnassus.boardsTranscript')
})

const wrap = (value: any, view: any, live: boolean) => {
  localStorage.setItem('parnassus.boardsTranscript', '1')
  const s = value.state
  const initial = new Map([[s.runId, { ...emptySlice(s.runId), ...s }]]) as any
  const rewritten = value.rewrittenConflicts
    ? (new Map([[s.runId, value.rewrittenConflicts]]) as any)
    : undefined
  return render(
    <BoardsModeProvider>
      <RunGateStoreProvider initialGates={initial} initialRewritten={rewritten}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={() => {}} />
      </RunGateStoreProvider>
    </BoardsModeProvider>
  )
}

describe('ReviewBoardGates story conflict integration', () => {
  const mockResolve = vi.fn()
  const mockDismiss = vi.fn()
  const mockRevoke = vi.fn()

  it('renders StoryConflictCards when shouldRenderStoryConflictCards is true', () => {
    const liveValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        storyConflictWarnings: [{ id: 'w1', text: 'conflict warnings' }],
        storyConflictDecisions: { 'w1': 'accept-new' },
        continuityAuditDue: false,
      },
      rewrittenConflicts: new Set(['w1']),
      resolveStoryConflict: mockResolve,
      dismissStoryConflict: mockDismiss,
      revokeStoryConflict: mockRevoke,
    } as any

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: { blocks: [], audits: [] },
    } as any

    wrap(liveValue, view, true)

    const cards = screen.getByTestId('mock-story-conflict-gate')
    expect(cards).toBeInTheDocument()

    const props = JSON.parse(cards.getAttribute('data-props') || '{}')
    expect(props.warnings).toEqual([{ id: 'w1', text: 'conflict warnings' }])
    expect(props.decisions).toEqual({ 'w1': 'accept-new' })
    expect(props.rewrittenConflicts).toEqual(['w1']) // Set becomes array when JSON serialized
  })

  it('SP-D: renders staged story-conflict cards (status staged, hydrated warnings)', () => {
    // Regression (luga F2): staged runs hydrate conflict warnings and must be
    // actionable in ReviewBoard; the visibility helper previously rejected 'staged'.
    const stagedValue = {
      state: {
        runId: 'r1',
        status: 'staged',
        storyConflictWarnings: [{ id: 'w1', text: 'conflict warnings' }],
        storyConflictDecisions: {},
        continuityAuditDue: false,
      },
      rewrittenConflicts: new Set(),
      resolveStoryConflict: mockResolve,
      dismissStoryConflict: mockDismiss,
      revokeStoryConflict: mockRevoke,
    } as any
    const view = { runId: 'r1', prose: { attempts: [] }, review: { blocks: [], audits: [] } } as any
    wrap(stagedValue, view, false)
    expect(screen.getByTestId('mock-story-conflict-gate')).toBeInTheDocument()
  })

  it('does NOT render StoryConflictCards when continuityAuditDue is true and not failed', () => {
    const liveValue = {
      state: {
        runId: 'r1',
        status: 'awaiting-revise-decision',
        storyConflictWarnings: [{ id: 'w1', text: 'conflict warnings' }],
        storyConflictDecisions: {},
        continuityAuditDue: true, // mutual exclusion hold
      },
      rewrittenConflicts: new Set(),
      resolveStoryConflict: mockResolve,
      dismissStoryConflict: mockDismiss,
      revokeStoryConflict: mockRevoke,
    } as any

    const view = {
      runId: 'r1',
      prose: { attempts: [] },
      review: { blocks: [], audits: [] },
    } as any

    wrap(liveValue, view, true)

    expect(screen.queryByTestId('mock-story-conflict-gate')).not.toBeInTheDocument()
  })
})
