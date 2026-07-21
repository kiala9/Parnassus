/**
 * P9 2A — pure ModelPicker filter (memoized at call sites).
 * Tokenized AND search over provider label/id, model name/slug, capabilities.
 */
import type { ComposerModelOption } from '../../utils/model-selection'

export type ModelPickerFacet = 'all' | 'reasoning' | 'image'

export interface ModelPickerGroup {
  providerId: string
  providerLabel: string
  models: ComposerModelOption[]
}

function tokenize(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0)
}

function optionHaystack(option: ComposerModelOption): string {
  const caps = (option.model.capabilities ?? []).join(' ')
  return [
    option.provider.label,
    option.provider.id,
    option.model.name,
    option.model.slug,
    caps,
  ]
    .join(' ')
    .toLowerCase()
}

export function modelHasReasoning(option: ComposerModelOption): boolean {
  if ((option.model.profile?.reasoningEfforts?.length ?? 0) > 0) return true
  const caps = option.model.capabilities ?? []
  return caps.some((c) => /推理|reason/i.test(c))
}

export function modelHasImage(option: ComposerModelOption): boolean {
  if (option.model.profile?.inputModalities?.includes('image')) return true
  const caps = option.model.capabilities ?? []
  return caps.some((c) => /image|vision|多模态/i.test(c))
}

export function modelIsPartialMetadata(option: ComposerModelOption): boolean {
  // Explicit backend honesty (stamped on provider:add-model) wins; the
  // profile-absence heuristic is only the legacy fallback.
  if (option.model.metadataStatus !== undefined) {
    return option.model.metadataStatus === 'partial'
  }
  return option.model.profile === undefined
}

/** Pure filter — keep under 100ms for ~300 items. */
export function filterModelPickerOptions(
  models: readonly ComposerModelOption[],
  query: string,
  facet: ModelPickerFacet = 'all',
): ComposerModelOption[] {
  const tokens = tokenize(query)
  return models.filter((option) => {
    if (facet === 'reasoning' && !modelHasReasoning(option)) return false
    if (facet === 'image' && !modelHasImage(option)) return false
    if (tokens.length === 0) return true
    const hay = optionHaystack(option)
    return tokens.every((t) => hay.includes(t))
  })
}

export function groupModelPickerOptions(
  models: readonly ComposerModelOption[],
): ModelPickerGroup[] {
  const map = new Map<string, ModelPickerGroup>()
  for (const option of models) {
    const existing = map.get(option.provider.id)
    if (existing) {
      existing.models.push(option)
    } else {
      map.set(option.provider.id, {
        providerId: option.provider.id,
        providerLabel: option.provider.label,
        models: [option],
      })
    }
  }
  return Array.from(map.values())
}

export function flattenGroupedOptions(
  groups: readonly ModelPickerGroup[],
): ComposerModelOption[] {
  return groups.flatMap((g) => g.models)
}
