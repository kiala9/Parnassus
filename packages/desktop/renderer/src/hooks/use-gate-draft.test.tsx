// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { useGateDraft, clearGateDraft, __resetGateDraftStore } from './use-gate-draft'

function Probe({ runId }: { runId: string }) {
  const d = useGateDraft(runId)
  return (
    <div>
      <span data-testid="reason">{d.continuitySkipReason}</span>
      <span data-testid="sel">{d.reviseSelection.join(',')}</span>
      <span data-testid="sig">{d.reviseSelectionSig ?? ''}</span>
      <span data-testid="note">{d.continuityNoteInputs['i1'] ?? ''}</span>
      <button onClick={() => d.setContinuitySkipReason('太赶了')}>reason</button>
      <button onClick={() => d.setReviseSelection(['a', 'b'], 'sig1')}>sel</button>
      <button onClick={() => d.setContinuityNote('i1', '主角设定')}>note</button>
    </div>
  )
}

describe('useGateDraft', () => {
  beforeEach(() => __resetGateDraftStore())
  afterEach(() => cleanup())

  it('retains a draft across unmount + remount for the same runId', () => {
    const a = render(<Probe runId="run-1" />)
    fireEvent.click(screen.getByText('reason'))
    fireEvent.click(screen.getByText('sel'))
    fireEvent.click(screen.getByText('note'))
    expect(screen.getByTestId('reason').textContent).toBe('太赶了')
    a.unmount()

    render(<Probe runId="run-1" />)
    expect(screen.getByTestId('reason').textContent).toBe('太赶了')
    expect(screen.getByTestId('sel').textContent).toBe('a,b')
    expect(screen.getByTestId('sig').textContent).toBe('sig1')
    expect(screen.getByTestId('note').textContent).toBe('主角设定')
  })

  it('isolates drafts by runId', () => {
    render(<Probe runId="run-1" />)
    fireEvent.click(screen.getByText('reason'))
    render(<Probe runId="run-2" />)
    // run-2's probe is the 2nd match; its reason is empty.
    expect(screen.getAllByTestId('reason')[1]!.textContent).toBe('')
  })

  it('clearGateDraft drops a run draft', () => {
    render(<Probe runId="run-1" />)
    fireEvent.click(screen.getByText('reason'))
    act(() => clearGateDraft('run-1'))
    expect(screen.getByTestId('reason').textContent).toBe('')
  })
})
