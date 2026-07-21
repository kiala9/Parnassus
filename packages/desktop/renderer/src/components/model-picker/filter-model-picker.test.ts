// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ComposerModelOption } from '../../utils/model-selection'
import {
  filterModelPickerOptions,
  groupModelPickerOptions,
  modelHasImage,
  modelHasReasoning,
  modelIsPartialMetadata,
} from './filter-model-picker'

function opt(partial: {
  providerId: string
  slug: string
  provider?: Partial<ComposerModelOption['provider']>
  model?: Partial<ComposerModelOption['model']>
}): ComposerModelOption {
  return {
    key: `${partial.providerId}::${partial.slug}`,
    provider: {
      id: partial.providerId,
      label: partial.provider?.label ?? partial.providerId,
      kind: 'preset',
      baseURL: 'https://example.test',
      apiKeySource: 'manual',
      apiKey: '',
      models: [],
      temperature: 0.7,
      isEnabled: true,
      ...(partial.provider ?? {}),
    } as ComposerModelOption['provider'],
    model: {
      name: partial.model?.name ?? partial.slug,
      ...(partial.model ?? {}),
      slug: partial.slug,
      enabled: partial.model?.enabled ?? true,
    },
  }
}

describe('filterModelPickerOptions', () => {
  const models = [
    opt({
      providerId: 'openai',
      slug: 'gpt-5',
      provider: { label: 'OpenAI' } as never,
      model: {
        name: 'GPT-5',
        capabilities: ['推理'],
        profile: {
          reasoningEfforts: ['high'],
          inputModalities: ['text', 'image'],
        },
      },
    }),
    opt({
      providerId: 'openai',
      slug: 'gpt-mini',
      provider: { label: 'OpenAI' } as never,
      model: { name: 'GPT Mini' },
    }),
    opt({
      providerId: 'anthropic',
      slug: 'claude',
      provider: { label: 'Anthropic' } as never,
      model: {
        name: 'Claude',
        profile: { reasoningEfforts: ['high'], inputModalities: ['text'] },
      },
    }),
  ]

  it('tokenized AND search covers provider + model + capabilities', () => {
    expect(filterModelPickerOptions(models, 'openai 推理').map((m) => m.key)).toEqual([
      'openai::gpt-5',
    ])
    expect(filterModelPickerOptions(models, 'anthropic claude').map((m) => m.key)).toEqual([
      'anthropic::claude',
    ])
  })

  it('facets: reasoning / image', () => {
    expect(filterModelPickerOptions(models, '', 'reasoning').map((m) => m.key)).toEqual([
      'openai::gpt-5',
      'anthropic::claude',
    ])
    expect(filterModelPickerOptions(models, '', 'image').map((m) => m.key)).toEqual([
      'openai::gpt-5',
    ])
  })

  it('groups by provider', () => {
    const groups = groupModelPickerOptions(models)
    expect(groups.map((g) => g.providerId)).toEqual(['openai', 'anthropic'])
    expect(groups[0]?.models).toHaveLength(2)
  })

  it('partial metadata when profile missing', () => {
    expect(modelIsPartialMetadata(models[1]!)).toBe(true)
    expect(modelIsPartialMetadata(models[0]!)).toBe(false)
    expect(modelHasReasoning(models[0]!)).toBe(true)
    expect(modelHasImage(models[0]!)).toBe(true)
  })

  it('explicit metadataStatus overrides the legacy profile heuristic', () => {
    // Explicit partial wins even with a full profile present.
    const explicitPartial = opt({
      providerId: 'openai',
      slug: 'gpt-5',
      model: {
        name: 'GPT-5',
        metadataStatus: 'partial',
        profile: { reasoningEfforts: ['high'], inputModalities: ['text'] },
      },
    })
    expect(modelIsPartialMetadata(explicitPartial)).toBe(true)

    // Explicit complete wins even with the profile absent.
    const explicitComplete = opt({
      providerId: 'openai',
      slug: 'gpt-mini',
      model: { name: 'GPT Mini', metadataStatus: 'complete' },
    })
    expect(modelIsPartialMetadata(explicitComplete)).toBe(false)

    // Legacy fallback applies only when metadataStatus is undefined.
    const legacyNoProfile = opt({
      providerId: 'openai',
      slug: 'gpt-mini',
      model: { name: 'GPT Mini' },
    })
    expect(modelIsPartialMetadata(legacyNoProfile)).toBe(true)
  })

  it('filters 300 items under 100ms', () => {
    const big: ComposerModelOption[] = []
    for (let i = 0; i < 300; i++) {
      big.push(
        opt({
          providerId: `p${i % 12}`,
          slug: `m${i}`,
          provider: { label: `Provider ${i % 12}` } as never,
          model: {
            name: `Model ${i}`,
            capabilities: i % 2 === 0 ? ['推理'] : ['CTX'],
            ...(i % 3 === 0
              ? {
                  profile: {
                    reasoningEfforts: ['high' as const],
                    inputModalities: ['text' as const, 'image' as const],
                  },
                }
              : {}),
          },
        }),
      )
    }
    const t0 = performance.now()
    const out = filterModelPickerOptions(big, 'provider 1 model', 'all')
    const ms = performance.now() - t0
    expect(ms).toBeLessThanOrEqual(100)
    expect(out.length).toBeGreaterThan(0)
  })
})
