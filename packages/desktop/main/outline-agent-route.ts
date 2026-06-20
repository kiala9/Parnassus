import type { ResolvedRoute, RouteQuery, RouterConfig } from '@muses/writing-contracts'
import { Router } from '@muses/writing-core'
import type { ModelEntry, ProviderProfile } from '../shared/ipc-contract'

export interface OutlineRouteProviderStore {
  getRoutingConfig(): RouterConfig
  listWithKeys(): ProviderProfile[]
}

export function resolveOutlineAgentRoute(
  providerStore: OutlineRouteProviderStore,
): ResolvedRoute {
  const config = providerStore.getRoutingConfig()
  const enabled = providerStore.listWithKeys()
  const isUsable = (providerId: string, modelId: string): boolean => {
    const provider = enabled.find((candidate) => candidate.id === providerId && candidate.isEnabled)
    const model = provider?.models.find(
      (candidate: ModelEntry) => candidate.slug === modelId && candidate.enabled,
    )
    return provider !== undefined && model !== undefined
  }

  const query: RouteQuery = { agent: 'outliner' }
  const resolved = new Router(config).resolve(query)
  if (resolved.matched && isUsable(resolved.provider, resolved.model)) {
    return resolved
  }

  const defaults = config.defaults
  if (!isUsable(defaults.provider, defaults.model)) {
    throw new Error('outline:run-outliner: no active provider configured')
  }

  return {
    matched: false,
    provider: defaults.provider,
    model: defaults.model,
    temperature: defaults.temperature,
    ...(defaults.maxTokens !== undefined ? { maxTokens: defaults.maxTokens } : {}),
  }
}
