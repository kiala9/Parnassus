import { describe, expect, it } from "vitest";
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
  createShadowIsolationProbeV0,
  deriveShadowPostPlanRoutePlanV0,
  emptyShadowLegacyComposerInputV0,
  instrumentShadowWriteBoundaryV0,
  runShadowHarnessV0,
  buildShadowCompileTelemetryV0,
  buildShadowPlanTelemetryV0,
  type ShadowHarnessInputV0,
  type ShadowHarnessResultV0,
} from "./shadow-harness-v0.js";
import { evaluateShadowGateV0 } from "./shadow-gate-v0.js";
import {
  WriterContextLaunchTelemetryLedgerV0,
  buildWriterContextLaunchTelemetryV0,
} from "../pipeline/writer-context-launch-v0.js";
import {
  instrumentShadowFixtureInputV0,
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

function pairedHarnessInput(kind: "empty" | "scalar"): ShadowHarnessInputV0 {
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
      ...emptyShadowLegacyComposerInputV0(1),
      ...(scalar === undefined
        ? {}
        : { codex: [scalar.codexEntry], outlineCodexEntryIds: [scalar.codexEntry.id] }),
    },
    v2: {
      runId: `run-shadow-${kind}`,
      chapterSpecId: frozen.compileInput.chapterSpec.artifactId,
      frozenInput: frozen,
      derivePostPlanRoutePlan: deriveShadowPostPlanRoutePlanV0,
    },
  };
}

/** Fully instrumented paired input — the shape every green assertion needs. */
function instrumentedPairedInput(kind: "empty" | "scalar") {
  return instrumentShadowFixtureInputV0(pairedHarnessInput(kind));
}

function ledgerFor(input: ShadowHarnessInputV0, harness: ShadowHarnessResultV0, fixtureId: string) {
  const ledger = new WriterContextLaunchTelemetryLedgerV0();
  const runId = input.v2.runId;
  const launch = buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId,
    bookId: input.bookId,
    chapter: input.chapter,
    stage: "LAUNCH",
    mode: "SHADOW",
    launchConfigHash: hash({ mode: "SHADOW", fixture: fixtureId }),
  });
  ledger.accept(launch);
  const plan = buildShadowPlanTelemetryV0({
    runId,
    bookId: input.bookId,
    chapter: input.chapter,
    parentLaunchRecordHash: launch.recordHash,
    frozenInputHash: input.frozenInputHash,
    candidateHash: input.candidateHash,
    legacyOutputHash: harness.legacyPromptHash ?? input.frozenInputHash,
    harness,
  });
  ledger.accept(plan);
  ledger.accept(buildShadowCompileTelemetryV0({
    runId,
    bookId: input.bookId,
    chapter: input.chapter,
    parentLaunchRecordHash: launch.recordHash,
    parentPlanRecordHash: plan.recordHash,
    harness,
  }));
  return ledger;
}

describe("shadow harness v0 isolation is measured, not declared", () => {
  it("reports every boundary as NO_WRITE_OBSERVED only because each was instrumented", () => {
    const { input, probe } = instrumentedPairedInput("empty");
    if (input.legacy.kind === "UNAVAILABLE") throw new Error("expected a legacy compile input");
    const legacyStateBefore = canonicalClone(input.legacy.state);

    const result = runShadowHarnessV0(input);

    expect(result.isolationWriteCounts).toEqual({
      CHAPTER_SPEC_ACCEPTANCE: 0,
      READY_MANIFEST: 0,
      ARCHIVE: 0,
      AUTHORITY_MINT: 0,
      RUN_STATE: 0,
    });
    // The claim is sourced: each field names the evidence that produced it.
    expect(result.authorityIsolation.observedBoundaries).toEqual([
      "ARCHIVE:fixture-in-memory-artifact-commit-store",
      "AUTHORITY_MINT:fixture-in-memory-formal-authority-cas",
      "CHAPTER_SPEC_ACCEPTANCE:fixture-pinned-chapter-spec",
      "READY_MANIFEST:fixture-in-memory-execution-manifest-store",
      "RUN_STATE:fixture-legacy-composer-input",
    ]);
    expect(probe.observe().archiveWrite).toBe("NO_WRITE_OBSERVED");
    expect(result.authorityIsolation.archiveWrite).toBe("NO_WRITE_OBSERVED");
    expect(result.v2BundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.v2Blocked).toBe(false);
    expect(canonicalClone(input.legacy.state)).toEqual(legacyStateBefore);
    expect(emptyRuntimeState()).toEqual(legacyStateBefore);
  });

  it("an uninstrumented boundary reports UNOBSERVED and fails the gate", () => {
    const probe = createShadowIsolationProbeV0();
    instrumentShadowWriteBoundaryV0(
      probe,
      "ARCHIVE",
      "partial-instrumentation",
      { commit: () => undefined },
      ["commit"],
    );
    const input = { ...pairedHarnessInput("empty"), isolationProbe: probe };

    const result = runShadowHarnessV0(input);

    expect(result.authorityIsolation.archiveWrite).toBe("NO_WRITE_OBSERVED");
    expect(result.authorityIsolation.authorityMint).toBe("UNOBSERVED");
    expect(result.authorityIsolation.runStateMutation).toBe("UNOBSERVED");
    const gate = evaluateShadowGateV0(ledgerFor(input, result, "partial-instrumentation").list());
    expect(gate.ok).toBe(false);
    expect(gate.failures.join(" | ")).toContain("authorityMint was never instrumented (unmeasured)");
  });

  it.each([
    ["ARCHIVE", "archiveWrite", (setup: ReturnType<typeof instrumentedPairedInput>) => {
      setup.boundaries.artifactCommitStore.compareAndSetAuthorityBlob(
        hash({ forbidden: "authority-blob" }),
        { forbidden: true } as unknown as JsonValue,
      );
    }],
    ["READY_MANIFEST", "readyManifestWrite", (setup: ReturnType<typeof instrumentedPairedInput>) => {
      try {
        setup.boundaries.executionManifestStore.compareAndSet({
          executionContextId: hash({ forbidden: "execution-context" }),
        } as never);
      } catch {
        // The call is the write attempt; the probe counts it before delegating.
      }
    }],
    ["AUTHORITY_MINT", "authorityMint", (setup: ReturnType<typeof instrumentedPairedInput>) => {
      setup.boundaries.formalAuthorityBackend.compareAndSetAbsent(
        hash({ forbidden: "authority" }),
        { minted: true },
      );
    }],
  ] as const)(
    "a write through the instrumented %s boundary flips %s and fails the gate",
    (boundary, field, write) => {
      const setup = instrumentedPairedInput("empty");
      write(setup);

      const result = runShadowHarnessV0(setup.input);

      expect(result.isolationWriteCounts[boundary]).toBeGreaterThan(0);
      expect(result.authorityIsolation[field]).toBe("WRITE_OBSERVED");
      expect(result.blockerCodes).toContain("SHADOW_SIDE_EFFECT_VIOLATION_V0");
      expect(result.v2Blocked).toBe(true);
      expect(result.v2BundleHash).toBeNull();

      const gate = evaluateShadowGateV0(ledgerFor(setup.input, result, `write-${boundary}`).list());
      expect(gate.ok).toBe(false);
      expect(gate.failures.join(" | ")).toContain(`authorityIsolation.${field} observed a forbidden write`);
    },
  );

  it("a mutation of watched state flips the observation without any noteWrite call", () => {
    const setup = instrumentShadowFixtureInputV0(pairedHarnessInput("empty"));
    const legacy = setup.input.legacy;
    if (legacy.kind === "UNAVAILABLE") throw new Error("expected a legacy compile input");
    // Simulates the run-state mutation SHADOW is forbidden to perform.
    (legacy.state as { chapter?: number }).chapter = 99;

    const result = runShadowHarnessV0(setup.input);

    expect(result.authorityIsolation.runStateMutation).toBe("WRITE_OBSERVED");
    const gate = evaluateShadowGateV0(ledgerFor(setup.input, result, "run-state-mutation").list());
    expect(gate.ok).toBe(false);
  });

  it("keeps the SHADOW-never-gains-authority assertion the deleted marker test used to make", () => {
    // Replaces the old SHADOW_AUTHORITY_DISABLED_V0 emit-site assertion: the
    // claim is now carried by measured isolation evidence, so assert on that.
    const { input } = instrumentedPairedInput("scalar");
    const result = runShadowHarnessV0(input);
    for (const field of [
      "chapterSpecAcceptance",
      "readyManifestWrite",
      "archiveWrite",
      "authorityMint",
      "runStateMutation",
    ] as const) {
      expect(result.authorityIsolation[field], field).toBe("NO_WRITE_OBSERVED");
    }
    expect(result.blockerCodes).not.toContain("SHADOW_SIDE_EFFECT_VIOLATION_V0");
    expect(evaluateShadowGateV0(ledgerFor(input, result, "authority-disabled").list()).ok).toBe(true);
  });

  it("counts a write through a wrapped boundary exactly once per call", () => {
    const probe = createShadowIsolationProbeV0();
    const target = { write: (value: number) => value * 2, read: () => 7 };
    const wrapped = instrumentShadowWriteBoundaryV0(probe, "ARCHIVE", "unit-target", target, ["write"]);
    expect(wrapped.read()).toBe(7);
    expect(probe.writeCounts().ARCHIVE).toBe(0);
    expect(wrapped.write(21)).toBe(42);
    expect(probe.writeCounts().ARCHIVE).toBe(1);
  });
});

describe("shadow harness v0 dry-run guarantees", () => {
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
      const result = runShadowHarnessV0(instrumentedPairedInput(kind).input);
      expect(result.legacyBlocked, kind).toBe(false);
      expect(result.v2Blocked, kind).toBe(false);
      expect(result.v2BundleHash, kind).toMatch(/^sha256:/);
      expect(result.routePlanDiff.legacyRequiredRefSetHash, kind)
        .toBe(result.routePlanDiff.v2RequiredRefSetHash);
      expect(result.routePlanDiff.postPlanConsistentWithSignals, kind).toBe(true);
      expect(result.routePlanDiff.unexplainedDivergenceCodes, kind).toEqual([]);
      expect(result.routePlanDiff.v2RouteFingerprint, kind).toMatch(/^sha256:/);
      // No router owns these fixtures, so there is no legacy routing decision
      // to compare. The diff says so instead of inventing a fingerprint.
      expect(result.routePlanDiff.legacyRouteFingerprint, kind).toBeNull();
      expect(result.routePlanDiff.routeFingerprintCompared, kind).toBe(false);
    }
  });

  it("compares real legacy and v2 route decisions when the caller owns a router", () => {
    const { input } = instrumentedPairedInput("empty");
    const baseline = runShadowHarnessV0(input);
    const v2Signals = baseline.routeSignals;
    if (v2Signals === null || input.v2.kind === "UNAVAILABLE") throw new Error("expected v2 route signals");
    const agreeing = deriveShadowPostPlanRoutePlanV0(v2Signals, input.v2.frozenInput.runProtocolFence);

    const agreed = runShadowHarnessV0({ ...input, legacyRoutePlan: agreeing });
    expect(agreed.routePlanDiff.routeFingerprintCompared).toBe(true);
    expect(agreed.routePlanDiff.legacyRouteFingerprint)
      .toBe(agreed.routePlanDiff.v2RouteFingerprint);
    expect(agreed.routePlanDiff.unexplainedDivergenceCodes).toEqual([]);

    const diverged = runShadowHarnessV0({
      ...input,
      legacyRoutePlan: {
        ...agreeing,
        decisions: agreeing.decisions.map((decision) => decision.agent === "writer"
          ? { ...decision, route: "writer-route-legacy-only" }
          : decision),
      },
    });
    expect(diverged.routePlanDiff.routeFingerprintCompared).toBe(true);
    expect(diverged.routePlanDiff.unexplainedDivergenceCodes)
      .toContain("LEGACY_V2_ROUTE_DIVERGENCE:writer");
  });

  it("Phase-1 empty required-ref fixture stays fail-closed for unresolved required ids", () => {
    const base = pairedHarnessInput("empty");
    if (base.legacy.kind === "UNAVAILABLE") throw new Error("expected a legacy compile input");
    const result = runShadowHarnessV0(instrumentShadowFixtureInputV0({
      ...base,
      legacy: { ...base.legacy, outlineCodexEntryIds: ["missing-codex"] },
    }).input);
    expect(result.legacyBlocked).toBe(true);
    expect(result.blockerCodes).toContain("UNRESOLVED_REF");
  });

  it("reports an unavailable legacy side instead of a hash of nothing", () => {
    const base = pairedHarnessInput("empty");
    const result = runShadowHarnessV0(instrumentShadowFixtureInputV0({
      ...base,
      legacy: { kind: "UNAVAILABLE", reasonCodes: ["LEGACY_COMPILE_INPUT_UNAVAILABLE"] },
    }).input);
    expect(result.legacyPromptHash).toBeNull();
    expect(result.routePlanDiff.legacyComparability).toBe("UNAVAILABLE");
    expect(result.routePlanDiff.legacyRequiredRefSetHash).toBeNull();
    expect(result.blockerCodes).toContain("LEGACY_COMPILE_INPUT_UNAVAILABLE");
  });

  it("reports an unavailable v2 side as non-comparable and fails the gate", () => {
    const base = pairedHarnessInput("empty");
    const input = instrumentShadowFixtureInputV0({
      ...base,
      v2: {
        kind: "UNAVAILABLE",
        runId: "run-shadow-v2-unavailable",
        blockerCodes: ["SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC"],
      },
    }).input;
    const result = runShadowHarnessV0(input);
    expect(result.routePlanDiff.v2Comparability).toBe("UNAVAILABLE");
    expect(result.v2BundleHash).toBeNull();

    const gate = evaluateShadowGateV0(ledgerFor(input, result, "v2-unavailable").list());
    expect(gate.ok).toBe(false);
    expect(gate.coverage.comparableDualRuns).toBe(0);
    expect(gate.coverage.v2UnavailableRuns).toBe(1);
    expect(gate.failures.join(" | ")).toContain("v2 produced no comparable result (UNAVAILABLE)");
  });

  it("empty validators on scalar surfaces INCOMPLETE_CONTEXT_CONTRACT (production parity)", () => {
    const input = instrumentedPairedInput("scalar").input;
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
    const { input } = instrumentedPairedInput("empty");
    const harness = runShadowHarnessV0(input);
    const gate = evaluateShadowGateV0(ledgerFor(input, harness, "empty").list());
    expect(gate.failures).toEqual([]);
    expect(gate.ok).toBe(true);
    expect(gate.coverage).toEqual({
      comparableDualRuns: 1,
      v2UnavailableRuns: 0,
      legacyUnavailableRuns: 0,
      routeFingerprintComparedRuns: 0,
      totalDualRuns: 1,
    });
  });

  it("green fixtures pass the gate with comparable coverage; must-fail fixtures fail it", () => {
    for (const fixture of shadowHarnessFixtureInputsV0()) {
      const harness = runShadowHarnessV0(fixture.input);
      const gate = evaluateShadowGateV0(ledgerFor(fixture.input, harness, fixture.id).list());
      expect(gate.failures, fixture.id).toEqual([]);
      expect(gate.ok, fixture.id).toBe(true);
      expect(gate.coverage.comparableDualRuns, fixture.id).toBe(1);
    }

    for (const fixture of shadowHarnessMustFailFixtureInputsV0()) {
      const harness = runShadowHarnessV0(fixture.input);
      const gate = evaluateShadowGateV0(ledgerFor(fixture.input, harness, fixture.id).list());
      expect(gate.ok, `${fixture.id}: ${gate.failures.join(" | ")}`).toBe(false);
    }
  });
});

function canonicalClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
