/**
 * PM-2: retrieval pipeline. normalizeQuery -> generateCandidates -> gates ->
 * log-linear rerank -> traced RankedFact[]. Pure.
 *
 * Scoring is weighted-GEOMETRIC (factor ** w), NOT plain multiplicative: a
 * scalar weight multiplied identically onto every candidate cannot change
 * ranking. factor ** w changes per-factor curvature so weights actually tune
 * the order (the v1-draft bug fix).
 */

import type { RuntimeState, TemporalFact } from "@muses/writing-contracts";
import { normalizeQuery, type RetrievalQuery, type NormalizedRetrievalQuery } from "./normalize.js";
import { generateCandidates } from "./candidates.js";
import { temporalGate, statusGate, type TemporalVerdict, type StatusVerdict } from "./gates.js";
import { deriveFactMeta, recencyScore } from "./importance.js";
import { usageScore } from "./reinforcement.js";

function entityId(state: RuntimeState, surface: string): string | undefined {
  for (const c of state.characters) {
    if (c.name === surface || c.aliases.includes(surface)) return c.id;
  }
  return undefined;
}

// predicateClasses is intentionally excluded: a category-only query is "broad"
// (no strong targeting) and must get the neutral 1.0 match so it is not zeroed —
// importance ranking then surfaces the structural facts (GPT-Pro §9). When
// predicateClasses appears ALONGSIDE other terms, the matchScore bump below
// still refines among the matched facts.
function hasAnyTerm(q: NormalizedRetrievalQuery): boolean {
  return (
    q.entityIds.length > 0 ||
    q.keywords.length > 0 ||
    q.predicate !== undefined ||
    q.object !== undefined
  );
}

/**
 * Structured-first match strength in [0,1]. Neutral 1.0 when the query has no
 * terms (broad context_compile must not be zeroed out). Structured hits
 * (entity/predicate/object/class) weigh more than loose keyword/evidence hits.
 */
export function matchScore(
  fact: TemporalFact,
  q: NormalizedRetrievalQuery,
  state: RuntimeState,
): number {
  if (!hasAnyTerm(q)) return 1.0;

  let best = 0;
  const bump = (v: number) => { if (v > best) best = v; };

  if (q.entityIds.length > 0) {
    const sid = entityId(state, fact.subject);
    const oid = entityId(state, fact.object);
    if (sid && q.entityIds.includes(sid)) bump(1.0);
    if (oid && q.entityIds.includes(oid)) bump(0.85);
  }
  if (q.predicate !== undefined && fact.predicate === q.predicate) bump(0.9);
  if (q.object !== undefined && fact.object === q.object) bump(0.85);
  if (q.predicateClasses.length > 0) {
    if (q.predicateClasses.includes(deriveFactMeta(fact).category)) bump(0.7);
  }
  for (const kw of q.keywords) {
    if (fact.subject.includes(kw) || fact.predicate.includes(kw) || fact.object.includes(kw)) bump(0.5);
    else if (fact.evidenceQuote?.includes(kw)) bump(0.35);
  }
  return best;
}

export interface RetrievalFactors {
  match: number;
  importance: number;
  recency: number;
  confidence: number;
  usage: number;
}

export interface RerankWeights {
  match: number;
  importance: number;
  recency: number;
  confidence: number;
  usage: number;
}

export const DEFAULT_WEIGHTS: RerankWeights = {
  match: 1.4,
  importance: 1.0,
  recency: 0.8,
  confidence: 0.6,
  usage: 1.0,
};

/**
 * Weighted geometric mean in log space. eps avoids log(0). Because each factor
 * is raised to its weight (exp(w * log f) == f ** w), weights change per-factor
 * curvature and therefore relative ranking — unlike a scalar multiplier.
 */
export function weightedGeomean(f: RetrievalFactors, w: RerankWeights): number {
  const eps = 1e-6;
  return Math.exp(
    w.match * Math.log(eps + f.match) +
    w.importance * Math.log(eps + f.importance) +
    w.recency * Math.log(eps + f.recency) +
    w.confidence * Math.log(eps + f.confidence) +
    w.usage * Math.log(eps + f.usage),
  );
}

export interface RankedFact {
  fact: TemporalFact;
  score: number;
  factors: RetrievalFactors;
  gates: { temporal: TemporalVerdict; status?: StatusVerdict };
  match: { matchedFields: string[]; matchedTerms: string[] };
  explanation: string;
}

/** Stable order: score desc, importance desc, sourceChapter desc, id asc. */
export function compareRanked(a: RankedFact, b: RankedFact): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.factors.importance !== a.factors.importance) return b.factors.importance - a.factors.importance;
  if (b.fact.sourceChapter !== a.fact.sourceChapter) return b.fact.sourceChapter - a.fact.sourceChapter;
  return a.fact.id < b.fact.id ? -1 : a.fact.id > b.fact.id ? 1 : 0;
}
