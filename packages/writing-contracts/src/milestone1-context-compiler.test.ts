import { describe, expect, it } from "vitest";

import {
  ChapterFieldProjectionAuthorityV0Schema,
  BlockedUnboundCompileResultV0Schema,
  CODE_OWNED_COMPILER_POLICY_PINS_V0,
  CODE_OWNED_COMPILE_POLICY_V0,
  CompileContextInputV0Schema,
  CompileDependencyEvidenceV0Schema,
  CompileErrorV0Schema,
  CompilePolicySnapshotV0Schema,
  compareCanonicalUtf8V0,
  CONTEXT_COMPILER_MAX_DEPTH_V0,
  CONTEXT_COMPILER_MAX_WIDTH_V0,
  FrozenCandidateSetV0Schema,
  RequiredPlanV0Schema,
  ReadyUnboundCompileResultV0Schema,
  selectCodexUseClosureAuthorityHashPayloadV0,
  selectPinnedCanonicalAtomHashPayloadV0,
  UnboundCompileResultV0Schema,
} from "./milestone1-context-compiler.js";

const H = `sha256:${"a".repeat(64)}`;
const H2 = `sha256:${"b".repeat(64)}`;
const revision = {
  authority: "runtime",
  artifactId: "chapter-1",
  revision: "r1",
  contentHash: H,
};

function projected(text = "写出本章目标") {
  return {
    text,
    sourceSpanIds: ["span-1"],
    projectionPolicyHash: H,
    targetAudience: "PROSE_GENERATOR" as const,
    derivationId: "chapter-field-v0",
  };
}

function validationRegistry() {
  return {
    registryHash: H,
    payload: {
      registryVersion: "validation-v0",
      claimSchemas: [],
      claimMatchers: [],
      expectedStateDeltaSchemas: [],
    },
  };
}

function atomRef(factId = "fact-1", revision = 1) {
  return { kind: "FACT" as const, factId, revision };
}

function profileClosure(factId = "fact-1", revision = 1) {
  const targetAtomRef = atomRef(factId, revision);
  return {
    closureHash: factId === "fact-1" ? H : H2,
    payload: {
      targetAtomRef,
      profile: "CONSTRAIN" as const,
      closureVersion: "profile-closure-v0" as const,
      coverage: [{ component: "CURRENT_STATE" as const, atomRefs: [targetAtomRef] }],
    },
  };
}

function canonicalAtomSource(factId = "fact-1", entityId = "entity-1", revisionNumber = 1) {
  const contentHash = factId === "fact-1" ? H : H2;
  return {
    atomRef: atomRef(factId, revisionNumber),
    sourceHandle: { stableId: factId, authority: "codex", revision: `r${revisionNumber}`, contentHash },
    atom: {
      atomHash: contentHash,
      atom: {
        factId,
        entityId,
        predicateSchemaId: "m1.enum.status",
        predicateSchemaVersion: 0,
        value: "ACTIVE",
        editorialRevision: revisionNumber,
        enforcement: "CONSTRAINT" as const,
        sourceSpanId: `span-${factId}`,
      },
    },
  };
}

function surfaceAuthority(
  audience: "PROSE_GENERATOR" | "AUDITOR",
  policyHash: string,
  profileClosures = [profileClosure()],
) {
  return {
    expectedRequestSetHash: H,
    registry: {
      registryVersion: "surface-registry-v0" as const,
      registryHash: H,
      entries: [{
        predicateSchemaId: "m1.enum.status" as const,
        predicateSchemaVersion: 0 as const,
        semanticRole: "STATUS" as const,
        supportedProfiles: ["CONSTRAIN" as const],
        supportedClosureComponents: ["CURRENT_STATE" as const],
        supportedOperators: ["EQ" as const],
        rendererId: "renderer.status.v0",
        parserVersion: "parser.status.v0",
        rendererVersion: "renderer.status.v0",
        forbiddenVersion: "forbidden.status.v0",
        comparatorVersion: "comparator.status.v0",
        behaviorCoverageHash: H,
        behaviorManifestHash: H,
        derivationId: "derivation.status.v0",
        claimSchemaId: "claim.status",
        claimSchemaVersion: 0 as const,
        deltaSchemaId: "delta.status",
        deltaSchemaVersion: 0 as const,
        matcherVersion: "matcher.status.v0",
        matcherKind: "TYPED_COMPARATOR" as const,
      }],
      validationCoverage: {
        supportedPredicateSchemas: ["m1.enum.status@0"],
        supportedRuleOperators: ["EQ"],
        supportedRuleSubjectKinds: ["ENTITY" as const],
        supportedBindingSchemaVersions: [],
        supportedClaimTypes: ["claim.status@0"],
        validatorSetVersion: "validator-v0",
      },
    },
    expectedRegistryHash: H,
    projectionPolicy: { policyHash, payload: { policyVersion: "policy-v0", audience } },
    expectedProjectionPolicyHash: policyHash,
    sourceSpans: { authorityHash: H, spans: [] },
    expectedSourceSpanAuthorityHash: H,
    entityLabels: { authorityHash: H, labels: [] },
    expectedEntityLabelAuthorityHash: H,
    eventOrder: { revision, orderedEvents: [] },
    expectedEventOrderRevision: revision,
    validationSupportRegistry: validationRegistry(),
    expectedValidationSupportRegistryHash: H,
    authorAccess: { authorityRevision: revision, grants: [] },
    expectedAuthorAccessHash: H,
    disclosurePolicies: [],
    expectedDisclosureAuthorityHash: H,
    readerDisclosureStates: [],
    expectedReaderStateAuthorityHash: H,
    characterKnowledge: [],
    expectedKnowledgeAuthorityHash: H,
    beliefEvidence: [],
    expectedBeliefEvidenceAuthorityHash: H,
    safeHints: [],
    expectedSafeHintAuthorityHash: H,
    safeHintDerivations: { authorityHash: H, registryVersion: "safe-hint-v0", derivationIds: [] },
    expectedSafeHintDerivationAuthorityHash: H,
    ruleBindings: [],
    expectedRuleBindingAuthorityHash: H,
    profileClosures,
    expectedProfileClosureAuthorityHash: H,
  };
}

function compileInput() {
  const chapterFieldProjectionAuthority = {
    authorityId: "chapter-field-authority",
    revision: "r1",
    contentHash: H,
    projectorVersion: CODE_OWNED_COMPILER_POLICY_PINS_V0.chapterFieldProjectorVersion,
    projectionPolicyHash: H,
    records: [{
      projectionId: "objective-1",
      fieldKind: "OBJECTIVE" as const,
      fieldId: "chapter-1",
      sourceHandle: { stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: H },
      sourcePath: ["spec", "objective"],
      sourceTextHash: H2,
      proseProjection: projected(),
    }],
  };
  return {
    schemaVersion: "compile-context-input-v0" as const,
    chapterSpec: {
      artifactId: "chapter-1",
      revision,
      spec: {
        schemaVersion: 2 as const,
        chapterId: "chapter-1",
        chapterNumber: 1,
        planningCatalogSnapshotId: "catalog-1",
        objective: "写出本章目标",
        narrativeFunctions: ["SETUP" as const],
        riskFlags: [],
        beats: [{
          beatId: "beat-1",
          required: true,
          dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] },
          intent: "推进剧情",
          orderAfter: [],
          proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim-1", claimSchemaVersion: 0, expected: true }],
          expectedStateDeltaIds: [],
        }],
        codexUses: [{ entityId: "entity-1", profile: "CONSTRAIN" as const, required: true, surfaceIntent: "EXPLICIT" as const, useId: "use-1" }],
        focalization: { mode: "SINGLE" as const, scopeIds: ["scope-1"] },
        length: { target: 2500, minAcceptable: 2125, metric: "CJK_CONTENT_CHARS" as const, includePunctuation: false, countingPolicyVersion: "cjk-v1" },
        expectedStateDeltas: [],
      },
      planningInputSnapshot: revision,
      runtimeStampedAt: "2026-08-09T00:00:00.000Z",
    },
    expectedChapterSpecRevision: revision,
    unboundMentionReport: {
      candidateHash: H,
      memoUtf8Hash: H,
      memoByteLength: 1,
      planningCatalogSnapshotId: "catalog-1",
      planningCatalogRevision: revision,
      detectorId: "detector",
      detectorVersion: "v1",
      normalizationPolicyVersion: "v1",
      mentions: [],
      resultHash: H,
    },
    expectedUnboundMentionReportHash: H,
    proseProjectionAuthority: surfaceAuthority("PROSE_GENERATOR", H),
    expectedProseProjectionAuthorityHash: H,
    auditorProjectionAuthority: surfaceAuthority("AUDITOR", H2),
    expectedAuditorProjectionAuthorityHash: H2,
    codexUseClosureAuthority: {
      contentHash: H,
      payload: {
        schemaVersion: "codex-use-closure-authority-v0" as const,
        authorityId: "codex-use-closure-authority",
        revision: "r1",
        chapterSpecRevision: revision,
        bindings: [{
          codexUseId: "use-1",
          entityId: "entity-1",
          profile: "CONSTRAIN" as const,
          targetAtomRefs: [atomRef()],
        }],
      },
    },
    expectedCodexUseClosureAuthorityHash: H,
    canonicalAtomSources: [canonicalAtomSource()],
    chapterFieldProjectionAuthority,
    expectedChapterFieldProjectionAuthorityHash: chapterFieldProjectionAuthority.contentHash,
    validationSupportRegistry: validationRegistry(),
    expectedValidationSupportRegistryHash: H,
    eventOrder: { revision, orderedEvents: [] },
    disclosurePolicies: [],
    readerDisclosureStates: [],
    characterKnowledge: [],
    ruleBindings: [],
    policyPins: CODE_OWNED_COMPILER_POLICY_PINS_V0,
  };
}

function stats() {
  return {
    token: {
      hardTokenCap: 14_000,
      proseTargetTokens: 100,
      auditorTargetTokens: 100,
      requiredCoreTokens: 100,
      optionalCandidateTokens: 0,
      admittedOptionalTokens: 0,
      admittedOptionalCount: 0,
      totalPackedTokens: 100,
      droppedOptionalCount: 0,
      requiredShortRenderingCount: 0,
    },
    work: {
      nodesVisited: 10,
      edgesVisited: 2,
      maxDepthObserved: 3,
      maxFanOutObserved: 2,
      candidatesVisited: 1,
      candidateBytesVisited: 100,
      workUnits: 20,
    },
  };
}

function frozenTextCandidate(
  candidateId: string,
  provenance: "REQUIRED" | "OPTIONAL",
  sourceHandle = { stableId: candidateId, authority: "reference", revision: "r1", contentHash: H },
) {
  return {
    kind: "REFERENCE_TEXT" as const,
    candidateId,
    provenance,
    source: (provenance === "REQUIRED" ? "REQUIRED_PLAN" : "CONTEXT_SCOUT") as "REQUIRED_PLAN" | "CONTEXT_SCOUT",
    sourceHandle,
    provenanceIds: [`source:${candidateId}`],
    projectedText: projected(`参考 ${candidateId}`),
    nonCanonicalFlavor: true,
  };
}

function evidence() {
  return {
    entries: [{
      category: "CHAPTER_SPEC" as const,
      handles: [{ stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: H }],
      dependencySetHash: H,
    }],
  };
}

function requirement() {
  return {
    requirementId: "req-1",
    codexUseId: "use-1",
    entityId: "entity-1",
    profile: "CONSTRAIN" as const,
    effectiveRequired: true,
    usage: "MUST_CONSTRAIN" as const,
    surface: "EXPLICIT_ALLOWED" as const,
    beatIds: ["beat-1"],
    atomRefs: [{ kind: "FACT" as const, factId: "fact-1", revision: 1 }],
    provenanceIds: ["beat:beat-1"],
    status: "RESOLVED" as const,
  };
}

function blocked() {
  return {
    status: "BLOCKED" as const,
    requirements: [{ ...requirement(), status: "MISSING" as const, atomRefs: [] }],
    blockers: [{
      errorId: "error-1",
      code: "UNRESOLVED_REF" as const,
      requirementId: "req-1",
      path: ["requirements", 0],
      detailKey: "missing-atom",
    }],
    evidence: evidence(),
    stats: stats(),
  };
}

function ready() {
  const prose = projected();
  return {
    status: "READY" as const,
    requirements: [requirement()],
    blockers: [],
    contexts: {
      proseContext: {
        schemaVersion: "prose-context-v0",
        projectionPolicyHash: H,
        chapter: {
          writerObjective: prose,
          writerBeats: [{ beatId: "beat-1", instruction: prose, required: true }],
          narrativeFunctions: ["SETUP" as const],
          focalization: { mode: "SINGLE" as const, scopeIds: ["scope-1"], instruction: prose },
          length: {
            target: 2500,
            minAcceptable: 2125,
            metric: "CJK_CONTENT_CHARS" as const,
            includePunctuation: false,
            countingPolicyVersion: "cjk-v1",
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
        finalChecklist: [{
          requirementId: "req-1",
          atomRef: { kind: "FACT" as const, factId: "fact-1", revision: 1 },
          usage: "MUST_CONSTRAIN" as const,
          surface: "EXPLICIT_ALLOWED" as const,
        }],
      },
      auditorOnlyProjections: [],
    },
    validation: {
      beats: [{
        beatId: "beat-1",
        required: true,
        dependency: { kind: "BOUND" as const, codexUseIds: ["use-1"] },
        intent: "推进剧情",
        orderAfter: [],
        proofCriteria: [{ criterionId: "criterion-1", claimSchemaId: "claim-1", claimSchemaVersion: 0, expected: true }],
        expectedStateDeltaIds: [],
      }],
      claimValidationObligations: [],
      beatProofValidationObligations: [{
        obligationId: "beat-proof:beat-1:criterion-1",
        beatId: "beat-1",
        criterionId: "criterion-1",
        atomRef: { kind: "FACT" as const, factId: "fact-1", revision: 1 },
        expected: true,
        claimMatcherRef: { claimSchemaId: "claim-1", claimSchemaVersion: 0, matcherVersion: "matcher-v1" },
      }],
      claimMatchers: [{
        claimSchemaId: "claim-1", claimSchemaVersion: 0, matcherVersion: "matcher-v1",
        matcherKind: "TYPED_COMPARATOR" as const, matcherPayload: { comparator: "boolean-equals" },
      }],
      surfaceEvidence: [],
      expectedStateDeltas: [],
      disclosurePolicies: [],
      readerDisclosureStates: [],
      characterKnowledge: [],
      lengthContract: {
        target: 2500,
        minAcceptable: 2125,
        metric: "CJK_CONTENT_CHARS" as const,
        includePunctuation: false,
        countingPolicyVersion: "cjk-v1",
      },
    },
    routeSignals: {
      chapterId: "chapter-1",
      chapterNumber: 1,
      narrativeFunctions: ["SETUP" as const],
      riskFlags: [],
      codexUseProfiles: ["CONSTRAIN" as const],
      requiredBeatCount: 1,
      disclosureOperationCount: 0,
      expectedStateDeltaCount: 0,
      forbiddenProjectionCount: 0,
      hintOnlyProjectionCount: 0,
    },
    evidence: evidence(),
    stats: stats(),
    packTrace: {
      policy: CODE_OWNED_COMPILE_POLICY_V0,
      candidateSet: {
        schemaVersion: "frozen-candidate-set-v0" as const,
        candidateSetId: "set-1",
        revision: "r1",
        contentHash: H,
        candidates: [frozenTextCandidate(
          "candidate-1",
          "REQUIRED",
          { stableId: "fact-1", authority: "codex", revision: "r1", contentHash: H },
        )],
      },
      candidateTokens: [{
        candidateId: "candidate-1",
        fullTokens: 0,
      }],
      entries: [{ sequence: 0, candidateId: "candidate-1", action: "ADMIT_REQUIRED" as const, beforeTokens: 100, afterTokens: 100 }],
      requiredModelVisibleTargets: [
        { target: "AUDITOR" as const, contentHash: H2, tokens: 100 },
        { target: "PROSE_SHARED" as const, contentHash: H, tokens: 100 },
      ],
      modelVisibleTargets: [
        { target: "AUDITOR" as const, contentHash: H2, tokens: 100 },
        { target: "PROSE_SHARED" as const, contentHash: H, tokens: 100 },
      ],
    },
    requiredCoreHash: H,
    projectionReceipts: {
      proseSurface: [],
      auditorSurface: [],
      proseProjectionAuthorityHash: H,
      auditorProjectionAuthorityHash: H2,
      chapterFieldAuthorityHash: H,
    },
  };
}

describe("M1 compiler contracts", () => {
  it("publishes one frozen code-owned tokenizer, packer, and work policy", () => {
    expect(CompilePolicySnapshotV0Schema.safeParse(CODE_OWNED_COMPILE_POLICY_V0).success).toBe(true);
    expect(CompilePolicySnapshotV0Schema.safeParse({
      ...CODE_OWNED_COMPILE_POLICY_V0,
      packer: { ...CODE_OWNED_COMPILE_POLICY_V0.packer, hardTokenCap: 12_000 },
    }).success).toBe(false);
    expect(Object.isFrozen(CODE_OWNED_COMPILE_POLICY_V0)).toBe(true);
    expect(Object.isFrozen(CODE_OWNED_COMPILE_POLICY_V0.packer.requiredCompressionModes)).toBe(true);
  });

  it("separates READY and BLOCKED before all execution identities", () => {
    expect(UnboundCompileResultV0Schema.safeParse(ready()).success).toBe(true);
    expect(UnboundCompileResultV0Schema.safeParse(blocked()).success).toBe(true);

    for (const forbidden of [
      "executionContextId", "agentContextId", "bundleId", "bundleHash", "validationPlanHash",
    ]) {
      expect(UnboundCompileResultV0Schema.safeParse({ ...ready(), [forbidden]: H2 }).success).toBe(false);
      expect(UnboundCompileResultV0Schema.safeParse({ ...blocked(), [forbidden]: H2 }).success).toBe(false);
    }
    expect(UnboundCompileResultV0Schema.safeParse({ ...blocked(), contexts: ready().contexts }).success).toBe(false);
    expect(UnboundCompileResultV0Schema.safeParse({ ...ready(), blockers: blocked().blockers }).success).toBe(false);
  });

  it("guards READY and BLOCKED branches with fresh recursively frozen outputs", () => {
    const readyInput = ready();
    const parsedReady = ReadyUnboundCompileResultV0Schema.parse(readyInput);
    expect(parsedReady).not.toBe(readyInput);
    expect(Object.isFrozen(parsedReady)).toBe(true);
    expect(Object.isFrozen(parsedReady.contexts.proseContext.chapter.writerBeats)).toBe(true);
    expect(parsedReady.contexts.proseContext.chapter.writerObjective).not.toBe(readyInput.contexts.proseContext.chapter.writerObjective);

    const blockedInput = blocked();
    const parsedBlocked = BlockedUnboundCompileResultV0Schema.parse(blockedInput);
    expect(parsedBlocked).not.toBe(blockedInput);
    expect(Object.isFrozen(parsedBlocked.blockers[0])).toBe(true);

    let getterCalled = false;
    const accessor: Record<string, unknown> = {};
    Object.defineProperty(accessor, "status", { enumerable: true, get() { getterCalled = true; return "READY"; } });
    expect(ReadyUnboundCompileResultV0Schema.safeParse(accessor).success).toBe(false);
    expect(getterCalled).toBe(false);
  });

  it("rejects strict extras and non-canonical or duplicate requirement keys", () => {
    const plan = {
      schemaVersion: "required-plan-v0" as const,
      chapterSpecRevision: revision,
      requirements: [requirement()],
      requiredRequirementIds: ["req-1"],
      optionalRequirementIds: [],
      blockers: [],
    };
    expect(RequiredPlanV0Schema.safeParse(plan).success).toBe(true);
    expect(RequiredPlanV0Schema.safeParse({ ...plan, repair: true }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({ ...plan, requirements: [requirement(), requirement()] }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({
      ...plan,
      requirements: [{
        ...requirement(),
        atomRefs: [{ kind: "FACT" as const, factId: " fact-1 ", revision: 1 }],
      }],
    }).success).toBe(false);

    const optional = {
      ...requirement(),
      requirementId: "req-2",
      codexUseId: "use-2",
      effectiveRequired: false,
      usage: "MAY_ENRICH" as const,
      status: "MISSING" as const,
      atomRefs: [],
    };
    const partitioned = {
      ...plan,
      requirements: [requirement(), optional],
      optionalRequirementIds: ["req-2"],
    };
    expect(RequiredPlanV0Schema.safeParse(partitioned).success).toBe(true);
    expect(RequiredPlanV0Schema.safeParse({ ...partitioned, optionalRequirementIds: [] }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({ ...partitioned, requiredRequirementIds: ["req-1", "req-2"], optionalRequirementIds: [] }).success).toBe(false);
    expect(RequiredPlanV0Schema.safeParse({
      ...plan,
      requirements: [{ ...requirement(), status: "MISSING", atomRefs: [] }],
    }).success).toBe(false);
  });

  it("uses collision-safe UTF-8 evidence identities and preserves hash conflict codes", () => {
    expect(compareCanonicalUtf8V0("\uE000", "\u{10000}")).toBeLessThan(0);
    const handleA = { stableId: "item", authority: "alpha", revision: "r1", contentHash: H };
    const handleB = { stableId: "item", authority: "beta", revision: "r1", contentHash: H2 };
    const valid = {
      entries: [{ category: "CANONICAL_ATOM" as const, handles: [handleA, handleB], dependencySetHash: H }],
    };
    expect(CompileDependencyEvidenceV0Schema.safeParse(valid).success).toBe(true);

    const divergent = {
      entries: [{
        category: "CANONICAL_ATOM" as const,
        handles: [handleA, { ...handleA, contentHash: H2 }],
        dependencySetHash: H,
      }],
    };
    const result = CompileDependencyEvidenceV0Schema.safeParse(divergent);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) =>
        issue.code === "custom" && issue.params?.contractCode === "CONTEXT_HASH_MISMATCH"
      )).toBe(true);
    }
  });

  it("restricts compiler errors to compile-stage codes", () => {
    const compileError = blocked().blockers[0]!;
    const parsed = CompileErrorV0Schema.parse(compileError);
    expect(parsed).not.toBe(compileError);
    expect(Object.isFrozen(parsed.path)).toBe(true);
    expect(CompileErrorV0Schema.safeParse({ ...compileError, code: "LENGTH_FAIL" }).success).toBe(false);
    expect(CompileErrorV0Schema.safeParse({ ...compileError, code: "VALIDATION_PLAN_INCOMPLETE" }).success).toBe(false);
    expect(CompileErrorV0Schema.safeParse({ ...compileError, path: ["x".repeat(4_194_305)] }).success).toBe(false);

    let getterCalled = false;
    const accessor = { ...compileError } as Record<string, unknown>;
    Object.defineProperty(accessor, "code", { enumerable: true, get() { getterCalled = true; return "UNRESOLVED_REF"; } });
    expect(CompileErrorV0Schema.safeParse(accessor).success).toBe(false);
    expect(getterCalled).toBe(false);
  });

  it("binds READY policy, stats, and trace to one code-owned truth", () => {
    const tunedPolicy = ready();
    tunedPolicy.packTrace.policy = {
      ...CODE_OWNED_COMPILE_POLICY_V0,
      packer: { ...CODE_OWNED_COMPILE_POLICY_V0.packer, hardTokenCap: 12_000 },
    };
    expect(ReadyUnboundCompileResultV0Schema.safeParse(tunedPolicy).success).toBe(false);

    const wrongCap = ready();
    wrongCap.stats.token.hardTokenCap = 12_000;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongCap).success).toBe(false);

    const wrongFinal = ready();
    wrongFinal.packTrace.entries[0]!.afterTokens = 99;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongFinal).success).toBe(false);

    const nonzeroWithoutTrace = ready();
    nonzeroWithoutTrace.packTrace.candidateSet.candidates = [];
    nonzeroWithoutTrace.packTrace.candidateTokens = [];
    nonzeroWithoutTrace.packTrace.entries = [];
    nonzeroWithoutTrace.packTrace.modelVisibleTargets = [] as never;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(nonzeroWithoutTrace).success).toBe(false);

    const wrongDrops = ready();
    wrongDrops.stats.token.droppedOptionalCount = 1;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongDrops).success).toBe(false);

    const optionalCandidate = frozenTextCandidate(
      "candidate-2",
      "OPTIONAL",
      { stableId: "reference-2", authority: "reference", revision: "r1", contentHash: H2 },
    );
    const optionalToken = { candidateId: "candidate-2", fullTokens: 10 };
    const admittedOptional = ready();
    admittedOptional.packTrace.candidateSet.candidates = [...admittedOptional.packTrace.candidateSet.candidates, optionalCandidate];
    admittedOptional.packTrace.candidateTokens = [...admittedOptional.packTrace.candidateTokens, optionalToken];
    admittedOptional.packTrace.entries = [
      admittedOptional.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-2", action: "ADMIT_OPTIONAL", beforeTokens: 100, afterTokens: 110 },
    ];
    admittedOptional.stats.token.optionalCandidateTokens = 10;
    admittedOptional.stats.token.admittedOptionalTokens = 10;
    admittedOptional.stats.token.admittedOptionalCount = 1;
    admittedOptional.stats.token.proseTargetTokens = 110;
    admittedOptional.stats.token.auditorTargetTokens = 110;
    admittedOptional.stats.token.requiredCoreTokens = 100;
    admittedOptional.stats.token.totalPackedTokens = 110;
    admittedOptional.packTrace.modelVisibleTargets[0]!.tokens = 110;
    admittedOptional.packTrace.modelVisibleTargets[1]!.tokens = 110;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(admittedOptional).success).toBe(true);

    const omittedCandidateToken = structuredClone(admittedOptional);
    omittedCandidateToken.packTrace.candidateTokens.pop();
    expect(ReadyUnboundCompileResultV0Schema.safeParse(omittedCandidateToken).success).toBe(false);
    const addedCandidateToken = structuredClone(admittedOptional);
    addedCandidateToken.packTrace.candidateTokens.push({ candidateId: "candidate-3", fullTokens: 1 });
    expect(ReadyUnboundCompileResultV0Schema.safeParse(addedCandidateToken).success).toBe(false);
    const replacedCandidateToken = structuredClone(admittedOptional);
    replacedCandidateToken.packTrace.candidateTokens[1] = { candidateId: "candidate-replaced", fullTokens: 10 };
    expect(replacedCandidateToken.packTrace.candidateSet.contentHash).toBe(H);
    expect(ReadyUnboundCompileResultV0Schema.safeParse(replacedCandidateToken).success).toBe(false);
    const reorderedCandidateTokens = structuredClone(admittedOptional);
    reorderedCandidateTokens.packTrace.candidateTokens.reverse();
    expect(ReadyUnboundCompileResultV0Schema.safeParse(reorderedCandidateTokens).success).toBe(false);
    const shadowCandidateDrift = {
      ...admittedOptional,
      packTrace: {
        ...admittedOptional.packTrace,
        candidates: [{ ...optionalCandidate, projectedText: projected("shadow drift") }],
      },
    };
    expect(shadowCandidateDrift.packTrace.candidateSet.contentHash).toBe(H);
    expect(ReadyUnboundCompileResultV0Schema.safeParse(shadowCandidateDrift).success).toBe(false);

    for (const key of ["optionalCandidateTokens", "admittedOptionalTokens", "admittedOptionalCount"] as const) {
      const mismatch = structuredClone(admittedOptional);
      mismatch.stats.token[key] += 1;
      if (key === "admittedOptionalTokens") mismatch.stats.token.totalPackedTokens += 1;
      expect(ReadyUnboundCompileResultV0Schema.safeParse(mismatch).success).toBe(false);
    }

    const droppedOptional = ready();
    droppedOptional.packTrace.candidateSet.candidates = [...droppedOptional.packTrace.candidateSet.candidates, optionalCandidate];
    droppedOptional.packTrace.candidateTokens = [...droppedOptional.packTrace.candidateTokens, optionalToken];
    droppedOptional.packTrace.entries = [
      droppedOptional.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-2", action: "DROP_OPTIONAL_BUDGET", beforeTokens: 100, afterTokens: 100 },
    ];
    droppedOptional.stats.token.optionalCandidateTokens = 10;
    droppedOptional.stats.token.droppedOptionalCount = 1;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(droppedOptional).success).toBe(true);
    droppedOptional.stats.token.droppedOptionalCount = 0;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(droppedOptional).success).toBe(false);

    const shortRequired = ready();
    shortRequired.packTrace.entries = [
      shortRequired.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-1", action: "USE_REGISTERED_SHORT_RENDERING", beforeTokens: 100, afterTokens: 80, rendererId: "registered-short-status-v0" },
    ];
    shortRequired.stats.token.requiredCoreTokens = 80;
    shortRequired.stats.token.proseTargetTokens = 80;
    shortRequired.stats.token.auditorTargetTokens = 80;
    shortRequired.stats.token.totalPackedTokens = 80;
    shortRequired.packTrace.modelVisibleTargets[0]!.tokens = 80;
    shortRequired.packTrace.modelVisibleTargets[1]!.tokens = 80;
    shortRequired.stats.token.requiredShortRenderingCount = 1;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(shortRequired).success).toBe(false);
    const wrongShortCount = structuredClone(shortRequired);
    wrongShortCount.stats.token.requiredShortRenderingCount = 0;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongShortCount).success).toBe(false);
    const wrongRequiredDelta = structuredClone(shortRequired);
    wrongRequiredDelta.packTrace.entries[1]!.afterTokens = 81;
    wrongRequiredDelta.stats.token.requiredCoreTokens = 81;
    wrongRequiredDelta.stats.token.totalPackedTokens = 81;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongRequiredDelta).success).toBe(false);

    const unknownCandidate = ready();
    unknownCandidate.packTrace.entries[0]!.candidateId = "candidate-unknown";
    expect(ReadyUnboundCompileResultV0Schema.safeParse(unknownCandidate).success).toBe(false);
    const wrongProvenanceAction = ready();
    wrongProvenanceAction.packTrace.entries[0]!.action = "ADMIT_OPTIONAL";
    expect(ReadyUnboundCompileResultV0Schema.safeParse(wrongProvenanceAction).success).toBe(false);

    const mergedDuplicate = ready();
    mergedDuplicate.packTrace.candidateSet.candidates = [
      ...mergedDuplicate.packTrace.candidateSet.candidates,
      frozenTextCandidate(
        "candidate-2",
        "OPTIONAL",
        { ...mergedDuplicate.packTrace.candidateSet.candidates[0]!.sourceHandle },
      ),
    ];
    mergedDuplicate.packTrace.candidateTokens = [
      ...mergedDuplicate.packTrace.candidateTokens,
      { candidateId: "candidate-2", fullTokens: 0 },
    ];
    mergedDuplicate.packTrace.entries = [
      mergedDuplicate.packTrace.entries[0]!,
      {
        sequence: 1,
        candidateId: "candidate-2",
        relatedCandidateId: "candidate-1",
        action: "MERGE_OPTIONAL_PROVENANCE",
        beforeTokens: 100,
        afterTokens: 100,
      },
    ];
    mergedDuplicate.stats.token.optionalCandidateTokens = 0;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(mergedDuplicate).success).toBe(true);
    const mergeUnknownTarget = structuredClone(mergedDuplicate);
    mergeUnknownTarget.packTrace.entries[1]!.relatedCandidateId = "candidate-unknown";
    expect(ReadyUnboundCompileResultV0Schema.safeParse(mergeUnknownTarget).success).toBe(false);
    const divergentMergedSource = structuredClone(mergedDuplicate);
    divergentMergedSource.packTrace.candidateSet.candidates[1]!.sourceHandle.contentHash = H2;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(divergentMergedSource).success).toBe(false);

    const dedupeOptionalIntoRequired = structuredClone(mergedDuplicate);
    dedupeOptionalIntoRequired.packTrace.candidateTokens[1]!.fullTokens = 25;
    dedupeOptionalIntoRequired.stats.token.optionalCandidateTokens = 25;
    dedupeOptionalIntoRequired.packTrace.entries = [
      dedupeOptionalIntoRequired.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-2", action: "ADMIT_OPTIONAL", beforeTokens: 100, afterTokens: 125 },
      {
        sequence: 2,
        candidateId: "candidate-2",
        relatedCandidateId: "candidate-1",
        action: "DEDUPE",
        beforeTokens: 125,
        afterTokens: 100,
      },
    ];
    expect(ReadyUnboundCompileResultV0Schema.safeParse(dedupeOptionalIntoRequired).success).toBe(true);

    const dedupeRequiredIntoOptional = structuredClone(dedupeOptionalIntoRequired);
    dedupeRequiredIntoOptional.packTrace.entries[2] = {
      sequence: 2,
      candidateId: "candidate-1",
      relatedCandidateId: "candidate-2",
      action: "DEDUPE",
      beforeTokens: 125,
      afterTokens: 25,
    };
    dedupeRequiredIntoOptional.stats.token.requiredCoreTokens = 100;
    dedupeRequiredIntoOptional.stats.token.admittedOptionalTokens = 25;
    dedupeRequiredIntoOptional.stats.token.admittedOptionalCount = 1;
    dedupeRequiredIntoOptional.stats.token.totalPackedTokens = 100;
    const lostRequired = ReadyUnboundCompileResultV0Schema.safeParse(dedupeRequiredIntoOptional);
    expect(lostRequired.success).toBe(false);
    if (!lostRequired.success) {
      expect(lostRequired.error.issues.some((issue) => issue.message.includes("preserves required provenance"))).toBe(true);
    }

    const dedupeRequiredIntoRequired = ready();
    dedupeRequiredIntoRequired.packTrace.candidateSet.candidates = [
      dedupeRequiredIntoRequired.packTrace.candidateSet.candidates[0]!,
      frozenTextCandidate(
        "candidate-2",
        "REQUIRED",
        { ...dedupeRequiredIntoRequired.packTrace.candidateSet.candidates[0]!.sourceHandle },
      ),
    ];
    dedupeRequiredIntoRequired.packTrace.candidateTokens = [
      dedupeRequiredIntoRequired.packTrace.candidateTokens[0]!,
      { candidateId: "candidate-2", fullTokens: 0 },
    ];
    dedupeRequiredIntoRequired.packTrace.entries = [
      dedupeRequiredIntoRequired.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-2", action: "ADMIT_REQUIRED", beforeTokens: 100, afterTokens: 100 },
      {
        sequence: 2,
        candidateId: "candidate-2",
        relatedCandidateId: "candidate-1",
        action: "DEDUPE",
        beforeTokens: 100,
        afterTokens: 100,
      },
    ];
    dedupeRequiredIntoRequired.stats.token.requiredCoreTokens = 100;
    dedupeRequiredIntoRequired.stats.token.totalPackedTokens = 100;
    const requiredDedupe = ReadyUnboundCompileResultV0Schema.safeParse(dedupeRequiredIntoRequired);
    expect(requiredDedupe.success, requiredDedupe.success ? "" : JSON.stringify(requiredDedupe.error.issues)).toBe(true);

    const mergeOptionalIntoOptional = ready();
    const optionalSharedHandle = { stableId: "reference-shared", authority: "reference", revision: "r1", contentHash: H2 };
    mergeOptionalIntoOptional.packTrace.candidateSet.candidates = [
      mergeOptionalIntoOptional.packTrace.candidateSet.candidates[0]!,
      frozenTextCandidate("candidate-2", "OPTIONAL", optionalSharedHandle),
      frozenTextCandidate("candidate-3", "OPTIONAL", optionalSharedHandle),
    ];
    mergeOptionalIntoOptional.packTrace.candidateTokens = [
      mergeOptionalIntoOptional.packTrace.candidateTokens[0]!,
      { candidateId: "candidate-2", fullTokens: 10 },
      { candidateId: "candidate-3", fullTokens: 10 },
    ];
    mergeOptionalIntoOptional.packTrace.entries = [
      mergeOptionalIntoOptional.packTrace.entries[0]!,
      { sequence: 1, candidateId: "candidate-2", action: "ADMIT_OPTIONAL", beforeTokens: 100, afterTokens: 110 },
      {
        sequence: 2,
        candidateId: "candidate-3",
        relatedCandidateId: "candidate-2",
        action: "MERGE_OPTIONAL_PROVENANCE",
        beforeTokens: 110,
        afterTokens: 110,
      },
    ];
    mergeOptionalIntoOptional.stats.token.optionalCandidateTokens = 20;
    mergeOptionalIntoOptional.stats.token.admittedOptionalTokens = 10;
    mergeOptionalIntoOptional.stats.token.admittedOptionalCount = 1;
    mergeOptionalIntoOptional.stats.token.proseTargetTokens = 110;
    mergeOptionalIntoOptional.stats.token.auditorTargetTokens = 110;
    mergeOptionalIntoOptional.stats.token.requiredCoreTokens = 100;
    mergeOptionalIntoOptional.stats.token.totalPackedTokens = 110;
    mergeOptionalIntoOptional.packTrace.modelVisibleTargets[0]!.tokens = 110;
    mergeOptionalIntoOptional.packTrace.modelVisibleTargets[1]!.tokens = 110;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(mergeOptionalIntoOptional).success).toBe(true);

    const untypedReason = ready();
    untypedReason.packTrace.entries[0] = { ...untypedReason.packTrace.entries[0]!, reasonCode: "UNRESOLVED_REF" };
    expect(ReadyUnboundCompileResultV0Schema.safeParse(untypedReason).success).toBe(false);

    const workOverflow = ready();
    workOverflow.stats.work.nodesVisited = CODE_OWNED_COMPILE_POLICY_V0.work.maxNodes + 1;
    expect(ReadyUnboundCompileResultV0Schema.safeParse(workOverflow).success).toBe(false);
  });

  it("requires independent prose and Auditor authority pins on compile input", () => {
    const valid = compileInput();
    expect(CompileContextInputV0Schema.safeParse(valid).success).toBe(true);
    expect(CompileContextInputV0Schema.safeParse({
      ...valid,
      codexUseClosureAuthority: {
        ...valid.codexUseClosureAuthority,
        payload: { ...valid.codexUseClosureAuthority.payload, contentHash: H },
      },
    }).success).toBe(false);
    expect(CompileContextInputV0Schema.safeParse({
      ...valid,
      auditorProjectionAuthority: surfaceAuthority("PROSE_GENERATOR", H2),
    }).success).toBe(false);
    expect(CompileContextInputV0Schema.safeParse({
      ...valid,
      expectedAuditorProjectionAuthorityHash: H,
    }).success).toBe(false);
    expect(CompileContextInputV0Schema.safeParse({
      ...valid,
      policyPins: { ...CODE_OWNED_COMPILER_POLICY_PINS_V0, packerVersion: "caller-tuned" },
    }).success).toBe(false);

    const legacySingleAuthority = {
      schemaVersion: "compile-context-input-v0",
      surfaceProjectionAuthority: {},
    };
    const result = CompileContextInputV0Schema.safeParse(legacySingleAuthority);
    expect(result.success).toBe(false);
    if (!result.success) {
      const roots = new Set(result.error.issues.map((issue) => issue.path[0]));
      expect(roots.has("proseProjectionAuthority")).toBe(true);
      expect(roots.has("expectedProseProjectionAuthorityHash")).toBe(true);
      expect(roots.has("auditorProjectionAuthority")).toBe(true);
      expect(roots.has("expectedAuditorProjectionAuthorityHash")).toBe(true);
    }
  });

  it("binds CodexUses to complete input-only closure proofs and pinned atom sources", () => {
    const valid = compileInput();
    expect(CompileContextInputV0Schema.safeParse(valid).success).toBe(true);

    const sameProfileUses = compileInput();
    sameProfileUses.chapterSpec.spec.codexUses.push({
      entityId: "entity-2",
      profile: "CONSTRAIN",
      required: false,
      surfaceIntent: "EXPLICIT",
      useId: "use-2",
    });
    sameProfileUses.chapterSpec.spec.beats[0]!.dependency.codexUseIds.push("use-2");
    sameProfileUses.codexUseClosureAuthority.payload.bindings.push({
      codexUseId: "use-2",
      entityId: "entity-2",
      profile: "CONSTRAIN",
      targetAtomRefs: [atomRef("fact-2")],
    });
    sameProfileUses.canonicalAtomSources.push(canonicalAtomSource("fact-2", "entity-2"));
    sameProfileUses.proseProjectionAuthority.profileClosures.push(profileClosure("fact-2"));
    sameProfileUses.auditorProjectionAuthority.profileClosures.push(profileClosure("fact-2"));
    const parsedMultiUse = CompileContextInputV0Schema.safeParse(sameProfileUses);
    expect(parsedMultiUse.success).toBe(true);
    if (parsedMultiUse.success) {
      expect(parsedMultiUse.data.codexUseClosureAuthority.payload.bindings.map((binding) => binding.codexUseId)).toEqual(["use-1", "use-2"]);
      expect(Object.isFrozen(parsedMultiUse.data.codexUseClosureAuthority.payload.bindings)).toBe(true);
      expect(selectCodexUseClosureAuthorityHashPayloadV0(parsedMultiUse.data.codexUseClosureAuthority)).toBe(parsedMultiUse.data.codexUseClosureAuthority.payload);
      expect(Object.isFrozen(parsedMultiUse.data.canonicalAtomSources[0]!.atom.atom)).toBe(true);
      expect(selectPinnedCanonicalAtomHashPayloadV0(parsedMultiUse.data.canonicalAtomSources[0]!)).toBe(parsedMultiUse.data.canonicalAtomSources[0]!.atom.atom);
    }

    const duplicateUseId = structuredClone(valid);
    duplicateUseId.chapterSpec.spec.codexUses.push(structuredClone(duplicateUseId.chapterSpec.spec.codexUses[0]!));
    expect(duplicateUseId.codexUseClosureAuthority.payload.bindings).toHaveLength(1);
    expect(CompileContextInputV0Schema.safeParse(duplicateUseId).success).toBe(false);

    const duplicateBeatId = structuredClone(valid);
    duplicateBeatId.chapterSpec.spec.beats.push(structuredClone(duplicateBeatId.chapterSpec.spec.beats[0]!));
    expect(CompileContextInputV0Schema.safeParse(duplicateBeatId).success).toBe(false);

    const duplicateDeltaId = structuredClone(valid);
    const delta = { deltaId: "delta-1", schemaId: "delta.status", schemaVersion: 0, payload: {} };
    duplicateDeltaId.chapterSpec.spec.expectedStateDeltas.push(delta, structuredClone(delta));
    expect(CompileContextInputV0Schema.safeParse(duplicateDeltaId).success).toBe(false);

    const invalidSingle = structuredClone(valid);
    invalidSingle.chapterSpec.spec.focalization = { mode: "SINGLE", scopeIds: ["character-1", "character-2"] };
    const invalidSingleResult = CompileContextInputV0Schema.safeParse(invalidSingle);
    expect(invalidSingleResult.success).toBe(false);
    if (!invalidSingleResult.success) {
      expect(invalidSingleResult.error.issues.some((issue) => issue.params?.contractCode === "POV_COVERAGE_UNAVAILABLE")).toBe(true);
    }

    const nonCanonicalUses = structuredClone(sameProfileUses);
    nonCanonicalUses.chapterSpec.spec.codexUses.reverse();
    expect(CompileContextInputV0Schema.safeParse(nonCanonicalUses).success).toBe(false);

    const authorityPayloadMutation = structuredClone(valid);
    authorityPayloadMutation.codexUseClosureAuthority.payload.authorityId = "mutated-authority";
    const structurallyValidAuthorityMutation = CompileContextInputV0Schema.safeParse(authorityPayloadMutation);
    expect(structurallyValidAuthorityMutation.success).toBe(true);
    if (structurallyValidAuthorityMutation.success) {
      expect(structurallyValidAuthorityMutation.data.codexUseClosureAuthority.contentHash).toBe(H);
      expect(selectCodexUseClosureAuthorityHashPayloadV0(
        structurallyValidAuthorityMutation.data.codexUseClosureAuthority,
      ).authorityId).toBe("mutated-authority");
    }

    const atomPayloadMutation = structuredClone(valid);
    atomPayloadMutation.canonicalAtomSources[0]!.atom.atom.value = "INACTIVE";
    const structurallyValidAtomMutation = CompileContextInputV0Schema.safeParse(atomPayloadMutation);
    expect(structurallyValidAtomMutation.success).toBe(true);
    if (structurallyValidAtomMutation.success) {
      const source = structurallyValidAtomMutation.data.canonicalAtomSources[0]!;
      expect(source.atom.atomHash).toBe(H);
      expect(source.sourceHandle.contentHash).toBe(H);
      expect(selectPinnedCanonicalAtomHashPayloadV0(source)).toMatchObject({ value: "INACTIVE" });
    }

    const expandedCoverage = compileInput();
    const expandedProof = profileClosure();
    expandedProof.payload.coverage[0]!.atomRefs.push(atomRef("fact-2"));
    expandedCoverage.proseProjectionAuthority.profileClosures = [structuredClone(expandedProof)];
    expandedCoverage.auditorProjectionAuthority.profileClosures = [structuredClone(expandedProof)];
    expandedCoverage.canonicalAtomSources.push(canonicalAtomSource("fact-2", "entity-1"));
    expect(CompileContextInputV0Schema.safeParse(expandedCoverage).success).toBe(true);
    expandedCoverage.canonicalAtomSources.pop();
    expect(CompileContextInputV0Schema.safeParse(expandedCoverage).success).toBe(false);

    const unbound = structuredClone(valid);
    unbound.codexUseClosureAuthority.payload.bindings = [];
    expect(CompileContextInputV0Schema.safeParse(unbound).success).toBe(false);

    const unknownUse = structuredClone(valid);
    unknownUse.codexUseClosureAuthority.payload.bindings.push({
      codexUseId: "use-2",
      entityId: "entity-2",
      profile: "CONSTRAIN",
      targetAtomRefs: [atomRef("fact-2")],
    });
    expect(CompileContextInputV0Schema.safeParse(unknownUse).success).toBe(false);

    const ambiguousBinding = structuredClone(valid);
    ambiguousBinding.codexUseClosureAuthority.payload.bindings.push(structuredClone(ambiguousBinding.codexUseClosureAuthority.payload.bindings[0]!));
    expect(CompileContextInputV0Schema.safeParse(ambiguousBinding).success).toBe(false);

    const missingProof = structuredClone(valid);
    missingProof.proseProjectionAuthority.profileClosures = [];
    expect(CompileContextInputV0Schema.safeParse(missingProof).success).toBe(false);

    const incompatibleProofs = structuredClone(valid);
    incompatibleProofs.auditorProjectionAuthority.profileClosures[0]!.payload.coverage[0]!.component = "CANON_RULE";
    expect(CompileContextInputV0Schema.safeParse(incompatibleProofs).success).toBe(false);

    const missingAtom = structuredClone(valid);
    missingAtom.canonicalAtomSources = [];
    expect(CompileContextInputV0Schema.safeParse(missingAtom).success).toBe(false);

    const ambiguousAtom = structuredClone(valid);
    ambiguousAtom.canonicalAtomSources.push(structuredClone(ambiguousAtom.canonicalAtomSources[0]!));
    expect(CompileContextInputV0Schema.safeParse(ambiguousAtom).success).toBe(false);

    const wrongEntity = structuredClone(valid);
    wrongEntity.canonicalAtomSources[0]!.atom.atom.entityId = "entity-2";
    expect(CompileContextInputV0Schema.safeParse(wrongEntity).success).toBe(false);

    const staleAuthority = structuredClone(valid);
    staleAuthority.codexUseClosureAuthority.payload.chapterSpecRevision = { ...revision, revision: "r0" };
    const staleResult = CompileContextInputV0Schema.safeParse(staleAuthority);
    expect(staleResult.success).toBe(false);
    if (!staleResult.success) {
      expect(staleResult.error.issues.some((issue) => issue.params?.contractCode === "STALE_CONTEXT")).toBe(true);
    }

    const mismatchedAuthorityHash = structuredClone(valid);
    mismatchedAuthorityHash.expectedCodexUseClosureAuthorityHash = H2;
    const hashResult = CompileContextInputV0Schema.safeParse(mismatchedAuthorityHash);
    expect(hashResult.success).toBe(false);
    if (!hashResult.success) {
      expect(hashResult.error.issues.some((issue) => issue.params?.contractCode === "CONTEXT_HASH_MISMATCH")).toBe(true);
    }

    const mismatchedEnvelope = structuredClone(valid);
    mismatchedEnvelope.canonicalAtomSources[0]!.atom.atom.editorialRevision = 2;
    expect(CompileContextInputV0Schema.safeParse(mismatchedEnvelope).success).toBe(false);

    const mismatchedSourceHash = structuredClone(valid);
    mismatchedSourceHash.canonicalAtomSources[0]!.sourceHandle.contentHash = H2;
    expect(CompileContextInputV0Schema.safeParse(mismatchedSourceHash).success).toBe(false);
  });

  it("models required and optional candidate provenance without coercion", () => {
    const textCandidate = (candidateId: string, provenance: "REQUIRED" | "OPTIONAL", source: "REQUIRED_PLAN" | "CONTEXT_SCOUT") => ({
      kind: "REFERENCE_TEXT" as const,
      candidateId,
      provenance,
      source,
      sourceHandle: { stableId: candidateId, authority: "reference", revision: "r1", contentHash: H },
      provenanceIds: [`source:${candidateId}`],
      projectedText: projected(`参考 ${candidateId}`),
      nonCanonicalFlavor: true,
    });
    const set = {
      schemaVersion: "frozen-candidate-set-v0" as const,
      candidateSetId: "set-1",
      revision: "r1",
      contentHash: H,
      candidates: [
        textCandidate("candidate-1", "REQUIRED", "REQUIRED_PLAN"),
        textCandidate("candidate-2", "OPTIONAL", "CONTEXT_SCOUT"),
      ],
    };
    expect(FrozenCandidateSetV0Schema.safeParse(set).success).toBe(true);
    expect(FrozenCandidateSetV0Schema.safeParse({ ...set, candidates: [textCandidate("candidate-1", "REQUIRED", "CONTEXT_SCOUT")] }).success).toBe(false);
    expect(FrozenCandidateSetV0Schema.safeParse({ ...set, candidates: [set.candidates[1], set.candidates[0]] }).success).toBe(false);

    const sharedHandle = { stableId: "fact-1", authority: "codex", revision: "r1", contentHash: H };
    const canonicalCandidate = (
      candidateId: string,
      codexUseId: string,
      provenance: "REQUIRED" | "OPTIONAL",
    ) => ({
      kind: "CANONICAL_ATOM" as const,
      candidateId,
      provenance,
      source: (provenance === "REQUIRED" ? "REQUIRED_PLAN" : "CONTEXT_SCOUT") as "REQUIRED_PLAN" | "CONTEXT_SCOUT",
      sourceHandle: sharedHandle,
      provenanceIds: [`use:${codexUseId}`],
      codexUseId,
      beatIds: [`beat-${codexUseId}`],
      profile: "CONSTRAIN" as const,
      atom: {
        atomHash: H,
        atom: {
          factId: "fact-1",
          entityId: "entity-1",
          predicateSchemaId: "m1.enum.status",
          predicateSchemaVersion: 0,
          value: "ACTIVE",
          editorialRevision: 1,
          enforcement: "CONSTRAINT" as const,
          sourceSpanId: "span-1",
        },
      },
      profileClosure: {
        closureHash: H,
        payload: {
          targetAtomRef: { kind: "FACT" as const, factId: "fact-1", revision: 1 },
          profile: "CONSTRAIN" as const,
          closureVersion: "profile-closure-v0" as const,
          coverage: [{
            component: "CANON_RULE" as const,
            atomRefs: [{ kind: "FACT" as const, factId: "fact-1", revision: 1 }],
          }],
        },
      },
    });
    const sharedSourceSet = {
      ...set,
      candidates: [
        canonicalCandidate("candidate-1", "use-1", "REQUIRED"),
        canonicalCandidate("candidate-2", "use-2", "REQUIRED"),
        canonicalCandidate("candidate-3", "use-3", "OPTIONAL"),
      ],
    };
    const parsedShared = FrozenCandidateSetV0Schema.safeParse(sharedSourceSet);
    expect(parsedShared.success).toBe(true);
    if (parsedShared.success) {
      expect(parsedShared.data.candidates.map((candidate) => candidate.provenance)).toEqual(["REQUIRED", "REQUIRED", "OPTIONAL"]);
      expect(parsedShared.data.candidates.map((candidate) => candidate.kind === "CANONICAL_ATOM" ? candidate.codexUseId : "")).toEqual(["use-1", "use-2", "use-3"]);
      expect(parsedShared.data.candidates.map((candidate) => candidate.provenanceIds[0])).toEqual(["use:use-1", "use:use-2", "use:use-3"]);
    }
    const divergentSharedSource = FrozenCandidateSetV0Schema.safeParse({
      ...sharedSourceSet,
      candidates: [
        sharedSourceSet.candidates[0],
        { ...sharedSourceSet.candidates[1], sourceHandle: { ...sharedHandle, contentHash: H2 } },
      ],
    });
    expect(divergentSharedSource.success).toBe(false);
    if (!divergentSharedSource.success) {
      expect(divergentSharedSource.error.issues.some((issue) =>
        issue.code === "custom" && issue.params?.contractCode === "CONTEXT_HASH_MISMATCH"
      )).toBe(true);
    }
  });

  it("requires externally pinned ChapterSpec-field projections", () => {
    const authority = {
      authorityId: "chapter-field-authority",
      revision: "r1",
      contentHash: H,
      projectorVersion: "v1",
      projectionPolicyHash: H,
      records: [{
        projectionId: "objective-1",
        fieldKind: "OBJECTIVE" as const,
        fieldId: "chapter-1",
        sourceHandle: { stableId: "chapter-1", authority: "runtime", revision: "r1", contentHash: H },
        sourcePath: ["spec", "objective"],
        sourceTextHash: H2,
        proseProjection: projected(),
      }],
    };
    expect(ChapterFieldProjectionAuthorityV0Schema.safeParse(authority).success).toBe(true);
    expect(ChapterFieldProjectionAuthorityV0Schema.safeParse({ ...authority, records: [{ ...authority.records[0], rawText: "绕过投影" }] }).success).toBe(false);
  });

  it("rejects accessors, cycles, sparse arrays, over-depth, and over-width before parsing", () => {
    let getterCalled = false;
    const accessor: Record<string, unknown> = {};
    Object.defineProperty(accessor, "status", { enumerable: true, get() { getterCalled = true; return "BLOCKED"; } });
    expect(UnboundCompileResultV0Schema.safeParse(accessor).success).toBe(false);
    expect(getterCalled).toBe(false);

    const cycle: Record<string, unknown> = blocked();
    cycle.self = cycle;
    expect(UnboundCompileResultV0Schema.safeParse(cycle).success).toBe(false);

    const sparse = blocked();
    sparse.requirements = new Array(2) as typeof sparse.requirements;
    sparse.requirements[0] = { ...requirement(), status: "MISSING", atomRefs: [] };
    expect(UnboundCompileResultV0Schema.safeParse(sparse).success).toBe(false);

    let deep: unknown = "leaf";
    for (let index = 0; index <= CONTEXT_COMPILER_MAX_DEPTH_V0; index += 1) deep = { child: deep };
    expect(UnboundCompileResultV0Schema.safeParse(deep).success).toBe(false);

    const wide = Object.fromEntries(Array.from({ length: CONTEXT_COMPILER_MAX_WIDTH_V0 + 1 }, (_, index) => [`k${index}`, index]));
    expect(UnboundCompileResultV0Schema.safeParse(wide).success).toBe(false);

    const brandedLookalike = Object.create({ inherited: true }) as Record<string, unknown>;
    Object.assign(brandedLookalike, blocked());
    expect(UnboundCompileResultV0Schema.safeParse(brandedLookalike).success).toBe(false);

    const overBytes = blocked();
    overBytes.blockers[0]!.path = ["x".repeat(4_194_305)];
    expect(UnboundCompileResultV0Schema.safeParse(overBytes).success).toBe(false);
  });
});
