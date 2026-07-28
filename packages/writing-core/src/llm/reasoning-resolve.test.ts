import { describe, it, expect } from "vitest";
import { resolveEffectiveReasoning } from "./reasoning-resolve.js";

// Minimal pi-ai-model stand-ins. resolveEffectiveReasoning only reads what
// getSupportedThinkingLevels needs: a `reasoning` flag + `thinkingLevelMap`.
const dsv4 = {
  reasoning: true,
  thinkingLevelMap: { minimal: null, low: null, medium: null, high: "high", xhigh: "max" },
} as any;
const glm = {
  reasoning: true,
  thinkingLevelMap: { minimal: "minimal", low: "low", medium: "medium", high: "high" },
} as any;
const nonReasoning = { reasoning: false } as any;
const opus5 = {
  reasoning: true,
  reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
} as any;

describe("resolveEffectiveReasoning", () => {
  it("explicit request effort wins regardless of route", () => {
    expect(resolveEffectiveReasoning("xhigh", "low", dsv4)).toBe("xhigh");
  });

  it("route 'none' → undefined (explicit off)", () => {
    expect(resolveEffectiveReasoning(undefined, "none", dsv4)).toBeUndefined();
  });

  it("route unset → lowest supported level (auto-on) — dsv4 → high", () => {
    expect(resolveEffectiveReasoning(undefined, undefined, dsv4)).toBe("high");
  });

  it("route 'default' behaves like unset (auto-on lowest)", () => {
    expect(resolveEffectiveReasoning(undefined, "default", glm)).toBe("minimal");
  });

  it("route 'max' maps to xhigh when supported", () => {
    expect(resolveEffectiveReasoning(undefined, "max", dsv4)).toBe("xhigh");
  });

  it("keeps native max when live model metadata advertises it", () => {
    expect(resolveEffectiveReasoning(undefined, "max", opus5)).toBe("max");
  });

  it("a concrete level unsupported by the model is clamped to the lowest supported", () => {
    // dsv4 supports only high/xhigh; 'low' is unsupported → clamp to lowest (high)
    expect(resolveEffectiveReasoning(undefined, "low", dsv4)).toBe("high");
  });

  it("non-reasoning model → undefined", () => {
    expect(resolveEffectiveReasoning(undefined, "default", nonReasoning)).toBeUndefined();
    expect(resolveEffectiveReasoning(undefined, "high", nonReasoning)).toBeUndefined();
  });

  it("missing model + no explicit effort → undefined (no thinking param)", () => {
    expect(resolveEffectiveReasoning(undefined, undefined, undefined)).toBeUndefined();
  });
});
