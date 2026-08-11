import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  type ChapterSpecCandidateV0,
  type PlannerMemoArtifactV0,
  type PlanningCatalogSnapshotV0,
  type RevisionRef,
  type Sha256,
} from "@muses/writing-contracts";
import { buildValidationSupportRegistryEnvelopeV0 } from "../context/validation-v0.js";
import {
  frozenResolvedRouteTokenV0,
  WriterContextMaterializerV0,
  type FormalAuditorInvocationHandleV0,
  type VerifiedReadyWriterContextV0,
  type WriterContextRuntimeV0,
} from "../context/materialize-writer-context-v0.js";
import { chapterSpecCandidateHashV0, ChapterSpecV0Error } from "../context/chapter-spec-v0.js";
import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "../context/canonical-json.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { AgentRegistry } from "./agent-registry.js";
import {
  Pipeline,
  type PipelineChapterSpecRuntimeDependenciesV0,
} from "./pipeline.js";

const HASH_A = `sha256:${"a".repeat(64)}` as Sha256;
const FORMAL_AUDITOR_HANDLE = Object.freeze({
  schemaVersion: "formal-auditor-invocation-handle-v0" as const,
  root: Object.freeze({
    runId: "run-production-seam",
    chapterSpecArtifactId: "chapter-spec-1",
    executionContextId: `sha256:${"f".repeat(64)}` as Sha256,
  }),
  stageSlotHash: `sha256:${"1".repeat(64)}` as Sha256,
  authorityHash: `sha256:${"2".repeat(64)}` as Sha256,
  invocationHash: `sha256:${"3".repeat(64)}` as Sha256,
}) satisfies FormalAuditorInvocationHandleV0;
const disposals: Array<() => void> = [];

afterEach(() => {
  while (disposals.length > 0) disposals.pop()!();
});

function revision(artifactId: string, revisionId = "r1"): RevisionRef {
  return { authority: "runtime", artifactId, revision: revisionId, contentHash: HASH_A };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function candidate(): ChapterSpecCandidateV0 {
  return {
    schemaVersion: 0,
    chapterId: "chapter-1",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-1",
    objective: "Establish the irreversible choice",
    narrativeFunctions: ["HOOK", "SETUP"],
    riskFlags: ["POV_SHIFT"],
    beats: [
      {
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
        intent: "Force the choice",
        orderAfter: [],
        proofCriteria: [{
          criterionId: "criterion-1",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 1 },
        }],
        expectedStateDeltaIds: ["delta-1"],
        focalizationScopeId: "scope-1",
      },
      {
        beatId: "beat-2",
        required: false,
        dependency: { kind: "BOUND", codexUseIds: ["use-2"] },
        intent: "Show the consequence",
        orderAfter: ["beat-1"],
        proofCriteria: [{
          criterionId: "criterion-2",
          claimSchemaId: "claim.scalar",
          claimSchemaVersion: 0,
          expected: { value: 2 },
        }],
        expectedStateDeltaIds: [],
        focalizationScopeId: "scope-2",
      },
    ],
    codexUses: [
      { useId: "use-1", entityId: "entity-1", profile: "CONSTRAIN", surfaceIntent: "NONE", required: false },
      { useId: "use-2", entityId: "entity-2", profile: "MENTION", surfaceIntent: "IMPLICIT", required: false },
    ],
    focalization: { mode: "SHIFTING", scopeIds: ["scope-1", "scope-2"] },
    length: {
      target: 3000,
      minAcceptable: 2500,
      metric: "CJK_CONTENT_CHARS",
      includePunctuation: true,
      countingPolicyVersion: "count-v1",
    },
    openingContractId: "opening-1",
    expectedStateDeltas: [{
      deltaId: "delta-1",
      schemaId: "state.scalar",
      schemaVersion: 0,
      payload: { next: 1 },
    }],
  };
}

function memo(source = candidate(), memoText = "---\nchapter: 1\ngoal: trusted\n---\nTrusted memo."): PlannerMemoArtifactV0 {
  return {
    schemaVersion: 0,
    parserVersion: "planner-chapter-spec-v2",
    chapterNumber: source.chapterNumber,
    memoText,
    memoUtf8Hash: sha256Utf8(memoText),
    memoByteLength: new TextEncoder().encode(memoText).byteLength,
    candidateHash: chapterSpecCandidateHashV0(source),
  };
}

function catalog(): PlanningCatalogSnapshotV0 {
  return {
    planningCatalogSnapshotId: "catalog-1",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    revision: revision("catalog-1"),
    entities: [
      { entityId: "entity-1", canonicalName: "林秋", aliases: ["lin qiu"], kind: "character", supportedProfiles: ["CONSTRAIN", "OPERATE"] },
      { entityId: "entity-2", canonicalName: "阿萝", aliases: ["a-luo"], kind: "character", supportedProfiles: ["MENTION"] },
    ],
    openingContracts: [{ openingContractId: "opening-1", revision: revision("opening-artifact-1") }],
  };
}

interface DependencyOverrides {
  readonly catalog?: () => PlanningCatalogSnapshotV0;
  readonly mentions?: PipelineChapterSpecRuntimeDependenciesV0["detectUnboundMentions"];
  readonly registry?: PipelineChapterSpecRuntimeDependenciesV0["pinValidationSupportRegistry"];
  readonly prepare?: PipelineChapterSpecRuntimeDependenciesV0["prepareRevision"];
  readonly commit?: PipelineChapterSpecRuntimeDependenciesV0["commitRevision"];
  readonly planningInput?: PipelineChapterSpecRuntimeDependenciesV0["pinPlanningInputSnapshot"];
}

function dependencies(overrides: DependencyOverrides = {}): PipelineChapterSpecRuntimeDependenciesV0 {
  const support = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "support-v0",
    claimSchemas: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0 }],
    claimMatchers: [],
    expectedStateDeltaSchemas: [{ schemaId: "state.scalar", schemaVersion: 0 }],
  });
  let revisionNumber = 0;
  return {
    detectorId: "conservative-codex-mention-detector",
    detectorVersion: "detector-v2",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    pinPlanningCatalog: overrides.catalog ?? catalog,
    pinPlanningInputSnapshot: overrides.planningInput ?? (() => revision("planning-input-1")),
    pinValidationSupportRegistry: overrides.registry ?? (() => support),
    detectUnboundMentions: overrides.mentions ?? (() => []),
    prepareRevision: overrides.prepare ?? ((request) => ({
      commitToken: `commit-${revisionNumber + 1}`,
      runtimeArtifactId: request.chapterId,
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
      authority: "runtime",
      revision: `r${revisionNumber + 1}`,
    })),
    commitRevision: overrides.commit ?? (() => { revisionNumber += 1; }),
  };
}

function makePipeline(
  source: ChapterSpecCandidateV0,
  plannerMemo: PlannerMemoArtifactV0,
  runtimeDependencies: PipelineChapterSpecRuntimeDependenciesV0 | null = dependencies(),
  writerContext?: { readonly runtime: WriterContextRuntimeV0; readonly onWriter: ReturnType<typeof vi.fn> },
): Pipeline {
  const store = emptyCodexStore();
  disposals.push(() => store.dispose());
  const registry = new AgentRegistry();
  registry.register({
    name: "planner",
    invoke: async () => ({
      frontmatter: { chapter: 1, goal: "trusted", isGoldenOpening: false, threadRefs: [], wordBudget: 3000 },
      body: "Trusted memo.",
      rawResponse: plannerMemo.memoText,
      chapterSpecCandidate: source,
      plannerMemoArtifact: plannerMemo,
    }),
  });
  if (writerContext !== undefined) {
    registry.register({ name: "composer", invoke: async () => { throw new Error("legacy Composer must be unreachable"); } });
    registry.register({
      name: "writer",
      invoke: async (input, ctx) => {
        writerContext.onWriter(input, ctx);
        return { chapterTitle: "formal", chapterText: "字".repeat(2500), rawResponse: "formal" };
      },
    });
  }
  const writerRoot = writerContext === undefined ? undefined : mkdtempSync(join(tmpdir(), "muses-chapter-spec-writer-v0-"));
  if (writerContext !== undefined && writerRoot !== undefined) {
    const runtime = writerContext.runtime;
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
      vi.spyOn(WriterContextMaterializerV0.prototype, "finalizeWriterDraft").mockImplementation((input) => runtime.finalizeWriterDraft(input)),
      vi.spyOn(WriterContextMaterializerV0.prototype, "prepareFormalAuditor").mockImplementation((input) => runtime.prepareFormalAuditor(input)),
      vi.spyOn(WriterContextMaterializerV0.prototype, "acceptFormalAuditorResult").mockImplementation((input) => runtime.acceptFormalAuditorResult(input)),
      vi.spyOn(WriterContextMaterializerV0.prototype, "finalizeFormalReviser").mockImplementation((input) => runtime.finalizeFormalReviser(input)),
      vi.spyOn(WriterContextMaterializerV0.prototype, "formalReviserPublicationAuthority").mockImplementation((input) => runtime.formalReviserPublicationAuthority(input)),
      vi.spyOn(WriterContextMaterializerV0.prototype, "isFormalReviserPublicationAuthority").mockImplementation((input) => runtime.isFormalReviserPublicationAuthority(input)),
    ];
    disposals.push(() => {
      for (const spy of spies) spy.mockRestore();
      rmSync(writerRoot, { recursive: true, force: true });
    });
  }
  const pipeline = new Pipeline({
    bus: new EventBus(),
    router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0.7 }, routes: [] }),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    bookId: "book-1",
    codexStore: store.store,
    ...(runtimeDependencies === null ? {} : { chapterSpecRuntimeDependencies: runtimeDependencies }),
    ...(writerContext === undefined ? {} : {
      writerContextRuntimeRootDir: writerRoot,
    }),
  });
  disposals.push(() => pipeline.disposeWriterContextRuntime());
  pipeline.beginChapter(1);
  return pipeline;
}

async function accept(
  source: ChapterSpecCandidateV0 = candidate(),
  deps: PipelineChapterSpecRuntimeDependenciesV0 = dependencies(),
  plannerMemo = memo(source),
): Promise<ReturnType<Pipeline["pendingChapterSpecReceiptView"]>> {
  const pipeline = makePipeline(source, plannerMemo, deps);
  await pipeline.plan({ chapterNumber: 1 });
  return pipeline.pendingChapterSpecReceiptView();
}

function acceptedContentHash(source = candidate(), artifactId = source.chapterId): Sha256 {
  const requiredUseIds = new Set(
    source.beats.filter((beat) => beat.required).flatMap((beat) => beat.dependency.codexUseIds),
  );
  return sha256CanonicalJson({
    artifactId,
    spec: {
      schemaVersion: 2,
      chapterId: source.chapterId,
      chapterNumber: source.chapterNumber,
      planningCatalogSnapshotId: source.planningCatalogSnapshotId,
      objective: source.objective,
      narrativeFunctions: source.narrativeFunctions,
      riskFlags: source.riskFlags,
      beats: source.beats,
      codexUses: source.codexUses.map((use) => ({
        ...use,
        required: use.required || requiredUseIds.has(use.useId),
      })),
      focalization: source.focalization,
      length: source.length,
      openingContractRef: revision("opening-artifact-1"),
      expectedStateDeltas: source.expectedStateDeltas,
    },
    planningInputSnapshot: revision("planning-input-1"),
    runtimeStampedAt: "2026-08-09T00:00:00.000Z",
  } as unknown as JsonValue);
}

async function expectCode(action: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await action();
    throw new Error("Expected action to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(ChapterSpecV0Error);
    expect((error as ChapterSpecV0Error).code).toBe(code);
  }
}

describe("Pipeline-owned ChapterSpec runtime integration", () => {
  it("binds a real accepted ChapterSpec to formal materialization and rejects caller-minted READY before Writer", async () => {
    const issued = Object.freeze({
      result: Object.freeze({
        status: "READY", executionContextId: HASH_A,
        compilationKey: Object.freeze({ chapterSpecRevision: revision("chapter-spec-runtime") }),
        repeatableReadBases: Object.freeze({ manuscriptSnapshotRevision: revision("manuscript-runtime") }),
      }),
      agentContextKey: Object.freeze({}),
      bundleEnvelope: Object.freeze({}),
      validationContext: Object.freeze({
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
      validationPlan: Object.freeze({}),
      invocation: Object.freeze({
        authorityHash: HASH_A,
        invocationHash: HASH_A,
        payload: Object.freeze({ payload: Object.freeze({
          modelRoute: frozenResolvedRouteTokenV0({
            matched: true,
            provider: "mock",
            model: "formal-model",
            temperature: 0,
          }),
        }) }),
      }),
      readyManifest: Object.freeze({
        state: "READY",
        executionContextId: HASH_A,
        writerAgentContextId: HASH_A,
        writerInvocationIssuanceHash: HASH_A,
        machineTokenAuthorityHash: HASH_A,
        bundleHash: HASH_A,
        validationPlanHash: HASH_A,
      }),
    }) as unknown as VerifiedReadyWriterContextV0;
    const materialized = Object.freeze({ status: "READY" as const, ...issued });
    const materializeWriterContext = vi.fn(async () => materialized);
    const verifyReadyWriterContext = vi.fn(async (value: VerifiedReadyWriterContextV0) => value);
    const verifyReadyForWriterInvocation = vi.fn(async (value: VerifiedReadyWriterContextV0) => value);
    const onWriter = vi.fn();
    const emptyCandidate = candidate();
    emptyCandidate.beats = [];
    emptyCandidate.codexUses = [];
    emptyCandidate.expectedStateDeltas = [];
    const pipeline = makePipeline(emptyCandidate, memo(emptyCandidate), dependencies(), {
      runtime: {
        materializeWriterContext,
        verifyReadyWriterContext,
        verifyReadyForWriterInvocation,
        finalizeWriterDraft: vi.fn(async () => ({
          status: "COMMITTED", artifactId: "writer-artifact-1",
          artifactCommitHash: `sha256:${"d".repeat(64)}`,
          draftContentHash: `sha256:${"e".repeat(64)}`,
          executionContextId: `sha256:${"f".repeat(64)}`,
        })),
        prepareFormalAuditor: vi.fn(async () => FORMAL_AUDITOR_HANDLE),
        acceptFormalAuditorResult: vi.fn(async () => { throw new Error("unexpected Auditor decision"); }),
        finalizeFormalReviser: vi.fn(async () => { throw new Error("unexpected Reviser finalization"); }),
        formalReviserPublicationAuthority: vi.fn(() => { throw new Error("unexpected Reviser authority"); }),
        isFormalReviserPublicationAuthority: vi.fn(() => false),
      },
      onWriter,
    });

    pipeline.setActiveRunId("run-production-seam");
    await pipeline.plan({ chapterNumber: 1 });
    const receipt = pipeline.pendingChapterSpecReceiptView()!;
    pipeline.approvePlanMemo();
    const composed = await pipeline.compose({});
    expect(materializeWriterContext).toHaveBeenCalledWith({
      runId: expect.any(String),
      chapterSpecId: receipt.artifactId,
    });
    await expect(pipeline.write({ context: composed, memo: "legacy", targetWords: 2500 }))
      .rejects.toThrow(/formal Writer context is not one exact verified READY issuance/);
    expect(verifyReadyWriterContext).toHaveBeenCalledTimes(1);
    expect(verifyReadyForWriterInvocation).toHaveBeenCalledTimes(1);
    expect(onWriter).not.toHaveBeenCalled();
  });

  it("materializes on the production plan seam, derives required uses, resolves refs, and returns immutable clones", async () => {
    const pipeline = makePipeline(candidate(), memo());
    await pipeline.plan({ chapterNumber: 1 });
    const first = pipeline.pendingChapterSpecReceiptView()!;
    const second = pipeline.pendingChapterSpecReceiptView()!;

    expect(first.status).toBe("APPLIED");
    expect(first.artifactId).toBe("chapter-1");
    expect(first.revision.contentHash).toBe(acceptedContentHash());
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.revision)).toBe(true);
  });

  it("pins and injects the exact catalog before Planner and consumes that frozen attempt across await", async () => {
    let liveCatalog = catalog();
    let plannerInput: Record<string, unknown> | undefined;
    let fabricateOldCatalog = false;
    const store = emptyCodexStore();
    disposals.push(() => store.dispose());
    const registry = new AgentRegistry();
    registry.register({
      name: "planner",
      invoke: async (input) => {
        plannerInput = input as Record<string, unknown>;
        if (fabricateOldCatalog) {
          const fabricated = candidate();
          fabricated.planningCatalogSnapshotId = "catalog-1";
          return { chapterSpecCandidate: fabricated, plannerMemoArtifact: memo(fabricated) };
        }
        liveCatalog = {
          ...catalog(),
          planningCatalogSnapshotId: "catalog-2",
          revision: revision("catalog-2"),
          entities: [{ entityId: "entity-later", canonicalName: "后来者", aliases: [], kind: "character", supportedProfiles: ["MENTION"] }],
        };
        await Promise.resolve();
        const source = candidate();
        source.planningCatalogSnapshotId = String(plannerInput.planningCatalogSnapshotId);
        return { chapterSpecCandidate: source, plannerMemoArtifact: memo(source) };
      },
    });
    const pipeline = new Pipeline({
      bus: new EventBus(),
      router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0.7 }, routes: [] }),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-1",
      codexStore: store.store,
      chapterSpecRuntimeDependencies: dependencies({ catalog: () => clone(liveCatalog) }),
    });

    pipeline.beginChapter(1);
    await pipeline.plan({ chapterNumber: 1, codexConstraints: "retain prior constraint" });
    expect(plannerInput).toMatchObject({
      planningCatalogSnapshotId: "catalog-1",
      planningCatalogView: {
        planningCatalogSnapshotId: "catalog-1",
        normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
        entities: catalog().entities,
        openingContractIds: ["opening-1"],
      },
    });
    expect(plannerInput!.codexConstraints).toContain('"planningCatalogSnapshotId":"catalog-1"');
    expect(Object.isFrozen(plannerInput!.planningCatalogView)).toBe(true);
    expect(pipeline.pendingChapterSpecReceiptView()?.status).toBe("APPLIED");

    pipeline.rejectPlanMemo("fabricated catalog echo");
    pipeline.reset();
    fabricateOldCatalog = true;
    pipeline.beginChapter(1);
    await expectCode(() => pipeline.plan({ chapterNumber: 1 }), "STALE_CONTEXT");
  });

  it("fails closed when strict Planner output reaches Pipeline without trusted dependencies", async () => {
    const source = candidate();
    const pipeline = makePipeline(source, memo(source), null);
    await expect(pipeline.plan({ chapterNumber: 1 })).rejects.toThrow(/trusted runtime dependencies/);
    expect(pipeline.pendingChapterSpecReceiptView()).toBeUndefined();
  });

  it("pins memo, candidate, catalog, planning input, support registry and detector before issuance", async () => {
    const source = candidate();
    const driftedMemo = { ...memo(source), memoUtf8Hash: HASH_A };
    await expectCode(() => accept(source, dependencies(), driftedMemo), "CONTEXT_HASH_MISMATCH");

    const fabricatedNewCatalog = candidate();
    fabricatedNewCatalog.planningCatalogSnapshotId = "catalog-2";
    await expectCode(() => accept(fabricatedNewCatalog), "STALE_CONTEXT");
    await expectCode(() => accept(source, dependencies({ catalog: () => ({ ...catalog(), planningCatalogSnapshotId: "catalog-2" }) })), "STALE_CONTEXT");
    await expectCode(() => accept(source, {
      ...dependencies(),
      normalizationPolicyVersion: "unicode-old" as typeof PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    }), "STALE_CONTEXT");
    await expectCode(() => accept(source, dependencies({ catalog: () => ({
      ...catalog(),
      normalizationPolicyVersion: "unicode-old",
    }) })), "STALE_CONTEXT");
    await expectCode(() => accept(source, dependencies({ mentions: () => [{ mentionId: "m1", detectedSurfaceHash: HASH_A }] })), "UNBOUND_CODEX_MENTION");

    const badRegistry = buildValidationSupportRegistryEnvelopeV0({
      registryVersion: "support-v0",
      claimSchemas: [{ claimSchemaId: "claim.scalar", claimSchemaVersion: 0 }],
      claimMatchers: [],
      expectedStateDeltaSchemas: [{ schemaId: "state.scalar", schemaVersion: 0 }],
    });
    await expectCode(() => accept(source, dependencies({ registry: () => ({ ...badRegistry, registryHash: HASH_A }) })), "STALE_CONTEXT");
  });

  it("maps trusted catalog field limits to CONTEXT_WORK_LIMIT", async () => {
    await expectCode(() => accept(candidate(), dependencies({ catalog: () => {
      const value = catalog();
      value.entities[0]!.canonicalName = "x".repeat(PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0 + 1);
      return value;
    } })), "CONTEXT_WORK_LIMIT");
  });

  it("gives the detector deep-frozen fresh clones so callback mutation cannot drift the artifact", async () => {
    const source = candidate();
    const mentions = vi.fn((input: Parameters<PipelineChapterSpecRuntimeDependenciesV0["detectUnboundMentions"]>[0]) => {
      expect(input.candidate).not.toBe(source);
      expect(Object.isFrozen(input.candidate)).toBe(true);
      expect(Object.isFrozen(input.candidate.beats)).toBe(true);
      expect(Object.isFrozen(input.candidate.beats[0]!.dependency)).toBe(true);
      expect(Object.isFrozen(input.plannerMemoArtifact)).toBe(true);
      expect(Object.isFrozen(input.planningCatalog.entities)).toBe(true);
      expect(() => {
        (input.candidate as { objective: string }).objective = "mutated";
      }).toThrow();
      expect(() => {
        (input.candidate.beats as ChapterSpecCandidateV0["beats"]).push(clone(input.candidate.beats[0]!));
      }).toThrow();
      expect(() => {
        Object.defineProperty(input.planningCatalog, "entities", { value: [] });
      }).toThrow();
      return [];
    });

    const receipt = await accept(source, dependencies({ mentions }));
    expect(receipt!.revision.contentHash).toBe(acceptedContentHash(source));
    expect(source.objective).toBe("Establish the irreversible choice");
  });

  it("rejects graph, reverse/duplicate edges, delta coverage and focalization failures", async () => {
    const unknown = candidate();
    unknown.beats[0]!.dependency.codexUseIds = ["missing"];
    await expectCode(() => accept(unknown), "UNRESOLVED_REF");

    const duplicate = candidate();
    duplicate.beats[0]!.dependency.codexUseIds = ["use-1", "use-1"];
    await expectCode(() => accept(duplicate, dependencies(), memo(candidate())), "CONTRACT_EDGE_MISMATCH");

    const cycle = candidate();
    cycle.beats[0]!.orderAfter = ["beat-2"];
    await expectCode(() => accept(cycle), "INCOMPLETE_CONTEXT_CONTRACT");

    const missingDelta = candidate();
    missingDelta.beats[0]!.expectedStateDeltaIds = [];
    await expectCode(() => accept(missingDelta), "INCOMPLETE_CONTEXT_CONTRACT");

    const duplicateDelta = candidate();
    duplicateDelta.beats[1]!.expectedStateDeltaIds = ["delta-1"];
    await expectCode(() => accept(duplicateDelta), "INCOMPLETE_CONTEXT_CONTRACT");

    const missingScope = candidate();
    delete (missingScope.beats[1] as { focalizationScopeId?: string }).focalizationScopeId;
    await expectCode(() => accept(missingScope), "POV_COVERAGE_UNAVAILABLE");

    const wrongMode = candidate();
    wrongMode.focalization.mode = "SINGLE";
    await expectCode(() => accept(wrongMode), "POV_POLICY_CONFLICT");
  });

  it("rejects unsupported catalog profiles, proof schemas, delta schemas and opening refs", async () => {
    await expectCode(() => accept(candidate(), dependencies({ catalog: () => {
      const value = catalog();
      value.entities[0]!.supportedProfiles = ["OPERATE"];
      return value;
    } })), "UNSUPPORTED_CANON_CONSTRAINT");

    const proof = candidate();
    proof.beats[0]!.proofCriteria[0]!.claimSchemaId = "claim.unknown";
    await expectCode(() => accept(proof), "UNSUPPORTED_CANON_CONSTRAINT");

    const delta = candidate();
    delta.expectedStateDeltas[0]!.schemaId = "state.unknown";
    await expectCode(() => accept(delta), "UNSUPPORTED_CANON_CONSTRAINT");

    const opening = candidate();
    opening.openingContractId = "opening-missing";
    await expectCode(() => accept(opening), "UNRESOLVED_REF");
  });

  it("does not advance revision issuance when an unknown opening ref fails, so corrected retry is r1", async () => {
    const invalid = candidate();
    invalid.openingContractId = "opening-missing";
    const valid = candidate();
    let committedRevision = 0;
    const prepare = vi.fn((request) => ({
      commitToken: `commit-${committedRevision + 1}`,
      runtimeArtifactId: request.chapterId,
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
      authority: "runtime",
      revision: `r${committedRevision + 1}`,
    }));
    const commit = vi.fn(() => { committedRevision += 1; });
    const deps = dependencies({ prepare, commit });
    const invalidPipeline = makePipeline(invalid, memo(invalid), deps);

    await expectCode(() => invalidPipeline.plan({ chapterNumber: 1 }), "UNRESOLVED_REF");
    expect(prepare).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();

    const correctedPipeline = makePipeline(valid, memo(valid), deps);
    await correctedPipeline.plan({ chapterNumber: 1 });
    expect(correctedPipeline.pendingChapterSpecReceiptView()!.revision.revision).toBe("r1");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("rejects schema repair, accessors and over-wide collections", async () => {
    const extra = { ...candidate(), legacyEdge: true } as ChapterSpecCandidateV0;
    await expectCode(() => accept(extra), "INCOMPLETE_CONTEXT_CONTRACT");

    const accessor = candidate();
    Object.defineProperty(accessor, "objective", { enumerable: true, get: () => "repaired" });
    await expectCode(() => accept(accessor), "INCOMPLETE_CONTEXT_CONTRACT");

    const wide = candidate();
    wide.narrativeFunctions = Array.from({ length: 10_001 }, () => "HOOK");
    await expectCode(() => accept(wide), "INCOMPLETE_CONTEXT_CONTRACT");
  });

  it("binds exact rematerialization content while excluding opaque revision issuance from contentHash", async () => {
    const first = await accept(candidate(), dependencies({ prepare: (request) => ({ commitToken: "commit-1", runtimeArtifactId: request.chapterId, runtimeStampedAt: "2026-08-09T00:00:00.000Z", authority: "runtime", revision: "r1" }) }));
    const second = await accept(candidate(), dependencies({ prepare: (request) => ({ commitToken: "commit-2", runtimeArtifactId: request.chapterId, runtimeStampedAt: "2026-08-09T00:00:00.000Z", authority: "runtime", revision: "r2" }) }));
    expect(first!.revision.revision).not.toBe(second!.revision.revision);
    expect(first!.revision.contentHash).toBe(second!.revision.contentHash);
  });

  it("keeps authority roots out of the per-plan operation and accepts only runtime-issued identity", async () => {
    const prepare = vi.fn((request) => ({
      commitToken: "foreign-commit",
      runtimeArtifactId: "foreign-artifact",
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
      authority: "runtime",
      revision: request.expectedHeadRevision === null ? "r1" : "r2",
    }));
    const artifact = await accept(candidate(), dependencies({ prepare }));
    expect(artifact!.artifactId).toBe("foreign-artifact");
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ expectedHeadRevision: null }));
    expect(prepare.mock.calls[0]![0]).not.toHaveProperty("materializationAuthority");
    expect(prepare.mock.calls[0]![0]).not.toHaveProperty("unboundMentionReport");
  });

  it("performs exact OCC, idempotent retry, stale-revision rejection and fresh reads", async () => {
    const source = candidate();
    const changed = { ...clone(source), objective: "Changed objective" };
    const outputs = [source, clone(source), changed, clone(source)];
    let cursor = 0;
    const store = emptyCodexStore();
    disposals.push(() => store.dispose());
    const registry = new AgentRegistry();
    registry.register({ name: "planner", invoke: async () => {
      const next = outputs[cursor++]!;
      return { chapterSpecCandidate: next, plannerMemoArtifact: memo(next) };
    } });
    let committedRevision = 0;
    const prepare = vi.fn((request) => ({
      commitToken: `commit-${committedRevision + 1}`,
      runtimeArtifactId: request.chapterId,
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
      authority: "runtime",
      revision: `r${committedRevision + 1}`,
    }));
    const commit = vi.fn(() => { committedRevision += 1; });
    const pipeline = new Pipeline({
      bus: new EventBus(),
      router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0.7 }, routes: [] }),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-1",
      codexStore: store.store,
      chapterSpecRuntimeDependencies: dependencies({ prepare, commit }),
    });

    pipeline.beginChapter(1);
    await pipeline.plan({});
    const first = pipeline.pendingChapterSpecReceiptView()!;
    pipeline.rejectPlanMemo("retry");
    pipeline.reset();
    expect(pipeline.pendingChapterSpecReceiptView()).toBeUndefined();
    pipeline.beginChapter(1);
    await pipeline.plan({});
    expect(pipeline.pendingChapterSpecReceiptView()).toMatchObject({
      status: "IDEMPOTENT",
      artifactId: first.artifactId,
      revision: first.revision,
    });
    expect(prepare).toHaveBeenCalledTimes(1);

    pipeline.rejectPlanMemo("update");
    pipeline.reset();
    pipeline.beginChapter(1);
    await pipeline.plan({});
    expect(pipeline.pendingChapterSpecReceiptView()!.revision.revision).toBe("r2");
    expect(prepare.mock.calls[1]![0].expectedHeadRevision).toEqual(first.revision);

    pipeline.rejectPlanMemo("replay original operation");
    pipeline.reset();
    pipeline.beginChapter(1);
    await pipeline.plan({});
    expect(pipeline.pendingChapterSpecReceiptView()).toMatchObject({
      status: "IDEMPOTENT",
      artifactId: first.artifactId,
      revision: first.revision,
    });
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it("does not let fake constructor authorities expose an artifact, repository, owner, or brand", async () => {
    const source = candidate();
    const pipeline = makePipeline(source, memo(source), dependencies());
    const plannerResult = await pipeline.plan({ chapterNumber: 1 });
    const receipt = pipeline.pendingChapterSpecReceiptView()!;

    expect(plannerResult).not.toHaveProperty("chapterSpecArtifact");
    expect(plannerResult).not.toHaveProperty("verifiedChapterSpecArtifact");
    expect(receipt).not.toHaveProperty("spec");
    expect(receipt).not.toHaveProperty("repository");
    expect(Reflect.ownKeys(receipt).filter((key) => typeof key === "symbol")).toEqual([]);
    expect(Reflect.ownKeys(receipt.revision).filter((key) => typeof key === "symbol")).toEqual([]);
    expect(Object.getOwnPropertyNames(pipeline)).not.toContain("chapterSpecRuntimeOwner");
  });
});
