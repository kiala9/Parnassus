import { describe, expect, it } from "vitest";
import {
  BeatSchema,
  CertificationRecordSchema,
  OutlineDocumentSchema,
  OutlineNodeSynopsisSchema,
  OutlineNodePlanSchema,
  OutlineNodeSchema,
  OutlineSynopsisConstraintsSchema,
  OutlinerProposalSchema,
  SynopsisTemplateSchema,
  UsedContextSchema,
} from "./index.js";
import type { OutlineDocument, OutlineNode } from "./outline.js";

const humanProvenance = {
  source: "human" as const,
  acceptedAt: "2026-06-16T00:00:00.000Z",
};

const now = "2026-06-16T00:00:00.000Z";

function makeNode(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: "root",
    type: "book",
    version: 0,
    title: "Test Book",
    synopsis: {},
    contentStatus: "planned",
    provenance: humanProvenance,
    children: [],
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeDoc(overrides: Partial<OutlineDocument> = {}): unknown {
  return {
    schemaVersion: 1,
    bookId: "test-book",
    version: 0,
    rootId: "root",
    nodes: {
      root: makeNode(),
    },
    plans: {},
    certifications: {},
    proposals: {},
    codexLinks: {},
    synopsisTemplates: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function expectInvalid(document: unknown, message: string): void {
  const result = OutlineDocumentSchema.safeParse(document);

  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.issues.some((issue) => issue.message.includes(message))).toBe(true);
  }
}

describe("outline contracts", () => {
  it("parses outline nodes with synopsis and content defaults", () => {
    const node = OutlineNodeSchema.parse({
      id: "chapter-1",
      type: "chapter",
      title: "第一章",
      provenance: humanProvenance,
      createdAt: "2026-06-16T00:00:00.000Z",
      updatedAt: "2026-06-16T00:00:00.000Z",
    });

    expect(node.version).toBe(0);
    expect(node.contentStatus).toBe("planned");
    expect(node.children).toEqual([]);
    expect(node.wordCount).toBe(0);
    const expectedSynopsis = {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [],
      constraints: {
        mustInclude: [],
        mustAvoid: [],
      },
      reviewState: "human_draft",
    };

    expect(node.synopsis).toEqual(expectedSynopsis);
    expect(OutlineNodeSynopsisSchema.parse({})).toEqual(expectedSynopsis);
    expect(OutlineSynopsisConstraintsSchema.parse({})).toEqual({
      mustInclude: [],
      mustAvoid: [],
    });
  });

  it("OutlineNodeSchema preserves targetChapterCount on volume nodes", () => {
    const parsed = OutlineNodeSchema.parse(
      makeNode({ type: "volume", title: "第一卷", targetChapterCount: 60 }),
    );
    expect(parsed.targetChapterCount).toBe(60);
  });

  it("OutlineNodeSchema rejects non-positive targetChapterCount", () => {
    const result = OutlineNodeSchema.safeParse(
      makeNode({ type: "volume", title: "第一卷", targetChapterCount: 0 }),
    );
    expect(result.success).toBe(false);
  });

  it("parses beats and plan/proposal context defaults", () => {
    const beat = BeatSchema.parse({
      id: "beat-1",
      kind: "hook",
      text: "黑伞人出现在雨巷尽头。",
      provenance: humanProvenance,
    });
    const plan = OutlineNodePlanSchema.parse({
      id: "plan-1",
      nodeId: "chapter-1",
      memo: "承接开篇悬念",
      goal: "引出主角危机",
      derivedFromNodeVersion: 0,
      source: "planner",
      createdAt: "2026-06-16T00:00:00.000Z",
      updatedAt: "2026-06-16T00:00:00.000Z",
    });
    const proposal = OutlinerProposalSchema.parse({
      id: "proposal-1",
      mode: "single-chapter",
      baseDocumentVersion: 0,
      createdAt: "2026-06-16T00:00:00.000Z",
    });

    expect(beat.codexLinkIds).toEqual([]);
    expect(plan.status).toBe("draft");
    expect(plan.threadRefs).toEqual([]);
    expect(plan.resolvedCodexSnapshot).toEqual({});
    const expectedUsedContext = {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    };

    expect(plan.usedContext).toEqual(expectedUsedContext);
    expect(UsedContextSchema.parse({})).toEqual(expectedUsedContext);
    expect(proposal.status).toBe("pending");
    expect(proposal.items).toEqual([]);
    expect(proposal.usedContext).toEqual(expectedUsedContext);
  });

  it("OutlineNodePlanSchema accepts an optional wordBudget", () => {
    const parsed = OutlineNodePlanSchema.parse({
      id: "plan-1",
      nodeId: "chapter-1",
      memo: "m",
      goal: "g",
      derivedFromNodeVersion: 3,
      source: "planner",
      createdAt: "2026-06-16T00:00:00.000Z",
      updatedAt: "2026-06-16T00:00:00.000Z",
      wordBudget: 4200,
    });

    expect(parsed.wordBudget).toBe(4200);
  });

  it("OutlineNodePlanSchema omitting wordBudget leaves it undefined", () => {
    const parsed = OutlineNodePlanSchema.parse({
      id: "plan-1",
      nodeId: "chapter-1",
      memo: "m",
      goal: "g",
      derivedFromNodeVersion: 3,
      source: "planner",
      createdAt: "2026-06-16T00:00:00.000Z",
      updatedAt: "2026-06-16T00:00:00.000Z",
    });

    expect(parsed.wordBudget).toBeUndefined();
  });



  it("parses outline node aiSummary when present and keeps it optional", () => {
    const withSummary = OutlineNodeSchema.parse({
      ...makeNode({ id: "chapter-1", type: "chapter", title: "第一章" }),
      aiSummary: {
        chapter: 1,
        title: "第一章",
        characters: [],
        events: "事件",
        kind: "chapter",
      },
    });
    expect(withSummary.aiSummary?.chapter).toBe(1);

    const withoutSummary = OutlineNodeSchema.parse(
      makeNode({ id: "chapter-2", type: "chapter", title: "第二章" }),
    );
    expect(withoutSummary.aiSummary).toBeUndefined();
  });

  it("parses document consolidationSummaries when present and keeps them optional", () => {
    const withSummaries = OutlineDocumentSchema.parse(makeDoc({
      consolidationSummaries: [{
        chapter: 3,
        title: "卷一总结",
        characters: [],
        events: "...",
        kind: "consolidated",
        coversRange: { start: 1, end: 3 },
      }],
    }));
    expect(withSummaries.consolidationSummaries?.length).toBe(1);

    const withoutSummaries = OutlineDocumentSchema.parse(makeDoc());
    expect(withoutSummaries.consolidationSummaries).toBeUndefined();
  });

  it("parses the base outline document with document defaults", () => {
    const document = OutlineDocumentSchema.parse({
      schemaVersion: 1,
      bookId: "book-1",
      rootId: "root",
      nodes: {
        root: makeNode({ id: "root", title: "Book root" }),
      },
      synopsisTemplates: {
        "chapter-default": SynopsisTemplateSchema.parse({
          id: "chapter-default",
          label: "Chapter default",
          nodeType: "chapter",
          requiredBeats: ["premise", "conflict"],
        }),
      },
      createdAt: "2026-06-16T00:00:00.000Z",
      updatedAt: "2026-06-16T00:00:00.000Z",
    });

    expect(document.version).toBe(0);
    expect(document.nodes.root?.title).toBe("Book root");
    expect(document.plans).toEqual({});
    expect(document.certifications).toEqual({});
    expect(document.proposals).toEqual({});
    expect(document.codexLinks).toEqual({});
    expect(document.synopsisTemplates["chapter-default"]?.optionalBeats).toEqual([]);
  });
});

describe("OutlineDocument graph invariants", () => {
  it("accepts a valid minimal document", () => {
    const result = OutlineDocumentSchema.safeParse(makeDoc());

    expect(result.success).toBe(true);
  });

  it("rejects when rootId does not exist in nodes", () => {
    expectInvalid(makeDoc({ rootId: "missing-root" }), "rootId must reference an existing node");
  });

  it("rejects when root node is not type book", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ type: "chapter" }),
        },
      }),
      "root node must be type book",
    );
  });

  it("rejects when children reference nonexistent nodes", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["missing-child"] }),
        },
      }),
      "child missing-child referenced by root must exist",
    );
  });

  it("rejects duplicate pipelineChapter across chapter nodes", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["chapter-1", "chapter-2"] }),
          "chapter-1": makeNode({
            id: "chapter-1",
            type: "chapter",
            title: "Chapter 1",
            pipelineChapter: 1,
          }),
          "chapter-2": makeNode({
            id: "chapter-2",
            type: "chapter",
            title: "Chapter 2",
            pipelineChapter: 1,
          }),
        },
      }),
      "pipelineChapter 1 must be unique across chapter nodes",
    );
  });

  it("rejects cycles in children", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["volume-1"] }),
          "volume-1": makeNode({
            id: "volume-1",
            type: "volume",
            title: "Volume 1",
            children: ["chapter-1"],
          }),
          "chapter-1": makeNode({
            id: "chapter-1",
            type: "chapter",
            title: "Chapter 1",
            children: ["volume-1"],
          }),
        },
      }),
      "cycle detected at node volume-1",
    );
  });

  it("rejects disconnected cycles outside the root traversal", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode(),
          "note-1": makeNode({
            id: "note-1",
            type: "note",
            title: "Note 1",
            children: ["note-2"],
          }),
          "note-2": makeNode({
            id: "note-2",
            type: "note",
            title: "Note 2",
            children: ["note-1"],
          }),
        },
      }),
      "cycle detected at node note-1",
    );
  });

  it("rejects child nodes with multiple parents", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["volume-1", "volume-2"] }),
          "volume-1": makeNode({
            id: "volume-1",
            type: "volume",
            title: "Volume 1",
            children: ["chapter-1"],
          }),
          "volume-2": makeNode({
            id: "volume-2",
            type: "volume",
            title: "Volume 2",
            children: ["chapter-1"],
          }),
          "chapter-1": makeNode({ id: "chapter-1", type: "chapter", title: "Chapter 1" }),
        },
      }),
      "node chapter-1 must have at most one parent",
    );
  });

  it("rejects duplicate entries in children arrays", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["volume-1", "volume-1"] }),
          "volume-1": makeNode({ id: "volume-1", type: "volume", title: "Volume 1" }),
        },
      }),
      "node root children must not contain duplicate child volume-1",
    );
  });

  it("accepts skipped lower-ranked descendants and note under any node", () => {
    const result = OutlineDocumentSchema.safeParse(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["chapter-1", "note-1"] }),
          "chapter-1": makeNode({ id: "chapter-1", type: "chapter", title: "Chapter 1" }),
          "note-1": makeNode({ id: "note-1", type: "note", title: "Note 1" }),
        },
      }),
    );

    expect(result.success).toBe(true);
  });

  it("rejects upward or same-level structural hierarchy violations", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["chapter-1"] }),
          "chapter-1": makeNode({
            id: "chapter-1",
            type: "chapter",
            title: "Chapter 1",
            children: ["volume-1"],
          }),
          "volume-1": makeNode({ id: "volume-1", type: "volume", title: "Volume 1" }),
        },
      }),
      "node volume-1 of type volume cannot be a child of chapter-1 type chapter",
    );

    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["chapter-1"] }),
          "chapter-1": makeNode({
            id: "chapter-1",
            type: "chapter",
            title: "Chapter 1",
            children: ["chapter-2"],
          }),
          "chapter-2": makeNode({ id: "chapter-2", type: "chapter", title: "Chapter 2" }),
        },
      }),
      "node chapter-2 of type chapter cannot be a child of chapter-1 type chapter",
    );
  });

  it("rejects structural children under notes while allowing note children", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["note-1"] }),
          "note-1": makeNode({
            id: "note-1",
            type: "note",
            title: "Note 1",
            children: ["chapter-1"],
          }),
          "chapter-1": makeNode({ id: "chapter-1", type: "chapter", title: "Chapter 1" }),
        },
      }),
      "node chapter-1 of type chapter cannot be a child of note-1 type note",
    );

    const result = OutlineDocumentSchema.safeParse(
      makeDoc({
        nodes: {
          root: makeNode({ children: ["note-1"] }),
          "note-1": makeNode({
            id: "note-1",
            type: "note",
            title: "Note 1",
            children: ["note-2"],
          }),
          "note-2": makeNode({ id: "note-2", type: "note", title: "Note 2" }),
        },
      }),
    );

    expect(result.success).toBe(true);
  });

  it("rejects activePlanId and latestCertificationId references that do not exist", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({
            activePlanId: "missing-plan",
            latestCertificationId: "missing-certification",
          }),
        },
      }),
      "activePlanId missing-plan on node root must reference an existing plan",
    );
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({ latestCertificationId: "missing-certification" }),
        },
      }),
      "latestCertificationId missing-certification on node root must reference an existing certification",
    );
  });

  it("rejects top-level codexLinks that point to invalid nodes or beats", () => {
    expectInvalid(
      makeDoc({
        codexLinks: {
          link1: {
            id: "link1",
            nodeId: "missing-node",
            entryId: "codex-entry",
            role: "character",
            resolvedName: "A",
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
      "codexLink link1 must reference an existing node missing-node",
    );

    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({
            synopsis: {
              beats: [
                {
                  id: "beat-1",
                  kind: "hook",
                  text: "Beat",
                  provenance: humanProvenance,
                },
              ],
            },
          }),
        },
        codexLinks: {
          link1: {
            id: "link1",
            nodeId: "root",
            beatId: "missing-beat",
            entryId: "codex-entry",
            role: "character",
            resolvedName: "A",
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
      "codexLink link1 beatId missing-beat must exist on node root",
    );
  });

  it("rejects beat codexLinkIds that do not resolve to matching top-level links", () => {
    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({
            synopsis: {
              beats: [
                {
                  id: "beat-1",
                  kind: "hook",
                  text: "Beat",
                  codexLinkIds: ["missing-link"],
                  provenance: humanProvenance,
                },
              ],
            },
          }),
        },
      }),
      "beat beat-1 on node root references missing codexLink missing-link",
    );

    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({
            children: ["chapter-1"],
            synopsis: {
              beats: [
                {
                  id: "beat-1",
                  kind: "hook",
                  text: "Beat",
                  codexLinkIds: ["link1"],
                  provenance: humanProvenance,
                },
              ],
            },
          }),
          "chapter-1": makeNode({ id: "chapter-1", type: "chapter", title: "Chapter 1" }),
        },
        codexLinks: {
          link1: {
            id: "link1",
            nodeId: "chapter-1",
            beatId: "beat-1",
            entryId: "codex-entry",
            role: "character",
            resolvedName: "A",
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
      "beat beat-1 on node root codexLink link1 must reference the same node",
    );

    expectInvalid(
      makeDoc({
        nodes: {
          root: makeNode({
            synopsis: {
              beats: [
                {
                  id: "beat-1",
                  kind: "hook",
                  text: "Beat",
                  codexLinkIds: ["link1"],
                  provenance: humanProvenance,
                },
              ],
            },
          }),
        },
        codexLinks: {
          link1: {
            id: "link1",
            nodeId: "root",
            beatId: "other-beat",
            entryId: "codex-entry",
            role: "character",
            resolvedName: "A",
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
      "beat beat-1 on node root codexLink link1 beatId must match when set",
    );
  });

  it("accepts valid active plan, certification, codexLink, and beat references", () => {
    const plan = OutlineNodePlanSchema.parse({
      id: "plan-1",
      nodeId: "root",
      memo: "Memo",
      goal: "Goal",
      derivedFromNodeVersion: 0,
      source: "planner",
      createdAt: now,
      updatedAt: now,
    });
    const certification = CertificationRecordSchema.parse({
      id: "cert-1",
      scope: "book",
      nodeId: "root",
      outlineVersion: 0,
      nodeVersion: 0,
      certifiedBy: "human",
      certifiedAt: now,
    });
    const result = OutlineDocumentSchema.safeParse(
      makeDoc({
        nodes: {
          root: makeNode({
            activePlanId: "plan-1",
            latestCertificationId: "cert-1",
            synopsis: {
              beats: [
                {
                  id: "beat-1",
                  kind: "hook",
                  text: "Beat",
                  codexLinkIds: ["link1"],
                  provenance: humanProvenance,
                },
              ],
            },
          }),
        },
        plans: { "plan-1": plan },
        certifications: { "cert-1": certification },
        codexLinks: {
          link1: {
            id: "link1",
            nodeId: "root",
            beatId: "beat-1",
            entryId: "codex-entry",
            role: "character",
            resolvedName: "A",
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
    );

    expect(result.success).toBe(true);
  });
});
