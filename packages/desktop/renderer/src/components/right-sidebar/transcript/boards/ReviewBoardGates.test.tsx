// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'
import { emptySlice, type RunGateSlice } from '../../../../contexts/gate-slice-reducer'
import { ReviewBoardGates } from './ReviewBoardGates'
import { BoardsModeProvider } from '../../../../contexts/boards-mode'

afterEach(() => {
  cleanup()
  localStorage.removeItem('parnassus.boardsTranscript')
})

function slice(runId: string, over: Partial<RunGateSlice>): RunGateSlice {
  return { ...emptySlice(runId), chapter: 1, ...over }
}

const wrap = (gates: Array<RunGateSlice>, view: any, live: boolean) => {
  localStorage.setItem('parnassus.boardsTranscript', '1')
  const initial = new Map(gates.map((g) => [g.runId, g]))
  return render(
    <BoardsModeProvider>
      <RunGateStoreProvider initialGates={initial}>
        <ReviewBoardGates view={view} live={live} onJumpToProse={() => {}} />
      </RunGateStoreProvider>
    </BoardsModeProvider>,
  )
}

const REVISE = { auditReport: {} } as any
const viewFor = (runId: string) =>
  ({ runId, prose: { attempts: [] }, review: { blocks: [], audits: [] } }) as any

describe('ReviewBoardGates — SP-D per-runId, decoupled from running/current', () => {
  it('renders the gate region for a running run with a slice', () => {
    wrap(
      [slice('r1', { status: 'awaiting-revise-decision', reviseGate: REVISE })],
      viewFor('r1'),
      true,
    )
    expect(screen.getByTestId('review-board-live-gates')).toBeInTheDocument()
  })

  it('SP-D: renders the gate for a STAGED run (hydrated from gateSurface, resolvable in place)', () => {
    // Old behavior asserted NO gate for staged; SP-D flips this — a staged run
    // whose gate was rehydrated must be actionable in ReviewBoard.
    wrap(
      [slice('r1', { status: 'staged', reviseGate: REVISE })],
      viewFor('r1'),
      false, // NOT live/running — must still render
    )
    expect(screen.getByTestId('review-board-live-gates')).toBeInTheDocument()
  })

  it('SP-D: renders the gate for a non-current run tab (board shows r2, r2 has a slice)', () => {
    // Old behavior asserted NO gate when view.runId !== the single current run.
    // Now the board shows whatever run it is viewing, per-runId.
    wrap(
      [
        slice('r1', { status: 'running' }),
        slice('r2', { status: 'awaiting-revise-decision', reviseGate: REVISE }),
      ],
      viewFor('r2'),
      false,
    )
    expect(screen.getByTestId('review-board-live-gates')).toBeInTheDocument()
  })

  it('renders NO gate region for a run the store has never seen (no slice → not present)', () => {
    wrap(
      [slice('r1', { status: 'running', reviseGate: REVISE })],
      viewFor('UNKNOWN'),
      true,
    )
    expect(screen.queryByTestId('review-board-live-gates')).not.toBeInTheDocument()
  })
})
