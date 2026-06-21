import { OutlineDocumentSchema } from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  addPlan,
  certifySynopsis,
  createNode,
  getActivePlan,
  getChildren,
  getLatestCertification,
  getNode,
  markStale,
  setActivePlan,
  updatePlanStatus,
  updateSynopsis,
} from "./outline-manager.js";
import type { OutlineDocument, OutlineNode, OutlineNodePlan } from "@muses/writing-contracts";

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
      summary: "test",
      beats: [
        {
          id: "b1",
          kind: "premise",
          text: "test premise",
          provenance: { source: "human" },
          codexLinkIds: [],
        },
      ],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter,
    wordCount: 0,
  };
}

function makeChapter(title: string, pipelineChapter: number): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return makeNodeInput("chapter", title, pipelineChapter);
}

function makePlanInput(
  node: OutlineNode,
): Omit<OutlineNodePlan, "id" | "createdAt" | "updatedAt"> {
  return {
    nodeId: node.id,
    memo: `memo for ${node.title}`,
    goal: `goal for ${node.title}`,
    threadRefs: [],
    brief: "brief",
    status: "draft",
    derivedFromNodeVersion: node.version,
    resolvedCodexSnapshot: {},
    usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
    source: "planner",
  };
}

function expectValidDocument(doc: OutlineDocument): void {
  expect(OutlineDocumentSchema.safeParse(doc).success).toBe(true);
}

describe("synopsis operations", () => {
  it("updateSynopsis changes beats and bumps node version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const updated = updateSynopsis(withChapter, chapter.id, {
      summary: "revised summary",
      beats: [
        {
          id: "b2",
          kind: "conflict",
          text: "new conflict",
          provenance: { source: "human" },
          codexLinkIds: [],
        },
      ],
      reviewState: "edited",
    });
    const changed = getNode(updated, chapter.id);

    expect(changed?.synopsis.summary).toBe("revised summary");
    expect(changed?.synopsis.beats).toHaveLength(1);
    expect(changed?.synopsis.beats[0]).toMatchObject({ id: "b2", kind: "conflict" });
    expect(changed?.synopsis.reviewState).toBe("edited");
    expect(changed?.version).toBe(chapter.version + 1);
    expect(changed?.updatedAt).not.toBe(chapter.updatedAt);
    expect(withChapter.nodes[chapter.id].synopsis.summary).toBe("test");
    expectValidDocument(updated);
  });

  it("updateSynopsis merges nested constraints", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const withConstraints = updateSynopsis(withChapter, chapter.id, {
      constraints: { mustInclude: ["mentor"], mustAvoid: ["dream"], targetWords: 1200 },
    });
    const updated = updateSynopsis(withConstraints, chapter.id, {
      constraints: { pov: "first person" },
    });
    const changed = getNode(updated, chapter.id);

    expect(changed?.synopsis.constraints).toMatchObject({
      mustInclude: ["mentor"],
      mustAvoid: ["dream"],
      targetWords: 1200,
      pov: "first person",
    });
    expectValidDocument(updated);
  });

  it("updateSynopsis marks certified synopsis stale and supersedes latest certification", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const certified = certifySynopsis(withChapter, chapter.id, "editor");
    const certification = getLatestCertification(certified, chapter.id);
    expect(certification).toBeDefined();

    const updated = updateSynopsis(certified, chapter.id, {
      summary: "post-certification edit",
      beats: [
        {
          id: "b3",
          kind: "turn",
          text: "changed turn",
          provenance: { source: "human" },
          codexLinkIds: [],
        },
      ],
    });
    const changed = getNode(updated, chapter.id);
    const superseded = getLatestCertification(updated, chapter.id);

    expect(changed?.synopsis.summary).toBe("post-certification edit");
    expect(changed?.synopsis.reviewState).toBe("stale");
    expect(changed?.latestCertificationId).toBe(certification?.id);
    expect(superseded?.id).toBe(certification?.id);
    expect(superseded?.supersededByEditId).toBeDefined();
    expectValidDocument(updated);
  });

  it("updateSynopsis marks legacy certified synopsis stale without requiring certification record", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const legacyCertified: OutlineDocument = {
      ...withChapter,
      nodes: {
        ...withChapter.nodes,
        [chapter.id]: {
          ...chapter,
          synopsis: {
            ...chapter.synopsis,
            reviewState: "certified",
          },
        },
      },
    };
    expectValidDocument(legacyCertified);

    const updated = updateSynopsis(legacyCertified, chapter.id, {
      summary: "legacy-certified edit",
    });
    const changed = getNode(updated, chapter.id);

    expect(changed?.synopsis.summary).toBe("legacy-certified edit");
    expect(changed?.synopsis.reviewState).toBe("stale");
    expect(changed?.latestCertificationId).toBeUndefined();
    expect(updated.certifications).toEqual({});
    expectValidDocument(updated);
  });

  it("certifySynopsis creates CertificationRecord and sets reviewState to certified", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const updated = certifySynopsis(withChapter, chapter.id, "editor", "looks good");
    const changed = getNode(updated, chapter.id);
    const certification = getLatestCertification(updated, chapter.id);

    expect(changed?.synopsis.reviewState).toBe("certified");
    expect(changed?.latestCertificationId).toBe(certification?.id);
    expect(certification).toMatchObject({
      scope: "chapter",
      nodeId: chapter.id,
      outlineVersion: withChapter.version,
      nodeVersion: chapter.version,
      certifiedBy: "editor",
      notes: "looks good",
    });
    expectValidDocument(updated);
  });

  it("certifySynopsis records the returned node version", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const updated = certifySynopsis(withChapter, chapter.id, "editor");
    const changed = getNode(updated, chapter.id);
    const certification = getLatestCertification(updated, chapter.id);

    expect(changed?.version).toBe(chapter.version);
    expect(certification?.nodeVersion).toBe(changed?.version);
    expect(certification?.outlineVersion).toBe(withChapter.version);
    expectValidDocument(updated);
  });

  it("markStale sets reviewState to stale and supersedes latest certification", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const certified = certifySynopsis(withChapter, chapter.id, "editor");
    const certification = getLatestCertification(certified, chapter.id);
    expect(certification).toBeDefined();

    const updated = markStale(certified, chapter.id);
    const changed = getNode(updated, chapter.id);
    const superseded = getLatestCertification(updated, chapter.id);

    expect(changed?.synopsis.reviewState).toBe("stale");
    expect(superseded?.id).toBe(certification?.id);
    expect(superseded?.supersededByEditId).toBeDefined();
    expectValidDocument(updated);
  });

  it("markStale preserves an existing superseded edit marker", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const certified = certifySynopsis(withChapter, chapter.id, "editor");
    const stale = markStale(certified, chapter.id);
    const firstMarker = getLatestCertification(stale, chapter.id)?.supersededByEditId;
    expect(firstMarker).toBeDefined();

    const updated = markStale(stale, chapter.id);

    expect(getLatestCertification(updated, chapter.id)?.supersededByEditId).toBe(firstMarker);
    expect(getNode(updated, chapter.id)?.synopsis.reviewState).toBe("stale");
    expectValidDocument(updated);
  });

  it.each([
    ["book", "book"],
    ["volume", "volume"],
    ["chapter", "chapter"],
    ["scene", "chapter"],
    ["note", "chapter"],
  ] as const)("certification scope is %s mapped to %s", (nodeType, expectedScope) => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    let nodeId = doc.rootId;

    if (nodeType === "volume") {
      doc = createNode(doc, doc.rootId, makeNodeInput("volume", "Volume 1"));
      nodeId = getChildren(doc, doc.rootId)[0].id;
    } else if (nodeType === "chapter") {
      doc = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
      nodeId = getChildren(doc, doc.rootId)[0].id;
    } else if (nodeType === "scene") {
      doc = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
      const chapter = getChildren(doc, doc.rootId)[0];
      doc = createNode(doc, chapter.id, makeNodeInput("scene", "Scene 1"));
      nodeId = getChildren(doc, chapter.id)[0].id;
    } else if (nodeType === "note") {
      doc = createNode(doc, doc.rootId, makeNodeInput("note", "Note 1"));
      nodeId = getChildren(doc, doc.rootId)[0].id;
    }

    const updated = certifySynopsis(doc, nodeId, "editor");

    expect(getLatestCertification(updated, nodeId)?.scope).toBe(expectedScope);
    expectValidDocument(updated);
  });
});

describe("plan operations", () => {
  it("addPlan and setActivePlan", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];

    const withPlan = addPlan(withChapter, chapter.id, makePlanInput(chapter));
    const plan = Object.values(withPlan.plans)[0];
    const activated = setActivePlan(withPlan, chapter.id, plan.id);
    const activePlan = getActivePlan(activated, chapter.id);

    expect(plan).toMatchObject({
      nodeId: chapter.id,
      memo: `memo for ${chapter.title}`,
      goal: `goal for ${chapter.title}`,
      status: "draft",
      derivedFromNodeVersion: chapter.version,
    });
    expect(getNode(activated, chapter.id)?.activePlanId).toBe(plan.id);
    expect(activePlan?.id).toBe(plan.id);
    expectValidDocument(withPlan);
    expectValidDocument(activated);
  });

  it("setActivePlan rejects a plan belonging to a different node", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const first = getChildren(withFirst, withFirst.rootId)[0];
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapter("Chapter 2", 2));
    const second = getChildren(withSecond, withSecond.rootId)[1];
    const withPlan = addPlan(withSecond, first.id, makePlanInput(first));
    const plan = Object.values(withPlan.plans)[0];

    expect(() => setActivePlan(withPlan, second.id, plan.id)).toThrow(/does not belong/);
    expect(getActivePlan(withPlan, second.id)).toBeUndefined();
    expectValidDocument(withPlan);
  });

  it("addPlan rejects input for a different node", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const first = getChildren(withFirst, withFirst.rootId)[0];
    const withSecond = createNode(withFirst, withFirst.rootId, makeChapter("Chapter 2", 2));
    const second = getChildren(withSecond, withSecond.rootId)[1];

    expect(() => addPlan(withSecond, first.id, { ...makePlanInput(first), nodeId: second.id })).toThrow(
      /does not match/,
    );
    expect(Object.values(withSecond.plans)).toEqual([]);
    expectValidDocument(withSecond);
  });

  it("updatePlanStatus changes plan status", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withChapter = createNode(doc, doc.rootId, makeChapter("Chapter 1", 1));
    const chapter = getChildren(withChapter, withChapter.rootId)[0];
    const withPlan = addPlan(withChapter, chapter.id, makePlanInput(chapter));
    const plan = Object.values(withPlan.plans)[0];

    const updated = updatePlanStatus(withPlan, plan.id, "approved");

    expect(updated.plans[plan.id]?.status).toBe("approved");
    expect(updated.plans[plan.id]?.updatedAt).not.toBe(plan.updatedAt);
    expectValidDocument(updated);
  });
});
