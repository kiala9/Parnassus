/**
 * Book-level Writer-context launch authority journal.
 *
 * Per-run archive files (meta.json, launch-genesis.json sidecar, telemetry)
 * cannot alone change recovered launch mode. Recovery accepts only genesis or
 * LEGACY migration records attested by this hash-chained, fsynced journal.
 *
 * Invariants:
 * - Issuance requires a live Pipeline WeakSet capability (unforgeable).
 * - Every on-disk run directory with meta.json must have a journal attestation
 *   (genesis or legacy-migration). A restored shorter journal that leaves an
 *   unattested run dir is tamper evidence → ABORTED_RESTART_REQUIRED.
 * - Genesis sidecars cross-link the journal frame hash at issuance so a rolled
 *   back journal cannot satisfy a newer sidecar.
 *
 * Platform note: pure Node on Windows cannot prove the journal's initial
 * directory-entry durability without a native API (same Task 15 waiver).
 */
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import type {
  WriterContextLaunchModeV0,
  WriterContextRunGenesisAuthorityV0,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  type JsonValue,
} from "../context/canonical-json.js";
import {
  assertWriterContextLaunchIssuanceCapabilityV0,
  type WriterContextLaunchIssuanceCapabilityV0,
} from "./writer-context-launch-issuance-capability-v0.js";
import {
  buildWriterContextRunGenesisAuthorityV0,
  verifyWriterContextRunGenesisAuthorityV0,
} from "./writer-context-launch-v0.js";

const ZERO_HASH = "0".repeat(64);
const CHECKPOINT_SLOT_BYTES = 512;
const CHECKPOINT_BYTES = CHECKPOINT_SLOT_BYTES * 2;
const MAX_JOURNAL_BYTES = 8 * 1024 * 1024;
const MAX_FRAMES = 100_000;

type LaunchAuthorityRecordV0 =
  | {
    readonly kind: "run-genesis-v0";
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
    readonly mode: WriterContextLaunchModeV0;
    readonly authorityHash: string;
  }
  | {
    readonly kind: "legacy-migration-v0";
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
    readonly reason: "pre-writer-context-launch-v0";
  };

type FrameEnvelope = {
  readonly sequence: number;
  readonly prevFrameHash: string;
  readonly record: LaunchAuthorityRecordV0;
};

type CheckpointBase = {
  readonly sequence: number;
  readonly committedOffset: number;
  readonly frameHash: string;
  readonly prevFrameHash: string;
};

type Checkpoint = CheckpointBase & { readonly checksum: string };

export type LaunchGenesisSidecarEnvelopeV0 = {
  readonly genesis: WriterContextRunGenesisAuthorityV0;
  readonly journalFrameHash: string;
};

function sha256Hex(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function abort(message: string): never {
  throw Object.assign(new Error(`ABORTED_RESTART_REQUIRED: ${message}`), {
    code: "ABORTED_RESTART_REQUIRED" as const,
  });
}

function encodeCheckpoint(base: CheckpointBase): Buffer {
  const checkpoint: Checkpoint = {
    ...base,
    checksum: sha256Hex(canonicalJsonStringify(base as unknown as JsonValue)),
  };
  const bytes = Buffer.from(canonicalJsonStringify(checkpoint as unknown as JsonValue), "utf8");
  if (bytes.length > CHECKPOINT_SLOT_BYTES) {
    throw Object.assign(new Error("CONTEXT_WORK_LIMIT: launch authority checkpoint overflow"), {
      code: "CONTEXT_WORK_LIMIT" as const,
    });
  }
  return Buffer.concat([bytes, Buffer.alloc(CHECKPOINT_SLOT_BYTES - bytes.length, 0x20)]);
}

function decodeCheckpoint(bytes: Buffer): Checkpoint | undefined {
  const text = bytes.toString("utf8").trim();
  if (text.length === 0) return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    if (value === null || typeof value !== "object") return undefined;
    const cp = value as Checkpoint;
    if (canonicalJsonStringify(cp as unknown as JsonValue) !== text) return undefined;
    const base: CheckpointBase = {
      sequence: cp.sequence,
      committedOffset: cp.committedOffset,
      frameHash: cp.frameHash,
      prevFrameHash: cp.prevFrameHash,
    };
    if (cp.checksum !== sha256Hex(canonicalJsonStringify(base as unknown as JsonValue))) return undefined;
    return cp;
  } catch {
    return undefined;
  }
}

function encodeFrame(envelope: FrameEnvelope): Buffer {
  const payload = Buffer.from(canonicalJsonStringify(envelope as unknown as JsonValue), "utf8");
  const digest = sha256Hex(payload);
  const header = Buffer.from(`${payload.length.toString(16).padStart(8, "0")} ${digest} `, "ascii");
  return Buffer.concat([header, payload, Buffer.from("\n", "ascii")]);
}

function assertJournalCoversRunDirectories(
  bookRoot: string,
  records: readonly LaunchAuthorityRecordV0[],
): void {
  // Authority-empty books have no coverage obligation yet. Once any attestation
  // exists, every on-disk run meta must be journal-attested — a restored shorter
  // journal that leaves an unattested run dir is suffix-rollback tamper evidence.
  if (records.length === 0) return;
  const runsDir = path.join(bookRoot, ".swarm", "runs");
  if (!existsSync(runsDir)) return;
  const attested = new Set(records.map((record) => record.runId));
  for (const entry of readdirSync(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const metaPath = path.join(runsDir, entry.name, "meta.json");
    if (!existsSync(metaPath)) continue;
    if (!attested.has(entry.name)) {
      abort(
        `launch authority journal does not attest run directory ${entry.name} (possible suffix rollback)`,
      );
    }
  }
}

export class WriterContextLaunchAuthorityJournalV0 {
  readonly #root: string;
  readonly #journalPath: string;
  readonly #checkpointPath: string;

  constructor(bookRoot: string) {
    this.#root = path.resolve(bookRoot);
    const dir = path.join(this.#root, ".swarm", "writer-context-launch-authority");
    mkdirSync(dir, { recursive: true });
    this.#journalPath = path.join(dir, "launch.authority.journal");
    this.#checkpointPath = path.join(dir, "launch.authority.checkpoint");
    this.#provision();
  }

  #provision(): void {
    if (!existsSync(this.#journalPath)) {
      const fd = openSync(this.#journalPath, "wx");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    if (!existsSync(this.#checkpointPath)) {
      const genesis = encodeCheckpoint({
        sequence: 0,
        committedOffset: 0,
        frameHash: ZERO_HASH,
        prevFrameHash: ZERO_HASH,
      });
      const bytes = Buffer.concat([genesis, genesis]);
      const fd = openSync(this.#checkpointPath, "wx");
      try {
        writeSync(fd, bytes, 0, bytes.length, 0);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
  }

  #readCheckpointSlots(): readonly (Checkpoint | undefined)[] {
    const bytes = readFileSync(this.#checkpointPath);
    if (bytes.length !== CHECKPOINT_BYTES) abort("launch authority checkpoint size is invalid");
    return [
      decodeCheckpoint(bytes.subarray(0, CHECKPOINT_SLOT_BYTES)),
      decodeCheckpoint(bytes.subarray(CHECKPOINT_SLOT_BYTES)),
    ];
  }

  #loadCommitted(): {
    checkpoint: Checkpoint;
    records: LaunchAuthorityRecordV0[];
    hashes: string[];
  } {
    const slots = this.#readCheckpointSlots().filter((slot): slot is Checkpoint => slot !== undefined);
    if (slots.length === 0) abort("launch authority checkpoint is missing");
    const checkpoint = [...slots].sort((a, b) => b.sequence - a.sequence)[0]!;
    const journal = readFileSync(this.#journalPath);
    if (journal.length > MAX_JOURNAL_BYTES) {
      throw Object.assign(new Error("CONTEXT_WORK_LIMIT: launch authority journal too large"), {
        code: "CONTEXT_WORK_LIMIT" as const,
      });
    }
    if (checkpoint.committedOffset > journal.length) abort("launch authority checkpoint points past journal");
    const bytes = journal.subarray(0, checkpoint.committedOffset);
    const records: LaunchAuthorityRecordV0[] = [];
    const hashes: string[] = [];
    let cursor = 0;
    let previous = ZERO_HASH;
    while (cursor < bytes.length) {
      if (bytes.length - cursor < 74) abort("launch authority journal header truncated");
      const lengthHex = bytes.toString("ascii", cursor, cursor + 8);
      const digest = bytes.toString("ascii", cursor + 9, cursor + 73);
      if (
        !/^[a-f0-9]{8}$/.test(lengthHex)
        || bytes[cursor + 8] !== 0x20
        || !/^[a-f0-9]{64}$/.test(digest)
        || bytes[cursor + 73] !== 0x20
      ) {
        abort("launch authority journal header corrupt");
      }
      const length = Number.parseInt(lengthHex, 16);
      const end = cursor + 74 + length;
      if (end >= bytes.length || bytes[end] !== 0x0a) abort("launch authority journal frame truncated");
      const payload = bytes.subarray(cursor + 74, end);
      if (sha256Hex(payload) !== digest) abort("launch authority journal payload hash corrupt");
      const text = payload.toString("utf8");
      const parsed = JSON.parse(text) as FrameEnvelope;
      if (canonicalJsonStringify(parsed as unknown as JsonValue) !== text) {
        abort("launch authority journal envelope noncanonical");
      }
      if (parsed.sequence !== records.length + 1 || parsed.prevFrameHash !== previous) {
        abort("launch authority journal hash chain broken");
      }
      records.push(parsed.record);
      hashes.push(digest);
      previous = digest;
      cursor = end + 1;
      if (records.length > MAX_FRAMES) {
        throw Object.assign(new Error("CONTEXT_WORK_LIMIT: launch authority frame limit"), {
          code: "CONTEXT_WORK_LIMIT" as const,
        });
      }
    }
    const checkpointPrevious = hashes.length < 2 ? ZERO_HASH : hashes.at(-2)!;
    if (
      cursor !== checkpoint.committedOffset
      || records.length !== checkpoint.sequence
      || previous !== checkpoint.frameHash
      || checkpointPrevious !== checkpoint.prevFrameHash
    ) {
      abort("launch authority checkpoint does not commit journal chain");
    }
    assertJournalCoversRunDirectories(this.#root, records);
    return { checkpoint, records, hashes };
  }

  #append(
    record: LaunchAuthorityRecordV0,
  ): { readonly outcome: "APPLIED" | "IDEMPOTENT"; readonly frameHash: string } {
    const { checkpoint, records, hashes } = this.#loadCommitted();
    const existing = records.find((candidate) => {
      if (candidate.kind !== record.kind || candidate.runId !== record.runId) return false;
      return canonicalJsonStringify(candidate as unknown as JsonValue)
        === canonicalJsonStringify(record as unknown as JsonValue);
    });
    if (existing !== undefined) {
      const index = records.findIndex((candidate) => candidate === existing);
      return { outcome: "IDEMPOTENT", frameHash: hashes[index]! };
    }
    const conflict = records.find((candidate) => candidate.runId === record.runId && candidate.kind === record.kind);
    if (conflict !== undefined) abort("launch authority record conflicts for run");

    const prevFrameHash = checkpoint.frameHash;
    const sequence = checkpoint.sequence + 1;
    const envelope: FrameEnvelope = { sequence, prevFrameHash, record };
    const frame = encodeFrame(envelope);
    const digest = frame.toString("ascii", 9, 73);
    const next: CheckpointBase = {
      sequence,
      committedOffset: checkpoint.committedOffset + frame.length,
      frameHash: digest,
      prevFrameHash,
    };
    const encodedCheckpoint = encodeCheckpoint(next);
    const journalFd = openSync(this.#journalPath, "r+");
    try {
      writeSync(journalFd, frame, 0, frame.length, checkpoint.committedOffset);
      fsyncSync(journalFd);
    } finally {
      closeSync(journalFd);
    }
    const checkpointFd = openSync(this.#checkpointPath, "r+");
    try {
      writeSync(checkpointFd, encodedCheckpoint, 0, encodedCheckpoint.length, 0);
      fsyncSync(checkpointFd);
      writeSync(checkpointFd, encodedCheckpoint, 0, encodedCheckpoint.length, CHECKPOINT_SLOT_BYTES);
      fsyncSync(checkpointFd);
    } finally {
      closeSync(checkpointFd);
    }
    return { outcome: "APPLIED", frameHash: digest };
  }

  /** Force a coverage-validated reopen of the committed journal. */
  assertRecoveryIntegrity(): void {
    this.#loadCommitted();
  }

  hasAnyGenesisAttestation(): boolean {
    return this.#loadCommitted().records.some((record) => record.kind === "run-genesis-v0");
  }

  committedFrameHashFor(runId: string): string | undefined {
    const { records, hashes } = this.#loadCommitted();
    const index = records.findIndex((record) => record.runId === runId);
    return index >= 0 ? hashes[index] : undefined;
  }

  issueRunGenesis(
    input: {
      readonly runId: string;
      readonly bookId: string;
      readonly chapter: number;
      readonly mode: WriterContextLaunchModeV0;
    },
    issuanceCapability: WriterContextLaunchIssuanceCapabilityV0,
  ): {
    readonly genesis: WriterContextRunGenesisAuthorityV0;
    readonly journalFrameHash: string;
  } {
    assertWriterContextLaunchIssuanceCapabilityV0(issuanceCapability);
    const genesis = buildWriterContextRunGenesisAuthorityV0(
      {
        schemaVersion: "writer-context-run-genesis-v0",
        runId: input.runId,
        bookId: input.bookId,
        chapter: input.chapter,
        mode: input.mode,
      },
      issuanceCapability,
    );
    const appended = this.#append({
      kind: "run-genesis-v0",
      runId: genesis.runId,
      bookId: genesis.bookId,
      chapter: genesis.chapter,
      mode: genesis.mode,
      authorityHash: genesis.authorityHash,
    });
    return { genesis, journalFrameHash: appended.frameHash };
  }

  issueLegacyMigrationStamp(
    input: {
      readonly runId: string;
      readonly bookId: string;
      readonly chapter: number;
    },
    issuanceCapability: WriterContextLaunchIssuanceCapabilityV0,
  ): void {
    assertWriterContextLaunchIssuanceCapabilityV0(issuanceCapability);
    this.#append({
      kind: "legacy-migration-v0",
      runId: input.runId,
      bookId: input.bookId,
      chapter: input.chapter,
      reason: "pre-writer-context-launch-v0",
    });
  }

  attestedGenesis(runId: string): WriterContextRunGenesisAuthorityV0 | undefined {
    const record = this.#loadCommitted().records.find(
      (candidate): candidate is Extract<LaunchAuthorityRecordV0, { kind: "run-genesis-v0" }> =>
        candidate.kind === "run-genesis-v0" && candidate.runId === runId,
    );
    if (record === undefined) return undefined;
    return verifyWriterContextRunGenesisAuthorityV0({
      schemaVersion: "writer-context-run-genesis-v0",
      runId: record.runId,
      bookId: record.bookId,
      chapter: record.chapter,
      mode: record.mode,
      authorityHash: record.authorityHash,
    });
  }

  /**
   * True only when a legacy-migration stamp exists for the exact
   * runId+bookId+chapter identity. A runId hit with mismatched book/chapter
   * is tamper evidence (not a soft miss).
   */
  hasLegacyMigrationStamp(identity: {
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
  }): boolean {
    const record = this.#loadCommitted().records.find(
      (candidate) => candidate.kind === "legacy-migration-v0" && candidate.runId === identity.runId,
    );
    if (record === undefined) return false;
    if (record.bookId !== identity.bookId || record.chapter !== identity.chapter) {
      abort(
        `legacy migration stamp identity mismatch for ${identity.runId} (expected bookId/chapter ${identity.bookId}/${identity.chapter})`,
      );
    }
    return true;
  }
}

/** Write-once sidecar cache. Journal attestation remains authoritative. */
export function writeLaunchGenesisSidecarV0(
  filePath: string,
  envelope: LaunchGenesisSidecarEnvelopeV0,
): void {
  const verified = verifyWriterContextRunGenesisAuthorityV0(envelope.genesis);
  const payload: LaunchGenesisSidecarEnvelopeV0 = {
    genesis: verified,
    journalFrameHash: envelope.journalFrameHash,
  };
  if (!/^[a-f0-9]{64}$/.test(payload.journalFrameHash)) {
    abort("launch genesis sidecar journal frame hash is invalid");
  }
  writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: "utf-8", flag: "wx" });
}

export function readLaunchGenesisSidecarV0(
  filePath: string,
): LaunchGenesisSidecarEnvelopeV0 | undefined {
  if (!existsSync(filePath)) return undefined;
  const raw = JSON.parse(readFileSync(filePath, "utf-8")) as unknown;
  if (raw === null || typeof raw !== "object") {
    abort("launch genesis sidecar is not an object");
  }
  const candidate = raw as { genesis?: unknown; journalFrameHash?: unknown };
  // Backward-compat: reject bare genesis (no journal cross-link) as incomplete.
  if (candidate.genesis === undefined || typeof candidate.journalFrameHash !== "string") {
    abort("launch genesis sidecar missing journal frame cross-link");
  }
  return {
    genesis: verifyWriterContextRunGenesisAuthorityV0(candidate.genesis),
    journalFrameHash: candidate.journalFrameHash,
  };
}
