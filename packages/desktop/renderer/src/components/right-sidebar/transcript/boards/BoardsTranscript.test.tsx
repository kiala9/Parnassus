// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { BoardsTranscript } from './BoardsTranscript'
import { useBoardsEvents } from './use-boards-events'
import { __resetSnapshotCache } from './use-attempt-snapshot'
import { RunGateStoreProvider } from '../../../../contexts/run-gate-store'

// SP-E T2: BoardsTranscript no longer acquires its own view — tests keep the
// event-driven flow by acquiring here, exactly like TranscriptDivision does.
function Host(props: Omit<Parameters<typeof BoardsTranscript>[0], 'view'>) {
  const view = useBoardsEvents(props.runId, { live: props.live })
  return <BoardsTranscript {...props} view={view} />
}


// BoardsTranscript renders ReviewBoardGates, which reads the per-runId gate
// store (SP-D). boardsMode defaults to false here, so no gate goes live; an
// empty store provider is sufficient for these board-pane / camera tests.

const LEGACY_META: RunMeta = {
  runId: 'rL', chapter: 21, bookId: 'b1', startedAt: 0, status: 'running', recordingComplete: false,
}

let phaseCb: ((p: { runId: string; phase: string; chapter: number | null }) => void) | null = null
let streamCb: ((p: { runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number }) => void) | null = null
let doneCb: ((p: { runId: string; ok: boolean; error?: string }) => void) | null = null
let draftCb: ((p: {
  runId: string; chapter: number; attemptId: string; seq: number
  agent: 'writer'; stage: 'writing'; status: 'committed' | 'working'
  revision?: string; issueIds: string[]
}) => void) | null = null
let auditCb: ((p: { runId: string; report: {
  reportId: string; generatedAt: string; chapter: number; passed: boolean; issues: Array<{
    id: string; severity: 'warn'; dimension: string; description: string
    anchor: { matchQuality: 'exact'; line: number; charStart: number; charEnd: number }
  }>; summary: string; generatedBy: {
    agent: { name: 'auditor'; version: string }
    promptRef: { agent: 'auditor'; version: string; language: 'zh'; domain: 'webnovel' }
    model: string; provider: string
  }
} }) => void) | null = null

const readAttempt = vi.fn()

beforeEach(() => {
  __resetSnapshotCache()
  phaseCb = null
  streamCb = null
  doneCb = null
  draftCb = null
  auditCb = null
  readAttempt.mockReset().mockResolvedValue({
    attemptId: 'attempt-000001',
    revision: 'sha256:a',
    text: '第一行\n第二行\n第三行',
  })
  ;(window as unknown as { muses: unknown }).muses = {
    runs: { read: vi.fn() },
    drafts: { readAttempt },
    events: {
      // TBO Ship2 B5: useActivityState subscribes to onPipelineStream too —
      // compose like onPipelinePhase so firing streamCb reaches every
      // subscriber (useBoardsEvents AND the heartbeat hook).
      onPipelineStream: (cb: typeof streamCb) => {
        const prev = streamCb
        streamCb = (prev ? ((e: any) => { prev(e); cb?.(e) }) : cb) as typeof streamCb
        return () => {}
      },
      // SP-D: both BoardsTranscript and RunGateStoreProvider subscribe to
      // onPipelinePhase; compose so firing phaseCb reaches every subscriber
      // (the empty store is a harmless no-op here).
      onPipelinePhase: (cb: typeof phaseCb) => {
        const prev = phaseCb
        phaseCb = (prev ? ((e: any) => { prev(e); cb?.(e) }) : cb) as typeof phaseCb
        return () => {}
      },
      onPipelineStreamDone: (cb: typeof doneCb) => { doneCb = cb; return () => {} },
      onPipelineEditOp: () => () => {},
      onPipelineDraftAttempt: (cb: typeof draftCb) => { draftCb = cb; return () => {} },
      onPipelineAuditReport: (cb: typeof auditCb) => { auditCb = cb; return () => {} },
      onRunStaged: () => () => {},
    },
  } as never
})

afterEach(cleanup)

describe('BoardsTranscript', () => {
  it('renders three board panes after live events', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'planning', chapter: 21 })
      streamCb?.({ runId: 'rL', stage: 'planning', agent: 'planner', kind: 'text', delta: '目标', seq: 0 })
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '规划' })).toHaveClass('is-active'))
    expect(document.querySelectorAll('.tx-board-pane')).toHaveLength(3)
  })

  it('heartbeat chip surfaces thinking activity in the non-fault trailing row (TBO Ship2 B5)', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'planning', chapter: 21 })
      streamCb?.({ runId: 'rL', stage: 'planning', agent: 'planner', kind: 'thinking', delta: '推演'.repeat(10), seq: 0 })
    })
    // The heartbeat subscription arms once the view exists; deltas after that
    // stamp receipt times (pre-view deltas only matter in the first ms live).
    await waitFor(() => expect(screen.getByRole('tab', { name: '规划' })).toHaveClass('is-active'))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'planning', agent: 'planner', kind: 'thinking', delta: '推演'.repeat(10), seq: 1 })
    })
    await waitFor(() => {
      const chip = document.querySelector('.tx-heartbeat')
      expect(chip).not.toBeNull()
      expect(chip!.textContent).toContain('思考中')
    })
    // Fault precedence stays structural: staged/errored renders the ticker
    // branch instead of this row (covered by fault-surface.test.tsx).
  })

  it('user dot click takes over camera; back-to-live restores follow', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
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

  it('legacy jump-to-prose switches board and exposes data-tx-line anchor', async () => {
    const legacyEvents: RunArchiveEvent[] = [
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '第一行\n第二行\n第三行' },
      { type: 'stage-exited', t: 2, stage: 'writing' },
      {
        type: 'audit-report',
        t: 3,
        report: {
          reportId: 'a1',
          generatedAt: '',
          chapter: 21,
          passed: false,
          issues: [{
            id: 'i1',
            severity: 'warn',
            dimension: '连续性',
            description: 'legacy 跳正文',
            anchor: { matchQuality: 'exact', line: 2, charStart: 0, charEnd: 1 },
          }],
          summary: '',
          generatedBy: {
            agent: { name: 'auditor', version: '1' },
            promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
            model: 'm',
            provider: 'p',
          },
        },
      },
      { type: 'stage-entered', t: 4, stage: 'auditing', agent: 'auditor' },
    ]
    const readMock = vi.fn().mockResolvedValue({ meta: LEGACY_META, events: legacyEvents })
    const muses = (window as unknown as { muses: { runs: { read: typeof readMock } } }).muses
    muses.runs.read = readMock

    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)

    // TBO Ship5 T3/v2: this audit round is history (a newer auditor pass is
    // running) — open the 审核历史 fold, expand the round, reach 跳正文.
    await waitFor(() => expect(screen.getByRole('button', { name: /审核历史/ })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /审核历史/ }))
    fireEvent.click(screen.getByRole('button', { name: /展开/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: '跳正文' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    fireEvent.click(screen.getByRole('button', { name: '跳正文' }))

    await waitFor(() => expect(screen.getByRole('tab', { name: '正文' })).toHaveClass('is-active'))
    await waitFor(() => expect(document.querySelector('[data-tx-line="2"]')).toBeInTheDocument())
    // legacy audits bind to their committed attempt (rescue-legacy-attempt-bindings,
    // 60c90242, newer than this test's original no-select assertion), so jump-to-prose
    // highlights the audited 稿 exactly like the modern path — same selection is correct.
    // TBO Ship5 E: the selected draft is the focus digit cell (is-current).
    expect(screen.getByRole('button', { name: '稿1' })).toHaveClass('is-current')
  })

  it('jump-to-prose switches board, selects attempt, and takes over camera', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'writing', chapter: 21 })
      draftCb?.({
        runId: 'rL',
        chapter: 0,
        attemptId: 'attempt-000001',
        seq: 1,
        agent: 'writer',
        stage: 'writing',
        status: 'committed',
        revision: 'sha256:a',
        issueIds: [],
      })
      auditCb?.({
        runId: 'rL',
        report: {
          reportId: 'a1',
          generatedAt: '',
          chapter: 21,
          passed: false,
          issues: [{
            id: 'i1',
            severity: 'warn',
            dimension: '连续性',
            description: '跳转到正文',
            anchor: { matchQuality: 'exact', line: 2, charStart: 0, charEnd: 1 },
          }],
          summary: '',
          generatedBy: {
            agent: { name: 'auditor', version: '1' },
            promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
            model: 'm',
            provider: 'p',
          },
        },
      })
      phaseCb?.({ runId: 'rL', phase: 'auditing', chapter: 21 })
    })

    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    // TBO Ship5 T3/v2: no gate pending → the settled round folds into 审核历史
    await waitFor(() => expect(screen.getByRole('button', { name: /审核历史/ })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /审核历史/ }))
    fireEvent.click(screen.getByRole('button', { name: /展开/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: '跳正文' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '跳正文' }))

    await waitFor(() => expect(screen.getByRole('tab', { name: '正文' })).toHaveClass('is-active'))
    expect(screen.getByRole('button', { name: '稿1' })).toHaveClass('is-current')
    expect(screen.getByRole('button', { name: '回到直播' })).toBeInTheDocument()
    await waitFor(() => expect(readAttempt).toHaveBeenCalledWith({
      bookId: '',
      chapter: 0,
      attemptId: 'attempt-000001',
    }))
  })

  it('back-to-live clears attempt selection and scroll target', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
    act(() => {
      phaseCb?.({ runId: 'rL', phase: 'writing', chapter: 21 })
      draftCb?.({
        runId: 'rL',
        chapter: 0,
        attemptId: 'attempt-000001',
        seq: 1,
        agent: 'writer',
        stage: 'writing',
        status: 'committed',
        revision: 'sha256:a',
        issueIds: [],
      })
      draftCb?.({
        runId: 'rL',
        chapter: 0,
        attemptId: 'attempt-000002',
        seq: 2,
        agent: 'writer',
        stage: 'writing',
        status: 'working',
        issueIds: [],
      })
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '流', seq: 3 })
    })

    await waitFor(() => expect(screen.getByRole('button', { name: '稿2' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '稿1' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '稿1' })).toHaveClass('is-current'))

    fireEvent.click(screen.getByRole('tab', { name: '审读' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '回到直播' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '回到直播' }))

    // TBO Ship5 E: back-to-live releases the manual pick on 稿1; the focus digit
    // follows the live viewport (稿2, streaming) instead of staying on 稿1.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '稿1' })).not.toHaveClass('is-current')
      expect(screen.getByRole('button', { name: '稿2' })).toHaveClass('is-current')
    })
    await waitFor(() => expect(screen.getByRole('tab', { name: '正文' })).toHaveClass('is-active'))
  })

  it('run end hides back-to-live and ignores further hints', async () => {
    render(<RunGateStoreProvider><Host runId="rL" live /></RunGateStoreProvider>)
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
