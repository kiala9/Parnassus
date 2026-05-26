/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1 only supports the API-key path through pi-ai.
 * OAuth branch is stubbed to throw; P5-5 fills it in.
 */

import { getModel as piGetModel } from '@earendil-works/pi-ai';

// Narrow view of a provider profile. Defined here (not imported from desktop)
// to keep writing-core package-boundary clean. Desktop's pipeline-host maps
// the full ProviderProfile to this shape via an adapter.
export interface ProviderConfig {
  readonly id: string;
  readonly kind: 'preset' | 'custom';
  readonly presetId?: string;
  readonly baseURL: string;
  readonly apiKeySource: 'env' | 'manual';
  readonly apiKeyEnv?: string;
  readonly apiKey: string;
  readonly useOauth?: boolean;
  readonly oauthTokenRef?: string;
}

export interface PresetConfig {
  readonly id: string;
  readonly oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai';
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined;
  getActive(): ProviderConfig | undefined;
  getPreset(id: string): PresetConfig | undefined;
}

export interface OauthStore {
  get(tokenRef: string): string;
}

export interface ModelHandle {
  readonly modelSlug: string;
  readonly api: 'openai-completions';
  readonly model: any;           // the constructed pi-ai Model object
  readonly apiKey: string;         // resolved from profile (env or manual)
}

export function getModelHandle(
  profile: ProviderConfig,
  modelSlug: string,
  presetLookup: (id: string) => PresetConfig | undefined,
  _oauthStore?: OauthStore,
): ModelHandle {
  const preset = profile.kind === 'preset' && profile.presetId
    ? presetLookup(profile.presetId)
    : undefined;

  // OAuth branch — stub in P5-1, real in P5-5
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    throw new Error(
      'OAuthNotYetSupported: model-handle OAuth dispatch is not yet supported',
    );
  }

  // API-key path
  const apiKey = profile.apiKeySource === 'env'
    ? (profile.apiKeyEnv ? process.env[profile.apiKeyEnv] : '') ?? ''
    : profile.apiKey;

  let model: any = undefined;
  if (profile.kind === 'preset' && profile.presetId) {
    model = piGetModel(profile.presetId as any, modelSlug);
  }

  if (model) {
    model = {
      ...model,
      api: 'openai-completions',
      baseUrl: profile.baseURL,
    };
  } else {
    model = {
      id: modelSlug,
      name: modelSlug,
      api: 'openai-completions',
      provider: profile.presetId ?? 'custom',
      baseUrl: profile.baseURL,
      reasoning: false,
      input: ['text'],
      cost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
      contextWindow: 128000,
      maxTokens: 4096,
    };
  }

  return {
    modelSlug,
    api: 'openai-completions',
    model,
    apiKey,
  };
}
