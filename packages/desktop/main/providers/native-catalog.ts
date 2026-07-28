/**
 * Provider-native model catalog fetchers (Task 1B).
 * OpenAI / xAI: Bearer GET …/models
 * Anthropic: API-key or Claude OAuth auth + anthropic-version + pagination
 * Custom/proxy: trim base + /models (no forced /v1)
 */
import type {
  CatalogErrorCategory,
  CatalogResult,
} from '../../shared/catalog-types'
import type { ProviderTransportId } from '../../shared/provider-ids'
import { classifyCatalogError } from './catalog-errors'
import { enrichLiveModels, manifestFallbackDescriptors } from './model-manifest'

export const ANTHROPIC_VERSION = '2023-06-01'
export const ANTHROPIC_MAX_PAGES = 50
export const ANTHROPIC_OAUTH_BETA =
  'claude-code-20250219,oauth-2025-04-20'
export const ANTHROPIC_OAUTH_USER_AGENT = 'claude-cli/2.1.75'

/** Official OpenAI / xAI / Anthropic: ensure `/v1` exactly once before `/models`. */
export function modelsEndpointUrlOfficial(baseURL: string): string {
  const base = baseURL.replace(/\/+$/, '')
  if (/\/v1$/i.test(base)) return `${base}/models`
  return `${base}/v1/models`
}

/**
 * Generic/custom proxy: only strip trailing slashes and append `/models`.
 * Does NOT inject `/v1` (e.g. `https://proxy.example/api/openai` → `.../api/openai/models`).
 */
export function modelsEndpointUrlGeneric(baseURL: string): string {
  const base = baseURL.replace(/\/+$/, '')
  return `${base}/models`
}

/** @deprecated Prefer modelsEndpointUrlOfficial / modelsEndpointUrlGeneric. */
export function modelsEndpointUrl(baseURL: string): string {
  return modelsEndpointUrlOfficial(baseURL)
}

export type LiveFetchOk = {
  readonly ok: true
  readonly slugs: string[]
  readonly latencyMs: number
}

export type LiveFetchErr = {
  readonly ok: false
  readonly error: string
  readonly errorCategory: CatalogErrorCategory
  readonly latencyMs: number
}

export type LiveFetchResult = LiveFetchOk | LiveFetchErr

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 200)
  } catch {
    return '(no body)'
  }
}

export async function fetchOpenaiLikeModels(input: {
  readonly baseURL: string
  readonly apiKey: string
  readonly signal?: AbortSignal
  /** default official (/v1 once); generic = custom proxy (no forced /v1) */
  readonly urlMode?: 'official' | 'generic'
}): Promise<LiveFetchResult> {
  const startedAt = Date.now()
  const url =
    input.urlMode === 'generic'
      ? modelsEndpointUrlGeneric(input.baseURL)
      : modelsEndpointUrlOfficial(input.baseURL)
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (input.apiKey && input.apiKey !== '***') {
      headers.Authorization = `Bearer ${input.apiKey}`
    }
    const response = await fetch(url, {
      method: 'GET',
      headers,
      ...(input.signal ? { signal: input.signal } : {}),
    })
    const latencyMs = Date.now() - startedAt
    if (!response.ok) {
      const body = await safeReadText(response)
      return {
        ok: false,
        error: `HTTP ${response.status}: ${body}`,
        errorCategory: classifyCatalogError({ status: response.status, body }),
        latencyMs,
      }
    }
    let body: { data?: ReadonlyArray<{ id?: string }> }
    try {
      body = (await response.json()) as { data?: ReadonlyArray<{ id?: string }> }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      return {
        ok: false,
        error: `JSON decode failed: ${message}`,
        errorCategory: 'protocol',
        latencyMs,
      }
    }
    if (!Array.isArray(body.data)) {
      return {
        ok: false,
        error: 'response shape invalid: missing `data` array',
        errorCategory: 'protocol',
        latencyMs,
      }
    }
    const slugs = body.data
      .map((entry) => entry?.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
    return { ok: true, slugs, latencyMs }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const aborted =
      (typeof e === 'object' && e !== null && 'name' in e && (e as { name: string }).name === 'AbortError')
      || /aborted/i.test(message)
    return {
      ok: false,
      error: message,
      errorCategory: classifyCatalogError({ networkError: e, aborted }),
      latencyMs: Date.now() - startedAt,
    }
  }
}

interface AnthropicModelsPage {
  readonly data?: ReadonlyArray<{ readonly id?: string }>
  readonly has_more?: boolean
  readonly last_id?: string
}

export async function fetchAnthropicModels(input: {
  readonly baseURL: string
  readonly apiKey: string
  readonly authMode?: 'api_key' | 'oauth'
  readonly signal?: AbortSignal
  readonly maxPages?: number
}): Promise<LiveFetchResult> {
  const startedAt = Date.now()
  const base = modelsEndpointUrlOfficial(input.baseURL)
  const slugs: string[] = []
  let afterId: string | undefined
  let pages = 0
  const maxPages = input.maxPages ?? ANTHROPIC_MAX_PAGES

  try {
    while (pages < maxPages) {
      pages += 1
      const url = afterId
        ? `${base}?after_id=${encodeURIComponent(afterId)}`
        : base
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'anthropic-version': ANTHROPIC_VERSION,
      }
      if (input.apiKey && input.apiKey !== '***') {
        if (input.authMode === 'oauth') {
          headers.Authorization = `Bearer ${input.apiKey}`
          headers['anthropic-beta'] = ANTHROPIC_OAUTH_BETA
          headers['user-agent'] = ANTHROPIC_OAUTH_USER_AGENT
          headers['x-app'] = 'cli'
          headers['anthropic-dangerous-direct-browser-access'] = 'true'
        } else {
          headers['x-api-key'] = input.apiKey
        }
      }
      const response = await fetch(url, {
        method: 'GET',
        headers,
        ...(input.signal ? { signal: input.signal } : {}),
      })
      if (!response.ok) {
        const body = await safeReadText(response)
        return {
          ok: false,
          error: `HTTP ${response.status}: ${body}`,
          errorCategory: classifyCatalogError({ status: response.status, body }),
          latencyMs: Date.now() - startedAt,
        }
      }
      let page: AnthropicModelsPage
      try {
        page = (await response.json()) as AnthropicModelsPage
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        return {
          ok: false,
          error: `JSON decode failed: ${message}`,
          errorCategory: 'protocol',
          latencyMs: Date.now() - startedAt,
        }
      }
      if (!Array.isArray(page.data)) {
        return {
          ok: false,
          error: 'response shape invalid: missing `data` array',
          errorCategory: 'protocol',
          latencyMs: Date.now() - startedAt,
        }
      }
      for (const entry of page.data) {
        if (typeof entry?.id === 'string' && entry.id.length > 0) {
          slugs.push(entry.id)
        }
      }
      if (!page.has_more) {
        return { ok: true, slugs, latencyMs: Date.now() - startedAt }
      }
      const next =
        typeof page.last_id === 'string' && page.last_id.length > 0
          ? page.last_id
          : page.data[page.data.length - 1]?.id
      if (typeof next !== 'string' || next.length === 0) {
        return {
          ok: false,
          error: 'Anthropic pagination incomplete: has_more without cursor',
          errorCategory: 'protocol',
          latencyMs: Date.now() - startedAt,
        }
      }
      if (next === afterId) {
        return {
          ok: false,
          error: 'Anthropic pagination incomplete: repeated cursor',
          errorCategory: 'protocol',
          latencyMs: Date.now() - startedAt,
        }
      }
      afterId = next
    }
    // Exited because page cap reached while has_more was still true.
    return {
      ok: false,
      error: `Anthropic pagination incomplete: exceeded max pages (${maxPages}) with has_more`,
      errorCategory: 'protocol',
      latencyMs: Date.now() - startedAt,
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const aborted =
      (typeof e === 'object' && e !== null && 'name' in e && (e as { name: string }).name === 'AbortError')
      || /aborted/i.test(message)
    return {
      ok: false,
      error: message,
      errorCategory: classifyCatalogError({ networkError: e, aborted }),
      latencyMs: Date.now() - startedAt,
    }
  }
}

export function buildLiveCatalogResult(input: {
  readonly providerId: string
  readonly transport: ProviderTransportId
  readonly live: LiveFetchResult
}): CatalogResult {
  if (input.live.ok) {
    return {
      status: 'live',
      models: enrichLiveModels(input.providerId, input.live.slugs, input.transport),
      latencyMs: input.live.latencyMs,
    }
  }
  const fallback = manifestFallbackDescriptors(input.providerId)
  if (fallback.length > 0) {
    return {
      status: 'fallback',
      models: fallback,
      warnings: [
        `Live catalog failed (${input.live.errorCategory}): ${input.live.error}. Showing manifest fallback.`,
      ],
      errorCategory: input.live.errorCategory,
      error: input.live.error,
      latencyMs: input.live.latencyMs,
    }
  }
  return {
    status: 'failure',
    models: [],
    errorCategory: input.live.errorCategory,
    error: input.live.error,
    warnings: [`Live catalog failed (${input.live.errorCategory}): ${input.live.error}`],
    latencyMs: input.live.latencyMs,
  }
}
