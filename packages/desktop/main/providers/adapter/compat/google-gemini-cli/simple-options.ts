// Ported from @mariozechner/pi-ai@0.70.6 dist/providers/simple-options.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

import type {
  Api,
  Model,
  SimpleStreamOptions,
  StreamOptions,
  ThinkingLevel,
} from '@earendil-works/pi-ai'

export function buildBaseOptions(
  model: Model<Api>,
  options: SimpleStreamOptions | undefined,
  apiKey: string,
): StreamOptions {
  const base: StreamOptions = {}
  const resolvedApiKey = apiKey || options?.apiKey
  if (resolvedApiKey !== undefined) {
    base.apiKey = resolvedApiKey
  }
  if (options?.temperature !== undefined) base.temperature = options.temperature
  const maxTokens =
    options?.maxTokens ?? (model.maxTokens > 0 ? Math.min(model.maxTokens, 32000) : undefined)
  if (maxTokens !== undefined) base.maxTokens = maxTokens
  if (options?.signal) base.signal = options.signal
  if (options?.cacheRetention) base.cacheRetention = options.cacheRetention
  if (options?.sessionId) base.sessionId = options.sessionId
  if (options?.headers) base.headers = options.headers
  if (options?.onPayload) base.onPayload = options.onPayload
  if (options?.onResponse) base.onResponse = options.onResponse
  if (options?.timeoutMs !== undefined) base.timeoutMs = options.timeoutMs
  if (options?.maxRetries !== undefined) base.maxRetries = options.maxRetries
  if (options?.maxRetryDelayMs !== undefined) base.maxRetryDelayMs = options.maxRetryDelayMs
  if (options?.metadata) base.metadata = options.metadata
  return base
}

export function clampReasoning(effort: ThinkingLevel): Exclude<ThinkingLevel, 'xhigh'> | 'high' {
  return effort === 'xhigh' ? 'high' : effort
}
