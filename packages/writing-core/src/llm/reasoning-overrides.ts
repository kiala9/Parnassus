/**
 * reasoning-overrides — pi-ai is authoritative for reasoning levels, EXCEPT a
 * provider's own gateway models where that vendor's table is more complete than
 * pi-ai's bundled snapshot. This is the narrow override layer.
 *
 * Seed: opencode.ai/zen ("opencode-go") DeepSeek V4. pi-ai collapses low/medium
 * to null (offering only high/xhigh); OpenCode — which operates that gateway —
 * sends low/medium/high/max as distinct reasoning_effort values. We mirror that.
 * (Our xhigh maps to wire "max", matching OC's top level.)
 *
 * Keys match how getModelHandle / supportedThinkingLevels resolve pi-ai: the
 * preset id for API-key presets (or oauthProviderKey for OAuth).
 */

/** thinkingLevelMap shape: pi-ai level → wire value (null = unsupported). */
export type ThinkingLevelMap = Record<string, string | null>;

export interface ReasoningOverride {
  /** pi-ai provider lookup key (preset id / oauthProviderKey). */
  readonly provider: string;
  /** Model-slug matcher. */
  readonly match: RegExp;
  readonly thinkingLevelMap: ThinkingLevelMap;
}

export const REASONING_OVERRIDES: readonly ReasoningOverride[] = [
  {
    provider: "opencode-go",
    match: /^deepseek-v4/,
    thinkingLevelMap: { minimal: null, low: "low", medium: "medium", high: "high", xhigh: "max" },
  },
];

/**
 * Return a copy of `model` with an override's thinkingLevelMap when (lookupKey,
 * slug) matches the table; otherwise return `model` unchanged (same reference).
 * Never mutates the input (pi-ai's getModel hands back shared registry objects).
 */
export function applyReasoningOverride<T extends { thinkingLevelMap?: ThinkingLevelMap }>(
  lookupKey: string,
  slug: string,
  model: T,
): T {
  const override = REASONING_OVERRIDES.find(
    (o) => o.provider === lookupKey && o.match.test(slug),
  );
  if (!override) return model;
  return { ...model, thinkingLevelMap: { ...override.thinkingLevelMap } };
}
