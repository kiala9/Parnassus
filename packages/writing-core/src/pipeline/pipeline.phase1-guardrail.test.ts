import { afterEach, describe, expect, it } from "vitest";
import type { PipelinePhase, RouterConfig } from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { finalizeEmergencyPrompt } from "../context/emergency-prompt-receipt.js";
import { createEmptyPhase1RequiredContext } from "../codex/required-codex-context.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { AgentRegistry, type AgentContext } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const disposals: Array<() => void> = [];

afterEach(() => {
  while (disposals.length > 0) disposals.pop()?.();
});

function receipt() {
  return finalizeEmergencyPrompt({
    promptPrefix: "prefix",
    promptSuffix: "suffix",
    requiredProjections: [],
    promptSerializationVersion: "phase-1-test-v1",
    rendererRegistry: {},
  }).receipt;
}

function emitWriterCall(
  ctx: AgentContext,
  index: number,
  providerRequestCount = 1,
): void {
  ctx.bus.emit({
    type: "llm.call",
    eventId: `writer-${index}`,
    timestamp: "2026-08-09T00:00:00.000Z",
    bookId: ctx.bookId,
    chapter: ctx.chapter,
    agent: "writer",
    stage: ctx.stage as PipelinePhase,
    route: ctx.route,
    promptHash: `prompt-${index}`,
    durationMs: 1,
    status: "success",
    providerRequestCount,
  });
}

function harness(composer: (input: unknown) => Promise<unknown>, writer?: (ctx: AgentContext) => Promise<unknown>) {
  const bus = new EventBus();
  const registry = new AgentRegistry();
  registry.register({ name: "composer", invoke: composer });
  registry.register({
    name: "writer",
    invoke: async (_input, ctx) => writer?.(ctx) ?? {
      chapterTitle: "正文",
      chapterText: "字".repeat(2500),
      emergencyContextReceipt: receipt(),
    },
  });
  const codexStore = emptyCodexStore();
  disposals.push(() => codexStore.dispose());
  const pipeline = new Pipeline({
    bus,
    router: new Router({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "mock", model: "phase1-model", temperature: 0 },
      allowStyleClassMixing: false,
    } satisfies RouterConfig),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    codexStore: codexStore.store,
    bookId: "phase1-book",
  });
  pipeline.setActiveRunId("phase1-run");
  pipeline.skipPlanning(1);
  return { pipeline, bus };
}

describe("Pipeline Phase -1 guardrail evidence", () => {
  it("emits a durable-safe compose blocker with zero Writer counts", async () => {
    const emptyHash = receipt().requiredRefSetHash;
    const { pipeline, bus } = harness(async () => {
      throw Object.assign(new Error("missing"), {
        code: "UNRESOLVED_REF",
        reason: "required ref is missing",
        refId: "C9",
        resolvedRefIds: [],
        requiredRefSetHash: emptyHash,
      });
    });

    await expect(pipeline.compose({ runId: "phase1-run" })).rejects.toThrow("missing");
    const snapshot = pipeline.latestPhase1GuardrailSnapshot();
    expect(snapshot).toMatchObject({
      lifecycleStatus: "BLOCKED",
      blocker: { code: "UNRESOLVED_REF", refId: "C9" },
      writerInvocationCount: 0,
      writerModelCallCount: 0,
      routeAuthority: { owner: "router-config", version: 2 },
    });
    expect(bus.historyOf("pipeline.phase1Guardrail")).toHaveLength(1);
    expect(JSON.stringify(snapshot)).not.toMatch(/unknownInfo|hidden motivation|secret clues|projectionPayload/);
  });

  it("records formal entry, every actual call, receipt, exact length failure, and frozen reads", async () => {
    const phase1RequiredContext = createEmptyPhase1RequiredContext();
    const { pipeline, bus } = harness(
      async () => ({ phase1RequiredContext }),
      async (ctx) => {
        emitWriterCall(ctx, 1);
        emitWriterCall(ctx, 2, 3);
        return {
          chapterTitle: "短稿",
          chapterText: "字".repeat(2071),
          emergencyContextReceipt: receipt(),
        };
      },
    );

    await pipeline.compose({ runId: "phase1-run" });
    await pipeline.write({ targetWords: 2500 });
    expect(pipeline.latestPhase1GuardrailSnapshot()).toMatchObject({
      lifecycleStatus: "PROMPT_VERIFIED",
      writerInvocationCount: 1,
      writerModelCallCount: 4,
      validatorCoverage: { receiptByteVerification: "AVAILABLE" },
      selectedRoute: { model: "phase1-model" },
    });
    const beforeReadOnlyValidation = bus.historyOf("pipeline.phase1Guardrail").length;
    expect(pipeline.currentLengthValidation()).toMatchObject({ actualCount: 2071, valid: false });
    expect(bus.historyOf("pipeline.phase1Guardrail")).toHaveLength(beforeReadOnlyValidation);
    expect(() => pipeline.assertArtifactAcceptable()).toThrow(/LENGTH_FAIL/);
    const blocked = pipeline.latestPhase1GuardrailSnapshot();
    expect(blocked).toMatchObject({
      lifecycleStatus: "BLOCKED",
      blocker: { code: "LENGTH_FAIL", actualCount: 2071, requiredMinimum: 2125 },
      validatorCoverage: {
        lengthPolicy: {
          coverage: "AVAILABLE",
          countingPolicyVersion: "cjk-content-chars-v1",
          actualCount: 2071,
          minimumRequired: 2125,
        },
      },
    });
    expect(Object.isFrozen(blocked)).toBe(true);
    expect(Object.isFrozen(blocked?.validatorCoverage.lengthPolicy)).toBe(true);
    expect(() => {
      (blocked as { chapter: number }).chapter = 99;
    }).toThrow();
    expect(pipeline.latestPhase1GuardrailSnapshot()?.chapter).toBe(1);

    pipeline.editDraft({ newText: "字".repeat(2125) });
    expect(() => pipeline.assertArtifactAcceptable()).not.toThrow();
    expect(pipeline.latestPhase1GuardrailSnapshot()).toMatchObject({
      lifecycleStatus: "VALIDATED",
      validatorCoverage: {
        lengthPolicy: { actualCount: 2125, minimumRequired: 2125 },
      },
    });
    expect(pipeline.latestPhase1GuardrailSnapshot()?.blocker).toBeUndefined();

    const evidence = bus.historyOf("pipeline.phase1Guardrail").map((event) => event.snapshot);
    expect(evidence.some((item) => item.writerInvocationCount === 1 && item.writerModelCallCount === 0)).toBe(true);
    expect(evidence.some((item) => item.writerModelCallCount === 1)).toBe(true);
    expect(evidence.some((item) => item.writerModelCallCount === 4)).toBe(true);
  });

  it("keeps formal/model counts observable on unrelated Writer failure", async () => {
    const { pipeline, bus } = harness(
      async () => ({ phase1RequiredContext: createEmptyPhase1RequiredContext() }),
      async (ctx) => {
        emitWriterCall(ctx, 1);
        throw new Error("provider offline");
      },
    );
    await pipeline.compose({ runId: "phase1-run" });
    await expect(pipeline.write({ targetWords: 2500 })).rejects.toThrow("provider offline");
    expect(pipeline.latestPhase1GuardrailSnapshot()).toMatchObject({
      lifecycleStatus: "CONTEXT_READY",
      writerInvocationCount: 1,
      writerModelCallCount: 1,
    });
    expect(bus.historyOf("pipeline.phase1Guardrail").at(-1)?.snapshot.blocker).toBeUndefined();
  });

  it("records receipt mismatch as formal=1/model=0 without dispatch evidence", async () => {
    const { pipeline } = harness(
      async () => ({ phase1RequiredContext: createEmptyPhase1RequiredContext() }),
      async () => {
        throw Object.assign(new Error("receipt tampered"), {
          code: "EMERGENCY_RECEIPT_MISMATCH",
          reason: "receipt tampered",
        });
      },
    );
    await pipeline.compose({ runId: "phase1-run" });
    await expect(pipeline.write({ targetWords: 2500 })).rejects.toThrow("receipt tampered");
    expect(pipeline.latestPhase1GuardrailSnapshot()).toMatchObject({
      lifecycleStatus: "BLOCKED",
      blocker: { code: "EMERGENCY_RECEIPT_MISMATCH" },
      writerInvocationCount: 1,
      writerModelCallCount: 0,
    });
  });

  it("rehydrates cold-restart evidence before writing and preserves cumulative attempts", async () => {
    const previousReceipt = receipt();
    const { pipeline, bus } = harness(
      async () => ({ phase1RequiredContext: createEmptyPhase1RequiredContext() }),
      async (ctx) => {
        emitWriterCall(ctx, 1, 2);
        return {
          chapterTitle: "恢复稿",
          chapterText: "字".repeat(2500),
          emergencyContextReceipt: previousReceipt,
        };
      },
    );
    pipeline.resetAfterAbort();
    pipeline.rehydrateForRetry({ chapter: 1, targetPhase: "awaiting_write" });
    pipeline.rehydratePhase1GuardrailSnapshot({
      schemaVersion: 1,
      runId: "phase1-run",
      chapter: 1,
      lifecycleStatus: "BLOCKED",
      stage: "awaiting_decisions",
      resolvedRefIds: [],
      requiredRefSetHash: previousReceipt.requiredRefSetHash,
      emergencyContextReceipt: previousReceipt,
      blocker: {
        code: "LENGTH_FAIL",
        reason: "old short draft",
        actualCount: 2071,
        requiredMinimum: 2125,
      },
      validatorCoverage: {
        requiredRefResolution: "AVAILABLE",
        receiptByteVerification: "AVAILABLE",
        lengthPolicy: {
          coverage: "AVAILABLE",
          countingPolicyVersion: "cjk-content-chars-v1",
          actualCount: 2071,
          minimumRequired: 2125,
        },
      },
      routeAuthority: { owner: "router-config", version: 2 },
      writerInvocationCount: 1,
      writerModelCallCount: 3,
    });

    expect(Object.isFrozen(pipeline.latestPhase1GuardrailSnapshot())).toBe(true);
    await pipeline.write({ targetWords: 2500 });

    expect(pipeline.latestPhase1GuardrailSnapshot()).toMatchObject({
      lifecycleStatus: "PROMPT_VERIFIED",
      writerInvocationCount: 2,
      writerModelCallCount: 5,
      emergencyContextReceipt: previousReceipt,
      selectedRoute: { model: "phase1-model" },
    });
    expect(pipeline.latestPhase1GuardrailSnapshot()?.blocker).toBeUndefined();
    const recoveredCounts = bus.historyOf("pipeline.phase1Guardrail").map((event) =>
      event.snapshot.writerModelCallCount);
    expect(recoveredCounts[0]).toBe(3);
    expect(recoveredCounts).toContain(5);
    expect(recoveredCounts.at(-1)).toBe(5);
  });
});
