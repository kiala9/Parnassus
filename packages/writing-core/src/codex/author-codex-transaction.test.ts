import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CodexEntrySchema,
  type CodexEntry,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthorCodexTransactionError,
  executeAuthorCodexTransaction,
} from "./author-codex-transaction.js";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import { codexEntryRelativePath } from "./book-transaction-file-plan.js";
import {
  BookTransactionManifestStore,
  type BookTransactionFaultHook,
} from "./book-transaction-manifest-store.js";
import { CodexStore } from "./fs-codex-store.js";

const NOW = "2026-07-20T08:00:00.000Z";
const BOOK_ID = "book-author-codex";
const TRANSACTION_ID = "author-codex-create-001";
const ENTRY_ID = "codex:glossary:author-term";
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "muses-author-codex-uow-"));
  roots.push(root);
  return root;
}

function createIntent(): Extract<CodexMutationIntent, { action: "create" }> {
  return {
    action: "create",
    expectedVersion: null,
    entry: {
      id: ENTRY_ID,
      kind: "glossary",
      name: "灵脉",
      data: { fields: { meaning: "author canonical term" } },
    },
    evidence: { note: "author create" },
    sourceChapter: 0,
  };
}

function updateNameIntent(
  expectedVersion: number,
  name: string,
): Extract<CodexMutationIntent, { action: "update" }> {
  return {
    action: "update",
    id: ENTRY_ID,
    kind: "glossary",
    expectedVersion,
    baseVersion: 1,
    patch: {
      kind: "glossary",
      ops: [{ op: "set", field: "name", value: name }],
    },
    evidence: { note: "author rename" },
    sourceChapter: 0,
  };
}

function existingEntry(): CodexEntry {
  return CodexEntrySchema.parse({
    id: ENTRY_ID,
    kind: "glossary",
    name: "灵脉",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: NOW,
    updatedAt: NOW,
    data: { fields: { meaning: "author canonical term" } },
  });
}

function realTransactionKernel(
  root: string,
  onFault?: BookTransactionFaultHook,
): {
  readonly manifestStore: BookTransactionManifestStore;
  readonly coordinator: BookTransactionCoordinator;
} {
  const manifestStore = new BookTransactionManifestStore({
    bookRoot: root,
    expectedBookId: BOOK_ID,
    now: () => NOW,
    skipNativeFsync: true,
    ...(onFault ? { onFault } : {}),
  });
  return {
    manifestStore,
    coordinator: new BookTransactionCoordinator(manifestStore),
  };
}

function noExistingManifestStore(): Pick<
  BookTransactionManifestStore,
  "readManifest"
> {
  return { readManifest: () => null };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("executeAuthorCodexTransaction", () => {
  it("commits a create through one real transaction, reloads, and returns fresh entries", () => {
    const root = makeRoot();
    const codexStore = CodexStore.load(root);
    const { coordinator, manifestStore } = realTransactionKernel(root);
    const executeSpy = vi.spyOn(coordinator, "execute");
    const reloadSpy = vi.spyOn(codexStore, "reloadFromDisk");
    const intent = createIntent();

    const result = executeAuthorCodexTransaction({
      bookId: BOOK_ID,
      transactionId: TRANSACTION_ID,
      now: NOW,
      intents: [intent],
      codexStore,
      manifestStore,
      coordinator,
    });

    expect(executeSpy).toHaveBeenCalledOnce();
    expect(reloadSpy).toHaveBeenCalledOnce();
    expect(executeSpy.mock.calls[0]?.[0]).toMatchObject({
      id: TRANSACTION_ID,
      bookId: BOOK_ID,
      createdAt: NOW,
      intents: [intent],
      files: [{ path: codexEntryRelativePath(ENTRY_ID) }],
    });
    expect(result.changedIds).toEqual([ENTRY_ID]);
    expect(result.transaction?.resumed).toBe(false);
    expect(result.entries).toEqual(codexStore.list());
    expect(codexStore.get(ENTRY_ID)).toMatchObject({
      id: ENTRY_ID,
      version: 1,
      source: "manual",
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it("resumes the same committed transaction id after restart following an after-commit fault", () => {
    const root = makeRoot();
    const codexStore = CodexStore.load(root);
    const reloadSpy = vi.spyOn(codexStore, "reloadFromDisk");
    let faultOnce = true;
    const firstKernel = realTransactionKernel(root, (context) => {
      if (faultOnce && context.phase === "after_committed") {
        faultOnce = false;
        throw new Error("crash after committed");
      }
    });
    const input = {
      bookId: BOOK_ID,
      transactionId: TRANSACTION_ID,
      now: NOW,
      intents: [createIntent()],
      codexStore,
      manifestStore: firstKernel.manifestStore,
      coordinator: firstKernel.coordinator,
    } as const;

    expect(() => executeAuthorCodexTransaction(input)).toThrow(
      "crash after committed",
    );
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(codexStore.list()).toEqual([]);

    // Simulate process restart: the new holder hydrates the already-committed
    // canonical file before this transaction seam is invoked again.
    const restartedStore = CodexStore.load(root);
    const restartedReloadSpy = vi.spyOn(restartedStore, "reloadFromDisk");
    const restartedKernel = realTransactionKernel(root);
    expect(restartedStore.get(ENTRY_ID)).not.toBeNull();

    expect(() =>
      executeAuthorCodexTransaction({
        ...input,
        intents: [
          {
            ...createIntent(),
            entry: { ...createIntent().entry, name: "伪灵脉" },
          },
        ],
        codexStore: restartedStore,
        manifestStore: restartedKernel.manifestStore,
        coordinator: restartedKernel.coordinator,
      }),
    ).toThrow(/intents mismatch/i);
    expect(restartedReloadSpy).not.toHaveBeenCalled();

    const resumed = executeAuthorCodexTransaction({
      ...input,
      codexStore: restartedStore,
      manifestStore: restartedKernel.manifestStore,
      coordinator: restartedKernel.coordinator,
    });

    expect(resumed.transaction?.resumed).toBe(true);
    expect(resumed.changedIds).toEqual([ENTRY_ID]);
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(restartedReloadSpy).toHaveBeenCalledOnce();
    expect(restartedStore.get(ENTRY_ID)).not.toBeNull();
  });

  it("replans an existing update from durable history after restart", () => {
    const root = makeRoot();
    const codexStore = CodexStore.load(root);
    codexStore.create(
      { ...createIntent().entry, source: "manual" },
      "manual",
    );
    let faultOnce = true;
    const firstKernel = realTransactionKernel(root, (context) => {
      if (faultOnce && context.phase === "after_committed") {
        faultOnce = false;
        throw new Error("crash after update committed");
      }
    });
    const input = {
      bookId: BOOK_ID,
      transactionId: "author-codex-update-001",
      now: NOW,
      intents: [updateNameIntent(1, "新灵脉")],
      codexStore,
      manifestStore: firstKernel.manifestStore,
      coordinator: firstKernel.coordinator,
    } as const;

    expect(() => executeAuthorCodexTransaction(input)).toThrow(
      "crash after update committed",
    );
    expect(codexStore.get(ENTRY_ID)).toMatchObject({
      name: "灵脉",
      version: 1,
    });

    const restartedStore = CodexStore.load(root);
    const restartedKernel = realTransactionKernel(root);
    expect(restartedStore.get(ENTRY_ID)).toMatchObject({
      name: "新灵脉",
      version: 2,
    });

    const resumed = executeAuthorCodexTransaction({
      ...input,
      codexStore: restartedStore,
      manifestStore: restartedKernel.manifestStore,
      coordinator: restartedKernel.coordinator,
    });

    expect(resumed.transaction?.resumed).toBe(true);
    expect(resumed.changedIds).toEqual([ENTRY_ID]);
    expect(resumed.entries).toEqual(restartedStore.list());
  });

  it("surfaces OCC failure code without coordinator execution or reload", () => {
    const current = existingEntry();
    const execute = vi.fn();
    const reloadFromDisk = vi.fn();
    let failure: unknown;

    try {
      executeAuthorCodexTransaction({
        bookId: BOOK_ID,
        transactionId: "author-codex-occ-001",
        now: NOW,
        intents: [updateNameIntent(2, "新灵脉")],
        codexStore: {
          list: () => [structuredClone(current)],
          readVersion: () => null,
          reloadFromDisk,
        },
        manifestStore: noExistingManifestStore(),
        coordinator: { execute },
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AuthorCodexTransactionError);
    if (!(failure instanceof AuthorCodexTransactionError)) {
      throw new Error("expected AuthorCodexTransactionError");
    }
    expect(failure.code).toBe("version_mismatch");
    expect(failure.batchError).toMatchObject({
      code: "version_mismatch",
      id: ENTRY_ID,
      expectedVersion: 2,
      actualVersion: 1,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(reloadFromDisk).not.toHaveBeenCalled();
  });

  it("returns a typed no-op without coordinator execution or reload", () => {
    const current = existingEntry();
    const execute = vi.fn();
    const reloadFromDisk = vi.fn();

    const result = executeAuthorCodexTransaction({
      bookId: BOOK_ID,
      transactionId: "author-codex-noop-001",
      now: NOW,
      intents: [updateNameIntent(1, current.name)],
      codexStore: {
        list: () => [structuredClone(current)],
        readVersion: () => null,
        reloadFromDisk,
      },
      manifestStore: noExistingManifestStore(),
      coordinator: { execute },
    });

    expect(result).toEqual({
      changedIds: [],
      entries: [current],
      transaction: null,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(reloadFromDisk).not.toHaveBeenCalled();
  });

  it("rejects anonymous creates because their random ids cannot be replayed durably", () => {
    const anonymousIntent = structuredClone(createIntent());
    delete anonymousIntent.entry.id;
    const execute = vi.fn();
    const reloadFromDisk = vi.fn();
    const readManifest = vi.fn(() => null);

    expect(() =>
      executeAuthorCodexTransaction({
        bookId: BOOK_ID,
        transactionId: "author-codex-anonymous-001",
        now: NOW,
        intents: [anonymousIntent],
        codexStore: {
          list: () => [],
          readVersion: () => null,
          reloadFromDisk,
        },
        manifestStore: { readManifest },
        coordinator: { execute },
      }),
    ).toThrow(/schema.*explicit id/i);
    expect(readManifest).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(reloadFromDisk).not.toHaveBeenCalled();
  });

  it("does not reload the in-memory holder when coordinator execution faults", () => {
    const reloadFromDisk = vi.fn();
    const execute = vi.fn(() => {
      throw new Error("commit fault");
    });

    expect(() =>
      executeAuthorCodexTransaction({
        bookId: BOOK_ID,
        transactionId: "author-codex-fault-001",
        now: NOW,
        intents: [createIntent()],
        codexStore: {
          list: () => [],
          readVersion: () => null,
          reloadFromDisk,
        },
        manifestStore: noExistingManifestStore(),
        coordinator: { execute },
      }),
    ).toThrow("commit fault");
    expect(execute).toHaveBeenCalledOnce();
    expect(reloadFromDisk).not.toHaveBeenCalled();
  });
});
