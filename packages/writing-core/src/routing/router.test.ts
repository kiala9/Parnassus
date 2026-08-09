import { describe, expect, it } from "vitest";
import type {
  MusesEvent,
  RouterConfig,
  RouterDecisionEvent,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { Router } from "./router.js";

function makeConfig(overrides: Partial<RouterConfig> = {}): RouterConfig {
  return {
    schemaVersion: 2,
    agents: {},
    defaults: {
      provider: "anthropic",
      model: "D",
      temperature: 0.7,
    },
    allowStyleClassMixing: false,
    ...overrides,
  };
}

function makeSelectionConfig(
  overrides: Partial<RouterConfig> = {},
): RouterConfig {
  return makeConfig({
    agents: {
      writer: {
        models: [
          {
            id: "writer-a",
            provider: "anthropic",
            model: "A",
            primary: true,
            tags: [],
            temperature: 0.7,
          },
          {
            id: "writer-b",
            provider: "anthropic",
            model: "B",
            primary: false,
            tags: ["climax"],
            temperature: 0.8,
          },
        ],
      },
    },
    ...overrides,
  });
}

function makeBus(): { bus: EventBus; events: MusesEvent[] } {
  const events: MusesEvent[] = [];
  const bus = new EventBus();
  bus.onAny((e) => events.push(e));
  return { bus, events };
}

describe("Router", () => {
  it("deep-clones and freezes constructor config before any caller or listener can mutate it", () => {
    const config = makeSelectionConfig();
    const router = new Router(config);
    config.defaults.model = "mutated-default";
    config.agents!.writer!.models[0]!.model = "mutated-writer";
    expect(router.resolve({ agent: "writer" }).model).toBe("A");
    expect(Object.isFrozen(router.configSnapshot())).toBe(true);
    expect(Object.isFrozen(router.configSnapshot().defaults)).toBe(true);
    expect(Object.isFrozen(router.configSnapshot().agents!.writer!.models)).toBe(true);
  });
  it("ignores a legacy chapter tag and selects the configured primary model", () => {
    const router = new Router(makeSelectionConfig());
    const resolved = router.resolve({ agent: "writer", chapterTag: "climax" });

    expect(resolved.matched).toBe(true);
    expect(resolved.model).toBe("A");
  });

  it("ignores an unmatched legacy chapter tag and selects the primary model", () => {
    const router = new Router(makeSelectionConfig());
    const resolved = router.resolve({ agent: "writer", chapterTag: "filler" });

    expect(resolved.matched).toBe(true);
    expect(resolved.model).toBe("A");
  });

  it("uses the primary model when no chapter beat is supplied", () => {
    const router = new Router(makeSelectionConfig());
    const resolved = router.resolve({ agent: "writer" });

    expect(resolved.matched).toBe(true);
    expect(resolved.model).toBe("A");
  });

  it("falls back to defaults when the agent has no configured models", () => {
    const router = new Router(makeSelectionConfig());
    const resolved = router.resolve({ agent: "extractor" });

    expect(resolved.matched).toBe(false);
    expect(resolved.provider).toBe("anthropic");
    expect(resolved.model).toBe("D");
  });

  // Ship4 B2: alternates — the reroute candidates for content-filter
  // rejections. Everything the agent configured except the chosen route, in
  // array order, with defaults appended when distinct.
  it("alternates: configured non-chosen models in order, defaults appended", () => {
    const router = new Router(makeSelectionConfig());
    const alternates = router.alternates({ agent: "writer" });
    // chosen = A (primary); alternates = B (the other configured model) + defaults D
    expect(alternates.map((r) => r.model)).toEqual(["B", "D"]);
    expect(alternates[0]!.provider).toBe("anthropic");
    expect(alternates[0]!.temperature).toBe(0.8);
  });

  it("alternates: chapterTag cannot change the primary or alternate order", () => {
    const router = new Router(makeSelectionConfig());
    const alternates = router.alternates({ agent: "writer", chapterTag: "climax" });
    expect(alternates.map((r) => r.model)).toEqual(["B", "D"]);
  });

  it("alternates: agent with no configured models has none (defaults IS the route)", () => {
    const router = new Router(makeSelectionConfig());
    expect(router.alternates({ agent: "extractor" })).toEqual([]);
  });

  it("alternates: defaults not appended when identical to a configured alternate", () => {
    const router = new Router(
      makeSelectionConfig({
        defaults: { provider: "anthropic", model: "B", temperature: 0.7 },
      }),
    );
    const alternates = router.alternates({ agent: "writer" });
    expect(alternates.map((r) => r.model)).toEqual(["B"]);
  });

  it("does not select legacy tag-scoped models when no primary is configured", () => {
    const router = new Router(
      makeConfig({
        agents: {
          writer: {
            models: [
              {
                id: "writer-first",
                provider: "anthropic",
                model: "first",
                primary: false,
                tags: ["climax"],
                temperature: 0.7,
              },
              {
                id: "writer-second",
                provider: "anthropic",
                model: "second",
                primary: false,
                tags: ["climax"],
                temperature: 0.9,
              },
            ],
          },
        },
      }),
    );

    expect(router.resolve({ agent: "writer", chapterTag: "climax" })).toMatchObject({
      matched: false,
      model: "D",
    });
  });

  it("carries optional model fields into the resolved route", () => {
    const router = new Router(
      makeConfig({
        agents: {
          planner: {
            models: [
              {
                id: "planner-primary",
                provider: "openai",
                model: "gpt-5",
                primary: true,
                tags: [],
                temperature: 0.4,
                maxTokens: 4096,
                retries: { max: 2, on: "timeout" },
              },
            ],
          },
        },
      }),
    );

    expect(router.resolve({ agent: "planner" })).toMatchObject({
      matched: true,
      provider: "openai",
      model: "gpt-5",
      temperature: 0.4,
      maxTokens: 4096,
      retries: { max: 2, on: "timeout" },
    });
  });

  it("inherits defaults.maxTokens when a matched model omits maxTokens", () => {
    const router = new Router(
      makeConfig({
        defaults: {
          provider: "anthropic",
          model: "D",
          temperature: 0.7,
          maxTokens: 2048,
        },
        agents: {
          writer: {
            models: [
              {
                id: "writer-primary",
                provider: "anthropic",
                model: "A",
                primary: true,
                tags: [],
                temperature: 0.7,
              },
            ],
          },
        },
      }),
    );

    expect(router.resolve({ agent: "writer" }).maxTokens).toBe(2048);
  });

  it("ignores mode and intentTag during model selection", () => {
    const router = new Router(makeSelectionConfig());

    expect(
      router.resolve({ agent: "writer", mode: "spot-fix", intentTag: "x" }).model,
    ).toBe("A");
  });

  describe("proseModelClass lock", () => {
    it("throws when a prose agent resolves to a different class", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "opus",
          agents: {
            writer: {
              models: [
                {
                  id: "writer-sonnet",
                  provider: "anthropic",
                  model: "claude-sonnet-4",
                  primary: true,
                  tags: [],
                  temperature: 0.7,
                },
              ],
            },
          },
        }),
      );

      expect(() => router.resolve({ agent: "writer" })).toThrow(
        /class "sonnet".*locked to "opus"/,
      );
    });

    it("allows a cross-class prose route when allowStyleClassMixing is true", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "opus",
          allowStyleClassMixing: true,
          agents: {
            writer: {
              models: [
                {
                  id: "writer-sonnet",
                  provider: "anthropic",
                  model: "claude-sonnet-4",
                  primary: true,
                  tags: [],
                  temperature: 0.7,
                },
              ],
            },
          },
        }),
      );

      expect(() => router.resolve({ agent: "writer" })).not.toThrow();
    });

    it("does not gate non-prose agents", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          agents: {
            auditor: {
              models: [
                {
                  id: "auditor-opus",
                  provider: "anthropic",
                  model: "claude-opus-4",
                  primary: true,
                  tags: [],
                  temperature: 0.4,
                },
              ],
            },
          },
        }),
      );

      expect(() => router.resolve({ agent: "auditor" })).not.toThrow();
    });

    it("applies the lock to a fallback route", () => {
      const router = new Router(
        makeConfig({
          defaults: {
            provider: "anthropic",
            model: "claude-opus-4",
            temperature: 0.7,
          },
          proseModelClass: "sonnet",
        }),
      );

      expect(() => router.resolve({ agent: "writer" })).toThrow(
        /class "opus".*locked to "sonnet"/,
      );
    });
  });
});

describe("Router.resolve emit", () => {
  it("emits router.decision reason=matched-route on a hit", () => {
    const { bus, events } = makeBus();
    const router = new Router(makeSelectionConfig(), { bus, bookId: "book-1" });

    router.resolve({ agent: "writer" });

    const decisions = events.filter(
      (e): e is RouterDecisionEvent => e.type === "router.decision",
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.reason).toBe("matched-route");
    expect(decisions[0]!.resolved.model).toBe("A");
    expect(decisions[0]!.bookId).toBe("book-1");
    expect(decisions[0]!.routeAuthority).toEqual({
      owner: "router-config",
      version: 2,
    });
    expect(router.routeAuthority()).toEqual(decisions[0]!.routeAuthority);
  });

  it("emits router.decision reason=defaults-fallback on miss", () => {
    const { bus, events } = makeBus();
    const router = new Router(makeConfig(), { bus, bookId: "book-1" });

    router.resolve({ agent: "auditor" });

    const decisions = events.filter(
      (e): e is RouterDecisionEvent => e.type === "router.decision",
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.reason).toBe("defaults-fallback");
    expect(decisions[0]!.resolved.matched).toBe(false);
  });

  it("does not emit and does not throw when bus is not provided", () => {
    const router = new Router(makeConfig());

    expect(() => router.resolve({ agent: "writer" })).not.toThrow();
  });
});

describe("Router reasoningEffort", () => {
  it("carries the chosen model's reasoningEffort onto the resolved route", () => {
    const router = new Router(
      makeConfig({
        agents: {
          writer: {
            models: [
              {
                id: "w1",
                provider: "opencode-go",
                model: "deepseek-v4-pro",
                primary: true,
                tags: [],
                temperature: 0.7,
                reasoningEffort: "high",
              },
            ],
          },
        },
      }),
    );
    const resolved = router.resolve({ agent: "writer" });
    expect(resolved.matched).toBe(true);
    expect(resolved.reasoningEffort).toBe("high");
  });

  it("leaves reasoningEffort undefined on the fallback route", () => {
    const router = new Router(makeConfig());
    const resolved = router.resolve({ agent: "writer" });
    expect(resolved.matched).toBe(false);
    expect(resolved.reasoningEffort).toBeUndefined();
  });
});
