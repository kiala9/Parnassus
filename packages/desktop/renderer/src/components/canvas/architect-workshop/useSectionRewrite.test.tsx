// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAppliedEdit } from '@muses/writing-core'
import type {
  IpcResponse,
  MarkerIssue,
  MarkerResult,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SectionRewriteToolbar } from './SectionRewriteToolbar'
import {
  createSectionRewriteTrace,
  syncSectionRewriteTrace,
  useSectionRewrite,
} from './useSectionRewrite'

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

const storyIssue: MarkerIssue = {
  id: 'story-1',
  dimension: '世界一致性',
  severity: 'warn',
  section: 'storyFrame',
  evidence: 'old world',
  description: 'needs a firmer rule',
  suggestion: 'rewrite world rule',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 9 },
}

const markerResult: MarkerResult = {
  issues: [issue, storyIssue],
  runId: 'run-1',
  generatedAt: '2026-06-15T00:00:00.000Z',
  model: 'gpt-5.5',
  provider: 'opencode-go',
  promptRef: 'prompt',
  markerStatus: 'complete',
}

type HookArgs = Parameters<typeof useSectionRewrite>[0]

const defaultArgs: HookArgs = {
  field: 'roles',
  issues: markerResult.issues,
  bookId: 'book-1',
}

function TestWrapper({ children }: { children: ReactNode }) {
  return <MarkerRevisionProvider>{children}</MarkerRevisionProvider>
}

function renderAdapter(args: HookArgs = defaultArgs) {
  return renderHook(
    (props: HookArgs) => {
      const rewrite = useSectionRewrite(props)
      const marker = useMarkerRevision()
      return { rewrite, marker }
    },
    { initialProps: args, wrapper: TestWrapper },
  )
}

type AdapterHarness = ReturnType<typeof renderAdapter>

function deferred<T>() {
  let resolve: ((value: T) => void) | undefined
  let reject: ((reason?: unknown) => void) | undefined
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return {
    promise,
    resolve: (value: T) => resolve?.(value),
    reject: (reason?: unknown) => reject?.(reason),
  }
}

function makeChange(oldText: string, newText: string, from = 0): SectionRevisionChange {
  return { id: 'change-1', from, to: from + oldText.length, oldText, newText }
}

function makeOperation(oldText: string, newText: string, baselineRevision = 'baseline-1'): DraftAppliedEdit {
  return {
    beforeRevision: 'rev-a',
    afterRevision: 'rev-b',
    operation: {
      opId: 'op-1',
      toolCallId: 'call-1',
      attemptId: 'attempt-1',
      baselineRevision,
      issueIds: ['issue-1'],
      summary: 'revise',
      tool: 'replace_range',
      range: { charStart: 0, charEnd: oldText.length },
      oldText,
      newText,
    },
    range: {
      baselineRevision,
      charStart: 0,
      charEnd: oldText.length,
      lineStart: 1,
      lineEnd: 1,
    },
    stats: { added: newText.length, removed: oldText.length },
  }
}

function loadMarkers(
  harness: AdapterHarness,
  issues: readonly MarkerIssue[] = markerResult.issues,
): void {
  const issueStates: Record<string, 'open'> = {}
  for (const markerIssue of issues) issueStates[markerIssue.id] = 'open'
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: { ...markerResult, issues: [...issues] },
      issueStates,
    })
  })
}

function startSession(
  harness: AdapterHarness,
  markerIssue: MarkerIssue = issue,
  sessionId = 'session-1',
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'START_AI_REVISE',
      issueId: markerIssue.id,
      section: markerIssue.section,
      sessionId,
      baselineRevision: 'baseline-1',
    })
  })
}

function applyOperation(
  harness: AdapterHarness,
  oldText: string,
  newText: string,
  sessionId = 'session-1',
  opIndex = 0,
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'AI_REVISE_OPERATION',
      sessionId,
      opIndex,
      operation: makeOperation(oldText, newText),
      changes: [makeChange(oldText, newText)],
    })
  })
}

function finishSession(
  harness: AdapterHarness,
  status: 'reviewing' | 'no_change' | 'failed' | 'aborted' | 'conflict',
  sessionId = 'session-1',
  reason?: string,
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'AI_REVISE_DONE',
      sessionId,
      status,
      ...(reason !== undefined ? { reason } : {}),
    })
  })
}

function startReviewingSlot(
  harness: AdapterHarness,
  oldText = 'old role text',
  newText = 'new role text',
  sessionId = 'session-1',
): void {
  startSession(harness, issue, sessionId)
  applyOperation(harness, oldText, newText, sessionId)
  finishSession(harness, 'reviewing', sessionId)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubGlobal('muses', {
    pipeline: {
      startBookBibleRevisionStream: vi.fn(async () => ({
        sessionId: 'session-2',
        baselineRevision: 'baseline-2',
        issueId: 'issue-1',
        status: 'running' as const,
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })),
      acceptBookBibleRevision: vi.fn(async () => ({
        ok: true as const,
        content: 'ACCEPTED',
        rebased: false,
        saveSeq: 10,
      })),
      stopBookBibleRevisionStream: vi.fn(async () => undefined),
      readWorkingSidecar: vi.fn(async () => null),
    },
  })
})

describe('useSectionRewrite', () => {
  it('returns no slot when marker context has no streaming revision', () => {
    const harness = renderAdapter()
    loadMarkers(harness)

    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('returns null slot after start without any operation', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)

    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('exposes a reviewing Codex semantic slot without projected changes', () => {
    const codexIssue: MarkerIssue = {
      id: 'codex-1',
      dimension: '角色',
      severity: 'warn',
      section: 'codexEntries',
      evidence: '沈白',
      description: '名称需更鲜明',
      suggestion: '收束命名',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
      semanticSourceHash: 'hash',
    }
    const harness = renderAdapter({
      field: 'codexEntries',
      issues: [codexIssue],
      bookId: 'book-1',
    })
    loadMarkers(harness, [codexIssue])
    startSession(harness, codexIssue)
    finishSession(harness, 'reviewing')

    expect(harness.result.current.rewrite.slot).toMatchObject({
      issueId: 'codex-1',
      section: 'codexEntries',
      phase: 'done',
      terminalStatus: 'complete',
      changes: [],
    })
  })

  it('projects a streaming slot for an issue in this field once changes arrive', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')

    expect(harness.result.current.rewrite.slot).toMatchObject({
      issueId: 'issue-1',
      sessionId: 'session-1',
      streamId: 'session-1',
      section: 'roles',
      phase: 'streaming',
      terminalStatus: null,
      candidate: 'new role text',
      view: 'new',
      anchorResolved: true,
      originalText: 'old role text',
    })
  })

  it('does not expose a streaming slot owned by another field', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness, storyIssue)
    applyOperation(harness, 'old world', 'new world')

    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('retains a complete candidate as a done slot across rerender', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)

    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      terminalStatus: 'complete',
      candidate: 'new role text',
    })

    harness.rerender({ ...defaultArgs })
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      terminalStatus: 'complete',
      candidate: 'new role text',
    })
  })

  it.each([
    { status: 'failed' as const, reason: 'boom' },
    { status: 'aborted' as const, reason: undefined },
  ])('clears the slot on terminal $status and blocks accept', async ({ status, reason }) => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')
    finishSession(harness, status, 'session-1', reason)

    expect(harness.result.current.rewrite.slot).toBeNull()
    if (harness.result.current.marker.state.mode === 'loaded') {
      expect(harness.result.current.marker.state.revisions.roles).toMatchObject({
        status,
        changes: [],
        ...(reason !== undefined ? { reason } : {}),
      })
    }

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })
    expect(window.muses!.pipeline.acceptBookBibleRevision).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('accepts after IPC success, forwards accepted content, then clears the slot', async () => {
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startReviewingSlot(harness)

    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    const acceptDeferred = deferred<{ ok: true; content: string; rebased: boolean; saveSeq: number }>()
    accept.mockReturnValueOnce(acceptDeferred.promise)

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.accept()
    })

    expect(accept).toHaveBeenCalledWith({
      bookId: 'book-1',
      draftIndex: 0,
      sessionId: 'session-1',
    })
    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')

    await act(async () => {
      acceptDeferred.resolve({ ok: true, content: 'ACCEPTED', rebased: false, saveSeq: 10 })
      await operation
    })

    expect(onContentAccepted).toHaveBeenCalledWith('ACCEPTED', 10)
    expect(harness.result.current.rewrite.slot).toBeNull()
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'issue-1': 'accepted' },
    })
  })

  it('skips accept dispatch when onContentAccepted throws', async () => {
    const sentinel = new Error('projection sentinel')
    const onContentAccepted = vi.fn(() => {
      throw sentinel
    })
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startReviewingSlot(harness)

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.accept()
    })
    await act(async () => {
      await operation
    })

    expect(onContentAccepted).toHaveBeenCalledWith('ACCEPTED', 10)
    expect(console.warn).toHaveBeenCalledWith('acceptBookBibleRevision failed:', sentinel)
    expect(harness.result.current.rewrite.slot).toMatchObject({
      sessionId: 'session-1',
      phase: 'done',
    })
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'issue-1': 'open' },
    })

    await act(async () => {
      await harness.result.current.rewrite.restore()
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('keeps the complete slot when accept IPC rejects', async () => {
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startReviewingSlot(harness)
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
      .mockRejectedValueOnce(new Error('accept failed'))

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      candidate: 'new role text',
      error: 'accept failed',
      acceptDisabled: false,
    })
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'issue-1': 'open' },
    })
    expect(console.warn).toHaveBeenCalledWith(
      'acceptBookBibleRevision failed:',
      expect.any(Error),
    )
  })

  it('surfaces typed format_needs_input without accepting and disables Accept', async () => {
    const onContentAccepted = vi.fn()
    const volumeIssue: MarkerIssue = {
      id: 'vol-issue',
      dimension: '长线承载力',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '离开港口。',
      description: 'volume objective needs punch',
      suggestion: 'rewrite objective',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    }
    const harness = renderAdapter({
      field: 'volumeMap',
      issues: [volumeIssue],
      bookId: 'book-1',
      onContentAccepted,
    })
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'MARKERS_LOADED',
        draftIndex: 0,
        revision: 1,
        markerResult: {
          issues: [volumeIssue],
          runId: 'run-vol',
          generatedAt: '2026-06-15T00:00:00.000Z',
          model: 'gpt-5.5',
          provider: 'test',
          promptRef: 'prompt',
          markerStatus: 'complete',
        },
        issueStates: { 'vol-issue': 'open' },
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'vol-issue',
        section: 'volumeMap',
        sessionId: 'session-vol',
        baselineRevision: 'baseline-1',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-vol',
        opIndex: 0,
        operation: makeOperation('离开港口。', '驶离港口。'),
        changes: [{
          id: 'change-1',
          from: 0,
          to: '离开港口。'.length,
          oldText: '离开港口。',
          newText: '驶离港口。',
        }],
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_DONE',
        sessionId: 'session-vol',
        status: 'reviewing',
      })
    })

    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mockResolvedValueOnce({
      ok: false,
      code: 'format_needs_input',
      message: 'BookBible format needs_input',
      formatReport: {
        status: 'needs_input',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'valid',
          document: [],
          canonical: '',
          diagnostics: [],
          sourceMap: { contentHash: 'a', entries: [] },
          operations: [],
          beforeHash: 'a',
          afterHash: 'a',
        },
        volumeMap: {
          section: 'volume_map',
          status: 'needs_input',
          originalSource: 'legacy volume',
          diagnostics: [{ code: 'missing', message: 'legacy volume' }],
          sourceMap: { contentHash: 'b', entries: [] },
          operations: [],
          beforeHash: 'b',
          afterHash: 'b',
        },
      },
    })

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      candidate: '驶离港口。',
      error: '卷纲格式待补全',
      acceptDisabled: true,
    })
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'vol-issue': 'open' },
    })

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })
    expect(window.muses!.pipeline.acceptBookBibleRevision).toHaveBeenCalledTimes(1)
  })

  it('invokes onAcceptFormatFailure once with the complete report', async () => {
    const onAcceptFormatFailure = vi.fn()
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({
      ...defaultArgs,
      onContentAccepted,
      onAcceptFormatFailure,
    })
    loadMarkers(harness)
    startReviewingSlot(harness)

    const formatReport = {
      status: 'needs_input' as const,
      pendingHooks: {
        section: 'pending_hooks' as const,
        status: 'valid' as const,
        document: [],
        canonical: '',
        diagnostics: [],
        sourceMap: { contentHash: 'a', entries: [] },
        operations: [],
        beforeHash: 'a',
        afterHash: 'a',
      },
      volumeMap: {
        section: 'volume_map' as const,
        status: 'needs_input' as const,
        originalSource: 'legacy volume',
        diagnostics: [{ code: 'missing', message: 'legacy volume' }],
        sourceMap: { contentHash: 'b', entries: [] },
        operations: [],
        beforeHash: 'b',
        afterHash: 'b',
      },
    }
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mockResolvedValueOnce({
      ok: false,
      code: 'format_needs_input',
      message: 'BookBible format needs_input',
      formatReport,
    })

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(onAcceptFormatFailure).toHaveBeenCalledTimes(1)
    expect(onAcceptFormatFailure).toHaveBeenCalledWith(formatReport)
  })

  it('does not invoke onAcceptFormatFailure on unexpected rejection', async () => {
    const onAcceptFormatFailure = vi.fn()
    const harness = renderAdapter({
      ...defaultArgs,
      onAcceptFormatFailure,
    })
    loadMarkers(harness)
    startReviewingSlot(harness)
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
      .mockRejectedValueOnce(new Error('disk full'))

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onAcceptFormatFailure).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      error: 'disk full',
      acceptDisabled: false,
    })
  })

  it('does not invoke onAcceptFormatFailure for a stale session response', async () => {
    const onAcceptFormatFailure = vi.fn()
    const acceptDeferred = deferred<{
      ok: false
      code: 'format_needs_input'
      message: string
      formatReport: never
    }>()
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    accept.mockReturnValueOnce(acceptDeferred.promise as never)
    const harness = renderAdapter({
      ...defaultArgs,
      onAcceptFormatFailure,
    })
    loadMarkers(harness)
    startReviewingSlot(harness)

    let pending: Promise<void> | undefined
    act(() => {
      pending = harness.result.current.rewrite.accept()
    })
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_REJECT',
        issueId: 'issue-1',
        sessionId: 'session-1',
      })
    })
    await act(async () => {
      acceptDeferred.resolve({
        ok: false,
        code: 'format_needs_input',
        message: 'BookBible format needs_input',
        formatReport: {
          status: 'needs_input',
          pendingHooks: {
            section: 'pending_hooks',
            status: 'valid',
            document: [],
            canonical: '',
            diagnostics: [],
            sourceMap: { contentHash: 'a', entries: [] },
            operations: [],
            beforeHash: 'a',
            afterHash: 'a',
          },
          volumeMap: {
            section: 'volume_map',
            status: 'needs_input',
            originalSource: 'legacy',
            diagnostics: [],
            sourceMap: { contentHash: 'b', entries: [] },
            operations: [],
            beforeHash: 'b',
            afterHash: 'b',
          },
        } as never,
      })
      await pending
    })

    expect(onAcceptFormatFailure).not.toHaveBeenCalled()
  })

  it('surfaces typed format_invalid with 格式无效 copy and keeps issue open', async () => {
    const onContentAccepted = vi.fn()
    const volumeIssue: MarkerIssue = {
      id: 'vol-issue-invalid',
      dimension: '长线承载力',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '离开港口。',
      description: 'volume objective needs punch',
      suggestion: 'rewrite objective',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
    }
    const harness = renderAdapter({
      field: 'volumeMap',
      issues: [volumeIssue],
      bookId: 'book-1',
      onContentAccepted,
    })
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'MARKERS_LOADED',
        draftIndex: 0,
        revision: 1,
        markerResult: {
          issues: [volumeIssue],
          runId: 'run-vol-invalid',
          generatedAt: '2026-06-15T00:00:00.000Z',
          model: 'gpt-5.5',
          provider: 'test',
          promptRef: 'prompt',
          markerStatus: 'complete',
        },
        issueStates: { 'vol-issue-invalid': 'open' },
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'vol-issue-invalid',
        section: 'volumeMap',
        sessionId: 'session-vol-invalid',
        baselineRevision: 'baseline-1',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-vol-invalid',
        opIndex: 0,
        operation: makeOperation('离开港口。', '驶离港口。'),
        changes: [{
          id: 'change-1',
          from: 0,
          to: '离开港口。'.length,
          oldText: '离开港口。',
          newText: '驶离港口。',
        }],
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_DONE',
        sessionId: 'session-vol-invalid',
        status: 'reviewing',
      })
    })

    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mockResolvedValueOnce({
      ok: false,
      code: 'format_invalid',
      message: 'BookBible format invalid',
      formatReport: {
        status: 'invalid',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'valid',
          document: [],
          canonical: '',
          diagnostics: [],
          sourceMap: { contentHash: 'a', entries: [] },
          operations: [],
          beforeHash: 'a',
          afterHash: 'a',
        },
        volumeMap: {
          section: 'volume_map',
          status: 'invalid',
          originalSource: 'conflicting volume',
          diagnostics: [{ code: 'conflict', message: 'duplicate objective' }],
          sourceMap: { contentHash: 'b', entries: [] },
          operations: [],
          beforeHash: 'b',
          afterHash: 'b',
        },
      },
    })

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      candidate: '驶离港口。',
      error: '卷纲格式无效',
      acceptDisabled: true,
    })
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'vol-issue-invalid': 'open' },
    })
  })

  it('serializes accept against competing accept, restore, retry, and stop actions', async () => {
    const acceptDeferred = deferred<{ ok: true; content: string; rebased: boolean; saveSeq: number }>()
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    accept.mockReturnValue(acceptDeferred.promise)
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startReviewingSlot(harness)
    const lifecycle = harness.result.current.rewrite

    let owner: Promise<void> | undefined
    let duplicate: Promise<void> | undefined
    let restore: Promise<void> | undefined
    let retry: Promise<void> | undefined
    act(() => {
      owner = lifecycle.accept()
    })
    await waitFor(() => {
      expect(accept).toHaveBeenCalledTimes(1)
    })
    act(() => {
      duplicate = lifecycle.accept()
      restore = lifecycle.restore()
      retry = lifecycle.retry('competing prompt')
      lifecycle.stop()
    })

    const whilePending = {
      acceptCalls: accept.mock.calls.length,
      stopCalls: vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream).mock.calls.length,
      startCalls: vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream).mock.calls.length,
      phase: harness.result.current.rewrite.slot?.phase,
    }
    acceptDeferred.resolve({ ok: true, content: 'ACCEPTED', rebased: false, saveSeq: 10 })
    await act(async () => {
      await Promise.all([owner, duplicate, restore, retry])
    })

    expect(whilePending).toEqual({
      acceptCalls: 1,
      stopCalls: 0,
      startCalls: 0,
      phase: 'done',
    })
    expect(onContentAccepted).toHaveBeenCalledTimes(1)
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('does not let a stale accept project or clear an externally replaced session', async () => {
    const acceptDeferred = deferred<{ ok: true; content: string; rebased: boolean; saveSeq: number }>()
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    accept.mockReturnValueOnce(acceptDeferred.promise)
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startReviewingSlot(harness, 'old role text', 'stale candidate')

    let owner: Promise<void> | undefined
    act(() => {
      owner = harness.result.current.rewrite.accept()
    })
    await waitFor(() => {
      expect(accept).toHaveBeenCalledTimes(1)
    })
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_RETRY',
        issueId: 'issue-1',
        sessionId: 'session-1',
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        sessionId: 'session-replacement',
        baselineRevision: 'baseline-1',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-replacement',
        opIndex: 0,
        operation: makeOperation('old role text', 'replacement text'),
        changes: [makeChange('old role text', 'replacement text')],
      })
    })
    expect(harness.result.current.rewrite.slot?.sessionId).toBe('session-replacement')

    acceptDeferred.resolve({ ok: true, content: 'ACCEPTED', rebased: false, saveSeq: 10 })
    await act(async () => {
      await owner
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      sessionId: 'session-replacement',
      phase: 'streaming',
    })
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'issue-1': 'open' },
    })
  })

  it('releases lifecycle ownership after accept failure for explicit recovery', async () => {
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
      .mockRejectedValueOnce(new Error('accept failed'))
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')

    await act(async () => {
      await harness.result.current.rewrite.restore()
    })
    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      sessionId: 'session-1',
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('restores with a best-effort backend stop and clears the slot', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')

    await act(async () => {
      await harness.result.current.rewrite.restore()
    })

    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      sessionId: 'session-1',
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('keeps restore ownership until its best-effort stop settles', async () => {
    const stopDeferred = deferred<void>()
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    stop.mockReturnValue(stopDeferred.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')
    const lifecycle = harness.result.current.rewrite

    let owner: Promise<void> | undefined
    let duplicate: Promise<void> | undefined
    act(() => {
      owner = lifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenCalledTimes(1)
    })
    // Slot remains until stop settles; duplicate restore is busy-gated.
    expect(harness.result.current.rewrite.slot).not.toBeNull()
    act(() => {
      duplicate = lifecycle.restore()
      // stop() is intentionally not busy-gated and may fire a second IPC.
      lifecycle.stop()
    })

    const restoreBusyCalls = stop.mock.calls.length
    stopDeferred.resolve(undefined)
    await act(async () => {
      await Promise.all([owner!, duplicate!])
    })

    expect(restoreBusyCalls).toBeGreaterThanOrEqual(1)
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('lets the current session supersede a prior generation with a hung stop', async () => {
    const oldStop = deferred<void>()
    const currentStop = deferred<void>()
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    stop
      .mockReturnValueOnce(oldStop.promise)
      .mockReturnValueOnce(currentStop.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')
    const oldLifecycle = harness.result.current.rewrite

    let oldRestore: Promise<void> | undefined
    act(() => {
      oldRestore = oldLifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenNthCalledWith(1, {
        bookId: 'book-1',
        sessionId: 'session-1',
      })
    })

    // Clear reducer ownership for the hung generation without settling its stop.
    // sessionId-scoped busyRef must still allow the next session to restore.
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_REJECT',
        issueId: 'issue-1',
        sessionId: 'session-1',
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        sessionId: 'session-2',
        baselineRevision: 'baseline-1',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-2',
        opIndex: 0,
        operation: makeOperation('old role text', 'session two text'),
        changes: [makeChange('old role text', 'session two text')],
      })
    })
    expect(harness.result.current.rewrite.slot?.sessionId).toBe('session-2')

    const currentLifecycle = harness.result.current.rewrite
    let currentRestore: Promise<void> | undefined
    let staleRestore: Promise<void> | undefined
    act(() => {
      currentRestore = currentLifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenNthCalledWith(2, {
        bookId: 'book-1',
        sessionId: 'session-2',
      })
    })
    act(() => {
      staleRestore = oldLifecycle.restore()
    })

    const beforeOldStopSettles = {
      stopCalls: stop.mock.calls.map(([input]) => input.sessionId),
      slot: harness.result.current.rewrite.slot,
    }
    currentStop.resolve(undefined)
    await act(async () => {
      await Promise.all([currentRestore!, staleRestore!])
    })

    expect(beforeOldStopSettles.stopCalls.slice(0, 2)).toEqual(['session-1', 'session-2'])
    expect(beforeOldStopSettles.slot?.sessionId).toBe('session-2')
    expect(harness.result.current.rewrite.slot).toBeNull()

    oldStop.resolve(undefined)
    await act(async () => {
      await oldRestore!
    })
  })

  it('maps stop to restore semantics while streaming', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness)
    applyOperation(harness, 'old role text', 'new role text')

    act(() => {
      harness.result.current.rewrite.stop()
    })

    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      sessionId: 'session-1',
    })
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'streaming',
      sessionId: 'session-1',
    })
  })

  it('retries a reviewing session by clearing first and starting a new session with the prompt', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)

    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    const startDeferred = deferred<IpcResponse['pipeline:start-bookbible-revision-stream']>()
    start.mockReturnValueOnce(startDeferred.promise)

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.retry('p')
    })

    await waitFor(() => {
      expect(start).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 0,
        baseRevision: 1,
        section: 'roles',
        issueId: 'issue-1',
        prompt: 'p',
      })
    })

    await act(async () => {
      startDeferred.resolve({
        sessionId: 'session-2-retry',
        baselineRevision: 'baseline-2',
        issueId: issue.id,
        status: 'running',
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })
      await operation
    })

    expect(harness.result.current.rewrite.slot).toBeNull()
    if (harness.result.current.marker.state.mode === 'loaded') {
      expect(harness.result.current.marker.state.revisions.roles).toMatchObject({
        sessionId: 'session-2-retry',
        status: 'running',
        changes: [],
      })
    }
  })

  it('keeps a failed retry slot when starting the replacement session rejects', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)
    vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
      .mockRejectedValueOnce(new Error('replacement start failed'))

    await act(async () => {
      await harness.result.current.rewrite.retry('try again')
    })

    expect(harness.result.current.marker.state).toMatchObject({
      revisions: {
        roles: {
          issueId: issue.id,
          sessionId: 'session-1',
          status: 'failed',
          reason: 'replacement start failed',
        },
      },
    })
  })

  it('surfaces a failed retry state when stopping the previous session rejects', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)
    vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
      .mockRejectedValueOnce(new Error('stop failed'))

    await act(async () => {
      await harness.result.current.rewrite.retry('try again')
    })

    expect(window.muses!.pipeline.startBookBibleRevisionStream).not.toHaveBeenCalled()
    expect(harness.result.current.marker.state).toMatchObject({
      revisions: {
        roles: {
          issueId: issue.id,
          sessionId: 'session-1',
          status: 'failed',
          reason: 'stop failed',
        },
      },
    })
  })

  it('keeps retry ownership while start is pending and blocks stale lifecycle closures', async () => {
    const startDeferred = deferred<IpcResponse['pipeline:start-bookbible-revision-stream']>()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    start.mockReturnValue(startDeferred.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)
    const lifecycle = harness.result.current.rewrite

    let owner: Promise<void> | undefined
    let duplicate: Promise<void> | undefined
    let accept: Promise<void> | undefined
    let restore: Promise<void> | undefined
    act(() => {
      owner = lifecycle.retry('first prompt')
    })
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1)
    })
    act(() => {
      duplicate = lifecycle.retry('second prompt')
      accept = lifecycle.accept()
      restore = lifecycle.restore()
      lifecycle.stop()
    })

    const whilePending = {
      startCalls: start.mock.calls.length,
      acceptCalls: vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mock.calls.length,
      stopCalls: vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream).mock.calls.length,
    }
    startDeferred.resolve({
      sessionId: 'session-2',
      baselineRevision: 'baseline-2',
      issueId: issue.id,
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    await act(async () => {
      await Promise.all([owner, duplicate, accept, restore])
    })

    expect(whilePending).toEqual({
      startCalls: 1,
      acceptCalls: 0,
      stopCalls: 1,
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('stops a stale retry result after markers identity supersedes its ownership', async () => {
    const startDeferred = deferred<IpcResponse['pipeline:start-bookbible-revision-stream']>()
    const orphanStop = deferred<void>()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    start.mockReturnValueOnce(startDeferred.promise)
    stop
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(orphanStop.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)

    let owner: Promise<void> | undefined
    act(() => {
      owner = harness.result.current.rewrite.retry('first prompt')
    })
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1)
    })

    act(() => {
      harness.result.current.marker.dispatch({
        type: 'MARKERS_LOADED',
        draftIndex: 0,
        revision: 1,
        markerResult: { ...markerResult, issues: [storyIssue] },
        issueStates: { 'story-1': 'open' },
      })
    })

    startDeferred.resolve({
      sessionId: 'session-orphan',
      baselineRevision: 'baseline-2',
      issueId: issue.id,
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    await waitFor(() => {
      expect(stop).toHaveBeenCalledWith({
        bookId: 'book-1',
        sessionId: 'session-orphan',
      })
    })
    orphanStop.resolve(undefined)
    await act(async () => {
      await owner
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('toggles only the local view and resets it for a new session id', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)
    const before = harness.result.current.marker.state

    act(() => {
      harness.result.current.rewrite.toggleView()
    })
    expect(harness.result.current.rewrite.slot?.view).toBe('old')
    expect(harness.result.current.marker.state).toBe(before)

    act(() => {
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_RETRY',
        issueId: 'issue-1',
        sessionId: 'session-1',
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        sessionId: 'session-2',
        baselineRevision: 'baseline-1',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: 'session-2',
        opIndex: 0,
        operation: makeOperation('old role text', 'session two text'),
        changes: [makeChange('old role text', 'session two text')],
      })
    })

    await waitFor(() => {
      expect(harness.result.current.rewrite.slot).toMatchObject({
        sessionId: 'session-2',
        view: 'new',
      })
    })
  })

  it('projects changes from the session even when the issue anchor is unresolved', () => {
    const unresolvedIssue: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const harness = renderAdapter({
      field: 'storyFrame',
      issues: [unresolvedIssue],
      bookId: 'book-1',
    })
    loadMarkers(harness, [unresolvedIssue])
    startSession(harness, unresolvedIssue)
    applyOperation(harness, 'old world', 'new world', 'session-1')

    expect(harness.result.current.rewrite.slot).toMatchObject({
      issueId: 'story-1',
      anchorResolved: true,
      originalText: 'old world',
      candidate: 'new world',
    })
  })
})

describe('section rewrite traces', () => {
  it('grows targets without EditOpCard and settles complete or reduced-motion traces', () => {
    const initial = createSectionRewriteTrace({
      streamId: 'stream-1',
      candidateLength: 3,
      complete: false,
      reducedMotion: false,
      view: 'new',
    })
    expect(initial).toEqual({
      opId: 'workshop:stream-1',
      phase: 'covering',
      view: 'new',
      kind: 'replace',
      revealedChars: 0,
      targetChars: 3,
    })

    const progressed = { ...initial, phase: 'revealing' as const, revealedChars: 2 }
    const grown = syncSectionRewriteTrace(progressed, {
      candidateLength: 8,
      complete: false,
      reducedMotion: false,
      view: 'old',
    })
    expect(grown).toMatchObject({
      phase: 'revealing',
      view: 'old',
      revealedChars: 2,
      targetChars: 8,
    })

    expect(syncSectionRewriteTrace(grown, {
      candidateLength: 8,
      complete: true,
      reducedMotion: false,
      view: 'old',
    })).toMatchObject({
      phase: 'settled',
      revealedChars: 8,
      targetChars: 8,
    })

    expect(syncSectionRewriteTrace(initial, {
      candidateLength: 5,
      complete: false,
      reducedMotion: true,
      view: 'new',
    })).toMatchObject({
      phase: 'settled',
      revealedChars: 5,
      targetChars: 5,
    })
  })

  it('re-seeds progress, phase, and view for a new stream id on the same issue', () => {
    const next = createSectionRewriteTrace({
      streamId: 'stream-2',
      candidateLength: 12,
      complete: false,
      reducedMotion: false,
      view: 'new',
    })

    expect(next).toMatchObject({
      opId: 'workshop:stream-2',
      phase: 'covering',
      view: 'new',
      revealedChars: 0,
      targetChars: 12,
    })
  })
})

describe('SectionRewriteToolbar', () => {
  const props = {
    phase: 'streaming' as const,
    charCount: 12,
    view: 'new' as const,
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }

  it('renders the streaming status and stop action with shared classes', () => {
    render(<SectionRewriteToolbar {...props} />)

    expect(screen.getByRole('toolbar', { name: 'AI 润色' })).toHaveClass('rx-toolbar')
    expect(screen.getByText('显影中 · 12 字')).toHaveClass('stat')
    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))
    expect(props.onStop).toHaveBeenCalledTimes(1)
  })

  it('renders retry and close for an error', () => {
    render(<SectionRewriteToolbar {...props} phase="error" error="boom" />)

    expect(screen.getByText('生成失败：boom')).toHaveClass('rx-error')
    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    expect(props.onRestore).toHaveBeenCalledTimes(1)
  })

  it('renders view, accept, retry, and restore actions when done', () => {
    render(<SectionRewriteToolbar {...props} phase="done" />)

    const viewButton = screen.getByRole('button', { name: '看原文' })
    expect(viewButton).toHaveClass('rx-btn')
    expect(viewButton).toHaveClass('rx-btn-view')
    fireEvent.click(viewButton)
    fireEvent.click(screen.getByRole('button', { name: '接受修改' }))
    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    fireEvent.click(screen.getByRole('button', { name: '放弃并还原' }))
    expect(props.onToggleView).toHaveBeenCalledTimes(1)
    expect(props.onAccept).toHaveBeenCalledTimes(1)
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    expect(props.onRestore).toHaveBeenCalledTimes(1)
  })

  it('shows accept-format alert and disables Accept when acceptDisabled', () => {
    render(
      <SectionRewriteToolbar
        {...props}
        phase="done"
        error="卷纲格式待补全"
        acceptDisabled
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('卷纲格式待补全')
    expect(screen.getByRole('button', { name: '接受修改' })).toBeDisabled()
  })

  it('shows invalid-format alert and disables Accept', () => {
    render(
      <SectionRewriteToolbar
        {...props}
        phase="done"
        error="卷纲格式无效"
        acceptDisabled
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('卷纲格式无效')
    expect(screen.getByRole('button', { name: '接受修改' })).toBeDisabled()
  })

  it('surfaces a declined session with its reason instead of hiding the slot', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness, issue, 'session-1')
    finishSession(harness, 'no_change', 'session-1', '原文已足够，无需改动')

    const slot = harness.result.current.rewrite.slot
    expect(slot).not.toBeNull()
    expect(slot?.declined?.reason).toBe('原文已足够，无需改动')
    // Nothing was written, so accepting must be impossible.
    expect(slot?.acceptDisabled).toBe(true)
    expect(slot?.changes).toEqual([])
  })

  it('keeps a declined slot out of the acceptable/reviewing shape', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startSession(harness, issue, 'session-1')
    finishSession(harness, 'no_change', 'session-1', '无需修改')

    expect(harness.result.current.rewrite.slot?.terminalStatus).not.toBe('complete')
  })

  it('leaves a reviewing session untouched', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startReviewingSlot(harness)

    const slot = harness.result.current.rewrite.slot
    expect(slot?.declined).toBeUndefined()
    expect(slot?.acceptDisabled).toBeFalsy()
  })

})
