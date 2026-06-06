import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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

function gapIssue(
  id: string,
  chapter: number,
  keyword: string,
  includeLegacyFields = false,
): ContinuityAuditIssue {
  return {
    id,
    severity: "warn",
    kind: "predicate_signal_gap",
    title: "Predicate signal gap",
    description: includeLegacyFields
      ? `family=location; keyword=${keyword}`
      : "确定性层漏掉了一个地点谓词。",
    evidence: [{ chapter, source: "chapter", quote: `第 ${chapter} 章使用了${keyword}` }],
    suggestedAction: "Consider a keyword proposal.",
    predicateHint: {
      keyword,
      family: "location",
      polarity: "state",
    },
  } as unknown as ContinuityAuditIssue;
}

function review(
  reviewId: string,
  issueId: string,
  chapter: number,
  keyword = "转赴",
  includeLegacyFields = false,
): ContinuityAuditReview {
  const issue = gapIssue(issueId, chapter, keyword, includeLegacyFields);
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

describe("Pipeline Curator integration (Ship 5.3)", () => {
  it("runCurator stores proposals from repeated predicate hints and marks cache parsed", () => {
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

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      family: "location",
      keyword: "转赴",
      scope: "book",
      status: "proposed",
    });
    expect(state.predicateKeywordProposals).toHaveLength(1);
    expect(state.continuityAuditCache.map((entry) => entry.curatorParseStatus)).toEqual([
      "parsed",
      "parsed",
    ]);
    expect(state.continuityAuditCache.map((entry) => entry.proposalIds)).toEqual([
      [proposals[0]!.id],
      [proposals[0]!.id],
    ]);
    expect(snapshotStore.committed.at(-1)?.truth.predicateKeywordProposals).toHaveLength(1);
  });

  it("leaves a single below-threshold observation unparsed for a future cycle", () => {
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 3 },
      continuityAuditReviews: [review("cr-1", "ci-1", 3)],
      continuityAuditCache: [cacheEntry("cc-1", "cr-1", 3)],
    });

    const proposals = pipeline.runCurator();
    const state = pipeline.runtimeState();

    expect(proposals).toEqual([]);
    expect(state.continuityAuditCache[0]!.curatorParseStatus).toBe("unparsed");
    expect(state.continuityAuditCache[0]!.proposalIds).toEqual([]);
  });

  it("uses parsed history when a later unparsed observation reaches frequency", () => {
    const pipeline = buildPipeline({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 4 },
      continuityAuditReviews: [
        review("cr-1", "ci-1", 3),
        review("cr-2", "ci-2", 4),
      ],
      continuityAuditCache: [
        cacheEntry("cc-1", "cr-1", 3, "parsed", ["pkp-location-8f6c-8d74"]),
        cacheEntry("cc-2", "cr-2", 4),
      ],
    });

    const proposals = pipeline.runCurator();
    const state = pipeline.runtimeState();

    expect(proposals).toHaveLength(1);
    expect(state.continuityAuditCache[0]!.curatorParseStatus).toBe("parsed");
    expect(state.continuityAuditCache[1]).toMatchObject({
      curatorParseStatus: "parsed",
      proposalIds: [proposals[0]!.id],
    });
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
        review("cr-1", "ci-1", 3, "林烬", true),
        review("cr-2", "ci-2", 4, "林烬", true),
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

  it("keeps generated proposals proposed and book-scoped; user acceptance is not auto approval", () => {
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

    const proposals = pipeline.runCurator();

    expect(proposals[0]).toMatchObject({ scope: "book", status: "proposed" });
  });
});
