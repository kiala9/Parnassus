import { describe, expect, expectTypeOf, it } from "vitest";

import {
  compileContextV0,
  compileUnboundAgentContexts,
  deriveRequiredPlan,
  verifyCompileContextV0,
} from "./index.js";

describe("context compiler public barrel", () => {
  it("exports only the pure compiler and verifier entry points", () => {
    expect(typeof deriveRequiredPlan).toBe("function");
    expect(typeof compileUnboundAgentContexts).toBe("function");
    expect(typeof compileContextV0).toBe("function");
    expect(typeof verifyCompileContextV0).toBe("function");
    expectTypeOf<ReturnType<typeof compileContextV0>>().toEqualTypeOf<ReturnType<typeof compileUnboundAgentContexts>>();
  });
});
