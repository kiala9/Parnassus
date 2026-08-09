import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  opendirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Sha256 } from "@muses/writing-contracts";
import type { AgentBundleBlob, AgentBundleStoreBackendV0, ExecutionManifestCasRequest } from "./execution-context-v0.js";
import type { ContentCasBackendV0, ExecutionManifestStoreBackendV0 } from "./content-cas-v0.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";

const HASH = /^sha256:([a-f0-9]{64})$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_PERSISTED_JSON_BYTES = 8 * 1024 * 1024;
const MAX_DIRECTORY_ENTRIES = 100_000;

class FileSystemWriterContextStoreError extends Error {
  readonly code: "CONTEXT_HASH_MISMATCH" | "CONTEXT_WORK_LIMIT" | "CONTRACT_EDGE_MISMATCH";
  constructor(code: FileSystemWriterContextStoreError["code"], message: string, options?: { cause?: unknown }) {
    super(`${code}: ${message}`, options);
    this.name = "FileSystemWriterContextStoreError";
    this.code = code;
  }
}

function hashHex(hash: Sha256): string {
  const match = HASH.exec(hash);
  if (match === null) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "invalid content hash key");
  return match[1]!;
}

function readJson(path: string): unknown {
  try {
    const size = statSync(path).size;
    if (size > MAX_PERSISTED_JSON_BYTES) {
      throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `persisted JSON exceeds ${MAX_PERSISTED_JSON_BYTES} bytes`);
    }
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (cause) {
    if (cause instanceof FileSystemWriterContextStoreError) throw cause;
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted JSON cannot be verified: ${path}`, { cause });
  }
}

function fsyncDirectory(path: string): void {
  let handle: number | undefined;
  try {
    // Node cannot open directory handles with FILE_FLAG_BACKUP_SEMANTICS on
    // Windows. A retained metadata sentinel is the strongest synchronous
    // FlushFileBuffers boundary exposed by node:fs there; POSIX fsyncs the
    // actual parent directory descriptor.
    handle = openSync(platform() === "win32" ? join(path, ".directory-fsync") : path, platform() === "win32" ? "a" : "r");
    fsyncSync(handle);
  } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `directory metadata fsync failed: ${path}`, { cause });
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

function fsyncFile(path: string): void {
  let handle: number | undefined;
  try {
    handle = openSync(path, platform() === "win32" ? "r+" : "r");
    fsyncSync(handle);
  } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `persisted file fsync failed: ${path}`, { cause });
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

function publishImmutable(path: string, value: unknown): "APPLIED" | "EXISTS" {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  const handle = openSync(temp, "wx", 0o600);
  try {
    writeFileSync(handle, canonicalJsonStringify(value as JsonValue), "utf8");
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
  try {
    linkSync(temp, path);
    fsyncFile(path);
    fsyncDirectory(dirname(path));
    return "APPLIED";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return "EXISTS";
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `immutable publication failed: ${path}`, { cause: error });
  } finally {
    try { unlinkSync(temp); } catch { /* best-effort orphan temp cleanup */ }
  }
}

function replaceStateAtomically(
  path: string,
  value: unknown,
  hooks?: { readonly beforeReplace?: () => void; readonly afterReplace?: () => void },
): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  const handle = openSync(temp, "wx", 0o600);
  try {
    writeFileSync(handle, canonicalJsonStringify(value as JsonValue), "utf8");
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
  try {
    hooks?.beforeReplace?.();
    renameSync(temp, path);
    fsyncFile(path);
    fsyncDirectory(dirname(path));
    hooks?.afterReplace?.();
  } catch (cause) {
    if ((cause as Error).message.startsWith("crash:")) throw cause;
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `atomic manifest state replace failed: ${path}`, { cause });
  } finally {
    try { unlinkSync(temp); } catch { /* rename consumed it or best-effort cleanup */ }
  }
}

const LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function acquireTransitionLock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const handle = openSync(path, "wx", 0o600);
      try {
        writeFileSync(handle, canonicalJsonStringify({ pid: process.pid, token: randomUUID() }), "utf8");
        fsyncSync(handle);
      } finally {
        closeSync(handle);
      }
      fsyncDirectory(dirname(path));
      return () => {
        try {
          unlinkSync(path);
          fsyncDirectory(dirname(path));
        } catch (cause) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `manifest transition lock release failed: ${path}`, { cause });
        }
      };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `manifest transition lock failed: ${path}`, { cause });
      }
      let owner: { pid?: unknown };
      try {
        owner = readJson(path) as { pid?: unknown };
      } catch {
        Atomics.wait(LOCK_WAIT, 0, 0, 5);
        continue;
      }
      if (typeof owner.pid !== "number" || !Number.isInteger(owner.pid) || owner.pid <= 0) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "manifest transition lock owner is invalid");
      }
      if (!processIsAlive(owner.pid)) {
        try {
          unlinkSync(path);
          fsyncDirectory(dirname(path));
          continue;
        } catch (reclaimCause) {
          if ((reclaimCause as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", `stale manifest transition lock cannot be reclaimed: ${path}`, { cause: reclaimCause });
        }
      }
      Atomics.wait(LOCK_WAIT, 0, 0, 5);
    }
  }
  throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "manifest transition lock wait exceeded its bounded limit");
}

/** Durable immutable JSON backend. Strict hash/schema verification stays in ContentCasStoreBoundaryV0. */
export class FileSystemContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #directory: string;
  readonly #maxDirectoryEntries: number;

  constructor(rootDir: string, namespace: string, options?: { readonly maxDirectoryEntries?: number }) {
    if (rootDir.trim().length === 0 || !NAMESPACE.test(namespace)) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "invalid content CAS root/namespace");
    }
    this.#directory = resolve(rootDir, namespace);
    this.#maxDirectoryEntries = options?.maxDirectoryEntries ?? MAX_DIRECTORY_ENTRIES;
    if (!Number.isInteger(this.#maxDirectoryEntries) || this.#maxDirectoryEntries < 1 || this.#maxDirectoryEntries > MAX_DIRECTORY_ENTRIES) {
      throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "invalid content CAS directory scan cap");
    }
    mkdirSync(this.#directory, { recursive: true });
  }

  #path(key: Sha256): string {
    return join(this.#directory, `${hashHex(key)}.json`);
  }

  read(key: Sha256): unknown {
    const path = this.#path(key);
    return existsSync(path) ? { state: "PRESENT", value: readJson(path) } : { state: "ABSENT" };
  }

  compareAndSetAbsent(key: Sha256, value: unknown): unknown {
    const path = this.#path(key);
    const published = publishImmutable(path, value);
    const current = readJson(path);
    return { status: published === "APPLIED" ? "APPLIED" : "IDEMPOTENT", current };
  }

  listKeys(cursor: string | undefined, limit: number): unknown {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
      throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "content CAS page limit must be 1..1000");
    }
    const directory = opendirSync(this.#directory);
    const keys: string[] = [];
    let scanned = 0;
    try {
      for (;;) {
        const entry = directory.readSync();
        if (entry === null) break;
        scanned += 1;
        if (scanned > this.#maxDirectoryEntries) {
          throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `content CAS directory exceeds ${this.#maxDirectoryEntries} entries`);
        }
        if (entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name)) {
          keys.push(`sha256:${entry.name.slice(0, 64)}`);
        }
      }
    } finally {
      directory.closeSync();
    }
    return keys.sort().filter((key) => cursor === undefined || key > cursor).slice(0, limit);
  }
}

export class FileSystemAgentBundleStoreBackendV0 implements AgentBundleStoreBackendV0 {
  readonly #backend: FileSystemContentCasBackendV0;

  constructor(rootDir: string) {
    this.#backend = new FileSystemContentCasBackendV0(rootDir, "bundles");
  }

  read(bundleHash: Sha256): unknown {
    const result = this.#backend.read(bundleHash) as { state: string; value?: unknown };
    return result.state === "PRESENT" ? { state: "PRESENT", blob: result.value } : { state: "ABSENT" };
  }

  compareAndSetAbsent(blob: AgentBundleBlob): unknown {
    return this.#backend.compareAndSetAbsent(blob.bundleHash, blob);
  }
}

/** Durable monotonic claim + authoritative atomic state record. */
export class FileSystemExecutionManifestStoreBackendV0 implements ExecutionManifestStoreBackendV0 {
  readonly #directory: string;

  constructor(
    rootDir: string,
    private readonly stateReplaceHooks?: { readonly beforeReplace?: () => void; readonly afterReplace?: () => void },
  ) {
    this.#directory = resolve(rootDir, "execution-manifests");
    mkdirSync(this.#directory, { recursive: true });
  }

  #paths(executionContextId: Sha256): { claim: string; state: string; lock: string } {
    const hex = hashHex(executionContextId);
    return {
      claim: join(this.#directory, `${hex}.claim.json`),
      state: join(this.#directory, `${hex}.state.json`),
      lock: join(this.#directory, `${hex}.transition.lock`),
    };
  }

  read(executionContextId: Sha256): unknown {
    const paths = this.#paths(executionContextId);
    const hasClaim = existsSync(paths.claim);
    const hasState = existsSync(paths.state);
    if (!hasClaim && !hasState) return { state: "ABSENT", executionContextId };
    if (!hasClaim && hasState) {
      const provisional = readJson(paths.state) as { state?: unknown; executionContextId?: unknown };
      if (provisional.state === "PENDING" && provisional.executionContextId === executionContextId) {
        // Crash after the durable PENDING state replace but before the immutable
        // claim. No READY authority existed, so ABSENT->PENDING may retry.
        return { state: "ABSENT", executionContextId };
      }
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "unclaimed execution manifest state is not retryable PENDING");
    }
    if (!hasState) {
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "execution manifest claim/state pair is incomplete");
    }
    const claim = readJson(paths.claim) as { executionContextId?: unknown };
    if (claim.executionContextId !== executionContextId) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "execution manifest claim targets a different identity");
    }
    return readJson(paths.state);
  }

  compareAndSet(request: ExecutionManifestCasRequest): unknown {
    const paths = this.#paths(request.executionContextId);
    const release = acquireTransitionLock(paths.lock);
    try {
      const current = this.read(request.executionContextId) as { state: string };
      const next = request.next === "PENDING"
        ? { state: "PENDING", executionContextId: request.executionContextId }
        : { state: "READY", executionContextId: request.executionContextId, ...request.next };
      if (canonicalJsonStringify(current as JsonValue) === canonicalJsonStringify(next as JsonValue)) {
        return { status: "IDEMPOTENT", current };
      }
      if (current.state !== request.expected) return { status: "CONFLICT", current };
      if (request.next === "PENDING") {
        replaceStateAtomically(paths.state, next, this.stateReplaceHooks);
        publishImmutable(paths.claim, { executionContextId: request.executionContextId });
      } else {
        replaceStateAtomically(paths.state, next, this.stateReplaceHooks);
      }
      const reread = this.read(request.executionContextId);
      return {
        status: canonicalJsonStringify(reread as JsonValue) === canonicalJsonStringify(next as JsonValue)
          ? "APPLIED"
          : "CONFLICT",
        current: reread,
      };
    } finally {
      release();
    }
  }
}
