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
