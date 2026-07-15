import {
  type BookBibleFormatSourceMap,
  type BookBibleSemanticTarget,
  type DeepPartial,
  type HookDocumentField,
  type HookDocumentStatus,
  type HookDocumentV1,
  type HookPayoffTiming,
  type SectionRepairOperation,
  type SectionRepairResult,
} from "@muses/writing-contracts";
import {
  FormatParseError,
  diagnostic,
  preprocessRepresentation,
  resultFromError,
  sourceRange,
  stableContentHash,
  successfulRepairResult,
} from "./common.js";

export const HOOK_HEADERS = [
  "hook_id",
  "description",
  "type",
  "status",
  "startChapter",
  "lastAdvanced",
  "expectedPayoff",
  "payoffTiming",
  "coreHook",
  "notes",
] as const;

const CANONICAL_HEADER = `| ${HOOK_HEADERS.join(" | ")} |`;
const CANONICAL_SEPARATOR = `| ${HOOK_HEADERS.map(() => "---").join(" | ")} |`;
const STATUS_SET = new Set<string>([
  "planted",
  "progressing",
  "pressured",
  "near_payoff",
  "resolved",
  "deferred",
]);
const PAYOFF_SET = new Set<string>([
  "immediate",
  "near-term",
  "mid-arc",
  "slow-burn",
  "endgame",
]);
const ID_RE = /^H\d{3,}$/;

interface CellSlice {
  readonly raw: string;
  readonly value: string;
  readonly from: number;
  readonly to: number;
}

export interface ParsedFormatDocument<T> {
  readonly document: T;
  readonly sourceMap: BookBibleFormatSourceMap;
}

function escapeGfmCell(value: string): string {
  const encoded = value
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
  return encoded
    .replace(/^ +/, (spaces) => "&#32;".repeat(spaces.length))
    .replace(/ +$/, (spaces) => "&#32;".repeat(spaces.length));
}

function decodeGfmCell(value: string): string {
  const withNewlines = value.replace(/<br\s*\/?>/gi, "\n");
  let unescaped = "";
  for (let index = 0; index < withNewlines.length; index += 1) {
    const char = withNewlines[index]!;
    if (char === "\\" && index + 1 < withNewlines.length) {
      const next = withNewlines[index + 1]!;
      if (next === "\\" || next === "|") {
        unescaped += next;
        index += 1;
        continue;
      }
    }
    unescaped += char;
  }
  return unescaped
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#32;/g, " ")
    .replace(/&amp;/g, "&");
}

function splitGfmRow(line: string, lineFrom: number): CellSlice[] {
  if (!line.startsWith("|") || !line.endsWith("|")) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.row_boundary", "Hook table rows must start and end with a pipe."),
    ]);
  }
  const cells: Array<{ start: number; end: number }> = [];
  let start = 1;
  let slashRun = 0;
  for (let index = 1; index < line.length - 1; index += 1) {
    const char = line[index]!;
    if (char === "\\") {
      slashRun += 1;
      continue;
    }
    if (char === "|" && slashRun % 2 === 0) {
      cells.push({ start, end: index });
      start = index + 1;
    }
    slashRun = 0;
  }
  cells.push({ start, end: line.length - 1 });
  return cells.map(({ start: rawStart, end: rawEnd }) => {
    let startOffset = rawStart;
    let endOffset = rawEnd;
    while (startOffset < endOffset && /\s/.test(line[startOffset]!)) startOffset += 1;
    while (endOffset > startOffset && /\s/.test(line[endOffset - 1]!)) endOffset -= 1;
    const raw = line.slice(startOffset, endOffset);
    return {
      raw,
      value: decodeGfmCell(raw),
      from: lineFrom + startOffset,
      to: lineFrom + endOffset,
    };
  });
}

function parseCanonicalInteger(raw: string, field: string, recordId: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || String(value) !== raw) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.integer", `${field} for ${recordId} must be a canonical non-negative integer.`, {
        recordId,
        field,
      }),
    ]);
  }
  return value;
}

function makeHookTarget(recordId: string, field: HookDocumentField): BookBibleSemanticTarget {
  return { section: "pending_hooks", recordId, field };
}

function parseHookCore(source: string): ParsedFormatDocument<readonly HookDocumentV1[]> {
  const lines = source.split("\n");
  if (lines.length < 2 || lines[0] !== CANONICAL_HEADER || lines[1] !== CANONICAL_SEPARATOR) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.header", "Hook section does not use the canonical ten-column GFM header."),
    ]);
  }

  const document: HookDocumentV1[] = [];
  const entries: BookBibleFormatSourceMap["entries"][number][] = [];
  const ids = new Set<string>();
  let lineFrom = lines[0]!.length + 1 + lines[1]!.length + (lines.length > 2 ? 1 : 0);

  for (let rowIndex = 2; rowIndex < lines.length; rowIndex += 1) {
    const line = lines[rowIndex]!;
    if (line.length === 0) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.unmarked_text", "Blank or unmarked lines are not allowed inside the Hook table."),
      ]);
    }
    const cells = splitGfmRow(line, lineFrom);
    if (cells.length !== HOOK_HEADERS.length) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.column_count", `Hook row ${rowIndex - 1} must contain ten cells.`),
      ]);
    }
    const id = cells[0]!.value;
    if (!ID_RE.test(id)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.id", `Hook row ${rowIndex - 1} has invalid id "${id}".`, { recordId: id }),
      ]);
    }
    if (ids.has(id)) {
      throw new FormatParseError("invalid", [
        diagnostic("hook.duplicate_id", `Duplicate Hook id ${id}.`, { recordId: id }),
      ]);
    }
    ids.add(id);

    const description = cells[1]!.value;
    const type = cells[2]!.value;
    const status = cells[3]!.value;
    const expectedPayoff = cells[6]!.value;
    const payoffTiming = cells[7]!.value;
    for (const [field, value] of [
      ["description", description],
      ["type", type],
      ["expectedPayoff", expectedPayoff],
    ] as const) {
      if (value.trim().length === 0) {
        throw new FormatParseError("needs_input", [
          diagnostic("hook.missing_content", `${field} for ${id} is missing.`, { recordId: id, field }),
        ]);
      }
    }
    if (!STATUS_SET.has(status)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.status", `Hook ${id} has invalid status "${status}".`, {
          recordId: id,
          field: "status",
        }),
      ]);
    }
    if (!PAYOFF_SET.has(payoffTiming)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.payoff_timing", `Hook ${id} has invalid payoffTiming "${payoffTiming}".`, {
          recordId: id,
          field: "payoffTiming",
        }),
      ]);
    }
    const coreHookRaw = cells[8]!.value;
    if (coreHookRaw !== "true" && coreHookRaw !== "false") {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.boolean", `coreHook for ${id} must be true or false.`, {
          recordId: id,
          field: "coreHook",
        }),
      ]);
    }

    const hook: HookDocumentV1 = {
      id,
      description,
      type,
      status: status as HookDocumentStatus,
      startChapter: parseCanonicalInteger(cells[4]!.value, "startChapter", id),
      lastAdvancedChapter: parseCanonicalInteger(cells[5]!.value, "lastAdvancedChapter", id),
      expectedPayoff,
      payoffTiming: payoffTiming as HookPayoffTiming,
      coreHook: coreHookRaw === "true",
      notes: cells[9]!.value,
    };
    document.push(hook);

    const fields: readonly HookDocumentField[] = [
      "description",
      "type",
      "status",
      "startChapter",
      "lastAdvancedChapter",
      "expectedPayoff",
      "payoffTiming",
      "coreHook",
      "notes",
    ];
    fields.forEach((field, index) => {
      const cell = cells[index + 1]!;
      entries.push({ target: makeHookTarget(id, field), range: sourceRange(source, cell.from, cell.to) });
    });
    lineFrom += line.length + (rowIndex < lines.length - 1 ? 1 : 0);
  }

  return { document, sourceMap: { contentHash: stableContentHash(source), entries } };
}

export function serializeHookDocument(document: readonly HookDocumentV1[]): string {
  const ids = new Set<string>();
  const rows = document.map((hook) => {
    if (!ID_RE.test(hook.id) || ids.has(hook.id)) {
      throw new FormatParseError("invalid", [
        diagnostic("hook.id", `Hook id ${hook.id} is invalid or duplicated.`, { recordId: hook.id }),
      ]);
    }
    ids.add(hook.id);
    for (const [field, value] of [
      ["description", hook.description],
      ["type", hook.type],
      ["expectedPayoff", hook.expectedPayoff],
    ] as const) {
      if (value.trim().length === 0) {
        throw new FormatParseError("needs_input", [
          diagnostic("hook.missing_content", `${field} for ${hook.id} is missing.`, {
            recordId: hook.id,
            field,
          }),
        ]);
      }
    }
    if (!STATUS_SET.has(hook.status) || !PAYOFF_SET.has(hook.payoffTiming)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.enum", `Hook ${hook.id} contains an invalid status or payoffTiming.`, {
          recordId: hook.id,
        }),
      ]);
    }
    for (const [field, value] of [
      ["startChapter", hook.startChapter],
      ["lastAdvancedChapter", hook.lastAdvancedChapter],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new FormatParseError("needs_input", [
          diagnostic("hook.integer", `${field} for ${hook.id} must be a non-negative integer.`, {
            recordId: hook.id,
            field,
          }),
        ]);
      }
    }
    return `| ${[
      hook.id,
      hook.description,
      hook.type,
      hook.status,
      String(hook.startChapter),
      String(hook.lastAdvancedChapter),
      hook.expectedPayoff,
      hook.payoffTiming,
      hook.coreHook ? "true" : "false",
      hook.notes,
    ].map(escapeGfmCell).join(" | ")} |`;
  });
  return [CANONICAL_HEADER, CANONICAL_SEPARATOR, ...rows].join("\n");
}

export function parseHookDocument(source: string): ParsedFormatDocument<readonly HookDocumentV1[]> {
  const parsed = parseHookCore(source);
  const canonical = serializeHookDocument(parsed.document);
  if (canonical !== source) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.noncanonical", "Hook section is parseable but not canonical."),
    ]);
  }
  return parsed;
}

interface TolerantHookScan {
  readonly document: readonly HookDocumentV1[];
  readonly operations: readonly SectionRepairOperation[];
}

function normalizeHeaderName(value: string): string {
  const compact = value.trim().toLowerCase();
  if (compact === "lastadvancedchapter") return "lastadvanced";
  return compact;
}

function parseTolerantInteger(
  raw: string,
  field: "startChapter" | "lastAdvancedChapter",
  recordId: string,
  operations: SectionRepairOperation[],
): number {
  if (!/^\d+$/.test(raw)) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.integer", `${field} for ${recordId} is not a non-negative integer.`, {
        recordId,
        field,
      }),
    ]);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.integer", `${field} for ${recordId} is outside the safe integer range.`, {
        recordId,
        field,
      }),
    ]);
  }
  if (String(value) !== raw) {
    operations.push({ kind: "normalize_integer", recordId, field, before: raw, after: value });
  }
  return value;
}

function parseTolerantBoolean(
  raw: string,
  recordId: string,
  operations: SectionRepairOperation[],
): boolean {
  const normalized = raw.trim().toLowerCase();
  const truthy = new Set(["true", "yes", "y", "1"]);
  const falsy = new Set(["false", "no", "n", "0"]);
  if (!truthy.has(normalized) && !falsy.has(normalized)) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.boolean", `coreHook for ${recordId} is not a recognizable boolean.`, {
        recordId,
        field: "coreHook",
      }),
    ]);
  }
  const value = truthy.has(normalized);
  if (raw !== String(value)) {
    operations.push({ kind: "normalize_boolean", recordId, field: "coreHook", before: raw, after: value });
  }
  return value;
}

function tolerantHookScan(source: string): TolerantHookScan {
  const preprocessed = preprocessRepresentation(source);
  const operations = [...preprocessed.operations];
  const lines = preprocessed.text.split("\n");
  const originalLineCount = lines.length;
  while (lines[0] === "") lines.shift();
  while (lines.at(-1) === "") lines.pop();
  if (
    lines.length !== originalLineCount &&
    !operations.some((operation) => operation.kind === "normalize_newlines")
  ) {
    operations.push({ kind: "normalize_newlines" });
  }
  if (lines.length < 2 || !lines[0]?.trim().startsWith("|")) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.missing_table", "Hook section has no uniquely identifiable GFM table."),
    ]);
  }
  if (lines.some((line) => line.trim().length > 0 && !line.trim().startsWith("|"))) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.unmarked_text", "Hook section contains prose outside the table."),
    ]);
  }

  const isSeparatorRow = (line: string): boolean => {
    try {
      const cells = splitGfmRow(line.trim(), 0);
      return cells.length === HOOK_HEADERS.length && cells.every((cell) => /^:?-{2,}:?$/.test(cell.value));
    } catch {
      return false;
    }
  };
  const isUniquelyTypedDataRow = (line: string): boolean => {
    try {
      const cells = splitGfmRow(line.trim(), 0);
      if (cells.length !== HOOK_HEADERS.length) return false;
      const id = cells[0]!.value;
      return (
        (id === "" || ID_RE.test(id)) &&
        STATUS_SET.has(cells[3]!.value.toLowerCase()) &&
        /^\d+$/.test(cells[4]!.value) &&
        /^\d+$/.test(cells[5]!.value) &&
        PAYOFF_SET.has(cells[7]!.value.toLowerCase()) &&
        /^(?:true|false|yes|no|y|n|0|1)$/i.test(cells[8]!.value)
      );
    } catch {
      return false;
    }
  };
  if (isSeparatorRow(lines[0]!)) {
    lines.unshift(CANONICAL_HEADER);
    operations.push({ kind: "normalize_header" });
  } else if (isUniquelyTypedDataRow(lines[0]!)) {
    lines.unshift(CANONICAL_SEPARATOR);
    lines.unshift(CANONICAL_HEADER);
    operations.push({ kind: "normalize_header" }, { kind: "normalize_separator" });
  }

  const headerCells = splitGfmRow(lines[0]!.trim(), 0).map((cell) => normalizeHeaderName(cell.value));
  const expected = HOOK_HEADERS.map(normalizeHeaderName);
  if (headerCells.length !== expected.length || new Set(headerCells).size !== expected.length) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.header", "Hook header cannot be uniquely mapped to the ten-column contract."),
    ]);
  }
  for (const name of expected) {
    if (!headerCells.includes(name)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.header", `Hook header is missing ${name}.`, { field: name }),
      ]);
    }
  }
  if (lines[0] !== CANONICAL_HEADER) operations.push({ kind: "normalize_header" });

  if (!isSeparatorRow(lines[1] ?? "")) {
    const possibleRow = lines[1];
    if (!possibleRow || splitGfmRow(possibleRow.trim(), 0).length !== expected.length) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.separator", "Hook table separator is missing or ambiguous."),
      ]);
    }
    lines.splice(1, 0, CANONICAL_SEPARATOR);
    operations.push({ kind: "normalize_separator" });
  }

  const separatorCells = splitGfmRow(lines[1]!.trim(), 0).map((cell) => cell.value);
  if (
    separatorCells.length !== expected.length ||
    separatorCells.some((cell) => !/^:?-{2,}:?$/.test(cell))
  ) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.separator", "Hook table separator is missing or ambiguous."),
    ]);
  }
  if (lines[1] !== CANONICAL_SEPARATOR) operations.push({ kind: "normalize_separator" });

  const column = (name: string): number => headerCells.indexOf(normalizeHeaderName(name));
  const rawRows = lines.slice(2).filter((line) => line.length > 0).map((line) => splitGfmRow(line.trim(), 0));
  if (rawRows.some((cells) => cells.length !== expected.length)) {
    throw new FormatParseError("needs_input", [
      diagnostic("hook.column_count", "A Hook row does not contain exactly ten cells."),
    ]);
  }

  const existingIds = rawRows
    .map((cells) => cells[column("hook_id")]!.value)
    .filter((id) => id.length > 0);
  const duplicates = existingIds.filter((id, index) => existingIds.indexOf(id) !== index);
  if (duplicates.length > 0) {
    const duplicate = duplicates[0]!;
    throw new FormatParseError("invalid", [
      diagnostic("hook.duplicate_id", `Duplicate Hook id ${duplicate}.`, { recordId: duplicate }),
    ]);
  }
  if (existingIds.some((id) => !ID_RE.test(id))) {
    const id = existingIds.find((candidate) => !ID_RE.test(candidate))!;
    throw new FormatParseError("needs_input", [
      diagnostic("hook.id", `Hook id ${id} is not a canonical Hxxx id.`, { recordId: id }),
    ]);
  }
  let nextId = Math.max(0, ...existingIds.map((id) => Number(id.slice(1)))) + 1;

  const document = rawRows.map((cells, index): HookDocumentV1 => {
    const get = (name: string): string => cells[column(name)]!.value;
    let id = get("hook_id");
    if (id.length === 0) {
      id = `H${String(nextId).padStart(3, "0")}`;
      nextId += 1;
      operations.push({ kind: "assign_id", section: "pending_hooks", id, index });
    }
    const description = get("description");
    const type = get("type");
    const expectedPayoff = get("expectedPayoff");
    for (const [field, value] of [
      ["description", description],
      ["type", type],
      ["expectedPayoff", expectedPayoff],
    ] as const) {
      if (value.trim().length === 0) {
        throw new FormatParseError("needs_input", [
          diagnostic("hook.missing_content", `${field} for ${id} is missing.`, { recordId: id, field }),
        ]);
      }
    }
    const rawStatus = get("status");
    const status = rawStatus.toLowerCase();
    if (!STATUS_SET.has(status)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.status", `Hook ${id} has invalid status "${rawStatus}".`, {
          recordId: id,
          field: "status",
        }),
      ]);
    }
    if (status !== rawStatus) {
      operations.push({
        kind: "normalize_enum",
        recordId: id,
        field: "status",
        before: rawStatus,
        after: status,
      });
    }
    const rawPayoff = get("payoffTiming");
    const payoffTiming = rawPayoff.toLowerCase();
    if (!PAYOFF_SET.has(payoffTiming)) {
      throw new FormatParseError("needs_input", [
        diagnostic("hook.payoff_timing", `Hook ${id} has invalid payoffTiming "${rawPayoff}".`, {
          recordId: id,
          field: "payoffTiming",
        }),
      ]);
    }
    if (payoffTiming !== rawPayoff) {
      operations.push({
        kind: "normalize_enum",
        recordId: id,
        field: "payoffTiming",
        before: rawPayoff,
        after: payoffTiming,
      });
    }
    return {
      id,
      description,
      type,
      status: status as HookDocumentStatus,
      startChapter: parseTolerantInteger(get("startChapter"), "startChapter", id, operations),
      lastAdvancedChapter: parseTolerantInteger(
        get("lastAdvanced"),
        "lastAdvancedChapter",
        id,
        operations,
      ),
      expectedPayoff,
      payoffTiming: payoffTiming as HookPayoffTiming,
      coreHook: parseTolerantBoolean(get("coreHook"), id, operations),
      notes: get("notes"),
    };
  });

  return { document, operations };
}

function scanHookPartial(
  source: string,
): DeepPartial<readonly HookDocumentV1[]> | undefined {
  try {
    const lines = preprocessRepresentation(source).text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("|"));
    if (lines.length === 0) return undefined;

    const isSeparator = (line: string): boolean => {
      const cells = splitGfmRow(line, 0);
      return cells.length === HOOK_HEADERS.length && cells.every((cell) => /^:?-{2,}:?$/.test(cell.value));
    };
    const firstCells = splitGfmRow(lines[0]!, 0);
    let headers: string[];
    let rowStart: number;
    if (isSeparator(lines[0]!)) {
      headers = HOOK_HEADERS.map(normalizeHeaderName);
      rowStart = 1;
    } else {
      const candidates = firstCells.map((cell) => normalizeHeaderName(cell.value));
      const expected = HOOK_HEADERS.map(normalizeHeaderName);
      if (expected.every((name) => candidates.includes(name))) {
        headers = candidates;
        rowStart = isSeparator(lines[1] ?? "") ? 2 : 1;
      } else if (firstCells.length === HOOK_HEADERS.length) {
        headers = expected;
        rowStart = 0;
      } else {
        return undefined;
      }
    }
    const column = (name: string): number => headers.indexOf(normalizeHeaderName(name));
    const rows: DeepPartial<HookDocumentV1>[] = [];
    for (const line of lines.slice(rowStart)) {
      if (isSeparator(line)) continue;
      const cells = splitGfmRow(line, 0);
      if (cells.length !== HOOK_HEADERS.length) continue;
      const get = (name: string): string | undefined => {
        const index = column(name);
        return index >= 0 ? cells[index]?.value : undefined;
      };
      const status = get("status")?.toLowerCase();
      const payoffTiming = get("payoffTiming")?.toLowerCase();
      const id = get("hook_id");
      const description = get("description");
      const type = get("type");
      const startChapter = get("startChapter");
      const lastAdvancedChapter = get("lastAdvanced");
      const expectedPayoff = get("expectedPayoff");
      const coreHook = get("coreHook")?.toLowerCase();
      const notes = get("notes");
      rows.push({
        ...(id === undefined ? {} : { id }),
        ...(description === undefined ? {} : { description }),
        ...(type === undefined ? {} : { type }),
        ...(status && STATUS_SET.has(status) ? { status: status as HookDocumentStatus } : {}),
        ...(startChapter && /^\d+$/.test(startChapter) ? { startChapter: Number(startChapter) } : {}),
        ...(lastAdvancedChapter && /^\d+$/.test(lastAdvancedChapter)
          ? { lastAdvancedChapter: Number(lastAdvancedChapter) }
          : {}),
        ...(expectedPayoff === undefined ? {} : { expectedPayoff }),
        ...(payoffTiming && PAYOFF_SET.has(payoffTiming)
          ? { payoffTiming: payoffTiming as HookPayoffTiming }
          : {}),
        ...(coreHook && /^(?:true|yes|y|1)$/.test(coreHook)
          ? { coreHook: true }
          : coreHook && /^(?:false|no|n|0)$/.test(coreHook)
            ? { coreHook: false }
            : {}),
        ...(notes === undefined ? {} : { notes }),
      });
    }
    return rows;
  } catch {
    return undefined;
  }
}

export function repairHookDocument(source: string): SectionRepairResult<readonly HookDocumentV1[]> {
  let operations: readonly SectionRepairOperation[] = [];
  try {
    const scanned = tolerantHookScan(source);
    operations = scanned.operations;
    const canonical = serializeHookDocument(scanned.document);
    const parsed = parseHookDocument(canonical);
    if (
      JSON.stringify(hookNarrative(scanned.document)) !==
      JSON.stringify(hookNarrative(parsed.document))
    ) {
      throw new FormatParseError("invalid", [
        diagnostic("hook.content_conservation", "Hook repair would change narrative content."),
      ]);
    }
    return successfulRepairResult({
      source,
      canonical,
      document: parsed.document,
      sourceMap: parsed.sourceMap,
      operations,
    });
  } catch (error) {
    if (error instanceof FormatParseError) {
      return resultFromError<readonly HookDocumentV1[]>(
        source,
        error,
        operations,
        scanHookPartial(source),
      );
    }
    throw error;
  }
}

function hookNarrative(document: readonly HookDocumentV1[]): readonly string[] {
  return document.flatMap((hook) => [
    hook.description,
    hook.type,
    hook.expectedPayoff,
    hook.notes,
  ]);
}

export function collectHookNarrative(source: string): readonly string[] {
  const scanned = tolerantHookScan(source);
  return hookNarrative(scanned.document);
}

export function hookContentHash(source: string): string {
  return stableContentHash(source);
}
