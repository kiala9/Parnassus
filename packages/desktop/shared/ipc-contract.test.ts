import { describe, it, expectTypeOf } from 'vitest'
import type {
  ContinuityAuditRuntimeOverview,
  RendererEvents,
  IpcRequest,
  IpcResponse,
  MarkerIssueDismissalState,
} from './ipc-contract.js'
import type {
  ContinuityIntervalSuggestion,
  RunIndexEntry,
  RunArchiveEvent,
  RunMeta,
} from '@muses/writing-contracts'

describe('P6-3a IPC contract', () => {
  it('declares pipeline stream events + runs channels', () => {
    expectTypeOf<RendererEvents['event:pipeline-stream']>().toMatchTypeOf<{
      runId: string
      stage: string
      agent: string
      kind: 'text' | 'thinking'
      delta: string
      seq: number
    }>()
    expectTypeOf<RendererEvents['event:pipeline-stream-done']>().toMatchTypeOf<{
      runId: string
      ok: boolean
      error?: string
    }>()
    expectTypeOf<RendererEvents['event:pipeline-phase']>().toMatchTypeOf<{
      runId: string
      phase: string
      chapter: number | null
      seq?: number
    }>()
    expectTypeOf<RendererEvents['event:pipeline-stage-exited']>().toEqualTypeOf<{
      runId: string
      stage: string
      seq: number
    }>()
    expectTypeOf<IpcResponse['runs:list']>().toMatchTypeOf<RunIndexEntry[]>()
    expectTypeOf<IpcRequest['runs:read']>().toMatchTypeOf<{ runId: string }>()
    expectTypeOf<IpcResponse['runs:read']>().toMatchTypeOf<{
      meta: RunMeta
      events: RunArchiveEvent[]
    }>()
    expectTypeOf<IpcRequest['drafts:read-attempt']>().toEqualTypeOf<{
      bookId: string
      chapter: number
      attemptId: string
    }>()
    expectTypeOf<IpcResponse['drafts:read-attempt']>().toEqualTypeOf<{
      attemptId: string
      revision: string
      text: string
    }>()
    expectTypeOf<IpcRequest['pipeline:purge-staged-run']>().toEqualTypeOf<{ runId: string }>()
    expectTypeOf<IpcResponse['pipeline:purge-staged-run']>().toEqualTypeOf<{ purgedRefs: number }>()
    expectTypeOf<IpcRequest['pipeline:retry-staged-stage']>().toEqualTypeOf<{
      runId: string
      chapter: number
    }>()
    expectTypeOf<IpcResponse['pipeline:retry-staged-stage']>().toEqualTypeOf<{
      runId: string
      stage: string
      nextAttempt: number
    }>()
    expectTypeOf<IpcRequest['pipeline:resume-staged-run']>().toEqualTypeOf<{
      runId: string
      chapter: number
    }>()
    expectTypeOf<IpcResponse['pipeline:resume-staged-run']>().toEqualTypeOf<{
      runId: string
      stage: string
      attempt: number
      degraded: boolean
    }>()
    expectTypeOf<IpcRequest['pipeline:release-staged-stage']>().toEqualTypeOf<{
      runId: string
      chapter: number
    }>()
    expectTypeOf<IpcResponse['pipeline:release-staged-stage']>().toEqualTypeOf<{
      runId: string
      stage: string
      productRef: string
    }>()
    expectTypeOf<RendererEvents['event:run-staged']>().toMatchTypeOf<{
      runId: string
      chapter: number
      seq?: number
      phase: string
      recoverable: boolean
      availableActions: Array<'resume' | 'retry' | 'release' | 'purge'>
    }>()
    expectTypeOf<RendererEvents['event:run-purged']>().toMatchTypeOf<{
      runId: string
      chapter: number
      purgedRefs: number
    }>()
    expectTypeOf<RendererEvents['event:stage-retry-started']>().toMatchTypeOf<{
      runId: string
      chapter: number
      seq?: number
      stage: string
      previousAttempt: number
      nextAttempt: number
    }>()
    expectTypeOf<RendererEvents['event:stage-resume-started']>().toMatchTypeOf<{
      runId: string
      chapter: number
      seq?: number
      stage: string
      attempt: number
      degraded: boolean
    }>()
    expectTypeOf<RendererEvents['event:pipeline-audit-report']>().toMatchTypeOf<{
      runId: string
      report: unknown
      attemptId?: string
      seq?: number
    }>()
    expectTypeOf<RendererEvents['event:stage-released']>().toMatchTypeOf<{
      runId: string
      chapter: number
      stage: string
      attempt: number
      reason: string
      productRef: string
    }>()
  })
})

describe('BookBible marker issue state IPC contract', () => {
  it('keeps the request and response typed at the shared boundary', () => {
    expectTypeOf<IpcRequest['pipeline:set-bookbible-marker-issue-state']>()
      .toEqualTypeOf<{
        bookId: string
        draftIndex: number
        revision: number
        issueId: string
        state: MarkerIssueDismissalState
      }>()
    expectTypeOf<IpcResponse['pipeline:set-bookbible-marker-issue-state']>()
      .toEqualTypeOf<void>()
  })
})

describe('P7-2-ad continuity interval suggestion IPC contract', () => {
  it('declares per-book continuity state and suggestion resolution channels', () => {
    expectTypeOf<IpcRequest['continuity:get-state']>().toEqualTypeOf<void>()
    expectTypeOf<IpcResponse['continuity:get-state']>().toEqualTypeOf<ContinuityAuditRuntimeOverview>()
    expectTypeOf<IpcRequest['continuity:resolve-interval-suggestion']>().toEqualTypeOf<{
      suggestionId: string
      action: 'accept' | 'dismiss'
    }>()
    expectTypeOf<IpcResponse['continuity:resolve-interval-suggestion']>().toEqualTypeOf<ContinuityAuditRuntimeOverview>()
  })
})
