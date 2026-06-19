import type { ResolvedRoute, RouterConfig } from '@muses/writing-contracts'
import type { ModelEntry, ProviderProfile } from '../shared/ipc-contract'

export interface OutlineRouteProviderStore {
  getRoutingConfig(): RouterConfig
  listWithKeys(): ProviderProfile[]
}

export function resolveOutlineAgentRoute(
  providerStore: OutlineRouteProviderStore,
): ResolvedRoute {
  const defaults = providerStore.getRoutingConfig().defaults
  const provider = providerStore
    .listWithKeys()
    .find((candidate) => candidate.id === defaults.provider && candidate.isEnabled)
  const model = provider?.models.find(
    (candidate: ModelEntry) => candidate.slug === defaults.model && candidate.enabled,
  )
  if (!provider || !model) {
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
