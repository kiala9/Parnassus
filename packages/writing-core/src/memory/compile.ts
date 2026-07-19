/**
 * PM-3 Context Compiler. Deterministic, pure. Compiles RuntimeState + plan +
 * PM-2 retrieval into a three-layer anchored CompiledContext. No LLM.
 * All retrieval uses temporalScope "live_only" -> spoiler-safe by construction.
 */

import type {
  CodexEntry, CompiledContext, CompiledRuleStack, ContextItem, ContextLayer,
  RuntimeState, TemporalFact,
} from "@muses/writing-contracts";
import { retrieve, type RankedFact, type RerankWeights } from "./retrieval.js";
import { resolveChars, resolveHooks, resolveSummaries, type NarrativeReadModel } from "./read-model.js";
import { deriveFactMeta } from "./importance.js";
import { isCodexRevealed } from "../codex/codex-select.js";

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
  /** P8-2 S3: Codex entries available for this book. Absent = no codex layer. */
  codex?: readonly CodexEntry[];
  /** Caller-selected entry ids, e.g. live-character matches or outline links. */
  codexSelectIds?: readonly string[];
  readModel?: NarrativeReadModel;
}

const DEFAULT_BUDGET = 6000;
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

const CODEX_GLOBAL_KINDS = new Set<CodexEntry["kind"]>(["world_rule", "cheat"]);

function renderCodexExcerpt(e: CodexEntry): string {
  if (e.kind === "world_rule") return `[规则] ${e.name}: ${e.data.constraints.join("；")}`;
  if (e.kind === "cheat") return `[金手指] ${e.name}: ${e.data.abilities.join("、")}`;
  if (e.kind === "character") {
    const m = e.data.motivation
      ? `表/里:${e.data.motivation.surface}/${e.data.motivation.hidden}`
      : "";
    return `[角色] ${e.name}(${e.data.role}) ${m}`.trim();
  }
  return `[${e.kind}] ${e.name}`;
}

function buildCodexLayer(
  codex: readonly CodexEntry[],
  selectIds: ReadonlySet<string>,
  atChapter: number,
): ContextItem[] {
  const out: ContextItem[] = [];
  for (const e of codex) {
    if (e.status === "archived") continue;
    if (!isCodexRevealed(e, atChapter)) continue;
    const include = CODEX_GLOBAL_KINDS.has(e.kind) || selectIds.has(e.id);
    if (!include) continue;
    const excerpt = renderCodexExcerpt(e);
    out.push({
      layer: "long_term",
      sourceKind: "codex",
      sourceId: `codex/${e.kind}/${e.id}`,
      reason: CODEX_GLOBAL_KINDS.has(e.kind) ? "global codex rule" : "linked/relevant codex entry",
      excerpt,
      priority: 800,
      tokensEstimate: estTokens(excerpt),
    });
  }
  return out;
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
  // Once Codex is canonical, legacy bookRules is migration/archive material,
  // not a second Writer truth path. V1 books that have not been seeded keep
  // the historical long-term anchor for checkpoint compatibility.
  if (!inp.state.codexSeeded && bookRules.trim()) {
    out.push(item("long_term", "bible", "bible/bookRules", "长期锚：世界规则", bookRules, 990));
  }
  for (const s of resolveSummaries(inp.readModel, inp.state)) {
    if (s.kind === "consolidated") {
      out.push(item("long_term", "summary", `summary/${s.chapter}`, "长期锚：卷摘要", s.events, 900));
    }
  }
  const ranked: RankedFact[] = retrieve(
    { atChapter: inp.atChapter, purpose: "context_compile", predicateClasses: ["world_rule", "character_core"], temporalScope: "live_only", limit: inp.longTermFactLimit ?? 12 },
    inp.state,
    inp.retrieveWeights,
    inp.readModel,
  );
  for (const r of ranked) {
    const category = deriveFactMeta(r.fact).category;
    if (category !== "world_rule" && category !== "character_core") continue;
    out.push(item("long_term", "fact", r.fact.id, r.explanation, factExcerpt(r.fact), 800));
  }
  return out;
}

const ACTIVE_HOOK_STATUSES = new Set(["planted", "progressing", "pressured", "near_payoff"]);

function buildRecent(inp: CompileContextInput): ContextItem[] {
  const out: ContextItem[] = [];
  const recentN = inp.recentSummaryCount ?? 5;
  const chapterSummaries = resolveSummaries(inp.readModel, inp.state)
    .filter((s) => s.kind === "chapter" && s.chapter < inp.atChapter)
    .sort((a, b) => b.chapter - a.chapter)
    .slice(0, recentN);
  for (const s of chapterSummaries) {
    out.push(item("recent", "summary", `summary/${s.chapter}`, `近期摘要：第 ${s.chapter} 章`, s.events, 700));
  }
  for (const h of resolveHooks(inp.readModel, inp.state)) {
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
  for (const c of resolveChars(inp.readModel, inp.state)) {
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
    inp.readModel,
  );
  for (const r of ranked) {
    if (excludeFactIds.has(r.fact.id)) continue; // dedup vs L1
    out.push(item("query", "fact", r.fact.id, r.explanation, factExcerpt(r.fact), 500));
  }
  // relevant characters: those resolved from the plan
  for (const c of resolveChars(inp.readModel, inp.state)) {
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
  const longTerm = buildLongTerm(inp).sort((a, b) => b.priority - a.priority);
  if (inp.codex && inp.codex.length > 0) {
    longTerm.push(...buildCodexLayer(inp.codex, new Set(inp.codexSelectIds ?? []), inp.atChapter));
    longTerm.sort((a, b) => b.priority - a.priority);
  }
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
