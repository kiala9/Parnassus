/**
 * P9·Architect-c — pure V1 foundation → desired CodexEntryInput[] builder.
 * Migrates roles, bookRules, pendingHooks only (storyFrame stays outside).
 */
import type {
  CodexEntryInput,
  FoundationDraftV1,
} from "@muses/writing-contracts";
import { parsePendingHooksTable } from "../architect/pending-hooks-parser.js";
import { parseRoles, protagonistName } from "../memory/bible.js";

export class ArchitectV1FinalizationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ArchitectV1FinalizationError";
    this.code = code;
  }
}

/** Deterministic slug for stable codex ids across reruns. */
export function stableSlug(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const slug = trimmed
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fff\-]+/gi, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) {
    throw new ArchitectV1FinalizationError(
      "empty_slug",
      `cannot form stable id from name ${JSON.stringify(name)}`,
    );
  }
  return slug;
}

/**
 * Extract protagonist.behavioralConstraints list from structured V1 bookRules YAML.
 */
export function extractProtagonistBehavioralConstraints(
  bookRules: string,
): string[] {
  const text = bookRules.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const protagonistLine = lines.findIndex((line) => /^\s*protagonist:\s*$/.test(line));
  if (protagonistLine < 0) return [];

  const parentIndent = /^\s*/.exec(lines[protagonistLine]!)?.[0].length ?? 0;
  const body: string[] = [];
  for (let index = protagonistLine + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "" || line.trim() === "---") {
      body.push(line);
      continue;
    }
    const indent = /^\s*/.exec(line)?.[0].length ?? 0;
    if (indent <= parentIndent) break;
    body.push(line);
  }
  const after = body.join("\n");
  // Inline array: behavioralConstraints: [a, b, c]
  const inline = /^\s*behavioralConstraints:\s*\[([^\]]*)\]/m.exec(after);
  if (inline) {
    return inline[1]!
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  // Block sequence:
  // behavioralConstraints:
  //   - a
  //   - b
  const block = /^\s*behavioralConstraints:\s*\n((?:\s*-\s+.+\n?)*)/m.exec(
    after,
  );
  if (block) {
    return block[1]!
      .split("\n")
      .map((line) => line.replace(/^\s*-\s+/, "").trim())
      .filter(Boolean);
  }
  return [];
}

function hasExplicitGenreOrProhibitions(bookRules: string): boolean {
  return (
    /^\s*genreLock:/m.test(bookRules) || /^\s*prohibitions:/m.test(bookRules)
  );
}

function extractListField(bookRules: string, field: string): string[] {
  const re = new RegExp(
    `^\\s*${field}:\\s*\\[([^\\]]*)\\]`,
    "m",
  );
  const m = re.exec(bookRules);
  if (!m) return [];
  return m[1]!
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function extractProhibitions(bookRules: string): string[] {
  const block = /^\s*prohibitions:\s*\n((?:\s*-\s+.+\n?)*)/m.exec(bookRules);
  if (block) {
    return block[1]!
      .split("\n")
      .map((line) => line.replace(/^\s*-\s+/, "").trim())
      .filter(Boolean);
  }
  return extractListField(bookRules, "prohibitions");
}

/**
 * Build desired Codex entries from V1 draft (roles + bookRules + pendingHooks).
 * Fail-closed on duplicate stable ids or unparseable required structures.
 */
export function buildArchitectV1DesiredEntries(
  draft: FoundationDraftV1,
): CodexEntryInput[] {
  const normalizedRoles = draft.roles.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstMarker = normalizedRoles.search(/^---ROLE---\s*$/m);
  const markerCount = normalizedRoles.match(/^---ROLE---\s*$/gm)?.length ?? 0;
  if (
    normalizedRoles.trim().length > 0 &&
    (firstMarker < 0 || normalizedRoles.slice(0, firstMarker).trim().length > 0)
  ) {
    throw new ArchitectV1FinalizationError(
      "unparseable_roles",
      "roles section contains content outside a ---ROLE--- block",
    );
  }

  const roles = parseRoles(draft.roles);
  if (roles.length !== markerCount) {
    throw new ArchitectV1FinalizationError(
      "unparseable_roles",
      `roles parser preserved ${roles.length} of ${markerCount} ---ROLE--- blocks`,
    );
  }

  const protag = protagonistName(draft.bookRules);
  const protagConstraints = extractProtagonistBehavioralConstraints(
    draft.bookRules,
  );

  const entries: CodexEntryInput[] = [];
  const seen = new Set<string>();

  const claim = (id: string) => {
    if (seen.has(id)) {
      throw new ArchitectV1FinalizationError(
        "duplicate_id",
        `duplicate stable id ${id}`,
      );
    }
    seen.add(id);
  };

  for (const role of roles) {
    const id = `codex:character:${stableSlug(role.name)}`;
    claim(id);

    // exact protagonist name → protagonist; major non-protag → ally; secondary → minor
    let mappedRole: "protagonist" | "ally" | "minor" | "mentioned";
    if (protag !== undefined && role.name === protag) {
      mappedRole = "protagonist";
    } else if (role.tier === "major") {
      mappedRole = "ally";
    } else if (role.tier === "secondary" || role.tier === "minor") {
      mappedRole = "minor";
    } else {
      mappedRole = "mentioned";
    }

    const behavioralConstraints =
      mappedRole === "protagonist" ? protagConstraints : [];

    entries.push({
      id,
      kind: "character",
      name: role.name,
      source: "architect",
      sourceChapter: 0,
      legacyKeys: [`roles:${role.name}`, `tier:${role.tier || "unknown"}`],
      data: {
        role: mappedRole,
        legacyRoleContent: role.content,
        behavioralConstraints,
        knownInfo: [],
        unknownInfo: [],
      },
    });
  }

  // World rule: lossless bookRules in raw
  if (draft.bookRules.trim().length > 0) {
    const worldId = "codex:world_rule:book-rules";
    claim(worldId);
    const constraints = [
      ...extractListField(draft.bookRules, "constraints"),
      ...extractProhibitions(draft.bookRules),
    ];
    const ruleType = hasExplicitGenreOrProhibitions(draft.bookRules)
      ? ("genre_contract" as const)
      : ("general" as const);

    entries.push({
      id: worldId,
      kind: "world_rule",
      name: "book_rules",
      source: "architect",
      sourceChapter: 0,
      legacyKeys: ["bookRules"],
      data: {
        ruleType,
        scope: "universal",
        constraints,
        raw: draft.bookRules,
      },
    });
  }

  // Hooks from pending_hooks table — fail if unparseable
  const hooks = parsePendingHooksTable(draft.pendingHooks);
  for (const hook of hooks) {
    const id = `codex:hook:${hook.id}`;
    claim(id);
    entries.push({
      id,
      kind: "hook",
      name: hook.description.trim().slice(0, 40) || hook.id,
      source: "architect",
      sourceChapter: 0,
      legacyKeys: [`pendingHooks:${hook.id}`],
      description: hook.description,
      notes: hook.notes,
      data: {
        description: hook.description,
        type: hook.type,
        startChapter: hook.startChapter,
        lastAdvancedChapter: hook.lastAdvancedChapter,
        expectedPayoff: hook.expectedPayoff,
        payoffTiming: hook.payoffTiming,
        coreHook: hook.coreHook,
        promoted: hook.promoted,
        dependsOn: hook.dependsOn,
        notes: hook.notes,
        hookStatus: hook.status,
      },
    });
  }

  return entries;
}
