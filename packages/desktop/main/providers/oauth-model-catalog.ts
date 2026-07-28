import type { ModelEntry, PresetProvider } from '../../shared/ipc-contract'

function cloneDefaultModel(
  model: PresetProvider['defaultModels'][number],
): ModelEntry {
  return {
    ...model,
    capabilities: [...model.capabilities],
    ...(model.profile
      ? {
          profile: {
            ...model.profile,
            ...(model.profile.reasoningEfforts
              ? { reasoningEfforts: [...model.profile.reasoningEfforts] }
              : {}),
            ...(model.profile.inputModalities
              ? { inputModalities: [...model.profile.inputModalities] }
              : {}),
            ...(model.profile.outputModalities
              ? { outputModalities: [...model.profile.outputModalities] }
              : {}),
          },
        }
      : {}),
    enabled: true,
  }
}

/**
 * pi-ai's xAI registry can lag newly released Responses models. Seed xAI OAuth
 * profiles with checked-in defaults first, then retain every registry-only
 * model. Other OAuth providers keep their existing registry-owned behavior
 * (notably OpenAI Codex, whose catalog is intentionally not the Platform list).
 */
export function mergeOauthProfileModels(
  preset: PresetProvider,
  registryModels: readonly ModelEntry[],
): ModelEntry[] {
  if (preset.id !== 'xai') return registryModels.map((model) => ({ ...model }))

  const defaults = preset.defaultModels.map(cloneDefaultModel)
  const defaultSlugs = new Set(defaults.map((model) => model.slug))
  return [
    ...defaults,
    ...registryModels
      .filter((model) => !defaultSlugs.has(model.slug))
      .map((model) => ({ ...model })),
  ]
}
