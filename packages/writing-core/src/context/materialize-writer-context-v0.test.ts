import { describe, expect, it, vi } from "vitest";
import type {
  AgentBundleProjectionAuditSnapshotV0,
  AgentMachineTokenRegistryV0,
  CompileContextInputV0,
  FrozenCandidateSetV0,
  ProseGeneratorContextPayload,
  Sha256,
  UnboundCompileResultV0,
} from "@muses/writing-contracts";

const compilerState = vi.hoisted(() => ({ result: undefined as unknown }));
vi.mock("./compile-context-v0.js", () => ({
  deriveRequiredPlan: vi.fn(() => ({ requirements: [], blockers: [] })),
  compileContextV0: vi.fn(() => compilerState.result),
  verifyCompileContextV0: vi.fn((candidate) => candidate),
}));
vi.mock("../pipeline/pipeline.js", () => ({
  consumePipelineWriterContextConstructionAuthorityV0: (candidate: unknown) => candidate,
  verifyPipelineOwnedArtifactCommitPersistenceV0: () => {},
}));

import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import {
  AgentBundleStoreBoundaryV0,
  stableReadDependencySetHashV0,
  type AgentBundleStoreBackendV0,
} from "./execution-context-v0.js";
import {
  ContentCasStoreBoundaryV0,
  InMemoryContentCasBackendV0,
  InMemoryExecutionManifestStoreV0,
  validationContextStoreCodecV0,
  validationPlanStoreCodecV0,
} from "./content-cas-v0.js";
import {
  WriterContextMaterializerV0,
  type FrozenWriterContextMaterializationInputV0,
  type PipelineWriterContextMaterializerDependenciesV0,
} from "./materialize-writer-context-v0.js";
import {
  buildValidationSupportRegistryEnvelopeV0,
  verifyValidationContextEnvelopeV0,
  verifyValidationPlanEnvelopeV0,
} from "./validation-v0.js";
import {
  InMemoryArtifactCommitStoreV0,
  bindArtifactCommitPublicationGuardV0,
  createArtifactCommitPersistenceCapabilityV0,
} from "./artifact-commit-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import {
  formalAuditIssueStoreCodecV1,
  formalChainAuthorityStoreCodecV0,
  formalChainRootStoreCodecV0,
  formalChainStageStoreCodecV0,
  formalReviserTaskStoreCodecV0,
} from "./formal-draft-chain-v0.js";
import {
  FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0,
  FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0,
  FORMAL_AUDIT_ISSUE_ID_V0,
  FORMAL_BOUND_DRAFT_DERIVATION_ID_V0,
  FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0,
  FORMAL_REVISER_TASK_DERIVATION_ID_V0,
  FORMAL_REVISER_TASK_ID_V0,
  FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0,
} from "./minimal-writer-context-input-v0.js";

const POLICY = sha256Utf8("policy");
const SPAN = "span-v0";
const DERIVATION = "renderer-v0";

function freezeCurrentFormalPersistenceFixture<T extends object>(candidate: T): Readonly<T> {
  Object.defineProperty(candidate, "assertLegacyCommittedReviserV0", {
    enumerable: false,
    value: () => {
      throw new Error("CONTEXT_HASH_MISMATCH: isolated current-protocol fixture has no legacy committed origin");
    },
  });
  return Object.freeze(candidate);
}

function projected(text: string) {
  return {
    text,
    sourceSpanIds: [SPAN] as [string],
    projectionPolicyHash: POLICY,
    targetAudience: "PROSE_GENERATOR" as const,
    derivationId: DERIVATION,
  };
}

function proseContext(): ProseGeneratorContextPayload {
  return {
    schemaVersion: "m1-v0",
    projectionPolicyHash: POLICY,
    chapter: {
      writerObjective: projected("完成场景"),
      writerBeats: [],
      narrativeFunctions: [],
      focalization: {
        mode: "OMNISCIENT",
        scopeIds: [],
        instruction: projected("全知视角"),
      },
      length: {
        target: 2_000,
        minAcceptable: 1_700,
        metric: "CJK_CONTENT_CHARS",
        includePunctuation: false,
        countingPolicyVersion: "cjk-content-chars-v1",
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

function auditSnapshot(): AgentBundleProjectionAuditSnapshotV0 {
  const tokensByField: AgentMachineTokenRegistryV0 = {
    schemaVersion: ["m1-v0"],
    issueId: [FORMAL_AUDIT_ISSUE_ID_V0],
    entityId: [],
    beatId: [],
    artifactId: [],
    taskId: [FORMAL_REVISER_TASK_ID_V0],
    evidenceSpanId: [FORMAL_AUDIT_EVIDENCE_SPAN_ID_V0],
    sourceSpanId: [SPAN, FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0, FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0],
    derivationId: [DERIVATION, FORMAL_BOUND_DRAFT_DERIVATION_ID_V0, FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0, FORMAL_REVISER_TASK_DERIVATION_ID_V0],
    scopeId: [],
    stateAtomId: [],
    anchorId: [],
    referenceId: [],
    requirementId: [],
    atomId: [],
    claimSchemaId: [],
    hintId: [],
    storyEventId: [],
    countingPolicyVersion: ["cjk-content-chars-v1"],
    taskProjectorVersion: [FORMAL_REVISER_TASK_DERIVATION_ID_V0],
    bundleId: ["writer-bundle-v0", "auditor-bundle-v0", "reviser-bundle-v0"],
    promptTemplateVersion: ["writer-template-v0", "auditor-template-v0", "reviser-template-v0"],
    modelRoute: ["writer-route-v0", "auditor-route-v0", "reviser-route-v0"],
  };
  return {
    projectionPolicyHash: POLICY,
    machineTokenAuthority: {
      authorityHash: sha256CanonicalJson(tokensByField as unknown as JsonValue),
      tokensByField,
    },
    registeredDerivationIds: [DERIVATION, FORMAL_BOUND_DRAFT_DERIVATION_ID_V0, FORMAL_AUDIT_DETAIL_DERIVATION_ID_V0, FORMAL_REVISER_TASK_DERIVATION_ID_V0],
    registeredSourceSpanIds: [SPAN, FORMAL_BOUND_DRAFT_SOURCE_SPAN_ID_V0, FORMAL_REVISER_TASK_SOURCE_SPAN_ID_V0],
  };
}

function fixture(beatProof = false) {
  const beatEntry = surfaceProjectionRegistrySnapshotV0().entries.find((entry) => entry.claimSchemaId === "claim.m1.scalar.number")!;
  const registry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "validators-v0",
    claimSchemas: beatProof ? [{ claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion }] : [],
    claimMatchers: beatProof ? [{ claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion, matcherVersion: beatEntry.matcherVersion, matcherKinds: ["TYPED_COMPARATOR"] }] : [],
    expectedStateDeltaSchemas: [],
  });
  const orderedEvents: [] = [];
  const eventRevision = {
    authority: "event-order",
    artifactId: "events-v0",
    revision: "0",
    contentHash: sha256CanonicalJson(orderedEvents),
  };
  const projectionPolicy = {
    payload: { policyVersion: "projection-v0", audience: "PROSE_GENERATOR" },
  };
  const auditorProjectionPolicy = {
    payload: { policyVersion: "projection-v0", audience: "AUDITOR" },
  };
  const compileInput = {
    chapterSpec: {
      artifactId: "chapter-spec-v0",
      revision: {
        authority: "chapter-spec",
        artifactId: "chapter-spec-v0",
        revision: "0",
        contentHash: sha256Utf8("chapter-spec"),
      },
    },
    expectedChapterSpecRevision: {
      authority: "chapter-spec",
      artifactId: "chapter-spec-v0",
      revision: "0",
      contentHash: sha256Utf8("chapter-spec"),
    },
    proseProjectionAuthority: { projectionPolicy, safeHints: [] },
    auditorProjectionAuthority: { projectionPolicy: auditorProjectionPolicy, safeHints: [] },
    canonicalAtomSources: [],
    ruleBindings: [],
    validationSupportRegistry: registry,
    expectedValidationSupportRegistryHash: registry.registryHash,
    eventOrder: { revision: eventRevision, orderedEvents },
    policyPins: {
      compilerVersion: "muses-context-compiler-v0",
      canonicalSerializationVersion: "muses-canonical-json-v0",
      tokenizerId: "muses-context-tokenizer-v0",
      tokenizerVersion: "0",
      packerVersion: "muses-context-packer-v0",
      workPolicyVersion: "muses-context-work-v0",
      chapterFieldProjectorVersion: "muses-chapter-field-projector-v0",
    },
  } as unknown as CompileContextInputV0;
  const candidates = {
    schemaVersion: "frozen-candidate-set-v0",
    candidateSetId: "candidate-set-v0",
    revision: "0",
    contentHash: sha256CanonicalJson([]),
    candidates: [],
  } satisfies FrozenCandidateSetV0;
  const snapshot: FrozenWriterContextMaterializationInputV0 = {
    runProtocolFence: {
      contextContractVersion: "v2",
      routingPolicyVersion: "routes-v0",
      validationPolicyVersion: "validation-v0",
      persistenceProtocolVersion: "persistence-v0",
    },
    planningRoutePlan: {
      stage: "PLANNING",
      ruleSetVersion: "routes-v0",
      decisions: [{ agent: "planner", route: "planner-route-v0", reasons: ["planning"] }],
    },
    repeatableReadBases: {
      disclosureLedgerBaseRevision: eventRevision,
      characterKnowledgeBaseRevision: { ...eventRevision, artifactId: "knowledge-v0" },
      manuscriptSnapshotRevision: { ...eventRevision, artifactId: "manuscript-v0" },
    },
    compileInput,
    frozenCandidateSet: candidates,
    writerBundleId: "writer-bundle-v0",
    auditorBundleId: "auditor-bundle-v0",
    reviserBundleId: "reviser-bundle-v0",
    projectionAuditSnapshot: auditSnapshot(),
    machineTokenAuthorityHash: auditSnapshot().machineTokenAuthority.authorityHash,
    promptTemplateVersion: "writer-template-v0",
    auditorPromptTemplateVersion: "auditor-template-v0",
    reviserPromptTemplateVersion: "reviser-template-v0",
    validators: [{ validatorId: "length", validatorVersion: "v0" }],
  };
  return { snapshot, registry, eventRevision, beatEntry };
}

function readyResult(snapshot: FrozenWriterContextMaterializationInputV0, beatEntry?: ReturnType<typeof surfaceProjectionRegistrySnapshotV0>["entries"][number]): UnboundCompileResultV0 {
  const handles = Object.freeze([Object.freeze({
    stableId: "chapter-spec-v0",
    authority: "chapter-spec",
    revision: "0",
    contentHash: snapshot.compileInput.expectedChapterSpecRevision.contentHash,
  })]);
  return {
    status: "READY",
    requirements: [],
    blockers: [],
    contexts: { proseContext: proseContext(), auditorOnlyProjections: [] },
    validation: {
      beats: beatEntry === undefined ? [] : [{ beatId: "beat-1", required: true, dependency: { kind: "BOUND", codexUseIds: ["use-1"] }, intent: "prove one", orderAfter: [], proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion, expected: 1 }], expectedStateDeltaIds: [], focalizationScopeId: "scope-1" }],
      claimValidationObligations: beatEntry === undefined ? [] : [{ obligationId: "matcher-support-1", usage: "MAY_ENRICH", surface: "FORBIDDEN", allowedHintIds: [], forbiddenClaims: [], claimMatcherRefs: [{ claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion, matcherVersion: beatEntry.matcherVersion }] }],
      beatProofValidationObligations: beatEntry === undefined ? [] : [{ obligationId: "beat-proof:beat-1:criterion-1", beatId: "beat-1", criterionId: "criterion-1", expected: 1, claimMatcherRef: { claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion, matcherVersion: beatEntry.matcherVersion } }],
      claimMatchers: beatEntry === undefined ? [] : [{ claimSchemaId: beatEntry.claimSchemaId, claimSchemaVersion: beatEntry.claimSchemaVersion, matcherVersion: beatEntry.matcherVersion, matcherKind: "TYPED_COMPARATOR", matcherPayload: { predicateSchemaId: beatEntry.predicateSchemaId, predicateSchemaVersion: beatEntry.predicateSchemaVersion, comparatorVersion: beatEntry.comparatorVersion, behaviorManifestHash: beatEntry.behaviorManifestHash } }],
      surfaceEvidence: [],
      expectedStateDeltas: [],
      disclosurePolicies: [],
      readerDisclosureStates: [],
      characterKnowledge: [],
      lengthContract: proseContext().chapter.length,
    },
    routeSignals: {
      chapterId: "chapter-v0",
      chapterNumber: 1,
      narrativeFunctions: [],
      riskFlags: [],
      codexUseProfiles: [],
      requiredBeatCount: beatEntry === undefined ? 0 : 1,
      disclosureOperationCount: 0,
      expectedStateDeltaCount: 0,
      forbiddenProjectionCount: 0,
      hintOnlyProjectionCount: 0,
    },
    evidence: {
      entries: [{ category: "CHAPTER_SPEC", handles, dependencySetHash: stableReadDependencySetHashV0(handles) }],
    },
    stats: {
      token: {
        hardTokenCap: 14_000,
        proseTargetTokens: 0,
        auditorTargetTokens: 0,
        requiredCoreTokens: 0,
        optionalCandidateTokens: 0,
        admittedOptionalTokens: 0,
        admittedOptionalCount: 0,
        totalPackedTokens: 0,
        droppedOptionalCount: 0,
        requiredShortRenderingCount: 0,
      },
      work: {
        nodesVisited: 0,
        edgesVisited: 0,
        maxDepthObserved: 0,
        maxFanOutObserved: 0,
        candidatesVisited: 0,
        candidateBytesVisited: 0,
        workUnits: 0,
      },
    },
    packTrace: {} as never,
    requiredCoreHash: sha256CanonicalJson([]),
    projectionReceipts: {} as never,
  };
}

function harness(options: {
  readonly boundaryCrash?: string;
  readonly pins?: (stage: Parameters<PipelineWriterContextMaterializerDependenciesV0["assertPinsCurrent"]>[1]) => void;
  readonly commitFence?: <T>(publish: () => T) => T;
  readonly missingReadyBlob?: "bundle" | "validation-context" | "validation-plan";
  readonly onBoundary?: (boundary: string) => Promise<void> | void;
  readonly beatProof?: boolean;
  readonly artifactStore?: InMemoryArtifactCommitStoreV0;
  readonly enablePublicationGuard?: boolean;
    readonly formalStageCrash?: "BEFORE_AUDITOR_INTENT" | "AFTER_AUDITOR_INTENT";
    readonly formalCrashPoint?: string;
  readonly beatMutation?: "WRONG_MATCHER" | "MISSING_OBLIGATION" | "EXTRA_OBLIGATION" | "TAMPER_EXPECTED";
} = {}) {
  const { snapshot, registry, eventRevision, beatEntry } = fixture(options.beatProof);
  const compiledResult = readyResult(snapshot, options.beatProof ? beatEntry : undefined);
  if (compiledResult.status === "READY" && options.beatMutation !== undefined) {
    if (options.beatMutation === "WRONG_MATCHER") compiledResult.validation.claimMatchers[0]!.matcherPayload = { forged: true };
    if (options.beatMutation === "MISSING_OBLIGATION") compiledResult.validation.beatProofValidationObligations = [];
    if (options.beatMutation === "EXTRA_OBLIGATION") compiledResult.validation.beatProofValidationObligations.push({ ...compiledResult.validation.beatProofValidationObligations[0]!, obligationId: "extra", criterionId: "extra" });
    if (options.beatMutation === "TAMPER_EXPECTED") compiledResult.validation.beatProofValidationObligations[0]!.expected = 2;
  }
  compilerState.result = compiledResult;
  const bundleBackendValues = new Map<string, unknown>();
  const bundleBackend: AgentBundleStoreBackendV0 = {
    read: (key) => {
      const blob = bundleBackendValues.get(key);
      return blob === undefined ? { state: "ABSENT" } : { state: "PRESENT", blob };
    },
    compareAndSetAbsent: (blob) => {
      const current = bundleBackendValues.get(blob.bundleHash);
      if (current === undefined) {
        bundleBackendValues.set(blob.bundleHash, blob);
          const outcome = { status: "APPLIED" as const, current: blob };
          const target = (blob.payload as { readonly targetAgent?: unknown }).targetAgent;
          if (target === "AUDITOR") maybeFormalCrash("AFTER_AUDITOR_BUNDLE");
          if (target === "REVISER") maybeFormalCrash("AFTER_REVISER_BUNDLE");
          return outcome;
        }
        const outcome = { status: "IDEMPOTENT" as const, current };
        const target = (blob.payload as { readonly targetAgent?: unknown }).targetAgent;
        if (target === "AUDITOR") maybeFormalCrash("AFTER_AUDITOR_BUNDLE");
        if (target === "REVISER") maybeFormalCrash("AFTER_REVISER_BUNDLE");
        return outcome;
    },
  };
  const contextBackend = new InMemoryContentCasBackendV0();
  const planBackend = new InMemoryContentCasBackendV0();
  const contextStore = new ContentCasStoreBoundaryV0(contextBackend, validationContextStoreCodecV0(
    (candidate) => verifyValidationContextEnvelopeV0(
      candidate,
      registry,
      registry.registryHash,
      snapshot.compileInput.eventOrder,
      eventRevision,
    ),
  ));
  const planStore = new ContentCasStoreBoundaryV0(planBackend, validationPlanStoreCodecV0(
    (candidate) => {
      const contextHash = (candidate as { payload: { validationSubjectHash: Sha256 } }).payload.validationSubjectHash;
      const context = contextStore.read(contextHash);
      if (context.state !== "PRESENT") throw new TypeError("CONTEXT_HASH_MISMATCH: missing context");
      return verifyValidationPlanEnvelopeV0(candidate, context.value as never);
    },
  ));
  const manifests = new InMemoryExecutionManifestStoreV0();
  const formalChainRootStore = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), formalChainRootStoreCodecV0());
  const formalChainStageStore = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), formalChainStageStoreCodecV0());
  const formalChainAuthorityStore = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), formalChainAuthorityStoreCodecV0());
  const formalAuditIssueStore = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), formalAuditIssueStoreCodecV1());
  const formalReviserTaskStore = new ContentCasStoreBoundaryV0(new InMemoryContentCasBackendV0(), formalReviserTaskStoreCodecV0());
  const boundaries: string[] = [];
  const manifestStates: string[] = [];
  const artifactStore = options.artifactStore ?? new InMemoryArtifactCommitStoreV0();
  const artifactCommitPersistence = createArtifactCommitPersistenceCapabilityV0(artifactStore);
  let crashed = false;
  let hideReadyBlobs = false;
  let formalStageCrashed = false;
  let formalCrashTriggered = false;
  const maybeFormalCrash = (point: string): void => {
    if (options.formalCrashPoint === point && !formalCrashTriggered) {
      formalCrashTriggered = true;
      throw new Error(`crash:${point}`);
    }
  };
  const formalStageBoundary = {
    read: (key: Sha256) => formalChainStageStore.read(key),
    compareAndSetAbsent: (value: Parameters<typeof formalChainStageStore.compareAndSetAbsent>[0]) => {
      maybeFormalCrash(`BEFORE_${value.stage}_STAGE`);
      if (value.stage === "AUDITOR_INTENT" && options.formalStageCrash === "BEFORE_AUDITOR_INTENT" && !formalStageCrashed) {
        formalStageCrashed = true;
        throw new Error("crash:before-auditor-intent-stage");
      }
      const outcome = formalChainStageStore.compareAndSetAbsent(value);
      maybeFormalCrash(`AFTER_${value.stage}_STAGE`);
      if (value.stage === "AUDITOR_INTENT" && options.formalStageCrash === "AFTER_AUDITOR_INTENT" && !formalStageCrashed) {
        formalStageCrashed = true;
        throw new Error("crash:after-auditor-intent-stage");
      }
      return outcome;
    },
    listKeys: (cursor?: string, limit?: number) => formalChainStageStore.listKeys(cursor, limit),
  };
  const formalRootBoundary = {
    read: (key: Sha256) => formalChainRootStore.read(key),
    compareAndSetAbsent: (value: Parameters<typeof formalChainRootStore.compareAndSetAbsent>[0]) => {
      maybeFormalCrash("BEFORE_ROOT_POINTER");
      const outcome = formalChainRootStore.compareAndSetAbsent(value);
      maybeFormalCrash("AFTER_ROOT_POINTER");
      return outcome;
    },
    listKeys: (cursor?: string, limit?: number) => formalChainRootStore.listKeys(cursor, limit),
  };
  const formalAuthorityBoundary = {
    read: (key: Sha256) => formalChainAuthorityStore.read(key),
    compareAndSetAbsent: (value: Parameters<typeof formalChainAuthorityStore.compareAndSetAbsent>[0]) => {
      const outcome = formalChainAuthorityStore.compareAndSetAbsent(value);
      const schemaVersion = (value as { readonly schemaVersion?: unknown }).schemaVersion;
      const point = schemaVersion === "formal-auditor-intent-authority-v0"
        ? "AFTER_AUDITOR_INTENT_AUTHORITY"
        : schemaVersion === "formal-auditor-result-authority-v0"
          ? "AFTER_AUDITOR_RESULT_AUTHORITY"
          : schemaVersion === "formal-reviser-intent-authority-v0"
            ? "AFTER_REVISER_INTENT_AUTHORITY"
            : schemaVersion === "formal-reviser-result-authority-v1"
              ? "AFTER_REVISER_RESULT_AUTHORITY"
              : schemaVersion === "formal-chain-committed-authority-v0"
                ? "AFTER_COMMITTED_AUTHORITY"
                : undefined;
      if (point !== undefined) maybeFormalCrash(point);
      return outcome;
    },
    listKeys: (cursor?: string, limit?: number) => formalChainAuthorityStore.listKeys(cursor, limit),
  };
  const formalIssueBoundary = {
    read: (key: Sha256) => formalAuditIssueStore.read(key),
    compareAndSetAbsent: (value: Parameters<typeof formalAuditIssueStore.compareAndSetAbsent>[0]) => {
      const outcome = formalAuditIssueStore.compareAndSetAbsent(value);
      maybeFormalCrash("AFTER_ISSUE");
      return outcome;
    },
    listKeys: (cursor?: string, limit?: number) => formalAuditIssueStore.listKeys(cursor, limit),
  };
  const formalTaskBoundary = {
    read: (key: Sha256) => formalReviserTaskStore.read(key),
    compareAndSetAbsent: (value: Parameters<typeof formalReviserTaskStore.compareAndSetAbsent>[0]) => {
      const outcome = formalReviserTaskStore.compareAndSetAbsent(value);
      maybeFormalCrash("AFTER_TASK");
      return outcome;
    },
    listKeys: (cursor?: string, limit?: number) => formalReviserTaskStore.listKeys(cursor, limit),
  };
  const deps: PipelineWriterContextMaterializerDependenciesV0 = {
    loadFrozenInput: () => snapshot,
    assertPinsCurrent: (_snapshot, stage) => options.pins?.(stage),
    commitUnderSourcePublicationFence: (_snapshot, publish) => {
      maybeFormalCrash("BEFORE_COMMIT_CAS");
      const result = options.commitFence?.(publish) ?? publish();
      maybeFormalCrash("AFTER_COMMIT_CAS");
      return result;
    },
    derivePostPlanRoutePlan: (_signals, fence) => ({
      stage: "POST_PLAN",
      ruleSetVersion: fence.routingPolicyVersion,
      decisions: [
        { agent: "writer", route: "writer-route-v0", reasons: ["typed-signal"] },
        { agent: "reviser", route: "reviser-route-v0", reasons: ["typed-signal"] },
        { agent: "auditor", route: "auditor-route-v0", reasons: ["typed-signal"] },
      ],
    }),
    bundleStore: new AgentBundleStoreBoundaryV0(bundleBackend),
    validationContextStore: {
      read: (key) => hideReadyBlobs && options.missingReadyBlob === "validation-context"
        ? { state: "ABSENT" }
        : contextStore.read(key),
      compareAndSetAbsent: (value) => contextStore.compareAndSetAbsent(value),
      listKeys: (cursor, limit) => contextStore.listKeys(cursor, limit),
    },
    validationPlanStore: {
      read: (key) => hideReadyBlobs && options.missingReadyBlob === "validation-plan"
        ? { state: "ABSENT" }
        : planStore.read(key),
      compareAndSetAbsent: (value) => planStore.compareAndSetAbsent(value),
      listKeys: (cursor, limit) => planStore.listKeys(cursor, limit),
    },
    executionManifestStore: {
      read: (key) => manifests.read(key),
      compareAndSet: (request) => {
        const outcome = manifests.compareAndSet(request);
        manifestStates.push(outcome.current.state);
        return outcome;
      },
    },
    afterBoundary: (boundary) => {
      boundaries.push(boundary);
      if (boundary === "AFTER_PENDING_MANIFEST" && options.missingReadyBlob !== undefined) {
        hideReadyBlobs = true;
        if (options.missingReadyBlob === "bundle") bundleBackendValues.clear();
      }
      if (boundary === options.boundaryCrash && !crashed) {
        crashed = true;
        throw new Error(`crash:${boundary}`);
      }
      return options.onBoundary?.(boundary);
    },
  };
  const asBackend = <T>(boundary: {
    readonly read: (key: Sha256) => unknown;
    readonly compareAndSetAbsent: (value: T) => unknown;
    readonly listKeys: (cursor?: string, limit?: number) => unknown;
  }) => ({
    read: (key: Sha256) => boundary.read(key),
    compareAndSetAbsent: (_key: Sha256, value: unknown) => boundary.compareAndSetAbsent(value as T),
    listKeys: (cursor: string | undefined, limit: number) => boundary.listKeys(cursor, limit),
  });
  const formalPersistenceCandidate = {
    root: asBackend(formalRootBoundary),
    stage: asBackend(formalStageBoundary),
    authority: asBackend(formalAuthorityBoundary),
    issue: asBackend(formalIssueBoundary),
    task: asBackend(formalTaskBoundary),
    release: () => undefined,
  };
  const formalPersistence = freezeCurrentFormalPersistenceFixture(formalPersistenceCandidate);
  const materializer = new WriterContextMaterializerV0(
    deps,
    artifactCommitPersistence,
    formalPersistence,
  );
  if (options.enablePublicationGuard === true) {
    bindArtifactCommitPublicationGuardV0(artifactCommitPersistence, materializer, () => true);
  }
  return {
    materializer,
    manifests,
    manifestStates,
    boundaries,
    bundleBackendValues,
    contextBackend,
    planBackend,
    formalChainStageStore,
    formalChainRootStore,
    formalChainAuthorityStore,
    formalAuditIssueStore,
    formalReviserTaskStore,
    artifactStore,
    deps,
    formalPersistence,
    snapshot,
  };
}

describe("WriterContextMaterializerV0", () => {
  it("has no public formal root fallback and rejects the retired caller root seam before publication", () => {
    const h = harness();
    expect(() => new WriterContextMaterializerV0({
      ...h.deps,
      formalChainPersistenceRootDir: "caller-production-root-must-not-open",
    } as unknown as PipelineWriterContextMaterializerDependenciesV0)).toThrow(
      /formal persistence is not one exact Pipeline issuance/,
    );
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
  });

  it("publishes blobs first, then PENDING/READY, rereads everything, and returns an empty-tool invocation", async () => {
    const h = harness();
    const result = await h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    expect(h.boundaries).toEqual([
      "AFTER_BUNDLE_BLOB", "AFTER_VALIDATION_CONTEXT_BLOB", "AFTER_VALIDATION_PLAN_BLOB", "AFTER_PENDING_MANIFEST",
    ]);
    expect(result.invocation.payload.payload.frozenToolCatalog).toEqual([]);
    expect(result.validationPlan.payload.validationSubjectHash).toBe(result.validationContext.validationSubjectHash);
    expect(h.manifests.read(result.result.executionContextId).state).toBe("READY");
    expect(Object.isFrozen(result.result)).toBe(true);
  });

  it("keeps overlapping materializations isolated by execution snapshot", async () => {
    let releaseFirst!: () => void;
    const firstPaused = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstReached!: () => void;
    const reached = new Promise<void>((resolve) => { firstReached = resolve; });
    let pause = true;
    const h = harness({
      onBoundary: async (boundary) => {
        if (boundary === "AFTER_BUNDLE_BLOB" && pause) {
          pause = false;
          firstReached();
          await firstPaused;
        }
      },
    });
    const firstPromise = h.materializer.materializeWriterContext({ runId: "run-overlap-a", chapterSpecId: "chapter-spec-v0" });
    await reached;
    const second = await h.materializer.materializeWriterContext({ runId: "run-overlap-b", chapterSpecId: "chapter-spec-v0" });
    releaseFirst();
    const first = await firstPromise;
    expect(first.status).toBe("READY");
    expect(second.status).toBe("READY");
    if (first.status === "READY" && second.status === "READY") {
      expect(first.result.executionContextId).not.toBe(second.result.executionContextId);
      await expect(h.materializer.verifyReadyWriterContext(first)).resolves.toBeDefined();
      await expect(h.materializer.verifyReadyWriterContext(second)).resolves.toBeDefined();
    }
  });

  it.each([
    "AFTER_BUNDLE_BLOB",
    "AFTER_VALIDATION_CONTEXT_BLOB",
    "AFTER_VALIDATION_PLAN_BLOB",
    "AFTER_PENDING_MANIFEST",
  ])("leaves no READY after crash boundary %s and retries idempotently", async (boundaryCrash) => {
    const crashed = harness({ boundaryCrash });
    await expect(crashed.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
      .rejects.toThrow(`crash:${boundaryCrash}`);
    expect(crashed.manifestStates).not.toContain("READY");
    const first = await crashed.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    const second = await crashed.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(first).toEqual(second);
    expect(crashed.bundleBackendValues.size).toBe(1);
    expect(crashed.contextBackend.listKeys(undefined, 10)).toHaveLength(1);
    expect(crashed.planBackend.listKeys(undefined, 10)).toHaveLength(1);
  });

  it("concurrent same-root materializers converge on one exact READY result", async () => {
    const h = harness();
    const [left, right] = await Promise.all([
      h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }),
      h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }),
    ]);
    expect(left).toEqual(right);
    expect(h.bundleBackendValues.size).toBe(1);
  });

  it.each([
    ["bundle", /CONTEXT_HASH_MISMATCH.*bundle blob is missing/],
    ["validation-context", /CONTEXT_HASH_MISMATCH.*validation-context blob is missing/],
    ["validation-plan", /CONTEXT_HASH_MISMATCH.*validation-plan blob is missing/],
  ] as const)("fails closed when a READY-referenced %s blob disappears before verified reread", async (missingReadyBlob, expected) => {
    const h = harness({ missingReadyBlob });
    await expect(h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
      .rejects.toThrow(expected);
    expect(h.manifestStates).toContain("READY");
  });

  it("changes compilation/execution identity for run, candidates, and actual chapter-field projector authority", async () => {
    const firstHarness = harness();
    const first = await firstHarness.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    const runHarness = harness();
    const changedRun = await runHarness.materializer.materializeWriterContext({ runId: "run-v1", chapterSpecId: "chapter-spec-v0" });
    const candidateHarness = harness();
    (candidateHarness.snapshot.frozenCandidateSet as { contentHash: Sha256 }).contentHash = sha256Utf8("candidate-set-v1");
    const changedCandidate = await candidateHarness.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    const projectorHarness = harness();
    const projectorHandles = Object.freeze([Object.freeze({
      stableId: "chapter-field-projector",
      authority: "runtime-registry",
      revision: "actual-handle-v2",
      contentHash: sha256Utf8("chapter-field-projector-actual-v2"),
    })]);
    (compilerState.result as ReadyUnboundCompileResultV0).evidence.entries.push({
      category: "CHAPTER_FIELD_PROJECTOR",
      handles: projectorHandles,
      dependencySetHash: stableReadDependencySetHashV0(projectorHandles),
    });
    const changedProjector = await projectorHarness.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(first.status).toBe("READY");
    expect(changedRun.status).toBe("READY");
    expect(changedCandidate.status).toBe("READY");
    expect(changedProjector.status).toBe("READY");
    if (first.status === "READY" && changedRun.status === "READY" && changedCandidate.status === "READY" && changedProjector.status === "READY") {
      expect(changedRun.result.executionContextId).not.toBe(first.result.executionContextId);
      expect(changedCandidate.result.compilationKeyHash).not.toBe(first.result.compilationKeyHash);
      expect(changedCandidate.result.executionContextId).not.toBe(first.result.executionContextId);
      expect(projectorHarness.snapshot.compileInput.policyPins.chapterFieldProjectorVersion)
        .toBe(firstHarness.snapshot.compileInput.policyPins.chapterFieldProjectorVersion);
      expect(changedProjector.result.compilationKeyHash).not.toBe(first.result.compilationKeyHash);
      expect(changedProjector.result.executionContextId).not.toBe(first.result.executionContextId);
    }
  });

  it("returns BLOCKED without execution, bundle, validation, or manifest identity", async () => {
    const h = harness();
    compilerState.result = {
      status: "BLOCKED",
      requirements: [],
      blockers: [{ errorId: "error-v0", code: "UNRESOLVED_REF", path: [], detailKey: "missing" }],
      evidence: { entries: [] },
      stats: readyResult(h.snapshot).stats,
    };
    const result = await h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(result.status).toBe("BLOCKED");
    expect(result.result).not.toHaveProperty("executionContextId");
    expect(result.result).not.toHaveProperty("bundleHash");
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
  });

  it("fails stale pin checks before publishing READY", async () => {
    let checks = 0;
    const h = harness({
      pins: () => {
        checks += 1;
        if (checks === 2) throw Object.assign(new TypeError("STALE_CONTEXT"), { code: "STALE_CONTEXT" });
      },
    });
    await expect(h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
      .rejects.toMatchObject({ code: "STALE_CONTEXT" });
    expect(h.boundaries).not.toContain("AFTER_PENDING_MANIFEST");
  });

  it("rejects a planning/manuscript ref reused as an empty ledger base before writing blobs", async () => {
    const h = harness();
    h.snapshot.repeatableReadBases.characterKnowledgeBaseRevision =
      h.snapshot.repeatableReadBases.manuscriptSnapshotRevision;
    await expect(h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
      .rejects.toThrow(/CONTRACT_EDGE_MISMATCH.*Repeatable read bases/);
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
  });

  it("fails an apparently exact beat proof before READY because V0 has no beat-scoped prose evidence", async () => {
    const store = new InMemoryArtifactCommitStoreV0();
    const h = harness({ beatProof: true, artifactStore: store });
    await expect(h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
      .rejects.toMatchObject({ code: "UNSUPPORTED_CANON_CONSTRAINT" });
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
    expect(store.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it("blocks missing, extra, tampered, wrong matcher, and unrelated-token beat authority before READY", async () => {
    for (const beatMutation of ["MISSING_OBLIGATION", "EXTRA_OBLIGATION", "TAMPER_EXPECTED", "WRONG_MATCHER"] as const) {
      const store = new InMemoryArtifactCommitStoreV0();
      const h = harness({ beatProof: true, beatMutation, artifactStore: store });
      await expect(h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" })).rejects.toThrow();
      expect(h.bundleBackendValues.size).toBe(0);
      expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
      expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
      expect(store.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    }
  });

  it("blocks every non-executable validator plan before any durable publication", async () => {
    for (const validators of [
      [{ validatorId: "caller-validator", validatorVersion: "v0" }],
      [{ validatorId: "length", validatorVersion: "v1" }],
      [{ validatorId: "length", validatorVersion: "v0" }, { validatorId: "length", validatorVersion: "v0" }],
      [],
    ]) {
      const unknownStore = new InMemoryArtifactCommitStoreV0();
      const unknown = harness({ artifactStore: unknownStore });
      unknown.snapshot.validators = validators;
      await expect(unknown.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" }))
        .resolves.toMatchObject({ status: "BLOCKED", result: { blockers: [{ code: "INCOMPLETE_CONTEXT_CONTRACT" }] } });
      expect(unknown.bundleBackendValues.size).toBe(0);
      expect(unknown.contextBackend.listKeys(undefined, 10)).toEqual([]);
      expect(unknown.planBackend.listKeys(undefined, 10)).toEqual([]);
      expect(unknownStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    }
  });

  it("returns a retryable standard BLOCKED result for an artifact-store failure", async () => {
    const retryStore = new InMemoryArtifactCommitStoreV0();
    const realAtomic = retryStore.atomicCommit.bind(retryStore);
    let failOnce = true;
    retryStore.atomicCommit = (request) => {
      if (failOnce) { failOnce = false; return "CONFLICT"; }
      return realAtomic(request);
    };
    const retry = harness({ artifactStore: retryStore });
    const retryReady = await retry.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(retryReady.status).toBe("READY");
    if (retryReady.status !== "READY") return;
    const draft = "字".repeat(3000);
    await expect(retry.materializer.finalizeWriterDraft({ ready: retryReady, draft }))
      .resolves.toMatchObject({ status: "BLOCKED", code: "CONTEXT_HASH_MISMATCH" });
    expect(failOnce).toBe(true);
  });

  it("executes frozen validators before the synchronous source publication fence and publishes no artifact when stale", async () => {
    const artifactStore = new InMemoryArtifactCommitStoreV0();
    const stages: string[] = [];
    const h = harness({
      artifactStore,
      pins: (stage) => { stages.push(stage); },
      commitFence: () => { throw Object.assign(new Error("STALE_CONTEXT: source changed"), { code: "STALE_CONTEXT" }); },
    });
    const ready = await h.materializer.materializeWriterContext({ runId: "run-v0", chapterSpecId: "chapter-spec-v0" });
    expect(ready.status).toBe("READY");
    if (ready.status !== "READY") return;
    await expect(h.materializer.finalizeWriterDraft({ ready, draft: "字".repeat(3000) }))
      .resolves.toMatchObject({ status: "BLOCKED", code: "STALE_CONTEXT" });
    expect(stages).toEqual(["AFTER_LOAD", "BEFORE_PUBLICATION"]);
    expect(artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it("normalizes hostile public finalization descriptors into fresh deep-frozen standard BLOCKED results", async () => {
    const artifactStore = new InMemoryArtifactCommitStoreV0();
    const h = harness({ artifactStore });
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    const sparse = new Array(3);
    sparse[1] = "hole";
    let getterCalls = 0;
    const getter = Object.defineProperty({}, "ready", { enumerable: true, get: () => { getterCalls += 1; return {}; } });
    const inherited = Object.create({ ready: {}, draft: "inherited" });
    const nullPrototypeProto = Object.create(null) as Record<string, unknown>;
    Object.defineProperties(nullPrototypeProto, {
      ready: { value: {}, enumerable: true },
      draft: { value: "draft", enumerable: true },
    });
    Object.defineProperty(nullPrototypeProto, "__proto__", {
      value: { ready: {}, draft: "forged" },
      enumerable: true,
    });
    const ownConstructor = { ready: {}, draft: "draft", constructor: "forbidden" };
    const ownPrototype = { ready: {}, draft: "draft", prototype: "forbidden" };
    let proxyTrapCount = 0;
    const proxy = new Proxy({}, {
      ownKeys: () => {
        proxyTrapCount += 1;
        return proxyTrapCount === 1 ? ["draft"] : Array.from({ length: 1_000_001 }, (_, index) => `x${index}`);
      },
    });
    for (const candidate of [
      getter,
      proxy,
      cycle,
      sparse,
      inherited,
      nullPrototypeProto,
      ownConstructor,
      ownPrototype,
    ]) {
      const first = await h.materializer.finalizeWriterDraft(candidate);
      const second = await h.materializer.finalizeWriterDraft(candidate);
      expect(first).toEqual({
        status: "BLOCKED",
        artifactId: "writer-artifact:blocked-v0",
        code: "CONTEXT_HASH_MISMATCH",
      });
      expect(second).toEqual(first);
      expect(second).not.toBe(first);
      expect(Object.isFrozen(first)).toBe(true);
    }
    const oversized = await h.materializer.finalizeWriterDraft({ ready: {}, draft: "字".repeat(5 * 1024 * 1024) });
    expect(oversized).toMatchObject({ status: "BLOCKED", code: "CONTEXT_WORK_LIMIT" });
    expect(Object.isFrozen(oversized)).toBe(true);
    expect(getterCalls).toBe(0);
    expect(proxyTrapCount).toBe(0);
    expect(artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
  });

  it("rejects oversized ASCII/CJK values and keys before Buffer.byteLength can scan them", async () => {
    const artifactStore = new InMemoryArtifactCommitStoreV0();
    const h = harness({ artifactStore });
    const overLimitLength = 4 * 1024 * 1024 + 1;
    const hugeAscii = "a".repeat(overLimitLength);
    const hugeCjk = "字".repeat(overLimitLength);
    const hugeAsciiKey = Object.create(null) as Record<string, unknown>;
    const hugeCjkKey = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hugeAsciiKey, hugeAscii, { value: "x", enumerable: true });
    Object.defineProperty(hugeCjkKey, hugeCjk, { value: "x", enumerable: true });
    const realByteLength = Buffer.byteLength.bind(Buffer);
    const byteLengthSpy = vi.spyOn(Buffer, "byteLength").mockImplementation(((value: string | NodeJS.ArrayBufferView | ArrayBuffer | SharedArrayBuffer, encoding?: BufferEncoding) => {
      if (typeof value === "string" && value.length > 4 * 1024 * 1024) {
        throw new Error("OVERSIZED_BYTE_LENGTH_SCAN");
      }
      return realByteLength(value, encoding);
    }) as typeof Buffer.byteLength);
    try {
      for (const candidate of [
        { ready: {}, draft: hugeAscii },
        { ready: {}, draft: hugeCjk },
        hugeAsciiKey,
        hugeCjkKey,
      ]) {
        const first = await h.materializer.finalizeWriterDraft(candidate);
        const second = await h.materializer.finalizeWriterDraft(candidate);
        expect(first).toEqual({
          status: "BLOCKED",
          artifactId: "writer-artifact:blocked-v0",
          code: "CONTEXT_WORK_LIMIT",
        });
        expect(second).toEqual(first);
        expect(second).not.toBe(first);
        expect(Object.isFrozen(first)).toBe(true);
      }
    } finally {
      byteLengthSpy.mockRestore();
    }
    expect(artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    expect(h.bundleBackendValues.size).toBe(0);
    expect(h.contextBackend.listKeys(undefined, 10)).toEqual([]);
    expect(h.planBackend.listKeys(undefined, 10)).toEqual([]);
  });

  it.each(["BEFORE_AUDITOR_INTENT", "AFTER_AUDITOR_INTENT"] as const)(
    "recovers the exact Auditor intent after a %s stage crash without recompiling or current reads",
    async (formalStageCrash) => {
      const h = harness({ formalStageCrash });
      const materialized = await h.materializer.materializeWriterContext({ runId: `run-root-${formalStageCrash}`, chapterSpecId: "chapter-spec-v0" });
      expect(materialized.status).toBe("READY");
      if (materialized.status !== "READY") return;
      const draft = "字".repeat(2_000);
      await expect(h.materializer.prepareFormalAuditor({ ready: materialized, draft }))
        .rejects.toThrow(/crash:.*auditor-intent-stage/);
      if (formalStageCrash === "BEFORE_AUDITOR_INTENT") {
        await expect(h.materializer.prepareFormalAuditor({ ready: materialized, draft: `${draft}异` }))
          .rejects.toThrow(/Formal chain root pointer content CAS conflicted/);
      }
      const noCurrentDeps: PipelineWriterContextMaterializerDependenciesV0 = {
        ...h.deps,
        loadFrozenInput: () => { throw new Error("restart must not load or compile current input"); },
        assertPinsCurrent: () => { throw new Error("restart must not read current pins"); },
        derivePostPlanRoutePlan: () => { throw new Error("restart must not derive current routes"); },
      };
      const restarted = new WriterContextMaterializerV0(
        noCurrentDeps,
        createArtifactCommitPersistenceCapabilityV0(h.artifactStore),
        h.formalPersistence,
      );
      const recovered = await restarted.recoverFormalChain({
        runId: `run-root-${formalStageCrash}`,
        chapterSpecId: "chapter-spec-v0",
        chapterSpecRevision: materialized.result.compilationKey.chapterSpecRevision,
      });
      expect(recovered).toMatchObject({ status: "AWAITING_AUDITOR", writerDraft: draft });
      expect(h.formalChainStageStore.listKeys(undefined, 10)).toHaveLength(1);
    },
  );

  it("fails closed on a root pointer whose referenced Auditor intent blob is missing or mismatched", async () => {
    const h = harness({ formalStageCrash: "BEFORE_AUDITOR_INTENT" });
    const materialized = await h.materializer.materializeWriterContext({ runId: "run-root-tamper", chapterSpecId: "chapter-spec-v0" });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    await expect(h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) })).rejects.toThrow(/crash:/);
    const missingAuthority = new WriterContextMaterializerV0({
      ...h.deps,
      loadFrozenInput: () => { throw new Error("must not replan"); },
    }, createArtifactCommitPersistenceCapabilityV0(h.artifactStore), freezeCurrentFormalPersistenceFixture({
      ...h.formalPersistence,
      authority: {
        ...h.formalPersistence.authority,
        read: () => ({ state: "ABSENT" as const }),
      },
    }));
    const recoveryIdentity = {
      runId: "run-root-tamper",
      chapterSpecId: "chapter-spec-v0",
      chapterSpecRevision: materialized.result.compilationKey.chapterSpecRevision,
    } as const;
    await expect(missingAuthority.recoverFormalChain(recoveryIdentity))
      .rejects.toThrow(/authority blob is missing or stale/);

    const pointerKey = h.formalChainRootStore.listKeys(undefined, 10)[0]!;
    const retained = h.formalChainRootStore.read(pointerKey);
    expect(retained.state).toBe("PRESENT");
    if (retained.state !== "PRESENT") return;
    const mismatchedPointer = new WriterContextMaterializerV0({
      ...h.deps,
      loadFrozenInput: () => { throw new Error("must not replan"); },
    }, createArtifactCommitPersistenceCapabilityV0(h.artifactStore), freezeCurrentFormalPersistenceFixture({
      ...h.formalPersistence,
      root: {
        ...h.formalPersistence.root,
        read: () => ({
          state: "PRESENT" as const,
          value: { ...retained.value, compilationKeyHash: sha256Utf8("forged-compilation") },
        }),
      },
    }));
    await expect(mismatchedPointer.recoverFormalChain(recoveryIdentity))
      .rejects.toThrow(/root pointer differs from the retained READY/);
    await expect(h.materializer.recoverFormalChain({
      ...recoveryIdentity,
      chapterSpecRevision: {
        ...recoveryIdentity.chapterSpecRevision,
        contentHash: sha256Utf8("new chapter spec revision"),
      },
    })).rejects.toThrow(/root pointer differs from its exact lookup authority/);
  });

  it.each([
    "AFTER_AUDITOR_BUNDLE",
    "AFTER_AUDITOR_INTENT_AUTHORITY",
    "BEFORE_ROOT_POINTER",
    "AFTER_ROOT_POINTER",
    "BEFORE_AUDITOR_INTENT_STAGE",
    "AFTER_AUDITOR_INTENT_STAGE",
  ])("retries %s with one exact Auditor invocation and no duplicate durable stage", async (formalCrashPoint) => {
    const h = harness({ formalCrashPoint });
    const materialized = await h.materializer.materializeWriterContext({
      runId: `run-auditor-crash-${formalCrashPoint}`,
      chapterSpecId: "chapter-spec-v0",
    });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const draft = "字".repeat(2_000);
    await expect(h.materializer.prepareFormalAuditor({ ready: materialized, draft }))
      .rejects.toThrow(`crash:${formalCrashPoint}`);
    const retainedIntent = h.formalChainAuthorityStore.listKeys(undefined, 100)
      .map((key) => h.formalChainAuthorityStore.read(key))
      .find((entry) => entry.state === "PRESENT" &&
        (entry.value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-auditor-intent-authority-v0");
    const recovered = await h.materializer.prepareFormalAuditor({ ready: materialized, draft });
    if (retainedIntent?.state === "PRESENT") {
      const value = retainedIntent.value as unknown as {
        readonly auditorInvocation: { readonly invocationHash: Sha256 };
      };
      expect(recovered.invocationHash).toBe(value.auditorInvocation.invocationHash);
      expect(recovered.authorityHash).toBe(sha256CanonicalJson(retainedIntent.value));
    }
    expect(h.formalChainRootStore.listKeys(undefined, 100)).toHaveLength(1);
    expect(h.formalChainStageStore.listKeys(undefined, 100)).toHaveLength(1);
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it.each([
    "AFTER_ISSUE",
    "AFTER_AUDITOR_RESULT_AUTHORITY",
    "BEFORE_AUDITOR_RESULT_STAGE",
    "AFTER_AUDITOR_RESULT_STAGE",
    "AFTER_TASK",
    "AFTER_REVISER_BUNDLE",
    "AFTER_REVISER_INTENT_AUTHORITY",
    "BEFORE_REVISER_INTENT_STAGE",
    "AFTER_REVISER_INTENT_STAGE",
  ])("retries %s with one exact issue/task/Reviser invocation chain", async (formalCrashPoint) => {
    const h = harness({ enablePublicationGuard: true, formalCrashPoint });
    const materialized = await h.materializer.materializeWriterContext({
      runId: `run-decision-crash-${formalCrashPoint}`,
      chapterSpecId: "chapter-spec-v0",
    });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) });
    const safeDecision = {
      schemaVersion: "formal-audit-provider-decision-v0",
      issues: [{
        id: FORMAL_AUDIT_ISSUE_ID_V0,
        kind: "SAFE_REVISION_REQUIRED_V0",
        evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
      }],
    } as const;
    await expect(h.materializer.acceptFormalAuditorResult({ auditor, decision: safeDecision }))
      .rejects.toThrow(`crash:${formalCrashPoint}`);
    const retainedIntent = h.formalChainAuthorityStore.listKeys(undefined, 100)
      .map((key) => h.formalChainAuthorityStore.read(key))
      .find((entry) => entry.state === "PRESENT" &&
        (entry.value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-intent-authority-v0");
    const retried = formalCrashPoint === "AFTER_ISSUE" || formalCrashPoint === "AFTER_AUDITOR_RESULT_AUTHORITY"
      ? await h.materializer.recoverFormalAuditorResult({ auditor })
      : await h.materializer.acceptFormalAuditorResult({ auditor, decision: safeDecision });
    expect(retried).toBeDefined();
    if (retried === undefined) return;
    expect(retried.status).toBe("REVISER_READY");
    if (retried.status !== "REVISER_READY") return;
    if (retainedIntent?.state === "PRESENT") {
      const value = retainedIntent.value as unknown as {
        readonly reviserInvocation: { readonly invocationHash: Sha256 };
      };
      expect(retried.reviser.invocationHash).toBe(value.reviserInvocation.invocationHash);
      expect(retried.reviser.authorityHash).toBe(sha256CanonicalJson(retainedIntent.value));
    }
    expect(h.formalAuditIssueStore.listKeys(undefined, 100)).toHaveLength(1);
    expect(h.formalReviserTaskStore.listKeys(undefined, 100)).toHaveLength(1);
    expect(h.formalChainStageStore.listKeys(undefined, 100)).toHaveLength(3);
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it("fails closed on a conflicting Auditor response after the canonical result stage wins", async () => {
    const h = harness({ enablePublicationGuard: true, formalCrashPoint: "AFTER_AUDITOR_RESULT_STAGE" });
    const materialized = await h.materializer.materializeWriterContext({
      runId: "run-conflicting-auditor-response",
      chapterSpecId: "chapter-spec-v0",
    });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) });
    const safeDecision = {
      schemaVersion: "formal-audit-provider-decision-v0",
      issues: [{
        id: FORMAL_AUDIT_ISSUE_ID_V0,
        kind: "SAFE_REVISION_REQUIRED_V0",
        evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
      }],
    } as const;
    await expect(h.materializer.acceptFormalAuditorResult({ auditor, decision: safeDecision }))
      .rejects.toThrow(/crash:AFTER_AUDITOR_RESULT_STAGE/);
    await expect(h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: { schemaVersion: "formal-audit-provider-decision-v0", issues: [] },
    })).rejects.toThrow(/Auditor provider response conflicts with the canonical durable result/);
    expect(h.formalChainStageStore.listKeys(undefined, 100)).toHaveLength(2);
    expect(h.formalReviserTaskStore.listKeys(undefined, 100)).toEqual([]);
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it.each([
    "AFTER_REVISER_RESULT_AUTHORITY",
    "BEFORE_REVISER_RESULT_STAGE",
    "AFTER_REVISER_RESULT_STAGE",
    "BEFORE_COMMIT_CAS",
    "AFTER_COMMIT_CAS",
    "AFTER_COMMITTED_AUTHORITY",
    "BEFORE_COMMITTED_STAGE",
    "AFTER_COMMITTED_STAGE",
  ])("retries %s to one exact B commit and one durable head", async (formalCrashPoint) => {
    const h = harness({ enablePublicationGuard: true, formalCrashPoint });
    const materialized = await h.materializer.materializeWriterContext({
      runId: `run-reviser-crash-${formalCrashPoint}`,
      chapterSpecId: "chapter-spec-v0",
    });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) });
    const decision = await h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: {
        schemaVersion: "formal-audit-provider-decision-v0",
        issues: [{
          id: FORMAL_AUDIT_ISSUE_ID_V0,
          kind: "SAFE_REVISION_REQUIRED_V0",
          evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
        }],
      },
    });
    expect(decision.status).toBe("REVISER_READY");
    if (decision.status !== "REVISER_READY") return;
    const draft = `文${"字".repeat(1_999)}`;
    await expect(h.materializer.finalizeFormalReviser({ reviser: decision.reviser, draft }))
      .rejects.toThrow(`crash:${formalCrashPoint}`);
    if (formalCrashPoint === "AFTER_REVISER_RESULT_AUTHORITY") {
      await expect(h.materializer.readFormalReviserResultDraft({ reviser: decision.reviser }))
        .resolves.toBe(draft);
    }
    const retried = await h.materializer.finalizeFormalReviser({ reviser: decision.reviser, draft });
    expect(retried).toMatchObject({ status: "COMMITTED", draftContentHash: sha256Utf8(draft) });
    expect(h.formalChainStageStore.listKeys(undefined, 100)).toHaveLength(5);
    const durable = h.artifactStore.readChapterArtifact(1);
    expect(durable.state).toBe("COMMITTED");
    if (durable.state === "COMMITTED") {
      expect(durable.commit.payload.artifactId).toBe(retried.status === "COMMITTED" ? retried.artifactId : "");
      expect(durable.commit.payload.schemaVersion).toBe("artifact-commit-v3");
    }
  });

  it("fails closed on a conflicting Reviser response after the canonical result stage wins", async () => {
    const h = harness({ enablePublicationGuard: true, formalCrashPoint: "AFTER_REVISER_RESULT_STAGE" });
    const materialized = await h.materializer.materializeWriterContext({
      runId: "run-conflicting-reviser-response",
      chapterSpecId: "chapter-spec-v0",
    });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) });
    const decision = await h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: {
        schemaVersion: "formal-audit-provider-decision-v0",
        issues: [{
          id: FORMAL_AUDIT_ISSUE_ID_V0,
          kind: "SAFE_REVISION_REQUIRED_V0",
          evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
        }],
      },
    });
    expect(decision.status).toBe("REVISER_READY");
    if (decision.status !== "REVISER_READY") return;
    const canonicalDraft = `文${"字".repeat(1_999)}`;
    await expect(h.materializer.finalizeFormalReviser({ reviser: decision.reviser, draft: canonicalDraft }))
      .rejects.toThrow(/crash:AFTER_REVISER_RESULT_STAGE/);
    await expect(h.materializer.finalizeFormalReviser({
      reviser: decision.reviser,
      draft: "稿".repeat(2_000),
    })).rejects.toThrow(/Reviser provider response conflicts with the canonical durable result/);
    expect(h.formalChainStageStore.listKeys(undefined, 100)).toHaveLength(4);
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it("accepts an empty formal issue set and commits only the Writer draft", async () => {
    const h = harness({ enablePublicationGuard: true });
    const materialized = await h.materializer.materializeWriterContext({ runId: "run-formal-empty", chapterSpecId: "chapter-spec-v0" });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const draft = "字".repeat(2_000);
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft });
    const decision = await h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: {
        schemaVersion: "formal-audit-provider-decision-v0",
        issues: [],
      },
    });
    expect(decision.status).toBe("WRITER_ACCEPTED");
    if (decision.status !== "WRITER_ACCEPTED") return;
    const committed = h.artifactStore.readArtifact(decision.artifactCommit.artifactId);
    expect(committed.state).toBe("COMMITTED");
    if (committed.state === "COMMITTED") {
      expect(committed.commit.payload.schemaVersion).toBe("artifact-commit-v2");
      expect(committed.commit.payload.draftContentHash).toBe(sha256Utf8(draft));
    }
    expect(h.formalReviserTaskStore.listKeys(undefined, 10)).toEqual([]);
  });

  it("gives identical draft bytes different bound identities when execution provenance differs", async () => {
    const h = harness();
    const leftReady = await h.materializer.materializeWriterContext({
      runId: "run-provenance-left",
      chapterSpecId: "chapter-spec-v0",
    });
    const rightReady = await h.materializer.materializeWriterContext({
      runId: "run-provenance-right",
      chapterSpecId: "chapter-spec-v0",
    });
    expect(leftReady.status).toBe("READY");
    expect(rightReady.status).toBe("READY");
    if (leftReady.status !== "READY" || rightReady.status !== "READY") return;
    const bytes = "字".repeat(2_000);
    const leftHandle = await h.materializer.prepareFormalAuditor({ ready: leftReady, draft: bytes });
    const rightHandle = await h.materializer.prepareFormalAuditor({ ready: rightReady, draft: bytes });
    const left = await h.materializer.verifyFormalAuditorInvocation(leftHandle);
    const right = await h.materializer.verifyFormalAuditorInvocation(rightHandle);
    expect(left.auditedDraft.content.text).toBe(right.auditedDraft.content.text);
    expect(left.auditedDraft.identity.draftContentHash).toBe(right.auditedDraft.identity.draftContentHash);
    expect(left.auditedDraft.identity.executionContextId).not.toBe(right.auditedDraft.identity.executionContextId);
    expect(left.auditedDraft.identityHash).not.toBe(right.auditedDraft.identityHash);
  });

  it("rejects hostile or authority-bearing Auditor provider decisions before durable result publication", async () => {
    const h = harness({ enablePublicationGuard: true });
    const materialized = await h.materializer.materializeWriterContext({ runId: "run-formal-hostile", chapterSpecId: "chapter-spec-v0" });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: "字".repeat(2_000) });
    const issue = {
      id: FORMAL_AUDIT_ISSUE_ID_V0,
      kind: "SAFE_REVISION_REQUIRED_V0",
      evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
    } as const;
    let getterCalls = 0;
    const getterDecision = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(getterDecision, "schemaVersion", {
      enumerable: true,
      get: () => {
        getterCalls += 1;
        return "formal-audit-provider-decision-v0";
      },
    });
    Object.defineProperty(getterDecision, "issues", { enumerable: true, value: [] });
    const cycle: Record<string, unknown> = {
      schemaVersion: "formal-audit-provider-decision-v0",
      issues: [],
    };
    cycle.self = cycle;
    const hostile: unknown[] = [
      getterDecision,
      cycle,
      { schemaVersion: "formal-audit-provider-decision-v0", issues: [], auditorInvocationHash: sha256Utf8("provider-forged") },
      { schemaVersion: "formal-audit-provider-decision-v0", issues: [{ ...issue, evidence: { startUtf8Byte: 1, endUtf8Byte: 2 } }] },
      { schemaVersion: "formal-audit-provider-decision-v0", issues: [issue, issue] },
      { schemaVersion: "formal-audit-provider-decision-v0", issues: [{ ...issue, kind: "UNREGISTERED_KIND" }] },
    ];
    await expect(h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: {
        schemaVersion: "formal-audit-provider-decision-v0",
        issues: [{ ...issue, auditDetail: "AUDITOR_ONLY_SECRET_PERIMETER" }],
      },
    })).rejects.toMatchObject({ code: "PROJECTION_PERIMETER_VIOLATION" });
    for (const decision of hostile) {
      await expect(h.materializer.acceptFormalAuditorResult({ auditor, decision })).rejects.toThrow();
    }
    expect(getterCalls).toBe(0);
    expect(h.formalAuditIssueStore.listKeys(undefined, 10)).toEqual([]);
    expect(h.formalReviserTaskStore.listKeys(undefined, 10)).toEqual([]);
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
  });

  it("projects one safe formal issue, reruns validators, and commits only the Reviser child draft", async () => {
    const h = harness({ enablePublicationGuard: true });
    const materialized = await h.materializer.materializeWriterContext({ runId: "run-formal-reviser", chapterSpecId: "chapter-spec-v0" });
    expect(materialized.status).toBe("READY");
    if (materialized.status !== "READY") return;
    const writerDraft = "字".repeat(2_000);
    const auditor = await h.materializer.prepareFormalAuditor({ ready: materialized, draft: writerDraft });
    const decision = await h.materializer.acceptFormalAuditorResult({
      auditor,
      decision: {
        schemaVersion: "formal-audit-provider-decision-v0",
        issues: [{
          id: FORMAL_AUDIT_ISSUE_ID_V0,
          kind: "SAFE_REVISION_REQUIRED_V0",
          evidence: {
            startUtf8Byte: 0,
            endUtf8Byte: 3,
          },
        }],
      },
    });
    expect(decision.status).toBe("REVISER_READY");
    if (decision.status !== "REVISER_READY") return;
    expect(h.artifactStore.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    const verifiedReviser = await h.materializer.verifyFormalReviserInvocation(decision.reviser);
    const taskText = verifiedReviser.taskSet.payload.tasks[0]!.instruction.text;
    expect(taskText).not.toContain("仅供审计");
    expect(verifiedReviser.invocation.payload.payload.frozenToolCatalog).toEqual([]);
    const revisedDraft = `文${"字".repeat(1_999)}`;
    const receipt = await h.materializer.finalizeFormalReviser({ reviser: decision.reviser, draft: revisedDraft });
    expect(receipt.status).toBe("COMMITTED");
    if (receipt.status !== "COMMITTED") return;
    const committed = h.artifactStore.readArtifact(receipt.artifactId);
    expect(committed.state).toBe("COMMITTED");
    if (committed.state === "COMMITTED") {
      expect(committed.commit.payload.schemaVersion).toBe("artifact-commit-v3");
      if (committed.commit.payload.schemaVersion === "artifact-commit-v3") {
        expect(committed.commit.payload.producerAgent).toBe("REVISER");
        expect(committed.commit.payload.parentDraftHash).toBe(sha256Utf8(writerDraft));
        expect(committed.commit.payload.draftContentHash).toBe(sha256Utf8(revisedDraft));
        expect(committed.commit.payload.producerContextHash).toBe(verifiedReviser.invocation.authorityHash);
        expect(committed.commit.payload.validationAttestation.draftContentHash).toBe(sha256Utf8(revisedDraft));
        expect(committed.commit.payload.disclosureEvidenceSet.payload.draftContentHash).toBe(sha256Utf8(revisedDraft));
      }
    }
  });
});
