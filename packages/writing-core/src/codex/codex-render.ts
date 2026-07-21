import type { CodexEntry } from "@muses/writing-contracts";
import type { ParsedRole } from "../memory/bible.js";

/** Per-patch rule-writeback entries share this id prefix. */
const RULE_WRITEBACK_ID_PREFIX = "codex:world_rule:rule-writeback:";

export function renderCodexForWriter(entries: readonly CodexEntry[]): string[] {
  const lines: string[] = [];
  // World rules are emitted in deterministic order for the same reason the
  // other two renderers are; non-world_rule entries keep their input order.
  //
  // Done by refilling the world_rule SLOTS rather than sorting the whole array:
  // a comparator that returns 0 for every non-world_rule pair is not transitive,
  // so `sort` could leave two world rules unordered whenever a character sat
  // between them.
  const sortedWorldRules = orderedWorldRules(entries);
  let nextWorldRule = 0;
  const ordered = entries.map((entry) =>
    entry.kind === "world_rule" ? sortedWorldRules[nextWorldRule++]! : entry,
  );
  for (const e of ordered) {
    if (e.kind === "character") {
      const d = e.data;
      if (d.motivation) {
        lines.push(`[设定·动机] ${e.name}：表层「${d.motivation.surface}」/ 里层「${d.motivation.hidden}」`);
      }
      if (d.voice?.forbiddenWords?.length) {
        lines.push(`[设定·语音] ${e.name} 禁用词：${d.voice.forbiddenWords.join("、")}`);
      }
      if (d.weaknesses?.length) lines.push(`[设定·弱点] ${e.name}：${d.weaknesses.join("、")}`);
    } else if (e.kind === "world_rule") {
      if (e.data.constraints.length) lines.push(`[设定·世界规则] ${e.name}：${e.data.constraints.join("；")}`);
    } else if (e.kind === "cheat") {
      lines.push(`[设定·金手指] ${e.name}：能力 ${e.data.abilities.join("、")}；约束 ${e.data.usageConstraints.join("、")}`);
    }
  }
  return lines;
}

export function renderCodexVoiceForAuditor(entries: readonly CodexEntry[]): string {
  const lines: string[] = [];
  for (const e of entries) {
    if (e.kind !== "character") continue;
    const fw = e.data.voice?.forbiddenWords;
    if (fw?.length) lines.push(`- ${e.name}：禁用词 ${fw.join("、")}`);
  }
  return lines.join("\n");
}

/**
 * Structured world rules. NEVER suppressed — a migrated per-patch entry's
 * constraints are the only way structured readers can see a legacy applied
 * rule, since the aggregate's own `constraints` stay empty until a reconcile
 * pass fills them.
 */
export function renderCodexConstraintsForPlanner(entries: readonly CodexEntry[]): string {
  const lines: string[] = [];
  for (const e of orderedWorldRules(entries)) {
    if (e.kind !== "world_rule") continue;
    if (e.data.constraints.length) lines.push(`- ${e.name}：${e.data.constraints.join("；")}`);
    if (e.data.forbiddenAbilities?.length) lines.push(`- 禁用能力：${e.data.forbiddenAbilities.join("、")}`);
  }
  return lines.join("\n");
}

/**
 * Render the book-rules prose that used to come from the legacy bookBible
 * rules mirror.
 *
 * Distinct from `renderCodexConstraintsForPlanner`, which reads only the
 * structured `constraints` / `forbiddenAbilities` fields. The legacy→Codex
 * migration parks the original rules prose in `data.raw` and leaves
 * `constraints: []` until a later reconcile pass fills it, so a constraints-only
 * renderer returns nothing for a freshly migrated book. Preferring `raw`
 * reproduces the original bookRules text verbatim; the structured fields are the
 * fallback for world rules authored natively in Codex, which have no `raw`.
 *
 * Deliberately unsliced — callers apply their own excerpt budget.
 */
/** Aggregate entry the legacy migration / Architect own; rendered first. */
const BASE_BOOK_RULES_ID = "codex:world_rule:book-rules";

/**
 * Deterministic order: the aggregate book-rules entry first, then everything
 * else by id. CodexStore hydrates from an unsorted `readdirSync` and `list()`
 * returns map insertion order, so without this the rendered rules text reorders
 * between reloads once per-rule entries exist.
 */
function orderedWorldRules(entries: readonly CodexEntry[]): CodexEntry[] {
  return entries
    .filter((e) => e.kind === "world_rule")
    .sort((a, b) => {
      if (a.id === BASE_BOOK_RULES_ID) return b.id === BASE_BOOK_RULES_ID ? 0 : -1;
      if (b.id === BASE_BOOK_RULES_ID) return 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * Compatibility bridge for MIGRATED per-patch rule entries only.
 *
 * A book that was migrated before P5 has its applied rule-writeback marker
 * lines sitting inside the aggregate entry's `raw` prose. The backfill also
 * creates a per-patch entry so structured readers can finally see those rules —
 * which would make raw readers render the same line twice. This suppresses the
 * per-patch RAW (never its constraints) when the line is already visible via
 * the aggregate.
 *
 * Deliberately narrow:
 * - only `source: "migrated"` entries; live `reconciler` entries are never
 *   suppressed, because their text was never written into the aggregate;
 * - the aggregate must itself be renderable (non-archived). The guarantee lives
 *   HERE rather than relying on callers to pre-filter, so handing this function
 *   an unfiltered archived aggregate cannot hide the only active copy of a rule;
 * - the aggregate must contain a standalone line EXACTLY equal to this entry's
 *   own rule line — no substring matching against prose, no cross-patch match.
 */
function migratedRawIsAlreadyInAggregate(
  entry: CodexEntry,
  entries: readonly CodexEntry[],
): boolean {
  if (entry.kind !== "world_rule") return false;
  if (entry.source !== "migrated") return false;
  if (!entry.id.startsWith(RULE_WRITEBACK_ID_PREFIX)) return false;
  const ruleLine = entry.data.raw?.trim();
  if (!ruleLine) return false;
  const patchId = entry.id.slice(RULE_WRITEBACK_ID_PREFIX.length);
  if (!ruleLine.startsWith(`[rule-writeback:${patchId}]`)) return false;

  const aggregate = entries.find((candidate) => candidate.id === BASE_BOOK_RULES_ID);
  if (!aggregate || aggregate.kind !== "world_rule") return false;
  if (aggregate.status === "archived") return false;
  const aggregateRaw = aggregate.data.raw;
  if (typeof aggregateRaw !== "string") return false;

  return aggregateRaw
    .split("\n")
    .some((line) => line.trim() === ruleLine);
}

export function renderCodexBookRules(entries: readonly CodexEntry[]): string {
  const blocks: string[] = [];
  for (const e of orderedWorldRules(entries)) {
    if (e.kind !== "world_rule") continue;
    if (migratedRawIsAlreadyInAggregate(e, entries)) continue;
    const raw = e.data.raw?.trim();
    if (raw) {
      blocks.push(raw);
      continue;
    }
    const parts: string[] = [];
    if (e.data.constraints.length) parts.push(e.data.constraints.join("；"));
    if (e.data.forbiddenAbilities?.length) {
      parts.push(`禁用能力：${e.data.forbiddenAbilities.join("、")}`);
    }
    if (parts.length) blocks.push(`${e.name}：${parts.join("；")}`);
  }
  return blocks.join("\n");
}

export function renderCodexRolesForPlanner(entries: readonly CodexEntry[]): ParsedRole[] {
  const out: ParsedRole[] = [];
  for (const e of entries) {
    if (e.kind !== "character") continue;
    const d = e.data;
    const tier = d.role === "protagonist" || d.role === "antagonist" ? "major" : "minor";
    const parts = [`角色定位：${d.role}`];
    if (d.contrastDetail) parts.push(`反差：${d.contrastDetail}`);
    if (d.motivation) parts.push(`动机：表「${d.motivation.surface}」里「${d.motivation.hidden}」`);
    out.push({ name: e.name, tier, content: parts.join("；") });
  }
  return out;
}
