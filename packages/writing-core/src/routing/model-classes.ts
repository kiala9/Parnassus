/**
 * Model-class lookup for Subproject G — Style Consistency Guard.
 *
 * Prose-producing agents (Writer + Reviser) carry the book's voice; cross-
 * class routing (e.g. Opus chapter 1 → Sonnet chapter 2) is the #1 way
 * voice drifts in multi-model pipelines. The Router consults this map to
 * enforce RouterConfig.proseModelClass.
 *
 * Non-prose agents (Planner / Composer / Extractor / Reconciler / Auditor
 * / Consolidator / Architect) are NOT class-gated — they can switch freely
 * because their output is structured data, not prose.
 *
 * Classes:
 *   - "opus":   flagship-tier reasoning models. Highest cost, slowest, best
 *               for climax / opening / hand-crafted voice. Examples:
 *               claude-opus-4*, gpt-5, claude-sonnet-4-5 (treated as opus-
 *               tier voice). Tier judgement is a hand-curated call, not a
 *               provider statement — keep extending as new SKUs ship.
 *   - "sonnet": balanced everyday writer. Most chapters live here.
 *               claude-sonnet-4, gpt-4o, deepseek-v3, qwen-max.
 *   - "mini":   short / spot-fix / utility. Cheap, fast, voice can wander.
 *               gpt-4o-mini, claude-haiku-4, gemini-1.5-flash.
 *
 * Unknown models return `undefined` — the class lock is silent on those
 * (we don't know how to classify a brand-new SKU; user opted in to a
 * specific name, we don't second-guess). This is by design — the lock is
 * a sanity check, not a model whitelist.
 *
 * Adding a model is intentionally low-friction: extend the map. Bad
 * classifications surface as drift warnings later via the existing
 * Comparator (the post-hoc safety net).
 */

import type { ModelClass } from "@muses/writing-contracts";

const MODEL_CLASS_MAP: ReadonlyMap<string, ModelClass> = new Map([
  // Anthropic — opus tier
  ["claude-opus-4", "opus"],
  ["claude-opus-4-5", "opus"],
  ["claude-opus-4-7", "opus"],
  ["claude-opus-4-1", "opus"],
  // Anthropic — sonnet tier
  ["claude-sonnet-4", "sonnet"],
  ["claude-sonnet-4-5", "sonnet"],
  ["claude-sonnet-3-7", "sonnet"],
  ["claude-sonnet-3-5", "sonnet"],
  // Anthropic — mini / haiku tier
  ["claude-haiku-4", "mini"],
  ["claude-haiku-3-5", "mini"],
  ["claude-haiku-3", "mini"],
  // OpenAI — opus-tier reasoning
  ["gpt-5", "opus"],
  ["o3", "opus"],
  ["o1", "opus"],
  // OpenAI — sonnet tier
  ["gpt-4o", "sonnet"],
  ["gpt-4-turbo", "sonnet"],
  ["gpt-4.1", "sonnet"],
  // OpenAI — mini tier
  ["gpt-4o-mini", "mini"],
  ["gpt-4.1-mini", "mini"],
  ["o3-mini", "mini"],
  ["o4-mini", "mini"],
  ["gpt-5-mini", "mini"],
  // Google / Gemini
  ["gemini-2.5-pro", "opus"],
  ["gemini-1.5-pro", "sonnet"],
  ["gemini-2.5-flash", "mini"],
  ["gemini-1.5-flash", "mini"],
  // DeepSeek
  ["deepseek-v3", "sonnet"],
  ["deepseek-v3-flash", "mini"],
  ["deepseek-chat", "sonnet"],
  ["deepseek-reasoner", "opus"],
  ["deepseek-flash", "mini"],
  ["deepseek-thinking", "opus"],
  ["opencode-go/deepseek-flash", "mini"],
  ["opencode-go/deepseek-thinking", "opus"],
  // Qwen
  ["qwen-max", "sonnet"],
  ["qwen-plus", "sonnet"],
  ["qwen-turbo", "mini"],
  ["qwen3-max", "sonnet"],
  ["qwen3-coder", "sonnet"],
  // Ollama
  ["qwen3:14b", "mini"],
  ["llama3.2:8b", "mini"],
  ["14b", "mini"],
  ["8b", "mini"],
  // Mock providers (used in tests + smoke runs)
  ["mock-opus", "opus"],
  ["mock-sonnet", "sonnet"],
  ["mock-mini", "mini"],
]);

/**
 * Returns the model's voice/style class, or undefined if the model isn't
 * in the curated map. Lookup is case-sensitive against the exact model
 * id the router would emit. Provider prefixes (e.g. `anthropic/claude-...`)
 * are stripped before lookup so callers can pass either the bare model id
 * or a provider-prefixed handle.
 */
export function modelClassOf(model: string): ModelClass | undefined {
  if (!model) return undefined;
  const bare = stripProviderPrefix(model);
  return MODEL_CLASS_MAP.get(bare);
}

/** Prose-producing agents — the ones the class lock applies to. */
export const PROSE_AGENTS = new Set<string>(["writer", "reviser"]);

/** True iff the given agent name is one of the prose-producing agents. */
export function isProseAgent(agent: string): boolean {
  return PROSE_AGENTS.has(agent);
}

/**
 * Strip an optional `provider/` or `provider:` prefix off a model id.
 *
 * Some routers (OmO / OpenCode) emit `anthropic/claude-opus-4`; others
 * emit the bare `claude-opus-4`. We accept both shapes so users don't have
 * to think about which one their config produces.
 */
function stripProviderPrefix(model: string): string {
  const slash = model.indexOf("/");
  if (slash > 0) return model.slice(slash + 1);
  const colon = model.indexOf(":");
  if (colon > 0) return model.slice(colon + 1);
  return model;
}
