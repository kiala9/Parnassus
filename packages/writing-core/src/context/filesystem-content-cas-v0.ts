import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  ChapterSpecArtifactV2Schema,
  PlanningCatalogSnapshotV0Schema,
  UnboundMentionReportV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
  type RevisionRef,
  type Sha256,
} from "@muses/writing-contracts";
import type { AgentBundleBlob, AgentBundleStoreBackendV0, ExecutionManifestCasRequest } from "./execution-context-v0.js";
import type { ContentCasBackendV0, ExecutionManifestStoreBackendV0 } from "./content-cas-v0.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";

const HASH = /^sha256:([a-f0-9]{64})$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_PERSISTED_JSON_BYTES = 8 * 1024 * 1024;
const MAX_JOURNAL_BYTES = 512 * 1024 * 1024;
const MAX_JOURNAL_FRAMES = 100_000;
const CHECKPOINT_SLOT_BYTES = 512;
const CHECKPOINT_BYTES = CHECKPOINT_SLOT_BYTES * 2;
const ZERO_HASH = "0".repeat(64);
const PROCESS_OWNER_TOKEN = `${process.pid}:${Math.floor(Date.now() - process.uptime() * 1000)}:${randomUUID()}`;

class FileSystemWriterContextStoreError extends Error {
  readonly code: "CONTEXT_HASH_MISMATCH" | "CONTEXT_WORK_LIMIT" | "CONTRACT_EDGE_MISMATCH";
  constructor(code: FileSystemWriterContextStoreError["code"], message: string, options?: { cause?: unknown }) {
    super(`${code}: ${message}`, options);
    this.name = "FileSystemWriterContextStoreError";
    this.code = code;
  }
}

function mappedFsError(message: string, cause: unknown): FileSystemWriterContextStoreError {
  const errno = (cause as NodeJS.ErrnoException | undefined)?.code;
  return new FileSystemWriterContextStoreError(
    errno === "ENOSPC" || errno === "EDQUOT" || errno === "EFBIG" ? "CONTEXT_WORK_LIMIT" : "CONTEXT_HASH_MISMATCH",
    `${message}${errno === undefined ? "" : ` (${errno})`}`,
    { cause },
  );
}

function fsCall<T>(message: string, action: () => T): T {
  try { return action(); } catch (cause) {
    if (cause instanceof FileSystemWriterContextStoreError || (cause as Error).message?.startsWith("crash:")) throw cause;
    throw mappedFsError(message, cause);
  }
}

function hashHex(hash: Sha256): string {
  const match = HASH.exec(hash);
  if (match === null) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "invalid SHA-256 identity");
  return match[1]!;
}

function sha256Hex(bytes: Buffer | string): string { return createHash("sha256").update(bytes).digest("hex"); }

function exactKeys(value: object, expected: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", `${label} has unknown or missing fields`);
  }
}

function writeAll(handle: number, bytes: Buffer, position: number, maxChunkBytes?: number): void {
  let offset = 0;
  while (offset < bytes.length) {
    const requested = Math.min(bytes.length - offset, maxChunkBytes ?? bytes.length);
    const count = fsCall("persisted write failed", () => writeSync(handle, bytes, offset, requested, position + offset));
    if (count <= 0 || count > requested) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "persisted write made invalid progress");
    offset += count;
  }
}

function fsyncParentPosix(path: string): void {
  if (platform() === "win32") return;
  let handle: number | undefined;
  try {
    handle = fsCall(`parent directory open failed: ${path}`, () => openSync(path, "r"));
    fsCall(`parent directory fsync failed: ${path}`, () => fsyncSync(handle!));
  } finally {
    if (handle !== undefined) fsCall(`parent directory close failed: ${path}`, () => closeSync(handle!));
  }
}

function openExistingRegular(path: string, flags: number | "r+"): number {
  let handle: number | undefined;
  try {
    const before = fsCall(`persisted path inspect failed: ${path}`, () => lstatSync(path));
    if (before.isSymbolicLink() || !before.isFile()) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path is not a direct regular file: ${path}`);
    handle = fsCall(`persisted file open failed: ${path}`, () => openSync(path, flags));
    const opened = fsCall(`persisted file fstat failed: ${path}`, () => fstatSync(handle!));
    const after = fsCall(`persisted path re-inspect failed: ${path}`, () => lstatSync(path));
    if (!opened.isFile() || after.isSymbolicLink() || after.dev !== opened.dev || after.ino !== opened.ino) {
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path identity changed during safe open: ${path}`);
    }
    return handle;
  } catch (cause) {
    if (handle !== undefined) try { closeSync(handle); } catch { /* preserve verification error */ }
    throw cause;
  }
}

function readBoundedFile(path: string, maxBytes = MAX_PERSISTED_JSON_BYTES): Buffer | undefined {
  let handle: number;
  try { handle = openExistingRegular(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
  catch (cause) {
    if ((cause as Error & { cause?: NodeJS.ErrnoException }).cause?.code === "ENOENT" || (cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw cause;
  }
  try {
    const size = fsCall(`persisted file fstat failed: ${path}`, () => fstatSync(handle)).size;
    if (size > maxBytes) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `persisted file exceeds ${maxBytes} bytes`);
    const bytes = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fsCall(`persisted file read failed: ${path}`, () => readSync(handle, bytes, offset, bytes.length - offset, offset));
      if (count === 0) break;
      offset += count;
    }
    if (offset !== size) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted file changed during bounded read: ${path}`);
    return bytes.subarray(0, offset);
  } finally { fsCall(`persisted file close failed: ${path}`, () => closeSync(handle)); }
}

function readJsonIfPresent(path: string): unknown | undefined {
  const bytes = readBoundedFile(path);
  if (bytes === undefined) return undefined;
  try {
    const parsed = JSON.parse(bytes.toString("utf8")) as unknown;
    if (canonicalJsonStringify(parsed as JsonValue) !== bytes.toString("utf8")) throw new Error("non-canonical JSON");
    return parsed;
  } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted JSON cannot be verified: ${path}`, { cause });
  }
}

function writeAndFsyncNew(path: string, bytes: Buffer, maxWriteChunkBytes?: number): void {
  let handle: number | undefined;
  try {
    handle = fsCall(`persisted file create failed: ${path}`, () => openSync(path, "wx", 0o600));
    writeAll(handle, bytes, 0, maxWriteChunkBytes);
    fsCall(`persisted file fsync failed: ${path}`, () => fsyncSync(handle!));
  } finally { if (handle !== undefined) fsCall(`persisted file close failed: ${path}`, () => closeSync(handle!)); }
}

function publishImmutable(path: string, value: JsonValue, maxWriteChunkBytes?: number): "APPLIED" | "EXISTS" {
  const directory = dirname(path);
  fsCall(`persisted directory create failed: ${directory}`, () => mkdirSync(directory, { recursive: true }));
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeAndFsyncNew(temp, Buffer.from(canonicalJsonStringify(value), "utf8"), maxWriteChunkBytes);
  try {
    try { linkSync(temp, path); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "EEXIST") return "EXISTS";
      throw mappedFsError(`immutable publication failed: ${path}`, cause);
    }
    const target = openExistingRegular(path, "r+");
    try { fsCall(`published file fsync failed: ${path}`, () => fsyncSync(target)); }
    finally { fsCall(`published file close failed: ${path}`, () => closeSync(target)); }
    fsyncParentPosix(directory);
    return "APPLIED";
  } finally {
    try { unlinkSync(temp); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw mappedFsError(`temporary publication cleanup failed: ${temp}`, cause);
    }
    fsyncParentPosix(directory);
  }
}

function replaceCache(path: string, value: JsonValue, maxWriteChunkBytes?: number): void {
  const directory = dirname(path);
  fsCall(`cache directory create failed: ${directory}`, () => mkdirSync(directory, { recursive: true }));
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeAndFsyncNew(temp, Buffer.from(canonicalJsonStringify(value), "utf8"), maxWriteChunkBytes);
  try {
    fsCall(`cache replace failed: ${path}`, () => renameSync(temp, path));
    const target = openExistingRegular(path, "r+");
    try { fsCall(`cache target fsync failed: ${path}`, () => fsyncSync(target)); }
    finally { fsCall(`cache target close failed: ${path}`, () => closeSync(target)); }
    fsyncParentPosix(directory);
  }
  finally {
    try { unlinkSync(temp); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw mappedFsError(`cache cleanup failed: ${temp}`, cause); }
  }
}

function verifyOrRepairCache(path: string, value: JsonValue, maxWriteChunkBytes?: number): void {
  let cache: unknown | undefined;
  try { cache = readJsonIfPresent(path); }
  catch (cause) {
    let stat;
    try { stat = lstatSync(path); } catch (statCause) {
      if ((statCause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
    if (stat !== undefined && (!stat.isFile() || stat.isSymbolicLink())) throw cause;
    replaceCache(path, value, maxWriteChunkBytes);
    return;
  }
  if (cache === undefined) {
    publishImmutable(path, value, maxWriteChunkBytes);
    const reread = readJsonIfPresent(path);
    if (reread === undefined || canonicalJsonStringify(reread as JsonValue) !== canonicalJsonStringify(value)) replaceCache(path, value, maxWriteChunkBytes);
  } else if (canonicalJsonStringify(cache as JsonValue) !== canonicalJsonStringify(value)) replaceCache(path, value, maxWriteChunkBytes);
}

const LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));
type LockOwner = { readonly pid: number; readonly token: string };
type ReclaimBarrier = { readonly expectedToken: string; readonly reclaimId: string };
function parseLockOwner(value: unknown): LockOwner {
  if (value === null || typeof value !== "object") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock owner is null");
  exactKeys(value, ["pid", "token"], "journal lock owner");
  const owner = value as Partial<LockOwner>;
  if (!Number.isInteger(owner.pid) || Number(owner.pid) <= 0 || typeof owner.token !== "string" || owner.token.length < 8) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock owner is invalid");
  return { pid: owner.pid!, token: owner.token };
}
function processIsAlive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (cause) { return (cause as NodeJS.ErrnoException).code !== "ESRCH"; } }
function parseReclaimBarrier(value: unknown): ReclaimBarrier {
  if (value === null || typeof value !== "object") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal reclaim barrier is null");
  exactKeys(value, ["expectedToken", "reclaimId"], "journal reclaim barrier");
  const barrier = value as Partial<ReclaimBarrier>;
  if (typeof barrier.expectedToken !== "string" || barrier.expectedToken.length < 8 || typeof barrier.reclaimId !== "string" || barrier.reclaimId.length < 8) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal reclaim barrier is invalid");
  return barrier as ReclaimBarrier;
}
function moveOwnedLock(path: string, token: string): boolean {
  const quarantine = `${path}.${process.pid}.${randomUUID()}.released`;
  try { renameSync(path, quarantine); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false; throw mappedFsError("journal lock claim failed", cause); }
  const movedValue = readJsonIfPresent(quarantine);
  if (movedValue === undefined) return false;
  const moved = parseLockOwner(movedValue);
  if (moved.token !== token) {
    const replacement = readJsonIfPresent(path);
    if (replacement === undefined) {
      try { renameSync(quarantine, path); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw mappedFsError("journal lock restore failed", cause); }
    } else {
      fsCall("superseded journal lock quarantine cleanup failed", () => unlinkSync(quarantine));
    }
    return false;
  }
  fsCall("journal lock cleanup failed", () => unlinkSync(quarantine));
  return true;
}
function removeMatchingBarrier(path: string, reclaimId: string): void {
  const current = readJsonIfPresent(path);
  if (current === undefined) return;
  if (parseReclaimBarrier(current).reclaimId !== reclaimId) return;
  try { unlinkSync(path); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw mappedFsError("journal reclaim barrier cleanup failed", cause); }
}
function helpReclaimBarrier(lockPath: string, barrierPath: string, hooks?: FileSystemWriterContextFaultHooksV0): void {
  const raw = readJsonIfPresent(barrierPath);
  if (raw === undefined) return;
  const barrier = parseReclaimBarrier(raw);
  const currentRaw = readJsonIfPresent(lockPath);
  if (currentRaw !== undefined && parseLockOwner(currentRaw).token === barrier.expectedToken) hooks?.afterReclaimCandidateObserved?.();
  const verifiedRaw = readJsonIfPresent(barrierPath);
  if (verifiedRaw === undefined) return;
  const verifiedBarrier = parseReclaimBarrier(verifiedRaw);
  if (verifiedBarrier.reclaimId !== barrier.reclaimId || verifiedBarrier.expectedToken !== barrier.expectedToken) return;
  const verifiedCurrentRaw = readJsonIfPresent(lockPath);
  if (verifiedCurrentRaw !== undefined) {
    const verifiedCurrent = parseLockOwner(verifiedCurrentRaw);
    if (verifiedCurrent.token === barrier.expectedToken) {
      if (processIsAlive(verifiedCurrent.pid)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "reclaim barrier targets a live journal owner");
      const finalBarrierRaw = readJsonIfPresent(barrierPath);
      if (finalBarrierRaw === undefined) return;
      const finalBarrier = parseReclaimBarrier(finalBarrierRaw);
      if (finalBarrier.reclaimId !== barrier.reclaimId || finalBarrier.expectedToken !== barrier.expectedToken) return;
      const finalCurrentRaw = readJsonIfPresent(lockPath);
      if (finalCurrentRaw === undefined || parseLockOwner(finalCurrentRaw).token !== barrier.expectedToken) return;
      if (!moveOwnedLock(lockPath, barrier.expectedToken)) return;
      hooks?.afterStaleLockQuarantined?.();
    }
  }
  hooks?.beforeReclaimBarrierRemoval?.();
  const remainingRaw = readJsonIfPresent(lockPath);
  if (remainingRaw !== undefined) {
    const remaining = parseLockOwner(remainingRaw);
    const completionMarker = `:reclaim-complete:${barrier.reclaimId}:`;
    if (!remaining.token.includes(completionMarker) || processIsAlive(remaining.pid)) return;
    if (!moveOwnedLock(lockPath, remaining.token)) return;
  }
  const completionOwner = {
    pid: process.pid,
    token: `${PROCESS_OWNER_TOKEN}:reclaim-complete:${barrier.reclaimId}:${randomUUID()}`,
  };
  if (publishImmutable(lockPath, completionOwner) !== "APPLIED") return;
  try {
    const finalBarrierRaw = readJsonIfPresent(barrierPath);
    if (finalBarrierRaw === undefined) return;
    const finalBarrier = parseReclaimBarrier(finalBarrierRaw);
    if (finalBarrier.reclaimId !== barrier.reclaimId || finalBarrier.expectedToken !== barrier.expectedToken) return;
    removeMatchingBarrier(barrierPath, barrier.reclaimId);
  } finally {
    if (!moveOwnedLock(lockPath, completionOwner.token)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal reclaim completion fence was lost");
  }
}
type LockGuard = { readonly assertOwned: () => void; readonly release: () => void };
function acquireLock(path: string, hooks?: FileSystemWriterContextFaultHooksV0): LockGuard {
  fsCall("journal lock directory create failed", () => mkdirSync(dirname(path), { recursive: true }));
  const barrierPath = `${path}.reclaim`;
  const owner = { pid: process.pid, token: `${PROCESS_OWNER_TOKEN}:${randomUUID()}` };
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (readJsonIfPresent(barrierPath) !== undefined) { helpReclaimBarrier(path, barrierPath, hooks); continue; }
    if (publishImmutable(path, owner) === "APPLIED") {
      if (readJsonIfPresent(barrierPath) !== undefined) {
        moveOwnedLock(path, owner.token);
        helpReclaimBarrier(path, barrierPath, hooks);
        continue;
      }
      const assertOwned = (): void => {
        const current = readJsonIfPresent(path);
        if (current === undefined || parseLockOwner(current).token !== owner.token || readJsonIfPresent(barrierPath) !== undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock ownership fence was lost");
      };
      return {
        assertOwned,
        release: () => {
          assertOwned();
          if (!moveOwnedLock(path, owner.token)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock release lost ownership");
        },
      };
    }
    const current = readJsonIfPresent(path);
    if (current === undefined) continue;
    const held = parseLockOwner(current);
    if (!processIsAlive(held.pid)) {
      hooks?.beforeStaleLockReclaim?.();
      const verifiedHeldRaw = readJsonIfPresent(path);
      if (verifiedHeldRaw === undefined) continue;
      const verifiedHeld = parseLockOwner(verifiedHeldRaw);
      if (verifiedHeld.token !== held.token || processIsAlive(verifiedHeld.pid)) continue;
      const barrier: ReclaimBarrier = { expectedToken: held.token, reclaimId: randomUUID() };
      const published = publishImmutable(barrierPath, barrier);
      if (published === "APPLIED") hooks?.afterReclaimBarrierPublished?.();
      helpReclaimBarrier(path, barrierPath, hooks);
      continue;
    }
    Atomics.wait(LOCK_WAIT, 0, 0, 5);
  }
  throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal lock wait exceeded bounded limit");
}

type ContentRecord = { readonly kind: "content-cas-v0"; readonly namespace: string; readonly key: Sha256; readonly value: JsonValue };
type ManifestRecord = { readonly kind: "manifest-transition-v0"; readonly key: Sha256; readonly value: JsonValue };
export interface ChapterSpecHeadRecordV0 {
  readonly bookId: string; readonly chapterId: string; readonly revisionNumber: number; readonly operationKey: Sha256;
  readonly expectedHeadRevision: RevisionRef | null; readonly committedRevision: RevisionRef;
}
type HeadRecord = { readonly kind: "chapter-spec-head-v0"; readonly key: string; readonly value: ChapterSpecHeadRecordV0 };
type AuthorityRecord = ContentRecord | ManifestRecord | HeadRecord;
type FrameEnvelope = { readonly sequence: number; readonly prevFrameHash: string; readonly record: AuthorityRecord };
type CheckpointBase = { readonly sequence: number; readonly committedOffset: number; readonly frameHash: string; readonly prevFrameHash: string };
type Checkpoint = CheckpointBase & { readonly checksum: string };

function validateRevision(value: unknown, nullable: boolean): RevisionRef | null {
  if (value === null && nullable) return null;
  if (value === null || typeof value !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "revision ref is null or invalid");
  exactKeys(value, ["authority", "artifactId", "revision", "contentHash"], "revision ref");
  const ref = value as Partial<RevisionRef>;
  if (typeof ref.authority !== "string" || typeof ref.artifactId !== "string" || typeof ref.revision !== "string" || typeof ref.contentHash !== "string") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "revision ref fields are invalid");
  hashHex(ref.contentHash as Sha256);
  return ref as RevisionRef;
}

function validateAuthorityRecord(value: unknown): AuthorityRecord {
  if (value === null || typeof value !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "journal record is null");
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "content-cas-v0") {
    exactKeys(value, ["kind", "namespace", "key", "value"], "content journal record");
    const record = value as ContentRecord;
    if (!NAMESPACE.test(record.namespace)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "content journal namespace is invalid");
    hashHex(record.key);
    if (record.value === null) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "content journal value is null");
    return record;
  }
  if (kind === "manifest-transition-v0") {
    exactKeys(value, ["kind", "key", "value"], "manifest journal record");
    const record = value as ManifestRecord;
    hashHex(record.key);
    if (record.value === null || typeof record.value !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "manifest journal value is null");
    const state = (record.value as { state?: unknown }).state;
    if (state === "PENDING") exactKeys(record.value, ["state", "executionContextId"], "PENDING manifest");
    else if (state === "READY") {
      exactKeys(record.value, ["state", "executionContextId", "writerAgentContextId", "writerInvocationIssuanceHash", "machineTokenAuthorityHash", "bundleHash", "validationPlanHash"], "READY manifest");
      for (const field of ["writerAgentContextId", "writerInvocationIssuanceHash", "machineTokenAuthorityHash", "bundleHash", "validationPlanHash"] as const) hashHex((record.value as Record<typeof field, Sha256>)[field]);
    } else throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "manifest journal state is invalid");
    if ((record.value as { executionContextId?: unknown }).executionContextId !== record.key) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "manifest journal identity is stale");
    return record;
  }
  if (kind === "chapter-spec-head-v0") {
    exactKeys(value, ["kind", "key", "value"], "ChapterSpec head journal record");
    const record = value as HeadRecord;
    if (record.value === null || typeof record.value !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec head is null");
    exactKeys(record.value, ["bookId", "chapterId", "revisionNumber", "operationKey", "expectedHeadRevision", "committedRevision"], "ChapterSpec head");
    if (typeof record.value.bookId !== "string" || typeof record.value.chapterId !== "string" || !Number.isInteger(record.value.revisionNumber) || record.value.revisionNumber < 1) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec head identity is invalid");
    hashHex(record.value.operationKey);
    validateRevision(record.value.expectedHeadRevision, true);
    validateRevision(record.value.committedRevision, false);
    if (record.key !== `${record.value.bookId}:${record.value.chapterId}:r${record.value.revisionNumber}`) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec head key is stale");
    return record;
  }
  throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "unknown journal record kind");
}

export interface FileSystemWriterContextFaultHooksV0 {
  readonly afterFrameWriteBeforeFsync?: () => void;
  readonly afterFirstCheckpointSlotFsync?: () => void;
  readonly afterCheckpointFsync?: () => void;
  readonly afterJournalProvision?: () => void;
  readonly afterCheckpointTruncate?: () => void;
  readonly afterFirstGenesisSlotWrite?: () => void;
  readonly beforeStaleLockReclaim?: () => void;
  readonly afterReclaimBarrierPublished?: () => void;
  readonly afterReclaimCandidateObserved?: () => void;
  readonly afterStaleLockQuarantined?: () => void;
  readonly beforeReclaimBarrierRemoval?: () => void;
  readonly maxWriteChunkBytes?: number;
}

class WriterContextAuthorityJournal {
  readonly #journalPath: string;
  readonly #checkpointPath: string;
  readonly #lockPath: string;
  constructor(rootDir: string, private readonly hooks?: FileSystemWriterContextFaultHooksV0) {
    const directory = resolve(rootDir);
    fsCall("journal directory create failed", () => mkdirSync(directory, { recursive: true }));
    this.#journalPath = join(directory, "writer-context.authority.journal");
    this.#checkpointPath = join(directory, "writer-context.authority.checkpoint");
    this.#lockPath = join(directory, "writer-context.authority.lock");
    const guard = acquireLock(this.#lockPath, this.hooks);
    try { this.#provision(directory, guard); }
    finally { guard.release(); }
  }
  #provision(directory: string, guard: LockGuard): void {
    let createdJournal = false;
    let journalSize = 0;
    let journal: number | undefined;
    try {
      try { journal = openSync(this.#journalPath, "wx+", 0o600); createdJournal = true; }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw mappedFsError("journal create failed", cause); journal = openExistingRegular(this.#journalPath, "r+"); }
      if (createdJournal) this.hooks?.afterJournalProvision?.();
      guard.assertOwned();
      fsCall("journal provision fsync failed", () => fsyncSync(journal!));
      guard.assertOwned();
      journalSize = fsCall("journal provision fstat failed", () => fstatSync(journal!)).size;
    } finally { if (journal !== undefined) fsCall("journal provision close failed", () => closeSync(journal!)); }
    let createdCheckpoint = false;
    let checkpoint: number | undefined;
    try {
      try {
        checkpoint = openSync(this.#checkpointPath, "wx+", 0o600);
        createdCheckpoint = true;
        if (journalSize !== 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint disappeared after journal authority was committed");
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw mappedFsError("checkpoint create failed", cause);
        checkpoint = openExistingRegular(this.#checkpointPath, "r+");
      }
      const checkpointSize = fsCall("checkpoint provision fstat failed", () => fstatSync(checkpoint!)).size;
      let blankCheckpoint = false;
      if (journalSize === 0 && checkpointSize === CHECKPOINT_BYTES) {
        blankCheckpoint = this.#readCheckpointSlots(checkpoint!).every((slot) => slot === undefined);
      }
      if (journalSize === 0 && (createdCheckpoint || checkpointSize !== CHECKPOINT_BYTES || blankCheckpoint)) {
        guard.assertOwned();
        fsCall("checkpoint size provision failed", () => ftruncateSync(checkpoint!, CHECKPOINT_BYTES));
        this.hooks?.afterCheckpointTruncate?.();
        const genesis = this.#encodeCheckpoint({ sequence: 0, committedOffset: 0, frameHash: ZERO_HASH, prevFrameHash: ZERO_HASH });
        writeAll(checkpoint!, genesis, 0, this.hooks?.maxWriteChunkBytes);
        this.hooks?.afterFirstGenesisSlotWrite?.();
        guard.assertOwned();
        writeAll(checkpoint!, genesis, CHECKPOINT_SLOT_BYTES, this.hooks?.maxWriteChunkBytes);
        fsCall("checkpoint genesis fsync failed", () => fsyncSync(checkpoint!));
        guard.assertOwned();
      } else if (checkpointSize !== CHECKPOINT_BYTES) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint fixed size is invalid");
      }
      fsCall("checkpoint provision fsync failed", () => fsyncSync(checkpoint!));
      guard.assertOwned();
    } finally { if (checkpoint !== undefined) fsCall("checkpoint provision close failed", () => closeSync(checkpoint!)); }
    if (createdJournal || createdCheckpoint) fsyncParentPosix(directory);
  }
  #encodeCheckpoint(base: CheckpointBase): Buffer {
    const checkpoint: Checkpoint = { ...base, checksum: sha256Hex(canonicalJsonStringify(base as unknown as JsonValue)) };
    const bytes = Buffer.from(canonicalJsonStringify(checkpoint as unknown as JsonValue), "utf8");
    if (bytes.length > CHECKPOINT_SLOT_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "checkpoint slot overflow");
    return Buffer.concat([bytes, Buffer.alloc(CHECKPOINT_SLOT_BYTES - bytes.length, 0x20)]);
  }
  #decodeCheckpoint(bytes: Buffer): Checkpoint | undefined {
    const text = bytes.toString("utf8").trim();
    if (text.length === 0) return undefined;
    try {
      const value = JSON.parse(text) as unknown;
      if (value === null || typeof value !== "object") return undefined;
      exactKeys(value, ["sequence", "committedOffset", "frameHash", "prevFrameHash", "checksum"], "checkpoint");
      const cp = value as Checkpoint;
      if (canonicalJsonStringify(cp as unknown as JsonValue) !== text) return undefined;
      if (!Number.isInteger(cp.sequence) || cp.sequence < 0 || !Number.isInteger(cp.committedOffset) || cp.committedOffset < 0 || !/^[a-f0-9]{64}$/.test(cp.frameHash) || !/^[a-f0-9]{64}$/.test(cp.prevFrameHash) || !/^[a-f0-9]{64}$/.test(cp.checksum)) return undefined;
      const base: CheckpointBase = { sequence: cp.sequence, committedOffset: cp.committedOffset, frameHash: cp.frameHash, prevFrameHash: cp.prevFrameHash };
      return cp.checksum === sha256Hex(canonicalJsonStringify(base as unknown as JsonValue)) ? cp : undefined;
    } catch { return undefined; }
  }
  #readCheckpointSlots(handle: number): readonly [Checkpoint | undefined, Checkpoint | undefined] {
    if (fsCall("checkpoint fstat failed", () => fstatSync(handle)).size !== CHECKPOINT_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint was truncated or extended");
    const bytes = Buffer.alloc(CHECKPOINT_BYTES);
    let offset = 0;
    while (offset < bytes.length) { const count = fsCall("checkpoint read failed", () => readSync(handle, bytes, offset, bytes.length - offset, offset)); if (count <= 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint read made no progress"); offset += count; }
    return [this.#decodeCheckpoint(bytes.subarray(0, CHECKPOINT_SLOT_BYTES)), this.#decodeCheckpoint(bytes.subarray(CHECKPOINT_SLOT_BYTES))];
  }
  #checkpointEqual(left: Checkpoint, right: Checkpoint): boolean {
    return canonicalJsonStringify(left as unknown as JsonValue) === canonicalJsonStringify(right as unknown as JsonValue);
  }
  #writeCheckpointSlots(handle: number, base: CheckpointBase, guard: LockGuard, invokeHooks: boolean): void {
    const normalized: CheckpointBase = { sequence: base.sequence, committedOffset: base.committedOffset, frameHash: base.frameHash, prevFrameHash: base.prevFrameHash };
    const encoded = this.#encodeCheckpoint(normalized);
    guard.assertOwned();
    writeAll(handle, encoded, 0, this.hooks?.maxWriteChunkBytes);
    fsCall("checkpoint first-slot fsync failed", () => fsyncSync(handle));
    if (invokeHooks) this.hooks?.afterFirstCheckpointSlotFsync?.();
    guard.assertOwned();
    writeAll(handle, encoded, CHECKPOINT_SLOT_BYTES, this.hooks?.maxWriteChunkBytes);
    fsCall("checkpoint second-slot fsync failed", () => fsyncSync(handle));
    if (invokeHooks) this.hooks?.afterCheckpointFsync?.();
    guard.assertOwned();
  }
  #readCheckpoint(journal: number, handle: number, guard: LockGuard): Checkpoint {
    const slots = this.#readCheckpointSlots(handle);
    const valid = slots.filter((value): value is Checkpoint => value !== undefined);
    if (valid.length === 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "no valid checkpoint slot");
    if (valid.length === 2 && this.#checkpointEqual(valid[0]!, valid[1]!)) return valid[0]!;
    const candidate = [...valid].sort((a, b) => b.sequence - a.sequence)[0]!;
    const journalSize = fsCall("journal recovery fstat failed", () => fstatSync(journal)).size;
    if (candidate.committedOffset !== journalSize) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint slot loss is ambiguous with an uncommitted journal suffix");
    this.#parseCommitted(journal, candidate);
    this.#writeCheckpointSlots(handle, candidate, guard, false);
    return candidate;
  }
  #parseCommitted(journal: number, checkpoint: Checkpoint): { records: AuthorityRecord[]; hashes: string[] } {
    const size = fsCall("journal fstat failed", () => fstatSync(journal)).size;
    if (size > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal byte limit exceeded");
    if (checkpoint.committedOffset > size) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint points beyond journal suffix");
    const bytes = Buffer.alloc(checkpoint.committedOffset);
    let offset = 0;
    while (offset < bytes.length) { const count = fsCall("journal read failed", () => readSync(journal, bytes, offset, bytes.length - offset, offset)); if (count <= 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal read made no progress"); offset += count; }
    const records: AuthorityRecord[] = [];
    const hashes: string[] = [];
    let cursor = 0;
    let previous = ZERO_HASH;
    while (cursor < bytes.length) {
      if (bytes.length - cursor < 74) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal header was truncated");
      const lengthHex = bytes.toString("ascii", cursor, cursor + 8);
      const digest = bytes.toString("ascii", cursor + 9, cursor + 73);
      if (!/^[a-f0-9]{8}$/.test(lengthHex) || bytes[cursor + 8] !== 0x20 || !/^[a-f0-9]{64}$/.test(digest) || bytes[cursor + 73] !== 0x20) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal header is corrupt");
      const length = Number.parseInt(lengthHex, 16);
      const end = cursor + 74 + length;
      if (length > MAX_PERSISTED_JSON_BYTES || end >= bytes.length || bytes[end] !== 0x0a) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal frame is truncated");
      const payload = bytes.subarray(cursor + 74, end);
      if (sha256Hex(payload) !== digest) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal payload hash is corrupt");
      let envelope: FrameEnvelope;
      try {
        const text = payload.toString("utf8");
        const parsed = JSON.parse(text) as unknown;
        if (canonicalJsonStringify(parsed as JsonValue) !== text || parsed === null || typeof parsed !== "object") throw new Error("noncanonical envelope");
        exactKeys(parsed, ["sequence", "prevFrameHash", "record"], "journal envelope");
        envelope = parsed as FrameEnvelope;
      } catch (cause) { throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal envelope cannot be verified", { cause }); }
      if (envelope.sequence !== records.length + 1 || envelope.prevFrameHash !== previous) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal hash chain is non-contiguous");
      records.push(validateAuthorityRecord(envelope.record));
      hashes.push(digest);
      previous = digest;
      cursor = end + 1;
      if (records.length > MAX_JOURNAL_FRAMES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame count limit exceeded");
    }
    const checkpointPrevious = hashes.length < 2 ? ZERO_HASH : hashes.at(-2)!;
    if (cursor !== checkpoint.committedOffset || records.length !== checkpoint.sequence || previous !== checkpoint.frameHash || checkpointPrevious !== checkpoint.prevFrameHash) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint does not commit the exact journal chain");
    return { records, hashes };
  }
  #withLockedHandles<T>(action: (journal: number, checkpoint: number, guard: LockGuard) => T): T {
    const guard = acquireLock(this.#lockPath, this.hooks);
    let journal: number | undefined;
    let checkpoint: number | undefined;
    let result: T | undefined;
    let failure: unknown;
    try {
      journal = openExistingRegular(this.#journalPath, "r+");
      checkpoint = openExistingRegular(this.#checkpointPath, "r+");
      guard.assertOwned();
      result = action(journal, checkpoint, guard);
      guard.assertOwned();
    } catch (cause) { failure = cause; }
    for (const cleanup of [
      () => { if (checkpoint !== undefined) fsCall("checkpoint close failed", () => closeSync(checkpoint!)); },
      () => { if (journal !== undefined) fsCall("journal close failed", () => closeSync(journal!)); },
      guard.release,
    ]) {
      try { cleanup(); } catch (cause) { failure ??= cause; }
    }
    if (failure !== undefined) throw failure;
    return result!;
  }
  records(): readonly AuthorityRecord[] {
    return this.#withLockedHandles((journal, checkpointHandle, guard) => this.#parseCommitted(journal, this.#readCheckpoint(journal, checkpointHandle, guard)).records);
  }
  appendUnique(record: AuthorityRecord, identity: (candidate: AuthorityRecord) => boolean, precondition?: (records: readonly AuthorityRecord[]) => void): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    return this.#withLockedHandles((journal, checkpointHandle, guard) => {
      const checkpoint = this.#readCheckpoint(journal, checkpointHandle, guard);
      const parsed = this.#parseCommitted(journal, checkpoint);
      const matches = parsed.records.filter(identity);
      if (matches.length > 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal contains duplicate authority identities");
      if (matches.length === 1) return canonicalJsonStringify(matches[0] as unknown as JsonValue) === canonicalJsonStringify(record as unknown as JsonValue) ? "IDEMPOTENT" : "CONFLICT";
      precondition?.(parsed.records);
      if (checkpoint.sequence >= MAX_JOURNAL_FRAMES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "prospective journal frame count exceeds limit");
      const envelope: FrameEnvelope = { sequence: checkpoint.sequence + 1, prevFrameHash: checkpoint.frameHash, record };
      const payload = Buffer.from(canonicalJsonStringify(envelope as unknown as JsonValue), "utf8");
      if (payload.length > MAX_PERSISTED_JSON_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame exceeds byte limit");
      const digest = sha256Hex(payload);
      const frame = Buffer.concat([Buffer.from(`${payload.length.toString(16).padStart(8, "0")} ${digest} `, "ascii"), payload, Buffer.from("\n")]);
      if (checkpoint.committedOffset + frame.length > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "prospective journal bytes exceed limit");
      const actualSize = fsCall("journal append fstat failed", () => fstatSync(journal)).size;
      if (actualSize !== checkpoint.committedOffset) { fsCall("uncommitted journal suffix truncate failed", () => ftruncateSync(journal, checkpoint.committedOffset)); fsCall("journal suffix truncate fsync failed", () => fsyncSync(journal)); }
      writeAll(journal, frame, checkpoint.committedOffset, this.hooks?.maxWriteChunkBytes);
      this.hooks?.afterFrameWriteBeforeFsync?.();
      guard.assertOwned();
      fsCall("journal append fsync failed", () => fsyncSync(journal));
      const nextBase: CheckpointBase = { sequence: envelope.sequence, committedOffset: checkpoint.committedOffset + frame.length, frameHash: digest, prevFrameHash: checkpoint.frameHash };
      this.#writeCheckpointSlots(checkpointHandle, nextBase, guard, true);
      const verifiedCheckpoint = this.#readCheckpoint(journal, checkpointHandle, guard);
      const verified = this.#parseCommitted(journal, verifiedCheckpoint);
      if (verifiedCheckpoint.sequence !== envelope.sequence || canonicalJsonStringify(verified.records.at(-1) as unknown as JsonValue) !== canonicalJsonStringify(record as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal append reread verification failed");
      return "APPLIED";
    });
  }
}

export interface FileSystemContentCasOptionsV0 { readonly maxDirectoryEntries?: number; readonly faultHooks?: FileSystemWriterContextFaultHooksV0 }
export class FileSystemContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #directory: string; readonly #journal: WriterContextAuthorityJournal;
  constructor(rootDir: string, private readonly namespace: string, private readonly options?: FileSystemContentCasOptionsV0) {
    if (rootDir.trim().length === 0 || !NAMESPACE.test(namespace)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "invalid content CAS root/namespace");
    if (options?.maxDirectoryEntries !== undefined && (!Number.isInteger(options.maxDirectoryEntries) || options.maxDirectoryEntries < 1 || options.maxDirectoryEntries > MAX_JOURNAL_FRAMES)) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "invalid content CAS scan cap");
    this.#directory = resolve(rootDir, namespace);
    fsCall("content cache directory create failed", () => mkdirSync(this.#directory, { recursive: true }));
    this.#journal = new WriterContextAuthorityJournal(rootDir, options?.faultHooks);
  }
  #records(): ContentRecord[] { return this.#journal.records().filter((record): record is ContentRecord => record.kind === "content-cas-v0" && record.namespace === this.namespace); }
  #path(key: Sha256): string { return join(this.#directory, `${hashHex(key)}.json`); }
  read(key: Sha256): unknown {
    const records = this.#records().filter((record) => record.key === key);
    if (records.length === 0) return { state: "ABSENT" };
    if (records.length !== 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "content journal contains duplicate hash identity");
    const value = records[0]!.value;
    verifyOrRepairCache(this.#path(key), value, this.options?.faultHooks?.maxWriteChunkBytes);
    return { state: "PRESENT", value };
  }
  compareAndSetAbsent(key: Sha256, value: unknown): unknown {
    hashHex(key);
    const parsed = JSON.parse(canonicalJsonStringify(value as JsonValue)) as JsonValue;
    const record: ContentRecord = { kind: "content-cas-v0", namespace: this.namespace, key, value: parsed };
    const status = this.#journal.appendUnique(record, (candidate) => candidate.kind === "content-cas-v0" && candidate.namespace === this.namespace && candidate.key === key);
    if (status === "CONFLICT") return { status, current: (this.read(key) as { value: unknown }).value };
    const reread = this.read(key) as { state: string; value?: unknown };
    if (reread.state !== "PRESENT" || canonicalJsonStringify(reread.value as JsonValue) !== canonicalJsonStringify(parsed)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "content CAS journal reread failed");
    return { status, current: reread.value };
  }
  listKeys(cursor: string | undefined, limit: number): unknown {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "content CAS page limit must be 1..1000");
    const cap = this.options?.maxDirectoryEntries ?? MAX_JOURNAL_FRAMES;
    const keys = this.#records().map((record) => record.key);
    if (keys.length > cap) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `content CAS enumeration exceeds ${cap}`);
    return keys.sort().filter((key) => cursor === undefined || key > cursor).slice(0, limit);
  }
}

export class FileSystemAgentBundleStoreBackendV0 implements AgentBundleStoreBackendV0 {
  readonly #backend: FileSystemContentCasBackendV0;
  constructor(rootDir: string) { this.#backend = new FileSystemContentCasBackendV0(rootDir, "bundles"); }
  read(bundleHash: Sha256): unknown { const result = this.#backend.read(bundleHash) as { state: string; value?: unknown }; return result.state === "PRESENT" ? { state: "PRESENT", blob: result.value } : { state: "ABSENT" }; }
  compareAndSetAbsent(blob: AgentBundleBlob): unknown { return this.#backend.compareAndSetAbsent(blob.bundleHash, blob); }
}

export class FileSystemExecutionManifestStoreBackendV0 implements ExecutionManifestStoreBackendV0 {
  readonly #directory: string; readonly #journal: WriterContextAuthorityJournal;
  constructor(rootDir: string, private readonly hooks?: { readonly beforeReplace?: () => void; readonly afterReplace?: () => void; readonly faultHooks?: FileSystemWriterContextFaultHooksV0 }) {
    this.#directory = resolve(rootDir, "execution-manifests");
    fsCall("manifest cache directory create failed", () => mkdirSync(this.#directory, { recursive: true }));
    this.#journal = new WriterContextAuthorityJournal(rootDir, hooks?.faultHooks);
  }
  #path(id: Sha256): string { return join(this.#directory, `${hashHex(id)}.state.json`); }
  #authority(id: Sha256): JsonValue | undefined {
    let state: "ABSENT" | "PENDING" | "READY" = "ABSENT";
    let latest: JsonValue | undefined;
    for (const record of this.#journal.records()) {
      if (record.kind !== "manifest-transition-v0" || record.key !== id) continue;
      const next = (record.value as { state?: unknown }).state;
      if ((state === "ABSENT" && next !== "PENDING") || (state === "PENDING" && next !== "READY") || state === "READY") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "manifest journal transition order is invalid");
      if ((record.value as { executionContextId?: unknown }).executionContextId !== id) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "manifest journal transition targets a different identity");
      state = next as "PENDING" | "READY";
      latest = record.value;
    }
    return latest;
  }
  read(executionContextId: Sha256): unknown {
    hashHex(executionContextId);
    const authority = this.#authority(executionContextId);
    if (authority === undefined) return { state: "ABSENT", executionContextId };
    verifyOrRepairCache(this.#path(executionContextId), authority, this.hooks?.faultHooks?.maxWriteChunkBytes);
    return authority;
  }
  compareAndSet(request: ExecutionManifestCasRequest): unknown {
    const current = this.read(request.executionContextId) as { state: string };
    const next = request.next === "PENDING" ? { state: "PENDING", executionContextId: request.executionContextId } : { state: "READY", executionContextId: request.executionContextId, ...request.next };
    if (canonicalJsonStringify(current as JsonValue) === canonicalJsonStringify(next as JsonValue)) return { status: "IDEMPOTENT", current };
    if (current.state !== request.expected) return { status: "CONFLICT", current };
    this.hooks?.beforeReplace?.();
    const record: ManifestRecord = { kind: "manifest-transition-v0", key: request.executionContextId, value: next as JsonValue };
    const expectedKind = request.next === "PENDING" ? "PENDING" : "READY";
    const status = this.#journal.appendUnique(record, (candidate) => candidate.kind === "manifest-transition-v0" && candidate.key === request.executionContextId && (candidate.value as { state?: unknown }).state === expectedKind);
    if (status === "CONFLICT") return { status, current: this.read(request.executionContextId) };
    this.hooks?.afterReplace?.();
    const reread = this.read(request.executionContextId);
    return { status, current: reread };
  }
}

/** Typed ChapterSpec head authority; the raw journal is deliberately module-private. */
/** Internal concrete publisher; deliberately excluded from the package barrel. */
export class FileSystemChapterSpecHeadStoreV0 {
  readonly #journal: WriterContextAuthorityJournal;
  constructor(rootDir: string, hooks?: FileSystemWriterContextFaultHooksV0, private readonly requireAcceptedAuthority = false) { this.#journal = new WriterContextAuthorityJournal(rootDir, hooks); }
  list(bookId: string): readonly ChapterSpecHeadRecordV0[] {
    const heads = this.#journal.records().filter((record): record is HeadRecord => record.kind === "chapter-spec-head-v0" && record.value.bookId === bookId).map((record) => record.value);
    const last = new Map<string, ChapterSpecHeadRecordV0>();
    for (const head of heads) {
      const previous = last.get(head.chapterId);
      if (head.revisionNumber !== (previous?.revisionNumber ?? 0) + 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "ChapterSpec head chain is non-contiguous");
      const expected = previous?.committedRevision ?? null;
      if (canonicalJsonStringify(head.expectedHeadRevision as unknown as JsonValue) !== canonicalJsonStringify(expected as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec head previous revision is stale");
      last.set(head.chapterId, head);
    }
    return Object.freeze([...heads].sort((a, b) => a.chapterId.localeCompare(b.chapterId) || a.revisionNumber - b.revisionNumber));
  }
  read(bookId: string, chapterId: string, revisionNumber: number): ChapterSpecHeadRecordV0 | undefined { return this.list(bookId).find((head) => head.chapterId === chapterId && head.revisionNumber === revisionNumber); }
  compareAndSetAbsent(value: ChapterSpecHeadRecordV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const record = validateAuthorityRecord({ kind: "chapter-spec-head-v0", key: `${value.bookId}:${value.chapterId}:r${value.revisionNumber}`, value } as unknown) as HeadRecord;
    const status = this.#journal.appendUnique(record, (candidate) => candidate.kind === "chapter-spec-head-v0" && candidate.key === record.key, (records) => {
      const priorHeads = records.filter((candidate): candidate is HeadRecord => candidate.kind === "chapter-spec-head-v0" && candidate.value.bookId === value.bookId && candidate.value.chapterId === value.chapterId);
      let previous: ChapterSpecHeadRecordV0 | undefined;
      for (const prior of priorHeads) {
        if (prior.value.revisionNumber !== (previous?.revisionNumber ?? 0) + 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "ChapterSpec predecessor chain is non-contiguous before append");
        if (canonicalJsonStringify(prior.value.expectedHeadRevision as unknown as JsonValue) !== canonicalJsonStringify((previous?.committedRevision ?? null) as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec predecessor chain is stale before append");
        previous = prior.value;
      }
      if (value.revisionNumber !== (previous?.revisionNumber ?? 0) + 1 || canonicalJsonStringify(value.expectedHeadRevision as unknown as JsonValue) !== canonicalJsonStringify((previous?.committedRevision ?? null) as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec proposed predecessor is stale");
      if (!this.requireAcceptedAuthority) return;
      const accepted = records.filter((candidate): candidate is ContentRecord => candidate.kind === "content-cas-v0" && candidate.namespace === "chapter-spec-authorities" && candidate.key === value.operationKey);
      if (accepted.length !== 1) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec accepted authority record is missing or duplicated");
      const raw = accepted[0]!.value;
      if (raw === null || typeof raw !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "ChapterSpec accepted authority record is invalid");
      exactKeys(raw, ["operationKey", "candidateHash", "memoUtf8Hash", "artifact", "unboundMentionReport", "validationSupportRegistry", "planningCatalog"], "accepted ChapterSpec authority");
      const acceptedValue = raw as Record<string, unknown>;
      if (acceptedValue.operationKey !== value.operationKey) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "accepted ChapterSpec operation identity is stale");
      hashHex(acceptedValue.candidateHash as Sha256);
      hashHex(acceptedValue.memoUtf8Hash as Sha256);
      const artifact = ChapterSpecArtifactV2Schema.safeParse(acceptedValue.artifact);
      if (!artifact.success || !UnboundMentionReportV0Schema.safeParse(acceptedValue.unboundMentionReport).success || !ValidationSupportRegistryEnvelopeV0Schema.safeParse(acceptedValue.validationSupportRegistry).success || !PlanningCatalogSnapshotV0Schema.safeParse(acceptedValue.planningCatalog).success) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "accepted ChapterSpec authority payload is invalid");
      if (artifact.data.spec.chapterId !== value.chapterId || artifact.data.revision.revision !== `r${value.revisionNumber}` || canonicalJsonStringify(artifact.data.revision as unknown as JsonValue) !== canonicalJsonStringify(value.committedRevision as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "accepted ChapterSpec authority does not bind the proposed head");
    });
    if (status !== "CONFLICT") {
      const reread = this.read(value.bookId, value.chapterId, value.revisionNumber);
      if (reread === undefined || canonicalJsonStringify(reread as unknown as JsonValue) !== canonicalJsonStringify(value as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "ChapterSpec head reread failed");
    }
    return status;
  }
}

export class FileSystemChapterSpecAuthorityReaderV0 {
  readonly #heads: FileSystemChapterSpecHeadStoreV0;
  readonly #accepted: FileSystemContentCasBackendV0;
  constructor(rootDir: string) {
    this.#heads = new FileSystemChapterSpecHeadStoreV0(rootDir);
    this.#accepted = new FileSystemContentCasBackendV0(rootDir, "chapter-spec-authorities");
  }
  listHeads(bookId: string): readonly ChapterSpecHeadRecordV0[] { return this.#heads.list(bookId); }
  readAcceptedAuthority(operationKey: Sha256): unknown { return this.#accepted.read(operationKey); }
}

export function createPipelineOwnedChapterSpecPersistenceV0(rootDir: string, testHooks?: { readonly beforeHeadCommit?: () => void }): {
  readonly listHeads: (bookId: string) => readonly ChapterSpecHeadRecordV0[];
  readonly readAcceptedAuthority: (operationKey: Sha256) => unknown;
  readonly publish: (record: JsonValue, head: ChapterSpecHeadRecordV0) => "APPLIED" | "IDEMPOTENT" | "CONFLICT";
} {
  const heads = new FileSystemChapterSpecHeadStoreV0(rootDir, undefined, true);
  const accepted = new FileSystemContentCasBackendV0(rootDir, "chapter-spec-authorities");
  return Object.freeze({
    listHeads: (bookId: string) => heads.list(bookId),
    readAcceptedAuthority: (operationKey: Sha256) => accepted.read(operationKey),
    publish: (record: JsonValue, head: ChapterSpecHeadRecordV0) => {
      const outcome = accepted.compareAndSetAbsent(head.operationKey, record) as { status: string; current: unknown };
      if ((outcome.status !== "APPLIED" && outcome.status !== "IDEMPOTENT") || canonicalJsonStringify(outcome.current as JsonValue) !== canonicalJsonStringify(record)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "accepted ChapterSpec authority CAS conflicted");
      try {
        testHooks?.beforeHeadCommit?.();
        return heads.compareAndSetAbsent(head);
      }
      catch (cause) {
        const reconciled = heads.read(head.bookId, head.chapterId, head.revisionNumber);
        if (reconciled === undefined) throw cause;
        if (canonicalJsonStringify(reconciled as unknown as JsonValue) !== canonicalJsonStringify(head as unknown as JsonValue)) throw cause;
        return "IDEMPOTENT";
      }
    },
  });
}
