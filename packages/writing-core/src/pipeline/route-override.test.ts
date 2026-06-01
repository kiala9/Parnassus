import { describe, it, expect } from "vitest";
import type { ResolvedRoute } from "@muses/writing-contracts";
import { applyRouteOverride } from "./pipeline.js";

const composerOverride = {
  provider: "openai",
  model: "gpt-5.5",
  temperature: 0.7,
};

describe("applyRouteOverride — per-agent route wins, override is only the default", () => {
  it("keeps a matched per-agent route and ignores the run-level override (the Bug B case)", () => {
    // router resolved writer/buildup → glm-5.1; composer override is gpt-5.5
    const route: ResolvedRoute = {
      matched: true,
      provider: "zhipu",
      model: "glm-5.1",
      temperature: 0.8,
    };
    expect(applyRouteOverride(route, composerOverride)).toEqual(route);
  });

  it("applies the override only when the agent matched no route (fallback)", () => {
    const route: ResolvedRoute = {
      matched: false,
      provider: "openai",
      model: "gpt-5.5",
      temperature: 0.5,
    };
    const out = applyRouteOverride(route, {
      provider: "deepseek",
      model: "deepseek-v4",
      temperature: 0.3,
    });
    expect(out.provider).toBe("deepseek");
    expect(out.model).toBe("deepseek-v4");
    expect(out.temperature).toBe(0.3);
  });

  it("returns the router result untouched when there is no override", () => {
    const route: ResolvedRoute = {
      matched: false,
      provider: "openai",
      model: "gpt-5.5",
      temperature: 0.5,
    };
    expect(applyRouteOverride(route, undefined)).toBe(route);
  });

  it("carries retries from the fallback route into the override result", () => {
    const route: ResolvedRoute = {
      matched: false,
      provider: "openai",
      model: "gpt-5.5",
      temperature: 0.5,
      retries: 2,
    };
    expect(applyRouteOverride(route, composerOverride).retries).toBe(2);
  });
});
