import { describe, it, expect } from "vitest";
import {
  CharacterSchema,
  DecisionOpsSchema,
  DecisionSchema,
  FactUsageStatsSchema,
  TemporalFactSchema,
  TasteRuleOpsSchema,
  TasteRuleSchema,
  SecretSchema,
  SecretOpsSchema,
  StagedOutlineSchema,
  RuntimeStateSchema,
  RuntimeStateDeltaSchema,
  emptyRuntimeState,
  deltaSliceKeys,
} from "./state";

describe("TemporalFact schema", () => {
  it("parses a minimal fact and applies defaults", () => {
    const fact = TemporalFactSchema.parse({
      id: "tf-1",
      subject: "林秋",
      predicate: "at_location",
      object: "青阳殿",
      validFrom: 5,
      sourceChapter: 5,
    });
    expect(fact.validUntil).toBeNull();
    expect(fact.provenance).toBe("extracted");
    expect(fact.confidence).toBe(0.8);
  });

  it("RuntimeState defaults temporalFacts to [] (old snapshots load)", () => {
    const state = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 3 },
      characters: [],
      hooks: [],
      summaries: [],
    });
    expect(state.temporalFacts).toEqual([]);
  });

  it("emptyRuntimeState includes temporalFacts: []", () => {
    expect(emptyRuntimeState().temporalFacts).toEqual([]);
  });

  it("RuntimeStateDelta accepts temporalFactOps with defaults", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 5,
      temporalFactOps: { upsert: [] },
    });
    expect(delta.temporalFactOps?.retract).toEqual([]);
    expect(delta.temporalFactOps?.expire).toEqual([]);
  });

  it("deltaSliceKeys includes facts/<id> for upserted facts", () => {
    const keys = deltaSliceKeys(
      RuntimeStateDeltaSchema.parse({
        chapter: 5,
        temporalFactOps: {
          upsert: [
            {
              id: "tf-9",
              subject: "a",
              predicate: "b",
              object: "c",
              validFrom: 5,
              sourceChapter: 5,
            },
          ],
        },
      }),
    );
    expect(keys).toContain("facts/tf-9");
  });
});

describe("PM-2 factUsageStats", () => {
  it("FactUsageStats fills numeric defaults", () => {
    const s = FactUsageStatsSchema.parse({});
    expect(s.positive).toBe(0);
    expect(s.negative).toBe(0);
    expect(s.bySignal).toEqual({});
    expect(s.byPurpose).toEqual({});
  });

  it("RuntimeState defaults factUsageStats to {}", () => {
    const st = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 0 },
      characters: [], hooks: [], summaries: [],
    });
    expect(st.factUsageStats).toEqual({});
  });

  it("emptyRuntimeState includes factUsageStats", () => {
    expect(emptyRuntimeState().factUsageStats).toEqual({});
  });

  it("deltaSliceKeys lists usage stat keys", () => {
    const keys = deltaSliceKeys({
      chapter: 4,
      summaryAppends: [], summaryConsolidations: [], notes: [],
      factUsageStatsOps: { upsert: { "f1": { positive: 1, negative: 0, bySignal: {}, byPurpose: {} } } },
    });
    expect(keys).toContain("usage/f1");
  });
});

describe("PM-2 schema amendments", () => {
  it("Character defaults aliases to []", () => {
    const c = CharacterSchema.parse({ id: "c1", name: "林烬", role: "protagonist" });
    expect(c.aliases).toEqual([]);
  });

  it("TemporalFact defaults status to canonical and lastEvidenceChapter to undefined", () => {
    const f = TemporalFactSchema.parse({
      id: "f1", subject: "林烬", predicate: "拥有", object: "黑钥匙",
      validFrom: 3, sourceChapter: 3,
    });
    expect(f.status).toBe("canonical");
    expect(f.lastEvidenceChapter).toBeUndefined();
  });

  it("TemporalFact accepts explicit status + lastEvidenceChapter", () => {
    const f = TemporalFactSchema.parse({
      id: "f2", subject: "林烬", predicate: "拥有", object: "黑钥匙",
      validFrom: 3, sourceChapter: 3, status: "contested", lastEvidenceChapter: 9,
    });
    expect(f.status).toBe("contested");
    expect(f.lastEvidenceChapter).toBe(9);
  });
});

describe("PM-5a Decision", () => {
  it("defaults status to active and round-trips", () => {
    const d = DecisionSchema.parse({
      id: "d1", text: "反派改为可悲的悲剧人物", kind: "narrative",
      decidedAtChapter: 5, sessionId: "s1", createdAt: "2026-06-02T00:00:00Z",
    });
    expect(d.status).toBe("active");
    expect(d.projectedFactId).toBeUndefined();
  });
  it("RuntimeState defaults decisions to []", () => {
    const s = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 0 }, characters: [], hooks: [], summaries: [],
    });
    expect(s.decisions).toEqual([]);
  });
  it("emptyRuntimeState includes empty decisions", () => {
    expect(emptyRuntimeState().decisions).toEqual([]);
  });
});

describe("PM-5b TasteRule", () => {
  it("defaults severity-less parse fields", () => {
    const r = TasteRuleSchema.parse({
      id: "t1", text: "少用比喻", category: "ai-tell", severity: "soft", createdAt: "2026-06-03T00:00:00Z",
    });
    expect(r.status).toBe("active");
    expect(r.source).toBe("seeded");
    expect(r.bannedTokens).toEqual([]);
  });

  it("RuntimeState defaults tasteRules to []", () => {
    const s = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 0 }, characters: [], hooks: [], summaries: [],
    });
    expect(s.tasteRules).toEqual([]);
  });

  it("emptyRuntimeState includes empty tasteRules", () => {
    expect(emptyRuntimeState().tasteRules).toEqual([]);
  });
});

describe("PM-6 Secret", () => {
  it("PM-6: SecretSchema defaults status=hidden + clues=[]", () => {
    const s = SecretSchema.parse({ id: "secret_1", text: "凶手是管家", revealChapter: 20, createdAt: "t" });
    expect(s.status).toBe("hidden");
    expect(s.clues).toEqual([]);
    expect(s.kind).toBeUndefined();
  });

  it("PM-6: RuntimeState.secrets defaults [] (pre-#6 snapshot loads)", () => {
    const st = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 0 }, characters: [], hooks: [], summaries: [],
    });
    expect(st.secrets).toEqual([]);
    expect(emptyRuntimeState().secrets).toEqual([]);
  });

  it("PM-6: deltaSliceKeys tracks secrets/<id> for upsert + setStatus", () => {
    const keys = deltaSliceKeys({
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      secretOps: { upsert: [{ id: "secret_1", text: "x", revealChapter: 5, status: "hidden", clues: [], createdAt: "t" }], setStatus: [{ id: "secret_2", status: "retracted" }] },
    });
    expect(keys).toContain("secrets/secret_1");
    expect(keys).toContain("secrets/secret_2");
  });
});

describe("StagedOutline", () => {
  it("StagedOutlineSchema parses a full staged outline", () => {
    const outline = StagedOutlineSchema.parse({
      chapter: 3,
      memo: "body",
      goal: "g",
      isGoldenOpening: false,
      threadRefs: [],
      status: "staged",
      stagedAtChapter: 1,
      stagedAt: "2026-06-03T00:00:00Z",
    });

    expect(outline.chapter).toBe(3);
    expect(outline.status).toBe("staged");
  });

  it("RuntimeStateDelta accepts stagedOutlineOps", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 1,
      stagedOutlineOps: {
        upsert: [],
        setStatus: [{ chapter: 3, status: "consumed" }],
      },
    });

    expect(delta.stagedOutlineOps?.setStatus[0]?.chapter).toBe(3);
  });

  it("RuntimeState defaults stagedOutlines to []", () => {
    const state = RuntimeStateSchema.parse({
      worldClock: { currentChapter: 0 },
      characters: [],
      hooks: [],
      summaries: [],
    });

    expect(state.stagedOutlines).toEqual([]);
  });

  it("StagedOutlineSchema defaults wordBudget to 3000", () => {
    const outline = StagedOutlineSchema.parse({
      chapter: 5,
      memo: "body",
      goal: "g",
      isGoldenOpening: false,
      threadRefs: [],
      status: "staged",
      stagedAtChapter: 1,
      stagedAt: "2026-06-03T00:00:00Z",
    });

    expect(outline.wordBudget).toBe(3000);
  });

  it("StagedOutlineSchema preserves explicit wordBudget", () => {
    const outline = StagedOutlineSchema.parse({
      chapter: 5,
      memo: "body",
      goal: "g",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 2800,
      status: "staged",
      stagedAtChapter: 1,
      stagedAt: "2026-06-03T00:00:00Z",
    });

    expect(outline.wordBudget).toBe(2800);
  });

  it("StagedOutlineSchema rejects non-positive wordBudget", () => {
    expect(() =>
      StagedOutlineSchema.parse({
        chapter: 5,
        memo: "body",
        goal: "g",
        isGoldenOpening: false,
        threadRefs: [],
        wordBudget: 0,
        status: "staged",
        stagedAtChapter: 1,
        stagedAt: "2026-06-03T00:00:00Z",
      }),
    ).toThrow();
  });
});

describe("PM-5a DecisionOps", () => {
  it("parses with defaults", () => {
    const ops = DecisionOpsSchema.parse({});
    expect(ops.upsert).toEqual([]);
    expect(ops.setStatus).toEqual([]);
  });
  it("deltaSliceKeys includes decisions/<id>", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 3,
      decisionOps: {
        upsert: [{ id: "d1", text: "x", kind: "process", decidedAtChapter: 3, sessionId: "s", createdAt: "t" }],
        setStatus: [{ id: "d0", status: "superseded" }],
      },
    });
    const keys = deltaSliceKeys(delta);
    expect(keys).toContain("decisions/d1");
    expect(keys).toContain("decisions/d0");
  });
});

describe("PM-5b TasteRuleOps", () => {
  it("parses defaults", () => {
    const ops = TasteRuleOpsSchema.parse({});
    expect(ops.upsert).toEqual([]);
    expect(ops.setStatus).toEqual([]);
  });

  it("deltaSliceKeys includes taste/<id>", () => {
    const d = RuntimeStateDeltaSchema.parse({
      chapter: 1,
      tasteRuleOps: {
        upsert: [{ id: "t1", text: "x", category: "ai-tell", severity: "soft", createdAt: "t" }],
        setStatus: [{ id: "t0", status: "retracted" }],
      },
    });
    const k = deltaSliceKeys(d);
    expect(k).toContain("taste/t1");
    expect(k).toContain("taste/t0");
  });
});
