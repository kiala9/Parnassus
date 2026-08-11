import { existsSync } from 'node:fs'
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { TemporalFact } from '@muses/writing-contracts'
import {
  ORIGINAL_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
  invokeIpc,
  llmRequests,
  makeRuntimeStateWithSummaries,
  phaseEvents,
  readChapterText,
  resetPipelineHarness,
  resolveReviseGate,
  waitForEvent,
  waitForRunCompleted,
} from './pipeline-host.test-utils'

describe('pipeline host full chapter run', () => {
  beforeEach(async () => {
    await resetPipelineHarness()
  })

  afterEach(async () => {
    await cleanupPipelineHarness()
  })

  it('runs the skip-revise branch and saves the writer draft', async () => {
    const { rootDir } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    const completed = await waitForRunCompleted(runId)

    // Component 5 v4 streaming-watchdog order (normal chapters): the
    // extraction chain runs OFF the phase machine in parallel with the
    // audit, so no extract/reconcile transitions appear; accept applies
    // the chain-built proposal directly and the chapter ends.
    expect(phaseEvents()).toEqual([
      'awaiting_plan',
      'planning',
      'awaiting_plan_review',
      'awaiting_compose',
      'composing',
      'awaiting_write',
      'writing',
      'awaiting_review',
      'awaiting_audit',
      'auditing',
      'awaiting_decisions',
      'applying',
      'completed',
    ])

    const approvedGates = eventPayloads('event:gate-auto-approved')
      .filter((payload) => payload.runId === runId)
      .map((payload) => payload.gate)
    expect(approvedGates).toEqual([
      'plan',
      'chapter-proposal',
    ])
    expect(approvedGates).not.toContain('consolidation')

    const saved = eventPayloads('event:chapter-saved').at(-1)
    expect(saved).toMatchObject({ chapter: 1 })
    expect(saved?.path).toBe(completed.chapterPath)
    expect(saved?.path ? existsSync(saved.path) : false).toBe(true)
    await expect(readChapterText(rootDir, 1)).resolves.toBe(
      ORIGINAL_WRITER_TEXT,
    )

    expect(completed.chapter).toBe(1)
    expect(completed.totalTokens.prompt).toBeGreaterThan(0)
    expect(completed.totalTokens.completion).toBeGreaterThan(0)
    expect(completed.totalCostUsd).toBeGreaterThan(0)
  })

  it('emits empty story conflict fields after a warning run so the renderer can clear stale cards', async () => {
    const oldLocationFact: TemporalFact = {
      id: 'tf-old-location',
      subject: '林秋',
      predicate: '位于',
      object: '七号门外',
      validFrom: 1,
      validUntil: null,
      sourceChapter: 1,
      provenance: 'extracted',
      confidence: 0.8,
      status: 'canonical',
    }
    const initialState = makeRuntimeStateWithSummaries([1])
    initialState.temporalFacts = [oldLocationFact]
    const { runtime } = await createCurrentPipelineBook({ initialState })
    let extractorCalls = 0
    runtime.onAgent('extractor', (req) => {
      extractorCalls += 1
      const chapter = req.chapter ?? extractorCalls
      const temporalFacts = extractorCalls === 1
        ? [{ subject: '林秋', predicate: '位于', object: '七号门内' }]
        : []
      return {
        content: JSON.stringify({ chapter, temporalFacts }),
        sessionId: `extractor-${extractorCalls}`,
        tokens: { prompt: 1, completion: 1 },
        cost: 0.001,
      }
    })

    const first = await beginFullRun({ chapter: 2, tag: 'buildup' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === first.runId,
    )
    // 小CA conflict-gate alignment (boss 2026-06-12): on the fresh-chain
    // path the gate payload carries the proposal's conflicts so the
    // StoryConflictCards surface lights up at the revise gate (改本章 there
    // routes the conflict into the picker — no auto smallca entries).
    // 6889d251 added a non-actionable "pending" placeholder gate (emitted while
    // the small-CA chain is still running, before the proposal exists). The
    // settled gate that follows carries the proposal's conflicts — pick it.
    const gatePayload = eventPayloads('event:revise-gate-pending')
      .filter((payload) => payload.runId === first.runId)
      .find((payload) => payload.smallCa?.status !== 'pending')
    expect(gatePayload?.storyConflictWarnings?.length).toBeGreaterThan(0)
    expect(
      gatePayload?.reviseIssues.some((issue) => issue.id.startsWith('smallca:')),
    ).toBe(false)
    await resolveReviseGate({ runId: first.runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(first.runId)
    const warningApproval = eventPayloads('event:gate-auto-approved')
      .find((payload) => payload.runId === first.runId && payload.gate === 'chapter-proposal')
    expect(warningApproval?.storyConflictWarnings?.length).toBeGreaterThan(0)

    const second = await beginFullRun({ chapter: 3, tag: 'buildup' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === second.runId,
    )
    await resolveReviseGate({ runId: second.runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(second.runId)
    const cleanApproval = eventPayloads('event:gate-auto-approved')
      .find((payload) => payload.runId === second.runId && payload.gate === 'chapter-proposal')
    expect(cleanApproval).toMatchObject({
      storyConflictWarnings: [],
      riskBrief: { riskLevel: 'low', reasons: [] },
    })
  })

  it('archives one stage-exited event per pipeline stage with accumulated llm metadata', async () => {
    const { pipeline } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })
    ;(pipeline as unknown as { runArchiveStore: InMemoryRunArchiveStore }).runArchiveStore =
      new InMemoryRunArchiveStore()

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    const { events } = await invokeIpc('runs:read', { runId })
    const stageExited = events.filter((event) => event.type === 'stage-exited')
    const auditExited = stageExited.filter((event) => event.stage === 'auditing')

    expect(auditExited).toHaveLength(1)
    expect(auditExited[0]).toMatchObject({
      model: 'test-model',
      tokens: { prompt: 250, completion: 375 },
      cost: 0.005,
    })
  })

  // Component 5 v4: the background extraction chain runs OFF the phase
  // machine, so no pipeline.transition ever closes its stages. Without the
  // synthesized exits the review board's extractor/reconciler blocks spin
  // 思考中 forever (ch27 real-machine bug 2026-06-12).
  it('archives stage-exited for the off-phase extraction chain stages', async () => {
    const { pipeline } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })
    ;(pipeline as unknown as { runArchiveStore: InMemoryRunArchiveStore }).runArchiveStore =
      new InMemoryRunArchiveStore()

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )
    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)

    const { events } = await invokeIpc('runs:read', { runId })
    const stageExited = events.filter((event) => event.type === 'stage-exited')
    expect(stageExited.filter((event) => event.stage === 'extracting')).toHaveLength(1)
    expect(stageExited.filter((event) => event.stage === 'reconciling')).toHaveLength(1)
  })

  it('does not throw when a degraded llm.call is missing route metadata', async () => {
    const { pipeline } = await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })
    ;(pipeline as unknown as { runArchiveStore: InMemoryRunArchiveStore }).runArchiveStore =
      new InMemoryRunArchiveStore()

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )

    expect(() => {
      pipeline.eventBus.emit({
        type: 'llm.call',
        eventId: 'llm-missing-route',
        timestamp: new Date().toISOString(),
        bookId: 'book-1',
        chapter: 1,
        agent: 'auditor',
        stage: 'auditing',
        promptHash: 'missing-route',
        tokens: { prompt: 1, completion: 2 },
        durationMs: 1,
        status: 'degraded',
      } as Parameters<typeof pipeline.eventBus.emit>[0])
    }).not.toThrow()

    await resolveReviseGate({ runId, chapter: 1, action: 'skip' })
    await waitForRunCompleted(runId)
  })

  it('routes a full chapter run through the requested composer model override', async () => {
    await createCurrentPipelineBook({
      initialState: makeRuntimeStateWithSummaries([]),
    })

    const { runId } = await beginFullRun({
      chapter: 1,
      tag: 'opening',
      modelOverride: 'provider-2::selected-model',
    })
    await waitForEvent(
      'event:revise-gate-pending',
      (payload) => payload.runId === runId,
    )

    const requests = llmRequests()
    expect(requests.length).toBeGreaterThan(0)
    expect(
      requests.map((request) => ({
        agent: request.agent,
        provider: request.route.provider,
        model: request.route.model,
        maxTokens: request.route.maxTokens,
      })),
    ).toEqual(
      requests.map((request) => ({
        agent: request.agent,
        provider: 'provider-2',
        model: 'selected-model',
        maxTokens: undefined,
      })),
    )
  })

  it('reports an error when begin-chapter runs without a bookBible', async () => {
    await createCurrentPipelineBook()

    const { runId } = await beginFullRun({ chapter: 1, tag: 'opening' })
    const error = await waitForEvent(
      'event:run-error',
      (payload) => payload.runId === runId,
    )

    expect(error.message).toBe(
      'pipeline:begin-chapter-full-run: book has no bookBible — bootstrap via Architect Workshop first',
    )
    expect(
      eventPayloads('event:gate-auto-approved')
        .filter((payload) => payload.runId === runId)
        .map((payload) => payload.gate),
    ).toEqual([])
  })
})

import {
  GENERATION_BLOCKED_CODE,
  isBookGenerationBlockedError,
  PipelineHost,
  ProviderStoreAdapter,
} from './pipeline-host'
import {
  EventBus,
  InMemoryRunArchiveStore,
  PiAiAgentRuntime,
} from '@muses/writing-core'
import type { ProviderProfile } from '../shared/ipc-contract'

describe('ProviderStoreAdapter', () => {
  it('bridges desktop ProviderProfile data to writing-core ProviderConfig', () => {
    const decryptedProfile: ProviderProfile = {
      id: 'profile-1',
      label: 'Profile 1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.example.test/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-plain',
      models: [
        { slug: 'gpt-test', name: 'GPT Test', enabled: true, capabilities: [] },
      ],
      temperature: 0.5,
      maxTokens: 4096,
      isEnabled: true,
    }
    const redactedProfile: ProviderProfile = {
      ...decryptedProfile,
      apiKey: '***',
    }
    const adapter = new ProviderStoreAdapter({
      listWithKeys: () => [decryptedProfile],
      getActive: () => redactedProfile,
    })

    expect(adapter.get('profile-1')).toEqual({
      id: 'profile-1',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.example.test/v1',
      apiKeySource: 'manual',
      apiKey: 'sk-plain',
    })
    expect(adapter.getActive()?.apiKey).toBe('sk-plain')
    // P5-5: openai preset now carries oauthProviderKey for OAuth-via-ChatGPT path.
    expect(adapter.getPreset('openai')).toEqual({ id: 'openai', oauthProviderKey: 'openai-codex' })
  })

  it('projects canonical authMode + activeOauthAccountRef (P9)', () => {
    const oauthProfile: ProviderProfile = {
      id: 'profile-oauth',
      label: 'OAuth Profile',
      kind: 'preset',
      presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual',
      apiKey: '',
      models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
      temperature: 0.7,
      maxTokens: 4096,
      isEnabled: true,
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-canonical-1',
      useOauth: true,
      oauthTokenRef: 'ref-canonical-1',
    }
    const adapter = new ProviderStoreAdapter({
      listWithKeys: () => [oauthProfile],
      getActive: () => oauthProfile,
    })
    expect(adapter.get('profile-oauth')).toMatchObject({
      authMode: 'oauth',
      activeOauthAccountRef: 'ref-canonical-1',
      useOauth: true,
      oauthTokenRef: 'ref-canonical-1',
    })
  })

  it('ProviderStoreAdapter.resolveModelDescriptor delegates to adapter (xai → openai-responses)', () => {
    const xaiProfile: ProviderProfile = {
      id: 'xai-p',
      label: 'xAI',
      kind: 'preset',
      presetId: 'xai',
      baseURL: 'https://api.x.ai/v1',
      apiKeySource: 'manual',
      apiKey: 'k',
      models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true, capabilities: [] }],
      temperature: 0.7,
      maxTokens: 4096,
      isEnabled: true,
    }
    const adapter = new ProviderStoreAdapter({
      listWithKeys: () => [xaiProfile],
      getActive: () => xaiProfile,
    })
    expect(adapter.resolveModelDescriptor('xai-p', 'grok-3')).toMatchObject({
      transport: 'openai-responses',
      metadataStatus: expect.stringMatching(/complete|partial/),
    })
  })
})

describe('PipelineHost.buildAgentRuntime', () => {
  it('returns a readiness-guarded AgentRuntime wrapping PiAiAgentRuntime', () => {
    const runtime = PipelineHost.get().buildAgentRuntime(new EventBus())
    expect(typeof runtime.execute).toBe('function')
    expect(typeof runtime.stream).toBe('function')
    expect(typeof runtime.cachePricing).toBe('function')
  })
})

describe('PipelineHost book generation readiness guard', () => {
  const bookId = 'book-readiness-guard'
  const bookIdB = 'book-readiness-guard-b'
  const scratchId = 'oracle-scratch-unregistered'
  const okResult = {
    content: 'ok',
    sessionId: 'sess-test',
  }
  const route = {
    matched: true,
    provider: 'provider-1',
    model: 'test-model',
    temperature: 0.7,
  }
  const baseReq = {
    agent: 'writer' as const,
    stage: 'writing' as const,
    bookId,
    messages: [{ role: 'user' as const, content: 'hi' }],
    route,
  }

  // vitest MockInstance generics are awkward with class prototypes — keep loose.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let executeSpy: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let streamSpy: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pricingSpy: any

  beforeEach(() => {
    const host = PipelineHost.get()
    host.clearBookGenerationReadiness(bookId)
    host.clearBookGenerationReadiness(bookIdB)
    host.clearBookGenerationReadiness(scratchId)
    executeSpy = vi
      .spyOn(PiAiAgentRuntime.prototype, 'execute')
      .mockImplementation(async function (this: PiAiAgentRuntime) {
        // Fail closed if wrapper dropped the receiver.
        expect(this).toBeInstanceOf(PiAiAgentRuntime)
        return okResult as never
      })
    streamSpy = vi
      .spyOn(PiAiAgentRuntime.prototype, 'stream')
      .mockImplementation(async function (
        this: PiAiAgentRuntime,
        _req,
        callbacks,
      ) {
        expect(this).toBeInstanceOf(PiAiAgentRuntime)
        callbacks.onTextDelta?.('delta-from-inner')
        callbacks.onThinkingDelta?.('think-from-inner')
        return okResult as never
      })
    pricingSpy = vi
      .spyOn(PiAiAgentRuntime.prototype, 'cachePricing')
      .mockImplementation(function (this: PiAiAgentRuntime) {
        expect(this).toBeInstanceOf(PiAiAgentRuntime)
        return {
          input: 3,
          cacheRead: 0.3,
          api: 'anthropic-messages' as const,
        }
      })
  })

  afterEach(() => {
    executeSpy.mockRestore()
    streamSpy.mockRestore()
    pricingSpy.mockRestore()
    const host = PipelineHost.get()
    host.clearBookGenerationReadiness(bookId)
    host.clearBookGenerationReadiness(bookIdB)
    host.clearBookGenerationReadiness(scratchId)
  })

  function blockedReadiness() {
    return {
      status: 'blocked' as const,
      blockers: [
        {
          code: 'migration_pending',
          message: 'codex migration not ensured',
        },
      ],
    }
  }

  describe('assertBookGenerationReady (direct)', () => {
    it('allows unknown and complete; throws typed error when blocked', () => {
      const host = PipelineHost.get()
      expect(() => host.assertBookGenerationReady(scratchId)).not.toThrow()

      host.setBookGenerationReadiness(bookId, { status: 'complete' })
      expect(() => host.assertBookGenerationReady(bookId)).not.toThrow()

      host.setBookGenerationReadiness(bookId, blockedReadiness())
      expect(() => host.assertBookGenerationReady(bookId)).toThrow()
      try {
        host.assertBookGenerationReady(bookId)
      } catch (error) {
        expect(isBookGenerationBlockedError(error)).toBe(true)
        expect(error).toMatchObject({
          code: GENERATION_BLOCKED_CODE,
          bookId,
          blockers: blockedReadiness().blockers,
        })
      }
    })

    it('sees live blocked→complete update without rebuilding host', () => {
      const host = PipelineHost.get()
      host.setBookGenerationReadiness(bookId, blockedReadiness())
      expect(() => host.assertBookGenerationReady(bookId)).toThrow(
        /generation_blocked/,
      )

      host.updateBookGenerationReadiness(bookId, { status: 'complete' })
      expect(() => host.assertBookGenerationReady(bookId)).not.toThrow()
    })
  })

  it('execute/stream block registered blocked books without calling provider runtime', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, blockedReadiness())
    const runtime = host.buildAgentRuntime(new EventBus())

    const executeErr = await runtime.execute(baseReq).then(
      () => null,
      (error: unknown) => error,
    )
    expect(isBookGenerationBlockedError(executeErr)).toBe(true)
    expect(executeErr).toMatchObject({
      code: GENERATION_BLOCKED_CODE,
      bookId,
      blockers: blockedReadiness().blockers,
    })

    const streamErr = await runtime.stream(baseReq, {}).then(
      () => null,
      (error: unknown) => error,
    )
    expect(isBookGenerationBlockedError(streamErr)).toBe(true)
    expect(streamErr).toMatchObject({
      code: GENERATION_BLOCKED_CODE,
      bookId,
    })
    expect(executeSpy).not.toHaveBeenCalled()
    expect(streamSpy).not.toHaveBeenCalled()
  })

  it('isBookGenerationBlockedError rejects Codex-style code-only generation_blocked', () => {
    const codexStyle = Object.assign(
      new Error('generation blocked: unrepaired forensic corrupt'),
      { code: GENERATION_BLOCKED_CODE },
    )
    expect(isBookGenerationBlockedError(codexStyle)).toBe(false)

    const emptyBookId = Object.assign(new Error('blocked'), {
      code: GENERATION_BLOCKED_CODE,
      bookId: '',
      blockers: [{ code: 'x', message: 'y' }],
    })
    expect(isBookGenerationBlockedError(emptyBookId)).toBe(false)

    const badBlockers = Object.assign(new Error('blocked'), {
      code: GENERATION_BLOCKED_CODE,
      bookId: 'book-1',
      blockers: [{ code: 1, message: 'y' }],
    })
    expect(isBookGenerationBlockedError(badBlockers)).toBe(false)

    const bookScoped = Object.assign(new Error('blocked'), {
      code: GENERATION_BLOCKED_CODE,
      bookId: 'book-1',
      blockers: [{ code: 'migration_pending', message: 'not ensured' }],
    })
    expect(isBookGenerationBlockedError(bookScoped)).toBe(true)
  })

  it('execute/stream allow complete books through to PiAi runtime with receiver', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, { status: 'complete' })
    const runtime = host.buildAgentRuntime(new EventBus())

    await expect(runtime.execute(baseReq)).resolves.toMatchObject({ content: 'ok' })
    await expect(runtime.stream(baseReq, {})).resolves.toMatchObject({ content: 'ok' })
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(executeSpy.mock.instances[0]).toBeInstanceOf(PiAiAgentRuntime)
    expect(streamSpy.mock.instances[0]).toBeInstanceOf(PiAiAgentRuntime)
  })

  it('stream forwards sentinel callbacks by reference and triggers them', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, { status: 'complete' })
    const runtime = host.buildAgentRuntime(new EventBus())

    const deltas: string[] = []
    const thinks: string[] = []
    const sentinel = {
      onTextDelta: (delta: string) => {
        deltas.push(delta)
      },
      onThinkingDelta: (delta: string) => {
        thinks.push(delta)
      },
    }

    await expect(runtime.stream(baseReq, sentinel)).resolves.toMatchObject({
      content: 'ok',
    })
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(streamSpy.mock.calls[0]![1]).toBe(sentinel)
    expect(deltas).toEqual(['delta-from-inner'])
    expect(thinks).toEqual(['think-from-inner'])
    expect(streamSpy.mock.instances[0]).toBeInstanceOf(PiAiAgentRuntime)
  })

  it('unknown scratch bookId is allowed (unregistered → pass)', async () => {
    const host = PipelineHost.get()
    const runtime = host.buildAgentRuntime(new EventBus())
    const scratchReq = { ...baseReq, bookId: scratchId }

    await expect(runtime.execute(scratchReq)).resolves.toMatchObject({ content: 'ok' })
    await expect(runtime.stream(scratchReq, {})).resolves.toMatchObject({ content: 'ok' })
    expect(executeSpy).toHaveBeenCalled()
    expect(streamSpy).toHaveBeenCalled()
  })

  it('isolates readiness across two registered books', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, blockedReadiness())
    host.setBookGenerationReadiness(bookIdB, { status: 'complete' })
    const runtime = host.buildAgentRuntime(new EventBus())

    await expect(runtime.execute(baseReq)).rejects.toMatchObject({
      code: GENERATION_BLOCKED_CODE,
      bookId,
    })
    await expect(
      runtime.execute({ ...baseReq, bookId: bookIdB }),
    ).resolves.toMatchObject({ content: 'ok' })
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })

  it('already-built runtime sees blocked→complete and complete→blocked live', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, blockedReadiness())
    const runtime = host.buildAgentRuntime(new EventBus())

    await expect(runtime.execute(baseReq)).rejects.toMatchObject({
      code: GENERATION_BLOCKED_CODE,
    })
    expect(executeSpy).not.toHaveBeenCalled()

    host.updateBookGenerationReadiness(bookId, { status: 'complete' })
    await expect(runtime.execute(baseReq)).resolves.toMatchObject({ content: 'ok' })
    expect(executeSpy).toHaveBeenCalledTimes(1)

    host.setBookGenerationReadiness(bookId, blockedReadiness())
    await expect(runtime.stream(baseReq, {})).rejects.toMatchObject({
      code: GENERATION_BLOCKED_CODE,
    })
    expect(streamSpy).not.toHaveBeenCalled()
  })

  it('clear restores unknown semantics on already-built runtime', async () => {
    const host = PipelineHost.get()
    host.setBookGenerationReadiness(bookId, blockedReadiness())
    const runtime = host.buildAgentRuntime(new EventBus())

    await expect(runtime.execute(baseReq)).rejects.toMatchObject({
      code: GENERATION_BLOCKED_CODE,
    })

    host.clearBookGenerationReadiness(bookId)
    await expect(runtime.execute(baseReq)).resolves.toMatchObject({ content: 'ok' })
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })

  it('cachePricing passthrough keeps inner this-binding', () => {
    const host = PipelineHost.get()
    const runtime = host.buildAgentRuntime(new EventBus())
    const pricing = runtime.cachePricing?.(route as never)
    expect(pricing).toEqual({
      input: 3,
      cacheRead: 0.3,
      api: 'anthropic-messages',
    })
    expect(pricingSpy).toHaveBeenCalledTimes(1)
    // Prototype spy receives (thisArg=inner instance, route).
    expect(pricingSpy.mock.instances[0]).toBeInstanceOf(PiAiAgentRuntime)
  })

  it('omits cachePricing on wrapper when inner has no cachePricing', () => {
    pricingSpy.mockRestore()
    const original = PiAiAgentRuntime.prototype.cachePricing
    // Simulate an AgentRuntime without optional cachePricing.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (PiAiAgentRuntime.prototype as any).cachePricing
    try {
      const host = PipelineHost.get()
      const runtime = host.buildAgentRuntime(new EventBus())
      expect(Object.hasOwn(runtime, 'cachePricing')).toBe(false)
      expect(runtime.cachePricing).toBeUndefined()
    } finally {
      PiAiAgentRuntime.prototype.cachePricing = original
    }
  })
})
