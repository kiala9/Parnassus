import { describe, expect, it } from "vitest";

import {
  EditProposalSchema,
  EditSegmentSchema,
  EditSegmentUndoSchema,
} from "./edit-proposal.js";

const nodeBaseRef = {
  kind: "node" as const,
  contentRef: { chapterNumber: 1, contentVersion: 3 },
  nodeVersion: 7,
  textHash: "hash-base-node",
};

const bibleBaseRef = {
  kind: "bible" as const,
  revision: 4,
};

const anchor = {
  before: "before ",
  oldText: "old",
  after: " after",
};

describe("EditProposal contracts", () => {
  it("accepts only the five BookBible edit sections for bible targets", () => {
    expect(EditProposalSchema.safeParse({
      id: "p1",
      target: { kind: "bible", section: "roles" },
      baseRef: bibleBaseRef,
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    }).success).toBe(true);

    expect(EditProposalSchema.safeParse({
      id: "p1",
      target: { kind: "bible", section: "rawPendingHooks" },
      baseRef: bibleBaseRef,
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    }).success).toBe(false);
  });

  it("parses node baseRef with contentRef, nodeVersion, and optional textHash", () => {
    const parsed = EditProposalSchema.parse({
      id: "p-node",
      target: { kind: "node", nodeId: "n1", chapterNumber: 1 },
      baseRef: nodeBaseRef,
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    });

    expect(parsed.baseRef).toEqual(nodeBaseRef);

    expect(EditProposalSchema.safeParse({
      id: "p-node",
      target: { kind: "node", nodeId: "n1", chapterNumber: 1 },
      baseRef: { ...nodeBaseRef, textHash: undefined },
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    }).success).toBe(true);
  });

  it("defaults segment and proposal status to pending and allows zero-width oldText", () => {
    const segment = EditSegmentSchema.parse({
      id: "s1",
      anchor: { before: "a", oldText: "", after: "b" },
      newText: "inserted",
    });
    expect(segment.status).toBe("pending");

    const proposal = EditProposalSchema.parse({
      id: "p1",
      target: { kind: "bible", section: "pendingHooks" },
      baseRef: bibleBaseRef,
      segments: [{ id: "s1", anchor: { before: "a", oldText: "", after: "b" }, newText: "inserted" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    });
    expect(proposal.status).toBe("pending");
  });

  it("round-trips segment undo audit fields", () => {
    const undo = EditSegmentUndoSchema.parse({
      appliedAt: "2026-06-19T00:01:00.000Z",
      ownerHashBefore: "hash-before",
      ownerHashAfter: "hash-after",
      rangeBefore: { start: 2, end: 5 },
      rangeAfter: { start: 2, end: 9 },
      oldText: "old",
      newText: "new text",
      nodeContentRef: { chapterNumber: 1, contentVersion: 4 },
      bibleRevision: 5,
    });

    expect(undo.rangeBefore).toEqual({ start: 2, end: 5 });
    expect(undo.rangeAfter).toEqual({ start: 2, end: 9 });
    expect(undo.nodeContentRef).toEqual({ chapterNumber: 1, contentVersion: 4 });
    expect(undo.bibleRevision).toBe(5);
  });

  it("round-trips optional proposal internal apply state", () => {
    const proposal = EditProposalSchema.parse({
      id: "p-state",
      status: "partially-applied",
      target: { kind: "node", nodeId: "n1", chapterNumber: 1 },
      baseRef: nodeBaseRef,
      baseOwnerHash: "hash-base",
      lastAppliedHash: "hash-current",
      latestNodeContentRef: { chapterNumber: 1, contentVersion: 8 },
      latestBibleRevision: 9,
      lastAppliedAt: "2026-06-19T00:02:00.000Z",
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    });

    expect(proposal.baseOwnerHash).toBe("hash-base");
    expect(proposal.lastAppliedHash).toBe("hash-current");
    expect(proposal.latestNodeContentRef).toEqual({ chapterNumber: 1, contentVersion: 8 });
    expect(proposal.latestBibleRevision).toBe(9);
    expect(proposal.lastAppliedAt).toBe("2026-06-19T00:02:00.000Z");
  });

  it("rejects mismatched target/baseRef kinds", () => {
    expect(EditProposalSchema.safeParse({
      id: "p-mismatch",
      target: { kind: "node", nodeId: "n1", chapterNumber: 1 },
      baseRef: bibleBaseRef,
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    }).success).toBe(false);

    expect(EditProposalSchema.safeParse({
      id: "p-mismatch",
      target: { kind: "bible", section: "roles" },
      baseRef: nodeBaseRef,
      segments: [{ id: "s1", anchor, newText: "new" }],
      createdAt: "2026-06-19T00:00:00.000Z",
      updatedAt: "2026-06-19T00:00:00.000Z",
    }).success).toBe(false);
  });
});
