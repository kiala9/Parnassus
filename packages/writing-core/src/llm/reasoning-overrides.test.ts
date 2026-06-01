import { describe, it, expect } from "vitest";
import { applyReasoningOverride, REASONING_OVERRIDES } from "./reasoning-overrides.js";

describe("applyReasoningOverride", () => {
  it("overrides opencode-go deepseek-v4 thinkingLevelMap to the OC set (low/medium/high/max)", () => {
    const model = { id: "deepseek-v4-pro", reasoning: true, thinkingLevelMap: { minimal: null, low: null, medium: null, high: "high", xhigh: "max" } };
    const out = applyReasoningOverride("opencode-go", "deepseek-v4-pro", model);
    expect(out.thinkingLevelMap).toEqual({ minimal: null, low: "low", medium: "medium", high: "high", xhigh: "max" });
  });

  it("matches both deepseek-v4-flash and deepseek-v4-pro", () => {
    const m = { thinkingLevelMap: {} };
    expect(applyReasoningOverride("opencode-go", "deepseek-v4-flash", m).thinkingLevelMap).toMatchObject({ low: "low" });
    expect(applyReasoningOverride("opencode-go", "deepseek-v4-pro", m).thinkingLevelMap).toMatchObject({ medium: "medium" });
  });

  it("does not mutate the input model (returns a copy)", () => {
    const model = { thinkingLevelMap: { high: "high" } };
    const out = applyReasoningOverride("opencode-go", "deepseek-v4-pro", model);
    expect(out).not.toBe(model);
    expect(model.thinkingLevelMap).toEqual({ high: "high" }); // original untouched
  });

  it("returns the model unchanged when no override matches", () => {
    const model = { id: "gpt-5", thinkingLevelMap: { high: "high" } };
    expect(applyReasoningOverride("openai", "gpt-5", model)).toBe(model);
  });

  it("does not match a deepseek-v4 slug under a different provider key", () => {
    const model = { thinkingLevelMap: { high: "high" } };
    expect(applyReasoningOverride("some-other", "deepseek-v4-pro", model)).toBe(model);
  });

  it("the table is non-empty and seeded with the opencode-go deepseek-v4 entry", () => {
    expect(REASONING_OVERRIDES.some((o) => o.provider === "opencode-go")).toBe(true);
  });
});
