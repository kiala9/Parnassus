import { describe, it, expect } from "vitest";
import { compileContext, type CompileContextInput } from "./compile.js";
import { emptyRuntimeState, type RuntimeState, type TemporalFact } from "@muses/writing-contracts";

function fact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "f", subject: "林烬", predicate: "规则", object: "灵脉不可逆流",
    validFrom: 1, validUntil: null, sourceChapter: 1,
    provenance: "authored", confidence: 0.9, status: "canonical", ...over,
  };
}
function plan(over: Record<string, unknown> = {}) {
  return { frontmatter: { chapter: 8, threadRefs: [], ...(over.frontmatter as object ?? {}) }, body: String(over.body ?? "") } as never;
}
function stateWith(over: Partial<RuntimeState> = {}): RuntimeState {
  return { ...emptyRuntimeState(), ...over };
}
function input(over: Partial<CompileContextInput> = {}): CompileContextInput {
  return { state: stateWith(), plan: plan(), atChapter: 8, ...over };
}

describe("compileContext L1 long-term", () => {
  it("includes non-empty bible storyFrame and bookRules", () => {
    const state = stateWith({
      bookBible: { storyFrame: "少年逆袭", volumeMap: "", roles: "", bookRules: "灵脉不可逆流", rawPendingHooks: "" },
    });
    const out = compileContext(input({ state }));
    const ids = out.longTerm.map((i) => i.sourceId);
    expect(ids).toContain("bible/storyFrame");
    expect(ids).toContain("bible/bookRules");
    expect(out.longTerm.every((i) => i.layer === "long_term" && i.reason.length > 0)).toBe(true);
  });

  it("includes world_rule / character_core facts via retrieve, reason = explanation", () => {
    const state = stateWith({ temporalFacts: [fact({ id: "wr1", predicate: "规则", object: "灵脉不可逆流" })] });
    const out = compileContext(input({ state }));
    const f = out.longTerm.find((i) => i.sourceId === "wr1");
    expect(f?.sourceKind).toBe("fact");
    expect(f?.reason.length).toBeGreaterThan(0);
    expect(f?.excerpt).toContain("灵脉");
  });
});
