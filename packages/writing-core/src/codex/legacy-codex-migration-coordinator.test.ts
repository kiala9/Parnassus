import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CharacterSchema,
  emptyRuntimeState,
  type CodexReadinessBlocker,
  type RuntimeState,
} from "@muses/writing-contracts";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import {
  codexHistoryRelativePath,
} from "./book-transaction-file-plan.js";
import {
  BookTransactionManifestStore,
  type BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";
import {
  CODEX_MIGRATION_META_RELATIVE_PATH,
  CodexMigrationMetaStore,
} from "./codex-migration-meta.js";
import { CodexStore } from "./fs-codex-store.js";
import {
  ensureLegacyCodexMigration,
  legacyCodexMigrationAttemptTransitions,
  serializeLegacyCodexMigrationArchive,
  serializeLegacyCodexMigrationMeta,
  type EnsureLegacyCodexMigrationInput,
} from "./legacy-codex-migration-coordinator.js";
import {
  planLegacyCodexMigration,
  type PlanLegacyCodexMigrationResult,
} from "./legacy-codex-migration.js";

const NOW = "2026-07-20T00:00:00.000Z";
const BOOK_ID = "book-legacy-uow";
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "muses-legacy-codex-uow-"));
  roots.push(root);
  return root;
}

function stateWithCharacter(): RuntimeState {
  const state = emptyRuntimeState();
  state.characters = [
    CharacterSchema.parse({
      id: "lin",
      name: "林",
      role: "ally",
      aliases: ["小林"],
      tags: ["outer"],
    }),
  ];
  return state;
}

function realInput(
  root: string,
  state: RuntimeState,
  codexStore = CodexStore.load(root),
): EnsureLegacyCodexMigrationInput {
  const manifestStore = new BookTransactionManifestStore({
    bookRoot: root,
    expectedBookId: BOOK_ID,
    now: () => NOW,
  });
  return {
    bookRoot: root,
    bookId: BOOK_ID,
    foundationVersion: 2,
    state,
    codexStore,
    coordinator: new BookTransactionCoordinator(manifestStore),
    now: NOW,
  };
}

function transactionStub(): ReturnType<BookTransactionCoordinator["execute"]> {
  return {
    manifest: { status: "committed" },
    resumed: false,
  } as ReturnType<BookTransactionCoordinator["execute"]>;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("ensureLegacyCodexMigration", () => {
  it("commits a ready mutation, canonical entry history, archive, and meta in one UoW", () => {
    const root = makeRoot();
    const codexStore = CodexStore.load(root);
    const before = codexStore.create({
      id: "codex:character:lin",
      kind: "character",
      name: "林",
      aliases: [],
      tags: [],
      source: "extracted",
      sourceChapter: 0,
      legacyKeys: [],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const reloadSpy = vi.spyOn(codexStore, "reloadFromDisk");

    const result = ensureLegacyCodexMigration(
      realInput(root, stateWithCharacter(), codexStore),
    );

    expect(result.attemptPlan.outcome).toBe("ready");
    expect(result.attemptPlan.mutationPlan?.ok).toBe(true);
    expect(result.plan.outcome).toBe("already_complete");
    expect(result.meta.status).toBe("complete");
    expect(result.meta).not.toBe(result.attemptPlan.meta);
    expect(result.readyForGeneration).toBe(true);
    expect(reloadSpy).toHaveBeenCalledOnce();
    expect(codexStore.get(before.id)).toMatchObject({
      version: 2,
      aliases: ["小林"],
      tags: ["outer"],
    });

    const historyPath = join(
      root,
      ...codexHistoryRelativePath(before.id, before.version).split("/"),
    );
    expect(JSON.parse(readFileSync(historyPath, "utf8"))).toEqual(before);
    expect(existsSync(join(root, ...result.attemptPlan.archiveRef.split("/")))).toBe(
      true,
    );
    expect(result.transaction?.manifest.files.at(-1)?.path).toBe(
      CODEX_MIGRATION_META_RELATIVE_PATH,
    );
  });

  it("ready with zero transitions still commits archive and meta", () => {
    const root = makeRoot();
    const result = ensureLegacyCodexMigration(realInput(root, emptyRuntimeState()));

    expect(result.attemptPlan.outcome).toBe("ready");
    expect(result.attemptPlan.intents).toEqual([]);
    expect(result.transaction?.manifest.files.map((file) => file.path)).toEqual([
      result.attemptPlan.archiveRef,
      CODEX_MIGRATION_META_RELATIVE_PATH,
    ]);
    expect(new CodexMigrationMetaStore({ bookRoot: root }).load()).toEqual(
      result.meta,
    );
  });

  it("persists needs_input archive + meta and returns blockers without throwing", () => {
    const root = makeRoot();
    const malformed = { not: "runtime-state" } as unknown as RuntimeState;

    const result = ensureLegacyCodexMigration(realInput(root, malformed));

    expect(result.attemptPlan.outcome).toBe("needs_input");
    expect(result.plan.outcome).toBe("needs_input");
    expect(result.meta.status).toBe("needs_input");
    expect(result.readyForGeneration).toBe(false);
    expect(result.readinessBlockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "schema" }),
      ]),
    );
    expect(result.transaction?.manifest.files.map((file) => file.path)).toEqual([
      result.attemptPlan.archiveRef,
      CODEX_MIGRATION_META_RELATIVE_PATH,
    ]);
  });

  it("already_complete skips execute", () => {
    const root = makeRoot();
    const state = emptyRuntimeState();
    ensureLegacyCodexMigration(realInput(root, state));
    const codexStore = CodexStore.load(root);
    const execute = vi.fn();

    const result = ensureLegacyCodexMigration({
      ...realInput(root, state, codexStore),
      coordinator: { execute },
    });

    expect(result.attemptPlan.outcome).toBe("already_complete");
    expect(result.transactionId).toBeNull();
    expect(result.transaction).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });

  it("already_complete reloads a stale holder after a prior crash committed files", () => {
    const root = makeRoot();
    const state = stateWithCharacter();
    const staleStore = CodexStore.load(root);
    ensureLegacyCodexMigration(realInput(root, state));
    expect(staleStore.get("codex:character:lin")).toBeNull();
    const reloadSpy = vi.spyOn(staleStore, "reloadFromDisk");
    const execute = vi.fn();

    const result = ensureLegacyCodexMigration({
      ...realInput(root, state, staleStore),
      coordinator: { execute },
    });

    expect(result.attemptPlan.outcome).toBe("already_complete");
    expect(result.plan.outcome).toBe("already_complete");
    expect(execute).not.toHaveBeenCalled();
    expect(reloadSpy).toHaveBeenCalledOnce();
    expect(staleStore.get("codex:character:lin")).not.toBeNull();
    expect(result.readyForGeneration).toBe(true);
  });

  it("complete meta with blockers cannot report ready", () => {
    const root = makeRoot();
    const state = emptyRuntimeState();
    const first = ensureLegacyCodexMigration(realInput(root, state));
    new CodexMigrationMetaStore({ bookRoot: root }).save({
      ...first.meta,
      blockers: [{ code: "manual_block", message: "author input required" }],
    });
    const execute = vi.fn();

    const result = ensureLegacyCodexMigration({
      ...realInput(root, state),
      coordinator: { execute },
    });

    expect(result.attemptPlan.outcome).toBe("already_complete");
    expect(result.meta.status).toBe("complete");
    expect(result.meta.blockers).toHaveLength(1);
    expect(result.readinessBlockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "manual_block" }),
      ]),
    );
    expect(result.readyForGeneration).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it("fresh replan becoming needs_input fails readiness closed", () => {
    const root = makeRoot();
    const realStore = CodexStore.load(root);
    let reloaded = false;
    const blocker: CodexReadinessBlocker = {
      code: "generation_blocked",
      message: "appeared after reload",
    };
    const codexStore: EnsureLegacyCodexMigrationInput["codexStore"] = {
      list: () => realStore.list(),
      listReadinessBlockers: () => (reloaded ? [blocker] : []),
      reloadFromDisk: () => {
        realStore.reloadFromDisk();
        reloaded = true;
      },
    };

    const result = ensureLegacyCodexMigration({
      ...realInput(root, emptyRuntimeState()),
      codexStore,
    });

    expect(result.attemptPlan.outcome).toBe("ready");
    expect(result.meta.status).toBe("complete");
    expect(result.plan.outcome).toBe("needs_input");
    expect(result.plan.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "generation_blocked" }),
      ]),
    );
    expect(result.readinessBlockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "generation_blocked" }),
      ]),
    );
    expect(result.readyForGeneration).toBe(false);
  });

  it("execute failure does not reload or mutate the in-memory Codex holder", () => {
    const root = makeRoot();
    const codexStore = CodexStore.load(root);
    const reloadSpy = vi.spyOn(codexStore, "reloadFromDisk");
    const before = codexStore.list();
    const execute = vi.fn(() => {
      throw new Error("commit fault");
    });

    expect(() =>
      ensureLegacyCodexMigration({
        ...realInput(root, emptyRuntimeState(), codexStore),
        coordinator: { execute },
      }),
    ).toThrow("commit fault");
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(codexStore.list()).toEqual(before);
    expect(new CodexMigrationMetaStore({ bookRoot: root }).load()).toBeNull();
  });

  it.each(["missing", "wrong"] as const)(
    "%s fresh meta fails before reloading the in-memory holder",
    (mode) => {
      const root = makeRoot();
      const codexStore = CodexStore.load(root);
      const reloadSpy = vi.spyOn(codexStore, "reloadFromDisk");
      const execute = vi.fn((request: BookTransactionPrepareInput) => {
        if (mode === "wrong") {
          const metaFile = request.files.find(
            (file) => file.path === CODEX_MIGRATION_META_RELATIVE_PATH,
          );
          if (!metaFile || !("content" in metaFile) || typeof metaFile.content !== "string") {
            throw new Error("test expected string meta record");
          }
          const meta = JSON.parse(metaFile.content) as Record<string, unknown>;
          new CodexMigrationMetaStore({ bookRoot: root }).save({
            ...meta,
            sourceFingerprint: "wrong-fingerprint",
          });
        }
        return transactionStub();
      });

      expect(() =>
        ensureLegacyCodexMigration({
          ...realInput(root, emptyRuntimeState(), codexStore),
          coordinator: { execute },
        }),
      ).toThrow(mode === "missing" ? /meta\.json.*missing/i : /does not match attempt/i);
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(codexStore.list()).toEqual([]);
    },
  );

  it("exact retries keep id, files, intents, createdAt, and meta-last ordering stable", () => {
    const root = makeRoot();
    const captured: unknown[] = [];
    const execute = vi.fn((request) => {
      captured.push(structuredClone(request));
      throw new Error("retry me");
    });
    const input = {
      ...realInput(root, stateWithCharacter()),
      coordinator: { execute },
    };

    expect(() => ensureLegacyCodexMigration(input)).toThrow("retry me");
    expect(() => ensureLegacyCodexMigration(input)).toThrow("retry me");

    expect(captured).toHaveLength(2);
    expect(captured[1]).toEqual(captured[0]);
    const request = captured[0] as {
      id: string;
      createdAt: string;
      intents: readonly unknown[];
      files: readonly { path: string }[];
    };
    expect(request.createdAt).toBe(NOW);
    expect(request.intents.length).toBeGreaterThan(0);
    expect(request.files.at(-1)?.path).toBe(CODEX_MIGRATION_META_RELATIVE_PATH);
    expect(request.id).toMatch(/^legacy-codex-migration-[a-f0-9]{64}$/);
  });

  it("same source changes transaction id when needs_input is repaired to ready", () => {
    const root = makeRoot();
    let blockers: CodexReadinessBlocker[] = [
      {
        code: "generation_blocked",
        message: "repair retained forensic",
      },
    ];
    const codexStore = {
      list: () => [],
      listReadinessBlockers: () => structuredClone(blockers),
      reloadFromDisk: vi.fn(),
    };
    const ids: string[] = [];
    const attemptMetas: Array<{ sourceFingerprint: string; status: string }> = [];
    const execute = vi.fn((request: {
      id: string;
      files: readonly Array<{ path: string; content?: string }>;
    }) => {
      ids.push(request.id);
      const metaFile = request.files.find(
        (file) => file.path === CODEX_MIGRATION_META_RELATIVE_PATH,
      );
      attemptMetas.push(JSON.parse(metaFile!.content!) as {
        sourceFingerprint: string;
        status: string;
      });
      throw new Error("capture");
    });
    const input: EnsureLegacyCodexMigrationInput = {
      bookRoot: root,
      bookId: BOOK_ID,
      foundationVersion: 2,
      state: emptyRuntimeState(),
      codexStore,
      coordinator: { execute } as EnsureLegacyCodexMigrationInput["coordinator"],
      now: NOW,
    };

    expect(() => ensureLegacyCodexMigration(input)).toThrow("capture");
    blockers = [];
    expect(() => ensureLegacyCodexMigration(input)).toThrow("capture");

    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(attemptMetas.map((meta) => meta.sourceFingerprint)).toEqual([
      attemptMetas[0]!.sourceFingerprint,
      attemptMetas[0]!.sourceFingerprint,
    ]);
    expect(attemptMetas.map((meta) => meta.status)).toEqual([
      "needs_input",
      "complete",
    ]);
  });

  it("fails closed when a ready plan with work lacks a successful mutationPlan", () => {
    const ready = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state: stateWithCharacter(),
      entries: [],
      now: NOW,
    });
    expect(ready.outcome).toBe("ready");
    expect(ready.intents.length).toBeGreaterThan(0);

    const missing = {
      ...ready,
      mutationPlan: null,
    } as PlanLegacyCodexMigrationResult;
    expect(() => legacyCodexMigrationAttemptTransitions(missing)).toThrow(
      /missing mutationPlan/i,
    );

    const failed = {
      ...ready,
      mutationPlan: {
        ok: false,
        error: { code: "synthetic_failure", message: "failed dry plan" },
      },
    } as unknown as PlanLegacyCodexMigrationResult;
    expect(() => legacyCodexMigrationAttemptTransitions(failed)).toThrow(
      /mutationPlan failed.*synthetic_failure/i,
    );
  });
});

describe("legacy migration JSON serializers", () => {
  it("archive serialization is stable, lossless, and newline terminated", () => {
    const archive = {
      kind: "typed" as const,
      bookId: BOOK_ID,
      foundationVersion: 2 as const,
      bookBible: emptyRuntimeState().bookBible,
      characters: [],
      hooks: [],
      secrets: [],
    };
    const reordered = {
      secrets: archive.secrets,
      hooks: archive.hooks,
      characters: archive.characters,
      bookBible: archive.bookBible,
      foundationVersion: archive.foundationVersion,
      bookId: archive.bookId,
      kind: archive.kind,
    };

    const first = serializeLegacyCodexMigrationArchive(archive);
    expect(serializeLegacyCodexMigrationArchive(reordered)).toBe(first);
    expect(first.endsWith("\n")).toBe(true);
    expect(JSON.parse(first)).toEqual(archive);
  });

  it("archive serialization preserves an own __proto__ forensic key", () => {
    const rawState = JSON.parse(
      '{"__proto__":{"polluted":true},"ordinary":"kept"}',
    ) as Record<string, unknown>;
    const serialized = serializeLegacyCodexMigrationArchive({
      kind: "forensic_raw",
      bookId: BOOK_ID,
      foundationVersion: 2,
      rawState,
    });
    const parsed = JSON.parse(serialized) as {
      rawState: Record<string, unknown>;
    };

    expect(Object.hasOwn(parsed.rawState, "__proto__")).toBe(true);
    expect(parsed.rawState.__proto__).toEqual({ polluted: true });
    expect(parsed.rawState.ordinary).toBe("kept");
    expect((Object.prototype as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("meta serialization strictly rejects unknown fields", () => {
    const meta = {
      schemaVersion: 1 as const,
      status: "complete" as const,
      sourceFingerprint: "fingerprint",
      archiveRef: "archive.json",
      blockers: [],
      report: {},
      legacyStoryFrameAdapter: false,
    };
    const serialized = serializeLegacyCodexMigrationMeta(meta);
    expect(serializeLegacyCodexMigrationMeta({
      report: meta.report,
      blockers: meta.blockers,
      archiveRef: meta.archiveRef,
      sourceFingerprint: meta.sourceFingerprint,
      status: meta.status,
      schemaVersion: meta.schemaVersion,
      legacyStoryFrameAdapter: meta.legacyStoryFrameAdapter,
    })).toBe(serialized);
    expect(serialized.endsWith("\n")).toBe(true);

    expect(() =>
      serializeLegacyCodexMigrationMeta({
        ...meta,
        unknown: true,
      }),
    ).toThrow();
  });
});
