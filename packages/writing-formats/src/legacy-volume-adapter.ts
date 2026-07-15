import type {
  BookBibleFormatSourceMap,
  SectionRepairResult,
  VolumeMapDocumentV1,
  VolumeMapVolumeV1,
} from "@muses/writing-contracts";
import {
  FormatParseError,
  diagnostic,
  resultFromError,
  stableContentHash,
} from "./common.js";
import {
  parseVolumeMapDocument,
  serializeVolumeMapDocument,
} from "./volume-map-codec.js";

type LegacyField =
  | "theme"
  | "emotionalArc"
  | "objective"
  | "keyResults"
  | "bridgePromise"
  | "irreversibleEvent";

const VOLUME_HEADING =
  /^\s{0,3}#{1,6}\s*(?:第\s*[一二三四五六七八九十百千万零〇两\d]+\s*卷|卷\s*[一二三四五六七八九十百千万零〇两\d]+|Volume\s+\d+|Vol\.?\s*\d+)\s*(?:[：:\-—]\s*)?(.*)$/iu;
const PACING_HEADING = /^\s{0,3}#{1,6}\s*(?:节奏原则|节奏规则|Pacing(?:\s+Rules?)?)\s*$/iu;

const FIELD_LABELS: ReadonlyArray<{
  readonly field: LegacyField;
  readonly body: string;
}> = [
  { field: "emotionalArc", body: "(?:情绪弧|情绪曲线|Emotional\\s+Arc)" },
  {
    field: "keyResults",
    body: "(?:关键结果\\s*\\d*|Key\\s+Results?\\s*\\d*|KRs?\\s*\\d*|OKR\\s*\\d*)",
  },
  { field: "objective", body: "(?:核心目标|目标|Objective)" },
  { field: "bridgePromise", body: "(?:桥接承诺|卷间承诺|Bridge\\s+Promise)" },
  { field: "irreversibleEvent", body: "(?:卷尾不可逆事件|不可逆事件|不可逆转折)" },
  { field: "theme", body: "(?:主题|Theme(?:\\s*/\\s*Tone)?)" },
];

function fieldLabel(line: string): { readonly field: LegacyField; readonly inline: string } | null {
  for (const candidate of FIELD_LABELS) {
    const heading = new RegExp(`^\\s{0,3}#{1,6}\\s*${candidate.body}\\s*$`, "iu");
    if (heading.test(line)) return { field: candidate.field, inline: "" };
    const inline = new RegExp(`^\\s*${candidate.body}\\s*[：:]\\s*(.*)$`, "iu").exec(line);
    if (inline) return { field: candidate.field, inline: inline[1] ?? "" };
  }
  return null;
}

function cleanBlock(lines: readonly string[]): string {
  const copy = [...lines];
  while (copy[0]?.trim() === "") copy.shift();
  while (copy.at(-1)?.trim() === "") copy.pop();
  return copy.join("\n");
}

function listValues(value: string): readonly string[] | null {
  const lines = value.split("\n").filter((line) => line.trim().length > 0);
  const items = lines.map((line) => /^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(line.trim())?.[1]);
  return items.every((item): item is string => typeof item === "string") ? items : null;
}

function parseLegacyVolume(
  block: readonly string[],
  index: number,
): VolumeMapVolumeV1 {
  const header = VOLUME_HEADING.exec(block[0] ?? "");
  if (!header) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.volume_header", "Legacy volume header cannot be identified."),
    ]);
  }
  const title = (header[1] ?? "").trim();
  if (!title) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.title", `Legacy volume ${index + 1} is missing a title.`, {
        volumeId: `V${String(index + 1).padStart(3, "0")}`,
        field: "title",
      }),
    ]);
  }

  const values = new Map<LegacyField, string>();
  const keyResultBlocks: string[] = [];
  let active: { readonly field: LegacyField; readonly lines: string[] } | null = null;
  const flush = (): void => {
    if (!active) return;
    const value = cleanBlock(active.lines);
    if (active.field === "keyResults") {
      keyResultBlocks.push(value);
      active = null;
      return;
    }
    if (values.has(active.field)) {
      throw new FormatParseError("invalid", [
        diagnostic("legacy.conflicting_field", `Legacy volume ${index + 1} repeats ${active.field}.`, {
          field: active.field,
        }),
      ]);
    }
    values.set(active.field, value);
    active = null;
  };

  for (const line of block.slice(1)) {
    const label = fieldLabel(line);
    if (label) {
      flush();
      active = { field: label.field, lines: label.inline ? [label.inline] : [] };
      continue;
    }
    if (!active) {
      if (line.trim().length > 0) {
        throw new FormatParseError("needs_input", [
          diagnostic("legacy.unmarked_text", `Legacy volume ${index + 1} contains unmarked prose.`),
        ]);
      }
      continue;
    }
    active.lines.push(line);
  }
  flush();

  const id = `V${String(index + 1).padStart(3, "0")}`;
  const required: readonly LegacyField[] = [
    "theme",
    "emotionalArc",
    "objective",
    "bridgePromise",
    "irreversibleEvent",
  ];
  for (const field of required) {
    if (!values.get(field)?.trim()) {
      throw new FormatParseError("needs_input", [
        diagnostic("legacy.missing_field", `Legacy volume ${index + 1} is missing ${field}.`, {
          volumeId: id,
          field,
        }),
      ]);
    }
  }
  let invalidKeyResultBlock = false;
  const keyResults = keyResultBlocks.flatMap((block) => {
    const listed = listValues(block);
    if (listed) return listed;
    return block.trim() && !block.includes("\n") ? [block.trim()] : [];
  });
  keyResultBlocks.forEach((block) => {
    if (!listValues(block) && (!block.trim() || block.includes("\n"))) invalidKeyResultBlock = true;
  });
  if (keyResults.length === 0 || invalidKeyResultBlock) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.key_results", `Legacy volume ${index + 1} key results are not uniquely list-shaped.`, {
        volumeId: id,
        field: "keyResults",
      }),
    ]);
  }
  return {
    id,
    title,
    theme: values.get("theme")!,
    emotionalArc: values.get("emotionalArc")!,
    objective: values.get("objective")!,
    keyResults,
    bridgePromise: values.get("bridgePromise")!,
    irreversibleEvent: values.get("irreversibleEvent")!,
  };
}

function parseLegacy(source: string): VolumeMapDocumentV1 {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const volumeStarts: number[] = [];
  let pacingStart = -1;
  lines.forEach((line, index) => {
    if (VOLUME_HEADING.test(line)) volumeStarts.push(index);
    else if (pacingStart < 0 && PACING_HEADING.test(line)) pacingStart = index;
  });
  if (volumeStarts.length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.no_volumes", "Legacy volume map has no recognizable volume headings."),
    ]);
  }
  if (volumeStarts[0] !== 0) {
    const preamble = lines.slice(0, volumeStarts[0]).some((line) => line.trim().length > 0);
    if (preamble) {
      throw new FormatParseError("needs_input", [
        diagnostic("legacy.preamble", "Legacy volume map has unassigned preamble prose."),
      ]);
    }
  }
  if (pacingStart < 0 || pacingStart < volumeStarts.at(-1)!) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.pacing", "Legacy volume map has no trailing pacing principles block."),
    ]);
  }

  const volumes = volumeStarts.map((start, index) => {
    const nextVolume = volumeStarts[index + 1] ?? pacingStart;
    return parseLegacyVolume(lines.slice(start, nextVolume), index);
  });
  const pacingText = cleanBlock(lines.slice(pacingStart + 1));
  const pacingPrinciples = listValues(pacingText);
  if (!pacingPrinciples || pacingPrinciples.length === 0) {
    throw new FormatParseError("needs_input", [
      diagnostic("legacy.pacing", "Legacy pacing principles are not uniquely list-shaped.", {
        field: "pacingPrinciples",
      }),
    ]);
  }
  return { volumes, pacingPrinciples };
}

export function adaptLegacyVolumeMap(source: string): SectionRepairResult<VolumeMapDocumentV1> {
  try {
    const document = parseLegacy(source);
    const canonical = serializeVolumeMapDocument(document);
    const parsed = parseVolumeMapDocument(canonical);
    return {
      status: "repaired",
      document: parsed.document,
      canonical,
      diagnostics: [],
      sourceMap: parsed.sourceMap,
      operations: [{ kind: "normalize_header" }],
      beforeHash: stableContentHash(source),
      afterHash: stableContentHash(canonical),
      originalSource: source,
    };
  } catch (error) {
    if (error instanceof FormatParseError) return resultFromError(source, error, []);
    throw error;
  }
}

export function emptyLegacySourceMap(): BookBibleFormatSourceMap {
  return { contentHash: stableContentHash(""), entries: [] };
}
