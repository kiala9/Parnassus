import type {
  ChapterSpecArtifactV2,
  RoutePlan,
  RunProtocolFence,
  ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { CodexEntrySchema } from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";
import type { FrozenWriterContextMaterializationInputV0 } from "./materialize-writer-context-v0.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import {
  emptyShadowLegacyCompileInputV0,
  type ShadowHarnessInputV0,
} from "./shadow-harness-v0.js";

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
    validationSupportRegistry: JSON.parse(JSON.stringify(accepted.support)) as unknown as ValidationSupportRegistryEnvelopeV0,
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

/**
 * Built-in shadow harness fixture set for Task 21 v0:
 * - Phase-1 empty required-ref / guardrail-shaped legacy path
 * - Task 17 empty + scalar canary v2 inputs
 *
 * Desensitized real outline snapshots are intentionally absent (future work).
 */
export function shadowHarnessFixtureInputsV0(): readonly {
  readonly id: string;
  readonly input: ShadowHarnessInputV0;
}[] {
  const empty = emptyAccepted();
  const scalar = scalarAccepted();
  const emptyFrozen = frozenFromMinimal(empty);
  const scalarFrozen = frozenFromMinimal(scalar, { codexEntry: scalar.codexEntry });
  return Object.freeze([
    Object.freeze({
      id: "phase1-empty-required-refs",
      input: {
        legacy: {
          compileInput: emptyShadowLegacyCompileInputV0(1),
          writerCodex: { totalBudgetTokens: 6000 },
          requiredEntryIds: [],
          codexEntries: [],
        },
        v2: {
          runId: "run-shadow-phase1-empty",
          chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: emptyFrozen,
          derivePostPlanRoutePlan: derivePostPlan,
        },
      },
    }),
    Object.freeze({
      id: "task17-empty-canary",
      input: {
        legacy: {
          compileInput: emptyShadowLegacyCompileInputV0(1),
          writerCodex: { totalBudgetTokens: 6000 },
          requiredEntryIds: [],
          codexEntries: [],
        },
        v2: {
          runId: "run-shadow-task17-empty",
          chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: emptyFrozen,
          derivePostPlanRoutePlan: derivePostPlan,
        },
      },
    }),
    Object.freeze({
      id: "task17-scalar-canary",
      input: {
        legacy: {
          compileInput: emptyShadowLegacyCompileInputV0(1),
          writerCodex: { totalBudgetTokens: 6000 },
          requiredEntryIds: [scalar.codexEntry.id],
          codexEntries: [scalar.codexEntry],
        },
        v2: {
          runId: "run-shadow-task17-scalar",
          chapterSpecId: scalarFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: scalarFrozen,
          derivePostPlanRoutePlan: derivePostPlan,
        },
      },
    }),
  ]);
}

export const SHADOW_HARNESS_FIXTURE_NOTE_V0 =
  "v0 fixtures: Phase-1 empty required-ref + Task 17 empty/scalar canaries. Desensitized real outline snapshots are NOT included yet.";
