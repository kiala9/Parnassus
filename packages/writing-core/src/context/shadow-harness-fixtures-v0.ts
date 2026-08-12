import type {
  ChapterSpecArtifactV2,
  RunProtocolFence,
  ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { CodexEntrySchema } from "@muses/writing-contracts";
import { canonicalJsonStringify, sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";
import type { FrozenWriterContextMaterializationInputV0 } from "./materialize-writer-context-v0.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import {
  InMemoryContentCasBackendV0,
  InMemoryExecutionManifestStoreV0,
} from "./content-cas-v0.js";
import { InMemoryArtifactCommitStoreV0 } from "./artifact-commit-v0.js";
import {
  createShadowIsolationProbeV0,
  deriveShadowPostPlanRoutePlanV0,
  emptyShadowLegacyComposerInputV0,
  instrumentShadowWriteBoundaryV0,
  runShadowHarnessV0,
  type ShadowHarnessInputV0,
  type ShadowIsolationProbeV0,
} from "./shadow-harness-v0.js";
import type { RoutePlan } from "@muses/writing-contracts";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);
const BOOK_ID = "shadow-harness-gate-v0";
const CHAPTER = 1;
const FROZEN_INPUT_HASH = hash({ frozen: "shadow-fixture-v0" });
const CANDIDATE_HASH = hash({ candidate: "shadow-fixture-v0" });

const FORMAL_AGENT_CONFIG = Object.freeze({
  auditorBundleId: "auditor-bundle-v0",
  auditorPromptTemplateVersion: "auditor-template-v0",
  auditorModelRoute: "mock/formal-auditor",
  reviserBundleId: "reviser-bundle-v0",
  reviserPromptTemplateVersion: "reviser-template-v0",
  reviserModelRoute: "mock/formal-reviser",
});

function withIdentity(
  input: Omit<ShadowHarnessInputV0, "bookId" | "chapter" | "frozenInputHash" | "candidateHash">,
  overrides: Partial<Pick<ShadowHarnessInputV0, "bookId" | "chapter" | "frozenInputHash" | "candidateHash">> = {},
): ShadowHarnessInputV0 {
  return instrumentShadowFixtureInputV0({
    bookId: BOOK_ID,
    chapter: CHAPTER,
    frozenInputHash: FROZEN_INPUT_HASH,
    candidateHash: CANDIDATE_HASH,
    ...input,
    ...overrides,
  }).input;
}

export interface ShadowFixtureDualRunSetupV0 {
  readonly input: ShadowHarnessInputV0;
  readonly probe: ShadowIsolationProbeV0;
  /** The instrumented objects, so a test can write through them on purpose. */
  readonly boundaries: {
    readonly executionManifestStore: InMemoryExecutionManifestStoreV0;
    readonly artifactCommitStore: InMemoryArtifactCommitStoreV0;
    readonly formalAuthorityBackend: InMemoryContentCasBackendV0;
  };
}

/**
 * Instrument the boundaries a fixture dual-run can honestly observe. These are
 * in-memory stand-ins for the production stores — the evidence ids say so, so a
 * reader can tell fixture instrumentation apart from live-pipeline
 * instrumentation — but they are real objects whose writes are counted, not
 * assumed-zero constants. `shadow-harness-v0.test.ts` writes through each one
 * and asserts the matching observation flips to WRITE_OBSERVED.
 */
export function instrumentShadowFixtureInputV0(
  input: ShadowHarnessInputV0,
): ShadowFixtureDualRunSetupV0 {
  const probe = createShadowIsolationProbeV0();
  probe.watch("RUN_STATE", "fixture-legacy-composer-input", () =>
    input.legacy.kind === "UNAVAILABLE"
      ? canonicalJsonStringify(null)
      : canonicalJsonStringify({
        state: input.legacy.state,
        plan: input.legacy.plan,
        codex: input.legacy.codex,
      } as unknown as JsonValue));
  probe.watch("CHAPTER_SPEC_ACCEPTANCE", "fixture-pinned-chapter-spec", () =>
    input.v2.kind === "UNAVAILABLE"
      ? canonicalJsonStringify(null)
      : canonicalJsonStringify(input.v2.frozenInput.compileInput.chapterSpec as unknown as JsonValue));
  return {
    probe,
    input: { ...input, isolationProbe: probe },
    boundaries: {
      executionManifestStore: instrumentShadowWriteBoundaryV0(
        probe,
        "READY_MANIFEST",
        "fixture-in-memory-execution-manifest-store",
        new InMemoryExecutionManifestStoreV0(),
        ["compareAndSet"],
      ),
      artifactCommitStore: instrumentShadowWriteBoundaryV0(
        probe,
        "ARCHIVE",
        "fixture-in-memory-artifact-commit-store",
        new InMemoryArtifactCommitStoreV0(),
        [
          "compareAndSetPending",
          "atomicCommit",
          "compareAndSetPublicationGrant",
          "compareAndSetAuthorityBlob",
          "compareAndSetFormalJournalHead",
        ],
      ),
      formalAuthorityBackend: instrumentShadowWriteBoundaryV0(
        probe,
        "AUTHORITY_MINT",
        "fixture-in-memory-formal-authority-cas",
        new InMemoryContentCasBackendV0(),
        ["compareAndSetAbsent"],
      ),
    },
  };
}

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

/**
 * Built-in shadow harness fixture set for Task 21 v0 (green dual-runs only).
 * Gate runner validates these for pass; must-fail fixtures are separate.
 *
 * NOTE: This runner validates fixture dual-run evidence + gate fail-closed
 * behavior. It does not claim to replay a live Electron SHADOW session.
 * Live SHADOW emits real SHADOW_COMPILE via Pipeline.plan(); see report.
 */
export function shadowHarnessFixtureInputsV0(): readonly {
  readonly id: string;
  readonly expectGateOk: true;
  readonly input: ShadowHarnessInputV0;
}[] {
  const empty = emptyAccepted();
  const scalar = scalarAccepted();
  const emptyFrozen = frozenFromMinimal(empty);
  const scalarFrozen = frozenFromMinimal(scalar, { codexEntry: scalar.codexEntry });
  return Object.freeze([
    Object.freeze({
      id: "phase1-both-blocked-with-codes",
      expectGateOk: true as const,
      input: withIdentity({
        // Distinct from empty/scalar greens: both sides blocked with sourced codes.
        legacy: {
          ...emptyShadowLegacyComposerInputV0(1),
          outlineCodexEntryIds: ["missing-codex-required"],
        },
        v2: {
          runId: "run-shadow-phase1-both-blocked",
          chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: { ...emptyFrozen, validators: [] },
          derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
        },
      }),
    }),
    Object.freeze({
      id: "task17-empty-canary",
      expectGateOk: true as const,
      input: withIdentity({
        legacy: emptyShadowLegacyComposerInputV0(1),
        v2: {
          runId: "run-shadow-task17-empty",
          chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: emptyFrozen,
          derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
        },
      }),
    }),
    Object.freeze({
      id: "task17-scalar-canary",
      expectGateOk: true as const,
      input: withIdentity({
        legacy: {
          ...emptyShadowLegacyComposerInputV0(1),
          codex: [scalar.codexEntry],
          outlineCodexEntryIds: [scalar.codexEntry.id],
        },
        v2: {
          runId: "run-shadow-task17-scalar",
          chapterSpecId: scalarFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: scalarFrozen,
          derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
        },
      }),
    }),
  ]);
}

/**
 * The v2 post-plan route this input actually derives, so a route must-fail
 * fixture can perturb the real decision set instead of a guessed one.
 */
function v2PostPlanRoutePlanFor(input: ShadowHarnessInputV0): RoutePlan {
  if (input.v2.kind === "UNAVAILABLE") {
    throw new Error("v2PostPlanRoutePlanFor: requires a frozen v2 input");
  }
  const signals = runShadowHarnessV0(input).routeSignals;
  if (signals === null) throw new Error("v2PostPlanRoutePlanFor: v2 produced no route signals");
  return deriveShadowPostPlanRoutePlanV0(signals, input.v2.frozenInput.runProtocolFence);
}

/** Fixtures that MUST make the harness and/or gate fail (prove fail-closed). */
export function shadowHarnessMustFailFixtureInputsV0(): readonly {
  readonly id: string;
  readonly expectGateOk: false;
  readonly input: ShadowHarnessInputV0;
}[] {
  const empty = emptyAccepted();
  const scalar = scalarAccepted();
  const emptyFrozen = frozenFromMinimal(empty);
  const scalarFrozen = frozenFromMinimal(scalar, { codexEntry: scalar.codexEntry });

  const routeBase = withIdentity({
    legacy: emptyShadowLegacyComposerInputV0(1),
    v2: {
      runId: "run-shadow-fail-route-compare",
      chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
      frozenInput: emptyFrozen,
      derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
    },
  });
  const v2Route = v2PostPlanRoutePlanFor(routeBase);
  const withLegacyRoute = (
    id: string,
    runId: string,
    decisions: RoutePlan["decisions"],
  ) => Object.freeze({
    id,
    expectGateOk: false as const,
    input: {
      ...routeBase,
      v2: routeBase.v2.kind === "UNAVAILABLE" ? routeBase.v2 : { ...routeBase.v2, runId },
      legacyRoutePlan: { ...v2Route, decisions },
    } satisfies ShadowHarnessInputV0,
  });

  const emptyValidatorsFrozen: FrozenWriterContextMaterializationInputV0 = {
    ...scalarFrozen,
    validators: [],
  };

  return Object.freeze([
    Object.freeze({
      id: "fail-empty-validators-incomplete-contract",
      expectGateOk: false as const,
      input: withIdentity({
        legacy: {
          ...emptyShadowLegacyComposerInputV0(1),
          codex: [scalar.codexEntry],
          outlineCodexEntryIds: [scalar.codexEntry.id],
        },
        v2: {
          runId: "run-shadow-fail-empty-validators",
          chapterSpecId: emptyValidatorsFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: emptyValidatorsFrozen,
          derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
        },
      }),
    }),
    Object.freeze({
      id: "fail-postplan-ignores-typed-signals",
      expectGateOk: false as const,
      input: withIdentity({
        legacy: emptyShadowLegacyComposerInputV0(1),
        v2: {
          runId: "run-shadow-fail-route-ignore",
          chapterSpecId: emptyFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: emptyFrozen,
          // Deliberately ignore typed signals — must surface POST_PLAN_IGNORES_TYPED_SIGNALS.
          derivePostPlanRoutePlan: (_signals, fence) => ({
            stage: "POST_PLAN",
            ruleSetVersion: fence.routingPolicyVersion,
            decisions: [
              { agent: "writer", route: "writer-route-IGNORES-SIGNALS", reasons: ["ignore"] },
              { agent: "reviser", route: "reviser-route-IGNORES-SIGNALS", reasons: ["ignore"] },
              { agent: "auditor", route: "auditor-route-IGNORES-SIGNALS", reasons: ["ignore"] },
            ],
          }),
        },
      }),
    }),
    Object.freeze({
      id: "fail-legacy-vs-v2-required-ref-divergence",
      expectGateOk: false as const,
      input: withIdentity({
        // Legacy admits with NO required refs; v2 scalar admits with codex requirement.
        legacy: emptyShadowLegacyComposerInputV0(1),
        v2: {
          runId: "run-shadow-fail-ref-divergence",
          chapterSpecId: scalarFrozen.compileInput.chapterSpec.artifactId,
          frozenInput: scalarFrozen,
          derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
        },
      }),
    }),
    // A route comparison that skips an agent, invents one, or tolerates a
    // different route is a comparison of nothing. One fixture per shape.
    withLegacyRoute(
      "fail-route-agent-missing-in-legacy",
      "run-shadow-fail-route-missing-agent",
      v2Route.decisions.filter((decision) => decision.agent !== "auditor"),
    ),
    withLegacyRoute(
      "fail-route-agent-missing-in-v2",
      "run-shadow-fail-route-extra-agent",
      [
        ...v2Route.decisions,
        { agent: "composer", route: "composer-route-legacy-only", reasons: ["legacy-only"] },
      ],
    ),
    withLegacyRoute(
      "fail-route-decision-diverges",
      "run-shadow-fail-route-divergence",
      v2Route.decisions.map((decision) => decision.agent === "writer"
        ? { ...decision, route: "writer-route-legacy-only" }
        : decision),
    ),
  ]);
}

export const SHADOW_HARNESS_FIXTURE_NOTE_V0 =
  "v0 fixtures: 3 green dual-runs (Phase-1 empty + Task 17 empty/scalar) plus must-fail fixtures (empty validators / typed-signal ignore / required-ref divergence / route agent missing in legacy / route agent missing in v2 / route decision divergence). Runner validates fixture evidence only — not a live Electron SHADOW session replay.";

export {
  emptyAccepted as shadowHarnessEmptyAcceptedFixtureV0,
  scalarAccepted as shadowHarnessScalarAcceptedFixtureV0,
  frozenFromMinimal as shadowHarnessFrozenFromMinimalV0,
};
