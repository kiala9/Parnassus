/**
 * P9 Writer — pure read-only Codex tools (search_codex / read_codex_entry).
 * Bind entries + atChapter at construction. Fail-closed visibility before
 * any query match or payload emission.
 */
import type { Tool } from "@earendil-works/pi-ai";
import type { CodexEntry, CodexKind } from "@muses/writing-contracts";
import { CodexKindSchema } from "@muses/writing-contracts";
import { isCodexRevealed } from "./codex-select.js";

export const CODEX_SEARCH_DEFAULT_LIMIT = 10;
export const CODEX_SEARCH_MAX_LIMIT = 20;

const KIND_ORDER = CodexKindSchema.options;

export interface CodexReadToolResult {
  readonly ok: boolean;
  readonly content: string;
  readonly data?: unknown;
  readonly error?: {
    readonly code: string;
    readonly message: string;
    readonly retryable?: boolean;
  };
}

export interface CodexReadTools {
  readonly tools: readonly Tool[];
  /** Deterministic executor — suitable for AgentToolHost.executeTool. */
  readonly execute: (name: string, args: unknown) => CodexReadToolResult;
}

export interface CreateCodexReadToolsArgs {
  readonly entries: readonly CodexEntry[];
  readonly atChapter: number;
}

/** Sanitized entry shape returned to the model (no unknownInfo / no hidden secrets). */
export type SanitizedCodexEntry = {
  readonly id: string;
  readonly kind: CodexKind;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly status: CodexEntry["status"];
  readonly description?: string;
  readonly notes?: string;
  readonly revealChapter?: number;
  readonly visibilityRange?: readonly [number, number];
  readonly data: unknown;
};

export interface CodexSearchHit {
  readonly id: string;
  readonly kind: CodexKind;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
}

export interface CodexSearchResultData {
  readonly hits: readonly CodexSearchHit[];
  readonly nextCursor?: string;
  readonly limit: number;
  readonly atChapter: number;
}

export function createCodexReadTools(
  args: CreateCodexReadToolsArgs,
): CodexReadTools {
  const { entries, atChapter } = args;

  return {
    tools: [SEARCH_CODEX_TOOL, READ_CODEX_ENTRY_TOOL],
    execute: (name, toolArgs) => {
      if (name === "search_codex") {
        return executeSearch(entries, atChapter, toolArgs);
      }
      if (name === "read_codex_entry") {
        return executeRead(entries, atChapter, toolArgs);
      }
      return fail("unknown_tool", `unknown Codex read tool: ${name}`);
    },
  };
}

function executeSearch(
  entries: readonly CodexEntry[],
  atChapter: number,
  args: unknown,
): CodexReadToolResult {
  const parsed = parseSearchArgs(args);
  if (!parsed.ok) return fail("invalid_args", parsed.error);

  const { query, kinds, cursor, limit } = parsed;
  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return fail("invalid_args", "search_codex query must contain at least one token");
  }

  let offset = 0;
  if (cursor !== undefined) {
    const decoded = decodeCursor(cursor);
    if (!decoded.ok) return fail("invalid_cursor", decoded.error);
    offset = decoded.offset;
  }

  const visible = listVisibleSorted(entries, atChapter, kinds);
  const matched = visible.filter((entry) =>
    tokens.every((token) => searchableText(entry).includes(token)),
  );

  if (offset < 0 || offset > matched.length) {
    return fail("invalid_cursor", `cursor offset ${offset} out of range`);
  }

  const page = matched.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const data: CodexSearchResultData = {
    hits: page.map(toSearchHit),
    ...(nextOffset < matched.length ? { nextCursor: encodeCursor(nextOffset) } : {}),
    limit,
    atChapter,
  };

  return ok(data, renderSearchContent(data));
}

function executeRead(
  entries: readonly CodexEntry[],
  atChapter: number,
  args: unknown,
): CodexReadToolResult {
  const parsed = parseReadArgs(args);
  if (!parsed.ok) return fail("invalid_args", parsed.error);

  const entry = entries.find((e) => e.id === parsed.id);
  if (!entry) {
    return fail("not_found", `codex entry not found: ${parsed.id}`);
  }
  if (!isEntryVisible(entry, atChapter)) {
    return fail("hidden", `codex entry hidden at chapter ${atChapter}: ${parsed.id}`);
  }

  const sanitized = sanitizeEntry(entry);
  return ok(sanitized, renderReadContent(sanitized));
}

function isEntryVisible(entry: CodexEntry, atChapter: number): boolean {
  if (entry.status === "archived") return false;
  if (!isCodexRevealed(entry, atChapter)) return false;
  if (entry.kind === "secret") {
    if (entry.data.status !== "revealed") return false;
    if (
      entry.data.revealChapter != null &&
      entry.data.revealChapter > atChapter
    ) {
      return false;
    }
  }
  return true;
}

function listVisibleSorted(
  entries: readonly CodexEntry[],
  atChapter: number,
  kinds: readonly CodexKind[] | undefined,
): CodexEntry[] {
  const kindSet = kinds && kinds.length > 0 ? new Set(kinds) : null;
  const visible = entries.filter((entry) => {
    if (kindSet && !kindSet.has(entry.kind)) return false;
    return isEntryVisible(entry, atChapter);
  });
  return visible.sort(compareEntries);
}

function compareEntries(a: CodexEntry, b: CodexEntry): number {
  const ka = KIND_ORDER.indexOf(a.kind);
  const kb = KIND_ORDER.indexOf(b.kind);
  if (ka !== kb) return ka - kb;
  return a.id.localeCompare(b.id);
}

/**
 * Build searchable haystack from visible fields only.
 * Never includes character.unknownInfo or unrevealed secret bodies
 * (unrevealed secrets are excluded before this runs).
 */
function searchableText(entry: CodexEntry): string {
  const parts: string[] = [
    entry.id,
    entry.name,
    ...entry.aliases,
    ...entry.tags,
    entry.description ?? "",
    entry.notes ?? "",
  ];

  switch (entry.kind) {
    case "character": {
      const d = entry.data;
      parts.push(
        d.role,
        d.contrastDetail ?? "",
        d.motivation?.surface ?? "",
        d.motivation?.hidden ?? "",
        ...(d.weaknesses ?? []),
        ...(d.blindSpots ?? []),
        ...(d.quirkAllowlist ?? []),
        ...(d.signatureTics ?? []),
        ...(d.behavioralConstraints ?? []),
        d.legacyRoleContent ?? "",
        d.currentLocation ?? "",
        d.currentState ?? "",
        ...d.knownInfo,
        // deliberately omit unknownInfo
      );
      break;
    }
    case "world_rule": {
      const d = entry.data;
      parts.push(
        d.ruleType,
        d.scope,
        ...d.constraints,
        ...(d.forbiddenAbilities ?? []),
        d.raw ?? "",
      );
      break;
    }
    case "cheat": {
      const d = entry.data;
      parts.push(
        d.cheatType,
        ...d.abilities,
        ...d.usageConstraints,
        ...(d.sideEffects ?? []),
        d.progress ?? "",
      );
      break;
    }
    case "hook": {
      const d = entry.data;
      parts.push(
        d.description,
        d.type,
        d.expectedPayoff ?? "",
        d.payoffTiming ?? "",
        d.notes ?? "",
        d.hookStatus ?? "",
        ...(d.dependsOn ?? []),
      );
      break;
    }
    case "secret": {
      const d = entry.data;
      parts.push(d.text, d.secretKind, d.status, d.revealSchedule ?? "");
      for (const clue of d.clues) parts.push(clue.text, clue.id);
      break;
    }
    case "glossary": {
      const d = entry.data;
      for (const [k, v] of Object.entries(d.fields)) {
        parts.push(k, v);
      }
      break;
    }
  }

  return parts.join("\n").toLowerCase();
}

function sanitizeEntry(entry: CodexEntry): SanitizedCodexEntry {
  const base = {
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    aliases: entry.aliases,
    tags: entry.tags,
    status: entry.status,
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
    ...(entry.revealChapter !== undefined
      ? { revealChapter: entry.revealChapter }
      : {}),
    ...(entry.visibilityRange !== undefined
      ? { visibilityRange: entry.visibilityRange }
      : {}),
  };

  if (entry.kind === "character") {
    const { unknownInfo: _omit, ...rest } = entry.data;
    return { ...base, data: rest };
  }
  return { ...base, data: entry.data };
}

function toSearchHit(entry: CodexEntry): CodexSearchHit {
  return {
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    aliases: entry.aliases,
    tags: entry.tags,
  };
}

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/u)
    .map((t) => t.trim())
    .filter(Boolean);
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), "utf8").toString("base64url");
}

function decodeCursor(
  cursor: string,
): { ok: true; offset: number } | { ok: false; error: string } {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as { o?: unknown }).o !== "number" ||
      !Number.isInteger((parsed as { o: number }).o) ||
      (parsed as { o: number }).o < 0
    ) {
      return { ok: false, error: `invalid cursor payload: ${cursor}` };
    }
    return { ok: true, offset: (parsed as { o: number }).o };
  } catch {
    return { ok: false, error: `invalid cursor encoding: ${cursor}` };
  }
}

function parseSearchArgs(args: unknown):
  | {
      ok: true;
      query: string;
      kinds: CodexKind[] | undefined;
      cursor: string | undefined;
      limit: number;
    }
  | { ok: false; error: string } {
  if (!isRecord(args)) {
    return { ok: false, error: "search_codex args must be an object" };
  }
  if (typeof args.query !== "string") {
    return { ok: false, error: "search_codex query must be a string" };
  }

  let kinds: CodexKind[] | undefined;
  if (args.kinds !== undefined) {
    if (!Array.isArray(args.kinds)) {
      return { ok: false, error: "search_codex kinds must be an array" };
    }
    kinds = [];
    for (const k of args.kinds) {
      const parsed = CodexKindSchema.safeParse(k);
      if (!parsed.success) {
        return { ok: false, error: `search_codex unknown kind: ${String(k)}` };
      }
      kinds.push(parsed.data);
    }
  }

  if (args.cursor !== undefined && typeof args.cursor !== "string") {
    return { ok: false, error: "search_codex cursor must be a string" };
  }

  let limit = CODEX_SEARCH_DEFAULT_LIMIT;
  if (args.limit !== undefined) {
    if (typeof args.limit !== "number" || !Number.isInteger(args.limit)) {
      return { ok: false, error: "search_codex limit must be an integer" };
    }
    if (args.limit < 1) {
      return { ok: false, error: "search_codex limit must be ≥ 1" };
    }
    if (args.limit > CODEX_SEARCH_MAX_LIMIT) {
      return {
        ok: false,
        error: `search_codex limit ${args.limit} exceeds max ${CODEX_SEARCH_MAX_LIMIT}`,
      };
    }
    limit = args.limit;
  }

  return {
    ok: true,
    query: args.query,
    kinds,
    cursor: typeof args.cursor === "string" ? args.cursor : undefined,
    limit,
  };
}

function parseReadArgs(
  args: unknown,
): { ok: true; id: string } | { ok: false; error: string } {
  if (!isRecord(args)) {
    return { ok: false, error: "read_codex_entry args must be an object" };
  }
  if (typeof args.id !== "string" || args.id.trim().length === 0) {
    return { ok: false, error: "read_codex_entry id must be a non-empty string" };
  }
  return { ok: true, id: args.id };
}

function ok(data: unknown, content: string): CodexReadToolResult {
  return { ok: true, content, data };
}

function fail(code: string, message: string): CodexReadToolResult {
  return {
    ok: false,
    content: `ERROR: ${message}`,
    error: { code, message, retryable: false },
  };
}

function renderSearchContent(data: CodexSearchResultData): string {
  const lines = [
    `[search_codex hits=${data.hits.length} limit=${data.limit} atChapter=${data.atChapter}${
      data.nextCursor ? ` nextCursor=${data.nextCursor}` : " complete=true"
    }]`,
    ...data.hits.map(
      (h) => `- ${h.kind} ${h.id} ${h.name}${h.aliases.length ? ` aliases=${h.aliases.join(",")}` : ""}`,
    ),
  ];
  return lines.join("\n");
}

function renderReadContent(entry: SanitizedCodexEntry): string {
  return [
    `[read_codex_entry id=${entry.id} kind=${entry.kind}]`,
    JSON.stringify(entry, null, 2),
  ].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objectSchema(
  properties: Record<string, unknown>,
  required: readonly string[],
): Tool["parameters"] {
  return {
    type: "object",
    properties,
    required: [...required],
    additionalProperties: false,
  } as unknown as Tool["parameters"];
}

const SEARCH_CODEX_TOOL: Tool = {
  name: "search_codex",
  description:
    "在当前章节可见的 Codex 条目中按关键词 AND 搜索。返回分页命中（id/kind/name）；用 nextCursor 继续翻页。limit 默认 10，最大 20。",
  parameters: objectSchema(
    {
      query: {
        type: "string",
        description: "空格分词；所有 token 都必须命中（AND）",
      },
      kinds: {
        type: "array",
        items: { type: "string", enum: [...KIND_ORDER] },
        description: "可选 kind 过滤",
      },
      cursor: {
        type: "string",
        description: "上一页返回的 opaque nextCursor；首页省略",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: CODEX_SEARCH_MAX_LIMIT,
        description: `每页条数，默认 ${CODEX_SEARCH_DEFAULT_LIMIT}，硬上限 ${CODEX_SEARCH_MAX_LIMIT}`,
      },
    },
    ["query"],
  ),
};

const READ_CODEX_ENTRY_TOOL: Tool = {
  name: "read_codex_entry",
  description:
    "按 id 读取一条当前章节可见的 Codex 条目（已脱敏：不含 character.unknownInfo；未揭晓 secret 不可读）。",
  parameters: objectSchema(
    {
      id: {
        type: "string",
        description: "Codex entry id（如 codex:character:…）",
      },
    },
    ["id"],
  ),
};
