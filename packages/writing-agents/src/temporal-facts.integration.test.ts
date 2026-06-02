import { describe, it, expect } from "vitest";
import { applyDelta, factsValidAt } from "@muses/writing-core";
import { emptyRuntimeState, RuntimeStateDeltaSchema } from "@muses/writing-contracts";
import { liftTemporalFactCandidates } from "./reconciler.js";

describe("temporal facts end-to-end", () => {
  it("lift → applyDelta → factsValidAt", () => {
    const delta = liftTemporalFactCandidates(
      RuntimeStateDeltaSchema.parse({ chapter: 5 }),
      [{ subject: "林秋", predicate: "位于", object: "青阳殿" }],
      5,
    );
    const state = applyDelta(emptyRuntimeState(), delta);
    expect(factsValidAt(state.temporalFacts, 5)).toHaveLength(1);
    expect(factsValidAt(state.temporalFacts, 4)).toHaveLength(0);
  });
});
