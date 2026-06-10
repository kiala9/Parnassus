// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BoardsTranscript } from './BoardsTranscript'

let phaseCb: ((p: { runId: string; phase: string; chapter: number | null }) => void) | null = null
let streamCb: ((p: { runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number }) => void) | null = null
let doneCb: ((p: { runId: string; ok: boolean; error?: string }) => void) | null = null

beforeEach(() => {
  phaseCb = null
  streamCb = null
  doneCb = null
  ;(window as unknown as { muses: unknown }).muses = {
    runs: { read: vi.fn() },
    events: {
      onPipelineStream: (cb: typeof streamCb) => { streamCb = cb; return () => {} },
      onPipelinePhase: (cb: typeof phaseCb) => { phaseCb = cb; return () => {} },
      onPipelineStreamDone: (cb: typeof doneCb) => { doneCb = cb; return () => {} },
      onPipelineEditOp: () => () => {},
      onPipelineDraftAttempt: () => () => {},
      onPipelineAuditReport: () => () => {},
      onRunStaged: () => () => {},
    },
  } as never
})

afterEach(cleanup)

describe('BoardsTranscript', () => {
  it('renders three board panes after live events', async () => {
    render(<BoardsTranscript runId="rL" live />)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'planning', chapter: 21 })
      streamCb?.({ runId: 'rL', stage: 'planning', agent: 'planner', kind: 'text', delta: '目标', seq: 0 })
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '规划' })).toHaveClass('is-active'))
    expect(document.querySelectorAll('.tx-board-pane')).toHaveLength(3)
  })

  it('user dot click takes over camera; back-to-live restores follow', async () => {
    render(<BoardsTranscript runId="rL" live />)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'planning', chapter: 21 })
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '规划' })).toHaveClass('is-active'))

    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: '审读' })).toHaveClass('is-active'))
    expect(screen.getByRole('button', { name: '回到直播' })).toBeInTheDocument()

    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'writing', chapter: 21 })
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '审读' })).toHaveClass('is-active'))

    fireEvent.click(screen.getByRole('button', { name: '回到直播' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: '正文' })).toHaveClass('is-active'))
  })

  it('run end hides back-to-live and ignores further hints', async () => {
    render(<BoardsTranscript runId="rL" live />)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'planning', chapter: 21 })
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '规划' })).toHaveClass('is-active'))

    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    act(() => { doneCb?.({ runId: 'rL', ok: true }) })
    await waitFor(() => expect(screen.queryByRole('button', { name: '回到直播' })).not.toBeInTheDocument())

    act(() => { phaseCb?.({ runId: 'rL', phase: 'extracting', chapter: 21 }) })
    await waitFor(() => expect(screen.getByRole('tab', { name: '审读' })).toHaveClass('is-active'))
  })
})
