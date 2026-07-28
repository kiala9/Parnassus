import type {
  CatalogErrorCategory,
  CatalogResult,
  ModelDescriptor,
} from '../../shared/catalog-types'
import type { ModelEntry, PresetProvider } from '../../shared/ipc-contract'
import type { ReasoningEffort } from '../../shared/session'
import { classifyCatalogError } from './catalog-errors'

export const OPENAI_CODEX_CHATGPT_BACKEND_URL = 'https://chatgpt.com/backend-api'

/**
 * Muses only consumes the stable subset of the Codex model-catalog schema
 * (slug/name/visibility/reasoning/context/modalities). This version is sent so
 * the backend can omit entries that require a newer catalog protocol.
 */
export const OPENAI_CODEX_MODELS_CLIENT_VERSION = '0.144.1'
const OPENAI_CODEX_MODELS_TIMEOUT_MS = 5_000

const OPENAI_CODEX_DEPRECATED_MODEL_SLUGS = new Set([
  'codex-mini-latest',
  'gpt-5-codex',
  'gpt-5.1',
  'gpt-5.1-codex',
  'gpt-5.1-codex-max',
  'gpt-5.1-codex-mini',
  'gpt-5.2',
  'gpt-5.2-codex',
  'gpt-5.3-codex',
])

interface OpenaiCodexFallbackDefinition {
  readonly slug: string
  readonly name: string
  readonly reasoningEfforts: readonly ReasoningEffort[]
  readonly inputModalities: readonly ('text' | 'image')[]
}

/**
 * Offline fallback only. Live ChatGPT OAuth availability comes from
 * `/backend-api/codex/models`; this list must never be unioned with that result.
 */
const OPENAI_CODEX_FALLBACK_DEFINITIONS: readonly OpenaiCodexFallbackDefinition[] = [
  {
    slug: 'gpt-5.6-sol',
    name: 'GPT-5.6 Sol',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    inputModalities: ['text', 'image'],
  },
  {
    slug: 'gpt-5.6-terra',
    name: 'GPT-5.6 Terra',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    inputModalities: ['text', 'image'],
  },
  {
    slug: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    inputModalities: ['text', 'image'],
  },
  {
    slug: 'gpt-5.5',
    name: 'GPT-5.5',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    inputModalities: ['text', 'image'],
  },
  {
    slug: 'gpt-5.3-codex-spark',
    name: 'GPT-5.3 Codex Spark',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    inputModalities: ['text'],
  },
  {
    slug: 'gpt-5.4',
    name: 'GPT-5.4',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    inputModalities: ['text', 'image'],
  },
  {
    slug: 'gpt-5.4-mini',
    name: 'GPT-5.4 Mini',
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    inputModalities: ['text', 'image'],
  },
]

const REMOTE_REASONING_EFFORTS = new Set<ReasoningEffort>([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

type ModelModality =
  NonNullable<NonNullable<ModelEntry['profile']>['inputModalities']>[number]
const REMOTE_MODALITIES = new Set<ModelModality>([
  'text',
  'image',
  'audio',
  'video',
  'pdf',
])

interface OpenaiCodexRemoteModel {
  readonly slug: string
  readonly displayName: string
  readonly contextWindow?: number
  readonly reasoningEfforts: readonly ReasoningEffort[]
  readonly inputModalities: readonly ModelModality[]
}

export type OpenaiCodexModelsFetchResult =
  | {
      readonly ok: true
      readonly models: readonly OpenaiCodexRemoteModel[]
      readonly latencyMs: number
    }
  | {
      readonly ok: false
      readonly error: string
      readonly errorCategory: CatalogErrorCategory
      readonly latencyMs: number
    }

function fallbackDefinitionToModelEntry(
  definition: OpenaiCodexFallbackDefinition,
): ModelEntry {
  return {
    slug: definition.slug,
    name: definition.name,
    enabled: true,
    capabilities: [
      '推理',
      '工具',
      ...(definition.inputModalities.includes('image') ? ['视觉'] : []),
    ],
    profile: {
      reasoningEfforts: [...definition.reasoningEfforts],
      inputModalities: [...definition.inputModalities],
      outputModalities: ['text'],
    },
    metadataStatus: 'complete',
  }
}

export function openaiCodexFallbackModels(): ModelEntry[] {
  return OPENAI_CODEX_FALLBACK_DEFINITIONS.map(fallbackDefinitionToModelEntry)
}

function modelEntryToDescriptor(
  model: ModelEntry,
  source: ModelDescriptor['source'],
): ModelDescriptor {
  return {
    provider: 'openai',
    slug: model.slug,
    displayName: model.name,
    transport: 'openai-responses',
    ...(model.profile?.contextTokens !== undefined
      ? { contextWindow: model.profile.contextTokens }
      : {}),
    ...(model.profile?.maxOutputTokens !== undefined
      ? { maxOutput: model.profile.maxOutputTokens }
      : {}),
    reasoning: (model.profile?.reasoningEfforts?.length ?? 0) > 0,
    ...(model.profile?.adaptiveThinking !== undefined
      ? { adaptiveThinking: model.profile.adaptiveThinking }
      : {}),
    ...(model.profile?.inputModalities
      ? {
          modalities: {
            input: [...model.profile.inputModalities],
            output: [...(model.profile.outputModalities ?? ['text'])],
          },
        }
      : {}),
    ...(model.capabilities ? { capabilities: [...model.capabilities] } : {}),
    ...(model.profile?.reasoningEfforts
      ? { reasoningEfforts: [...model.profile.reasoningEfforts] }
      : {}),
    metadataStatus: model.metadataStatus ?? 'complete',
    source,
  }
}

export function openaiCodexFallbackDescriptors(): ModelDescriptor[] {
  return openaiCodexFallbackModels().map((model) =>
    modelEntryToDescriptor(model, 'manifest'),
  )
}

export function isDeprecatedOpenaiCodexModelSlug(slug: string): boolean {
  return OPENAI_CODEX_DEPRECATED_MODEL_SLUGS.has(slug)
}

export function openaiCodexModelsEndpointUrl(
  baseURL: string,
  clientVersion = OPENAI_CODEX_MODELS_CLIENT_VERSION,
): string {
  const base = baseURL.replace(/\/+$/, '')
  const path = /\/codex$/i.test(base) ? `${base}/models` : `${base}/codex/models`
  return `${path}?client_version=${encodeURIComponent(clientVersion)}`
}

function decodeJwtPayload(token: string): Record<string, unknown> | undefined {
  const payload = token.split('.')[1]
  if (!payload) return undefined
  try {
    const decoded = Buffer.from(payload, 'base64url').toString('utf8')
    const parsed = JSON.parse(decoded) as unknown
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function chatGptAccountId(token: string): string | undefined {
  const payload = decodeJwtPayload(token)
  const authClaim = payload?.['https://api.openai.com/auth']
  if (typeof authClaim !== 'object' || authClaim === null) return undefined
  const accountId = (authClaim as Record<string, unknown>)['chatgpt_account_id']
  return typeof accountId === 'string' && accountId.length > 0
    ? accountId
    : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

function parseReasoningEfforts(value: unknown): ReasoningEffort[] {
  if (!Array.isArray(value)) return []
  const efforts: ReasoningEffort[] = []
  const seen = new Set<ReasoningEffort>()
  for (const item of value) {
    const effort = asRecord(item)?.effort
    if (
      typeof effort === 'string'
      && REMOTE_REASONING_EFFORTS.has(effort as ReasoningEffort)
      && !seen.has(effort as ReasoningEffort)
    ) {
      seen.add(effort as ReasoningEffort)
      efforts.push(effort as ReasoningEffort)
    }
  }
  return efforts
}

function parseModalities(value: unknown): ModelModality[] {
  if (!Array.isArray(value)) return ['text']
  const modalities = value.filter(
    (item): item is ModelModality =>
      typeof item === 'string' && REMOTE_MODALITIES.has(item as ModelModality),
  )
  return modalities.length > 0 ? [...new Set(modalities)] : ['text']
}

function parseRemoteModels(body: unknown): OpenaiCodexRemoteModel[] | undefined {
  const rawModels = asRecord(body)?.models
  if (!Array.isArray(rawModels)) return undefined

  const models: OpenaiCodexRemoteModel[] = []
  const seen = new Set<string>()
  for (const rawModel of rawModels) {
    const model = asRecord(rawModel)
    const slug = model?.slug
    // Match the official Codex picker: only `visibility: list` is selectable.
    if (
      typeof slug !== 'string'
      || slug.length === 0
      || model?.visibility !== 'list'
      || isDeprecatedOpenaiCodexModelSlug(slug)
      || seen.has(slug)
    ) {
      continue
    }
    seen.add(slug)
    const displayName =
      typeof model.display_name === 'string' && model.display_name.length > 0
        ? model.display_name
        : slug
    const contextWindow =
      positiveNumber(model.context_window) ?? positiveNumber(model.max_context_window)
    models.push({
      slug,
      displayName,
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      reasoningEfforts: parseReasoningEfforts(model.supported_reasoning_levels),
      inputModalities: parseModalities(model.input_modalities),
    })
  }
  return models
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 200)
  } catch {
    return '(no body)'
  }
}

export async function fetchOpenaiCodexModels(input: {
  readonly apiKey: string
  readonly baseURL?: string
  readonly clientVersion?: string
  readonly signal?: AbortSignal
}): Promise<OpenaiCodexModelsFetchResult> {
  const startedAt = Date.now()
  const url = openaiCodexModelsEndpointUrl(
    input.baseURL ?? OPENAI_CODEX_CHATGPT_BACKEND_URL,
    input.clientVersion,
  )
  const headers: Record<string, string> = {
    Accept: 'application/json',
    originator: 'pi',
  }
  if (input.apiKey && input.apiKey !== '***') {
    headers.Authorization = `Bearer ${input.apiKey}`
    const accountId = chatGptAccountId(input.apiKey)
    if (accountId) headers['chatgpt-account-id'] = accountId
  }

  const requestController = new AbortController()
  const forwardAbort = () => requestController.abort()
  if (input.signal?.aborted) forwardAbort()
  else input.signal?.addEventListener('abort', forwardAbort, { once: true })
  const timeoutId = setTimeout(() => requestController.abort(), OPENAI_CODEX_MODELS_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: requestController.signal,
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

    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      return {
        ok: false,
        error: `JSON decode failed: ${error instanceof Error ? error.message : String(error)}`,
        errorCategory: 'protocol',
        latencyMs,
      }
    }
    const models = parseRemoteModels(body)
    if (!models) {
      return {
        ok: false,
        error: 'response shape invalid: missing `models` array',
        errorCategory: 'protocol',
        latencyMs,
      }
    }
    return { ok: true, models, latencyMs }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const aborted =
      (typeof error === 'object'
        && error !== null
        && 'name' in error
        && (error as { name: string }).name === 'AbortError')
      || /aborted/i.test(message)
    return {
      ok: false,
      error: message,
      errorCategory: classifyCatalogError({ networkError: error, aborted }),
      latencyMs: Date.now() - startedAt,
    }
  } finally {
    clearTimeout(timeoutId)
    input.signal?.removeEventListener('abort', forwardAbort)
  }
}

function remoteModelToEntry(model: OpenaiCodexRemoteModel): ModelEntry {
  const capabilities = [
    ...(model.contextWindow !== undefined
      ? [`CTX:${Math.round(model.contextWindow / 1000)}K`]
      : []),
    ...(model.reasoningEfforts.length > 0 ? ['推理'] : []),
    '工具',
    ...(model.inputModalities.includes('image') ? ['视觉'] : []),
  ]
  return {
    slug: model.slug,
    name: model.displayName,
    enabled: true,
    capabilities,
    profile: {
      ...(model.contextWindow !== undefined
        ? { contextTokens: model.contextWindow }
        : {}),
      reasoningEfforts: [...model.reasoningEfforts],
      inputModalities: [...model.inputModalities],
      outputModalities: ['text'],
    },
    metadataStatus: 'complete',
  }
}

export function openaiCodexProfileModels(
  result: OpenaiCodexModelsFetchResult,
): ModelEntry[] {
  return result.ok
    ? result.models.map(remoteModelToEntry)
    : openaiCodexFallbackModels()
}

export async function fetchOpenaiCodexCatalog(input: {
  readonly apiKey: string
  readonly baseURL?: string
  readonly clientVersion?: string
  readonly signal?: AbortSignal
}): Promise<CatalogResult> {
  const result = await fetchOpenaiCodexModels(input)
  if (result.ok) {
    return {
      status: 'live',
      models: result.models.map((model) =>
        modelEntryToDescriptor(remoteModelToEntry(model), 'live'),
      ),
      latencyMs: result.latencyMs,
    }
  }
  return {
    status: 'fallback',
    models: openaiCodexFallbackDescriptors(),
    warnings: [
      `OpenAI Codex catalog failed (${result.errorCategory}): ${result.error}. Showing current manifest fallback.`,
    ],
    errorCategory: result.errorCategory,
    error: result.error,
    latencyMs: result.latencyMs,
  }
}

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

function cloneModelEntry(model: ModelEntry): ModelEntry {
  return {
    ...model,
    ...(model.capabilities
      ? { capabilities: [...model.capabilities] }
      : {}),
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
  }
}

function withExistingEnabledState(
  models: readonly ModelEntry[],
  existingModels?: readonly ModelEntry[],
): ModelEntry[] {
  const enabledBySlug = new Map(
    existingModels?.map((model) => [model.slug, model.enabled]) ?? [],
  )
  return models.map((model) => ({
    ...cloneModelEntry(model),
    enabled: enabledBySlug.get(model.slug) ?? model.enabled,
  }))
}

export function modelEntryFromCatalogDescriptor(
  descriptor: ModelDescriptor,
): ModelEntry {
  const profile = {
    ...(descriptor.contextWindow !== undefined
      ? { contextTokens: descriptor.contextWindow }
      : {}),
    ...(descriptor.maxOutput !== undefined
      ? { maxOutputTokens: descriptor.maxOutput }
      : {}),
    ...(descriptor.reasoningEfforts
      ? { reasoningEfforts: [...descriptor.reasoningEfforts] }
      : {}),
    ...(descriptor.adaptiveThinking !== undefined
      ? { adaptiveThinking: descriptor.adaptiveThinking }
      : {}),
    ...(descriptor.modalities
      ? {
          inputModalities: [...descriptor.modalities.input],
          outputModalities: [...descriptor.modalities.output],
        }
      : {}),
  }
  return {
    slug: descriptor.slug,
    name: descriptor.displayName,
    enabled: true,
    ...(descriptor.capabilities
      ? { capabilities: [...descriptor.capabilities] }
      : {}),
    ...(Object.keys(profile).length > 0 ? { profile } : {}),
    metadataStatus: descriptor.metadataStatus,
  }
}

/**
 * OAuth catalog ownership is provider-specific:
 * - OpenAI: live or controlled fallback is the exact selectable set.
 * - Anthropic: a successful live account list is exact; failures preserve the
 *   previous profile instead of deleting models during a transient outage.
 * - Antigravity: a successful live account list is exact plus explicit preset
 *   pins (notably the user-selected gemini-2.5-pro); failures preserve the
 *   previous profile.
 * - xAI: merge controlled registry additions because no live list is available.
 */
export function reconcileOauthProfileModels(input: {
  readonly preset: PresetProvider
  readonly catalog: CatalogResult
  readonly existingModels?: readonly ModelEntry[]
}): ModelEntry[] {
  const fetched = input.catalog.models.map(modelEntryFromCatalogDescriptor)
  if (input.preset.id === 'openai') {
    return withExistingEnabledState(fetched, input.existingModels)
  }

  if (input.preset.id === 'anthropic') {
    if (input.catalog.status === 'live') {
      return withExistingEnabledState(fetched, input.existingModels)
    }
    return input.existingModels
      ? input.existingModels.map(cloneModelEntry)
      : fetched
  }

  if (input.preset.id === 'antigravity') {
    if (input.catalog.status !== 'live' && input.existingModels) {
      return input.existingModels.map(cloneModelEntry)
    }

    const existingBySlug = new Map(
      input.existingModels?.map((model) => [model.slug, model]) ?? [],
    )
    const pinned = input.preset.defaultModels.map((model) => {
      const existing = existingBySlug.get(model.slug)
      return existing ? cloneModelEntry(existing) : cloneDefaultModel(model)
    })
    const seen = new Set(pinned.map((model) => model.slug))
    for (const model of withExistingEnabledState(fetched, input.existingModels)) {
      if (seen.has(model.slug)) continue
      seen.add(model.slug)
      pinned.push(model)
    }
    return pinned
  }

  const preserved = (
    input.existingModels
    ?? input.preset.defaultModels.map(cloneDefaultModel)
  ).map(cloneModelEntry)
  const seen = new Set(preserved.map((model) => model.slug))
  for (const model of fetched) {
    if (seen.has(model.slug)) continue
    seen.add(model.slug)
    preserved.push(model)
  }
  return preserved
}
