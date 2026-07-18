/**
 * Legacy OpenAI-shaped slug fetcher.
 * Task 1B: thin wrapper over native-catalog for call sites that still expect
 * `{ ok, slugs }` — adapter path uses native-catalog + CatalogResult directly.
 */
import type { ProviderProfile } from '../../shared/ipc-contract'
import { fetchOpenaiLikeModels } from './native-catalog'

export type FetchUpstreamModelsResult =
  | { readonly ok: true; readonly slugs: string[]; readonly latencyMs: number }
  | { readonly ok: false; readonly error: string; readonly latencyMs: number }

export async function fetchUpstreamModels(
  profile: ProviderProfile,
  signal?: AbortSignal,
): Promise<FetchUpstreamModelsResult> {
  const result = await fetchOpenaiLikeModels({
    baseURL: profile.baseURL,
    apiKey: profile.apiKey,
    ...(signal ? { signal } : {}),
  })
  if (result.ok) {
    return { ok: true, slugs: result.slugs, latencyMs: result.latencyMs }
  }
  return { ok: false, error: result.error, latencyMs: result.latencyMs }
}
