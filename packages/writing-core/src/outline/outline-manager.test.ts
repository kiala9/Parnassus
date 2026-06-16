import { OutlineDocumentSchema } from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  createNode,
  deleteNode,
  findByPipelineChapter,
  getChildren,
  getNode,
  moveNode,
  reorderChildren,
  updateNode,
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

  it("reorderChildren changes order", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapterInput("Chapter 1"));
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapterInput("Chapter 2"));
    const children = getChildren(withSecond, withSecond.rootId);

    const updated = reorderChildren(withSecond, withSecond.rootId, [children[1].id, children[0].id]);

    expect(getChildren(updated, updated.rootId).map((node) => node.title)).toEqual(["Chapter 2", "Chapter 1"]);
    expectValidDocument(updated);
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
