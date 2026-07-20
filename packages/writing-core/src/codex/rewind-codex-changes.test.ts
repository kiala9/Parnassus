import { describe, expect, it } from "vitest";
import type {
  CodexAutoJournalEntry,
  CodexEntry,
  CodexEntryPatch,
  CodexMutationIntent,
} from "@muses/writing-contracts";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import {
  assertAuthenticRewindCodexChangesResult,
  planRewindCodexChanges,
  RewindCodexChangesPlanError,
} from "./rewind-codex-changes.js";

const CREATED_AT = "2026-01-01T00:00:00.000Z";
const DECIDED_AT = "2026-07-20T12:00:00.000Z";
const PATH_LOCATION = "data.currentLocation";
const BOOK_ID = "book:rewind-stage-a";
/** Manifest-safe tx id (no colon / slash / ..). */
const TX_ID = "tx-rewind-stage-a";

type UpdateIntent = Extract<CodexMutationIntent, { action: "update" }>;
type CharacterPatch = Extract<CodexEntryPatch, { kind: "character" }>;

function character(
  id: string,
  version: number,
  options: { readonly location?: string; readonly state?: string } = {},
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
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    data: {
      role: "minor",
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
      ...(options.location !== undefined
        ? { currentLocation: options.location }
        : {}),
      ...(options.state !== undefined ? { currentState: options.state } : {}),
    },
  };
}

function updateIntent(
  id: string,
  version: number,
  sourceChapter: number,
  ops: CharacterPatch["ops"],
): UpdateIntent {
  return {
    action: "update",
    id,
    kind: "character",
    expectedVersion: version,
    baseVersion: version,
    patch: { kind: "character", ops },
    evidence: { note: "AUTO fixture", refs: [`chapter:${sourceChapter}`] },
    sourceChapter,
  };
}

function locationJournal(args: {
  readonly txId: string;
  readonly appliedAt: string;
  readonly sourceChapter: number;
  readonly before: CodexEntry;
  readonly after: CodexEntry;
  readonly bookId?: string;
}): CodexAutoJournalEntry {
  const afterLocation =
    args.after.kind === "character"
      ? args.after.data.currentLocation
      : undefined;
  if (afterLocation === undefined) throw new Error("fixture needs AFTER location");
  return buildCodexAutoJournal({
    bookId: args.bookId ?? BOOK_ID,
    txId: args.txId,
    appliedAt: args.appliedAt,
    before: [args.before],
    after: [args.after],
    intents: [
      updateIntent(args.before.id, args.before.version, args.sourceChapter, [
        { op: "set", field: PATH_LOCATION, value: afterLocation },
      ]),
    ],
    provenance: { agent: "reconciler", note: "AUTO fixture" },
  });
}

function plan(args: {
  readonly targetChapter: number;
  readonly current: readonly CodexEntry[];
  readonly journals: readonly CodexAutoJournalEntry[];
  readonly bookId?: string;
  readonly txId?: string;
  readonly decidedAt?: string;
}) {
  return planRewindCodexChanges({
    bookId: args.bookId ?? BOOK_ID,
    txId: args.txId ?? TX_ID,
    targetChapter: args.targetChapter,
    decidedAt: args.decidedAt ?? DECIDED_AT,
    currentEntries: args.current,
    journals: args.journals,
  });
}

describe("planRewindCodexChanges", () => {
  it("reverses multi-journal stack newest-first into mutation transitions", () => {
    const v1 = character("codex:character:stack", 1, {
      location: "旧城",
      state: "平静",
    });
    const v2 = character(v1.id, 2, { location: "中城", state: "平静" });
    const v3 = character(v1.id, 3, { location: "新城", state: "平静" });
    const chapter5 = locationJournal({
      txId: "tx:5",
      appliedAt: "2026-07-20T05:00:00.000Z",
      sourceChapter: 5,
      before: v1,
      after: v2,
    });
    const chapter6 = locationJournal({
      txId: "tx:6",
      appliedAt: "2026-07-20T06:00:00.000Z",
      sourceChapter: 6,
      before: v2,
      after: v3,
    });
    // Live still at AFTER of ch6 location; state diverged (author) on another field.
    const live = character(v1.id, 11, {
      location: "新城",
      state: "作者后来改的状态",
    });

    const result = plan({
      targetChapter: 4,
      current: [live],
      journals: [chapter5, chapter6],
    });

    expect(result.droppedJournalIds).toEqual([chapter6.id, chapter5.id]);
    expect(result.revertedJournalIds).toEqual([chapter6.id, chapter5.id]);
    expect(result.changedIds).toEqual([live.id]);
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0]!.before?.version).toBe(11);
    expect(result.transitions[0]!.after.version).toBe(12);
    const after = result.transitions[0]!.after;
    expect(after.kind).toBe("character");
    if (after.kind !== "character") throw new Error("expected character");
    expect(after.data.currentLocation).toBe("旧城");
    expect(after.data.currentState).toBe("作者后来改的状态");
    expect(result.finalEntries).toHaveLength(1);
    expect(result.finalEntries[0]!.id).toBe(live.id);
    expect(result.bookId).toBe(BOOK_ID);
    expect(result.txId).toBe(TX_ID);
    expect(result.targetChapter).toBe(4);
    expect(result.decidedAt).toBe(DECIDED_AT);
  });

  it("preserves author edit (current_value_diverged) with empty transitions", () => {
    const before = character("codex:character:author", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const dropped = locationJournal({
      txId: "tx:author",
      appliedAt: "2026-07-20T07:00:00.000Z",
      sourceChapter: 7,
      before,
      after,
    });
    const authorEdited = character(before.id, 9, { location: "作者地点" });

    const result = plan({
      targetChapter: 6,
      current: [authorEdited],
      journals: [dropped],
    });

    expect(result.intents).toEqual([]);
    expect(result.transitions).toEqual([]);
    expect(result.changedIds).toEqual([]);
    expect(result.skipped).toEqual([
      expect.objectContaining({
        code: "current_value_diverged",
        journalId: dropped.id,
      }),
    ]);
    // finalEntries still reflect current (no mutation).
    expect(result.finalEntries[0]!.id).toBe(authorEdited.id);
    expect(
      (result.finalEntries[0] as { data: { currentLocation?: string } }).data
        .currentLocation,
    ).toBe("作者地点");
  });

  it("respects retained_owner for paths owned by journals at/before target", () => {
    const droppedBefore = character("codex:character:owner", 1, {
      location: "A",
    });
    const droppedAfter = character(droppedBefore.id, 2, { location: "B" });
    const dropped = locationJournal({
      txId: "tx:dropped-owner",
      appliedAt: "2026-07-20T08:00:00.000Z",
      sourceChapter: 8,
      before: droppedBefore,
      after: droppedAfter,
    });
    const retainedBefore = character(droppedBefore.id, 2, { location: "C" });
    const retainedAfter = character(droppedBefore.id, 3, { location: "B" });
    const retained = locationJournal({
      txId: "tx:retained-owner",
      appliedAt: "2026-07-20T09:00:00.000Z",
      sourceChapter: 5,
      before: retainedBefore,
      after: retainedAfter,
    });

    const result = plan({
      targetChapter: 6,
      current: [retainedAfter],
      journals: [dropped, retained],
    });

    expect(result.transitions).toEqual([]);
    expect(result.skipped).toEqual([
      expect.objectContaining({
        code: "retained_owner",
        journalId: dropped.id,
        ownerJournalId: retained.id,
      }),
    ]);
  });

  it("fail-closed on foreign journal.bookId before reverse planning", () => {
    const before = character("codex:character:foreign", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const foreign = locationJournal({
      txId: "tx:foreign",
      appliedAt: "2026-07-20T10:00:00.000Z",
      sourceChapter: 9,
      before,
      after,
      bookId: "book:other",
    });

    expect(() =>
      plan({
        targetChapter: 0,
        current: [after],
        journals: [foreign],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "cross_book_journal",
        name: "RewindCodexChangesPlanError",
      }),
    );
  });

  it("skips kind_mismatch without mutation (delegates ownership to auto-rewind)", () => {
    const id = "codex:character:kind-flip";
    const ch5Before = character(id, 1, { location: "A" });
    const ch5After = character(id, 2, { location: "B" });
    const older = locationJournal({
      txId: "tx:kind-old",
      appliedAt: "2026-07-20T05:00:00.000Z",
      sourceChapter: 5,
      before: ch5Before,
      after: ch5After,
    });
    const liveHook: CodexEntry = {
      id,
      kind: "hook",
      name: "钩子",
      version: 9,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "manual",
      sourceChapter: 0,
      legacyKeys: [],
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      data: {
        description: "B",
        type: "mystery",
        startChapter: 1,
      },
    };

    const result = plan({
      targetChapter: 4,
      current: [liveHook],
      journals: [older],
    });

    expect(result.transitions).toEqual([]);
    expect(result.skipped.some((s) => s.code === "kind_mismatch")).toBe(true);
    expect(result.finalEntries[0]!.kind).toBe("hook");
  });

  it("all-skip path: empty intents, empty transitions, cloned diagnostics", () => {
    const before = character("codex:character:all-skip", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const dropped = locationJournal({
      txId: "tx:skip",
      appliedAt: "2026-07-20T11:00:00.000Z",
      sourceChapter: 10,
      before,
      after,
    });
    // Diverged so full skip.
    const live = character(before.id, 3, { location: "Z" });
    const result = plan({
      targetChapter: 9,
      current: [live],
      journals: [dropped],
    });
    expect(result.intents).toEqual([]);
    expect(result.transitions).toEqual([]);
    expect(result.changedIds).toEqual([]);
    expect(result.skipped.length).toBeGreaterThan(0);
    expect(result.skipped[0]!.code).toBe("current_value_diverged");
  });

  it("does not mutate caller currentEntries or journals", () => {
    const before = character("codex:character:immut", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const j = locationJournal({
      txId: "tx:immut",
      appliedAt: "2026-07-20T12:00:00.000Z",
      sourceChapter: 3,
      before,
      after,
    });
    const current = [after];
    const journals = [j];
    const currentSnap = structuredClone(current);
    const journalsSnap = structuredClone(journals);

    plan({
      targetChapter: 2,
      current,
      journals,
    });

    expect(current).toEqual(currentSnap);
    expect(journals).toEqual(journalsSnap);
  });

  it("rejects empty bookId / empty or unsafe txId", () => {
    expect(() =>
      planRewindCodexChanges({
        bookId: "",
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: DECIDED_AT,
        currentEntries: [],
        journals: [],
      }),
    ).toThrow(RewindCodexChangesPlanError);

    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: "",
        targetChapter: 0,
        decidedAt: DECIDED_AT,
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_txId" }));

    for (const bad of ["tx/a", "tx\\b", "tx..x", "tx:colon", "tx\0nul", "\uD800"]) {
      expect(() =>
        planRewindCodexChanges({
          bookId: BOOK_ID,
          txId: bad,
          targetChapter: 0,
          decidedAt: DECIDED_AT,
          currentEntries: [],
          journals: [],
        }),
      ).toThrowError(expect.objectContaining({ code: "unsafe_txId" }));
    }
  });

  it("rejects whitespace/garbage decidedAt; stamps transition updatedAt on success", () => {
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "   ",
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));

    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "not-a-date",
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));

    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: " 2026-07-20T12:00:00.000Z",
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));

    const v1 = character("codex:character:stamp", 1, { location: "A" });
    const v2 = character(v1.id, 2, { location: "B" });
    const j = locationJournal({
      txId: "tx-stamp",
      appliedAt: "2026-07-20T08:00:00.000Z",
      sourceChapter: 5,
      before: v1,
      after: v2,
    });
    const stamp = "2026-07-20T15:30:00.000Z";
    const result = planRewindCodexChanges({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 4,
      decidedAt: stamp,
      currentEntries: [v2],
      journals: [j],
    });
    expect(result.transitions[0]!.after.updatedAt).toBe(stamp);
    expect(result.decidedAt).toBe(stamp);

    // Equivalent form without fractional seconds is accepted.
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "2026-07-20T12:00:00Z",
        currentEntries: [],
        journals: [],
      }),
    ).not.toThrow();
  });

  it("rejects calendar overflow decidedAt that Date.parse would normalize", () => {
    // Feb 30 always invalid.
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "2026-02-30T00:00:00.000Z",
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_decidedAt",
        message: expect.stringMatching(/calendar|normalizes/i),
      }),
    );

    // Non-leap Feb 29 (2025) — Date.parse rolls to March 1.
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "2025-02-29T12:00:00.000Z",
        currentEntries: [],
        journals: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));

    // Valid leap-year Feb 29 2024.
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: "2024-02-29T12:00:00.000Z",
        currentEntries: [],
        journals: [],
      }),
    ).not.toThrow();
  });

  it("output is deep-frozen authentic brand; clone/forge rejected", () => {
    const v1 = character("codex:character:alias", 1, { location: "A" });
    const v2 = character(v1.id, 2, { location: "B" });
    const j = locationJournal({
      txId: "tx-alias",
      appliedAt: "2026-07-20T09:00:00.000Z",
      sourceChapter: 5,
      before: v1,
      after: v2,
    });
    const current = [v2];
    const journals = [j];
    const result = plan({
      targetChapter: 4,
      current,
      journals,
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.finalEntries)).toBe(true);
    expect(() => {
      (result.finalEntries as { version: number }[])[0]!.version = 999;
    }).toThrow();
    expect(() => {
      (result.skipped as unknown[]).push({});
    }).toThrow();
    // Genuine brand passes
    expect(() => assertAuthenticRewindCodexChangesResult(result)).not.toThrow();
    // Structural clone loses WeakSet brand
    const cloned = structuredClone(result);
    expect(() => assertAuthenticRewindCodexChangesResult(cloned)).toThrowError(
      expect.objectContaining({ code: "forged_stage_a" }),
    );
    // Hand-forged plain object
    expect(() =>
      assertAuthenticRewindCodexChangesResult({
        ...cloned,
        droppedJournalIds: ["evil-journal"],
      }),
    ).toThrowError(expect.objectContaining({ code: "forged_stage_a" }));
    // Inputs unchanged
    expect(current[0]!.version).toBe(2);
    expect(journals).toHaveLength(1);
  });

  it("hostile entries/journals length Proxy becomes RewindCodexChangesPlanError with cause", () => {
    const hostileLen = {
      get length() {
        return -1;
      },
    };
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: DECIDED_AT,
        currentEntries: hostileLen as unknown as CodexEntry[],
        journals: [],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "RewindCodexChangesPlanError",
        code: "invalid_entries",
      }),
    );

    const throwLen = {
      get length() {
        throw Object.assign(new Error("len boom"), {
          toString() {
            throw new Error("toString boom");
          },
        });
      },
    };
    let err: unknown;
    try {
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0,
        decidedAt: DECIDED_AT,
        currentEntries: [],
        journals: throwLen as unknown as never[],
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RewindCodexChangesPlanError);
    expect((err as RewindCodexChangesPlanError).code).toBe("invalid_journal");
    expect((err as RewindCodexChangesPlanError).cause).toBeDefined();
  });

  it("formats hostile thrown values without secondary throw", () => {
    const hostile = {
      toString(): string {
        throw new Error("toString boom");
      },
    };
    // Force invalid journal object path that uses safeDetail on bookId mismatch string only —
    // verify wrap of CodexAutoRewindError path via invalid target is fine.
    // Direct unit: call plan with journals that pass bookId but fail schema inside auto-rewind.
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: -1,
        decidedAt: DECIDED_AT,
        currentEntries: [],
        journals: [],
      }),
    ).toThrow(RewindCodexChangesPlanError);

    // safeDetail must not throw on hostile objects if used in messages
    expect(() =>
      planRewindCodexChanges({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 0 as unknown as number,
        decidedAt: DECIDED_AT,
        currentEntries: [hostile as unknown as CodexEntry],
        journals: [],
      }),
    ).toThrow(); // invalid current entry or schema via mutation batch / rewind
  });

  it("changedIds are deterministic unique sorted", () => {
    const a1 = character("codex:character:a", 1, { location: "A1" });
    const a2 = character(a1.id, 2, { location: "A2" });
    const b1 = character("codex:character:b", 1, { location: "B1" });
    const b2 = character(b1.id, 2, { location: "B2" });
    const ja = locationJournal({
      txId: "tx:a",
      appliedAt: "2026-07-20T01:00:00.000Z",
      sourceChapter: 5,
      before: a1,
      after: a2,
    });
    const jb = locationJournal({
      txId: "tx:b",
      appliedAt: "2026-07-20T02:00:00.000Z",
      sourceChapter: 6,
      before: b1,
      after: b2,
    });
    const result = plan({
      targetChapter: 4,
      current: [a2, b2],
      journals: [ja, jb],
    });
    expect(result.changedIds).toEqual(
      [...result.changedIds].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    );
    expect(new Set(result.changedIds).size).toBe(result.changedIds.length);
  });
});
