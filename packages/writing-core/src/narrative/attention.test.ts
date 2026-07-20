import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { retrieve, type RerankWeights } from "../memory/retrieval.js";
import { readModelFromState } from "../../test-support/read-model-from-state.js";
import { attendNarrative, type NarrativeAttentionQuery, type NarrativeTokenKind } from "./attention.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f",
    subject: "林烬",
    predicate: "拥有",
    object: "黑钥匙",
    validFrom: 1,
    validUntil: null,
    sourceChapter: 1,
    provenance: "extracted",
    confidence: 0.8,
    status: "canonical",
    ...over,
  };
}

function bigState(): RuntimeState {
  return {
    ...emptyRuntimeState(),
    characters: [
      {
        id: "char_lin",
        name: "林烬",
        role: "protagonist",
        tags: [],
        aliases: ["小林"],
        knownInfo: [],
        unknownInfo: [],
      },
    ],
    temporalFacts: [
      fact({ id: "f_live", subject: "林烬", predicate: "拥有", object: "黑钥匙", validFrom: 2, validUntil: null, sourceChapter: 7 }),
      fact({ id: "f_future", subject: "林烬", predicate: "知道", object: "真相", validFrom: 12, sourceChapter: 12 }),
      fact({ id: "f_expired", subject: "林烬", predicate: "持有", object: "木剑", validFrom: 1, validUntil: 3, sourceChapter: 1 }),
      fact({ id: "f_dep", subject: "林烬", predicate: "拥有", object: "假钥匙", validFrom: 1, validUntil: null, sourceChapter: 1, status: "deprecated" }),
    ],
  };
}

function expectFactModeMatchesRetrieve(
  query: NarrativeAttentionQuery,
  state: RuntimeState,
  weights?: RerankWeights,
): void {
  const readModel = readModelFromState(state);
  const expected = retrieve(query, state, weights, readModel);
  const actual = attendNarrative(query, state, weights, readModel);

  expect(actual.map((token) => token.kind)).toEqual(expected.map(() => "fact"));
  expect(actual.map((token) => token.fact)).toEqual(expected.map((ranked) => ranked.fact));
  expect(actual.map((token) => token.score)).toEqual(expected.map((ranked) => ranked.score));
  expect(actual.map((token) => token.rankedFact)).toEqual(expected);
}

describe("attendNarrative fact-mode sidecar", () => {
  it("returns the same live canonical facts, order, and scores as retrieve", () => {
    expectFactModeMatchesRetrieve(
      { atChapter: 8, purpose: "write_chapter", subject: "小林" },
      bigState(),
    );
  });

  it("treats an explicit fact-only tokenKinds query as retrieve-compatible fact mode", () => {
    expectFactModeMatchesRetrieve(
      { atChapter: 8, purpose: "write_chapter", subject: "小林", tokenKinds: ["fact"] },
      bigState(),
    );
  });

  it("preserves retrieve limit, temporal scope, and weighted scores exactly", () => {
    const weights: RerankWeights = {
      match: 1.4,
      importance: 1.0,
      recency: 3.0,
      confidence: 0.6,
      usage: 1.0,
    };
    expectFactModeMatchesRetrieve(
      {
        atChapter: 8,
        purpose: "audit_consistency",
        subject: "小林",
        temporalScope: "live_plus_expired",
        limit: 2,
      },
      bigState(),
      weights,
    );
  });

  it("maps reason from the RankedFact explanation", () => {
    const state = bigState();
    const readModel = readModelFromState(state);
    const expected = retrieve({ atChapter: 8, purpose: "write_chapter", subject: "小林" }, state, undefined, readModel);
    const actual = attendNarrative({ atChapter: 8, purpose: "write_chapter", subject: "小林" }, state, undefined, readModel);

    expect(actual[0]?.reason).toBe(expected[0]?.explanation);
  });

  it("throws for non-fact token kinds in slice 1a", () => {
    expect(() =>
      attendNarrative(
        {
          atChapter: 8,
          purpose: "write_chapter",
          subject: "小林",
          tokenKinds: ["fact", "arc" as NarrativeTokenKind],
        },
        bigState(),
        undefined,
        readModelFromState(bigState()),
      ),
    ).toThrow("attendNarrative: non-fact token kinds not implemented in slice 1a");
  });
});
