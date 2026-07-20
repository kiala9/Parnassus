import { createHash, randomUUID } from "node:crypto";
import type { CodexKind } from "@muses/writing-contracts";

export class CodexIdError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexIdError";
    this.code = code;
  }
}

/** Logical id, colon-delimited. Disk filename is sanitized by codexEntryFilename. */
export function makeCodexId(kind: CodexKind): string {
  return `codex:${kind}:${randomUUID()}`;
}

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

/**
 * Reject unpaired UTF-16 surrogates in logical ids (Codex entry / proposal /
 * journal). Valid surrogate pairs (emoji, etc.) pass.
 *
 * Walks JS string code units — does **not** rely on Buffer/createHash UTF-8
 * replacement (which collapses distinct lone surrogates and U+FFFD into the
 * same bytes, e.g. D800 / D801 / U+FFFD → identical SHA-1 inputs).
 */
export function assertNoUnpairedSurrogatesInLogicalId(
  text: string,
  field = "id",
): void {
  if (typeof text !== "string") {
    throw new CodexIdError(
      "invalid_id",
      `assertNoUnpairedSurrogatesInLogicalId: ${field} must be a string`,
    );
  }
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // High surrogate — must be followed by a low surrogate.
      if (i + 1 >= text.length) {
        throw new CodexIdError(
          "malformed_unicode",
          `assertNoUnpairedSurrogatesInLogicalId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new CodexIdError(
          "malformed_unicode",
          `assertNoUnpairedSurrogatesInLogicalId: ${field} contains unpaired high surrogate at index ${i}`,
        );
      }
      i += 1; // consume low surrogate
      continue;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new CodexIdError(
        "malformed_unicode",
        `assertNoUnpairedSurrogatesInLogicalId: ${field} contains unpaired low surrogate at index ${i}`,
      );
    }
  }
}

/**
 * Max UTF-16 code units for sanitized proposal/journal filename stems
 * (parity with historical `slice(0, 120)` policy).
 */
export const MAX_FILENAME_COMPONENT_UTF16 = 120;

/**
 * Truncate a sanitized filename component without splitting a UTF-16
 * surrogate pair. If `maxUtf16` would cut after a high surrogate (leaving an
 * unpaired high), that high unit is dropped. Empty result is allowed (caller
 * may substitute a fallback stem).
 */
export function truncateFilenameComponentUtf16Safe(
  text: string,
  maxUtf16: number = MAX_FILENAME_COMPONENT_UTF16,
): string {
  if (typeof text !== "string") {
    throw new CodexIdError(
      "invalid_id",
      "truncateFilenameComponentUtf16Safe: text must be a string",
    );
  }
  if (!Number.isSafeInteger(maxUtf16) || maxUtf16 < 0) {
    throw new CodexIdError(
      "invalid_id",
      "truncateFilenameComponentUtf16Safe: maxUtf16 must be a non-negative safe integer",
    );
  }
  if (text.length <= maxUtf16) return text;
  let end = maxUtf16;
  // If the last kept unit is a high surrogate, the pair is incomplete — drop it.
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * HR2: append a hash of the full id so sanitized collisions stay distinct.
 * Fail-closed on unpaired surrogates before any sanitize/hash (no D800↔FFFD fold).
 */
export function codexEntryFilename(id: string): string {
  if (typeof id !== "string" || id.length === 0) {
    throw new CodexIdError(
      "invalid_id",
      "codexEntryFilename: id must be a non-empty string",
    );
  }
  assertNoUnpairedSurrogatesInLogicalId(id, "id");
  const safe = id.replace(WIN_RESERVED, "-");
  // Safe: id has no unpaired surrogates, so UTF-8 hash input is lossless.
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 8);
  return `${safe}-${hash}.json`;
}
