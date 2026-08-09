/**
 * Router — per-agent multi-model routing resolver.
 *
 * Agent models are selected by configured primary model only.
 * RouteQuery.chapterTag / mode / intentTag remain on the public type for
 * compatibility and telemetry, but Phase -1 selection intentionally ignores
 * them.
 *
 * No match → returns the resolved defaults with `matched: false`. The
 * caller is responsible for emitting a DegradationEvent
 * (NoSilentFallback). The router itself does not have access to the
 * EventBus.
 *
 * Subproject G — Style Consistency Guard, Layer 1:
 * After resolution, if `config.proseModelClass` is set AND the query
 * targets a prose-producing agent (writer / reviser), the resolved model
 * is checked against the locked class. A mismatch throws (NoSilentFallback)
 * unless `config.allowStyleClassMixing` is true.
 */

import type {
  ModelClass,
  ModelRoute,
  ResolvedRoute,
  RouteQuery,
  RouterConfig,
  RouterDecisionEvent,
  Phase1RouteAuthorityDescriptor,
} from "@muses/writing-contracts";
import { PHASE1_ROUTE_AUTHORITY } from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import { isProseAgent, modelClassOf } from "./model-classes.js";
import { genId } from "../util/id.js";

export interface RouterOptions {
  bus?: EventBus;
  bookId?: string;
}

export interface RouterCapturedRoutes {
  readonly config: RouterConfig;
  readonly decisions: readonly Readonly<{ query: RouteQuery; resolved: ResolvedRoute }>[];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export class Router {
  private readonly config: RouterConfig;
  constructor(
    config: RouterConfig,
    private readonly opts: RouterOptions = {},
  ) { this.config = deepFreeze(structuredClone(config)); }

  /** Immutable routing authority snapshot used to bind formal executions. */
  configSnapshot(): RouterConfig {
    return this.config;
  }

  /** Resolve a complete immutable authority without emitting listener callbacks. */
  captureRoutes(queries: readonly RouteQuery[]): RouterCapturedRoutes {
    const decisions = queries.map((query) => {
      const frozenQuery = deepFreeze(structuredClone(query));
      const resolved = this.resolveInternal(frozenQuery);
      this.enforceClassLock(frozenQuery, resolved);
      return deepFreeze({ query: frozenQuery, resolved: { ...resolved } });
    });
    return deepFreeze({ config: this.config, decisions });
  }

  /** Emit telemetry only after the caller has finished constructing authority. */
  emitCaptured(capture: RouterCapturedRoutes): void {
    for (const decision of capture.decisions) this.emit(decision.query, decision.resolved);
  }

  resolve(query: RouteQuery): ResolvedRoute {
    const resolved = this.resolveInternal(query);
    this.emit(query, resolved);
    this.enforceClassLock(query, resolved);
    return resolved;
  }

  private resolveInternal(query: RouteQuery): ResolvedRoute {
    const models = this.config.agents?.[query.agent]?.models ?? [];
    const chosen: ModelRoute | undefined = models.find((m) => m.primary);
    if (!chosen) return this.fallback();
    const resolved: ResolvedRoute = {
      matched: true,
      provider: chosen.provider,
      model: chosen.model,
      temperature: chosen.temperature,
    };
    const maxTokens = chosen.maxTokens ?? this.config.defaults.maxTokens;
    if (maxTokens !== undefined) resolved.maxTokens = maxTokens;
    if (chosen.retries) resolved.retries = chosen.retries;
    if (chosen.reasoningEffort !== undefined) {
      resolved.reasoningEffort = chosen.reasoningEffort;
    }
    return resolved;
  }

  private emit(query: RouteQuery, resolved: ResolvedRoute): void {
    const { bus, bookId } = this.opts;
    if (!bus) return;
    const event: RouterDecisionEvent = {
      type: "router.decision",
      eventId: genId("evt"),
      timestamp: new Date().toISOString(),
      bookId: bookId ?? "unknown",
      query,
      resolved,
      reason: resolved.matched ? "matched-route" : "defaults-fallback",
      routeAuthority: this.routeAuthority(),
    };
    bus.emit(event);
  }

  /**
   * Ship4 B2 (E16①): reroute candidates for content-filter rejections —
   * the agent's configured models minus the chosen one (array order
   * preserved), with the defaults route appended when it is not already
   * among them. An agent with no configured models has no alternates:
   * defaults IS its route, there is nowhere else to go.
   */
  alternates(query: RouteQuery): ResolvedRoute[] {
    const models = this.config.agents?.[query.agent]?.models ?? [];
    if (models.length === 0) return [];
    const chosen: ModelRoute | undefined = models.find((m) => m.primary);
    const out: ResolvedRoute[] = [];
    for (const m of models) {
      if (m === chosen) continue;
      const resolved: ResolvedRoute = {
        matched: true,
        provider: m.provider,
        model: m.model,
        temperature: m.temperature,
      };
      const maxTokens = m.maxTokens ?? this.config.defaults.maxTokens;
      if (maxTokens !== undefined) resolved.maxTokens = maxTokens;
      if (m.retries) resolved.retries = m.retries;
      if (m.reasoningEffort !== undefined) {
        resolved.reasoningEffort = m.reasoningEffort;
      }
      out.push(resolved);
    }
    const defaults = this.fallback();
    const sameAsDefaults = (provider: string, model: string): boolean =>
      provider === defaults.provider && model === defaults.model;
    if (
      !out.some((r) => sameAsDefaults(r.provider, r.model))
      && !(chosen && sameAsDefaults(chosen.provider, chosen.model))
    ) {
      out.push(defaults);
    }
    return out;
  }

  /** Returns the fallback route used when no match is found. */
  fallback(): ResolvedRoute {
    const resolved: ResolvedRoute = {
      matched: false,
      provider: this.config.defaults.provider,
      model: this.config.defaults.model,
      temperature: this.config.defaults.temperature,
    };
    if (this.config.defaults.maxTokens !== undefined) {
      resolved.maxTokens = this.config.defaults.maxTokens;
    }
    return resolved;
  }

  /** Number of configured non-default agent models. */
  routeCount(): number {
    return Object.values(this.config.agents ?? {}).reduce(
      (sum, agent) => sum + agent.models.length,
      0,
    );
  }

  /** Deterministic Phase -1 owner/version for guardrail telemetry. */
  routeAuthority(): Phase1RouteAuthorityDescriptor {
    return PHASE1_ROUTE_AUTHORITY;
  }

  /**
   * Subproject G — Layer 1 enforcement.
   *
   * Throws when:
   *   - config.proseModelClass is set, AND
   *   - the query targets a prose-producing agent (writer / reviser), AND
   *   - the resolved model maps to a known but different class, AND
   *   - config.allowStyleClassMixing is not true.
   *
   * Unknown models (not in our curated map) skip the check — see
   * model-classes.ts for the rationale (the lock is a sanity tripwire,
   * not a whitelist).
   */
  private enforceClassLock(query: RouteQuery, resolved: ResolvedRoute): void {
    const lock = this.config.proseModelClass;
    if (!lock) return;
    if (!isProseAgent(query.agent)) return;
    if (this.config.allowStyleClassMixing) return;

    const resolvedClass: ModelClass | undefined = modelClassOf(resolved.model);
    if (resolvedClass === undefined) return; // unknown model: don't second-guess
    if (resolvedClass === lock) return;

    throw new Error(
      `Router: agent "${query.agent}" resolved to model "${resolved.model}" ` +
        `(class "${resolvedClass}") but proseModelClass is locked to "${lock}". ` +
        `Either route this agent to a "${lock}"-class model, or set ` +
        `allowStyleClassMixing: true in RouterConfig to override.`,
    );
  }

}
