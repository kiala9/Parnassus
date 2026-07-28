import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchAntigravityCatalog,
  isAntigravityRuntimeModelId,
  parseAntigravityCatalogModels,
} from './antigravity-catalog'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Antigravity account catalog', () => {
  it('accepts only real runtime map keys and preserves live model metadata', () => {
    const models = parseAntigravityCatalogModels({
      models: {
        'gemini-3.6-flash-low': {
          displayName: 'Gemini 3.6 Flash (Low)',
          supportsThinking: true,
          supportsImages: true,
          supportsPdf: true,
          maxTokens: 1048576,
          maxOutputTokens: 65536,
        },
        'claude-opus-4-6-thinking': {
          label: 'Claude Opus 4.6 (Thinking)',
          supportsThinking: true,
          maxTokens: 250000,
          maxOutputTokens: 64000,
        },
        'future-provider-model-1': {
          displayName: 'Future Provider Model 1',
          maxTokens: 131072,
        },
        MODEL_PLACEHOLDER_CHAT: {
          displayName: 'Not a runtime ID',
        },
        'chat_23310': {
          displayName: 'Internal chat model',
        },
        'gemini-hidden': {
          displayName: 'Hidden',
          isInternal: true,
        },
      },
    })

    expect(models?.map((model) => model.slug)).toEqual([
      'gemini-3.6-flash-low',
      'claude-opus-4-6-thinking',
      'future-provider-model-1',
    ])
    expect(models?.[0]).toMatchObject({
      displayName: 'Gemini 3.6 Flash (Low)',
      reasoning: true,
      contextWindow: 1048576,
      maxOutput: 65536,
      modalities: {
        input: ['text', 'image', 'pdf'],
        output: ['text'],
      },
      metadataStatus: 'complete',
      source: 'live',
    })
    expect(isAntigravityRuntimeModelId('gpt-oss-120b-medium')).toBe(true)
    expect(isAntigravityRuntimeModelId('future-provider-model-1')).toBe(true)
    expect(isAntigravityRuntimeModelId('MODEL_PLACEHOLDER_CHAT')).toBe(false)
  })

  it('falls back to the controlled Antigravity manifest without Google registry leakage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not authorized', { status: 401 })),
    )

    const catalog = await fetchAntigravityCatalog({
      apiKey: JSON.stringify({ token: 'bad', projectId: 'project-1' }),
      projectId: 'project-1',
      baseURL: 'https://daily-cloudcode-pa.googleapis.com',
    })

    expect(catalog.status).toBe('fallback')
    expect(catalog.models.some((model) => model.slug === 'gemini-2.5-pro')).toBe(true)
    expect(catalog.models.some((model) => model.slug === 'gemini-3.6-flash-high')).toBe(true)
    expect(catalog.models.some((model) => model.slug === 'claude-sonnet-4')).toBe(false)
    expect(catalog.models.every((model) => model.provider === 'antigravity')).toBe(true)
  })
})
