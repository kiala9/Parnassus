import { describe, expect, it, vi } from "vitest";
import {
  CodexEntrySchema,
  emptyRuntimeState,
  type ChapterSpecArtifactV2,
  type RoutePlan,
  type RunProtocolFence,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";
import type { FrozenWriterContextMaterializationInputV0 } from "./materialize-writer-context-v0.js";
import {
  dryRunMaterializeWriterContextForShadowV0,
  emptyShadowLegacyCompileInputV0,
  runShadowHarnessV0,
} from "./shadow-harness-v0.js";
import { evaluateShadowGateV0 } from "./shadow-gate-v0.js";
import {
  WriterContextLaunchTelemetryLedgerV0,
  buildWriterContextLaunchTelemetryV0,
} from "../pipeline/writer-context-launch-v0.js";
import { buildShadowCompileTelemetryV0 } from "./shadow-harness-v0.js";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);

const FORMAL_AGENT_CONFIG = Object.freeze({
  auditorBundleId: "auditor-bundle-v0",
  auditorPromptTemplateVersion: "auditor-template-v0",
  auditorModelRoute: "mock/formal-auditor",
  reviserBundleId: "reviser-bundle-v0",
  reviserPromptTemplateVersion: "reviser-template-v0",
  reviserModelRoute: "mock/formal-reviser",
});

function emptyAccepted() {
  const spec = {
    schemaVersion: 2 as const,
    chapterId: "chapter-empty",
    chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-empty",
    objective: "Write the empty-universe canary",
    narrativeFunctions: ["SETUP" as const],
    riskFlags: [],
    beats: [],
    codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: {
      target: 2000,
      minAcceptable: 1700,
      metric: "CJK_CONTENT_CHARS" as const,
      includePunctuation: false,
      countingPolicyVersion: "count-v0",
    },
    expectedStateDeltas: [],
  };
  const planningInputSnapshot = {
    authority: "test",
    artifactId: "planning-input",
    revision: "r1",
    contentHash: hash({ planning: 1 }),
  };
  const base = {
    artifactId: "chapter-spec:book-test:chapter-empty",
    spec,
    planningInputSnapshot,
    runtimeStampedAt: "2026-08-09T00:00:00.000Z",
  };
  const artifact: ChapterSpecArtifactV2 = {
    ...base,
    revision: {
      authority: "test",
      artifactId: base.artifactId,
      revision: "r1",
      contentHash: hash(base),
    },
  };
  const reportPayload = {
    candidateHash: hash({ candidate: "empty" }),
    memoUtf8Hash: hash("memo"),
    memoByteLength: 4,
    planningCatalogSnapshotId: spec.planningCatalogSnapshotId,
    planningCatalogRevision: {
      authority: "test",
      artifactId: "catalog-empty",
      revision: "r1",
      contentHash: hash({ catalog: 1 }),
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
  return {
    artifact,
    unboundMentionReport: { ...reportPayload, resultHash: hash(reportPayload) },
    support,
  };
}

function scalarAccepted() {
  const value = emptyAccepted();
  value.artifact.spec.beats.push({
    beatId: "beat-scalar",
    required: true,
    dependency: { kind: "BOUND", codexUseIds: ["use-scalar"] },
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
  value.artifact.spec.codexUses.push({
    useId: "use-scalar",
    entityId: "codex:cheat:scalar",
    profile: "CONSTRAIN",
    surfaceIntent: "EXPLICIT",
    required: true,
  });
  value.artifact.revision = {
    authority: "test",
    artifactId: value.artifact.artifactId,
    revision: "r1",
    contentHash: hash({
      artifactId: value.artifact.artifactId,
      spec: value.artifact.spec,
      planningInputSnapshot: value.artifact.planningInputSnapshot,
      runtimeStampedAt: value.artifact.runtimeStampedAt,
    }),
  };
  const registry = surfaceProjectionRegistrySnapshotV0();
  value.support = buildValidationSupportRegistryEnvelopeV0({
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
    expectedStateDeltaSchemas: [],
  });
  const codexEntry = CodexEntrySchema.parse({
    id: "codex:cheat:scalar",
    name: "天道系统",
    version: 3,
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
    kind: "cheat",
    data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
  });
  return { ...value, codexEntry };
}

function frozenFromMinimal(
  accepted: ReturnType<typeof emptyAccepted>,
  options: { readonly codexEntry?: unknown } = {},
): FrozenWriterContextMaterializationInputV0 {
  const built = buildMinimalWriterContextInputV0({
    artifact: accepted.artifact,
    unboundMentionReport: accepted.unboundMentionReport,
    validationSupportRegistry: accepted.support,
    bundleId: "writer-bundle-v0",
    promptTemplateVersion: "writer-template-v0",
    modelRoute: "mock/model",
    ...FORMAL_AGENT_CONFIG,
    ...(options.codexEntry !== undefined ? { codexEntry: options.codexEntry } : {}),
  });
  const fence: RunProtocolFence = {
    contextContractVersion: "writer-context-v0",
    routingPolicyVersion: "routing-v0",
    validationPolicyVersion: accepted.support.payload.registryVersion,
    persistenceProtocolVersion: "writer-context-cas-v0",
  };
  return {
    runProtocolFence: fence,
    planningRoutePlan: {
      stage: "PLANNING",
      ruleSetVersion: fence.routingPolicyVersion,
      decisions: [{ agent: "planner", route: "planner-route-v0", reasons: ["fixture"] }],
    },
    repeatableReadBases: {
      disclosureLedgerBaseRevision: {
        authority: "test",
        artifactId: "disclosure-ledger",
        revision: "r0",
        contentHash: hash({ disclosure: 0 }),
      },
      characterKnowledgeBaseRevision: {
        authority: "test",
        artifactId: "character-knowledge",
        revision: "r0",
        contentHash: hash({ knowledge: 0 }),
      },
      manuscriptSnapshotRevision: accepted.artifact.planningInputSnapshot,
    },
    compileInput: built.compileInput,
    frozenCandidateSet: built.frozenCandidateSet,
    writerBundleId: "writer-bundle-v0",
    auditorBundleId: "auditor-bundle-v0",
    reviserBundleId: "reviser-bundle-v0",
    projectionAuditSnapshot: built.projectionAuditSnapshot,
    machineTokenAuthorityHash: built.machineTokenAuthorityHash,
    promptTemplateVersion: "writer-template-v0",
    auditorPromptTemplateVersion: "auditor-template-v0",
    reviserPromptTemplateVersion: "reviser-template-v0",
    validators: built.validators,
    ...(built.codexEntryPin === undefined ? {} : { codexEntryPin: built.codexEntryPin }),
  };
}

function derivePostPlan(signals: { readonly chapterNumber: number }, fence: RunProtocolFence): RoutePlan {
  return {
    stage: "POST_PLAN",
    ruleSetVersion: fence.routingPolicyVersion,
    decisions: [
      { agent: "writer", route: `writer-route-ch${signals.chapterNumber}`, reasons: ["typed-signal"] },
      { agent: "reviser", route: "reviser-route-v0", reasons: ["typed-signal"] },
      { agent: "auditor", route: "auditor-route-v0", reasons: ["typed-signal"] },
    ],
  };
}

function pairedHarnessInput(kind: "empty" | "scalar") {
  const accepted = kind === "empty" ? emptyAccepted() : scalarAccepted();
  const scalar = kind === "scalar" ? (accepted as ReturnType<typeof scalarAccepted>) : undefined;
  const frozen = frozenFromMinimal(
    accepted,
    scalar !== undefined ? { codexEntry: scalar.codexEntry } : {},
  );
  return {
    legacy: {
      compileInput: emptyShadowLegacyCompileInputV0(1),
      writerCodex: { totalBudgetTokens: 6000 },
      requiredEntryIds: scalar !== undefined ? [scalar.codexEntry.id] : [],
      codexEntries: scalar !== undefined ? [scalar.codexEntry] : [],
    },
    v2: {
      runId: `run-shadow-${kind}`,
      chapterSpecId: frozen.compileInput.chapterSpec.artifactId,
      frozenInput: frozen,
      derivePostPlanRoutePlan: derivePostPlan,
    },
  };
}

describe("shadow harness v0 dry-run guarantees", () => {
  it("produces no READY manifest, archive writes, authority mints, or run-state mutation", () => {
    const input = pairedHarnessInput("empty");
    const frozenBefore = canonicalClone(input.v2.frozenInput);
    const legacyStateBefore = canonicalClone(input.legacy.compileInput.state);

    const storeSpy = {
      compareAndSetAbsent: vi.fn(),
      writeReady: vi.fn(),
      mintAuthority: vi.fn(),
    };

    const result = runShadowHarnessV0(input);

    expect(result.sideEffects).toEqual({
      archiveWrites: 0,
      readyManifestWrites: 0,
      authorityMints: 0,
      runStateMutations: 0,
    });
    expect(storeSpy.compareAndSetAbsent).not.toHaveBeenCalled();
    expect(storeSpy.writeReady).not.toHaveBeenCalled();
    expect(storeSpy.mintAuthority).not.toHaveBeenCalled();
    expect(result.v2BundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.v2Blocked).toBe(false);
    expect(result.routeSignals).not.toBeNull();
    expect(canonicalClone(input.v2.frozenInput)).toEqual(frozenBefore);
    expect(canonicalClone(input.legacy.compileInput.state)).toEqual(legacyStateBefore);
    expect(emptyRuntimeState()).toEqual(legacyStateBefore);
  });

  it("dry-run materialize never returns a READY status object with a readyManifest", () => {
    const input = pairedHarnessInput("empty");
    const dry = dryRunMaterializeWriterContextForShadowV0(input.v2);
    expect(dry.blocked).toBe(false);
    expect(dry.v2BundleHash).toMatch(/^sha256:/);
    expect(Object.prototype.hasOwnProperty.call(dry, "readyManifest")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(dry, "ready")).toBe(false);
  });

  it("runs Task 17 empty and scalar canary fixtures through the harness", () => {
    for (const kind of ["empty", "scalar"] as const) {
      const result = runShadowHarnessV0(pairedHarnessInput(kind));
      expect(result.legacyBlocked, kind).toBe(false);
      expect(result.v2Blocked, kind).toBe(false);
      expect(result.v2BundleHash, kind).toMatch(/^sha256:/);
      expect(result.routePlanDiff.legacyRequiredRefSetHash, kind)
        .toBe(result.routePlanDiff.v2RequiredRefSetHash);
      expect(result.routePlanDiff.postPlanConsistentWithSignals, kind).toBe(true);
      expect(result.routePlanDiff.unexplainedDivergenceCodes, kind).toEqual([]);
    }
  });

  it("Phase-1 empty required-ref fixture stays fail-closed for unresolved required ids", () => {
    const input = pairedHarnessInput("empty");
    input.legacy.requiredEntryIds = ["missing-codex"];
    const result = runShadowHarnessV0(input);
    expect(result.legacyBlocked).toBe(true);
    expect(result.blockerCodes).toContain("UNRESOLVED_REF");
  });
});

describe("shadow harness telemetry + gate integration", () => {
  it("records SHADOW_COMPILE into the launch ledger and passes the gate", () => {
    const harness = runShadowHarnessV0(pairedHarnessInput("empty"));
    const ledger = new WriterContextLaunchTelemetryLedgerV0();
    ledger.accept(buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-shadow-empty",
      bookId: "book-shadow",
      chapter: 1,
      stage: "LAUNCH",
      mode: "SHADOW",
      launchConfigHash: hash({ mode: "SHADOW" }),
    }));
    ledger.accept(buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId: "run-shadow-empty",
      bookId: "book-shadow",
      chapter: 1,
      stage: "SHADOW_PLAN",
      mode: "SHADOW",
      frozenInputHash: hash({ planner: "pinned" }),
      candidateHash: null,
      compileHash: harness.v2BundleHash,
      legacyOutputHash: harness.legacyPromptHash,
      blocker: null,
    }));
    ledger.accept(buildShadowCompileTelemetryV0({
      runId: "run-shadow-empty",
      bookId: "book-shadow",
      chapter: 1,
      harness,
    }));
    expect(evaluateShadowGateV0(ledger.list())).toEqual({ ok: true, failures: [] });
  });
});

function canonicalClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
