import type {
  BookBibleFormatSourceMap,
  BookBibleSemanticTarget,
  DeepPartial,
  SectionRepairOperation,
  SectionRepairResult,
  VolumeMapDocumentV1,
  VolumeMapField,
  VolumeMapVolumeV1,
} from "@muses/writing-contracts";
import {
  FormatParseError,
  diagnostic,
  preprocessRepresentation,
  resultFromError,
  scanLines,
  sourceRange,
  stableContentHash,
  successfulRepairResult,
} from "./common.js";
import type { ParsedFormatDocument } from "./hook-codec.js";

const VOLUME = "---VOLUME---";
const THEME = "---THEME---";
const EMOTIONAL_ARC = "---EMOTIONAL_ARC---";
const OBJECTIVE = "---OBJECTIVE---";
const KEY_RESULTS = "---KEY_RESULTS---";
const BRIDGE_PROMISE = "---BRIDGE_PROMISE---";
const IRREVERSIBLE_EVENT = "---IRREVERSIBLE_EVENT---";
const END_VOLUME = "---END_VOLUME---";
const PACING_PRINCIPLES = "---PACING_PRINCIPLES---";
const END_VOLUME_MAP = "---END_VOLUME_MAP---";

export const VOLUME_MAP_SENTINELS = [
  VOLUME,
  THEME,
  EMOTIONAL_ARC,
  OBJECTIVE,
  KEY_RESULTS,
  BRIDGE_PROMISE,
  IRREVERSIBLE_EVENT,
  END_VOLUME,
  PACING_PRINCIPLES,
  END_VOLUME_MAP,
] as const;

const SENTINEL_SET = new Set<string>(VOLUME_MAP_SENTINELS);
const ID_RE = /^V\d{3,}$/;

function isSentinel(line: string): boolean {
  return SENTINEL_SET.has(line);
}

function escapeSentinelLiteral(value: string): string {
  return value
    .split("\n")
    .map((line) => (/^\\*---[A-Z_]+---$/.test(line) && isSentinel(line.replace(/^\\+/, "")) ? `\\${line}` : line))
    .join("\n");
}

function unescapeSentinelLiteral(value: string): string {
  return value
    .split("\n")
    .map((line) => {
      if (!line.startsWith("\\")) return line;
      const candidate = line.slice(1).replace(/^\\+/, "");
      return isSentinel(candidate) ? line.slice(1) : line;
    })
    .join("\n");
}

function fieldTarget(volumeId: string, field: VolumeMapField): BookBibleSemanticTarget {
  return { section: "volume_map", volumeId, field };
}

function bodyBetween(
  source: string,
  lines: ReturnType<typeof scanLines>,
  cursor: number,
  expectedNext: string,
  details: { readonly volumeId?: string; readonly field: string },
): { readonly value: string; readonly from: number; readonly to: number; readonly next: number } {
  const startLine = lines[cursor];
  let next = cursor;
  while (next < lines.length && !isSentinel(lines[next]!.text)) next += 1;
  const found = lines[next]?.text;
  if (found !== expectedNext) {
    const duplicateOrConflict = found !== undefined && isSentinel(found);
    throw new FormatParseError(duplicateOrConflict ? "invalid" : "needs_input", [
      diagnostic(
        duplicateOrConflict ? "volume.field_conflict" : "volume.missing_marker",
        `${details.field} must be followed by ${expectedNext}${found ? `, found ${found}` : ""}.`,
        {
          field: details.field,
          ...(details.volumeId ? { volumeId: details.volumeId } : {}),
        },
      ),
    ]);
  }
  const from = startLine?.from ?? lines[next]!.from;
  const to = next > cursor ? lines[next - 1]!.to : from;
  const raw = next > cursor ? source.slice(from, to) : "";
  const value = unescapeSentinelLiteral(raw);
  if (value.trim().length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.missing_content", `${details.field} is missing narrative content.`, {
        field: details.field,
        ...(details.volumeId ? { volumeId: details.volumeId } : {}),
      }),
    ]);
  }
  return { value, from, to, next };
}

function parseListBody(
  source: string,
  lines: ReturnType<typeof scanLines>,
  cursor: number,
  expectedNext: string,
  details: { readonly volumeId?: string; readonly list: "keyResults" | "pacingPrinciples" },
): {
  readonly values: readonly string[];
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
  readonly next: number;
} {
  const values: string[] = [];
  const ranges: Array<{ from: number; to: number }> = [];
  let next = cursor;
  while (next < lines.length && !isSentinel(lines[next]!.text)) {
    const line = lines[next]!;
    const match = /^(\d+)\. (.+)$/.exec(line.text);
    if (!match || Number(match[1]) !== values.length + 1) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.list", `${details.list} must use sequential "N. value" lines.`, {
          field: details.list,
          ...(details.volumeId ? { volumeId: details.volumeId } : {}),
          range: sourceRange(source, line.from, line.to),
        }),
      ]);
    }
    const rawValue = match[2]!;
    const value = unescapeSentinelLiteral(rawValue);
    if (value.trim().length === 0) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.list_item", `${details.list} contains an empty item.`, {
          field: details.list,
          ...(details.volumeId ? { volumeId: details.volumeId } : {}),
        }),
      ]);
    }
    const valueOffset = line.text.indexOf(rawValue);
    values.push(value);
    ranges.push({ from: line.from + valueOffset, to: line.from + valueOffset + rawValue.length });
    next += 1;
  }
  if (lines[next]?.text !== expectedNext) {
    const found = lines[next]?.text;
    throw new FormatParseError(found && isSentinel(found) ? "invalid" : "needs_input", [
      diagnostic("volume.missing_marker", `${details.list} must be followed by ${expectedNext}.`, {
        field: details.list,
        ...(details.volumeId ? { volumeId: details.volumeId } : {}),
      }),
    ]);
  }
  if (values.length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.missing_content", `${details.list} must contain at least one item.`, {
        field: details.list,
        ...(details.volumeId ? { volumeId: details.volumeId } : {}),
      }),
    ]);
  }
  return { values, ranges, next };
}

function expectLine(
  lines: ReturnType<typeof scanLines>,
  cursor: number,
  expected: string,
  status: "needs_input" | "invalid" = "needs_input",
): number {
  if (lines[cursor]?.text !== expected) {
    throw new FormatParseError(status, [
      diagnostic("volume.marker", `Expected ${expected}, found ${lines[cursor]?.text ?? "end of input"}.`),
    ]);
  }
  return cursor + 1;
}

function parseVolumeMapCore(source: string): ParsedFormatDocument<VolumeMapDocumentV1> {
  const lines = scanLines(source);
  if (lines.length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.empty", "Volume map is empty."),
    ]);
  }
  const volumes: VolumeMapVolumeV1[] = [];
  const entries: BookBibleFormatSourceMap["entries"][number][] = [];
  const ids = new Set<string>();
  let cursor = 0;

  while (lines[cursor]?.text === VOLUME) {
    cursor += 1;
    const idLine = lines[cursor];
    const idMatch = idLine ? /^id: (.+)$/.exec(idLine.text) : null;
    if (!idLine || !idMatch || !ID_RE.test(idMatch[1]!)) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.id", "Each volume must start with a canonical Vxxx id line."),
      ]);
    }
    const id = idMatch[1]!;
    if (ids.has(id)) {
      throw new FormatParseError("invalid", [
        diagnostic("volume.duplicate_id", `Duplicate volume id ${id}.`, { volumeId: id }),
      ]);
    }
    ids.add(id);
    cursor += 1;

    const titleLine = lines[cursor];
    const titleMatch = titleLine ? /^title: (.+)$/.exec(titleLine.text) : null;
    if (!titleLine || !titleMatch || titleMatch[1]!.trim().length === 0) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.title", `Volume ${id} is missing a title.`, { volumeId: id, field: "title" }),
      ]);
    }
    const title = titleMatch[1]!;
    const titleFrom = titleLine.from + titleLine.text.indexOf(title);
    entries.push({
      target: fieldTarget(id, "title"),
      range: sourceRange(source, titleFrom, titleFrom + title.length),
    });
    cursor += 1;

    cursor = expectLine(lines, cursor, THEME, "invalid");
    const theme = bodyBetween(source, lines, cursor, EMOTIONAL_ARC, { volumeId: id, field: "theme" });
    entries.push({ target: fieldTarget(id, "theme"), range: sourceRange(source, theme.from, theme.to) });
    cursor = theme.next + 1;

    const emotionalArc = bodyBetween(source, lines, cursor, OBJECTIVE, {
      volumeId: id,
      field: "emotionalArc",
    });
    entries.push({
      target: fieldTarget(id, "emotionalArc"),
      range: sourceRange(source, emotionalArc.from, emotionalArc.to),
    });
    cursor = emotionalArc.next + 1;

    const objective = bodyBetween(source, lines, cursor, KEY_RESULTS, { volumeId: id, field: "objective" });
    entries.push({
      target: fieldTarget(id, "objective"),
      range: sourceRange(source, objective.from, objective.to),
    });
    cursor = objective.next + 1;

    const keyResults = parseListBody(source, lines, cursor, BRIDGE_PROMISE, {
      volumeId: id,
      list: "keyResults",
    });
    keyResults.ranges.forEach((range, index) => {
      entries.push({
        target: { section: "volume_map", volumeId: id, list: "keyResults", index },
        range: sourceRange(source, range.from, range.to),
      });
    });
    cursor = keyResults.next + 1;

    const bridgePromise = bodyBetween(source, lines, cursor, IRREVERSIBLE_EVENT, {
      volumeId: id,
      field: "bridgePromise",
    });
    entries.push({
      target: fieldTarget(id, "bridgePromise"),
      range: sourceRange(source, bridgePromise.from, bridgePromise.to),
    });
    cursor = bridgePromise.next + 1;

    const irreversibleEvent = bodyBetween(source, lines, cursor, END_VOLUME, {
      volumeId: id,
      field: "irreversibleEvent",
    });
    entries.push({
      target: fieldTarget(id, "irreversibleEvent"),
      range: sourceRange(source, irreversibleEvent.from, irreversibleEvent.to),
    });
    cursor = irreversibleEvent.next + 1;

    volumes.push({
      id,
      title,
      theme: theme.value,
      emotionalArc: emotionalArc.value,
      objective: objective.value,
      keyResults: keyResults.values,
      bridgePromise: bridgePromise.value,
      irreversibleEvent: irreversibleEvent.value,
    });
    if (lines[cursor]?.text === "") cursor += 1;
  }

  cursor = expectLine(lines, cursor, PACING_PRINCIPLES);
  const pacing = parseListBody(source, lines, cursor, END_VOLUME_MAP, {
    list: "pacingPrinciples",
  });
  pacing.ranges.forEach((range, index) => {
    entries.push({
      target: { section: "volume_map", list: "pacingPrinciples", index },
      range: sourceRange(source, range.from, range.to),
    });
  });
  cursor = pacing.next + 1;
  if (cursor !== lines.length) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.trailing_text", "Volume map contains text after ---END_VOLUME_MAP---."),
    ]);
  }

  return {
    document: { volumes, pacingPrinciples: pacing.values },
    sourceMap: { contentHash: stableContentHash(source), entries },
  };
}

function serializeList(items: readonly string[]): readonly string[] {
  return items.map((item, index) => {
    if (item.includes("\n")) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.list_item", "Numbered list items must stay on a single line."),
      ]);
    }
    return `${index + 1}. ${escapeSentinelLiteral(item)}`;
  });
}

function assertNarrative(value: string, field: string, volumeId?: string): void {
  if (value.trim().length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.missing_content", `${field} is missing narrative content.`, {
        field,
        ...(volumeId ? { volumeId } : {}),
      }),
    ]);
  }
}

export function serializeVolumeMapDocument(document: VolumeMapDocumentV1): string {
  const lines: string[] = [];
  const ids = new Set<string>();
  document.volumes.forEach((volume) => {
    if (!ID_RE.test(volume.id) || ids.has(volume.id)) {
      throw new FormatParseError("invalid", [
        diagnostic("volume.id", `Volume id ${volume.id} is invalid or duplicated.`, { volumeId: volume.id }),
      ]);
    }
    ids.add(volume.id);
    if (volume.title.includes("\n")) {
      throw new FormatParseError("needs_input", [
        diagnostic("volume.title", `title for ${volume.id} must stay on a single line.`, {
          volumeId: volume.id,
          field: "title",
        }),
      ]);
    }
    for (const [field, value] of [
      ["title", volume.title],
      ["theme", volume.theme],
      ["emotionalArc", volume.emotionalArc],
      ["objective", volume.objective],
      ["bridgePromise", volume.bridgePromise],
      ["irreversibleEvent", volume.irreversibleEvent],
    ] as const) assertNarrative(value, field, volume.id);
    if (volume.keyResults.length === 0) assertNarrative("", "keyResults", volume.id);
    volume.keyResults.forEach((item) => assertNarrative(item, "keyResults", volume.id));

    lines.push(
      VOLUME,
      `id: ${volume.id}`,
      `title: ${volume.title}`,
      THEME,
      escapeSentinelLiteral(volume.theme),
      EMOTIONAL_ARC,
      escapeSentinelLiteral(volume.emotionalArc),
      OBJECTIVE,
      escapeSentinelLiteral(volume.objective),
      KEY_RESULTS,
      ...serializeList(volume.keyResults),
      BRIDGE_PROMISE,
      escapeSentinelLiteral(volume.bridgePromise),
      IRREVERSIBLE_EVENT,
      escapeSentinelLiteral(volume.irreversibleEvent),
      END_VOLUME,
      "",
    );
  });
  if (document.pacingPrinciples.length === 0) assertNarrative("", "pacingPrinciples");
  document.pacingPrinciples.forEach((item) => assertNarrative(item, "pacingPrinciples"));
  lines.push(PACING_PRINCIPLES, ...serializeList(document.pacingPrinciples), END_VOLUME_MAP);
  return lines.join("\n");
}

export function parseVolumeMapDocument(source: string): ParsedFormatDocument<VolumeMapDocumentV1> {
  const parsed = parseVolumeMapCore(source);
  if (serializeVolumeMapDocument(parsed.document) !== source) {
    throw new FormatParseError("needs_input", [
      diagnostic("volume.noncanonical", "Volume map is parseable but not canonical sentinel v1."),
    ]);
  }
  return parsed;
}

function normalizeStructuralMarkerCase(
  lines: string[],
  operations: SectionRepairOperation[],
): void {
  const normalizeAt = (index: number, expected: string): boolean => {
    const line = lines[index];
    if (line === expected) return true;
    if (line?.toUpperCase() !== expected) return false;
    lines[index] = expected;
    operations.push({ kind: "normalize_marker", marker: expected });
    return true;
  };
  const findExpected = (start: number, expected: string): number => {
    const exact = lines.findIndex((line, index) => index >= start && line === expected);
    const index = exact >= 0
      ? exact
      : lines.findIndex((line, candidate) => candidate >= start && line.toUpperCase() === expected);
    if (index >= 0) normalizeAt(index, expected);
    return index;
  };

  let cursor = 0;
  while (normalizeAt(cursor, VOLUME)) {
    // id + title are the two fixed metadata lines after ---VOLUME---.
    cursor += 3;
    if (!normalizeAt(cursor, THEME)) return;
    cursor += 1;
    for (const expected of [
      EMOTIONAL_ARC,
      OBJECTIVE,
      KEY_RESULTS,
      BRIDGE_PROMISE,
      IRREVERSIBLE_EVENT,
      END_VOLUME,
    ]) {
      const found = findExpected(cursor, expected);
      if (found < 0) return;
      cursor = found + 1;
    }
    if (lines[cursor] === "") cursor += 1;
  }
  if (!normalizeAt(cursor, PACING_PRINCIPLES)) return;
  findExpected(cursor + 1, END_VOLUME_MAP);
}

function normalizeVolumeRepresentation(source: string): {
  readonly text: string;
  readonly operations: readonly SectionRepairOperation[];
} {
  const preprocessed = preprocessRepresentation(source);
  const operations: SectionRepairOperation[] = [...preprocessed.operations];
  let lines = preprocessed.text.split("\n");
  const originalLineCount = lines.length;
  while (lines[0] === "") lines.shift();
  while (lines.at(-1) === "") lines.pop();
  if (
    lines.length !== originalLineCount &&
    !operations.some((operation) => operation.kind === "normalize_newlines")
  ) {
    operations.push({ kind: "normalize_newlines" });
  }

  lines = lines.map((line) => {
    if (/^id\s*:/i.test(line) && !/^id: /.test(line)) {
      operations.push({ kind: "normalize_header" });
      return `id: ${line.replace(/^id\s*:\s*/i, "")}`;
    }
    if (/^title\s*:/i.test(line) && !/^title: /.test(line)) {
      operations.push({ kind: "normalize_header" });
      return `title: ${line.replace(/^title\s*:\s*/i, "")}`;
    }
    return line;
  });
  normalizeStructuralMarkerCase(lines, operations);

  const withVolumeEnds: string[] = [];
  for (const line of lines) {
    if ((line === VOLUME || line === PACING_PRINCIPLES) && withVolumeEnds.includes(VOLUME)) {
      const previousBoundary = [...withVolumeEnds].reverse().find((candidate) => isSentinel(candidate));
      if (previousBoundary === IRREVERSIBLE_EVENT) {
        if (withVolumeEnds.at(-1) === "") {
          throw new FormatParseError("needs_input", [
            diagnostic(
              "volume.ambiguous_end_marker",
              "Cannot place a missing ---END_VOLUME--- without guessing whether the blank line belongs to narrative.",
            ),
          ]);
        }
        withVolumeEnds.push(END_VOLUME, "");
        operations.push({ kind: "insert_end_marker", marker: END_VOLUME });
      }
    }
    withVolumeEnds.push(line);
  }
  lines = withVolumeEnds;

  if (lines.at(-1) !== END_VOLUME_MAP && lines.includes(PACING_PRINCIPLES)) {
    lines.push(END_VOLUME_MAP);
    operations.push({ kind: "insert_end_marker", marker: END_VOLUME_MAP });
  }

  const existingIds = lines
    .filter((line) => /^id: /.test(line))
    .map((line) => line.slice(4))
    .filter(Boolean);
  const duplicate = existingIds.find((id, index) => existingIds.indexOf(id) !== index);
  if (duplicate) {
    throw new FormatParseError("invalid", [
      diagnostic("volume.duplicate_id", `Duplicate volume id ${duplicate}.`, { volumeId: duplicate }),
    ]);
  }
  if (existingIds.some((id) => !ID_RE.test(id))) {
    const invalid = existingIds.find((id) => !ID_RE.test(id))!;
    throw new FormatParseError("needs_input", [
      diagnostic("volume.id", `Volume id ${invalid} is not a canonical Vxxx id.`, { volumeId: invalid }),
    ]);
  }
  let nextId = Math.max(0, ...existingIds.map((id) => Number(id.slice(1)))) + 1;
  let volumeIndex = -1;
  lines = lines.map((line) => {
    if (line === VOLUME) volumeIndex += 1;
    if (line === "id: ") {
      const id = `V${String(nextId).padStart(3, "0")}`;
      nextId += 1;
      operations.push({ kind: "assign_id", section: "volume_map", id, index: volumeIndex });
      return `id: ${id}`;
    }
    return line;
  });

  let list: "keyResults" | "pacingPrinciples" | null = null;
  let listIndex = 0;
  lines = lines.map((line) => {
    if (line === KEY_RESULTS) {
      list = "keyResults";
      listIndex = 0;
      return line;
    }
    if (line === PACING_PRINCIPLES) {
      list = "pacingPrinciples";
      listIndex = 0;
      return line;
    }
    if (isSentinel(line)) {
      list = null;
      return line;
    }
    if (list) {
      const match = /^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(line);
      if (match) {
        listIndex += 1;
        const canonical = `${listIndex}. ${match[1]!}`;
        if (canonical !== line) operations.push({ kind: "normalize_list_marker", index: listIndex - 1 });
        return canonical;
      }
    }
    return line;
  });

  return { text: lines.join("\n"), operations };
}

function scanVolumeMapPartial(
  source: string,
): DeepPartial<VolumeMapDocumentV1> | undefined {
  try {
    const lines = preprocessRepresentation(source).text.split("\n");
    const marker = (line: string): string | null => {
      if (line.startsWith("\\")) return null;
      const candidate = line.toUpperCase();
      return SENTINEL_SET.has(candidate) ? candidate : null;
    };
    const volumeStarts = lines
      .map((line, index) => (marker(line) === VOLUME ? index : -1))
      .filter((index) => index >= 0);
    const pacingStart = lines.findIndex((line) => marker(line) === PACING_PRINCIPLES);
    if (volumeStarts.length === 0 && pacingStart < 0) return undefined;

    const readProse = (start: number, end: number, expected: string): string | undefined => {
      const markerIndex = lines.findIndex(
        (line, index) => index >= start && index < end && marker(line) === expected,
      );
      if (markerIndex < 0) return undefined;
      let next = markerIndex + 1;
      while (next < end && marker(lines[next]!) === null) next += 1;
      return unescapeSentinelLiteral(lines.slice(markerIndex + 1, next).join("\n"));
    };
    const readList = (start: number, end: number, expected: string): readonly string[] | undefined => {
      const markerIndex = lines.findIndex(
        (line, index) => index >= start && index < end && marker(line) === expected,
      );
      if (markerIndex < 0) return undefined;
      const values: string[] = [];
      for (let index = markerIndex + 1; index < end && marker(lines[index]!) === null; index += 1) {
        const match = /^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(lines[index]!);
        if (match) values.push(unescapeSentinelLiteral(match[1]!));
      }
      return values;
    };

    const volumes = volumeStarts.map((start, index): DeepPartial<VolumeMapVolumeV1> => {
      const end = volumeStarts[index + 1] ?? (pacingStart >= 0 ? pacingStart : lines.length);
      const id = /^id\s*:\s*(.*)$/i.exec(lines[start + 1] ?? "")?.[1];
      const title = /^title\s*:\s*(.*)$/i.exec(lines[start + 2] ?? "")?.[1];
      const theme = readProse(start, end, THEME);
      const emotionalArc = readProse(start, end, EMOTIONAL_ARC);
      const objective = readProse(start, end, OBJECTIVE);
      const keyResults = readList(start, end, KEY_RESULTS);
      const bridgePromise = readProse(start, end, BRIDGE_PROMISE);
      const irreversibleEvent = readProse(start, end, IRREVERSIBLE_EVENT);
      return {
        ...(id === undefined ? {} : { id }),
        ...(title === undefined ? {} : { title }),
        ...(theme === undefined ? {} : { theme }),
        ...(emotionalArc === undefined ? {} : { emotionalArc }),
        ...(objective === undefined ? {} : { objective }),
        ...(keyResults === undefined ? {} : { keyResults }),
        ...(bridgePromise === undefined ? {} : { bridgePromise }),
        ...(irreversibleEvent === undefined ? {} : { irreversibleEvent }),
      };
    });
    const pacingPrinciples = pacingStart >= 0
      ? readList(pacingStart, lines.length, PACING_PRINCIPLES)
      : undefined;
    return {
      volumes,
      ...(pacingPrinciples === undefined ? {} : { pacingPrinciples }),
    };
  } catch {
    return undefined;
  }
}

export function repairVolumeMapDocument(source: string): SectionRepairResult<VolumeMapDocumentV1> {
  let operations: SectionRepairOperation[] = [];
  try {
    const normalized = normalizeVolumeRepresentation(source);
    operations = [...normalized.operations];
    const parsed = parseVolumeMapCore(normalized.text);
    const canonical = serializeVolumeMapDocument(parsed.document);
    if (
      normalized.text !== canonical &&
      !operations.some((operation) => operation.kind === "normalize_newlines")
    ) {
      operations.push({ kind: "normalize_newlines" });
    }
    const canonicalParsed = parseVolumeMapDocument(canonical);
    if (
      JSON.stringify(volumeMapNarrative(parsed.document)) !==
      JSON.stringify(volumeMapNarrative(canonicalParsed.document))
    ) {
      throw new FormatParseError("invalid", [
        diagnostic("volume.content_conservation", "Volume-map repair would change narrative content."),
      ]);
    }
    return successfulRepairResult({
      source,
      canonical,
      document: canonicalParsed.document,
      sourceMap: canonicalParsed.sourceMap,
      operations,
    });
  } catch (error) {
    if (error instanceof FormatParseError) {
      return resultFromError<VolumeMapDocumentV1>(
        source,
        error,
        operations,
        scanVolumeMapPartial(source),
      );
    }
    throw error;
  }
}

function volumeMapNarrative(document: VolumeMapDocumentV1): readonly string[] {
  return [
    ...document.volumes.flatMap((volume) => [
      volume.title,
      volume.theme,
      volume.emotionalArc,
      volume.objective,
      ...volume.keyResults,
      volume.bridgePromise,
      volume.irreversibleEvent,
    ]),
    ...document.pacingPrinciples,
  ];
}

export function collectVolumeMapNarrative(source: string): readonly string[] {
  const normalized = normalizeVolumeRepresentation(source);
  const parsed = parseVolumeMapCore(normalized.text);
  return volumeMapNarrative(parsed.document);
}
