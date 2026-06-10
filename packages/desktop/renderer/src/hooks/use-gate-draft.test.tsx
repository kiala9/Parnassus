// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useEffect } from 'react'
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react'
import {
  useGateDraft,
  clearGateDraft,
  hydrateGateDraft,
  __resetGateDraftStore,
} from './use-gate-draft'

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

describe('useGateDraft disk persistence', () => {
  const gateDraft = {
    read: vi.fn(),
    save: vi.fn().mockResolvedValue({ ok: true }),
    clear: vi.fn().mockResolvedValue({ ok: true }),
  }
  beforeEach(() => {
    __resetGateDraftStore()
    gateDraft.read.mockReset().mockResolvedValue(null)
    gateDraft.save.mockClear()
    gateDraft.clear.mockClear()
    ;(window as unknown as { muses: unknown }).muses = { gateDraft }
  })
  afterEach(() => cleanup())

  it('debounces a burst of changes into a single save', () => {
    vi.useFakeTimers()
    try {
      render(<Probe runId="run-1" />)
      fireEvent.click(screen.getByText('reason'))
      fireEvent.click(screen.getByText('sel'))
      fireEvent.click(screen.getByText('note'))
      expect(gateDraft.save).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(450))
      expect(gateDraft.save).toHaveBeenCalledTimes(1)
      const [runId, payload] = gateDraft.save.mock.calls[0]!
      expect(runId).toBe('run-1')
      expect(payload.continuitySkipReason).toBe('太赶了')
      expect(payload.reviseSelection).toEqual(['a', 'b'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('hydrates a run draft from disk once, without clobbering local edits', async () => {
    gateDraft.read.mockResolvedValue({
      reviseSelection: ['from-disk'],
      reviseSelectionSig: 'sig-disk',
      continuitySig: null,
      continuitySkipReason: '磁盘草稿',
      continuityShowSkipInput: false,
      continuityNoteInputs: {},
    })
    render(<Probe runId="run-1" />)
    await waitFor(() => expect(screen.getByTestId('reason').textContent).toBe('磁盘草稿'))
    expect(gateDraft.read).toHaveBeenCalledTimes(1)

    // A second hydrate (e.g. another component mounting) must not re-read.
    await act(() => hydrateGateDraft('run-1'))
    expect(gateDraft.read).toHaveBeenCalledTimes(1)
  })

  it('local edits win over a late disk read', async () => {
    let resolveRead: (v: unknown) => void = () => {}
    gateDraft.read.mockReturnValue(new Promise((r) => { resolveRead = r }))
    render(<Probe runId="run-1" />)
    fireEvent.click(screen.getByText('reason')) // user types before disk answers
    await act(async () => {
      resolveRead({ ...{
        reviseSelection: [], reviseSelectionSig: null, continuitySig: null,
        continuityShowSkipInput: false, continuityNoteInputs: {},
      }, continuitySkipReason: '迟到的磁盘稿' })
    })
    expect(screen.getByTestId('reason').textContent).toBe('太赶了')
  })

  it('clearGateDraft deletes the disk file too', () => {
    render(<Probe runId="run-1" />)
    fireEvent.click(screen.getByText('reason'))
    act(() => clearGateDraft('run-1'))
    expect(gateDraft.clear).toHaveBeenCalledWith('run-1')
  })
})

function SeedingProbe({ runId }: { runId: string }) {
  const d = useGateDraft(runId)
  useEffect(() => {
    if (!d.hydrated) return
    if (d.reviseSelectionSig !== 'sig-live') d.setReviseSelection(['default'], 'sig-live')
  }, [d])
  return <span data-testid="seeded-sel">{d.reviseSelection.join(',')}</span>
}

describe('useGateDraft deferred seeding (hero block regression)', () => {
  const gateDraft = {
    read: vi.fn(),
    save: vi.fn().mockResolvedValue({ ok: true }),
    clear: vi.fn().mockResolvedValue({ ok: true }),
  }
  beforeEach(() => {
    __resetGateDraftStore()
    gateDraft.read.mockReset()
    gateDraft.save.mockClear()
    gateDraft.clear.mockClear()
    ;(window as unknown as { muses: unknown }).muses = { gateDraft }
  })
  afterEach(() => {
    cleanup()
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('restores a saved disk draft without mount-time seeding overwriting it', async () => {
    gateDraft.read.mockResolvedValue({
      reviseSelection: ['saved'],
      reviseSelectionSig: 'sig-live',
      continuitySig: null,
      continuitySkipReason: '',
      continuityShowSkipInput: false,
      continuityNoteInputs: {},
    })
    render(<SeedingProbe runId="run-1" />)
    await waitFor(() => expect(screen.getByTestId('seeded-sel').textContent).toBe('saved'))
    const defaultSaves = gateDraft.save.mock.calls.filter((call) => {
      const payload = call[1] as { reviseSelection?: string[] }
      return payload.reviseSelection?.join(',') === 'default'
    })
    expect(defaultSaves).toHaveLength(0)
  })

  it('seeds defaults when the disk draft has a stale signature', async () => {
    gateDraft.read.mockResolvedValue({
      reviseSelection: ['stale-pick'],
      reviseSelectionSig: 'sig-old',
      continuitySig: null,
      continuitySkipReason: '',
      continuityShowSkipInput: false,
      continuityNoteInputs: {},
    })
    render(<SeedingProbe runId="run-1" />)
    await waitFor(() => expect(screen.getByTestId('seeded-sel').textContent).toBe('default'))
  })
})
