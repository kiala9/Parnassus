import { describe, expect, it } from "vitest";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { DraftProposal, OutlineDocument } from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { addPlan, createNode } from "./outline-manager.js";
import { addProposal, cascadeMarkStale, resolveProposal } from "./outline-proposals.js";

function makeChapterInput(title: string, pipelineChapter?: number) {
  return {
    type: "chapter" as const,
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft" as const,
    },
    contentStatus: "planned" as const,
    provenance: { source: "human" as const },
    children: [],
    wordCount: 0,
    ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
  };
}

function expectValidDocument(doc: OutlineDocument): void {
  expect(OutlineDocumentSchema.safeParse(doc).success).toBe(true);
}

function getOnlyChapterId(doc: OutlineDocument): string {
  const chapter = Object.values(doc.nodes).find((node) => node.type === "chapter");
  if (!chapter) {
    throw new Error("Expected test document to contain a chapter");
  }
  return chapter.id;
}

describe("addProposal", () => {
  it("normalizes DraftProposal into OutlinerProposal with stable item IDs", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: { title: "Vol 1" }, reason: "seed", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", tempId: "temp:vol1", patch: { title: "Ch 1" }, reason: "expand", destructive: false, dependsOn: ["a1"] },
      ],
      sourceModel: "claude-opus-4-6",
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const proposals = Object.values(updated.proposals);

    expect(proposals).toHaveLength(1);
    const proposal = proposals[0];
    expect(proposal.mode).toBe("cold-start");
    expect(proposal.baseDocumentVersion).toBe(doc.version);
    expect(proposal.status).toBe("pending");
    expect(proposal.items).toHaveLength(2);
    expect(proposal.items[0].id).toBeTruthy();
    expect(proposal.items[0].id).not.toBe("a1");
    expect(proposal.items[1].dependsOn).toContain(proposal.items[0].id);
    expect(updated.version).toBe(doc.version + 1);
    expectValidDocument(updated);
  });

  it("computes canApply=true for create items", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "create", patch: { title: "Vol 1" }, reason: "new volume", destructive: false, dependsOn: [] }],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(true);
  });

  it("computes canApply=false for non-destructive delete of human_draft node", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "delete", targetNodeId: chId, patch: {}, reason: "remove", destructive: false, dependsOn: [] }],
    };
    const updated = addProposal(doc, draft, "restructure", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(false);
  });

  it("computes canApply=true for destructive delete of human_draft node", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "delete", targetNodeId: chId, patch: {}, reason: "remove", destructive: true, dependsOn: [] }],
    };
    const updated = addProposal(doc, draft, "restructure", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(true);
  });

  it("computes canApply=false for non-destructive delete of ai_draft+human node", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [chId]: {
          ...doc.nodes[chId],
          synopsis: { ...doc.nodes[chId].synopsis, reviewState: "ai_draft" },
          provenance: { source: "human" },
        },
      },
    };

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "delete", targetNodeId: chId, patch: {}, reason: "remove", destructive: false, dependsOn: [] }],
    };
    const updated = addProposal(doc, draft, "restructure", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(false);
  });

  it("computes canApply=false for update of edited node with written content", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [chId]: {
          ...doc.nodes[chId],
          synopsis: { ...doc.nodes[chId].synopsis, reviewState: "edited" },
          contentStatus: "drafted",
        },
      },
    };

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "update", targetNodeId: chId, patch: { beats: [] }, reason: "rewrite", destructive: false, dependsOn: [] }],
    };
    const updated = addProposal(doc, draft, "single-chapter", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(false);
  });

  it("computes canApply=true for update targeting known temp ref", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", tempId: "temp:vol1", kind: "create", patch: { type: "volume", title: "V" }, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "update", targetNodeId: "temp:vol1", patch: { title: "V updated" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const items = Object.values(updated.proposals)[0].items;
    expect(items[1].canApply).toBe(true);
    expect(items[1].dependsOn).toContain(items[0].id);
  });

  it("computes canApply=false for update targeting unknown temp ref", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "update", targetNodeId: "temp:nonexistent", patch: { title: "X" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const updated = addProposal(doc, draft, "cold-start", doc.version);
    expect(Object.values(updated.proposals)[0].items[0].canApply).toBe(false);
  });

  it("computes canApply=false for update targeting certified node", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [chId]: {
          ...doc.nodes[chId],
          synopsis: { ...doc.nodes[chId].synopsis, reviewState: "certified" },
        },
      },
    };

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "update", targetNodeId: chId, patch: { beats: [] }, reason: "rewrite", destructive: false, dependsOn: [] }],
    };

    const updated = addProposal(doc, draft, "single-chapter", doc.version);
    const item = Object.values(updated.proposals)[0].items[0];
    expect(item.canApply).toBe(false);
    expect(item.notes).toBeTruthy();
  });

  it("maps agentItemId dependsOn to stable item IDs", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "x", kind: "create", patch: {}, reason: "r1", destructive: false, dependsOn: [] },
        { agentItemId: "y", kind: "create", patch: {}, reason: "r2", destructive: false, dependsOn: ["x"] },
        { agentItemId: "z", kind: "create", patch: {}, reason: "r3", destructive: false, dependsOn: ["x", "y"] },
      ],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const items = Object.values(updated.proposals)[0].items;
    expect(items[1].dependsOn).toEqual([items[0].id]);
    expect(items[2].dependsOn).toEqual([items[0].id, items[1].id]);
  });

  it("normalizes slim beats in create synopsis patches before storing the proposal", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          synopsis: {
            summary: "seed",
            beats: [{ kind: "premise", text: "A slim beat", label: "Setup" }],
          },
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const patch = Object.values(updated.proposals)[0].items[0].patch;
    expect(patch).toMatchObject({
      synopsis: {
        beats: [{
          kind: "premise",
          text: "A slim beat",
          label: "Setup",
          codexLinkIds: [],
          provenance: { source: "outliner" },
        }],
      },
    });
    const beat = (patch as { synopsis: { beats: Array<{ id?: string }> } }).synopsis.beats[0];
    expect(beat.id).toBeTruthy();
  });

  it("normalizes slim beats in update synopsis patches before storing the proposal", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeChapterInput("Ch1", 1));
    const chId = getOnlyChapterId(doc);
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "update",
        targetNodeId: chId,
        patch: {
          synopsis: {
            beats: [{ kind: "turn", text: "A later beat" }],
          },
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };

    const updated = addProposal(doc, draft, "single-chapter", doc.version);
    const patch = Object.values(updated.proposals)[0].items[0].patch;
    expect(patch).toMatchObject({
      synopsis: {
        beats: [{
          kind: "turn",
          text: "A later beat",
          codexLinkIds: [],
          provenance: { source: "outliner" },
        }],
      },
    });
    const beat = (patch as { synopsis: { beats: Array<{ id?: string }> } }).synopsis.beats[0];
    expect(beat.id).toBeTruthy();
  });

  it("overrides agent-supplied server-owned beat fields during normalization", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          synopsis: {
            beats: [{
              id: "agent-owned-id",
              kind: "premise",
              text: "A beat with spoofed fields",
              codexLinkIds: ["agent-link"],
              requiredForPlan: true,
              provenance: { source: "human" },
            }],
          },
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const patch = Object.values(updated.proposals)[0].items[0].patch;
    const beat = (patch as {
      synopsis: {
        beats: Array<{
          id: string;
          codexLinkIds: string[];
          requiredForPlan?: boolean;
          provenance: { source: string };
        }>;
      };
    }).synopsis.beats[0];

    expect(beat.id).not.toBe("agent-owned-id");
    expect(beat.codexLinkIds).toEqual([]);
    expect(beat.requiredForPlan).toBe(false);
    expect(beat.provenance).toEqual({ source: "outliner" });
  });

  it("does not treat temp-looking prose as structural temp references", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          synopsis: {
            summary: "temp:legend is just prose",
            beats: [{ kind: "premise", text: "temp:signal is dialogue text" }],
          },
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const item = Object.values(updated.proposals)[0].items[0];
    expect(item.canApply).toBe(true);
    expect(item.dependsOn).toEqual([]);
  });

  it("auto-depends on known structural parentId temp refs and blocks unknown ones", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        {
          agentItemId: "a1",
          tempId: "temp:vol1",
          kind: "create",
          patch: { type: "volume", title: "V1", parentId: doc.rootId },
          reason: "r",
          destructive: false,
          dependsOn: [],
        },
        {
          agentItemId: "a2",
          kind: "create",
          patch: { type: "chapter", title: "Ch1", parentId: "temp:vol1" },
          reason: "r",
          destructive: false,
          dependsOn: [],
        },
        {
          agentItemId: "a3",
          kind: "create",
          patch: { type: "chapter", title: "Ch2", parentId: "temp:missing" },
          reason: "r",
          destructive: false,
          dependsOn: [],
        },
      ],
    };

    const updated = addProposal(doc, draft, "cold-start", doc.version);
    const items = Object.values(updated.proposals)[0].items;
    expect(items[1].canApply).toBe(true);
    expect(items[1].dependsOn).toContain(items[0].id);
    expect(items[2].canApply).toBe(false);
    expect(items[2].notes).toContain("temp:missing");
  });

  it("preserves immutability of input document", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const originalProposalCount = Object.keys(doc.proposals).length;
    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] }],
    };

    addProposal(doc, draft, "cold-start", doc.version);
    expect(Object.keys(doc.proposals).length).toBe(originalProposalCount);
  });
});

describe("resolveProposal", () => {
  function docWithProposal() {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    return addProposal(doc, draft, "cold-start", doc.version);
  }

  it("sets status to resolved and resolution to rejected", () => {
    const doc = docWithProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    const updated = resolveProposal(doc, proposalId, "rejected", doc.version);
    const proposal = updated.proposals[proposalId];

    expect(proposal.status).toBe("resolved");
    expect(proposal.resolution).toBe("rejected");
    expect(proposal.resolvedAt).toBeTruthy();
    expect(proposal.items.every((item) => item.status === "skipped")).toBe(true);
    expectValidDocument(updated);
  });

  it("rejects with wrong expectedVersion", () => {
    const doc = docWithProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    expect(() => resolveProposal(doc, proposalId, "rejected", doc.version - 1)).toThrow();
  });

  it("throws for non-existent proposal", () => {
    const doc = docWithProposal();
    expect(() => resolveProposal(doc, "nonexistent", "rejected", doc.version)).toThrow();
  });

  it("throws for already-resolved proposal", () => {
    const doc = docWithProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    const resolved = resolveProposal(doc, proposalId, "rejected", doc.version);
    expect(() => resolveProposal(resolved, proposalId, "cancelled", resolved.version)).toThrow();
  });
});

describe("cascadeMarkStale", () => {
  function makeDocWithTree() {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, {
      type: "volume",
      version: 0,
      title: "Vol 1",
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
    });
    const volId = Object.values(doc.nodes).find((node) => node.type === "volume")?.id;
    if (!volId) {
      throw new Error("Expected volume");
    }

    doc = createNode(doc, volId, makeChapterInput("Ch1", 1));
    const ch1Id = getOnlyChapterId(doc);
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch1Id]: {
          ...doc.nodes[ch1Id],
          synopsis: { ...doc.nodes[ch1Id].synopsis, reviewState: "ai_draft" },
        },
      },
    };
    return { doc, volId, ch1Id };
  }

  function addTestPlan(doc: OutlineDocument, nodeId: string, status: "draft" | "approved" | "consumed") {
    return addPlan(doc, nodeId, {
      nodeId,
      memo: "test",
      goal: "test",
      threadRefs: [],
      status,
      derivedFromNodeVersion: 0,
      resolvedCodexSnapshot: {},
      usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
      source: "planner",
    });
  }

  function getPlanIdForNode(doc: OutlineDocument, nodeId: string): string {
    const planId = Object.keys(doc.plans).find((id) => doc.plans[id].nodeId === nodeId);
    if (!planId) {
      throw new Error(`Expected plan for node ${nodeId}`);
    }
    return planId;
  }

  it("auto-stales ai_draft descendants", () => {
    const { doc, volId, ch1Id } = makeDocWithTree();
    const result = cascadeMarkStale(doc, [volId]);

    const ch1 = result.document.nodes[ch1Id];
    expect(ch1.synopsis.reviewState).toBe("stale");
    expect(result.cascadeDelta.staledNodes).toContainEqual(
      expect.objectContaining({ nodeId: ch1Id, priorReviewState: "ai_draft" }),
    );
  });

  it("does NOT auto-stale certified descendants, badge only", () => {
    let { doc, volId, ch1Id } = makeDocWithTree();
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch1Id]: {
          ...doc.nodes[ch1Id],
          synopsis: { ...doc.nodes[ch1Id].synopsis, reviewState: "certified" },
        },
      },
    };

    const result = cascadeMarkStale(doc, [volId]);

    expect(result.document.nodes[ch1Id].synopsis.reviewState).toBe("certified");
    expect(result.impactSet).toEqual(expect.arrayContaining([expect.any(String)]));
    const impacts = Object.values(result.document.proposalImpacts);
    expect(impacts.some((impact) => impact.affectedNodeId === ch1Id && impact.severity === "needs-review")).toBe(true);
  });

  it("does NOT auto-stale nodes with written content, badge only", () => {
    let { doc, volId, ch1Id } = makeDocWithTree();
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch1Id]: {
          ...doc.nodes[ch1Id],
          contentStatus: "drafted",
          synopsis: { ...doc.nodes[ch1Id].synopsis, reviewState: "ai_draft" },
        },
      },
    };

    const result = cascadeMarkStale(doc, [volId]);

    expect(result.document.nodes[ch1Id].synopsis.reviewState).toBe("ai_draft");
    const impacts = Object.values(result.document.proposalImpacts);
    expect(impacts.some((impact) => impact.affectedNodeId === ch1Id && impact.severity === "needs-review")).toBe(true);
  });

  it("single version bump for batch cascade", () => {
    const { doc, volId } = makeDocWithTree();
    const result = cascadeMarkStale(doc, [volId]);
    expect(result.document.version).toBe(doc.version + 1);
  });

  it("returns empty delta when no downstream nodes and no plans", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const result = cascadeMarkStale(doc, [doc.rootId]);
    expect(result.cascadeDelta.staledNodes).toHaveLength(0);
    expect(result.cascadeDelta.staledPlans).toHaveLength(0);
    expect(result.impactSet).toHaveLength(0);
  });

  it("stales draft plan on changed leaf node with no descendants", () => {
    let { doc, ch1Id } = makeDocWithTree();
    doc = addTestPlan(doc, ch1Id, "draft");
    const planId = getPlanIdForNode(doc, ch1Id);

    const result = cascadeMarkStale(doc, [ch1Id]);

    expect(result.cascadeDelta.staledPlans).toContainEqual(expect.objectContaining({ planId, priorStatus: "draft" }));
    expect(result.document.plans[planId].status).toBe("stale");
  });

  it("stales approved plan on changed leaf node", () => {
    let { doc, ch1Id } = makeDocWithTree();
    doc = addTestPlan(doc, ch1Id, "approved");
    const planId = getPlanIdForNode(doc, ch1Id);

    const result = cascadeMarkStale(doc, [ch1Id]);
    expect(result.document.plans[planId].status).toBe("stale");
  });

  it("does NOT stale consumed plan", () => {
    let { doc, ch1Id } = makeDocWithTree();
    doc = addTestPlan(doc, ch1Id, "consumed");
    const planId = getPlanIdForNode(doc, ch1Id);

    const result = cascadeMarkStale(doc, [ch1Id]);
    expect(result.document.plans[planId].status).toBe("consumed");
    expect(result.cascadeDelta.staledPlans).toHaveLength(0);
  });

  it("stales approved plan attached to an auto-staled descendant", () => {
    let { doc, volId, ch1Id } = makeDocWithTree();
    doc = addTestPlan(doc, ch1Id, "approved");
    const planId = getPlanIdForNode(doc, ch1Id);
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch1Id]: { ...doc.nodes[ch1Id], activePlanId: planId },
      },
    };

    const result = cascadeMarkStale(doc, [volId]);

    expect(result.document.nodes[ch1Id].synopsis.reviewState).toBe("stale");
    expect(result.document.plans[planId].status).toBe("stale");
    expect(result.cascadeDelta.staledPlans).toContainEqual(expect.objectContaining({ planId, priorStatus: "approved" }));
  });

  it("preserves sourceNodeId per changed root in batch impacts", () => {
    let { doc, volId: vol1Id, ch1Id } = makeDocWithTree();
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch1Id]: {
          ...doc.nodes[ch1Id],
          synopsis: { ...doc.nodes[ch1Id].synopsis, reviewState: "certified" },
        },
      },
    };

    doc = createNode(doc, doc.rootId, {
      type: "volume",
      version: 0,
      title: "Vol 2",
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
    });
    const volumes = Object.values(doc.nodes).filter((node) => node.type === "volume");
    const vol2Id = volumes.find((node) => node.id !== vol1Id)?.id;
    if (!vol2Id) {
      throw new Error("Expected second volume");
    }
    doc = createNode(doc, vol2Id, makeChapterInput("Ch2", 2));
    const ch2Id = Object.values(doc.nodes).find((node) => node.type === "chapter" && node.id !== ch1Id)?.id;
    if (!ch2Id) {
      throw new Error("Expected second chapter");
    }
    doc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [ch2Id]: {
          ...doc.nodes[ch2Id],
          synopsis: { ...doc.nodes[ch2Id].synopsis, reviewState: "certified" },
        },
      },
    };

    const result = cascadeMarkStale(doc, [vol1Id, vol2Id]);
    const impacts = Object.values(result.document.proposalImpacts);

    expect(impacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ affectedNodeId: ch1Id, sourceNodeId: vol1Id }),
      expect.objectContaining({ affectedNodeId: ch2Id, sourceNodeId: vol2Id }),
    ]));
  });
});
