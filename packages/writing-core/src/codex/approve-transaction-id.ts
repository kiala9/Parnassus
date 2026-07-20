/**
 * Pure builder for approve UoW transaction ids (P9).
 *
 * Output is always `approve-` + fixed-length lowercase hex (sha256 digest),
 * so it satisfies BookTransactionManifestStore txId rules (no `/` `\` `..` `:`
 * or NUL). Inputs are validated then mixed via length-prefixed UTF-8 so
 * field boundaries cannot collide (e.g. bookId "a"+"bc" ≠ "ab"+"c").
 *
 * Zero IO. Does not mutate args.
 */
import { createHash } from "node:crypto";

export interface BuildApproveTransactionIdArgs {
  readonly bookId: string;
  readonly chapter: number;
  readonly proposalId: string;
}

export class ApproveTransactionIdError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ApproveTransactionIdError";
    this.code = code;
  }
}

/** Fixed hex length of the digest suffix (sha256 → 64 lowercase hex chars). */
export const APPROVE_TRANSACTION_ID_HEX_LENGTH = 64;

/** Prefix shared by every approve tx id. */
export const APPROVE_TRANSACTION_ID_PREFIX = "approve-";

/**
 * Build a stable, short, ManifestStore-safe transaction id for an approve UoW.
 *
 * Encoding (into sha256):
 * 1. domain tag `"approve-tx-v2"`
 * 2. UTF-8 length-prefixed `bookId` (well-formed Unicode only)
 * 3. chapter as big-endian unsigned 64-bit (all non-negative safe integers)
 * 4. UTF-8 length-prefixed `proposalId` (well-formed Unicode only)
 *
 * Length prefixes are big-endian uint32 **UTF-8 byte** lengths (not JS
 * UTF-16 code-unit counts). Unpaired surrogates are rejected fail-closed
 * (Buffer.from would collapse distinct lone surrogates to U+FFFD and collide).
 */
export function buildApproveTransactionId(
  args: BuildApproveTransactionIdArgs,
): string {
  const bookId = assertNonEmptyWellFormedString(args.bookId, "bookId");
  const proposalId = assertNonEmptyWellFormedString(args.proposalId, "proposalId");
  const chapter = assertNonNegativeSafeInteger(args.chapter, "chapter");

  const hash = createHash("sha256");
  hash.update("approve-tx-v2");
  writeLengthPrefixedUtf8(hash, bookId);
  writeChapterU64(hash, chapter);
  writeLengthPrefixedUtf8(hash, proposalId);

  const hex = hash.digest("hex");
  // digest("hex") is always 64 lowercase chars for sha256.
  return `${APPROVE_TRANSACTION_ID_PREFIX}${hex}`;
}

function assertNonEmptyWellFormedString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ApproveTransactionIdError(
      "invalid_field",
      `buildApproveTransactionId: ${field} must be a non-empty string`,
    );
  }
  assertNoUnpairedSurrogates(value, field);
  return value;
}

/**
 * Reject unpaired UTF-16 surrogates. Valid surrogate pairs (emoji, etc.) pass.
 * Walks JS string code units — does not rely on Buffer UTF-8 replacement.
 */
function assertNoUnpairedSurrogates(text: string, field: string): void {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // High surrogate — must be followed by a low surrogate.
      if (i + 1 >= text.length) {
        throw new ApproveTransactionIdError(
          "malformed_unicode",
          `buildApproveTransactionId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new ApproveTransactionIdError(
          "malformed_unicode",
          `buildApproveTransactionId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      i += 1; // consume low surrogate
      continue;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new ApproveTransactionIdError(
        "malformed_unicode",
        `buildApproveTransactionId: ${field} contains unpaired low surrogate at index ${i}`,
      );
    }
  }
}

function assertNonNegativeSafeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new ApproveTransactionIdError(
      "invalid_chapter",
      `buildApproveTransactionId: ${field} must be a non-negative safe integer, got ${String(value)}`,
    );
  }
  return value;
}

function writeLengthPrefixedUtf8(
  hash: ReturnType<typeof createHash>,
  text: string,
): void {
  // Safe: text has no unpaired surrogates, so UTF-8 is lossless.
  const bytes = Buffer.from(text, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(bytes.byteLength, 0);
  hash.update(len);
  hash.update(bytes);
}

/** Encode chapter as big-endian unsigned 64-bit integer (covers all safe ints). */
function writeChapterU64(
  hash: ReturnType<typeof createHash>,
  chapter: number,
): void {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(chapter), 0);
  hash.update(buf);
}
