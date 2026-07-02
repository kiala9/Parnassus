// @vitest-environment jsdom
// vune v4.1 incident reel: fused ticker in the BoardStrip trailing slot,
// incident modal with full history + persistent foot actions, chip lift.
import '@testing-library/jest-dom/vitest'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store.js'
import { BoardsTranscript, type FaultRunControls } from './BoardsTranscript'
import { useBoardsEvents } from './use-boards-events'

// SP-E T2: BoardsTranscript no longer acquires its own view — tests keep the
// event-driven flow by acquiring here, exactly like TranscriptDivision does.
function Host(props: Omit<Parameters<typeof BoardsTranscript>[0], 'view'>) {
  const view = useBoardsEvents(props.runId, { live: props.live })
  return <BoardsTranscript {...props} view={view} />
}


const STAGED_META = {
  runId: 'rS',
  chapter: 6,
  bookId: 'b',
  startedAt: 2,
  status: 'staged',
  recordingComplete: true,
  staged: {
    reason: 'stage-error',
    phase: 'auditing',
    message: 'extractJsonObject: no JSON object found in input',
    recoverable: true,
    availableActions: ['retry', 'purge'],
  },
}

const STAGED_EVENTS = [
  { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
  {
    type: 'run-staged', t: 10, runId: 'rS', reason: 'stage-error', phase: 'auditing',
    message: 'PiAiProviderError: You have hit your ChatGPT usage limit', recoverable: true,
    availableActions: ['retry', 'purge'],
  },
  { type: 'stage-retry-started', t: 11, runId: 'rS', stage: 'auditing', previousAttempt: 1, nextAttempt: 2 },
  {
    type: 'run-staged', t: 20, runId: 'rS', reason: 'stage-error', phase: 'auditing',
    message: 'extractJsonObject: no JSON object found in input', recoverable: true,
    availableActions: ['retry', 'purge'],
    at: new Date(2026, 6, 2, 21, 31).getTime(),
  },
]

function makeControls(): FaultRunControls {
  return {
    resume: vi.fn(), release: vi.fn(), retry: vi.fn(), purge: vi.fn(),
    resuming: false, releasing: false, retrying: false, purging: false,
  }
}

beforeEach(() => {
  ;(window as unknown as { muses: unknown }).muses = {
    runs: { read: vi.fn().mockResolvedValue({ meta: STAGED_META, events: STAGED_EVENTS }) },
    events: {
      onPipelineStream: () => () => {},
      onPipelineStreamDone: () => () => {},
      onPipelinePhase: () => () => {},
    },
  } as never
})

afterEach(() => {
  cleanup()
})

function renderShell(over: {
  controls?: FaultRunControls
  onSurface?: (s: unknown) => void
  openRef?: React.MutableRefObject<(() => void) | null>
} = {}) {
  const controls = over.controls ?? makeControls()
  const result = render(
    <RunGateStoreProvider>
      <Host
        runId="rS"
        live={false}
        faultControls={controls}
        onFaultSurfaceChange={over.onSurface}
        openFaultModalRef={over.openRef}
      />
    </RunGateStoreProvider>,
  )
  return { controls, ...result }
}

describe('fused fault ticker (trailing host swap)', () => {
  it('replaces the status pill with the ticker while staged and shows the latest fault', async () => {
    const { container } = renderShell()
    await waitFor(() => expect(container.querySelector('.tkr-inline')).not.toBeNull())

    expect(container.querySelector('.tx-boards-status')).toBeNull()
    expect(container.querySelector('.tkr-inline.is-staged')).not.toBeNull()
    expect(screen.getByText('已暂存')).toBeInTheDocument()
    // latest fault's full text feeds the window (jsdom: zero widths → static-full)
    expect(screen.getAllByText(/AUDITING · 阶段出错 — extractJsonObject/).length).toBeGreaterThan(0)
  })

  it('hover overlay carries at most two actions plus 详情', async () => {
    const { container, controls } = renderShell()
    await waitFor(() => expect(container.querySelector('.tkr-ov')).not.toBeNull())

    const overlayButtons = [...container.querySelectorAll('.tkr-ov .tkr-act')]
    expect(overlayButtons.map((b) => b.textContent)).toEqual(['重试', '清除', '详情'])
    fireEvent.click(screen.getAllByRole('button', { name: '重试' })[0]!)
    expect(controls.retry).toHaveBeenCalled()
  })

  it('clicking the ticker opens the incident modal with the full history, newest first', async () => {
    const { container } = renderShell()
    await waitFor(() => expect(container.querySelector('.tkr-inline')).not.toBeNull())

    fireEvent.click(container.querySelector('.tkr-inline')!)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAccessibleName('放映事故 · 第 0006 章')
    const messages = [...dialog.querySelectorAll('.run-fault-msg')].map((n) => n.textContent)
    expect(messages[0]).toContain('extractJsonObject: no JSON object found in input')
    expect(messages[1]).toContain('PiAiProviderError: You have hit your ChatGPT usage limit')
    // Ship 2a: wall-clock column renders only for stamped faults
    const times = [...dialog.querySelectorAll('.run-fault-time')].map((n) => n.textContent)
    expect(times).toEqual(['21:31'])
  })

  it('modal foot keeps the full action set and wires the handlers', async () => {
    const { container, controls } = renderShell()
    await waitFor(() => expect(container.querySelector('.tkr-inline')).not.toBeNull())
    fireEvent.click(container.querySelector('.tkr-inline')!)
    const dialog = await screen.findByRole('dialog')

    const footButtons = [...dialog.querySelectorAll('.run-fault-act')].map((b) => b.textContent)
    expect(footButtons).toEqual(['重试', '清除'])
    fireEvent.click([...dialog.querySelectorAll('.run-fault-act')][1] as HTMLElement)
    expect(controls.purge).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '关闭事故面板' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('reports the fault surface for the chip and honors the external open ref', async () => {
    const onSurface = vi.fn()
    const openRef = createRef<(() => void) | null>() as React.MutableRefObject<(() => void) | null>
    renderShell({ onSurface, openRef })

    await waitFor(() => expect(onSurface).toHaveBeenCalledWith({ count: 2, kind: 'staged', active: true }))
    expect(openRef.current).toBeTypeOf('function')
    openRef.current!()
    await screen.findByRole('dialog')
  })

  it('gate-recovery staged run leads with 恢复决策', async () => {
    vi.mocked(window.muses!.runs.read).mockResolvedValueOnce({
      meta: {
        ...STAGED_META,
        staged: {
          reason: 'manual-pause',
          phase: 'awaiting_decisions',
          recoverable: true,
          availableActions: ['resume', 'purge'],
        },
      },
      events: [
        {
          type: 'run-staged', t: 10, runId: 'rS', reason: 'manual-pause',
          phase: 'awaiting_decisions', recoverable: true, availableActions: ['resume', 'purge'],
        },
      ],
    } as never)
    const { container, controls } = renderShell()
    await waitFor(() => expect(container.querySelector('.tkr-inline')).not.toBeNull())

    const overlayButtons = [...container.querySelectorAll('.tkr-ov .tkr-act')]
    expect(overlayButtons.map((b) => b.textContent)).toEqual(['恢复决策', '清除', '详情'])
    fireEvent.click(overlayButtons[0] as HTMLElement)
    expect(controls.resume).toHaveBeenCalled()
  })
})
