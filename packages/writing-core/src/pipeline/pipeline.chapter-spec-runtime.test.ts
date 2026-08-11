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
    narrativeFunctions: ["HOOK"],
    riskFlags: [],
    beats: [
      {
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND", codexUseIds: ["use-1"] },
        intent: "Force the choice",
        orderAfter: [],
        proofCriteria: [{
          criterionId: "criterion-1",
          claimSchemaId: "claim.m1.scalar.number",
          claimSchemaVersion: 0,
          expected: 10,
        }],
        expectedStateDeltaIds: [],
        focalizationScopeId: "scope-1",
      },
    ],
    codexUses: [
      { useId: "use-1", entityId: "codex:cheat:scalar", profile: "CONSTRAIN", surfaceIntent: "EXPLICIT", required: true },
    ],
    focalization: { mode: "SINGLE", scopeIds: ["scope-1"] },
    length: {
      target: 3000,
      minAcceptable: 2500,
      metric: "CJK_CONTENT_CHARS",
      includePunctuation: true,
      countingPolicyVersion: "count-v1",
    },
    expectedStateDeltas: [],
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
      { entityId: "codex:cheat:scalar", canonicalName: "天演外挂", aliases: [], kind: "cheat", supportedProfiles: ["CONSTRAIN"] },
    ],
    openingContracts: [],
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
    registryVersion: "surface-registry-v0",
    claimSchemas: [{ claimSchemaId: "claim.m1.scalar.number", claimSchemaVersion: 0 }],
    claimMatchers: [{
      claimSchemaId: "claim.m1.scalar.number",
      claimSchemaVersion: 0,
      matcherVersion: "matcher.m1.scalar.number.v0",
      matcherKinds: ["TYPED_COMPARATOR"],
    }],
    expectedStateDeltaSchemas: [],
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

function canaryRuntimeOptions(runtimeDependencies: PipelineChapterSpecRuntimeDependenciesV0) {
  return {
    chapterSpecCanaryPreflight: {
      pinPlanningCatalog: runtimeDependencies.pinPlanningCatalog,
      pinValidationSupportRegistry: runtimeDependencies.pinValidationSupportRegistry,
    },
    chapterSpecRuntimeDependenciesFactory: () => runtimeDependencies,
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
  if (runtimeDependencies !== null) {
    store.store.create({
      id: "codex:cheat:scalar",
      name: "天演外挂",
      kind: "cheat",
      data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
    });
  }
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
  const writerRoot = runtimeDependencies === null
    ? undefined
    : mkdtempSync(join(tmpdir(), "muses-chapter-spec-writer-v0-"));
  if (writerRoot !== undefined) disposals.push(() => rmSync(writerRoot, { recursive: true, force: true }));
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
    ...(runtimeDependencies === null ? {} : {
      writerContextLaunchMode: "FORMAL_CANARY" as const,
      ...canaryRuntimeOptions(runtimeDependencies),
      writerContextRuntimeRootDir: writerRoot,
    }),
  });
  disposals.push(() => pipeline.disposeWriterContextRuntime());
  pipeline.setActiveRunId("run-chapter-spec-runtime");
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
    const scalarCandidate = candidate();
    const pipeline = makePipeline(scalarCandidate, memo(scalarCandidate), dependencies(), {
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

  it("materializes the scalar canary on the production plan seam and returns immutable clones", async () => {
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
    store.store.create({
      id: "codex:cheat:scalar",
      name: "天演外挂",
      kind: "cheat",
      data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
    });
    const writerRoot = mkdtempSync(join(tmpdir(), "muses-chapter-spec-pin-v0-"));
    disposals.push(() => rmSync(writerRoot, { recursive: true, force: true }));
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
        };
        await Promise.resolve();
        const source = candidate();
        source.planningCatalogSnapshotId = String(plannerInput.planningCatalogSnapshotId);
        return { chapterSpecCandidate: source, plannerMemoArtifact: memo(source) };
      },
    });
    const runtimeDependencies = dependencies({ catalog: () => clone(liveCatalog) });
    const pipeline = new Pipeline({
      bus: new EventBus(),
      router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0.7 }, routes: [] }),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-1",
      codexStore: store.store,
      writerContextLaunchMode: "FORMAL_CANARY",
      writerContextRuntimeRootDir: writerRoot,
      ...canaryRuntimeOptions(runtimeDependencies),
    });
    disposals.push(() => pipeline.disposeWriterContextRuntime());

    pipeline.setActiveRunId("run-pinned-catalog-1");
    pipeline.beginChapter(1);
    await pipeline.plan({ chapterNumber: 1, codexConstraints: "retain prior constraint" });
    expect(plannerInput).toMatchObject({
      planningCatalogSnapshotId: "catalog-1",
      planningCatalogView: {
        planningCatalogSnapshotId: "catalog-1",
        normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
        entities: catalog().entities,
        openingContractIds: [],
      },
    });
    expect(plannerInput!.codexConstraints).toContain('"planningCatalogSnapshotId":"catalog-1"');
    expect(Object.isFrozen(plannerInput!.planningCatalogView)).toBe(true);
    expect(pipeline.pendingChapterSpecReceiptView()?.status).toBe("APPLIED");

    pipeline.rejectPlanMemo("fabricated catalog echo");
    pipeline.reset();
    fabricateOldCatalog = true;
    pipeline.setActiveRunId("run-pinned-catalog-2");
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
      registryVersion: "surface-registry-v0",
      claimSchemas: [{ claimSchemaId: "claim.m1.scalar.number", claimSchemaVersion: 0 }],
      claimMatchers: [{
        claimSchemaId: "claim.m1.scalar.number",
        claimSchemaVersion: 0,
        matcherVersion: "matcher.m1.scalar.number.v0",
        matcherKinds: ["TYPED_COMPARATOR"],
      }],
      expectedStateDeltaSchemas: [],
    });
    try {
      await accept(source, dependencies({ registry: () => ({ ...badRegistry, registryHash: HASH_A }) }));
      throw new Error("Expected action to fail");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("CONTEXT_HASH_MISMATCH");
    }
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
    store.store.create({
      id: "codex:cheat:scalar",
      name: "天演外挂",
      kind: "cheat",
      data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
    });
    const writerRoot = mkdtempSync(join(tmpdir(), "muses-chapter-spec-occ-v0-"));
    disposals.push(() => rmSync(writerRoot, { recursive: true, force: true }));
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
    const runtimeDependencies = dependencies({ prepare, commit });
    const pipeline = new Pipeline({
      bus: new EventBus(),
      router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0.7 }, routes: [] }),
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-1",
      codexStore: store.store,
      writerContextLaunchMode: "FORMAL_CANARY",
      writerContextRuntimeRootDir: writerRoot,
      ...canaryRuntimeOptions(runtimeDependencies),
    });
    disposals.push(() => pipeline.disposeWriterContextRuntime());

    pipeline.setActiveRunId("run-chapter-spec-occ");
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
