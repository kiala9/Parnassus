import { describe, expect, it } from "vitest";
import {
  BeatSchema,
  OutlineDocumentSchema,
  OutlineNodeSynopsisSchema,
  OutlineNodePlanSchema,
  OutlineNodeSchema,
  OutlineSynopsisConstraintsSchema,
  OutlinerProposalSchema,
  SynopsisTemplateSchema,
  UsedContextSchema,
} from "./index.js";

const humanProvenance = {
  source: "human" as const,
  acceptedAt: "2026-06-16T00:00:00.000Z",
};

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

  it("parses the base outline document without graph invariants", () => {
    const document = OutlineDocumentSchema.parse({
      schemaVersion: 1,
      bookId: "book-1",
      rootId: "missing-root-unchecked-in-task-1",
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
    expect(document.nodes).toEqual({});
    expect(document.plans).toEqual({});
    expect(document.certifications).toEqual({});
    expect(document.proposals).toEqual({});
    expect(document.codexLinks).toEqual({});
    expect(document.synopsisTemplates["chapter-default"]?.optionalBeats).toEqual([]);
  });
});
