import type { RuntimeState, TemporalFact } from "@muses/writing-contracts";
import type { RetrievalQuery } from "../memory/normalize.js";
import { retrieve, type RankedFact, type RerankWeights } from "../memory/retrieval.js";
import type { NarrativeReadModel } from "../memory/read-model.js";

export type NarrativeTokenKind = "fact";

export interface NarrativeAttentionQuery extends RetrievalQuery {
  tokenKinds?: NarrativeTokenKind[];
}

export interface AttendedNarrativeToken {
  kind: "fact";
  fact: TemporalFact;
  score: number;
  reason: string;
  rankedFact: RankedFact;
}

function isFactOnly(tokenKinds: NarrativeTokenKind[] | undefined): boolean {
  return tokenKinds === undefined || (tokenKinds.length === 1 && tokenKinds[0] === "fact");
}

export function attendNarrative(
  query: NarrativeAttentionQuery,
  state: RuntimeState,
  weights?: RerankWeights,
  readModel?: NarrativeReadModel,
): AttendedNarrativeToken[] {
  if (!isFactOnly(query.tokenKinds)) {
    throw new Error("attendNarrative: non-fact token kinds not implemented in slice 1a");
  }

  return retrieve(query, state, weights, readModel).map((rankedFact) => ({
    kind: "fact",
    fact: rankedFact.fact,
    score: rankedFact.score,
    reason: rankedFact.explanation,
    rankedFact,
  }));
}
