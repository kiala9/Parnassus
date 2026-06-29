// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateProvider } from '../../../../contexts/run-gate'
import { ReviewBoardGates } from './ReviewBoardGates'
import { BoardsModeProvider } from '../../../../contexts/boards-mode'

afterEach(() => {
  cleanup()
  localStorage.removeItem('parnassus.boardsTranscript')
})

const wrap = (value: any, view: any, live: boolean) => {
  localStorage.setItem('parnassus.boardsTranscript', '1')
  return render(
    <BoardsModeProvider>
      <RunGateProvider value={value}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={() => {}} />
      </RunGateProvider>
    </BoardsModeProvider>
  )
}

describe('ReviewBoardGates live invariant', () => {
  const liveValue = {
    state: { runId: 'r1', status: 'awaiting-revise-decision', reviseGate: { auditReport: {} } },
  } as any
  it('renders live gate region when runId matches + live + not staged', () => {
    wrap(
      liveValue,
      { runId: 'r1', prose: { attempts: [] }, review: { blocks: [], audits: [] } } as any,
      true
    )
    expect(screen.getByTestId('review-board-live-gates')).toBeInTheDocument()
  })
  it('renders NO live gate for a staged takeover run (status staged)', () => {
    const staged = { state: { runId: 'r1', status: 'staged', reviseGate: { auditReport: {} } } } as any
    wrap(
      staged,
      { runId: 'r1', prose: { attempts: [] }, review: { blocks: [], audits: [] } } as any,
      true
    )
    expect(screen.queryByTestId('review-board-live-gates')).not.toBeInTheDocument()
  })
  it('renders NO live gate for a non-current run tab (runId mismatch)', () => {
    wrap(
      liveValue,
      { runId: 'OTHER', prose: { attempts: [] }, review: { blocks: [], audits: [] } } as any,
      true
    )
    expect(screen.queryByTestId('review-board-live-gates')).not.toBeInTheDocument()
  })
})
