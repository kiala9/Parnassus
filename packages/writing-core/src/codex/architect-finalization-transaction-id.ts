/**
 * Pure builder for Chapter-0 Architect finalization UoW transaction ids.
 * ManifestStore-safe: no `/` `\` `..` `:` or NUL.
 */
import { createHash } from "node:crypto";

export interface BuildArchitectFinalizationTransactionIdArgs {
  readonly bookId: string;
  readonly draftIndex: number;
  readonly revision: number;
  readonly contentHash: string;
}

export class ArchitectFinalizationTransactionIdError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectFinalizationTransactionIdError";
    this.code = code;
  }
}

export const ARCHITECT_FINALIZATION_TRANSACTION_ID_PREFIX = "archfinal-";

/**
 * Deterministic retry-safe id for the same book/draft/revision/contentHash.
 */
export function buildArchitectFinalizationTransactionId(
  args: BuildArchitectFinalizationTransactionIdArgs,
): string {
  const bookId = assertNonEmpty(args.bookId, "bookId");
  const contentHash = assertNonEmpty(args.contentHash, "contentHash");
  const draftIndex = assertPositiveInt(args.draftIndex, "draftIndex");
  const revision = assertPositiveInt(args.revision, "revision");

  const hash = createHash("sha256");
  hash.update("architect-final-tx-v1");
  writeLengthPrefixedUtf8(hash, bookId);
  writeU64(hash, draftIndex);
  writeU64(hash, revision);
  writeLengthPrefixedUtf8(hash, contentHash);
  return `${ARCHITECT_FINALIZATION_TRANSACTION_ID_PREFIX}${hash.digest("hex")}`;
}

function assertNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ArchitectFinalizationTransactionIdError(
      "invalid_field",
      `buildArchitectFinalizationTransactionId: ${field} must be a non-empty string`,
    );
  }
  return value;
}

function assertPositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new ArchitectFinalizationTransactionIdError(
      "invalid_field",
      `buildArchitectFinalizationTransactionId: ${field} must be a positive safe integer`,
    );
  }
  return value;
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
