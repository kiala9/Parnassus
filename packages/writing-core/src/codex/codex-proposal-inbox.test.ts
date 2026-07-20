import { describe, expect, it } from "vitest";
import type { CodexChangeProposal } from "@muses/writing-contracts";
import {
  planCodexProposalInbox,
  planCodexProposalInboxBatch,
} from "./codex-proposal-inbox.js";

function reconcilerUpdate(
  id: string,
  options: {
    readonly createdAt?: string;
    readonly location?: string;
    readonly note?: string;
    readonly refs?: string[];
    readonly bookId?: string;
    readonly status?: CodexChangeProposal["status"];
    readonly decidedAt?: string;
  } = {},
): CodexChangeProposal {
  const location = options.location ?? "皇城";
  return {
    id,
    bookId: options.bookId ?? "book-1",
    intents: [
      {
        action: "update",
        id: "codex:character:lin",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.currentLocation", value: location }],
        },
        evidence: {
          note: options.note ?? `note-${id}`,
          refs: options.refs ?? [`ref:${id}`],
          field: "data.currentLocation",
          base: "山门",
          proposed: location,
        },
        sourceChapter: 7,
      },
    ],
    status: options.status ?? "pending",
    fieldDeltas: [
      {
        field: "data.currentLocation",
        base: "山门",
        proposed: location,
        evidence: `delta-${id}`,
      },
    ],
    createdAt: options.createdAt ?? "2026-07-19T00:00:00.000Z",
    decidedAt: options.decidedAt,
    generatedBy: { agent: "reconciler" },
  };
}

function architectCreate(id: string, name = `Glossary ${id}`): CodexChangeProposal {
  return {
    id,
    bookId: "book-1",
    intents: [
      {
        action: "create",
        entry: {
          kind: "glossary",
          name,
          data: { fields: { key: "value" } },
        },
        expectedVersion: null,
        evidence: { note: "Architect proposal", refs: ["chapter:1"] },
        sourceChapter: 1,
      },
    ],
    rationale: "Derived from chapter one",
    status: "pending",
    createdAt: "2026-07-19T00:00:00.000Z",
    generatedBy: { agent: "architect" },
  };
}

function malformedReconcilerPending(id: string): CodexChangeProposal {
  return {
    id,
    bookId: "book-1",
    intents: [
      {
        action: "update",
        id: "codex:character:lin",
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [
            { op: "set", field: "data.currentLocation", value: "A" },
            { op: "set", field: "data.age", value: 1 },
          ],
        },
        evidence: {
          note: "bad",
          refs: ["r"],
          field: "data.currentLocation",
          base: "山门",
          proposed: "A",
        },
        sourceChapter: 7,
      },
    ],
    status: "pending",
    fieldDeltas: [
      {
        field: "data.currentLocation",
        base: "山门",
        proposed: "A",
        evidence: "e",
      },
    ],
    createdAt: "2026-07-19T00:00:00.000Z",
    generatedBy: { agent: "reconciler" },
  };
}

describe("planCodexProposalInbox", () => {
  it("inserts the first reconciler pending for a key", () => {
    const incoming = reconcilerUpdate("p1", { location: "皇城" });
    const result = planCodexProposalInbox([], incoming);

    expect(result.outcome.kind).toBe("insert");
    expect(result.outcome.pendingId).toBe("p1");
    expect(result.writes).toEqual([incoming]);
  });

  it("merges same-value evidence into the survivor pending id", () => {
    const existing = reconcilerUpdate("p1", {
      createdAt: "2026-07-19T00:00:00.000Z",
      location: "皇城",
      refs: ["a"],
      note: "one",
    });
    const incoming = reconcilerUpdate("p2", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "皇城",
      refs: ["b"],
      note: "two",
    });

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome).toMatchObject({
      kind: "merge",
      pendingId: "p1",
      supersededIds: [],
    });
    expect(result.writes).toHaveLength(1);
    expect(result.writes[0]).toMatchObject({
      id: "p1",
      status: "pending",
    });
    expect(result.writes[0]!.intents[0]!.evidence.refs).toEqual(["a", "b"]);
    expect(result.writes[0]!.intents[0]!.evidence.note).toBe("one\ntwo");
    expect(result.writes[0]).not.toHaveProperty("decidedAt");
  });

  it("omits decidedAt on merge even when the survivor carried the key", () => {
    const existing = {
      ...reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
        refs: ["a"],
      }),
      decidedAt: "2026-07-19T00:00:00.000Z",
    };
    const incoming = reconcilerUpdate("p2", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "皇城",
      refs: ["b"],
    });

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome.kind).toBe("merge");
    expect(result.writes[0]).not.toHaveProperty("decidedAt");
    expect(JSON.stringify(result.writes[0])).not.toContain('"decidedAt"');
  });

  it("supersedes same-key pending with a different value and keeps distinct ids", () => {
    const existing = reconcilerUpdate("p1", {
      createdAt: "2026-07-19T00:00:00.000Z",
      location: "皇城",
    });
    const incoming = reconcilerUpdate("p2", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "北境",
    });

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome).toMatchObject({
      kind: "supersede",
      pendingId: "p2",
      supersededIds: ["p1"],
    });
    expect(result.writes.map((item) => item.id).sort()).toEqual(["p1", "p2"]);
    expect(result.writes.find((item) => item.id === "p1")).toMatchObject({
      status: "superseded",
      decidedAt: "2026-07-19T01:00:00.000Z",
    });
    expect(result.writes.find((item) => item.id === "p2")).toEqual(incoming);
  });

  it("is a noop when the same id arrives again with identical content", () => {
    const existing = reconcilerUpdate("p1", { location: "皇城" });
    const incoming = structuredClone(existing);

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome).toMatchObject({ kind: "noop", pendingId: "p1" });
    expect(result.writes).toEqual([]);
  });

  it("fails loud when the same id arrives with different content (no silent overwrite)", () => {
    const existing = reconcilerUpdate("p1", {
      createdAt: "2026-07-19T00:00:00.000Z",
      location: "皇城",
    });
    const incoming = reconcilerUpdate("p1", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "北境",
    });

    expect(() => planCodexProposalInbox([existing], incoming)).toThrow(
      /already exists with different content/i,
    );
  });

  it("fails loud when same id collides with a prior resolved proposal carrying different content", () => {
    const existing = reconcilerUpdate("p1", {
      status: "applied",
      decidedAt: "2026-07-19T00:30:00.000Z",
      location: "皇城",
    });
    const incoming = reconcilerUpdate("p1", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "北境",
    });

    expect(() => planCodexProposalInbox([existing], incoming)).toThrow(
      /already exists with different content/i,
    );
  });

  it("inserts a fresh id when only resolved history exists for the key", () => {
    const existing = reconcilerUpdate("p-old", {
      status: "applied",
      decidedAt: "2026-07-19T00:30:00.000Z",
      location: "皇城",
    });
    const incoming = reconcilerUpdate("p-new", {
      createdAt: "2026-07-19T01:00:00.000Z",
      location: "北境",
    });

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome).toMatchObject({ kind: "insert", pendingId: "p-new" });
    expect(result.writes).toEqual([incoming]);
  });

  it("fails loud when any same-book reconciler pending is malformed", () => {
    const malformed = malformedReconcilerPending("p-bad");
    const incoming = reconcilerUpdate("p2", { location: "皇城" });

    expect(() => planCodexProposalInbox([malformed], incoming)).toThrow(
      /reconciler pending .* is malformed/i,
    );
  });

  it("ignores Architect proposals for inbox coalescing", () => {
    const architect = architectCreate("arch-1");
    const incoming = reconcilerUpdate("p1", { location: "皇城" });

    const result = planCodexProposalInbox([architect], incoming);

    expect(result.outcome).toMatchObject({ kind: "insert", pendingId: "p1" });
    expect(result.writes).toEqual([incoming]);
  });

  it("ignores Architect malformed proposals and still inserts reconciler", () => {
    const architectMalformed: CodexChangeProposal = {
      ...architectCreate("arch-bad"),
      intents: [
        {
          action: "update",
          id: "codex:character:lin",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
          patch: {
            kind: "character",
            ops: [
              { op: "set", field: "data.currentLocation", value: "A" },
              { op: "set", field: "data.age", value: 1 },
            ],
          },
          evidence: {
            note: "architect bad",
            refs: ["r"],
            field: "data.currentLocation",
            base: "山门",
            proposed: "A",
          },
          sourceChapter: 1,
        },
      ],
    };
    const incoming = reconcilerUpdate("p1", { location: "皇城" });

    const result = planCodexProposalInbox([architectMalformed], incoming);

    expect(result.outcome).toMatchObject({ kind: "insert", pendingId: "p1" });
    expect(result.writes).toEqual([incoming]);
  });

  it("returns the incoming proposal unchanged for non-reconciler agents", () => {
    const incoming = architectCreate("arch-2");

    const result = planCodexProposalInbox([], incoming);

    expect(result.outcome).toMatchObject({ kind: "insert", pendingId: "arch-2" });
    expect(result.writes).toEqual([incoming]);
  });

  it("does not let architect incoming supersede a reconciler pending on the same key", () => {
    const existing = reconcilerUpdate("p1", { location: "皇城" });
    const incoming: CodexChangeProposal = {
      ...architectCreate("arch-3"),
      intents: existing.intents,
      fieldDeltas: existing.fieldDeltas,
    };

    const result = planCodexProposalInbox([existing], incoming);

    expect(result.outcome).toMatchObject({ kind: "insert", pendingId: "arch-3" });
    expect(result.writes).toEqual([incoming]);
    expect(existing.status).toBe("pending");
  });

  it("uses collision-safe JSON tuple keys so NUL inside segments does not collide", () => {
    const left = reconcilerField("p-left", {
      entryId: "a\u0000b",
      field: "c",
      value: "left",
    });
    const right = reconcilerField("p-right", {
      entryId: "a",
      field: "b\u0000c",
      value: "right",
    });

    // Under NUL joining these would share one key; JSON tuples stay distinct.
    const first = planCodexProposalInbox([], left);
    expect(first.outcome.kind).toBe("insert");
    expect(first.outcome.key).toBe(JSON.stringify(["update", "book-1", "a\u0000b", "c"]));

    const second = planCodexProposalInbox([left], right);
    expect(second.outcome.kind).toBe("insert");
    expect(second.outcome.key).toBe(JSON.stringify(["update", "book-1", "a", "b\u0000c"]));
    expect(second.outcome.key).not.toBe(first.outcome.key);
  });

  it("sorts create aliases/tags by raw code-unit order (Unicode-stable)", () => {
    const first = reconcilerCreate("c1", {
      name: "剑",
      aliases: ["z", "ä", "a", "文"],
      tags: ["Ω", "A", "中"],
    });
    const second = reconcilerCreate("c2", {
      name: "剑",
      aliases: ["文", "a", "ä", "z"],
      tags: ["中", "Ω", "A"],
      createdAt: "2026-07-19T01:00:00.000Z",
    });

    const result = planCodexProposalInbox([first], second);

    expect(result.outcome.kind).toBe("merge");
    expect(result.outcome.pendingId).toBe("c1");
  });
});

describe("planCodexProposalInboxBatch", () => {
  it("does not mutate or alias caller inputs", () => {
    const existing = [reconcilerUpdate("e1", { location: "山门" })];
    const incoming = [
      reconcilerUpdate("n1", { location: "皇城", createdAt: "2026-07-19T01:00:00.000Z" }),
      reconcilerUpdate("n2", {
        location: "皇城·改",
        note: "second",
        createdAt: "2026-07-19T02:00:00.000Z",
      }),
    ];
    const existingSnap = structuredClone(existing);
    const incomingSnap = structuredClone(incoming);

    const batch = planCodexProposalInboxBatch(existing, incoming);
    expect(existing).toEqual(existingSnap);
    expect(incoming).toEqual(incomingSnap);
    // Results are deep clones, not same refs as caller objects.
    expect(batch.results[0]!.pending).not.toBe(incoming[0]);
    if (batch.finalWrites[0] && existing[0]) {
      expect(batch.finalWrites.find((w) => w.id === "e1")).not.toBe(existing[0]);
    }
  });

  it("applies sequential merge then supersede on same key", () => {
    const a = reconcilerUpdate("a", {
      location: "皇城",
      createdAt: "2026-07-19T00:00:00.000Z",
    });
    const b = reconcilerUpdate("b", {
      location: "皇城",
      note: "same-value-merge-evidence",
      refs: ["ref:b"],
      createdAt: "2026-07-19T01:00:00.000Z",
    });
    const c = reconcilerUpdate("c", {
      location: "边关",
      note: "different-value-supersede",
      createdAt: "2026-07-19T02:00:00.000Z",
    });

    const batch = planCodexProposalInboxBatch([], [a, b, c]);
    expect(batch.results.map((r) => r.outcome.kind)).toEqual([
      "insert",
      "merge",
      "supersede",
    ]);
    // merge keeps first pending id; supersede marks it and writes new pending.
    expect(batch.results.map((r) => r.pending.id)).toEqual(["a", "a", "c"]);
    const byId = new Map(batch.finalWrites.map((w) => [w.id, w]));
    expect(byId.get("a")?.status).toBe("superseded");
    expect(byId.get("c")?.status).toBe("pending");
    // same-value merge does not leave a separate durable row for b
    expect(byId.has("b")).toBe(false);
    expect(batch.results[2]!.pending.status).toBe("pending");
  });

  it("mixed bookId fails with zero mutation of inputs", () => {
    const left = reconcilerUpdate("x", { bookId: "book-1" });
    const right = reconcilerUpdate("y", { bookId: "book-2" });
    const snap = structuredClone([left, right]);
    expect(() => planCodexProposalInboxBatch([], [left, right])).toThrow(
      /mixed bookId/i,
    );
    expect([left, right]).toEqual(snap);
  });

  it("failure mid-batch does not leak partial finalWrites (throws, no return)", () => {
    const good = reconcilerUpdate("g1", { location: "A" });
    // non-pending incoming fails single planner
    const bad = { ...reconcilerUpdate("g2"), status: "applied" as const };
    expect(() => planCodexProposalInboxBatch([], [good, bad])).toThrow(
      /status must be pending/i,
    );
  });

  it("P1: same-value merge absorb then different content for donor id throws (no supersede)", () => {
    // existing a holds key with proposed A; first incoming b(A) merges into a
    // (b absorbed); second b(B) must throw, not supersede a via id re-use.
    const a = reconcilerUpdate("a", {
      location: "皇城",
      createdAt: "2026-07-19T00:00:00.000Z",
    });
    const bSame = reconcilerUpdate("b", {
      location: "皇城",
      note: "absorbed-into-a",
      createdAt: "2026-07-19T01:00:00.000Z",
    });
    const bDiff = reconcilerUpdate("b", {
      location: "边关",
      note: "different",
      createdAt: "2026-07-19T02:00:00.000Z",
    });
    expect(() =>
      planCodexProposalInboxBatch([a], [bSame, bDiff]),
    ).toThrow(/already used in this batch with different content/i);
  });

  it("P2: existing duplicate id with different content fails closed", () => {
    const xA = reconcilerUpdate("x", { location: "A" });
    const xB = reconcilerUpdate("x", { location: "B", note: "other" });
    expect(() => planCodexProposalInboxBatch([xA, xB], [])).toThrow(
      /existing duplicate id x with different content/i,
    );
  });

  it("P2: existing duplicate id with identical content is collapsed", () => {
    const x = reconcilerUpdate("x", { location: "皇城" });
    const batch = planCodexProposalInboxBatch([x, structuredClone(x)], []);
    expect(batch.results).toEqual([]);
    expect(batch.finalWrites).toEqual([]);
  });

  it("P2: single incoming bookId must match existing book", () => {
    const existing = reconcilerUpdate("e1", { bookId: "book-1" });
    const foreign = reconcilerUpdate("n1", { bookId: "book-2" });
    expect(() => planCodexProposalInboxBatch([existing], [foreign])).toThrow(
      /mixed bookId/i,
    );
  });
});

function reconcilerField(
  id: string,
  options: {
    readonly entryId: string;
    readonly field: string;
    readonly value: string;
    readonly createdAt?: string;
  },
): CodexChangeProposal {
  return {
    id,
    bookId: "book-1",
    intents: [
      {
        action: "update",
        id: options.entryId,
        kind: "character",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "character",
          ops: [{ op: "set", field: options.field as "data.currentLocation", value: options.value }],
        },
        evidence: {
          note: `note-${id}`,
          refs: [`ref:${id}`],
          field: options.field as "data.currentLocation",
          base: "base",
          proposed: options.value,
        },
        sourceChapter: 7,
      },
    ],
    status: "pending",
    fieldDeltas: [
      {
        field: options.field,
        base: "base",
        proposed: options.value,
        evidence: `delta-${id}`,
      },
    ],
    createdAt: options.createdAt ?? "2026-07-19T00:00:00.000Z",
    generatedBy: { agent: "reconciler" },
  };
}

function reconcilerCreate(
  id: string,
  options: {
    readonly name: string;
    readonly aliases: string[];
    readonly tags: string[];
    readonly createdAt?: string;
  },
): CodexChangeProposal {
  return {
    id,
    bookId: "book-1",
    intents: [
      {
        action: "create",
        entry: {
          kind: "glossary",
          name: options.name,
          aliases: options.aliases,
          tags: options.tags,
          data: { fields: { key: "value" } },
        },
        expectedVersion: null,
        evidence: { note: `note-${id}`, refs: [`ref:${id}`] },
        sourceChapter: 1,
      },
    ],
    status: "pending",
    fieldDeltas: [
      {
        field: "$create",
        base: null,
        proposed: { name: options.name },
        evidence: `delta-${id}`,
      },
    ],
    createdAt: options.createdAt ?? "2026-07-19T00:00:00.000Z",
    generatedBy: { agent: "reconciler" },
  };
}
