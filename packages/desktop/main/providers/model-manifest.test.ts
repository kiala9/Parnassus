import { describe, expect, it } from 'vitest'
import {
  MODEL_MANIFEST_VERSION,
  enrichLiveDescriptors,
  enrichLiveModels,
  listManifestDescriptors,
  listPinnedRegistrySlugs,
  manifestFallbackDescriptors,
  piRegistryKeyForPreset,
  registryManifestCatalog,
} from './model-manifest'
import type { ModelDescriptor } from '../../shared/catalog-types'

describe('versioned model manifest', () => {
  it('exports a positive integer version', () => {
    expect(MODEL_MANIFEST_VERSION).toBeGreaterThanOrEqual(1)
  })

  it('lists manifest descriptors for core presets without installing a registry', () => {
    const openai = listManifestDescriptors('openai')
    expect(openai.some((m) => m.slug === 'gpt-5')).toBe(true)
    expect(openai.every((m) => m.source === 'manifest')).toBe(true)
    expect(openai.every((m) => m.transport === 'openai-responses')).toBe(true)

    const xai = listManifestDescriptors('xai')
    expect(xai.some((m) => m.slug === 'grok-3')).toBe(true)
    expect(xai.some((m) => m.slug === 'grok-4.20-multi-agent')).toBe(true)
    expect(xai.some((m) => m.slug === 'grok-4.5')).toBe(true)
    expect(xai.every((m) => m.transport === 'openai-responses')).toBe(true)
    expect(xai.find((m) => m.slug === 'grok-4.20-multi-agent')).toMatchObject({
      contextWindow: 1000000,
      reasoning: true,
      modalities: { input: ['text', 'image'], output: ['text'] },
      metadataStatus: 'complete',
    })
    expect(xai.find((m) => m.slug === 'grok-4.5')).toMatchObject({
      contextWindow: 500000,
      reasoning: true,
      modalities: { input: ['text', 'image'], output: ['text'] },
      metadataStatus: 'complete',
    })

    const anthropic = listManifestDescriptors('anthropic')
    expect(anthropic.some((m) => m.slug === 'claude-sonnet-4-6')).toBe(true)
    expect(anthropic.map((m) => m.slug)).toEqual(
      expect.arrayContaining([
        'claude-opus-5',
        'claude-opus-4-8',
        'claude-sonnet-5',
        'claude-fable-5',
      ]),
    )
    expect(anthropic.find((m) => m.slug === 'claude-opus-5')).toMatchObject({
      contextWindow: 1000000,
      maxOutput: 128000,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      adaptiveThinking: true,
      modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
    })
    expect(anthropic.every((m) => m.transport === 'anthropic-messages')).toBe(true)

    const anti = listManifestDescriptors('antigravity')
    expect(anti.some((m) => m.slug === 'gemini-2.5-pro')).toBe(true)
    expect(anti.every((m) => m.transport === 'google-gemini-cli')).toBe(true)
  })

  it('enrichLiveModels keeps live IDs only (no manifest-only leakage)', () => {
    const liveSlugs = ['gpt-5', 'brand-new-live-model']
    const enriched = enrichLiveModels('openai', liveSlugs, 'openai-responses')
    expect(enriched.map((m) => m.slug).sort()).toEqual(
      ['brand-new-live-model', 'gpt-5'].sort(),
    )
    // manifest-only gpt-5-mini must not appear
    expect(enriched.some((m) => m.slug === 'gpt-5-mini')).toBe(false)

    const gpt5 = enriched.find((m) => m.slug === 'gpt-5')!
    expect(gpt5.source).toBe('live')
    expect(gpt5.metadataStatus).toBe('complete')
    expect(gpt5.displayName).toBe('GPT-5')
    expect(gpt5.contextWindow).toBe(400000)

    const unknown = enriched.find((m) => m.slug === 'brand-new-live-model')!
    expect(unknown.metadataStatus).toBe('partial')
    expect(unknown.source).toBe('live')
    expect(unknown.transport).toBe('openai-responses')
    expect(unknown.displayName).toBe('brand-new-live-model')
    expect(unknown.reasoning).toBeUndefined()
  })

  it('enrichLiveModels collapses duplicate live IDs into a first-seen set', () => {
    const enriched = enrichLiveModels(
      'openai',
      ['gpt-5', 'brand-new', 'gpt-5', 'brand-new', 'gpt-5'],
      'openai-responses',
    )
    expect(enriched.map((m) => m.slug)).toEqual(['gpt-5', 'brand-new'])
    expect(enriched).toHaveLength(2)
    expect(enriched[0]?.metadataStatus).toBe('complete')
    expect(enriched[1]?.metadataStatus).toBe('partial')
    expect(enriched[1]?.reasoning).toBeUndefined()
  })

  it('enrichLiveDescriptors keeps live-only IDs and prefers upstream capability metadata', () => {
    const enriched = enrichLiveDescriptors(
      'anthropic',
      [
        {
          provider: 'anthropic',
          slug: 'claude-opus-5',
          displayName: 'Claude Opus Five (live)',
          transport: 'anthropic-messages',
          contextWindow: 999999,
          maxOutput: 77777,
          reasoning: true,
          reasoningEfforts: ['low', 'max'],
          adaptiveThinking: true,
          modalities: { input: ['text', 'pdf'], output: ['text'] },
          capabilities: ['LIVE'],
          metadataStatus: 'complete',
          source: 'live',
        },
        {
          provider: 'anthropic',
          slug: 'claude-future-6',
          displayName: 'Claude Future 6',
          transport: 'anthropic-messages',
          adaptiveThinking: true,
          metadataStatus: 'partial',
          source: 'live',
        },
      ],
      'anthropic-messages',
    )

    expect(enriched.map((model) => model.slug)).toEqual([
      'claude-opus-5',
      'claude-future-6',
    ])
    expect(enriched[0]).toMatchObject({
      displayName: 'Claude Opus Five (live)',
      contextWindow: 999999,
      maxOutput: 77777,
      reasoningEfforts: ['low', 'max'],
      capabilities: ['LIVE'],
      source: 'live',
    })
    expect(enriched[1]).toMatchObject({
      adaptiveThinking: true,
      metadataStatus: 'partial',
      source: 'live',
    })
    expect(enriched.some((model) => model.slug === 'claude-sonnet-5')).toBe(false)
  })

  it('manifestFallbackDescriptors returns source manifest rows', () => {
    const fallback = manifestFallbackDescriptors('xai')
    expect(fallback.length).toBeGreaterThan(0)
    expect(fallback.every((m: ModelDescriptor) => m.source === 'manifest')).toBe(true)
    expect(fallback.every((m) => m.provider === 'xai')).toBe(true)
    expect(fallback.map((m) => m.slug)).toEqual(
      expect.arrayContaining(['grok-4.20-multi-agent', 'grok-4.5']),
    )
  })

  it('registryManifestCatalog keeps registry union behavior for non-OpenAI OAuth', () => {
    const registryOnly = listPinnedRegistrySlugs('xai').filter(
      (id) => !listManifestDescriptors('xai').some((m) => m.slug === id),
    )
    expect(registryOnly.length).toBeGreaterThan(0)

    const catalog = registryManifestCatalog('xai', 'openai-responses', [
      { slug: 'grok-3', name: 'Grok 3', enabled: true },
    ])
    expect(catalog.some((m) => m.slug === 'grok-3')).toBe(true)
    const orphan = catalog.find((m) => m.slug === registryOnly[0])
    expect(orphan).toBeDefined()
    expect(orphan!.source).toBe('registry')
    expect(orphan!.metadataStatus).toBe('partial')
    const grok3 = catalog.find((m) => m.slug === 'grok-3')!
    expect(grok3.modalities?.input).toContain('text')
    expect(grok3.metadataStatus).toBe('complete')
  })

  it('registryManifestCatalog cannot leak obsolete OpenAI registry entries', () => {
    const catalog = registryManifestCatalog('openai', 'openai-responses', [
      { slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true },
      { slug: 'gpt-5.5', name: 'GPT-5.5 custom name', enabled: true },
    ])

    expect(catalog.some((model) => model.slug === 'gpt-5.1')).toBe(false)
    expect(catalog.some((model) => model.slug === 'gpt-5.2-codex')).toBe(false)
    expect(catalog.some((model) => model.slug === 'gpt-5.6-sol')).toBe(true)
    expect(catalog.find((model) => model.slug === 'gpt-5.5')?.displayName).toBe(
      'GPT-5.5 custom name',
    )
  })

  it('Anthropic OAuth fallback cannot import the fixed pi registry', () => {
    expect(piRegistryKeyForPreset('anthropic')).toBeUndefined()
    const registryOnly = listPinnedRegistrySlugs('anthropic').filter(
      (id) => !listManifestDescriptors('anthropic').some((model) => model.slug === id),
    )
    expect(registryOnly.length).toBeGreaterThan(0)

    const catalog = registryManifestCatalog('anthropic', 'anthropic-messages', [])
    expect(catalog.some((model) => registryOnly.includes(model.slug))).toBe(false)
    expect(catalog.some((model) => model.slug === 'claude-sonnet-4-6')).toBe(true)
  })

  it('Antigravity has a controlled fallback and cannot inherit the generic Google registry', () => {
    expect(MODEL_MANIFEST_VERSION).toBe(5)
    expect(piRegistryKeyForPreset('antigravity')).toBeUndefined()

    const catalog = registryManifestCatalog('antigravity', 'google-gemini-cli', [
      { slug: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (manual)', enabled: true },
    ])
    expect(catalog.every((m) => m.transport === 'google-gemini-cli')).toBe(true)
    expect(catalog.some((m) => m.slug === 'gemini-3.6-flash-high')).toBe(true)
    expect(catalog.some((m) => m.slug === 'claude-sonnet-4-6')).toBe(true)
    expect(catalog.some((m) => m.slug === 'claude-sonnet-4')).toBe(false)
    expect(catalog.find((m) => m.slug === 'gemini-2.5-pro')?.displayName).toBe(
      'Gemini 2.5 Pro (manual)',
    )

    const genericGoogleOnly = listPinnedRegistrySlugs('google').filter(
      (id) => !listManifestDescriptors('antigravity').some((m) => m.slug === id),
    )
    expect(genericGoogleOnly.length).toBeGreaterThan(0)
    expect(catalog.some((m) => genericGoogleOnly.includes(m.slug))).toBe(false)
  })
})
