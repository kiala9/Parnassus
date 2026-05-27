import { calculateCost, complete } from '@earendil-works/pi-ai'
import type {
  AssistantMessage,
  Context,
  Message,
  TextContent,
  Usage,
} from '@earendil-works/pi-ai'
import type {
  LlmCallEvent,
  LlmCallStatus,
  PipelinePhase,
} from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import { hashMessages } from '../util/hash.js'
import { genId, nowIso } from '../util/id.js'
import type {
  AgentRuntimeRequest,
  AgentRuntimeResult,
  ApiCallLogHandler,
  VerboseCallHandler,
} from './agent-runtime.js'
import { getModelHandle } from './model-handle.js'
import type { ModelHandle, ProviderStoreReadable } from './model-handle.js'

type UsageWithOptionalCost = Partial<Omit<Usage, 'cost'>> & {
  readonly cost?: Partial<Usage['cost']>
}

interface CallArtifacts {
  readonly content: string
  readonly usage: UsageWithOptionalCost | undefined
  readonly promptTokens: number
  readonly completionTokens: number
  readonly cost: number | undefined
}

export async function executeWithInstrumentation(
  providerStore: ProviderStoreReadable,
  bus: EventBus,
  verboseHandler: VerboseCallHandler | undefined,
  req: AgentRuntimeRequest,
  apiCallLogHandler?: ApiCallLogHandler,
): Promise<AgentRuntimeResult> {
  const profile = providerStore.get(req.route.provider)
  if (!profile) {
    throw new Error(`ProviderNotFound: ${req.route.provider}`)
  }

  const modelHandle = getModelHandle(
    profile,
    req.route.model,
    (id) => providerStore.getPreset(id),
  )

  const start = Date.now()
  const promptHash = hashMessages(
    req.messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  )

  if (!req.route.matched) {
    bus.emit({
      type: 'degradation',
      eventId: genId('deg'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      source: 'router',
      reason: 'no route matched the query; fell back to defaults',
      attemptedAction: `route for agent=${req.agent}`,
      fallbackAction: `using defaults model=${req.route.model}`,
    })
  }

  const sessionId = req.sessionId ?? genId('session')

  if (apiCallLogHandler) {
    try {
      apiCallLogHandler({
        agent: String(req.agent),
        stage: String(req.stage),
        provider: req.route.provider,
        modelSlug: modelHandle.model.id,
        baseURL: modelHandle.model.baseUrl ?? '',
        api: modelHandle.model.api,
        reasoning: Boolean((modelHandle.model as { reasoning?: boolean }).reasoning),
        ...(req.reasoningEffort !== undefined ? { reasoningEffort: req.reasoningEffort } : {}),
        temperature: req.route.temperature,
        ...(req.route.maxTokens !== undefined ? { maxTokens: req.route.maxTokens } : {}),
      })
    } catch {
      // never let a logging hook break the LLM call
    }
  }

  try {
    const response = await complete(
      modelHandle.model,
      toPiAiContext(req, modelHandle),
      {
        apiKey: modelHandle.apiKey,
        temperature: req.route.temperature,
        ...(req.route.maxTokens !== undefined
          ? { maxTokens: req.route.maxTokens }
          : {}),
        ...(req.reasoningEffort !== undefined
          ? { reasoning: req.reasoningEffort }
          : {}),
        ...(req.signal ? { signal: req.signal } : {}),
      },
    )
    assertProviderResponseOk(response)
    const artifacts = collectArtifacts(response, modelHandle)
    const isSilentFailure =
      artifacts.promptTokens === 0
      && artifacts.completionTokens === 0
      && artifacts.content.trim().length === 0

    if (isSilentFailure) {
      bus.emit({
        type: 'degradation',
        eventId: genId('deg'),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: 'pi-runner.silentFailureDetection',
        reason:
          'LLM call returned zero tokens AND empty content — likely provider quota '
          + 'exhausted, upstream rate limit, or a stub provider that forgot to '
          + 'report failures explicitly',
        attemptedAction:
          `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
        fallbackAction:
          'LlmCallEvent marked status:degraded; caller receives empty response',
      })
    }

    const status: LlmCallStatus = isSilentFailure
      ? 'degraded'
      : req.route.matched
        ? 'success'
        : 'degraded'

    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status,
      usage: artifacts.usage,
      promptTokens: artifacts.promptTokens,
      completionTokens: artifacts.completionTokens,
      cost: artifacts.cost,
    })
    bus.emit(event)

    if (verboseHandler) {
      try {
        verboseHandler({
          event,
          messages: req.messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          response: artifacts.content,
        })
      } catch (verboseErr) {
        bus.emit({
          type: 'degradation',
          eventId: genId('deg'),
          timestamp: nowIso(),
          bookId: req.bookId,
          ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
          source: 'pi-runner.verbosePromptLogger',
          reason:
            verboseErr instanceof Error
              ? verboseErr.message
              : String(verboseErr),
          attemptedAction: 'write verbose prompt log to disk',
          fallbackAction:
            'logged via degradation event; LLM call result still returned',
        })
      }
    }

    return {
      content: artifacts.content,
      sessionId,
      ...(artifacts.usage
        ? {
            tokens: {
              prompt: artifacts.promptTokens,
              completion: artifacts.completionTokens,
            },
          }
        : {}),
      ...(artifacts.cost !== undefined ? { cost: artifacts.cost } : {}),
    }
  } catch (err) {
    const event = makeLlmCallEvent({
      req,
      promptHash,
      start,
      status: 'failed',
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    bus.emit(event)
    throw err
  }
}

function assertProviderResponseOk(response: AssistantMessage): void {
  if (response.stopReason !== 'error' && response.stopReason !== 'aborted') {
    return
  }
  const reason = response.errorMessage?.trim() || response.stopReason
  throw new Error(`PiAiProviderError: ${reason}`)
}

function toPiAiContext(
  req: AgentRuntimeRequest,
  modelHandle: ModelHandle,
): Context {
  const systemPrompt = req.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
  const messages = req.messages
    .filter((message) => message.role !== 'system')
    .map((message): Message => {
      if (message.role === 'user') {
        return {
          role: 'user',
          content: message.content,
          timestamp: Date.now(),
        }
      }
      return {
        role: 'assistant',
        content: [{ type: 'text', text: message.content }],
        api: modelHandle.model.api,
        provider: modelHandle.model.provider,
        model: modelHandle.model.id,
        usage: zeroUsage(),
        stopReason: 'stop',
        timestamp: Date.now(),
      }
    })

  return {
    ...(systemPrompt.length > 0 ? { systemPrompt } : {}),
    messages,
  }
}

function collectArtifacts(
  response: AssistantMessage,
  modelHandle: ModelHandle,
): CallArtifacts {
  const usage = response.usage as UsageWithOptionalCost | undefined
  const promptTokens = usage?.input ?? 0
  const completionTokens = usage?.output ?? 0

  return {
    content: response.content
      .filter((block): block is TextContent => block.type === 'text')
      .map((block) => block.text)
      .join(''),
    usage,
    promptTokens,
    completionTokens,
    cost: resolveCost(modelHandle, usage),
  }
}

function resolveCost(
  modelHandle: ModelHandle,
  usage: UsageWithOptionalCost | undefined,
): number | undefined {
  if (!usage?.cost) return undefined
  if (typeof usage.cost.total === 'number') return usage.cost.total
  if (!isCompleteUsage(usage)) return undefined

  const calculated = calculateCost(modelHandle.model, {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    totalTokens: usage.totalTokens,
    cost: {
      input: usage.cost.input ?? 0,
      output: usage.cost.output ?? 0,
      cacheRead: usage.cost.cacheRead ?? 0,
      cacheWrite: usage.cost.cacheWrite ?? 0,
      total: 0,
    },
  })
  return calculated.total
}

function isCompleteUsage(
  usage: UsageWithOptionalCost,
): usage is Omit<Usage, 'cost'> & { readonly cost: Partial<Usage['cost']> } {
  return (
    typeof usage.input === 'number'
    && typeof usage.output === 'number'
    && typeof usage.cacheRead === 'number'
    && typeof usage.cacheWrite === 'number'
    && typeof usage.totalTokens === 'number'
    && usage.cost !== undefined
  )
}

function zeroUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
  }
}

function makeLlmCallEvent(opts: {
  readonly req: AgentRuntimeRequest
  readonly promptHash: string
  readonly start: number
  readonly status: LlmCallStatus
  readonly usage?: UsageWithOptionalCost | undefined
  readonly promptTokens?: number | undefined
  readonly completionTokens?: number | undefined
  readonly cost?: number | undefined
  readonly errorMessage?: string | undefined
}): LlmCallEvent {
  return {
    type: 'llm.call',
    eventId: genId('llm'),
    timestamp: nowIso(),
    bookId: opts.req.bookId,
    ...(opts.req.chapter !== undefined ? { chapter: opts.req.chapter } : {}),
    agent: opts.req.agent,
    stage: opts.req.stage as PipelinePhase,
    route: opts.req.route,
    promptHash: opts.promptHash,
    durationMs: Date.now() - opts.start,
    status: opts.status,
    ...(opts.usage
      ? {
          tokens: {
            prompt: opts.promptTokens ?? 0,
            completion: opts.completionTokens ?? 0,
          },
        }
      : {}),
    ...(opts.cost !== undefined ? { cost: opts.cost } : {}),
    ...(opts.errorMessage !== undefined
      ? { errorMessage: opts.errorMessage }
      : {}),
    ...(opts.req.sessionId !== undefined
      ? { childSessionId: opts.req.sessionId }
      : {}),
  }
}
