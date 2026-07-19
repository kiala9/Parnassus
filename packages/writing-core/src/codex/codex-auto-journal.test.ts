import { describe, expect, it } from "vitest";
import {
  CodexAutoJournalEntrySchema,
  type CodexEntry,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import {
  buildCodexAutoJournal,
  CodexAutoJournalError,
} from "./codex-auto-journal.js";

const TS = "2026-01-01T00:00:00.000Z";
const APPLIED = "2026-07-19T15:00:00.000Z";

function character(
  id: string,
  location: string,
  version: number,
): CodexEntry {
  return {
    id,
    kind: "character",
    name: `角色-${id}`,
    version,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: TS,
    updatedAt: TS,
    data: {
      role: "minor",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
      currentLocation: location,
      currentState: "正常",
    },
  } as CodexEntry;
}

function updateIntent(
  id: string,
  expectedVersion: number,
  location: string,
): CodexMutationIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion,
    baseVersion: expectedVersion,
    patch: {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: location }],
    },
    evidence: { note: "auto", refs: ["locationChanges/0"] },
    sourceChapter: 3,
  };
}

describe("buildCodexAutoJournal", () => {
  it("builds a schema-valid single-entry journal with stable id and versions", () => {
    const before = character("codex:character:g", "g", 1);
    const after = {
      ...before,
      version: 2,
      data: { ...before.data, currentLocation: "g2" },
    } as CodexEntry;
    const intent = updateIntent(before.id, 1, "g2");

    const journal = buildCodexAutoJournal({
      bookId: "book:1",
      txId: "tx:1",
      intents: [intent],
      before: [before],
      after: [after],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler", source: "extracted" },
      proposalId: "prop:1",
    });

    expect(CodexAutoJournalEntrySchema.safeParse(journal).success).toBe(true);
    expect(journal.id).toMatch(/^auto-journal:[0-9a-f]{16}$/);
    expect(journal.changedIds).toEqual([before.id]);
    expect(journal.versions).toEqual({
      before: { [before.id]: 1 },
      after: { [before.id]: 2 },
    });
    expect(journal.proposalId).toBe("prop:1");
    expect(journal.intents[0]?.expectedVersion).toBe(1);

    // deterministic id across calls
    const again = buildCodexAutoJournal({
      bookId: "book:1",
      txId: "tx:1",
      intents: [intent],
      before: [before],
      after: [after],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler", source: "extracted" },
      proposalId: "prop:1",
    });
    expect(again.id).toBe(journal.id);
  });

  it("supports multi-entry: sorted changedIds and ordered arrays", () => {
    const b1 = character("codex:character:z", "z", 2);
    const b2 = character("codex:character:a", "a", 5);
    const a1 = { ...b1, version: 3, data: { ...b1.data, currentLocation: "z2" } } as CodexEntry;
    const a2 = { ...b2, version: 6, data: { ...b2.data, currentLocation: "a2" } } as CodexEntry;

    // intentionally reverse input order
    const journal = buildCodexAutoJournal({
      bookId: "book:1",
      txId: "tx:multi",
      intents: [
        updateIntent(b1.id, 2, "z2"),
        updateIntent(b2.id, 5, "a2"),
      ],
      before: [b1, b2],
      after: [a1, a2],
      appliedAt: APPLIED,
      provenance: { note: "batch auto" },
    });

    expect(journal.changedIds).toEqual([
      "codex:character:a",
      "codex:character:z",
    ]);
    expect(journal.before.map((e) => e.id)).toEqual(journal.changedIds);
    expect(journal.after.map((e) => e.id)).toEqual(journal.changedIds);
    expect(journal.intents.map((i) => i.id)).toEqual(journal.changedIds);
    expect(journal.versions.before).toEqual({
      "codex:character:a": 5,
      "codex:character:z": 2,
    });
    expect(journal.versions.after).toEqual({
      "codex:character:a": 6,
      "codex:character:z": 3,
    });
  });

  it("rejects create/archive intents", () => {
    const before = character("codex:character:g", "g", 1);
    const after = { ...before, version: 2, data: { ...before.data, currentLocation: "g2" } } as CodexEntry;
    expect(() =>
      buildCodexAutoJournal({
        bookId: "b",
        txId: "t",
        intents: [
          {
            action: "archive",
            id: before.id,
            kind: "character",
            expectedVersion: 1,
            baseVersion: 1,
            evidence: { note: "x", refs: ["a"] },
            sourceChapter: 1,
          },
        ],
        before: [before],
        after: [after],
        appliedAt: APPLIED,
        provenance: { agent: "reconciler" },
      }),
    ).toThrow(CodexAutoJournalError);

    expect(() =>
      buildCodexAutoJournal({
        bookId: "b",
        txId: "t",
        intents: [
          {
            action: "create",
            expectedVersion: null,
            entry: {
              kind: "glossary",
              name: "n",
              data: { fields: {} },
            },
            evidence: { note: "x", refs: ["a"] },
            sourceChapter: 1,
          },
        ],
        before: [before],
        after: [after],
        appliedAt: APPLIED,
        provenance: { agent: "reconciler" },
      }),
    ).toThrow(/rejects create/);
  });

  it("rejects cardinality / OCC / version / id-set malformations", () => {
    const before = character("codex:character:g", "g", 1);
    const after = { ...before, version: 2, data: { ...before.data, currentLocation: "g2" } } as CodexEntry;
    const intent = updateIntent(before.id, 1, "g2");
    const base = {
      bookId: "b",
      txId: "t",
      intents: [intent],
      before: [before],
      after: [after],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler" as const },
    };

    // after version not +1
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        after: [{ ...after, version: 1 }],
      }),
    ).toThrow(/version_transition|must be before\.version\+1/);

    // OCC mismatch
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        intents: [updateIntent(before.id, 9, "g2")],
      }),
    ).toThrow(/occ_mismatch|expectedVersion/);

    // extra before entry without matching intent
    const extra = character("codex:character:x", "x", 1);
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        before: [before, extra],
        after: [{ ...after }, { ...extra, version: 2, data: { ...extra.data, currentLocation: "x2" } } as CodexEntry],
      }),
    ).toThrow(/id sets must match/);

    // duplicate before
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        before: [before, before],
      }),
    ).toThrow(/duplicate/);

    // empty intents
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        intents: [],
      }),
    ).toThrow(/at least one update intent/);

    // missing provenance
    expect(() =>
      buildCodexAutoJournal({
        ...base,
        provenance: {},
      }),
    ).toThrow(/provenance requires/);

    expect(() =>
      buildCodexAutoJournal({
        ...base,
        provenance: { agent: "   ", note: "\t\n" },
      }),
    ).toThrow(/provenance requires/);
  });

  it("rejects non-AUTO intents and after snapshots not produced by the intent", () => {
    const before = character("codex:character:g", "g", 1);
    const locationAfter = {
      ...before,
      version: 2,
      data: { ...before.data, currentLocation: "g2" },
    } as CodexEntry;
    const common = {
      bookId: "book:1",
      txId: "tx:policy",
      before: [before],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler" },
    };

    expect(() =>
      buildCodexAutoJournal({
        ...common,
        intents: [{
          ...updateIntent(before.id, 1, "g2"),
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "name", value: "未经审核的名字" }],
          },
        }],
        after: [{ ...before, name: "未经审核的名字", version: 2 } as CodexEntry],
      }),
    ).toThrow(/non_auto_intent|PROPOSE/);

    expect(() =>
      buildCodexAutoJournal({
        ...common,
        intents: [updateIntent(before.id, 1, "g2")],
        after: [{
          ...locationAfter,
          data: { ...locationAfter.data, currentState: "被悄悄篡改" },
        } as CodexEntry],
      }),
    ).toThrow(/does not match the applied AUTO intent/);
  });

  it("uses total ID ordering and collision-safe journal-id encoding", () => {
    const composed = character("codex:character:é", "旧地", 1);
    const decomposed = character("codex:character:e\u0301", "旧地", 1);
    const afterComposed = {
      ...composed,
      version: 2,
      data: { ...composed.data, currentLocation: "新地" },
    } as CodexEntry;
    const afterDecomposed = {
      ...decomposed,
      version: 2,
      data: { ...decomposed.data, currentLocation: "新地" },
    } as CodexEntry;
    const journal = buildCodexAutoJournal({
      bookId: "book:unicode",
      txId: "tx:unicode",
      intents: [
        updateIntent(decomposed.id, 1, "新地"),
        updateIntent(composed.id, 1, "新地"),
      ],
      before: [composed, decomposed],
      after: [afterDecomposed, afterComposed],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler" },
    });
    const expectedOrder = [composed.id, decomposed.id].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    expect(journal.changedIds).toEqual(expectedOrder);

    const single = {
      intents: [updateIntent(composed.id, 1, "新地")],
      before: [composed],
      after: [afterComposed],
      appliedAt: APPLIED,
      provenance: { agent: "reconciler" },
    };
    const first = buildCodexAutoJournal({
      ...single,
      bookId: "a",
      txId: "b\0c",
    });
    const second = buildCodexAutoJournal({
      ...single,
      bookId: "a\0b",
      txId: "c",
    });
    expect(first.id).not.toBe(second.id);
  });

  it("does not alias caller arrays into journal", () => {
    const before = character("codex:character:g", "g", 1);
    const after = { ...before, version: 2, data: { ...before.data, currentLocation: "g2" } } as CodexEntry;
    const intent = updateIntent(before.id, 1, "g2");
    const beforeArr = [before];
    const afterArr = [after];
    const intentArr = [intent];

    const journal = buildCodexAutoJournal({
      bookId: "b",
      txId: "t",
      intents: intentArr,
      before: beforeArr,
      after: afterArr,
      appliedAt: APPLIED,
      provenance: { agent: "reconciler" },
    });

    // mutate caller
    beforeArr[0] = character("codex:character:mut", "m", 9);
    (intent as { expectedVersion: number }).expectedVersion = 99;

    expect(journal.before[0]?.id).toBe("codex:character:g");
    expect(journal.intents[0]?.expectedVersion).toBe(1);
  });
});
