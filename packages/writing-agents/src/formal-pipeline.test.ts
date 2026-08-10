import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import {
  CodexEntrySchema,
  AgentBundleProjectionAuditSnapshotV0Schema,
  type AgentBundleProjectionAuditSnapshotV0,
  type AgentMachineTokenRegistryV0,
  type ChapterSpecArtifactV2,
  type FormalAuditIssueSetEnvelopeV1,
  FormalAuditIssueSetEnvelopeV1Schema,
  type FormalChainRootPointerV0,
  type ReviserTaskSetEnvelope,
  ReviserTaskSetEnvelopeSchema,
  type RevisionRef,
} from "@muses/writing-contracts";
import {
  AgentBundleStoreBoundaryV0,
  AgentRegistry,
  ContentCasStoreBoundaryV0,
  CodexStore,
  EventBus,
  ExecutionManifestStoreBoundaryV0,
  FileSystemExecutionManifestStoreBackendV0,
  FileSystemAgentBundleStoreBackendV0,
  FileSystemContentCasBackendV0,
  FORMAL_AUDIT_ISSUE_ID_V0,
  InMemoryContentCasBackendV0,
  InMemoryDraftStore,
  InMemoryExecutionManifestStoreV0,
  InMemorySnapshotStore,
  Pipeline,
  Router,
  buildMinimalWriterContextInputV0,
  buildValidationSupportRegistryEnvelopeV0,
  canonicalJsonStringify,
  formalChainStageSlotHashV0,
  formalChainRootLookupHashV0,
  frozenResolvedRouteTokenV0,
  sha256CanonicalJson,
  sha256Utf8,
  surfaceProjectionRegistrySnapshotV0,
  validationContextStoreCodecV0,
  validationPlanStoreCodecV0,
  verifyFormalChainStageRecordV0,
  verifyFormalChainRootPointerV0,
  verifyValidationContextEnvelopeV0,
  verifyValidationPlanEnvelopeV0,
  type AgentBundleStoreBackendV0,
  type ContentCasBackendV0,
  type FormalChainStageRecordV0,
  type JsonValue,
  type RuntimeOwnedAuditorVerifierCapabilityV0,
  type RuntimeOwnedReviserVerifierCapabilityV0,
  type RuntimeOwnedWriterVerifierCapabilityV0,
  type WriterContextMaterializerDependenciesV0,
} from "@muses/writing-core";

import { AuditorAgent } from "./auditor.js";
import { ReviserAgent } from "./reviser.js";
import { ScriptedRuntime } from "./test-runtime.js";
import { WriterAgent } from "./writer.js";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);
const route = Object.freeze({
  matched: true as const,
  provider: "mock",
  model: "formal-model",
  temperature: 0,
});
const frozenRoute = frozenResolvedRouteTokenV0(route);

function mutateFormalAuthority(
  root: string,
  schemaVersion: string,
  mutate: (authority: Record<string, unknown>) => void,
): void {
  const path = formalAuthorityPath(root, schemaVersion);
  const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  mutate(value);
  writeFileSync(path, canonicalJsonStringify(value as JsonValue), "utf8");
}

function formalAuthorityPath(root: string, schemaVersion: string): string {
  const directory = join(root, "formal-chain-authorities");
  const match = readdirSync(directory)
    .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
    .map((name) => ({ name, value: JSON.parse(readFileSync(join(directory, name), "utf8")) as Record<string, unknown> }))
    .find((entry) => entry.value.schemaVersion === schemaVersion);
  if (match === undefined) throw new Error(`missing ${schemaVersion} authority fixture`);
  return join(directory, match.name);
}

function mutateFirstFormalStoreValue(
  root: string,
  namespace: "formal-audit-issues" | "formal-reviser-tasks",
  mutate: (value: Record<string, unknown>) => void,
): void {
  const directory = join(root, namespace);
  const name = readdirSync(directory).find((candidate) => /^[a-f0-9]{64}\.json$/.test(candidate));
  if (name === undefined) throw new Error(`missing ${namespace} value fixture`);
  const value = JSON.parse(readFileSync(join(directory, name), "utf8")) as Record<string, unknown>;
  mutate(value);
  writeFileSync(join(directory, name), canonicalJsonStringify(value as JsonValue), "utf8");
}

function immutableTestJson(candidate: JsonValue): JsonValue {
  const cloned = JSON.parse(JSON.stringify(candidate)) as JsonValue;
  const pending: object[] = [];
  if (cloned !== null && typeof cloned === "object") pending.push(cloned);
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(current))) {
      if ("value" in descriptor && descriptor.value !== null && typeof descriptor.value === "object" && !Object.isFrozen(descriptor.value)) {
        pending.push(descriptor.value);
      }
    }
    Object.freeze(current);
  }
  return cloned;
}

function accepted(scalar: boolean) {
  const spec = {
    schemaVersion: 2 as const,
    chapterId: scalar ? "chapter-scalar" : "chapter-empty",
    chapterNumber: 1,
    planningCatalogSnapshotId: scalar ? "catalog-scalar" : "catalog-empty",
    objective: scalar ? "Establish the exact scalar" : "Write the empty-universe chapter",
    narrativeFunctions: ["SETUP" as const],
    riskFlags: [],
    beats: [],
    codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: {
      target: 2_000,
      minAcceptable: 1_700,
      metric: "CJK_CONTENT_CHARS" as const,
      includePunctuation: false,
      countingPolicyVersion: "cjk-content-chars-v1",
    },
    expectedStateDeltas: [],
  };
  if (scalar) {
    spec.beats.push({
      beatId: "beat-scalar",
      required: true,
      dependency: { kind: "BOUND" as const, codexUseIds: ["use-scalar"] },
      intent: "Establish the exact cheat ceiling",
      orderAfter: [],
      proofCriteria: [{
        criterionId: "proof-scalar",
        claimSchemaId: "claim.m1.scalar.number",
        claimSchemaVersion: 0,
        expected: 10,
      }],
      expectedStateDeltaIds: [],
    });
    spec.codexUses.push({
      useId: "use-scalar",
      entityId: "codex:cheat:scalar",
      profile: "CONSTRAIN" as const,
      surfaceIntent: "EXPLICIT" as const,
      required: true,
    });
  }
  const planningInputSnapshot = {
    authority: "test",
    artifactId: "planning-input",
    revision: "r1",
    contentHash: hash({ planning: scalar ? 2 : 1 }),
  };
  const base = {
    artifactId: `chapter-spec:formal:${spec.chapterId}`,
    spec,
    planningInputSnapshot,
    runtimeStampedAt: "2026-08-10T00:00:00.000Z",
  };
  const artifact: ChapterSpecArtifactV2 = {
    ...base,
    revision: { authority: "test", artifactId: base.artifactId, revision: "r1", contentHash: hash(base) },
  };
  const reportPayload = {
    candidateHash: hash({ candidate: spec.chapterId }),
    memoUtf8Hash: sha256Utf8("memo"),
    memoByteLength: 4,
    planningCatalogSnapshotId: spec.planningCatalogSnapshotId,
    planningCatalogRevision: {
      authority: "test",
      artifactId: spec.planningCatalogSnapshotId,
      revision: "r1",
      contentHash: hash({ catalog: spec.planningCatalogSnapshotId }),
    },
    detectorId: "detector-v0",
    detectorVersion: "0",
    normalizationPolicyVersion: "normalization-v0",
    mentions: [],
  };
  const registry = surfaceProjectionRegistrySnapshotV0();
  const support = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: registry.registryVersion,
    claimSchemas: registry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: entry.claimSchemaVersion,
    })),
    claimMatchers: registry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: entry.claimSchemaVersion,
      matcherVersion: entry.matcherVersion,
      matcherKinds: [entry.matcherKind],
    })),
    expectedStateDeltaSchemas: registry.entries.map((entry) => ({
      schemaId: entry.deltaSchemaId,
      schemaVersion: entry.deltaSchemaVersion,
    })),
  });
  const codexEntry = scalar
    ? CodexEntrySchema.parse({
        id: "codex:cheat:scalar",
        name: "天演外挂",
        version: 3,
        createdAt: "2026-08-10T00:00:00.000Z",
        updatedAt: "2026-08-10T00:00:00.000Z",
        kind: "cheat",
        data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
      })
    : undefined;
  return {
    artifact,
    unboundMentionReport: { ...reportPayload, resultHash: hash(reportPayload) },
    validationSupportRegistry: support,
    codexEntry,
  };
}

function revision(artifactId: string, marker: string): RevisionRef {
  return {
    authority: "formal-pipeline-test",
    artifactId,
    revision: "0",
    contentHash: hash({ artifactId, marker }),
  };
}

interface RuntimeDependencyCounts {
  loadFrozenInput: number;
  assertPinsCurrent: number;
  derivePostPlanRoutePlan: number;
}

interface RuntimeBackends {
  readonly bundle: AgentBundleStoreBackendV0;
  readonly validationContext: ContentCasBackendV0;
  readonly validationPlan: ContentCasBackendV0;
  readonly formalRoot: InMemoryContentCasBackendV0;
  readonly formalStage: InMemoryContentCasBackendV0;
  readonly formalAuthority: InMemoryContentCasBackendV0;
  readonly formalIssue: InMemoryContentCasBackendV0;
  readonly formalTask: InMemoryContentCasBackendV0;
}

function createRuntimeBackends(): RuntimeBackends {
  const bundleValues = new Map<string, unknown>();
  return {
    bundle: {
      read: (key) => {
        const blob = bundleValues.get(key);
        return blob === undefined ? { state: "ABSENT" } : { state: "PRESENT", blob };
      },
      compareAndSetAbsent: (blob) => {
        const current = bundleValues.get(blob.bundleHash);
        if (current === undefined) {
          bundleValues.set(blob.bundleHash, blob);
          return { status: "APPLIED", current: blob };
        }
        return { status: "IDEMPOTENT", current };
      },
    },
    validationContext: new InMemoryContentCasBackendV0(),
    validationPlan: new InMemoryContentCasBackendV0(),
    formalRoot: new InMemoryContentCasBackendV0(),
    formalStage: new InMemoryContentCasBackendV0(),
    formalAuthority: new InMemoryContentCasBackendV0(),
    formalIssue: new InMemoryContentCasBackendV0(),
    formalTask: new InMemoryContentCasBackendV0(),
  };
}

function createPersistentRuntimeBackends(root: string): RuntimeBackends {
  return {
    ...createRuntimeBackends(),
    bundle: new FileSystemAgentBundleStoreBackendV0(root),
    validationContext: new FileSystemContentCasBackendV0(root, "validation-contexts"),
    validationPlan: new FileSystemContentCasBackendV0(root, "validation-plans"),
  };
}

function runtimeDependencies(
  scalar: boolean,
  runtimeRoot: string,
  counts: RuntimeDependencyCounts,
  backends: RuntimeBackends,
  staleStages: ReadonlySet<"BEFORE_AUDITOR_INVOCATION" | "BEFORE_REVISER_INVOCATION">,
): WriterContextMaterializerDependenciesV0 {
  const value = accepted(scalar);
  const built = buildMinimalWriterContextInputV0({
    artifact: value.artifact,
    unboundMentionReport: value.unboundMentionReport,
    validationSupportRegistry: value.validationSupportRegistry,
    ...(value.codexEntry === undefined ? {} : { codexEntry: value.codexEntry }),
    bundleId: `writer-bundle:${value.artifact.revision.contentHash}`,
    promptTemplateVersion: "writer-template-v0",
    modelRoute: frozenRoute,
    auditorBundleId: `auditor-bundle:${value.artifact.revision.contentHash}`,
    auditorPromptTemplateVersion: "auditor-template-v0",
    auditorModelRoute: frozenRoute,
    reviserBundleId: `reviser-bundle:${value.artifact.revision.contentHash}`,
    reviserPromptTemplateVersion: "reviser-template-v0",
    reviserModelRoute: frozenRoute,
  });
  const projectionAudit = AgentBundleProjectionAuditSnapshotV0Schema.safeParse(built.projectionAuditSnapshot);
  if (!projectionAudit.success) throw new Error(JSON.stringify(projectionAudit.error.issues));
  const snapshot = Object.freeze({
    runProtocolFence: {
      contextContractVersion: "writer-context-v0",
      routingPolicyVersion: "routes-v0",
      validationPolicyVersion: value.validationSupportRegistry.payload.registryVersion,
      persistenceProtocolVersion: "writer-context-cas-v0",
    },
    planningRoutePlan: {
      stage: "PLANNING" as const,
      ruleSetVersion: "routes-v0",
      decisions: [{ agent: "planner" as const, route: frozenRoute, reasons: ["test"] }],
    },
    repeatableReadBases: {
      disclosureLedgerBaseRevision: revision("disclosure-ledger", "empty"),
      characterKnowledgeBaseRevision: revision("character-knowledge", "empty"),
      manuscriptSnapshotRevision: value.artifact.planningInputSnapshot,
    },
    compileInput: built.compileInput,
    frozenCandidateSet: built.frozenCandidateSet,
    writerBundleId: `writer-bundle:${value.artifact.revision.contentHash}`,
    auditorBundleId: `auditor-bundle:${value.artifact.revision.contentHash}`,
    reviserBundleId: `reviser-bundle:${value.artifact.revision.contentHash}`,
    projectionAuditSnapshot: built.projectionAuditSnapshot,
    machineTokenAuthorityHash: built.machineTokenAuthorityHash,
    promptTemplateVersion: "writer-template-v0",
    auditorPromptTemplateVersion: "auditor-template-v0",
    reviserPromptTemplateVersion: "reviser-template-v0",
    validators: built.validators,
    ...(built.codexEntryPin === undefined ? {} : { codexEntryPin: built.codexEntryPin }),
  });
  const contextStore = new ContentCasStoreBoundaryV0(
    backends.validationContext,
    validationContextStoreCodecV0((candidate) => verifyValidationContextEnvelopeV0(
      candidate,
      value.validationSupportRegistry,
      value.validationSupportRegistry.registryHash,
      built.compileInput.eventOrder,
      built.compileInput.eventOrder.revision,
    )),
  );
  const planStore = new ContentCasStoreBoundaryV0(
    backends.validationPlan,
    validationPlanStoreCodecV0((candidate) => {
      const contextHash = (candidate as { payload: { validationSubjectHash: string } }).payload.validationSubjectHash;
      const context = contextStore.read(contextHash);
      if (context.state !== "PRESENT") throw new TypeError("CONTEXT_HASH_MISMATCH: missing validation context");
      return verifyValidationPlanEnvelopeV0(candidate, context.value);
    }),
  );
  const formalStageStore = new ContentCasStoreBoundaryV0<FormalChainStageRecordV0>(
    backends.formalStage,
    {
      label: "formal stage",
      key: (stage) => formalChainStageSlotHashV0(stage.root, stage.stage),
      verify: verifyFormalChainStageRecordV0,
    },
  );
  const formalRootStore = new ContentCasStoreBoundaryV0<FormalChainRootPointerV0>(
    backends.formalRoot,
    {
      label: "formal root pointer",
      key: (pointer) => formalChainRootLookupHashV0(pointer.root),
      verify: verifyFormalChainRootPointerV0,
    },
  );
  const formalAuthorityStore = new ContentCasStoreBoundaryV0<JsonValue>(
    backends.formalAuthority,
    {
      label: "formal authority",
      key: (authority) => sha256CanonicalJson(authority),
      verify: (authority) => immutableTestJson(authority),
    },
  );
  const formalIssueStore = new ContentCasStoreBoundaryV0<FormalAuditIssueSetEnvelopeV1>(
    backends.formalIssue,
    {
      label: "formal issue set",
      key: (issueSet) => issueSet.issueSetHash,
      verify: (candidate) => FormalAuditIssueSetEnvelopeV1Schema.parse(candidate),
    },
  );
  const formalTaskStore = new ContentCasStoreBoundaryV0<ReviserTaskSetEnvelope>(
    backends.formalTask,
    {
      label: "formal task set",
      key: (taskSet) => taskSet.taskSetHash,
      verify: (candidate) => ReviserTaskSetEnvelopeSchema.parse(candidate),
    },
  );
  return {
    loadFrozenInput: () => { counts.loadFrozenInput += 1; return snapshot; },
    assertPinsCurrent: (_snapshot, stage) => {
      counts.assertPinsCurrent += 1;
      if (stage === "BEFORE_AUDITOR_INVOCATION" || stage === "BEFORE_REVISER_INVOCATION") {
        if (staleStages.has(stage)) throw new Error(`STALE_CONTEXT: ${stage} pin drift`);
      }
    },
    commitUnderSourcePublicationFence: (_snapshot, publish) => publish(),
    derivePostPlanRoutePlan: () => { counts.derivePostPlanRoutePlan += 1; return ({
      stage: "POST_PLAN",
      ruleSetVersion: "routes-v0",
      decisions: (["writer", "reviser", "auditor"] as const).map((agent) => ({
        agent,
        route: frozenRoute,
        reasons: ["test"],
      })),
    }); },
    bundleStore: new AgentBundleStoreBoundaryV0(backends.bundle),
    validationContextStore: contextStore,
    validationPlanStore: planStore,
    executionManifestStore: new ExecutionManifestStoreBoundaryV0(
      new FileSystemExecutionManifestStoreBackendV0(runtimeRoot),
    ),
    formalChainRootStore: formalRootStore,
    formalChainStageStore: formalStageStore,
    formalChainAuthorityStore: formalAuthorityStore,
    formalAuditIssueStore: formalIssueStore,
    formalReviserTaskStore: formalTaskStore,
  };
}

function pipelineHarness(
  input: { readonly scalar: boolean; readonly safeIssue: boolean },
  options: {
    readonly artifactRoot?: string;
    readonly runtimeBackends?: RuntimeBackends;
    readonly injectAuditorToolHost?: boolean;
    readonly staleStages?: Set<"BEFORE_AUDITOR_INVOCATION" | "BEFORE_REVISER_INVOCATION">;
    readonly auditorRawDetail?: boolean;
    readonly reviserDraft?: "VALID" | "WRONG_SCALAR" | "MISSING_SCALAR";
    readonly persistentRuntimeBackends?: boolean;
    readonly failBinder?: "WRITER" | "AUDITOR" | "REVISER";
  } = {},
) {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const writerDraft = input.scalar
    ? `天演外挂的最高等级是10。${"字".repeat(1_800)}`
    : "字".repeat(2_000);
  const revisedDraft = input.scalar
    ? `天演外挂的最高等级是10。${"文".repeat(1_800)}`
    : "文".repeat(2_000);
  const providerRequests: string[] = [];
  provider.when((request) => request.agent === "writer", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    return [
      "=== CHAPTER_TITLE ===",
      "Formal",
      "=== CHAPTER_CONTENT ===",
      writerDraft,
      "=== CHAPTER_END ===",
    ].join("\n");
  });
  provider.when((request) => request.agent === "auditor", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    return JSON.stringify({
      schemaVersion: "formal-audit-provider-decision-v0",
      issues: input.safeIssue
        ? [{
            id: FORMAL_AUDIT_ISSUE_ID_V0,
            kind: "SAFE_REVISION_REQUIRED_V0",
            evidence: { startUtf8Byte: 0, endUtf8Byte: 3 },
            ...(options.auditorRawDetail === true
              ? { auditDetail: "AUDITOR_ONLY_SECRET_PERIMETER" }
              : {}),
          }]
        : [],
    });
  });
  provider.when((request) => request.agent === "reviser", (request) => {
    providerRequests.push(request.agent);
    expect(request.messages.map((message) => message.content).join("\n"))
      .not.toContain("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    const returnedDraft = options.reviserDraft === "WRONG_SCALAR"
      ? `天演外挂的最高等级是11。${"文".repeat(1_800)}`
      : options.reviserDraft === "MISSING_SCALAR"
        ? "文".repeat(2_000)
        : revisedDraft;
    return ["=== REVISED_CONTENT ===", returnedDraft, "=== REVISION_END ==="].join("\n");
  });

  let writerAgent: WriterAgent | undefined;
  let auditorAgent: AuditorAgent | undefined;
  let reviserAgent: ReviserAgent | undefined;
  const toolHosts: unknown[] = [];
  const legacyComposer = vi.fn(async () => { throw new Error("legacy Composer must be unreachable"); });
  const legacyAuditor = vi.fn();
  const legacyReviser = vi.fn();
  const registry = new AgentRegistry();
  registry.register({ name: "composer", invoke: legacyComposer });
  registry.register({
    name: "writer",
    invoke: (agentInput, ctx) => {
      toolHosts.push(ctx.toolHost);
      if (writerAgent === undefined) throw new Error("Writer verifier was not bound");
      return writerAgent.invoke(agentInput, ctx);
    },
  });
  registry.register({
    name: "auditor",
    invoke: (agentInput, ctx) => {
      toolHosts.push(ctx.toolHost);
      if (auditorAgent === undefined) return legacyAuditor(agentInput, ctx);
      return auditorAgent.invoke(agentInput, options.injectAuditorToolHost
        ? { ...ctx, toolHost: Object.freeze({}) as never }
        : ctx);
    },
  });
  registry.register({
    name: "reviser",
    invoke: (agentInput, ctx) => {
      toolHosts.push(ctx.toolHost);
      if (reviserAgent === undefined) return legacyReviser(agentInput, ctx);
      return reviserAgent.invoke(agentInput, ctx);
    },
  });
  const artifactRoot = options.artifactRoot ?? mkdtempSync(join(tmpdir(), "muses-formal-pipeline-e2e-"));
  const dependencyCounts: RuntimeDependencyCounts = {
    loadFrozenInput: 0,
    assertPinsCurrent: 0,
    derivePostPlanRoutePlan: 0,
  };
  const runtimeBackends = options.runtimeBackends ?? (
    options.persistentRuntimeBackends === true
      ? createPersistentRuntimeBackends(artifactRoot)
      : createRuntimeBackends()
  );
  const staleStages = options.staleStages ?? new Set();
  const draftStore = new InMemoryDraftStore();
  const generationReadinessGuard = vi.fn();
  const codexStore = CodexStore.load(join(artifactRoot, `codex-read-spy-${Math.random().toString(36).slice(2)}`));
  const codexReadiness = vi.spyOn(codexStore, "listReadinessBlockers");
  const codexList = vi.spyOn(codexStore, "list");
  const router = new Router({
    schemaVersion: 2,
    agents: {},
    defaults: route,
    allowStyleClassMixing: false,
  });
  const routerResolve = vi.spyOn(router, "resolve");
  const routerAlternates = vi.spyOn(router, "alternates");
  const pipeline = new Pipeline({
    bus,
    router,
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: provider.runtime,
    bookId: "formal-e2e",
    draftStore,
    codexStore,
    generationReadinessGuard,
    writerContextRuntimeRootDir: artifactRoot,
    writerContextRuntimeFactory: () => ({
      dependencies: runtimeDependencies(input.scalar, artifactRoot, dependencyCounts, runtimeBackends, staleStages),
      bindFormalWriterVerifier: (capability: RuntimeOwnedWriterVerifierCapabilityV0) => {
        if (options.failBinder === "WRITER") throw new Error("binder-failure:writer");
        writerAgent = new WriterAgent(capability);
      },
      bindFormalAuditorVerifier: (capability: RuntimeOwnedAuditorVerifierCapabilityV0) => {
        if (options.failBinder === "AUDITOR") throw new Error("binder-failure:auditor");
        auditorAgent = new AuditorAgent(capability);
      },
      bindFormalReviserVerifier: (capability: RuntimeOwnedReviserVerifierCapabilityV0) => {
        if (options.failBinder === "REVISER") throw new Error("binder-failure:reviser");
        reviserAgent = new ReviserAgent(capability);
      },
    }),
  });
  pipeline.setActiveRunId("run-formal-e2e");
  pipeline.skipPlanning(1);
  Object.assign(pipeline, {
    pendingChapterSpecReceipt: Object.freeze({
      artifactId: accepted(input.scalar).artifact.artifactId,
      status: "APPLIED",
      revision: accepted(input.scalar).artifact.revision,
    }),
  });
  generationReadinessGuard.mockClear();
  codexReadiness.mockClear();
  codexList.mockClear();
  routerResolve.mockClear();
  routerAlternates.mockClear();
  Object.assign(pipeline, { resumeContinuation: "LEGACY_CONTINUATION_MUST_NOT_ATTACH" });
  return {
    pipeline,
    writerDraft,
    revisedDraft,
    providerRequests,
    toolHosts,
    legacyComposer,
    legacyAuditor,
    legacyReviser,
    draftStore,
    artifactRoot,
    dependencyCounts,
    generationReadinessGuard,
    codexReadiness,
    codexList,
    routerResolve,
    routerAlternates,
    runtimeBackends,
    staleStages,
    release: () => pipeline.disposeWriterContextRuntime(),
    cleanup: () => rmSync(artifactRoot, { recursive: true, force: true }),
    dispose: () => {
      pipeline.disposeWriterContextRuntime();
      rmSync(artifactRoot, { recursive: true, force: true });
    },
  };
}

describe("formal Pipeline production chain", () => {
  it("releases root and epoch ownership after a verifier binder construction failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-binder-failure-"));
    let recovered: ReturnType<typeof pipelineHarness> | undefined;
    try {
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root, failBinder: "REVISER" },
      )).toThrow(/binder-failure:reviser/);
      for (const namespace of [
        "formal-chain-roots",
        "formal-chain-stages",
        "formal-chain-authorities",
        "formal-audit-issues",
        "formal-reviser-tasks",
      ]) {
        expect(readdirSync(join(root, namespace)).filter((name) => name.endsWith(".json"))).toEqual([]);
      }
      recovered = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root });
      const composed = await recovered.pipeline.compose({});
      await recovered.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(recovered.providerRequests).toEqual(["writer"]);
    } finally {
      recovered?.dispose();
      if (recovered === undefined) rmSync(root, { recursive: true, force: true });
    }
  });

  it("maps a file-backed formal namespace parent to the standard persistence error before any provider", () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-file-parent-"));
    try {
      writeFileSync(join(root, "formal-chain-roots"), "not-a-directory", "utf8");
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root },
      )).toThrow(/CONTEXT_HASH_MISMATCH: formal chain namespace create failed/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects a symlink-backed formal namespace without changing the outside directory", () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-symlink-root-"));
    const outside = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-symlink-outside-"));
    try {
      writeFileSync(join(outside, "sentinel"), "outside-unchanged", "utf8");
      symlinkSync(outside, join(root, "formal-chain-stages"), process.platform === "win32" ? "junction" : "dir");
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root },
      )).toThrow(/CONTEXT_HASH_MISMATCH: formal chain namespace must be a direct directory/);
      expect(readFileSync(join(outside, "sentinel"), "utf8")).toBe("outside-unchanged");
      expect(readdirSync(outside)).toEqual(["sentinel"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it.each(["MISSING", "OVERSIZED"] as const)(
    "fails closed on a %s formal authority file before Auditor provider invocation",
    async (mutation) => {
      const h = pipelineHarness({ scalar: false, safeIssue: false });
      try {
        const composed = await h.pipeline.compose({});
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
        const authorityPath = formalAuthorityPath(h.artifactRoot, "formal-auditor-intent-authority-v0");
        if (mutation === "MISSING") rmSync(authorityPath);
        else writeFileSync(authorityPath, "x".repeat((8 * 1024 * 1024) + 1), "utf8");
        await expect(h.pipeline.audit({})).rejects.toThrow(
          mutation === "MISSING"
            ? /CONTEXT_HASH_MISMATCH: Formal chain authority blob is missing/
            : /CONTEXT_WORK_LIMIT: formal chain content is not a bounded direct regular file/,
        );
        expect(h.providerRequests).toEqual(["writer"]);
      } finally {
        h.dispose();
      }
    },
  );

  it.each(["BYTES", "HASH", "ARTIFACT", "PROVENANCE"] as const)(
    "rejects an Auditor bound-draft %s mutation before provider invocation",
    async (mutation) => {
      const h = pipelineHarness({ scalar: false, safeIssue: false });
      try {
        const composed = await h.pipeline.compose({});
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
        mutateFormalAuthority(h.artifactRoot, "formal-auditor-intent-authority-v0", (authority) => {
          const auditedDraft = authority.auditedDraft as {
            content: Record<string, unknown>;
            identity: Record<string, unknown>;
          };
          if (mutation === "BYTES") auditedDraft.content.text = "FORGED_BOUND_DRAFT_BYTES";
          if (mutation === "HASH") auditedDraft.identity.draftContentHash = sha256Utf8("forged-draft-hash");
          if (mutation === "ARTIFACT") auditedDraft.identity.artifactId = "forged-artifact";
          if (mutation === "PROVENANCE") auditedDraft.identity.producerContextHash = sha256Utf8("forged-provenance");
        });
        await expect(h.pipeline.audit({})).rejects.toThrow(
          /CONTRACT_EDGE_MISMATCH: formal chain authority backend returned a value under the wrong key/,
        );
        expect(h.providerRequests).toEqual(["writer"]);
        expect(h.pipeline.phase()).toBe("awaiting_review");
      } finally {
        h.dispose();
      }
    },
  );

  it.each(["TASK", "BUNDLE", "CONTEXT", "EXECUTION", "ROUTE", "PRODUCER"] as const)(
    "rejects a Reviser %s authority mutation before provider invocation",
    async (mutation) => {
      const h = pipelineHarness({ scalar: true, safeIssue: true });
      try {
        const composed = await h.pipeline.compose({});
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
        expect((await h.pipeline.audit({})).passed).toBe(false);
        mutateFormalAuthority(h.artifactRoot, "formal-reviser-intent-authority-v0", (authority) => {
          const bundle = authority.reviserBundleEnvelope as Record<string, unknown>;
          const context = authority.reviserAgentContextKey as Record<string, unknown>;
          const invocation = authority.reviserInvocation as {
            authorityHash: unknown;
            payload: { targetAgent: unknown; payload: Record<string, unknown> };
          };
          const taskSet = authority.taskSet as {
            taskSetHash: unknown;
            payload: { tasks: Array<{ instruction: Record<string, unknown> }> };
          };
          if (mutation === "TASK") taskSet.payload.tasks[0]!.instruction.text = "FORGED_RAW_TASK";
          if (mutation === "BUNDLE") bundle.bundleHash = sha256Utf8("forged-bundle");
          if (mutation === "CONTEXT") context.executionContextId = sha256Utf8("forged-context");
          if (mutation === "EXECUTION") invocation.authorityHash = sha256Utf8("forged-execution");
          if (mutation === "ROUTE") invocation.payload.payload.modelRoute = "forged-route";
          if (mutation === "PRODUCER") invocation.payload.targetAgent = "WRITER";
        });
        await expect(h.pipeline.revise({})).rejects.toThrow(
          /CONTRACT_EDGE_MISMATCH: formal chain authority backend returned a value under the wrong key/,
        );
        expect(h.providerRequests).toEqual(["writer", "auditor"]);
        expect(h.pipeline.phase()).toBe("awaiting_decisions");
      } finally {
        h.dispose();
      }
    },
  );

  it.each(["ISSUE_ENVELOPE", "TASK_ENVELOPE"] as const)(
    "rejects a cross-draft %s store mutation before Reviser provider invocation",
    async (mutation) => {
      const h = pipelineHarness({ scalar: true, safeIssue: true });
      try {
        const composed = await h.pipeline.compose({});
        await h.pipeline.write({ context: composed, targetWords: 2_000 });
        expect((await h.pipeline.audit({})).passed).toBe(false);
        if (mutation === "ISSUE_ENVELOPE") {
          mutateFirstFormalStoreValue(h.artifactRoot, "formal-audit-issues", (value) => {
            (value.payload as Record<string, unknown>).auditorInvocationHash = sha256Utf8("cross-draft-issue");
          });
        } else {
          mutateFirstFormalStoreValue(h.artifactRoot, "formal-reviser-tasks", (value) => {
            (value.payload as Record<string, unknown>).sourceIssueSetHash = sha256Utf8("cross-draft-task");
          });
        }
        await expect(h.pipeline.revise({})).rejects.toThrow(
          mutation === "ISSUE_ENVELOPE"
            ? /CONTEXT_HASH_MISMATCH: formal issue-set hash is stale/
            : /CONTEXT_HASH_MISMATCH: formal task-set hash is stale/,
        );
        expect(h.providerRequests).toEqual(["writer", "auditor"]);
      } finally {
        h.dispose();
      }
    },
  );

  it("denies a second same-root Pipeline without changing durable authority bytes", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      const journalPath = join(h.artifactRoot, "writer-context.authority.journal");
      const checkpointPath = join(h.artifactRoot, "writer-context.authority.checkpoint");
      const journalBefore = readFileSync(journalPath);
      const checkpointBefore = readFileSync(checkpointPath);
      expect(() => pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: h.artifactRoot, runtimeBackends: h.runtimeBackends },
      )).toThrow(/formal chain runtime root is already owned by another Pipeline/);
      expect(readFileSync(journalPath)).toEqual(journalBefore);
      expect(readFileSync(checkpointPath)).toEqual(checkpointBefore);
      expect(h.providerRequests).toEqual(["writer"]);
    } finally {
      h.dispose();
    }
  });

  it("revokes an old Pipeline before provider use and lets a fresh owner recover the exact intent", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-owner-revoke-"));
    const first = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root });
    let reopened: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      const journalPath = join(root, "writer-context.authority.journal");
      const checkpointPath = join(root, "writer-context.authority.checkpoint");
      const journalBeforeRelease = readFileSync(journalPath);
      const checkpointBeforeRelease = readFileSync(checkpointPath);
      first.release();
      await expect(first.pipeline.audit({})).rejects.toThrow(/no longer owns this runtime root/);
      expect(first.providerRequests).toEqual(["writer"]);
      expect(readFileSync(journalPath)).toEqual(journalBeforeRelease);
      expect(readFileSync(checkpointPath)).toEqual(checkpointBeforeRelease);
      reopened = pipelineHarness(
        { scalar: false, safeIssue: false },
        { artifactRoot: root, runtimeBackends: first.runtimeBackends },
      );
      const recovered = await reopened.pipeline.compose({});
      expect(recovered).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await reopened.pipeline.write({ context: recovered, targetWords: 2_000 });
      expect((await reopened.pipeline.audit({})).passed).toBe(true);
      expect(reopened.providerRequests).toEqual(["auditor"]);
    } finally {
      reopened?.dispose();
      if (reopened === undefined) first.cleanup();
    }
  });

  it("commits the Writer after an empty decision without entering Reviser or legacy/tool paths", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false });
    try {
      const composed = await h.pipeline.compose({ runId: "caller-ignored" });
      h.dependencyCounts.assertPinsCurrent = 0;
      const written = await h.pipeline.write({
        context: composed,
        memo: "caller legacy memo",
        targetWords: 2_000,
      });
      expect(written).toMatchObject({ chapterText: h.writerDraft, formalDraftStatus: "AWAITING_AUDITOR" });
      expect(h.dependencyCounts.assertPinsCurrent).toBe(1);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      const report = await h.pipeline.audit({
        chapterText: "CALLER_RAW_DRAFT_MUST_BE_IGNORED",
        currentTruth: { injected: true },
        tools: ["caller-tool"],
      });
      expect(report.passed).toBe(true);
      expect(h.dependencyCounts.assertPinsCurrent).toBe(2);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      await expect(h.pipeline.revise({ chapterText: "caller-reviser-raw" })).rejects.toThrow(/no exact issue\/task intent/);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.toolHosts).toEqual([undefined, undefined]);
      expect(h.legacyComposer).not.toHaveBeenCalled();
      expect(h.legacyAuditor).not.toHaveBeenCalled();
      expect(h.legacyReviser).not.toHaveBeenCalled();
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(h.generationReadinessGuard).not.toHaveBeenCalled();
      expect(h.codexReadiness).not.toHaveBeenCalled();
      expect(h.codexList).not.toHaveBeenCalled();
      expect(h.routerResolve).not.toHaveBeenCalled();
      expect(h.routerAlternates).not.toHaveBeenCalled();
      expect((h.pipeline as unknown as { resumeContinuation?: string }).resumeContinuation)
        .toBe("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    } finally {
      h.dispose();
    }
  });

  it("commits only the valid scalar Reviser child and ignores caller audit/revise raw truth", async () => {
    const h = pipelineHarness({ scalar: true, safeIssue: true });
    try {
      const composed = await h.pipeline.compose({});
      h.dependencyCounts.assertPinsCurrent = 0;
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(h.dependencyCounts.assertPinsCurrent).toBe(1);
      const report = await h.pipeline.audit({
        chapterText: "FORGED_AUDIT_DRAFT",
        currentTruth: { maxLevel: 999 },
        suggestion: "COPY_AUDIT_ONLY_SECRET_PERIMETER",
      });
      expect(report.passed).toBe(false);
      expect(h.dependencyCounts.assertPinsCurrent).toBe(2);
      expect(report.issues).toHaveLength(1);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      const revised = await h.pipeline.revise({
        mode: "instruct",
        instruction: "CALLER_RAW_REVISER_INSTRUCTION_MUST_BE_IGNORED",
        chapterText: "FORGED_PARENT",
        issues: [{ id: "forged" }],
      });
      expect(revised).toMatchObject({
        revisedText: h.revisedDraft,
        formalArtifactCommit: {
          status: "COMMITTED",
          draftContentHash: sha256Utf8(h.revisedDraft),
        },
      });
      expect(h.dependencyCounts.assertPinsCurrent).toBe(3);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      expect(h.toolHosts).toEqual([undefined, undefined, undefined]);
      expect(h.legacyComposer).not.toHaveBeenCalled();
      expect(h.legacyAuditor).not.toHaveBeenCalled();
      expect(h.legacyReviser).not.toHaveBeenCalled();
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(h.generationReadinessGuard).not.toHaveBeenCalled();
      expect(h.codexReadiness).not.toHaveBeenCalled();
      expect(h.codexList).not.toHaveBeenCalled();
      expect(h.routerResolve).not.toHaveBeenCalled();
      expect(h.routerAlternates).not.toHaveBeenCalled();
      expect((h.pipeline as unknown as { resumeContinuation?: string }).resumeContinuation)
        .toBe("LEGACY_CONTINUATION_MUST_NOT_ATTACH");
    } finally {
      h.dispose();
    }
  });

  it("rejects an alternate-registry formal Auditor tool host before the provider", async () => {
    const h = pipelineHarness({ scalar: false, safeIssue: false }, { injectAuditorToolHost: true });
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      await expect(h.pipeline.audit({})).rejects.toThrow(/formal Auditor cannot receive a tool host/);
      expect(h.providerRequests).toEqual(["writer"]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
    } finally {
      h.dispose();
    }
  });

  it("rejects AUDITOR-only raw detail at the projection perimeter without Reviser or commit", async () => {
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { auditorRawDetail: true },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      await expect(h.pipeline.audit({ suggestion: "caller raw ignored" }))
        .rejects.toMatchObject({ code: "PROJECTION_PERIMETER_VIOLATION" });
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      expect(h.draftStore.listAttempts(1)).toEqual([]);
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8"))
        .not.toContain("artifact-commit-v3");
    } finally {
      h.dispose();
    }
  });

  it("fences stale Auditor context before provider and permits an exact legal retry", async () => {
    const staleStages = new Set<"BEFORE_AUDITOR_INVOCATION" | "BEFORE_REVISER_INVOCATION">([
      "BEFORE_AUDITOR_INVOCATION",
    ]);
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { staleStages },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      await expect(h.pipeline.audit({})).rejects.toThrow(/STALE_CONTEXT: BEFORE_AUDITOR_INVOCATION/);
      expect(h.providerRequests).toEqual(["writer"]);
      expect(h.pipeline.phase()).toBe("awaiting_review");
      staleStages.delete("BEFORE_AUDITOR_INVOCATION");
      expect((await h.pipeline.audit({})).passed).toBe(true);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
    } finally {
      h.dispose();
    }
  });

  it("fences stale Reviser context before provider, stays at decisions, and retries exactly", async () => {
    const staleStages = new Set<"BEFORE_AUDITOR_INVOCATION" | "BEFORE_REVISER_INVOCATION">([
      "BEFORE_REVISER_INVOCATION",
    ]);
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { staleStages },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(false);
      await expect(h.pipeline.revise({})).rejects.toThrow(/STALE_CONTEXT: BEFORE_REVISER_INVOCATION/);
      expect(h.providerRequests).toEqual(["writer", "auditor"]);
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      staleStages.delete("BEFORE_REVISER_INVOCATION");
      await expect(h.pipeline.revise({})).resolves.toMatchObject({
        revisedText: h.revisedDraft,
        formalArtifactCommit: { status: "COMMITTED" },
      });
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
    } finally {
      h.dispose();
    }
  });

  it.each([
    ["WRONG_SCALAR", "CANON_CONFLICT"],
    ["MISSING_SCALAR", "BEAT_MISSING"],
  ] as const)("blocks a %s Reviser draft, retains decisions, and never repeats its durable provider result", async (reviserDraft, code) => {
    const h = pipelineHarness(
      { scalar: true, safeIssue: true },
      { reviserDraft },
    );
    try {
      const composed = await h.pipeline.compose({});
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(false);
      await expect(h.pipeline.revise({})).rejects.toMatchObject({ code });
      expect(h.pipeline.phase()).toBe("awaiting_decisions");
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      await expect(h.pipeline.revise({})).rejects.toMatchObject({ code });
      expect(h.providerRequests).toEqual(["writer", "auditor", "reviser"]);
      expect(readFileSync(join(h.artifactRoot, "writer-context.authority.journal"), "utf8"))
        .not.toContain("artifact-commit-v3");
    } finally {
      h.dispose();
    }
  });

  it("restarts from the durable Auditor intent without recompiling or repeating Writer", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-restart-auditor-"));
    const first = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root });
    let restarted: ReturnType<typeof pipelineHarness> | undefined;
    let committed: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect(first.providerRequests).toEqual(["writer"]);
      first.pipeline.disposeWriterContextRuntime();

      restarted = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const recoveredCompose = await restarted.pipeline.compose({});
      expect(recoveredCompose).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      expect(restarted.dependencyCounts).toEqual({ loadFrozenInput: 0, assertPinsCurrent: 0, derivePostPlanRoutePlan: 0 });
      await restarted.pipeline.write({ context: recoveredCompose, targetWords: 2_000 });
      expect(restarted.providerRequests).toEqual([]);
      const report = await restarted.pipeline.audit({ chapterText: "ignored restart raw" });
      expect(report.passed).toBe(true);
      expect(restarted.providerRequests).toEqual(["auditor"]);
      restarted.pipeline.disposeWriterContextRuntime();

      committed = pipelineHarness({ scalar: false, safeIssue: false }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const committedCompose = await committed.pipeline.compose({});
      expect(committedCompose).toMatchObject({ formalRecoveryStatus: "COMMITTED" });
      const recoveredWrite = await committed.pipeline.write({ context: committedCompose, targetWords: 2_000 });
      expect(recoveredWrite).toMatchObject({ formalRecoveryStatus: "COMMITTED", chapterText: first.writerDraft });
      expect((await committed.pipeline.audit({})).passed).toBe(true);
      expect(committed.providerRequests).toEqual([]);
      expect(committed.dependencyCounts).toEqual({ loadFrozenInput: 0, assertPinsCurrent: 0, derivePostPlanRoutePlan: 0 });
    } finally {
      committed?.dispose();
      if (committed === undefined) rmSync(root, { recursive: true, force: true });
    }
  });

  it("restarts from the durable Reviser intent/result without repeating Writer or Auditor", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-restart-reviser-"));
    const first = pipelineHarness({ scalar: true, safeIssue: true }, { artifactRoot: root });
    let restarted: ReturnType<typeof pipelineHarness> | undefined;
    let committed: ReturnType<typeof pipelineHarness> | undefined;
    try {
      const composed = await first.pipeline.compose({});
      await first.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await first.pipeline.audit({})).passed).toBe(false);
      expect(first.providerRequests).toEqual(["writer", "auditor"]);
      first.pipeline.disposeWriterContextRuntime();

      restarted = pipelineHarness({ scalar: true, safeIssue: true }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const recoveredCompose = await restarted.pipeline.compose({});
      expect(recoveredCompose).toMatchObject({ formalRecoveryStatus: "AWAITING_REVISER" });
      expect(restarted.dependencyCounts).toEqual({ loadFrozenInput: 0, assertPinsCurrent: 0, derivePostPlanRoutePlan: 0 });
      await restarted.pipeline.write({ context: recoveredCompose, targetWords: 2_000 });
      expect((await restarted.pipeline.audit({})).passed).toBe(false);
      expect(restarted.providerRequests).toEqual([]);
      const revised = await restarted.pipeline.revise({ chapterText: "ignored restart raw" });
      expect(revised).toMatchObject({ revisedText: first.revisedDraft, formalArtifactCommit: { status: "COMMITTED" } });
      expect(restarted.providerRequests).toEqual(["reviser"]);
      restarted.pipeline.disposeWriterContextRuntime();

      committed = pipelineHarness({ scalar: true, safeIssue: true }, { artifactRoot: root, runtimeBackends: first.runtimeBackends });
      const committedCompose = await committed.pipeline.compose({});
      expect(committedCompose).toMatchObject({ formalRecoveryStatus: "COMMITTED" });
      expect(await committed.pipeline.write({ context: committedCompose, targetWords: 2_000 }))
        .toMatchObject({ chapterText: first.revisedDraft, formalRecoveryStatus: "COMMITTED" });
      expect((await committed.pipeline.audit({})).passed).toBe(false);
      const replayed = await committed.pipeline.revise({});
      expect(replayed).toMatchObject({ revisedText: first.revisedDraft, formalArtifactCommit: { status: "COMMITTED" } });
      expect(committed.providerRequests).toEqual([]);
      expect(committed.dependencyCounts).toEqual({ loadFrozenInput: 0, assertPinsCurrent: 0, derivePostPlanRoutePlan: 0 });
    } finally {
      committed?.dispose();
      if (committed === undefined) rmSync(root, { recursive: true, force: true });
    }
  });
});

const formalProcessWorkerRole = process.env.MUSES_FORMAL_PROCESS_WORKER;
it.runIf(formalProcessWorkerRole !== undefined)("formal cross-process worker", async () => {
  const root = process.env.MUSES_FORMAL_PROCESS_ROOT;
  if (root === undefined) throw new Error("missing MUSES_FORMAL_PROCESS_ROOT");
  if (formalProcessWorkerRole === "owner") {
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    const composed = await h.pipeline.compose({});
    await h.pipeline.write({ context: composed, targetWords: 2_000 });
    writeFileSync(join(root, "formal-owner-ready.json"), JSON.stringify(h.providerRequests), "utf8");
    while (!existsSync(join(root, "formal-owner-release"))) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    h.release();
    return;
  }
  if (formalProcessWorkerRole === "contender") {
    expect(() => pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    )).toThrow(/journal lock wait exceeded bounded limit/);
    writeFileSync(join(root, "formal-contender-result.json"), JSON.stringify({ providerCount: 0 }), "utf8");
    return;
  }
  if (formalProcessWorkerRole === "recovery") {
    const h = pipelineHarness(
      { scalar: false, safeIssue: false },
      { artifactRoot: root, persistentRuntimeBackends: true },
    );
    try {
      const composed = await h.pipeline.compose({});
      expect(composed).toMatchObject({ formalRecoveryStatus: "AWAITING_AUDITOR" });
      await h.pipeline.write({ context: composed, targetWords: 2_000 });
      expect((await h.pipeline.audit({})).passed).toBe(true);
      expect(h.providerRequests).toEqual(["auditor"]);
      writeFileSync(join(root, "formal-recovery-result.json"), JSON.stringify(h.providerRequests), "utf8");
    } finally {
      h.release();
    }
    return;
  }
  throw new Error(`unknown formal process worker role ${formalProcessWorkerRole}`);
}, 60_000);

describe("formal Pipeline cross-process ownership", () => {
  it("blocks a live second process before provider and reclaims the exact intent after owner death", async () => {
    const root = mkdtempSync(join(tmpdir(), "muses-formal-pipeline-cross-process-"));
    const vitestCli = createRequire(import.meta.url).resolve("vitest/vitest.mjs");
    const launch = (role: "owner" | "contender" | "recovery") => {
      const child = spawn(process.execPath, [
        vitestCli,
        "run",
        "src/formal-pipeline.test.ts",
        "-t",
        "formal cross-process worker",
        "--reporter=dot",
      ], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          MUSES_FORMAL_PROCESS_WORKER: role,
          MUSES_FORMAL_PROCESS_ROOT: root,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      let error = "";
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { error += chunk.toString("utf8"); });
      return { child, output: () => output, error: () => error };
    };
    const waitForExit = (launched: ReturnType<typeof launch>) => new Promise<number | null>((resolve, reject) => {
      launched.child.once("error", reject);
      launched.child.once("exit", resolve);
    });
    const owner = launch("owner");
    try {
      for (let attempt = 0; attempt < 1_200 && !existsSync(join(root, "formal-owner-ready.json")); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(JSON.parse(readFileSync(join(root, "formal-owner-ready.json"), "utf8"))).toEqual(["writer"]);
      const contender = launch("contender");
      expect(await waitForExit(contender), `${contender.output()}\n${contender.error()}`).toBe(0);
      expect(JSON.parse(readFileSync(join(root, "formal-contender-result.json"), "utf8")))
        .toEqual({ providerCount: 0 });
      owner.child.kill();
      await waitForExit(owner);
      const recovery = launch("recovery");
      expect(await waitForExit(recovery), `${recovery.output()}\n${recovery.error()}`).toBe(0);
      expect(JSON.parse(readFileSync(join(root, "formal-recovery-result.json"), "utf8"))).toEqual(["auditor"]);
    } finally {
      if (owner.child.exitCode === null) owner.child.kill();
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
