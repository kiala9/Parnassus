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

// missing_transition is a valid issue kind (predicate_signal_gap was removed in Task 1.1)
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

// ---------------------------------------------------------------------------
// Task 1.1 note: predicate_signal_gap was removed from the CA issue kind enum.
// The curator's observationsFromReviews() now returns [] unconditionally until
// Task 3.4 introduces a new source. All parse() calls therefore produce no
// patterns, and generateProposals() produces no proposals.
// ---------------------------------------------------------------------------

describe("Curator (Ship 5.2)", () => {
  it("produces no proposals because no issue kind feeds the curator yet (Task 3.4 pending)", () => {
    const patterns = Curator.parse(
      [
        review("cr-1", missingTransitionIssue("ci-1", 11)),
        review("cr-2", missingTransitionIssue("ci-2", 12)),
      ],
      [],
    );

    const proposals = Curator.generateProposals(patterns);

    expect(patterns).toEqual([]);
    expect(proposals).toEqual([]);
  });

  it("does not turn deterministic preflight subjects into keyword proposals", () => {
    const patterns = Curator.parse([], [
      cacheEntry("cc-1", "cr-1", 3),
      cacheEntry("cc-2", "cr-2", 4),
    ]);

    const proposals = Curator.generateProposals(patterns);

    expect(proposals).toEqual([]);
  });

  it("generateProposals over an empty pattern list returns empty", () => {
    expect(Curator.generateProposals([])).toEqual([]);
  });

  it("accepted issues still produce no proposals", () => {
    const accepted = missingTransitionIssue("ci-accepted", 15);

    const patterns = Curator.parse(
      [
        review("cr-accepted-1", accepted, "ci-accepted"),
        review("cr-accepted-2", missingTransitionIssue("ci-accepted-2", 16), "ci-accepted-2"),
      ],
      [],
    );

    expect(Curator.generateProposals(patterns)).toEqual([]);
  });
});
