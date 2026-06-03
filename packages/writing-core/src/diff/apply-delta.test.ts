import { describe, it, expect } from "vitest";
import { applyDelta } from "./apply-delta.js";
import {
  emptyRuntimeState,
  type RuntimeState,
  type RuntimeStateDelta,
  type StagedOutline,
  type TemporalFact,
} from "@muses/writing-contracts";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "tf-1",
    subject: "林秋",
    predicate: "at_location",
    object: "青阳殿",
    validFrom: 5,
    validUntil: null,
    sourceChapter: 5,
    provenance: "extracted",
    confidence: 0.8,
    ...over,
  };
}

describe("applyDelta temporalFactOps", () => {
  it("upsert adds a new fact and does not mutate input", () => {
    const before = emptyRuntimeState();
    const next = applyDelta(before, {
      chapter: 5,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [fact()], retract: [], expire: [] },
    });
    expect(next.temporalFacts).toHaveLength(1);
    expect(before.temporalFacts).toHaveLength(0); // immutable
  });

  it("upsert replaces an existing fact by id", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 6,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: {
        upsert: [fact({ object: "客栈" })],
        retract: [],
        expire: [],
      },
    });
    expect(next.temporalFacts).toHaveLength(1);
    expect(next.temporalFacts[0]?.object).toBe("客栈");
  });

  it("retract closes a fact at the delta chapter", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: ["tf-1"], expire: [] },
    });
    expect(next.temporalFacts[0]?.validUntil).toBe(8);
  });

  it("expire sets validUntil to the given chapter", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: [], expire: [{ id: "tf-1", until: 7 }] },
    });
    expect(next.temporalFacts[0]?.validUntil).toBe(7);
  });

  it("delta without temporalFactOps leaves facts untouched", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    const next = applyDelta(start, {
      chapter: 6,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    });
    expect(next.temporalFacts).toHaveLength(1);
  });
});

describe("applyDelta temporalFacts — robustness (review fixes)", () => {
  // MAJOR (Codex review): FileSystemSnapshotStore.hydrate() raw-casts
  // truth.json to RuntimeState without RuntimeStateSchema.parse, so a
  // pre-PM-1 snapshot yields `temporalFacts: undefined`. applyDelta must not
  // throw on `[...undefined]` when an existing book is upgraded.
  it("tolerates legacy state missing temporalFacts (raw-cast hydration)", () => {
    const legacy = { ...emptyRuntimeState() };
    delete (legacy as { temporalFacts?: unknown }).temporalFacts;
    const next = applyDelta(legacy, {
      chapter: 5,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    });
    expect(next.temporalFacts).toEqual([]);
  });

  // Opus review NIT: lock in the deeper aliasing guarantee — retract writes a
  // NEW object into the NEW array; the original fact object stays untouched.
  it("retract does not mutate the original fact object", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [fact()] };
    applyDelta(start, {
      chapter: 8,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [], retract: ["tf-1"], expire: [] },
    });
    expect(start.temporalFacts[0]?.validUntil).toBeNull();
  });
});

describe("PM-2 factUsageStats apply + hydrate guard", () => {
  it("upserts usage stats", () => {
    const before = emptyRuntimeState();
    const after = applyDelta(before, {
      chapter: 4,
      summaryAppends: [], summaryConsolidations: [], notes: [],
      factUsageStatsOps: {
        upsert: { "f1": { positive: 2, negative: 0, bySignal: { retrieved: 2 }, byPurpose: { write_chapter: 2 }, lastUsedChapter: 4 } },
      },
    });
    expect(after.factUsageStats["f1"]?.positive).toBe(2);
    expect(before.factUsageStats).toEqual({}); // immutability
  });

  it("does not throw on raw-cast hydrated state missing factUsageStats", () => {
    const raw = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete raw.factUsageStats; // simulate pre-PM-2 truth.json JSON.parse cast
    const after = applyDelta(raw as never, {
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      factUsageStatsOps: { upsert: { "f1": { positive: 1, negative: 0, bySignal: {}, byPurpose: {} } } },
    });
    expect(after.factUsageStats["f1"]?.positive).toBe(1);
  });
});

const baseDecision = {
  id: "d1", text: "反派改可悲", kind: "narrative" as const,
  status: "active" as const, decidedAtChapter: 5, sessionId: "s1",
  createdAt: "2026-06-02T00:00:00Z",
};

describe("PM-5a applyDelta decisionOps", () => {
  it("upserts a decision", () => {
    const next = applyDelta(emptyRuntimeState(), {
      chapter: 5, summaryAppends: [], summaryConsolidations: [], notes: [],
      decisionOps: { upsert: [baseDecision], setStatus: [] },
    });
    expect(next.decisions).toHaveLength(1);
    expect(next.decisions[0]!.text).toBe("反派改可悲");
  });

  it("setStatus flips an existing decision", () => {
    const start: RuntimeState = { ...emptyRuntimeState(), decisions: [baseDecision] };
    const next = applyDelta(start, {
      chapter: 6, summaryAppends: [], summaryConsolidations: [], notes: [],
      decisionOps: { upsert: [], setStatus: [{ id: "d1", status: "superseded" }] },
    });
    expect(next.decisions[0]!.status).toBe("superseded");
  });

  it("narrative projection lands decision AND authored fact in one delta", () => {
    const next = applyDelta(emptyRuntimeState(), {
      chapter: 5, summaryAppends: [], summaryConsolidations: [], notes: [],
      decisionOps: { upsert: [{ ...baseDecision, projectedFactId: "f1" }], setStatus: [] },
      temporalFactOps: {
        upsert: [{ id: "f1", subject: "反派", predicate: "性格", object: "悲剧",
          validFrom: 5, validUntil: null, sourceChapter: 5,
          provenance: "authored", confidence: 1, status: "canonical" }],
        retract: [], expire: [],
      },
    });
    expect(next.decisions).toHaveLength(1);
    expect(next.temporalFacts).toHaveLength(1);
    expect(next.temporalFacts[0]!.provenance).toBe("authored");
  });

  it("does not throw on raw-cast state missing decisions (pre-PM-5a truth.json)", () => {
    // Mimic FileSystemSnapshotStore.hydrate()'s `JSON.parse() as RuntimeState`:
    // an object with NO `decisions` key, cast to RuntimeState.
    const legacy = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete legacy.decisions;
    const next = applyDelta(legacy as unknown as RuntimeState, {
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      decisionOps: { upsert: [baseDecision], setStatus: [] },
    });
    expect(next.decisions).toHaveLength(1);
  });
});

const baseRule = {
  id: "t1",
  text: "少用比喻",
  category: "ai-tell" as const,
  severity: "soft" as const,
  bannedTokens: [],
  source: "seeded" as const,
  status: "active" as const,
  createdAt: "t",
};

function stagedOutline(over: Partial<StagedOutline> = {}): StagedOutline {
  return {
    chapter: 3,
    memo: "a",
    goal: "g",
    isGoldenOpening: false,
    threadRefs: [],
    status: "staged",
    stagedAtChapter: 1,
    stagedAt: "t",
    ...over,
  };
}

describe("PM-5b applyDelta tasteRuleOps", () => {
  it("upserts a taste rule", () => {
    const next = applyDelta(emptyRuntimeState(), {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      tasteRuleOps: { upsert: [baseRule], setStatus: [] },
    });
    expect(next.tasteRules).toHaveLength(1);
  });

  it("setStatus flips to retracted", () => {
    const start = { ...emptyRuntimeState(), tasteRules: [baseRule] };
    const next = applyDelta(start, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      tasteRuleOps: { upsert: [], setStatus: [{ id: "t1", status: "retracted" }] },
    });
    expect(next.tasteRules[0]!.status).toBe("retracted");
  });

  it("does not throw on raw-cast state missing tasteRules", () => {
    const legacy = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete legacy.tasteRules;
    const next = applyDelta(legacy as unknown as RuntimeState, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      tasteRuleOps: { upsert: [baseRule], setStatus: [] },
    });
    expect(next.tasteRules).toHaveLength(1);
  });
});

describe("applyDelta stagedOutlineOps", () => {
  it("stagedOutlineOps.upsert adds then replaces by chapter", () => {
    const s0 = emptyRuntimeState();
    const s1 = applyDelta(s0, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      stagedOutlineOps: { upsert: [stagedOutline()], setStatus: [] },
    });
    expect(s1.stagedOutlines).toHaveLength(1);

    const s2 = applyDelta(s1, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      stagedOutlineOps: {
        upsert: [stagedOutline({ memo: "b", goal: "g2" })],
        setStatus: [],
      },
    });

    expect(s2.stagedOutlines).toHaveLength(1);
    expect(s2.stagedOutlines[0]!.memo).toBe("b");
  });

  it("stagedOutlineOps.setStatus flips status by chapter", () => {
    const s0: RuntimeState = {
      ...emptyRuntimeState(),
      stagedOutlines: [stagedOutline()],
    };
    const s1 = applyDelta(s0, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      stagedOutlineOps: {
        upsert: [],
        setStatus: [{ chapter: 3, status: "consumed" }],
      },
    });

    expect(s1.stagedOutlines[0]!.status).toBe("consumed");
  });

  it("hydrate guard: state without stagedOutlines does not throw", () => {
    const raw = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete raw.stagedOutlines;

    const s1 = applyDelta(raw as never, {
      chapter: 1,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      stagedOutlineOps: {
        upsert: [stagedOutline({ chapter: 2 })],
        setStatus: [],
      },
    });

    expect(s1.stagedOutlines).toHaveLength(1);
  });
});

describe("PM-6 applyDelta secretOps", () => {
  it("PM-6: applyDelta upserts + setStatus on secrets", () => {
    const s0 = { id: "secret_1", text: "凶手是管家", revealChapter: 20, status: "hidden" as const, clues: [], createdAt: "t" };
    const st1 = applyDelta(emptyRuntimeState(), {
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      secretOps: { upsert: [s0], setStatus: [] },
    });
    expect(st1.secrets).toHaveLength(1);
    const st2 = applyDelta(st1, {
      chapter: 2, summaryAppends: [], summaryConsolidations: [], notes: [],
      secretOps: { upsert: [], setStatus: [{ id: "secret_1", status: "revealed" }] },
    });
    expect(st2.secrets[0]!.status).toBe("revealed");
  });

  it("PM-6: raw-cast pre-#6 truth (no secrets field) does not crash on apply", () => {
    const raw = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete raw.secrets; // simulate pre-PM-6 snapshot hydrated via JSON.parse() as RuntimeState
    const next = applyDelta(raw as never, {
      chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [],
      secretOps: { upsert: [{ id: "s", text: "x", revealChapter: 5, status: "hidden", clues: [], createdAt: "t" }], setStatus: [] },
    });
    expect(next.secrets).toHaveLength(1);
  });
});
