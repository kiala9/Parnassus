/**
 * Book-level Writer-context launch authority journal.
 *
 * Per-run archive files (meta.json, launch-genesis.json sidecar, telemetry)
 * cannot alone change recovered launch mode. Recovery accepts only genesis or
 * LEGACY migration records attested by this hash-chained, fsynced journal.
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
  sha256CanonicalJson,
  type JsonValue,
} from "../context/canonical-json.js";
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

  #loadCommitted(): { checkpoint: Checkpoint; records: LaunchAuthorityRecordV0[]; hashes: string[] } {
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
    return { checkpoint, records, hashes };
  }

  #append(record: LaunchAuthorityRecordV0): "APPLIED" | "IDEMPOTENT" {
    const { checkpoint, records } = this.#loadCommitted();
    const existing = records.find((candidate) => {
      if (candidate.kind !== record.kind || candidate.runId !== record.runId) return false;
      return canonicalJsonStringify(candidate as unknown as JsonValue)
        === canonicalJsonStringify(record as unknown as JsonValue);
    });
    if (existing !== undefined) return "IDEMPOTENT";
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
    return "APPLIED";
  }

  hasAnyGenesisAttestation(): boolean {
    return this.#loadCommitted().records.some((record) => record.kind === "run-genesis-v0");
  }

  issueRunGenesis(input: {
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
    readonly mode: WriterContextLaunchModeV0;
  }): WriterContextRunGenesisAuthorityV0 {
    const genesis = buildWriterContextRunGenesisAuthorityV0({
      schemaVersion: "writer-context-run-genesis-v0",
      runId: input.runId,
      bookId: input.bookId,
      chapter: input.chapter,
      mode: input.mode,
    });
    this.#append({
      kind: "run-genesis-v0",
      runId: genesis.runId,
      bookId: genesis.bookId,
      chapter: genesis.chapter,
      mode: genesis.mode,
      authorityHash: genesis.authorityHash,
    });
    return genesis;
  }

  issueLegacyMigrationStamp(input: {
    readonly runId: string;
    readonly bookId: string;
    readonly chapter: number;
  }): void {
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

  hasLegacyMigrationStamp(runId: string): boolean {
    return this.#loadCommitted().records.some(
      (record) => record.kind === "legacy-migration-v0" && record.runId === runId,
    );
  }
}

/** Write-once sidecar cache. Journal attestation remains authoritative. */
export function writeLaunchGenesisSidecarV0(
  filePath: string,
  genesis: WriterContextRunGenesisAuthorityV0,
): void {
  writeFileSync(filePath, JSON.stringify(genesis, null, 2), { encoding: "utf-8", flag: "wx" });
}

export function readLaunchGenesisSidecarV0(filePath: string): WriterContextRunGenesisAuthorityV0 | undefined {
  if (!existsSync(filePath)) return undefined;
  return verifyWriterContextRunGenesisAuthorityV0(JSON.parse(readFileSync(filePath, "utf-8")));
}
