import type { ProviderProfile } from '../../shared/ipc-contract'

interface OpenAiModelsResponse {
  readonly object?: 'list'
  readonly data?: ReadonlyArray<{ readonly id: string }>
}

export type FetchUpstreamModelsResult =
  | { readonly ok: true; readonly slugs: string[]; readonly latencyMs: number }
  | { readonly ok: false; readonly error: string; readonly latencyMs: number }

export async function fetchUpstreamModels(
  profile: ProviderProfile,
  signal?: AbortSignal,
): Promise<FetchUpstreamModelsResult> {
  const startedAt = Date.now()
  const baseURL = profile.baseURL.replace(/\/$/, '')
  const url = `${baseURL}/models`
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (profile.apiKey && profile.apiKey !== '***') {
      headers.Authorization = `Bearer ${profile.apiKey}`
    }
    const response = await fetch(url, {
      method: 'GET',
      headers,
      ...(signal ? { signal } : {}),
    })
    const latencyMs = Date.now() - startedAt
    if (!response.ok) {
      return {
        ok: false,
        error: `HTTP ${response.status}: ${await safeReadText(response)}`,
        latencyMs,
      }
    }
    const body = (await response.json()) as OpenAiModelsResponse
    if (!Array.isArray(body.data)) {
      return { ok: false, error: 'response shape invalid: missing `data` array', latencyMs }
    }
    const slugs = body.data
      .map((entry) => entry?.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
    return { ok: true, slugs, latencyMs }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      latencyMs: Date.now() - startedAt,
    }
  }
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 200)
  } catch {
    return '(no body)'
  }
}
