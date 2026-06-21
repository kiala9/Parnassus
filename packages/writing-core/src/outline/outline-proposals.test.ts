import { describe, expect, it } from "vitest";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { DraftProposal, OutlineDocument } from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { addPlan, certifySynopsis, createNode } from "./outline-manager.js";
import {
  acknowledgeImpact,
  acknowledgeImpacts,
  addProposal,
  applyProposalItems,
  cascadeMarkStale,
  pruneResolvedProposals,
  resolveProposal,
  revertProposal,
} from "./outline-proposals.js";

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
  it("supersedes prior pending proposals when a new run lands", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft1: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: { type: "volume", title: "Vol 1" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const after1 = addProposal(doc, draft1, "cold-start", doc.version);
    const firstId = Object.keys(after1.proposals)[0];
    expect(after1.proposals[firstId].status).toBe("pending");

    const draft2: DraftProposal = {
      items: [
        { agentItemId: "b1", kind: "create", patch: { type: "chapter", title: "Ch 1" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const after2 = addProposal(after1, draft2, "chapter-create", after1.version);

    // The prior pending proposal is superseded; exactly one stays pending.
    expect(after2.proposals[firstId].status).toBe("resolved");
    expect(after2.proposals[firstId].resolution).toBe("cancelled");
    const pending = Object.values(after2.proposals).filter((p) => p.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0].id).not.toBe(firstId);
    expectValidDocument(after2);
  });

  it("leaves already-resolved proposals untouched when a new run lands", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft1: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: { type: "volume", title: "Vol 1" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const after1 = addProposal(doc, draft1, "cold-start", doc.version);
    const firstId = Object.keys(after1.proposals)[0];
    // Reject the first proposal — it becomes resolved/rejected.
    const rejected = resolveProposal(after1, firstId, "rejected", after1.version);
    expect(rejected.proposals[firstId].resolution).toBe("rejected");

    const draft2: DraftProposal = {
      items: [
        { agentItemId: "b1", kind: "create", patch: { type: "chapter", title: "Ch 1" }, reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const after2 = addProposal(rejected, draft2, "chapter-create", rejected.version);

    // Supersede only touches PENDING proposals; a rejected one keeps its
    // resolution instead of being re-stamped 'cancelled'.
    expect(after2.proposals[firstId].status).toBe("resolved");
    expect(after2.proposals[firstId].resolution).toBe("rejected");
  });

  it("copies volumeComplete from draft proposals when present", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [],
      volumeComplete: true,
    };

    const updated = addProposal(doc, draft, "volume-expand", doc.version);
    const proposal = Object.values(updated.proposals)[0];

    expect(proposal.volumeComplete).toBe(true);
  });

  it("omits volumeComplete from canonical proposals when absent", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [],
    };

    const updated = addProposal(doc, draft, "volume-expand", doc.version);
    const proposal = Object.values(updated.proposals)[0];

    expect("volumeComplete" in proposal).toBe(false);
  });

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

describe("applyProposalItems", () => {
  function volumePatch(title: string) {
    return {
      type: "volume",
      title,
      synopsis: {
        synopsisTemplate: "volume-default",
        summary: "",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "ai_draft",
      },
      contentStatus: "planned",
      provenance: { source: "outliner" },
      children: [],
      wordCount: 0,
    };
  }

  function chapterPatch(title: string, pipelineChapter?: number) {
    return {
      type: "chapter",
      title,
      synopsis: {
        synopsisTemplate: "chapter-default",
        summary: "",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "ai_draft",
      },
      contentStatus: "planned",
      provenance: { source: "outliner" },
      children: [],
      wordCount: 0,
      ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
    };
  }

  function docWithCreateProposal() {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: volumePatch("Vol 1"),
        reason: "cold start",
        destructive: false,
        dependsOn: [],
      }],
    };
    return addProposal(doc, draft, "cold-start", doc.version);
  }

  it("applies a single create item and returns applied status", () => {
    const doc = docWithCreateProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const result = applyProposalItems(doc, proposalId, [itemId], doc.version);

    expect(result.results).toHaveLength(1);
    expect(result.results[0].status).toBe("applied");
    expect(result.results[0].itemId).toBe(itemId);

    const proposal = result.document.proposals[proposalId];
    expect(proposal.status).toBe("resolved");
    expect(proposal.resolution).toBe("accepted");
    expect(proposal.items[0].status).toBe("applied");
    expectValidDocument(result.document);
  });

  it("preserves pipelineChapter when applying a chapter create item", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "ch3-create",
        kind: "create",
        patch: chapterPatch("Chapter 3", 3),
        reason: "chapter-create",
        destructive: false,
        dependsOn: [],
      }],
    };
    const withProposal = addProposal(doc, draft, "chapter-create", doc.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const itemId = withProposal.proposals[proposalId].items[0].id;

    const result = applyProposalItems(withProposal, proposalId, [itemId], withProposal.version);
    const createdChapter = Object.values(result.document.nodes).find(
      (node) => node.type === "chapter" && node.title === "Chapter 3",
    );

    expect(createdChapter?.pipelineChapter).toBe(3);
    expectValidDocument(result.document);
  });

  it("marks the parent volume complete after applying a complete volume-expand proposal", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, volumePatch("Vol 1"));
    const volume = Object.values(withVolume.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
    if (!volume) throw new Error("Expected volume");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "ch1",
        kind: "create",
        patch: { ...chapterPatch("Chapter 1"), parentId: volume.id },
        reason: "expand",
        destructive: false,
        dependsOn: [],
      }],
      volumeComplete: true,
    };
    const withProposal = addProposal(withVolume, draft, "volume-expand", withVolume.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const itemId = withProposal.proposals[proposalId].items[0].id;

    const result = applyProposalItems(withProposal, proposalId, [itemId], withProposal.version);

    expect(result.document.nodes[volume.id].expansion).toBe("complete");
    expectValidDocument(result.document);
  });

  it("marks the parent volume expanding after applying an incomplete volume-expand proposal", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withVolume = createNode(doc, doc.rootId, volumePatch("Vol 1"));
    const volume = Object.values(withVolume.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
    if (!volume) throw new Error("Expected volume");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "ch1",
        kind: "create",
        patch: { ...chapterPatch("Chapter 1"), parentId: volume.id },
        reason: "expand",
        destructive: false,
        dependsOn: [],
      }],
      volumeComplete: false,
    };
    const withProposal = addProposal(withVolume, draft, "volume-expand", withVolume.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const itemId = withProposal.proposals[proposalId].items[0].id;

    const result = applyProposalItems(withProposal, proposalId, [itemId], withProposal.version);

    expect(result.document.nodes[volume.id].expansion).toBe("expanding");
    expectValidDocument(result.document);
  });

  it("does not change volume expansion when applying non-volume-expand proposals", () => {
    for (const mode of ["chapter-create", "restructure"] as const) {
      const doc = createEmptyOutlineDocument("book-1", `Test Book ${mode}`);
      const withVolume = createNode(doc, doc.rootId, {
        ...volumePatch("Vol 1"),
        expansion: "complete" as const,
      });
      const volume = Object.values(withVolume.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
      if (!volume) throw new Error("Expected volume");
      const draft: DraftProposal = {
        items: [{
          agentItemId: "ch1",
          kind: "create",
          patch: { ...chapterPatch("Chapter 1"), parentId: volume.id },
          reason: "not volume-expand",
          destructive: false,
          dependsOn: [],
        }],
        volumeComplete: false,
      };
      const withProposal = addProposal(withVolume, draft, mode, withVolume.version);
      const proposalId = Object.keys(withProposal.proposals)[0];
      const itemId = withProposal.proposals[proposalId].items[0].id;

      const result = applyProposalItems(withProposal, proposalId, [itemId], withProposal.version);

      expect(result.document.nodes[volume.id].expansion).toBe("complete");
      expectValidDocument(result.document);
    }
  });

  it("skips volume expansion when a volume-expand proposal creates chapters under multiple volumes", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withFirst = createNode(doc, doc.rootId, {
      ...volumePatch("Vol 1"),
      expansion: "expanding" as const,
    });
    const firstVolume = Object.values(withFirst.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
    if (!firstVolume) throw new Error("Expected first volume");
    const withSecond = createNode(withFirst, withFirst.rootId, {
      ...volumePatch("Vol 2"),
      expansion: "complete" as const,
    });
    const secondVolume = Object.values(withSecond.nodes).find((node) => node.type === "volume" && node.title === "Vol 2");
    if (!secondVolume) throw new Error("Expected second volume");
    const draft: DraftProposal = {
      items: [
        {
          agentItemId: "ch1",
          kind: "create",
          patch: { ...chapterPatch("Chapter 1"), parentId: firstVolume.id },
          reason: "expand first",
          destructive: false,
          dependsOn: [],
        },
        {
          agentItemId: "ch2",
          kind: "create",
          patch: { ...chapterPatch("Chapter 2"), parentId: secondVolume.id },
          reason: "expand second",
          destructive: false,
          dependsOn: [],
        },
      ],
      volumeComplete: true,
    };
    const withProposal = addProposal(withSecond, draft, "volume-expand", withSecond.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const itemIds = withProposal.proposals[proposalId].items.map((item) => item.id);

    const result = applyProposalItems(withProposal, proposalId, itemIds, withProposal.version);

    expect(result.document.nodes[firstVolume.id].expansion).toBe("expanding");
    expect(result.document.nodes[secondVolume.id].expansion).toBe("complete");
    expectValidDocument(result.document);
  });

  it("skips unchecked items", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: volumePatch("Vol 1"), reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", patch: volumePatch("Vol 2"), reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const withProposal = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const items = withProposal.proposals[proposalId].items;

    const result = applyProposalItems(withProposal, proposalId, [items[0].id], withProposal.version);

    expect(result.document.proposals[proposalId].items[0].status).toBe("applied");
    expect(result.document.proposals[proposalId].items[1].status).toBe("skipped");
  });

  it("rejects with wrong expectedVersion", () => {
    const doc = docWithCreateProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    expect(() => applyProposalItems(doc, proposalId, [itemId], doc.version - 1)).toThrow("Version mismatch");
  });

  it("creates TransactionJournal on successful apply", () => {
    const doc = docWithCreateProposal();
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const result = applyProposalItems(doc, proposalId, [itemId], doc.version);

    const journals = Object.values(result.document.transactionJournals);
    expect(journals).toHaveLength(1);
    expect(journals[0].proposalId).toBe(proposalId);
    expect(journals[0].itemRecords).toHaveLength(1);
    expect(journals[0].itemRecords[0].kind).toBe("create");
    expect(journals[0].itemRecords[0].createdNodeId).toBeTruthy();
  });

  it("auto-skips items whose dependsOn was skipped", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: volumePatch("V1"), reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", patch: chapterPatch("Ch1"), reason: "r", destructive: false, dependsOn: ["a1"] },
      ],
    };
    const withProposal = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const items = withProposal.proposals[proposalId].items;

    const result = applyProposalItems(withProposal, proposalId, [items[1].id], withProposal.version);

    expect(result.results.find((item) => item.itemId === items[1].id)?.status).toBe("skipped");
    expect(result.results.find((item) => item.itemId === items[1].id)?.reason).toContain("depend");
  });

  it("detects dependency cycles and rejects entire apply", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const withProposal = {
      ...doc,
      proposals: {
        p1: {
          id: "p1",
          status: "pending" as const,
          mode: "restructure" as const,
          baseDocumentVersion: 0,
          items: [
            { id: "i1", kind: "update" as const, patch: {}, reason: "r", destructive: false, canApply: true, status: "pending" as const, dependsOn: ["i2"], diffPreview: { summary: "s", affectedNodeIds: [] } },
            { id: "i2", kind: "update" as const, patch: {}, reason: "r", destructive: false, canApply: true, status: "pending" as const, dependsOn: ["i1"], diffPreview: { summary: "s", affectedNodeIds: [] } },
          ],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: new Date().toISOString(),
        },
      },
    } satisfies OutlineDocument;

    expect(() => applyProposalItems(withProposal, "p1", ["i1", "i2"], withProposal.version)).toThrow("cycle");
  });

  it("bumps document version exactly once for multi-item apply", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", kind: "create", patch: volumePatch("V1"), reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", patch: volumePatch("V2"), reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a3", kind: "create", patch: volumePatch("V3"), reason: "r", destructive: false, dependsOn: [] },
      ],
    };
    const withProposal = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const allItemIds = withProposal.proposals[proposalId].items.map((item) => item.id);

    const result = applyProposalItems(withProposal, proposalId, allItemIds, withProposal.version);

    expect(result.document.version).toBe(withProposal.version + 1);
  });

  it("resolves tempRef create parent correctly, not root fallback", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [
        { agentItemId: "a1", tempId: "temp:vol1", kind: "create", patch: { ...volumePatch("V1"), parentId: doc.rootId }, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", kind: "create", patch: { ...chapterPatch("Ch1", 1), parentId: "temp:vol1" }, reason: "r", destructive: false, dependsOn: ["a1"] },
      ],
    };
    const withProposal = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(withProposal.proposals)[0];
    const allItemIds = withProposal.proposals[proposalId].items.map((item) => item.id);

    const result = applyProposalItems(withProposal, proposalId, allItemIds, withProposal.version);

    expect(result.results.every((item) => item.status === "applied")).toBe(true);
    const journal = Object.values(result.document.transactionJournals)[0];
    const volNodeId = journal.itemRecords[0].createdNodeId;
    const chNodeId = journal.itemRecords[1].createdNodeId;
    if (!volNodeId || !chNodeId) {
      throw new Error("Expected created volume and chapter IDs in journal");
    }
    expect(result.document.nodes[volNodeId].children).toContain(chNodeId);
    expect(result.document.nodes[result.document.rootId].children).not.toContain(chNodeId);
  });

  it("bumps version exactly once even when cascade triggers", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, {
      type: "volume",
      version: 0,
      title: "Vol",
      synopsis: { synopsisTemplate: "volume-default", summary: "", beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: "human_draft" },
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

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "update", targetNodeId: volId, patch: { synopsis: { summary: "changed" } }, reason: "r", destructive: false, dependsOn: [] }],
    };
    doc = addProposal(doc, draft, "restructure", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const result = applyProposalItems(doc, proposalId, [itemId], doc.version);

    expect(result.document.version).toBe(doc.version + 1);
    expect(result.document.nodes[ch1Id].synopsis.reviewState).toBe("stale");
  });

  it("conflicts on ai_draft+human delete without destructive", () => {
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
    doc = addProposal(doc, draft, "restructure", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const result = applyProposalItems(doc, proposalId, [itemId], doc.version);
    expect(result.results[0].status).toBe("conflict");
  });
});

describe("revertProposal", () => {
  function makeVolumeInput(title: string, expansion?: "expanding" | "complete") {
    return {
      type: "volume" as const,
      version: 0,
      title,
      synopsis: {
        synopsisTemplate: "volume-default",
        summary: "",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "human_draft" as const,
      },
      contentStatus: "planned" as const,
      provenance: { source: "human" as const },
      children: [],
      wordCount: 0,
      ...(expansion !== undefined ? { expansion } : {}),
    };
  }

  it("reverts volume expansion to absent after reverting a volume-expand apply", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeVolumeInput("Vol 1"));
    const volume = Object.values(doc.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
    if (!volume) throw new Error("Expected volume");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "ch1",
        kind: "create",
        patch: { type: "chapter", title: "Chapter 1", parentId: volume.id },
        reason: "expand",
        destructive: false,
        dependsOn: [],
      }],
      volumeComplete: true,
    };
    doc = addProposal(doc, draft, "volume-expand", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;
    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);
    expect(applied.document.nodes[volume.id].expansion).toBe("complete");

    const reverted = revertProposal(applied.document, proposalId, applied.document.version);

    expect("expansion" in reverted.nodes[volume.id]).toBe(false);
    expectValidDocument(reverted);
  });

  it("reverts volume expansion to the previous value after reverting a volume-expand apply", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, makeVolumeInput("Vol 1", "complete"));
    const volume = Object.values(doc.nodes).find((node) => node.type === "volume" && node.title === "Vol 1");
    if (!volume) throw new Error("Expected volume");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "ch1",
        kind: "create",
        patch: { type: "chapter", title: "Chapter 1", parentId: volume.id },
        reason: "expand",
        destructive: false,
        dependsOn: [],
      }],
      volumeComplete: false,
    };
    doc = addProposal(doc, draft, "volume-expand", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;
    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);
    expect(applied.document.nodes[volume.id].expansion).toBe("expanding");

    const reverted = revertProposal(applied.document, proposalId, applied.document.version);

    expect(reverted.nodes[volume.id].expansion).toBe("complete");
    expectValidDocument(reverted);
  });

  it("restores document outline content after create apply", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          type: "volume",
          title: "Vol 1",
          synopsis: { synopsisTemplate: "volume-default", summary: "", beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: "ai_draft" },
          contentStatus: "planned",
          provenance: { source: "outliner" },
          children: [],
          wordCount: 0,
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };
    doc = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;
    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);
    const nodeCountAfterApply = Object.keys(applied.document.nodes).length;

    const reverted = revertProposal(applied.document, proposalId, applied.document.version);

    expect(Object.keys(reverted.nodes).length).toBe(nodeCountAfterApply - 1);
    expect(reverted.proposals[proposalId].resolution).toBe("reverted");
    expect(Object.keys(reverted.transactionJournals)).toHaveLength(0);
    expectValidDocument(reverted);
  });

  it("refuses revert when version has advanced", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "create", patch: { type: "volume", title: "V", synopsis: { synopsisTemplate: "volume-default", summary: "", beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: "ai_draft" }, contentStatus: "planned", provenance: { source: "outliner" }, children: [], wordCount: 0 }, reason: "r", destructive: false, dependsOn: [] }],
    };
    doc = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;
    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);

    const mutated = { ...applied.document, version: applied.document.version + 1 };

    expect(() => revertProposal(mutated, proposalId, mutated.version)).toThrow("后续改动");
  });

  it("reverts cascade side effects", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, {
      type: "volume",
      version: 0,
      title: "Vol",
      synopsis: { synopsisTemplate: "volume-default", summary: "", beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: "human_draft" },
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

    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "update", targetNodeId: volId, patch: { synopsis: { summary: "updated" } }, reason: "r", destructive: false, dependsOn: [] }],
    };
    doc = addProposal(doc, draft, "restructure", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);
    expect(applied.document.nodes[ch1Id].synopsis.reviewState).toBe("stale");

    const reverted = revertProposal(applied.document, proposalId, applied.document.version);
    expect(reverted.nodes[ch1Id].synopsis.reviewState).toBe("ai_draft");
    expect(Object.keys(reverted.proposalImpacts)).toHaveLength(0);
  });
});

describe("pruneResolvedProposals", () => {
  it("prunes rejected proposals immediately", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{ agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] }],
    };
    doc = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    doc = resolveProposal(doc, proposalId, "rejected", doc.version);

    const pruned = pruneResolvedProposals(doc);

    expect(pruned.proposals[proposalId]).toBeUndefined();
  });

  it("does NOT prune proposals with active transaction journals", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          type: "volume",
          title: "V",
          synopsis: { synopsisTemplate: "volume-default", summary: "", beats: [], constraints: { mustInclude: [], mustAvoid: [] }, reviewState: "ai_draft" },
          contentStatus: "planned",
          provenance: { source: "outliner" },
          children: [],
          wordCount: 0,
        },
        reason: "r",
        destructive: false,
        dependsOn: [],
      }],
    };
    doc = addProposal(doc, draft, "cold-start", doc.version);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;
    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);

    const pruned = pruneResolvedProposals(applied.document);

    expect(pruned.proposals[proposalId]).toBeDefined();
  });

  it("does NOT prune proposals with unreviewed impacts", () => {
    const now = new Date().toISOString();
    const doc = {
      ...createEmptyOutlineDocument("book-1", "Test Book"),
      proposals: {
        p1: {
          id: "p1",
          status: "resolved" as const,
          resolution: "accepted" as const,
          mode: "cold-start" as const,
          baseDocumentVersion: 0,
          items: [],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
          resolvedAt: now,
        },
      },
      proposalImpacts: {
        imp1: {
          id: "imp1",
          sourceProposalId: "p1",
          sourceNodeId: "s1",
          affectedNodeId: "a1",
          severity: "needs-review" as const,
          reason: "test",
          createdAt: now,
        },
      },
    } satisfies OutlineDocument;

    const pruned = pruneResolvedProposals(doc);
    expect(pruned.proposals.p1).toBeDefined();
  });

  it("acknowledges an impact and then prunes accepted proposal", () => {
    const now = new Date().toISOString();
    let doc = {
      ...createEmptyOutlineDocument("book-1", "Test Book"),
      proposals: {
        p1: {
          id: "p1",
          status: "resolved" as const,
          resolution: "accepted" as const,
          mode: "cold-start" as const,
          baseDocumentVersion: 0,
          items: [],
          usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
          createdAt: now,
          resolvedAt: now,
        },
      },
      proposalImpacts: {
        imp1: {
          id: "imp1",
          sourceProposalId: "p1",
          sourceNodeId: "s1",
          affectedNodeId: "a1",
          severity: "needs-review" as const,
          reason: "test",
          createdAt: now,
        },
      },
    } satisfies OutlineDocument;

    doc = acknowledgeImpact(doc, "imp1", doc.version);
    const pruned = pruneResolvedProposals(doc);

    expect(pruned.proposals.p1).toBeUndefined();
    expect(pruned.proposalImpacts.imp1).toBeUndefined();
  });

  it("acknowledges multiple impacts with a single version bump", () => {
    const now = new Date().toISOString();
    const doc = {
      ...createEmptyOutlineDocument("book-1", "Test Book"),
      proposalImpacts: {
        imp1: {
          id: "imp1",
          sourceProposalId: "p1",
          sourceNodeId: "s1",
          affectedNodeId: "a1",
          severity: "needs-review" as const,
          reason: "test 1",
          createdAt: now,
        },
        imp2: {
          id: "imp2",
          sourceProposalId: "p1",
          sourceNodeId: "s2",
          affectedNodeId: "a2",
          severity: "auto-staled" as const,
          reason: "test 2",
          createdAt: now,
        },
      },
    } satisfies OutlineDocument;

    const updated = acknowledgeImpacts(doc, ["imp1", "imp2"], doc.version);

    expect(updated.version).toBe(doc.version + 1);
    expect(updated.proposalImpacts.imp1.reviewedAt).toBeDefined();
    expect(updated.proposalImpacts.imp2.reviewedAt).toBeDefined();
    expect(updated.proposalImpacts.imp1.reviewedAt).toBe(updated.updatedAt);
    expect(updated.proposalImpacts.imp2.reviewedAt).toBe(updated.updatedAt);
  });
});

describe("E2E proposal lifecycle", () => {
  it("cold-start -> apply -> revert -> re-apply -> certify -> verify Pipeline gate", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");

    const draft: DraftProposal = {
      items: [{
        agentItemId: "a1",
        kind: "create",
        patch: {
          type: "volume",
          title: "Vol 1",
          synopsis: {
            synopsisTemplate: "volume-default",
            summary: "First volume",
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: "ai_draft",
          },
          contentStatus: "planned",
          provenance: { source: "outliner" },
          children: [],
          wordCount: 0,
        },
        reason: "cold start",
        destructive: false,
        dependsOn: [],
      }],
    };
    doc = addProposal(doc, draft, "cold-start", doc.version);
    expectValidDocument(doc);
    const proposalId = Object.keys(doc.proposals)[0];
    const itemId = doc.proposals[proposalId].items[0].id;

    const applied = applyProposalItems(doc, proposalId, [itemId], doc.version);
    expect(applied.results[0].status).toBe("applied");
    const createdNodeId = Object.values(applied.document.transactionJournals)[0].itemRecords[0].createdNodeId;
    if (!createdNodeId) {
      throw new Error("Expected created node id in transaction journal");
    }
    expect(applied.document.nodes[createdNodeId]).toBeDefined();
    expectValidDocument(applied.document);

    const reverted = revertProposal(applied.document, proposalId, applied.document.version);
    expect(reverted.nodes[createdNodeId]).toBeUndefined();
    expect(reverted.proposals[proposalId].resolution).toBe("reverted");
    expectValidDocument(reverted);

    const draft2: DraftProposal = {
      items: [{
        agentItemId: "b1",
        kind: "create",
        patch: {
          type: "volume",
          title: "Vol 1 v2",
          synopsis: {
            synopsisTemplate: "volume-default",
            summary: "Revised",
            beats: [],
            constraints: { mustInclude: [], mustAvoid: [] },
            reviewState: "ai_draft",
          },
          contentStatus: "planned",
          provenance: { source: "outliner" },
          children: [],
          wordCount: 0,
        },
        reason: "retry",
        destructive: false,
        dependsOn: [],
      }],
    };
    let doc2 = addProposal(reverted, draft2, "cold-start", reverted.version);
    expectValidDocument(doc2);
    const p2Id = Object.keys(doc2.proposals).find((id) => id !== proposalId);
    if (!p2Id) {
      throw new Error("Expected second proposal");
    }
    const i2Id = doc2.proposals[p2Id].items[0].id;
    const applied2 = applyProposalItems(doc2, p2Id, [i2Id], doc2.version);
    const newVolId = Object.values(applied2.document.transactionJournals)
      .find((journal) => journal.proposalId === p2Id)?.itemRecords[0].createdNodeId;
    if (!newVolId) {
      throw new Error("Expected second created node id in transaction journal");
    }
    expectValidDocument(applied2.document);

    const certified = certifySynopsis(applied2.document, newVolId, "user");
    expect(certified.nodes[newVolId].synopsis.reviewState).toBe("certified");
    expectValidDocument(certified);
  });
});
