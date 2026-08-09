import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import type { Sha256 } from "@muses/writing-contracts";
import type { AgentBundleBlob, AgentBundleStoreBackendV0, ExecutionManifestCasRequest } from "./execution-context-v0.js";
import type { ContentCasBackendV0, ExecutionManifestStoreBackendV0 } from "./content-cas-v0.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";

const HASH = /^sha256:([a-f0-9]{64})$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;

function hashHex(hash: Sha256): string {
  const match = HASH.exec(hash);
  if (match === null) throw new TypeError("CONTEXT_HASH_MISMATCH: invalid content hash key");
  return match[1]!;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (cause) {
    throw new TypeError(`CONTEXT_HASH_MISMATCH: persisted JSON cannot be verified: ${path}`, { cause });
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
    return "APPLIED";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return "EXISTS";
    throw error;
  } finally {
    try { unlinkSync(temp); } catch { /* best-effort orphan temp cleanup */ }
  }
}

/** Durable immutable JSON backend. Strict hash/schema verification stays in ContentCasStoreBoundaryV0. */
export class FileSystemContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #directory: string;

  constructor(rootDir: string, namespace: string) {
    if (rootDir.trim().length === 0 || !NAMESPACE.test(namespace)) throw new TypeError("invalid content CAS root/namespace");
    this.#directory = resolve(rootDir, namespace);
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
    return readdirSync(this.#directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name))
      .map((entry) => `sha256:${entry.name.slice(0, 64)}`)
      .sort()
      .filter((key) => cursor === undefined || key > cursor)
      .slice(0, limit);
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

/** Durable ABSENT -> PENDING -> READY store using immutable atomic marker files. */
export class FileSystemExecutionManifestStoreBackendV0 implements ExecutionManifestStoreBackendV0 {
  readonly #directory: string;

  constructor(rootDir: string) {
    this.#directory = resolve(rootDir, "execution-manifests");
    mkdirSync(this.#directory, { recursive: true });
  }

  #paths(executionContextId: Sha256): { pending: string; ready: string } {
    const hex = hashHex(executionContextId);
    return {
      pending: join(this.#directory, `${hex}.pending.json`),
      ready: join(this.#directory, `${hex}.ready.json`),
    };
  }

  read(executionContextId: Sha256): unknown {
    const paths = this.#paths(executionContextId);
    if (existsSync(paths.ready)) return readJson(paths.ready);
    if (existsSync(paths.pending)) return readJson(paths.pending);
    return { state: "ABSENT", executionContextId };
  }

  compareAndSet(request: ExecutionManifestCasRequest): unknown {
    const current = this.read(request.executionContextId) as { state: string };
    const next = request.next === "PENDING"
      ? { state: "PENDING", executionContextId: request.executionContextId }
      : { state: "READY", executionContextId: request.executionContextId, ...request.next };
    if (canonicalJsonStringify(current as JsonValue) === canonicalJsonStringify(next as JsonValue)) {
      return { status: "IDEMPOTENT", current };
    }
    if (current.state !== request.expected) return { status: "CONFLICT", current };
    const paths = this.#paths(request.executionContextId);
    publishImmutable(request.next === "PENDING" ? paths.pending : paths.ready, next);
    const reread = this.read(request.executionContextId);
    return {
      status: canonicalJsonStringify(reread as JsonValue) === canonicalJsonStringify(next as JsonValue)
        ? "APPLIED"
        : "CONFLICT",
      current: reread,
    };
  }
}
