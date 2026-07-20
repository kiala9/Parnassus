import { describe, expect, it } from "vitest";
import {
  CodexAutoJournalEntrySchema,
  type CodexAutoJournalEntry,
  type CodexEntry,
  type CodexEntryPatch,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import {
  CodexAutoRewindError,
  planCodexAutoRewind,
} from "./codex-auto-rewind.js";

const CREATED_AT = "2026-01-01T00:00:00.000Z";
const PATH_LOCATION = "data.currentLocation";
const PATH_STATE = "data.currentState";
const BOOK_ID = "book:rewind";

function planRewind(
  args: Omit<Parameters<typeof planCodexAutoRewind>[0], "bookId"> & {
    readonly bookId?: string;
  },
) {
  return planCodexAutoRewind({ bookId: BOOK_ID, ...args });
}

type UpdateIntent = Extract<CodexMutationIntent, { action: "update" }>;
type CharacterPatch = Extract<CodexEntryPatch, { kind: "character" }>;

function character(
  id: string,
  version: number,
  options: {
    readonly location?: string;
    readonly state?: string;
    readonly growthArc?: {
      readonly initialFlaw: string;
      readonly currentStage: string;
      readonly milestoneChapters: number[];
    };
  } = {},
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
      ...(options.growthArc !== undefined
        ? { growthArc: structuredClone(options.growthArc) }
        : {}),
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

function journal(args: {
  readonly txId: string;
  readonly appliedAt: string;
  readonly before: readonly CodexEntry[];
  readonly after: readonly CodexEntry[];
  readonly intents: readonly UpdateIntent[];
}): CodexAutoJournalEntry {
  return buildCodexAutoJournal({
    bookId: BOOK_ID,
    txId: args.txId,
    appliedAt: args.appliedAt,
    before: args.before,
    after: args.after,
    intents: args.intents,
    provenance: { agent: "reconciler", note: "AUTO fixture" },
  });
}

function schemaJournal(args: {
  readonly txId: string;
  readonly appliedAt: string;
  readonly sourceChapter: number;
  readonly before: CodexEntry;
  readonly after: CodexEntry;
  readonly ops: CharacterPatch["ops"];
}): CodexAutoJournalEntry {
  return CodexAutoJournalEntrySchema.parse({
    id: `schema-journal:${args.txId}`,
    bookId: BOOK_ID,
    txId: args.txId,
    intents: [updateIntent(
      args.before.id,
      args.before.version,
      args.sourceChapter,
      args.ops,
    )],
    before: [args.before],
    after: [args.after],
    versions: {
      before: { [args.before.id]: args.before.version },
      after: { [args.after.id]: args.after.version },
    },
    appliedAt: args.appliedAt,
    changedIds: [args.before.id],
    provenance: { agent: "schema-fixture" },
  });
}

function locationJournal(args: {
  readonly txId: string;
  readonly appliedAt: string;
  readonly sourceChapter: number;
  readonly before: CodexEntry;
  readonly after: CodexEntry;
}): CodexAutoJournalEntry {
  const afterLocation = args.after.kind === "character"
    ? args.after.data.currentLocation
    : undefined;
  if (afterLocation === undefined) throw new Error("fixture requires AFTER location");
  return journal({
    txId: args.txId,
    appliedAt: args.appliedAt,
    before: [args.before],
    after: [args.after],
    intents: [updateIntent(
      args.before.id,
      args.before.version,
      args.sourceChapter,
      [{ op: "set", field: PATH_LOCATION, value: afterLocation }],
    )],
  });
}

describe("planCodexAutoRewind", () => {
  it("reverses stacked AUTO writes newest-first and preserves unrelated live changes", () => {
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
    const live = character(v1.id, 11, {
      location: "新城",
      state: "作者后来改的状态",
    });

    const plan = planRewind({
      targetChapter: 4,
      current: [live],
      journals: [chapter5, chapter6],
    });

    expect(plan.droppedJournalIds).toEqual([chapter6.id, chapter5.id]);
    expect(plan.revertedPaths.map(({ journalId, path }) => [journalId, path])).toEqual([
      [chapter6.id, PATH_LOCATION],
      [chapter5.id, PATH_LOCATION],
    ]);
    expect(plan.revertedJournalIds).toEqual([chapter6.id, chapter5.id]);
    expect(plan.changedIds).toEqual([live.id]);
    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0]).toMatchObject({
      action: "update",
      id: live.id,
      expectedVersion: 11,
      baseVersion: 11,
      sourceChapter: 4,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: PATH_LOCATION, value: "旧城" }],
      },
    });

    const applied = applyCodexEntryPatch(live, plan.intents[0]!.patch);
    expect(applied.entry.kind).toBe("character");
    if (applied.entry.kind !== "character") throw new Error("expected character");
    expect(applied.entry.data.currentLocation).toBe("旧城");
    expect(applied.entry.data.currentState).toBe("作者后来改的状态");
    expect(applied.entry.version).toBe(11);
  });

  it("reverses fractional appliedAt A→B→C as C→B→A (not lexical)", () => {
    const entryA = character("codex:character:frac", 1, { location: "A" });
    const entryB = character("codex:character:frac", 2, { location: "B" });
    const entryC = character("codex:character:frac", 3, { location: "C" });
    const entryD = character("codex:character:frac", 4, { location: "D" });
    const jA = locationJournal({
      txId: "tx:a",
      sourceChapter: 5,
      appliedAt: "2026-07-20T05:00:00.000Z",
      before: entryA,
      after: entryB,
    });
    const jB = locationJournal({
      txId: "tx:b",
      sourceChapter: 5,
      appliedAt: "2026-07-20T05:00:00.100Z",
      before: entryB,
      after: entryC,
    });
    const jC = locationJournal({
      txId: "tx:c",
      sourceChapter: 5,
      appliedAt: "2026-07-20T05:00:00.500Z",
      before: entryC,
      after: entryD,
    });
    const plan = planCodexAutoRewind({
      bookId: BOOK_ID,
      targetChapter: 4,
      current: [entryD],
      journals: [jA, jC, jB],
    });
    expect(plan.revertedJournalIds).toEqual([jC.id, jB.id, jA.id]);
  });

  it("equal-time journals reverse by id (approve-01 then approve-00)", () => {
    const e1 = character("codex:character:eq-a", 1, { location: "A0" });
    const e1b = character("codex:character:eq-a", 2, { location: "A1" });
    const e2 = character("codex:character:eq-b", 1, { location: "B0" });
    const e2b = character("codex:character:eq-b", 2, { location: "B1" });
    const j00 = {
      ...locationJournal({
        txId: "tx-eq-00",
        sourceChapter: 5,
        appliedAt: "2026-07-20T05:00:00.000Z",
        before: e1,
        after: e1b,
      }),
      id: "approve-00",
    };
    const j01 = {
      ...locationJournal({
        txId: "tx-eq-01",
        sourceChapter: 5,
        appliedAt: "2026-07-20T05:00:00.000Z",
        before: e2,
        after: e2b,
      }),
      id: "approve-01",
    };
    const plan = planCodexAutoRewind({
      bookId: BOOK_ID,
      targetChapter: 4,
      current: [e1b, e2b],
      journals: [j00, j01],
    });
    expect(plan.revertedJournalIds).toEqual(["approve-01", "approve-00"]);
  });

  it("fails closed on invalid appliedAt", () => {
    const before = character("codex:character:bad-t", 1, { location: "A" });
    const after = character("codex:character:bad-t", 2, { location: "B" });
    const j = locationJournal({
      txId: "tx:bad",
      sourceChapter: 5,
      appliedAt: "2026-02-30T00:00:00.000Z",
      before,
      after,
    });
    expect(() =>
      planCodexAutoRewind({
        bookId: BOOK_ID,
        targetChapter: 4,
        current: [after],
        journals: [j],
      }),
    ).toThrowError(
      expect.objectContaining({
        name: "CodexAutoRewindError",
        code: "invalid_appliedAt",
      }),
    );
  });
  it("reverses by appliedAt order when sourceChapter is inverted (C→B→A, not source-first)", () => {
    // Chain A→B at sourceChapter 6 applied EARLY; B→C at sourceChapter 5 applied LATE.
    // sourceChapter-first would undo ch6 first against live C (diverge). appliedAt order undoes C→B→A.
    const a = character("codex:character:applied-order", 1, { location: "A" });
    const b = character(a.id, 2, { location: "B" });
    const c = character(a.id, 3, { location: "C" });
    const j6Early = locationJournal({
      txId: "tx-early-src6",
      appliedAt: "2026-07-20T05:00:00.000Z",
      sourceChapter: 6,
      before: a,
      after: b,
    });
    const j5Late = locationJournal({
      txId: "tx-late-src5",
      appliedAt: "2026-07-20T06:00:00.000Z",
      sourceChapter: 5,
      before: b,
      after: c,
    });
    const live = character(a.id, 3, { location: "C" });

    const plan = planRewind({
      targetChapter: 4,
      current: [live],
      journals: [j6Early, j5Late],
    });

    // Later-applied journal first in reverse order.
    expect(plan.droppedJournalIds).toEqual([j5Late.id, j6Early.id]);
    expect(plan.revertedJournalIds).toEqual([j5Late.id, j6Early.id]);
    expect(plan.revertedPaths.map((p) => p.journalId)).toEqual([
      j5Late.id,
      j6Early.id,
    ]);
    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0]).toMatchObject({
      action: "update",
      id: a.id,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: PATH_LOCATION, value: "A" }],
      },
    });
    const applied = applyCodexEntryPatch(live, plan.intents[0]!.patch);
    expect(applied.entry.kind).toBe("character");
    if (applied.entry.kind !== "character") throw new Error("expected character");
    expect(applied.entry.data.currentLocation).toBe("A");
  });

  it("preserves a same-path author edit and records the divergence", () => {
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

    const plan = planRewind({
      targetChapter: 6,
      current: [authorEdited],
      journals: [dropped],
    });

    expect(plan.intents).toEqual([]);
    expect(plan.changedIds).toEqual([]);
    expect(plan.revertedPaths).toEqual([]);
    expect(plan.skipped).toEqual([
      expect.objectContaining({
        code: "current_value_diverged",
        journalId: dropped.id,
        entryId: before.id,
        path: PATH_LOCATION,
        expectedAfter: "B",
        actual: "作者地点",
      }),
    ]);
  });

  it.each(["manual edit", "accepted proposal"])(
    "blocks older AUTO ownership when a %s coincides with an older AFTER value",
    (owner) => {
      const suffix = owner.replace(" ", "-");
      const v1 = character(`codex:character:blocked-${suffix}`, 1, {
        location: "A",
      });
      const v2 = character(v1.id, 2, { location: "B" });
      const v3 = character(v1.id, 3, { location: "C" });
      const older = locationJournal({
        txId: `tx:blocked-older-${suffix}`,
        appliedAt: "2026-07-20T05:00:00.000Z",
        sourceChapter: 5,
        before: v1,
        after: v2,
      });
      const newer = locationJournal({
        txId: `tx:blocked-newer-${suffix}`,
        appliedAt: "2026-07-20T06:00:00.000Z",
        sourceChapter: 6,
        before: v2,
        after: v3,
      });

      // The live owner deliberately chose B. It diverges from newer AFTER=C,
      // but happens to equal older AFTER=B and must not be mistaken for J1 ownership.
      const live = character(v1.id, 10, { location: "B" });
      const plan = planRewind({
        targetChapter: 4,
        current: [live],
        journals: [older, newer],
      });

      expect(plan.intents).toEqual([]);
      expect(plan.changedIds).toEqual([]);
      expect(plan.revertedPaths).toEqual([]);
      expect(plan.skipped).toEqual([
        expect.objectContaining({
          code: "current_value_diverged",
          journalId: newer.id,
          path: PATH_LOCATION,
          expectedAfter: "C",
          actual: "B",
        }),
        expect.objectContaining({
          code: "blocked_by_later_divergence",
          journalId: older.id,
          path: PATH_LOCATION,
          blockingJournalId: newer.id,
          blockingCode: "current_value_diverged",
        }),
      ]);
    },
  );

  it("collapses multiple restored fields into one deterministic update intent", () => {
    const before = character("codex:character:multi", 3, {
      location: "A",
      state: "S1",
    });
    const after = character(before.id, 4, { location: "B", state: "S2" });
    const dropped = journal({
      txId: "tx:multi",
      appliedAt: "2026-07-20T08:00:00.000Z",
      before: [before],
      after: [after],
      intents: [updateIntent(before.id, 3, 8, [
        { op: "set", field: PATH_STATE, value: "S2" },
        { op: "set", field: PATH_LOCATION, value: "B" },
      ])],
    });

    const plan = planRewind({
      targetChapter: 7,
      current: [character(before.id, 10, { location: "B", state: "S2" })],
      journals: [dropped],
    });

    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0]!.patch.ops).toEqual([
      { op: "set", field: PATH_LOCATION, value: "A" },
      { op: "set", field: PATH_STATE, value: "S1" },
    ]);
    expect(plan.revertedPaths.map(({ path }) => path)).toEqual([
      PATH_LOCATION,
      PATH_STATE,
    ]);
  });

  it("emits unset when the rewound path was absent before AUTO", () => {
    const before = character("codex:character:absent", 1);
    const after = character(before.id, 2, { location: "临时地点" });
    const dropped = locationJournal({
      txId: "tx:absent",
      appliedAt: "2026-07-20T09:00:00.000Z",
      sourceChapter: 9,
      before,
      after,
    });

    const plan = planRewind({
      targetChapter: 8,
      current: [character(before.id, 5, { location: "临时地点" })],
      journals: [dropped],
    });

    expect(plan.intents[0]!.patch.ops).toEqual([
      { op: "unset", field: PATH_LOCATION },
    ]);
  });

  it("diagnoses a missing current entry without creating it", () => {
    const before = character("codex:character:missing", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const dropped = locationJournal({
      txId: "tx:missing",
      appliedAt: "2026-07-20T10:00:00.000Z",
      sourceChapter: 10,
      before,
      after,
    });

    const plan = planRewind({
      targetChapter: 9,
      current: [],
      journals: [dropped],
    });

    expect(plan.intents).toEqual([]);
    expect(plan.revertedPaths).toEqual([]);
    expect(plan.skipped).toEqual([
      expect.objectContaining({
        code: "missing_current_entry",
        journalId: dropped.id,
        entryId: before.id,
      }),
    ]);
  });

  it("validates but otherwise ignores journals retained at the target chapter", () => {
    const before = character("codex:character:retained", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const retained = locationJournal({
      txId: "tx:retained",
      appliedAt: "2026-07-20T11:00:00.000Z",
      sourceChapter: 4,
      before,
      after,
    });

    const plan = planRewind({
      targetChapter: 4,
      current: [],
      journals: [retained],
    });

    expect(plan).toEqual({
      intents: [],
      changedIds: [],
      revertedJournalIds: [],
      revertedPaths: [],
      skipped: [],
      droppedJournalIds: [],
    });
  });

  it("fails loud for schema-corrupt and ambiguous-source journals", () => {
    const before = character("codex:character:bad", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const valid = locationJournal({
      txId: "tx:bad",
      appliedAt: "2026-07-20T12:00:00.000Z",
      sourceChapter: 12,
      before,
      after,
    });
    const corrupt = {
      ...valid,
      changedIds: [],
    } as unknown as CodexAutoJournalEntry;

    expect(() => planRewind({
      targetChapter: 0,
      current: [after],
      journals: [corrupt],
    })).toThrowError(expect.objectContaining({ code: "corrupt_journal" }));

    const before2 = character("codex:character:bad-2", 1, { location: "C" });
    const after2 = character(before2.id, 2, { location: "D" });
    const ambiguous = journal({
      txId: "tx:ambiguous",
      appliedAt: "2026-07-20T12:30:00.000Z",
      before: [before, before2],
      after: [after, after2],
      intents: [
        updateIntent(before.id, 1, 12, [
          { op: "set", field: PATH_LOCATION, value: "B" },
        ]),
        updateIntent(before2.id, 1, 13, [
          { op: "set", field: PATH_LOCATION, value: "D" },
        ]),
      ],
    });
    expect(CodexAutoJournalEntrySchema.safeParse(ambiguous).success).toBe(true);
    expect(() => planRewind({
      targetChapter: 0,
      current: [after, after2],
      journals: [ambiguous],
    })).toThrowError(expect.objectContaining({ code: "ambiguous_source_chapter" }));
  });

  it("fails closed when a retained parent path overlaps a dropped child path", () => {
    const id = "codex:character:retained-parent";
    const droppedBefore = character(id, 1, {
      growthArc: {
        initialFlaw: "急躁",
        currentStage: "起点",
        milestoneChapters: [],
      },
    });
    const droppedAfter = character(id, 2, {
      growthArc: {
        initialFlaw: "急躁",
        currentStage: "共同值",
        milestoneChapters: [],
      },
    });
    const droppedChild = journal({
      txId: "tx:dropped-child",
      appliedAt: "2026-07-20T12:40:00.000Z",
      before: [droppedBefore],
      after: [droppedAfter],
      intents: [updateIntent(id, 1, 6, [
        {
          op: "set",
          field: "data.growthArc.currentStage",
          value: "共同值",
        },
      ])],
    });
    const retainedBefore = character(id, 2, {
      growthArc: {
        initialFlaw: "旧保留弧",
        currentStage: "旧阶段",
        milestoneChapters: [],
      },
    });
    const retainedArc = {
      initialFlaw: "保留章节认定",
      currentStage: "共同值",
      milestoneChapters: [4],
    };
    const retainedAfter = character(id, 3, { growthArc: retainedArc });
    const retainedParent = schemaJournal({
      txId: "tx:retained-parent",
      appliedAt: "2026-07-20T12:50:00.000Z",
      sourceChapter: 4,
      before: retainedBefore,
      after: retainedAfter,
      ops: [{ op: "set", field: "data.growthArc", value: retainedArc }],
    });

    // The child value still equals dropped AFTER, while the whole parent is
    // exactly retained AFTER. Exact-path ownership alone would rewind the child.
    expect(() => planRewind({
      targetChapter: 4,
      current: [retainedAfter],
      journals: [droppedChild, retainedParent],
    })).toThrowError(expect.objectContaining({
      code: "parent_child_path_overlap",
      message: expect.stringContaining("dropped/retained"),
    }));

    // The same overlap is harmless when both journals are retained.
    expect(planRewind({
      targetChapter: 10,
      current: [],
      journals: [droppedChild, retainedParent],
    }).droppedJournalIds).toEqual([]);
  });

  it("fails closed when a dropped parent path overlaps a retained child path", () => {
    const id = "codex:character:retained-child";
    const droppedBeforeArc = {
      initialFlaw: "旧缺点",
      currentStage: "起点",
      milestoneChapters: [],
    };
    const sharedAfterArc = {
      initialFlaw: "掉落章节弧",
      currentStage: "保留子路径值",
      milestoneChapters: [6],
    };
    const droppedBefore = character(id, 1, { growthArc: droppedBeforeArc });
    const droppedAfter = character(id, 2, { growthArc: sharedAfterArc });
    const droppedParent = schemaJournal({
      txId: "tx:dropped-parent",
      appliedAt: "2026-07-20T12:41:00.000Z",
      sourceChapter: 6,
      before: droppedBefore,
      after: droppedAfter,
      ops: [{ op: "set", field: "data.growthArc", value: sharedAfterArc }],
    });
    const retainedBefore = character(id, 2, {
      growthArc: {
        ...sharedAfterArc,
        currentStage: "保留前",
      },
    });
    const retainedAfter = character(id, 3, { growthArc: sharedAfterArc });
    const retainedChild = journal({
      txId: "tx:retained-child",
      appliedAt: "2026-07-20T12:51:00.000Z",
      before: [retainedBefore],
      after: [retainedAfter],
      intents: [updateIntent(id, 2, 4, [
        {
          op: "set",
          field: "data.growthArc.currentStage",
          value: "保留子路径值",
        },
      ])],
    });

    // Current parent deep-equals dropped AFTER, so the old exact-path logic
    // would restore the entire parent and erase the retained child decision.
    expect(() => planRewind({
      targetChapter: 4,
      current: [retainedAfter],
      journals: [droppedParent, retainedChild],
    })).toThrowError(expect.objectContaining({
      code: "parent_child_path_overlap",
      message: expect.stringContaining("dropped/retained"),
    }));
  });

  it("fails loud for parent/child overlap and schema-disallowed restoration", () => {
    const arcBefore = character("codex:character:overlap", 1, {
      growthArc: {
        initialFlaw: "急躁",
        currentStage: "起点",
        milestoneChapters: [],
      },
    });
    const arcAfter = character(arcBefore.id, 2, {
      growthArc: {
        initialFlaw: "急躁",
        currentStage: "推进",
        milestoneChapters: [5],
      },
    });
    const base = locationJournal({
      txId: "tx:overlap-base",
      appliedAt: "2026-07-20T13:00:00.000Z",
      sourceChapter: 13,
      before: character(arcBefore.id, 1, { location: "A" }),
      after: character(arcBefore.id, 2, { location: "B" }),
    });
    const overlap = {
      ...base,
      before: [arcBefore],
      after: [arcAfter],
      intents: [updateIntent(arcBefore.id, 1, 13, [
        {
          op: "set",
          field: "data.growthArc",
          value: {
            initialFlaw: "急躁",
            currentStage: "推进",
            milestoneChapters: [5],
          },
        },
        { op: "set", field: "data.growthArc.currentStage", value: "推进" },
      ])],
    } satisfies CodexAutoJournalEntry;
    expect(CodexAutoJournalEntrySchema.safeParse(overlap).success).toBe(true);
    expect(() => planRewind({
      targetChapter: 0,
      current: [arcAfter],
      journals: [overlap],
    })).toThrowError(expect.objectContaining({ code: "parent_child_path_overlap" }));

    const noArc = character("codex:character:invalid-unset", 1);
    const withArc = character(noArc.id, 2, {
      growthArc: {
        initialFlaw: "急躁",
        currentStage: "推进",
        milestoneChapters: [],
      },
    });
    const invalidRestoration = {
      ...base,
      id: "journal:invalid-restoration",
      txId: "tx:invalid-restoration",
      before: [noArc],
      after: [withArc],
      changedIds: [noArc.id],
      versions: {
        before: { [noArc.id]: 1 },
        after: { [noArc.id]: 2 },
      },
      intents: [updateIntent(noArc.id, 1, 13, [
        { op: "set", field: "data.growthArc.currentStage", value: "推进" },
      ])],
    } satisfies CodexAutoJournalEntry;
    expect(CodexAutoJournalEntrySchema.safeParse(invalidRestoration).success).toBe(true);
    expect(() => planRewind({
      targetChapter: 0,
      current: [withArc],
      journals: [invalidRestoration],
    })).toThrowError(expect.objectContaining({ code: "invalid_restoration_op" }));
  });

  it("rejects missing/duplicate current ids", () => {
    const valid = character("codex:character:duplicate", 1);
    expect(() => planRewind({
      targetChapter: 0,
      current: [valid, structuredClone(valid)],
      journals: [],
    })).toThrowError(expect.objectContaining({ code: "duplicate_current_id" }));

    const missingId = { ...valid, id: "" } as CodexEntry;
    expect(() => planRewind({
      targetChapter: 0,
      current: [missingId],
      journals: [],
    })).toThrowError(expect.objectContaining({ code: "invalid_current_entry" }));
  });

  it("is deterministic across input order and does not mutate inputs", () => {
    const a1 = character("codex:character:a", 1, { location: "A1" });
    const a2 = character(a1.id, 2, { location: "A2" });
    const z1 = character("codex:character:z", 1, { location: "Z1" });
    const z2 = character(z1.id, 2, { location: "Z2" });
    const journalA = locationJournal({
      txId: "tx:a",
      appliedAt: "2026-07-20T14:00:00.000Z",
      sourceChapter: 14,
      before: a1,
      after: a2,
    });
    const journalZ = locationJournal({
      txId: "tx:z",
      appliedAt: "2026-07-20T14:00:00.000Z",
      sourceChapter: 14,
      before: z1,
      after: z2,
    });
    const current = [
      character(z1.id, 7, { location: "Z2" }),
      character(a1.id, 8, { location: "A2" }),
    ];
    const journals = [journalA, journalZ];
    const currentSnapshot = structuredClone(current);
    const journalsSnapshot = structuredClone(journals);

    const first = planRewind({
      targetChapter: 13,
      current,
      journals,
    });
    const second = planRewind({
      targetChapter: 13,
      current: [...current].reverse(),
      journals: [...journals].reverse(),
    });

    expect(first).toEqual(second);
    expect(first.changedIds).toEqual([a1.id, z1.id]);
    expect(first.droppedJournalIds).toEqual([journalZ.id, journalA.id]);
    expect(current).toEqual(currentSnapshot);
    expect(journals).toEqual(journalsSnapshot);
  });

  it("protects a later retained journal as the current path owner", () => {
    const droppedBefore = character("codex:character:owner", 1, { location: "A" });
    const droppedAfter = character(droppedBefore.id, 2, { location: "B" });
    const dropped = locationJournal({
      txId: "tx:dropped-owner",
      appliedAt: "2026-07-20T15:00:00.000Z",
      sourceChapter: 9,
      before: droppedBefore,
      after: droppedAfter,
    });
    const retainedBefore = character(droppedBefore.id, 2, { location: "C" });
    const retainedAfter = character(droppedBefore.id, 3, { location: "B" });
    const retained = locationJournal({
      txId: "tx:retained-owner",
      appliedAt: "2026-07-20T16:00:00.000Z",
      sourceChapter: 4,
      before: retainedBefore,
      after: retainedAfter,
    });

    const plan = planRewind({
      targetChapter: 4,
      current: [retainedAfter],
      journals: [dropped, retained],
    });

    expect(plan.intents).toEqual([]);
    expect(plan.skipped).toEqual([
      expect.objectContaining({
        code: "retained_owner",
        journalId: dropped.id,
        ownerJournalId: retained.id,
        path: PATH_LOCATION,
      }),
    ]);
  });

  it("exposes a typed planner error", () => {
    expect(() => planRewind({
      targetChapter: -1,
      current: [],
      journals: [],
    })).toThrow(CodexAutoRewindError);
  });

  it("fails closed when journal.bookId does not match required bookId", () => {
    const before = character("codex:character:foreign", 1, { location: "A" });
    const after = character(before.id, 2, { location: "B" });
    const foreign = {
      ...locationJournal({
        txId: "tx:foreign",
        appliedAt: "2026-07-20T15:00:00.000Z",
        sourceChapter: 8,
        before,
        after,
      }),
      bookId: "book:other",
    } as CodexAutoJournalEntry;

    expect(() => planRewind({
      targetChapter: 0,
      current: [after],
      journals: [foreign],
    })).toThrowError(expect.objectContaining({ code: "cross_book_journal" }));

    expect(() => planRewind({
      bookId: "book:other",
      targetChapter: 0,
      current: [after],
      journals: [
        locationJournal({
          txId: "tx:home",
          appliedAt: "2026-07-20T15:01:00.000Z",
          sourceChapter: 8,
          before,
          after,
        }),
      ],
    })).toThrowError(expect.objectContaining({ code: "cross_book_journal" }));

    expect(() => planCodexAutoRewind({
      bookId: "   ",
      targetChapter: 0,
      current: [],
      journals: [],
    })).toThrowError(expect.objectContaining({ code: "invalid_bookId" }));
  });

  it("validates every journal.bookId before dropped/retained split (foreign last in batch)", () => {
    // [home journal, foreign journal] with foreign last — must fail-closed while
    // validating the full list, not only journals that would later be dropped.
    const before = character("codex:character:xbook-batch", 1, { location: "A" });
    const mid = character(before.id, 2, { location: "B" });
    const after = character(before.id, 3, { location: "C" });
    const home = locationJournal({
      txId: "tx:home-dropped",
      appliedAt: "2026-07-20T16:00:00.000Z",
      sourceChapter: 5,
      before,
      after: mid,
    });
    const foreignLast = {
      ...locationJournal({
        txId: "tx:foreign-last",
        appliedAt: "2026-07-20T16:01:00.000Z",
        sourceChapter: 6,
        before: mid,
        after,
      }),
      bookId: "book:other",
    } as CodexAutoJournalEntry;

    const journals: CodexAutoJournalEntry[] = [home, foreignLast];
    const journalsSnapshot = structuredClone(journals);
    const current = [after];
    const currentSnapshot = structuredClone(current);

    expect(() => planRewind({
      targetChapter: 4,
      current,
      journals,
    })).toThrowError(expect.objectContaining({
      code: "cross_book_journal",
      message: expect.stringContaining(foreignLast.id),
    }));

    // Fail-closed: no partial plan; inputs must not be mutated.
    expect(journals).toEqual(journalsSnapshot);
    expect(current).toEqual(currentSnapshot);
  });

  it("fails closed when a foreign journal would fall into the retained set", () => {
    // Foreign journal at/before targetChapter would be retained if validation
    // ran only on dropped journals. Full-list bookId check must reject first.
    const before = character("codex:character:xbook-retained", 1, {
      location: "A",
    });
    const mid = character(before.id, 2, { location: "B" });
    const after = character(before.id, 3, { location: "C" });
    const foreignRetained = {
      ...locationJournal({
        txId: "tx:foreign-retained",
        appliedAt: "2026-07-20T17:00:00.000Z",
        // sourceChapter <= targetChapter → retained set if validation were late
        sourceChapter: 3,
        before,
        after: mid,
      }),
      bookId: "book:other",
    } as CodexAutoJournalEntry;
    const homeDropped = locationJournal({
      txId: "tx:home-after-target",
      appliedAt: "2026-07-20T17:01:00.000Z",
      sourceChapter: 6,
      before: mid,
      after,
    });

    const journals: CodexAutoJournalEntry[] = [foreignRetained, homeDropped];
    const journalsSnapshot = structuredClone(journals);
    const current = [after];
    const currentSnapshot = structuredClone(current);

    expect(() => planRewind({
      targetChapter: 4,
      current,
      journals,
    })).toThrowError(expect.objectContaining({
      code: "cross_book_journal",
      message: expect.stringContaining(foreignRetained.id),
    }));

    expect(journals).toEqual(journalsSnapshot);
    expect(current).toEqual(currentSnapshot);
  });

  it("rejects schema-invalid current entries", () => {
    expect(() => planRewind({
      targetChapter: 0,
      current: [{ id: "broken" } as unknown as CodexEntry],
      journals: [],
    })).toThrowError(expect.objectContaining({ code: "invalid_current_entry" }));
  });

  it("skips kind_mismatch without mutation and blocks older journals on that path", () => {
    const id = "codex:character:kind-flip";
    const ch5Before = character(id, 1, { location: "A" });
    const ch5After = character(id, 2, { location: "B" });
    const ch6Before = character(id, 2, { location: "B" });
    const ch6After = character(id, 3, { location: "C" });
    const older = locationJournal({
      txId: "tx:kind-old",
      appliedAt: "2026-07-20T05:00:00.000Z",
      sourceChapter: 5,
      before: ch5Before,
      after: ch5After,
    });
    const newer = locationJournal({
      txId: "tx:kind-new",
      appliedAt: "2026-07-20T06:00:00.000Z",
      sourceChapter: 6,
      before: ch6Before,
      after: ch6After,
    });

    // Live entry still has the newer AFTER location but a different kind.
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
        description: "C",
        type: "mystery",
        startChapter: 1,
      },
    };

    const plan = planRewind({
      targetChapter: 4,
      current: [liveHook],
      journals: [older, newer],
    });

    expect(plan.intents).toEqual([]);
    expect(plan.revertedPaths).toEqual([]);
    expect(plan.skipped).toEqual([
      expect.objectContaining({
        code: "kind_mismatch",
        journalId: newer.id,
        entryId: id,
      }),
      expect.objectContaining({
        code: "blocked_by_later_divergence",
        journalId: older.id,
        entryId: id,
        path: PATH_LOCATION,
        blockingJournalId: newer.id,
        blockingCode: "kind_mismatch",
      }),
    ]);
  });
});
