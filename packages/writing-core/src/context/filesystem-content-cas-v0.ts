import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import type { Sha256 } from "@muses/writing-contracts";
import type { AgentBundleBlob, AgentBundleStoreBackendV0, ExecutionManifestCasRequest } from "./execution-context-v0.js";
import type { ContentCasBackendV0, ExecutionManifestStoreBackendV0 } from "./content-cas-v0.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";

const HASH = /^sha256:([a-f0-9]{64})$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_PERSISTED_JSON_BYTES = 8 * 1024 * 1024;
const MAX_JOURNAL_BYTES = 64 * 1024 * 1024;
const MAX_JOURNAL_FRAMES = 100_000;
const MAX_DIRECTORY_ENTRIES = 100_000;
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
  const code = errno === "ENOSPC" || errno === "EDQUOT" || errno === "EFBIG"
    ? "CONTEXT_WORK_LIMIT"
    : "CONTEXT_HASH_MISMATCH";
  return new FileSystemWriterContextStoreError(code, `${message}${errno === undefined ? "" : ` (${errno})`}`, { cause });
}

function fsCall<T>(message: string, action: () => T): T {
  try { return action(); } catch (cause) {
    if (cause instanceof FileSystemWriterContextStoreError || (cause as Error).message?.startsWith("crash:")) throw cause;
    throw mappedFsError(message, cause);
  }
}

function hashHex(hash: Sha256): string {
  const match = HASH.exec(hash);
  if (match === null) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "invalid content hash key");
  return match[1]!;
}

function openForBoundedRead(path: string): number | undefined {
  try {
    const before = lstatSync(path);
    if (before.isSymbolicLink()) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path is a symbolic link: ${path}`);
    return openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw mappedFsError(`persisted file cannot be opened safely: ${path}`, cause);
  }
}

function openExistingRegular(path: string, flags: number | "r+"): number {
  let handle: number | undefined;
  try {
    const before = fsCall(`persisted path cannot be inspected: ${path}`, () => lstatSync(path));
    if (before.isSymbolicLink() || !before.isFile()) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path is not a direct regular file: ${path}`);
    handle = fsCall(`persisted file open failed: ${path}`, () => openSync(path, flags));
    const opened = fsCall(`persisted file fstat failed: ${path}`, () => fstatSync(handle!));
    const after = fsCall(`persisted path cannot be re-inspected: ${path}`, () => lstatSync(path));
    if (after.isSymbolicLink() || !opened.isFile() || after.dev !== opened.dev || after.ino !== opened.ino) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path identity changed during safe open: ${path}`);
    return handle;
  } catch (cause) {
    if (handle !== undefined) try { closeSync(handle); } catch { /* preserve the verification failure */ }
    throw cause;
  }
}

function readBoundedFile(path: string, maxBytes = MAX_PERSISTED_JSON_BYTES): Buffer | undefined {
  const handle = openForBoundedRead(path);
  if (handle === undefined) return undefined;
  try {
    const stat = fsCall(`persisted file cannot be inspected: ${path}`, () => fstatSync(handle));
    const after = fsCall(`persisted path cannot be re-inspected: ${path}`, () => lstatSync(path));
    if (!stat.isFile()) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path is not a regular file: ${path}`);
    if (after.isSymbolicLink() || !after.isFile() || after.dev !== stat.dev || after.ino !== stat.ino) {
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted path identity changed during safe open: ${path}`);
    }
    if (stat.size > maxBytes) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `persisted file exceeds ${maxBytes} bytes`);
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = fsCall(`persisted file read failed: ${path}`, () => readSync(handle, buffer, offset, buffer.length - offset, offset));
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted file changed during bounded read: ${path}`);
    return buffer.subarray(0, offset);
  } finally {
    fsCall(`persisted file close failed: ${path}`, () => closeSync(handle));
  }
}

function readJsonIfPresent(path: string): unknown | undefined {
  const bytes = readBoundedFile(path);
  if (bytes === undefined) return undefined;
  try { return JSON.parse(bytes.toString("utf8")) as unknown; } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted JSON cannot be verified: ${path}`, { cause });
  }
}

function writeAndFsyncNew(path: string, bytes: string): void {
  let handle: number | undefined;
  try {
    handle = fsCall(`persisted file create failed: ${path}`, () => openSync(path, "wx", 0o600));
    fsCall(`persisted file write failed: ${path}`, () => { writeSync(handle!, bytes, undefined, "utf8"); });
    fsCall(`persisted file fsync failed: ${path}`, () => fsyncSync(handle!));
  } finally {
    if (handle !== undefined) fsCall(`persisted file close failed: ${path}`, () => closeSync(handle!));
  }
}

function publishImmutable(path: string, value: unknown): "APPLIED" | "EXISTS" {
  fsCall(`persisted directory create failed: ${dirname(path)}`, () => mkdirSync(dirname(path), { recursive: true }));
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeAndFsyncNew(temp, canonicalJsonStringify(value as JsonValue));
  try {
    try { linkSync(temp, path); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "EEXIST") return "EXISTS";
      throw mappedFsError(`immutable publication failed: ${path}`, cause);
    }
    return "APPLIED";
  } finally {
    try { unlinkSync(temp); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw mappedFsError(`temporary publication cleanup failed: ${temp}`, cause);
    }
  }
}

function replaceCacheAtomically(path: string, value: unknown): void {
  fsCall(`cache directory create failed: ${dirname(path)}`, () => mkdirSync(dirname(path), { recursive: true }));
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeAndFsyncNew(temp, canonicalJsonStringify(value as JsonValue));
  try { fsCall(`cache replace failed: ${path}`, () => renameSync(temp, path)); }
  finally {
    try { unlinkSync(temp); } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw mappedFsError(`temporary cache cleanup failed: ${temp}`, cause);
    }
  }
}

const LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));

function processIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (cause) { return (cause as NodeJS.ErrnoException).code !== "ESRCH"; }
}

type LockOwner = { readonly pid: number; readonly token: string };

function parseLockOwner(value: unknown): LockOwner {
  const owner = value as Partial<LockOwner>;
  if (!Number.isInteger(owner.pid) || Number(owner.pid) <= 0 || typeof owner.token !== "string" || owner.token.length < 8) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "transition lock owner is invalid");
  }
  return { pid: owner.pid!, token: owner.token };
}

function moveOwnedLock(path: string, expectedToken: string): boolean {
  const quarantine = `${path}.${process.pid}.${randomUUID()}.released`;
  try { renameSync(path, quarantine); } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw mappedFsError(`transition lock claim failed: ${path}`, cause);
  }
  const moved = parseLockOwner(readJsonIfPresent(quarantine));
  if (moved.token !== expectedToken) {
    try { linkSync(quarantine, path); } catch { /* a current owner already occupies the lock path */ }
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "transition lock owner changed during atomic claim");
  }
  fsCall(`transition lock cleanup failed: ${quarantine}`, () => unlinkSync(quarantine));
  return true;
}

function acquireTransitionLock(path: string): () => void {
  fsCall(`transition lock directory create failed: ${dirname(path)}`, () => mkdirSync(dirname(path), { recursive: true }));
  const owner = Object.freeze({ pid: process.pid, token: `${PROCESS_OWNER_TOKEN}:${randomUUID()}` });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const published = publishImmutable(path, owner);
    if (published === "APPLIED") {
      return () => {
        const current = readJsonIfPresent(path);
        if (current === undefined || parseLockOwner(current).token !== owner.token || !moveOwnedLock(path, owner.token)) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "transition lock release lost ownership");
        }
      };
    }
    const current = readJsonIfPresent(path);
    if (current === undefined) continue;
    const held = parseLockOwner(current);
    if (!processIsAlive(held.pid)) {
      moveOwnedLock(path, held.token);
      continue;
    }
    Atomics.wait(LOCK_WAIT, 0, 0, 5);
  }
  throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "transition lock wait exceeded its bounded limit");
}

export interface WriterContextJournalRecordV0 {
  readonly kind: string;
  readonly key: string;
  readonly value: JsonValue;
}

/**
 * One pre-created append-only regular-file journal. Each successful append is
 * protected by a cross-process owner-token lock and fsynced before returning.
 * The initial creation of the journal's directory entry cannot be proven durable
 * through node:fs on Windows; all later transactional commits use the already
 * existing regular-file handle and therefore reach FlushFileBuffers.
 */
export class FileSystemWriterContextJournalV0 {
  readonly #path: string;
  readonly #lockPath: string;

  constructor(rootDir: string) {
    const directory = resolve(rootDir);
    fsCall(`journal directory create failed: ${directory}`, () => mkdirSync(directory, { recursive: true }));
    this.#path = join(directory, "writer-context.authority.journal");
    this.#lockPath = join(directory, "writer-context.authority.lock");
    let handle: number | undefined;
    try {
      try { handle = openSync(this.#path, "wx+", 0o600); }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw mappedFsError(`journal create failed: ${this.#path}`, cause);
        handle = openExistingRegular(this.#path, "r+");
      }
      fsCall(`journal initial fsync failed: ${this.#path}`, () => fsyncSync(handle!));
    } finally {
      if (handle !== undefined) fsCall(`journal close failed: ${this.#path}`, () => closeSync(handle!));
    }
  }

  #readFromHandle(handle: number): { readonly records: WriterContextJournalRecordV0[]; readonly committedBytes: number; readonly fileBytes: number } {
    const stat = fsCall("journal fstat failed", () => fstatSync(handle));
    if (!stat.isFile()) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal is not a regular file");
    if (stat.size > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal byte limit exceeded");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fsCall("journal read failed", () => readSync(handle, bytes, offset, bytes.length - offset, offset));
      if (count === 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal truncated during read");
      offset += count;
    }
    const out: WriterContextJournalRecordV0[] = [];
    let cursor = 0;
    while (cursor < bytes.length) {
      if (bytes.length - cursor < 74) break; // crash-truncated final frame header
      const lengthHex = bytes.toString("ascii", cursor, cursor + 8);
      const digest = bytes.toString("ascii", cursor + 9, cursor + 73);
      if (!/^[a-f0-9]{8}$/.test(lengthHex) || bytes[cursor + 8] !== 0x20 || !/^[a-f0-9]{64}$/.test(digest) || bytes[cursor + 73] !== 0x20) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal frame header is corrupt");
      }
      const length = Number.parseInt(lengthHex, 16);
      const end = cursor + 74 + length;
      if (length > MAX_PERSISTED_JSON_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame exceeds byte limit");
      if (end >= bytes.length) break; // incomplete final payload/newline is an uncommitted crash tail
      if (bytes[end] !== 0x0a) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal frame terminator is corrupt");
      const payload = bytes.subarray(cursor + 74, end);
      if (createHash("sha256").update(payload).digest("hex") !== digest) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal frame payload hash is corrupt");
      }
      try { out.push(JSON.parse(payload.toString("utf8")) as WriterContextJournalRecordV0); }
      catch (cause) { throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal frame JSON is corrupt", { cause }); }
      if (out.length > MAX_JOURNAL_FRAMES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame count limit exceeded");
      cursor = end + 1;
    }
    return { records: out, committedBytes: cursor, fileBytes: bytes.length };
  }

  records(kind?: string): readonly WriterContextJournalRecordV0[] {
    const handle = openExistingRegular(this.#path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try { return this.#readFromHandle(handle).records.filter((record) => kind === undefined || record.kind === kind); }
    finally { fsCall(`journal close failed: ${this.#path}`, () => closeSync(handle)); }
  }

  appendUnique(record: WriterContextJournalRecordV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const release = acquireTransitionLock(this.#lockPath);
    try {
      const handle = openExistingRegular(this.#path, "r+");
      try {
        const parsed = this.#readFromHandle(handle);
        const records = parsed.records;
        const previous = records.find((candidate) => candidate.kind === record.kind && candidate.key === record.key);
        if (previous !== undefined) {
          return canonicalJsonStringify(previous.value) === canonicalJsonStringify(record.value) ? "IDEMPOTENT" : "CONFLICT";
        }
        if (parsed.committedBytes !== parsed.fileBytes) {
          fsCall("journal crash-tail truncate failed", () => ftruncateSync(handle, parsed.committedBytes));
          fsCall("journal crash-tail truncate fsync failed", () => fsyncSync(handle));
        }
        const payload = Buffer.from(canonicalJsonStringify(record as unknown as JsonValue), "utf8");
        const frame = Buffer.concat([
          Buffer.from(`${payload.length.toString(16).padStart(8, "0")} ${createHash("sha256").update(payload).digest("hex")} `, "ascii"),
          payload,
          Buffer.from("\n", "ascii"),
        ]);
        if (fsCall("journal append fstat failed", () => fstatSync(handle)).size + frame.length > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal byte limit exceeded");
        fsCall("journal append failed", () => { writeSync(handle, frame, 0, frame.length, parsed.committedBytes); });
        fsCall("journal append fsync failed", () => fsyncSync(handle));
        return "APPLIED";
      } finally { fsCall(`journal close failed: ${this.#path}`, () => closeSync(handle)); }
    } finally { release(); }
  }
}

/** Durable immutable JSON backend. Strict hash/schema verification stays in ContentCasStoreBoundaryV0. */
export class FileSystemContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #directory: string;
  readonly #maxDirectoryEntries: number;

  constructor(rootDir: string, namespace: string, options?: { readonly maxDirectoryEntries?: number }) {
    if (rootDir.trim().length === 0 || !NAMESPACE.test(namespace)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "invalid content CAS root/namespace");
    this.#directory = resolve(rootDir, namespace);
    this.#maxDirectoryEntries = options?.maxDirectoryEntries ?? MAX_DIRECTORY_ENTRIES;
    if (!Number.isInteger(this.#maxDirectoryEntries) || this.#maxDirectoryEntries < 1 || this.#maxDirectoryEntries > MAX_DIRECTORY_ENTRIES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "invalid content CAS directory scan cap");
    fsCall(`content CAS directory create failed: ${this.#directory}`, () => mkdirSync(this.#directory, { recursive: true }));
  }

  #path(key: Sha256): string { return join(this.#directory, `${hashHex(key)}.json`); }

  read(key: Sha256): unknown {
    const value = readJsonIfPresent(this.#path(key));
    return value === undefined ? { state: "ABSENT" } : { state: "PRESENT", value };
  }

  compareAndSetAbsent(key: Sha256, value: unknown): unknown {
    const path = this.#path(key);
    const published = publishImmutable(path, value);
    const current = readJsonIfPresent(path);
    if (current === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "immutable publication disappeared before verification");
    return { status: published === "APPLIED" ? "APPLIED" : "IDEMPOTENT", current };
  }

  listKeys(cursor: string | undefined, limit: number): unknown {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "content CAS page limit must be 1..1000");
    const directory = fsCall(`content CAS directory open failed: ${this.#directory}`, () => opendirSync(this.#directory));
    const keys: string[] = [];
    let scanned = 0;
    try {
      for (;;) {
        const entry = fsCall(`content CAS directory read failed: ${this.#directory}`, () => directory.readSync());
        if (entry === null) break;
        scanned += 1;
        if (scanned > this.#maxDirectoryEntries) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `content CAS directory exceeds ${this.#maxDirectoryEntries} entries`);
        if (entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name)) keys.push(`sha256:${entry.name.slice(0, 64)}`);
      }
    } finally { fsCall(`content CAS directory close failed: ${this.#directory}`, () => directory.closeSync()); }
    return keys.sort().filter((key) => cursor === undefined || key > cursor).slice(0, limit);
  }
}

export class FileSystemAgentBundleStoreBackendV0 implements AgentBundleStoreBackendV0 {
  readonly #backend: FileSystemContentCasBackendV0;
  constructor(rootDir: string) { this.#backend = new FileSystemContentCasBackendV0(rootDir, "bundles"); }
  read(bundleHash: Sha256): unknown {
    const result = this.#backend.read(bundleHash) as { state: string; value?: unknown };
    return result.state === "PRESENT" ? { state: "PRESENT", blob: result.value } : { state: "ABSENT" };
  }
  compareAndSetAbsent(blob: AgentBundleBlob): unknown { return this.#backend.compareAndSetAbsent(blob.bundleHash, blob); }
}

/** Journal-authoritative monotonic manifest; state JSON is a reconstructable cache. */
export class FileSystemExecutionManifestStoreBackendV0 implements ExecutionManifestStoreBackendV0 {
  readonly #directory: string;
  readonly #journal: FileSystemWriterContextJournalV0;

  constructor(rootDir: string, private readonly hooks?: { readonly beforeReplace?: () => void; readonly afterReplace?: () => void }) {
    this.#directory = resolve(rootDir, "execution-manifests");
    fsCall(`manifest directory create failed: ${this.#directory}`, () => mkdirSync(this.#directory, { recursive: true }));
    this.#journal = new FileSystemWriterContextJournalV0(rootDir);
  }

  #statePath(id: Sha256): string { return join(this.#directory, `${hashHex(id)}.state.json`); }

  #authority(id: Sha256): unknown | undefined {
    const records = this.#journal.records().filter((record) => record.key === id && (record.kind === "manifest-pending-v0" || record.kind === "manifest-ready-v0"));
    const pending = records.find((record) => record.kind === "manifest-pending-v0");
    const ready = records.find((record) => record.kind === "manifest-ready-v0");
    if (ready !== undefined && pending === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "READY manifest has no PENDING predecessor");
    return ready?.value ?? pending?.value;
  }

  read(executionContextId: Sha256): unknown {
    hashHex(executionContextId);
    const authority = this.#authority(executionContextId);
    if (authority === undefined) return { state: "ABSENT", executionContextId };
    const cachePath = this.#statePath(executionContextId);
    const cache = readJsonIfPresent(cachePath);
    if (cache === undefined || canonicalJsonStringify(cache as JsonValue) !== canonicalJsonStringify(authority as JsonValue)) replaceCacheAtomically(cachePath, authority);
    return authority;
  }

  compareAndSet(request: ExecutionManifestCasRequest): unknown {
    const current = this.read(request.executionContextId) as { state: string };
    const next = request.next === "PENDING"
      ? { state: "PENDING", executionContextId: request.executionContextId }
      : { state: "READY", executionContextId: request.executionContextId, ...request.next };
    if (canonicalJsonStringify(current as JsonValue) === canonicalJsonStringify(next as JsonValue)) return { status: "IDEMPOTENT", current };
    if (current.state !== request.expected) return { status: "CONFLICT", current };
    this.hooks?.beforeReplace?.();
    const status = this.#journal.appendUnique({
      kind: request.next === "PENDING" ? "manifest-pending-v0" : "manifest-ready-v0",
      key: request.executionContextId,
      value: next as JsonValue,
    });
    if (status === "CONFLICT") return { status: "CONFLICT", current: this.read(request.executionContextId) };
    this.hooks?.afterReplace?.();
    const reread = this.read(request.executionContextId);
    return { status: canonicalJsonStringify(reread as JsonValue) === canonicalJsonStringify(next as JsonValue) ? (status === "APPLIED" ? "APPLIED" : "IDEMPOTENT") : "CONFLICT", current: reread };
  }
}
