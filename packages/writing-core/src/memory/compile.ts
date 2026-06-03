/**
 * PM-3 Context Compiler. Deterministic, pure. Compiles RuntimeState + plan +
 * PM-2 retrieval into a three-layer anchored CompiledContext. No LLM.
 * All retrieval uses temporalScope "live_only" -> spoiler-safe by construction.
 */

import type {
  CompiledContext, CompiledRuleStack, ContextItem, ContextLayer,
  RuntimeState, TemporalFact,
} from "@muses/writing-contracts";
import { retrieve, type RankedFact, type RerankWeights } from "./retrieval.js";
import { deriveFactMeta } from "./importance.js";
import { parseRoles, protagonistName, type ParsedRole } from "./bible.js";

interface PlanLike {
  frontmatter: { chapter: number; threadRefs: ReadonlyArray<string> };
  body: string;
}

export interface CompileContextInput {
  state: RuntimeState;
  plan: PlanLike;
  atChapter: number;
  budgetTokens?: number;
  recentSummaryCount?: number;
  longTermFactLimit?: number;
  queryFactLimit?: number;
  retrieveWeights?: RerankWeights;
  activeOverrides?: string[];
}

const DEFAULT_BUDGET = 6000;
const MAX_ROLE_PROFILES = 6;
const TOKENS_PER_CHAR = 1 / 2.5; // crude zh estimate; central + tunable

function estTokens(text: string): number {
  return Math.ceil(text.length * TOKENS_PER_CHAR);
}

function item(
  layer: ContextLayer, sourceKind: ContextItem["sourceKind"], sourceId: string,
  reason: string, excerpt: string, priority: number,
): ContextItem {
  return { layer, sourceKind, sourceId, reason, excerpt, priority, tokensEstimate: estTokens(excerpt) };
}

function factExcerpt(f: TemporalFact): string {
  return `${f.subject}${f.predicate}${f.object}`;
}

function bookBibleFrom(state: RuntimeState): Partial<RuntimeState["bookBible"]> {
  return (state as { bookBible?: Partial<RuntimeState["bookBible"]> }).bookBible ?? {};
}

function buildLongTerm(inp: CompileContextInput): ContextItem[] {
  const out: ContextItem[] = [];
  const bb = bookBibleFrom(inp.state);
  const storyFrame = bb.storyFrame ?? "";
  const bookRules = bb.bookRules ?? "";
  if (storyFrame.trim()) out.push(item("long_term", "bible", "bible/storyFrame", "长期锚：故事框架", storyFrame, 1000));
  if (bookRules.trim()) out.push(item("long_term", "bible", "bible/bookRules", "长期锚：世界规则", bookRules, 990));
  for (const s of inp.state.summaries ?? []) {
    if (s.kind === "consolidated") {
      out.push(item("long_term", "summary", `summary/${s.chapter}`, "长期锚：卷摘要", s.events, 900));
    }
  }
  const ranked: RankedFact[] = retrieve(
    { atChapter: inp.atChapter, purpose: "context_compile", predicateClasses: ["world_rule", "character_core"], temporalScope: "live_only", limit: inp.longTermFactLimit ?? 12 },
    inp.state,
    inp.retrieveWeights,
  );
  for (const r of ranked) {
    const category = deriveFactMeta(r.fact).category;
    if (category !== "world_rule" && category !== "character_core") continue;
    out.push(item("long_term", "fact", r.fact.id, r.explanation, factExcerpt(r.fact), 800));
  }
  return out;
}

function buildBibleRoles(inp: CompileContextInput): ContextItem[] {
  const bb = bookBibleFrom(inp.state);
  const roles = parseRoles(bb.roles ?? "");
  if (roles.length === 0) return [];

  const body = inp.plan.body;
  const proto = protagonistName(bb.bookRules ?? "");
  const protoRole = roles.find((r) => r.name === proto) ?? roles.find((r) => r.tier === "major");
  const named = roles.filter((r) => r.name.length > 1 && body.includes(r.name));
  const ordered: ParsedRole[] = [];

  if (protoRole) ordered.push(protoRole);
  for (const role of named) {
    if (!ordered.some((existing) => existing.name === role.name)) ordered.push(role);
  }

  return ordered.slice(0, MAX_ROLE_PROFILES).map((role) =>
    item("long_term", "character", `role/${role.name}`, "设定圣经·角色", role.content, 850),
  );
}

const ACTIVE_HOOK_STATUSES = new Set(["planted", "progressing", "pressured", "near_payoff"]);

function buildRecent(inp: CompileContextInput): ContextItem[] {
  const out: ContextItem[] = [];
  const recentN = inp.recentSummaryCount ?? 5;
  const chapterSummaries = (inp.state.summaries ?? [])
    .filter((s) => s.kind === "chapter" && s.chapter < inp.atChapter)
    .sort((a, b) => b.chapter - a.chapter)
    .slice(0, recentN);
  for (const s of chapterSummaries) {
    out.push(item("recent", "summary", `summary/${s.chapter}`, `近期摘要：第 ${s.chapter} 章`, s.events, 700));
  }
  for (const h of inp.state.hooks ?? []) {
    if (!ACTIVE_HOOK_STATUSES.has(h.status)) continue;
    const since = inp.atChapter - h.lastAdvancedChapter;
    const reason = `活跃伏笔：${h.status}，距上次推进 ${since} 章`;
    out.push(item("recent", "hook", `hook/${h.id}`, reason, h.description, h.coreHook ? 760 : 720));
  }
  return out;
}

function planEntityIds(inp: CompileContextInput): string[] {
  const body = inp.plan.body;
  const ids: string[] = [];
  for (const c of inp.state.characters ?? []) {
    if (body.includes(c.name) || (c.aliases ?? []).some((a) => a.length > 1 && body.includes(a))) ids.push(c.id);
  }
  return ids;
}

function buildQuery(inp: CompileContextInput, excludeFactIds: Set<string>): ContextItem[] {
  const out: ContextItem[] = [];
  const entityIds = planEntityIds(inp);
  const keywords = [...inp.plan.frontmatter.threadRefs];
  const ranked = retrieve(
    { atChapter: inp.atChapter, purpose: "write_chapter", entityIds, keywords, temporalScope: "live_only", limit: inp.queryFactLimit ?? 15 },
    inp.state,
    inp.retrieveWeights,
  );
  for (const r of ranked) {
    if (excludeFactIds.has(r.fact.id)) continue; // dedup vs L1
    out.push(item("query", "fact", r.fact.id, r.explanation, factExcerpt(r.fact), 500));
  }
  // relevant characters: those resolved from the plan
  for (const c of inp.state.characters ?? []) {
    if (entityIds.includes(c.id)) {
      const desc = c.currentState ? `${c.name}：${c.currentState}` : c.name;
      out.push(item("query", "character", `character/${c.id}`, "查询相关角色", desc, 480));
    }
  }
  return out;
}

interface TruncateResult {
  longTerm: ContextItem[]; recent: ContextItem[]; query: ContextItem[];
  usedTokens: number; dropped: CompiledContext["trace"]["dropped"];
}

function truncateToBudget(
  longTerm: ContextItem[], recent: ContextItem[], query: ContextItem[], budget: number,
): TruncateResult {
  // L1 is never dropped - story anchors outrank token thrift.
  let used = longTerm.reduce((s, i) => s + i.tokensEstimate, 0);
  const keptRecent: ContextItem[] = [];
  const keptQuery: ContextItem[] = [];
  const dropped: CompiledContext["trace"]["dropped"] = [];
  // recent then query, each by descending priority, then by score-implied order.
  const ordered = [
    ...recent.map((i) => ({ i, bucket: "recent" as const })),
    ...query.map((i) => ({ i, bucket: "query" as const })),
  ].sort((a, b) => b.i.priority - a.i.priority);
  for (const { i, bucket } of ordered) {
    if (used + i.tokensEstimate <= budget) {
      used += i.tokensEstimate;
      (bucket === "recent" ? keptRecent : keptQuery).push(i);
    } else {
      dropped.push({ sourceId: i.sourceId, layer: i.layer, tokensEstimate: i.tokensEstimate, reason: "budget" });
    }
  }
  // Preserve original within-bucket order for kept items (stable presentation).
  const recentKeptIds = new Set(keptRecent.map((i) => i.sourceId));
  const queryKeptIds = new Set(keptQuery.map((i) => i.sourceId));
  return {
    longTerm,
    recent: recent.filter((i) => recentKeptIds.has(i.sourceId)),
    query: query.filter((i) => queryKeptIds.has(i.sourceId)),
    usedTokens: used, dropped,
  };
}

export function compileContext(inp: CompileContextInput): CompiledContext {
  const longTerm = [...buildLongTerm(inp), ...buildBibleRoles(inp)].sort((a, b) => b.priority - a.priority);
  const recent = buildRecent(inp);
  const longTermFactIds = new Set(longTerm.filter((i) => i.sourceKind === "fact").map((i) => i.sourceId));
  const query = buildQuery(inp, longTermFactIds);
  const ruleStack: CompiledRuleStack = {
    hard: [], soft: [], diagnostic: [], styleSpec: [], activeOverrides: inp.activeOverrides ?? [],
  };
  const budget = inp.budgetTokens ?? DEFAULT_BUDGET;
  const t = truncateToBudget(longTerm, recent, query, budget);
  return {
    longTerm: t.longTerm, recent: t.recent, query: t.query, ruleStack,
    trace: {
      budgetTokens: budget, usedTokens: t.usedTokens,
      includedCount: t.longTerm.length + t.recent.length + t.query.length,
      dropped: t.dropped,
    },
  };
}
