import { OutlineDocumentSchema } from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  addPlan,
  createNode,
  deleteNode,
  findByPipelineChapter,
  getChildren,
  getNode,
  moveNode,
  reorderChildren,
  certifySynopsis,
  setActivePlan,
  setPlanDerivedVersion,
  setVolumeExpansion,
  updateNode,
  updateNodeRaw,
} from "./outline-manager.js";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";

function makeNodeInput(
  type: OutlineNode["type"],
  title: string,
  pipelineChapter?: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type,
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: type === "volume" ? "volume-default" : type === "scene" ? "scene-default" : "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    wordCount: 0,
    ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
  };
}

function makeChapterInput(title: string, pipelineChapter?: number): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return makeNodeInput("chapter", title, pipelineChapter);
}

function expectValidDocument(doc: OutlineDocument): void {
  expect(OutlineDocumentSchema.safeParse(doc).success).toBe(true);
}

describe("OutlineManager CRUD", () => {
  it("createNode adds a chapter under root", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");

    const updated = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
    const rootChildren = getChildren(updated, updated.rootId);

    expect(rootChildren).toHaveLength(1);
    expect(rootChildren[0]).toMatchObject({
      type: "chapter",
      title: "Chapter 1",
      pipelineChapter: 1,
      version: 0,
    });
    expect(getNode(updated, rootChildren[0].id)).toEqual(rootChildren[0]);
    expect(doc.nodes[doc.rootId].children).toEqual([]);
    expect(updated.version).toBe(doc.version + 1);
    expectValidDocument(updated);
  });

  it("createNode inserts at a specific position", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapterInput("Chapter 1"));
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapterInput("Chapter 2"));

    const updated = createNode(withSecond, withSecond.rootId, makeChapterInput("Prologue"), 0);

    expect(getChildren(updated, updated.rootId).map((node) => node.title)).toEqual([
      "Prologue",
      "Chapter 1",
      "Chapter 2",
    ]);
    expectValidDocument(updated);
  });

  it("setVolumeExpansion persists volume expansion and bumps document version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "第一卷"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];

    const updated = setVolumeExpansion(withVolume, volume.id, "complete");

    expect(updated.nodes[volume.id].expansion).toBe("complete");
    expect(updated.version).toBe(withVolume.version + 1);
    expect(updated.nodes[volume.id].updatedAt >= volume.updatedAt).toBe(true);
    expectValidDocument(updated);
  });

  it("setVolumeExpansion rejects non-volume nodes", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    expect(() => setVolumeExpansion(withChapter, chapter.id, "complete")).toThrow(
      /not a volume/,
    );
  });

  it("deleteNode removes node, descendants, dependent records, and codex links", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const withScene = createNode(withChapter, chapter.id, makeNodeInput("scene", "Scene 1"));
    const scene = getChildren(withScene, chapter.id)[0];
    const withReferences: OutlineDocument = {
      ...withScene,
      nodes: {
        ...withScene.nodes,
        [chapter.id]: {
          ...withScene.nodes[chapter.id],
          activePlanId: "plan-1",
          latestCertificationId: "cert-1",
        },
      },
      plans: {
        "plan-1": {
          id: "plan-1",
          nodeId: chapter.id,
          memo: "memo",
          goal: "goal",
          threadRefs: [],
          status: "draft",
          derivedFromNodeVersion: chapter.version,
          resolvedCodexSnapshot: {},
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          source: "planner",
          createdAt: chapter.createdAt,
          updatedAt: chapter.updatedAt,
        },
      },
      certifications: {
        "cert-1": {
          id: "cert-1",
          scope: "chapter",
          nodeId: chapter.id,
          outlineVersion: withScene.version,
          nodeVersion: chapter.version,
          certifiedBy: "human",
          certifiedAt: chapter.updatedAt,
        },
      },
      codexLinks: {
        "link-1": {
          id: "link-1",
          nodeId: scene.id,
          entryId: "codex-entry-1",
          role: "foreshadow",
          resolvedName: "Name",
          createdAt: scene.createdAt,
          updatedAt: scene.updatedAt,
        },
      },
    };

    const updated = deleteNode(withReferences, chapter.id);

    expect(getNode(updated, chapter.id)).toBeUndefined();
    expect(getNode(updated, scene.id)).toBeUndefined();
    expect(getChildren(updated, updated.rootId)).toEqual([]);
    expect(updated.plans).toEqual({});
    expect(updated.certifications).toEqual({});
    expect(updated.codexLinks).toEqual({});
    expectValidDocument(updated);
  });

  it("deleteNode clears remaining node pointers to removed plans and certifications", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withDeletedChapter = createNode(doc, doc.rootId, makeChapterInput("Deleted Chapter"));
    const deletedChapter = getChildren(withDeletedChapter, withDeletedChapter.rootId)[0];
    const withRemainingChapter = createNode(
      withDeletedChapter,
      withDeletedChapter.rootId,
      makeChapterInput("Remaining Chapter"),
    );
    const remainingChapter = getChildren(withRemainingChapter, withRemainingChapter.rootId)[1];
    const withCrossReferences: OutlineDocument = {
      ...withRemainingChapter,
      nodes: {
        ...withRemainingChapter.nodes,
        [remainingChapter.id]: {
          ...remainingChapter,
          activePlanId: "deleted-plan",
          latestCertificationId: "deleted-cert",
        },
      },
      plans: {
        "deleted-plan": {
          id: "deleted-plan",
          nodeId: deletedChapter.id,
          memo: "memo",
          goal: "goal",
          threadRefs: [],
          status: "draft",
          derivedFromNodeVersion: deletedChapter.version,
          resolvedCodexSnapshot: {},
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          source: "planner",
          createdAt: deletedChapter.createdAt,
          updatedAt: deletedChapter.updatedAt,
        },
      },
      certifications: {
        "deleted-cert": {
          id: "deleted-cert",
          scope: "chapter",
          nodeId: deletedChapter.id,
          outlineVersion: withRemainingChapter.version,
          nodeVersion: deletedChapter.version,
          certifiedBy: "human",
          certifiedAt: deletedChapter.updatedAt,
        },
      },
    };
    expectValidDocument(withCrossReferences);

    const updated = deleteNode(withCrossReferences, deletedChapter.id);
    const remaining = getNode(updated, remainingChapter.id);

    expect(updated.plans).toEqual({});
    expect(updated.certifications).toEqual({});
    expect(remaining?.activePlanId).toBeUndefined();
    expect(remaining?.latestCertificationId).toBeUndefined();
    expectValidDocument(updated);
  });

  it("deleteNode rejects root and missing nodes", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");

    expect(() => deleteNode(doc, doc.rootId)).toThrow(/Cannot delete root node/);
    expect(() => deleteNode(doc, "missing-node")).toThrow(/Node not found: missing-node/);
  });

  it("updateNode changes fields and bumps node version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 1"));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const updated = updateNode(withChapter, chapter.id, {
      title: "Chapter 1 revised",
      contentStatus: "drafted",
      wordCount: 1200,
      label: "Act I",
      pipelineChapter: 1,
    });
    const changed = getNode(updated, chapter.id);

    expect(changed).toMatchObject({
      title: "Chapter 1 revised",
      contentStatus: "drafted",
      wordCount: 1200,
      label: "Act I",
      pipelineChapter: 1,
      version: chapter.version + 1,
    });
    expect(changed?.updatedAt).not.toBe(chapter.updatedAt);
    expectValidDocument(updated);
  });

  it("setPlanDerivedVersion aligns a freshly activated plan to the post-activation node version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const withPlan = addPlan(withChapter, chapter.id, {
      nodeId: chapter.id,
      memo: "memo",
      goal: "goal",
      threadRefs: [],
      status: "approved",
      source: "planner",
      derivedFromNodeVersion: chapter.version,
      resolvedCodexSnapshot: {},
      usedContext: {
        bibleSections: [],
        codexEntryIds: [],
        neighborNodes: [],
        chapterSummaries: [],
      },
    });
    const planId = Object.keys(withPlan.plans)[0];
    if (!planId) {
      throw new Error("missing plan");
    }

    const activated = setActivePlan(withPlan, chapter.id, planId);
    const aligned = setPlanDerivedVersion(
      activated,
      planId,
      activated.nodes[chapter.id].version,
    );

    expect(aligned.plans[planId]?.derivedFromNodeVersion).toBe(
      aligned.nodes[chapter.id].version,
    );
    expectValidDocument(aligned);
  });

  it("updateNode sets targetChapterCount and bumps version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "第一卷"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];

    const updated = updateNode(withVolume, volume.id, { targetChapterCount: 60 });
    const changed = getNode(updated, volume.id);

    expect(changed?.targetChapterCount).toBe(60);
    expect(changed?.version).toBe(volume.version + 1);
    expectValidDocument(updated);
  });

  it("updateNode without targetChapterCount leaves existing value untouched", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "第一卷"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];
    const seeded = updateNode(withVolume, volume.id, { targetChapterCount: 40 });

    const renamed = updateNode(seeded, volume.id, { title: "第一卷 · 改名" });

    expect(getNode(renamed, volume.id)?.targetChapterCount).toBe(40);
  });

  it("updateNodeRaw sets targetChapterCount with a fixed timestamp", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "第一卷"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];

    const updated = updateNodeRaw(
      withVolume,
      volume.id,
      { targetChapterCount: 30 },
      "2026-06-21T00:00:00.000Z",
    );
    const changed = getNode(updated, volume.id);

    expect(changed?.targetChapterCount).toBe(30);
    expect(changed?.version).toBe(volume.version + 1);
    expect(changed?.updatedAt).toBe("2026-06-21T00:00:00.000Z");
  });

  it("updateNodeRaw without targetChapterCount leaves existing value untouched", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "第一卷"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];
    const seeded = updateNodeRaw(
      withVolume,
      volume.id,
      { targetChapterCount: 40 },
      "2026-06-21T00:00:00.000Z",
    );

    const renamed = updateNodeRaw(
      seeded,
      volume.id,
      { title: "第一卷 · 改名" },
      "2026-06-21T00:01:00.000Z",
    );

    expect(getNode(renamed, volume.id)?.targetChapterCount).toBe(40);
  });

  it("createNode preserves targetChapterCount passed on a volume input", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, {
      ...makeNodeInput("volume", "第一卷"),
      targetChapterCount: 50,
    });
    const volume = getChildren(withVolume, withVolume.rootId)[0];

    expect(volume.targetChapterCount).toBe(50);
    expectValidDocument(withVolume);
  });

  it("moveNode moves a chapter to a different parent", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "Volume 1"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];
    const withChapter = createNode(withVolume, withVolume.rootId, makeChapterInput("Chapter 1"));
    const chapter = getChildren(withChapter, withChapter.rootId).find((node) => node.type === "chapter");
    expect(chapter).toBeDefined();

    const updated = moveNode(withChapter, chapter!.id, volume.id);

    expect(getChildren(updated, updated.rootId).map((node) => node.id)).toEqual([volume.id]);
    expect(getChildren(updated, volume.id).map((node) => node.id)).toEqual([chapter!.id]);
    expectValidDocument(updated);
  });

  it("moveNode rejects moving a node into its descendant without mutating input", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, makeNodeInput("volume", "Volume 1"));
    const volume = getChildren(withVolume, withVolume.rootId)[0];
    const withChapter = createNode(withVolume, volume.id, makeChapterInput("Chapter 1"));
    const chapter = getChildren(withChapter, volume.id)[0];

    expect(() => moveNode(withChapter, volume.id, chapter.id)).toThrow(/cycle detected/);
    expect(getChildren(withChapter, withChapter.rootId).map((node) => node.id)).toEqual([volume.id]);
    expect(getChildren(withChapter, volume.id).map((node) => node.id)).toEqual([chapter.id]);
  });

  it("reorderChildren changes order", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapterInput("Chapter 1"));
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapterInput("Chapter 2"));
    const children = getChildren(withSecond, withSecond.rootId);

    const updated = reorderChildren(withSecond, withSecond.rootId, [children[1].id, children[0].id]);

    expect(getChildren(updated, updated.rootId).map((node) => node.title)).toEqual(["Chapter 2", "Chapter 1"]);
    expectValidDocument(updated);
  });

  it("reorderChildren rejects duplicate, missing, and extra child IDs", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapterInput("Chapter 1"));
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapterInput("Chapter 2"));
    const children = getChildren(withSecond, withSecond.rootId);

    expect(() => reorderChildren(withSecond, withSecond.rootId, [children[0].id, children[0].id])).toThrow(
      /newOrder must contain each child/,
    );
    expect(() => reorderChildren(withSecond, withSecond.rootId, [children[0].id])).toThrow(
      /newOrder must contain each child/,
    );
    expect(() =>
      reorderChildren(withSecond, withSecond.rootId, [children[0].id, children[1].id, "extra-child"]),
    ).toThrow(/newOrder must contain each child/);
  });

  it("findByPipelineChapter returns the matching node", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 7", 7));

    expect(findByPipelineChapter(withChapter, 7)?.title).toBe("Chapter 7");
    expect(findByPipelineChapter(withChapter, 8)).toBeUndefined();
  });

  it("updateNode rejects duplicate pipelineChapter via document validation", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapterInput("Chapter 2", 2));
    const second = getChildren(withSecond, withSecond.rootId)[1];

    expect(() => updateNode(withSecond, second.id, { pipelineChapter: 1 })).toThrow(
      /pipelineChapter 1 must be unique/,
    );
  });
});

describe("certifySynopsis impact clearing", () => {
  it("clears proposalImpacts for the certified node", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chapter = getChildren(doc, doc.rootId).find((node) => node.type === "chapter");
    if (!chapter) {
      throw new Error("Expected chapter");
    }

    doc = {
      ...doc,
      proposalImpacts: {
        "impact-1": {
          id: "impact-1",
          sourceProposalId: "p1",
          sourceNodeId: "src1",
          affectedNodeId: chapter.id,
          severity: "needs-review",
          reason: "test",
          createdAt: new Date().toISOString(),
        },
        "impact-2": {
          id: "impact-2",
          sourceProposalId: "p1",
          sourceNodeId: "src1",
          affectedNodeId: "other-node",
          severity: "needs-review",
          reason: "test",
          createdAt: new Date().toISOString(),
        },
      },
    };

    const updated = certifySynopsis(doc, chapter.id, "user");

    expect(updated.proposalImpacts["impact-1"]).toBeUndefined();
    expect(updated.proposalImpacts["impact-2"]).toBeDefined();
    expectValidDocument(updated);
  });
});
