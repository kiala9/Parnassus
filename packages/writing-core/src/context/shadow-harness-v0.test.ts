import { describe, expect, it, vi } from "vitest";
import {
  CodexEntrySchema,
  emptyRuntimeState,
  type ChapterSpecArtifactV2,
  type RunProtocolFence,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";
import {
  assessWriterContextMaterializationDryRunV0,
  type FrozenWriterContextMaterializationInputV0,
} from "./materialize-writer-context-v0.js";
import {
  createShadowPublicationSinksV0,
  deriveShadowPostPlanRoutePlanV0,
  emptyShadowLegacyCompileInputV0,
  runShadowHarnessV0,
  buildShadowCompileTelemetryV0,
} from "./shadow-harness-v0.js";
import { evaluateShadowGateV0 } from "./shadow-gate-v0.js";
import {
  WriterContextLaunchTelemetryLedgerV0,
  buildWriterContextLaunchTelemetryV0,
} from "../pipeline/writer-context-launch-v0.js";
import {
  shadowHarnessFixtureInputsV0,
  shadowHarnessMustFailFixtureInputsV0,
} from "./shadow-harness-fixtures-v0.js";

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

function pairedHarnessInput(kind: "empty" | "scalar") {
  const accepted = kind === "empty" ? emptyAccepted() : scalarAccepted();
  const scalar = kind === "scalar" ? (accepted as ReturnType<typeof scalarAccepted>) : undefined;
  const frozen = frozenFromMinimal(
    accepted,
    scalar !== undefined ? { codexEntry: scalar.codexEntry } : {},
  );
  return {
    bookId: "book-shadow",
    chapter: 1,
    frozenInputHash: hash({ planner: "pinned", kind }),
    candidateHash: hash({ candidate: kind }),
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
      derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
    },
  };
}

describe("shadow harness v0 dry-run guarantees", () => {
  it("observes publication sinks (not a self-reported constant) and keeps them at zero", () => {
    const sinks = createShadowPublicationSinksV0();
    const storeSpy = {
      compareAndSetAbsent: vi.fn(() => {
        sinks.noteArchiveWrite();
      }),
      writeReady: vi.fn(() => {
        sinks.noteReadyManifestWrite();
      }),
      mintAuthority: vi.fn(() => {
        sinks.noteAuthorityMint();
      }),
    };

    const input = {
      ...pairedHarnessInput("empty"),
      publicationSinks: sinks,
    };
    const frozenBefore = canonicalClone(input.v2.kind === "UNAVAILABLE" ? null : input.v2.frozenInput);
    const legacyStateBefore = canonicalClone(input.legacy.compileInput.state);

    const result = runShadowHarnessV0(input);

    // Harness must not touch the store spies; sideEffects come from sinks.counts().
    expect(storeSpy.compareAndSetAbsent).not.toHaveBeenCalled();
    expect(storeSpy.writeReady).not.toHaveBeenCalled();
    expect(storeSpy.mintAuthority).not.toHaveBeenCalled();
    expect(result.sideEffects).toEqual(sinks.counts());
    expect(result.sideEffects).toEqual({
      archiveWrites: 0,
      readyManifestWrites: 0,
      authorityMints: 0,
      runStateMutations: 0,
      acceptedChapterSpecs: 0,
    });
    expect(result.authorityIsolation.archiveWritten).toBe(false);
    expect(result.v2BundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.v2Blocked).toBe(false);
    expect(canonicalClone(input.v2.kind === "UNAVAILABLE" ? null : input.v2.frozenInput)).toEqual(frozenBefore);
    expect(canonicalClone(input.legacy.compileInput.state)).toEqual(legacyStateBefore);
    expect(emptyRuntimeState()).toEqual(legacyStateBefore);
  });

  it("surfaces sink writes as SHADOW_SIDE_EFFECT_VIOLATION_V0", () => {
    const sinks = createShadowPublicationSinksV0();
    sinks.noteArchiveWrite();
    const result = runShadowHarnessV0({
      ...pairedHarnessInput("empty"),
      publicationSinks: sinks,
    });
    expect(result.blockerCodes).toContain("SHADOW_SIDE_EFFECT_VIOLATION_V0");
    expect(result.sideEffects.archiveWrites).toBe(1);
    expect(result.v2Blocked).toBe(true);
    expect(result.v2BundleHash).toBeNull();
  });

  it("production dry-run assessment never returns READY publication fields", () => {
    const input = pairedHarnessInput("empty");
    const frozen = input.v2.kind === "UNAVAILABLE"
      ? frozenFromMinimal(emptyAccepted())
      : input.v2.frozenInput;
    const chapterSpecId = input.v2.kind === "UNAVAILABLE"
      ? frozen.compileInput.chapterSpec.artifactId
      : input.v2.chapterSpecId;
    const dry = assessWriterContextMaterializationDryRunV0({
      runId: input.v2.runId,
      chapterSpecId,
      frozenInput: frozen,
      derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
    });
    expect(dry.status).toBe("READY");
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
      expect(result.routePlanDiff.legacyRouteFingerprint, kind).toMatch(/^sha256:/);
      expect(result.routePlanDiff.v2RouteFingerprint, kind).toMatch(/^sha256:/);
    }
  });

  it("Phase-1 empty required-ref fixture stays fail-closed for unresolved required ids", () => {
    const input = pairedHarnessInput("empty");
    input.legacy.requiredEntryIds = ["missing-codex"];
    const result = runShadowHarnessV0(input);
    expect(result.legacyBlocked).toBe(true);
    expect(result.blockerCodes).toContain("UNRESOLVED_REF");
  });

  it("empty validators on scalar surfaces INCOMPLETE_CONTEXT_CONTRACT (production parity)", () => {
    const input = pairedHarnessInput("scalar");
    if (input.v2.kind === "UNAVAILABLE") throw new Error("expected frozen v2");
    const emptied = {
      ...input,
      v2: {
        ...input.v2,
        frozenInput: { ...input.v2.frozenInput, validators: [] },
      },
    };
    const production = assessWriterContextMaterializationDryRunV0({
      runId: emptied.v2.runId,
      chapterSpecId: emptied.v2.chapterSpecId,
      frozenInput: emptied.v2.frozenInput,
      derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
    });
    expect(production.status).toBe("BLOCKED");
    expect(production.blockerCodes).toContain("INCOMPLETE_CONTEXT_CONTRACT");

    const shadow = runShadowHarnessV0(emptied);
    expect(shadow.v2Blocked).toBe(true);
    expect(shadow.v2BundleHash).toBeNull();
    expect(shadow.blockerCodes).toContain("INCOMPLETE_CONTEXT_CONTRACT");
    expect(shadow.legacyBlocked).toBe(false);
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
      frozenInputHash: hash({ planner: "pinned", kind: "empty" }),
      candidateHash: hash({ candidate: "empty" }),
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

  it("green fixtures pass the gate; must-fail fixtures fail it", () => {
    for (const fixture of shadowHarnessFixtureInputsV0()) {
      const harness = runShadowHarnessV0(fixture.input);
      const ledger = new WriterContextLaunchTelemetryLedgerV0();
      const runId = fixture.input.v2.runId;
      ledger.accept(buildWriterContextLaunchTelemetryV0({
        schemaVersion: "writer-context-launch-telemetry-v0",
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        stage: "LAUNCH",
        mode: "SHADOW",
        launchConfigHash: hash({ mode: "SHADOW", fixture: fixture.id }),
      }));
      ledger.accept(buildWriterContextLaunchTelemetryV0({
        schemaVersion: "writer-context-launch-telemetry-v0",
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        stage: "SHADOW_PLAN",
        mode: "SHADOW",
        frozenInputHash: fixture.input.frozenInputHash,
        candidateHash: fixture.input.candidateHash,
        compileHash: harness.v2BundleHash,
        legacyOutputHash: harness.legacyPromptHash,
        blocker: null,
      }));
      ledger.accept(buildShadowCompileTelemetryV0({
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        harness,
      }));
      expect(evaluateShadowGateV0(ledger.list()), fixture.id).toEqual({ ok: true, failures: [] });
    }

    for (const fixture of shadowHarnessMustFailFixtureInputsV0()) {
      const harness = runShadowHarnessV0(fixture.input);
      const ledger = new WriterContextLaunchTelemetryLedgerV0();
      const runId = fixture.input.v2.runId;
      ledger.accept(buildWriterContextLaunchTelemetryV0({
        schemaVersion: "writer-context-launch-telemetry-v0",
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        stage: "LAUNCH",
        mode: "SHADOW",
        launchConfigHash: hash({ mode: "SHADOW", fixture: fixture.id }),
      }));
      ledger.accept(buildWriterContextLaunchTelemetryV0({
        schemaVersion: "writer-context-launch-telemetry-v0",
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        stage: "SHADOW_PLAN",
        mode: "SHADOW",
        frozenInputHash: fixture.input.frozenInputHash,
        candidateHash: fixture.input.candidateHash,
        compileHash: harness.v2BundleHash,
        legacyOutputHash: harness.legacyPromptHash,
        blocker: null,
      }));
      ledger.accept(buildShadowCompileTelemetryV0({
        runId,
        bookId: fixture.input.bookId,
        chapter: fixture.input.chapter,
        harness,
      }));
      const gate = evaluateShadowGateV0(ledger.list());
      expect(gate.ok, `${fixture.id}: ${gate.failures.join(" | ")}`).toBe(false);
    }
  });
});

function canonicalClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
