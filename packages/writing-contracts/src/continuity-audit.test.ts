import { describe, it, expect } from "vitest";
import {
  CONTINUITY_AUDIT_SCHEDULE_BOUNDS,
  ContinuityAuditScheduleConfigSchema,
  validateContinuityInterval,
  ContinuityAuditIssueSchema,
  ContinuityAuditReviewSchema,
  continuityBlockingIssues,
  isContinuitySettled,
  ContinuityAuditCacheEntrySchema,
  ContinuityAuditFailureClassSchema,
  ContinuityIntervalSuggestionSchema,
  CpfSuppressionMaskSchema,
  PredicateKeywordProposalSchema,
  CandidateTokenSchema,
  CandidateToken,
  candidateTokensMatch,
  RuleWritebackPatchSchema,
} from "./continuity-audit.js";
import { AgentNameSchema } from "./agent.js";
import { ROUTABLE_AGENTS, AGENT_META } from "./routing-agents.js";
import { PipelinePhaseSchema, isAllowedTransition } from "./pipeline.js";
import {
  RuntimeStateSchema,
  RuntimeStateDeltaSchema,
  emptyRuntimeState,
  deltaSliceKeys,
} from "./state.js";
import * as contracts from "./index.js";

describe("continuity audit schedule config", () => {
  it("keeps the four thresholds separate", () => {
    expect(CONTINUITY_AUDIT_SCHEDULE_BOUNDS).toEqual({
      defaultIntervalChapters: 10,
      recommendedMinIntervalChapters: 5,
      billingWarningBelowChapters: 5,
      maxIntervalChapters: 20,
    });
  });

  it("defaults intervalChapters to 10", () => {
    expect(ContinuityAuditScheduleConfigSchema.parse({}).intervalChapters).toBe(10);
  });

  it("flags a billing warning below 5 but does not clamp", () => {
    expect(validateContinuityInterval(3)).toEqual({
      value: 3,
      clamped: false,
      billingWarning: true,
    });
  });

  it("clamps above the hard maximum of 20", () => {
    expect(validateContinuityInterval(40)).toEqual({
      value: 20,
      clamped: true,
      billingWarning: false,
    });
  });

  it("reports clamped for a fractional input above the maximum (e.g. 20.9)", () => {
    // Regression: the original input — not the floored value — decides `clamped`,
    // so 20.9 (which the user typed above 20) is flagged, not silently accepted.
    expect(validateContinuityInterval(20.9)).toEqual({
      value: 20,
      clamped: true,
      billingWarning: false,
    });
  });

  it("passes a normal interval through untouched", () => {
    expect(validateContinuityInterval(10)).toEqual({
      value: 10,
      clamped: false,
      billingWarning: false,
    });
  });

  it("floors a non-positive interval to 1 (cannot be zero)", () => {
    expect(validateContinuityInterval(0).value).toBe(1);
  });
});

const sampleIssue = {
  id: "ci-1",
  severity: "block" as const,
  kind: "missing_transition" as const,
  title: "无过渡的地点跳变",
  description: "第 51 章主角突然在皇城，第 50 章还在边关，无任何转场。",
  evidence: [{ chapter: 51, quote: "他站在皇城门前", source: "chapter" as const }],
  suggestedAction: "补一段从边关到皇城的转场或交代时间跨度。",
};

const sampleReview = {
  reviewId: "cr-1",
  chapterRange: { from: 41, to: 50 },
  status: "blocked" as const,
  issues: [sampleIssue],
  summary: "1 处地点连续性断裂。",
  modelTrace: {
    provider: "anthropic",
    model: "claude-opus-4-8",
    promptVersion: "0.1.0",
    generatedAt: "2026-06-06T00:00:00.000Z",
  },
};

describe("continuityIssueRevisableInChapter", () => {
  const ev = (source: string, chapter: number, quote?: string) =>
    ({ source, chapter, ...(quote !== undefined ? { quote } : {}) });

  it("rejects issues whose evidence is all upstream (truth/summary)", () => {
    // 遗老 incident shape: ch30 truth fact vs volume summary, current chapter 31.
    expect(contracts.continuityIssueRevisableInChapter(
      { evidence: [ev("truth", 30, "遗老 逃出 塔基暗梯"), ev("summary", 21, "遗老被碾碎")] },
      31,
    )).toBe(false);
  });

  it("rejects chapter-source evidence anchored in an earlier chapter only", () => {
    expect(contracts.continuityIssueRevisableInChapter(
      { evidence: [ev("chapter", 29, "林秋退后半步")] },
      31,
    )).toBe(false);
  });

  it("accepts when at least one evidence quote anchors in the current chapter", () => {
    expect(contracts.continuityIssueRevisableInChapter(
      { evidence: [ev("truth", 30), ev("chapter", 31, "本章句子")] },
      31,
    )).toBe(true);
  });

  it("accepts current-chapter evidence regardless of source label", () => {
    // CA sometimes cites the current draft through the summary wording.
    expect(contracts.continuityIssueRevisableInChapter(
      { evidence: [ev("summary", 31, "本章梗概句")] },
      31,
    )).toBe(true);
  });

  it("accepts preflight evidence (preflight always involves the current draft)", () => {
    expect(contracts.continuityIssueRevisableInChapter(
      { evidence: [ev("preflight", 29)] },
      31,
    )).toBe(true);
  });

  it("allows issues with no evidence (cannot tell)", () => {
    expect(contracts.continuityIssueRevisableInChapter({ evidence: [] }, 31)).toBe(true);
  });
});

describe("continuity audit issue + review", () => {
  it("round-trips a review", () => {
    const parsed = ContinuityAuditReviewSchema.parse(sampleReview);
    expect(parsed.issues[0]!.kind).toBe("missing_transition");
    expect(parsed.acceptances).toEqual([]); // defaulted
  });

  it("rejects an unknown issue kind", () => {
    const bad = { ...sampleIssue, kind: "vibes" };
    expect(ContinuityAuditIssueSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects predicate_signal_gap as an issue kind", () => {
    const result = ContinuityAuditIssueSchema.safeParse({
      id: "i1",
      severity: "warn",
      kind: "predicate_signal_gap",
      title: "test",
      description: "test",
      suggestedAction: "test",
      predicateHint: { keyword: "x", family: "location", polarity: "state" },
    });
    expect(result.success).toBe(false);
  });

  it("accepts a timeline_drift kind issue (remaining kinds still work)", () => {
    const result = ContinuityAuditIssueSchema.safeParse({
      ...sampleIssue,
      kind: "timeline_drift",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a review status other than passed|blocked", () => {
    const bad = { ...sampleReview, status: "failed_closed" };
    expect(ContinuityAuditReviewSchema.safeParse(bad).success).toBe(false);
  });

  it("continuityBlockingIssues returns block + warn (not info)", () => {
    const review = ContinuityAuditReviewSchema.parse({
      ...sampleReview,
      issues: [
        sampleIssue,
        { ...sampleIssue, id: "ci-2", severity: "warn" },
        { ...sampleIssue, id: "ci-3", severity: "info" },
      ],
    });
    expect(continuityBlockingIssues(review).map((i) => i.id)).toEqual(["ci-1", "ci-2"]);
  });

  it("rejects status:passed when a block/warn issue is present (refine)", () => {
    const contradictory = { ...sampleReview, status: "passed" as const };
    expect(ContinuityAuditReviewSchema.safeParse(contradictory).success).toBe(false);
  });

  it("accepts status:blocked with a warn-only issue list", () => {
    const r = ContinuityAuditReviewSchema.safeParse({
      ...sampleReview,
      status: "blocked",
      issues: [{ ...sampleIssue, severity: "warn" }],
    });
    expect(r.success).toBe(true);
  });

  it("accepts status:passed with only info issues (or none)", () => {
    expect(
      ContinuityAuditReviewSchema.safeParse({
        ...sampleReview,
        status: "passed",
        issues: [{ ...sampleIssue, severity: "info" }],
      }).success,
    ).toBe(true);
    expect(
      ContinuityAuditReviewSchema.safeParse({
        ...sampleReview,
        status: "passed",
        issues: [],
      }).success,
    ).toBe(true);
  });

  it("isContinuitySettled requires every block+warn issue accepted", () => {
    const review = ContinuityAuditReviewSchema.parse(sampleReview);
    expect(isContinuitySettled(review)).toBe(false);
    const settled = {
      ...review,
      acceptances: [
        {
          issueId: "ci-1",
          decision: "accepted" as const,
          acceptedAtChapter: 50,
          createdAt: "2026-06-06T00:00:00.000Z",
        },
      ],
    };
    expect(isContinuitySettled(ContinuityAuditReviewSchema.parse(settled))).toBe(true);
  });
});

describe("continuity audit cache entry", () => {
  it("round-trips a valid-review cache entry with defaults", () => {
    const e = ContinuityAuditCacheEntrySchema.parse({
      cacheId: "cc-1",
      reviewId: "cr-1",
      chapterRange: { from: 41, to: 50 },
      outcome: "valid",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(e.curatorParseStatus).toBe("unparsed");
    expect(e.proposalIds).toEqual([]);
    expect(e.preflightSignals).toEqual([]);
  });

  it("round-trips a fail-closed entry with a failure class + reason", () => {
    const e = ContinuityAuditCacheEntrySchema.parse({
      cacheId: "cc-2",
      chapterRange: { from: 51, to: 60 },
      outcome: "failed",
      failureClass: "invalid_json",
      reason: "auditor returned non-JSON",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(e.outcome).toBe("failed");
    expect(e.failureClass).toBe("invalid_json");
  });

  it("preserves deterministic preflight signals (spec §11), not just a count", () => {
    const e = ContinuityAuditCacheEntrySchema.parse({
      cacheId: "cc-3",
      reviewId: "cr-3",
      chapterRange: { from: 41, to: 50 },
      outcome: "valid",
      preflightSignals: [
        {
          id: "sc-1",
          kind: "missing_transition",
          severity: "warn",
          subject: "主角",
          predicateFamily: "location",
          chapters: [49, 50],
          explanation: "边关→皇城无转场",
        },
      ],
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(e.preflightSignals).toHaveLength(1);
    expect(e.preflightSignals[0]!.predicateFamily).toBe("location");
  });

  it("rejects a valid entry with no reviewId", () => {
    const r = ContinuityAuditCacheEntrySchema.safeParse({
      cacheId: "cc-4",
      chapterRange: { from: 41, to: 50 },
      outcome: "valid",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a failed entry with no failureClass", () => {
    const r = ContinuityAuditCacheEntrySchema.safeParse({
      cacheId: "cc-5",
      chapterRange: { from: 51, to: 60 },
      outcome: "failed",
      reason: "provider 500",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(r.success).toBe(false);
  });

  it("requires reason + failureClass for a skip-once entry (spec §8)", () => {
    const missing = ContinuityAuditCacheEntrySchema.safeParse({
      cacheId: "cc-6",
      chapterRange: { from: 51, to: 60 },
      outcome: "skipped",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(missing.success).toBe(false);

    const ok = ContinuityAuditCacheEntrySchema.safeParse({
      cacheId: "cc-7",
      chapterRange: { from: 51, to: 60 },
      outcome: "skipped",
      failureClass: "timeout",
      reason: "用户接受风险，本次跳过",
      createdAt: "2026-06-06T00:00:00.000Z",
    });
    expect(ok.success).toBe(true);
  });

  it("enumerates every fail-closed class from spec §8", () => {
    expect(ContinuityAuditFailureClassSchema.options).toEqual([
      "provider_failure",
      "timeout",
      "aborted",
      "invalid_json",
      "empty_review",
      "parse_error",
    ]);
  });
});

describe("predicate keyword proposals (Ship 5.1)", () => {
  it("round-trips a proposed keyword with defaults", () => {
    const proposal = PredicateKeywordProposalSchema.parse({
      id: "pkp-1",
      family: "knowledge_state",
      keyword: "察觉",
      matchMode: "includes",
      polarity: "state",
      scope: "book",
      confidence: 0.75,
      examples: [
        {
          reviewId: "cr-1",
          issueId: "ci-1",
          chapter: 12,
          quote: "她终于察觉了真相",
        },
      ],
      createdAt: "2026-06-06T00:00:00.000Z",
    });

    expect(proposal.status).toBe("proposed");
    expect(proposal.examples[0]!.quote).toBe("她终于察觉了真相");
  });

  it("uses the proposal family superset from spec section 13", () => {
    expect(PredicateKeywordProposalSchema.shape.family.options).toEqual([
      "location",
      "possession",
      "alive_state",
      "relationship_stance",
      "knowledge_state",
      "transition",
      "ignore",
    ]);
  });

  it("rejects confidence outside 0..1", () => {
    const result = PredicateKeywordProposalSchema.safeParse({
      id: "pkp-2",
      family: "transition",
      keyword: "前往",
      matchMode: "includes",
      polarity: "transition",
      scope: "book",
      confidence: 1.2,
      examples: [],
      createdAt: "2026-06-06T00:00:00.000Z",
    });

    expect(result.success).toBe(false);
  });
});

describe("CandidateToken", () => {
  const token: CandidateToken = {
    runId: "r1", roundIndex: 0, chapterIndex: 5, proposalId: "p1", candidateHash: "abc",
  };

  it("parses a valid token", () => {
    expect(CandidateTokenSchema.parse(token)).toEqual(token);
  });

  it("matches identical tokens", () => {
    expect(candidateTokensMatch(token, { ...token })).toBe(true);
  });

  it("rejects mismatched candidateHash", () => {
    expect(candidateTokensMatch(token, { ...token, candidateHash: "xyz" })).toBe(false);
  });

  it("rejects mismatched chapterIndex", () => {
    expect(candidateTokensMatch(token, { ...token, chapterIndex: 99 })).toBe(false);
  });

  it("rejects negative roundIndex", () => {
    expect(CandidateTokenSchema.safeParse({ ...token, roundIndex: -1 }).success).toBe(false);
  });
});

describe("continuity interval suggestions", () => {
  it("round-trips a durable interval suggestion notification", () => {
    const suggestion = ContinuityIntervalSuggestionSchema.parse({
      id: "cis-1",
      kind: "continuity_interval_suggestion",
      status: "pending",
      triggerPasses: 3,
      currentIntervalChapters: 10,
      suggestedIntervalChapters: 20,
      createdAt: "2026-06-06T00:00:00.000Z",
    });

    expect(suggestion.status).toBe("pending");
    expect(suggestion.suggestedIntervalChapters).toBe(20);
  });
});

describe("CpfSuppressionMask", () => {
  const validMask = {
    maskId: "mask-1",
    issueFingerprint: {
      kind: "missing_transition",
      subject: "张三",
      predicateFamily: "location",
      scope: { fromChapter: 5, toChapter: 8 },
    },
    sourceReviewId: "cr-1",
    sourceIssueId: "ci-1",
    settledAt: "2026-06-06T00:00:00.000Z",
    chapterAtCreation: 8,
  };

  it("parses a valid mask with defaults", () => {
    const mask = CpfSuppressionMaskSchema.parse(validMask);
    expect(mask.writebackRejected).toBe(false);
    expect(mask.status).toBe("active");
  });

  it("accepts explicit status", () => {
    const mask = CpfSuppressionMaskSchema.parse({
      ...validMask,
      status: "expired",
    });
    expect(mask.status).toBe("expired");
  });

  it("rejects invalid status", () => {
    expect(
      CpfSuppressionMaskSchema.safeParse({ ...validMask, status: "deleted" }).success,
    ).toBe(false);
  });
});

describe("RuleWritebackPatch", () => {
  const validPatch = {
    id: "rwp-1",
    targetStore: "book-rules",
    scope: "book" as const,
    entityId: "entity-1",
    ruleFamily: "location",
    baseVersion: 0,
    expectedEntityHash: "",
    operations: [{ op: "add", path: "/keywords/-", value: "察觉" }],
    sourceMaskIds: ["mask-1"],
    rationale: "CA found missing keyword",
    createdAt: "2026-06-06T00:00:00.000Z",
  };

  it("parses a new-entity patch (baseVersion=0, empty hash)", () => {
    const patch = RuleWritebackPatchSchema.parse(validPatch);
    expect(patch.baseVersion).toBe(0);
    expect(patch.expectedEntityHash).toBe("");
    expect(patch.status).toBe("pending");
  });

  it("accepts explicit supersedes", () => {
    const patch = RuleWritebackPatchSchema.parse({
      ...validPatch,
      supersedesPatchIds: ["rwp-0"],
      status: "applied",
    });
    expect(patch.supersedesPatchIds).toEqual(["rwp-0"]);
  });

  it("rejects scope other than book", () => {
    expect(
      RuleWritebackPatchSchema.safeParse({ ...validPatch, scope: "global" }).success,
    ).toBe(false);
  });

  it("rejects unknown status", () => {
    expect(
      RuleWritebackPatchSchema.safeParse({ ...validPatch, status: "deleted" }).success,
    ).toBe(false);
  });
});

describe("auditor-consistency routable slot (Ship 1, additive)", () => {
  it("AgentNameSchema accepts the two new names", () => {
    expect(AgentNameSchema.parse("auditor-consistency")).toBe("auditor-consistency");
    expect(AgentNameSchema.parse("auditor-main")).toBe("auditor-main");
  });

  it("still accepts the legacy umbrella auditor name (untouched in Ship 1)", () => {
    expect(AgentNameSchema.parse("auditor")).toBe("auditor");
  });

  it("ROUTABLE_AGENTS gains auditor-consistency and keeps auditor", () => {
    expect(ROUTABLE_AGENTS).toContain("auditor-consistency");
    expect(ROUTABLE_AGENTS).toContain("auditor");
  });

  it("AGENT_META has metadata for auditor-consistency", () => {
    expect(AGENT_META["auditor-consistency"]).toBeDefined();
    expect(AGENT_META["auditor-consistency"].role).toMatch(/[Cc]ontinuity|连续/);
  });

  it("re-exports continuity-audit from the package barrel", () => {
    expect(contracts.ContinuityAuditReviewSchema).toBeDefined();
    expect(contracts.CONTINUITY_AUDIT_SCHEDULE_BOUNDS.defaultIntervalChapters).toBe(10);
  });
});

describe("awaiting_continuity_acceptance phase (Ship 1)", () => {
  it("is a valid phase", () => {
    expect(PipelinePhaseSchema.parse("awaiting_continuity_acceptance")).toBe(
      "awaiting_continuity_acceptance",
    );
  });

  it("can be entered automatically from awaiting_decisions", () => {
    expect(
      isAllowedTransition("awaiting_decisions", "awaiting_continuity_acceptance", "auto"),
    ).toBe(true);
  });

  it("lets the user approve through to applying once settled", () => {
    expect(
      isAllowedTransition("awaiting_continuity_acceptance", "applying", "user-approve"),
    ).toBe(true);
  });

  it("loops on itself for bulk-accept / retry", () => {
    expect(
      isAllowedTransition(
        "awaiting_continuity_acceptance",
        "awaiting_continuity_acceptance",
        "user-invoke",
      ),
    ).toBe(true);
  });

  it("can be rejected to failed", () => {
    expect(
      isAllowedTransition("awaiting_continuity_acceptance", "failed", "user-reject"),
    ).toBe(true);
  });
});

describe("continuity audit RuntimeState buckets (Ship 1)", () => {
  it("emptyRuntimeState seeds empty continuity buckets", () => {
    const s = emptyRuntimeState();
    expect(s.continuityAuditReviews).toEqual([]);
    expect(s.continuityAuditCache).toEqual([]);
    expect(s.predicateKeywordProposals).toEqual([]);
    expect(s.lastValidContinuityAuditChapter).toBeUndefined();
    expect(s.consecutiveContinuityPasses).toBe(0);
    expect(s.continuityIntervalOverride).toBeUndefined();
    expect(s.continuityIntervalSuggestions).toEqual([]);
    expect(s.forceContinuityAuditNextChapter).toBe(false);
  });

  it("loads a pre-feature snapshot (no continuity fields) with defaults", () => {
    const old = emptyRuntimeState() as Record<string, unknown>;
    delete old.continuityAuditReviews;
    delete old.continuityAuditCache;
    delete old.predicateKeywordProposals;
    delete old.consecutiveContinuityPasses;
    delete old.continuityIntervalOverride;
    delete old.continuityIntervalSuggestions;
    delete old.forceContinuityAuditNextChapter;
    const parsed = RuntimeStateSchema.parse(old);
    expect(parsed.continuityAuditReviews).toEqual([]);
    expect(parsed.continuityAuditCache).toEqual([]);
    expect(parsed.predicateKeywordProposals).toEqual([]);
    expect(parsed.consecutiveContinuityPasses).toBe(0);
    expect(parsed.continuityIntervalOverride).toBeUndefined();
    expect(parsed.continuityIntervalSuggestions).toEqual([]);
    expect(parsed.forceContinuityAuditNextChapter).toBe(false);
  });

  it("delta carries continuity review + cache ops", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 50,
      continuityAuditReviewOps: {
        upsert: [
          {
            reviewId: "cr-1",
            chapterRange: { from: 41, to: 50 },
            status: "passed",
            issues: [],
            summary: "ok",
            modelTrace: {
              provider: "anthropic",
              model: "claude-opus-4-8",
              promptVersion: "0.1.0",
              generatedAt: "2026-06-06T00:00:00.000Z",
            },
          },
        ],
      },
      continuityAuditCacheOps: {
        upsert: [
          {
            cacheId: "cc-1",
            reviewId: "cr-1",
            chapterRange: { from: 41, to: 50 },
            outcome: "valid",
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
        setCuratorStatus: [
          {
            cacheId: "cc-1",
            status: "parsed",
            proposalIds: ["pkp-1"],
          },
        ],
      },
    });
    expect(deltaSliceKeys(delta)).toContain("continuityReviews/cr-1");
    expect(deltaSliceKeys(delta)).toContain("continuityCache/cc-1");
  });

  it("delta carries predicate keyword proposal upserts and statuses", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 50,
      predicateKeywordProposalOps: {
        upsert: [
          {
            id: "pkp-1",
            family: "transition",
            keyword: "转赴",
            matchMode: "includes",
            polarity: "transition",
            scope: "book",
            confidence: 0.5,
            examples: [{ reviewId: "cr-1", issueId: "ci-1", chapter: 50 }],
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
        setStatus: [{ id: "pkp-2", status: "approved" }],
      },
    });

    expect(deltaSliceKeys(delta)).toContain("proposals/pkp-1");
    expect(deltaSliceKeys(delta)).toContain("proposals/pkp-2");
  });

  it("delta carries CPF mask and rule writeback patch ops", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 50,
      cpfSuppressionMaskOps: {
        upsert: [
          {
            maskId: "mask-1",
            issueFingerprint: {
              kind: "direct_contradiction",
              subject: "张三",
              predicateFamily: "location",
              scope: { fromChapter: 5, toChapter: 8 },
            },
            sourceReviewId: "cr-1",
            sourceIssueId: "ci-1",
            settledAt: "2026-06-06T00:00:00.000Z",
            chapterAtCreation: 8,
          },
        ],
        setStatus: [{ maskId: "mask-2", status: "expired" }],
      },
      ruleWritebackPatchOps: {
        upsert: [
          {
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
            createdAt: "2026-06-06T00:00:00.000Z",
          },
        ],
        setStatus: [{ id: "rwp-2", status: "superseded" }],
      },
    });

    expect(deltaSliceKeys(delta)).toContain("cpfMasks/mask-1");
    expect(deltaSliceKeys(delta)).toContain("cpfMasks/mask-2");
    expect(deltaSliceKeys(delta)).toContain("ruleWritebackPatches/rwp-1");
    expect(deltaSliceKeys(delta)).toContain("ruleWritebackPatches/rwp-2");
  });
});
