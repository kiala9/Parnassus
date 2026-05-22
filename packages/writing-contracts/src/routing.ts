/**
 * RouterConfig — condition-based multi-model routing, not per-stage.
 *
 * Per the plan §4: routing supports `when` conditions so the same agent
 * can use Opus for `chapterTag: climax` and Sonnet for everything else.
 * This is strictly more expressive than per-stage routing and avoids the
 * pain InkOS users hit ("有些 agent 不能自定义路由").
 *
 * Resolution order:
 *   1. Walk `routes` top-to-bottom; first matching entry wins.
 *   2. If none match, use `defaults` and emit a `route-fallback` warning
 *      via DegradationEvent (NoSilentFallback principle).
 */

import { z } from "zod";
import { AgentNameSchema } from "./agent.js";

export const ChapterTagSchema = z.enum([
  "opening", // chapters 1-3 (golden opening)
  "buildup",
  "climax",
  "aftermath",
  "transit", // transition / breather
  "filler", // explicitly low-stakes
]);

export const RouteConditionSchema = z.object({
  chapterTag: ChapterTagSchema.optional(),
  chapterRange: z
    .object({
      from: z.number().int().nonnegative().optional(),
      to: z.number().int().nonnegative().optional(),
    })
    .optional(),
  /** For Reviser per-mode routing. */
  mode: z.string().optional(),
  /** Arbitrary user-defined tag the planner can set on a chapter intent. */
  intentTag: z.string().optional(),
});

export const RetryPolicySchema = z.object({
  max: z.number().int().min(0).max(5),
  on: z.enum(["parse-error", "timeout", "rate-limit", "any"]),
});

export const RouteSpecSchema = z.object({
  agent: AgentNameSchema,
  when: RouteConditionSchema.optional(),
  /** Reviser shortcut: `mode: spot-fix` is sugar for `when.mode = "spot-fix"`. */
  mode: z.string().optional(),
  provider: z.string().optional(),
  model: z.string(),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive().optional(),
  retries: RetryPolicySchema.optional(),
});

export const RouterDefaultsSchema = z.object({
  provider: z.string(),
  model: z.string(),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive().optional(),
});

/**
 * Subproject G — model class for the Style Consistency Guard.
 *
 * Prose-producing agents (writer + reviser) must route within the same
 * model class across a book; otherwise the multi-model pipeline can
 * silently smear voice across chapters. RouterConfig.proseModelClass is
 * the lock; allowStyleClassMixing is the explicit override.
 */
export const ModelClassSchema = z.enum(["opus", "sonnet", "mini"]);
export type ModelClass = z.infer<typeof ModelClassSchema>;

export const RouterConfigSchema = z.object({
  defaults: RouterDefaultsSchema,
  routes: z.array(RouteSpecSchema).default([]),
  /**
   * Locks Writer + Reviser routing to a single model class. When set,
   * Router.resolve() throws if the resolved model lands in a different
   * class (NoSilentFallback). Use allowStyleClassMixing to override.
   *
   * Non-prose agents (planner / composer / extractor / reconciler /
   * auditor / consolidator / architect) are NOT affected — they remain
   * free to route across classes.
   */
  proseModelClass: ModelClassSchema.optional(),
  /**
   * Escape hatch — when true, the proseModelClass check is skipped and a
   * cross-class prose route is allowed without throwing. Default false.
   */
  allowStyleClassMixing: z.boolean().optional().default(false),
});

export type RouteCondition = z.infer<typeof RouteConditionSchema>;
export type RouteSpec = z.infer<typeof RouteSpecSchema>;
export type RouterDefaults = z.infer<typeof RouterDefaultsSchema>;
export type RouterConfig = z.infer<typeof RouterConfigSchema>;
export type ChapterTag = z.infer<typeof ChapterTagSchema>;

/** Input to the resolver — describes the call site enough to match a route. */
export const RouteQuerySchema = z.object({
  agent: AgentNameSchema,
  chapterTag: ChapterTagSchema.optional(),
  chapterNumber: z.number().int().nonnegative().optional(),
  mode: z.string().optional(),
  intentTag: z.string().optional(),
});

export type RouteQuery = z.infer<typeof RouteQuerySchema>;

/** The resolved route — what core actually uses to make the LLM call. */
export const ResolvedRouteSchema = z.object({
  matched: z.boolean(), // false → used defaults
  matchedIndex: z.number().int().nonnegative().optional(),
  provider: z.string(),
  model: z.string(),
  temperature: z.number(),
  maxTokens: z.number().int().positive().optional(),
  retries: RetryPolicySchema.optional(),
});

export type ResolvedRoute = z.infer<typeof ResolvedRouteSchema>;
