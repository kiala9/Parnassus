/**
 * PM-3 compiled-context types. The Context Compiler (writing-core/memory/
 * compile.ts) turns RuntimeState + plan + PM-2 retrieval into these. Types
 * live in contracts so composer/writer/pipeline can all consume them.
 */

export type ContextLayer = "long_term" | "recent" | "query";
export type ContextSourceKind =
  | "bible"
  | "summary"
  | "hook"
  | "character"
  | "fact"
  | "codex";

export interface ContextItem {
  layer: ContextLayer;
  sourceKind: ContextSourceKind;
  sourceId: string;
  reason: string;
  excerpt: string;
  priority: number;
  tokensEstimate: number;
}

export interface CompiledRuleStack {
  hard: string[];
  soft: string[];
  diagnostic: string[];
  styleSpec: string[];
  activeOverrides: string[];
}

export interface CompileContextTrace {
  budgetTokens: number;
  usedTokens: number;
  includedCount: number;
  dropped: Array<{ sourceId: string; layer: ContextLayer; tokensEstimate: number; reason: "budget" }>;
}

export interface CompiledContext {
  longTerm: ContextItem[];
  recent: ContextItem[];
  query: ContextItem[];
  ruleStack: CompiledRuleStack;
  trace: CompileContextTrace;
}
