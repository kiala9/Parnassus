/**
 * reasoning-capability — pi-ai is the single source of truth for which
 * thinking-effort levels a given (provider, model) actually supports.
 *
 * Our app used to hand-maintain reasoning-effort lists in the preset catalog
 * plus a deepseek-v4-only heuristic, which drifted from pi-ai's per-model
 * `thinkingLevelMap`: imported Opus/GPT showed no effort menu, and opencode-go
 * dsv4 advertised low/medium that pi-ai silently collapses to high. Deriving
 * from pi-ai keeps the menu honest and self-updating across pi-ai upgrades.
 */

import { getModel as piGetModel, getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { Model } from "@earendil-works/pi-ai";
import { applyReasoningOverride } from "./reasoning-overrides.js";

export type PiThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh";

/** pi-ai's generic getModel scopes modelId to a provider's known keys; we pass
 * arbitrary user-configured (provider, slug) strings and treat a miss as []. */
type LooseGetModel = (provider: string, modelId: string) => Model<string> | undefined;
const looseGetModel = piGetModel as unknown as LooseGetModel;

/**
 * pi-ai's authoritative supported thinking levels for a (provider, model).
 *
 * `providerLookupKey` must match the key getModelHandle resolves the pi-ai
 * model under: the preset id for API-key presets, or the oauthProviderKey for
 * OAuth profiles. Returns [] when pi-ai has no entry for the pair — callers
 * then fall back to whatever hand-declared list they hold.
 */
export function supportedThinkingLevels(
  providerLookupKey: string,
  modelSlug: string,
): PiThinkingLevel[] {
  const model = looseGetModel(providerLookupKey, modelSlug);
  if (!model) return [];
  const patched = applyReasoningOverride(providerLookupKey, modelSlug, model);
  return getSupportedThinkingLevels(patched) as PiThinkingLevel[];
}
