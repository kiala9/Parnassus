import { describe, it, expect } from "vitest";
import { buildDecisionDelta } from "./decisions.js";

const ctx = {
  decisionId: "d1", factId: "f1", decidedAtChapter: 5,
  sessionId: "s1", createdAt: "2026-06-02T00:00:00Z",
};

describe("buildDecisionDelta", () => {
  it("narrative with fact projects an authored TemporalFact", () => {
    const { decision, delta } = buildDecisionDelta(
      { text: "反派改可悲", kind: "narrative", fact: { subject: "反派", predicate: "性格", object: "悲剧" } },
      ctx,
    );
    expect(decision.projectedFactId).toBe("f1");
    expect(delta.decisionOps!.upsert).toHaveLength(1);
    expect(delta.temporalFactOps!.upsert[0]!.provenance).toBe("authored");
    expect(delta.temporalFactOps!.upsert[0]!.validFrom).toBe(5);
  });

  it("process decision projects nothing", () => {
    const { decision, delta } = buildDecisionDelta(
      { text: "先写3章再统一改", kind: "process" }, ctx,
    );
    expect(decision.projectedFactId).toBeUndefined();
    expect(delta.temporalFactOps).toBeUndefined();
  });

  it("narrative WITHOUT a fact triple goes to the bucket only (spec §8.1)", () => {
    const { decision, delta } = buildDecisionDelta({ text: "气氛压抑些", kind: "narrative" }, ctx);
    expect(decision.projectedFactId).toBeUndefined();
    expect(delta.temporalFactOps).toBeUndefined();
  });

  it("supersedes flips old status + expires old projected fact", () => {
    const old = { id: "d0", text: "反派纯恶", kind: "narrative" as const, status: "active" as const,
      decidedAtChapter: 2, sessionId: "s0", createdAt: "t0", projectedFactId: "f0" };
    const { delta } = buildDecisionDelta(
      { text: "反派改可悲", kind: "narrative", supersedes: "d0", fact: { subject: "反派", predicate: "性格", object: "悲剧" } },
      { ...ctx, supersededDecision: old },
    );
    expect(delta.decisionOps!.setStatus).toEqual([{ id: "d0", status: "superseded" }]);
    expect(delta.temporalFactOps!.expire).toEqual([{ id: "f0", until: 5 }]);
  });
});
