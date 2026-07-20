import { describe, it, expect } from "vitest";
import { compileContext } from "./compile.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function f(over: Partial<TemporalFact>): TemporalFact {
  return { id: "f", subject: "林烬", predicate: "拥有", object: "黑钥匙", validFrom: 1, validUntil: null, sourceChapter: 1, provenance: "extracted", confidence: 0.8, status: "canonical", ...over };
}
const planAt = (ch: number, body = "林烬") => ({ frontmatter: { chapter: ch, threadRefs: [] }, body } as never);

describe("PM-3 spoiler safety + golden selection", () => {
  const state: RuntimeState = {
    ...emptyRuntimeState(),
    characters: [{ id: "char_lin", name: "林烬", role: "protagonist", tags: [], aliases: [], knownInfo: [], unknownInfo: [] }],
    temporalFacts: [
      f({ id: "live", validFrom: 2, validUntil: null, sourceChapter: 6 }),
      f({ id: "future", subject: "林烬", predicate: "知道", object: "真相", validFrom: 12, sourceChapter: 12 }),
      f({ id: "expired", subject: "林烬", predicate: "持有", object: "木剑", validFrom: 1, validUntil: 3, sourceChapter: 1 }),
    ],
  };
  const readModel = readModelFromState(state);

  it("never surfaces a future or expired fact when writing chapter 8", () => {
    const out = compileContext({ state, plan: planAt(8), atChapter: 8, readModel });
    const all = [...out.longTerm, ...out.recent, ...out.query].map((i) => i.sourceId);
    expect(all).toContain("live");
    expect(all).not.toContain("future");  // spoiler
    expect(all).not.toContain("expired"); // no longer true
  });

  it("every context item has a non-empty reason and excerpt", () => {
    const out = compileContext({ state, plan: planAt(8), atChapter: 8, readModel });
    for (const i of [...out.longTerm, ...out.recent, ...out.query]) {
      expect(i.reason.length).toBeGreaterThan(0);
      expect(i.excerpt.length).toBeGreaterThan(0);
    }
  });
});
