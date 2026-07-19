import type {
  BookBibleFormatSourceMap,
  DeepPartial,
  FormatDiagnostic,
  FormatSourceRange,
  SectionRepairOperation,
  SectionRepairResult,
} from "@muses/writing-contracts";

export class FormatParseError extends Error {
  readonly status: "needs_input" | "invalid";
  readonly diagnostics: readonly FormatDiagnostic[];

  constructor(
    status: "needs_input" | "invalid",
    diagnostics: readonly FormatDiagnostic[],
  ) {
    super(diagnostics.map((diagnostic) => diagnostic.message).join("; "));
    this.name = "FormatParseError";
    this.status = status;
    this.diagnostics = diagnostics;
  }
}

export interface ScannedLine {
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly line: number;
}

export function scanLines(source: string): ScannedLine[] {
  if (source.length === 0) return [];
  const lines: ScannedLine[] = [];
  let from = 0;
  let line = 1;
  while (from <= source.length) {
    const newline = source.indexOf("\n", from);
    if (newline < 0) {
      lines.push({ text: source.slice(from), from, to: source.length, line });
      break;
    }
    lines.push({ text: source.slice(from, newline), from, to: newline, line });
    from = newline + 1;
    line += 1;
    if (from === source.length) {
      lines.push({ text: "", from, to: from, line });
      break;
    }
  }
  return lines;
}

export function sourceRange(
  source: string,
  from: number,
  to: number,
): FormatSourceRange {
  const prefix = source.slice(0, from);
  const lastNewline = prefix.lastIndexOf("\n");
  return {
    from,
    to,
    line: prefix.split("\n").length,
    column: from - lastNewline,
  };
}

export function stableContentHash(source: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= BigInt(source.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
}

export function preprocessRepresentation(source: string): {
  readonly text: string;
  readonly operations: SectionRepairOperation[];
} {
  let text = source;
  const operations: SectionRepairOperation[] = [];
  if (text.startsWith("\uFEFF")) {
    text = text.slice(1);
    operations.push({ kind: "remove_bom" });
  }
  if (/\r/.test(text)) {
    text = text.replace(/\r\n?/g, "\n");
    operations.push({ kind: "normalize_newlines" });
  }

  const lines = text.split("\n");
  const first = lines[0]?.trim() ?? "";
  const last = lines.at(-1)?.trim() ?? "";
  if (/^```[^`]*$/.test(first) && last === "```" && lines.length >= 2) {
    text = lines.slice(1, -1).join("\n");
    operations.push({ kind: "remove_code_fence" });
  }

  return { text, operations };
}

export function resultFromError<T>(
  source: string,
  error: FormatParseError,
  operations: readonly SectionRepairOperation[],
  partialDocument?: DeepPartial<T>,
  sourceMap?: BookBibleFormatSourceMap,
): SectionRepairResult<T> {
  const beforeHash = stableContentHash(source);
  return {
    status: error.status,
    diagnostics: error.diagnostics,
    sourceMap: sourceMap ?? { contentHash: beforeHash, entries: [] },
    operations,
    beforeHash,
    afterHash: beforeHash,
    ...(partialDocument === undefined ? {} : { partialDocument }),
    originalSource: source,
  };
}

export function successfulRepairResult<T>(input: {
  readonly source: string;
  readonly canonical: string;
  readonly document: T;
  readonly sourceMap: BookBibleFormatSourceMap;
  readonly operations: readonly SectionRepairOperation[];
}): SectionRepairResult<T> {
  const beforeHash = stableContentHash(input.source);
  const afterHash = stableContentHash(input.canonical);
  const valid = input.source === input.canonical && input.operations.length === 0;
  const common = {
    document: input.document,
    canonical: input.canonical,
    diagnostics: [],
    sourceMap: input.sourceMap,
    operations: input.operations,
    beforeHash,
    afterHash,
  };
  if (valid) return { status: "valid", ...common };
  return { status: "repaired", ...common, originalSource: input.source };
}

export function diagnostic(
  code: string,
  message: string,
  details: Omit<FormatDiagnostic, "code" | "message"> = {},
): FormatDiagnostic {
  return { code, message, ...details };
}
