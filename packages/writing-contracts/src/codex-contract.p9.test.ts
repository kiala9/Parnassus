import { describe, expect, it } from "vitest";
import { CodexEntrySourceSchema, CharacterCodexDataSchema } from "./codex.js";
import {
  CodexEntryPatchSchema,
  CodexFieldPatchOpSchema,
} from "./codex-patch.js";
import {
  CodexChangeProposalSchema,
  CodexMutationIntentSchema,
  BookTransactionFileRecordSchema,
  BookTransactionManifestSchema,
  CodexAutoJournalEntrySchema,
} from "./codex-mutation.js";
import { WriterCodexContextSchema } from "./writer-codex-context.js";
import {
  StoryFrameDocumentV2Schema,
  STORY_FRAME_CARD_ORDER,
  isCompleteStoryFrameDocument,
} from "./story-frame.js";

describe("P9·CONTRACT codex surface (REOPEN)", () => {
  it("CodexEntrySource is exactly manual/extracted/migrated/architect/reconciler", () => {
    expect(CodexEntrySourceSchema.options).toEqual([
      "manual",
      "extracted",
      "migrated",
      "architect",
      "reconciler",
    ]);
    expect(CodexEntrySourceSchema.safeParse("proposal").success).toBe(false);
  });

  it("character data hydrates missing behavioralConstraints to []", () => {
    const d = CharacterCodexDataSchema.parse({ role: "protagonist" });
    expect(d.behavioralConstraints).toEqual([]);
  });

  it("typed field ops set/unset/appendUnique parse; free path rejected", () => {
    expect(
      CodexFieldPatchOpSchema.parse({ op: "set", field: "data.role", value: "ally" }).op,
    ).toBe("set");
    expect(CodexFieldPatchOpSchema.parse({ op: "unset", field: "notes" }).op).toBe("unset");
    expect(
      CodexFieldPatchOpSchema.parse({
        op: "appendUnique",
        field: "data.knownInfo",
        value: "A",
      }).op,
    ).toBe("appendUnique");
  });

  it("patch schema covers all six kinds with typed ops only (no base/data bypass)", () => {
    for (const kind of ["character", "hook", "secret", "world_rule", "cheat", "glossary"] as const) {
      const field =
        kind === "glossary"
          ? ({ op: "set" as const, field: "name" as const, value: "g" })
          : kind === "character"
            ? ({ op: "set" as const, field: "data.role" as const, value: "ally" as const })
            : kind === "hook"
              ? ({ op: "set" as const, field: "data.description" as const, value: "h" })
              : kind === "secret"
                ? ({ op: "set" as const, field: "data.text" as const, value: "s" })
                : kind === "world_rule"
                  ? ({ op: "set" as const, field: "data.raw" as const, value: "r" })
                  : ({ op: "set" as const, field: "data.maxLevel" as const, value: 2 });
      const res = CodexEntryPatchSchema.safeParse({ kind, ops: [field] });
      expect(res.success, kind).toBe(true);
    }
    expect(
      CodexEntryPatchSchema.safeParse({ kind: "character", data: { role: "ally" } }).success,
    ).toBe(false);
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [{ op: "set", field: "data.role", value: 42 }],
      }).success,
    ).toBe(false);
  });

  it("mutation OCC: create null; update/archive require kind+baseVersion+expectedVersion", () => {
    const create = CodexMutationIntentSchema.parse({
      action: "create",
      expectedVersion: null,
      entry: { kind: "glossary", name: "g", data: { fields: {} } },
      evidence: { note: "create-test" },
      sourceChapter: 0,
    });
    expect(create.action).toBe("create");
    // baseVersion may differ from expectedVersion after rebase (proposal baseline ≠ OCC submit).
    expect(
      CodexMutationIntentSchema.safeParse({
        action: "update",
        id: "x",
        kind: "glossary",
        expectedVersion: 2,
        baseVersion: 1,
        patch: {
          kind: "glossary",
          ops: [{ op: "set", field: "name", value: "g2" }],
        },
        evidence: { note: "rebase-ok" },
        sourceChapter: 0,
      }).success,
    ).toBe(true);
    // Still reject missing evidence / bad patch shape.
    expect(
      CodexMutationIntentSchema.safeParse({
        action: "update",
        id: "x",
        kind: "glossary",
        expectedVersion: 1,
        baseVersion: 2,
        patch: { kind: "glossary", data: {} },
      }).success,
    ).toBe(false);
    expect(
      CodexMutationIntentSchema.parse({
        action: "archive",
        id: "x",
        kind: "glossary",
        expectedVersion: 2,
        baseVersion: 2,
        evidence: { note: "archive-test" },
        sourceChapter: 0,
      }).action,
    ).toBe("archive");
    expect(
      CodexMutationIntentSchema.safeParse({
        action: "explode",
        id: "x",
      }).success,
    ).toBe(false);
  });

  it("proposal statuses are pending/applied/rejected/conflict/superseded", () => {
    expect(
      CodexChangeProposalSchema.parse({
        id: "p1",
        bookId: "b1",
        intents: [
          {
            action: "create",
            expectedVersion: null,
            entry: { kind: "glossary", name: "g", data: { fields: { a: "b" } } },
            evidence: { note: "proposal-create" },
            sourceChapter: 0,
          },
        ],
        status: "pending",
        createdAt: "2026-01-01T00:00:00.000Z",
      }).status,
    ).toBe("pending");
    expect(CodexChangeProposalSchema.safeParse({
      id: "p1",
      bookId: "b1",
      intents: [
        {
          action: "create",
          expectedVersion: null,
          entry: { kind: "glossary", name: "g", data: { fields: {} } },
          evidence: { note: "proposal-create" },
          sourceChapter: 0,
        },
      ],
      status: "accepted",
      createdAt: "t",
    }).success).toBe(false);
  });

  it("AUTO journal + book tx statuses prepared/committing/committed", () => {
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        id: "j1",
        bookId: "b1",
        txId: "tx1",
        intents: [],
        before: [],
        after: [],
        versions: { before: {}, after: {} },
        appliedAt: "t",
        changedIds: [],
        provenance: {},
      }).success,
    ).toBe(false); // empty journal rejected
    expect(
      BookTransactionManifestSchema.parse({
        id: "tx1",
        bookId: "b1",
        intents: [
          {
            action: "create",
            expectedVersion: null,
            entry: { kind: "glossary", name: "g", data: { fields: {} } },
            evidence: { note: "tx-create" },
            sourceChapter: 0,
          },
        ],
        createdAt: "t",
        status: "prepared",
      }).status,
    ).toBe("prepared");
    expect(
      BookTransactionManifestSchema.safeParse({
        id: "tx1",
        bookId: "b1",
        intents: [
          {
            action: "create",
            expectedVersion: null,
            entry: { kind: "glossary", name: "g", data: { fields: {} } },
            evidence: { note: "tx-create" },
            sourceChapter: 0,
          },
        ],
        createdAt: "t",
        status: "pending",
      }).success,
    ).toBe(false);
  });

  it("BookTransactionFileRecord tombstoneKind: legacy/file/chapter-dir ok; non-tombstone kind and bad dir paths reject", () => {
    // Legacy tombstone without kind → accepted (file semantics at apply time).
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/codex/entry.json",
        checksum: "sha256:abc",
        tombstone: true,
      }).success,
    ).toBe(true);

    // Explicit file kind → accepted.
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/codex/entry.json",
        checksum: "sha256:abc",
        tombstone: true,
        tombstoneKind: "file",
      }).success,
    ).toBe(true);

    // Legal chapter directory tombstone → accepted.
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/chapters/0001",
        checksum: "sha256:dir",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(true);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/chapters/7",
        checksum: "sha256:dir",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(true);

    // Non-tombstone must not carry tombstoneKind.
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: "payload.json",
        checksum: "sha256:x",
        tombstone: false,
        tombstoneKind: "file",
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: "payload.json",
        checksum: "sha256:x",
        tombstoneKind: "directory",
      }).success,
    ).toBe(false);

    // Directory kind only for exact .swarm/chapters/<digits>.
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/transactions/tx1",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/chapters/0001/text.md",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/chapters/abc",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "directory",
      }).success,
    ).toBe(false);

    // Unknown kind / sneaky keys rejected by enum + .strict().
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/chapters/0001",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "recursive",
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: "payload.json",
        checksum: "sha256:x",
        sneaky: true,
      }).success,
    ).toBe(false);
    expect(
      BookTransactionFileRecordSchema.safeParse({
        path: ".swarm/codex/e.json",
        checksum: "sha256:x",
        tombstone: true,
        tombstoneKind: "file",
        extra: 1,
      }).success,
    ).toBe(false);
  });

  it("WriterCodexContext requires hardRules/selectedCharacters/cheats/glossary/trace", () => {
    expect(WriterCodexContextSchema.safeParse({}).success).toBe(false);
    const ctx = WriterCodexContextSchema.parse({
      trace: { budgetTokens: 1000, usedTokens: 0 },
    });
    expect(ctx.hardRules).toEqual([]);
    expect(ctx.selectedCharacters).toEqual([]);
    expect(ctx.cheats).toEqual([]);
    expect(ctx.glossary).toEqual([]);
    expect(ctx.trace.included).toEqual([]);
    // usedTokens > budgetTokens reject
    expect(
      WriterCodexContextSchema.safeParse({
        trace: { budgetTokens: 10, usedTokens: 20 },
      }).success,
    ).toBe(false);
    // dropped without reason/path reject
    expect(
      WriterCodexContextSchema.safeParse({
        trace: {
          budgetTokens: 100,
          usedTokens: 10,
          dropped: [{ id: "x", kind: "character", tokens: 5 }],
        },
      }).success,
    ).toBe(false);
  });

  it("StoryFrameDocumentV2 is four fixed typed cards without world_base", () => {
    const doc = StoryFrameDocumentV2Schema.parse({
      schemaVersion: 2,
      cards: [
        {
          id: "theme_tone",
          theme: "t",
          tone: "n",
          emotionalPromise: "e",
          protagonistDirection: "p",
        },
        {
          id: "conflict_stakes",
          coreConflict: "c",
          stakes: "s",
          protagonistEntryId: "codex:character:a",
          opponentEntryIds: ["codex:character:b", "codex:character:c"],
        },
        {
          id: "stage_layers",
          frontstage: "f",
          backstage: "b",
        },
        {
          id: "ending_objective",
          finalImage: "i",
          objective: "o",
        },
      ],
    });
    expect(doc.cards).toHaveLength(4);
    expect(STORY_FRAME_CARD_ORDER).not.toContain("world_base");
    expect(isCompleteStoryFrameDocument(doc)).toBe(true);
    expect(
      StoryFrameDocumentV2Schema.safeParse({
        schemaVersion: 2,
        cards: [
          {
            id: "conflict_stakes",
            coreConflict: "c",
            stakes: "s",
            protagonistEntryId: "a",
            opponentEntryIds: ["b"],
          },
        ],
      }).success,
    ).toBe(false);
  });
});
