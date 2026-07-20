import type { RuntimeState, Secret } from "@muses/writing-contracts";
import { resolveSecrets, type NarrativeReadModel } from "./read-model.js";

export interface RecordSecretArgs {
  text: string;
  revealChapter: number;
  kind?: Secret["kind"];
}

export interface RecordClueArgs {
  secretId: string;
  text: string;
  plantedChapter: number;
  misleading?: boolean;
}

/** Non-retracted secrets to apply (writer + auditor + read tool). The `?? []`
 *  guards pre-PM-6 truth.json hydrated via the raw `JSON.parse() as
 *  RuntimeState` cast — same landmine class as temporalFacts/decisions/taste. */
export function effectiveSecrets(state: RuntimeState, readModel?: NarrativeReadModel): Secret[] {
  return resolveSecrets(readModel, state).filter((s) => s.status !== "retracted");
}

function kindLabel(kind?: Secret["kind"]): string {
  switch (kind) {
    case "culprit": return "【凶手】";
    case "trick": return "【诡计】";
    case "motive": return "【动机】";
    case "identity": return "【身份】";
    default: return "";
  }
}

/** writer ruleStack.hard lines: 本章仍须保密的真相 + 本章应埋的伏笔. */
export function renderSecretsForWriter(
  secrets: readonly Secret[],
  currentChapter: number,
): string[] {
  const lines: string[] = [];
  for (const s of secrets) {
    if (s.status === "hidden" && s.revealChapter > currentChapter) {
      lines.push(`[本格·保密] ${kindLabel(s.kind)}${s.text}（第${s.revealChapter}章揭晓前，不得向读者点破）`);
    }
  }
  for (const s of secrets) {
    for (const c of s.clues ?? []) {
      if (c.plantedChapter === currentChapter) {
        const aim = c.misleading ? "误导性红鲱鱼，可指向错误方向" : `指向：${s.text}`;
        lines.push(`[本格·伏笔] 本章应埋设「${c.text}」（${aim}）`);
      }
    }
  }
  return lines;
}

/** auditor fair-play module message — the secret/clue ledger annotated for the
 *  two checks (premature reveal / unclued solution). Secret text is shown
 *  because the auditor is a process, not the reader. */
export function renderSecretsForAuditor(
  secrets: readonly Secret[],
  currentChapter: number,
): string {
  if (secrets.length === 0) return "";
  const lines: string[] = [];
  for (const s of secrets) {
    const reveal = s.revealChapter > currentChapter
      ? `第${s.revealChapter}章揭晓（本章 ${currentChapter} 之前须对读者保密）`
      : `第${s.revealChapter}章揭晓（本章 ${currentChapter} 已到/已过揭晓点）`;
    lines.push(`- ${kindLabel(s.kind)}${s.text} — ${reveal}`);
    const fair = (s.clues ?? []).filter((c) => !c.misleading);
    const red = (s.clues ?? []).filter((c) => c.misleading);
    lines.push(
      fair.length
        ? `  · 公平伏笔：${fair.map((c) => `「${c.text}」(第${c.plantedChapter}章)`).join("、")}`
        : `  · 公平伏笔：（无 — 若本章正在揭晓，属 unclued）`,
    );
    if (red.length) {
      lines.push(`  · 红鲱鱼（不计公平）：${red.map((c) => `「${c.text}」(第${c.plantedChapter}章)`).join("、")}`);
    }
  }
  return lines.join("\n");
}
