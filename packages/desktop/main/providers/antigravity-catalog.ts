import type {
  CatalogErrorCategory,
  CatalogResult,
  ModelDescriptor,
  ModelModality,
} from '../../shared/catalog-types'
import { classifyCatalogError } from './catalog-errors'
import { manifestFallbackDescriptors } from './model-manifest'
import {
  antigravityEndpointCandidates,
  getAntigravityHeaders,
} from './antigravity-runtime'

const ANTIGRAVITY_CATALOG_TIMEOUT_MS = 5_000

type AntigravityRequestCredentials = {
  readonly token: string
  readonly projectId: string
}

type CatalogFailure = {
  readonly error: string
  readonly errorCategory: CatalogErrorCategory
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

function parseRequestCredentials(
  apiKey: string,
  projectId?: string,
): AntigravityRequestCredentials {
  try {
    const parsed = asRecord(JSON.parse(apiKey))
    const token = nonEmptyString(parsed?.token)
    const resolvedProjectId =
      nonEmptyString(projectId) ?? nonEmptyString(parsed?.projectId)
    if (!token || !resolvedProjectId) {
      throw new Error('missing token or projectId')
    }
    return { token, projectId: resolvedProjectId }
  } catch (error) {
    throw new Error(
      `Invalid Antigravity request credentials: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

/** Map keys, not nested MODEL_PLACEHOLDER values, are generation runtime IDs. */
export function isAntigravityRuntimeModelId(value: string): boolean {
  return (
    /^[a-z0-9][a-z0-9._:-]*$/i.test(value)
    && !/^MODEL_/i.test(value)
    && !/^chat_/i.test(value)
  )
}

function contextCapability(contextWindow: number): string {
  if (contextWindow >= 1_000_000) {
    const millions = contextWindow / 1_000_000
    return `CTX:${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  return `CTX:${Math.round(contextWindow / 1_000)}K`
}

function descriptorFromLiveModel(
  slug: string,
  raw: unknown,
): ModelDescriptor | undefined {
  const info = asRecord(raw)
  if (!info || info.isInternal === true || info.disabled === true) return undefined
  if (!isAntigravityRuntimeModelId(slug)) return undefined

  const displayName =
    nonEmptyString(info.displayName)
    ?? nonEmptyString(info.label)
    ?? nonEmptyString(info.modelName)
    ?? nonEmptyString(info.name)
    ?? slug
  const contextWindow =
    positiveNumber(info.maxTokens) ?? positiveNumber(info.contextWindow)
  const maxOutput =
    positiveNumber(info.maxOutputTokens) ?? positiveNumber(info.maxCompletionTokens)
  const reasoning =
    info.supportsThinking === true
    || info.supportsAdaptiveThinking === true
    || info.supportsRawThinking === true

  const input: ModelModality[] = ['text']
  if (info.supportsImages === true) input.push('image')
  if (info.supportsVideo === true) input.push('video')
  if (info.supportsPdf === true) input.push('pdf')
  const capabilities = [
    ...(contextWindow !== undefined ? [contextCapability(contextWindow)] : []),
    ...(reasoning ? ['推理'] : []),
    '工具',
    ...(input.includes('image') ? ['视觉'] : []),
  ]

  return {
    provider: 'antigravity',
    slug,
    displayName,
    transport: 'google-gemini-cli',
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutput !== undefined ? { maxOutput } : {}),
    ...(reasoning ? { reasoning: true } : {}),
    modalities: { input, output: ['text'] },
    capabilities,
    metadataStatus: 'complete',
    source: 'live',
  }
}

export function parseAntigravityCatalogModels(
  body: unknown,
): ModelDescriptor[] | undefined {
  const models = asRecord(asRecord(body)?.models)
  if (!models) return undefined
  const descriptors: ModelDescriptor[] = []
  for (const [slug, info] of Object.entries(models)) {
    const descriptor = descriptorFromLiveModel(slug, info)
    if (descriptor) descriptors.push(descriptor)
  }
  return descriptors
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 300)
  } catch {
    return '(no body)'
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController()
  const forwardAbort = () => controller.abort()
  if (signal?.aborted) forwardAbort()
  else signal?.addEventListener('abort', forwardAbort, { once: true })
  const timeoutId = setTimeout(
    () => controller.abort(),
    ANTIGRAVITY_CATALOG_TIMEOUT_MS,
  )
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', forwardAbort)
  }
}

export async function fetchAntigravityCatalog(input: {
  readonly apiKey: string
  readonly projectId?: string
  readonly baseURL?: string
  readonly signal?: AbortSignal
}): Promise<CatalogResult> {
  const startedAt = Date.now()
  let credentials: AntigravityRequestCredentials
  try {
    credentials = parseRequestCredentials(input.apiKey, input.projectId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      status: 'fallback',
      models: manifestFallbackDescriptors('antigravity'),
      warnings: [`Antigravity live catalog failed (protocol): ${message}. Showing manifest fallback.`],
      errorCategory: 'protocol',
      error: message,
      latencyMs: Date.now() - startedAt,
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...getAntigravityHeaders(),
  }
  const bodies: ReadonlyArray<Record<string, string>> = [
    { project: credentials.projectId },
    {},
  ]
  let lastFailure: CatalogFailure = {
    error: 'no Antigravity endpoint returned a usable model catalog',
    errorCategory: 'network',
  }

  for (const endpoint of antigravityEndpointCandidates(input.baseURL)) {
    const url = `${endpoint}/v1internal:fetchAvailableModels`
    for (const body of bodies) {
      try {
        const response = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          },
          input.signal,
        )
        if (!response.ok) {
          const responseBody = await safeReadText(response)
          lastFailure = {
            error: `HTTP ${response.status}: ${responseBody}`,
            errorCategory: classifyCatalogError({
              status: response.status,
              body: responseBody,
            }),
          }
          continue
        }

        let responseBody: unknown
        try {
          responseBody = await response.json()
        } catch (error) {
          lastFailure = {
            error: `JSON decode failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            errorCategory: 'protocol',
          }
          continue
        }
        const models = parseAntigravityCatalogModels(responseBody)
        if (!models) {
          lastFailure = {
            error: 'response shape invalid: missing `models` object',
            errorCategory: 'protocol',
          }
          continue
        }
        if (models.length === 0) {
          lastFailure = {
            error: 'response contained no selectable Antigravity runtime models',
            errorCategory: 'protocol',
          }
          continue
        }
        return {
          status: 'live',
          models,
          latencyMs: Date.now() - startedAt,
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const aborted =
          (typeof error === 'object'
            && error !== null
            && 'name' in error
            && (error as { name: string }).name === 'AbortError')
          || /aborted/i.test(message)
        lastFailure = {
          error: message,
          errorCategory: classifyCatalogError({
            networkError: error,
            aborted,
          }),
        }
      }
    }
  }

  const fallback = manifestFallbackDescriptors('antigravity')
  return {
    status: fallback.length > 0 ? 'fallback' : 'failure',
    models: fallback,
    warnings: [
      `Antigravity live catalog failed (${lastFailure.errorCategory}): ${lastFailure.error}. Showing manifest fallback.`,
    ],
    errorCategory: lastFailure.errorCategory,
    error: lastFailure.error,
    latencyMs: Date.now() - startedAt,
  }
}
