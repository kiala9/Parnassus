/**
 * RouterConfig v2 — each agent owns a list of candidate models.
 *
 * Resolution order:
 *   1. Use the agent's configured primary model.
 *   2. If no agent primary applies, use defaults and emit a degradation event.
 *
 * Legacy model tags and RouteQuery.chapterTag remain parseable for display and
 * telemetry compatibility, but are not route-selection inputs.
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

export const RetryPolicySchema = z.object({
  max: z.number().int().min(0).max(5),
  on: z.enum(["parse-error", "timeout", "rate-limit", "any"]),
});

/**
 * Reasoning-effort vocabulary, mirroring desktop's shared/session ReasoningEffort.
 * `default` (and an omitted value) mean auto-on lowest supported level; `none`
 * is explicit off. Stored on a route and resolved to pi-ai's effort at dispatch.
 */
export const ReasoningEffortSchema = z.enum([
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const ModelRouteSchema = z.object({
  id: z.string(),
  provider: z.string(),
  model: z.string(),
  primary: z.boolean().default(false),
  tags: z.array(ChapterTagSchema).default([]),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive().optional(),
  contextWindow: z.number().int().positive().optional(),
  retries: RetryPolicySchema.optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

export type ModelRoute = z.infer<typeof ModelRouteSchema>;

export const AgentModelsSchema = z.object({
  models: z.array(ModelRouteSchema).default([]),
});

export type AgentModels = z.infer<typeof AgentModelsSchema>;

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
  schemaVersion: z.literal(2),
  agents: z.partialRecord(AgentNameSchema, AgentModelsSchema).default({}),
  defaults: RouterDefaultsSchema,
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

export type RouterDefaults = z.infer<typeof RouterDefaultsSchema>;
export type RouterConfig = z.infer<typeof RouterConfigSchema>;
export type ChapterTag = z.infer<typeof ChapterTagSchema>;

/**
 * Phase -1 route authority exposed in router traces and guardrail telemetry.
 * RouterConfig v2 is the sole runtime owner; this descriptor is deliberately
 * fixed and contains no selectable alternate owner.
 */
export const Phase1RouteAuthorityDescriptorSchema = z.object({
  owner: z.literal("router-config"),
  version: z.literal(2),
});

export type Phase1RouteAuthorityDescriptor = z.infer<
  typeof Phase1RouteAuthorityDescriptorSchema
>;

export const PHASE1_ROUTE_AUTHORITY: Phase1RouteAuthorityDescriptor = Object.freeze({
  owner: "router-config",
  version: 2,
});

/** Input to the resolver — describes the call site enough to match a route. */
export const RouteQuerySchema = z.object({
  agent: AgentNameSchema,
  /** @deprecated Display/telemetry compatibility only; Router ignores it. */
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
  reasoningEffort: ReasoningEffortSchema.optional(),
});

export type ResolvedRoute = z.infer<typeof ResolvedRouteSchema>;
