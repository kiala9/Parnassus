import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import {
  emptyRuntimeState,
  type ContinuityAuditCacheEntry,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type PredicateKeywordProposal,
  type RuntimeState,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});


function fakeSnapshotStore(): SnapshotStore & { committed: ChapterSnapshot[] } {
  const committed: ChapterSnapshot[] = [];
  return {
    committed,
    commit(s) { committed.push(s); },
    get(chapter) { return committed.find((s) => s.chapter === chapter); },
    list() { return committed; },
    rewind(targetChapter) {
      const target = committed.find((s) => s.chapter === targetChapter);
      if (!target) return undefined;
      return target.truth;
    },
    clear() { committed.length = 0; },
    size() { return committed.length; },
    dirOf() { return undefined; },
  } as SnapshotStore & { committed: ChapterSnapshot[] };
}

function buildPipeline(initialState: RuntimeState, snapshotStore = fakeSnapshotStore()): Pipeline {
  return new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore,
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "book-curator",
    initialState,
    codexStore: _emptyCodex.store,
  });
}

function cacheEntry(
  cacheId: string,
  reviewId: string,
  chapter: number,
  curatorParseStatus: ContinuityAuditCacheEntry["curatorParseStatus"] = "unparsed",
  proposalIds: string[] = [],
): ContinuityAuditCacheEntry {
  return {
    cacheId,
    reviewId,
    chapterRange: { from: chapter, to: chapter },
    outcome: "valid",
    modelTrace: {
      provider: "mock",
      model: "mock-model",
      promptVersion: "0.1.0",
      generatedAt: "2026-06-06T00:00:00.000Z",
    },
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
    curatorParseStatus,
    proposalIds,
    createdAt: `2026-06-06T00:00:0${chapter}.000Z`,
  };
}

// Task 1.1: predicate_signal_gap removed from CA issue kind enum.
// Use missing_transition (a valid kind) for review fixtures. Since no issue
// kind feeds the curator until Task 3.4, all cache entries will be marked
// "parsed" with no proposalIds when runCurator() runs.
function missingTransitionIssue(
  id: string,
  chapter: number,
  keyword: string,
): ContinuityAuditIssue {
  return {
    id,
    severity: "warn",
    kind: "missing_transition",
    title: "Missing transition",
    description: `地点在无转场的情况下突变，关键词 ${keyword}。`,
    evidence: [{ chapter, source: "chapter", quote: `第 ${chapter} 章使用了${keyword}` }],
    suggestedAction: "Add a bridging sentence.",
  } as ContinuityAuditIssue;
}

function review(
  reviewId: string,
  issueId: string,
  chapter: number,
  keyword = "转赴",
): ContinuityAuditReview {
  const issue = missingTransitionIssue(issueId, chapter, keyword);
  return {
    reviewId,
    chapterRange: { from: chapter, to: chapter },
    status: "blocked",
    issues: [issue],
    summary: "gap",
    modelTrace: {
      provider: "mock",
      model: "mock-model",
      promptVersion: "0.1.0",
      generatedAt: `2026-06-06T00:00:0${chapter}.000Z`,
    },
    acceptances: [],
  };
}

const proposal: PredicateKeywordProposal = {
  id: "pkp-location-6797-70ec",
  family: "location",
  keyword: "林烬",
  matchMode: "includes",
  polarity: "state",
  scope: "book",
  confidence: 1,
  examples: [{ reviewId: "cr-1", issueId: "sig-cc-1", chapter: 3 }],
  status: "proposed",
  createdAt: "2026-06-06T00:00:03.000Z",
};

// ---------------------------------------------------------------------------
// Task 1.1 note: predicate_signal_gap removed → curator produces no proposals
// until Task 3.4 introduces a replacement source. Tests below are updated to
// reflect that runCurator() always yields [] proposals and marks all unparsed
// cache entries as parsed with empty proposalIds.
// ---------------------------------------------------------------------------

describe("Pipeline Curator integration (Ship 5.3)", () => {
  it("runCurator produces no proposals and marks all unparsed cache entries parsed", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline(
      {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 4 },
        predicateKeywordProposals: [],
        continuityAuditReviews: [
          review("cr-1", "ci-1", 3),
          review("cr-2", "ci-2", 4),
        ],
        continuityAuditCache: [
          cacheEntry("cc-1", "cr-1", 3),
          cacheEntry("cc-2", "cr-2", 4),
        ],
      },
      snapshotStore,
    );

    const proposals = pipeline.runCurator();
    const state = pipeline.runtimeState();

    // No issue kind feeds the curator yet (Task 3.4 pending)
    expect(proposals).toEqual([]);
    expect(state.predicateKeywordProposals).toEqual([]);
    // Both entries should be marked parsed with no linked proposals
    expect(state.continuityAuditCache.map((e) => e.curatorParseStatus)).toEqual([
      "parsed",
      "parsed",
    ]);
    expect(state.continuityAuditCache.map((e) => e.proposalIds)).toEqual([[], []]);
  });

  it("marks a single unparsed entry parsed immediately (no threshold hold anymore)", () => {
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 3 },
      continuityAuditReviews: [review("cr-1", "ci-1", 3)],
      continuityAuditCache: [cacheEntry("cc-1", "cr-1", 3)],
    });

    const proposals = pipeline.runCurator();
    const state = pipeline.runtimeState();

    expect(proposals).toEqual([]);
    expect(state.continuityAuditCache[0]!.curatorParseStatus).toBe("parsed");
    expect(state.continuityAuditCache[0]!.proposalIds).toEqual([]);
  });

  it("does not reset terminal proposal decisions when curator reruns", () => {
    const existing = {
      ...proposal,
      status: "rejected" as const,
      curatorNote: "human rejected",
    };
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 4 },
      predicateKeywordProposals: [existing],
      continuityAuditReviews: [
        review("cr-1", "ci-1", 3, "林烬"),
        review("cr-2", "ci-2", 4, "林烬"),
      ],
      continuityAuditCache: [
        cacheEntry("cc-1", "cr-1", 3),
        cacheEntry("cc-2", "cr-2", 4),
      ],
    });

    const proposals = pipeline.runCurator();
    const state = pipeline.runtimeState();

    expect(proposals).toEqual([]);
    expect(state.predicateKeywordProposals).toEqual([existing]);
  });

  it("does not mutate the deterministic predicate-family table", () => {
    const predicateFamilyUrl = new URL("../narrative/predicate-family.ts", import.meta.url);
    const before = readFileSync(predicateFamilyUrl, "utf8");
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 4 },
      predicateKeywordProposals: [],
      continuityAuditReviews: [
        review("cr-1", "ci-1", 3),
        review("cr-2", "ci-2", 4),
      ],
      continuityAuditCache: [
        cacheEntry("cc-1", "cr-1", 3),
        cacheEntry("cc-2", "cr-2", 4),
      ],
    });

    pipeline.runCurator();

    expect(readFileSync(predicateFamilyUrl, "utf8")).toBe(before);
  });

  it("setKeywordProposalStatus persists an explicit user approval", () => {
    const snapshotStore = fakeSnapshotStore();
    const pipeline = buildPipeline(
      {
        ...emptyRuntimeState(),
        worldClock: { currentChapter: 4 },
        predicateKeywordProposals: [proposal],
      },
      snapshotStore,
    );

    const state = pipeline.setKeywordProposalStatus("pkp-location-6797-70ec", "approved", "user");

    expect(state.predicateKeywordProposals[0]!.status).toBe("approved");
    expect(snapshotStore.committed.at(-1)?.truth.predicateKeywordProposals[0]!.status).toBe(
      "approved",
    );
  });

  it("runCurator with no unparsed entries is a no-op", () => {
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 4 },
      predicateKeywordProposals: [],
      continuityAuditReviews: [
        review("cr-1", "ci-1", 3),
        review("cr-2", "ci-2", 4),
      ],
      continuityAuditCache: [
        cacheEntry("cc-1", "cr-1", 3, "parsed", []),
        cacheEntry("cc-2", "cr-2", 4, "parsed", []),
      ],
    });

    const proposals = pipeline.runCurator();

    expect(proposals).toEqual([]);
  });
});
