import { describe, expect, it } from "vitest";
import type { AuditReport, RouterConfig, StatePatchProposal } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { createDefaultLengthContract } from "./length-contract.js";
import { Pipeline } from "./pipeline.js";

function harness(): Pipeline {
  const registry = new AgentRegistry();
  registry.register({ name: "composer", invoke: async () => ({}) });
  registry.register({
    name: "writer",
    invoke: async () => ({ chapterTitle: "短稿", chapterText: "字".repeat(6) }),
  });
  registry.register({
    name: "reviser",
    invoke: async () => ({ revisedText: "字".repeat(8) }),
  });
  return new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock", temperature: 0 },
      routes: [],
    } satisfies RouterConfig),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    bookId: "length-test",
  });
}

const proposal: StatePatchProposal = {
  proposalId: "proposal-length",
  generatedAt: "2026-08-09T00:00:00.000Z",
  generatedBy: {
    agent: "reconciler",
    agentVersion: "1",
    promptVersion: "1",
    model: "mock",
    provider: "mock",
  },
  chapter: 1,
  jsonDelta: { chapter: 1, summaryAppends: [], notes: [] },
  diffView: { line: "", table: "", yamlPatch: "" },
  rationale: "test",
  decision: "pending",
};

const audit: AuditReport = {
  reportId: "audit-length",
  generatedAt: "2026-08-09T00:00:00.000Z",
  chapter: 1,
  passed: true,
  issues: [],
  summary: "ok",
  generatedBy: {
    agent: { name: "auditor", version: "1" },
    promptRef: { agent: "auditor", version: "1", language: "zh", domain: "webnovel" },
    model: "mock",
    provider: "mock",
  },
};

describe("Pipeline length acceptance invariant", () => {
  it("stores a Writer draft above 0.50 but below 0.85 as revisable and invalid", async () => {
    const pipeline = harness();
    pipeline.rehydrateForRetry({ chapter: 1, targetPhase: "awaiting_write" });
    await pipeline.write({ targetWords: 10 });
    expect(pipeline.phase()).toBe("awaiting_review");
    expect(pipeline.currentLengthValidation()).toMatchObject({
      coverage: "AVAILABLE",
      actualCount: 6,
      valid: false,
      violation: { code: "LENGTH_FAIL", overridePolicy: "NEVER" },
    });
  });

  it("allows identical repin, rejects conflict, and revalidates restored text", () => {
    const pipeline = harness();
    const contract = createDefaultLengthContract(10);
    expect(pipeline.pinLengthContract(contract)).toEqual(contract);
    expect(pipeline.pinLengthContract({ ...contract })).toEqual(contract);
    expect(() => pipeline.pinLengthContract(createDefaultLengthContract(20))).toThrow(/conflicting/);

    pipeline.rehydrateForRetry({
      chapter: 1,
      targetPhase: "awaiting_decisions",
      chapterText: "字".repeat(6),
      reconcilerProposal: proposal,
      auditReport: audit,
      lengthContract: contract,
    });
    expect(() => pipeline.approve()).toThrow(/LENGTH_FAIL.*6.*8/);
    expect(pipeline.phase()).toBe("awaiting_decisions");

    pipeline.loadRevisionSnapshot({
      chapterText: "字".repeat(8),
      proposal,
      audit,
    });
    expect(pipeline.currentLengthValidation()).toMatchObject({ actualCount: 8, valid: true });
    expect(() => pipeline.approve()).not.toThrow();
  });

  it("clones and deeply freezes pinned JSON contracts without exposing mutable state", () => {
    const pipeline = harness();
    const jsonContract = JSON.parse(JSON.stringify(createDefaultLengthContract(10))) as Record<string, unknown>;
    const pinned = pipeline.pinLengthContract(jsonContract);
    expect(Object.isFrozen(pinned)).toBe(true);
    expect(Object.isFrozen(pipeline.currentLengthValidation("字".repeat(6)))).toBe(true);

    jsonContract.minAcceptable = 1;
    expect(() => {
      (pinned as { minAcceptable: number }).minAcceptable = 1;
    }).toThrow();
    expect(pipeline.currentLengthValidation("字".repeat(6))).toMatchObject({
      actualCount: 6,
      valid: false,
      contract: { minAcceptable: 8 },
    });
    expect(pipeline.pinLengthContract(JSON.parse(JSON.stringify(createDefaultLengthContract(10))))).toEqual(
      createDefaultLengthContract(10),
    );
  });

  it("reports legacy/imported coverage unavailable unless a contract is supplied", () => {
    const pipeline = harness();
    pipeline.importChapter({ chapter: 1, text: "旧稿" });
    expect(pipeline.currentLengthValidation()).toEqual({
      coverage: "UNAVAILABLE",
      valid: false,
      reason: "NO_LENGTH_CONTRACT",
    });
  });

  it("revalidates direct edits and successful revisions against exact current text", async () => {
    const contract = createDefaultLengthContract(10);
    const edited = harness();
    edited.importChapter({ chapter: 1, text: "字".repeat(6), lengthContract: contract });
    expect(edited.currentLengthValidation()).toMatchObject({ actualCount: 6, valid: false });
    edited.editDraft({ newText: "字".repeat(8) });
    expect(edited.currentLengthValidation()).toMatchObject({ actualCount: 8, valid: true });

    const revised = harness();
    revised.importChapter({ chapter: 1, text: "字".repeat(6), lengthContract: contract });
    await revised.revise({ mode: "instruct" });
    expect(revised.currentLengthValidation()).toMatchObject({ actualCount: 8, valid: true });
  });
});
