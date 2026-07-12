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
import type {
  MarkerIssue,
  MarkerResult,
  WorkingSidecar,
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
  sectionText: 'old role text more',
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

function startStream(
  harness: AdapterHarness,
  markerIssue: MarkerIssue = issue,
  streamId = 'stream-1',
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'START_AI_REVISE',
      issueId: markerIssue.id,
      section: markerIssue.section,
      streamId,
    })
  })
}

function finishStream(
  harness: AdapterHarness,
  status: 'complete' | 'error' | 'aborted',
  streamId = 'stream-1',
  error?: string,
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'AI_REVISE_DONE',
      streamId,
      status,
      ...(error !== undefined ? { error } : {}),
    })
  })
}

function appendCandidate(
  harness: AdapterHarness,
  candidate: string,
  streamId = 'stream-1',
): void {
  act(() => {
    harness.result.current.marker.dispatch({
      type: 'AI_REVISE_DELTA',
      streamId,
      delta: candidate,
    })
  })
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
      startBookBibleRevisionStream: vi.fn(async () => ({ streamId: 'stream-2' })),
      acceptBookBibleRevision: vi.fn(async () => undefined),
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

  it('projects a streaming slot for an issue in this field with a resolved anchor', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)

    expect(harness.result.current.rewrite.slot).toMatchObject({
      issueId: 'issue-1',
      streamId: 'stream-1',
      section: 'roles',
      phase: 'streaming',
      terminalStatus: null,
      candidate: '',
      view: 'new',
      anchorResolved: true,
      originalText: 'old role text',
    })
  })

  it('does not expose a streaming slot owned by another field', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness, storyIssue)

    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('retains a complete candidate as a done slot across rerender', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    appendCandidate(harness, 'new role text')
    finishStream(harness, 'complete')

    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      terminalStatus: 'complete',
      candidate: 'new role text',
    })

    harness.rerender({ ...defaultArgs, sectionText: 'old role text more!' })
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      terminalStatus: 'complete',
      candidate: 'new role text',
    })
  })

  it.each([
    { status: 'error' as const, backendError: 'boom', expected: 'boom' },
    { status: 'aborted' as const, backendError: undefined, expected: '改写已取消' },
  ])('maps terminal $status to an error slot without an accept path', async ({
    status,
    backendError,
    expected,
  }) => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    finishStream(harness, status, 'stream-1', backendError)

    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'error',
      terminalStatus: status,
      error: expected,
    })

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })
    expect(window.muses!.pipeline.acceptBookBibleRevision).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot?.phase).toBe('error')
  })

  it('accepts after IPC success, projects the resolved merge, then clears the slot', async () => {
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startStream(harness)
    appendCandidate(harness, 'new role text')
    finishStream(harness, 'complete')

    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    let resolveAccept: (() => void) | undefined
    accept.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveAccept = resolve
    }))

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.accept()
    })

    expect(accept).toHaveBeenCalledTimes(1)
    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')

    await act(async () => {
      resolveAccept?.()
      await operation
    })

    expect(onContentAccepted).toHaveBeenCalledWith('new role text more')
    expect(harness.result.current.rewrite.slot).toBeNull()
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'issue-1': 'accepted' },
    })
  })

  it('dispatches accept only after resolved projection returns successfully', async () => {
    const sentinel = new Error('projection sentinel')
    const onContentAccepted = vi.fn(() => {
      throw sentinel
    })
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startStream(harness)
    appendCandidate(harness, 'new role text')
    finishStream(harness, 'complete')

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.accept()
    })
    await expect(operation).rejects.toBe(sentinel)

    expect(onContentAccepted).toHaveBeenCalledWith('new role text more')
    expect(harness.result.current.rewrite.slot).toMatchObject({
      streamId: 'stream-1',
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
    startStream(harness)
    appendCandidate(harness, 'new role text')
    finishStream(harness, 'complete')
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
      .mockRejectedValueOnce(new Error('accept failed'))

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      phase: 'done',
      candidate: 'new role text',
    })
    expect(console.warn).toHaveBeenCalledWith(
      'acceptBookBibleRevision failed:',
      'accept failed',
    )
  })

  it('serializes accept against competing accept, restore, retry, and stop actions', async () => {
    const acceptDeferred = deferred<void>()
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    accept.mockReturnValue(acceptDeferred.promise)
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startStream(harness)
    appendCandidate(harness, 'new role text')
    finishStream(harness, 'complete')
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
    acceptDeferred.resolve(undefined)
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

  it('does not let a stale accept project or clear an externally replaced stream', async () => {
    const acceptDeferred = deferred<void>()
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    accept.mockReturnValueOnce(acceptDeferred.promise)
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({ ...defaultArgs, onContentAccepted })
    loadMarkers(harness)
    startStream(harness)
    appendCandidate(harness, 'stale candidate')
    finishStream(harness, 'complete')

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
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        streamId: 'stream-replacement',
      })
    })
    expect(harness.result.current.rewrite.slot?.streamId).toBe('stream-replacement')

    acceptDeferred.resolve(undefined)
    await act(async () => {
      await owner
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot).toMatchObject({
      streamId: 'stream-replacement',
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
    startStream(harness)
    finishStream(harness, 'complete')

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')

    await act(async () => {
      await harness.result.current.rewrite.restore()
    })
    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledTimes(1)
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('reloads and projects the sidecar before accepting an unresolved anchor', async () => {
    const unresolvedIssue: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const onContentAccepted = vi.fn()
    const args: HookArgs = {
      field: 'storyFrame',
      issues: [unresolvedIssue],
      bookId: 'book-1',
      sectionText: 'old world',
      onContentAccepted,
    }
    const harness = renderAdapter(args)
    loadMarkers(harness, [unresolvedIssue])
    startStream(harness, unresolvedIssue)
    appendCandidate(harness, 'candidate')
    finishStream(harness, 'complete')

    const sidecar: WorkingSidecar = {
      baseRevision: 1,
      content: {
        storyFrame: 'persisted world',
        volumeMap: '',
        roles: '',
        bookRules: '',
        pendingHooks: '',
      },
      dirtyFields: ['storyFrame'],
      updatedAt: '2026-07-12T00:00:00.000Z',
      clientSessionId: 'session-1',
      saveSeq: 1,
    }
    const readSidecar = vi.mocked(window.muses!.pipeline.readWorkingSidecar)
    readSidecar.mockResolvedValueOnce(sidecar)

    const acceptDeferred = deferred<void>()
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
      .mockReturnValueOnce(acceptDeferred.promise)

    let operation: Promise<void> | undefined
    act(() => {
      operation = harness.result.current.rewrite.accept()
    })

    expect(readSidecar).not.toHaveBeenCalled()
    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')

    acceptDeferred.resolve(undefined)
    await act(async () => {
      await operation
    })

    expect(readSidecar).toHaveBeenCalledWith('book-1', 0)
    expect(onContentAccepted).toHaveBeenCalledWith('persisted world')
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('keeps the unresolved slot when the accepted sidecar field is not a string', async () => {
    const unresolvedIssue: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const onContentAccepted = vi.fn()
    const harness = renderAdapter({
      field: 'storyFrame',
      issues: [unresolvedIssue],
      bookId: 'book-1',
      sectionText: 'old world',
      onContentAccepted,
    })
    loadMarkers(harness, [unresolvedIssue])
    startStream(harness, unresolvedIssue)
    finishStream(harness, 'complete')

    vi.mocked(window.muses!.pipeline.readWorkingSidecar).mockResolvedValueOnce({
      content: { storyFrame: 42 },
    } as unknown as WorkingSidecar)

    await act(async () => {
      await harness.result.current.rewrite.accept()
    })

    expect(onContentAccepted).not.toHaveBeenCalled()
    expect(harness.result.current.rewrite.slot?.phase).toBe('done')
    expect(harness.result.current.marker.state).toMatchObject({
      issueStates: { 'story-1': 'open' },
    })
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('sidecar'))
  })

  it('restores with a best-effort backend stop and clears the slot', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)

    await act(async () => {
      await harness.result.current.rewrite.restore()
    })

    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      streamId: 'stream-1',
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('keeps restore ownership until its best-effort stop settles', async () => {
    const stopDeferred = deferred<void>()
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    stop.mockReturnValue(stopDeferred.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    const lifecycle = harness.result.current.rewrite

    let owner: Promise<void> | undefined
    let duplicate: Promise<void> | undefined
    act(() => {
      owner = lifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenCalledTimes(1)
    })
    act(() => {
      duplicate = lifecycle.restore()
      lifecycle.stop()
    })

    const stopCallsWhilePending = stop.mock.calls.length
    stopDeferred.resolve(undefined)
    await act(async () => {
      await Promise.all([owner, duplicate])
    })

    expect(stopCallsWhilePending).toBe(1)
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it('lets the current stream supersede a prior generation with a hung stop', async () => {
    const oldStop = deferred<void>()
    const currentStop = deferred<void>()
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    stop
      .mockReturnValueOnce(oldStop.promise)
      .mockReturnValueOnce(currentStop.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    const oldLifecycle = harness.result.current.rewrite

    let oldRestore: Promise<void> | undefined
    act(() => {
      oldRestore = oldLifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenNthCalledWith(1, {
        bookId: 'book-1',
        streamId: 'stream-1',
      })
    })
    expect(harness.result.current.rewrite.slot).toBeNull()

    act(() => {
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        streamId: 'stream-2',
      })
    })
    expect(harness.result.current.rewrite.slot?.streamId).toBe('stream-2')

    const currentLifecycle = harness.result.current.rewrite
    let currentRestore: Promise<void> | undefined
    let staleRestore: Promise<void> | undefined
    act(() => {
      currentRestore = currentLifecycle.restore()
    })
    await waitFor(() => {
      expect(stop).toHaveBeenNthCalledWith(2, {
        bookId: 'book-1',
        streamId: 'stream-2',
      })
    })
    act(() => {
      staleRestore = oldLifecycle.restore()
    })

    const beforeOldStopSettles = {
      stopCalls: stop.mock.calls.map(([input]) => input.streamId),
      slot: harness.result.current.rewrite.slot,
    }
    currentStop.resolve(undefined)
    await act(async () => {
      await Promise.all([currentRestore, staleRestore])
    })

    expect(beforeOldStopSettles.stopCalls).toEqual(['stream-1', 'stream-2'])
    expect(beforeOldStopSettles.slot).toBeNull()

    oldStop.resolve(undefined)
    await act(async () => {
      await oldRestore
    })
  })

  it('maps stop to restore semantics while streaming', () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)

    act(() => {
      harness.result.current.rewrite.stop()
    })

    expect(window.muses!.pipeline.stopBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      streamId: 'stream-1',
    })
    expect(harness.result.current.rewrite.slot).toBeNull()
  })

  it.each(['error', 'aborted'] as const)(
    'retries terminal %s by clearing first and starting a new stream with the prompt',
    async (status) => {
      const harness = renderAdapter()
      loadMarkers(harness)
      startStream(harness)
      finishStream(harness, status)

      const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
      let resolveStart: ((value: { streamId: string }) => void) | undefined
      start.mockReturnValueOnce(new Promise<{ streamId: string }>((resolve) => {
        resolveStart = resolve
      }))

      let operation: Promise<void> | undefined
      act(() => {
        operation = harness.result.current.rewrite.retry('p')
      })

      expect(harness.result.current.rewrite.slot).toBeNull()
      expect(start).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 0,
        baseRevision: 1,
        section: 'roles',
        issueId: 'issue-1',
        prompt: 'p',
      })

      await act(async () => {
        resolveStart?.({ streamId: `stream-2-${status}` })
        await operation
      })

      expect(harness.result.current.rewrite.slot).toMatchObject({
        streamId: `stream-2-${status}`,
        phase: 'streaming',
      })
    },
  )

  it('keeps retry ownership while start is pending and blocks stale lifecycle closures', async () => {
    const startDeferred = deferred<{ streamId: string }>()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    start.mockReturnValue(startDeferred.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    finishStream(harness, 'complete')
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
    startDeferred.resolve({ streamId: 'stream-2' })
    await act(async () => {
      await Promise.all([owner, duplicate, accept, restore])
    })

    expect(whilePending).toEqual({
      startCalls: 1,
      acceptCalls: 0,
      stopCalls: 0,
    })
    expect(harness.result.current.rewrite.slot).toMatchObject({
      streamId: 'stream-2',
      phase: 'streaming',
    })
  })

  it('stops a stale retry result after the current generation supersedes its token', async () => {
    const startDeferred = deferred<{ streamId: string }>()
    const acceptDeferred = deferred<void>()
    const orphanStop = deferred<void>()
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    const accept = vi.mocked(window.muses!.pipeline.acceptBookBibleRevision)
    const stop = vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream)
    start.mockReturnValueOnce(startDeferred.promise)
    accept.mockReturnValueOnce(acceptDeferred.promise)
    stop.mockReturnValueOnce(orphanStop.promise)
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    finishStream(harness, 'complete')

    let owner: Promise<void> | undefined
    act(() => {
      owner = harness.result.current.rewrite.retry('first prompt')
    })
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1)
    })
    act(() => {
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        streamId: 'stream-external',
      })
      harness.result.current.marker.dispatch({
        type: 'AI_REVISE_DONE',
        streamId: 'stream-external',
        status: 'complete',
      })
    })
    expect(harness.result.current.rewrite.slot?.streamId).toBe('stream-external')

    let currentAccept: Promise<void> | undefined
    act(() => {
      currentAccept = harness.result.current.rewrite.accept()
    })
    await waitFor(() => {
      expect(accept).toHaveBeenCalledTimes(1)
    })
    const acceptCallsBeforeRetryReturns = accept.mock.calls.length

    let ownerSettled = false
    void owner?.then(() => {
      ownerSettled = true
    })
    startDeferred.resolve({ streamId: 'stream-orphan' })
    await waitFor(() => {
      expect(stop).toHaveBeenCalledWith({
        bookId: 'book-1',
        streamId: 'stream-orphan',
      })
    })
    await act(async () => {
      await owner
    })

    let competingRestore: Promise<void> | undefined
    act(() => {
      competingRestore = harness.result.current.rewrite.restore()
    })
    await act(async () => {
      await competingRestore
    })

    const beforeCleanupSettles = {
      acceptCalls: acceptCallsBeforeRetryReturns,
      ownerSettled,
      slot: harness.result.current.rewrite.slot,
      stopArgs: vi.mocked(window.muses!.pipeline.stopBookBibleRevisionStream).mock.calls,
    }
    orphanStop.resolve(undefined)
    acceptDeferred.resolve(undefined)
    await act(async () => {
      await Promise.all([owner, currentAccept])
    })

    expect(beforeCleanupSettles.acceptCalls).toBe(1)
    expect(beforeCleanupSettles.ownerSettled).toBe(true)
    expect(beforeCleanupSettles.slot).toMatchObject({
      streamId: 'stream-external',
      phase: 'done',
    })
    expect(beforeCleanupSettles.stopArgs).toEqual([[{
      bookId: 'book-1',
      streamId: 'stream-orphan',
    }]])
  })

  it('toggles only the local view and resets it for a new stream id', async () => {
    const harness = renderAdapter()
    loadMarkers(harness)
    startStream(harness)
    finishStream(harness, 'complete')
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
      })
      harness.result.current.marker.dispatch({
        type: 'START_AI_REVISE',
        issueId: 'issue-1',
        section: 'roles',
        streamId: 'stream-2',
      })
    })

    await waitFor(() => {
      expect(harness.result.current.rewrite.slot).toMatchObject({
        streamId: 'stream-2',
        view: 'new',
      })
    })
  })

  it('keeps a matchQuality none slot running but marks its anchor unresolved', () => {
    const unresolvedIssue: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const harness = renderAdapter({
      field: 'storyFrame',
      issues: [unresolvedIssue],
      bookId: 'book-1',
      sectionText: 'old world',
    })
    loadMarkers(harness, [unresolvedIssue])
    startStream(harness, unresolvedIssue)

    expect(harness.result.current.rewrite.slot).toMatchObject({
      issueId: 'story-1',
      anchorResolved: false,
      originalText: '',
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
    expect(viewButton).not.toHaveClass('rx-btn-view')
    fireEvent.click(viewButton)
    fireEvent.click(screen.getByRole('button', { name: '接受修改' }))
    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    fireEvent.click(screen.getByRole('button', { name: '放弃并还原' }))
    expect(props.onToggleView).toHaveBeenCalledTimes(1)
    expect(props.onAccept).toHaveBeenCalledTimes(1)
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    expect(props.onRestore).toHaveBeenCalledTimes(1)
  })
})
