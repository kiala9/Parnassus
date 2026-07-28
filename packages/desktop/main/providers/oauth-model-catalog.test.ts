import { describe, expect, it } from 'vitest'
import type { ModelEntry, PresetProvider } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import {
  isDeprecatedOpenaiCodexModelSlug,
  mergeOauthProfileModels,
  openaiCodexFallbackModels,
  openaiCodexModelsEndpointUrl,
} from './oauth-model-catalog'

describe('mergeOauthProfileModels', () => {
  it('puts xAI priority defaults ahead of pinned registry models without duplicates', () => {
    const xai = PRESET_CATALOG.find((preset) => preset.id === 'xai')!
    const registryModels: ModelEntry[] = [
      { slug: 'grok-3', name: 'grok-3', capabilities: [], enabled: true },
      { slug: 'grok-4.3', name: 'grok-4.3', capabilities: [], enabled: true },
    ]

    const models = mergeOauthProfileModels(xai, registryModels)

    expect(models.slice(0, 3).map((model) => model.slug)).toEqual([
      'grok-4.20-multi-agent',
      'grok-4.5',
      'grok-3',
    ])
    expect(models.filter((model) => model.slug === 'grok-3')).toHaveLength(1)
    expect(models.some((model) => model.slug === 'grok-4.3')).toBe(true)
    expect(models[0]?.profile?.reasoningEfforts).toEqual(['low', 'medium', 'high', 'xhigh'])
  })

  it('does not let the pinned registry own OpenAI OAuth availability', () => {
    const openai = PRESET_CATALOG.find((preset) => preset.id === 'openai')!
    const registryModels: ModelEntry[] = [
      { slug: 'gpt-5.1', name: 'GPT-5.1', capabilities: [], enabled: true },
      { slug: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', capabilities: [], enabled: true },
      { slug: 'registry-only', name: 'Registry only', capabilities: [], enabled: true },
    ]

    const models = mergeOauthProfileModels(openai, registryModels)
    expect(models.map((model) => model.slug)).toEqual(
      openaiCodexFallbackModels().map((model) => model.slug),
    )
    expect(models.some((model) => model.slug === 'gpt-5.1')).toBe(false)
    expect(models.some((model) => model.slug === 'registry-only')).toBe(false)
    expect(models.some((model) => model.slug === 'gpt-5.6-sol')).toBe(true)
  })

  it('keeps other non-xAI OAuth catalogs registry-owned', () => {
    const anthropic = PRESET_CATALOG.find((preset) => preset.id === 'anthropic')!
    const registryModels: ModelEntry[] = [
      { slug: 'claude-registry-only', name: 'Claude', capabilities: [], enabled: true },
    ]

    expect(mergeOauthProfileModels(anthropic, registryModels)).toEqual(registryModels)
  })

  it('does not share mutable profile arrays with the preset catalog', () => {
    const xai = PRESET_CATALOG.find((preset) => preset.id === 'xai') as PresetProvider
    const models = mergeOauthProfileModels(xai, [])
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
