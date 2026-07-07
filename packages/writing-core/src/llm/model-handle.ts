/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1: API-key path through pi-ai (openai-completions).
 * P5-5: OAuth Codex dispatch added (openai-codex-responses transport).
 * Anthropic provider: OAuth + API-key route through anthropic-messages.
 */

import { getModel as piGetModel } from '@earendil-works/pi-ai';
import type { Model } from '@earendil-works/pi-ai';
import { applyReasoningOverride } from './reasoning-overrides.js';

/**
 * Union of API transports we return from getModelHandle:
 *   - 'openai-completions': universal OpenAI Chat Completions (API-key path)
 *   - 'openai-responses': OpenAI Responses API
 *   - 'openai-codex-responses': ChatGPT backend Codex Responses API (OAuth path)
 *   - 'anthropic-messages': Anthropic native Messages API
 */
type OpenAiCompatModel =
  | Model<'openai-completions'>
  | Model<'openai-responses'>
  | Model<'openai-codex-responses'>;
type AnyModelHandleModel = OpenAiCompatModel | Model<'anthropic-messages'>;

type OAuthProviderKey = 'openai-codex' | 'anthropic' | 'github-copilot' | 'vertex-ai';

/** P5-5: OAuth credentials shape (matches pi-ai's @./oauth OAuthCredentials). */
export interface OauthCredentials {
  refresh: string;
  access: string;
  expires: number;
  [key: string]: unknown;
}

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
  /**
   * Ship4 B4 (E22): custom-provider request/stream dialect. Absent ⇒
   * 'openai-chat' (the historical behaviour — zero migration for existing
   * profiles). Preset profiles ignore it: the pi-ai registry owns their
   * dialect. Deliberately thin — no auto-detection, no per-model override.
   */
  readonly transport?: 'openai-chat' | 'anthropic' | 'openai-responses';
}

export interface PresetConfig {
  readonly id: string;
  readonly oauthProviderKey?: OAuthProviderKey;
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined;
  getActive(): ProviderConfig | undefined;
  getPreset(id: string): PresetConfig | undefined;
}

/**
 * P5-5: minimal OauthStore contract that getModelHandle + pi-runner
 * call. Real implementation lives in packages/desktop/main/oauth/
 * oauth-store.ts; keeping the contract narrow here avoids dragging
 * Electron's safeStorage into writing-core's runtime.
 */
export interface OauthStore {
  /** Return decrypted credentials for the ref, or undefined if missing. */
  get(tokenRef: string): OauthCredentials | undefined;
  /**
   * P5-5 T7: refresh the access token (delegates to pi-ai's refresh
   * for the provider, persists updated credentials, returns new
   * access token). Called by pi-runner on 401 responses to retry once.
   */
  refresh(tokenRef: string): Promise<string>;
}

export interface ModelHandle {
  readonly modelSlug: string;
  /** API transport used by pi-runner to dispatch via `pi.complete({api, ...})`. */
  readonly api: 'openai-completions' | 'openai-responses' | 'openai-codex-responses' | 'anthropic-messages';
  readonly model: AnyModelHandleModel;
  readonly apiKey: string;          // resolved from profile (env / manual / OAuth access token)
  /** P5-5: OAuth metadata when dispatched through the OAuth branch (else undefined). */
  readonly oauth?: {
    readonly providerKey: OAuthProviderKey;
    readonly tokenRef: string;
  };
}

export function getModelHandle(
  profile: ProviderConfig,
  modelSlug: string,
  presetLookup: (id: string) => PresetConfig | undefined,
  oauthStore?: OauthStore,
): ModelHandle {
  const preset = profile.kind === 'preset' && profile.presetId
    ? presetLookup(profile.presetId)
    : undefined;

  // P5-5: OAuth Codex branch — when profile says useOauth, has a token
  // ref, and the preset declares an oauthProviderKey, dispatch via
  // pi-ai's openai-codex-responses transport using the OAuth access
  // token as Bearer. pi-runner's 401 hook (P5-5 T7) handles refresh.
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    if (!oauthStore) {
      throw new Error(
        'OAuthMissingStore: getModelHandle called for OAuth profile without an OauthStore',
      );
    }
    const credentials = oauthStore.get(profile.oauthTokenRef);
    if (!credentials) {
      throw new Error(
        `OAuthMissingToken: no credentials persisted for oauthTokenRef ${profile.oauthTokenRef}`,
      );
    }
    // Defensive: custom providers cannot reach this branch (no preset),
    // but assert for clarity in case caller mis-narrows.
    if (profile.kind !== 'preset') {
      throw new Error('OAuthUnsupportedPreset: OAuth dispatch requires preset profile');
    }
    // pi-ai's MODELS catalog is keyed by `provider` (e.g. 'openai-codex'),
    // NOT by `api` (e.g. 'openai-codex-responses'). preset.oauthProviderKey
    // IS the provider key. Use it directly.
    const piHit = looseGetModel(preset.oauthProviderKey, modelSlug);
    if (!piHit) {
      throw new Error(
        `OAuthUnknownModel: ${preset.oauthProviderKey} has no model ${modelSlug}`,
      );
    }
    const OAUTH_APIS = ['openai-codex-responses', 'anthropic-messages'] as const;
    if (!OAUTH_APIS.includes(piHit.api as (typeof OAUTH_APIS)[number])) {
      throw new Error(
        `OAuthUnsupportedApi: ${preset.oauthProviderKey}/${modelSlug} resolved to ${piHit.api}`,
      );
    }
    return {
      modelSlug,
      api: piHit.api as ModelHandle['api'],
      model: piHit as AnyModelHandleModel,
      apiKey: credentials.access,  // sk-ant-oat... for anthropic; refreshed by pi-runner on 401
      oauth: {
        providerKey: preset.oauthProviderKey,
        tokenRef: profile.oauthTokenRef,
      },
    };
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
  const piHitRaw =
    profile.kind === 'preset' && profile.presetId
      ? looseGetModel(profile.presetId, modelSlug)
      : undefined;
  const piHit =
    piHitRaw && profile.presetId
      ? applyReasoningOverride(profile.presetId, modelSlug, piHitRaw)
      : piHitRaw;

  // Native Anthropic Messages transport (NOT openai-completions). pi-ai
  // uses x-api-key for sk-ant-api... keys; sk-ant-oat... would be OAuth (handled above).
  if (piHit?.api === 'anthropic-messages') {
    return {
      modelSlug,
      api: 'anthropic-messages',
      model: { ...piHit, baseUrl: profile.baseURL || piHit.baseUrl } as Model<'anthropic-messages'>,
      apiKey,
    };
  }

  // Ship4 B4 (E22): custom profiles may pin a non-default dialect. The
  // constructed Model's `api` decides both the request shape and the stream
  // parser inside pi-ai, so the selector is exactly this mapping.
  if (profile.kind === 'custom' && profile.transport === 'anthropic') {
    const model = {
      id: modelSlug,
      name: modelSlug,
      api: 'anthropic-messages',
      provider: 'custom',
      baseUrl: profile.baseURL,
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128000,
      maxTokens: 16384,
    } as Model<'anthropic-messages'>;
    return { modelSlug, api: 'anthropic-messages', model, apiKey };
  }
  const customApi: 'openai-completions' | 'openai-responses' =
    profile.kind === 'custom' && profile.transport === 'openai-responses'
      ? 'openai-responses'
      : 'openai-completions';

  // Force the dialect api (default: universal OpenAI Chat Completions) and
  // override baseUrl from the user's profile (proxy support). pi-ai's openai
  // builtin defaults to 'openai-responses' which is wrong for compat proxies.
  const model: OpenAiCompatModel = piHit
    ? {
        ...piHit,
        api: customApi,
        baseUrl: profile.baseURL,
      }
    : {
        id: modelSlug,
        name: modelSlug,
        api: customApi,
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
        // 16384, not 4096: this default IS the request's max_tokens when the
        // route doesn't override it, and a Chinese 3000-char chapter needs
        // ~6k+ completion tokens. The old 4096 default silently truncated
        // every custom-provider writer call at exactly 4096 (run 4c41641e /
        // 29430a74 — mistaken for a provider-side cap). Sites with a lower
        // real ceiling clamp or reject; per-route maxTokens remains the
        // override for those.
        maxTokens: 16384,
      };

  return {
    modelSlug,
    api: customApi,
    model,
    apiKey,
  };
}
