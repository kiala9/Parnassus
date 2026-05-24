import { existsSync } from 'node:fs'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  ORIGINAL_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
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
    await resolveReviseGate({ runId, action: 'skip' })
    const completed = await waitForRunCompleted(runId)

    expect(phaseEvents()).toEqual([
      'awaiting_plan',
      'planning',
      'awaiting_plan_review',
      'awaiting_compose',
      'composing',
      'awaiting_write',
      'writing',
      'awaiting_review',
      'awaiting_extract',
      'extracting',
      'awaiting_reconcile',
      'reconciling',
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

import { providerStore } from './providers/provider-store'
import { PipelineHost } from './pipeline-host'
import {
  InstrumentedLLMClient,
  StandaloneSubagentClient,
} from '@muses/writing-core'

describe('PipelineHost.buildSubagentClient', () => {
  let originalGetActive: typeof providerStore.getActive

  beforeEach(() => {
    originalGetActive = providerStore.getActive.bind(providerStore)
  })

  afterEach(() => {
    ;(providerStore as any).getActive = originalGetActive
  })

  it('throws when no active provider is configured', () => {
    ;(providerStore as any).getActive = () => null
    expect(() => PipelineHost.get().buildSubagentClient()).toThrow(
      /no active provider/i,
    )
  })

  it('returns a StandaloneSubagentClient wrapping the active provider', () => {
    ;(providerStore as any).getActive = () => ({
      id: 'test-id',
      label: 'Test Provider',
      baseURL: 'https://example.com/v1',
      apiKey: 'sk-test',
      defaultModel: 'test-model',
      temperature: 0.5,
      isActive: true,
    })
    const client = PipelineHost.get().buildSubagentClient()
    expect(client).toBeInstanceOf(StandaloneSubagentClient)
  })

  it('buildLLMClient throws when no active provider is configured', () => {
    ;(providerStore as any).getActive = () => null
    expect(() => PipelineHost.get().buildLLMClient()).toThrow(/no active provider/i)
  })

  it('buildLLMClient returns an InstrumentedLLMClient bound to the active provider', () => {
    ;(providerStore as any).getActive = () => ({
      id: 'test-id-2',
      label: 'Test Provider 2',
      baseURL: 'https://example.com/v1',
      apiKey: 'sk-test',
      defaultModel: 'test-model',
      temperature: 0.5,
      isActive: true,
    })
    const client = PipelineHost.get().buildLLMClient()
    expect(client).toBeInstanceOf(InstrumentedLLMClient)
  })
})
