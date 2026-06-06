import { describe, it, expect } from "vitest";
import { MusesEventSchema } from "./events.js";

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
