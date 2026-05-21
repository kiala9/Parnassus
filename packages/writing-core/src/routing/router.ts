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
 */

import type {
  ResolvedRoute,
  RouteQuery,
  RouteSpec,
  RouterConfig,
} from "@muses/writing-contracts";

export class Router {
  constructor(private readonly config: RouterConfig) {}

  resolve(query: RouteQuery): ResolvedRoute {
    for (let i = 0; i < this.config.routes.length; i++) {
      const route = this.config.routes[i];
      if (!route) continue;
      if (this.matches(route, query)) {
        const resolved: ResolvedRoute = {
          matched: true,
          matchedIndex: i,
          provider: route.provider ?? this.config.defaults.provider,
          model: route.model,
          temperature: route.temperature,
        };
        const max = route.maxTokens ?? this.config.defaults.maxTokens;
        if (max !== undefined) resolved.maxTokens = max;
        if (route.retries) resolved.retries = route.retries;
        return resolved;
      }
    }
    return this.fallback();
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
