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
});
