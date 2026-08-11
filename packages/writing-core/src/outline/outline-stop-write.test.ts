import { describe, expect, it } from "vitest";

import { convertPlanToStagedOutline } from "./outline-bridge.js";
import { convertPlannerOutputToPlan } from "./outline-migration.js";

const outlineNode = {
  id: "node-1",
  type: "chapter" as const,
  pipelineChapter: 4,
  version: 0,
  title: "Chapter 4",
  synopsis: {
    synopsisTemplate: "chapter-default" as const,
    summary: "",
    beats: [],
    constraints: { mustInclude: [], mustAvoid: [] },
    reviewState: "certified" as const,
  },
  contentStatus: "planned" as const,
  provenance: { source: "human" as const },
  children: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("chapterTag stop-write regressions", () => {
  it("does not propagate planner chapterTag into new outline plans", () => {
    const plan = convertPlannerOutputToPlan(
      {
        body: "memo body",
        rawResponse: "raw",
        frontmatter: {
          chapter: 3,
          goal: "advance plot",
          isGoldenOpening: false,
          chapterTag: "climax",
          threadRefs: [],
          wordBudget: 3000,
        },
      },
      "node-1",
      1,
    );

    expect("chapterTag" in plan).toBe(false);
  });

  it("passes through an existing stored plan chapterTag as inert display metadata", () => {
    const staged = convertPlanToStagedOutline(
      {
        id: "plan-1",
        nodeId: "node-1",
        memo: "memo",
        goal: "goal",
        threadRefs: [],
        status: "approved",
        derivedFromNodeVersion: 0,
        resolvedCodexSnapshot: {},
        usedContext: {
          bibleSections: [],
          codexEntryIds: [],
          neighborNodes: [],
          chapterSummaries: [],
        },
        source: "planner",
        chapterTag: "climax",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      outlineNode,
    );

    expect(staged.chapterTag).toBe("climax");
  });

  it("does not fabricate chapterTag when the source plan has none", () => {
    const staged = convertPlanToStagedOutline(
      {
        id: "plan-1",
        nodeId: "node-1",
        memo: "memo",
        goal: "goal",
        threadRefs: [],
        status: "approved",
        derivedFromNodeVersion: 0,
        resolvedCodexSnapshot: {},
        usedContext: {
          bibleSections: [],
          codexEntryIds: [],
          neighborNodes: [],
          chapterSummaries: [],
        },
        source: "planner",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      outlineNode,
    );

    expect("chapterTag" in staged).toBe(false);
  });
});
