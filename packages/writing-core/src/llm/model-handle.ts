/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1 only supports the API-key path through pi-ai's /openai-completions submodule.
 * OAuth branch is stubbed to throw; P5-5 fills it in.
 *
 * T1: types only. T2 lands the dispatch implementation.
 */

// Narrow view of a provider profile. Defined here (not imported from desktop)
// to keep writing-core package-boundary clean. Desktop's pipeline-host maps
// the full ProviderProfile to this shape via an adapter.
export interface ProviderConfig {
  readonly id: string
  readonly kind: 'preset' | 'custom'
  readonly presetId?: string
  readonly baseURL: string
  readonly apiKeySource: 'env' | 'manual'
  readonly apiKeyEnv?: string
  readonly apiKey: string
  // P5-2 schema additions:
  readonly useOauth?: boolean
  readonly oauthTokenRef?: string
}

export interface PresetConfig {
  readonly id: string
  // P5-2 field:
  readonly oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined
  getActive(): ProviderConfig | undefined
  getPreset(id: string): PresetConfig | undefined
}

// Optional in P5-1 (stub); P5-5 supplies real impl
export interface OauthStore {
  get(tokenRef: string): string
}

export interface ModelHandle {
  readonly modelSlug: string
  readonly providerSubpath: 'openai-completions'
  readonly handle: unknown  // T2 narrows to pi-ai's actual return type
}

export function getModelHandle(
  _profile: ProviderConfig,
  _modelSlug: string,
  _presetLookup: (id: string) => PresetConfig | undefined,
  _oauthStore?: OauthStore,
): ModelHandle {
  throw new Error('model-handle: not implemented (T2 lands dispatch)')
}
