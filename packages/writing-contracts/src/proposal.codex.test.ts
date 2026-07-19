import { describe, expect, it } from "vitest";
import { StatePatchProposalSchema } from "./proposal.js";

function baseProposal() {
  return {
    proposalId: "p1",
    generatedAt: "t",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0",
      promptVersion: "0",
      model: "m",
      provider: "x",
    },
    chapter: 1,
    jsonDelta: { chapter: 1, summaryAppends: [], summaryConsolidations: [], notes: [] },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "r",
  };
}

describe("StatePatchProposalSchema.codexOps", () => {
  it("is undefined when omitted", () => {
    const p = StatePatchProposalSchema.parse(baseProposal());

    expect(p.codexOps).toBeUndefined();
    expect(p.codexOps ?? []).toEqual([]);
  });

  it("accepts codexOps", () => {
    const p = StatePatchProposalSchema.parse({
      ...baseProposal(),
      codexOps: [{ type: "archive", id: "codex:character:x", expectedVersion: 1 }],
    });

    expect(p.codexOps).toHaveLength(1);
  });
});
