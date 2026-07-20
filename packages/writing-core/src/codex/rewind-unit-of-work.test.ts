import { describe, expect, it } from "vitest";
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexEntryPatch,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import { planRewindCodexChanges } from "./rewind-codex-changes.js";
import {
  planRewindUnitOfWork,
  RewindUnitOfWorkPlanError,
} from "./rewind-unit-of-work.js";
import {
  chapterDirRelative,
  codexAutoJournalRelativePath,
  codexEntryRelativePath,
  codexHistoryRelativePath,
  codexProposalRelativePath,
} from "./book-transaction-file-plan.js";

const CREATED_AT = "2026-01-01T00:00:00.000Z";
const DECIDED_AT = "2026-07-20T12:00:00.000Z";
const BOOK_ID = "book-rewind-uow";
const TX_ID = "tx-rewind-uow";
const PATH_LOCATION = "data.currentLocation";

type UpdateIntent = Extract<CodexMutationIntent, { action: "update" }>;
type CharacterPatch = Extract<CodexEntryPatch, { kind: "character" }>;

function character(
  id: string,
  version: number,
  location: string,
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
      currentLocation: location,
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
    evidence: { note: "AUTO", refs: [`chapter:${sourceChapter}`] },
    sourceChapter,
  };
}

function locationJournal(args: {
  readonly txId: string;
  readonly sourceChapter: number;
  readonly before: CodexEntry;
  readonly after: CodexEntry;
}) {
  const afterLoc =
    args.after.kind === "character"
      ? args.after.data.currentLocation
      : undefined;
  if (afterLoc === undefined) throw new Error("need location");
  return buildCodexAutoJournal({
    bookId: BOOK_ID,
    txId: args.txId,
    appliedAt: `2026-07-20T0${args.sourceChapter}:00:00.000Z`,
    before: [args.before],
    after: [args.after],
    intents: [
      updateIntent(args.before.id, args.before.version, args.sourceChapter, [
        { op: "set", field: PATH_LOCATION, value: afterLoc },
      ]),
    ],
    provenance: { agent: "reconciler", note: "fixture" },
  });
}

function proposal(
  id: string,
  sourceChapter: number,
  bookId = BOOK_ID,
): CodexChangeProposal {
  return CodexChangeProposalSchema.parse({
    id,
    bookId,
    status: "pending",
    createdAt: CREATED_AT,
    intents: [
      {
        action: "create",
        expectedVersion: null,
        entry: {
          kind: "glossary",
          name: `g-${id}`,
          data: { fields: {} },
        },
        evidence: { note: "p" },
        sourceChapter,
      },
    ],
  });
}

function stageAFor(args: {
  readonly targetChapter: number;
  readonly current: readonly CodexEntry[];
  readonly journals: ReturnType<typeof locationJournal>[];
}) {
  return planRewindCodexChanges({
    bookId: BOOK_ID,
    txId: TX_ID,
    targetChapter: args.targetChapter,
    decidedAt: DECIDED_AT,
    currentEntries: args.current,
    journals: args.journals,
  });
}

describe("planRewindUnitOfWork", () => {
  it("happy path: entry files + proposal supersede + journal/chapter tombstones", () => {
    const v1 = character("codex:character:h", 1, "A");
    const v2 = character(v1.id, 2, "B");
    const journal = locationJournal({
      txId: "tx:j5",
      sourceChapter: 5,
      before: v1,
      after: v2,
    });
    const live = character(v1.id, 2, "B");
    const stageA = stageAFor({
      targetChapter: 4,
      current: [live],
      journals: [journal],
    });
    const prop = proposal("prop:after", 6);

    const result = planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 4,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [prop],
      droppedChapters: [5, 6],
    });

    expect(result.kind).toBe("transaction");
    if (result.kind !== "transaction") throw new Error("expected transaction");
    expect(result.prepareInput.id).toBe(TX_ID);
    expect(result.prepareInput.bookId).toBe(BOOK_ID);
    expect(result.prepareInput.createdAt).toBe(DECIDED_AT);
    expect(result.prepareInput.intents).toEqual(result.intents);
    expect(result.changedIds).toEqual([live.id]);
    expect(result.transitions.length).toBe(1);
    expect(result.proposalWrites).toHaveLength(1);
    expect(result.proposalWrites[0]).toMatchObject({
      id: "prop:after",
      status: "superseded",
      decidedAt: DECIDED_AT,
    });

    const paths = result.files.map((f) => f.path);
    expect(paths).toContain(codexHistoryRelativePath(v1.id, 2));
    expect(paths).toContain(codexEntryRelativePath(live.id));
    expect(paths).toContain(codexProposalRelativePath("prop:after"));
    expect(paths).toContain(codexAutoJournalRelativePath(journal.id));
    expect(paths).toContain(chapterDirRelative(5));
    expect(paths).toContain(".swarm/chapters/5");
    expect(paths).toContain(chapterDirRelative(6));
    expect(paths).toContain(".swarm/chapters/6");
  });

  it("author skip: no entry writes but still tombstones journals and chapters", () => {
    const before = character("codex:character:auth", 1, "A");
    const after = character(before.id, 2, "B");
    const journal = locationJournal({
      txId: "tx:auth",
      sourceChapter: 8,
      before,
      after,
    });
    const author = character(before.id, 9, "作者");
    const stageA = stageAFor({
      targetChapter: 7,
      current: [author],
      journals: [journal],
    });
    expect(stageA.transitions).toEqual([]);

    const result = planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 7,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [],
      droppedChapters: [8],
    });

    expect(result.kind).toBe("transaction");
    expect(result.transitions).toEqual([]);
    expect(result.changedIds).toEqual([]);
    const paths = result.files.map((f) => f.path);
    expect(paths).not.toContain(codexEntryRelativePath(author.id));
    expect(paths).toContain(codexAutoJournalRelativePath(journal.id));
    expect(paths).toContain(chapterDirRelative(8));
    expect(paths).toContain(".swarm/chapters/8");
    expect(result.skipped.some((s) => s.code === "current_value_diverged")).toBe(
      true,
    );
  });

  it("fail-closed on foreign proposal.bookId", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [proposal("p-foreign", 9, "book:other")],
        droppedChapters: [2],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "foreign_proposal",
        name: "RewindUnitOfWorkPlanError",
      }),
    );
  });

  it("fail-closed on Stage A identity mismatch (bookId/txId/time/chapter)", () => {
    const stageA = stageAFor({
      targetChapter: 3,
      current: [],
      journals: [],
    });
    expect(() =>
      planRewindUnitOfWork({
        bookId: "book:other",
        txId: TX_ID,
        targetChapter: 3,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: [4],
      }),
    ).toThrowError(expect.objectContaining({ code: "stage_a_identity_mismatch" }));

    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: "tx:other",
        targetChapter: 3,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: [4],
      }),
    ).toThrowError(expect.objectContaining({ code: "stage_a_identity_mismatch" }));

    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 3,
        decidedAt: "2026-01-01T00:00:00.000Z",
        stageA,
        currentProposals: [],
        droppedChapters: [4],
      }),
    ).toThrowError(expect.objectContaining({ code: "stage_a_identity_mismatch" }));

    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: [4],
      }),
    ).toThrowError(expect.objectContaining({ code: "stage_a_identity_mismatch" }));
  });

  it("fail-closed when dropped chapter <= target or duplicate", () => {
    const stageA = stageAFor({
      targetChapter: 5,
      current: [],
      journals: [],
    });
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 5,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: [5],
      }),
    ).toThrowError(
      expect.objectContaining({ code: "dropped_chapter_not_above_target" }),
    );
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 5,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: [6, 6],
      }),
    ).toThrowError(
      expect.objectContaining({ code: "duplicate_dropped_chapter" }),
    );
  });

  it("includes both padded and legacy chapter tombstone paths", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    const result = planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [],
      droppedChapters: [3],
    });
    expect(result.kind).toBe("transaction");
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain(".swarm/chapters/0003");
    expect(paths).toContain(".swarm/chapters/3");
  });

  it("deterministic retry: same inputs yield identical prepareInput/files", () => {
    const v1 = character("codex:character:det", 1, "X");
    const v2 = character(v1.id, 2, "Y");
    const journal = locationJournal({
      txId: "tx:det",
      sourceChapter: 4,
      before: v1,
      after: v2,
    });
    const stageA = stageAFor({
      targetChapter: 3,
      current: [v2],
      journals: [journal],
    });
    const args = {
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 3,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [proposal("prop:det", 5)],
      droppedChapters: [4, 5],
    } as const;

    const a = planRewindUnitOfWork(args);
    const b = planRewindUnitOfWork(args);
    expect(a.prepareInput).toEqual(b.prepareInput);
    expect(a.files).toEqual(b.files);
    expect(a.changedIds).toEqual(b.changedIds);
    expect(a.proposalWrites).toEqual(b.proposalWrites);
  });

  it("does not mutate caller stageA / proposals / droppedChapters", () => {
    const stageA = stageAFor({
      targetChapter: 2,
      current: [],
      journals: [],
    });
    const proposals = [proposal("prop:im", 9)];
    const dropped = [3, 4];
    const propSnap = structuredClone(proposals);
    const dropSnap = structuredClone(dropped);

    planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 2,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: proposals,
      droppedChapters: dropped,
    });

    expect(Object.isFrozen(stageA)).toBe(true);
    expect(proposals).toEqual(propSnap);
    expect(dropped).toEqual(dropSnap);
  });

  it("rejects structuralClone / forged Stage A before planning files", () => {
    const stageA = stageAFor({
      targetChapter: 2,
      current: [],
      journals: [],
    });
    const cloned = structuredClone(stageA);
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        stageA: cloned,
        currentProposals: [],
        droppedChapters: [3],
      }),
    ).toThrowError(expect.objectContaining({ code: "forged_stage_a" }));

    // Malicious plain object with empty transitions but arbitrary journal ids
    // for tombstones would be dangerous if accepted.
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        stageA: {
          ...cloned,
          droppedJournalIds: ["hostile-journal-id"],
          transitions: [],
          intents: [],
          changedIds: [],
        },
        currentProposals: [],
        droppedChapters: [3],
      }),
    ).toThrowError(expect.objectContaining({ code: "forged_stage_a" }));
  });

  it("returns kind:noop (not throw) when authentic StageA has no files (rewind-to-current)", () => {
    const stageA = stageAFor({
      targetChapter: 2,
      current: [],
      journals: [],
    });
    expect(stageA.transitions).toEqual([]);
    expect(stageA.droppedJournalIds).toEqual([]);
    const result = planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 2,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [],
      droppedChapters: [],
    });
    expect(result.kind).toBe("noop");
    expect(result.prepareInput).toBeNull();
    expect(result.files).toEqual([]);
    expect(result.changedIds).toEqual([]);
    expect(result.transitions).toEqual([]);
    expect(result.proposalWrites).toEqual([]);
  });

  it("proposal bookId getter TOCTOU: first own-book snapshot wins over later foreign", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    // Plain object with bookId accessor (structuredClone-compatible; not a Proxy).
    const base = proposal("prop:toctou", 9, BOOK_ID);
    let bookIdReads = 0;
    const flipping: CodexChangeProposal = {
      ...base,
    };
    Object.defineProperty(flipping, "bookId", {
      enumerable: true,
      configurable: true,
      get(): string {
        bookIdReads += 1;
        // First read = own book; any later re-read would flip to foreign.
        return bookIdReads === 1 ? BOOK_ID : "book:foreign-after";
      },
    });

    // Must succeed using first-read bookId; planner only eats detached snapshot.
    const result = planRewindUnitOfWork({
      bookId: BOOK_ID,
      txId: TX_ID,
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      stageA,
      currentProposals: [flipping],
      droppedChapters: [2],
    });
    expect(result.kind).toBe("transaction");
    expect(result.proposalWrites).toHaveLength(1);
    expect(result.proposalWrites[0]?.bookId).toBe(BOOK_ID);
    expect(bookIdReads).toBeGreaterThanOrEqual(1);
  });

  it("wrap is fail-safe for hostile field access and preserves cause identity", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    // Hostility must hit wrap() without intermediate String() re-throw.
    // droppedChapters[0] getter throws; normalize is try/wrapped.
    const hostileCause = {
      toString(): string {
        throw new Error("toString boom");
      },
    };
    const droppedHostile = {
      length: 1,
      get 0(): number {
        throw hostileCause;
      },
    };

    let err: unknown;
    try {
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: droppedHostile as unknown as number[],
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RewindUnitOfWorkPlanError);
    const wrapped = err as RewindUnitOfWorkPlanError;
    expect(typeof wrapped.message).toBe("string");
    expect(wrapped.message.length).toBeGreaterThan(0);
    // cause must be the original thrown object (strict identity).
    expect(wrapped.cause).toBe(hostileCause);
  });

  it("rejects hostile currentProposals.length (Proxy -1) with plan error", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    const hostile = {
      get length() {
        return -1;
      },
    };
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: hostile as unknown as CodexChangeProposal[],
        droppedChapters: [2],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "RewindUnitOfWorkPlanError",
        code: "invalid_proposal",
      }),
    );
  });

  it("rejects hostile droppedChapters.length (NaN) with plan error", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    const hostile = {
      get length() {
        return Number.NaN;
      },
    };
    expect(() =>
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: hostile as unknown as number[],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "RewindUnitOfWorkPlanError",
        code: "invalid_dropped_chapter",
      }),
    );
  });

  it("wrap survives Proxy getPrototypeOf trap on thrown value (cause identity)", () => {
    const stageA = stageAFor({
      targetChapter: 1,
      current: [],
      journals: [],
    });
    // Hostile Proxy: bare `instanceof` would throw via getPrototypeOf.
    const hostileProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error("getPrototypeOf boom");
        },
        get(_t, prop) {
          if (prop === "toString") {
            return () => {
              throw new Error("toString boom");
            };
          }
          return undefined;
        },
      },
    );
    const droppedHostile = {
      length: 1,
      get 0(): number {
        throw hostileProxy;
      },
    };

    let err: unknown;
    try {
      planRewindUnitOfWork({
        bookId: BOOK_ID,
        txId: TX_ID,
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        stageA,
        currentProposals: [],
        droppedChapters: droppedHostile as unknown as number[],
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RewindUnitOfWorkPlanError);
    const wrapped = err as RewindUnitOfWorkPlanError;
    expect(typeof wrapped.message).toBe("string");
    expect(wrapped.message.length).toBeGreaterThan(0);
    expect(wrapped.cause).toBe(hostileProxy);
  });
});
