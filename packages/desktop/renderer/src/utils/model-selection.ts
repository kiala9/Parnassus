import type { ModelEntry, ProviderProfile } from '../../../shared/ipc-contract'
import type { ModelOverrideKey, ReasoningEffort } from '../../../shared/session'

export interface ComposerModelOption {
  key: ModelOverrideKey
  provider: ProviderProfile
  model: ModelEntry
}

const REASONING_LABELS: Record<ReasoningEffort, string> = {
  default: 'Default',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
}

const EMPTY_REASONING_EFFORTS: ReasoningEffort[] = []
const DEEPSEEK_V4_REASONING_EFFORTS: ReasoningEffort[] = [
  'default',
  'low',
  'medium',
  'high',
  'max',
]

export function modelKey(providerId: string, modelSlug: string): ModelOverrideKey {
  return `${providerId}::${modelSlug}`
}

export function flattenEnabledModels(profiles: readonly ProviderProfile[]): ComposerModelOption[] {
  return profiles.flatMap((provider) => {
    if (!provider.isEnabled) return []
    return provider.models
      .filter((model) => model.enabled)
      .map((model) => ({
        key: modelKey(provider.id, model.slug),
        provider,
        model,
      }))
  })
}

export function getDefaultModelOption(
  profiles: readonly ProviderProfile[],
): ComposerModelOption | null {
  return flattenEnabledModels(profiles)[0] ?? null
}

export function getModelOptionByKey(
  profiles: readonly ProviderProfile[],
  key: ModelOverrideKey | undefined,
): ComposerModelOption | null {
  if (!key) return null
  return flattenEnabledModels(profiles).find((option) => option.key === key) ?? null
}

export function reasoningEffortsForModel(
  option: ComposerModelOption | null | undefined,
): ReasoningEffort[] {
  return option?.model.profile?.reasoningEfforts ?? inferReasoningEfforts(option)
}

export function reasoningLabel(effort: ReasoningEffort): string {
  return REASONING_LABELS[effort] ?? effort
}

export function modelSubtitle(option: ComposerModelOption): string {
  const context = option.model.profile?.contextTokens
  if (!context) return option.provider.label
  return `${option.provider.label} · ${formatContextTokens(context)} ctx`
}

function formatContextTokens(tokens: number): string {
  if (tokens >= 1000000) {
    const millions = tokens / 1000000
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`
  }
  if (tokens >= 1000) {
    const thousands = tokens / 1000
    return Number.isInteger(thousands) ? `${thousands}K` : `${thousands.toFixed(1)}K`
  }
  return String(tokens)
}

function inferReasoningEfforts(
  option: ComposerModelOption | null | undefined,
): ReasoningEffort[] {
  if (!option) return EMPTY_REASONING_EFFORTS
  const identity = `${option.provider.id} ${option.provider.presetId ?? ''} ${option.provider.label} ${option.model.slug} ${option.model.name}`.toLowerCase()
  if (/\b(deepseek|dsv)[-_ ]?v?4\b/.test(identity)) {
    return DEEPSEEK_V4_REASONING_EFFORTS
  }
  return EMPTY_REASONING_EFFORTS
}
