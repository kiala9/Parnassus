import { describe, expect, it } from "vitest";
import type { RouterConfig } from "@muses/writing-contracts";
import { migrateRouterConfig } from "./migrate.js";

describe("migrateRouterConfig", () => {
  it("converts an unconditional v1 route into a primary v2 model", () => {
    const { config, warnings } = migrateRouterConfig({
      defaults: { provider: "anthropic", model: "s", temperature: 0.7 },
      routes: [
        {
          agent: "writer",
          model: "opus",
          provider: "anthropic",
          temperature: 0.8,
        },
      ],
    });

    expect(warnings).toEqual([]);
    expect(config.schemaVersion).toBe(2);
    expect(config.agents.writer?.models).toEqual([
      expect.objectContaining({
        provider: "anthropic",
        model: "opus",
        primary: true,
        tags: [],
        temperature: 0.8,
      }),
    ]);
  });

  it("converts a v1 chapterTag condition into model tags", () => {
    const { config, warnings } = migrateRouterConfig({
      defaults: { provider: "anthropic", model: "s", temperature: 0.7 },
      routes: [
        {
          agent: "writer",
          model: "opus",
          provider: "anthropic",
          temperature: 0.8,
          when: { chapterTag: "climax" },
        },
      ],
    });

    expect(warnings).toEqual([]);
    expect(config.agents.writer?.models[0]).toMatchObject({
      primary: false,
      tags: ["climax"],
      model: "opus",
    });
  });

  it("drops unsupported chapterRange conditions and emits a warning", () => {
    const { config, warnings } = migrateRouterConfig({
      defaults: { provider: "anthropic", model: "s", temperature: 0.7 },
      routes: [
        {
          agent: "writer",
          model: "opus",
          provider: "anthropic",
          temperature: 0.8,
          when: { chapterRange: { from: 1, to: 3 } },
        },
      ],
    });

    expect(config.agents.writer?.models[0]).toMatchObject({
      primary: false,
      tags: [],
      model: "opus",
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("chapterRange");
  });

  it("merges duplicate v1 routes and unions their tags", () => {
    const { config } = migrateRouterConfig({
      defaults: { provider: "anthropic", model: "s", temperature: 0.7 },
      routes: [
        {
          agent: "writer",
          provider: "anthropic",
          model: "opus",
          temperature: 0.8,
          maxTokens: 4096,
          when: { chapterTag: "climax" },
        },
        {
          agent: "writer",
          provider: "anthropic",
          model: "opus",
          temperature: 0.8,
          maxTokens: 4096,
          when: { chapterTag: "opening" },
        },
      ],
    });

    const models = config.agents.writer?.models ?? [];
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      provider: "anthropic",
      model: "opus",
      temperature: 0.8,
      maxTokens: 4096,
      primary: false,
    });
    expect(models[0]?.tags).toEqual(["climax", "opening"]);
  });

  it("preserves defaults and prose class lock fields", () => {
    const { config } = migrateRouterConfig({
      defaults: {
        provider: "anthropic",
        model: "claude-sonnet-4",
        temperature: 0.7,
        maxTokens: 2048,
      },
      proseModelClass: "sonnet",
      allowStyleClassMixing: true,
      routes: [
        {
          agent: "reviser",
          model: "claude-sonnet-4",
          temperature: 0.5,
        },
      ],
    });

    expect(config.defaults).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-4",
      temperature: 0.7,
      maxTokens: 2048,
    });
    expect(config.proseModelClass).toBe("sonnet");
    expect(config.allowStyleClassMixing).toBe(true);
  });

  it("returns v2 input unchanged with no warnings", () => {
    const v2: RouterConfig = {
      schemaVersion: 2,
      agents: {
        writer: {
          models: [
            {
              id: "writer-primary",
              provider: "anthropic",
              model: "claude-sonnet-4",
              primary: true,
              tags: [],
              temperature: 0.7,
            },
          ],
        },
      },
      defaults: {
        provider: "anthropic",
        model: "claude-sonnet-4",
        temperature: 0.7,
      },
      allowStyleClassMixing: false,
    };

    const { config, warnings } = migrateRouterConfig(v2);

    expect(warnings).toEqual([]);
    expect(config).toEqual(v2);
  });
});
