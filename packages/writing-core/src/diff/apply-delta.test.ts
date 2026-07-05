import { describe, it, expect } from "vitest";
import { applyDelta } from "./apply-delta.js";
import {
  emptyRuntimeState,
  type RuntimeState,
  type RuntimeStateDelta,
  type StagedOutline,
  type TemporalFact,
  type ContinuityAuditReview,
  type ContinuityAuditCacheEntry,
  type PredicateKeywordProposal,
  type CpfSuppressionMask,
  type RuleWritebackPatch,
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

// Ledger hygiene (2026-07-05): exclusive-family facts (location/alive_state/
// relationship_stance) must not accumulate as forever-open rows. Upserting a
// new exclusive-family fact closes the subject's older open facts of the same
// family at validUntil = newFact.validFrom — same "live through the transition
// chapter, not beyond" convention as retract. Before this, a subject collected
// one open 位于 per chapter (ch20 had four live canonical locations at once)
// and every consumer had to guess which one was current.
describe("applyDelta temporalFactOps — exclusive-family supersede", () => {
  function locFact(id: string, chapter: number, object: string, over: Partial<TemporalFact> = {}): TemporalFact {
    return fact({ id, predicate: "位于", object, validFrom: chapter, sourceChapter: chapter, ...over });
  }

  function upsertDelta(chapter: number, facts: TemporalFact[]): RuntimeStateDelta {
    return {
      chapter,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: facts, retract: [], expire: [] },
    };
  }

  it("closes the subject's older open location facts at the new fact's validFrom", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [locFact("tf-old", 29, "塔基")] };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-new", 30, "祭塔石门外")]));

    const old = next.temporalFacts.find((f) => f.id === "tf-old");
    expect(old?.validUntil).toBe(30);
    expect(next.temporalFacts.find((f) => f.id === "tf-new")?.validUntil).toBeNull();
  });

  it("closes all accumulated open location facts in one pass", () => {
    const start = {
      ...emptyRuntimeState(),
      temporalFacts: [
        locFact("tf-20a", 20, "杂役房通铺"),
        locFact("tf-20b", 20, "井边"),
        locFact("tf-25", 25, "井底"),
      ],
    };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-new", 30, "祭塔石门外")]));

    expect(next.temporalFacts.filter((f) => f.id !== "tf-new").every((f) => f.validUntil === 30)).toBe(true);
  });

  it("leaves other subjects, closed facts, and dead-status facts untouched", () => {
    const start = {
      ...emptyRuntimeState(),
      temporalFacts: [
        locFact("tf-other", 29, "石门内", { subject: "李寒" }),
        locFact("tf-closed", 21, "废柴窑", { validUntil: 21 }),
        locFact("tf-dead", 25, "废棚", { status: "superseded" }),
      ],
    };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-new", 30, "祭塔石门外")]));

    expect(next.temporalFacts.find((f) => f.id === "tf-other")?.validUntil).toBeNull();
    expect(next.temporalFacts.find((f) => f.id === "tf-closed")?.validUntil).toBe(21);
    expect(next.temporalFacts.find((f) => f.id === "tf-dead")?.validUntil).toBeNull();
  });

  it("does not close same-chapter facts (within-chapter movement sequences stay open)", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [locFact("tf-same", 30, "塔基")] };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-new", 30, "街巷")]));

    expect(next.temporalFacts.find((f) => f.id === "tf-same")?.validUntil).toBeNull();
  });

  it("does not close facts of non-exclusive families or different families", () => {
    const start = {
      ...emptyRuntimeState(),
      temporalFacts: [
        fact({ id: "tf-pos", predicate: "持有", object: "铜钥匙", validFrom: 25, sourceChapter: 25 }),
      ],
    };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-new", 30, "祭塔石门外")]));

    expect(next.temporalFacts.find((f) => f.id === "tf-pos")?.validUntil).toBeNull();
  });

  it("relationship_stance closes only the same subject+object pair", () => {
    const start = {
      ...emptyRuntimeState(),
      temporalFacts: [
        fact({ id: "tf-st-a", predicate: "忠于", object: "李寒", validFrom: 25, sourceChapter: 25 }),
        fact({ id: "tf-st-b", predicate: "忠于", object: "苏晴", validFrom: 25, sourceChapter: 25 }),
      ],
    };

    const next = applyDelta(start, upsertDelta(30, [
      fact({ id: "tf-st-new", predicate: "敌视", object: "李寒", validFrom: 30, sourceChapter: 30 }),
    ]));

    expect(next.temporalFacts.find((f) => f.id === "tf-st-a")?.validUntil).toBe(30);
    expect(next.temporalFacts.find((f) => f.id === "tf-st-b")?.validUntil).toBeNull();
  });

  it("upsert-replace by id does not close the replaced fact itself", () => {
    const start = { ...emptyRuntimeState(), temporalFacts: [locFact("tf-1", 29, "塔基")] };

    const next = applyDelta(start, upsertDelta(30, [locFact("tf-1", 30, "祭塔石门外")]));

    expect(next.temporalFacts).toHaveLength(1);
    expect(next.temporalFacts[0]?.validUntil).toBeNull();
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

const baseReview: ContinuityAuditReview = {
  reviewId: "cr-1",
  chapterRange: { from: 41, to: 50 },
  status: "blocked",
  issues: [
    { id: "ci-1", severity: "block", kind: "missing_transition", title: "t", description: "d", evidence: [], suggestedAction: "s" },
  ],
  summary: "s",
  modelTrace: { provider: "anthropic", model: "m", promptVersion: "0.1.0", generatedAt: "t" },
  acceptances: [],
};

const baseCache: ContinuityAuditCacheEntry = {
  cacheId: "cc-1", reviewId: "cr-1", chapterRange: { from: 41, to: 50 },
  outcome: "valid", preflightSignals: [], curatorParseStatus: "unparsed",
  proposalIds: [], createdAt: "t",
};

const baseProposal: PredicateKeywordProposal = {
  id: "pkp-1",
  family: "transition",
  keyword: "转赴",
  matchMode: "includes",
  polarity: "transition",
  scope: "book",
  confidence: 0.5,
  examples: [{ reviewId: "cr-1", issueId: "ci-1", chapter: 50 }],
  status: "proposed",
  createdAt: "t",
};

const baseMask: CpfSuppressionMask = {
  maskId: "mask-1",
  issueFingerprint: {
    kind: "direct_contradiction",
    subject: "张三",
    predicateFamily: "location",
    scope: { fromChapter: 5, toChapter: 8 },
  },
  sourceReviewId: "cr-1",
  sourceIssueId: "ci-1",
  settledAt: "t",
  chapterAtCreation: 8,
  writebackRejected: false,
  status: "active",
};

const basePatch: RuleWritebackPatch = {
  id: "rwp-1",
  targetStore: "book-rules",
  scope: "book",
  entityId: "张三",
  ruleFamily: "location",
  baseVersion: 0,
  expectedEntityHash: "",
  operations: [],
  sourceMaskIds: ["mask-1"],
  rationale: "test",
  status: "pending",
  createdAt: "t",
};

describe("p7-2-ad applyDelta continuity audit ops", () => {
  it("preserves continuity interval tuning fields across unrelated deltas", () => {
    const start = {
      ...emptyRuntimeState(),
      consecutiveContinuityPasses: 3,
      continuityIntervalOverride: 15,
      forceContinuityAuditNextChapter: true,
      continuityIntervalSuggestions: [
        {
          id: "cis-1",
          kind: "continuity_interval_suggestion" as const,
          status: "pending" as const,
          triggerPasses: 3,
          currentIntervalChapters: 10,
          suggestedIntervalChapters: 15,
          createdAt: "2026-06-06T00:00:00.000Z",
        },
      ],
    };

    const next = applyDelta(start, {
      chapter: 50,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    });

    expect(next.consecutiveContinuityPasses).toBe(3);
    expect(next.continuityIntervalOverride).toBe(15);
    expect(next.forceContinuityAuditNextChapter).toBe(true);
    expect(next.continuityIntervalSuggestions).toHaveLength(1);
  });

  it("upserts a review then replaces by reviewId", () => {
    const s1 = applyDelta(emptyRuntimeState(), {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditReviewOps: { upsert: [baseReview], addAcceptance: [] },
    });
    expect(s1.continuityAuditReviews).toHaveLength(1);
    const s2 = applyDelta(s1, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditReviewOps: { upsert: [{ ...baseReview, summary: "v2" }], addAcceptance: [] },
    });
    expect(s2.continuityAuditReviews).toHaveLength(1);
    expect(s2.continuityAuditReviews[0]!.summary).toBe("v2");
  });

  it("addAcceptance appends to the matching review", () => {
    const start = { ...emptyRuntimeState(), continuityAuditReviews: [baseReview] };
    const next = applyDelta(start, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditReviewOps: {
        upsert: [],
        addAcceptance: [
          { reviewId: "cr-1", acceptance: { issueId: "ci-1", decision: "accepted", acceptedAtChapter: 50, createdAt: "t" } },
        ],
      },
    });
    expect(next.continuityAuditReviews[0]!.acceptances).toHaveLength(1);
    expect(next.continuityAuditReviews[0]!.acceptances[0]!.issueId).toBe("ci-1");
  });

  it("upserts a cache entry then flips curator status", () => {
    const s1 = applyDelta(emptyRuntimeState(), {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditCacheOps: { upsert: [baseCache], setCuratorStatus: [] },
    });
    expect(s1.continuityAuditCache).toHaveLength(1);
    const s2 = applyDelta(s1, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditCacheOps: { upsert: [], setCuratorStatus: [{ cacheId: "cc-1", status: "parsed" }] },
    });
    expect(s2.continuityAuditCache[0]!.curatorParseStatus).toBe("parsed");
  });

  it("records proposal ids when curator marks a cache entry parsed", () => {
    const start = { ...emptyRuntimeState(), continuityAuditCache: [baseCache] };
    const next = applyDelta(start, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditCacheOps: {
        upsert: [],
        setCuratorStatus: [
          { cacheId: "cc-1", status: "parsed", proposalIds: ["pkp-1"] },
        ],
      },
    });

    expect(next.continuityAuditCache[0]).toMatchObject({
      curatorParseStatus: "parsed",
      proposalIds: ["pkp-1"],
    });
  });

  it("stamps provenance only for data it actually wrote (no phantom keys)", () => {
    // Regression for the dual-review MAJOR: deltaSliceKeys produced
    // continuityReviews/* keys while applyDelta had no handler, so provenance
    // was stamped for a review never written. With the handler, the stamped key
    // now corresponds to real data.
    const next = applyDelta(
      emptyRuntimeState(),
      {
        chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
        continuityAuditReviewOps: { upsert: [baseReview], addAcceptance: [] },
      },
      { generatedBy: { agent: "auditor-consistency", promptVersion: "1.0.0", model: "m", chapter: 50 } },
    );
    expect(next.provenance["continuityReviews/cr-1"]).toBeDefined();
    expect(next.continuityAuditReviews.find((r) => r.reviewId === "cr-1")).toBeDefined();
  });

  it("does not throw on raw-cast state missing continuity buckets", () => {
    const legacy = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete legacy.continuityAuditReviews;
    delete legacy.continuityAuditCache;
    const next = applyDelta(legacy as unknown as RuntimeState, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      continuityAuditReviewOps: { upsert: [baseReview], addAcceptance: [] },
    });
    expect(next.continuityAuditReviews).toHaveLength(1);
  });
});

describe("p7-2-ad applyDelta predicate keyword proposal ops", () => {
  it("upserts a proposal then replaces by id", () => {
    const s1 = applyDelta(emptyRuntimeState(), {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      predicateKeywordProposalOps: { upsert: [baseProposal], setStatus: [] },
    });
    expect(s1.predicateKeywordProposals).toHaveLength(1);

    const s2 = applyDelta(s1, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      predicateKeywordProposalOps: {
        upsert: [{ ...baseProposal, confidence: 0.8 }],
        setStatus: [],
      },
    });
    expect(s2.predicateKeywordProposals).toHaveLength(1);
    expect(s2.predicateKeywordProposals[0]!.confidence).toBe(0.8);
  });

  it("sets proposal status by id", () => {
    const start = { ...emptyRuntimeState(), predicateKeywordProposals: [baseProposal] };
    const next = applyDelta(start, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      predicateKeywordProposalOps: {
        upsert: [],
        setStatus: [{ id: "pkp-1", status: "approved" }],
      },
    });

    expect(next.predicateKeywordProposals[0]!.status).toBe("approved");
  });

  it("does not reset terminal proposal decisions when rerun upserts proposed", () => {
    const start = {
      ...emptyRuntimeState(),
      predicateKeywordProposals: [
        {
          ...baseProposal,
          status: "rejected" as const,
          curatorNote: "human rejected",
        },
      ],
    };

    const next = applyDelta(start, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      predicateKeywordProposalOps: {
        upsert: [{ ...baseProposal, status: "proposed", confidence: 1 }],
        setStatus: [],
      },
    });

    expect(next.predicateKeywordProposals).toHaveLength(1);
    expect(next.predicateKeywordProposals[0]).toMatchObject({
      status: "rejected",
      confidence: 0.5,
      curatorNote: "human rejected",
    });
  });

  it("does not throw on raw-cast state missing predicateKeywordProposals", () => {
    const legacy = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete legacy.predicateKeywordProposals;
    const next = applyDelta(legacy as unknown as RuntimeState, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      predicateKeywordProposalOps: { upsert: [baseProposal], setStatus: [] },
    });

    expect(next.predicateKeywordProposals).toHaveLength(1);
  });
});

describe("p7-3 applyDelta CPF mask and writeback patch ops", () => {
  it("upserts CPF masks and updates status by maskId", () => {
    const s1 = applyDelta(emptyRuntimeState(), {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      cpfSuppressionMaskOps: { upsert: [baseMask], setStatus: [] },
    });
    expect(s1.cpfSuppressionMasks).toHaveLength(1);

    const s2 = applyDelta(s1, {
      chapter: 51, summaryAppends: [], summaryConsolidations: [], notes: [],
      cpfSuppressionMaskOps: {
        upsert: [{ ...baseMask, writebackRejected: true }],
        setStatus: [{ maskId: "mask-1", status: "expired" }],
      },
    });

    expect(s2.cpfSuppressionMasks).toHaveLength(1);
    expect(s2.cpfSuppressionMasks[0]).toMatchObject({
      maskId: "mask-1",
      writebackRejected: true,
      status: "expired",
    });
  });

  it("upserts rule writeback patches and updates status by id", () => {
    const s1 = applyDelta(emptyRuntimeState(), {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      ruleWritebackPatchOps: { upsert: [basePatch], setStatus: [] },
    });
    expect(s1.ruleWritebackPatches).toHaveLength(1);

    const s2 = applyDelta(s1, {
      chapter: 51, summaryAppends: [], summaryConsolidations: [], notes: [],
      ruleWritebackPatchOps: {
        upsert: [{ ...basePatch, rationale: "updated" }],
        setStatus: [{ id: "rwp-1", status: "superseded" }],
      },
    });

    expect(s2.ruleWritebackPatches).toHaveLength(1);
    expect(s2.ruleWritebackPatches[0]).toMatchObject({
      id: "rwp-1",
      rationale: "updated",
      status: "superseded",
    });
  });

  it("does not throw on raw-cast state missing P7-3 mask and patch buckets", () => {
    const legacy = { ...emptyRuntimeState() } as Record<string, unknown>;
    delete legacy.cpfSuppressionMasks;
    delete legacy.ruleWritebackPatches;

    const next = applyDelta(legacy as unknown as RuntimeState, {
      chapter: 50, summaryAppends: [], summaryConsolidations: [], notes: [],
      cpfSuppressionMaskOps: { upsert: [baseMask], setStatus: [] },
      ruleWritebackPatchOps: { upsert: [basePatch], setStatus: [] },
    });

    expect(next.cpfSuppressionMasks).toHaveLength(1);
    expect(next.ruleWritebackPatches).toHaveLength(1);
  });
});
