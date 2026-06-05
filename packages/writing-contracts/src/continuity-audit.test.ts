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
} from "./continuity-audit.js";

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
    expect(e.preflightSignalCount).toBe(0);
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
