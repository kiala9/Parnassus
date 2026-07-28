/**
 * reasoning-efforts — derive a model's selectable reasoning-effort levels from
 * pi-ai's authoritative registry (via writing-core's supportedThinkingLevels),
 * keyed exactly like getModelHandle resolves the model at dispatch time.
 *
 * Replaces the hand-maintained per-model `reasoningEfforts` lists that drifted
 * from reality (imported Opus/GPT showed nothing; opencode-go dsv4 advertised
 * low/medium that pi-ai collapses to high). Complete upstream catalog metadata
 * wins when present; otherwise pi-ai wins when it knows the model. A declared
 * list is the final fallback for models pi-ai has never heard of.
 */

import { supportedThinkingLevels, type PiThinkingLevel } from '@muses/writing-core'
import type { ModelEntry, ProviderProfile, PresetProvider } from '../../shared/ipc-contract'
import type { ReasoningEffort } from '../../shared/session'
import { PRESET_CATALOG } from './preset-catalog'

/** The subset of a provider a reasoning lookup needs. ProviderProfile satisfies
 * it; so does session-handlers' looser ProviderLike (fields optional, present at
 * runtime because the real store returns full profiles). */
export interface ReasoningProviderLike {
  kind?: 'preset' | 'custom'
  presetId?: string
  useOauth?: boolean
  oauthTokenRef?: string
  models?: ReadonlyArray<Pick<ModelEntry, 'slug' | 'profile' | 'metadataStatus'>>
}

/** pi-ai thinking level → our ReasoningEffort vocabulary. 'off' is omitted from
 * the offered list: it is the no-thinking case, surfaced as default/none instead. */
const PI_TO_EFFORT: Record<Exclude<PiThinkingLevel, 'off'>, ReasoningEffort> = {
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

function presetFor(profile: ReasoningProviderLike): PresetProvider | undefined {
  return profile.kind === 'preset' && profile.presetId
    ? PRESET_CATALOG.find((p) => p.id === profile.presetId)
    : undefined
}

/**
 * The pi-ai registry key getModelHandle resolves this profile's models under:
 * the oauthProviderKey for an active OAuth profile, else the preset id. Custom
 * providers have no pi-ai entry → undefined.
 */
export function reasoningLookupKey(
  profile: ReasoningProviderLike,
  preset: PresetProvider | undefined = presetFor(profile),
): string | undefined {
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    return preset.oauthProviderKey
  }
  if (profile.kind === 'preset' && profile.presetId) return profile.presetId
  return undefined
}

/**
 * Selectable reasoning-effort levels for (profile, modelSlug). A complete
 * account catalog is freshest and therefore authoritative. Legacy/preset rows
 * without that stamp still use pi-ai, then fall back to their declared list.
 */
export function effortsForModel(
  profile: ReasoningProviderLike,
  modelSlug: string,
): ReasoningEffort[] {
  const entry = (profile.models ?? []).find((m) => m.slug === modelSlug)
  if (
    entry?.metadataStatus === 'complete'
    && entry.profile?.reasoningEfforts !== undefined
  ) {
    return [...entry.profile.reasoningEfforts]
  }
  const key = reasoningLookupKey(profile)
  const piLevels = key ? supportedThinkingLevels(key, modelSlug) : []
  if (piLevels.length > 0) {
    return piLevels
      .filter((l): l is Exclude<PiThinkingLevel, 'off'> => l !== 'off')
      .map((l) => PI_TO_EFFORT[l])
  }
  return entry?.profile?.reasoningEfforts ?? []
}

/** The lowest meaningful supported effort, or undefined for a non-reasoning model. */
export function lowestEffort(
  profile: ReasoningProviderLike,
  modelSlug: string,
): ReasoningEffort | undefined {
  return effortsForModel(profile, modelSlug)[0]
}

/**
 * Apply the "默认 = auto-on" rule: a user who hasn't explicitly picked (level
 * undefined or 'default') gets thinking auto-enabled at the lowest meaningful
 * supported level for reasoning-capable models; non-reasoning models stay at
 * 'default' (no param sent). Explicit 'none' (off) and explicit levels pass
 * through unchanged for the caller's mapReasoningEffort to translate.
 */
export function resolveDefaultReasoningLevel(
  level: ReasoningEffort | undefined,
  profile: ReasoningProviderLike,
  modelSlug: string,
): ReasoningEffort | undefined {
  if (level && level !== 'default') return level
  return lowestEffort(profile, modelSlug) ?? 'default'
}

/** Project a profile with each model's reasoningEfforts replaced by the pi-ai
 * authoritative list. Used to enrich provider:list before it reaches the UI. */
export function withReasoningEfforts(profile: ProviderProfile): ProviderProfile {
  return {
    ...profile,
    models: profile.models.map((m) => ({
      ...m,
      profile: { ...m.profile, reasoningEfforts: effortsForModel(profile, m.slug) },
    })),
  }
}
