import { describe, expect, it } from "vitest";
import { loadPrompt } from "./loader.js";
import type { PromptRef } from "@muses/writing-contracts";

const baseRef = {
  language: "zh",
  domain: "webnovel",
  version: "0.0.1",
} as const;

describe("loadPrompt", () => {
  it.each([
    "architect",
    "planner",
    "writer",
    "extractor",
    "reconciler",
    "auditor",
    "reviser",
    "consolidator",
  ])("loads the %s prompt with valid frontmatter", (agent) => {
    const ref = { agent, ...baseRef } as PromptRef;
    const loaded = loadPrompt(ref);
    expect(loaded.frontmatter.agent).toBe(agent);
    expect(loaded.frontmatter.version).toBe("0.0.1");
    expect(loaded.frontmatter.language).toBe("zh");
    expect(loaded.systemPrompt.length).toBeGreaterThan(100);
  });

  it("accepts version=latest as wildcard", () => {
    const ref: PromptRef = { agent: "writer", language: "zh", domain: "webnovel", version: "latest" };
    const loaded = loadPrompt(ref);
    // The returned ref should be pinned to the actual file version
    expect(loaded.ref.version).toBe("0.0.1");
  });

  it("rejects mismatched version when allowLatest=false", () => {
    const ref: PromptRef = { agent: "writer", language: "zh", domain: "webnovel", version: "9.9.9" };
    expect(() => loadPrompt(ref, { allowLatest: false })).toThrow(
      /version mismatch/i,
    );
  });

  it("throws when the agent file is missing", () => {
    const ref: PromptRef = {
      // composer has no prompt file — it doesn't make LLM calls, so the
      // loader should refuse to find one for it.
      agent: "composer",
      language: "zh",
      domain: "webnovel",
      version: "0.0.1",
    };
    expect(() => loadPrompt(ref)).toThrow(/prompt not found/i);
  });
});
