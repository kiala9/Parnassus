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
 *   - 'google-gemini-cli': Antigravity / Cloud Code Assist (compat bridge)
 */
type OpenAiCompatModel =
  | Model<'openai-completions'>
  | Model<'openai-responses'>
  | Model<'openai-codex-responses'>;
type AnyModelHandleModel =
  | OpenAiCompatModel
  | Model<'anthropic-messages'>
  | Model<'google-gemini-cli'>;

type OAuthProviderKey =
  | 'openai-codex'
  | 'anthropic'
  | 'xai'
  | 'google-antigravity'
  | 'github-copilot'
  | 'vertex-ai'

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
  readonly authMode?: 'api_key' | 'oauth';
  readonly activeOauthAccountRef?: string;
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
  /**
   * Optional P9 bridge: desktop adapters supply fixed transport /
   * metadataStatus so runtime resolution matches connection tests
   * without writing-core importing desktop.
   */
  resolveModelDescriptor?(
    providerId: string,
    modelSlug: string,
  ): RuntimeModelDescriptor | undefined;
}

/**
 * Narrow runtime descriptor passed into getModelHandle (5th arg).
 * Transport ids match desktop ProviderAdapter / ModelDescriptor.
 */
export interface RuntimeModelDescriptor {
  readonly transport:
    | 'openai-chat'
    | 'openai-responses'
    | 'anthropic-messages'
    | 'google-gemini-cli';
  readonly metadataStatus: 'complete' | 'partial';
  readonly displayName?: string;
  readonly contextWindow?: number;
  readonly maxOutput?: number;
  readonly reasoning?: boolean;
}

/**
 * P5-5 / P9: minimal OauthStore contract that getModelHandle + pi-runner
 * call. Real implementation lives in packages/desktop/main/oauth/
 * oauth-store.ts; keeping the contract narrow here avoids dragging
 * Electron's safeStorage into writing-core's runtime.
 */
export interface OauthStore {
  /** Return decrypted credentials for the ref, or undefined if missing. */
  get(tokenRef: string): OauthCredentials | undefined;
  /**
   * Refresh the access token (delegates to ProviderAdapter), persist
   * updated credentials, return the full credential object. Callers that
   * need a Bearer / JSON apiKey read `.access` or formatOauthRequestApiKey.
   */
  refresh(tokenRef: string): Promise<OauthCredentials>;
}

export interface ModelHandle {
  readonly modelSlug: string;
  /** API transport used by pi-runner to dispatch via `pi.complete({api, ...})`. */
  readonly api:
    | 'openai-completions'
    | 'openai-responses'
    | 'openai-codex-responses'
    | 'anthropic-messages'
    | 'google-gemini-cli';
  readonly model: AnyModelHandleModel;
  readonly apiKey: string;          // resolved from profile (env / manual / OAuth access token)
  /**
   * P9: unknown live OAuth models are `partial` and must omit unknown
   * reasoning/sampling options at call time.
   */
  readonly metadataStatus: 'complete' | 'partial';
  /** P5-5: OAuth metadata when dispatched through the OAuth branch (else undefined). */
  readonly oauth?: {
    readonly providerKey: OAuthProviderKey;
    readonly tokenRef: string;
  };
}

/** Fixed OAuth transport when the pinned pi registry does not know the slug. */
function fixedOauthTransport(providerKey: OAuthProviderKey): ModelHandle['api'] {
  switch (providerKey) {
    case 'anthropic':
      return 'anthropic-messages'
    case 'google-antigravity':
      return 'google-gemini-cli'
    case 'xai':
      return 'openai-responses'
    case 'openai-codex':
      return 'openai-codex-responses'
    default:
      throw new Error(
        `OAuthUnsupportedProvider: '${providerKey as string}' is deferred and must not be routed`,
      )
  }
}

export function formatOauthRequestApiKey(
  providerKey: OAuthProviderKey,
  credentials: OauthCredentials,
): string {
  if (providerKey === 'google-antigravity') {
    const projectId = typeof credentials.projectId === 'string' ? credentials.projectId : ''
    if (!projectId) {
      throw new Error('OAuthMissingProjectId: google-antigravity credentials lack projectId')
    }
    return JSON.stringify({ token: credentials.access, projectId })
  }
  return credentials.access
}

function isOauthEnabled(profile: ProviderConfig): boolean {
  if (profile.authMode === 'oauth') return true
  if (profile.authMode === 'api_key') return false
  return Boolean(profile.useOauth)
}

function oauthTokenRefOf(profile: ProviderConfig): string | undefined {
  return profile.activeOauthAccountRef ?? profile.oauthTokenRef
}

/** Map adapter transport → pi-ai ModelHandle.api (Codex OAuth remaps responses). */
export function apiFromRuntimeDescriptor(
  descriptor: RuntimeModelDescriptor,
  oauthProviderKey?: OAuthProviderKey,
): ModelHandle['api'] {
  if (oauthProviderKey === 'openai-codex' && descriptor.transport === 'openai-responses') {
    return 'openai-codex-responses'
  }
  if (descriptor.transport === 'openai-chat') return 'openai-completions'
  return descriptor.transport
}

export function getModelHandle(
  profile: ProviderConfig,
  modelSlug: string,
  presetLookup: (id: string) => PresetConfig | undefined,
  oauthStore?: OauthStore,
  runtimeDescriptor?: RuntimeModelDescriptor,
): ModelHandle {
  const preset = profile.kind === 'preset' && profile.presetId
    ? presetLookup(profile.presetId)
    : undefined;

  // P9: OAuth branch — authMode (canonical) or legacy useOauth projection.
  // Unknown live slugs resolve as partial models with the provider's fixed
  // transport (no OAuthUnknownModel hard reject).
  const tokenRef = oauthTokenRefOf(profile)
  if (isOauthEnabled(profile)) {
    if (!tokenRef) {
      throw new Error(
        'OAuthMissingAccountRef: authMode oauth requires activeOauthAccountRef',
      )
    }
    if (!preset?.oauthProviderKey) {
      // Legacy: useOauth on a non-OAuth preset still falls through to API-key.
      if (profile.authMode === 'oauth') {
        throw new Error(
          `OAuthUnsupportedPreset: preset '${profile.presetId ?? profile.id}' has no oauthProviderKey`,
        )
      }
    } else {
    if (!oauthStore) {
      throw new Error(
        'OAuthMissingStore: getModelHandle called for OAuth profile without an OauthStore',
      );
    }
    const credentials = oauthStore.get(tokenRef);
    if (!credentials) {
      throw new Error(
        `OAuthMissingToken: no credentials persisted for oauthTokenRef ${tokenRef}`,
      );
    }
    if (profile.kind !== 'preset') {
      throw new Error('OAuthUnsupportedPreset: OAuth dispatch requires preset profile');
    }
    const providerKey = preset.oauthProviderKey
    const piHit = looseGetModel(providerKey, modelSlug);
    const api = runtimeDescriptor
      ? apiFromRuntimeDescriptor(runtimeDescriptor, providerKey)
      : piHit
        ? (piHit.api as ModelHandle['api'])
        : fixedOauthTransport(providerKey)
    const allowed = new Set<ModelHandle['api']>([
      'openai-codex-responses',
      'anthropic-messages',
      'openai-responses',
      'google-gemini-cli',
    ])
    if (!allowed.has(api)) {
      throw new Error(
        `OAuthUnsupportedApi: ${providerKey}/${modelSlug} resolved to ${api}`,
      );
    }
    const model: AnyModelHandleModel = piHit
      ? ({ ...piHit, api } as AnyModelHandleModel)
      : ({
          id: modelSlug,
          name: runtimeDescriptor?.displayName ?? modelSlug,
          api,
          provider: providerKey === 'google-antigravity' ? 'google-antigravity' : providerKey,
          baseUrl: profile.baseURL || '',
          reasoning: runtimeDescriptor?.reasoning ?? false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: runtimeDescriptor?.contextWindow ?? 128000,
          maxTokens: runtimeDescriptor?.maxOutput ?? 16384,
        } as AnyModelHandleModel)
    return {
      modelSlug,
      api,
      model,
      apiKey: formatOauthRequestApiKey(providerKey, credentials),
      metadataStatus: runtimeDescriptor?.metadataStatus
        ?? (piHit ? 'complete' : 'partial'),
      oauth: {
        providerKey,
        tokenRef,
      },
    };
    }
  }

  // API-key path
  const apiKey = profile.apiKeySource === 'env'
    ? (profile.apiKeyEnv ? process.env[profile.apiKeyEnv] : '') ?? ''
    : profile.apiKey;

  // P9: when desktop supplies a RuntimeModelDescriptor, honor its fixed
  // transport (e.g. xAI → openai-responses) instead of pi-registry fallthrough
  // to openai-completions. Never pass oauthProviderKey here — Codex remap is
  // OAuth-branch only (API-key openai must stay openai-responses).
  if (runtimeDescriptor) {
    if (runtimeDescriptor.transport === 'google-gemini-cli') {
      throw new Error(
        'OAuthRequired: google-gemini-cli transport requires Antigravity OAuth (api_key unsupported)',
      )
    }
    const api = apiFromRuntimeDescriptor(runtimeDescriptor)
    const piHitRaw =
      profile.kind === 'preset' && profile.presetId
        ? looseGetModel(profile.presetId, modelSlug)
        : undefined
    const piHit =
      piHitRaw && profile.presetId
        ? applyReasoningOverride(profile.presetId, modelSlug, piHitRaw)
        : piHitRaw
    if (api === 'anthropic-messages') {
      const model = (piHit?.api === 'anthropic-messages'
        ? { ...piHit, baseUrl: profile.baseURL || piHit.baseUrl }
        : {
            id: modelSlug,
            name: runtimeDescriptor.displayName ?? modelSlug,
            api: 'anthropic-messages',
            provider: profile.presetId ?? 'custom',
            baseUrl: profile.baseURL,
            reasoning: runtimeDescriptor.reasoning ?? false,
            input: ['text'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: runtimeDescriptor.contextWindow ?? 128000,
            maxTokens: runtimeDescriptor.maxOutput ?? 16384,
          }) as Model<'anthropic-messages'>
      return {
        modelSlug,
        api: 'anthropic-messages',
        model,
        apiKey,
        metadataStatus: runtimeDescriptor.metadataStatus,
      }
    }
    const model: OpenAiCompatModel = piHit
      ? {
          ...piHit,
          api: api as OpenAiCompatModel['api'],
          baseUrl: profile.baseURL || piHit.baseUrl,
        }
      : {
          id: modelSlug,
          name: runtimeDescriptor.displayName ?? modelSlug,
          api: api as OpenAiCompatModel['api'],
          provider: profile.presetId ?? 'custom',
          baseUrl: profile.baseURL,
          reasoning: runtimeDescriptor.reasoning ?? false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: runtimeDescriptor.contextWindow ?? 128000,
          maxTokens: runtimeDescriptor.maxOutput ?? 16384,
        }
    return {
      modelSlug,
      api: api as OpenAiCompatModel['api'],
      model,
      apiKey,
      metadataStatus: runtimeDescriptor.metadataStatus,
    }
  }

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
      metadataStatus: 'complete',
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
    return {
      modelSlug,
      api: 'anthropic-messages',
      model,
      apiKey,
      metadataStatus: 'partial',
    };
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
    metadataStatus: piHit ? 'complete' : 'partial',
  };
}
