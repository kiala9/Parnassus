import { describe, it, expect } from "vitest";
import { MusesEventSchema } from "./events.js";
import { TokenUsageSchema } from "./agent.js";

describe("Audit Token Economy v1: four-class TokenUsage", () => {
  it("accepts optional cacheRead/cacheWrite and stays back-compat", () => {
    expect(TokenUsageSchema.parse({ prompt: 10, completion: 5 }))
      .toEqual({ prompt: 10, completion: 5 });
    expect(TokenUsageSchema.parse({ prompt: 10, completion: 5, cacheRead: 800, cacheWrite: 200 }))
      .toEqual({ prompt: 10, completion: 5, cacheRead: 800, cacheWrite: 200 });
    expect(() => TokenUsageSchema.parse({ prompt: 10, completion: 5, cacheRead: -1 })).toThrow();
  });

  it("llm.call event round-trips cache token classes", () => {
    const ev = MusesEventSchema.parse({
      type: "llm.call",
      eventId: "e1", timestamp: "2026-06-11T00:00:00Z", bookId: "b1", chapter: 2,
      agent: "auditor", stage: "auditing",
      route: {
        provider: "openai", model: "gpt-5.5", temperature: 0.2, matched: true,
      },
      promptHash: "h1",
      tokens: { prompt: 1000, completion: 200, cacheRead: 800, cacheWrite: 150 },
      durationMs: 1200, status: "success", providerRequestCount: 3,
    });
    expect(ev.type).toBe("llm.call");
    if (ev.type === "llm.call") {
      expect(ev.tokens?.cacheRead).toBe(800);
      expect(ev.tokens?.cacheWrite).toBe(150);
      expect(ev.providerRequestCount).toBe(3);
    }
  });

  it("keeps provider attempt counts optional for legacy events and rejects invalid deltas", () => {
    const base = {
      type: "llm.call" as const,
      eventId: "legacy",
      timestamp: "2026-06-11T00:00:00Z",
      bookId: "b1",
      agent: "writer",
      stage: "writing" as const,
      route: { provider: "p", model: "m", temperature: 0, matched: true },
      promptHash: "h",
      durationMs: 1,
      status: "success" as const,
    };
    expect(MusesEventSchema.safeParse(base).success).toBe(true);
    expect(MusesEventSchema.safeParse({ ...base, providerRequestCount: -1 }).success).toBe(false);
  });
});

describe("PM-5a decision.lifecycle event", () => {
  it("parses inside the MusesEvent union", () => {
    const ev = MusesEventSchema.parse({
      type: "decision.lifecycle",
      eventId: "e1", timestamp: "2026-06-02T00:00:00Z", bookId: "b1", chapter: 5,
      decisionId: "d1", text: "反派改可悲", kind: "narrative",
      action: "recorded", actor: "orchestrator",
    });
    expect(ev.type).toBe("decision.lifecycle");
  });
});

describe("PM-5b taste.lifecycle event", () => {
  it("parses in union", () => {
    const ev = MusesEventSchema.parse({
      type: "taste.lifecycle",
      eventId: "e1",
      timestamp: "2026-06-03T00:00:00Z",
      bookId: "b1",
      tasteRuleId: "t1",
      text: "少用比喻",
      category: "ai-tell",
      action: "recorded",
      actor: "orchestrator",
    });
    expect(ev.type).toBe("taste.lifecycle");
  });
});

describe("P7-2-ad continuity interval suggestion event", () => {
  it("parses in the MusesEvent union", () => {
    const ev = MusesEventSchema.parse({
      type: "continuity.intervalSuggestion",
      eventId: "e1",
      timestamp: "2026-06-06T00:00:00Z",
      bookId: "b1",
      chapter: 30,
      suggestionId: "cis-1",
      consecutivePasses: 3,
      currentIntervalChapters: 10,
      suggestedIntervalChapters: 20,
    });

    expect(ev.type).toBe("continuity.intervalSuggestion");
  });
});
