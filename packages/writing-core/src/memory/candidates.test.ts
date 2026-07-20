import { describe, it, expect } from "vitest";
import { generateCandidates } from "./candidates.js";
import { normalizeQuery } from "./normalize.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙",
    validFrom: 1, validUntil: null, sourceChapter: 1,
    provenance: "extracted", confidence: 0.8, status: "canonical", ...over,
  };
}
function stateWith(facts: TemporalFact[]): RuntimeState {
  return {
    ...emptyRuntimeState(),
    characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: ["小林"], knownInfo: [], unknownInfo: [] }],
    temporalFacts: facts,
  };
}

describe("generateCandidates", () => {
  const facts = [
    fact({ id: "f1", subject: "林烬", predicate: "拥有", object: "黑钥匙" }),
    fact({ id: "f2", subject: "陆迟", predicate: "在场", object: "青阳殿" }),
    fact({ id: "f3", subject: "林烬", predicate: "知道", object: "真相", evidenceQuote: "她在雨里读懂了那封信" }),
  ];
  const st = stateWith(facts);
  const rm = readModelFromState(st);

  it("recalls by resolved entity (alias 小林 -> char_lin matches subject 林烬)", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "write_chapter", subject: "小林" }, st, rm);
    const ids = generateCandidates(q, st, rm).map((c) => c.fact.id);
    expect(ids).toContain("f1");
    expect(ids).toContain("f3");
    expect(ids).not.toContain("f2");
  });

  it("recalls by keyword over object + evidenceQuote, tagging reasons", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "write_chapter", keywords: ["黑钥匙"] }, st, rm);
    const cands = generateCandidates(q, st, rm);
    const f1 = cands.find((c) => c.fact.id === "f1");
    expect(f1?.candidateReasons).toContain("keyword_match");
  });

  it("returns all live-ish facts when query has no terms (broad recall)", () => {
    const q = normalizeQuery({ atChapter: 5, purpose: "context_compile" }, st, rm);
    expect(generateCandidates(q, st, rm).length).toBe(3);
  });
});

describe("generateCandidates — legacy state robustness (raw-cast hydration)", () => {
  // FileSystemSnapshotStore.hydrate() raw-casts truth.json to RuntimeState
  // WITHOUT RuntimeStateSchema.parse, so a pre-PM-1 snapshot yields
  // `temporalFacts: undefined`. generateCandidates must not throw — this is the
  // same landmine class apply-delta already guards (see apply-delta.test.ts).
  // Regression: orchestrator getProjectContext -> compileContext -> retrieve ->
  // generateCandidates crashed with "Cannot read properties of undefined
  // (reading 'map')" loading an old book.
  function legacyState(): RuntimeState {
    const s: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: ["小林"], knownInfo: [], unknownInfo: [] }],
    };
    delete (s as { temporalFacts?: unknown }).temporalFacts;
    return s;
  }

  it("tolerates missing temporalFacts on a broad (no-terms) query", () => {
    const st = legacyState();
    const rm = readModelFromState(st);
    const q = normalizeQuery({ atChapter: 5, purpose: "context_compile" }, st, rm);
    expect(() => generateCandidates(q, st, rm)).not.toThrow();
    expect(generateCandidates(q, st, rm)).toEqual([]);
  });

  it("tolerates missing temporalFacts on a term-bearing query", () => {
    const st = legacyState();
    const rm = readModelFromState(st);
    const q = normalizeQuery({ atChapter: 5, purpose: "write_chapter", subject: "小林" }, st, rm);
    expect(() => generateCandidates(q, st, rm)).not.toThrow();
    expect(generateCandidates(q, st, rm)).toEqual([]);
  });
});
