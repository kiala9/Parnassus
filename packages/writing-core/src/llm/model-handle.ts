/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1 only supports the API-key path through pi-ai.
 * OAuth branch is stubbed to throw; P5-5 fills it in.
 */

import { getModel as piGetModel } from '@earendil-works/pi-ai';
import type { Model } from '@earendil-works/pi-ai';

/** pi-ai Model<'openai-completions'> — what our handle returns regardless of the
 * builtin provider it queried. We force the OpenAI Chat Completions endpoint for
 * all our profiles because that's the universal OpenAI-compat protocol. */
type OpenAiCompatModel = Model<'openai-completions'>;

/** Widened signature: pi-ai's generic getModel scopes modelId to keyof MODELS[TProvider],
 * but we accept arbitrary (provider, modelId) strings from user-configured profiles.
 * Unknown combinations return undefined and we fall through to manual construction. */
type LooseGetModel = (
  provider: string,
  modelId: string,
) => Model<'openai-responses' | 'openai-completions' | string> | undefined;
const looseGetModel = piGetModel as unknown as LooseGetModel;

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
  readonly model: OpenAiCompatModel;
  readonly apiKey: string;          // resolved from profile (env or manual)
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

  // pi-ai's KnownProvider type is a closed literal union of pi-ai's 32 builtin
  // provider names. Our PRESET_CATALOG ids ('alibaba', 'aihubmix', 'gemini', etc)
  // are runtime user input and may not be in that union — for unknown ids,
  // piGetModel returns undefined and we fall through to manual construction.
  // Using the looseGetModel widened cast (file-level): worst case pi-ai sees a
  // string that misses its registry, which is the no-op case we explicitly handle.
  const piHit =
    profile.kind === 'preset' && profile.presetId
      ? looseGetModel(profile.presetId, modelSlug)
      : undefined;

  // Force api='openai-completions' (universal OpenAI Chat Completions) and
  // override baseUrl from the user's profile (proxy support). pi-ai's openai
  // builtin defaults to 'openai-responses' which is wrong for compat proxies.
  const model: OpenAiCompatModel = piHit
    ? {
        ...piHit,
        api: 'openai-completions',
        baseUrl: profile.baseURL,
      }
    : {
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

  return {
    modelSlug,
    api: 'openai-completions',
    model,
    apiKey,
  };
}
