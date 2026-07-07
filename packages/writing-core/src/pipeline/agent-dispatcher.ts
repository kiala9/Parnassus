import type {
  AgentName,
  ChapterTag,
  PipelinePhase,
  RouteQuery,
} from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import type { AgentRuntime } from '../llm/agent-runtime.js'
import type { Router } from '../routing/router.js'
import type { AgentContext, AgentRegistry } from './agent-registry.js'

/** Everything dispatchAgent needs, supplied by the caller. */
export interface AgentDispatchDeps {
  readonly registry: AgentRegistry
  readonly router: Router
  readonly runtime: AgentRuntime
  readonly bus: EventBus
  readonly bookId: string
}

/** One standalone agent invocation, outside any chapter run. */
export interface AgentDispatchRequest {
  readonly agent: AgentName
  readonly stage: PipelinePhase
  readonly input: unknown
  readonly chapter?: number
  readonly chapterTag?: ChapterTag
  readonly signal?: AbortSignal
}

/**
 * Run a single agent once. Mirrors Pipeline.invokeAgent's route-resolve +
 * AgentContext assembly, but is decoupled from the chapter state machine:
 * it never reads or transitions pipeline phase. It also intentionally does
 * NOT apply a per-chapter-run routeOverride — a standalone dispatch must not
 * inherit a live run's model override. Abort errors propagate unchanged so
 * callers can map them as they see fit.
 */
export async function dispatchAgent(
  deps: AgentDispatchDeps,
  req: AgentDispatchRequest,
): Promise<unknown> {
  const handler = deps.registry.require(req.agent)

  const query: RouteQuery = { agent: req.agent }
  if (req.chapter !== undefined && req.chapter > 0) {
    query.chapterNumber = req.chapter
  }
  if (req.chapterTag !== undefined) {
    query.chapterTag = req.chapterTag
  }
  const route = deps.router.resolve(query)
  // Ship4 B2: content-filter reroute candidates (no route override exists on
  // the standalone dispatch path).
  const alternateRoutes = deps.router.alternates(query)

  const ctx: AgentContext = {
    runtime: deps.runtime,
    bus: deps.bus,
    bookId: deps.bookId,
    chapter: req.chapter ?? 0,
    stage: req.stage,
    route,
    ...(alternateRoutes.length > 0 ? { alternateRoutes } : {}),
    ...(req.signal ? { signal: req.signal } : {}),
  }

  return handler.invoke(req.input, ctx)
}
