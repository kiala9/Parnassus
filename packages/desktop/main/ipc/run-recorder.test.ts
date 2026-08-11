import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { RunRecorder } from './run-recorder.js'
import { InMemoryRunArchiveStore } from '@muses/writing-core'
import { createPipelineOwnedArchiveForTests } from './pipeline-owned-archive-test-util'
import type {
  AuditReport,
  Phase1GuardrailSnapshot,
  RunArchiveEvent,
} from '@muses/writing-contracts'

const auditReport: AuditReport = {
  reportId: 'a1',
  generatedAt: '2026-01-01T00:00:00Z',
  chapter: 12,
  passed: false,
  issues: [
    { id: 'i1', severity: 'block', dimension: 'HOOK', description: 'hook debt' },
  ],
  summary: 's',
  generatedBy: {
    agent: { name: 'auditor', version: '1' },
    promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
    model: 'm',
    provider: 'p',
  },
}

function blockedPhase1Snapshot(runId = 'r1'): Phase1GuardrailSnapshot {
  return {
    schemaVersion: 1,
    runId,
    chapter: 12,
    lifecycleStatus: 'BLOCKED',
    stage: 'composing',
    resolvedRefIds: [],
    requiredRefSetHash: `sha256:${'a'.repeat(64)}`,
    blocker: { code: 'UNRESOLVED_REF', reason: 'missing C9', refId: 'C9' },
    validatorCoverage: {
      requiredRefResolution: 'UNAVAILABLE',
      receiptByteVerification: 'UNAVAILABLE',
      lengthPolicy: { coverage: 'UNAVAILABLE' },
    },
    routeAuthority: { owner: 'router-config', version: 2 },
    writerInvocationCount: 0,
    writerModelCallCount: 0,
  }
}

function verifiedPhase1Snapshot(): Phase1GuardrailSnapshot {
  const hash = `sha256:${'b'.repeat(64)}` as const
  return {
    schemaVersion: 1,
    runId: 'r1',
    chapter: 12,
    lifecycleStatus: 'PROMPT_VERIFIED',
    stage: 'writing',
    resolvedRefIds: [],
    requiredRefSetHash: hash,
    emergencyContextReceipt: {
      promptSerializationVersion: 'phase-1-test-v1',
      requiredRefSetHash: hash,
      injectedRequiredProjectionSetHash: hash,
      finalPromptHash: hash,
      requiredRefs: [],
    },
    validatorCoverage: {
      requiredRefResolution: 'AVAILABLE',
      receiptByteVerification: 'AVAILABLE',
      lengthPolicy: { coverage: 'UNAVAILABLE' },
    },
    routeAuthority: { owner: 'router-config', version: 2 },
    writerInvocationCount: 1,
    writerModelCallCount: 1,
  }
}

function setup() {
  const store = new InMemoryRunArchiveStore()
  const broadcasts: Array<{ channel: string; payload: unknown }> = []
  let clock = 1000
  const rec = new RunRecorder({
    runId: 'r1',
    chapter: 12,
    bookId: 'b1',
    store,
    broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
    now: () => clock,
    // synchronous flush: invoke immediately instead of setTimeout
    scheduleFlush: (fn) => {
      fn()
      return 0 as unknown as NodeJS.Timeout
    },
    clearFlush: () => {},
  })
  return { store, broadcasts, rec, tick: (ms: number) => { clock += ms } }
}

describe('RunRecorder', () => {
  it('begin writes meta + run-started, with relative t starting at 0', () => {
    const { store, rec } = setup()
    rec.begin()
    const ev = store.readEvents('r1')
    expect(ev[0]).toMatchObject({ type: 'run-started', t: 0, runId: 'r1', chapter: 12, seq: 0 })
    expect(store.readMeta('r1').status).toBe('running')
    expect(store.readMeta('r1').writerContextLaunchMode).toBe('LEGACY')
  })

  it('appends the shared Phase -1 snapshot in stable sequence order', () => {
    const { store, rec, tick } = setup()
    const hash = `sha256:${'a'.repeat(64)}` as const
    const snapshot: Phase1GuardrailSnapshot = {
      schemaVersion: 1,
      runId: 'r1',
      chapter: 12,
      lifecycleStatus: 'CONTEXT_READY',
      stage: 'composing',
      resolvedRefIds: [],
      requiredRefSetHash: hash,
      validatorCoverage: {
        requiredRefResolution: 'AVAILABLE',
        receiptByteVerification: 'UNAVAILABLE',
        lengthPolicy: { coverage: 'UNAVAILABLE' },
      },
      routeAuthority: { owner: 'router-config', version: 2 },
      writerInvocationCount: 0,
      writerModelCallCount: 0,
    }

    rec.begin()
    rec.stageEntered('composing', 'composer')
    tick(5)
    rec.phase1Guardrail(snapshot)
    rec.stageExited('composing', {})

    expect(store.readEvents('r1').map((event) => event.type)).toEqual([
      'run-started',
      'stage-entered',
      'phase1-guardrail',
      'stage-exited',
    ])
    expect(store.readEvents('r1')[2]).toEqual({
      type: 'phase1-guardrail',
      t: 5,
      seq: 2,
      snapshot,
    })
  })

  it('appends identical staged/retry blocker evidence without rewriting prior events', () => {
    const { store, rec } = setup()
    const snapshot = blockedPhase1Snapshot()
    rec.begin()
    rec.phase1Guardrail(snapshot)
    rec.stage({
      reason: 'contract-violation',
      phase: 'composing',
      recoverable: true,
      availableActions: ['retry', 'purge'],
    }, { tokens: { prompt: 0, completion: 0 }, cost: 0, durationMs: 1 })

    const retry = new RunRecorder({
      runId: 'r1',
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: vi.fn(),
      startedAt: 1000,
      now: () => 1010,
    })
    retry.reopenForRetry({ stage: 'composing', previousAttempt: 1, nextAttempt: 2 })
    retry.phase1Guardrail(snapshot)

    const guardrails = store.readEvents('r1').filter(
      (event): event is Extract<RunArchiveEvent, { type: 'phase1-guardrail' }> =>
        event.type === 'phase1-guardrail',
    )
    expect(guardrails).toHaveLength(2)
    expect(guardrails[0]?.snapshot).toEqual(snapshot)
    expect(guardrails[1]?.snapshot).toEqual(snapshot)
    expect(guardrails[1]!.seq).toBeGreaterThan(guardrails[0]!.seq!)
    expect(guardrails.every((event) =>
      event.snapshot.writerInvocationCount === 0
      && event.snapshot.writerModelCallCount === 0)).toBe(true)
  })

  it('keeps the exact Writer receipt byte-equal between checkpoint and guardrail replay', () => {
    const { store, rec } = setup()
    const snapshot = verifiedPhase1Snapshot()
    rec.begin()
    rec.phase1Guardrail(snapshot)
    rec.checkpoint({
      checkpoint: {
        runId: 'r1',
        chapter: 12,
        stage: 'writing',
        agent: 'writer',
        attempt: 1,
        status: 'completed',
        productKind: 'chapter-draft',
        productRef: 'checkpoints/writing-attempt-1.json',
        startedAt: 0,
        endedAt: 5,
      },
      productJson: {
        chapterTitle: 'title',
        chapterText: 'text',
        emergencyContextReceipt: snapshot.emergencyContextReceipt,
      },
    })

    const archived = store.readEvents('r1').find(
      (event): event is Extract<RunArchiveEvent, { type: 'phase1-guardrail' }> =>
        event.type === 'phase1-guardrail',
    )
    const checkpoint = store.readCheckpointProduct(
      'r1',
      'checkpoints/writing-attempt-1.json',
    ) as { emergencyContextReceipt: unknown }
    expect(JSON.stringify(archived?.snapshot.emergencyContextReceipt))
      .toBe(JSON.stringify(checkpoint.emergencyContextReceipt))
  })

  it('begin writes the optional chapter tag into run metadata', () => {
    const store = new InMemoryRunArchiveStore()
    const rec = new RunRecorder({
      runId: 'r-tagged',
      chapter: 12,
      bookId: 'b1',
      tag: 'climax',
      store,
      broadcast: vi.fn(),
      now: () => 1000,
    })

    rec.begin()

    expect((store.readMeta('r-tagged') as { tag?: string }).tag).toBe('climax')
  })

  it('begin writes modelOverride and stage preserves it in run metadata', () => {
    const store = new InMemoryRunArchiveStore()
    const rec = new RunRecorder({
      runId: 'r-model-override',
      chapter: 12,
      bookId: 'b1',
      modelOverride: 'opencode-go::deepseek-v4-flash',
      writerContextLaunchMode: 'SHADOW',
      store,
      broadcast: vi.fn(),
      now: () => 1000,
    })

    rec.begin()
    expect((store.readMeta('r-model-override') as { modelOverride?: string }).modelOverride)
      .toBe('opencode-go::deepseek-v4-flash')
    expect(store.readMeta('r-model-override').writerContextLaunchMode).toBe('SHADOW')

    rec.stage({
      reason: 'stage-error',
      phase: 'writing',
      recoverable: true,
      availableActions: ['retry', 'purge'],
    }, { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 500 })

    expect((store.readMeta('r-model-override') as { modelOverride?: string }).modelOverride)
      .toBe('opencode-go::deepseek-v4-flash')
    expect(store.readMeta('r-model-override').writerContextLaunchMode).toBe('SHADOW')
  })

  it('record merges same-kind deltas and broadcasts event:pipeline-stream with seq', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜色' })
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '压下来' })
    const streams = broadcasts.filter((b) => b.channel === 'event:pipeline-stream')
    const deltas = store
      .readEvents('r1')
      .filter((event): event is Extract<RunArchiveEvent, { type: 'delta' }> =>
        event.type === 'delta',
      )
    expect(streams.length).toBeGreaterThan(0)
    expect((streams[0]!.payload as { seq: number }).seq).toBe(2)
    expect((streams[1]!.payload as { seq: number }).seq).toBe(3)
    expect(deltas.map((d) => (d as { seq?: number }).seq)).toEqual([2, 3])
  })

  it('flushes the pending segment on agent change so concurrent same-phase auditors do not bleed', () => {
    // The common auditor ('auditor') and the continuity sidecar
    // ('auditor-consistency') stream the SAME phase ('auditing') and the same
    // kind ('thinking') concurrently — only the agent differs. With a deferred
    // (throttled) flush their deltas interleave inside one window; the recorder
    // must segment by agent or the sidecar's reasoning gets attributed to the
    // common auditor (or vice versa), corrupting both the live stream and the
    // archive. Repro the throttle window with a deferred flush we trigger by hand.
    const store = new InMemoryRunArchiveStore()
    const broadcasts: Array<{ channel: string; payload: unknown }> = []
    // Holder (not a bare `let`) so TS keeps the call signature — closure
    // assignments otherwise narrow the variable to `never` at the call site.
    const deferred: { flush: (() => void) | null } = { flush: null }
    const rec = new RunRecorder({
      runId: 'r1',
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => 1000,
      scheduleFlush: (fn) => {
        deferred.flush = fn
        return 0 as unknown as NodeJS.Timeout
      },
      clearFlush: () => {
        deferred.flush = null
      },
    })
    rec.begin()
    rec.record({ agent: 'auditor', stage: 'auditing', kind: 'thinking', delta: 'AAAA' })
    rec.record({ agent: 'auditor-consistency', stage: 'auditing', kind: 'thinking', delta: 'BBBB' })
    deferred.flush?.()

    const streamed = broadcasts
      .filter((b) => b.channel === 'event:pipeline-stream')
      .map((b) => b.payload as { agent: string; delta: string })
    const byAgent = (agent: string) =>
      streamed.filter((s) => s.agent === agent).map((s) => s.delta).join('')
    expect(byAgent('auditor')).toBe('AAAA')
    expect(byAgent('auditor-consistency')).toBe('BBBB')

    const deltas = store
      .readEvents('r1')
      .filter((e): e is Extract<RunArchiveEvent, { type: 'delta' }> => e.type === 'delta')
    expect(deltas.find((d) => d.agent === 'auditor')?.text).toBe('AAAA')
    expect(deltas.find((d) => d.agent === 'auditor-consistency')?.text).toBe('BBBB')
  })

  it('finalize force-flushes, writes run-ended + meta totals + done broadcast', () => {
    const { store, broadcasts, rec, tick } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜' })
    tick(500)
    rec.finalize('completed', { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 500 })
    const ev = store.readEvents('r1')
    expect(ev.some((e: RunArchiveEvent) => e.type === 'run-ended')).toBe(true)
    expect(store.readMeta('r1').status).toBe('completed')
    expect(store.readMeta('r1').recordingComplete).toBe(true)
    expect(broadcasts.some((b) => b.channel === 'event:pipeline-stream-done')).toBe(true)
  })

  it('stage writes run-staged, run-ended(staged), staged meta, and done broadcast', () => {
    const { store, broadcasts, rec, tick } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '短稿' })
    tick(500)

    rec.stage({
      reason: 'contract-violation',
      phase: 'writing',
      message: 'chapterText below softMin',
      recoverable: true,
      availableActions: ['purge'],
    }, { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 500 })

    const events = store.readEvents('r1')
    expect(events.some((event) => event.type === 'run-staged')).toBe(true)
    expect(events.some((event) =>
      event.type === 'run-ended' && event.terminated === 'staged',
    )).toBe(true)
    expect(store.readMeta('r1').status).toBe('staged')
    expect(store.readMeta('r1').staged?.reason).toBe('contract-violation')
    expect(broadcasts).toContainEqual({
      channel: 'event:pipeline-stream-done',
      payload: { runId: 'r1', ok: false, error: 'staged' },
    })
  })

  it('reopenForRetry re-opens a staged run to running and emits stage-retry-started', () => {
    const { store, rec } = setup()
    rec.begin()
    rec.stage(
      { reason: 'stage-error', phase: 'auditing', recoverable: true, availableActions: ['purge', 'retry'] },
      { tokens: { prompt: 1, completion: 1 }, cost: 0, durationMs: 100 },
    )
    expect(store.readMeta('r1').status).toBe('staged')

    rec.reopenForRetry({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })

    expect(store.readMeta('r1').status).toBe('running')
    const events = store.readEvents('r1')
    const retryEvents = events.filter((e) => e.type === 'stage-retry-started')
    expect(retryEvents).toHaveLength(1)
    expect(retryEvents[0]).toMatchObject({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })
  })

  it('auditReport writes archive event and broadcasts live audit report', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()
    rec.auditReport(auditReport, { attemptId: 'attempt-reviser-1' })
    expect(store.readEvents('r1').find((e) => e.type === 'audit-report')).toMatchObject({
      attemptId: 'attempt-reviser-1',
    })
    expect(broadcasts.find((b) => b.channel === 'event:pipeline-audit-report')).toMatchObject({
      payload: expect.objectContaining({ attemptId: 'attempt-reviser-1' }),
    })
  })

  it('auditReport defaults to latest committed draft attempt id', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()
    rec.draftAttempt({
      chapter: 12,
      attemptId: 'attempt-writer-1',
      revision: 'sha256:writer',
      agent: 'writer',
      stage: 'writing',
      status: 'committed',
      issueIds: [],
    })

    rec.auditReport(auditReport)

    expect(store.readEvents('r1').find((e) => e.type === 'audit-report')).toMatchObject({
      attemptId: 'attempt-writer-1',
    })
    const auditBroadcasts = broadcasts.filter((b) => b.channel === 'event:pipeline-audit-report')
    expect(auditBroadcasts[auditBroadcasts.length - 1]).toMatchObject({
      payload: expect.objectContaining({ attemptId: 'attempt-writer-1' }),
    })
  })

  it("checkpoint writes a checkpoint-written event and persists the product", () => {
    const { store, rec, tick } = setup();
    rec.begin();
    rec.stageEntered("writing", "writer");
    tick(500);

    rec.checkpoint({
      checkpoint: {
        runId: "r1",
        chapter: 12,
        stage: "writing",
        agent: "writer",
        attempt: 1,
        status: "completed",
        productKind: "chapter-draft",
        productRef: "checkpoints/writing-attempt-1.json",
        startedAt: 0,
        endedAt: 500,
      },
      productJson: { chapterTitle: "T", chapterText: "正文" },
      productText: "正文",
    });

    const events = store.readEvents("r1");
    expect(events.some((e) => e.type === "checkpoint-written")).toBe(true);
    expect(store.readCheckpoints("r1").map((c) => c.productKind)).toEqual(["chapter-draft"]);
  });

  it('editOp writes archive event and broadcasts without using pipeline-stream', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()

    rec.editOp({
      stage: 'revising',
      agent: 'reviser',
      attemptId: 'attempt-000002',
      attempt: 2,
      opId: 'op-1',
      state: 'applied',
      tool: 'replace_range',
      issueIds: ['issue-1'],
      summary: '补过渡',
      range: {
        baselineRevision: 'sha256:before',
        charStart: 1,
        charEnd: 4,
        lineStart: 1,
        lineEnd: 1,
      },
      oldSnippet: '旧句',
      newSnippet: '新句',
      stats: { added: 2, removed: 2 },
    })

    const events = store.readEvents('r1')
    expect(events).toContainEqual(expect.objectContaining({
      type: 'edit-op',
      runId: 'r1',
      opId: 'op-1',
      attemptId: 'attempt-000002',
    }))
    expect(broadcasts).toContainEqual({
      channel: 'event:pipeline-edit-op',
      payload: expect.objectContaining({
        runId: 'r1',
        opId: 'op-1',
        seq: 1,
      }),
    })
    expect(broadcasts.some((b) => b.channel === 'event:pipeline-stream')).toBe(false)
  })

  it('draftAttempt writes archive event and broadcasts attempt lifecycle', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()

    rec.draftAttempt({
      chapter: 12,
      attemptId: 'attempt-000002',
      parentAttemptId: 'attempt-000001',
      revision: 'sha256:after',
      parentRevision: 'sha256:before',
      agent: 'reviser',
      stage: 'revising',
      status: 'committed',
      issueIds: ['issue-1'],
    })

    expect(store.readEvents('r1')).toContainEqual(expect.objectContaining({
      type: 'draft-attempt',
      attemptId: 'attempt-000002',
      seq: 1,
      status: 'committed',
    }))
    expect(broadcasts).toContainEqual({
      channel: 'event:pipeline-draft-attempt',
      payload: expect.objectContaining({
        runId: 'r1',
        attemptId: 'attempt-000002',
        seq: 1,
      }),
    })
  })

  it('draftAttempt shares monotonic seq with stream and edit-op events', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()

    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '正文' })
    rec.editOp({
      stage: 'revising',
      agent: 'reviser',
      attemptId: 'attempt-000002',
      attempt: 2,
      opId: 'op-1',
      state: 'applied',
      tool: 'replace_range',
      issueIds: ['issue-1'],
      summary: '补过渡',
    })
    rec.draftAttempt({
      chapter: 12,
      attemptId: 'attempt-000002',
      parentAttemptId: 'attempt-000001',
      revision: 'sha256:after',
      parentRevision: 'sha256:before',
      agent: 'reviser',
      stage: 'revising',
      status: 'committed',
      issueIds: ['issue-1'],
    })

    const stream = broadcasts.find((b) => b.channel === 'event:pipeline-stream')
    const edit = broadcasts.find((b) => b.channel === 'event:pipeline-edit-op')
    const attempt = broadcasts.find((b) => b.channel === 'event:pipeline-draft-attempt')
    expect((stream?.payload as { seq: number }).seq).toBe(1)
    expect((edit?.payload as { seq: number }).seq).toBe(2)
    expect((attempt?.payload as { seq: number }).seq).toBe(3)

    const archivedAttempt = store
      .readEvents('r1')
      .find((event) => event.type === 'draft-attempt')
    expect(archivedAttempt).toMatchObject({ seq: 3 })
  })

  it('uses one monotonic seq stream for non-stream live mirror events', () => {
    const { broadcasts, rec } = setup()
    rec.begin()

    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '正文' })
    rec.stageEntered('auditing', 'auditor')
    rec.phaseChanged({ phase: 'auditing', chapter: 12 })
    rec.auditReport(auditReport)
    rec.stage({
      reason: 'stage-error',
      phase: 'auditing',
      recoverable: true,
      availableActions: ['retry', 'purge'],
    }, { tokens: { prompt: 1, completion: 1 }, cost: 0, durationMs: 100 })
    rec.reopenForRetry({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })
    rec.reopenForResume({ stage: 'auditing', attempt: 2, degraded: true })

    const seqs = broadcasts
      .filter((b) => [
        'event:pipeline-stream',
        'event:pipeline-phase',
        'event:pipeline-audit-report',
        'event:run-staged',
        'event:stage-retry-started',
        'event:stage-resume-started',
      ].includes(b.channel))
      .map((b) => (b.payload as { seq?: number }).seq)
    expect(seqs).toEqual([1, 2, 3, 4, 6, 7])
  })

  it('uses the archived delta seq for the stream mirror', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')

    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '正文' })

    const archived = store
      .readEvents('r1')
      .find((event): event is Extract<RunArchiveEvent, { type: 'delta' }> =>
        event.type === 'delta',
      )
    const mirror = broadcasts
      .find((event) => event.channel === 'event:pipeline-stream')
      ?.payload as { seq?: number } | undefined
    expect(archived).toMatchObject({ seq: 2 })
    expect(mirror?.seq).toBe((archived as { seq?: number } | undefined)?.seq)
  })

  it('reuses the archived stage-entered seq for the phase mirror', () => {
    const { store, broadcasts, rec } = setup()
    rec.begin()

    rec.stageEntered('writing', 'writer')
    rec.phaseChanged({ phase: 'writing', chapter: 12 })

    const archived = store
      .readEvents('r1')
      .find((event): event is Extract<RunArchiveEvent, { type: 'stage-entered' }> =>
        event.type === 'stage-entered',
      )
    const mirror = broadcasts
      .find((event) => event.channel === 'event:pipeline-phase')
      ?.payload as { seq?: number } | undefined
    expect(archived).toMatchObject({ seq: 1 })
    expect(mirror?.seq).toBe((archived as { seq?: number } | undefined)?.seq)
  })

  it('assigns seq to append-only archive events and keeps later mirrors increasing', () => {
    const { store, broadcasts, rec, tick } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    tick(500)
    rec.stageExited('writing', {
      model: 'model-a',
      tokens: { prompt: 1, completion: 2 },
      cost: 0.01,
    })
    rec.checkpoint({
      checkpoint: {
        runId: 'r1',
        chapter: 12,
        stage: 'writing',
        agent: 'writer',
        attempt: 1,
        status: 'completed',
        productKind: 'chapter-draft',
        productRef: 'checkpoints/writing-attempt-1.json',
        startedAt: 0,
        endedAt: 500,
      },
      productJson: { chapterTitle: 'T', chapterText: '正文' },
      productText: '正文',
    })
    rec.auditReport(auditReport)
    rec.finalize('completed', {
      tokens: { prompt: 1, completion: 2 },
      cost: 0.01,
      durationMs: 500,
    })

    expect(store.readEvents('r1').map((event) => ({
      type: event.type,
      seq: (event as { seq?: number }).seq,
    }))).toEqual([
      { type: 'run-started', seq: 0 },
      { type: 'stage-entered', seq: 1 },
      { type: 'stage-exited', seq: 2 },
      { type: 'checkpoint-written', seq: 3 },
      { type: 'audit-report', seq: 4 },
      { type: 'run-ended', seq: 5 },
    ])
    expect(broadcasts).toContainEqual({
      channel: 'event:pipeline-stage-exited',
      payload: expect.objectContaining({ runId: 'r1', stage: 'writing', seq: 2 }),
    })
    expect(broadcasts).toContainEqual({
      channel: 'event:pipeline-audit-report',
      payload: expect.objectContaining({ runId: 'r1', seq: 4 }),
    })
  })

  it('resumes live seq from max archived seq plus one when reopening a staged run', () => {
    const store = new InMemoryRunArchiveStore()
    const broadcasts: Array<{ channel: string; payload: unknown }> = []
    store.beginRun({
      runId: 'r-reopen',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['retry', 'purge'],
      },
      recordingComplete: true,
    })
    store.appendEvent('r-reopen', {
      type: 'run-started',
      t: 0,
      runId: 'r-reopen',
      chapter: 12,
      bookId: 'b1',
      seq: 0,
    } as RunArchiveEvent)
    store.appendEvent('r-reopen', {
      type: 'checkpoint-written',
      t: 10,
      runId: 'r-reopen',
      stage: 'auditing',
      attempt: 1,
      productKind: 'audit-report',
      productRef: 'checkpoints/auditing-attempt-1.json',
      status: 'completed',
      seq: 7,
    } as RunArchiveEvent)
    const rec = new RunRecorder({
      runId: 'r-reopen',
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => 1000,
    })

    rec.reopenForRetry({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })

    expect(broadcasts).toContainEqual({
      channel: 'event:stage-retry-started',
      payload: expect.objectContaining({ runId: 'r-reopen', seq: 8 }),
    })
  })

  it('resumes live seq from archive event count when old staged events have no seq', () => {
    const store = new InMemoryRunArchiveStore()
    const broadcasts: Array<{ channel: string; payload: unknown }> = []
    store.beginRun({
      runId: 'r-old',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['retry', 'purge'],
      },
      recordingComplete: true,
    })
    store.appendEvent('r-old', {
      type: 'run-started',
      t: 0,
      runId: 'r-old',
      chapter: 12,
      bookId: 'b1',
    })
    store.appendEvent('r-old', {
      type: 'stage-entered',
      t: 1,
      stage: 'auditing',
      agent: 'auditor',
    })
    store.appendEvent('r-old', {
      type: 'checkpoint-written',
      t: 2,
      runId: 'r-old',
      stage: 'auditing',
      attempt: 1,
      productKind: 'audit-report',
      productRef: 'checkpoints/auditing-attempt-1.json',
      status: 'completed',
    })
    const rec = new RunRecorder({
      runId: 'r-old',
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => 1000,
    })

    rec.reopenForRetry({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })

    expect(broadcasts).toContainEqual({
      channel: 'event:stage-retry-started',
      payload: expect.objectContaining({ runId: 'r-old', seq: 3 }),
    })
  })

  it('resumes live seq from archive event count when a no-seq prefix already has low seq suffixes', () => {
    const store = new InMemoryRunArchiveStore()
    const broadcasts: Array<{ channel: string; payload: unknown }> = []
    store.beginRun({
      runId: 'r-mixed',
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'auditing',
        recoverable: true,
        availableActions: ['retry', 'purge'],
      },
      recordingComplete: true,
    })
    store.appendEvent('r-mixed', {
      type: 'run-started',
      t: 0,
      runId: 'r-mixed',
      chapter: 12,
      bookId: 'b1',
    })
    store.appendEvent('r-mixed', {
      type: 'stage-entered',
      t: 1,
      stage: 'writing',
      agent: 'writer',
    })
    store.appendEvent('r-mixed', {
      type: 'delta',
      t: 2,
      stage: 'writing',
      agent: 'writer',
      kind: 'text',
      text: '正文',
    })
    store.appendEvent('r-mixed', {
      type: 'stage-exited',
      t: 3,
      stage: 'writing',
    })
    store.appendEvent('r-mixed', {
      type: 'checkpoint-written',
      t: 4,
      runId: 'r-mixed',
      stage: 'writing',
      attempt: 1,
      productKind: 'chapter-draft',
      productRef: 'checkpoints/writing-attempt-1.json',
      status: 'completed',
    })
    store.appendEvent('r-mixed', {
      type: 'stage-entered',
      t: 5,
      stage: 'auditing',
      agent: 'auditor',
      seq: 0,
    })
    store.appendEvent('r-mixed', {
      type: 'audit-report',
      t: 6,
      report: auditReport,
      seq: 1,
    })
    const rec = new RunRecorder({
      runId: 'r-mixed',
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
      now: () => 1000,
    })

    rec.reopenForRetry({ stage: 'auditing', previousAttempt: 1, nextAttempt: 2 })

    expect(broadcasts).toContainEqual({
      channel: 'event:stage-retry-started',
      payload: expect.objectContaining({ runId: 'r-mixed', seq: 7 }),
    })
  })

  it('store write failure does NOT throw out of record()', () => {
    const { rec } = setup()
    rec.begin()
    // monkey-patch append to throw - recorder must swallow
    ;(rec as unknown as { store: { appendEvent: () => void } }).store.appendEvent = () => {
      throw new Error('disk full')
    }
    expect(() => rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: 'x' })).not.toThrow()
  })

  it.each([
    { mode: 'retry' as const, prior: false },
    { mode: 'resume' as const, prior: false },
    { mode: 'retry' as const, prior: true },
    { mode: 'resume' as const, prior: true },
  ])('keeps archive completeness sticky across reconstructed $mode recorders (prior=$prior)', ({ mode, prior }) => {
    const store = new InMemoryRunArchiveStore()
    const runId = `sticky-${mode}-${String(prior)}`
    store.beginRun({
      runId,
      chapter: 12,
      bookId: 'b1',
      startedAt: 1000,
      endedAt: 1005,
      status: 'staged',
      staged: {
        reason: 'stage-error',
        phase: 'writing',
        recoverable: true,
        availableActions: ['resume', 'retry', 'purge'],
      },
      recordingComplete: prior,
    })
    const rec = new RunRecorder({
      runId,
      chapter: 12,
      bookId: 'b1',
      store,
      broadcast: vi.fn(),
      startedAt: 1000,
      priorRecordingComplete: prior,
      now: () => 1010,
    })

    if (mode === 'retry') {
      rec.reopenForRetry({ stage: 'writing', previousAttempt: 1, nextAttempt: 2 })
    } else {
      rec.reopenForResume({ stage: 'writing', attempt: 2, degraded: false })
    }
    rec.phase1Guardrail({
      ...blockedPhase1Snapshot(runId),
      stage: 'writing',
      blocker: {
        code: 'LENGTH_FAIL',
        reason: 'still short',
        actualCount: 100,
        requiredMinimum: 200,
      },
      writerInvocationCount: 1,
    })
    rec.finalize('completed', {
      tokens: { prompt: 1, completion: 1 },
      cost: 0,
      durationMs: 10,
    })

    expect(store.readMeta(runId).recordingComplete).toBe(prior)
  })

  it('marks the actual Fs archive incomplete when a missing run dir drops guardrail evidence', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'muses-run-recorder-'))
    try {
      const store = createPipelineOwnedArchiveForTests(root)
      const rec = new RunRecorder({
        runId: 'r-fs-missing',
        chapter: 12,
        bookId: 'b1',
        store,
        broadcast: vi.fn(),
        now: () => 1000,
      })
      rec.begin()
      rmSync(path.join(root, '.swarm', 'runs', 'r-fs-missing'), {
        recursive: true,
        force: true,
      })

      expect(() => {
        rec.phase1Guardrail(blockedPhase1Snapshot('r-fs-missing'))
        rec.finalize('errored', {
          tokens: { prompt: 0, completion: 0 },
          cost: 0,
          durationMs: 1,
        })
      }).not.toThrow()

      expect(store.readMeta('r-fs-missing').recordingComplete).toBe(false)
      expect(() => store.readEvents('r-fs-missing')).toThrow(/no events/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('retries a transient explicit finalize failure with incomplete metadata', () => {
    const { store, rec } = setup()
    rec.begin()
    const persist = store.finalizeRun.bind(store)
    let attempts = 0
    const finalizeRun = vi.spyOn(store, 'finalizeRun').mockImplementation((meta) => {
      attempts += 1
      if (attempts === 1) {
        return { ok: false, operation: 'finalize', reason: 'transient disk error' }
      }
      return persist(meta)
    })

    expect(() => rec.finalize('completed', {
      tokens: { prompt: 0, completion: 0 },
      cost: 0,
      durationMs: 1,
    })).not.toThrow()

    expect(finalizeRun).toHaveBeenCalledTimes(2)
    expect(finalizeRun.mock.calls[0]?.[0].recordingComplete).toBe(true)
    expect(finalizeRun.mock.calls[1]?.[0].recordingComplete).toBe(false)
    expect(store.readMeta('r1').recordingComplete).toBe(false)
  })
})
