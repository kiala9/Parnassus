import { describe, expect, it } from "vitest";
import {
  CharacterSchema,
  CodexChangeProposalSchema,
  CodexEntrySchema,
  emptyRuntimeState,
  type CodexEntry,
  type CodexMutationIntent,
  type CodexOp,
  type RuntimeStateDelta,
} from "@muses/writing-contracts";
import {
  planApproveCodexChanges,
  planApproveUnitOfWork,
} from "./approve-unit-of-work.js";
import { chapterDirRelative } from "./book-transaction-file-plan.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";

const TS = "2026-07-20T12:00:00.000Z";
const BOOK = "book-approve-1";
const TX = "approve-tx-stable-1";

function glossary(id: string, version = 1, name = id): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "glossary",
    name,
    version,
    status: "active",
    source: "manual",
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "2026-07-19T00:00:00.000Z",
    data: { fields: {} },
  });
}

function emptyDelta(chapter = 7): RuntimeStateDelta {
  return {
    chapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  };
}

function charUpsertDelta(location: string): RuntimeStateDelta {
  return {
    chapter: 7,
    characterOps: {
      upsert: [
        CharacterSchema.parse({
          id: "lin",
          name: "林秋",
          role: "protagonist",
          currentLocation: location,
        }),
      ],
      remove: [],
    },
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  };
}

function minimalSnapshot(chapter: number, text: string): ChapterSnapshot {
  return {
    chapter,
    text,
    truth: { ...emptyRuntimeState(), worldClock: { currentChapter: chapter } },
    candidates: null,
    traces: [],
    committedAt: TS,
    promptVersions: {},
  };
}

function pendingProposal(id: string): ReturnType<typeof CodexChangeProposalSchema.parse> {
  return CodexChangeProposalSchema.parse({
    id,
    bookId: BOOK,
    intents: [
      {
        action: "update",
        id: "codex:glossary:keep",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "x" }],
        },
        evidence: { note: "p", refs: [] },
        sourceChapter: 7,
      },
    ],
    rationale: id,
    status: "pending",
    fieldDeltas: [],
    createdAt: TS,
    generatedBy: { agent: "reconciler" },
  });
}

describe("planApproveCodexChanges / planApproveUnitOfWork", () => {
  /**
   * RETIRE-b T9: these used to assert the legacy delta→Codex routing. The bridge
   * is gone, so the contract is now "those buckets must never arrive" — asserted
   * loudly rather than silently translated, so a producer that reappears is
   * detected instead of masked.
   */
  describe("legacy Codex-owned buckets are refused", () => {
    const checkpointOps: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          kind: "character",
          id: "codex:character:lin",
          name: "林秋",
          legacyKeys: ["characters/lin"],
          data: {
            role: "protagonist",
            knownInfo: [],
            unknownInfo: [],
            behavioralConstraints: [],
          },
        },
      },
    ];

    const legacyBuckets: Array<[string, Partial<RuntimeStateDelta>]> = [
      ["characterOps", { characterOps: { upsert: [], remove: [] } } as Partial<RuntimeStateDelta>],
      ["hookOps", { hookOps: { upsert: [], remove: [] } } as Partial<RuntimeStateDelta>],
      ["secretOps", { secretOps: { upsert: [], remove: [] } } as Partial<RuntimeStateDelta>],
    ];

    // Both branches: the old routing only ran when checkpointOps was non-empty,
    // so an empty-checkpoint legacy delta would have bypassed it entirely.
    for (const [label, bucket] of legacyBuckets) {
      for (const [branch, ops] of [
        ["empty checkpoint", [] as CodexOp[]],
        ["non-empty checkpoint", checkpointOps],
      ] as const) {
        it(`throws on ${label} with ${branch}`, () => {
          expect(() =>
            planApproveCodexChanges({
              bookId: BOOK,
              txId: TX,
              createdAt: TS,
              currentEntries: [],
              checkpointOps: ops,
              runtimeDelta: { chapter: 7, ...bucket } as RuntimeStateDelta,
              autoIntents: [],
            }),
          ).toThrow(new RegExp(`${label} is Codex-owned and must be absent`));
        });
      }
    }

    it("accepts a Codex-native delta and performs no routing", () => {
      const stageA = planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: [],
        checkpointOps,
        runtimeDelta: { chapter: 7 } as RuntimeStateDelta,
        autoIntents: [],
      });

      expect(stageA.routedOps).toEqual([]);
      expect(stageA.changedIds).toEqual(["codex:character:lin"]);
      // Only the checkpoint transition — the routed second one is gone.
      expect(stageA.transitions).toHaveLength(1);
      expect(stageA.finalEntries.find((e) => e.id === "codex:character:lin")?.version).toBe(1);
    });
  });

  it("Codex-native delta passes through untouched; routedOps empty", () => {
    const delta = { chapter: 7, summaryAppends: [] } as unknown as RuntimeStateDelta;
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: delta,
      autoIntents: [],
    });
    expect(stageA.routedOps).toEqual([]);
    expect(stageA.runtimeDelta).toEqual(delta);
    expect(stageA.finalEntries).toEqual([]);
    expect(stageA.transitions).toEqual([]);
  });

  it("AUTO change builds journal; AUTO no-op skips journal", () => {
    const before = CodexEntrySchema.parse({
      id: "codex:character:g",
      kind: "character",
      name: "角色",
      version: 1,
      status: "active",
      source: "manual",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        role: "minor",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
        currentLocation: "山门",
      },
    });
    const updateIntent: CodexMutationIntent = {
      action: "update",
      id: before.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "皇城" }],
      },
      evidence: { note: "auto", refs: ["locationChanges/0"] },
      sourceChapter: 7,
    };
    const noopIntent: CodexMutationIntent = {
      ...updateIntent,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "山门" }],
      },
    };

    const withChange = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [before],
      checkpointOps: [],
      runtimeDelta: emptyDelta(),
      autoIntents: [updateIntent],
      journalProvenance: { agent: "reconciler", source: "reconciler" },
      proposalId: "prop-1",
    });
    expect(withChange.journal).not.toBeNull();
    expect(withChange.changedAutoIntents).toHaveLength(1);
    expect(withChange.changedAutoIntents[0]?.action).toBe("update");

    const noChange = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [before],
      checkpointOps: [],
      runtimeDelta: emptyDelta(),
      autoIntents: [noopIntent],
      journalProvenance: { agent: "reconciler" },
    });
    expect(noChange.journal).toBeNull();
    expect(noChange.changedAutoIntents).toEqual([]);
    expect(noChange.changedIds).toEqual([]);
  });

  it("stage B composes AUTO + proposal + snapshot in one prepareInput; intents are AUTO only", () => {
    const before = CodexEntrySchema.parse({
      id: "codex:character:g",
      kind: "character",
      name: "角色",
      version: 1,
      status: "active",
      source: "manual",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        role: "minor",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
        currentLocation: "山门",
      },
    });
    const autoIntent: CodexMutationIntent = {
      action: "update",
      id: before.id,
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "边关" }],
      },
      evidence: { note: "auto", refs: ["locationChanges/0"] },
      sourceChapter: 3,
    };
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [before],
      checkpointOps: [],
      runtimeDelta: emptyDelta(),
      autoIntents: [autoIntent],
      journalProvenance: { agent: "reconciler", note: "n" },
    });

    const incoming = [pendingProposal("p-new")];
    const snapshot = minimalSnapshot(7, "chapter text");
    const uow = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA,
      existingProposals: [],
      incomingProposals: incoming,
      snapshot,
    });

    expect(uow.prepareInput.id).toBe(TX);
    expect(uow.prepareInput.bookId).toBe(BOOK);
    expect(uow.prepareInput.intents).toEqual(stageA.changedAutoIntents);
    expect(uow.prepareInput.intents?.some((i) => (i as { type?: string }).type)).toBeFalsy();
    expect(uow.journal).not.toBeNull();
    expect(uow.proposalOutcomes).toHaveLength(1);
    const paths = uow.prepareInput.files.map((f) => f.path);
    expect(paths.some((p) => p.startsWith(".swarm/codex/"))).toBe(true);
    expect(paths.some((p) => p.startsWith(".swarm/codex-auto-journals/"))).toBe(true);
    expect(paths.some((p) => p.startsWith(".swarm/codex-proposals/"))).toBe(true);
    expect(paths).toContain(".swarm/chapters/0007/text.md");
  });

  it("content-version basis uses content + auxiliary (not full snapshot text-only path alone)", () => {
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: emptyDelta(2),
      autoIntents: [],
    });
    const snapshot = minimalSnapshot(2, "hello");
    const uow = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA,
      existingProposals: [],
      incomingProposals: [],
      snapshot,
      contentVersionBasis: {
        chapter: 2,
        chapterDir: chapterDirRelative(2),
        currentText: null,
        currentVersion: null,
      },
    });
    const paths = uow.prepareInput.files.map((f) => f.path);
    expect(paths).toContain(".swarm/chapters/0002/text.md");
    expect(paths).toContain(".swarm/chapters/0002/content-version.json");
    expect(paths).toContain(".swarm/chapters/0002/truth.json");
  });

  it("planner failure throws with zero files / no partial prepareInput", () => {
    const current = [glossary("codex:glossary:a", 1)];
    const currentSnap = structuredClone(current);
    const badOps: CodexOp[] = [
      {
        type: "patch",
        id: "codex:glossary:a",
        expectedVersion: 99,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "nope" }],
        },
      },
    ];
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: current,
        checkpointOps: badOps,
        runtimeDelta: emptyDelta(),
        autoIntents: [],
      }),
    ).toThrow(/version_mismatch/);
    expect(current).toEqual(currentSnap);
  });

  it("caller inputs and stage objects are not aliased", () => {
    const current = [glossary("codex:glossary:a")];
    const checkpointOps: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          kind: "glossary",
          id: "codex:glossary:b",
          name: "b",
          data: { fields: {} },
        },
      },
    ];
    const delta = emptyDelta(1);
    const autoIntents: CodexMutationIntent[] = [];
    const currentSnap = structuredClone(current);
    const opsSnap = structuredClone(checkpointOps);
    const deltaSnap = structuredClone(delta);

    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: current,
      checkpointOps,
      runtimeDelta: delta,
      autoIntents,
    });
    expect(current).toEqual(currentSnap);
    expect(checkpointOps).toEqual(opsSnap);
    expect(delta).toEqual(deltaSnap);
    expect(stageA.finalEntries[0]).not.toBe(current[0]);

    const stageASnap = structuredClone(stageA);
    const snapshot = minimalSnapshot(1, "t");
    const uow = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA,
      existingProposals: [],
      incomingProposals: [],
      snapshot,
    });
    expect(stageA).toEqual(stageASnap);
    expect(uow.finalEntries[0]).not.toBe(stageA.finalEntries[0]);
    expect(uow.prepareInput.files[0]).not.toBe(stageA as never);
  });

  it("anonymous create id is deterministic across retries (same txId)", () => {
    const checkpointOps: CodexOp[] = [
      {
        type: "upsert",
        expectedVersion: null,
        entry: {
          kind: "glossary",
          name: "anon",
          data: { fields: { k: "v" } },
        },
      },
    ];
    const args = {
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [] as CodexEntry[],
      checkpointOps,
      runtimeDelta: emptyDelta(1),
      autoIntents: [] as CodexMutationIntent[],
    };
    const first = planApproveCodexChanges(args);
    const second = planApproveCodexChanges(args);
    expect(first.finalEntries).toEqual(second.finalEntries);
    expect(first.changedIds).toEqual(second.changedIds);
    expect(first.finalEntries[0]?.id).toMatch(/^codex:glossary:[0-9a-f]{32}$/);

    const snap = minimalSnapshot(1, "x");
    const uow1 = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA: first,
      existingProposals: [],
      incomingProposals: [],
      snapshot: snap,
    });
    const uow2 = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA: second,
      existingProposals: [],
      incomingProposals: [],
      snapshot: snap,
    });
    expect(uow1.prepareInput).toEqual(uow2.prepareInput);
    expect(uow1.finalEntries).toEqual(uow2.finalEntries);
  });

  it("legacy chapterDir keeps content-version and auxiliary under the same unpadded dir", () => {
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: emptyDelta(2),
      autoIntents: [],
    });
    const snapshot = minimalSnapshot(2, "legacy-text");
    const uow = planApproveUnitOfWork({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      stageA,
      existingProposals: [],
      incomingProposals: [],
      snapshot,
      contentVersionBasis: {
        chapter: 2,
        chapterDir: ".swarm/chapters/2",
        currentText: null,
        currentVersion: null,
      },
    });
    const paths = uow.prepareInput.files.map((f) => f.path);
    expect(paths).toContain(".swarm/chapters/2/text.md");
    expect(paths).toContain(".swarm/chapters/2/content-version.json");
    expect(paths).toContain(".swarm/chapters/2/truth.json");
    expect(paths.some((p) => p.startsWith(".swarm/chapters/0002/"))).toBe(false);
  });

  it("Stage B rejects Stage A identity / chapter mismatches", () => {
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: emptyDelta(7),
      autoIntents: [],
    });
    const snap = minimalSnapshot(7, "t");

    expect(() =>
      planApproveUnitOfWork({
        bookId: "other-book",
        txId: TX,
        createdAt: TS,
        stageA,
        existingProposals: [],
        incomingProposals: [],
        snapshot: snap,
      }),
    ).toThrow(/stageA\.bookId/);

    expect(() =>
      planApproveUnitOfWork({
        bookId: BOOK,
        txId: "other-tx",
        createdAt: TS,
        stageA,
        existingProposals: [],
        incomingProposals: [],
        snapshot: snap,
      }),
    ).toThrow(/stageA\.txId/);

    expect(() =>
      planApproveUnitOfWork({
        bookId: BOOK,
        txId: TX,
        createdAt: "2026-01-01T00:00:00.000Z",
        stageA,
        existingProposals: [],
        incomingProposals: [],
        snapshot: snap,
      }),
    ).toThrow(/stageA\.createdAt/);

    expect(() =>
      planApproveUnitOfWork({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        stageA,
        existingProposals: [],
        incomingProposals: [],
        snapshot: minimalSnapshot(9, "wrong-chapter"),
      }),
    ).toThrow(/snapshot\.chapter/);
  });

  it("rejects foreign proposal bookId even when batch is internally consistent", () => {
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: emptyDelta(7),
      autoIntents: [],
    });
    const foreign = pendingProposal("foreign");
    (foreign as { bookId: string }).bookId = "other-book";
    expect(() =>
      planApproveUnitOfWork({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        stageA,
        existingProposals: [],
        incomingProposals: [foreign],
        snapshot: minimalSnapshot(7, "t"),
      }),
    ).toThrow(/foreign_proposal|bookId/);
  });

  it("rejects AUTO create/archive at Stage A preflight", () => {
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: [],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [
          {
            action: "create",
            expectedVersion: null,
            entry: { kind: "glossary", name: "x", data: { fields: {} } },
            evidence: { note: "n", refs: [] },
            sourceChapter: 1,
          },
        ],
      }),
    ).toThrow(/only update is allowed/);

    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: [glossary("codex:glossary:a")],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [
          {
            action: "archive",
            id: "codex:glossary:a",
            kind: "glossary",
            expectedVersion: 1,
            baseVersion: 1,
            evidence: { note: "n", refs: [] },
            sourceChapter: 1,
          },
        ],
      }),
    ).toThrow(/only update is allowed/);
  });

  it("rejects txId with unpaired surrogate", () => {
    const badHigh = `tx-\uD800`;
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: badHigh,
        createdAt: TS,
        currentEntries: [],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [],
      }),
    ).toThrow(/unpaired high surrogate/);

    const badLow = `tx-\uDC00`;
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: badLow,
        createdAt: TS,
        currentEntries: [],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [],
      }),
    ).toThrow(/unpaired low surrogate/);
  });

  it("rejects Manifest-unsafe txId characters", () => {
    for (const bad of ["a/b", "a\\b", "a..b", "a:b", "a\0b"]) {
      expect(() =>
        planApproveCodexChanges({
          bookId: BOOK,
          txId: bad,
          createdAt: TS,
          currentEntries: [],
          checkpointOps: [],
          runtimeDelta: emptyDelta(),
          autoIntents: [],
        }),
      ).toThrow(/ManifestStore-safe|invalid_txId/);
    }
  });

  it("Stage B rejects forged/cloned Stage A", () => {
    const stageA = planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [],
      checkpointOps: [],
      runtimeDelta: emptyDelta(1),
      autoIntents: [],
    });
    const forged = structuredClone(stageA);
    expect(() =>
      planApproveUnitOfWork({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        stageA: forged,
        existingProposals: [],
        incomingProposals: [],
        snapshot: minimalSnapshot(1, "t"),
      }),
    ).toThrow(/forged_stage_a|authentic/);
  });

  it("rejects glossary AUTHOR_LOCK even as no-op AUTO intent", () => {
    const entry = glossary("codex:glossary:g", 1, "词");
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: [entry],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [
          {
            action: "update",
            id: entry.id,
            kind: "glossary",
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: "glossary",
              ops: [{ op: "set", field: "name", value: "词" }],
            },
            evidence: { note: "noop", refs: ["x"] },
            sourceChapter: 1,
          },
        ],
      }),
    ).toThrow(/non_auto_intent|glossary_author_lock/);
  });

  it("rejects mixed AUTO batch when any intent is non-AUTO", () => {
    const char = CodexEntrySchema.parse({
      id: "codex:character:lin",
      kind: "character",
      name: "林",
      version: 1,
      status: "active",
      source: "manual",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        role: "protagonist",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
        currentLocation: "山门",
      },
    });
    const gloss = glossary("codex:glossary:g");
    expect(() =>
      planApproveCodexChanges({
        bookId: BOOK,
        txId: TX,
        createdAt: TS,
        currentEntries: [char, gloss],
        checkpointOps: [],
        runtimeDelta: emptyDelta(),
        autoIntents: [
          {
            action: "update",
            id: char.id,
            kind: "character",
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: "character",
              ops: [{ op: "set", field: "data.currentLocation", value: "边关" }],
            },
            evidence: { note: "move", refs: ["loc/0"] },
            sourceChapter: 1,
          },
          {
            action: "update",
            id: gloss.id,
            kind: "glossary",
            expectedVersion: 1,
            baseVersion: 1,
            patch: {
              kind: "glossary",
              ops: [{ op: "set", field: "name", value: "新" }],
            },
            evidence: { note: "g", refs: ["g/0"] },
            sourceChapter: 1,
          },
        ],
      }),
    ).toThrow(/non_auto_intent|glossary_author_lock/);
  });

  // Was: "hook upsert+resolve via checkpoint route ends at version+2". Routing
  // hookOps is retired; the same input must now be refused outright.
  it("hook upsert+resolve delta is refused rather than routed", () => {
    const hook = CodexEntrySchema.parse({
      id: "codex:hook:h1",
      kind: "hook",
      name: "断剑",
      version: 1,
      status: "active",
      source: "extracted",
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      legacyKeys: ["hooks/h1"],
      data: {
        description: "断剑",
        type: "mystery",
        startChapter: 1,
        expectedPayoff: "X",
        payoffTiming: "near-term",
        hookStatus: "planted",
        lastAdvancedChapter: 1,
      },
    });
    // Non-empty checkpoint so Stage A routes the runtime delta.
    const checkpointOps: CodexOp[] = [
      {
        type: "patch",
        id: "codex:glossary:keep",
        expectedVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "keep" }],
        },
      },
    ];
    const keep = glossary("codex:glossary:keep", 1, "keep");
    expect(() => planApproveCodexChanges({
      bookId: BOOK,
      txId: TX,
      createdAt: TS,
      currentEntries: [hook, keep],
      checkpointOps,
      runtimeDelta: {
        chapter: 7,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
        hookOps: {
          upsert: [
            {
              id: "h1",
              description: "断剑·加深",
              status: "planted",
              type: "mystery",
              startChapter: 1,
              lastAdvancedChapter: 3,
              expectedPayoff: "X",
              payoffTiming: "near-term",
            },
          ],
          mention: [],
          resolve: ["h1"],
          defer: [],
        },
      },
      autoIntents: [],
    })).toThrow(/hookOps is Codex-owned and must be absent/);
  });
});
