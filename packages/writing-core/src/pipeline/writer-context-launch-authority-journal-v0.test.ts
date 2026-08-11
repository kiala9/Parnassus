import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunMeta } from "@muses/writing-contracts";
import { FsRunArchiveStore } from "../run-archive/fs-run-archive-store.js";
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

describe("Writer-context launch authority journal attestation", () => {
  it("rejects reminted genesis plus rewritten meta without journal attestation", () => {
    const store = new FsRunArchiveStore({ rootDir: root });
    expect(store.beginRun(meta({
      writerContextLaunchMode: "FORMAL_CANARY",
      runArchiveProtocol: "writer-context-launch-v0",
    })).ok).toBe(true);

    // Attacker remints a self-consistent LEGACY genesis and rewrites mutable meta.
    const forged = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: "writer-context-run-genesis-v0",
      runId: "r1",
      bookId: "book-1",
      chapter: 3,
      mode: "LEGACY",
    });
    const genesisPath = path.join(root, ".swarm", "runs", "r1", "launch-genesis.json");
    writeFileSync(genesisPath, JSON.stringify(forged, null, 2), "utf-8");
    const metaPath = path.join(root, ".swarm", "runs", "r1", "meta.json");
    const current = JSON.parse(readFileSync(metaPath, "utf-8")) as RunMeta;
    writeFileSync(metaPath, JSON.stringify({
      ...current,
      writerContextLaunchMode: "LEGACY",
    }, null, 2), "utf-8");

    expect(() => store.resolveAttestedLaunchMode(store.readMeta("r1")))
      .toThrow(/ABORTED_RESTART_REQUIRED|diverges from journal/);
    // Journal attestation still reports the Pipeline-issued FORMAL_CANARY identity.
    expect(store.readLaunchGenesis("r1")?.mode).toBe("FORMAL_CANARY");
  });

  it("rejects forged pre-writer-context-launch-v0 markers on v2-era archives", () => {
    const store = new FsRunArchiveStore({ rootDir: root });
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

  it("recovers LEGACY for genuinely-old archives via authorized migration stamp", () => {
    const store = new FsRunArchiveStore({ rootDir: root });
    expect(store.beginRun(meta({
      runId: "legacy-run",
      runArchiveProtocol: "pre-writer-context-launch-v0",
      writerContextLaunchMode: undefined,
    })).ok).toBe(true);
    expect(store.resolveAttestedLaunchMode(store.readMeta("legacy-run"))).toBe("LEGACY");
  });

  it("keeps genesis builders out of the public barrel", () => {
    const barrel = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    expect(barrel).not.toContain("buildWriterContextRunGenesisAuthorityV0");
    expect(barrel).not.toContain("verifyWriterContextRunGenesisAuthorityV0");
  });
});
