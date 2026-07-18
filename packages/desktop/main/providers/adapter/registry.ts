/**
 * Resolve ProviderAdapter by preset id. Core presets: openai / anthropic / xai / antigravity.
 * Other catalog presets fall back to a generic OpenAI-chat adapter (API-key only).
 */
import type { ProviderAdapter } from './types'
import {
  createOpenaiAdapter,
  createAnthropicAdapter,
  createXaiAdapter,
  createAntigravityAdapter,
  createGenericOpenaiChatAdapter,
} from './adapters'

const CORE: Record<string, () => ProviderAdapter> = {
  openai: createOpenaiAdapter,
  anthropic: createAnthropicAdapter,
  xai: createXaiAdapter,
  antigravity: createAntigravityAdapter,
}

const cache = new Map<string, ProviderAdapter>()

export function getProviderAdapter(presetId: string): ProviderAdapter {
  const cached = cache.get(presetId)
  if (cached) return cached

  const factory = CORE[presetId]
  if (!factory) {
    // OAuth / transport ids are not valid preset selectors.
    if (
      presetId === 'openai-codex'
      || presetId === 'google-antigravity'
      || presetId === 'google-gemini-cli'
      || presetId === 'openai-chat'
      || presetId === 'openai-responses'
      || presetId === 'anthropic-messages'
    ) {
      throw new Error(`AdapterNotFound: '${presetId}' is not a provider preset id`)
    }
    const adapter = createGenericOpenaiChatAdapter(presetId)
    cache.set(presetId, adapter)
    return adapter
  }

  const adapter = factory()
  cache.set(presetId, adapter)
  return adapter
}

export function listProviderAdapters(): ProviderAdapter[] {
  return ['openai', 'anthropic', 'xai', 'antigravity'].map((id) => getProviderAdapter(id))
}

/** Resolve adapter for a profile (preset or custom). */
export function adapterForProfile(profile: {
  kind: 'preset' | 'custom'
  presetId?: string
  id: string
}): ProviderAdapter {
  if (profile.kind === 'preset' && profile.presetId) {
    return getProviderAdapter(profile.presetId)
  }
  return createGenericOpenaiChatAdapter(profile.id)
}
