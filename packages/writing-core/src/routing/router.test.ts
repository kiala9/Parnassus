import { describe, expect, it } from "vitest";
import type { RouterConfig } from "@muses/writing-contracts";
import { Router } from "./router.js";

function makeConfig(overrides: Partial<RouterConfig> = {}): RouterConfig {
  return {
    defaults: {
      provider: "anthropic",
      model: "claude-sonnet-4",
      temperature: 0.7,
    },
    routes: [],
    ...overrides,
  };
}

describe("Router", () => {
  it("falls back to defaults when no routes are configured", () => {
    const router = new Router(makeConfig());
    const resolved = router.resolve({ agent: "writer" });
    expect(resolved.matched).toBe(false);
    expect(resolved.model).toBe("claude-sonnet-4");
  });

  it("matches a route by agent only", () => {
    const router = new Router(
      makeConfig({
        routes: [
          { agent: "writer", model: "claude-opus-4", temperature: 0.8 },
        ],
      }),
    );
    const resolved = router.resolve({ agent: "writer" });
    expect(resolved.matched).toBe(true);
    expect(resolved.model).toBe("claude-opus-4");
    expect(resolved.temperature).toBe(0.8);
    expect(resolved.matchedIndex).toBe(0);
  });

  it("matches by chapterTag condition", () => {
    const router = new Router(
      makeConfig({
        routes: [
          {
            agent: "writer",
            when: { chapterTag: "climax" },
            model: "claude-opus-4",
            temperature: 0.85,
          },
          { agent: "writer", model: "claude-sonnet-4", temperature: 0.7 },
        ],
      }),
    );
    const climax = router.resolve({ agent: "writer", chapterTag: "climax" });
    expect(climax.matched).toBe(true);
    expect(climax.model).toBe("claude-opus-4");
    const normal = router.resolve({ agent: "writer", chapterTag: "buildup" });
    expect(normal.matched).toBe(true);
    expect(normal.matchedIndex).toBe(1);
    expect(normal.model).toBe("claude-sonnet-4");
  });

  it("matches by mode (Reviser per-mode routing)", () => {
    const router = new Router(
      makeConfig({
        routes: [
          { agent: "reviser", mode: "spot-fix", model: "gpt-4o-mini", temperature: 0.3 },
          { agent: "reviser", mode: "rewrite", model: "claude-opus-4", temperature: 0.7 },
        ],
      }),
    );
    const spotFix = router.resolve({ agent: "reviser", mode: "spot-fix" });
    expect(spotFix.matched).toBe(true);
    expect(spotFix.model).toBe("gpt-4o-mini");
    const rewrite = router.resolve({ agent: "reviser", mode: "rewrite" });
    expect(rewrite.matched).toBe(true);
    expect(rewrite.model).toBe("claude-opus-4");
  });

  it("matches by chapterRange", () => {
    const router = new Router(
      makeConfig({
        routes: [
          {
            agent: "writer",
            when: { chapterRange: { from: 1, to: 3 } },
            model: "claude-opus-4",
            temperature: 0.85,
          },
        ],
      }),
    );
    expect(router.resolve({ agent: "writer", chapterNumber: 2 }).matched).toBe(
      true,
    );
    expect(router.resolve({ agent: "writer", chapterNumber: 5 }).matched).toBe(
      false,
    );
    // No chapter number → range cannot match
    expect(router.resolve({ agent: "writer" }).matched).toBe(false);
  });

  it("does not match across agents", () => {
    const router = new Router(
      makeConfig({
        routes: [{ agent: "writer", model: "opus", temperature: 0.8 }],
      }),
    );
    expect(router.resolve({ agent: "auditor" }).matched).toBe(false);
  });

  it("honours route.provider override", () => {
    const router = new Router(
      makeConfig({
        routes: [
          {
            agent: "planner",
            provider: "openai",
            model: "gpt-5",
            temperature: 0.6,
          },
        ],
      }),
    );
    const resolved = router.resolve({ agent: "planner" });
    expect(resolved.provider).toBe("openai");
  });

  it("falls back to defaults when a route has no provider", () => {
    const router = new Router(
      makeConfig({
        routes: [{ agent: "writer", model: "opus", temperature: 0.8 }],
      }),
    );
    const resolved = router.resolve({ agent: "writer" });
    expect(resolved.provider).toBe("anthropic"); // from defaults
  });

  // ---------------------------------------------------------------------------
  // Subproject G — Layer 1: model-class lock for prose-producing agents.
  // ---------------------------------------------------------------------------

  describe("proseModelClass lock", () => {
    it("allows in-class prose routes (locked sonnet, writer→sonnet)", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            { agent: "writer", model: "claude-sonnet-4", temperature: 0.7 },
          ],
        }),
      );
      const resolved = router.resolve({ agent: "writer" });
      expect(resolved.matched).toBe(true);
      expect(resolved.model).toBe("claude-sonnet-4");
    });

    it("throws when prose agent resolves to a different class (sonnet locked → opus)", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            { agent: "writer", model: "claude-opus-4", temperature: 0.85 },
          ],
        }),
      );
      expect(() => router.resolve({ agent: "writer" })).toThrow(
        /class "opus".*locked to "sonnet"/,
      );
    });

    it("throws on a Reviser cross-class route too", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "opus",
          routes: [
            { agent: "reviser", mode: "spot-fix", model: "gpt-4o-mini", temperature: 0.3 },
          ],
        }),
      );
      expect(() =>
        router.resolve({ agent: "reviser", mode: "spot-fix" }),
      ).toThrow(/class "mini".*locked to "opus"/);
    });

    it("allowStyleClassMixing: true bypasses the class lock", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          allowStyleClassMixing: true,
          routes: [
            { agent: "writer", model: "claude-opus-4", temperature: 0.85 },
          ],
        }),
      );
      const resolved = router.resolve({ agent: "writer" });
      expect(resolved.matched).toBe(true);
      expect(resolved.model).toBe("claude-opus-4");
    });

    it("does not gate non-prose agents (Auditor with sonnet lock → opus is fine)", () => {
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            { agent: "auditor", model: "claude-opus-4", temperature: 0.4 },
          ],
        }),
      );
      const resolved = router.resolve({ agent: "auditor" });
      expect(resolved.matched).toBe(true);
      expect(resolved.model).toBe("claude-opus-4");
    });

    it("does not gate Composer/Planner/Extractor/Reconciler/Consolidator/Architect", () => {
      // Sanity: each non-prose agent should be allowed through with a
      // cross-class model even when the prose lock is on.
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            { agent: "planner", model: "claude-opus-4", temperature: 0.4 },
            { agent: "composer", model: "gpt-4o-mini", temperature: 0.4 },
            { agent: "extractor", model: "claude-opus-4", temperature: 0.4 },
            { agent: "reconciler", model: "gpt-4o-mini", temperature: 0.4 },
            { agent: "consolidator", model: "claude-opus-4", temperature: 0.4 },
            { agent: "architect", model: "gpt-4o-mini", temperature: 0.4 },
          ],
        }),
      );
      expect(() => router.resolve({ agent: "planner" })).not.toThrow();
      expect(() => router.resolve({ agent: "composer" })).not.toThrow();
      expect(() => router.resolve({ agent: "extractor" })).not.toThrow();
      expect(() => router.resolve({ agent: "reconciler" })).not.toThrow();
      expect(() => router.resolve({ agent: "consolidator" })).not.toThrow();
      expect(() => router.resolve({ agent: "architect" })).not.toThrow();
    });

    it("skips check when proseModelClass is undefined (back-compat)", () => {
      // No lock → cross-class prose routes are silently allowed.
      const router = new Router(
        makeConfig({
          routes: [
            { agent: "writer", model: "claude-opus-4", temperature: 0.85 },
          ],
        }),
      );
      expect(() => router.resolve({ agent: "writer" })).not.toThrow();
    });

    it("skips check for unknown models (not in the curated map)", () => {
      // Brand-new SKU the map doesn't know about: don't second-guess the user.
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            { agent: "writer", model: "future-model-9000", temperature: 0.7 },
          ],
        }),
      );
      expect(() => router.resolve({ agent: "writer" })).not.toThrow();
    });

    it("strips provider/ prefix when looking up class", () => {
      // OpenCode/OmO style "anthropic/claude-opus-4" must classify same as
      // bare "claude-opus-4".
      const router = new Router(
        makeConfig({
          proseModelClass: "sonnet",
          routes: [
            {
              agent: "writer",
              model: "anthropic/claude-opus-4",
              temperature: 0.85,
            },
          ],
        }),
      );
      expect(() => router.resolve({ agent: "writer" })).toThrow(
        /class "opus".*locked to "sonnet"/,
      );
    });

    it("applies the lock to a fallback route (no match → defaults model)", () => {
      // When no route matches and the defaults model is cross-class, the
      // lock still bites — the fallback path isn't an escape hatch.
      const router = new Router({
        defaults: {
          provider: "anthropic",
          model: "claude-opus-4",
          temperature: 0.7,
        },
        routes: [],
        proseModelClass: "sonnet",
        allowStyleClassMixing: false,
      });
      expect(() => router.resolve({ agent: "writer" })).toThrow(
        /class "opus".*locked to "sonnet"/,
      );
    });
  });
});

import { EventBus } from "../events/event-bus.js";
import type {
  MusesEvent,
  RouterDecisionEvent,
} from "@muses/writing-contracts";

function makeBus(): { bus: EventBus; events: MusesEvent[] } {
  const events: MusesEvent[] = [];
  const bus = new EventBus();
  bus.onAny((e) => events.push(e));
  return { bus, events };
}

describe("Router.resolve emit", () => {
  it("emits router.decision reason=matched-route on a hit", () => {
    const { bus, events } = makeBus();
    const router = new Router(
      makeConfig({
        routes: [{ agent: "writer", model: "claude-opus-4", temperature: 0.8 }],
      }),
      { bus, bookId: "book-1" },
    );
    router.resolve({ agent: "writer" });
    const decisions = events.filter(
      (e): e is RouterDecisionEvent => e.type === "router.decision",
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.reason).toBe("matched-route");
    expect(decisions[0]!.resolved.model).toBe("claude-opus-4");
    expect(decisions[0]!.bookId).toBe("book-1");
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
