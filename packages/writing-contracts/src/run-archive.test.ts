import { describe, it, expect } from "vitest";
import { RunArchiveEventSchema, RunMetaSchema } from "./run-archive.js";

describe("RunArchiveEvent", () => {
  it("parses each event variant by discriminator", () => {
    const variants = [
      { type: "run-started", t: 0, runId: "r1", chapter: 12, bookId: "b1" },
      { type: "stage-entered", t: 100, stage: "planning", agent: "planner" },
      { type: "delta", t: 110, stage: "planning", agent: "planner", kind: "thinking", text: "想…" },
      { type: "delta", t: 220, stage: "writing", agent: "writer", kind: "text", text: "夜色…" },
      { type: "stage-exited", t: 500, stage: "writing", model: "m", tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
      { type: "run-ended", t: 900, terminated: "completed", totals: { tokens: { prompt: 3, completion: 4 }, cost: 0.02, durationMs: 900 } },
    ];
    for (const v of variants) expect(RunArchiveEventSchema.parse(v).type).toBe(v.type);
  });

  it("rejects an unknown event type", () => {
    expect(() => RunArchiveEventSchema.parse({ type: "bogus", t: 0 })).toThrow();
  });

  it("parses RunMeta", () => {
    const meta = RunMetaSchema.parse({
      runId: "r1",
      chapter: 12,
      bookId: "b1",
      startedAt: 1000,
      status: "running",
      recordingComplete: true,
    });
    expect(meta.status).toBe("running");
  });
});
