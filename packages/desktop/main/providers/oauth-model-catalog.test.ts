import { describe, expect, it } from 'vitest'
import type { CatalogResult, ModelDescriptor } from '../../shared/catalog-types'
import type { ModelEntry, PresetProvider } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import {
  isDeprecatedOpenaiCodexModelSlug,
  openaiCodexModelsEndpointUrl,
  reconcileOauthProfileModels,
} from './oauth-model-catalog'

function descriptor(
  provider: 'openai' | 'anthropic' | 'xai' | 'antigravity',
  slug: string,
  displayName = slug,
): ModelDescriptor {
  return {
    provider,
    slug,
    displayName,
    transport:
      provider === 'anthropic'
        ? 'anthropic-messages'
        : provider === 'antigravity'
          ? 'google-gemini-cli'
          : 'openai-responses',
    metadataStatus: 'complete',
    source: 'live',
  }
}

function liveCatalog(models: ModelDescriptor[]): CatalogResult {
  return { status: 'live', models }
}

describe('reconcileOauthProfileModels', () => {
  it('puts xAI priority defaults ahead of catalog additions without duplicates', () => {
    const xai = PRESET_CATALOG.find((preset) => preset.id === 'xai')!

    const models = reconcileOauthProfileModels({
      preset: xai,
      catalog: {
        status: 'registry',
        models: [
          descriptor('xai', 'grok-3'),
          descriptor('xai', 'grok-4.3'),
        ],
      },
    })

    expect(models.slice(0, 3).map((model) => model.slug)).toEqual([
      'grok-4.20-multi-agent',
      'grok-4.5',
      'grok-3',
    ])
    expect(models.filter((model) => model.slug === 'grok-3')).toHaveLength(1)
    expect(models.some((model) => model.slug === 'grok-4.3')).toBe(true)
    expect(models[0]?.profile?.reasoningEfforts).toEqual(['low', 'medium', 'high', 'xhigh'])
  })

  it('lets the OpenAI account catalog exactly own availability', () => {
    const openai = PRESET_CATALOG.find((preset) => preset.id === 'openai')!
    const existing: ModelEntry[] = [
      { slug: 'gpt-5.1', name: 'GPT-5.1', capabilities: [], enabled: true },
      { slug: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', capabilities: [], enabled: true },
      { slug: 'gpt-5.5', name: 'GPT-5.5', capabilities: [], enabled: false },
    ]

    const models = reconcileOauthProfileModels({
      preset: openai,
      existingModels: existing,
      catalog: liveCatalog([
        descriptor('openai', 'gpt-5.6-sol', 'GPT-5.6 Sol'),
        descriptor('openai', 'gpt-5.5', 'GPT-5.5'),
      ]),
    })
    expect(models.map((model) => model.slug)).toEqual(['gpt-5.6-sol', 'gpt-5.5'])
    expect(models.some((model) => model.slug === 'gpt-5.1')).toBe(false)
    expect(models.find((model) => model.slug === 'gpt-5.5')?.enabled).toBe(false)
  })

  it('replaces Anthropic registry residue only after a successful live account fetch', () => {
    const anthropic = PRESET_CATALOG.find((preset) => preset.id === 'anthropic')!
    const existing: ModelEntry[] = [
      { slug: 'claude-3-opus-latest', name: 'Old registry row', enabled: true },
    ]

    const live = reconcileOauthProfileModels({
      preset: anthropic,
      existingModels: existing,
      catalog: liveCatalog([
        descriptor('anthropic', 'claude-sonnet-5', 'Claude Sonnet 5'),
      ]),
    })
    expect(live.map((model) => model.slug)).toEqual(['claude-sonnet-5'])

    const fallback = reconcileOauthProfileModels({
      preset: anthropic,
      existingModels: existing,
      catalog: {
        status: 'fallback',
        models: [descriptor('anthropic', 'claude-sonnet-4-6', 'Claude Sonnet 4.6')],
        warnings: ['offline'],
        errorCategory: 'network',
        error: 'offline',
      },
    })
    expect(fallback.map((model) => model.slug)).toEqual(['claude-3-opus-latest'])
  })

  it('keeps the hand-selected Antigravity pin while replacing registry residue', () => {
    const antigravity = PRESET_CATALOG.find((preset) => preset.id === 'antigravity')!
    const existing: ModelEntry[] = [
      {
        slug: 'gemini-2.5-pro',
        name: 'Gemini 2.5 Pro',
        enabled: true,
        capabilities: ['CTX:1M'],
      },
      { slug: 'registry-residue', name: 'Registry Residue', enabled: false },
    ]

    const models = reconcileOauthProfileModels({
      preset: antigravity,
      existingModels: existing,
      catalog: liveCatalog([
        descriptor('antigravity', 'gemini-3.6-flash-high', 'Gemini 3.6 Flash (High)'),
        descriptor('antigravity', 'claude-sonnet-4-6', 'Claude Sonnet 4.6 (Thinking)'),
      ]),
    })

    expect(models.map((model) => model.slug)).toEqual([
      'gemini-2.5-pro',
      'gemini-3.6-flash-high',
      'claude-sonnet-4-6',
    ])
    expect(models.find((model) => model.slug === 'gemini-2.5-pro')).toEqual(existing[0])
    expect(models.some((model) => model.slug === 'registry-residue')).toBe(false)
  })

  it('does not share mutable profile arrays with the preset catalog', () => {
    const xai = PRESET_CATALOG.find((preset) => preset.id === 'xai') as PresetProvider
    const models = reconcileOauthProfileModels({
      preset: xai,
      catalog: { status: 'registry', models: [] },
    })
    models[0]?.profile?.reasoningEfforts?.push('max')

    expect(xai.defaultModels[0]?.profile?.reasoningEfforts).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ])
  })
})

describe('OpenAI Codex catalog policy', () => {
  it('tracks obsolete ChatGPT OAuth slugs without classifying current models as stale', () => {
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.1')).toBe(true)
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.1-codex-max')).toBe(true)
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.2')).toBe(true)
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.3-codex')).toBe(true)
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.3-codex-spark')).toBe(false)
    expect(isDeprecatedOpenaiCodexModelSlug('gpt-5.5')).toBe(false)
  })

  it('builds the account-aware ChatGPT endpoint without duplicating /codex', () => {
    expect(openaiCodexModelsEndpointUrl('https://chatgpt.com/backend-api')).toBe(
      'https://chatgpt.com/backend-api/codex/models?client_version=0.144.1',
    )
    expect(openaiCodexModelsEndpointUrl('https://example.test/codex/', '1.2.3')).toBe(
      'https://example.test/codex/models?client_version=1.2.3',
    )
  })
})
