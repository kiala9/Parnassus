/**
 * Router — condition-based multi-model routing resolver.
 *
 * Routes are walked top-to-bottom; the first match wins. Match logic:
 *   - agent: strict equality
 *   - mode (sugar): if `route.mode` set, must equal `query.mode`
 *   - when.chapterTag: equality if set
 *   - when.mode: equality if set
 *   - when.intentTag: equality if set
 *   - when.chapterRange: query.chapterNumber must fall within [from, to]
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
  ResolvedRoute,
  RouteQuery,
  RouteSpec,
  RouterConfig,
  RouterDecisionEvent,
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import { isProseAgent, modelClassOf } from "./model-classes.js";
import { genId } from "../util/id.js";

export interface RouterOptions {
  bus?: EventBus;
  bookId?: string;
}

export class Router {
  constructor(
    private readonly config: RouterConfig,
    private readonly opts: RouterOptions = {},
  ) {}

  resolve(query: RouteQuery): ResolvedRoute {
    const resolved = this.resolveInternal(query);
    this.emit(query, resolved);
    this.enforceClassLock(query, resolved);
    return resolved;
  }

  private resolveInternal(query: RouteQuery): ResolvedRoute {
    let resolved: ResolvedRoute | undefined;
    for (let i = 0; i < this.config.routes.length; i++) {
      const route = this.config.routes[i];
      if (!route) continue;
      if (this.matches(route, query)) {
        const r: ResolvedRoute = {
          matched: true,
          matchedIndex: i,
          provider: route.provider ?? this.config.defaults.provider,
          model: route.model,
          temperature: route.temperature,
        };
        const max = route.maxTokens ?? this.config.defaults.maxTokens;
        if (max !== undefined) r.maxTokens = max;
        if (route.retries) r.retries = route.retries;
        resolved = r;
        break;
      }
    }
    if (!resolved) resolved = this.fallback();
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
    };
    bus.emit(event);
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

  /** Number of configured non-default routes. */
  routeCount(): number {
    return this.config.routes.length;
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

  private matches(route: RouteSpec, query: RouteQuery): boolean {
    if (route.agent !== query.agent) return false;

    // mode-shortcut: top-level route.mode acts like a when.mode constraint
    if (route.mode !== undefined && route.mode !== query.mode) return false;

    if (!route.when) return true;
    const when = route.when;

    if (when.chapterTag !== undefined && when.chapterTag !== query.chapterTag) {
      return false;
    }
    if (when.mode !== undefined && when.mode !== query.mode) return false;
    if (when.intentTag !== undefined && when.intentTag !== query.intentTag) {
      return false;
    }
    if (when.chapterRange && query.chapterNumber !== undefined) {
      const { from, to } = when.chapterRange;
      if (from !== undefined && query.chapterNumber < from) return false;
      if (to !== undefined && query.chapterNumber > to) return false;
    } else if (when.chapterRange && query.chapterNumber === undefined) {
      // Range constraint set but query has no chapter — cannot match
      return false;
    }
    return true;
  }
}
