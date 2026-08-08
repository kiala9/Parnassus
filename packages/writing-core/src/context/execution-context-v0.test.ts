import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  AgentBundleProjectionAuditSnapshotV0,
  AgentMachineTokenRegistryV0,
  CompilationKey,
  ProjectedText,
  ProseGeneratorContextPayload,
  RevisionRef,
  Sha256,
} from "@muses/writing-contracts";

import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "./canonical-json.js";
import {
  ExecutionContextV0Error,
  AgentBundleStoreBoundaryV0,
  buildAgentBundleBlobV0,
  buildChapterExecutionContextV0,
  compilationKeyHashV0,
  dependencySetHashV0,
  executionContextIdV0,
  protocolFenceHashV0,
  routePlanHashV0,
  verifyChapterExecutionContextV0,
  verifyAgentBundleBlobV0,
  type AgentBundleStore,
  type AgentBundleStoreBackendV0,
  type AgentBundleBlob,
  type ExecutionManifestStore,
} from "./execution-context-v0.js";
import { buildAgentBundleEnvelopeV0 } from "./agent-bundle-v0.js";
import {
  buildChapterExecutionContextV0 as exportedBuildChapterExecutionContextV0,
  dependencySetHashV0 as exportedDependencySetHashV0,
} from "../index.js";

const hash = (value: string): Sha256 => sha256Utf8(value);

function bundleText(value: string): ProjectedText<"PROSE_GENERATOR"> {
  return {
    text: value,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: hash("bundle-policy"),
    targetAudience: "PROSE_GENERATOR",
    derivationId: "renderer-v1",
  };
}

function bundleContext(objective = "完成场景"): ProseGeneratorContextPayload {
  return {
    schemaVersion: "m1-v0",
    projectionPolicyHash: hash("bundle-policy"),
    chapter: {
      writerObjective: bundleText(objective),
      writerBeats: [],
      narrativeFunctions: [],
      focalization: { mode: "SINGLE", scopeIds: [], instruction: bundleText("限制视角") },
      length: {
        target: 100,
        minAcceptable: 80,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: false,
        countingPolicyVersion: "count-v1",
      },
    },
    canonicalConstraints: [],
    allowedToState: [],
    hintOnly: [],
    forbiddenSurfaceClaims: [],
    continuity: { stateAtoms: [] },
    proseAnchors: [],
    styleRules: [],
    optionalEnrichment: [],
    finalChecklist: [],
  };
}

function bundleSnapshot(): AgentBundleProjectionAuditSnapshotV0 {
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0"], beatId: [], scopeId: [], stateAtomId: [], anchorId: [],
    referenceId: [], requirementId: [], atomId: [], entityId: [], claimSchemaId: [],
    hintId: [], storyEventId: [], sourceSpanId: ["span-1"], derivationId: ["renderer-v1"],
    countingPolicyVersion: ["count-v1"], artifactId: [], taskId: [], issueId: [],
    evidenceSpanId: [], taskProjectorVersion: [], bundleId: ["bundle-store"],
    promptTemplateVersion: [], modelRoute: [],
  };
  return deepFreeze({
    projectionPolicyHash: hash("bundle-policy"),
    machineTokenAuthority: {
      authorityHash: sha256CanonicalJson(tokensByField as unknown as JsonValue),
      tokensByField,
    },
    registeredDerivationIds: ["renderer-v1"],
    registeredSourceSpanIds: ["span-1"],
  });
}

function bundleFixture(execution = "bundle-execution", objective = "完成场景") {
  const key = { targetAgent: "WRITER" as const, executionContextId: hash(execution) };
  const authority = { targetAgent: "WRITER" as const };
  const snapshot = bundleSnapshot();
  const tokenAuthorityHash = snapshot.machineTokenAuthority.authorityHash;
  const envelope = buildAgentBundleEnvelopeV0(
    "bundle-store",
    key,
    { targetAgent: "WRITER", payload: bundleContext(objective) },
    snapshot,
    authority,
    tokenAuthorityHash,
  );
  const blob = buildAgentBundleBlobV0(
    envelope,
    key,
    snapshot,
    authority,
    tokenAuthorityHash,
  );
  return { key, authority, snapshot, tokenAuthorityHash, envelope, blob };
}

function ref(authority: string, artifactId = "artifact"): RevisionRef {
  return {
    authority,
    artifactId,
    revision: "r1",
    contentHash: hash(`${authority}:${artifactId}`),
  };
}

function compilationKey(): CompilationKey {
  return {
    chapterSpecRevision: ref("chapter-spec", "chapter-1"),
    entityCatalogDependencySetHash: hash("entity"),
    aliasCatalogDependencySetHash: hash("alias"),
    outlineDependencySetHash: hash("outline"),
    codexFactDependencySetHash: hash("codex"),
    storyEventDependencySetHash: hash("event"),
    storyEventOrderDependencySetHash: hash("event-order"),
    disclosurePolicyDependencySetHash: hash("disclosure-policy"),
    safeHintDependencySetHash: hash("safe-hint"),
    readerDisclosureDependencySetHash: hash("reader-disclosure"),
    characterKnowledgeDependencySetHash: hash("knowledge"),
    authorAccessDependencySetHash: hash("access"),
    manuscriptAnchorDependencySetHash: hash("anchor"),
    referenceTextDependencySetHash: hash("reference"),
    openingContractDependencySetHash: hash("opening"),
    ruleStackDependencySetHash: hash("rules"),
    styleDependencySetHash: hash("style"),
    predicateRuleRegistryDependencySetHash: hash("predicate-registry"),
    projectionRegistryDependencySetHash: hash("projection-registry"),
    claimMatcherRegistryDependencySetHash: hash("claim-registry"),
    beatVerifierRegistryDependencySetHash: hash("beat-verifier"),
    beatDependencyGraphDependencySetHash: hash("beat-graph"),
    validationCoverageDependencySetHash: hash("validation-coverage"),
    validatorSetVersion: "validators-v1",
    canonicalSerializationVersion: "canonical-v1",
    compilerVersion: "compiler-v1",
    projectionPolicyVersion: "projection-v1",
    packerVersion: "packer-v1",
    rendererVersion: "renderer-v1",
    tokenizerId: "tokenizer-v1",
    countingPolicyVersion: "count-v1",
    frozenCandidateSetHash: hash("candidates"),
  };
}

function input() {
  return {
    runId: "run-1",
    chapterId: "chapter-1",
    chapterNumber: 1,
    compilationKey: compilationKey(),
    protocolFence: {
      contextContractVersion: "context-v1",
      routingPolicyVersion: "routing-v1",
      validationPolicyVersion: "validation-v1",
      persistenceProtocolVersion: "persistence-v1",
    },
    narrativeFunctions: ["HOOK", "SETUP"] as const,
    riskFlags: ["SECRET_HEAVY"] as const,
    openingContractRef: ref("opening-contract"),
    codexUseProfiles: ["REVEAL"] as const,
    requiredBeatCount: 2,
    disclosureOperationCount: 1,
    expectedStateDeltaCount: 0,
    planningRoutePlan: {
      stage: "PLANNING" as const,
      ruleSetVersion: "routing-v1",
      decisions: [{ agent: "planner" as const, route: "planner-route", reasons: ["default"] }],
    },
    postPlanRoutePlan: {
      stage: "POST_PLAN" as const,
      ruleSetVersion: "routing-v1",
      decisions: [
        { agent: "writer" as const, route: "writer-route", reasons: ["required beats"] },
        { agent: "reviser" as const, route: "reviser-route", reasons: ["default"] },
        { agent: "auditor" as const, route: "auditor-route", reasons: ["secret risk"] },
      ],
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function expectCode(action: () => unknown, code: string): void {
  try {
    action();
    throw new Error("Expected action to throw");
  } catch (error) {
    expect(error).toBeInstanceOf(ExecutionContextV0Error);
    expect((error as ExecutionContextV0Error).code).toBe(code);
  }
}

describe("M1 execution identity", () => {
  it("exports the public pure builders", () => {
    expect(exportedBuildChapterExecutionContextV0).toBe(buildChapterExecutionContextV0);
    expect(exportedDependencySetHashV0).toBe(dependencySetHashV0);
  });

  it("builds every hash from its exact canonical dependency and derives signals", () => {
    const source = input();
    const built = buildChapterExecutionContextV0(source);
    expect(built.compilationKeyHash).toBe(compilationKeyHashV0(source.compilationKey));
    expect(built.executionRootKey.runProtocolFenceHash).toBe(
      protocolFenceHashV0(source.protocolFence),
    );
    expect(built.executionRootKey.planningRoutePlanHash).toBe(
      routePlanHashV0(source.planningRoutePlan),
    );
    expect(built.executionRootKey.postPlanRoutePlanHash).toBe(
      routePlanHashV0(source.postPlanRoutePlan),
    );
    expect(built.chapterExecutionContext.executionContextId).toBe(
      executionContextIdV0(built.executionRootKey),
    );
    expect(built.chapterExecutionContext).toMatchObject({
      hasRequiredBeats: true,
      hasDisclosureOperations: true,
      hasExpectedStateDeltas: false,
    });
    expect("chapterTag" in built.chapterExecutionContext).toBe(false);
  });

  it("derives false/true signal combinations only from typed counts", () => {
    const source = input();
    const built = buildChapterExecutionContextV0({
      ...source,
      requiredBeatCount: 0,
      disclosureOperationCount: 0,
      expectedStateDeltaCount: 3,
    });
    expect(built.chapterExecutionContext).toMatchObject({
      hasRequiredBeats: false,
      hasDisclosureOperations: false,
      hasExpectedStateDeltas: true,
    });
    expectCode(
      () => buildChapterExecutionContextV0({ ...source, chapterTag: "opening" }),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
  });

  it("hashes frozen dependency sets by canonical UTF-8 bytes independent of permutation", () => {
    const bmp = deepFreeze(ref("\ue000"));
    const supplementary = deepFreeze(ref("\u{10000}"));
    const first = deepFreeze([bmp, supplementary]);
    const second = deepFreeze([supplementary, bmp]);
    expect(dependencySetHashV0(first)).toBe(dependencySetHashV0(second));

    const ordered = [bmp, supplementary]
      .map((item) => ({
        item,
        bytes: Buffer.from(canonicalJsonStringify(item as unknown as JsonValue), "utf8"),
      }))
      .sort((left, right) => Buffer.compare(left.bytes, right.bytes))
      .map(({ item }) => item);
    expect(dependencySetHashV0(first)).toBe(
      sha256CanonicalJson(ordered as unknown as JsonValue),
    );
    expect(ordered[0]!.authority).toBe("\ue000");
  });

  it("rejects duplicate or mutable dependency handles", () => {
    const item = deepFreeze(ref("authority"));
    expectCode(
      () => dependencySetHashV0(deepFreeze([item, clone(item)].map(deepFreeze))),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    expectCode(() => dependencySetHashV0([item]), "INCOMPLETE_CONTEXT_CONTRACT");
  });

  it("rejects route stage, fence, and cross-stage ownership mismatches", () => {
    const source = input();
    expectCode(
      () => buildChapterExecutionContextV0({
        ...source,
        planningRoutePlan: { ...source.planningRoutePlan, stage: "POST_PLAN" },
      }),
      "CONTRACT_EDGE_MISMATCH",
    );
    expectCode(
      () => buildChapterExecutionContextV0({
        ...source,
        postPlanRoutePlan: {
          ...source.postPlanRoutePlan,
          ruleSetVersion: "routing-v2",
        },
      }),
      "CONTRACT_EDGE_MISMATCH",
    );
    expectCode(
      () => buildChapterExecutionContextV0({
        ...source,
        planningRoutePlan: {
          ...source.planningRoutePlan,
          decisions: [{ agent: "writer", route: "wrong", reasons: ["wrong stage"] }],
        },
      }),
      "CONTRACT_EDGE_MISMATCH",
    );
    expectCode(
      () => buildChapterExecutionContextV0({
        ...source,
        postPlanRoutePlan: {
          ...source.postPlanRoutePlan,
          decisions: [
            ...source.postPlanRoutePlan.decisions.slice(0, 2),
            { agent: "planner", route: "wrong", reasons: ["wrong stage"] },
          ],
        },
      }),
      "CONTRACT_EDGE_MISMATCH",
    );
  });

  it("rejects duplicate route decisions before identity construction", () => {
    const source = input();
    expectCode(
      () => buildChapterExecutionContextV0({
        ...source,
        postPlanRoutePlan: {
          ...source.postPlanRoutePlan,
          decisions: [
            ...source.postPlanRoutePlan.decisions,
            { agent: "writer", route: "other", reasons: ["duplicate"] },
          ],
        },
      }),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
  });

  it("detects one-byte dependency, route, fence, and execution-ID drift", () => {
    const built = buildChapterExecutionContextV0(input());
    const changedInput = input();
    const dependencyHash = changedInput.compilationKey.styleDependencySetHash;
    changedInput.compilationKey.styleDependencySetHash = `${dependencyHash.slice(0, -1)}${
      dependencyHash.endsWith("0") ? "1" : "0"
    }` as Sha256;
    expectCode(
      () => verifyChapterExecutionContextV0(
        changedInput,
        built.executionRootKey,
        built.chapterExecutionContext,
      ),
      "CONTEXT_HASH_MISMATCH",
    );

    const routeContext = clone(built.chapterExecutionContext);
    routeContext.postPlanRoutePlan.decisions[0]!.route = "xriter-route";
    expectCode(
      () => verifyChapterExecutionContextV0(
        input(),
        built.executionRootKey,
        routeContext,
      ),
      "CONTEXT_HASH_MISMATCH",
    );

    const fenceContext = clone(built.chapterExecutionContext);
    fenceContext.protocolFence.validationPolicyVersion = "validation-v2";
    expectCode(
      () => verifyChapterExecutionContextV0(
        input(),
        built.executionRootKey,
        fenceContext,
      ),
      "CONTEXT_HASH_MISMATCH",
    );

    const idContext = clone(built.chapterExecutionContext);
    idContext.executionContextId = hash("different-root");
    expectCode(
      () => verifyChapterExecutionContextV0(
        input(),
        built.executionRootKey,
        idContext,
      ),
      "CONTEXT_HASH_MISMATCH",
    );
  });

  it("rederives and rejects drift in all eight authoritative execution signals", () => {
    const source = input();
    const built = buildChapterExecutionContextV0(source);
    const mutations: Array<(context: typeof built.chapterExecutionContext) => void> = [
      (context) => { (context as { chapterNumber: number }).chapterNumber = 2; },
      (context) => { (context.narrativeFunctions as string[]).splice(0, 1, "ESCALATION"); },
      (context) => { (context.riskFlags as string[]).splice(0, 1, "RULE_HEAVY"); },
      (context) => { (context as { openingContractRef?: RevisionRef }).openingContractRef = ref("other-opening"); },
      (context) => { (context.codexUseProfiles as string[]).splice(0, 1, "OPERATE"); },
      (context) => { (context as { hasRequiredBeats: boolean }).hasRequiredBeats = false; },
      (context) => { (context as { hasDisclosureOperations: boolean }).hasDisclosureOperations = false; },
      (context) => { (context as { hasExpectedStateDeltas: boolean }).hasExpectedStateDeltas = true; },
    ];
    for (const mutate of mutations) {
      const context = clone(built.chapterExecutionContext);
      mutate(context);
      expectCode(
        () => verifyChapterExecutionContextV0(source, built.executionRootKey, context),
        "CONTEXT_HASH_MISMATCH",
      );
    }
  });

  it("fails closed on repair, accessors, cycles, sparse arrays, and array extras", () => {
    const source = input();
    const repaired = clone(source);
    repaired.compilationKey.chapterSpecRevision.authority = " chapter-spec ";
    expectCode(
      () => buildChapterExecutionContextV0(repaired),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );

    let getterCalls = 0;
    const accessor = { ...source } as Record<string, unknown>;
    Object.defineProperty(accessor, "runId", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "run-1";
      },
    });
    expectCode(
      () => buildChapterExecutionContextV0(accessor),
      "INCOMPLETE_CONTEXT_CONTRACT",
    );
    expect(getterCalls).toBe(0);

    const cyclic = clone(source) as typeof source & { self?: unknown };
    cyclic.self = cyclic;
    expectCode(() => buildChapterExecutionContextV0(cyclic), "INCOMPLETE_CONTEXT_CONTRACT");

    const sparse = clone(source);
    sparse.narrativeFunctions = new Array(1) as unknown as typeof sparse.narrativeFunctions;
    expectCode(() => buildChapterExecutionContextV0(sparse), "INCOMPLETE_CONTEXT_CONTRACT");

    const extraArray = clone(source);
    Object.defineProperty(extraArray.riskFlags, "extra", { value: true, enumerable: true });
    expectCode(() => buildChapterExecutionContextV0(extraArray), "INCOMPLETE_CONTEXT_CONTRACT");

    const overWide = clone(source);
    overWide.planningRoutePlan.decisions[0]!.reasons = Array.from(
      { length: 50_001 },
      (_, index) => `r${index}`,
    );
    expectCode(() => routePlanHashV0(overWide.planningRoutePlan), "INCOMPLETE_CONTEXT_CONTRACT");
  });

  it("returns fresh, deeply frozen values from build and verify", () => {
    const source = input();
    const built = buildChapterExecutionContextV0(source);
    expect(built.compilationKey).not.toBe(source.compilationKey);
    expect(Object.isFrozen(built)).toBe(true);
    expect(Object.isFrozen(built.chapterExecutionContext.postPlanRoutePlan.decisions)).toBe(true);
    const verified = verifyChapterExecutionContextV0(
      clone(source),
      clone(built.executionRootKey),
      clone(built.chapterExecutionContext),
    );
    expect(verified).not.toBe(built);
    expect(verified.chapterExecutionContext).not.toBe(built.chapterExecutionContext);
    expect(Object.isFrozen(verified.chapterExecutionContext.protocolFence)).toBe(true);
  });
});

describe("execution CAS interfaces", () => {
  it("represents immutable content-CAS idempotence and explicit conflicts", () => {
    const store: AgentBundleStore = {
      read: () => ({ state: "ABSENT" }),
      compareAndSetAbsent: (blob) => ({ status: "IDEMPOTENT", current: blob }),
    };
    expect(store.read(hash("bundle")).state).toBe("ABSENT");
    expectTypeOf(store.compareAndSetAbsent).returns.toMatchTypeOf<
      | { readonly status: "APPLIED" | "IDEMPOTENT"; readonly current: unknown }
      | { readonly status: "CONFLICT"; readonly current: unknown }
    >();
  });

  it("brands only runtime-verified bundle blobs and re-verifies persisted store values", () => {
    const fixture = bundleFixture();
    expect(verifyAgentBundleBlobV0(clone(fixture.blob))).toEqual(fixture.blob);
    expect(Object.isFrozen(fixture.blob.payload.payload)).toBe(true);
    expectTypeOf<{
      bundleHash: Sha256;
      payload: unknown;
    }>().not.toMatchTypeOf<AgentBundleBlob>();

    expectCode(() => verifyAgentBundleBlobV0({
      bundleHash: hash("arbitrary"),
      payload: { targetAgent: "WRITER", payload: bundleContext() },
    }), "CONTEXT_HASH_MISMATCH");
    const wrongHash = clone(fixture.blob) as unknown as { bundleHash: Sha256 };
    wrongHash.bundleHash = hash("wrong-bundle");
    expectCode(() => verifyAgentBundleBlobV0(wrongHash), "CONTEXT_HASH_MISMATCH");
    const payloadDrift = clone(fixture.blob);
    payloadDrift.payload.payload.chapter.writerObjective.text = "篡改正文";
    expectCode(() => verifyAgentBundleBlobV0(payloadDrift), "CONTEXT_HASH_MISMATCH");
    const driftedEnvelope = clone(fixture.envelope);
    driftedEnvelope.payload.payload.chapter.writerObjective.text = "构建前篡改";
    expectCode(() => buildAgentBundleBlobV0(
      driftedEnvelope,
      fixture.key,
      fixture.snapshot,
      fixture.authority,
      fixture.tokenAuthorityHash,
    ), "CONTEXT_HASH_MISMATCH");

    const backend: AgentBundleStoreBackendV0 = {
      read: () => ({ state: "PRESENT", blob: clone(fixture.blob) }),
      compareAndSetAbsent: () => ({ status: "IDEMPOTENT", current: clone(fixture.blob) }),
    };
    const store = new AgentBundleStoreBoundaryV0(backend);
    expect(store.read(fixture.blob.bundleHash)).toMatchObject({
      state: "PRESENT",
      blob: { bundleHash: fixture.blob.bundleHash },
    });
    expect(store.compareAndSetAbsent(fixture.blob)).toMatchObject({
      status: "IDEMPOTENT",
      current: { bundleHash: fixture.blob.bundleHash },
    });

    const badBackend: AgentBundleStoreBackendV0 = {
      read: () => ({ state: "PRESENT", blob: { ...clone(fixture.blob), bundleHash: hash("wrong") } }),
      compareAndSetAbsent: () => ({ status: "APPLIED", current: clone(fixture.blob) }),
    };
    expectCode(
      () => new AgentBundleStoreBoundaryV0(badBackend).read(fixture.blob.bundleHash),
      "CONTEXT_HASH_MISMATCH",
    );
  });

  it("stores identical bundle content once across distinct execution authorities", () => {
    const first = bundleFixture("execution-a");
    const second = bundleFixture("execution-b");
    expect(Object.keys(first.blob).sort()).toEqual(["bundleHash", "payload"]);
    expect(first.envelope.agentContextId).not.toBe(second.envelope.agentContextId);
    expect(first.envelope.bundleHash).toBe(second.envelope.bundleHash);
    expect(first.blob).toEqual(second.blob);

    const backend: AgentBundleStoreBackendV0 = {
      read: () => ({ state: "PRESENT", blob: clone(first.blob) }),
      compareAndSetAbsent: () => ({ status: "IDEMPOTENT", current: clone(first.blob) }),
    };
    const store = new AgentBundleStoreBoundaryV0(backend);
    expect(store.compareAndSetAbsent(second.blob)).toEqual({
      status: "IDEMPOTENT",
      current: second.blob,
    });
    expect(store.read(second.blob.bundleHash)).toEqual({
      state: "PRESENT",
      blob: second.blob,
    });
  });

  it("normalizes same-key outcomes and rejects wrong-key or forged backend values", () => {
    const submitted = bundleFixture("matrix-submitted").blob;
    const wrongKey = bundleFixture("matrix-wrong-key", "不同场景").blob;
    const forged = clone(submitted);
    forged.payload.payload.chapter.writerObjective.text = "伪造内容";
    const statuses = ["APPLIED", "IDEMPOTENT", "CONFLICT"] as const;

    for (const backendStatus of statuses) {
      const sameStore = new AgentBundleStoreBoundaryV0({
        read: () => ({ state: "ABSENT" }),
        compareAndSetAbsent: () => ({ status: backendStatus, current: clone(submitted) }),
      });
      expect(sameStore.compareAndSetAbsent(submitted).status).toBe(
        backendStatus === "APPLIED" ? "APPLIED" : "IDEMPOTENT",
      );

      const wrongKeyStore = new AgentBundleStoreBoundaryV0({
        read: () => ({ state: "ABSENT" }),
        compareAndSetAbsent: () => ({ status: backendStatus, current: clone(wrongKey) }),
      });
      expectCode(
        () => wrongKeyStore.compareAndSetAbsent(submitted),
        "CONTRACT_EDGE_MISMATCH",
      );

      const forgedStore = new AgentBundleStoreBoundaryV0({
        read: () => ({ state: "ABSENT" }),
        compareAndSetAbsent: () => ({ status: backendStatus, current: clone(forged) }),
      });
      expectCode(
        () => forgedStore.compareAndSetAbsent(submitted),
        "CONTEXT_HASH_MISMATCH",
      );
    }
  });

  it("represents only ABSENT to PENDING to exact READY CAS transitions", () => {
    const store: ExecutionManifestStore = {
      read: (executionContextId) => ({ state: "ABSENT", executionContextId }),
      compareAndSet: (request) => request.next === "PENDING"
        ? {
            status: "APPLIED",
            current: { state: "PENDING", executionContextId: request.executionContextId },
          }
        : {
            status: "IDEMPOTENT",
            current: {
              state: "READY",
              executionContextId: request.executionContextId,
              ...request.next,
            },
          },
    };
    const executionContextId = hash("execution");
    expect(store.compareAndSet({
      executionContextId,
      expected: "ABSENT",
      next: "PENDING",
    })).toMatchObject({ status: "APPLIED", current: { state: "PENDING" } });
    expect(store.compareAndSet({
      executionContextId,
      expected: "PENDING",
      next: {
        writerAgentContextId: hash("writer"),
        writerInvocationIssuanceHash: hash("writer-invocation-issuance"),
        machineTokenAuthorityHash: hash("machine-token-authority"),
        bundleHash: hash("bundle"),
        validationPlanHash: hash("validation"),
      },
    })).toMatchObject({
      status: "IDEMPOTENT",
      current: {
        state: "READY",
        writerAgentContextId: hash("writer"),
        writerInvocationIssuanceHash: hash("writer-invocation-issuance"),
        machineTokenAuthorityHash: hash("machine-token-authority"),
        bundleHash: hash("bundle"),
        validationPlanHash: hash("validation"),
      },
    });
  });
});
