import { existsSync } from 'node:fs'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  ORIGINAL_WRITER_TEXT,
  beginFullRun,
  cleanupPipelineHarness,
  createCurrentPipelineBook,
  eventPayloads,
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

import { PipelineHost, ProviderStoreAdapter } from './pipeline-host'
import {
  EventBus,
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
})

describe('PipelineHost.buildAgentRuntime', () => {
  it('returns a PiAiAgentRuntime bound to the supplied bus', () => {
    const runtime = PipelineHost.get().buildAgentRuntime(new EventBus())
    expect(runtime).toBeInstanceOf(PiAiAgentRuntime)
  })
})
