import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  BookTransactionManifestStore,
  assertNoAncestorDescendantPathCollisions,
  normalizeBookRelativeTargetPath,
  portablePathKey,
  type BookTransactionDurabilityEvent,
  type BookTransactionFaultContext,
  type BookTransactionFaultPhase,
} from "./book-transaction-manifest-store.js";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import { planDroppedChapterTombstoneRecords } from "./book-transaction-file-plan.js";

function sha256(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function mkBookRoot(): string {
  const root = join(
    tmpdir(),
    `btm-test-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(root, { recursive: true });
  return root;
}

function writeManifestStatus(
  store: BookTransactionManifestStore,
  txId: string,
  status: "prepared" | "committing" | "committed",
): void {
  const manifest = store.readManifest(txId);
  if (!manifest) {
    throw new Error(`missing test manifest for ${txId}`);
  }
  writeFileSync(
    store.manifestPath(txId),
    `${JSON.stringify({ ...manifest, status }, null, 2)}\n`,
  );
}

const TEST_PREPARE_TEMP_UUID = "00000000-0000-4000-8000-000000000001";

function moveTransactionToPrepareTemp(
  store: BookTransactionManifestStore,
  txId: string,
): { readonly name: string; readonly path: string } {
  const name = `.tmp-prepare-${txId}-${TEST_PREPARE_TEMP_UUID}`;
  const path = join(store.transactionsRoot(), name);
  renameSync(store.txDir(txId), path);
  return { name, path };
}

const createIntent = {
  action: "create" as const,
  expectedVersion: null,
  entry: { kind: "glossary" as const, name: "g", data: { fields: {} } },
  evidence: { note: "tx" },
  sourceChapter: 0,
};

describe("normalizeBookRelativeTargetPath", () => {
  it("accepts simple relative paths and Chinese segments", () => {
    expect(normalizeBookRelativeTargetPath("codex/a.json")).toBe("codex/a.json");
    expect(normalizeBookRelativeTargetPath("./snap.json")).toBe("snap.json");
    expect(normalizeBookRelativeTargetPath("词条/角色.json")).toBe("词条/角色.json");
  });

  it("rejects absolute, traversal, empty, and transaction-internal", () => {
    expect(() => normalizeBookRelativeTargetPath("/abs")).toThrow(/absolute|relative/i);
    expect(() => normalizeBookRelativeTargetPath("a/../b")).toThrow(/traversal/i);
    expect(() => normalizeBookRelativeTargetPath("")).toThrow(/non-empty/i);
    expect(() =>
      normalizeBookRelativeTargetPath(".swarm/transactions/x/manifest.json"),
    ).toThrow(/transaction-internal/i);
  });

  it("rejects Windows ADS colon and illegal trailing segments", () => {
    expect(() => normalizeBookRelativeTargetPath("file:stream")).toThrow(/colon|ADS/i);
    expect(() => normalizeBookRelativeTargetPath("dir/name:ads")).toThrow(/colon|ADS|illegal/i);
    expect(() => normalizeBookRelativeTargetPath("foo.")).toThrow(/dot or space/i);
    expect(() => normalizeBookRelativeTargetPath("foo ")).toThrow(/dot or space/i);
    expect(() => normalizeBookRelativeTargetPath("a/\x01b")).toThrow(/illegal|control/i);
  });

  it("portablePathKey folds case, NFC, Greek sigma, and ß/SS/ẞ", () => {
    expect(portablePathKey("A.json")).toBe(portablePathKey("a.json"));
    const composed = "caf\u00e9.json"; // é
    const decomposed = "cafe\u0301.json";
    expect(portablePathKey(composed)).toBe(portablePathKey(decomposed));
    // Greek final sigma ς and medial σ fold together via upper→lower.
    expect(portablePathKey("name/\u03c3.json")).toBe(
      portablePathKey("name/\u03c2.json"),
    );
    // German sharp s ↔ SS (dependency-free fold approximation).
    expect(portablePathKey("stra\u00dfe.txt")).toBe(
      portablePathKey("STRASSE.txt"),
    );
    expect(portablePathKey("x/\u00df.json")).toBe(portablePathKey("x/SS.json"));
    // Capital sharp S ẞ alone would stay ß after upper/lower; force ß→ss.
    expect(portablePathKey("\u1e9e.json")).toBe(portablePathKey("SS.json"));
    expect(portablePathKey("\u1e9e.json")).toBe(portablePathKey("\u00df.json"));
  });
});

describe("BookTransactionManifestStore", () => {
  let root: string;
  let store: BookTransactionManifestStore;
  const hooks: BookTransactionFaultContext[] = [];

  beforeEach(() => {
    root = mkBookRoot();
    hooks.length = 0;
    store = new BookTransactionManifestStore({
      bookRoot: root,
      now: () => "2026-07-20T00:00:00.000Z",
      onFault: (ctx) => {
        hooks.push(ctx);
      },
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("validates configured expectedBookId", () => {
    expect(() =>
      new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "   ",
      }),
    ).toThrow(/expectedBookId.*non-empty/i);
  });

  it("rejects mismatched prepare before creating transaction storage", () => {
    const durability: BookTransactionDurabilityEvent[] = [];
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
      skipNativeFsync: true,
      onDurability: (event) => durability.push(event),
    });

    expect(() =>
      bound.prepare({
        id: "tx-foreign-prepare",
        bookId: "book-b",
        files: [{ path: "foreign.txt", content: "FOREIGN" }],
      }),
    ).toThrow(/book-b.*expectedBookId.*book-a/i);

    expect(durability).toEqual([]);
    expect(existsSync(bound.transactionsRoot())).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });

  it.each([".tmp-foreign", ".TMP-foreign"])(
    "reserves internal transaction id %s before creating storage",
    (txId) => {
      expect(() =>
        store.prepare({
          id: txId,
          bookId: "book-a",
          files: [{ path: "foreign.txt", content: "FOREIGN" }],
        }),
      ).toThrow(/unsafe txId/i);

      expect(existsSync(store.transactionsRoot())).toBe(false);
      expect(readdirSync(root)).toEqual([]);
    },
  );

  it("prepare stages payloads, writes prepared manifest, leaves targets untouched", () => {
    const m = store.prepare({
      id: "tx1",
      bookId: "book-a",
      intents: [createIntent],
      files: [
        { path: "codex/entry.json", content: '{"id":"e1"}' },
        { path: "snapshot.json", content: "SNAP" },
      ],
    });

    expect(m.status).toBe("prepared");
    expect(m.files).toHaveLength(2);
    expect(m.files[0]!.checksum).toBe(sha256('{"id":"e1"}'));
    expect(existsSync(join(root, "codex", "entry.json"))).toBe(false);
    expect(existsSync(join(root, "snapshot.json"))).toBe(false);
    expect(existsSync(store.stagedPayloadPath("tx1", "codex/entry.json"))).toBe(true);
    expect(hooks.some((h) => h.phase === "after_prepared")).toBe(true);
  });

  // Regression: on Windows, fsync -> FlushFileBuffers requires a WRITE handle;
  // opening a just-written file "r" (read-only) threw EPERM and aborted
  // book-open. This exercises the REAL native fsync path (skipNativeFsync
  // intentionally unset) so the "r" regression fails here and the "r+" fix
  // passes. Skipped off win32 because POSIX fsync accepts a read-only fd, so
  // WSL/Linux cannot reproduce the platform-specific EPERM.
  const itWin32 = process.platform === "win32" ? it : it.skip;
  itWin32(
    "prepare runs real native fsync on Windows without EPERM (r+ writable handle)",
    () => {
      const durability: BookTransactionDurabilityEvent[] = [];
      const win = new BookTransactionManifestStore({
        bookRoot: root,
        now: () => "2026-07-20T00:00:00.000Z",
        onDurability: (event) => durability.push(event),
      });

      expect(() =>
        win.prepare({
          id: "tx-win-fsync",
          bookId: "book-a",
          files: [{ path: "codex/win.json", content: '{"id":"w"}' }],
        }),
      ).not.toThrow();

      // Prove real fsync actually ran on written files (not the skip path).
      expect(durability.some((e) => e.op === "fsync_file")).toBe(true);
      expect(existsSync(win.stagedPayloadPath("tx-win-fsync", "codex/win.json"))).toBe(true);
    },
  );

  it("prepare rejects absolute/traversal/duplicate/tx-internal with zero durable state", () => {
    for (const bad of [
      { path: "/etc/passwd", content: "x" },
      { path: "../escape", content: "x" },
      { path: ".swarm/transactions/evil/f", content: "x" },
    ]) {
      expect(() =>
        store.prepare({
          id: `bad-${bad.path.replace(/\W/g, "")}`,
          bookId: "b",
          files: [bad],
        }),
      ).toThrow();
    }

    expect(() =>
      store.prepare({
        id: "dup",
        bookId: "b",
        files: [
          { path: "a.json", content: "1" },
          { path: "a.json", content: "2" },
        ],
      }),
    ).toThrow(/duplicate/i);

    expect(existsSync(store.transactionsRoot())).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });

  it("commit applies payloads and tombstones; cleans staging", () => {
    // Pre-existing file to tombstone
    mkdirSync(join(root, "old"), { recursive: true });
    writeFileSync(join(root, "old", "gone.txt"), "bye");

    store.prepare({
      id: "tx-commit",
      bookId: "b",
      files: [
        { path: "data/a.json", content: "AAA" },
        { path: "data/b.json", content: "BBB" },
        { path: "old/gone.txt", tombstone: true },
      ],
    });

    const committed = store.commit("tx-commit");
    expect(committed.status).toBe("committed");
    expect(readFileSync(join(root, "data", "a.json"), "utf8")).toBe("AAA");
    expect(readFileSync(join(root, "data", "b.json"), "utf8")).toBe("BBB");
    expect(existsSync(join(root, "old", "gone.txt"))).toBe(false);
    expect(existsSync(store.stagedDir("tx-commit"))).toBe(false);
    expect(hooks.map((h) => h.phase)).toEqual(
      expect.arrayContaining([
        "after_prepared",
        "after_committing",
        "before_target",
        "after_target",
        "after_committed",
      ]),
    );
  });

  it("directory tombstoneKind removes non-empty padded chapter via quarantine", () => {
    const ch = join(root, ".swarm", "chapters", "0007");
    mkdirSync(join(ch, ".history", "1"), { recursive: true });
    writeFileSync(join(ch, "text.md"), "正文");
    writeFileSync(join(ch, "truth.json"), "{}");
    writeFileSync(join(ch, ".history", "1", "text.md"), "旧");

    store.prepare({
      id: "tx-rm-padded",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/0007",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    store.commit("tx-rm-padded");
    expect(existsSync(ch)).toBe(false);
    // txDir-direct `.quarantine-<sha>` must be purged; no intermediate quarantine/.
    const qName = createHash("sha256")
      .update(".swarm/chapters/0007")
      .digest("hex");
    expect(
      existsSync(join(store.txDir("tx-rm-padded"), `.quarantine-${qName}`)),
    ).toBe(false);
    expect(existsSync(join(store.txDir("tx-rm-padded"), "quarantine"))).toBe(
      false,
    );
    // Idempotent second prepare/commit of absent dir
    store.prepare({
      id: "tx-rm-padded-2",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/0007",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    store.commit("tx-rm-padded-2");
    expect(existsSync(ch)).toBe(false);
  });

  it("directory tombstone removes legacy unpadded chapter directory", () => {
    const ch = join(root, ".swarm", "chapters", "7");
    mkdirSync(ch, { recursive: true });
    writeFileSync(join(ch, "text.md"), "legacy");

    store.prepare({
      id: "tx-rm-legacy",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/7",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    store.commit("tx-rm-legacy");
    expect(existsSync(ch)).toBe(false);
  });

  it("file tombstone refuses to delete a directory (no rm)", () => {
    const ch = join(root, ".swarm", "chapters", "0002");
    mkdirSync(ch, { recursive: true });
    writeFileSync(join(ch, "text.md"), "keep");

    store.prepare({
      id: "tx-file-vs-dir",
      bookId: "b",
      files: [{ path: ".swarm/chapters/0002", tombstone: true }],
    });
    expect(() => store.commit("tx-file-vs-dir")).toThrow(
      /file tombstone cannot delete directory/i,
    );
    expect(existsSync(join(ch, "text.md"))).toBe(true);
  });

  it("prepare rejects non-chapter directory tombstone paths (.swarm etc.)", () => {
    expect(() =>
      store.prepare({
        id: "tx-bad-dir",
        bookId: "b",
        files: [{
          path: ".swarm",
          tombstone: true,
          tombstoneKind: "directory",
        }],
      }),
    ).toThrow(/exactly \.swarm\/chapters/i);
  });

  it("directory tombstone nested symlink deletes link only (outside preserved)", () => {
    const ch = join(root, ".swarm", "chapters", "0003");
    mkdirSync(ch, { recursive: true });
    writeFileSync(join(ch, "keep.md"), "stay");
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "ext");
    symlinkSync(outside, join(ch, "link.md"));

    store.prepare({
      id: "tx-symlink-tree",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/0003",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    // rmSync recursive deletes the symlink node without following → outside kept.
    store.commit("tx-symlink-tree");
    expect(existsSync(ch)).toBe(false);
    expect(existsSync(outside)).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe("ext");
    const qName = createHash("sha256")
      .update(".swarm/chapters/0003")
      .digest("hex");
    expect(
      existsSync(join(store.txDir("tx-symlink-tree"), `.quarantine-${qName}`)),
    ).toBe(false);
  });

  it("directory tombstone purges legal nested .history / history / llm-prompts", () => {
    const ch = join(root, ".swarm", "chapters", "0011");
    mkdirSync(join(ch, ".history", "2"), { recursive: true });
    mkdirSync(join(ch, "history"), { recursive: true });
    mkdirSync(join(ch, "llm-prompts"), { recursive: true });
    writeFileSync(join(ch, "text.md"), "正文");
    writeFileSync(join(ch, ".history", "2", "text.md"), "旧版");
    writeFileSync(join(ch, "history", "text-stamp.md"), "stash");
    writeFileSync(join(ch, "llm-prompts", "evt.json"), "{}");

    store.prepare({
      id: "tx-legal-nested",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/0011",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    store.commit("tx-legal-nested");
    expect(existsSync(ch)).toBe(false);
    const qName = createHash("sha256")
      .update(".swarm/chapters/0011")
      .digest("hex");
    expect(
      existsSync(join(store.txDir("tx-legal-nested"), `.quarantine-${qName}`)),
    ).toBe(false);
  });

  it("directory tombstone refuses quarantine root that is a symlink", () => {
    const ch = join(root, ".swarm", "chapters", "0013");
    mkdirSync(ch, { recursive: true });
    writeFileSync(join(ch, "text.md"), "x");
    const outsideDir = join(root, "outside-ch");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, "secret.txt"), "keep");

    store.prepare({
      id: "tx-q-symlink",
      bookId: "b",
      files: [{
        path: ".swarm/chapters/0013",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    });
    // Simulate race: quarantine name already a symlink to outside.
    const qName = createHash("sha256")
      .update(".swarm/chapters/0013")
      .digest("hex");
    const qAbs = join(store.txDir("tx-q-symlink"), `.quarantine-${qName}`);
    symlinkSync(outsideDir, qAbs);

    expect(() => store.commit("tx-q-symlink")).toThrow(
      /both original and quarantine|quarantine symlink/i,
    );
    // Outside must not be deleted.
    expect(existsSync(join(outsideDir, "secret.txt"))).toBe(true);
    expect(readFileSync(join(outsideDir, "secret.txt"), "utf8")).toBe("keep");
  });

  it("prepare rejects portable ancestor/descendant path collision", () => {
    expect(() =>
      store.prepare({
        id: "tx-anc",
        bookId: "b",
        files: [
          {
            path: ".swarm/chapters/0001",
            tombstone: true,
            tombstoneKind: "directory",
          },
          { path: ".swarm/chapters/0001/text.md", content: "x" },
        ],
      }),
    ).toThrow(/ancestor\/descendant/i);
    expect(existsSync(store.txDir("tx-anc"))).toBe(false);

    // Case-fold / NFC portable prefix
    expect(() =>
      assertNoAncestorDescendantPathCollisions(
        ["Dir/A", "dir/a/child"],
        "test",
      ),
    ).toThrow(/ancestor\/descendant/);
    expect(() =>
      assertNoAncestorDescendantPathCollisions(
        ["caf\u00e9", "cafe\u0301/child"],
        "test",
      ),
    ).toThrow(/ancestor\/descendant/);
    expect(() =>
      assertNoAncestorDescendantPathCollisions(["x", "y"], "test"),
    ).not.toThrow();
  });

  it("recoverAll continues directory tombstone when original gone and quarantine remains", () => {
    const ch = join(root, ".swarm", "chapters", "0009");
    mkdirSync(join(ch, "nested"), { recursive: true });
    writeFileSync(join(ch, "text.md"), "t");
    writeFileSync(join(ch, "nested", "x.json"), "{}");

    store.prepare({
      id: "tx-dir-rf",
      bookId: "b",
      files: [
        { path: "payload.txt", content: "P" },
        {
          path: ".swarm/chapters/0009",
          tombstone: true,
          tombstoneKind: "directory",
        },
      ],
    });
    // Manually quarantine (simulate rename done, purge incomplete) —
    // txDir-direct `.quarantine-<sha>` (no intermediate quarantine/ ancestor).
    const qName = createHash("sha256")
      .update(".swarm/chapters/0009")
      .digest("hex");
    const qAbs = join(store.txDir("tx-dir-rf"), `.quarantine-${qName}`);
    // move chapter into quarantine, leave one nested file for purge
    renameSync(ch, qAbs);
    writeFileSync(join(qAbs, "leftover.md"), "partial");

    const m = store.readManifest("tx-dir-rf")!;
    writeFileSync(
      store.manifestPath("tx-dir-rf"),
      `${JSON.stringify({ ...m, status: "committing" }, null, 2)}\n`,
    );

    const result = store.recoverAll();
    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain("tx-dir-rf");
    expect(readFileSync(join(root, "payload.txt"), "utf8")).toBe("P");
    expect(existsSync(ch)).toBe(false);
    expect(existsSync(qAbs)).toBe(false);
    expect(store.readManifest("tx-dir-rf")!.status).toBe("committed");
  });

  it("Coordinator+planner: non-empty padded and legacy dirs deleted via integration", () => {
    const padded = join(root, ".swarm", "chapters", "0005");
    const legacy = join(root, ".swarm", "chapters", "5");
    mkdirSync(join(padded, ".history"), { recursive: true });
    writeFileSync(join(padded, "text.md"), "pad");
    writeFileSync(join(padded, ".history", "1.json"), "{}");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "text.md"), "leg");

    const coordinator = new BookTransactionCoordinator(store);
    const files = planDroppedChapterTombstoneRecords([5]);
    expect(files.some((f) => f.path === ".swarm/chapters/0005")).toBe(true);
    expect(files.some((f) => f.path === ".swarm/chapters/5")).toBe(true);
    expect(
      files.every(
        (f) =>
          "tombstone" in f
          && f.tombstone === true
          && (f as { tombstoneKind?: string }).tombstoneKind === "directory",
      ),
    ).toBe(true);

    const result = coordinator.execute({
      id: "tx-coord-ch",
      bookId: "b",
      createdAt: "2026-07-20T00:00:00.000Z",
      intents: [],
      files,
    });
    expect(result.manifest.status).toBe("committed");
    expect(existsSync(padded)).toBe(false);
    expect(existsSync(legacy)).toBe(false);
  });

  it("commit is idempotent when target already matches checksum", () => {
    store.prepare({
      id: "tx-idemp",
      bookId: "b",
      files: [{ path: "f.txt", content: "same" }],
    });
    store.commit("tx-idemp");
    // Re-commit: staged cleaned, target matches → ok
    const again = store.commit("tx-idemp");
    expect(again.status).toBe("committed");
    expect(readFileSync(join(root, "f.txt"), "utf8")).toBe("same");
  });

  it("commit rejects a foreign manifest before mutation or staging cleanup", () => {
    writeFileSync(join(root, "foreign.txt"), "LOCAL");
    store.prepare({
      id: "tx-foreign-commit",
      bookId: "book-b",
      files: [{ path: "foreign.txt", content: "FOREIGN" }],
    });
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });

    expect(() => bound.commit("tx-foreign-commit")).toThrow(
      /book-b.*expectedBookId.*book-a/i,
    );
    expect(readFileSync(join(root, "foreign.txt"), "utf8")).toBe("LOCAL");
    expect(store.readManifest("tx-foreign-commit")!.status).toBe("prepared");
    expect(existsSync(store.stagedPayloadPath("tx-foreign-commit", "foreign.txt"))).toBe(
      true,
    );
  });

  it.each(["prepared", "committing", "committed"] as const)(
    "recoverAll rejects foreign %s manifest without target or transaction mutation",
    (status) => {
      const txId = `tx-foreign-${status}`;
      writeFileSync(join(root, "foreign.txt"), "LOCAL");
      store.prepare({
        id: txId,
        bookId: "book-b",
        files: [{ path: "foreign.txt", content: "FOREIGN" }],
      });
      writeManifestStatus(store, txId, status);

      const bound = new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "book-a",
      });
      const result = bound.recoverAll();

      expect(result.recovered).not.toContain(txId);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]).toMatchObject({ txId });
      expect(result.failed[0]!.error).toMatch(
        /book-b.*expectedBookId.*book-a/i,
      );
      expect(readFileSync(join(root, "foreign.txt"), "utf8")).toBe("LOCAL");
      expect(store.readManifest(txId)!.status).toBe(status);
      expect(existsSync(store.stagedPayloadPath(txId, "foreign.txt"))).toBe(true);
    },
  );

  it("recoverAll accepts a matching book identity", () => {
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });
    bound.prepare({
      id: "tx-matching",
      bookId: "book-a",
      files: [{ path: "matching.txt", content: "MATCH" }],
    });
    writeManifestStatus(bound, "tx-matching", "committing");

    const result = bound.recoverAll();

    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain("tx-matching");
    expect(readFileSync(join(root, "matching.txt"), "utf8")).toBe("MATCH");
    expect(bound.readManifest("tx-matching")!.status).toBe("committed");
    expect(existsSync(bound.stagedDir("tx-matching"))).toBe(false);
  });

  it("recoverAll continues independent transactions after reporting a foreign one", () => {
    store.prepare({
      id: "a-foreign",
      bookId: "book-b",
      files: [{ path: "foreign.txt", content: "FOREIGN" }],
    });
    writeManifestStatus(store, "a-foreign", "committing");
    store.prepare({
      id: "z-matching",
      bookId: "book-a",
      files: [{ path: "matching.txt", content: "MATCH" }],
    });
    writeManifestStatus(store, "z-matching", "committing");

    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });
    const result = bound.recoverAll();

    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({ txId: "a-foreign" });
    expect(result.recovered).toContain("z-matching");
    expect(existsSync(join(root, "foreign.txt"))).toBe(false);
    expect(existsSync(store.stagedPayloadPath("a-foreign", "foreign.txt"))).toBe(true);
    expect(readFileSync(join(root, "matching.txt"), "utf8")).toBe("MATCH");
    expect(existsSync(store.stagedDir("z-matching"))).toBe(false);
  });

  it.each(["prepared", "committing", "committed"] as const)(
    "recoverAll retains reserved legacy %s transaction directory",
    (status) => {
      const seedTxId = `seed-reserved-${status}`;
      const reservedName = `.tmp-foreign-${status}`;
      const reservedDir = join(store.transactionsRoot(), reservedName);
      writeFileSync(join(root, "foreign.txt"), "LOCAL");
      store.prepare({
        id: seedTxId,
        bookId: "book-b",
        files: [{ path: "foreign.txt", content: "FOREIGN" }],
      });
      writeManifestStatus(store, seedTxId, status);
      renameSync(store.txDir(seedTxId), reservedDir);

      const bound = new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "book-a",
      });
      const result = bound.recoverAll();

      expect(result.recovered).not.toContain(reservedName);
      expect(result.failed).toEqual([
        { txId: reservedName, error: "unsafe txId directory name" },
      ]);
      expect(existsSync(reservedDir)).toBe(true);
      expect(existsSync(join(reservedDir, "staged", "foreign.txt"))).toBe(true);
      expect(
        (JSON.parse(readFileSync(join(reservedDir, "manifest.json"), "utf8")) as {
          status: string;
        }).status,
      ).toBe(status);
      expect(readFileSync(join(root, "foreign.txt"), "utf8")).toBe("LOCAL");
    },
  );

  it.each(["prepared", "committing", "committed"] as const)(
    "recoverAll retains foreign crash-left prepare temp with %s manifest",
    (status) => {
      const txId = `foreign-temp-${status}`;
      writeFileSync(join(root, "foreign.txt"), "LOCAL");
      store.prepare({
        id: txId,
        bookId: "book-b",
        files: [{ path: "foreign.txt", content: "FOREIGN" }],
      });
      writeManifestStatus(store, txId, status);
      const temp = moveTransactionToPrepareTemp(store, txId);

      const bound = new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "book-a",
      });
      const result = bound.recoverAll();

      expect(result.recovered).not.toContain(temp.name);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]).toMatchObject({ txId: temp.name });
      expect(result.failed[0]!.error).toMatch(
        /book-b.*expectedBookId.*book-a/i,
      );
      expect(existsSync(temp.path)).toBe(true);
      expect(existsSync(join(temp.path, "staged", "foreign.txt"))).toBe(true);
      expect(readFileSync(join(root, "foreign.txt"), "utf8")).toBe("LOCAL");
    },
  );

  it("recoverAll discards matching prepared crash-left temp", () => {
    store.prepare({
      id: "matching-temp",
      bookId: "book-a",
      files: [{ path: "matching.txt", content: "MATCH" }],
    });
    const temp = moveTransactionToPrepareTemp(store, "matching-temp");
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });

    const result = bound.recoverAll();

    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain(temp.name);
    expect(existsSync(temp.path)).toBe(false);
    expect(existsSync(join(root, "matching.txt"))).toBe(false);
  });

  it("recoverAll discards exact prepare temp without a manifest", () => {
    const name = `.tmp-prepare-orphan-${TEST_PREPARE_TEMP_UUID}`;
    const path = join(store.transactionsRoot(), name);
    mkdirSync(join(path, "staged"), { recursive: true });
    writeFileSync(join(path, "staged", "partial.txt"), "PARTIAL");
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });

    const result = bound.recoverAll();

    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain(name);
    expect(existsSync(path)).toBe(false);
  });

  it("recoverAll retains exact prepare temp with dangling manifest symlink", () => {
    const name = `.tmp-prepare-dangling-${TEST_PREPARE_TEMP_UUID}`;
    const path = join(store.transactionsRoot(), name);
    const manifestPath = join(path, "manifest.json");
    mkdirSync(join(path, "staged"), { recursive: true });
    writeFileSync(join(path, "staged", "evidence.txt"), "EVIDENCE");
    symlinkSync(join(root, "missing-manifest-target.json"), manifestPath);
    expect(existsSync(manifestPath)).toBe(false);
    expect(lstatSync(manifestPath).isSymbolicLink()).toBe(true);
    const bound = new BookTransactionManifestStore({
      bookRoot: root,
      expectedBookId: "book-a",
    });

    const result = bound.recoverAll();

    expect(result.recovered).not.toContain(name);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({ txId: name });
    expect(result.failed[0]!.error).toMatch(/symlink/i);
    expect(lstatSync(manifestPath).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(path, "staged", "evidence.txt"), "utf8")).toBe(
      "EVIDENCE",
    );
  });

  it.each([
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"],
  ] as const)(
    "recoverAll recognizes generated prepare temp for accepted %s transaction id",
    (_label, separator) => {
      const txId = `line${separator}separator`;
      store.prepare({
        id: txId,
        bookId: "book-a",
        files: [{ path: "matching.txt", content: "MATCH" }],
      });
      const temp = moveTransactionToPrepareTemp(store, txId);
      const bound = new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "book-a",
      });

      const result = bound.recoverAll();

      expect(result.failed).toEqual([]);
      expect(result.recovered).toContain(temp.name);
      expect(existsSync(temp.path)).toBe(false);
      expect(existsSync(join(root, "matching.txt"))).toBe(false);
    },
  );

  it.each(["committing", "committed"] as const)(
    "recoverAll retains matching prepare temp with impossible %s status",
    (status) => {
      const txId = `matching-temp-${status}`;
      store.prepare({
        id: txId,
        bookId: "book-a",
        files: [{ path: "matching.txt", content: "MATCH" }],
      });
      writeManifestStatus(store, txId, status);
      const temp = moveTransactionToPrepareTemp(store, txId);
      const bound = new BookTransactionManifestStore({
        bookRoot: root,
        expectedBookId: "book-a",
      });

      const result = bound.recoverAll();

      expect(result.recovered).not.toContain(temp.name);
      expect(result.failed[0]).toMatchObject({ txId: temp.name });
      expect(result.failed[0]!.error).toMatch(/unexpected status/i);
      expect(existsSync(temp.path)).toBe(true);
      expect(existsSync(join(temp.path, "staged", "matching.txt"))).toBe(true);
      expect(existsSync(join(root, "matching.txt"))).toBe(false);
    },
  );

  it("recoverAll discards prepared transactions", () => {
    store.prepare({
      id: "tx-prep",
      bookId: "b",
      files: [{ path: "x.txt", content: "X" }],
    });
    expect(existsSync(store.txDir("tx-prep"))).toBe(true);

    const result = store.recoverAll();
    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain("tx-prep");
    expect(existsSync(store.txDir("tx-prep"))).toBe(false);
    expect(existsSync(join(root, "x.txt"))).toBe(false);
  });

  it("recoverAll roll-forwards committing (partial multi-file + tombstone)", () => {
    writeFileSync(join(root, "kill-me"), "old");

    // Crash after first target applied: simulate by prepare → force committing
    // with one file already applied and staged still present.
    store.prepare({
      id: "tx-rf",
      bookId: "b",
      files: [
        { path: "one.txt", content: "ONE" },
        { path: "two.txt", content: "TWO" },
        { path: "kill-me", tombstone: true },
      ],
    });

    // Manually advance to committing and apply only first file.
    const m = store.readManifest("tx-rf")!;
    writeFileSync(
      store.manifestPath("tx-rf"),
      `${JSON.stringify({ ...m, status: "committing" }, null, 2)}\n`,
    );
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "one.txt"), "ONE");

    const result = store.recoverAll();
    expect(result.failed).toEqual([]);
    expect(result.recovered).toContain("tx-rf");
    expect(readFileSync(join(root, "one.txt"), "utf8")).toBe("ONE");
    expect(readFileSync(join(root, "two.txt"), "utf8")).toBe("TWO");
    expect(existsSync(join(root, "kill-me"))).toBe(false);
    expect(store.readManifest("tx-rf")!.status).toBe("committed");
    expect(existsSync(store.stagedDir("tx-rf"))).toBe(false);
  });

  it("recoverAll fails loud when committing lacks matching target and staged payload", () => {
    store.prepare({
      id: "tx-loud",
      bookId: "b",
      files: [{ path: "missing.txt", content: "Z" }],
    });
    const m = store.readManifest("tx-loud")!;
    writeFileSync(
      store.manifestPath("tx-loud"),
      `${JSON.stringify({ ...m, status: "committing" }, null, 2)}\n`,
    );
    // Wipe staged payload without applying target
    rmSync(store.stagedDir("tx-loud"), { recursive: true, force: true });

    const result = store.recoverAll();
    expect(result.failed.some((f) => f.txId === "tx-loud")).toBe(true);
    expect(result.failed.find((f) => f.txId === "tx-loud")!.error).toMatch(
      /missing staged|cannot silently skip/i,
    );
    expect(existsSync(join(root, "missing.txt"))).toBe(false);
  });

  it("recoverAll cleans residual staging for committed", () => {
    store.prepare({
      id: "tx-clean",
      bookId: "b",
      files: [{ path: "c.txt", content: "C" }],
    });
    store.commit("tx-clean");
    // Re-create residual staged dir
    mkdirSync(store.stagedDir("tx-clean"), { recursive: true });
    writeFileSync(join(store.stagedDir("tx-clean"), "junk"), "j");

    const result = store.recoverAll();
    expect(result.failed).toEqual([]);
    expect(existsSync(store.stagedDir("tx-clean"))).toBe(false);
    expect(readFileSync(join(root, "c.txt"), "utf8")).toBe("C");
  });

  it("simulates restart at every durable boundary via fault hooks", () => {
    const phases: BookTransactionFaultPhase[] = [
      "after_prepared",
      "after_committing",
      "before_target",
      "after_target",
      "after_committed",
    ];

    for (const crashAt of phases) {
      const r = mkBookRoot();
      let crashed = false;
      const s = new BookTransactionManifestStore({
        bookRoot: r,
        now: () => "t",
        onFault: (ctx) => {
          if (!crashed && ctx.phase === crashAt) {
            // Only crash once per run; for before/after_target crash on index 0
            if (
              (crashAt === "before_target" || crashAt === "after_target")
              && ctx.index !== 0
            ) {
              return;
            }
            if (crashAt === "after_target" && ctx.index === 0) {
              // After first of two files
            }
            crashed = true;
            throw new Error(`simulated crash at ${crashAt}`);
          }
        },
      });

      const files = [
        { path: "a.txt", content: `A-${crashAt}` },
        { path: "b.txt", content: `B-${crashAt}` },
      ];

      if (crashAt === "after_prepared") {
        expect(() =>
          s.prepare({ id: "tx", bookId: "b", files }),
        ).toThrow(/simulated crash/);
        // Prepared already durable — recover discards prepared
        const s2 = new BookTransactionManifestStore({ bookRoot: r });
        expect(s2.readManifest("tx")?.status).toBe("prepared");
        s2.recoverAll();
        expect(existsSync(s2.txDir("tx"))).toBe(false);
        expect(existsSync(join(r, "a.txt"))).toBe(false);
        rmSync(r, { recursive: true, force: true });
        continue;
      }

      s.prepare({ id: "tx", bookId: "b", files });

      if (crashAt === "after_committed") {
        // commit will apply then crash after committed write — targets should exist
        expect(() => s.commit("tx")).toThrow(/simulated crash/);
        expect(readFileSync(join(r, "a.txt"), "utf8")).toBe(`A-${crashAt}`);
        expect(readFileSync(join(r, "b.txt"), "utf8")).toBe(`B-${crashAt}`);
        const s2 = new BookTransactionManifestStore({ bookRoot: r });
        expect(s2.readManifest("tx")?.status).toBe("committed");
        s2.recoverAll();
        expect(existsSync(s2.stagedDir("tx"))).toBe(false);
        rmSync(r, { recursive: true, force: true });
        continue;
      }

      // after_committing / before_target / after_target
      expect(() => s.commit("tx")).toThrow(/simulated crash/);
      const s2 = new BookTransactionManifestStore({ bookRoot: r });
      const mid = s2.readManifest("tx");
      expect(mid?.status).toBe("committing");
      const rec = s2.recoverAll();
      expect(rec.failed).toEqual([]);
      expect(readFileSync(join(r, "a.txt"), "utf8")).toBe(`A-${crashAt}`);
      expect(readFileSync(join(r, "b.txt"), "utf8")).toBe(`B-${crashAt}`);
      expect(s2.readManifest("tx")?.status).toBe("committed");
      rmSync(r, { recursive: true, force: true });
    }
  });

  it("validation failure during prepare leaves zero target writes", () => {
    writeFileSync(join(root, "keep.txt"), "KEEP");
    expect(() =>
      store.prepare({
        id: "tx-bad-intent",
        bookId: "b",
        intents: [{ action: "not-a-real-action" }],
        files: [{ path: "new.txt", content: "N" }],
      }),
    ).toThrow();
    expect(readFileSync(join(root, "keep.txt"), "utf8")).toBe("KEEP");
    expect(existsSync(join(root, "new.txt"))).toBe(false);
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it("rejects empty-files commit (schema: committing requires files)", () => {
    store.prepare({
      id: "tx-empty",
      bookId: "b",
      files: [],
    });
    expect(() => store.commit("tx-empty")).toThrow(/empty/i);
  });

  it("prepare rejects portable case-fold and NFC collisions with zero durable state", () => {
    expect(() =>
      store.prepare({
        id: "tx-case",
        bookId: "b",
        files: [
          { path: "Dir/A.json", content: "1" },
          { path: "dir/a.json", content: "2" },
        ],
      }),
    ).toThrow(/portable path collision/i);

    expect(() =>
      store.prepare({
        id: "tx-nfc",
        bookId: "b",
        files: [
          { path: "caf\u00e9.json", content: "1" },
          { path: "cafe\u0301.json", content: "2" },
        ],
      }),
    ).toThrow(/portable path collision/i);

    expect(() =>
      store.prepare({
        id: "tx-sigma",
        bookId: "b",
        files: [
          { path: "n/\u03c3.json", content: "1" },
          { path: "n/\u03c2.json", content: "2" },
        ],
      }),
    ).toThrow(/portable path collision/i);

    expect(() =>
      store.prepare({
        id: "tx-eszett",
        bookId: "b",
        files: [
          { path: "stra\u00dfe.txt", content: "1" },
          { path: "STRASSE.txt", content: "2" },
        ],
      }),
    ).toThrow(/portable path collision/i);

    // Capital sharp S ẞ.json vs SS.json must collide (zero staging).
    expect(() =>
      store.prepare({
        id: "tx-cap-sharp-s",
        bookId: "b",
        files: [
          { path: "\u1e9e.json", content: "1" },
          { path: "SS.json", content: "2" },
        ],
      }),
    ).toThrow(/portable path collision/i);

    // Fail-closed: no staging / transactions tree at all.
    expect(existsSync(store.transactionsRoot())).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });

  it("prepare rejects ADS path with zero target writes", () => {
    expect(() =>
      store.prepare({
        id: "tx-ads",
        bookId: "b",
        files: [{ path: "secret:stream", content: "x" }],
      }),
    ).toThrow(/colon|ADS/i);
    expect(existsSync(store.transactionsRoot())).toBe(false);
  });

  it("commit refuses parent symlink escape (no write outside bookRoot)", () => {
    const outside = join(tmpdir(), `btm-out-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    mkdirSync(outside, { recursive: true });
    try {
      symlinkSync(outside, join(root, "escape"));
      store.prepare({
        id: "tx-sl-parent",
        bookId: "b",
        files: [{ path: "escape/pwned.txt", content: "PWN" }],
      });
      expect(() => store.commit("tx-sl-parent")).toThrow(/symlink/i);
      expect(existsSync(join(outside, "pwned.txt"))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("commit refuses target symlink even when external content checksum matches", () => {
    const outside = join(tmpdir(), `btm-ext-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    mkdirSync(outside, { recursive: true });
    const externalFile = join(outside, "same.txt");
    writeFileSync(externalFile, "SAME-BYTES");
    try {
      symlinkSync(externalFile, join(root, "alias.txt"));
      store.prepare({
        id: "tx-sl-target",
        bookId: "b",
        files: [{ path: "alias.txt", content: "SAME-BYTES" }],
      });
      // Must NOT treat symlink→external matching checksum as already-done.
      expect(() => store.commit("tx-sl-target")).toThrow(/symlink/i);
      // External file unchanged; bookRoot still a symlink not replaced.
      expect(readFileSync(externalFile, "utf8")).toBe("SAME-BYTES");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("recoverAll fails loud on committing tx with portable path collision in manifest", () => {
    store.prepare({
      id: "tx-port-rec",
      bookId: "b",
      files: [{ path: "ok.txt", content: "OK" }],
    });
    const m = store.readManifest("tx-port-rec")!;
    // Hand-edit to introduce case-collision pair while status=committing
    writeFileSync(
      store.manifestPath("tx-port-rec"),
      `${JSON.stringify({
        ...m,
        status: "committing",
        files: [
          { path: "A.json", checksum: sha256("a"), tombstone: false },
          { path: "a.json", checksum: sha256("b"), tombstone: false },
        ],
      }, null, 2)}\n`,
    );
    const result = store.recoverAll();
    expect(result.failed.some((f) => f.txId === "tx-port-rec")).toBe(true);
    expect(result.failed.find((f) => f.txId === "tx-port-rec")!.error).toMatch(
      /portable path collision/i,
    );
  });

  it("allows Chinese path end-to-end", () => {
    store.prepare({
      id: "tx-zh",
      bookId: "b",
      files: [{ path: "设定/角色.json", content: '{"名":"甲"}' }],
    });
    store.commit("tx-zh");
    expect(readFileSync(join(root, "设定", "角色.json"), "utf8")).toBe('{"名":"甲"}');
  });

  it("prepare refuses .swarm symlink — zero writes outside bookRoot", () => {
    const outside = join(
      tmpdir(),
      `btm-swarm-out-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    mkdirSync(outside, { recursive: true });
    try {
      symlinkSync(outside, join(root, ".swarm"));
      expect(() =>
        store.prepare({
          id: "tx-swarm-sl",
          bookId: "b",
          files: [{ path: "x.txt", content: "X" }],
        }),
      ).toThrow(/symlink/i);
      // Outside directory must remain empty (no staged/manifest leak).
      expect(readdirSync(outside)).toEqual([]);
      expect(existsSync(join(root, "x.txt"))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("prepare refuses .swarm/transactions symlink — zero external writes", () => {
    const outside = join(
      tmpdir(),
      `btm-tx-out-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    mkdirSync(outside, { recursive: true });
    mkdirSync(join(root, ".swarm"), { recursive: true });
    try {
      symlinkSync(outside, join(root, ".swarm", "transactions"));
      expect(() =>
        store.prepare({
          id: "tx-tr-sl",
          bookId: "b",
          files: [{ path: "y.txt", content: "Y" }],
        }),
      ).toThrow(/symlink/i);
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("recoverAll fails closed when transactions root is a symlink", () => {
    const outside = join(
      tmpdir(),
      `btm-rec-out-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "planted.txt"), "nope");
    mkdirSync(join(root, ".swarm"), { recursive: true });
    try {
      symlinkSync(outside, join(root, ".swarm", "transactions"));
      const result = store.recoverAll();
      expect(result.failed.length).toBeGreaterThan(0);
      expect(result.failed[0]!.error).toMatch(/symlink/i);
      // Must not delete through the link into outside.
      expect(readFileSync(join(outside, "planted.txt"), "utf8")).toBe("nope");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("recoverAll missing-manifest fails loud and keeps staged forensic evidence", () => {
    store.prepare({
      id: "tx-noman",
      bookId: "b",
      files: [
        { path: "keep-me.txt", content: "FORENSIC" },
        { path: "also.txt", content: "ALSO" },
      ],
    });
    // Strip manifest but leave staged payloads in the final tx dir.
    rmSync(store.manifestPath("tx-noman"), { force: true });
    expect(existsSync(store.stagedPayloadPath("tx-noman", "keep-me.txt"))).toBe(
      true,
    );

    const result = store.recoverAll();
    expect(result.recovered).not.toContain("tx-noman");
    expect(result.failed.some((f) => f.txId === "tx-noman")).toBe(true);
    expect(result.failed.find((f) => f.txId === "tx-noman")!.error).toMatch(
      /missing manifest|forensic/i,
    );
    // Entire tx tree retained (forensic).
    expect(existsSync(store.txDir("tx-noman"))).toBe(true);
    expect(existsSync(store.stagedPayloadPath("tx-noman", "keep-me.txt"))).toBe(
      true,
    );
    expect(readFileSync(store.stagedPayloadPath("tx-noman", "keep-me.txt"), "utf8")).toBe(
      "FORENSIC",
    );
    expect(existsSync(join(root, "keep-me.txt"))).toBe(false);
  });

  it("fsync ordering: committing manifest durable before first target; staging cleaned after committed", () => {
    const log: string[] = [];
    const s = new BookTransactionManifestStore({
      bookRoot: root,
      now: () => "t",
      skipNativeFsync: true,
      onDurability: (e: BookTransactionDurabilityEvent) => {
        if (e.op === "fsync_dir" && e.tag === "manifest:committing:parent") {
          log.push("committing_manifest_synced");
        }
        if (e.op === "fsync_dir" && e.tag === "manifest:committed:parent") {
          log.push("committed_manifest_synced");
        }
        if (e.op === "unlink" && e.tag === "staging_cleanup") {
          log.push("staging_cleanup");
        }
      },
      onFault: (ctx) => {
        if (ctx.phase === "before_target" && ctx.index === 0) {
          log.push("first_target");
        }
      },
    });

    s.prepare({
      id: "tx-sync",
      bookId: "b",
      files: [
        { path: "one.txt", content: "1" },
        { path: "two.txt", content: "2" },
      ],
    });
    s.commit("tx-sync");

    const iCommitting = log.indexOf("committing_manifest_synced");
    const iFirst = log.indexOf("first_target");
    const iCommitted = log.indexOf("committed_manifest_synced");
    const iCleanup = log.indexOf("staging_cleanup");
    expect(iCommitting).toBeGreaterThanOrEqual(0);
    expect(iFirst).toBeGreaterThan(iCommitting);
    expect(iCommitted).toBeGreaterThan(iFirst);
    expect(iCleanup).toBeGreaterThan(iCommitted);
    expect(existsSync(s.stagedDir("tx-sync"))).toBe(false);
    expect(readFileSync(join(root, "one.txt"), "utf8")).toBe("1");
  });

  it("durable nested ancestor mkdir syncs before committed manifest", () => {
    const log: string[] = [];
    const s = new BookTransactionManifestStore({
      bookRoot: root,
      now: () => "t",
      skipNativeFsync: true,
      onDurability: (e: BookTransactionDurabilityEvent) => {
        if (
          e.op === "fsync_dir"
          && (e.tag.includes("target:ancestors:mkdir_new")
            || e.tag.includes("target:ancestors:mkdir_parent"))
        ) {
          log.push(`ancestor_sync:${e.tag}`);
        }
        if (e.op === "fsync_dir" && e.tag === "manifest:committed:parent") {
          log.push("committed_manifest_synced");
        }
      },
    });

    s.prepare({
      id: "tx-nest",
      bookId: "b",
      files: [{ path: "deep/nest/leaf.txt", content: "NEST" }],
    });
    s.commit("tx-nest");

    const ancestorIdx = log.findIndex((x) => x.startsWith("ancestor_sync:"));
    const committedIdx = log.indexOf("committed_manifest_synced");
    expect(ancestorIdx).toBeGreaterThanOrEqual(0);
    expect(committedIdx).toBeGreaterThan(ancestorIdx);
    expect(readFileSync(join(root, "deep", "nest", "leaf.txt"), "utf8")).toBe(
      "NEST",
    );
  });
});
