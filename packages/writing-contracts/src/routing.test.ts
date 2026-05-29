import { describe, expect, it } from "vitest";
import {
  ChapterTagSchema,
  ModelRouteSchema,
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

describe("routing agent metadata", () => {
  it("exports the nine top-level routable agents", () => {
    expect(ROUTABLE_AGENTS).toEqual([
      "writer",
      "architect",
      "reviser",
      "extractor",
      "reconciler",
      "auditor",
      "planner",
      "composer",
      "consolidator",
    ]);
  });

  it("exports metadata and labels for routing UI consumers", () => {
    expect(AGENT_META.writer.role).toBe("Writer");
    expect(AGENT_META.consolidator.muse).toBe("乌拉尼亚");
    expect(CHAPTER_TAG_LABELS).toMatchObject({
      opening: "开场",
      buildup: "铺垫",
      climax: "高潮",
      aftermath: "余韵",
      transit: "过渡",
      filler: "日常",
    });
  });
});
