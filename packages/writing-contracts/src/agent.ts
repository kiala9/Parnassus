/**
 * AgentRef / PromptRef / AgentResult — agent identity and result envelopes.
 *
 * PromptRef carries the semver version of the prompt that produced any
 * given truth file. State files record `generatedBy.promptVersion` so that
 * later mutations using a newer prompt version can surface a drift warning
 * to the user before applying.
 */

import { z } from "zod";

export const AgentNameSchema = z.enum([
  "architect",
  "synopsis",
  "planner",
  "composer",
  "writer",
  "extractor",
  "reconciler",
  "auditor",
  // p7-2-ad: the two user-visible auditor route slots. `auditor-main` is the
  // ordinary audit bundle (the umbrella `auditor` is migrated onto it in
  // Ship 4); `auditor-consistency` is the new blocking continuity gate model.
  "auditor-main",
  "auditor-consistency",
  // Auditor sub-modules (Subproject F). Each owns its own prompt file
  // (prompts/<lang>/audit-<module>.md) and gets loaded as if it were a
  // standalone agent. The umbrella `auditor` name is retained as the
  // orchestrator/agent.name + as a backstop for legacy prompts.
  "auditor-prose-surface",
  "auditor-memo-compliance",
  "auditor-continuity",
  "auditor-structural",
  "auditor-fair-play",
  "reviser",
  // Component 5 v4: standby reconciler-family incremental agent. Wakes only
  // on feed-dog memos; edits the round's extraction scratch via tool calls.
  // Distinct name → own prompt file + own llm.call / cost.json attribution.
  "reconciler-watchdog",
  "consolidator",
  "foundation-reviewer",
  "marker",
  "revision-relevance-reviewer",
  "outliner",
  // P9 2B: independent market/ranking intelligence agent (not a pipeline stage).
  "oracle",
]);

export const AgentRefSchema = z.object({
  name: AgentNameSchema,
  version: z.string(), // semver
});

export type AgentName = z.infer<typeof AgentNameSchema>;
export type AgentRef = z.infer<typeof AgentRefSchema>;

export const LanguageSchema = z.enum(["zh", "en"]);
export const DomainSchema = z.enum(["webnovel", "shortfiction", "nonfiction"]);

export const PromptRefSchema = z.object({
  agent: AgentNameSchema,
  version: z.string(), // semver of the prompt file
  language: LanguageSchema.default("zh"),
  domain: DomainSchema.default("webnovel"),
});

export type PromptRef = z.infer<typeof PromptRefSchema>;
export type Language = z.infer<typeof LanguageSchema>;
export type Domain = z.infer<typeof DomainSchema>;

export const TokenUsageSchema = z.object({
  prompt: z.number().int().nonnegative(),
  completion: z.number().int().nonnegative(),
  /**
   * Four-class accounting (Audit Token Economy v1). Cache-discounted token
   * counts as reported by the provider. Absent → the provider reported no
   * cache traffic for this call (or the event predates these fields) —
   * never zero-filled at the source, so absence stays distinguishable from
   * a measured zero (NoSilentFallback).
   */
  cacheRead: z.number().int().nonnegative().optional(),
  cacheWrite: z.number().int().nonnegative().optional(),
});

export type TokenUsage = z.infer<typeof TokenUsageSchema>;

/** Generic envelope every agent emits. */
export const AgentResultSchema = z.object({
  agent: AgentRefSchema,
  stage: z.string(),
  promptRef: PromptRefSchema,
  rawOutput: z.string(),
  // Typed payload is agent-specific; left opaque at the contracts layer so
  // each agent owns its parse logic without contracts knowing every shape.
  parsedOutput: z.unknown(),
  tokenUsage: TokenUsageSchema,
  durationMs: z.number().nonnegative(),
});

export type AgentResult = z.infer<typeof AgentResultSchema>;
