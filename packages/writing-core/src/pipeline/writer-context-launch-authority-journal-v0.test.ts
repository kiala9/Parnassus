import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunMeta } from "@muses/writing-contracts";
import {
  createPipelineOwnedFsRunArchiveStoreV0,
  FsRunArchiveStore,
} from "../run-archive/fs-run-archive-store.js";
import { mintWriterContextLaunchIssuanceCapabilityV0 } from "./writer-context-launch-issuance-capability-v0.js";
import { WriterContextLaunchAuthorityJournalV0 } from "./writer-context-launch-authority-journal-v0.js";
import {
  buildWriterContextRunGenesisAuthorityV0,
} from "./writer-context-launch-v0.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "launch-auth-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function meta(over: Partial<RunMeta> = {}): RunMeta {
  return {
    runId: "r1",
    chapter: 3,
    bookId: "book-1",
    startedAt: 1000,
    status: "staged",
    recordingComplete: true,
    ...over,
  };
}

function authorityPaths(bookRoot: string): {
  readonly journal: string;
  readonly checkpoint: string;
} {
  const dir = path.join(bookRoot, ".swarm", "writer-context-launch-authority");
  return {
    journal: path.join(dir, "launch.authority.journal"),
    checkpoint: path.join(dir, "launch.authority.checkpoint"),
  };
}

describe("Writer-context launch authority journal attestation", () => {
  it("rejects reminted genesis plus rewritten meta without journal attestation", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(store.beginRun(meta({
      writerContextLaunchMode: "FORMAL_CANARY",
      runArchiveProtocol: "writer-context-launch-v0",
    })).ok).toBe(true);

    // Attacker remints a self-consistent LEGACY genesis and rewrites mutable meta.
    const forged = buildWriterContextRunGenesisAuthorityV0(
      {
        schemaVersion: "writer-context-run-genesis-v0",
        runId: "r1",
        bookId: "book-1",
        chapter: 3,
        mode: "LEGACY",
      },
      mintWriterContextLaunchIssuanceCapabilityV0(),
    );
    const genesisPath = path.join(root, ".swarm", "runs", "r1", "launch-genesis.json");
    writeFileSync(genesisPath, JSON.stringify({
      genesis: forged,
      journalFrameHash: "a".repeat(64),
    }, null, 2), "utf-8");
    const metaPath = path.join(root, ".swarm", "runs", "r1", "meta.json");
    const current = JSON.parse(readFileSync(metaPath, "utf-8")) as RunMeta;
    writeFileSync(metaPath, JSON.stringify({
      ...current,
      writerContextLaunchMode: "LEGACY",
    }, null, 2), "utf-8");

    expect(() => store.resolveAttestedLaunchMode(store.readMeta("r1")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
    // Journal attestation still reports the Pipeline-issued FORMAL_CANARY identity.
    expect(store.readLaunchGenesis("r1")?.mode).toBe("FORMAL_CANARY");
  });

  it("rejects forged pre-writer-context-launch-v0 markers on v2-era archives", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(store.beginRun(meta({
      runId: "canary-run",
      writerContextLaunchMode: "FORMAL_CANARY",
      runArchiveProtocol: "writer-context-launch-v0",
    })).ok).toBe(true);

    // Second run tries to look "old" via mutable meta only.
    const forgedMeta = meta({
      runId: "forged-old",
      runArchiveProtocol: "pre-writer-context-launch-v0",
    });
    const dir = path.join(root, ".swarm", "runs", "forged-old");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify(forgedMeta, null, 2), "utf-8");
    writeFileSync(path.join(dir, "events.jsonl"), "", "utf-8");

    expect(() => store.resolveAttestedLaunchMode(store.readMeta("forged-old")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
  });

  it("does not mint a migration stamp from a forged pre-v0 marker in an authority-empty book", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    const forgedMeta = meta({
      runId: "forged-empty",
      runArchiveProtocol: "pre-writer-context-launch-v0",
      writerContextLaunchMode: undefined,
    });
    const dir = path.join(root, ".swarm", "runs", "forged-empty");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify(forgedMeta, null, 2), "utf-8");
    writeFileSync(path.join(dir, "events.jsonl"), "", "utf-8");

    expect(() => store.resolveAttestedLaunchMode(store.readMeta("forged-empty")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
    // Reopen must still see an authority-empty journal (no auto-stamp).
    const reopened = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(() => reopened.resolveAttestedLaunchMode(reopened.readMeta("forged-empty")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
  });

  it("recovers LEGACY for genuinely-old archives via authorized migration stamp", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(store.beginRun(meta({
      runId: "legacy-run",
      runArchiveProtocol: "pre-writer-context-launch-v0",
      writerContextLaunchMode: undefined,
    })).ok).toBe(true);
    expect(store.resolveAttestedLaunchMode(store.readMeta("legacy-run"))).toBe("LEGACY");
  });

  it("fails closed when a shorter journal is restored while a newer run dir remains", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(store.beginRun(meta({
      runId: "r1",
      writerContextLaunchMode: "LEGACY",
    })).ok).toBe(true);

    const paths = authorityPaths(root);
    const snapDir = path.join(root, "_snap");
    mkdirSync(snapDir, { recursive: true });
    copyFileSync(paths.journal, path.join(snapDir, "journal"));
    copyFileSync(paths.checkpoint, path.join(snapDir, "checkpoint"));

    expect(store.beginRun(meta({
      runId: "r2",
      chapter: 4,
      writerContextLaunchMode: "LEGACY",
    })).ok).toBe(true);
    expect(store.resolveAttestedLaunchMode(store.readMeta("r2"))).toBe("LEGACY");

    // Sol rollback probe: restore pre-r2 journal+checkpoints while r2 dir remains.
    copyFileSync(path.join(snapDir, "journal"), paths.journal);
    copyFileSync(path.join(snapDir, "checkpoint"), paths.checkpoint);

    expect(() => createPipelineOwnedFsRunArchiveStoreV0(root))
      .toThrow(/ABORTED_RESTART_REQUIRED|does not attest run directory r2|suffix rollback/);
  });

  it("rejects beginRun and journal issuance without a live capability", () => {
    const bare = new FsRunArchiveStore({ rootDir: root });
    expect(() => bare.beginRun(meta({ writerContextLaunchMode: "LEGACY" })))
      .toThrow(/ABORTED_RESTART_REQUIRED|launch-issuance capability/);

    const journal = new WriterContextLaunchAuthorityJournalV0(root);
    expect(() => journal.issueRunGenesis(
      {
        runId: "r-cap",
        bookId: "book-1",
        chapter: 1,
        mode: "LEGACY",
      },
      { brand: "writer-context-launch-issuance-v0" },
    )).toThrow(/ABORTED_RESTART_REQUIRED|live Pipeline capability/);
    expect(() => journal.issueLegacyMigrationStamp(
      {
        runId: "r-cap-legacy",
        bookId: "book-1",
        chapter: 1,
      },
      { brand: "writer-context-launch-issuance-v0" },
    )).toThrow(/ABORTED_RESTART_REQUIRED|live Pipeline capability/);
  });

  it("rejects genesis builder calls without a live capability", () => {
    expect(() => buildWriterContextRunGenesisAuthorityV0(
      {
        schemaVersion: "writer-context-run-genesis-v0",
        runId: "r1",
        bookId: "book-1",
        chapter: 1,
        mode: "LEGACY",
      },
      { brand: "writer-context-launch-issuance-v0" },
    )).toThrow(/ABORTED_RESTART_REQUIRED|live Pipeline capability/);
  });

  it("keeps genesis builders and issuance mint out of the public barrel", () => {
    const barrel = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    expect(barrel).not.toContain("buildWriterContextRunGenesisAuthorityV0");
    expect(barrel).not.toContain("verifyWriterContextRunGenesisAuthorityV0");
    expect(barrel).not.toContain("mintWriterContextLaunchIssuanceCapabilityV0");
    expect(barrel).not.toContain("WriterContextLaunchAuthorityJournalV0");
    expect(barrel).not.toContain("createPipelineOwnedFsRunArchiveStoreV0");
  });

  it("enumerates the live package surface and seals issuance mint/factory reachability", async () => {
    const publicCore = await import("../index.js") as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(publicCore, "createPipelineOwnedFsRunArchiveStoreV0"))
      .toBe(false);
    expect(Object.prototype.hasOwnProperty.call(publicCore, "mintWriterContextLaunchIssuanceCapabilityV0"))
      .toBe(false);
    expect(Object.prototype.hasOwnProperty.call(publicCore, "WriterContextLaunchAuthorityJournalV0"))
      .toBe(false);
    expect(Object.prototype.hasOwnProperty.call(publicCore, "FsRunArchiveStore")).toBe(true);

    const pkg = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { exports?: Record<string, unknown> };
    expect(pkg.exports).toEqual({
      ".": {
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
      },
    });
    const exportKeys = Object.keys(pkg.exports ?? {});
    expect(exportKeys).toEqual(["."]);
    expect(exportKeys.some((key) => key.includes("run-archive") || key.includes("issuance")))
      .toBe(false);
  });

  it("public-surface exploit (a): forged pre-v0 meta cannot mint a LEGACY stamp", () => {
    // Only public constructor remaining — no issuance capability.
    const publicStore = new FsRunArchiveStore({ rootDir: root });
    const forgedMeta = meta({
      runId: "forged-public",
      runArchiveProtocol: "pre-writer-context-launch-v0",
      writerContextLaunchMode: undefined,
    });
    const dir = path.join(root, ".swarm", "runs", "forged-public");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify(forgedMeta, null, 2), "utf-8");
    writeFileSync(path.join(dir, "events.jsonl"), "", "utf-8");

    expect(() => publicStore.beginRun(forgedMeta))
      .toThrow(/ABORTED_RESTART_REQUIRED|launch-issuance capability/);
    expect(() => publicStore.resolveAttestedLaunchMode(publicStore.readMeta("forged-public")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);

    const journal = new WriterContextLaunchAuthorityJournalV0(root);
    expect(journal.hasLegacyMigrationStamp({
      runId: "forged-public",
      bookId: "book-1",
      chapter: 3,
    })).toBe(false);
  });

  it("public-surface exploit (b): deleting authority + public beginRun cannot re-mint LEGACY", () => {
    const owned = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(owned.beginRun(meta({
      runId: "canary-public",
      writerContextLaunchMode: "FORMAL_CANARY",
      runArchiveProtocol: "writer-context-launch-v0",
    })).ok).toBe(true);

    const authDir = path.join(root, ".swarm", "writer-context-launch-authority");
    rmSync(authDir, { recursive: true, force: true });
    const runDir = path.join(root, ".swarm", "runs", "canary-public");
    rmSync(path.join(runDir, "launch-genesis.json"), { force: true });
    const metaPath = path.join(runDir, "meta.json");
    const current = JSON.parse(readFileSync(metaPath, "utf-8")) as RunMeta;
    writeFileSync(metaPath, JSON.stringify({
      ...current,
      writerContextLaunchMode: "LEGACY",
      runArchiveProtocol: "pre-writer-context-launch-v0",
    }, null, 2), "utf-8");

    const publicStore = new FsRunArchiveStore({ rootDir: root });
    expect(() => publicStore.beginRun({
      ...current,
      writerContextLaunchMode: "LEGACY",
      runArchiveProtocol: "pre-writer-context-launch-v0",
    })).toThrow(/ABORTED_RESTART_REQUIRED|launch-issuance capability/);

    // Resolve must also fail closed — no stamp was minted.
    expect(() => publicStore.resolveAttestedLaunchMode(publicStore.readMeta("canary-public")))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
  });

  it("rejects legacy migration stamps whose bookId/chapter diverge from expected identity", () => {
    const store = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(store.beginRun(meta({
      runId: "legacy-id",
      bookId: "book-1",
      chapter: 3,
      runArchiveProtocol: "pre-writer-context-launch-v0",
      writerContextLaunchMode: undefined,
    })).ok).toBe(true);

    const journal = new WriterContextLaunchAuthorityJournalV0(root);
    expect(journal.hasLegacyMigrationStamp({
      runId: "legacy-id",
      bookId: "book-1",
      chapter: 3,
    })).toBe(true);
    expect(() => journal.hasLegacyMigrationStamp({
      runId: "legacy-id",
      bookId: "book-forged",
      chapter: 3,
    })).toThrow(/ABORTED_RESTART_REQUIRED|identity mismatch/);
    expect(() => journal.hasLegacyMigrationStamp({
      runId: "legacy-id",
      bookId: "book-1",
      chapter: 99,
    })).toThrow(/ABORTED_RESTART_REQUIRED|identity mismatch/);

    // Store resolve uses meta identity; a rewritten chapter fails closed.
    const metaPath = path.join(root, ".swarm", "runs", "legacy-id", "meta.json");
    const current = JSON.parse(readFileSync(metaPath, "utf-8")) as RunMeta;
    writeFileSync(metaPath, JSON.stringify({ ...current, chapter: 99 }, null, 2), "utf-8");
    expect(() => store.resolveAttestedLaunchMode(store.readMeta("legacy-id")))
      .toThrow(/ABORTED_RESTART_REQUIRED|identity mismatch/);
  });

  it("issuance capability is not reachable as an own/enumerable/gettable property", () => {
    const owned = createPipelineOwnedFsRunArchiveStoreV0(root);
    expect(Object.prototype.hasOwnProperty.call(owned, "issuanceCapability")).toBe(false);
    expect(Object.keys(owned as object)).not.toContain("issuanceCapability");
    expect(Object.getOwnPropertyNames(owned)).not.toContain("issuanceCapability");
    expect(
      Reflect.ownKeys(owned).some((key) => String(key) === "issuanceCapability"),
    ).toBe(false);
    expect(
      (owned as { issuanceCapability?: unknown }).issuanceCapability,
    ).toBeUndefined();
    // beginRun still works — capability is held in a true private slot.
    expect(owned.beginRun(meta({ runId: "private-slot-ok" })).ok).toBe(true);
  });
});
