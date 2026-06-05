/**
 * ExtractorAgent temporalFacts tests.
 *
 * Drives the agent through the shared ScriptedRuntime harness (mirroring
 * consolidator.test.ts / reviser.test.ts) rather than poking at the
 * protected parseResponse directly, then asserts the tolerant coercion of
 * the new `temporalFacts` candidate array.
 */

import { describe, it, expect } from "vitest";
import type { AgentContext } from "@muses/writing-core";
import { EventBus } from "@muses/writing-core";
import type { RouteSpec } from "@muses/writing-contracts";
import { ExtractorAgent, type ExtractorInput } from "./extractor.js";
import { ScriptedRuntime } from "./test-runtime.js";

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.3,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 5,
    stage: "extracting",
    route,
  };
  return { ctx, provider };
}

const input: ExtractorInput = {
  chapterNumber: 5,
  chapterTitle: "青阳殿",
  chapterText: "林秋立于殿前。",
};

describe("ExtractorAgent temporalFacts", () => {
  it("parses temporalFacts candidates", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        temporalFacts: [
          { subject: "林秋", predicate: "at_location", object: "青阳殿", evidenceQuote: "林秋立于殿前" },
          { subject: "x", predicate: "y", object: "z" },
          { subject: 1, predicate: "bad" }, // malformed → dropped
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toHaveLength(2);
    expect(out.temporalFacts[0]?.subject).toBe("林秋");
  });

  it("splits compound temporalFact subjects into atomic facts", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(
      () => true,
      JSON.stringify({
        chapter: 5,
        temporalFacts: [
          {
            subject: "赵四、林秋",
            predicate: "位于",
            object: "七号门内",
            evidenceQuote: "赵四、林秋位于七号门内",
            validFrom: 5,
            validUntil: null,
            status: "candidate",
          },
        ],
      }),
    );
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toEqual([
      {
        subject: "赵四",
        predicate: "位于",
        object: "七号门内",
        evidenceQuote: "赵四、林秋位于七号门内",
        validFrom: 5,
        validUntil: null,
        status: "candidate",
      },
      {
        subject: "林秋",
        predicate: "位于",
        object: "七号门内",
        evidenceQuote: "赵四、林秋位于七号门内",
        validFrom: 5,
        validUntil: null,
        status: "candidate",
      },
    ]);
  });

  it("defaults temporalFacts to [] when absent", async () => {
    const { ctx, provider } = buildHarness();
    provider.when(() => true, JSON.stringify({ chapter: 5 }));
    const agent = new ExtractorAgent();
    const out = await agent.invoke(input, ctx);
    expect(out.temporalFacts).toEqual([]);
  });
});
