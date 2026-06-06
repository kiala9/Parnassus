import { describe, expect, it } from "vitest";
import type {
  ContinuityAuditCacheEntry,
  ContinuityAuditIssue,
  ContinuityAuditReview,
} from "@muses/writing-contracts";
import {
  Curator,
  groupCuratorObservations,
  type CuratorObservation,
  type CuratorPattern,
} from "./curator.js";

const trace = {
  provider: "mock",
  model: "mock-model",
  promptVersion: "0.1.0",
  generatedAt: "2026-06-06T00:00:00.000Z",
};

function observation(
  keyword: string,
  reviewId: string,
  issueId: string,
  chapter: number,
  overrides: Partial<CuratorObservation> = {},
): CuratorObservation {
  return {
    source: "predicate_signal_gap_issue",
    family: "knowledge_state",
    keyword,
    polarity: "state",
    scope: "book",
    example: {
      reviewId,
      issueId,
      chapter,
      quote: `她察觉了第${chapter}章的真相`,
    },
    createdAt: `2026-06-06T00:00:0${chapter}.000Z`,
    ...overrides,
  };
}

function missingTransitionIssue(id: string, chapter: number): ContinuityAuditIssue {
  return {
    id,
    severity: "warn",
    kind: "missing_transition",
    title: "Missing transition",
    description: "地点在无任何转场的情况下突变。",
    evidence: [{ chapter, source: "chapter", quote: `第${chapter}章地点切换` }],
    suggestedAction: "Add a bridging sentence.",
  } as ContinuityAuditIssue;
}

function review(
  reviewId: string,
  issue: ContinuityAuditIssue,
  acceptedIssueId?: string,
): ContinuityAuditReview {
  return {
    reviewId,
    chapterRange: { from: issue.evidence[0]!.chapter, to: issue.evidence[0]!.chapter },
    status: "blocked",
    issues: [issue],
    summary: "gap",
    modelTrace: trace,
    acceptances: acceptedIssueId
      ? [
          {
            issueId: acceptedIssueId,
            decision: "accepted",
            acceptedAtChapter: issue.evidence[0]!.chapter,
            createdAt: "2026-06-06T00:00:01.000Z",
          },
        ]
      : [],
  };
}

function cacheEntry(
  cacheId: string,
  reviewId: string,
  chapter: number,
): ContinuityAuditCacheEntry {
  return {
    cacheId,
    reviewId,
    chapterRange: { from: chapter, to: chapter },
    outcome: "valid",
    modelTrace: trace,
    preflightSignals: [
      {
        id: `sig-${cacheId}`,
        kind: "missing_transition",
        severity: "warn",
        subject: "林烬",
        predicateFamily: "location",
        chapters: [chapter],
        explanation: "林烬地点切换重复缺桥",
      },
    ],
    curatorParseStatus: "unparsed",
    proposalIds: [],
    createdAt: `2026-06-06T00:00:0${chapter}.000Z`,
  };
}

describe("Curator (Ship 5.2)", () => {
  it("groups recurring synthetic observations into patterns", () => {
    const patterns = groupCuratorObservations([
      observation("察觉", "cr-1", "ci-1", 11),
      observation("察觉", "cr-2", "ci-2", 12),
    ]);

    expect(patterns).toHaveLength(1);
    expect(patterns[0]).toMatchObject({
      family: "knowledge_state",
      keyword: "察觉",
      polarity: "state",
      scope: "book",
      frequency: 2,
    });
  });

  it("generates a proposed keyword from grouped patterns", () => {
    const patterns = groupCuratorObservations([
      observation("察觉", "cr-1", "ci-1", 11),
      observation("察觉", "cr-2", "ci-2", 12),
    ]);
    const proposals = Curator.generateProposals(patterns);

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      family: "knowledge_state",
      keyword: "察觉",
      matchMode: "includes",
      polarity: "state",
      scope: "book",
      confidence: 2 / 3,
      status: "proposed",
    });
    expect(proposals[0]!.examples).toEqual([
      { reviewId: "cr-1", issueId: "ci-1", chapter: 11, quote: "她察觉了第11章的真相" },
      { reviewId: "cr-2", issueId: "ci-2", chapter: 12, quote: "她察觉了第12章的真相" },
    ]);
  });

  it("does not emit a pattern until the minimum frequency threshold is met", () => {
    expect(groupCuratorObservations([observation("察觉", "cr-1", "ci-1", 11)])).toEqual([]);
  });

  it("scores confidence per group with saturation instead of cross-group share", () => {
    const transitionObservation = (
      reviewId: string,
      issueId: string,
      chapter: number,
    ): CuratorObservation =>
      observation("转赴", reviewId, issueId, chapter, {
        family: "transition",
        polarity: "transition",
      });

    const proposals = Curator.generateProposals(
      groupCuratorObservations([
        observation("察觉", "cr-k-1", "ci-k-1", 11),
        observation("察觉", "cr-k-2", "ci-k-2", 12),
        transitionObservation("cr-t-1", "ci-t-1", 13),
        transitionObservation("cr-t-2", "ci-t-2", 14),
        transitionObservation("cr-t-3", "ci-t-3", 15),
      ]),
    );

    expect(proposals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ keyword: "察觉", confidence: 2 / 3 }),
        expect.objectContaining({ keyword: "转赴", confidence: 1 }),
      ]),
    );
  });

  it("parse still returns no patterns until Task 3.4 rewires observationsFromReviews", () => {
    const patterns = Curator.parse(
      [
        review("cr-1", missingTransitionIssue("ci-1", 11)),
        review("cr-2", missingTransitionIssue("ci-2", 12)),
      ],
      [],
    );

    expect(patterns).toEqual([]);
    expect(Curator.generateProposals(patterns)).toEqual([]);
  });

  it("does not turn deterministic preflight subjects into keyword proposals", () => {
    const patterns = Curator.parse([], [
      cacheEntry("cc-1", "cr-1", 3),
      cacheEntry("cc-2", "cr-2", 4),
    ]);

    expect(Curator.generateProposals(patterns)).toEqual([]);
  });

  it("generateProposals over an empty pattern list returns empty", () => {
    expect(Curator.generateProposals([])).toEqual([]);
  });

  it("generateProposals preserves pattern metadata on direct synthetic input", () => {
    const pattern: CuratorPattern = {
      source: "predicate_signal_gap_issue",
      family: "location",
      keyword: "林烬",
      polarity: "state",
      scope: "book",
      frequency: 2,
      examples: [{ reviewId: "cr-1", issueId: "ci-1", chapter: 3 }],
      createdAt: "2026-06-06T00:00:03.000Z",
    };

    expect(Curator.generateProposals([pattern])[0]).toMatchObject({
      id: "pkp-location-6797-70ec",
      confidence: 2 / 3,
      curatorNote: "Detected 2 recurring issues.",
    });
  });
});
