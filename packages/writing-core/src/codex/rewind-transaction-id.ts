/**
 * Pure builder for rewind UoW transaction ids (P9).
 *
 * Output is always `rewind-tx-v1-` + fixed-length lowercase hex (sha256),
 * so it satisfies BookTransactionManifestStore txId rules (no `/` `\` `..` `:`
 * or NUL). Inputs are validated then mixed via length-prefixed / domain-tagged
 * binary fields so boundaries cannot collide.
 *
 * Zero IO. Does not mutate args. Does not sort the caller's droppedChapters
 * array in place — normalization is local to the hash input.
 */
import { createHash } from "node:crypto";
import { types as nodeUtilTypes } from "node:util";

export interface BuildRewindTransactionIdArgs {
  readonly bookId: string;
  readonly targetChapter: number;
  readonly decidedAt: string;
  readonly performedBy: string;
  readonly droppedChapters: readonly number[];
}

export class RewindTransactionIdError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "RewindTransactionIdError";
    this.code = code;
  }
}

/** Fixed hex length of the digest suffix (sha256 → 64 lowercase hex chars). */
export const REWIND_TRANSACTION_ID_HEX_LENGTH = 64;

/** Prefix shared by every rewind tx id. */
export const REWIND_TRANSACTION_ID_PREFIX = "rewind-tx-v1-";

/** Exact canonical UTC shape required for decidedAt (matches Date#toISOString). */
const CANONICAL_DECIDED_AT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Build a stable, ManifestStore-safe transaction id for a rewind UoW.
 *
 * Encoding (into sha256):
 * 1. domain tag `"rewind-tx-v1"`
 * 2. UTF-8 length-prefixed `bookId`
 * 3. `targetChapter` as big-endian unsigned 64-bit
 * 4. UTF-8 length-prefixed canonical `decidedAt`
 * 5. UTF-8 length-prefixed `performedBy`
 * 6. uint32 BE count of dropped chapters, then each as big-endian u64
 *    (normalized ascending; duplicates / ≤ target rejected before hash)
 *
 * Length prefixes are big-endian uint32 **UTF-8 byte** lengths.
 */
export function buildRewindTransactionId(
  args: BuildRewindTransactionIdArgs,
): string {
  const bookId = assertNonEmptyWellFormedString(args.bookId, "bookId");
  const performedBy = assertNonEmptyWellFormedString(
    args.performedBy,
    "performedBy",
  );
  const decidedAt = assertCanonicalDecidedAt(args.decidedAt);
  const targetChapter = assertNonNegativeSafeInteger(
    args.targetChapter,
    "targetChapter",
  );
  const dropped = normalizeDroppedChapters(
    args.droppedChapters,
    targetChapter,
  );

  const hash = createHash("sha256");
  hash.update("rewind-tx-v1");
  writeLengthPrefixedUtf8(hash, bookId);
  writeU64(hash, targetChapter);
  writeLengthPrefixedUtf8(hash, decidedAt);
  writeLengthPrefixedUtf8(hash, performedBy);
  writeDroppedChapters(hash, dropped);

  const hex = hash.digest("hex");
  return `${REWIND_TRANSACTION_ID_PREFIX}${hex}`;
}

function assertNonEmptyWellFormedString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RewindTransactionIdError(
      "invalid_field",
      `buildRewindTransactionId: ${field} must be a non-empty string`,
    );
  }
  assertNoUnpairedSurrogates(value, field);
  return value;
}

/**
 * Reject unpaired UTF-16 surrogates. Valid surrogate pairs (emoji, etc.) pass.
 * Lone U+FFFD is a real scalar and is allowed (distinct from rejected D800).
 */
function assertNoUnpairedSurrogates(text: string, field: string): void {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (i + 1 >= text.length) {
        throw new RewindTransactionIdError(
          "malformed_unicode",
          `buildRewindTransactionId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new RewindTransactionIdError(
          "malformed_unicode",
          `buildRewindTransactionId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      i += 1;
      continue;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new RewindTransactionIdError(
        "malformed_unicode",
        `buildRewindTransactionId: ${field} contains unpaired low surrogate at index ${i}`,
      );
    }
  }
}

function assertNonNegativeSafeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RewindTransactionIdError(
      "invalid_chapter",
      `buildRewindTransactionId: ${field} must be a non-negative safe integer, got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Exact canonical `.sssZ` UTC instant: shape + calendar identity with
 * `new Date(ms).toISOString()` (rejects Feb 30 / non-leap Feb 29 / missing ms).
 */
function assertCanonicalDecidedAt(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RewindTransactionIdError(
      "invalid_decidedAt",
      "buildRewindTransactionId: decidedAt must be a non-empty ISO timestamp",
    );
  }
  if (value.trim() !== value) {
    throw new RewindTransactionIdError(
      "invalid_decidedAt",
      "buildRewindTransactionId: decidedAt must not have leading/trailing whitespace",
    );
  }
  if (!CANONICAL_DECIDED_AT.test(value)) {
    throw new RewindTransactionIdError(
      "invalid_decidedAt",
      `buildRewindTransactionId: decidedAt must be exact canonical .sssZ UTC: ${value}`,
    );
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new RewindTransactionIdError(
      "invalid_decidedAt",
      `buildRewindTransactionId: decidedAt failed Date.parse: ${value}`,
    );
  }
  const canonical = new Date(ms).toISOString();
  if (value !== canonical) {
    throw new RewindTransactionIdError(
      "invalid_decidedAt",
      `buildRewindTransactionId: decidedAt is not a real calendar instant `
        + `(got ${value}, normalizes to ${canonical})`,
    );
  }
  return value;
}

/**
 * Snapshot + validate dropped chapters, return ascending unique copy.
 * Does not mutate the caller's array.
 */
function normalizeDroppedChapters(
  raw: unknown,
  targetChapter: number,
): number[] {
  if (!Array.isArray(raw)) {
    throw new RewindTransactionIdError(
      "invalid_droppedChapters",
      "buildRewindTransactionId: droppedChapters must be an array",
    );
  }
  if (nodeUtilTypes.isProxy(raw)) {
    throw new RewindTransactionIdError(
      "invalid_droppedChapters",
      "buildRewindTransactionId: droppedChapters must not be a Proxy",
    );
  }

  const length = raw.length;
  if (!Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new RewindTransactionIdError(
      "invalid_droppedChapters",
      "buildRewindTransactionId: droppedChapters has an invalid length",
    );
  }

  const seen = new Set<number>();
  const out: number[] = [];
  for (let i = 0; i < length; i++) {
    let value: unknown;
    try {
      value = raw[i];
    } catch {
      throw new RewindTransactionIdError(
        "invalid_droppedChapters",
        `buildRewindTransactionId: droppedChapters[${i}] could not be read`,
      );
    }
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      throw new RewindTransactionIdError(
        "invalid_droppedChapters",
        `buildRewindTransactionId: droppedChapters[${i}] must be a non-negative safe integer, got ${String(value)}`,
      );
    }
    if (value <= targetChapter) {
      throw new RewindTransactionIdError(
        "invalid_droppedChapters",
        `buildRewindTransactionId: droppedChapters[${i}]=${value} must be > targetChapter=${targetChapter}`,
      );
    }
    if (seen.has(value)) {
      throw new RewindTransactionIdError(
        "invalid_droppedChapters",
        `buildRewindTransactionId: droppedChapters contains duplicate chapter ${value}`,
      );
    }
    seen.add(value);
    out.push(value);
  }
  out.sort((a, b) => a - b);
  return out;
}

function writeLengthPrefixedUtf8(
  hash: ReturnType<typeof createHash>,
  text: string,
): void {
  const bytes = Buffer.from(text, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(bytes.byteLength, 0);
  hash.update(len);
  hash.update(bytes);
}

function writeU64(hash: ReturnType<typeof createHash>, value: number): void {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(value), 0);
  hash.update(buf);
}

function writeDroppedChapters(
  hash: ReturnType<typeof createHash>,
  chapters: readonly number[],
): void {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(chapters.length, 0);
  hash.update(count);
  for (const chapter of chapters) {
    writeU64(hash, chapter);
  }
}
