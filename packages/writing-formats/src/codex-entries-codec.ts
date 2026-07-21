/**
 * V2 Architect codex_entries codec: canonical JSON + character field source maps.
 * Draft-only — does not touch the runtime CodexStore.
 */

import {
  ArchitectCodexEntriesSchema,
  CODEX_CHARACTER_SEMANTIC_FIELDS,
  type ArchitectCodexEntries,
  type BookBibleFormatSourceMap,
  type BookBibleFormatSourceMapEntry,
  type CodexCharacterSemanticField,
  type CodexCharacterSemanticTarget,
} from "@muses/writing-contracts";
import { sourceRange, stableContentHash } from "./common.js";

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => [key, sortJsonKeys(child)]),
  );
}

/** Canonical pretty JSON — matches desktop `canonicalArchitectCodexJson`. */
export function serializeArchitectCodexEntries(
  entries: ArchitectCodexEntries | unknown,
): string {
  const parsed = ArchitectCodexEntriesSchema.parse(entries);
  return JSON.stringify(sortJsonKeys(parsed), null, 2);
}

export function parseArchitectCodexEntries(
  source: string,
): {
  readonly document: ArchitectCodexEntries;
  readonly sourceMap: BookBibleFormatSourceMap;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new Error("codex_entries: invalid JSON");
  }
  const document = ArchitectCodexEntriesSchema.parse(raw);
  // Always map ranges + contentHash against the actual section text the
  // Marker/Auditor anchor was computed on. Re-serializing to canonical key
  // order/spacing would shift offsets and break resolveBookBibleSemanticTarget.
  return {
    document,
    sourceMap: buildCodexEntriesSourceMapFromText(document, source),
  };
}

function makeCharacterTarget(
  entryId: string,
  field: CodexCharacterSemanticField,
): CodexCharacterSemanticTarget {
  return {
    section: "codex_entries",
    entryId,
    kind: "character",
    field,
  };
}

/**
 * Object span that owns a unique `"id": <entryId>` occurrence.
 * Whitespace after `:` is flexible so non-canonical pretty/minified JSON still maps.
 */
function findEntryObjectSpan(
  source: string,
  entryId: string,
): { readonly from: number; readonly to: number } | null {
  const idRe = new RegExp(
    `"id"\\s*:\\s*${escapeRegExp(JSON.stringify(entryId))}`,
    "g",
  );
  const hits: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = idRe.exec(source)) !== null) {
    hits.push(match.index);
  }
  if (hits.length !== 1) return null;

  const idPos = hits[0]!;
  let depth = 0;
  let start = -1;
  for (let i = idPos; i >= 0; i -= 1) {
    const ch = source[i]!;
    if (ch === "}") depth += 1;
    else if (ch === "{") {
      if (depth === 0) {
        start = i;
        break;
      }
      depth -= 1;
    }
  }
  if (start < 0) return null;

  depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return { from: start, to: i + 1 };
    }
  }
  return null;
}

/**
 * Locate a direct property value token (`"key": <json-token>`) inside a span.
 * Returns absolute [from, to) covering the JSON token (quotes included for strings).
 */
function findDirectPropertyValueRange(
  source: string,
  spanFrom: number,
  spanTo: number,
  key: string,
): { readonly from: number; readonly to: number } | null {
  const slice = source.slice(spanFrom, spanTo);
  const keyNeedle = `${JSON.stringify(key)}:`;
  // Allow optional space after colon as in pretty JSON (`"key": value`).
  const patterns = [
    new RegExp(`${escapeRegExp(JSON.stringify(key))}\\s*:\\s*`),
  ];
  for (const re of patterns) {
    const match = re.exec(slice);
    if (!match) continue;
    const valueStart = spanFrom + match.index + match[0].length;
    const token = readJsonToken(source, valueStart);
    if (!token) continue;
    // First direct occurrence only — nested objects may also contain same key;
    // we only search within the narrowed span (entry or data object).
    return { from: valueStart, to: token.end };
  }
  void keyNeedle;
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readJsonToken(
  source: string,
  start: number,
): { readonly end: number } | null {
  if (start >= source.length) return null;
  const ch = source[start]!;
  if (ch === '"') {
    let i = start + 1;
    while (i < source.length) {
      if (source[i] === "\\") {
        i += 2;
        continue;
      }
      if (source[i] === '"') return { end: i + 1 };
      i += 1;
    }
    return null;
  }
  if (ch === "{" || ch === "[") {
    const open = ch;
    const close = ch === "{" ? "}" : "]";
    let depth = 0;
    for (let i = start; i < source.length; i += 1) {
      const c = source[i]!;
      if (c === '"') {
        const str = readJsonToken(source, i);
        if (!str) return null;
        i = str.end - 1;
        continue;
      }
      if (c === open) depth += 1;
      else if (c === close) {
        depth -= 1;
        if (depth === 0) return { end: i + 1 };
      }
    }
    return null;
  }
  // number / true / false / null
  const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(
    source.slice(start),
  );
  if (!m) return null;
  return { end: start + m[0].length };
}

function fieldValueRange(
  source: string,
  entrySpan: { readonly from: number; readonly to: number },
  field: CodexCharacterSemanticField,
): { readonly from: number; readonly to: number } | null {
  if (!field.startsWith("data.")) {
    return findDirectPropertyValueRange(source, entrySpan.from, entrySpan.to, field);
  }
  const dataKey = field.slice("data.".length);
  const dataObj = findDirectPropertyValueRange(
    source,
    entrySpan.from,
    entrySpan.to,
    "data",
  );
  if (!dataObj) return null;
  // data value must be an object token
  if (source[dataObj.from] !== "{") return null;
  return findDirectPropertyValueRange(source, dataObj.from, dataObj.to, dataKey);
}

export function buildCodexEntriesSourceMap(
  entries: ArchitectCodexEntries | unknown,
): BookBibleFormatSourceMap {
  const document = ArchitectCodexEntriesSchema.parse(entries);
  const source = serializeArchitectCodexEntries(document);
  return buildCodexEntriesSourceMapFromText(document, source);
}

function buildCodexEntriesSourceMapFromText(
  document: ArchitectCodexEntries,
  source: string,
): BookBibleFormatSourceMap {
  const mapEntries: BookBibleFormatSourceMapEntry[] = [];
  const seenIds = new Map<string, number>();
  for (const entry of document) {
    seenIds.set(entry.id, (seenIds.get(entry.id) ?? 0) + 1);
  }

  for (const entry of document) {
    if (entry.kind !== "character") continue;
    // Fail-closed: duplicate ids get no targets.
    if ((seenIds.get(entry.id) ?? 0) !== 1) continue;
    const span = findEntryObjectSpan(source, entry.id);
    if (!span) continue;
    for (const field of CODEX_CHARACTER_SEMANTIC_FIELDS) {
      const valueRange = fieldValueRange(source, span, field);
      if (!valueRange) continue;
      mapEntries.push({
        target: makeCharacterTarget(entry.id, field),
        range: sourceRange(source, valueRange.from, valueRange.to),
      });
    }
  }

  return {
    contentHash: stableContentHash(source),
    entries: mapEntries,
  };
}

export function isCodexCharacterSemanticTarget(
  target: unknown,
): target is CodexCharacterSemanticTarget {
  if (!target || typeof target !== "object") return false;
  const t = target as Record<string, unknown>;
  return (
    t.section === "codex_entries"
    && t.kind === "character"
    && typeof t.entryId === "string"
    && t.entryId.length > 0
    && typeof t.field === "string"
    && (CODEX_CHARACTER_SEMANTIC_FIELDS as readonly string[]).includes(t.field)
  );
}
