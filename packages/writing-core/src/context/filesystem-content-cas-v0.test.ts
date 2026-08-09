import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { Sha256 } from "@muses/writing-contracts";
import { canonicalJsonStringify, sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { ContentCasStoreBoundaryV0, ExecutionManifestStoreBoundaryV0, type ContentCasCodecV0 } from "./content-cas-v0.js";
import { FileSystemChapterSpecHeadStoreV0, FileSystemContentCasBackendV0, FileSystemExecutionManifestStoreBackendV0 } from "./filesystem-content-cas-v0.js";
import * as fileStores from "./filesystem-content-cas-v0.js";

type Blob = { readonly hash: Sha256; readonly payload: { readonly value: string } };
const roots: string[] = [];
const ZERO_HASH = "0".repeat(64);

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function root(): string {
  const value = mkdtempSync(join(tmpdir(), "muses-writer-context-cas-"));
  roots.push(value);
  return value;
}

function blob(value: string): Blob {
  const payload = { value };
  return { hash: sha256CanonicalJson(payload as JsonValue), payload };
}

const codec: ContentCasCodecV0<Blob> = {
  label: "filesystem test blob",
  key: (value) => value.hash,
  verify(candidate) {
    const value = candidate as Blob;
    if (value.hash !== sha256CanonicalJson(value.payload as JsonValue)) throw new TypeError("CONTEXT_HASH_MISMATCH");
    return Object.freeze({ hash: value.hash, payload: Object.freeze({ value: value.payload.value }) });
  },
};

function fixtureHash(value: Buffer | string): string { return createHash("sha256").update(value).digest("hex"); }

function writeAuthorityFixture(runtimeRoot: string, records: readonly JsonValue[]): void {
  let previous = ZERO_HASH;
  const frames: Buffer[] = [];
  const hashes: string[] = [];
  records.forEach((record, index) => {
    const payload = Buffer.from(canonicalJsonStringify({ sequence: index + 1, prevFrameHash: previous, record } as JsonValue), "utf8");
    const digest = fixtureHash(payload);
    frames.push(Buffer.concat([Buffer.from(`${payload.length.toString(16).padStart(8, "0")} ${digest} `), payload, Buffer.from("\n")]));
    hashes.push(digest);
    previous = digest;
  });
  const journal = Buffer.concat(frames);
  writeFileSync(join(runtimeRoot, "writer-context.authority.journal"), journal);
  const base = {
    sequence: records.length,
    committedOffset: journal.length,
    frameHash: hashes.at(-1) ?? ZERO_HASH,
    prevFrameHash: hashes.at(-2) ?? ZERO_HASH,
  };
  const checkpoint = { ...base, checksum: fixtureHash(canonicalJsonStringify(base as JsonValue)) };
  const slot = Buffer.from(canonicalJsonStringify(checkpoint as JsonValue), "utf8");
  const padded = Buffer.concat([slot, Buffer.alloc(512 - slot.length, 0x20)]);
  const genesisBase = { sequence: 0, committedOffset: 0, frameHash: ZERO_HASH, prevFrameHash: ZERO_HASH };
  const genesisValue = { ...genesisBase, checksum: fixtureHash(canonicalJsonStringify(genesisBase as JsonValue)) };
  const genesis = Buffer.from(canonicalJsonStringify(genesisValue as JsonValue), "utf8");
  const paddedGenesis = Buffer.concat([genesis, Buffer.alloc(512 - genesis.length, 0x20)]);
  writeFileSync(join(runtimeRoot, "writer-context.authority.checkpoint"), records.length % 2 === 0 ? Buffer.concat([padded, paddedGenesis]) : Buffer.concat([paddedGenesis, padded]));
}

describe("filesystem Writer context stores", () => {
  it("reopens blob and PENDING crash orphans without implying READY", () => {
    const runtimeRoot = root();
    const firstBlob = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "validation-contexts"), codec);
    const value = blob("orphan-after-crash");
    expect(firstBlob.compareAndSetAbsent(value).status).toBe("APPLIED");
    const executionContextId = sha256CanonicalJson({ execution: 1 });
    const firstManifest = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    expect(firstManifest.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" }).status).toBe("APPLIED");

    const reopenedBlob = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "validation-contexts"), codec);
    const reopenedManifest = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    expect(reopenedBlob.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    expect(reopenedManifest.read(executionContextId)).toEqual({ state: "PENDING", executionContextId });
    expect(reopenedBlob.listKeys()).toEqual([value.hash]);
    const hashes = Array.from({ length: 5 }, (_, index) => sha256CanonicalJson({ recovered: index }));
    expect(reopenedManifest.compareAndSet({
      executionContextId,
      expected: "PENDING",
      next: {
        writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!,
        machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]!,
      },
    }).status).toBe("APPLIED");
    expect(reopenedManifest.read(executionContextId)).toMatchObject({ state: "READY", executionContextId });
  });

  it("reconstructs a missing or tampered blob cache from authoritative journal bytes", () => {
    const runtimeRoot = root();
    const store = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "validation-plans"), codec);
    const value = blob("original");
    store.compareAndSetAbsent(value);
    const path = join(runtimeRoot, "validation-plans", `${value.hash.slice(7)}.json`);
    const persisted = JSON.parse(readFileSync(path, "utf8")) as Blob;
    writeFileSync(path, JSON.stringify({ ...persisted, payload: { value: "tampered" } }), "utf8");
    expect(store.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    writeFileSync(path, "{truncated", "utf8");
    expect(store.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    unlinkSync(path);
    expect(store.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(value);
  });

  it("converges two filesystem content-CAS instances and rejects a divergent value under the same key", async () => {
    const runtimeRoot = root();
    const value = blob("same-content");
    const left = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "shared-blobs"), codec);
    const right = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "shared-blobs"), codec);
    const outcomes = await Promise.all([
      Promise.resolve().then(() => left.compareAndSetAbsent(value)),
      Promise.resolve().then(() => right.compareAndSetAbsent(value)),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["APPLIED", "IDEMPOTENT"]);
    expect(left.read(value.hash)).toEqual(right.read(value.hash));
    expect(() => right.compareAndSetAbsent({ hash: value.hash, payload: { value: "divergent" } }))
      .toThrow(/CONTEXT_HASH_MISMATCH/);
  });

  it("converges two reopened manifest stores on one immutable READY CAS", async () => {
    const runtimeRoot = root();
    const executionContextId = sha256CanonicalJson({ execution: 2 });
    const left = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    const right = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    left.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" });
    const hashes = Array.from({ length: 5 }, (_, index) => sha256CanonicalJson({ index }));
    const next = {
      writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!,
      machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]!,
    };
    const outcomes = await Promise.all([
      Promise.resolve().then(() => left.compareAndSet({ executionContextId, expected: "PENDING", next })),
      Promise.resolve().then(() => right.compareAndSet({ executionContextId, expected: "PENDING", next })),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["APPLIED", "IDEMPOTENT"]);
    expect(left.read(executionContextId)).toEqual(right.read(executionContextId));
    const divergent = right.compareAndSet({
      executionContextId,
      expected: "PENDING",
      next: { ...next, bundleHash: sha256CanonicalJson({ divergent: true }) },
    });
    expect(divergent.status).toBe("CONFLICT");
  });

  it("keeps READY monotonic across state loss and atomic-replace crash boundaries", () => {
    const runtimeRoot = root();
    const hashes = Array.from({ length: 5 }, (_, index) => sha256CanonicalJson({ boundary: index }));
    const ready = {
      writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!,
      machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]!,
    };
    const beforeId = sha256CanonicalJson({ execution: "before" });
    let crashBefore = true;
    new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot))
      .compareAndSet({ executionContextId: beforeId, expected: "ABSENT", next: "PENDING" });
    const before = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot, {
      beforeReplace: () => { if (crashBefore) throw new Error("crash:before-state-replace"); },
    }));
    expect(() => before.compareAndSet({ executionContextId: beforeId, expected: "PENDING", next: ready }))
      .toThrow("crash:before-state-replace");
    expect(new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot)).read(beforeId))
      .toEqual({ state: "PENDING", executionContextId: beforeId });
    crashBefore = false;
    expect(before.compareAndSet({ executionContextId: beforeId, expected: "PENDING", next: ready }).status).toBe("APPLIED");

    const afterId = sha256CanonicalJson({ execution: "after" });
    let crashAfter = true;
    new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot))
      .compareAndSet({ executionContextId: afterId, expected: "ABSENT", next: "PENDING" });
    const after = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot, {
      afterReplace: () => { if (crashAfter) throw new Error("crash:after-state-replace"); },
    }));
    expect(() => after.compareAndSet({ executionContextId: afterId, expected: "PENDING", next: ready }))
      .toThrow("crash:after-state-replace");
    crashAfter = false;
    expect(new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot)).read(afterId))
      .toMatchObject({ state: "READY", executionContextId: afterId });

    const statePath = join(runtimeRoot, "execution-manifests", `${afterId.slice(7)}.state.json`);
    unlinkSync(statePath);
    expect(after.read(afterId)).toMatchObject({ state: "READY", executionContextId: afterId });
    writeFileSync(statePath, JSON.stringify({ state: "PENDING", executionContextId: afterId }), "utf8");
    expect(after.read(afterId)).toMatchObject({ state: "READY", executionContextId: afterId });
    expect(JSON.parse(readFileSync(statePath, "utf8"))).toMatchObject({ state: "READY", executionContextId: afterId });
  });

  it("retries a crash immediately before or after the durable PENDING state replace", () => {
    const runtimeRoot = root();
    for (const boundary of ["before", "after"] as const) {
      const executionContextId = sha256CanonicalJson({ pendingBoundary: boundary });
      let crash = true;
      const hooks = boundary === "before"
        ? { beforeReplace: () => { if (crash) throw new Error("crash:before-pending-state-replace"); } }
        : { afterReplace: () => { if (crash) throw new Error("crash:after-pending-state-replace"); } };
      const store = new ExecutionManifestStoreBoundaryV0(
        new FileSystemExecutionManifestStoreBackendV0(runtimeRoot, hooks),
      );
      expect(() => store.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" }))
        .toThrow(`crash:${boundary}-pending-state-replace`);
      const reopened = new ExecutionManifestStoreBoundaryV0(
        new FileSystemExecutionManifestStoreBackendV0(runtimeRoot),
      );
      expect(reopened.read(executionContextId)).toEqual({ state: boundary === "before" ? "ABSENT" : "PENDING", executionContextId });
      crash = false;
      expect(reopened.compareAndSet({ executionContextId, expected: boundary === "before" ? "ABSENT" : "PENDING", next: "PENDING" }).status)
        .toBe(boundary === "before" ? "APPLIED" : "IDEMPOTENT");
      expect(reopened.read(executionContextId)).toEqual({ state: "PENDING", executionContextId });
    }
    const staleLockId = sha256CanonicalJson({ pendingBoundary: "dead-lock-owner" });
    writeFileSync(
      join(runtimeRoot, "writer-context.authority.lock"),
      JSON.stringify({ pid: 2_147_483_647, token: "dead-owner" }),
      "utf8",
    );
    const recovered = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    expect(recovered.compareAndSet({ executionContextId: staleLockId, expected: "ABSENT", next: "PENDING" }).status)
      .toBe("APPLIED");
  });

  it("bounds pages and authoritative journal enumeration while repairing oversized caches", () => {
    const runtimeRoot = root();
    const namespace = "bounded-blobs";
    const backend = new FileSystemContentCasBackendV0(runtimeRoot, namespace, { maxDirectoryEntries: 2 });
    const values = [blob("one"), blob("two"), blob("three")];
    for (const value of values) backend.compareAndSetAbsent(value.hash, value);
    const key = values[0]!.hash;
    const directory = join(runtimeRoot, namespace);
    writeFileSync(join(directory, `${key.slice(7)}.json`), "x".repeat(8 * 1024 * 1024 + 1), "utf8");
    expect(backend.read(key)).toMatchObject({ state: "PRESENT", value: values[0] });
    expect(() => backend.listKeys(undefined, 1001)).toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
    expect(() => backend.listKeys(undefined, 10)).toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
  });

  it("rejects complete-frame suffix deletion and reorder while discarding only uncommitted tail bytes", () => {
    const runtimeRoot = root();
    const backend = new FileSystemContentCasBackendV0(runtimeRoot, "chain-test");
    const one = blob("chain-one");
    const two = blob("chain-two");
    backend.compareAndSetAbsent(one.hash, one);
    backend.compareAndSetAbsent(two.hash, two);
    const journalPath = join(runtimeRoot, "writer-context.authority.journal");
    const committed = readFileSync(journalPath);
    const firstLength = Number.parseInt(committed.toString("ascii", 0, 8), 16);
    const firstEnd = 74 + firstLength + 1;
    writeFileSync(journalPath, committed.subarray(0, firstEnd));
    expect(() => backend.read(one.hash)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
    writeFileSync(journalPath, Buffer.concat([committed.subarray(firstEnd), committed.subarray(0, firstEnd)]));
    expect(() => backend.read(one.hash)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
    writeFileSync(journalPath, committed);
    appendFileSync(journalPath, "uncommitted-crash-tail");
    expect(backend.read(two.hash)).toMatchObject({ state: "PRESENT", value: two });
    const three = blob("chain-three");
    backend.compareAndSetAbsent(three.hash, three);
    expect(backend.read(three.hash)).toMatchObject({ state: "PRESENT", value: three });
  });

  it("rejects READY-before-PENDING, duplicate transitions, and non-contiguous ChapterSpec heads on a valid hash chain", () => {
    const readyId = sha256CanonicalJson({ invalid: "ready-first" });
    const hashes = Array.from({ length: 5 }, (_, index) => sha256CanonicalJson({ invalidHash: index }));
    const readyValue = {
      state: "READY", executionContextId: readyId,
      writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!, machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]!,
    };
    const readyFirstRoot = root();
    writeAuthorityFixture(readyFirstRoot, [{ kind: "manifest-transition-v0", key: readyId, value: readyValue } as unknown as JsonValue]);
    expect(() => new FileSystemExecutionManifestStoreBackendV0(readyFirstRoot).read(readyId)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));

    const duplicateRoot = root();
    const pending = { state: "PENDING", executionContextId: readyId };
    writeAuthorityFixture(duplicateRoot, [
      { kind: "manifest-transition-v0", key: readyId, value: pending } as unknown as JsonValue,
      { kind: "manifest-transition-v0", key: readyId, value: pending } as unknown as JsonValue,
    ]);
    expect(() => new FileSystemExecutionManifestStoreBackendV0(duplicateRoot).read(readyId)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));

    const headRoot = root();
    const r1 = { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ r: 1 }) };
    const r2 = { authority: "test", artifactId: "artifact", revision: "r2", contentHash: sha256CanonicalJson({ r: 2 }) };
    writeAuthorityFixture(headRoot, [{
      kind: "chapter-spec-head-v0", key: "book:chapter:r2",
      value: { bookId: "book", chapterId: "chapter", revisionNumber: 2, operationKey: sha256CanonicalJson({ op: 2 }), expectedHeadRevision: r1, committedRevision: r2 },
    } as unknown as JsonValue]);
    expect(() => new FileSystemChapterSpecHeadStoreV0(headRoot).list("book")).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));

    const nullRoot = root();
    const nullKey = sha256CanonicalJson({ null: true });
    writeAuthorityFixture(nullRoot, [{ kind: "content-cas-v0", namespace: "null-test", key: nullKey, value: null } as unknown as JsonValue]);
    expect(() => new FileSystemContentCasBackendV0(nullRoot, "null-test").read(nullKey)).toThrowError(expect.objectContaining({ code: "CONTRACT_EDGE_MISMATCH" }));
  });

  it("cannot reopen READY after its authoritative referenced blob bytes are removed from the chain", () => {
    const runtimeRoot = root();
    const value = blob("ready-referenced-blob");
    new FileSystemContentCasBackendV0(runtimeRoot, "validation-plans").compareAndSetAbsent(value.hash, value);
    const executionContextId = sha256CanonicalJson({ ready: "requires-blob" });
    const manifests = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    manifests.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" });
    const hashes = Array.from({ length: 5 }, (_, index) => index === 4 ? value.hash : sha256CanonicalJson({ readyHash: index }));
    manifests.compareAndSet({ executionContextId, expected: "PENDING", next: {
      writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!, machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]!,
    } });
    const journalPath = join(runtimeRoot, "writer-context.authority.journal");
    const bytes = readFileSync(journalPath);
    const firstPayload = bytes.indexOf(0x20, 9) + 1;
    bytes[firstPayload] = bytes[firstPayload] === 0x7b ? 0x5b : 0x7b;
    writeFileSync(journalPath, bytes);
    expect(() => new FileSystemExecutionManifestStoreBackendV0(runtimeRoot).read(executionContextId)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
  });

  it("serializes divergent typed ChapterSpec heads across actual processes", async () => {
    const runtimeRoot = root();
    const moduleUrl = new URL("../../dist/index.js", import.meta.url).href;
    const runChild = (record: unknown): Promise<string> => new Promise((resolveChild, rejectChild) => {
      const script = `const m=await import(${JSON.stringify(moduleUrl)});const s=new m.FileSystemChapterSpecHeadStoreV0(${JSON.stringify(runtimeRoot)});process.stdout.write(s.compareAndSetAbsent(${JSON.stringify(record)}));`;
      const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
      child.once("error", rejectChild);
      child.once("exit", (code) => code === 0 ? resolveChild(stdout) : rejectChild(new Error(`child ${code}: ${stderr}`)));
    });
    const revision = { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ revision: 1 }) };
    const [left, right] = await Promise.all([
      runChild({ bookId: "book", chapterId: "chapter", revisionNumber: 1, operationKey: sha256CanonicalJson({ op: "left" }), expectedHeadRevision: null, committedRevision: revision }),
      runChild({ bookId: "book", chapterId: "chapter", revisionNumber: 1, operationKey: sha256CanonicalJson({ op: "right" }), expectedHeadRevision: null, committedRevision: revision }),
    ]);
    expect([left, right].sort()).toEqual(["APPLIED", "CONFLICT"]);
    expect(new FileSystemChapterSpecHeadStoreV0(runtimeRoot).list("book")).toHaveLength(1);
  });

  it("blocks another process while a frame is written but not fsynced or checkpoint-committed", async () => {
    const runtimeRoot = root();
    const moduleUrl = new URL("../../dist/index.js", import.meta.url).href;
    const signal = join(runtimeRoot, "writer-paused");
    const resume = join(runtimeRoot, "writer-resume");
    const value = blob("paused-before-fsync");
    const writerScript = `const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});const wait=new Int32Array(new SharedArrayBuffer(4));const s=new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'paused',{faultHooks:{afterFrameWriteBeforeFsync:()=>{fs.writeFileSync(${JSON.stringify(signal)},'1');process.stdout.write('PAUSED');while(!fs.existsSync(${JSON.stringify(resume)}))Atomics.wait(wait,0,0,5)}}});process.stdout.write(String(s.compareAndSetAbsent(${JSON.stringify(value.hash)},${JSON.stringify(value)}).status));`;
    const writer = spawn(process.execPath, ["--input-type=module", "--eval", writerScript], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise<void>((resolvePaused, rejectPaused) => {
      writer.once("error", rejectPaused);
      writer.stdout.once("data", () => resolvePaused());
    });
    expect(existsSync(signal)).toBe(true);
    const readerScript = `const m=await import(${JSON.stringify(moduleUrl)});const s=new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'paused');process.stdout.write(JSON.stringify(s.read(${JSON.stringify(value.hash)})));`;
    const reader = spawn(process.execPath, ["--input-type=module", "--eval", readerScript], { stdio: ["ignore", "pipe", "pipe"] });
    let readerExited = false;
    let readerOutput = "";
    reader.stdout.on("data", (chunk: Buffer) => { readerOutput += chunk.toString("utf8"); });
    reader.once("exit", () => { readerExited = true; });
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    expect(readerExited).toBe(false);
    writeFileSync(resume, "1", "utf8");
    await Promise.all([
      new Promise<void>((resolveExit, rejectExit) => writer.once("exit", (code) => code === 0 ? resolveExit() : rejectExit(new Error(`writer child ${code}`)))),
      new Promise<void>((resolveExit, rejectExit) => reader.once("exit", (code) => code === 0 ? resolveExit() : rejectExit(new Error(`reader child ${code}`)))),
    ]);
    expect(JSON.parse(readerOutput)).toMatchObject({ state: "PRESENT", value });
  }, 15_000);

  it("reclaims an atomically published owner-token lock after its process is killed", async () => {
    const runtimeRoot = root();
    const store = new FileSystemChapterSpecHeadStoreV0(runtimeRoot);
    const lockPath = join(runtimeRoot, "writer-context.authority.lock");
    const tempPath = join(runtimeRoot, "child-owner.tmp");
    const script = `const f=await import('node:fs');const v=JSON.stringify({pid:process.pid,token:'child-owner-token'});f.writeFileSync(${JSON.stringify(tempPath)},v);f.linkSync(${JSON.stringify(tempPath)},${JSON.stringify(lockPath)});process.stdout.write('LOCKED');setInterval(()=>{},1000);`;
    const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise<void>((resolveLocked, rejectLocked) => {
      child.once("error", rejectLocked);
      child.stdout.once("data", () => resolveLocked());
    });
    child.kill();
    await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
    const revision = { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ revision: "kill" }) };
    expect(store.compareAndSetAbsent({ bookId: "book", chapterId: "after-kill", revisionNumber: 1, operationKey: sha256CanonicalJson({ op: "kill" }), expectedHeadRevision: null, committedRevision: revision })).toBe("APPLIED");
  });

  it("reconciles an exact durable ChapterSpec head after an ambiguous post-fsync failure", () => {
    const runtimeRoot = root();
    let failAfterCommit = true;
    const store = new FileSystemChapterSpecHeadStoreV0(runtimeRoot, {
      afterCheckpointFsync: () => { if (failAfterCommit) throw new Error("crash:ambiguous-after-checkpoint-fsync"); },
    });
    const value = {
      bookId: "book", chapterId: "ambiguous", revisionNumber: 1,
      operationKey: sha256CanonicalJson({ op: "ambiguous" }), expectedHeadRevision: null,
      committedRevision: { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ revision: "ambiguous" }) },
    };
    expect(() => store.compareAndSetAbsent(value)).toThrow("crash:ambiguous-after-checkpoint-fsync");
    expect(new FileSystemChapterSpecHeadStoreV0(runtimeRoot).read("book", "ambiguous", 1)).toEqual(value);
    failAfterCommit = false;
    expect(store.compareAndSetAbsent(value)).toBe("IDEMPOTENT");
  });

  it("standardizes early filesystem failures and refuses symlink-backed reads", () => {
    const runtimeRoot = root();
    const notDirectory = join(runtimeRoot, "not-a-directory");
    writeFileSync(notDirectory, "file", "utf8");
    expect(() => new FileSystemContentCasBackendV0(notDirectory, "blobs"))
      .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));

    const backend = new FileSystemContentCasBackendV0(runtimeRoot, "safe-reads");
    const value = blob("symlink");
    backend.compareAndSetAbsent(value.hash, value);
    const key = value.hash;
    unlinkSync(join(runtimeRoot, "safe-reads", `${key.slice(7)}.json`));
    const target = join(runtimeRoot, "target.json");
    writeFileSync(target, "{}", "utf8");
    try {
      symlinkSync(target, join(runtimeRoot, "safe-reads", `${key.slice(7)}.json`), "file");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "EPERM") return;
      throw cause;
    }
    expect(() => backend.read(key)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
  });

  it("loops short writes, rereads committed bytes, and hides the raw journal namespace", () => {
    const runtimeRoot = root();
    const backend = new FileSystemContentCasBackendV0(runtimeRoot, "short-writes", { faultHooks: { maxWriteChunkBytes: 3 } });
    const value = blob("short-write-value");
    expect(backend.compareAndSetAbsent(value.hash, value)).toMatchObject({ status: "APPLIED", current: value });
    expect(backend.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    expect(Object.prototype.hasOwnProperty.call(fileStores, "FileSystemWriterContextJournalV0")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(fileStores, "WriterContextAuthorityJournal")).toBe(false);
  });
});
