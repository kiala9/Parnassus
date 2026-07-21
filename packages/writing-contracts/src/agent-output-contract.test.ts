import { describe, expect, it } from "vitest";
import { agentOutputContract } from "./agent-output-contract.js";

describe("agentOutputContract", () => {
  it("writer: CHAPTER_END sentinel with zero settle (stop on sighting)", () => {
    expect(agentOutputContract("writer")).toEqual({
      sentinel: "CHAPTER_END",
      settleMs: 0,
      hardCapMs: 1_200_000,
    });
  });

  it("planner: PLAN_END sentinel with zero settle", () => {
    expect(agentOutputContract("planner")).toEqual({
      sentinel: "PLAN_END",
      settleMs: 0,
      hardCapMs: 1_200_000,
    });
  });

  it("reviser: REVISION_END with the 15s settle (NOTES arrive up to 10s after END)", () => {
    expect(agentOutputContract("reviser")).toEqual({
      sentinel: "REVISION_END",
      settleMs: 15_000,
      hardCapMs: 600_000,
    });
  });

  it("auditor/extractor/reconciler: no sentinel, 10min hard cap", () => {
    for (const agent of ["auditor", "extractor", "reconciler"]) {
      const contract = agentOutputContract(agent);
      expect(contract.sentinel).toBeUndefined();
      expect(contract.settleMs).toBeUndefined();
      expect(contract.hardCapMs).toBe(600_000);
    }
  });

  it("architect: 20min hard cap + 5min streaming output-idle (no sentinel)", () => {
    expect(agentOutputContract("architect")).toEqual({
      hardCapMs: 1_200_000,
      outputIdleMs: 300_000,
    });
  });

  it("writer: no outputIdleMs (pre-sentinel silence must not inherit Architect idle)", () => {
    expect(agentOutputContract("writer").outputIdleMs).toBeUndefined();
  });

  it("unknown agent: default 5min hard cap, no sentinel", () => {
    expect(agentOutputContract("composer")).toEqual({ hardCapMs: 300_000 });
    expect(agentOutputContract("nonexistent-agent")).toEqual({
      hardCapMs: 300_000,
    });
  });
});
