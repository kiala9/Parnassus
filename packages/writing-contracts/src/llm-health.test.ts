import { describe, expect, it } from "vitest";
import {
  LlmHealthEventSchema,
  LlmHealthStateSchema,
  MusesEventSchema,
  type LlmHealthEvent,
} from "./events.js";

const base = {
  type: "llm.health" as const,
  eventId: "llmh_1",
  timestamp: "2026-07-03T12:00:00.000Z",
  bookId: "book-1",
  agent: "planner",
  stage: "planning",
  provider: "opencode-go",
  model: "glm-5.2",
  state: "retrying" as const,
  attempt: 2,
  maxAttempts: 5,
};

describe("LlmHealthEventSchema", () => {
  it("round-trips a full event", () => {
    const event: LlmHealthEvent = {
      ...base,
      runId: "run-9",
      classification: "transient",
      reason: "HTTP 429 rate limited",
      nextRetryMs: 4_000,
    };
    expect(LlmHealthEventSchema.parse(event)).toEqual(event);
  });

  it("parses the minimal event (runId/classification/reason/nextRetryMs optional)", () => {
    expect(LlmHealthEventSchema.parse(base)).toEqual(base);
  });

  it("accepts every ratified state and rejects unknown states", () => {
    for (const state of ["connecting", "streaming", "settling", "retrying", "failed", "ok"]) {
      expect(LlmHealthStateSchema.parse(state)).toBe(state);
    }
    expect(() => LlmHealthEventSchema.parse({ ...base, state: "idle" })).toThrow();
  });

  it("requires bookId", () => {
    const { bookId: _dropped, ...withoutBook } = base;
    expect(() => LlmHealthEventSchema.parse(withoutBook)).toThrow();
  });

  it("rejects unknown classification", () => {
    expect(() =>
      LlmHealthEventSchema.parse({ ...base, classification: "mystery" }),
    ).toThrow();
  });

  it("is a member of the MusesEvent discriminated union", () => {
    const parsed = MusesEventSchema.parse(base);
    expect(parsed.type).toBe("llm.health");
  });
});
