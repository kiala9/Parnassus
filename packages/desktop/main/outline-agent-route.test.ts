import { describe, expect, it, vi } from 'vitest'
import type { RouterConfig } from '@muses/writing-contracts'
import type { ProviderProfile } from '../shared/ipc-contract'
import { resolveOutlineAgentRoute } from './outline-agent-route'

function profile(id: string, model: string, temperature = 0.7): ProviderProfile {
  return {
    id,
    label: id,
    kind: 'custom',
    baseURL: `https://${id}.example`,
    apiKeySource: 'manual',
    apiKey: 'sk-test',
    models: [{ slug: model, name: model, enabled: true }],
    temperature,
    isEnabled: true,
  }
}

describe('resolveOutlineAgentRoute', () => {
  it('honors the configured primary outliner model when it is enabled', () => {
    const configured: RouterConfig = {
      schemaVersion: 2,
      agents: {
        outliner: {
          models: [{
            id: 'outliner-primary',
            provider: 'route-prov',
            model: 'route-model',
            temperature: 0.4,
            tags: [],
            primary: true,
          }],
        },
      },
      defaults: {
        provider: 'default-prov',
        model: 'default-model',
        temperature: 0.8,
      },
      allowStyleClassMixing: false,
    }

    const store = {
      getRoutingConfig: () => configured,
      listWithKeys: () => [
        profile('default-prov', 'default-model'),
        profile('route-prov', 'route-model'),
      ],
    }

    const route = resolveOutlineAgentRoute(store)

    expect(route).toEqual({
      matched: true,
      provider: 'route-prov',
      model: 'route-model',
      temperature: 0.4,
    })
  })

  it('falls back to defaults when the configured outliner model is disabled', () => {
    const configured: RouterConfig = {
      schemaVersion: 2,
      agents: {
        outliner: {
          models: [{
            id: 'outliner-primary',
            provider: 'route-prov',
            model: 'route-model',
            temperature: 0.4,
            tags: [],
            primary: true,
          }],
        },
      },
      defaults: {
        provider: 'default-prov',
        model: 'default-model',
        temperature: 0.8,
      },
      allowStyleClassMixing: false,
    }
    const disabledRouteProvider = profile('route-prov', 'route-model')
    disabledRouteProvider.models = disabledRouteProvider.models.map((model) => ({
      ...model,
      enabled: false,
    }))

    const store = {
      getRoutingConfig: () => configured,
      listWithKeys: () => [
        profile('default-prov', 'default-model'),
        disabledRouteProvider,
      ],
    }

    const route = resolveOutlineAgentRoute(store)

    expect(route).toEqual({
      matched: false,
      provider: 'default-prov',
      model: 'default-model',
      temperature: 0.8,
    })
  })

  it('uses routing defaults instead of the first enabled provider/model', () => {
    const configured: RouterConfig = {
      schemaVersion: 2,
      agents: {},
      defaults: {
        provider: 'user-provider',
        model: 'user-model',
        temperature: 0.25,
        maxTokens: 4096,
      },
      allowStyleClassMixing: false,
    }
    const getDefaultLLM = vi.fn(() => ({
      provider: profile('first-enabled', 'gpt-5.1', 0.9),
      model: { slug: 'gpt-5.1', name: 'GPT 5.1', enabled: true },
    }))

    const store = {
      getRoutingConfig: () => configured,
      listWithKeys: () => [
        profile('first-enabled', 'gpt-5.1', 0.9),
        profile('user-provider', 'user-model', 0.7),
      ],
      getDefaultLLM,
    }
    const route = resolveOutlineAgentRoute(store)

    expect(route).toEqual({
      matched: false,
      provider: 'user-provider',
      model: 'user-model',
      temperature: 0.25,
      maxTokens: 4096,
    })
    expect(getDefaultLLM).not.toHaveBeenCalled()
  })
})
