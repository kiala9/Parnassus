import { describe, expect, it } from "vitest";
import {
  ChapterTagSchema,
  ModelRouteSchema,
  ResolvedRouteSchema,
  RouterConfigSchema,
} from "./routing.js";
import {
  AGENT_META,
  CHAPTER_TAG_LABELS,
  ROUTABLE_AGENTS,
} from "./routing-agents.js";

describe("RouterConfig v2", () => {
  it("accepts per-agent models with schemaVersion 2", () => {
    const parsed = RouterConfigSchema.parse({
      schemaVersion: 2,
      agents: {
        writer: {
          models: [
            {
              id: "m1",
              provider: "anthropic",
              model: "claude-opus-4-6",
              primary: true,
              tags: ["climax"],
              temperature: 0.8,
            },
          ],
        },
      },
      defaults: {
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        temperature: 0.7,
      },
      allowStyleClassMixing: false,
    });

    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.agents.writer?.models[0]).toMatchObject({
      id: "m1",
      primary: true,
      tags: ["climax"],
      model: "claude-opus-4-6",
    });
  });

  it("defaults model-route primary to false and tags to an empty list", () => {
    const parsed = ModelRouteSchema.parse({
      id: "m1",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      temperature: 0.7,
    });

    expect(parsed.primary).toBe(false);
    expect(parsed.tags).toEqual([]);
  });

  it("rejects a v1 routes[] config without schemaVersion", () => {
    const parsed = RouterConfigSchema.safeParse({
      defaults: {
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        temperature: 0.7,
      },
      routes: [
        {
          agent: "writer",
          model: "claude-opus-4-6",
          temperature: 0.8,
        },
      ],
    });

    expect(parsed.success).toBe(false);
  });

  it("keeps the chapter tag vocabulary unchanged", () => {
    expect(ChapterTagSchema.options).toEqual([
      "opening",
      "buildup",
      "climax",
      "aftermath",
      "transit",
      "filler",
    ]);
  });
});

describe("reasoningEffort field", () => {
  const baseRoute = {
    id: "m1",
    provider: "opencode-go",
    model: "deepseek-v4-pro",
    temperature: 0.7,
  };

  it("ModelRoute accepts and round-trips reasoningEffort", () => {
    const parsed = ModelRouteSchema.parse({ ...baseRoute, reasoningEffort: "high" });
    expect(parsed.reasoningEffort).toBe("high");
  });

  it("ModelRoute reasoningEffort is optional (undefined when omitted)", () => {
    const parsed = ModelRouteSchema.parse(baseRoute);
    expect(parsed.reasoningEffort).toBeUndefined();
  });

  it("ModelRoute rejects an invalid reasoningEffort", () => {
    expect(() => ModelRouteSchema.parse({ ...baseRoute, reasoningEffort: "ultra" })).toThrow();
  });

  it("ResolvedRoute accepts reasoningEffort", () => {
    const parsed = ResolvedRouteSchema.parse({
      matched: true,
      provider: "opencode-go",
      model: "deepseek-v4-pro",
      temperature: 0.7,
      reasoningEffort: "max",
    });
    expect(parsed.reasoningEffort).toBe("max");
  });
});

describe("routing agent metadata", () => {
  it("exports the top-level routable agents (composer is deterministic, not routed)", () => {
    expect(ROUTABLE_AGENTS).toEqual([
      "writer",
      "architect",
      "synopsis",
      "reviser",
      "extractor",
      "reconciler",
      "auditor",
      "auditor-consistency",
      "planner",
      "consolidator",
      "marker",
      "foundation-reviewer",
      "outliner",
      "oracle",
    ]);
  });

  it("exports metadata and labels for routing UI consumers", () => {
    expect(AGENT_META.writer.role).toBe("Writer");
    expect(AGENT_META.synopsis).toMatchObject({
      muse: "塔利亚",
      role: "Synopsis",
      desc: "面向读者的作品简介与卖点文案",
    });
    expect(AGENT_META.consolidator.muse).toBe("乌拉尼亚");
    expect(AGENT_META.outliner).toMatchObject({
      role: "Outliner",
      desc: "Proposes outline changes for human review",
    });
    expect(AGENT_META.oracle).toMatchObject({
      muse: "皮媞亚",
      role: "Oracle",
      defaultTier: "high",
    });
    expect(CHAPTER_TAG_LABELS).toMatchObject({
      opening: "开场",
      buildup: "铺垫",
      climax: "高潮",
      aftermath: "余韵",
      transit: "过渡",
      filler: "日常",
    });
  });

  it("defaults marker to a capable model tier", () => {
    expect(AGENT_META.marker.defaultTier).toBe("high");
  });
});
