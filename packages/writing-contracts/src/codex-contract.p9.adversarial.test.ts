import { describe, expect, it } from "vitest";
import {
  CheatCodexDataSchema,
  CharacterCodexDataSchema,
  CodexBatchErrorSchema,
  CodexEntryInputSchema,
  CodexEntrySchema,
  CodexReadinessBlockerSchema,
  SecretCodexDataSchema,
} from "./codex.js";
import { CodexEntryPatchSchema } from "./codex-patch.js";
import {
  BookTransactionManifestSchema,
  CodexAutoJournalEntrySchema,
  CodexMutationIntentSchema,
  CodexOpSchema,
  CodexProposalFieldDeltaSchema,
} from "./codex-mutation.js";
import { FoundationDraftSchema } from "./foundation-draft.js";
import { StoryFramePartialDocumentSchema } from "./story-frame.js";
import { WriterCodexTraceSchema } from "./writer-codex-context.js";

const KINDS = [
  "character",
  "hook",
  "secret",
  "world_rule",
  "cheat",
  "glossary",
] as const;

describe("P9 Contract adversarial invariants", () => {
  it("supports typed common set and append-unique fields for all six kinds", () => {
    for (const kind of KINDS) {
      const result = CodexEntryPatchSchema.safeParse({
        kind,
        ops: [
          { op: "set", field: "aliases", value: ["alias-a"] },
          { op: "set", field: "tags", value: ["tag-a"] },
          { op: "set", field: "revealChapter", value: 3 },
          { op: "set", field: "visibilityRange", value: [1, 9] },
          {
            op: "set",
            field: "links",
            value: [{ targetId: "codex:character:a", role: "knows" }],
          },
          { op: "set", field: "legacyKeys", value: ["legacy/a"] },
          { op: "appendUnique", field: "aliases", value: "alias-b" },
          { op: "appendUnique", field: "tags", value: "tag-b" },
          {
            op: "appendUnique",
            field: "links",
            value: { targetId: "codex:character:b", role: "opposes" },
          },
          { op: "appendUnique", field: "legacyKeys", value: "legacy/b" },
        ],
      });
      expect(result.success, `${kind}: ${result.success ? "" : result.error.message}`).toBe(true);
    }
  });

  it("supports exact nested progress paths and rejects extra operation/value keys", () => {
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [
          {
            op: "set",
            field: "data.growthArc.currentStage",
            value: "acceptance",
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [{ op: "set", field: "data.role", value: "ally", sneaky: true }],
      }).success,
    ).toBe(false);
    expect(
      CodexEntryPatchSchema.safeParse({
        kind: "character",
        ops: [
          {
            op: "set",
            field: "links",
            value: [{ targetId: "codex:character:a", role: "knows", sneaky: true }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("keeps canonical entries strict at the root and nested envelope", () => {
    const base = {
      id: "codex:character:a",
      kind: "character" as const,
      name: "A",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      data: { role: "ally" as const },
    };
    expect(CodexEntrySchema.safeParse({ ...base, sneaky: true }).success).toBe(false);
    expect(
      CodexEntrySchema.safeParse({
        ...base,
        links: [{ targetId: "codex:character:b", role: "knows", sneaky: true }],
      }).success,
    ).toBe(false);
    expect(
      CharacterCodexDataSchema.safeParse({
        role: "ally",
        voice: { sentenceLength: "short", sneaky: true },
      }).success,
    ).toBe(false);
    expect(
      CharacterCodexDataSchema.safeParse({
        role: "ally",
        growthArc: {
          initialFlaw: "fear",
          currentStage: "denial",
          sneaky: true,
        },
      }).success,
    ).toBe(false);
    expect(
      CodexEntryInputSchema.safeParse({
        kind: "glossary",
        name: "g",
        data: { fields: {} },
        sneaky: true,
      }).success,
    ).toBe(false);
    expect(
      CodexBatchErrorSchema.safeParse({
        code: "schema",
        message: "bad",
        sneaky: true,
      }).success,
    ).toBe(false);
    expect(
      CodexReadinessBlockerSchema.safeParse({
        code: "generation_blocked",
        message: "blocked",
        sneaky: true,
      }).success,
    ).toBe(false);
  });

  it("enforces canonical cheat progress at or below maxLevel", () => {
    expect(
      CheatCodexDataSchema.safeParse({
        cheatType: "system",
        maxLevel: 3,
        currentLevel: 3,
      }).success,
    ).toBe(true);
    expect(
      CheatCodexDataSchema.safeParse({
        cheatType: "system",
        maxLevel: 3,
        currentLevel: 4,
      }).success,
    ).toBe(false);
  });

  it("requires an explicit reveal schedule whenever a secret is author-approved", () => {
    const base = {
      text: "hidden truth",
      secretKind: "identity" as const,
      status: "hidden" as const,
      authorApproved: true,
    };
    expect(SecretCodexDataSchema.safeParse(base).success).toBe(false);
    expect(
      SecretCodexDataSchema.safeParse({ ...base, revealSchedule: "   " }).success,
    ).toBe(false);
    expect(
      SecretCodexDataSchema.safeParse({ ...base, revealSchedule: "reveal in volume 2" }).success,
    ).toBe(true);
  });

  it("FoundationDraftSchema is a transforming V1/V2 union, not a boolean custom guard", () => {
    const parsed = FoundationDraftSchema.parse({
      schemaVersion: 2,
      story_frame: "story",
      volume_map: "volume",
      codex_entries: [
        {
          id: "codex:character:a",
          kind: "character",
          name: "A",
          data: { role: "protagonist" },
        },
      ],
      pending_hooks: "hooks",
    });
    expect("schemaVersion" in parsed ? parsed.schemaVersion : undefined).toBe(2);
    if ("schemaVersion" in parsed && parsed.schemaVersion === 2) {
      const character = parsed.codex_entries[0];
      expect(character?.kind).toBe("character");
      if (character?.kind === "character") {
        expect(character.data.behavioralConstraints).toEqual([]);
      }
    }
  });

  it("requires provenance on every mutation intent and keeps operation envelopes strict", () => {
    const create = {
      action: "create" as const,
      expectedVersion: null,
      entry: {
        id: "codex:glossary:g",
        kind: "glossary" as const,
        name: "g",
        data: { fields: {} },
      },
    };
    expect(CodexMutationIntentSchema.safeParse(create).success).toBe(false);
    expect(
      CodexMutationIntentSchema.safeParse({
        ...create,
        evidence: { note: "chapter evidence" },
        sourceChapter: 2,
      }).success,
    ).toBe(true);
    expect(
      CodexOpSchema.safeParse({
        type: "upsert",
        expectedVersion: null,
        entry: create.entry,
        sneaky: true,
      }).success,
    ).toBe(false);
  });

  it("keeps proposal, journal, and transaction nested records strict and non-empty", () => {
    expect(
      CodexProposalFieldDeltaSchema.safeParse({
        field: "data.currentState",
        base: "old",
        proposed: "new",
      }).success,
    ).toBe(false);
    expect(
      CodexProposalFieldDeltaSchema.safeParse({
        field: "data.currentState",
        evidence: "chapter text",
      }).success,
    ).toBe(false);
    expect(
      CodexProposalFieldDeltaSchema.safeParse({
        field: "data.currentState",
        base: undefined,
        proposed: undefined,
        evidence: "chapter text",
      }).success,
    ).toBe(false);
    expect(
      CodexProposalFieldDeltaSchema.safeParse({
        field: "data.currentState",
        base: null,
        proposed: "new",
        evidence: "chapter text",
      }).success,
    ).toBe(true);

    const entry = {
      id: "codex:glossary:g",
      kind: "glossary" as const,
      name: "g",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      data: { fields: {} },
    };
    const intent = {
      action: "update" as const,
      id: entry.id,
      kind: "glossary" as const,
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "glossary" as const,
        ops: [{ op: "set" as const, field: "name" as const, value: "g2" }],
      },
      evidence: { note: "explicit text" },
      sourceChapter: 2,
    };
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        id: "j1",
        bookId: "b1",
        txId: "tx1",
        intents: [intent],
        before: [entry],
        after: [{ ...entry, name: "g2", version: 2 }],
        versions: { before: { [entry.id]: 1 }, after: { [entry.id]: 2 }, sneaky: true },
        appliedAt: "2026-01-01T00:00:00.000Z",
        changedIds: [entry.id],
        provenance: { source: "reconciler" },
      }).success,
    ).toBe(false);
    expect(
      BookTransactionManifestSchema.safeParse({
        id: "tx1",
        bookId: "b1",
        intents: [intent],
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "prepared",
        files: [{ path: "entry.json", checksum: "abc", sneaky: true }],
      }).success,
    ).toBe(false);
    expect(
      BookTransactionManifestSchema.safeParse({
        id: "tx-empty-committing",
        bookId: "b1",
        intents: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "committing",
        files: [],
      }).success,
    ).toBe(false);
    expect(
      BookTransactionManifestSchema.safeParse({
        id: "tx-committing",
        bookId: "b1",
        intents: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "committing",
        files: [{ path: "snapshot.json", checksum: "sha256:abc" }],
      }).success,
    ).toBe(true);
  });

  it("requires AUTO journal before/after/version records to correspond exactly once", () => {
    const before = {
      id: "codex:glossary:g",
      kind: "glossary" as const,
      name: "g",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      data: { fields: {} },
    };
    const after = { ...before, name: "g2", version: 2 };
    const extra = {
      ...before,
      id: "codex:glossary:extra",
      name: "extra",
    };
    const journal = {
      id: "journal:1",
      bookId: "book:1",
      txId: "tx:1",
      intents: [
        {
          action: "update" as const,
          id: before.id,
          kind: "glossary" as const,
          expectedVersion: 1,
          baseVersion: 1,
          patch: {
            kind: "glossary" as const,
            ops: [{ op: "set" as const, field: "name" as const, value: "g2" }],
          },
          evidence: { note: "chapter evidence" },
          sourceChapter: 2,
        },
      ],
      before: [before],
      after: [after],
      versions: { before: { [before.id]: 1 }, after: { [before.id]: 2 } },
      appliedAt: "2026-01-01T00:00:00.000Z",
      changedIds: [before.id],
      provenance: { source: "reconciler" as const },
    };

    expect(CodexAutoJournalEntrySchema.safeParse(journal).success).toBe(true);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        before: [before, before],
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        after: [after, after],
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        before: [before, extra],
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        after: [after, { ...extra, version: 2 }],
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        versions: { before: { [before.id]: 9 }, after: { [before.id]: 2 } },
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        after: [{ ...after, version: 1 }],
        versions: { before: { [before.id]: 1 }, after: { [before.id]: 1 } },
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        intents: [{ ...journal.intents[0]!, id: extra.id }],
      }).success,
    ).toBe(false);
    expect(
      CodexAutoJournalEntrySchema.safeParse({
        ...journal,
        intents: [{ ...journal.intents[0]!, expectedVersion: 2 }],
      }).success,
    ).toBe(false);
  });

  it("types partial Story Frame cards by card id and enforces canonical order", () => {
    expect(
      StoryFramePartialDocumentSchema.safeParse({
        schemaVersion: 2,
        incomplete: true,
        cards: [{ id: "theme_tone", theme: "observed" }],
      }).success,
    ).toBe(true);
    expect(
      StoryFramePartialDocumentSchema.safeParse({
        schemaVersion: 2,
        incomplete: true,
        cards: [{ id: "theme_tone", objective: "wrong card field" }],
      }).success,
    ).toBe(false);
    expect(
      StoryFramePartialDocumentSchema.safeParse({
        schemaVersion: 2,
        incomplete: true,
        cards: [
          { id: "conflict_stakes", coreConflict: "out of order" },
          { id: "theme_tone", theme: "late" },
        ],
      }).success,
    ).toBe(false);
  });

  it("types Writer trace records by Codex kind and rejects incomplete dropped records", () => {
    expect(
      WriterCodexTraceSchema.safeParse({
        budgetTokens: 100,
        usedTokens: 10,
        included: [{ id: "x", kind: "not-a-codex-kind", tokens: 10 }],
      }).success,
    ).toBe(false);
    expect(
      WriterCodexTraceSchema.safeParse({
        budgetTokens: 100,
        usedTokens: 0,
        dropped: [
          {
            id: "codex:character:a",
            kind: "character",
            tokens: 10,
            reason: "budget",
          },
        ],
      }).success,
    ).toBe(false);
  });
});
