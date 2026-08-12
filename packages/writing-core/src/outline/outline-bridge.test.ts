import { OutlineDocumentSchema, StagedOutlineSchema } from "@muses/writing-contracts";
import type { ChapterSummary, OutlineDocument, OutlineNode } from "@muses/writing-contracts";
import { beforeEach, describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  addPlan,
  createNode,
  setActivePlan,
  updatePlanStatus,
} from "./outline-manager.js";
import {
  applyChapterApproval,
  convertPlanToStagedOutline,
  discoverOutlinePlan,
} from "./outline-bridge.js";

function makeChapterInput(
  title: string,
  pipelineChapter: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "chapter",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "certified",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter,
    wordCount: 0,
  };
}

function makeVolumeInput(title: string): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "volume",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "volume-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    wordCount: 0,
  };
}

function summary(chapter: number, title = `Chapter ${chapter}`): ChapterSummary {
  return {
    chapter,
    title,
    characters: [],
    events: `events ${chapter}`,
    kind: "chapter",
  };
}

function makePlanInput(
  nodeId: string,
  status: "draft" | "approved" | "consumed" | "stale" = "approved",
): Parameters<typeof addPlan>[2] {
  return {
    nodeId,
    memo: "Detailed plan memo",
    goal: "Introduce the villain",
    threadRefs: ["thread-a", "thread-b"],
    brief: "Context brief",
    status,
    derivedFromNodeVersion: 0,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
      createdAtChapter: 4,
    },
    source: "planner",
    isGoldenOpening: true,
    chapterTag: "climax",
  };
}

function addChapterWithActivePlan(
  document: OutlineDocument,
  pipelineChapter: number,
  status: "draft" | "approved" | "consumed" | "stale" = "approved",
): { doc: OutlineDocument; nodeId: string; planId: string } {
  let doc = createNode(document, document.rootId, makeChapterInput(`Chapter ${pipelineChapter}`, pipelineChapter));
  const nodeId = doc.nodes[doc.rootId].children.at(-1);
  if (!nodeId) {
    throw new Error("Expected created chapter node");
  }
  doc = addPlan(doc, nodeId, makePlanInput(nodeId, status));
  const planId = Object.keys(doc.plans).find((id) => doc.plans[id]?.nodeId === nodeId);
  if (!planId) {
    throw new Error("Expected created plan");
  }
  doc = setActivePlan(doc, nodeId, planId);

  return { doc, nodeId, planId };
}

describe("convertPlanToStagedOutline", () => {
  it("produces a valid StagedOutline and preserves plan fields", () => {
    const base = createEmptyOutlineDocument("book-1", "Test Book");
    const { doc, nodeId, planId } = addChapterWithActivePlan(base, 5);

    const staged = convertPlanToStagedOutline(doc.plans[planId], doc.nodes[nodeId]);

    expect(StagedOutlineSchema.safeParse(staged).success).toBe(true);
    expect(staged).toMatchObject({
      chapter: 5,
      memo: "Detailed plan memo",
      goal: "Introduce the villain",
      threadRefs: ["thread-a", "thread-b"],
      brief: "Context brief",
      isGoldenOpening: true,
      chapterTag: "climax",
      status: "staged",
      stagedAtChapter: 4,
      stagedAt: doc.plans[planId].createdAt,
    });
    expect(staged.chapterTag).toBe("climax");
  });

  it("does not fabricate chapterTag when the source plan has none", () => {
    const base = createEmptyOutlineDocument("book-1", "Test Book");
    const { doc, nodeId, planId } = addChapterWithActivePlan(base, 2);
    const plan = {
      ...doc.plans[planId],
      brief: undefined,
      isGoldenOpening: undefined,
      chapterTag: undefined,
      usedContext: {
        bibleSections: [],
        codexEntryIds: [],
        neighborNodes: [],
        chapterSummaries: [],
      },
    };

    const staged = convertPlanToStagedOutline(plan, doc.nodes[nodeId]);

    expect(StagedOutlineSchema.safeParse(staged).success).toBe(true);
    expect(staged.brief).toBeUndefined();
    expect(staged.chapterTag).toBeUndefined();
    expect(staged.isGoldenOpening).toBe(false);
    expect(staged.stagedAtChapter).toBe(2);
  });
});

describe("discoverOutlinePlan", () => {
  let doc: OutlineDocument;
  let nodeId: string;
  let planId: string;

  beforeEach(() => {
    const created = addChapterWithActivePlan(createEmptyOutlineDocument("book-1", "Test Book"), 1);
    doc = created.doc;
    nodeId = created.nodeId;
    planId = created.planId;
  });

  it("returns staged outline for the requested chapter's approved active plan", () => {
    const result = discoverOutlinePlan(doc, 1);

    expect(result).toBeDefined();
    expect(result?.planId).toBe(planId);
    expect(result?.nodeId).toBe(nodeId);
    expect(result?.staged.chapter).toBe(1);
    expect(result?.staged.memo).toBe("Detailed plan memo");
  });

  it("returns undefined when the requested chapter is unknown", () => {
    expect(discoverOutlinePlan(doc, 99)).toBeUndefined();
  });

  it("returns undefined when the active plan is draft", () => {
    doc = updatePlanStatus(doc, planId, "draft");

    expect(discoverOutlinePlan(doc, 1)).toBeUndefined();
  });

  it("returns undefined when the active plan is consumed", () => {
    doc = updatePlanStatus(doc, planId, "consumed");

    expect(discoverOutlinePlan(doc, 1)).toBeUndefined();
  });

  it("returns undefined when the chapter has no active plan", () => {
    const base = createEmptyOutlineDocument("book-1", "Test Book");
    const withoutPlan = createNode(base, base.rootId, makeChapterInput("Chapter 3", 3));

    expect(discoverOutlinePlan(withoutPlan, 3)).toBeUndefined();
  });

  // Explicit reuse (user clicked 用旧计划 in the pre-launch gate): the
  // active plan is honored regardless of status — a consumed plan from a
  // previously completed-then-deleted chapter, a stale plan, or a draft
  // are all what the user saw and confirmed in the gate.
  it("returns a consumed active plan when reuse is requested", () => {
    doc = updatePlanStatus(doc, planId, "consumed");

    const result = discoverOutlinePlan(doc, 1, { reuse: true });

    expect(result?.planId).toBe(planId);
    expect(result?.staged.chapter).toBe(1);
  });

  it("returns a stale active plan when reuse is requested", () => {
    doc = updatePlanStatus(doc, planId, "stale");

    expect(discoverOutlinePlan(doc, 1, { reuse: true })?.planId).toBe(planId);
  });

  it("still returns undefined with reuse when the chapter has no active plan", () => {
    const base = createEmptyOutlineDocument("book-1", "Test Book");
    const withoutPlan = createNode(base, base.rootId, makeChapterInput("Chapter 3", 3));

    expect(discoverOutlinePlan(withoutPlan, 3, { reuse: true })).toBeUndefined();
  });
});

describe("applyChapterApproval", () => {
  let doc: OutlineDocument;
  let nodeId: string;
  let planId: string;

  beforeEach(() => {
    const created = addChapterWithActivePlan(createEmptyOutlineDocument("book-1", "Test Book"), 1);
    doc = created.doc;
    nodeId = created.nodeId;
    planId = created.planId;
  });

  it("sets contentStatus completed, updates wordCount, and keeps the document valid", () => {
    const updated = applyChapterApproval(doc, 1, 3500);

    expect(updated.nodes[nodeId]).toMatchObject({
      contentStatus: "completed",
      wordCount: 3500,
    });
    expect(OutlineDocumentSchema.safeParse(updated).success).toBe(true);
  });

  it("writes back the generated title onto the existing approved node", () => {
    const updated = applyChapterApproval(doc, 1, 3303, { title: "后门纸箱" });

    expect(updated.nodes[nodeId]?.title).toBe("后门纸箱");
    expect(updated.nodes[nodeId]).toMatchObject({
      contentStatus: "completed",
      wordCount: 3303,
    });
  });

  it("leaves title untouched when no title is provided", () => {
    const updated = applyChapterApproval(doc, 1, 3303);

    expect(updated.nodes[nodeId]?.title).toBe("Chapter 1");
  });

  it("marks the approved active plan consumed", () => {
    const updated = applyChapterApproval(doc, 1, 3500);

    expect(updated.plans[planId]?.status).toBe("consumed");
  });

  it("does not consume a draft active plan", () => {
    doc = updatePlanStatus(doc, planId, "draft");

    const updated = applyChapterApproval(doc, 1, 3500);

    expect(updated.plans[planId]?.status).toBe("draft");
  });

  it("leaves an approved plan reusable when approval is not applied", () => {
    expect(doc.plans[planId]?.status).toBe("approved");

    const result = discoverOutlinePlan(doc, 1);

    expect(result?.planId).toBe(planId);
  });

  it("creates a completed chapter node under the first volume when explicitly backfilling a pipeline-direct approval", () => {
    const base = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(base, base.rootId, makeVolumeInput("第一卷"));
    const volumeId = withVolume.nodes[withVolume.rootId].children[0];

    const updated = applyChapterApproval(withVolume, 1, 3500, {
      createIfMissing: true,
      summary: summary(1, "醒来就是嫌疑人"),
    });
    const createdId = volumeId ? updated.nodes[volumeId]?.children[0] : undefined;
    const created = createdId ? updated.nodes[createdId] : undefined;

    expect(created).toMatchObject({
      type: "chapter",
      title: "醒来就是嫌疑人",
      contentStatus: "completed",
      pipelineChapter: 1,
      wordCount: 3500,
      synopsis: {
        synopsisTemplate: "chapter-default",
        summary: "events 1",
        reviewState: "certified",
      },
    });
    expect(OutlineDocumentSchema.safeParse(updated).success).toBe(true);
  });

  it("returns the same document object for an unknown chapter", () => {
    const updated = applyChapterApproval(doc, 99, 1000);

    expect(updated).toBe(doc);
  });
});
