import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { createHash, randomUUID, type Hash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { platform } from "node:os";
import { dirname, join, relative as relativePath, resolve } from "node:path";
import {
  ChapterSpecArtifactV2Schema,
  ArtifactCommitEnvelopeV2Schema,
  ArtifactPendingRecordV2Schema,
  ArtifactDraftPublicationGrantV2Schema,
  ArtifactCommitEnvelopeV3Schema,
  ArtifactPendingRecordV3Schema,
  ArtifactDraftPublicationGrantV3Schema,
  ArtifactCommitEnvelopeV1Schema,
  ArtifactPendingRecordV1Schema,
  ArtifactCommitEnvelopeV0Schema,
  ArtifactPendingRecordV0Schema,
  ReaderDisclosureStateV0Schema,
  PlanningCatalogSnapshotV0Schema,
  UnboundMentionReportV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
  type RevisionRef,
  type ArtifactCommitEnvelopeV2,
  type ArtifactPendingRecordV2,
  type ArtifactDraftPublicationGrantV2,
  type ArtifactCommitEnvelopeV3,
  type ArtifactPendingRecordV3,
  type ArtifactDraftPublicationGrantV3,
  type ArtifactCommitEnvelopeV1,
  type ArtifactPendingRecordV1,
  type ArtifactCommitEnvelopeV0,
  type ArtifactPendingRecordV0,
  type ArtifactChapterHeadV0,
  type ReaderDisclosureStateTransitionV0,
  type Sha256,
} from "@muses/writing-contracts";
import type { AgentBundleBlob, AgentBundleStoreBackendV0, ExecutionManifestCasRequest } from "./execution-context-v0.js";
import type { ContentCasBackendV0, ExecutionManifestStoreBackendV0 } from "./content-cas-v0.js";
import { canonicalJsonStringify, type JsonValue } from "./canonical-json.js";
import type { DisclosureDeltaAttestationAuthorityV0, ValidationAttestationAuthorityV0 } from "./validation-v0.js";
import {
  openStableRuntimeRootIoV0,
  type StableRootFileIdentityV0,
  type StableRootIoV0,
  type StableRootMutableFileV0,
} from "./stable-root-io-v0.js";
import {
  createArtifactCommitPersistenceCapabilityV0,
  buildArtifactPendingRecordV0,
  buildArtifactPendingRecordV3,
  verifyArtifactCommitEnvelopeV0,
  verifyArtifactCommitEnvelopeV3,
  verifyArtifactCommitAuthorityBlobsV0,
  verifyArtifactCommitAuthorityBlobsV3,
  verifyArtifactDraftPublicationGrantV2,
  verifyArtifactDraftPublicationGrantV3,
  verifyArtifactChapterHeadV0,
  verifyFormalJournalMonotonicHeadV1,
  isScalarReaderGenesisTransitionV0,
  type ArtifactCommitAtomicRequestV0,
  type ArtifactCommitStoreV0,
  type FormalJournalMonotonicHeadV1,
  type RuntimeOwnedArtifactCommitPersistenceV0,
} from "./artifact-commit-v0.js";

const HASH = /^sha256:([a-f0-9]{64})$/;
const NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
const FORMAL_CHAIN_CONTENT_NAMESPACES = Object.freeze([
  "formal-chain-roots",
  "formal-chain-stages",
  "formal-chain-authorities",
  "formal-audit-issues",
  "formal-reviser-tasks",
] as const);
const RESERVED_CONTENT_NAMESPACES = new Set([
  "artifact-authorities",
  "artifact-publications",
  ...FORMAL_CHAIN_CONTENT_NAMESPACES,
]);
const MAX_PERSISTED_JSON_BYTES = 8 * 1024 * 1024;
const MAX_JOURNAL_BYTES = 512 * 1024 * 1024;
const MAX_JOURNAL_FRAMES = 100_000;
const CHECKPOINT_SLOT_BYTES = 512;
const CHECKPOINT_BYTES = CHECKPOINT_SLOT_BYTES * 2;
const MAX_LOCK_EPOCHS = 100_000;
const MAX_LOCK_DIRECTORY_ENTRIES = 200_000;
const ZERO_HASH = "0".repeat(64);
const PROCESS_OWNER_TOKEN = `${process.pid}:${Math.floor(Date.now() - process.uptime() * 1000)}:${randomUUID()}`;
let currentProcessIdentity: string | undefined;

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

export interface FileSystemRuntimeRootIdentityV0 {
  readonly directory: string;
  readonly assertCurrent: () => void;
}

const fileSystemRuntimeRootIdentitiesV0 = new WeakSet<object>();
const fileSystemRuntimeRootIdentityMetadataV0 = new WeakMap<object, StableRootFileIdentityV0>();

function fileSystemRuntimeRootStatIdentityV0(stat: Readonly<{ dev: bigint; ino: bigint }>): string {
  return `${stat.dev.toString()}:${stat.ino.toString()}`;
}

function verifyDirectRuntimeRoot(rootDir: string): string {
  const directory = resolve(rootDir);
  fsCall("journal directory verification failed", () => {
    const samePath = (left: string, right: string): boolean => platform() === "win32"
      ? left.toLowerCase() === right.toLowerCase()
      : left === right;
    const assertDirectDirectory = (candidate: string): void => {
      const retained = lstatSync(candidate);
      const actual = resolve(realpathSync.native(candidate));
      if (!retained.isDirectory() || retained.isSymbolicLink() || !samePath(actual, candidate)) {
        throw new FileSystemWriterContextStoreError(
          "CONTEXT_HASH_MISMATCH",
          "journal runtime root must be one direct directory without links or junctions",
        );
      }
    };
    const missing: string[] = [];
    let cursor = directory;
    for (;;) {
      try {
        assertDirectDirectory(cursor);
        break;
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") throw cause;
        missing.push(cursor);
        const parent = dirname(cursor);
        if (parent === cursor) throw cause;
        cursor = parent;
      }
    }
    for (const candidate of missing.reverse()) {
      mkdirSync(candidate);
      assertDirectDirectory(candidate);
    }
    assertDirectDirectory(directory);
  });
  return directory;
}

/** Read-only physical root identity. It grants no store or publication authority and is not barrel-exported. */
export function captureFileSystemRuntimeRootIdentityV0(rootDir: string): FileSystemRuntimeRootIdentityV0 {
  const directory = verifyDirectRuntimeRoot(rootDir);
  const captured = fsCall("journal runtime root native capture failed", () => openStableRuntimeRootIoV0(directory));
  const identity = captured.rootIdentity;
  captured.close();
  const issued = Object.freeze({
    directory,
    assertCurrent: (): void => {
      const scope = fsCall("journal runtime root identity verification failed", () => openStableRuntimeRootIoV0(directory));
      try {
        if (
          scope.rootIdentity.volumeSerial !== identity.volumeSerial ||
          scope.rootIdentity.fileIdHex !== identity.fileIdHex
        ) throw new FileSystemWriterContextStoreError(
          "CONTEXT_HASH_MISMATCH",
          "journal runtime root identity changed after construction",
        );
        scope.assertCurrent();
      } finally {
        scope.close();
      }
    },
  });
  fileSystemRuntimeRootIdentitiesV0.add(issued);
  fileSystemRuntimeRootIdentityMetadataV0.set(issued, identity);
  return issued;
}

function requireFileSystemRuntimeRootIdentityV0(candidate: FileSystemRuntimeRootIdentityV0): FileSystemRuntimeRootIdentityV0 {
  if (!fileSystemRuntimeRootIdentitiesV0.has(candidate)) {
    throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "journal runtime root identity is not one exact filesystem issuance");
  }
  candidate.assertCurrent();
  return candidate;
}

function openFileSystemRuntimeRootScopeV0(candidate: FileSystemRuntimeRootIdentityV0): StableRootIoV0 {
  const rootIdentity = requireFileSystemRuntimeRootIdentityV0(candidate);
  const expected = fileSystemRuntimeRootIdentityMetadataV0.get(rootIdentity);
  if (expected === undefined) {
    throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "journal runtime root native identity is unavailable");
  }
  const scope = fsCall("journal runtime root native scope open failed", () => openStableRuntimeRootIoV0(rootIdentity.directory));
  try {
    if (
      scope.rootIdentity.volumeSerial !== expected.volumeSerial ||
      scope.rootIdentity.fileIdHex !== expected.fileIdHex
    ) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal runtime root native scope identity changed");
    scope.assertCurrent();
    return scope;
  } catch (cause) {
    try { scope.close(); } catch { /* preserve verification cause */ }
    throw cause;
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

function readStableJsonIfPresentV0(scope: StableRootIoV0, relativePath: string): unknown | undefined {
  const retained = scope.readFile(relativePath, MAX_PERSISTED_JSON_BYTES);
  if (retained === undefined) return undefined;
  try {
    const text = retained.toString("utf8");
    const parsed = JSON.parse(text) as unknown;
    if (canonicalJsonStringify(parsed as JsonValue) !== text) throw new Error("non-canonical JSON");
    return parsed;
  } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "stable-root cache JSON cannot be verified", { cause });
  }
}

function verifyOrRepairStableCacheV0(scope: StableRootIoV0, relativePath: string, value: JsonValue): void {
  const canonical = canonicalJsonStringify(value);
  let retained: unknown | undefined;
  try { retained = readStableJsonIfPresentV0(scope, relativePath); }
  catch (cause) {
    const separator = relativePath.lastIndexOf("/");
    const directory = separator < 0 ? "" : relativePath.slice(0, separator);
    const leaf = separator < 0 ? relativePath : relativePath.slice(separator + 1);
    let entry: ReturnType<StableRootIoV0["listDirectory"]>[number] | undefined;
    try {
      entry = scope.listDirectory(directory, MAX_LOCK_DIRECTORY_ENTRIES)
        .find((candidate) => candidate.name === leaf);
    } catch {
      throw cause;
    }
    // Only a direct regular cache file with corrupt/non-canonical contents is
    // repairable. A reparse point, symlink, directory, or other path kind is
    // an authority-path violation and must retain the stable-root failure.
    if (entry !== undefined && entry.kind !== "FILE") throw cause;
    scope.replaceFile(relativePath, Buffer.from(canonical, "utf8"));
    return;
  }
  if (retained === undefined) {
    scope.writeFileExclusive(relativePath, Buffer.from(canonical, "utf8"));
    retained = readStableJsonIfPresentV0(scope, relativePath);
  }
  if (retained === undefined || canonicalJsonStringify(retained as JsonValue) !== canonical) {
    scope.replaceFile(relativePath, Buffer.from(canonical, "utf8"));
  }
}

const LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));
type LockEpochClaim = {
  readonly epoch: number;
  readonly state: "ACTIVE" | "RELEASED";
  readonly pid: number;
  readonly token: string;
  readonly previousToken: string | null;
  readonly processIdentity: string | null;
};
type LockEpochFileMetadata = Readonly<{
  birthtimeMs: number;
  fileIdentity: string;
}>;
const lockEpochFileMetadata = new WeakMap<object, LockEpochFileMetadata>();
function parseLockEpochClaim(value: unknown, expectedEpoch: number): LockEpochClaim {
  if (value === null || typeof value !== "object") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch claim is null");
  const keys = Object.keys(value).sort();
  const legacyKeys = ["epoch", "pid", "previousToken", "state", "token"];
  const currentKeys = [...legacyKeys, "processIdentity"].sort();
  const isLegacy = keys.length === legacyKeys.length && keys.every((key, index) => key === legacyKeys[index]);
  if (!isLegacy && (keys.length !== currentKeys.length || keys.some((key, index) => key !== currentKeys[index]))) {
    throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "journal lock epoch claim has unknown or missing fields");
  }
  const candidate = value as Partial<LockEpochClaim>;
  const claim: Partial<LockEpochClaim> = isLegacy ? { ...candidate, processIdentity: null } : candidate;
  if (
    claim.epoch !== expectedEpoch || (claim.state !== "ACTIVE" && claim.state !== "RELEASED") ||
    !Number.isInteger(claim.pid) || Number(claim.pid) <= 0 ||
    typeof claim.token !== "string" || claim.token.length < 8 ||
    (claim.previousToken !== null && (typeof claim.previousToken !== "string" || claim.previousToken.length < 8)) ||
    (claim.processIdentity !== null && (typeof claim.processIdentity !== "string" || claim.processIdentity.length < 3))
  ) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch claim is invalid");
  }
  return claim as LockEpochClaim;
}
function processIsAlive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (cause) { return (cause as NodeJS.ErrnoException).code !== "ESRCH"; } }
function readProcessIdentity(pid: number): string | undefined {
  try {
    if (platform() === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const commandEnd = stat.lastIndexOf(")");
      if (commandEnd < 0) return undefined;
      const fieldsFromState = stat.slice(commandEnd + 2).trim().split(/\s+/);
      const startTicks = fieldsFromState[19];
      return startTicks !== undefined && /^\d+$/.test(startTicks) ? `linux-proc-start:${startTicks}` : undefined;
    }
    if (platform() === "win32") {
      const output = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
        ],
        { encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      return /^\d+$/.test(output) ? `windows-start-ticks:${output}` : undefined;
    }
    const output = execFileSync(
      "ps",
      ["-o", "lstart=", "-p", String(pid)],
      { encoding: "utf8", timeout: 5_000, windowsHide: true },
    ).trim();
    return output.length > 0 ? `${platform()}-process-start:${output}` : undefined;
  } catch {
    return undefined;
  }
}
function readProcessStartTimeMs(pid: number): number | undefined {
  try {
    if (platform() === "win32") {
      const output = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `([DateTimeOffset]((Get-Process -Id ${pid} -ErrorAction Stop).StartTime)).ToUnixTimeMilliseconds()`,
        ],
        { encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      const parsed = Number(output);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
    }
    const output = execFileSync(
      "ps",
      ["-o", "lstart=", "-p", String(pid)],
      { encoding: "utf8", timeout: 5_000, windowsHide: true },
    ).trim();
    const parsed = Date.parse(output);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}
const LEGACY_PROCESS_START_TOLERANCE_MS = 5_000;
function legacyProcessStartTimeMs(claim: LockEpochClaim): number | undefined {
  const fields = claim.token.split(":");
  if (
    fields.length < 4 || fields[0] !== String(claim.pid) ||
    !/^\d{10,}$/.test(fields[1] ?? "") ||
    !/^[a-f0-9-]{36}$/i.test(fields[2] ?? "") ||
    !/^[a-f0-9-]{36}$/i.test(fields[3] ?? "")
  ) return undefined;
  const parsed = Number(fields[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}
function ownProcessIdentity(): string {
  currentProcessIdentity ??= readProcessIdentity(process.pid);
  if (currentProcessIdentity === undefined) {
    throw new FileSystemWriterContextStoreError(
      "CONTEXT_HASH_MISMATCH",
      "journal lock cannot establish the current process incarnation",
    );
  }
  return currentProcessIdentity;
}
function lockClaimIsLive(
  claim: LockEpochClaim | undefined,
  legacyLiveCache?: Map<string, true>,
): boolean {
  if (claim?.state !== "ACTIVE" || !processIsAlive(claim.pid)) return false;
  if (claim.processIdentity === null) {
    if (claim.pid === process.pid) return claim.token.startsWith(`${PROCESS_OWNER_TOKEN}:`);
    const cacheKey = `${claim.pid}:${claim.token}`;
    if (legacyLiveCache?.get(cacheKey) === true) return true;
    const metadata = lockEpochFileMetadata.get(claim);
    const claimedProcessStart = legacyProcessStartTimeMs(claim);
    let processStart = readProcessStartTimeMs(claim.pid);
    if (processStart === undefined) {
      if (!processIsAlive(claim.pid)) return false;
      processStart = readProcessStartTimeMs(claim.pid);
    }
    if (
      processStart === undefined || claimedProcessStart === undefined || metadata === undefined ||
      !Number.isFinite(metadata.birthtimeMs) || metadata.birthtimeMs <= 0
    ) {
      if (!processIsAlive(claim.pid)) return false;
      throw new FileSystemWriterContextStoreError(
        "CONTEXT_HASH_MISMATCH",
        "legacy journal lock owner process incarnation cannot be proven from token start and immutable birth metadata",
      );
    }
    // Reclaim only when the native process incarnation began after the
    // immutable claim file existed. A token timestamp mismatch alone is
    // caller-controlled/ambiguous and therefore remains fenced fail-closed.
    if (processStart > metadata.birthtimeMs + LEGACY_PROCESS_START_TOLERANCE_MS) return false;
    if (
      claimedProcessStart > metadata.birthtimeMs + LEGACY_PROCESS_START_TOLERANCE_MS ||
      Math.abs(processStart - claimedProcessStart) > LEGACY_PROCESS_START_TOLERANCE_MS
    ) {
      throw new FileSystemWriterContextStoreError(
        "CONTEXT_HASH_MISMATCH",
        "legacy journal lock token start conflicts without immutable proof of a later process incarnation",
      );
    }
    legacyLiveCache?.set(cacheKey, true);
    return true;
  }
  let observed = claim.pid === process.pid ? ownProcessIdentity() : readProcessIdentity(claim.pid);
  if (observed === undefined) {
    if (!processIsAlive(claim.pid)) return false;
    observed = readProcessIdentity(claim.pid);
  }
  if (observed === undefined) {
    if (!processIsAlive(claim.pid)) return false;
    throw new FileSystemWriterContextStoreError(
      "CONTEXT_HASH_MISMATCH",
      "journal lock owner process incarnation cannot be verified",
    );
  }
  return observed === claim.processIdentity;
}
export type FileSystemEpochLockGuardV0 = { readonly assertOwned: () => void; readonly release: () => void };
type LockGuard = FileSystemEpochLockGuardV0;
function lockEpochPath(prefix: string, epoch: number): string { return `${prefix}-epoch-${epoch.toString().padStart(6, "0")}`; }
function stableRelativePathV0(scope: StableRootIoV0, absolutePath: string): string {
  const relative = relativePath(scope.rootDir, resolve(absolutePath));
  if (relative.length === 0 || relative.startsWith("..") || resolve(scope.rootDir, relative) !== resolve(absolutePath)) {
    throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "journal stable-root path is outside the retained runtime root");
  }
  return relative.replaceAll("\\", "/");
}
function readCanonicalStableJsonV0(scope: StableRootIoV0, relativePath: string): { readonly value: unknown; readonly metadata: ReturnType<StableRootIoV0["readFileWithMetadata"]> } {
  const retained = scope.readFileWithMetadata(relativePath, MAX_PERSISTED_JSON_BYTES);
  if (retained === undefined) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal stable-root JSON disappeared");
  }
  try {
    const text = retained.bytes.toString("utf8");
    const value = JSON.parse(text) as unknown;
    if (canonicalJsonStringify(value as JsonValue) !== text) throw new Error("non-canonical JSON");
    return Object.freeze({ value, metadata: retained });
  } catch (cause) {
    throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal stable-root JSON cannot be verified", { cause });
  }
}
function publishStableJsonV0(scope: StableRootIoV0, relativePath: string, value: JsonValue): "APPLIED" | "EXISTS" {
  const bytes = Buffer.from(canonicalJsonStringify(value), "utf8");
  return scope.writeFileExclusive(relativePath, bytes);
}
function readLockEpochs(scope: StableRootIoV0, prefix: string): readonly LockEpochClaim[] {
  const relativePrefix = stableRelativePathV0(scope, prefix);
  const slash = relativePrefix.lastIndexOf("/");
  const directory = slash < 0 ? "" : relativePrefix.slice(0, slash);
  const prefixLeaf = slash < 0 ? relativePrefix : relativePrefix.slice(slash + 1);
  const namePrefix = `${prefixLeaf}-epoch-`;
  const claims = new Map<number, LockEpochClaim>();
  const entries = scope.listDirectory(directory, MAX_LOCK_DIRECTORY_ENTRIES);
  for (const entry of entries) {
    if (entry.name === `.${namePrefix}${entry.name.slice(namePrefix.length)}.muses-publish-v0.tmp`) continue;
    if (!entry.name.startsWith(namePrefix)) continue;
    const suffix = entry.name.slice(namePrefix.length);
    if (/^\d{6}\.[^.]+\.[^.]+\.tmp$/.test(suffix) || /^\.?.*\.muses-publish-v0\.tmp$/.test(entry.name)) continue;
    if (!/^\d{6}$/.test(suffix)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch filename is invalid");
    if (entry.kind !== "FILE") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch is not one immutable direct file");
    const epoch = Number(suffix);
    if (epoch < 1 || epoch > MAX_LOCK_EPOCHS) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal lock epoch cap exceeded");
    const retained = readCanonicalStableJsonV0(scope, directory.length === 0 ? entry.name : `${directory}/${entry.name}`);
    const claim = parseLockEpochClaim(retained.value, epoch);
    lockEpochFileMetadata.set(claim, Object.freeze({
      birthtimeMs: retained.metadata?.birthtimeMs ?? Number.NaN,
      fileIdentity: `${retained.metadata?.identity.volumeSerial ?? ""}:${retained.metadata?.identity.fileIdHex ?? ""}`,
    }));
    claims.set(epoch, claim);
  }
  const ordered = [...claims.entries()].sort(([left], [right]) => left - right);
  for (let index = 0; index < ordered.length; index += 1) {
    const [epoch, claim] = ordered[index]!;
    if (epoch !== index + 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epochs are not contiguous");
    const expectedPrevious = index === 0 ? null : ordered[index - 1]![1].token;
    if (claim.previousToken !== expectedPrevious) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch predecessor is invalid");
  }
  return ordered.map(([, claim]) => claim);
}
function acquireLock(
  prefix: string,
  hooks?: FileSystemWriterContextFaultHooksV0,
  expectedRootIdentity?: FileSystemRuntimeRootIdentityV0,
  retainedScope?: StableRootIoV0,
): FileSystemEpochLockGuardV0 {
  const rootIdentity = requireFileSystemRuntimeRootIdentityV0(
    expectedRootIdentity ?? captureFileSystemRuntimeRootIdentityV0(dirname(prefix)),
  );
  const scope = retainedScope ?? openFileSystemRuntimeRootScopeV0(rootIdentity);
  const ownsScope = retainedScope === undefined;
  scope.assertCurrent();
  // A legacy claim is immutable. Cache only a proven-live exact token for this
  // one bounded acquisition attempt; processIsAlive is still checked on every
  // loop and the cache never survives into a later acquisition where the PID
  // may have been reused.
  const legacyLiveCache = new Map<string, true>();
  try {
    for (let attempt = 0; attempt < 200; attempt += 1) {
    scope.assertCurrent();
    const claims = readLockEpochs(scope, prefix);
    scope.assertCurrent();
    const latest = claims.at(-1);
    if (lockClaimIsLive(latest, legacyLiveCache)) { Atomics.wait(LOCK_WAIT, 0, 0, 5); continue; }
    hooks?.beforeLockEpochPublish?.();
    const verified = readLockEpochs(scope, prefix).at(-1);
    if (verified?.token !== latest?.token || verified?.epoch !== latest?.epoch || lockClaimIsLive(verified, legacyLiveCache)) continue;
    const epoch = (latest?.epoch ?? 0) + 1;
    if (epoch > MAX_LOCK_EPOCHS) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal lock epoch cap exceeded");
    const owner: LockEpochClaim = {
      epoch,
      state: "ACTIVE",
      pid: process.pid,
      token: `${PROCESS_OWNER_TOKEN}:${randomUUID()}`,
      previousToken: latest?.token ?? null,
      processIdentity: ownProcessIdentity(),
    };
    scope.assertCurrent();
    if (publishStableJsonV0(scope, stableRelativePathV0(scope, lockEpochPath(prefix, epoch)), owner) === "APPLIED") {
      scope.assertCurrent();
      hooks?.afterLockEpochPublished?.();
      const assertOwnedIn = (activeScope: StableRootIoV0): void => {
        activeScope.assertCurrent();
        const current = readLockEpochs(activeScope, prefix).at(-1);
        if (current?.epoch !== owner.epoch || current.token !== owner.token || current.state !== "ACTIVE") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch ownership fence was lost");
        activeScope.assertCurrent();
      };
      const assertOwned = (): void => {
        if (!ownsScope) {
          assertOwnedIn(scope);
          return;
        }
        const activeScope = openFileSystemRuntimeRootScopeV0(rootIdentity);
        try { assertOwnedIn(activeScope); }
        finally { activeScope.close(); }
      };
      if (ownsScope) scope.close();
      return {
        assertOwned,
        release: () => {
          const activeScope = ownsScope ? openFileSystemRuntimeRootScopeV0(rootIdentity) : scope;
          try {
            assertOwnedIn(activeScope);
            const release: LockEpochClaim = {
              epoch: owner.epoch + 1,
              state: "RELEASED",
              pid: process.pid,
              token: `${PROCESS_OWNER_TOKEN}:released:${randomUUID()}`,
              previousToken: owner.token,
              processIdentity: ownProcessIdentity(),
            };
            activeScope.assertCurrent();
            if (release.epoch > MAX_LOCK_EPOCHS || publishStableJsonV0(activeScope, stableRelativePathV0(activeScope, lockEpochPath(prefix, release.epoch)), release) !== "APPLIED") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch release lost ownership");
            activeScope.assertCurrent();
            const current = readLockEpochs(activeScope, prefix).at(-1);
            if (current?.epoch !== release.epoch || current.token !== release.token || current.state !== "RELEASED") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal lock epoch release cannot be verified");
            activeScope.assertCurrent();
          } finally {
            if (ownsScope) activeScope.close();
          }
        },
      };
    }
    }
    throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal lock wait exceeded bounded limit");
  } catch (cause) {
    if (ownsScope) {
      try { scope.close(); } catch { /* preserve acquisition cause */ }
    }
    throw cause;
  }
}

/** Shared immutable contiguous-epoch authority fence for other same-package stores. */
export function acquireFileSystemEpochLockV0(
  prefix: string,
  expectedRootIdentity?: FileSystemRuntimeRootIdentityV0,
): FileSystemEpochLockGuardV0 {
  return acquireLock(prefix, undefined, expectedRootIdentity);
}

/** @internal Retained-root lock lease used only by the Pipeline formal journal.
 * It is intentionally not barrel-exported. The lock and every formal file
 * operation share this exact native root scope until release. */
export function acquireFileSystemEpochLockScopeV0(
  prefix: string,
  expectedRootIdentity: FileSystemRuntimeRootIdentityV0,
): Readonly<{
  guard: FileSystemEpochLockGuardV0;
  scope: StableRootIoV0;
  release: () => void;
}> {
  const scope = openFileSystemRuntimeRootScopeV0(expectedRootIdentity);
  let guard: FileSystemEpochLockGuardV0 | undefined;
  try {
    guard = acquireLock(prefix, undefined, expectedRootIdentity, scope);
    let released = false;
    return Object.freeze({
      guard,
      scope,
      release: () => {
        if (released) return;
        let failure: unknown;
        try { guard!.release(); } catch (cause) { failure = cause; }
        try { scope.close(); } catch (cause) { failure ??= cause; }
        released = true;
        if (failure !== undefined) throw failure;
      },
    });
  } catch (cause) {
    try { scope.close(); } catch { /* preserve acquisition cause */ }
    throw cause;
  }
}

type ContentRecord = { readonly kind: "content-cas-v0"; readonly namespace: string; readonly key: Sha256; readonly value: JsonValue };
type ManifestRecord = { readonly kind: "manifest-transition-v0"; readonly key: Sha256; readonly value: JsonValue };
export interface ChapterSpecHeadRecordV0 {
  readonly bookId: string; readonly chapterId: string; readonly revisionNumber: number; readonly operationKey: Sha256;
  readonly expectedHeadRevision: RevisionRef | null; readonly committedRevision: RevisionRef;
}
type HeadRecord = { readonly kind: "chapter-spec-head-v0"; readonly key: string; readonly value: ChapterSpecHeadRecordV0 };
type ArtifactPublicationGrantJournalRecord = { readonly kind: "artifact-publication-grant-v2"; readonly key: Sha256; readonly value: ArtifactDraftPublicationGrantV2 };
type ArtifactPublicationGrantV3JournalRecord = { readonly kind: "artifact-publication-grant-v3"; readonly key: Sha256; readonly value: ArtifactDraftPublicationGrantV3 };
type ArtifactPendingJournalRecord = { readonly kind: "artifact-pending-v2"; readonly key: string; readonly value: ArtifactPendingRecordV2 };
type ArtifactPendingV3JournalRecord = { readonly kind: "artifact-pending-v3"; readonly key: string; readonly value: ArtifactPendingRecordV3 };
type ArtifactCommitJournalRecord = { readonly kind: "artifact-commit-v2"; readonly key: string; readonly value: ArtifactCommitEnvelopeV2; readonly head: ArtifactChapterHeadV0 };
type ArtifactCommitV3JournalRecord = { readonly kind: "artifact-commit-v3"; readonly key: string; readonly value: ArtifactCommitEnvelopeV3; readonly head: ArtifactChapterHeadV0 };
type LegacyArtifactPendingV1JournalRecord = { readonly kind: "artifact-pending-v1"; readonly key: string; readonly value: ArtifactPendingRecordV1 };
type LegacyArtifactCommitV1JournalRecord = { readonly kind: "artifact-commit-v1"; readonly key: string; readonly value: ArtifactCommitEnvelopeV1; readonly head: ArtifactChapterHeadV0 };
type LegacyArtifactPendingJournalRecord = { readonly kind: "artifact-pending-v0"; readonly key: string; readonly value: ArtifactPendingRecordV0 };
type LegacyArtifactCommitJournalRecord = { readonly kind: "artifact-commit-v0"; readonly key: string; readonly value: ArtifactCommitEnvelopeV0; readonly head: ArtifactChapterHeadV0 };
type ReaderStateBaseJournalRecord = { readonly kind: "reader-state-base-v0"; readonly key: string; readonly value: { readonly revision: RevisionRef; readonly state: ReaderDisclosureStateTransitionV0["nextState"] } };
type FormalJournalHeadRecord = { readonly kind: "formal-journal-head-v1"; readonly key: Sha256; readonly value: FormalJournalMonotonicHeadV1 };
type AuthorityRecord = ContentRecord | ManifestRecord | HeadRecord | ArtifactPublicationGrantJournalRecord | ArtifactPublicationGrantV3JournalRecord | ArtifactPendingJournalRecord | ArtifactPendingV3JournalRecord | ArtifactCommitJournalRecord | ArtifactCommitV3JournalRecord | LegacyArtifactPendingV1JournalRecord | LegacyArtifactCommitV1JournalRecord | LegacyArtifactPendingJournalRecord | LegacyArtifactCommitJournalRecord | ReaderStateBaseJournalRecord | FormalJournalHeadRecord;
type ArtifactReplayIndex = {
  readonly states: Map<string, { revision: RevisionRef; value: ReaderDisclosureStateTransitionV0["nextState"] }>;
  readonly authorityBlobs: Map<Sha256, JsonValue>;
  readonly publicationGrants: Map<Sha256, ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3>;
  readonly artifacts: Map<string, { state: "PENDING"; pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 } | { state: "COMMITTED"; commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 }>;
  readonly chapterHeads: Map<number, ArtifactChapterHeadV0>;
  readonly chapterArtifacts: Map<number, { state: "PENDING"; pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 } | { state: "COMMITTED"; commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 }>;
  readonly legacyArtifactIds: Set<string>;
  readonly legacyChapters: Set<number>;
  readonly legacyFacts: Set<string>;
};
type FrameEnvelope = { readonly sequence: number; readonly prevFrameHash: string; readonly record: AuthorityRecord };
type CheckpointBase = { readonly sequence: number; readonly committedOffset: number; readonly frameHash: string; readonly prevFrameHash: string };
type Checkpoint = CheckpointBase & { readonly checksum: string };

function manifestReadyMatchesGrant(record: ManifestRecord | undefined, grant: ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3): boolean {
  if (record === undefined || (record.value as { state?: unknown }).state !== "READY") return false;
  const ready = grant.readyAuthority;
  return record.key === ready.executionContextId &&
    ready.executionContextId === grant.executionContextId &&
    ready.invocationAuthorityHash === (record.value as { writerInvocationIssuanceHash?: unknown }).writerInvocationIssuanceHash &&
    ready.writerAgentContextId === (record.value as { writerAgentContextId?: unknown }).writerAgentContextId &&
    ready.machineTokenAuthorityHash === (record.value as { machineTokenAuthorityHash?: unknown }).machineTokenAuthorityHash &&
    ready.bundleHash === (record.value as { bundleHash?: unknown }).bundleHash &&
    ready.validationPlanHash === (record.value as { validationPlanHash?: unknown }).validationPlanHash &&
    grant.readyAuthorityHash === `sha256:${sha256Hex(canonicalJsonStringify(ready as unknown as JsonValue))}` &&
    grant.draftContentHash === grant.boundDraftIdentity.draftContentHash &&
    grant.executionContextId === grant.boundDraftIdentity.executionContextId &&
    (grant.schemaVersion === "artifact-draft-publication-grant-v2"
      ? ready.bundleHash === grant.boundDraftIdentity.sourceBundleHash &&
        ready.writerAgentContextId === grant.boundDraftIdentity.sourceAgentContextId &&
        ready.invocationAuthorityHash === grant.boundDraftIdentity.producerContextHash
      : grant.finalAuthority.producerBundleHash === grant.boundDraftIdentity.sourceBundleHash &&
        grant.finalAuthority.producerAgentContextId === grant.boundDraftIdentity.sourceAgentContextId &&
        grant.finalAuthority.producerContextHash === grant.boundDraftIdentity.producerContextHash);
}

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
  if (kind === "formal-journal-head-v1") {
    exactKeys(value, ["kind", "key", "value"], "formal journal head record");
    const record = value as FormalJournalHeadRecord;
    const head = verifyFormalJournalMonotonicHeadV1(record.value);
    if (record.key !== head.headHash) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "formal journal head record key is stale");
    return { kind, key: head.headHash, value: head };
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
  if (kind === "artifact-publication-grant-v2") {
    exactKeys(value, ["kind", "key", "value"], "artifact publication grant journal record");
    const record = value as ArtifactPublicationGrantJournalRecord;
    const parsed = ArtifactDraftPublicationGrantV2Schema.safeParse(record.value);
    if (!parsed.success || record.key !== `sha256:${sha256Hex(canonicalJsonStringify(parsed.data as unknown as JsonValue))}`) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact publication grant record is invalid");
    }
    let verified: ArtifactDraftPublicationGrantV2;
    try { verified = verifyArtifactDraftPublicationGrantV2(parsed.data); }
    catch (cause) { throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "artifact publication grant authority is stale", { cause }); }
    return { ...record, value: verified };
  }
  if (kind === "artifact-publication-grant-v3") {
    exactKeys(value, ["kind", "key", "value"], "artifact V3 publication grant journal record");
    const record = value as ArtifactPublicationGrantV3JournalRecord;
    const parsed = ArtifactDraftPublicationGrantV3Schema.safeParse(record.value);
    if (!parsed.success || record.key !== `sha256:${sha256Hex(canonicalJsonStringify(parsed.data as unknown as JsonValue))}`) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact V3 publication grant record is invalid");
    }
    let verified: ArtifactDraftPublicationGrantV3;
    try { verified = verifyArtifactDraftPublicationGrantV3(parsed.data); }
    catch (cause) { throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "artifact V3 publication grant authority is stale", { cause }); }
    return { ...record, value: verified };
  }
  if (kind === "artifact-pending-v2") {
    exactKeys(value, ["kind", "key", "value"], "artifact pending journal record");
    const record = value as ArtifactPendingJournalRecord;
    const parsed = ArtifactPendingRecordV2Schema.safeParse(record.value);
    if (!parsed.success || record.key !== parsed.data.artifactId) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact pending record is invalid");
    return { ...record, value: parsed.data };
  }
  if (kind === "artifact-pending-v3") {
    exactKeys(value, ["kind", "key", "value"], "artifact V3 pending journal record");
    const record = value as ArtifactPendingV3JournalRecord;
    const parsed = ArtifactPendingRecordV3Schema.safeParse(record.value);
    if (!parsed.success || record.key !== parsed.data.artifactId) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact V3 pending record is invalid");
    return { ...record, value: parsed.data };
  }
  if (kind === "artifact-commit-v2") {
    exactKeys(value, ["kind", "key", "value", "head"], "artifact commit journal record");
    const record = value as ArtifactCommitJournalRecord;
    const parsed = ArtifactCommitEnvelopeV2Schema.safeParse(record.value);
    const head = verifyArtifactChapterHeadV0(record.head);
    if (
      !parsed.success || record.key !== parsed.data.payload.artifactId || head.artifactId !== parsed.data.payload.artifactId ||
      head.artifactCommitHash !== parsed.data.artifactCommitHash || head.chapterNumber !== parsed.data.payload.chapterNumber
    ) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact commit record is invalid");
    verifyArtifactCommitEnvelopeV0(parsed.data);
    return { ...record, value: parsed.data, head };
  }
  if (kind === "artifact-commit-v3") {
    exactKeys(value, ["kind", "key", "value", "head"], "artifact V3 commit journal record");
    const record = value as ArtifactCommitV3JournalRecord;
    const parsed = ArtifactCommitEnvelopeV3Schema.safeParse(record.value);
    const head = verifyArtifactChapterHeadV0(record.head);
    if (
      !parsed.success || record.key !== parsed.data.payload.artifactId || head.artifactId !== parsed.data.payload.artifactId ||
      head.artifactCommitHash !== parsed.data.artifactCommitHash || head.chapterNumber !== parsed.data.payload.chapterNumber
    ) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact V3 commit record is invalid");
    verifyArtifactCommitEnvelopeV3(parsed.data);
    return { ...record, value: parsed.data, head };
  }
  if (kind === "artifact-pending-v1") {
    exactKeys(value, ["kind", "key", "value"], "legacy-v1 artifact pending journal record");
    const record = value as LegacyArtifactPendingV1JournalRecord;
    const parsed = ArtifactPendingRecordV1Schema.safeParse(record.value);
    if (!parsed.success || record.key !== parsed.data.artifactId) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy-v1 artifact pending record is invalid");
    return { ...record, value: parsed.data };
  }
  if (kind === "artifact-commit-v1") {
    exactKeys(value, ["kind", "key", "value", "head"], "legacy-v1 artifact commit journal record");
    const record = value as LegacyArtifactCommitV1JournalRecord;
    const parsed = ArtifactCommitEnvelopeV1Schema.safeParse(record.value);
    const head = verifyArtifactChapterHeadV0(record.head);
    if (!parsed.success || parsed.data.artifactCommitHash !== `sha256:${sha256Hex(canonicalJsonStringify(parsed.data.payload as unknown as JsonValue))}` || record.key !== parsed.data.payload.artifactId || head.artifactId !== record.key || head.artifactCommitHash !== parsed.data.artifactCommitHash) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy-v1 artifact commit record is invalid");
    }
    return { ...record, value: parsed.data, head };
  }
  if (kind === "artifact-pending-v0") {
    exactKeys(value, ["kind", "key", "value"], "legacy artifact pending journal record");
    const record = value as LegacyArtifactPendingJournalRecord;
    const parsed = ArtifactPendingRecordV0Schema.safeParse(record.value);
    if (!parsed.success || record.key !== parsed.data.artifactId) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy artifact pending record is invalid");
    return { ...record, value: parsed.data };
  }
  if (kind === "artifact-commit-v0") {
    exactKeys(value, ["kind", "key", "value", "head"], "legacy artifact commit journal record");
    const record = value as LegacyArtifactCommitJournalRecord;
    const parsed = ArtifactCommitEnvelopeV0Schema.safeParse(record.value);
    const head = verifyArtifactChapterHeadV0(record.head);
    if (!parsed.success || parsed.data.artifactCommitHash !== `sha256:${sha256Hex(canonicalJsonStringify(parsed.data.payload as unknown as JsonValue))}` || record.key !== parsed.data.payload.artifactId || head.artifactId !== record.key || head.artifactCommitHash !== parsed.data.artifactCommitHash) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy artifact commit record is invalid");
    }
    return { ...record, value: parsed.data, head };
  }
  if (kind === "reader-state-base-v0") {
    exactKeys(value, ["kind", "key", "value"], "reader-state base journal record");
    const record = value as ReaderStateBaseJournalRecord;
    if (record.value === null || typeof record.value !== "object") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "reader-state base is invalid");
    exactKeys(record.value, ["revision", "state"], "reader-state base");
    validateRevision(record.value.revision, false);
    if (!ReaderDisclosureStateV0Schema.safeParse(record.value.state).success || record.key !== record.value.state.factId || record.value.revision.contentHash !== `sha256:${sha256Hex(canonicalJsonStringify(record.value.state as unknown as JsonValue))}`) {
      throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "reader-state base identity is stale");
    }
    return record;
  }
  throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "unknown journal record kind");
}

export interface FileSystemWriterContextFaultHooksV0 {
  readonly afterFrameWriteBeforeFsync?: () => void;
  readonly beforeJournalMutation?: () => void;
  readonly afterFirstCheckpointSlotFsync?: () => void;
  readonly afterCheckpointFsync?: () => void;
  readonly afterJournalProvision?: () => void;
  readonly afterCheckpointTruncate?: () => void;
  readonly afterFirstGenesisSlotWrite?: () => void;
  readonly beforeLockEpochPublish?: () => void;
  readonly afterLockEpochPublished?: () => void;
  readonly maxWriteChunkBytes?: number;
  readonly onJournalFrameParsed?: (sequence: number) => void;
  readonly onJournalBytesRead?: (byteLength: number) => void;
}

type JournalStatIdentity = {
  readonly dev: string;
  readonly ino: string;
  readonly size: string;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
};
type VerifiedJournalSnapshot = {
  readonly checkpoint: Checkpoint;
  readonly records: readonly AuthorityRecord[];
  readonly hashes: readonly string[];
  readonly stat: JournalStatIdentity;
  readonly prefixDigest: string;
  readonly hashState: Hash;
};

class WriterContextAuthorityJournal {
  readonly #journalPath = "writer-context.authority.journal";
  readonly #checkpointPath = "writer-context.authority.checkpoint";
  readonly #lockPath: string;
  readonly #rootIdentity: FileSystemRuntimeRootIdentityV0;
  #verified?: VerifiedJournalSnapshot;
  constructor(
    rootDir: string,
    private readonly hooks?: FileSystemWriterContextFaultHooksV0,
    rootIdentity?: FileSystemRuntimeRootIdentityV0,
  ) {
    this.#rootIdentity = requireFileSystemRuntimeRootIdentityV0(
      rootIdentity ?? captureFileSystemRuntimeRootIdentityV0(rootDir),
    );
    const directory = this.#rootIdentity.directory;
    this.#lockPath = join(directory, "writer-context.authority.lock");
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    let guard: LockGuard | undefined;
    try {
      guard = acquireLock(this.#lockPath, this.hooks, this.#rootIdentity, scope);
      this.#provision(scope, guard);
    } finally {
      try { guard?.release(); }
      finally { scope.close(); }
    }
  }
  #provision(scope: StableRootIoV0, guard: LockGuard): void {
    let createdJournal = false;
    let journalSize = 0;
    let journal: StableRootMutableFileV0 | undefined;
    try {
      journal = scope.openMutableFile(this.#journalPath, "CREATE");
      if (journal === undefined) journal = scope.openMutableFile(this.#journalPath, "OPEN");
      if (journal === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal disappeared during stable open");
      createdJournal = journal.created;
      journal.assertCurrent();
      if (createdJournal) this.hooks?.afterJournalProvision?.();
      guard.assertOwned();
      journal.assertCurrent();
      journal.fsync();
      guard.assertOwned();
      journal.assertCurrent();
      journalSize = journal.size();
    } finally { journal?.close(); }
    let createdCheckpoint = false;
    let checkpoint: StableRootMutableFileV0 | undefined;
    try {
      checkpoint = scope.openMutableFile(this.#checkpointPath, "CREATE");
      if (checkpoint === undefined) checkpoint = scope.openMutableFile(this.#checkpointPath, "OPEN");
      if (checkpoint === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint disappeared during stable open");
      createdCheckpoint = checkpoint.created;
      if (createdCheckpoint && journalSize !== 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint disappeared after journal authority was committed");
      checkpoint.assertCurrent();
      const checkpointSize = checkpoint.size();
      let blankCheckpoint = false;
      if (journalSize === 0 && checkpointSize === CHECKPOINT_BYTES) {
        blankCheckpoint = this.#readCheckpointSlots(checkpoint!).every((slot) => slot === undefined);
      }
      if (journalSize === 0 && (createdCheckpoint || checkpointSize !== CHECKPOINT_BYTES || blankCheckpoint)) {
        guard.assertOwned();
        checkpoint.truncate(CHECKPOINT_BYTES);
        this.hooks?.afterCheckpointTruncate?.();
        checkpoint.assertCurrent();
        const genesis = this.#encodeCheckpoint({ sequence: 0, committedOffset: 0, frameHash: ZERO_HASH, prevFrameHash: ZERO_HASH });
        this.#writeStableAll(checkpoint, genesis, 0);
        this.hooks?.afterFirstGenesisSlotWrite?.();
        guard.assertOwned();
        checkpoint.assertCurrent();
        this.#writeStableAll(checkpoint, genesis, CHECKPOINT_SLOT_BYTES);
        checkpoint.fsync();
        guard.assertOwned();
      } else if (checkpointSize !== CHECKPOINT_BYTES) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint fixed size is invalid");
      }
      checkpoint.fsync();
      guard.assertOwned();
      checkpoint.assertCurrent();
    } finally { checkpoint?.close(); }
  }
  #writeStableAll(file: StableRootMutableFileV0, bytes: Buffer, position: number): void {
    const maxChunkBytes = this.hooks?.maxWriteChunkBytes ?? bytes.length;
    let offset = 0;
    while (offset < bytes.length) {
      const chunkLength = Math.min(maxChunkBytes, bytes.length - offset);
      file.writeAll(position + offset, bytes.subarray(offset, offset + chunkLength));
      offset += chunkLength;
    }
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
  #readCheckpointSlots(handle: StableRootMutableFileV0): readonly [Checkpoint | undefined, Checkpoint | undefined] {
    if (handle.size() !== CHECKPOINT_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint was truncated or extended");
    const bytes = handle.readExact(0, CHECKPOINT_BYTES);
    return [this.#decodeCheckpoint(bytes.subarray(0, CHECKPOINT_SLOT_BYTES)), this.#decodeCheckpoint(bytes.subarray(CHECKPOINT_SLOT_BYTES))];
  }
  #checkpointEqual(left: Checkpoint, right: Checkpoint): boolean {
    return canonicalJsonStringify(left as unknown as JsonValue) === canonicalJsonStringify(right as unknown as JsonValue);
  }
  #writeCheckpointSlots(handle: StableRootMutableFileV0, base: CheckpointBase, guard: LockGuard, invokeHooks: boolean): void {
    const normalized: CheckpointBase = { sequence: base.sequence, committedOffset: base.committedOffset, frameHash: base.frameHash, prevFrameHash: base.prevFrameHash };
    const encoded = this.#encodeCheckpoint(normalized);
    guard.assertOwned();
    handle.assertCurrent();
    this.#writeStableAll(handle, encoded, 0);
    handle.fsync();
    if (invokeHooks) this.hooks?.afterFirstCheckpointSlotFsync?.();
    guard.assertOwned();
    handle.assertCurrent();
    this.#writeStableAll(handle, encoded, CHECKPOINT_SLOT_BYTES);
    handle.fsync();
    if (invokeHooks) this.hooks?.afterCheckpointFsync?.();
    guard.assertOwned();
    handle.assertCurrent();
  }
  #readCheckpoint(journal: StableRootMutableFileV0, handle: StableRootMutableFileV0, guard: LockGuard): Checkpoint {
    const slots = this.#readCheckpointSlots(handle);
    const valid = slots.filter((value): value is Checkpoint => value !== undefined);
    if (valid.length === 0) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "no valid checkpoint slot");
    if (valid.length === 2 && this.#checkpointEqual(valid[0]!, valid[1]!)) return valid[0]!;
    const candidate = [...valid].sort((a, b) => b.sequence - a.sequence)[0]!;
    const journalSize = journal.size();
    if (candidate.committedOffset !== journalSize) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint slot loss is ambiguous with an uncommitted journal suffix");
    this.#parseCommitted(journal, candidate);
    this.#writeCheckpointSlots(handle, candidate, guard, false);
    return candidate;
  }
  #parseCommitted(journal: StableRootMutableFileV0, checkpoint: Checkpoint): { records: AuthorityRecord[]; hashes: string[]; hashState: Hash; prefixDigest: string } {
    const size = journal.size();
    if (size > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal byte limit exceeded");
    if (checkpoint.committedOffset > size) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint points beyond journal suffix");
    const bytes = journal.readExact(0, checkpoint.committedOffset);
    this.hooks?.onJournalBytesRead?.(bytes.length);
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
      this.hooks?.onJournalFrameParsed?.(envelope.sequence);
      hashes.push(digest);
      previous = digest;
      cursor = end + 1;
      if (records.length > MAX_JOURNAL_FRAMES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame count limit exceeded");
    }
    const checkpointPrevious = hashes.length < 2 ? ZERO_HASH : hashes.at(-2)!;
    if (cursor !== checkpoint.committedOffset || records.length !== checkpoint.sequence || previous !== checkpoint.frameHash || checkpointPrevious !== checkpoint.prevFrameHash) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint does not commit the exact journal chain");
    const hashState = createHash("sha256").update(bytes);
    return { records, hashes, hashState, prefixDigest: hashState.copy().digest("hex") };
  }
  #statIdentity(journal: StableRootMutableFileV0): JournalStatIdentity {
    const stat = journal.snapshot();
    return {
      dev: stat.identity.volumeSerial,
      ino: stat.identity.fileIdHex,
      size: String(stat.size),
      mtimeNs: stat.mtimeToken,
      ctimeNs: stat.ctimeToken,
    };
  }
  #sameStat(left: JournalStatIdentity, right: JournalStatIdentity): boolean {
    return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
  }
  #readRange(journal: StableRootMutableFileV0, start: number, end: number): Buffer {
    if (start < 0 || end < start || end > MAX_JOURNAL_BYTES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal read range exceeds aggregate byte budget");
    const bytes = journal.readExact(start, end - start);
    this.hooks?.onJournalBytesRead?.(bytes.length);
    return bytes;
  }
  #parseSuffix(bytes: Buffer, startOffset: number, initialSequence: number, initialPrevious: string, checkpoint: Checkpoint): { records: AuthorityRecord[]; hashes: string[] } {
    const records: AuthorityRecord[] = [];
    const hashes: string[] = [];
    let cursor = 0;
    let previous = initialPrevious;
    while (cursor < bytes.length) {
      if (bytes.length - cursor < 74) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal suffix header was truncated");
      const lengthHex = bytes.toString("ascii", cursor, cursor + 8);
      const digest = bytes.toString("ascii", cursor + 9, cursor + 73);
      if (!/^[a-f0-9]{8}$/.test(lengthHex) || bytes[cursor + 8] !== 0x20 || !/^[a-f0-9]{64}$/.test(digest) || bytes[cursor + 73] !== 0x20) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal suffix header is corrupt");
      const length = Number.parseInt(lengthHex, 16);
      const end = cursor + 74 + length;
      if (length > MAX_PERSISTED_JSON_BYTES || end >= bytes.length || bytes[end] !== 0x0a) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal suffix frame is truncated");
      const payload = bytes.subarray(cursor + 74, end);
      if (sha256Hex(payload) !== digest) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed journal suffix payload hash is corrupt");
      let envelope: FrameEnvelope;
      try {
        const text = payload.toString("utf8");
        const parsed = JSON.parse(text) as unknown;
        if (canonicalJsonStringify(parsed as JsonValue) !== text || parsed === null || typeof parsed !== "object") throw new Error("noncanonical envelope");
        exactKeys(parsed, ["sequence", "prevFrameHash", "record"], "journal suffix envelope");
        envelope = parsed as FrameEnvelope;
      } catch (cause) { throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal suffix envelope cannot be verified", { cause }); }
      if (envelope.sequence !== initialSequence + records.length + 1 || envelope.prevFrameHash !== previous) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal suffix hash chain is non-contiguous");
      records.push(validateAuthorityRecord(envelope.record));
      this.hooks?.onJournalFrameParsed?.(envelope.sequence);
      hashes.push(digest);
      previous = digest;
      cursor = end + 1;
      if (initialSequence + records.length > MAX_JOURNAL_FRAMES) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "journal frame count limit exceeded");
    }
    const allHashes = [...(this.#verified?.hashes ?? []), ...hashes];
    const checkpointPrevious = allHashes.length < 2 ? ZERO_HASH : allHashes.at(-2)!;
    if (startOffset + cursor !== checkpoint.committedOffset || initialSequence + records.length !== checkpoint.sequence || previous !== checkpoint.frameHash || checkpointPrevious !== checkpoint.prevFrameHash) {
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "checkpoint does not commit the exact appended journal suffix");
    }
    return { records, hashes };
  }
  #loadVerified(journal: StableRootMutableFileV0, checkpointHandle: StableRootMutableFileV0, guard: LockGuard): VerifiedJournalSnapshot {
    journal.assertCurrent();
    checkpointHandle.assertCurrent();
    const checkpoint = this.#readCheckpoint(journal, checkpointHandle, guard);
    const stat = this.#statIdentity(journal);
    const size = Number(stat.size);
    if (size < checkpoint.committedOffset) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal is shorter than authenticated committed offset");
    const cached = this.#verified;
    if (cached !== undefined && this.#checkpointEqual(cached.checkpoint, checkpoint)) {
      if (this.#sameStat(cached.stat, stat)) return cached;
      const bytes = this.#readRange(journal, 0, checkpoint.committedOffset);
      if (sha256Hex(bytes) !== cached.prefixDigest) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal bytes changed beneath an unchanged authenticated checkpoint");
      const refreshed = { ...cached, stat };
      this.#verified = refreshed;
      return refreshed;
    }
    if (cached !== undefined && checkpoint.sequence < cached.checkpoint.sequence) {
      throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal checkpoint rolled back behind verified authority");
    }
    if (cached !== undefined && checkpoint.sequence > cached.checkpoint.sequence && checkpoint.committedOffset >= cached.checkpoint.committedOffset) {
      const suffix = this.#readRange(journal, cached.checkpoint.committedOffset, checkpoint.committedOffset);
      const parsed = this.#parseSuffix(suffix, cached.checkpoint.committedOffset, cached.checkpoint.sequence, cached.checkpoint.frameHash, checkpoint);
      const hashState = cached.hashState.copy().update(suffix);
      const next: VerifiedJournalSnapshot = {
        checkpoint,
        records: [...cached.records, ...parsed.records],
        hashes: [...cached.hashes, ...parsed.hashes],
        stat,
        prefixDigest: hashState.copy().digest("hex"),
        hashState,
      };
      this.#verified = next;
      return next;
    }
    const parsed = this.#parseCommitted(journal, checkpoint);
    const next: VerifiedJournalSnapshot = { checkpoint, records: parsed.records, hashes: parsed.hashes, stat, prefixDigest: parsed.prefixDigest, hashState: parsed.hashState };
    this.#verified = next;
    return next;
  }
  #withLockedHandles<T>(action: (journal: StableRootMutableFileV0, checkpoint: StableRootMutableFileV0, guard: LockGuard) => T): T {
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    let guard: LockGuard | undefined;
    let journal: StableRootMutableFileV0 | undefined;
    let checkpoint: StableRootMutableFileV0 | undefined;
    let result: T | undefined;
    let failure: unknown;
    try {
      guard = acquireLock(this.#lockPath, this.hooks, this.#rootIdentity, scope);
      journal = scope.openMutableFile(this.#journalPath, "OPEN");
      checkpoint = scope.openMutableFile(this.#checkpointPath, "OPEN");
      if (journal === undefined || checkpoint === undefined) {
        throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal fixed-file set is incomplete");
      }
      guard.assertOwned();
      result = action(journal, checkpoint, guard);
      guard.assertOwned();
      journal.assertCurrent();
      checkpoint.assertCurrent();
    } catch (cause) { failure = cause; }
    for (const cleanup of [
      () => { checkpoint?.close(); },
      () => { journal?.close(); },
      () => { guard?.release(); },
      () => { scope.close(); },
    ]) {
      try { cleanup(); } catch (cause) { failure ??= cause; }
    }
    if (failure !== undefined) throw failure;
    return result!;
  }
  records(): readonly AuthorityRecord[] {
    return this.snapshot().records;
  }
  snapshot(): { readonly records: readonly AuthorityRecord[]; readonly frameHash: string } {
    return this.#withLockedHandles((journal, checkpointHandle, guard) => {
      const verified = this.#loadVerified(journal, checkpointHandle, guard);
      return { records: verified.records, frameHash: verified.checkpoint.frameHash };
    });
  }
  appendUnique(record: AuthorityRecord, identity: (candidate: AuthorityRecord) => boolean, precondition?: (records: readonly AuthorityRecord[]) => void): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    return this.#withLockedHandles((journal, checkpointHandle, guard) => {
      const parsed = this.#loadVerified(journal, checkpointHandle, guard);
      const checkpoint = parsed.checkpoint;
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
      const actualSize = journal.size();
      if (actualSize !== checkpoint.committedOffset) {
        this.hooks?.beforeJournalMutation?.();
        guard.assertOwned();
        journal.assertCurrent();
        journal.truncate(checkpoint.committedOffset);
        journal.fsync();
      }
      this.hooks?.beforeJournalMutation?.();
      guard.assertOwned();
      journal.assertCurrent();
      this.#writeStableAll(journal, frame, checkpoint.committedOffset);
      this.hooks?.afterFrameWriteBeforeFsync?.();
      guard.assertOwned();
      journal.fsync();
      journal.assertCurrent();
      const nextBase: CheckpointBase = { sequence: envelope.sequence, committedOffset: checkpoint.committedOffset + frame.length, frameHash: digest, prevFrameHash: checkpoint.frameHash };
      this.#writeCheckpointSlots(checkpointHandle, nextBase, guard, true);
      const verifiedCheckpoint = this.#readCheckpoint(journal, checkpointHandle, guard);
      if (verifiedCheckpoint.sequence !== envelope.sequence || verifiedCheckpoint.committedOffset !== nextBase.committedOffset || verifiedCheckpoint.frameHash !== digest) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "journal append checkpoint verification failed");
      const hashState = parsed.hashState.copy().update(frame);
      this.#verified = {
        checkpoint: verifiedCheckpoint,
        records: [...parsed.records, record],
        hashes: [...parsed.hashes, digest],
        stat: this.#statIdentity(journal),
        prefixDigest: hashState.copy().digest("hex"),
        hashState,
      };
      return "APPLIED";
    });
  }
}

export interface FileSystemContentCasOptionsV0 { readonly maxDirectoryEntries?: number; readonly faultHooks?: FileSystemWriterContextFaultHooksV0 }
export class FileSystemContentCasBackendV0 implements ContentCasBackendV0 {
  readonly #directory: string;
  readonly #journal: WriterContextAuthorityJournal;
  readonly #rootIdentity: FileSystemRuntimeRootIdentityV0;
  constructor(
    rootDir: string,
    private readonly namespace: string,
    private readonly options?: FileSystemContentCasOptionsV0,
  ) {
    const rootKey = resolve(rootDir);
    if (rootDir.trim().length === 0 || !NAMESPACE.test(namespace)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "invalid content CAS root/namespace");
    if (RESERVED_CONTENT_NAMESPACES.has(namespace)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "content CAS namespace is reserved for private runtime publication authority");
    if (options?.maxDirectoryEntries !== undefined && (!Number.isInteger(options.maxDirectoryEntries) || options.maxDirectoryEntries < 1 || options.maxDirectoryEntries > MAX_JOURNAL_FRAMES)) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "invalid content CAS scan cap");
    this.#rootIdentity = captureFileSystemRuntimeRootIdentityV0(rootKey);
    this.#directory = namespace;
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    try { scope.pinDirectory(this.#directory, true); }
    finally { scope.close(); }
    this.#journal = new WriterContextAuthorityJournal(rootDir, options?.faultHooks, this.#rootIdentity);
  }
  #records(): ContentRecord[] {
    this.#rootIdentity.assertCurrent();
    const records = this.#journal.records().filter((record): record is ContentRecord => record.kind === "content-cas-v0" && record.namespace === this.namespace);
    this.#rootIdentity.assertCurrent();
    return records;
  }
  #path(key: Sha256): string { return `${this.#directory}/${hashHex(key)}.json`; }
  read(key: Sha256): unknown {
    const records = this.#records().filter((record) => record.key === key);
    if (records.length === 0) return { state: "ABSENT" };
    if (records.length !== 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "content journal contains duplicate hash identity");
    const value = records[0]!.value;
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    try { verifyOrRepairStableCacheV0(scope, this.#path(key), value); }
    finally { scope.close(); }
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
    this.#rootIdentity.assertCurrent();
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", "content CAS page limit must be 1..1000");
    const cap = this.options?.maxDirectoryEntries ?? MAX_JOURNAL_FRAMES;
    const keys = this.#records().map((record) => record.key);
    if (keys.length > cap) throw new FileSystemWriterContextStoreError("CONTEXT_WORK_LIMIT", `content CAS enumeration exceeds ${cap}`);
    const page = keys.sort().filter((key) => cursor === undefined || key > cursor).slice(0, limit);
    this.#rootIdentity.assertCurrent();
    return page;
  }
}

export class FileSystemAgentBundleStoreBackendV0 implements AgentBundleStoreBackendV0 {
  readonly #backend: FileSystemContentCasBackendV0;
  constructor(rootDir: string) { this.#backend = new FileSystemContentCasBackendV0(rootDir, "bundles"); }
  read(bundleHash: Sha256): unknown { const result = this.#backend.read(bundleHash) as { state: string; value?: unknown }; return result.state === "PRESENT" ? { state: "PRESENT", blob: result.value } : { state: "ABSENT" }; }
  compareAndSetAbsent(blob: AgentBundleBlob): unknown { return this.#backend.compareAndSetAbsent(blob.bundleHash, blob); }
}

export class FileSystemExecutionManifestStoreBackendV0 implements ExecutionManifestStoreBackendV0 {
  readonly #directory: string;
  readonly #journal: WriterContextAuthorityJournal;
  readonly #rootIdentity: FileSystemRuntimeRootIdentityV0;
  constructor(rootDir: string, private readonly hooks?: { readonly beforeReplace?: () => void; readonly afterReplace?: () => void; readonly faultHooks?: FileSystemWriterContextFaultHooksV0 }) {
    this.#rootIdentity = captureFileSystemRuntimeRootIdentityV0(rootDir);
    this.#directory = "execution-manifests";
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    try { scope.pinDirectory(this.#directory, true); }
    finally { scope.close(); }
    this.#journal = new WriterContextAuthorityJournal(rootDir, hooks?.faultHooks, this.#rootIdentity);
  }
  #path(id: Sha256): string { return `${this.#directory}/${hashHex(id)}.state.json`; }
  #authority(id: Sha256): JsonValue | undefined {
    this.#rootIdentity.assertCurrent();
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
    this.#rootIdentity.assertCurrent();
    return latest;
  }
  read(executionContextId: Sha256): unknown {
    hashHex(executionContextId);
    const authority = this.#authority(executionContextId);
    if (authority === undefined) return { state: "ABSENT", executionContextId };
    const scope = openFileSystemRuntimeRootScopeV0(this.#rootIdentity);
    try { verifyOrRepairStableCacheV0(scope, this.#path(executionContextId), authority); }
    finally { scope.close(); }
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

/** Capability-specific M1 artifact transaction store; the generic journal remains private. */
class FileSystemArtifactCommitStoreV0 implements ArtifactCommitStoreV0 {
  readonly #journal: WriterContextAuthorityJournal;
  #replayCache?: { readonly frameHash: string; readonly index: ArtifactReplayIndex };
  constructor(
    rootDir: string,
    initialReaderStates: readonly { readonly revision: RevisionRef; readonly value: ReaderDisclosureStateTransitionV0["nextState"] }[] = [],
    hooks?: FileSystemWriterContextFaultHooksV0,
  ) {
    this.#journal = new WriterContextAuthorityJournal(rootDir, hooks);
    for (const entry of initialReaderStates) {
      const record = validateAuthorityRecord({
        kind: "reader-state-base-v0",
        key: entry.value.factId,
        value: { revision: entry.revision, state: entry.value },
      }) as ReaderStateBaseJournalRecord;
      const status = this.#journal.appendUnique(record, (candidate) => candidate.kind === "reader-state-base-v0" && candidate.key === record.key);
      if (status === "CONFLICT") throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "reader-state base conflicts with durable authority");
    }
  }
  #formalJournalHead(records: readonly AuthorityRecord[]): FormalJournalMonotonicHeadV1 | undefined {
    let current: FormalJournalMonotonicHeadV1 | undefined;
    for (const record of records) {
      if (record.kind !== "formal-journal-head-v1") continue;
      const head = verifyFormalJournalMonotonicHeadV1(record.value);
      if (
        record.key !== head.headHash ||
        (current === undefined && head.previousHeadHash !== null) ||
        (current !== undefined && (
          head.sequence <= current.sequence ||
          head.previousHeadHash !== current.headHash
        ))
      ) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "formal journal monotonic head chain is discontinuous");
      current = head;
    }
    return current;
  }
  compareAndSetFormalJournalHead(candidate: FormalJournalMonotonicHeadV1): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const head = verifyFormalJournalMonotonicHeadV1(candidate);
    const record: FormalJournalHeadRecord = { kind: "formal-journal-head-v1", key: head.headHash, value: head };
    return this.#journal.appendUnique(record, (prior) => prior.kind === "formal-journal-head-v1" && prior.key === head.headHash, (records) => {
      const current = this.#formalJournalHead(records);
      if (current !== undefined && canonicalJsonStringify(current as unknown as JsonValue) === canonicalJsonStringify(head as unknown as JsonValue)) return;
      if (
        (current === undefined && head.previousHeadHash !== null) ||
        (current !== undefined && (
          head.sequence <= current.sequence ||
          head.previousHeadHash !== current.headHash
        ))
      ) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "formal journal monotonic head conflicts with retained head");
      const ready = [...records].reverse().find((prior): prior is ManifestRecord =>
        prior.kind === "manifest-transition-v0" &&
        prior.key === head.readyExecutionContextId &&
        (prior.value as { state?: unknown }).state === "READY");
      if (
        ready === undefined ||
        `sha256:${sha256Hex(canonicalJsonStringify(ready.value))}` !== head.readyManifestHash
      ) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "formal journal head lacks its exact prior READY authority");
    });
  }
  readFormalJournalHead(): ReturnType<ArtifactCommitStoreV0["readFormalJournalHead"]> {
    const head = this.#formalJournalHead(this.#journal.records());
    return head === undefined
      ? Object.freeze({ state: "ABSENT" as const })
      : Object.freeze({ state: "PRESENT" as const, head });
  }
  compareAndSetPublicationGrant(candidate: ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const key = `sha256:${sha256Hex(canonicalJsonStringify(candidate as unknown as JsonValue))}` as Sha256;
    const kind = candidate.schemaVersion === "artifact-draft-publication-grant-v2"
      ? "artifact-publication-grant-v2" as const
      : "artifact-publication-grant-v3" as const;
    const record = validateAuthorityRecord({ kind, key, value: candidate } as unknown) as ArtifactPublicationGrantJournalRecord | ArtifactPublicationGrantV3JournalRecord;
    return this.#journal.appendUnique(record, (prior) => prior.kind === kind && prior.key === key, (records) => {
      const ready = [...records].reverse().find((prior): prior is ManifestRecord => prior.kind === "manifest-transition-v0" && prior.key === record.value.executionContextId && (prior.value as { state?: unknown }).state === "READY");
      if (!manifestReadyMatchesGrant(ready, record.value)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "draft publication grant lacks exact prior READY authority");
    });
  }
  compareAndSetAuthorityBlob(key: Sha256, value: JsonValue): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    if (`sha256:${sha256Hex(canonicalJsonStringify(value))}` !== key) return "CONFLICT";
    const record: ContentRecord = { kind: "content-cas-v0", namespace: "artifact-authorities", key, value };
    return this.#journal.appendUnique(record, (candidate) => candidate.kind === "content-cas-v0" && candidate.namespace === "artifact-authorities" && candidate.key === key);
  }
  readAuthorityBlob(key: Sha256): ReturnType<ArtifactCommitStoreV0["readAuthorityBlob"]> {
    const values = this.#journal.records().filter((record): record is ContentRecord => record.kind === "content-cas-v0" && record.namespace === "artifact-authorities" && record.key === key);
    if (values.length > 1) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "duplicate artifact authority blob");
    return values.length === 0 ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", value: values[0]!.value });
  }
  #replayArtifactAuthority(records: readonly AuthorityRecord[]): ArtifactReplayIndex {
    const states = new Map<string, { revision: RevisionRef; value: ReaderDisclosureStateTransitionV0["nextState"] }>();
    const authorityBlobs = new Map<Sha256, JsonValue>();
    const publicationGrants = new Map<Sha256, ArtifactDraftPublicationGrantV2 | ArtifactDraftPublicationGrantV3>();
    const readyManifests = new Map<Sha256, ManifestRecord>();
    const artifacts = new Map<string, { state: "PENDING"; pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 } | { state: "COMMITTED"; commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 }>();
    const chapterHeads = new Map<number, ArtifactChapterHeadV0>();
    const chapterArtifacts = new Map<number, { state: "PENDING"; pending: ArtifactPendingRecordV2 | ArtifactPendingRecordV3 } | { state: "COMMITTED"; commit: ArtifactCommitEnvelopeV2 | ArtifactCommitEnvelopeV3 }>();
    const legacyArtifactIds = new Set<string>();
    const legacyChapters = new Set<number>();
    const legacyFacts = new Set<string>();
    for (const record of records) {
      if (record.kind === "manifest-transition-v0" && (record.value as { state?: unknown }).state === "READY") {
        if (readyManifests.has(record.key)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "duplicate READY execution authority");
        readyManifests.set(record.key, record);
      } else if (record.kind === "artifact-publication-grant-v2" || record.kind === "artifact-publication-grant-v3") {
        if (publicationGrants.has(record.key) || !manifestReadyMatchesGrant(readyManifests.get(record.value.executionContextId), record.value)) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "draft publication grant lacks its exact prior READY execution authority");
        }
        publicationGrants.set(record.key, record.value);
      } else if (record.kind === "content-cas-v0" && record.namespace === "artifact-authorities") {
        if (authorityBlobs.has(record.key)) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "duplicate artifact authority blob");
        }
        authorityBlobs.set(record.key, record.value);
      } else if (record.kind === "reader-state-base-v0") {
        if (states.has(record.key)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "duplicate reader-state base authority");
        states.set(record.key, { revision: record.value.revision, value: record.value.state });
      } else if (record.kind === "artifact-pending-v0" || record.kind === "artifact-pending-v1") {
        legacyArtifactIds.add(record.key);
        legacyChapters.add(record.value.chapterNumber);
      } else if (record.kind === "artifact-commit-v0" || record.kind === "artifact-commit-v1") {
        legacyArtifactIds.add(record.key);
        legacyChapters.add(record.value.payload.chapterNumber);
        for (const transition of record.value.payload.readerStateTransitions) legacyFacts.add(transition.factId);
      } else if (record.kind === "artifact-pending-v2" || record.kind === "artifact-pending-v3") {
        const grant = publicationGrants.get(record.value.publicationGrantHash);
        const matchingVersion = record.kind === "artifact-pending-v2"
          ? grant?.schemaVersion === "artifact-draft-publication-grant-v2"
          : grant?.schemaVersion === "artifact-draft-publication-grant-v3";
        if (artifacts.has(record.key) || grant === undefined || !matchingVersion || grant.draftContentHash !== record.value.draftContentHash || canonicalJsonStringify(grant.boundDraftIdentity as unknown as JsonValue) !== canonicalJsonStringify(record.value.boundDraftIdentity as unknown as JsonValue)) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "PENDING artifact lacks prior exact draft publication grant");
        }
        const state = { state: "PENDING" as const, pending: record.value };
        artifacts.set(record.key, state);
        chapterArtifacts.set(record.value.chapterNumber, state);
      } else if (record.kind === "artifact-commit-v2" || record.kind === "artifact-commit-v3") {
        const validation = authorityBlobs.get(record.value.payload.validationAuthorityHash);
        const disclosure = authorityBlobs.get(record.value.payload.disclosureAuthorityHash);
        const publication = publicationGrants.get(record.value.payload.publicationGrantHash);
        if (validation === undefined || disclosure === undefined || publication === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed reader-state genesis lacks prior exact retained authority");
        if (record.kind === "artifact-commit-v2") {
          if (publication.schemaVersion !== "artifact-draft-publication-grant-v2") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "V2 commit has a V3 publication grant");
          verifyArtifactCommitAuthorityBlobsV0(record.value, validation, disclosure, publication);
        } else {
          if (publication.schemaVersion !== "artifact-draft-publication-grant-v3") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "V3 commit has a V2 publication grant");
          verifyArtifactCommitAuthorityBlobsV3(record.value, validation, disclosure, publication);
        }
        const pending = artifacts.get(record.key);
        const expectedPending = {
          schemaVersion: record.kind === "artifact-commit-v2" ? "artifact-pending-v2" as const : "artifact-pending-v3" as const,
          artifactId: record.value.payload.artifactId,
          chapterSpecArtifactId: record.value.payload.chapterSpecArtifactId,
          chapterSpecRevision: record.value.payload.chapterSpecRevision,
          manuscriptSnapshotRevision: record.value.payload.manuscriptSnapshotRevision,
          publicationGrantHash: record.value.payload.publicationGrantHash,
          chapterNumber: record.value.payload.chapterNumber,
          sourceDependency: record.value.payload.sourceDependency,
          lifecycle: "PENDING",
          draftContentHash: record.value.payload.draftContentHash,
          boundDraftIdentity: record.value.payload.boundDraftIdentity,
          ...(record.kind === "artifact-commit-v3" ? {
            producerAgent: record.value.payload.producerAgent,
            parentDraftHash: record.value.payload.parentDraftHash,
            producerContextHash: record.value.payload.producerContextHash,
            formalChainAuthorityHash: record.value.payload.formalChainAuthorityHash,
          } : {}),
          intendedArtifactCommitHash: record.value.artifactCommitHash,
          expectedChapterHead: record.value.payload.expectedChapterHead,
        };
        if (pending?.state !== "PENDING" || canonicalJsonStringify(pending.pending as unknown as JsonValue) !== canonicalJsonStringify(expectedPending as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "COMMITTED artifact lacks its exact prior PENDING authority");
        const previousHead = chapterHeads.get(record.head.chapterNumber);
        if (record.head.revision !== (previousHead?.revision ?? 0) + 1 || record.head.predecessorHeadHash !== (previousHead?.headHash ?? null)) {
          throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "artifact chapter-head chain is non-contiguous");
        }
        for (const transition of record.value.payload.readerStateTransitions) {
          const current = states.get(transition.factId);
          if (current === undefined ? !isScalarReaderGenesisTransitionV0(
            transition,
            record.value,
            validation as unknown as ValidationAttestationAuthorityV0,
            disclosure as unknown as DisclosureDeltaAttestationAuthorityV0,
          ) :
            canonicalJsonStringify(current.revision as unknown as JsonValue) !== canonicalJsonStringify(transition.baseRevision as unknown as JsonValue) || canonicalJsonStringify(current.value as unknown as JsonValue) !== canonicalJsonStringify(transition.baseState as unknown as JsonValue)) {
            throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "committed reader-state chain is non-contiguous");
          }
          states.set(transition.factId, { revision: transition.nextRevision, value: transition.nextState });
        }
        const state = { state: "COMMITTED" as const, commit: record.value };
        artifacts.set(record.key, state);
        chapterHeads.set(record.head.chapterNumber, record.head);
        chapterArtifacts.set(record.head.chapterNumber, state);
      }
    }
    return { states, authorityBlobs, publicationGrants, artifacts, chapterHeads, chapterArtifacts, legacyArtifactIds, legacyChapters, legacyFacts };
  }
  #currentReplay(): ArtifactReplayIndex {
    const snapshot = this.#journal.snapshot();
    if (this.#replayCache?.frameHash === snapshot.frameHash) return this.#replayCache.index;
    const index = this.#replayArtifactAuthority(snapshot.records);
    this.#replayCache = { frameHash: snapshot.frameHash, index };
    return index;
  }
  compareAndSetPending(value: ArtifactPendingRecordV2 | ArtifactPendingRecordV3): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    const parsed = value.schemaVersion === "artifact-pending-v2" ? buildArtifactPendingRecordV0(value) : buildArtifactPendingRecordV3(value);
    const kind = parsed.schemaVersion === "artifact-pending-v2" ? "artifact-pending-v2" as const : "artifact-pending-v3" as const;
    const record = validateAuthorityRecord({ kind, key: parsed.artifactId, value: parsed }) as ArtifactPendingJournalRecord | ArtifactPendingV3JournalRecord;
    return this.#journal.appendUnique(
      record,
      (candidate) => candidate.kind === kind && candidate.key === record.key,
      (records) => {
        if (records.some((candidate) => (candidate.kind === "artifact-commit-v3" || candidate.kind === "artifact-commit-v2" || candidate.kind === "artifact-commit-v1" || candidate.kind === "artifact-commit-v0") && candidate.key === record.key)) {
          throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact is already committed");
        }
      },
    );
  }
  atomicCommit(request: ArtifactCommitAtomicRequestV0): "APPLIED" | "IDEMPOTENT" | "CONFLICT" {
    if (
      (request.pending.schemaVersion === "artifact-pending-v2" && request.envelope.payload.schemaVersion !== "artifact-commit-v2") ||
      (request.pending.schemaVersion === "artifact-pending-v3" && request.envelope.payload.schemaVersion !== "artifact-commit-v3")
    ) return "CONFLICT";
    const envelope = request.envelope.payload.schemaVersion === "artifact-commit-v2"
      ? verifyArtifactCommitEnvelopeV0(request.envelope)
      : verifyArtifactCommitEnvelopeV3(request.envelope);
    if (
      request.pending.intendedArtifactCommitHash !== envelope.artifactCommitHash ||
      canonicalJsonStringify(request.pending.expectedChapterHead as unknown as JsonValue) !== canonicalJsonStringify(envelope.payload.expectedChapterHead as unknown as JsonValue) ||
      request.expectedChapterHeadHash !== (envelope.payload.expectedChapterHead?.headHash ?? null)
    ) return "CONFLICT";
    if (canonicalJsonStringify(request.transitions as unknown as JsonValue) !== canonicalJsonStringify(envelope.payload.readerStateTransitions as unknown as JsonValue)) return "CONFLICT";
    const commitKind = envelope.payload.schemaVersion === "artifact-commit-v2" ? "artifact-commit-v2" as const : "artifact-commit-v3" as const;
    const pendingKind = request.pending.schemaVersion === "artifact-pending-v2" ? "artifact-pending-v2" as const : "artifact-pending-v3" as const;
    const record = validateAuthorityRecord({ kind: commitKind, key: request.pending.artifactId, value: envelope, head: request.chapterHead }) as ArtifactCommitJournalRecord | ArtifactCommitV3JournalRecord;
    try {
      return this.#journal.appendUnique(record, (candidate) => candidate.kind === commitKind && candidate.key === record.key, (records) => {
        const pending = records.filter((candidate): candidate is ArtifactPendingJournalRecord | ArtifactPendingV3JournalRecord => candidate.kind === pendingKind && candidate.key === request.pending.artifactId);
        if (pending.length !== 1 || canonicalJsonStringify(pending[0]!.value as unknown as JsonValue) !== canonicalJsonStringify(request.pending as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact commit lacks exact PENDING predecessor");
        const replay = this.#replayArtifactAuthority(records);
        const states = replay.states;
        const priorHeads = records.filter((candidate): candidate is ArtifactCommitJournalRecord | ArtifactCommitV3JournalRecord =>
          (candidate.kind === "artifact-commit-v2" || candidate.kind === "artifact-commit-v3") && candidate.head.chapterNumber === envelope.payload.chapterNumber);
        let previous: ArtifactChapterHeadV0 | undefined;
        for (const prior of priorHeads) {
          if (prior.head.revision !== (previous?.revision ?? 0) + 1 || prior.head.predecessorHeadHash !== (previous?.headHash ?? null)) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "artifact chapter-head chain is non-contiguous");
          previous = prior.head;
        }
        if (
          request.expectedChapterHeadHash !== (previous?.headHash ?? null) || record.head.predecessorHeadHash !== (previous?.headHash ?? null) ||
          record.head.revision !== (previous?.revision ?? 0) + 1
        ) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "artifact chapter-head predecessor is stale");
        const validationAuthority = replay.authorityBlobs.get(envelope.payload.validationAuthorityHash);
        const disclosureAuthority = replay.authorityBlobs.get(envelope.payload.disclosureAuthorityHash);
        const publicationGrant = replay.publicationGrants.get(envelope.payload.publicationGrantHash);
        if (validationAuthority === undefined || disclosureAuthority === undefined || publicationGrant === undefined) throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "artifact commit attestation authority is missing or stale");
        if (envelope.payload.schemaVersion === "artifact-commit-v2") {
          if (publicationGrant.schemaVersion !== "artifact-draft-publication-grant-v2") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "V2 commit has a V3 publication grant");
          verifyArtifactCommitAuthorityBlobsV0(envelope, validationAuthority, disclosureAuthority, publicationGrant);
        } else {
          if (publicationGrant.schemaVersion !== "artifact-draft-publication-grant-v3") throw new FileSystemWriterContextStoreError("CONTEXT_HASH_MISMATCH", "V3 commit has a V2 publication grant");
          verifyArtifactCommitAuthorityBlobsV3(envelope, validationAuthority, disclosureAuthority, publicationGrant);
        }
        for (const transition of request.transitions) {
          const current = states.get(transition.factId);
          if (current === undefined ? !isScalarReaderGenesisTransitionV0(
            transition,
            envelope,
            validationAuthority as unknown as ValidationAttestationAuthorityV0,
            disclosureAuthority as unknown as DisclosureDeltaAttestationAuthorityV0,
          ) :
            canonicalJsonStringify(current.revision as unknown as JsonValue) !== canonicalJsonStringify(transition.baseRevision as unknown as JsonValue) || canonicalJsonStringify(current.value as unknown as JsonValue) !== canonicalJsonStringify(transition.baseState as unknown as JsonValue)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "reader-state CAS base is stale");
        }
      });
    } catch (error) {
      if (error instanceof FileSystemWriterContextStoreError && error.code === "CONTRACT_EDGE_MISMATCH") return "CONFLICT";
      throw error;
    }
  }
  readArtifact(artifactId: string): ReturnType<ArtifactCommitStoreV0["readArtifact"]> {
    const replay = this.#currentReplay();
    if (replay.legacyArtifactIds.has(artifactId)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy artifact authority is incompatible with publication-v2 verification");
    return replay.artifacts.get(artifactId) ?? Object.freeze({ state: "ABSENT" as const });
  }
  readReaderState(factId: string): ReturnType<ArtifactCommitStoreV0["readReaderState"]> {
    const replay = this.#currentReplay();
    if (replay.legacyFacts.has(factId)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy reader-state authority is incompatible with publication-v2 verification");
    const state = replay.states.get(factId);
    return state === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", revision: state.revision, value: state.value });
  }
  readChapterArtifact(chapterNumber: number): ReturnType<ArtifactCommitStoreV0["readChapterArtifact"]> {
    if (!Number.isSafeInteger(chapterNumber) || chapterNumber <= 0) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "chapter number must be a positive safe integer");
    const replay = this.#currentReplay();
    if (replay.legacyChapters.has(chapterNumber)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy chapter artifact authority is incompatible with publication-v2 verification");
    return replay.chapterArtifacts.get(chapterNumber) ?? Object.freeze({ state: "ABSENT" as const });
  }
  readChapterHead(chapterNumber: number): ReturnType<ArtifactCommitStoreV0["readChapterHead"]> {
    if (!Number.isSafeInteger(chapterNumber) || chapterNumber <= 0) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "chapter number must be a positive safe integer");
    const replay = this.#currentReplay();
    if (replay.legacyChapters.has(chapterNumber)) throw new FileSystemWriterContextStoreError("CONTRACT_EDGE_MISMATCH", "legacy chapter head authority is incompatible with publication-v2 verification");
    const previous = replay.chapterHeads.get(chapterNumber);
    return previous === undefined ? Object.freeze({ state: "ABSENT" }) : Object.freeze({ state: "PRESENT", head: previous });
  }
}

/** The only package-root construction seam: callers receive no raw append/store methods. */
export function createFileSystemArtifactCommitPersistenceV0(
  rootDir: string,
  initialReaderStates: readonly { readonly revision: RevisionRef; readonly value: ReaderDisclosureStateTransitionV0["nextState"] }[] = [],
  hooks?: FileSystemWriterContextFaultHooksV0,
): RuntimeOwnedArtifactCommitPersistenceV0 {
  let concrete: FileSystemArtifactCommitStoreV0 | undefined;
  const store = (): FileSystemArtifactCommitStoreV0 => {
    concrete ??= new FileSystemArtifactCommitStoreV0(rootDir, initialReaderStates, hooks);
    return concrete;
  };
  const lazy: ArtifactCommitStoreV0 = {
    compareAndSetFormalJournalHead: (head) => store().compareAndSetFormalJournalHead(head),
    readFormalJournalHead: () => store().readFormalJournalHead(),
    compareAndSetPublicationGrant: (grant) => store().compareAndSetPublicationGrant(grant),
    compareAndSetAuthorityBlob: (key, value) => store().compareAndSetAuthorityBlob(key, value),
    readAuthorityBlob: (key) => store().readAuthorityBlob(key),
    compareAndSetPending: (record) => store().compareAndSetPending(record),
    atomicCommit: (request) => store().atomicCommit(request),
    readArtifact: (artifactId) => store().readArtifact(artifactId),
    readReaderState: (factId) => store().readReaderState(factId),
    readChapterArtifact: (chapterNumber) => store().readChapterArtifact(chapterNumber),
    readChapterHead: (chapterNumber) => store().readChapterHead(chapterNumber),
  };
  return createArtifactCommitPersistenceCapabilityV0(lazy);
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
