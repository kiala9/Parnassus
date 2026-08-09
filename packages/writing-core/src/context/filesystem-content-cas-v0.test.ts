import { appendFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import type { Sha256 } from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { ContentCasStoreBoundaryV0, ExecutionManifestStoreBoundaryV0, type ContentCasCodecV0 } from "./content-cas-v0.js";
import { FileSystemContentCasBackendV0, FileSystemExecutionManifestStoreBackendV0, FileSystemWriterContextJournalV0 } from "./filesystem-content-cas-v0.js";

type Blob = { readonly hash: Sha256; readonly payload: { readonly value: string } };
const roots: string[] = [];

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

  it("fails closed after a persisted blob is tampered", () => {
    const runtimeRoot = root();
    const store = new ContentCasStoreBoundaryV0(new FileSystemContentCasBackendV0(runtimeRoot, "validation-plans"), codec);
    const value = blob("original");
    store.compareAndSetAbsent(value);
    const path = join(runtimeRoot, "validation-plans", `${value.hash.slice(7)}.json`);
    const persisted = JSON.parse(readFileSync(path, "utf8")) as Blob;
    writeFileSync(path, JSON.stringify({ ...persisted, payload: { value: "tampered" } }), "utf8");
    expect(() => store.read(value.hash)).toThrow(/CONTEXT_HASH_MISMATCH/);
    writeFileSync(path, "{truncated", "utf8");
    expect(() => store.read(value.hash)).toThrow(/CONTEXT_HASH_MISMATCH.*persisted JSON/);
    unlinkSync(path);
    expect(store.read(value.hash)).toEqual({ state: "ABSENT" });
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
      join(runtimeRoot, "execution-manifests", `${staleLockId.slice(7)}.transition.lock`),
      JSON.stringify({ pid: 2_147_483_647, token: "dead-owner" }),
      "utf8",
    );
    const recovered = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    expect(recovered.compareAndSet({ executionContextId: staleLockId, expected: "ABSENT", next: "PENDING" }).status)
      .toBe("APPLIED");
  });

  it("bounds persisted bytes, page size, and directory enumeration", () => {
    const runtimeRoot = root();
    const namespace = "bounded-blobs";
    const backend = new FileSystemContentCasBackendV0(runtimeRoot, namespace, { maxDirectoryEntries: 2 });
    const key = sha256CanonicalJson({ oversized: true });
    const directory = join(runtimeRoot, namespace);
    writeFileSync(join(directory, `${key.slice(7)}.json`), "x".repeat(8 * 1024 * 1024 + 1), "utf8");
    expect(() => backend.read(key)).toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
    expect(() => backend.listKeys(undefined, 1001)).toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
    writeFileSync(join(directory, `${"a".repeat(64)}.json`), "{}", "utf8");
    writeFileSync(join(directory, `${"b".repeat(64)}.json`), "{}", "utf8");
    expect(() => backend.listKeys(undefined, 10)).toThrowError(expect.objectContaining({ code: "CONTEXT_WORK_LIMIT" }));
  });

  it("ignores only a crash-truncated journal tail and fails closed on committed interior corruption", () => {
    const runtimeRoot = root();
    const journal = new FileSystemWriterContextJournalV0(runtimeRoot);
    expect(journal.appendUnique({ kind: "test-v0", key: "one", value: { ordinal: 1 } })).toBe("APPLIED");
    expect(journal.appendUnique({ kind: "test-v0", key: "two", value: { ordinal: 2 } })).toBe("APPLIED");
    const journalPath = join(runtimeRoot, "writer-context.authority.journal");
    appendFileSync(journalPath, "00000020 deadbeef");
    expect(new FileSystemWriterContextJournalV0(runtimeRoot).records("test-v0")).toHaveLength(2);
    expect(new FileSystemWriterContextJournalV0(runtimeRoot).appendUnique({ kind: "test-v0", key: "three", value: { ordinal: 3 } })).toBe("APPLIED");
    expect(new FileSystemWriterContextJournalV0(runtimeRoot).records("test-v0")).toHaveLength(3);
    const repaired = readFileSync(journalPath);
    const corrupt = Buffer.from(repaired);
    const firstPayload = corrupt.indexOf(0x20, 9) + 1;
    corrupt[firstPayload] = corrupt[firstPayload] === 0x7b ? 0x5b : 0x7b;
    writeFileSync(journalPath, corrupt);
    expect(() => new FileSystemWriterContextJournalV0(runtimeRoot).records()).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
  });

  it("serializes divergent READY/head claims across actual processes", async () => {
    const runtimeRoot = root();
    const moduleUrl = new URL("../../dist/index.js", import.meta.url).href;
    const runChild = (record: unknown): Promise<string> => new Promise((resolveChild, rejectChild) => {
      const script = `const m=await import(${JSON.stringify(moduleUrl)});const j=new m.FileSystemWriterContextJournalV0(${JSON.stringify(runtimeRoot)});process.stdout.write(j.appendUnique(${JSON.stringify(record)}));`;
      const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
      child.once("error", rejectChild);
      child.once("exit", (code) => code === 0 ? resolveChild(stdout) : rejectChild(new Error(`child ${code}: ${stderr}`)));
    });
    const key = sha256CanonicalJson({ crossProcess: "same-head-slot" });
    const [left, right] = await Promise.all([
      runChild({ kind: "chapter-spec-head-v0", key, value: { operationKey: "left" } }),
      runChild({ kind: "chapter-spec-head-v0", key, value: { operationKey: "right" } }),
    ]);
    expect([left, right].sort()).toEqual(["APPLIED", "CONFLICT"]);
    expect(new FileSystemWriterContextJournalV0(runtimeRoot).records("chapter-spec-head-v0")).toHaveLength(1);
  });

  it("reclaims an atomically published owner-token lock after its process is killed", async () => {
    const runtimeRoot = root();
    new FileSystemWriterContextJournalV0(runtimeRoot);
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
    const journal = new FileSystemWriterContextJournalV0(runtimeRoot);
    expect(journal.appendUnique({ kind: "test-v0", key: "after-kill", value: { recovered: true } })).toBe("APPLIED");
  });

  it("standardizes early filesystem failures and refuses symlink-backed reads", () => {
    const runtimeRoot = root();
    const notDirectory = join(runtimeRoot, "not-a-directory");
    writeFileSync(notDirectory, "file", "utf8");
    expect(() => new FileSystemContentCasBackendV0(notDirectory, "blobs"))
      .toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));

    const backend = new FileSystemContentCasBackendV0(runtimeRoot, "safe-reads");
    const key = sha256CanonicalJson({ symlink: true });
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
});
