import { describe, expect, it } from "vitest";
import {
  CodexMutationIntentSchema,
  SecretCodexEntrySchema,
  type SecretClue,
  type SecretCodexEntry,
} from "@muses/writing-contracts";
import {
  AuthorClueIdentityConflictError,
  buildAuthorClueAppendIntent,
  buildAuthorSecretCreateIntent,
} from "../index.js";
import { planCodexMutationBatch } from "./fs-codex-store.js";

function secretEntry(input: {
  readonly id: string;
  readonly runtimeId?: string;
  readonly status?: "draft" | "active" | "archived";
  readonly version?: number;
  readonly clues?: readonly SecretClue[];
}): SecretCodexEntry {
  return SecretCodexEntrySchema.parse({
    id: input.id,
    kind: "secret",
    name: `Secret ${input.id}`,
    version: input.version ?? 3,
    aliases: [],
    tags: [],
    status: input.status ?? "active",
    links: [],
    source: input.runtimeId === undefined ? "manual" : "migrated",
    sourceChapter: 2,
    legacyKeys: input.runtimeId === undefined ? [] : [`secrets/${input.runtimeId}`],
    createdAt: "2026-07-20T00:00:00.000Z",
    updatedAt: "2026-07-20T00:00:00.000Z",
    data: {
      text: "The hidden truth",
      secretKind: "other",
      status: "hidden",
      clues: [...(input.clues ?? [])],
      revealChapter: 12,
      authorApproved: true,
      revealSchedule: "第12章揭晓",
    },
  });
}

describe("buildAuthorSecretCreateIntent", () => {
  it("builds an author-approved manual secret create intent", () => {
    const result = buildAuthorSecretCreateIntent(
      { text: "  凶手是管家老周  ", revealChapter: 12, kind: "culprit" },
      { secretId: "codex:secret:manual-1", sourceChapter: 7 },
    );

    expect(result.secretId).toBe("codex:secret:manual-1");
    expect(result.intent.action).toBe("create");
    expect(result.intent.expectedVersion).toBeNull();
    expect(result.intent.sourceChapter).toBe(7);
    expect(result.intent.evidence.note.trim()).not.toBe("");
    expect(result.intent.entry).toMatchObject({
      id: "codex:secret:manual-1",
      kind: "secret",
      name: "凶手是管家老周",
      source: "manual",
      sourceChapter: 7,
      revealChapter: 12,
      data: {
        text: "  凶手是管家老周  ",
        secretKind: "culprit",
        status: "hidden",
        clues: [],
        revealChapter: 12,
        authorApproved: true,
        revealSchedule: "第12章揭晓",
      },
    });
    expect(CodexMutationIntentSchema.parse(result.intent)).toEqual(result.intent);
  });

  it("defaults secretKind to other and truncates the derived name", () => {
    const text = `  ${"谜".repeat(45)}  `;
    const result = buildAuthorSecretCreateIntent(
      { text, revealChapter: 20 },
      { secretId: "codex:secret:manual-2", sourceChapter: 0 },
    );

    expect(result.intent.entry.name).toBe("谜".repeat(40));
    expect(result.intent.entry.data.secretKind).toBe("other");
    expect(result.intent.entry.data.text).toBe(text);
  });

  it("rejects blank text and schema-invalid chapter values", () => {
    expect(() =>
      buildAuthorSecretCreateIntent(
        { text: "   ", revealChapter: 12 },
        { secretId: "codex:secret:blank", sourceChapter: 1 },
      ),
    ).toThrow("buildAuthorSecretCreateIntent: text must be non-blank");
    expect(() =>
      buildAuthorSecretCreateIntent(
        { text: "truth", revealChapter: -1 },
        { secretId: "codex:secret:bad-reveal", sourceChapter: 1 },
      ),
    ).toThrow();
    expect(() =>
      buildAuthorSecretCreateIntent(
        { text: "truth", revealChapter: 2 },
        { secretId: "codex:secret:bad-source", sourceChapter: -1 },
      ),
    ).toThrow();
  });
});

describe("buildAuthorClueAppendIntent", () => {
  it("resolves a Codex-native secret and emits a typed appendUnique patch", () => {
    const target = secretEntry({ id: "codex:secret:native-1", version: 4 });
    const result = buildAuthorClueAppendIntent(
      {
        secretId: "codex:secret:native-1",
        text: "鞋印方向不对",
        plantedChapter: 3,
        misleading: false,
      },
      { clueId: "clue-native-1", sourceChapter: 7, entries: [target] },
    );

    expect(result.clue).toEqual({
      id: "clue-native-1",
      text: "鞋印方向不对",
      plantedChapter: 3,
    });
    expect(result.targetEntryId).toBe("codex:secret:native-1");
    expect(result.intent).toMatchObject({
      action: "update",
      id: "codex:secret:native-1",
      kind: "secret",
      expectedVersion: 4,
      baseVersion: 4,
      patch: {
        kind: "secret",
        ops: [
          {
            op: "appendUnique",
            field: "data.clues",
            value: result.clue,
          },
        ],
      },
      sourceChapter: 7,
    });
    expect(result.intent.evidence.note.trim()).not.toBe("");
    expect(CodexMutationIntentSchema.parse(result.intent)).toEqual(result.intent);
  });

  it("resolves a migrated runtime id to its canonical entry id", () => {
    const target = secretEntry({
      id: "codex:secret:migrated-1",
      runtimeId: "legacy-secret-1",
      version: 6,
    });
    const result = buildAuthorClueAppendIntent(
      {
        secretId: "legacy-secret-1",
        text: "时钟停在午夜",
        plantedChapter: 5,
        misleading: true,
      },
      { clueId: "clue-migrated-1", sourceChapter: 8, entries: [target] },
    );

    expect(result.targetEntryId).toBe("codex:secret:migrated-1");
    expect(result.clue).toEqual({
      id: "clue-migrated-1",
      text: "时钟停在午夜",
      plantedChapter: 5,
      misleading: true,
    });
    expect(result.intent.id).toBe("codex:secret:migrated-1");
  });

  it("emits a planner-accepted no-op when the same clue id and payload are retried", () => {
    const existingClue: SecretClue = {
      id: "clue-retry",
      text: "门闩从内侧落下",
      plantedChapter: 4,
      misleading: true,
    };
    const target = secretEntry({
      id: "codex:secret:retry",
      version: 5,
      clues: [existingClue],
    });
    const result = buildAuthorClueAppendIntent(
      {
        secretId: target.id,
        text: existingClue.text,
        plantedChapter: existingClue.plantedChapter,
        misleading: true,
      },
      { clueId: existingClue.id, sourceChapter: 8, entries: [target] },
    );

    expect(result.clue).toEqual(existingClue);
    const plan = planCodexMutationBatch(
      [target],
      [result.intent],
      "manual",
      "2026-07-20T01:00:00.000Z",
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) throw new Error(plan.error.message);
    expect(plan.changedIds).toEqual([]);
    expect(plan.transitions).toEqual([]);
    expect(plan.finalEntries).toEqual([target]);
  });

  it("fails with a stable typed error when a clue id is reused with new payload", () => {
    const existingClue: SecretClue = {
      id: "clue-conflict",
      text: "旧伏笔",
      plantedChapter: 2,
    };
    const target = secretEntry({
      id: "codex:secret:conflict",
      clues: [existingClue],
    });

    let caught: unknown;
    try {
      buildAuthorClueAppendIntent(
        { secretId: target.id, text: "新伏笔", plantedChapter: 3 },
        { clueId: existingClue.id, sourceChapter: 8, entries: [target] },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AuthorClueIdentityConflictError);
    expect(caught).toMatchObject({
      code: "clue_id_conflict",
      clueId: "clue-conflict",
      targetEntryId: "codex:secret:conflict",
      message: "clue id conflict: clue-conflict on secret codex:secret:conflict",
    });
    expect(target.data.clues).toEqual([existingClue]);
  });

  it("excludes archived mappings and reports an unknown secret stably", () => {
    const archived = secretEntry({
      id: "codex:secret:archived",
      runtimeId: "legacy-archived",
      status: "archived",
    });

    expect(() =>
      buildAuthorClueAppendIntent(
        { secretId: "legacy-archived", text: "clue", plantedChapter: 1 },
        { clueId: "clue-archived", sourceChapter: 2, entries: [archived] },
      ),
    ).toThrow("unknown secretId: legacy-archived");
  });

  it("reports ambiguous runtime-id mappings stably", () => {
    const first = secretEntry({
      id: "codex:secret:first",
      runtimeId: "legacy-duplicate",
    });
    const second = secretEntry({
      id: "codex:secret:second",
      runtimeId: "legacy-duplicate",
    });

    expect(() =>
      buildAuthorClueAppendIntent(
        { secretId: "legacy-duplicate", text: "clue", plantedChapter: 1 },
        { clueId: "clue-duplicate", sourceChapter: 2, entries: [first, second] },
      ),
    ).toThrow("ambiguous secretId: legacy-duplicate");
  });

  it("rejects blank text and schema-invalid chapter values", () => {
    const target = secretEntry({ id: "codex:secret:validation" });
    expect(() =>
      buildAuthorClueAppendIntent(
        { secretId: target.id, text: "\t", plantedChapter: 1 },
        { clueId: "clue-blank", sourceChapter: 2, entries: [target] },
      ),
    ).toThrow("buildAuthorClueAppendIntent: text must be non-blank");
    expect(() =>
      buildAuthorClueAppendIntent(
        { secretId: target.id, text: "clue", plantedChapter: -1 },
        { clueId: "clue-bad-planted", sourceChapter: 2, entries: [target] },
      ),
    ).toThrow();
    expect(() =>
      buildAuthorClueAppendIntent(
        { secretId: target.id, text: "clue", plantedChapter: 1 },
        { clueId: "clue-bad-source", sourceChapter: -1, entries: [target] },
      ),
    ).toThrow();
  });
});
