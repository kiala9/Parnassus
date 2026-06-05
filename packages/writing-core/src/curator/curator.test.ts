import { describe, expect, it } from "vitest";
import type {
  ContinuityAuditCacheEntry,
  ContinuityAuditIssue,
  ContinuityAuditReview,
} from "@muses/writing-contracts";
import { Curator } from "./curator.js";

const trace = {
  provider: "mock",
  model: "mock-model",
  promptVersion: "0.1.0",
  generatedAt: "2026-06-06T00:00:00.000Z",
};

function gapIssue(id: string, chapter: number, keyword: string): ContinuityAuditIssue {
  return {
    id,
    severity: "warn",
    kind: "predicate_signal_gap",
    title: "Predicate signal gap",
    description: `family=knowledge_state; keyword=${keyword}`,
    evidence: [{ chapter, source: "chapter", quote: `她察觉了第${chapter}章的真相` }],
    suggestedAction: "Consider a keyword proposal.",
  };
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
  it("generates a proposed keyword from repeated predicate_signal_gap issues", () => {
    const patterns = Curator.parse(
      [
        review("cr-1", gapIssue("ci-1", 11, "察觉")),
        review("cr-2", gapIssue("ci-2", 12, "察觉")),
      ],
      [],
    );

    const proposals = Curator.generateProposals(patterns);

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      family: "knowledge_state",
      keyword: "察觉",
      matchMode: "includes",
      polarity: "state",
      scope: "book",
      confidence: 1,
      status: "proposed",
    });
    expect(proposals[0]!.examples).toEqual([
      { reviewId: "cr-1", issueId: "ci-1", chapter: 11, quote: "她察觉了第11章的真相" },
      { reviewId: "cr-2", issueId: "ci-2", chapter: 12, quote: "她察觉了第12章的真相" },
    ]);
  });

  it("detects recurring preflight signals by predicateFamily and subject", () => {
    const patterns = Curator.parse([], [
      cacheEntry("cc-1", "cr-1", 3),
      cacheEntry("cc-2", "cr-2", 4),
    ]);

    const proposals = Curator.generateProposals(patterns);

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      family: "location",
      keyword: "林烬",
      polarity: "state",
      confidence: 1,
      scope: "book",
    });
    expect(proposals[0]!.examples).toEqual([
      { reviewId: "cr-1", issueId: "sig-cc-1", chapter: 3 },
      { reviewId: "cr-2", issueId: "sig-cc-2", chapter: 4 },
    ]);
  });

  it("skips accepted predicate_signal_gap issues so retcons do not become generic rules", () => {
    const accepted = gapIssue("ci-accepted", 15, "转生");

    const patterns = Curator.parse(
      [
        review("cr-accepted-1", accepted, "ci-accepted"),
        review("cr-accepted-2", gapIssue("ci-accepted-2", 16, "转生"), "ci-accepted-2"),
      ],
      [],
    );

    expect(Curator.generateProposals(patterns)).toEqual([]);
  });
});
