import { describe, it, expect } from "vitest";
import type { ContextSourceKind, ContextItem } from "./context.js";

describe("ContextSourceKind codex", () => {
  it("accepts a codex context item", () => {
    const item: ContextItem = {
      layer: "long_term",
      sourceKind: "codex",
      sourceId: "codex/character/codex:character:lin",
      reason: "relevant",
      excerpt: "...",
      priority: 800,
      tokensEstimate: 20,
    };
    const k: ContextSourceKind = "codex";
    expect([item.sourceKind, k]).toEqual(["codex", "codex"]);
  });
});
