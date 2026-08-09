import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { Sha256 } from "@muses/writing-contracts";
import { canonicalJsonStringify, sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { ContentCasStoreBoundaryV0, ExecutionManifestStoreBoundaryV0, type ContentCasCodecV0 } from "./content-cas-v0.js";
import { createPipelineOwnedChapterSpecPersistenceV0, FileSystemChapterSpecHeadStoreV0, FileSystemContentCasBackendV0, FileSystemExecutionManifestStoreBackendV0 } from "./filesystem-content-cas-v0.js";
import * as fileStores from "./filesystem-content-cas-v0.js";
import * as publicCore from "../index.js";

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
  writeFileSync(join(runtimeRoot, "writer-context.authority.checkpoint"), Buffer.concat([padded, padded]));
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

  it("replicates, heals, and never rolls back PENDING, READY, or ChapterSpec heads after single-slot loss", () => {
    const runtimeRoot = root();
    const manifests = new ExecutionManifestStoreBoundaryV0(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot));
    const executionContextId = sha256CanonicalJson({ checkpoint: "dual-slot" });
    manifests.compareAndSet({ executionContextId, expected: "ABSENT", next: "PENDING" });
    const checkpointPath = join(runtimeRoot, "writer-context.authority.checkpoint");
    const corruptSlot = (slot: number): void => {
      const bytes = readFileSync(checkpointPath);
      bytes.fill(0x00, slot * 512, (slot + 1) * 512);
      writeFileSync(checkpointPath, bytes);
    };
    const expectHealed = (): void => {
      const bytes = readFileSync(checkpointPath);
      expect(bytes.subarray(0, 512).equals(bytes.subarray(512))).toBe(true);
    };
    corruptSlot(0);
    expect(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot).read(executionContextId)).toMatchObject({ state: "PENDING" });
    expectHealed();

    const hashes = Array.from({ length: 5 }, (_, index) => sha256CanonicalJson({ dualSlotHash: index }));
    manifests.compareAndSet({ executionContextId, expected: "PENDING", next: { writerAgentContextId: hashes[0]!, writerInvocationIssuanceHash: hashes[1]!, machineTokenAuthorityHash: hashes[2]!, bundleHash: hashes[3]!, validationPlanHash: hashes[4]! } });
    corruptSlot(1);
    expect(new FileSystemExecutionManifestStoreBackendV0(runtimeRoot).read(executionContextId)).toMatchObject({ state: "READY" });
    expectHealed();

    const revision = { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ checkpoint: "head" }) };
    const head = { bookId: "book", chapterId: "checkpoint-head", revisionNumber: 1, operationKey: sha256CanonicalJson({ checkpoint: "head-op" }), expectedHeadRevision: null, committedRevision: revision };
    new FileSystemChapterSpecHeadStoreV0(runtimeRoot).compareAndSetAbsent(head);
    corruptSlot(0);
    expect(new FileSystemChapterSpecHeadStoreV0(runtimeRoot).read("book", "checkpoint-head", 1)).toEqual(head);
    expectHealed();
  });

  it("accepts and heals a first-slot committed checkpoint but fails closed on an ambiguous older slot plus suffix", () => {
    const committedRoot = root();
    const value = blob("first-slot-committed");
    const interrupted = new FileSystemContentCasBackendV0(committedRoot, "checkpoint-first", { faultHooks: { afterFirstCheckpointSlotFsync: () => { throw new Error("crash:first-slot-fsynced"); } } });
    expect(() => interrupted.compareAndSetAbsent(value.hash, value)).toThrow("crash:first-slot-fsynced");
    expect(new FileSystemContentCasBackendV0(committedRoot, "checkpoint-first").read(value.hash)).toMatchObject({ state: "PRESENT", value });
    const healed = readFileSync(join(committedRoot, "writer-context.authority.checkpoint"));
    expect(healed.subarray(0, 512).equals(healed.subarray(512))).toBe(true);

    const ambiguousRoot = root();
    const ambiguous = blob("ambiguous-torn-first");
    const beforeCheckpoint = new FileSystemContentCasBackendV0(ambiguousRoot, "checkpoint-ambiguous", { faultHooks: { afterFrameWriteBeforeFsync: () => { throw new Error("crash:before-checkpoint"); } } });
    expect(() => beforeCheckpoint.compareAndSetAbsent(ambiguous.hash, ambiguous)).toThrow("crash:before-checkpoint");
    const checkpointPath = join(ambiguousRoot, "writer-context.authority.checkpoint");
    const bytes = readFileSync(checkpointPath);
    bytes.fill(0x00, 0, 512);
    writeFileSync(checkpointPath, bytes);
    expect(() => new FileSystemContentCasBackendV0(ambiguousRoot, "checkpoint-ambiguous").read(ambiguous.hash)).toThrowError(expect.objectContaining({ code: "CONTEXT_HASH_MISMATCH" }));
  });

  it("repairs genesis after locked create, truncate, and partial-write provisioning crashes", () => {
    for (const [label, faultHooks] of [
      ["create", { afterJournalProvision: () => { throw new Error("crash:journal-created"); } }],
      ["truncate", { afterCheckpointTruncate: () => { throw new Error("crash:checkpoint-truncated"); } }],
      ["partial", { afterFirstGenesisSlotWrite: () => { throw new Error("crash:checkpoint-partial"); } }],
    ] as const) {
      const runtimeRoot = root();
      expect(() => new FileSystemContentCasBackendV0(runtimeRoot, `provision-${label}`, { faultHooks })).toThrow(/^crash:/);
      const reopened = new FileSystemContentCasBackendV0(runtimeRoot, `provision-${label}`);
      const value = blob(`provision-${label}`);
      expect(reopened.compareAndSetAbsent(value.hash, value)).toMatchObject({ status: "APPLIED" });
      expect(reopened.read(value.hash)).toMatchObject({ state: "PRESENT", value });
    }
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

    const appendRoot = root();
    const appendStore = new FileSystemChapterSpecHeadStoreV0(appendRoot);
    expect(() => appendStore.compareAndSetAbsent({ bookId: "book", chapterId: "chapter", revisionNumber: 2, operationKey: sha256CanonicalJson({ forged: 2 }), expectedHeadRevision: r1, committedRevision: r2 }))
      .toThrowError(expect.objectContaining({ code: "CONTRACT_EDGE_MISMATCH" }));
    expect(appendStore.list("book")).toEqual([]);
    expect(appendStore.compareAndSetAbsent({ bookId: "book", chapterId: "chapter", revisionNumber: 1, operationKey: sha256CanonicalJson({ forged: 1 }), expectedHeadRevision: null, committedRevision: r1 })).toBe("APPLIED");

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
    const moduleUrl = new URL("../../dist/context/filesystem-content-cas-v0.js", import.meta.url).href;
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

  it("helps reclaim barriers after crashes at publish, quarantine, and pre-removal boundaries", () => {
    for (const [label, faultHooks] of [
      ["published", { afterReclaimBarrierPublished: () => { throw new Error("crash:barrier-published"); } }],
      ["quarantined", { afterStaleLockQuarantined: () => { throw new Error("crash:stale-quarantined"); } }],
      ["pre-removal", { beforeReclaimBarrierRemoval: () => { throw new Error("crash:before-barrier-removal"); } }],
    ] as const) {
      const runtimeRoot = root();
      new FileSystemContentCasBackendV0(runtimeRoot, `barrier-${label}`);
      writeFileSync(join(runtimeRoot, "writer-context.authority.lock"), canonicalJsonStringify({ pid: 2_147_483_647, token: `stale-${label}-owner-token` }), "utf8");
      expect(() => new FileSystemContentCasBackendV0(runtimeRoot, `barrier-${label}`, { faultHooks })).toThrow(/^crash:/);
      expect(existsSync(join(runtimeRoot, "writer-context.authority.lock.reclaim"))).toBe(true);
      const recovered = new FileSystemContentCasBackendV0(runtimeRoot, `barrier-${label}`);
      const value = blob(`barrier-${label}`);
      expect(recovered.compareAndSetAbsent(value.hash, value)).toMatchObject({ status: "APPLIED" });
      expect(recovered.read(value.hash)).toMatchObject({ state: "PRESENT", value });
      expect(existsSync(join(runtimeRoot, "writer-context.authority.lock.reclaim"))).toBe(false);
    }
  });

  it("fences delayed R2 after R1 reclaims and pauses new owner A while entrant B races", async () => {
    const runtimeRoot = root();
    new FileSystemContentCasBackendV0(runtimeRoot, "reclaim-race");
    const lockPath = join(runtimeRoot, "writer-context.authority.lock");
    writeFileSync(lockPath, canonicalJsonStringify({ pid: 2_147_483_647, token: "stale-owner-token" }), "utf8");
    const moduleUrl = new URL("../../dist/context/filesystem-content-cas-v0.js", import.meta.url).href;
    const resumeReclaim = join(runtimeRoot, "resume-reclaim");
    const resumeOwner = join(runtimeRoot, "resume-owner");
    const ownerPaused = join(runtimeRoot, "owner-paused");
    const key = sha256CanonicalJson({ reclaim: "shared-key" });
    const children: Array<{ child: ReturnType<typeof spawn>; output: string; error: string; exited: boolean; code?: number | null }> = [];
    const launch = (id: string, delayedReclaimer: boolean): { child: ReturnType<typeof spawn>; output: string; error: string; exited: boolean; code?: number | null } => {
      const signal = join(runtimeRoot, `reclaimer-${id}`);
      const script = `const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});const wait=new Int32Array(new SharedArrayBuffer(4));const hooks={${delayedReclaimer ? `beforeStaleLockReclaim:()=>{fs.writeFileSync(${JSON.stringify(signal)},'1');while(!fs.existsSync(${JSON.stringify(resumeReclaim)}))Atomics.wait(wait,0,0,5)},` : ""}afterFrameWriteBeforeFsync:()=>{if(!fs.existsSync(${JSON.stringify(ownerPaused)})){fs.writeFileSync(${JSON.stringify(ownerPaused)},${JSON.stringify(id)});while(!fs.existsSync(${JSON.stringify(resumeOwner)}))Atomics.wait(wait,0,0,5)}}};const s=new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'reclaim-race',{faultHooks:hooks});const r=s.compareAndSetAbsent(${JSON.stringify(key)},{contender:${JSON.stringify(id)}});process.stdout.write(String(r.status));`;
      const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
      const state = { child, output: "", error: "", exited: false };
      child.stdout.on("data", (chunk: Buffer) => { state.output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { state.error += chunk.toString("utf8"); });
      child.once("exit", (code) => { state.exited = true; state.code = code; });
      children.push(state);
      return state;
    };
    const waitFor = async (predicate: () => boolean): Promise<void> => {
      for (let attempt = 0; attempt < 400 && !predicate(); attempt += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 5));
      expect(predicate()).toBe(true);
    };
    const right = launch("right", true);
    await waitFor(() => existsSync(join(runtimeRoot, "reclaimer-right")));
    const left = launch("left", false);
    await waitFor(() => existsSync(ownerPaused));
    writeFileSync(resumeReclaim, "1", "utf8");
    const third = launch("third", false);
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    expect(third.exited).toBe(false);
    expect(right.exited).toBe(false);
    writeFileSync(resumeOwner, "1", "utf8");
    await waitFor(() => children.every((state) => state.exited));
    expect(children.map((state) => ({ code: state.code, error: state.error }))).toEqual([{ code: 0, error: "" }, { code: 0, error: "" }, { code: 0, error: "" }]);
    expect([left.output, right.output, third.output].sort()).toEqual(["APPLIED", "CONFLICT", "CONFLICT"]);
  }, 20_000);

  it("does not let delayed helper H1 move owner A after helper H2 completes the same barrier", async () => {
    const runtimeRoot = root();
    new FileSystemContentCasBackendV0(runtimeRoot, "helper-race");
    const lockPath = join(runtimeRoot, "writer-context.authority.lock");
    writeFileSync(lockPath, canonicalJsonStringify({ pid: 2_147_483_647, token: "stale-helper-owner-token" }), "utf8");
    const moduleUrl = new URL("../../dist/context/filesystem-content-cas-v0.js", import.meta.url).href;
    const h1Observed = join(runtimeRoot, "h1-observed");
    const resumeH1 = join(runtimeRoot, "resume-h1");
    const ownerPaused = join(runtimeRoot, "owner-a-paused");
    const resumeOwner = join(runtimeRoot, "resume-owner-a");
    const states: Array<{ child: ReturnType<typeof spawn>; output: string; error: string; exited: boolean; code?: number | null }> = [];
    const launch = (script: string) => {
      const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "pipe"] });
      const state = { child, output: "", error: "", exited: false };
      child.stdout.on("data", (chunk: Buffer) => { state.output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { state.error += chunk.toString("utf8"); });
      child.once("exit", (code) => { state.exited = true; state.code = code; });
      states.push(state);
      return state;
    };
    const waitFor = async (predicate: () => boolean): Promise<void> => {
      for (let attempt = 0; attempt < 400 && !predicate(); attempt += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 5));
      expect(predicate()).toBe(true);
    };
    const h1 = launch(`const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});const wait=new Int32Array(new SharedArrayBuffer(4));new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'helper-race',{faultHooks:{afterReclaimCandidateObserved:()=>{fs.writeFileSync(${JSON.stringify(h1Observed)},'1');while(!fs.existsSync(${JSON.stringify(resumeH1)}))Atomics.wait(wait,0,0,5)}}});process.stdout.write('H1');`);
    await waitFor(() => existsSync(h1Observed));
    const h2 = launch(`const m=await import(${JSON.stringify(moduleUrl)});new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'helper-race');process.stdout.write('H2');`);
    await waitFor(() => h2.exited);
    expect({ code: h2.code, error: h2.error, output: h2.output }).toEqual({ code: 0, error: "", output: "H2" });
    const key = sha256CanonicalJson({ helper: "owner-a" });
    const owner = launch(`const fs=await import('node:fs');const m=await import(${JSON.stringify(moduleUrl)});const wait=new Int32Array(new SharedArrayBuffer(4));const s=new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'helper-race',{faultHooks:{afterFrameWriteBeforeFsync:()=>{fs.writeFileSync(${JSON.stringify(ownerPaused)},'1');while(!fs.existsSync(${JSON.stringify(resumeOwner)}))Atomics.wait(wait,0,0,5)}}});const r=s.compareAndSetAbsent(${JSON.stringify(key)},{owner:'A'});process.stdout.write(r.status);`);
    await waitFor(() => existsSync(ownerPaused));
    const ownerToken = (JSON.parse(readFileSync(lockPath, "utf8")) as { token: string }).token;
    writeFileSync(resumeH1, "1", "utf8");
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    expect((JSON.parse(readFileSync(lockPath, "utf8")) as { token: string }).token).toBe(ownerToken);
    expect(h1.exited).toBe(false);
    writeFileSync(resumeOwner, "1", "utf8");
    await waitFor(() => states.every((state) => state.exited));
    expect(states.map((state) => ({ code: state.code, error: state.error }))).toEqual([
      { code: 0, error: "" }, { code: 0, error: "" }, { code: 0, error: "" },
    ]);
    expect(h1.output).toBe("H1");
    expect(owner.output).toBe("APPLIED");
  }, 20_000);

  it("lets concurrent helpers finish after one helper crashes without a recursive helper lock", async () => {
    const runtimeRoot = root();
    new FileSystemContentCasBackendV0(runtimeRoot, "helper-crash");
    const lockPath = join(runtimeRoot, "writer-context.authority.lock");
    writeFileSync(lockPath, canonicalJsonStringify({ pid: 2_147_483_647, token: "stale-crashed-helper-token" }), "utf8");
    const moduleUrl = new URL("../../dist/context/filesystem-content-cas-v0.js", import.meta.url).href;
    const crashed = spawn(process.execPath, ["--input-type=module", "--eval", `const m=await import(${JSON.stringify(moduleUrl)});new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'helper-crash',{faultHooks:{afterReclaimCandidateObserved:()=>{throw new Error('crash:helper-observed')}}});`], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise<void>((resolveExit) => crashed.once("exit", () => resolveExit()));
    expect(crashed.exitCode).not.toBe(0);
    const launchHelper = () => spawn(process.execPath, ["--input-type=module", "--eval", `const m=await import(${JSON.stringify(moduleUrl)});new m.FileSystemContentCasBackendV0(${JSON.stringify(runtimeRoot)},'helper-crash');`], { stdio: ["ignore", "pipe", "pipe"] });
    const helpers = [launchHelper(), launchHelper(), launchHelper()];
    await Promise.all(helpers.map((child) => new Promise<void>((resolveExit, rejectExit) => child.once("exit", (code) => code === 0 ? resolveExit() : rejectExit(new Error(`helper child ${code}`))))));
    expect(existsSync(join(runtimeRoot, "writer-context.authority.lock.reclaim"))).toBe(false);
    expect(existsSync(join(runtimeRoot, "writer-context.authority.lock.reclaim.helper"))).toBe(false);
    const recovered = new FileSystemContentCasBackendV0(runtimeRoot, "helper-crash");
    const value = blob("after-helper-crash");
    expect(recovered.compareAndSetAbsent(value.hash, value)).toMatchObject({ status: "APPLIED" });
  }, 20_000);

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

  it("preserves the original standardized precommit failure when no durable head exists", () => {
    const runtimeRoot = root();
    const original = Object.assign(new Error("CONTEXT_HASH_MISMATCH: injected before head commit"), { code: "CONTEXT_HASH_MISMATCH" });
    const persistence = createPipelineOwnedChapterSpecPersistenceV0(runtimeRoot, { beforeHeadCommit: () => { throw original; } });
    const operationKey = sha256CanonicalJson({ precommit: "original-cause" });
    const revision = { authority: "test", artifactId: "artifact", revision: "r1", contentHash: sha256CanonicalJson({ precommit: 1 }) };
    expect(() => persistence.publish({ operationKey } as unknown as JsonValue, { bookId: "book", chapterId: "chapter", revisionNumber: 1, operationKey, expectedHeadRevision: null, committedRevision: revision })).toThrow(original);
    expect(persistence.listHeads("book")).toEqual([]);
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
    expect(Object.prototype.hasOwnProperty.call(publicCore, "FileSystemChapterSpecHeadStoreV0")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(publicCore, "createPipelineOwnedChapterSpecPersistenceV0")).toBe(false);
  });
});
