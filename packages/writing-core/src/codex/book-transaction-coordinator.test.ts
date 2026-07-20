import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import {
  BookTransactionManifestStore,
  type BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";

const firstIntent = {
  action: "create" as const,
  expectedVersion: null,
  entry: {
    kind: "glossary" as const,
    name: "first",
    data: { fields: { value: "one" } },
  },
  evidence: { note: "first" },
  sourceChapter: 1,
};

const secondIntent = {
  action: "create" as const,
  expectedVersion: null,
  entry: {
    kind: "glossary" as const,
    name: "second",
    data: { fields: { value: "two" } },
  },
  evidence: { note: "second" },
  sourceChapter: 1,
};

function makeRoot(): string {
  const root = join(
    tmpdir(),
    `book-transaction-coordinator-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(root, { recursive: true });
  return root;
}

function request(
  overrides: Partial<BookTransactionPrepareInput> = {},
): BookTransactionPrepareInput {
  return {
    id: "tx-1",
    bookId: "book-1",
    createdAt: "2026-07-20T00:00:00.000Z",
    intents: [firstIntent, secondIntent],
    files: [
      { path: "./codex/entry.json", content: "entry-v1" },
      { path: "snapshot.bin", content: new Uint8Array([0, 1, 255]) },
      { path: "obsolete.json", tombstone: true },
    ],
    ...overrides,
  };
}

describe("BookTransactionCoordinator", () => {
  let root: string;
  let store: BookTransactionManifestStore;
  let coordinator: BookTransactionCoordinator;

  beforeEach(() => {
    root = makeRoot();
    store = new BookTransactionManifestStore({
      bookRoot: root,
      now: () => "ignored-by-explicit-created-at",
    });
    coordinator = new BookTransactionCoordinator(store);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("prepares and commits a fresh transaction", () => {
    const result = coordinator.execute(request());

    expect(result.resumed).toBe(false);
    expect(result.manifest.status).toBe("committed");
    expect(readFileSync(join(root, "codex", "entry.json"), "utf8")).toBe("entry-v1");
    expect(readFileSync(join(root, "snapshot.bin"))).toEqual(Buffer.from([0, 1, 255]));
    expect(existsSync(join(root, "obsolete.json"))).toBe(false);
  });

  it("resumes a prepared transaction without staging again and ignores createdAt drift", () => {
    store.prepare(request());
    const prepareSpy = vi.spyOn(store, "prepare");

    const result = coordinator.execute(request({ createdAt: "later" }));

    expect(result.resumed).toBe(true);
    expect(result.manifest.status).toBe("committed");
    expect(prepareSpy).not.toHaveBeenCalled();
  });

  it("rolls a committing transaction forward without staging again", () => {
    let faulted = false;
    store = new BookTransactionManifestStore({
      bookRoot: root,
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_committing") {
          faulted = true;
          throw new Error("fault after committing");
        }
      },
    });
    coordinator = new BookTransactionCoordinator(store);
    store.prepare(request());
    expect(() => store.commit("tx-1")).toThrow("fault after committing");
    const prepareSpy = vi.spyOn(store, "prepare");

    const result = coordinator.execute(request({ createdAt: "different" }));

    expect(result).toMatchObject({ resumed: true, manifest: { status: "committed" } });
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(readFileSync(join(root, "codex", "entry.json"), "utf8")).toBe("entry-v1");
  });

  it("exact-retry directory tombstone with tombstoneKind matches (no files mismatch)", () => {
    const ch = join(root, ".swarm", "chapters", "0004");
    mkdirSync(join(ch, "nested"), { recursive: true });
    writeFileSync(join(ch, "text.md"), "body");
    writeFileSync(join(ch, "nested", "x.json"), "{}");

    const files = [
      {
        path: ".swarm/chapters/0004",
        tombstone: true as const,
        tombstoneKind: "directory" as const,
      },
    ];
    const first = coordinator.execute({
      id: "tx-dir-retry",
      bookId: "book-1",
      createdAt: "2026-07-20T00:00:00.000Z",
      intents: [],
      files,
    });
    expect(first.resumed).toBe(false);
    expect(first.manifest.status).toBe("committed");
    expect(existsSync(ch)).toBe(false);

    // Identical retry must resume without files mismatch on tombstoneKind.
    const second = coordinator.execute({
      id: "tx-dir-retry",
      bookId: "book-1",
      createdAt: "2026-07-20T00:00:00.000Z",
      intents: [],
      files,
    });
    expect(second.resumed).toBe(true);
    expect(second.manifest.status).toBe("committed");
  });

  it("crash after_committing then resume directory tombstone exact prepareInput", () => {
    const ch = join(root, ".swarm", "chapters", "0008");
    mkdirSync(ch, { recursive: true });
    writeFileSync(join(ch, "text.md"), "t");

    const files = [
      {
        path: ".swarm/chapters/0008",
        tombstone: true as const,
        tombstoneKind: "directory" as const,
      },
      { path: "marker.txt", content: "ok" },
    ];
    let faulted = false;
    store = new BookTransactionManifestStore({
      bookRoot: root,
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_committing") {
          faulted = true;
          throw new Error("fault after committing dir");
        }
      },
    });
    coordinator = new BookTransactionCoordinator(store);
    store.prepare({
      id: "tx-dir-crash",
      bookId: "book-1",
      createdAt: "2026-07-20T00:00:00.000Z",
      intents: [],
      files,
    });
    expect(() => store.commit("tx-dir-crash")).toThrow(/fault after committing/);

    const result = coordinator.execute({
      id: "tx-dir-crash",
      bookId: "book-1",
      createdAt: "2026-07-20T00:00:00.000Z",
      intents: [],
      files,
    });
    expect(result.resumed).toBe(true);
    expect(result.manifest.status).toBe("committed");
    expect(existsSync(ch)).toBe(false);
    expect(readFileSync(join(root, "marker.txt"), "utf8")).toBe("ok");
  });

  it("retries an already committed transaction through store.commit cleanup", () => {
    coordinator.execute(request());
    const prepareSpy = vi.spyOn(store, "prepare");
    const commitSpy = vi.spyOn(store, "commit");

    const result = coordinator.execute(request({ createdAt: "different" }));

    expect(result).toMatchObject({ resumed: true, manifest: { status: "committed" } });
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(commitSpy).toHaveBeenCalledOnce();
  });

  it("canonicalizes explicit undefined inside intents for identical retry", () => {
    const intentWithUndefined = () => ({
      ...firstIntent,
      evidence: {
        note: "first",
        base: { keep: 1, omit: undefined },
      },
    });

    const first = coordinator.execute(request({ intents: [intentWithUndefined()] }));
    const retry = coordinator.execute(request({ intents: [intentWithUndefined()] }));

    expect(first.resumed).toBe(false);
    expect(retry).toMatchObject({ resumed: true, manifest: { status: "committed" } });
    expect(JSON.stringify(retry.manifest.intents)).not.toContain("omit");
  });

  it("snapshots getter-backed files and caller-owned Uint8Array bytes before store access", () => {
    const callerBytes = new Uint8Array([1, 2, 3]);
    let contentReads = 0;
    const getterFile = {
      path: "getter.bin",
      get content(): Uint8Array {
        contentReads += 1;
        return callerBytes;
      },
    };
    const realReadManifest = store.readManifest.bind(store);
    vi.spyOn(store, "readManifest").mockImplementation((id) => {
      const result = realReadManifest(id);
      callerBytes[0] = 9;
      return result;
    });

    const result = coordinator.execute(request({
      intents: [],
      files: [getterFile],
    }));

    expect(result.manifest.status).toBe("committed");
    expect(contentReads).toBe(1);
    expect(callerBytes).toEqual(new Uint8Array([9, 2, 3]));
    expect(readFileSync(join(root, "getter.bin"))).toEqual(Buffer.from([1, 2, 3]));
  });

  it.each([
    ["number", 42],
    ["explicit undefined", undefined],
    ["boxed string", new String("2026-07-20T00:00:00.000Z")],
  ])("rejects invalid createdAt %s before any store call or filesystem mutation", (
    _label,
    createdAt,
  ) => {
    const readSpy = vi.spyOn(store, "readManifest");
    const input = request() as unknown as Record<string, unknown>;
    input.createdAt = createdAt;

    expect(() =>
      coordinator.execute(input as unknown as BookTransactionPrepareInput),
    ).toThrow(/input invalid/);
    expect(readSpy).not.toHaveBeenCalled();
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it("rejects invalid createdAt before consulting an existing transaction", () => {
    store.prepare(request());
    const readSpy = vi.spyOn(store, "readManifest");
    const input = request() as unknown as Record<string, unknown>;
    input.createdAt = 42;

    expect(() =>
      coordinator.execute(input as unknown as BookTransactionPrepareInput),
    ).toThrow(/input invalid/);
    expect(readSpy).not.toHaveBeenCalled();
    expect(store.readManifest("tx-1")?.status).toBe("prepared");
    expect(existsSync(join(root, "codex", "entry.json"))).toBe(false);
  });

  it("rejects intents:null before any store call", () => {
    const readSpy = vi.spyOn(store, "readManifest");
    const input = request() as unknown as Record<string, unknown>;
    input.intents = null;

    expect(() =>
      coordinator.execute(input as unknown as BookTransactionPrepareInput),
    ).toThrow(/intents must be undefined or an array/);
    expect(readSpy).not.toHaveBeenCalled();
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it("rejects a tombstone that also owns content before any store call", () => {
    const readSpy = vi.spyOn(store, "readManifest");
    const malformed = {
      path: "obsolete.json",
      tombstone: true,
      content: "must-not-be-ignored",
    };

    expect(() => coordinator.execute(request({
      files: [malformed as unknown as BookTransactionPrepareInput["files"][number]],
    }))).toThrow(/tombstone must not contain content/);
    expect(readSpy).not.toHaveBeenCalled();
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it("rejects non-JSON-safe intent evidence before any store call", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const readSpy = vi.spyOn(store, "readManifest");

    for (const [label, base] of [
      ["bigint", 1n],
      ["NaN", Number.NaN],
      ["Infinity", Number.POSITIVE_INFINITY],
      ["cycle", cycle],
    ] as const) {
      const unsafeIntent = {
        ...firstIntent,
        evidence: { note: label, base },
      };
      expect(() => coordinator.execute(request({
        intents: [unsafeIntent],
      }))).toThrow(/not JSON-safe/);
    }

    expect(readSpy).not.toHaveBeenCalled();
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it.each([
    ["bookId", () => request({ bookId: "book-2" }), /bookId mismatch/],
    ["intents", () => request({ intents: [secondIntent, firstIntent] }), /intents mismatch/],
    [
      "bytes",
      () => request({
        files: [
          { path: "codex/entry.json", content: "entry-v2" },
          ...request().files.slice(1),
        ],
      }),
      /files mismatch/,
    ],
    [
      "path",
      () => request({
        files: [
          { path: "codex/other.json", content: "entry-v1" },
          ...request().files.slice(1),
        ],
      }),
      /files mismatch/,
    ],
    [
      "tombstone",
      () => request({
        files: [
          { path: "codex/entry.json", tombstone: true },
          ...request().files.slice(1),
        ],
      }),
      /files mismatch/,
    ],
  ])("rejects an existing transaction with a different %s before target mutation", (
    _label,
    mismatched,
    message,
  ) => {
    store.prepare(request());
    const commitSpy = vi.spyOn(store, "commit");

    expect(() => coordinator.execute(mismatched())).toThrow(message);

    expect(commitSpy).not.toHaveBeenCalled();
    expect(existsSync(join(root, "codex", "entry.json"))).toBe(false);
  });

  it("propagates an after_prepared fault and resumes it without duplicate staging", () => {
    let faulted = false;
    store = new BookTransactionManifestStore({
      bookRoot: root,
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_prepared") {
          faulted = true;
          throw new Error("fault after prepared");
        }
      },
    });
    coordinator = new BookTransactionCoordinator(store);

    expect(() => coordinator.execute(request())).toThrow("fault after prepared");
    expect(store.readManifest("tx-1")?.status).toBe("prepared");
    const prepareSpy = vi.spyOn(store, "prepare");

    expect(coordinator.execute(request())).toMatchObject({
      resumed: true,
      manifest: { status: "committed" },
    });
    expect(prepareSpy).not.toHaveBeenCalled();
  });

  it("propagates an after_committed fault and retries committed cleanup", () => {
    let faulted = false;
    store = new BookTransactionManifestStore({
      bookRoot: root,
      onFault: ({ phase }) => {
        if (!faulted && phase === "after_committed") {
          faulted = true;
          throw new Error("fault after committed");
        }
      },
    });
    coordinator = new BookTransactionCoordinator(store);

    expect(() => coordinator.execute(request())).toThrow("fault after committed");
    expect(store.readManifest("tx-1")?.status).toBe("committed");
    expect(existsSync(store.stagedDir("tx-1"))).toBe(true);

    expect(coordinator.execute(request())).toMatchObject({
      resumed: true,
      manifest: { status: "committed" },
    });
    expect(existsSync(store.stagedDir("tx-1"))).toBe(false);
  });

  it("treats both intent order and file order as transaction identity", () => {
    store.prepare(request());
    const reversedFiles = [...request().files].reverse();

    expect(() =>
      coordinator.execute(request({ intents: [secondIntent, firstIntent] })),
    ).toThrow(/intents mismatch/);
    expect(() => coordinator.execute(request({ files: reversedFiles }))).toThrow(
      /files mismatch/,
    );
  });

  it.each([
    ["empty", request({ id: "empty", files: [] })],
    [
      "exact duplicate",
      request({
        id: "duplicate",
        files: [
          { path: "./same.json", content: "a" },
          { path: "same.json", content: "b" },
        ],
      }),
    ],
    [
      "portable collision",
      request({
        id: "portable",
        files: [
          { path: "A.json", content: "a" },
          { path: "a.json", content: "b" },
        ],
      }),
    ],
    ["invalid path", request({ id: "path", files: [{ path: "../out", content: "x" }] })],
    [
      "invalid content",
      request({
        id: "content",
        files: [{ path: "bad.json", content: 42 } as unknown as { path: string; content: string }],
      }),
    ],
  ])("rejects %s before creating transaction storage", (_label, input) => {
    expect(() => coordinator.execute(input)).toThrow();
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });
});
