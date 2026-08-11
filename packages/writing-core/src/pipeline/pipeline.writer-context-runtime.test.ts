import { describe, expect, it, vi } from "vitest";
import {
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  type RouterConfig,
} from "@muses/writing-contracts";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import type { AgentRuntimeRequest } from "../llm/agent-runtime.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import {
  WriterContextMaterializerV0,
  frozenResolvedRouteTokenV0,
} from "../context/materialize-writer-context-v0.js";
import { sha256CanonicalJson, sha256Utf8 } from "../context/canonical-json.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "../context/validation-v0.js";
import {
  bindArtifactCommitPersistenceOwnerV0,
  commitArtifactForRuntimeV0,
  commitArtifactForRuntimeV3,
} from "../context/artifact-commit-v0.js";
import { createFileSystemArtifactCommitPersistenceV0 } from "../context/filesystem-content-cas-v0.js";
import type {
  FormalAuditorInvocationHandleV0,
  MaterializedWriterContextV0,
  VerifiedReadyWriterContextV0,
  WriterContextRuntimeV0,
} from "../context/materialize-writer-context-v0.js";
import { AgentRegistry } from "./agent-registry.js";
import {
  Pipeline,
  type PipelineAcceptedChapterSpecAuthorityRecordV0,
  type PipelineChapterSpecRuntimeDependenciesV0,
} from "./pipeline.js";

function emptyAcceptedRecord(chapter: number): PipelineAcceptedChapterSpecAuthorityRecordV0 {
  const planningCatalog = {
    planningCatalogSnapshotId: `catalog-empty-${chapter}`,
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    revision: { authority: "test", artifactId: `catalog-empty-${chapter}`, revision: "r1", contentHash: `sha256:${"e".repeat(64)}` as const },
    entities: [],
    openingContracts: [],
  };
  const validationSupportRegistry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "surface-registry-v0",
    claimSchemas: [],
    claimMatchers: [],
    expectedStateDeltaSchemas: [],
  });
  const planningInputSnapshot = { authority: "test", artifactId: `planning-input-${chapter}`, revision: "r1", contentHash: sha256CanonicalJson({ chapter }) };
  const artifactBase = {
    artifactId: `chapter-spec-${chapter}`,
    spec: {
      schemaVersion: 2 as const,
      chapterId: `chapter-${chapter}`,
      chapterNumber: chapter,
      planningCatalogSnapshotId: planningCatalog.planningCatalogSnapshotId,
      objective: "empty canary",
      narrativeFunctions: [],
      riskFlags: [],
      beats: [],
      codexUses: [],
      focalization: { mode: "SINGLE" as const, scopeIds: ["scope-empty"] },
      length: { target: 2500, minAcceptable: 1700, metric: "CJK_CONTENT_CHARS" as const, includePunctuation: false, countingPolicyVersion: "cjk-content-chars-v1" },
      expectedStateDeltas: [],
    },
    planningInputSnapshot,
    runtimeStampedAt: "2026-08-11T00:00:00.000Z",
  };
  const artifact = { ...artifactBase, revision: { authority: "test", artifactId: artifactBase.artifactId, revision: "r1", contentHash: sha256CanonicalJson(artifactBase) } };
  const candidateHash = sha256CanonicalJson({ candidate: chapter });
  const memoUtf8Hash = sha256Utf8("memo");
  const reportPayload = {
    candidateHash,
    memoUtf8Hash,
    memoByteLength: 4,
    planningCatalogSnapshotId: planningCatalog.planningCatalogSnapshotId,
    planningCatalogRevision: planningCatalog.revision,
    detectorId: "empty-v0",
    detectorVersion: "v0",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    mentions: [],
  };
  const unboundMentionReport = { ...reportPayload, resultHash: sha256CanonicalJson(reportPayload) };
  return {
    operationKey: sha256CanonicalJson({
      candidateHash,
      memoUtf8Hash,
      catalogRevision: planningCatalog.revision,
      planningInputSnapshot,
      registryHash: validationSupportRegistry.registryHash,
      reportHash: unboundMentionReport.resultHash,
    }),
    candidateHash,
    memoUtf8Hash,
    artifact,
    unboundMentionReport,
    validationSupportRegistry,
    planningCatalog,
  };
}

function emptyChapterSpecDependencies(): PipelineChapterSpecRuntimeDependenciesV0 {
  const records = [emptyAcceptedRecord(1), emptyAcceptedRecord(2)];
  const current = records[0]!;
  return {
    detectorId: "empty-v0",
    detectorVersion: "v0",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    pinPlanningCatalog: ({ chapterNumber }) => records[chapterNumber - 1]?.planningCatalog ?? current.planningCatalog,
    pinPlanningInputSnapshot: ({ chapterNumber }) => records[chapterNumber - 1]?.artifact.planningInputSnapshot ?? current.artifact.planningInputSnapshot,
    pinValidationSupportRegistry: ({ chapterNumber }) => records[chapterNumber - 1]?.validationSupportRegistry ?? current.validationSupportRegistry,
    detectUnboundMentions: () => [],
    prepareRevision: () => ({ commitToken: "unused", runtimeArtifactId: "unused", runtimeStampedAt: "2026-08-11T00:00:00.000Z", authority: "unused", revision: "r1" }),
    commitRevision: () => undefined,
    loadAcceptedAuthorityRecords: () => records,
  };
}

function canaryRuntimeOptions(runtimeDependencies: PipelineChapterSpecRuntimeDependenciesV0) {
  return {
    chapterSpecCanaryPreflight: {
      pinPlanningCatalog: runtimeDependencies.pinPlanningCatalog,
      pinValidationSupportRegistry: runtimeDependencies.pinValidationSupportRegistry,
    },
    chapterSpecRuntimeDependenciesFactory: () => runtimeDependencies,
  };
}

function frozenReady(marker: string): VerifiedReadyWriterContextV0 {
  const hashes = Array.from({ length: 7 }, (_, index) => sha256CanonicalJson({ marker, index }));
  const executionContextId = `sha256:${"f".repeat(64)}` as const;
  const agentContextId = hashes[4]!;
  const bundleHash = hashes[6]!;
  const validationPlanHash = hashes[2]!;
  const chapterSpecRevision = Object.freeze({
    authority: "test", artifactId: "chapter-spec:test:chapter-1", revision: "r1",
    contentHash: `sha256:${"b".repeat(64)}`,
  });
  const manuscriptSnapshotRevision = Object.freeze({
    authority: "test", artifactId: "planning-input:test", revision: "chapter:0",
    contentHash: `sha256:${"c".repeat(64)}`,
  });
  const route = frozenResolvedRouteTokenV0({
    matched: true,
    provider: "mock",
    model: "formal-model",
    temperature: 0,
  });
  return Object.freeze({
    result: Object.freeze({
      status: "READY", marker, executionContextId, agentContextId, bundleHash, validationPlanHash,
      compilationKey: Object.freeze({ chapterSpecRevision }),
      compilationKeyHash: hashes[0]!,
      repeatableReadBases: Object.freeze({ manuscriptSnapshotRevision }),
    }),
    agentContextKey: Object.freeze({ marker }),
    bundleEnvelope: Object.freeze({ marker, bundleHash }),
    validationContext: Object.freeze({
      marker,
      validationSubjectHash: hashes[1]!,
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
    validationPlan: Object.freeze({
      marker,
      validationPlanHash,
      payload: Object.freeze({ validationSubjectHash: hashes[1]! }),
    }),
    invocation: Object.freeze({
      marker,
      authorityHash: `sha256:${"a".repeat(64)}`,
      invocationHash: hashes[3]!,
      executionContextId,
      agentContextId,
      bundleHash,
      payload: Object.freeze({
        targetAgent: "WRITER",
        payload: Object.freeze({
          bundlePayload: Object.freeze({ marker }),
          frozenToolCatalog: Object.freeze([]),
          modelRoute: route,
        }),
      }),
    }),
    readyManifest: Object.freeze({
      state: "READY",
      executionContextId,
      writerAgentContextId: agentContextId,
      writerInvocationIssuanceHash: `sha256:${"a".repeat(64)}`,
      machineTokenAuthorityHash: hashes[5]!,
      bundleHash,
      validationPlanHash,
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
  const formalAuditorContext = Object.freeze({
    schemaVersion: "formal-auditor-invocation-handle-v0" as const,
    root: Object.freeze({
      runId: "run-formal",
      chapterSpecArtifactId: "chapter-spec-1",
      executionContextId: `sha256:${"f".repeat(64)}` as const,
    }),
    stageSlotHash: `sha256:${"1".repeat(64)}` as const,
    authorityHash: `sha256:${"2".repeat(64)}` as const,
    invocationHash: `sha256:${"3".repeat(64)}` as const,
  }) satisfies FormalAuditorInvocationHandleV0;
  return {
    verifyReadyForWriterInvocation: vi.fn(async (input: VerifiedReadyWriterContextV0) => input),
    finalizeWriterDraft: vi.fn(async (input: { readonly ready: VerifiedReadyWriterContextV0; readonly draft: string }) => {
      const executionContextId = input.ready.result.executionContextId;
      const invocationAuthorityHash = input.ready.invocation.authorityHash;
      const draftContentHash = sha256Utf8(input.draft);
      return Object.freeze({
        status: "COMMITTED" as const,
        artifactId: `writer-artifact:${sha256CanonicalJson({ executionContextId, draftContentHash, producerContextHash: invocationAuthorityHash })}`,
        artifactCommitHash: `sha256:${"d".repeat(64)}`,
        draftContentHash,
        executionContextId,
      });
    }),
    prepareFormalAuditor: vi.fn(async () => formalAuditorContext),
    recoverFormalChain: vi.fn(async () => Object.freeze({ status: "ABSENT" as const })),
    acceptFormalAuditorResult: vi.fn(async () => {
      throw new Error("unexpected formal Auditor decision in Writer-only harness");
    }),
    finalizeFormalReviser: vi.fn(async () => {
      throw new Error("unexpected formal Reviser finalization in Writer-only harness");
    }),
    recoverFormalAuditorResult: vi.fn(async () => undefined),
    readFormalReviserResultDraft: vi.fn(async () => undefined),
    formalReviserPublicationAuthority: vi.fn(() => {
      throw new Error("unexpected formal Reviser publication authority in Writer-only harness");
    }),
    isFormalReviserPublicationAuthority: vi.fn(() => false),
  };
}

function harness(
  runtime: WriterContextRuntimeV0,
  onFinalizerOwner?: (
    owner: WriterContextMaterializerV0,
    input: { readonly ready: VerifiedReadyWriterContextV0; readonly draft: string },
  ) => void,
  chapter = 1,
) {
  const registry = new AgentRegistry();
  const composer = vi.fn(async () => ({ legacy: true }));
  const writer = vi.fn(async () => ({
    chapterTitle: "formal",
    chapterText: "字".repeat(2500),
    rawResponse: "formal",
  }));
  registry.register({ name: "composer", invoke: composer });
  registry.register({ name: "writer", invoke: writer });
  const provider = vi.fn(async (_request: AgentRuntimeRequest) => ({
    content: [
      "=== CHAPTER_TITLE ===",
      "formal",
      "=== CHAPTER_CONTENT ===",
      "字".repeat(2500),
      "=== CHAPTER_END ===",
    ].join("\n"),
    sessionId: "formal-writer-session",
  }));
  const codex = emptyCodexStore();
  const rootDir = mkdtempSync(join(tmpdir(), "muses-pipeline-writer-v0-"));
  const chapterSpecDependencies = emptyChapterSpecDependencies();
  const spies = [
    vi.spyOn(WriterContextMaterializerV0.prototype, "materializeWriterContext").mockImplementation((input) => runtime.materializeWriterContext(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "verifyReadyWriterContext").mockImplementation((input) => runtime.verifyReadyWriterContext(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "verifyReadyForWriterInvocation").mockImplementation((input) => runtime.verifyReadyForWriterInvocation(input)),
    // The review-fix write path invokes Writer only through the runtime's
    // synchronous current-pin fence. Model that fence at this harness seam as
    // "final invocation reverification, then invoke" so the real materializer
    // fence (covered by its own tests) never runs against caller-crafted fixtures.
    vi.spyOn(WriterContextMaterializerV0.prototype, "invokeFormalWriterUnderCurrentPinFence").mockImplementation((candidate, invoke) => {
      const custom = runtime.invokeFormalWriterUnderCurrentPinFence;
      return custom !== undefined
        ? custom(candidate, invoke)
        : runtime.verifyReadyForWriterInvocation(candidate).then((verified) => invoke(verified, () => undefined));
    }),
    vi.spyOn(WriterContextMaterializerV0.prototype, "finalizeWriterDraft").mockImplementation(function (input) {
      onFinalizerOwner?.(this, input);
      return runtime.finalizeWriterDraft(input);
    }),
    vi.spyOn(WriterContextMaterializerV0.prototype, "prepareFormalAuditor").mockImplementation(function (input) {
      onFinalizerOwner?.(this, input);
      return runtime.prepareFormalAuditor(input);
    }),
    vi.spyOn(WriterContextMaterializerV0.prototype, "recoverFormalChain").mockImplementation((input) => runtime.recoverFormalChain(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "acceptFormalAuditorResult").mockImplementation((input) => runtime.acceptFormalAuditorResult(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "finalizeFormalReviser").mockImplementation((input) => runtime.finalizeFormalReviser(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "formalReviserPublicationAuthority").mockImplementation((input) => runtime.formalReviserPublicationAuthority(input)),
    vi.spyOn(WriterContextMaterializerV0.prototype, "isFormalReviserPublicationAuthority").mockImplementation((input) => runtime.isFormalReviserPublicationAuthority(input)),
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
    runtime: new MockAgentRuntime().onAgent("writer", provider),
    codexStore: codex.store,
    bookId: "formal-book",
    writerContextLaunchMode: "FORMAL_CANARY",
    ...canaryRuntimeOptions(chapterSpecDependencies),
    writerContextRuntimeRootDir: rootDir,
  });
  pipeline.setActiveRunId("run-formal");
  pipeline.skipPlanning(chapter);
  return { pipeline, composer, writer, provider, rootDir, dispose: () => {
    pipeline.disposeWriterContextRuntime();
    for (const spy of spies) spy.mockRestore();
    codex.dispose();
    rmSync(rootDir, { recursive: true, force: true });
  } };
}

describe("Pipeline formal Writer context runtime", () => {
  it("ignores a caller-supplied legacy runtime factory before it can enter publication authority", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "muses-malicious-writer-runtime-v0-"));
    const codex = emptyCodexStore();
    const maliciousFactory = vi.fn(() => ({ capturedPublicationAuthority: true }));
    let pipeline: Pipeline | undefined;
    try {
      const chapterSpecDependencies = emptyChapterSpecDependencies();
      pipeline = new Pipeline({
        bus: new EventBus(),
        router: new Router({ schemaVersion: 2, agents: {}, defaults: { provider: "mock", model: "formal-model", temperature: 0 }, allowStyleClassMixing: false }),
        snapshotStore: new InMemorySnapshotStore(),
        registry: new AgentRegistry(),
        runtime: new MockAgentRuntime(),
        codexStore: codex.store,
        bookId: "malicious-formal-book",
        writerContextLaunchMode: "FORMAL_CANARY",
        ...canaryRuntimeOptions(chapterSpecDependencies),
        writerContextRuntimeRootDir: rootDir,
        ...({ writerContextRuntimeFactory: maliciousFactory } as unknown as Record<never, never>),
      });
      expect(maliciousFactory).not.toHaveBeenCalled();
    } finally {
      pipeline?.disposeWriterContextRuntime();
      codex.dispose();
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("rejects direct physical V0/V3 artifact persistence self-issuance before any journal mutation", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "muses-direct-artifact-cap-v0-"));
    const capability = createFileSystemArtifactCommitPersistenceV0(rootDir);
    const owner = Object.freeze({ kind: "physical-caller" });
    try {
      expect(() => bindArtifactCommitPersistenceOwnerV0(capability, owner))
        .toThrow(/artifact commit persistence is not one active Pipeline issuance/);
      expect(() => commitArtifactForRuntimeV0(capability, owner, {} as never, {} as never))
        .toThrow(/artifact commit persistence is not one active Pipeline issuance/);
      expect(() => commitArtifactForRuntimeV3(capability, owner, {} as never, {} as never))
        .toThrow(/artifact commit persistence is not one active Pipeline issuance/);
      expect(readdirSync(rootDir)).toEqual([]);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("rejects the same-tuple prototype/helper path because no exact persistence or complete intent leaks", async () => {
    const issued = frozenReady("issued");
    const stubs = finalizationStubs();
    const runtime: WriterContextRuntimeV0 = {
      ...stubs,
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
      verifyReadyForWriterInvocation: vi.fn(async () => issued),
      finalizeWriterDraft: stubs.finalizeWriterDraft,
    };
    let helperError: unknown;
    let leakedPersistence: unknown;
    let interceptedOwner: WriterContextMaterializerV0 | undefined;
    let interceptedInput: { readonly ready: VerifiedReadyWriterContextV0; readonly draft: string } | undefined;
    const h = harness(runtime, (owner, input) => {
      interceptedOwner = owner;
      interceptedInput = input;
      const exposedDependencies = (owner as unknown as Record<string, unknown>)["dependencies"] as
        | { readonly artifactCommitPersistence?: unknown }
        | undefined;
      leakedPersistence = exposedDependencies?.artifactCommitPersistence ??
        (owner as unknown as Record<string, unknown>)["artifactCommitPersistence"];
      const executionContextId = input.ready.result.executionContextId;
      const invocationAuthorityHash = input.ready.invocation.authorityHash;
      const draft = input.draft;
      const draftContentHash = sha256Utf8(draft);
      const artifactId = `writer-artifact:${sha256CanonicalJson({
        executionContextId,
        draftContentHash,
        producerContextHash: invocationAuthorityHash,
      })}`;
      try {
        commitArtifactForRuntimeV0(leakedPersistence as never, owner, {
          executionContextId,
          invocationAuthorityHash,
          draftContentHash,
        }, {
          artifactId,
          chapterSpecArtifactId: "chapter-spec-forged",
          chapterNumber: 1,
          draft,
          boundDraftIdentity: {
            artifactId,
            draftContentHash,
            executionContextId,
            sourceBundleHash: `sha256:${"3".repeat(64)}`,
            sourceAgentContextId: `sha256:${"4".repeat(64)}`,
            producerContextHash: invocationAuthorityHash,
          },
          writerInvocation: {
            invocationHash: `sha256:${"5".repeat(64)}`,
            authorityHash: invocationAuthorityHash,
            bundleHash: `sha256:${"3".repeat(64)}`,
            agentContextId: `sha256:${"4".repeat(64)}`,
            executionContextId,
            targetAgent: "WRITER",
            frozenToolCount: 0,
          },
          validationContextHash: `sha256:${"6".repeat(64)}`,
          validationPlanHash: `sha256:${"7".repeat(64)}`,
          validationAttestation: {} as never,
          validationAuthority: {} as never,
          disclosureDeltaAttestation: {} as never,
          disclosureAuthority: {} as never,
          expectedCommitPolicyVersion: "artifact-commit-policy-v0",
        });
      } catch (error) {
        helperError = error;
      }
    });
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .resolves.toMatchObject({ formalDraftStatus: "AWAITING_AUDITOR" });
      expect(interceptedOwner).toBeInstanceOf(WriterContextMaterializerV0);
      expect(interceptedInput?.ready).toBe(issued);
      expect(interceptedInput?.draft).toBe("字".repeat(2500));
      expect(leakedPersistence).toBeUndefined();
      expect(helperError).toBeInstanceOf(Error);
      expect((helperError as Error).message).toContain("CONTRACT_EDGE_MISMATCH");
      expect(readdirSync(h.rootDir).filter((name) => name.endsWith(".json"))).toEqual([]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
    } finally {
      h.dispose();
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

  it("passes only the last reverified issuance to the direct Writer runtime with no tools", async () => {
    const issued = frozenReady("issued");
    const reverified = frozenReady("reverified");
    const materialized = Object.freeze({ status: "READY" as const, ...issued });
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => materialized),
      verifyReadyWriterContext: vi.fn(async (candidate) => {
        expect([materialized, reverified]).toContain(candidate);
        return reverified;
      }),
      verifyReadyForWriterInvocation: vi.fn(async (candidate) => {
        // The write path rereads READY once (verifyReadyWriterContext), so the
        // invocation-time fence already receives the reverified issuance.
        expect(candidate).toBe(reverified);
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
      await expect(h.pipeline.write({
        formalWriterContext: frozenReady("caller-crafted"),
        memo: "legacy memo",
        context: composed,
        targetWords: 2500,
      })).resolves.toMatchObject({ formalDraftStatus: "AWAITING_AUDITOR" });
      expect(runtime.verifyReadyWriterContext).toHaveBeenCalledTimes(1);
      expect(runtime.verifyReadyForWriterInvocation).toHaveBeenCalledTimes(1);
      expect(h.writer).not.toHaveBeenCalled();
      expect(h.provider).toHaveBeenCalledTimes(1);
      const [request] = h.provider.mock.calls[0]!;
      expect(request.tools).toBeUndefined();
      expect(request.route).toEqual({
        matched: true,
        provider: "mock",
        model: "formal-model",
        temperature: 0,
      });
      expect(request.messages.at(-1)?.content).toContain("reverified");
      expect(request.messages.at(-1)?.content).not.toContain("caller-crafted");
    } finally {
      h.dispose();
    }
  });

  it("rejects stale invocation authority before writing state or telemetry and permits an exact retry", async () => {
    const issued = frozenReady("issued");
    let stale = true;
    const verifyReadyForWriterInvocation = vi.fn(async (candidate: VerifiedReadyWriterContextV0) => {
      if (stale) throw Object.assign(new Error("STALE_CONTEXT: source pin changed"), { code: "STALE_CONTEXT" });
      return candidate;
    });
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
      verifyReadyForWriterInvocation,
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      const telemetryBefore = h.pipeline.latestPhase1GuardrailSnapshot();
      await expect(h.pipeline.write({ context: composed, targetWords: 2500 }))
        .rejects.toMatchObject({ code: "STALE_CONTEXT" });
      expect(h.pipeline.phase()).toBe("awaiting_write");
      expect(h.pipeline.latestPhase1GuardrailSnapshot()).toEqual(telemetryBefore);
      expect(h.writer).not.toHaveBeenCalled();
      expect(h.provider).not.toHaveBeenCalled();
      expect(verifyReadyForWriterInvocation).toHaveBeenCalledTimes(1);

      stale = false;
      await expect(h.pipeline.write({ context: composed, targetWords: 2500 }))
        .resolves.toMatchObject({ formalDraftStatus: "AWAITING_AUDITOR" });
      expect(h.writer).not.toHaveBeenCalled();
      expect(h.provider).toHaveBeenCalledTimes(1);
      expect(verifyReadyForWriterInvocation).toHaveBeenCalledTimes(2);
      expect(h.pipeline.phase()).toBe("awaiting_review");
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
      verifyReadyForWriterInvocation: vi.fn(async () => {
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

  it("maps formal Auditor preparation failure to retryable awaiting_write and freezes an exact intent on retry", async () => {
    const issued = frozenReady("issued");
    const stubs = finalizationStubs();
    let first = true;
    const runtime: WriterContextRuntimeV0 = {
      ...stubs,
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
      prepareFormalAuditor: vi.fn(async (input) => {
        if (first) {
          first = false;
          throw Object.assign(new Error("VALIDATOR_COMPLETION_MISMATCH: frozen Writer validation failed"), {
            code: "VALIDATOR_COMPLETION_MISMATCH",
          });
        }
        return stubs.prepareFormalAuditor(input);
      }),
    };
    const h = harness(runtime);
    try {
      const composed = await h.pipeline.compose({ runId: "run-formal" });
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .rejects.toMatchObject({ code: "VALIDATOR_COMPLETION_MISMATCH" });
      expect(h.pipeline.phase()).toBe("awaiting_write");
      await expect(h.pipeline.write({ context: composed, memo: "x", targetWords: 2500 }))
        .resolves.toMatchObject({ formalDraftStatus: "AWAITING_AUDITOR" });
      expect(h.pipeline.phase()).toBe("awaiting_review");
    } finally { h.dispose(); }
  });

  it("requires durable prior chapter COMMITTED authority before chapter-2 materialization", async () => {
    const issued = frozenReady("issued");
    const runtime: WriterContextRuntimeV0 = {
      ...finalizationStubs(),
      materializeWriterContext: vi.fn(async () => ({ status: "READY", ...issued })),
      verifyReadyWriterContext: vi.fn(async () => issued),
    };
    const h = harness(runtime, undefined, 2);
    try {
      await expect(h.pipeline.compose({ runId: "run-formal" })).rejects.toThrow(/Prior chapter 1 is not exact COMMITTED authority/);
      expect(runtime.materializeWriterContext).not.toHaveBeenCalled();
    } finally { h.dispose(); }
  });
});
