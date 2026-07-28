import { describe, expect, it } from 'vitest'
import type { ModelEntry, PresetProvider } from '../../shared/ipc-contract'
import { PRESET_CATALOG } from './preset-catalog'
import { mergeOauthProfileModels } from './oauth-model-catalog'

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

  it('leaves non-xAI OAuth catalogs registry-owned', () => {
    const openai = PRESET_CATALOG.find((preset) => preset.id === 'openai')!
    const registryModels: ModelEntry[] = [
      { slug: 'gpt-codex-only', name: 'Codex', capabilities: [], enabled: true },
    ]

    expect(mergeOauthProfileModels(openai, registryModels)).toEqual(registryModels)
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
