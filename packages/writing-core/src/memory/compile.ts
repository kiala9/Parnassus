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

function buildLongTerm(inp: CompileContextInput): ContextItem[] {
  const out: ContextItem[] = [];
  const bb = inp.state.bookBible;
  if (bb.storyFrame.trim()) out.push(item("long_term", "bible", "bible/storyFrame", "长期锚：故事框架", bb.storyFrame, 1000));
  if (bb.bookRules.trim()) out.push(item("long_term", "bible", "bible/bookRules", "长期锚：世界规则", bb.bookRules, 990));
  for (const s of inp.state.summaries) {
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
    out.push(item("long_term", "fact", r.fact.id, r.explanation, factExcerpt(r.fact), 800));
  }
  return out;
}

export function compileContext(inp: CompileContextInput): CompiledContext {
  const longTerm = buildLongTerm(inp);
  const ruleStack: CompiledRuleStack = {
    hard: [], soft: [], diagnostic: [], styleSpec: [], activeOverrides: inp.activeOverrides ?? [],
  };
  return {
    longTerm, recent: [], query: [], ruleStack,
    trace: { budgetTokens: inp.budgetTokens ?? DEFAULT_BUDGET, usedTokens: 0, includedCount: longTerm.length, dropped: [] },
  };
}
