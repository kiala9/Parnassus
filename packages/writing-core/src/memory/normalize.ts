/**
 * PM-2: query normalization. Resolves free-text subject/object/keywords to
 * entityIds via Character {name, aliases}, applies Chinese short-token
 * protection (single-char tokens never do substring recall unless they are an
 * exact alias), and fills scope defaults. Pure.
 */

import type { RuntimeState } from "@muses/writing-contracts";
import { resolveChars, type NarrativeReadModel } from "./read-model.js";

export type RetrievalPurpose =
  | "write_chapter"
  | "audit_consistency"
  | "audit_knowledge"
  | "plan_future"
  | "context_compile"
  | "debug_memory";

export type TemporalScope =
  | "live_only"
  | "live_plus_expired"
  | "expired_only"
  | "future_plans"
  | "all_for_debug";

export interface RetrievalQuery {
  atChapter: number;
  purpose: RetrievalPurpose;
  entityIds?: string[];
  subject?: string;
  predicate?: string;
  object?: string;
  predicateClasses?: string[];
  keywords?: string[];
  temporalScope?: TemporalScope;
  perspectiveCharacterId?: string;
  limit?: number;
  minScore?: number;
}

export interface NormalizedRetrievalQuery {
  atChapter: number;
  purpose: RetrievalPurpose;
  entityIds: string[];
  predicate?: string;
  object?: string;
  predicateClasses: string[];
  keywords: string[];
  temporalScope: TemporalScope;
  perspectiveCharacterId?: string;
  limit: number;
  minScore: number;
}

/** alias surface form -> entityId. Skips tokens of length <= 1 (Chinese
 *  short-token protection): a single character is too ambiguous to index. */
export function buildAliasMap(state: RuntimeState, readModel?: NarrativeReadModel): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of resolveChars(readModel, state)) {
    const forms = [c.name, ...(c.aliases ?? [])];
    for (const form of forms) {
      if (form.length <= 1) continue;
      m.set(form, c.id);
    }
  }
  return m;
}

/** Exact-alias lookup that DOES allow length-1 forms (used to rescue a bare
 *  single-char keyword that happens to be a declared alias). */
function exactEntity(state: RuntimeState, token: string, readModel?: NarrativeReadModel): string | undefined {
  for (const c of resolveChars(readModel, state)) {
    if (c.name === token || (c.aliases ?? []).includes(token)) return c.id;
  }
  return undefined;
}

export function normalizeQuery(
  query: RetrievalQuery,
  state: RuntimeState,
  readModel?: NarrativeReadModel,
): NormalizedRetrievalQuery {
  const aliasMap = buildAliasMap(state, readModel);
  const entityIds = new Set<string>(query.entityIds ?? []);

  for (const text of [query.subject, query.object].filter(Boolean) as string[]) {
    const id = aliasMap.get(text) ?? exactEntity(state, text, readModel);
    if (id) entityIds.add(id);
  }

  const keptKeywords: string[] = [];
  for (const kw of query.keywords ?? []) {
    const id = aliasMap.get(kw) ?? exactEntity(state, kw, readModel);
    if (id) {
      entityIds.add(id);
      continue; // resolved to an entity; not a loose keyword
    }
    if (kw.length <= 1) continue; // short-token protection: drop bare single char
    keptKeywords.push(kw);
  }

  const normalized: NormalizedRetrievalQuery = {
    atChapter: query.atChapter,
    purpose: query.purpose,
    entityIds: [...entityIds],
    predicateClasses: query.predicateClasses ?? [],
    keywords: keptKeywords,
    temporalScope: query.temporalScope ?? "live_only",
    limit: query.limit ?? 10,
    minScore: query.minScore ?? 0,
  };
  if (query.predicate !== undefined) normalized.predicate = query.predicate;
  if (query.object !== undefined) normalized.object = query.object;
  if (query.perspectiveCharacterId !== undefined) {
    normalized.perspectiveCharacterId = query.perspectiveCharacterId;
  }
  return normalized;
}
