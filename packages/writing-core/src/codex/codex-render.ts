import type { CodexEntry } from "@muses/writing-contracts";
import type { ParsedRole } from "../memory/bible.js";

export function renderCodexForWriter(entries: readonly CodexEntry[]): string[] {
  const lines: string[] = [];
  for (const e of entries) {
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

export function renderCodexConstraintsForPlanner(entries: readonly CodexEntry[]): string {
  const lines: string[] = [];
  for (const e of entries) {
    if (e.kind !== "world_rule") continue;
    if (e.data.constraints.length) lines.push(`- ${e.name}：${e.data.constraints.join("；")}`);
    if (e.data.forbiddenAbilities?.length) lines.push(`- 禁用能力：${e.data.forbiddenAbilities.join("、")}`);
  }
  return lines.join("\n");
}

/**
 * Render the book-rules prose that used to come from `state.bookBible.bookRules`.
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
export function renderCodexBookRules(entries: readonly CodexEntry[]): string {
  const blocks: string[] = [];
  for (const e of entries) {
    if (e.kind !== "world_rule") continue;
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
