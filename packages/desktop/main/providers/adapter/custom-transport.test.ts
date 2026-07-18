import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../../shared/ipc-contract'

vi.mock('../native-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../native-catalog')>()
  return {
    ...actual,
    fetchOpenaiLikeModels: vi.fn(async () => ({
      ok: true,
      slugs: ['m1'],
      latencyMs: 1,
    })),
  }
})

import { adapterForProfile } from './registry'

function baseCustom(transport?: ProviderProfile['transport']): ProviderProfile {
  return {
    id: 'custom-1',
    label: 'Custom',
    kind: 'custom',
    baseURL: 'https://proxy.example/v1',
    apiKeySource: 'manual',
    apiKey: 'sk',
    models: [{ slug: 'm1', name: 'M1', enabled: true }],
    temperature: 0.7,
    isEnabled: true,
    ...(transport !== undefined ? { transport } : {}),
  }
}

describe('custom/generic adapter respects profile.transport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('default / openai-chat → openai-chat transport on resolve + fetchCatalog', async () => {
    const profile = baseCustom()
    const adapter = adapterForProfile(profile)
    expect(adapter.resolveModel(profile, 'm1').transport).toBe('openai-chat')
    const catalog = await adapter.fetchCatalog(profile, { apiKey: 'sk' })
    expect(catalog.status === 'live' || catalog.status === 'fallback').toBe(true)
    expect(catalog.models[0]?.transport).toBe('openai-chat')

    const chat = baseCustom('openai-chat')
    expect(adapterForProfile(chat).resolveModel(chat, 'm1').transport).toBe('openai-chat')
  })

  it('openai-responses → openai-responses', async () => {
    const profile = baseCustom('openai-responses')
    const adapter = adapterForProfile(profile)
    expect(adapter.resolveModel(profile, 'm1').transport).toBe('openai-responses')
    const catalog = await adapter.fetchCatalog(profile, { apiKey: 'sk' })
    expect(catalog.models.every((m) => m.transport === 'openai-responses')).toBe(true)
  })

  it('anthropic → anthropic-messages', async () => {
    const profile = baseCustom('anthropic')
    const adapter = adapterForProfile(profile)
    expect(adapter.resolveModel(profile, 'm1').transport).toBe('anthropic-messages')
    const catalog = await adapter.fetchCatalog(profile, { apiKey: 'sk' })
    expect(catalog.models.every((m) => m.transport === 'anthropic-messages')).toBe(true)
  })
})
