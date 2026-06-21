/**
 * PM-2: candidate generation. Narrows temporalFacts to a likely-relevant set
 * before scoring (entity/predicate/keyword recall) rather than full-table
 * ranking. When the query has no terms (e.g. context_compile by category),
 * returns the whole ledger as candidates — gates + rerank do the work. Pure.
 *
 * v1 builds reasons inline by scanning facts; buildRetrievalIndex is provided
 * for callers that retrieve repeatedly against a stable state.
 */

import type { RuntimeState, TemporalFact } from "@muses/writing-contracts";
import type { NormalizedRetrievalQuery } from "./normalize.js";
import { resolveChars, type NarrativeReadModel } from "./read-model.js";

export type CandidateReason =
  | "subject_entity"
  | "object_entity"
  | "predicate_exact"
  | "predicate_class"
  | "keyword_match"
  | "evidence_quote_match"
  | "broad";

export interface CandidateFact {
  fact: TemporalFact;
  candidateReasons: CandidateReason[];
}

export interface RetrievalIndex {
  byEntity: Map<string, string[]>; // entityId -> factId[] (subject or object)
  byToken: Map<string, string[]>; // lowercased keyword token -> factId[]
}

/** Optional prebuilt index for repeated retrieval against a stable state. */
export function buildRetrievalIndex(state: RuntimeState, readModel?: NarrativeReadModel): RetrievalIndex {
  const aliasToEntity = new Map<string, string>();
  for (const c of resolveChars(readModel, state)) {
    aliasToEntity.set(c.name, c.id);
    for (const a of c.aliases ?? []) aliasToEntity.set(a, c.id);
  }
  const byEntity = new Map<string, string[]>();
  const byToken = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, key: string, id: string) => {
    const arr = m.get(key);
    if (arr) arr.push(id);
    else m.set(key, [id]);
  };
  for (const f of state.temporalFacts ?? []) {
    const sid = aliasToEntity.get(f.subject);
    const oid = aliasToEntity.get(f.object);
    if (sid) push(byEntity, sid, f.id);
    if (oid) push(byEntity, oid, f.id);
  }
  return { byEntity, byToken };
}

function entityOf(state: RuntimeState, surface: string, readModel?: NarrativeReadModel): string | undefined {
  for (const c of resolveChars(readModel, state)) {
    if (c.name === surface || (c.aliases ?? []).includes(surface)) return c.id;
  }
  return undefined;
}

export function generateCandidates(
  query: NormalizedRetrievalQuery,
  state: RuntimeState,
  readModel?: NarrativeReadModel,
): CandidateFact[] {
  resolveChars(readModel, state);
  // predicateClasses is intentionally NOT a "term": a category-only query
  // (e.g. context_compile asking for world_rule/character_core facts) is broad —
  // it recalls the whole ledger and lets importance ranking float the
  // structural facts up (GPT-Pro §9: "return live + high importance facts").
  // It is a soft hint served by importance, not a hard recall filter in v1.
  const hasTerms =
    query.entityIds.length > 0 ||
    query.keywords.length > 0 ||
    query.predicate !== undefined ||
    query.object !== undefined;

  const reasonsById = new Map<string, Set<CandidateReason>>();
  const add = (id: string, r: CandidateReason) => {
    const s = reasonsById.get(id) ?? new Set<CandidateReason>();
    s.add(r);
    reasonsById.set(id, s);
  };

  // Raw-cast hydrate (FileSystemSnapshotStore) skips Zod defaults, so a pre-PM-1
  // truth.json yields temporalFacts: undefined. Guard like apply-delta does
  // (apply-delta.test.ts: "tolerates legacy state missing temporalFacts").
  const facts = state.temporalFacts ?? [];

  if (!hasTerms) {
    return facts.map((fact) => ({ fact, candidateReasons: ["broad"] }));
  }

  const entitySet = new Set(query.entityIds);
  for (const f of facts) {
    if (entitySet.size > 0) {
      const subjectEntityId = entityOf(state, f.subject, readModel);
      const objectEntityId = entityOf(state, f.object, readModel);
      if (subjectEntityId && entitySet.has(subjectEntityId)) add(f.id, "subject_entity");
      if (objectEntityId && entitySet.has(objectEntityId)) add(f.id, "object_entity");
    }
    if (query.predicate !== undefined && f.predicate === query.predicate) add(f.id, "predicate_exact");
    if (query.object !== undefined && f.object === query.object) add(f.id, "object_entity");
    for (const kw of query.keywords) {
      const inTriple = f.subject.includes(kw) || f.predicate.includes(kw) || f.object.includes(kw);
      if (inTriple) add(f.id, "keyword_match");
      else if (f.evidenceQuote?.includes(kw)) add(f.id, "evidence_quote_match");
    }
  }

  const byId = new Map(facts.map((f) => [f.id, f]));
  return [...reasonsById.entries()].map(([id, reasons]) => ({
    fact: byId.get(id)!,
    candidateReasons: [...reasons],
  }));
}
