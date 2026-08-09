import { describe, expect, it, vi } from "vitest";
import type { RouterConfig } from "@muses/writing-contracts";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { WriterContextMaterializerV0, frozenResolvedRouteTokenV0 } from "../context/materialize-writer-context-v0.js";
import type {
  MaterializedWriterContextV0,
  VerifiedReadyWriterContextV0,
  WriterContextRuntimeV0,
} from "../context/materialize-writer-context-v0.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline, type PipelineWriterRouteAuthoritySnapshotV0 } from "./pipeline.js";

function frozenReady(marker: string): VerifiedReadyWriterContextV0 {
  const route = frozenResolvedRouteTokenV0({
    matched: true,
    provider: "mock",
    model: "formal-model",
    temperature: 0,
  });
  return Object.freeze({
    result: Object.freeze({ status: "READY", marker }),
    agentContextKey: Object.freeze({ marker }),
    bundleEnvelope: Object.freeze({ marker }),
    validationContext: Object.freeze({
      marker,
      payload: Object.freeze({
        lengthContract: Object.freeze({
          target: 2500,
          minAcceptable: 1700,
          metric: "CJK_CONTENT_CHARS",
          includePunctuation: false,
          countingPolicyVersion: "cjk-content-chars-v1",
        }),
      }),
    }),
    validationPlan: Object.freeze({ marker }),
    invocation: Object.freeze({
      marker,
      payload: Object.freeze({ payload: Object.freeze({ modelRoute: route }) }),
    }),
  }) as unknown as VerifiedReadyWriterContextV0;
}

function blocked(): MaterializedWriterContextV0 {
  return Object.freeze({
    status: "BLOCKED",
    result: Object.freeze({
      schemaVersion: "writer-context-build-result-v0",
      status: "BLOCKED",
      blockers: Object.freeze([{ code: "INCOMPLETE_CONTEXT_CONTRACT", detailKey: "missing required ref" }]),
    }),
  }) as MaterializedWriterContextV0;
}

function finalizationStubs() {
  const receipt = Object.freeze({
    status: "COMMITTED" as const,
    artifactId: "writer-artifact-1",
    artifactCommitHash: `sha256:${"d".repeat(64)}`,
    draftContentHash: `sha256:${"e".repeat(64)}`,
    executionContextId: `sha256:${"f".repeat(64)}`,
  });
  return {
    finalizeWriterDraft: vi.fn(async () => receipt),
    verifyCommittedArtifact: vi.fn(async () => receipt),
    requirePriorCommittedArtifact: vi.fn(async () => receipt),
  };
}

function harness(runtime: WriterContextRuntimeV0, observeRouteAuthority?: (snapshot: (chapterNumber: number) => PipelineWriterRouteAuthoritySnapshotV0) => void) {
  const registry = new AgentRegistry();
  const composer = vi.fn(async () => ({ legacy: true }));
  const writer = vi.fn(async () => ({
    chapterTitle: "formal",
    chapterText: "字".repeat(2500),
    rawResponse: "formal",
  }));
  registry.register({ name: "composer", invoke: composer });
  registry.register({ name: "writer", invoke: writer });
  const codex = emptyCodexStore();
  const rootDir = mkdtempSync(join(tmpdir(), "muses-pipeline-writer-v0-"));
  const spies = [
    vi.spyOn(WriterContextMaterializerV0.prototype, "materializeWriterContext").mockImplementation((input) => runtime.materializeWriterContext(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "verifyReadyWriterContext").mockImplementation((input) => runtime.verifyReadyWriterContext(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "finalizeWriterDraft").mockImplementation((input) => runtime.finalizeWriterDraft(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "verifyCommittedArtifact").mockImplementation((input) => runtime.verifyCommittedArtifact(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "requirePriorCommittedArtifact").mockImplementation((input) => runtime.requirePriorCommittedArtifact(input)),
  ];
  const pipeline = new Pipeline({
    bus: new EventBus(),
    router: new Router({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "mock", model: "formal-model", temperature: 0 },
      allowStyleClassMixing: false,
    } satisfies RouterConfig),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    codexStore: codex.store,
    bookId: "formal-book",
    writerContextRuntimeRootDir: rootDir,
    writerContextRuntimeFactory: (authority) => {
      observeRouteAuthority?.(authority.snapshotWriterRoutes);
      return {
        dependencies: {} as never,
        bindFormalWriterVerifier: () => undefined,
      };
    },
  });
  pipeline.setActiveRunId("run-formal");
  pipeline.skipPlanning(1);
  Object.assign(pipeline, {
    pendingChapterSpecReceipt: Object.freeze({ artifactId: "chapter-spec-1", status: "APPLIED" }),
  });
  return { pipeline, composer, writer, dispose: () => {
    for (const spy of spies) spy.mockRestore();
    codex.dispose();
    rmSync(rootDir, { recursive: true, force: true });
  } };
}

describe("Pipeline formal Writer context runtime", () => {
  it("rejects a caller-supplied runtime factory before it can enter publication authority", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "muses-malicious-writer-runtime-v0-"));
    const codex = emptyCodexStore();
    try {
      expect(() => new Pipeline({
        bus: new EventBus(),
        router: new Router({ schemaVersion: 2, agents: {}, defaults: { provider: "mock", model: "formal-model", temperature: 0 }, allowStyleClassMixing: false }),
        snapshotStore: new InMemorySnapshotStore(),
        registry: new AgentRegistry(),
        runtime: new MockAgentRuntime(),
        codexStore: codex.store,
        bookId: "malicious-formal-book",
        writerContextRuntimeRootDir: rootDir,
        writerContextRuntimeFactory: (() => ({
          ...finalizationStubs(),
          materializeWriterContext: vi.fn(),
          verifyReadyWriterContext: vi.fn(),
        })) as never,
      })).toThrow();
      expect(readdirSync(rootDir)).toEqual([]);
    } finally {
      codex.dispose();
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("fails closed on BLOCKED without calling legacy Composer or Writer", async () => {
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => blocked()),
      verifyReadyWriterContext: vi.fn(async (candidate) => candidate),
    };
    const h = harness(runtime);
    try {
      await expect(h.pipeline.compose({ runId: "run-formal" })).rejects.toThrow("INCOMPLETE_CONTEXT_CONTRACT");
      expect(h.composer).not.toHaveBeenCalled();
      expect(h.writer).not.toHaveBeenCalled();
      expect(runtime.verifyReadyWriterContext).not.toHaveBeenCalled();
    } finally {
      h.dispose();
    }
  });

  it("passes only the last reverified issuance to Writer with no tool host", async () => {
    const issued = frozenReady("issued");
    const reverified = frozenReady("reverified");
    const materialized = Object.freeze({ status: "READY" as const, ...issued });
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => materialized),
      verifyReadyWriterContext: vi.fn(async (candidate) => {
        expect(candidate).toBe(materialized);
        return reverified;
      }),
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      expect(h.composer).not.toHaveBeenCalled();
      expect(composed).toEqual({ formalWriterContextBuild: issued.result });

      h.pipeline.setRouteOverrideForRun({ provider: "override", model: "override-model", temperature: 1 });
      Object.assign(h.pipeline, {
        router: new Router({
          schemaVersion: 2,
          agents: {},
          defaults: { provider: "hot", model: "hot-model", temperature: 1 },
          allowStyleClassMixing: false,
        } satisfies RouterConfig),
      });
      await h.pipeline.write({
        formalWriterContext: frozenReady("caller-crafted"),
        memo: "legacy memo",
        context: composed,
        targetWords: 2500,
      });
      expect(runtime.verifyReadyWriterContext).toHaveBeenCalledTimes(1);
      expect(h.writer).toHaveBeenCalledTimes(1);
      const [input, ctx] = h.writer.mock.calls[0]!;
      expect((input as { formalWriterContext: unknown }).formalWriterContext).toBe(reverified);
      expect(ctx.toolHost).toBeUndefined();
      expect(ctx.route).toEqual({
        matched: true,
        provider: "mock",
        model: "formal-model",
        temperature: 0,
      });
    } finally {
      h.dispose();
    }
  });

  it("rejects a conflicting caller target before Writer and cannot lower the frozen minimum", async () => {
    const issued = frozenReady("issued");
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 1 }))
        .rejects.toThrow("CONTRACT_EDGE_MISMATCH");
      expect(h.writer).not.toHaveBeenCalled();
    } finally {
      h.dispose();
    }
  });

  it("makes zero Writer calls when the final READY reread fails", async () => {
    const issued = frozenReady("issued");
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => {
        throw new Error("CONTEXT_HASH_MISMATCH: bundle disappeared");
      }),
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .rejects.toThrow("CONTEXT_HASH_MISMATCH");
      expect(h.writer).not.toHaveBeenCalled();
    } finally {
      h.dispose();
    }
  });

  it("snapshots the live Router, config, and run override as one formal route authority", () => {
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => blocked()),
      verifyReadyWriterContext: vi.fn(async (candidate) => candidate),
    };
    let snapshot!: (chapterNumber: number) => PipelineWriterRouteAuthoritySnapshotV0;
    const h = harness(runtime, (authority) => { snapshot = authority; });
    try {
      const before = snapshot(1);
      h.pipeline.setRouter(new Router({
        schemaVersion: 2,
        agents: {},
        defaults: { provider: "hot", model: "hot-model", temperature: 0.5 },
        allowStyleClassMixing: false,
      } satisfies RouterConfig));
      h.pipeline.setRouteOverrideForRun({ provider: "override", model: "override-model", temperature: 1 });
      const after = snapshot(1);
      expect(after.routingPolicyVersion).not.toBe(before.routingPolicyVersion);
      expect(after.routes).toEqual({
        planner: expect.objectContaining({ provider: "override", model: "override-model" }),
        writer: expect.objectContaining({ provider: "override", model: "override-model" }),
        reviser: expect.objectContaining({ provider: "override", model: "override-model" }),
        auditor: expect.objectContaining({ provider: "override", model: "override-model" }),
      });
      expect(Object.isFrozen(after.routes)).toBe(true);
    } finally { h.dispose(); }
  });

  it("finishes one immutable route authority before decision listeners mutate config, Router, or override", () => {
    const runtime: WriterContextRuntimeV0 = { ...finalizationStubs(), materializeWriterContext: vi.fn(async () => blocked()), verifyReadyWriterContext: vi.fn(async (candidate) => candidate) };
    let snapshot!: (chapterNumber: number) => PipelineWriterRouteAuthoritySnapshotV0;
    const h = harness(runtime, (authority) => { snapshot = authority; });
    try {
      const mutableConfig: RouterConfig = {
        schemaVersion: 2, agents: {},
        defaults: { provider: "stable", model: "stable-model", temperature: 0 },
        allowStyleClassMixing: false,
      };
      h.pipeline.setRouter(new Router(mutableConfig, { bus: h.pipeline.eventBus, bookId: "formal-book" }));
      let mutated = false;
      h.pipeline.eventBus.on("router.decision", () => {
        if (mutated) return;
        mutated = true;
        mutableConfig.defaults.model = "listener-mutated-original";
        h.pipeline.setRouter(new Router({ ...mutableConfig, defaults: { provider: "listener", model: "listener-model", temperature: 1 } }));
        h.pipeline.setRouteOverrideForRun({ provider: "listener-override", model: "listener-override-model", temperature: 1 });
      });
      const captured = snapshot(1);
      expect(Object.values(captured.routes).every((route) => route.model === "stable-model")).toBe(true);
      const afterListener = snapshot(1);
      expect(Object.values(afterListener.routes).every((route) => route.model === "listener-override-model")).toBe(true);
      expect(afterListener.routingPolicyVersion).not.toBe(captured.routingPolicyVersion);
    } finally { h.dispose(); }
  });

  it("maps formal finalization BLOCKED to retryable awaiting_write and commits on exact retry", async () => {
    const issued = frozenReady("issued");
    const stubs = finalizationStubs();
    let first = true;
    const runtime: WriterContextRuntimeV0 = {
      ...stubs,
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
      finalizeWriterDraft: vi.fn(async () => {
        if (first) { first = false; return { status: "BLOCKED", artifactId: "writer-artifact-1", code: "VALIDATOR_COMPLETION_MISMATCH" }; }
        return stubs.finalizeWriterDraft();
      }),
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .rejects.toMatchObject({ code: "VALIDATOR_COMPLETION_MISMATCH" });
      expect(h.pipeline.phase()).toBe("awaiting_write");
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .resolves.toHaveProperty("formalArtifactCommit.status", "COMMITTED");
      expect(h.pipeline.phase()).toBe("awaiting_review");
    } finally { h.dispose(); }
  });

  it("requires durable prior chapter COMMITTED authority before chapter-2 materialization", async () => {
    const issued = frozenReady("issued");
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
      requirePriorCommittedArtifact: vi.fn(async () => { throw Object.assign(new Error("CONTEXT_HASH_MISMATCH: prior ABSENT"), { code: "CONTEXT_HASH_MISMATCH" }); }),
    };
    const h = harness(runtime);
    try {
      (h.pipeline as unknown as { sm: { setChapter(chapter: number): void } }).sm.setChapter(2);
      Object.assign(h.pipeline, { pendingChapterSpecReceipt: Object.freeze({ artifactId: "chapter-spec-2", status: "APPLIED" }) });
      await expect(h.pipeline.compose({ runId: "run-formal" })).rejects.toThrow(/prior ABSENT/);
      expect(runtime.requirePriorCommittedArtifact).toHaveBeenCalledWith(1);
      expect(runtime.materializeWriterContext).not.toHaveBeenCalled();
    } finally { h.dispose(); }
  });
});
