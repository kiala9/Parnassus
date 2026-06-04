import type { RuntimeState, RuntimeStateDelta, TasteRule } from "@muses/writing-contracts";
import { DEFAULT_TASTE_CORPUS } from "./default-taste-corpus.js";

export interface RecordTasteArgs {
  text: string;
  category: TasteRule["category"];
  severity: TasteRule["severity"];
  bannedTokens?: string[];
  group?: string;
  supersedes?: string;
}

export interface BuildTasteDeltaContext {
  tasteRuleId: string;
  createdAt: string;
  decidedAtChapter: number;
}

export function buildTasteDelta(
  args: RecordTasteArgs,
  ctx: BuildTasteDeltaContext,
): { rule: TasteRule; delta: RuntimeStateDelta } {
  const rule: TasteRule = {
    id: ctx.tasteRuleId,
    text: args.text,
    category: args.category,
    severity: args.severity,
    bannedTokens: args.bannedTokens ?? [],
    source: "user_declared",
    status: "active",
    createdAt: ctx.createdAt,
    ...(args.group ? { group: args.group } : {}),
  };
  const delta: RuntimeStateDelta = {
    chapter: ctx.decidedAtChapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
    tasteRuleOps: {
      upsert: [rule],
      setStatus: args.supersedes ? [{ id: args.supersedes, status: "retracted" }] : [],
    },
  };
  return { rule, delta };
}

export interface SeedOptions {
  at: () => string;
  id: (i: number) => string;
}

export function seedDefaultTasteRules(opts: SeedOptions): TasteRule[] {
  return DEFAULT_TASTE_CORPUS.map((e, i) => ({
    id: opts.id(i),
    text: e.text,
    category: e.category,
    severity: e.severity,
    bannedTokens: [...(e.bannedTokens ?? [])],
    source: "seeded",
    status: "active",
    createdAt: opts.at(),
    ...(e.group ? { group: e.group } : {}),
  }));
}

/** Active taste rules to apply: persisted active rules, or the computed
 *  corpus defaults when the ledger has never been seeded (empty). */
export function effectiveTasteRules(state: Pick<RuntimeState, "tasteRules">): TasteRule[] {
  const all = state.tasteRules ?? [];
  const rules = all.length ? all : seedDefaultTasteRules({ at: () => "", id: (i) => `seed-${i}` });
  return rules.filter((r) => r.status === "active");
}

const ACTIVE = (r: TasteRule): boolean => r.status === "active";

/** writer styleSpec lines (rides ruleStack.styleSpec -> "## 风格约束"). */
export function renderTasteSpec(rules: readonly TasteRule[]): string[] {
  return rules.filter(ACTIVE).map((r) => {
    const tag = r.severity === "hard" ? "taste·必须" : "taste·倾向";
    const banned = r.bannedTokens.length ? `（禁用：${r.bannedTokens.join("、")}）` : "";
    return `[${tag}] ${r.text}${banned}`;
  });
}

/** auditor prose-surface message lines (prompt-driven flag of violations). */
export function renderTasteForAuditor(rules: readonly TasteRule[]): string {
  const active = rules.filter(ACTIVE);
  if (active.length === 0) return "";
  const lines = active.map((r) => {
    const sev = r.severity === "hard" ? "硬" : "软";
    const banned = r.bannedTokens.length ? `；禁用词：${r.bannedTokens.join("、")}` : "";
    return `- [${sev}·${r.category}] ${r.text}${banned}`;
  });
  return lines.join("\n");
}
