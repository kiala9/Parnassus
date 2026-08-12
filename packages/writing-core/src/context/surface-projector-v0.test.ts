import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type {
  FactAtom,
  ProjectedText,
  RuleAtom,
  Sha256,
  SurfaceProjectionRequestV0,
} from "@muses/writing-contracts";

import { canonicalJsonStringify, sha256CanonicalJson } from "./canonical-json.js";
import { SURFACE_PROJECTOR_SOURCE_SET_DIGEST_V0 } from "./surface-projector-source-fingerprint-v0.js";
import {
  SurfaceProjectorV0Error,
  compareSurfacePredicateValuesV0,
  canonicalizeSurfaceRuleOperandV0,
  surfaceProjectionRegistrySnapshotV0,
  surfaceProjectionBehaviorFingerprintV0,
  surfaceProjectorV0,
  verifySurfaceProjectionResultV0,
} from "./surface-projector-v0.js";

const asHash = (value: unknown) => sha256CanonicalJson(value as never);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const revision = (artifactId: string, contentHash = asHash({ artifactId })) => ({
  authority: "test",
  artifactId,
  revision: "r1",
  contentHash,
});

function fact(
  id: string,
  schema: string,
  value: FactAtom["value"],
  entityId = `entity-${id}`,
): FactAtom {
  return {
    factId: id,
    entityId,
    predicateSchemaId: schema,
    predicateSchemaVersion: 0,
    value,
    editorialRevision: 1,
    validFromEventId: "event-0",
    validToEventId: "event-2",
    enforcement: "CONSTRAINT",
    sourceSpanId: `span-${id}`,
  };
}

function request(
  atom: FactAtom | RuleAtom,
  profile: SurfaceProjectionRequestV0["profile"],
  semanticRole: SurfaceProjectionRequestV0["semanticRole"],
  overrides: Partial<Omit<SurfaceProjectionRequestV0, "atom" | "profile" | "semanticRole">> = {},
): SurfaceProjectionRequestV0 {
  return {
    requestId: `request-${"factId" in atom ? atom.factId : atom.ruleId}`,
    atom: { atomHash: asHash(atom), atom },
    profile,
    semanticRole,
    principal: "WRITER",
    audience: "PROSE_GENERATOR",
    usage: "MUST_SURFACE",
    surface: "EXPLICIT_ALLOWED",
    beatId: "beat-1",
    atStoryEventId: "event-1",
    provenanceIds: [`provenance-${"factId" in atom ? atom.factId : atom.ruleId}`],
    ...overrides,
  };
}

type AuthorityOptions = {
  readerState?: "UNREVEALED" | "HINTED" | "EXPLICIT";
  knowledgeState?: "KNOWS" | "SUSPECTS" | "BELIEVES_FALSE" | "UNKNOWN";
  believedValue?: FactAtom["value"];
  readLevel?: "NONE" | "OPERATIONAL" | "FULL";
  withHint?: boolean;
  omitDelta?: boolean;
  omitBindingSupport?: boolean;
  earliestExplicitAt?: { kind: "EVENT"; eventId: string } | { kind: "CHAPTER"; chapterNumber: number };
  partialProfileClosure?: boolean;
  omitBeliefEvidence?: boolean;
};

const PROFILE_COMPONENTS = {
  MENTION: ["IDENTITY", "ALIASES"],
  PARTICIPATE: ["IDENTITY", "CURRENT_STATE", "LOCATION", "POV_RELATION", "BEHAVIOR", "VOICE"],
  OPERATE: ["PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY"],
  CONSTRAIN: ["CANON_RULE"],
  FORESHADOW: ["APPROVED_HINTS", "FORBIDDEN_NAMES", "CERTAINTY"],
  REVEAL: ["EXPLICIT_TRUTH", "DISCLOSURE_DELTA"],
} as const;

function projected(text: string, policy: Sha256, span = "span-hint"): ProjectedText<"PROSE_GENERATOR"> {
  return {
    text,
    sourceSpanIds: [span],
    projectionPolicyHash: policy,
    targetAudience: "PROSE_GENERATOR",
    derivationId: "safe-hint-v0",
  };
}

function renderBelievedValue(schemaId: string, value: FactAtom["value"], labels: readonly { entityId: string; label: string }[]): string {
  if (schemaId === "m1.ownership") {
    const ownerEntityId = (value as { ownerEntityId: string }).ownerEntityId;
    return labels.find((label) => label.entityId === ownerEntityId)?.label ?? ownerEntityId;
  }
  if (schemaId === "m1.duration") return `${(value as { amount: number }).amount} ${(value as { unit: string }).unit}`;
  if (schemaId === "m1.ability-limit") {
    const item = value as { abilityId: string; kind: string; amount?: number; unit?: string };
    return [item.abilityId, item.kind, item.amount, item.unit].filter((part) => part !== undefined).join(" ");
  }
  return String(value);
}

function authorityFor(requests: readonly SurfaceProjectionRequestV0[], options: AuthorityOptions = {}) {
  const registry = surfaceProjectionRegistrySnapshotV0();
  const policyPayload = { policyVersion: "projection-policy-v0", audience: requests[0]?.audience ?? "PROSE_GENERATOR" };
  const policyHash = asHash(policyPayload);
  const atoms = requests.map((item) => item.atom.atom);
  const facts = [...new Map(atoms.filter((atom): atom is FactAtom => "factId" in atom).map((atom) => [`${atom.factId}@${atom.editorialRevision}`, atom])).values()];
  const entityIds = new Set(atoms.flatMap((atom) => {
    if ("factId" in atom) {
      const owner = atom.predicateSchemaId === "m1.ownership" && atom.value !== null && typeof atom.value === "object" && !Array.isArray(atom.value)
        ? [(atom.value as { ownerEntityId: string }).ownerEntityId]
        : [];
      const believed = options.believedValue !== null && typeof options.believedValue === "object" && !Array.isArray(options.believedValue) && "ownerEntityId" in options.believedValue
        ? [String(options.believedValue.ownerEntityId)]
        : [];
      return [atom.entityId, ...owner, ...believed];
    }
    return atom.expression.kind === "TEST" && atom.expression.test.subject.kind === "ENTITY"
      ? [atom.expression.test.subject.entityId]
      : ["entity-role-bound"];
  }));
  const labels = [...entityIds].sort().map((entityId) => ({
    entityId,
    label: entityId === "owner-secret" ? "Secret Culprit" : entityId === "owner-believed" ? "Trusted Friend" : `Label ${entityId}`,
    sourceSpanId: `span-label-${entityId}`,
  }));
  const hintFact = facts[0];
  const safeHintPayload = options.withHint && hintFact !== undefined ? {
    hintId: "hint-1",
    factId: hintFact.factId,
    revision: hintFact.editorialRevision,
    modelText: projected("A shadow suggests a hidden constraint.", policyHash),
    forbiddenClaims: [projected("Do not name the hidden owner.", policyHash)],
  } : undefined;
  const safeHints = safeHintPayload === undefined ? [] : [{ revisionRef: revision("hint-1", asHash(safeHintPayload)), payload: safeHintPayload }];
  const safeHintDerivationPayload = { registryVersion: "safe-hint-derivations-v0", derivationIds: ["safe-hint-v0"] };
  const safeHintDerivations = { authorityHash: asHash(safeHintDerivationPayload), ...safeHintDerivationPayload };
  const beliefEvidenceKeys = new Set<string>();
  const beliefEvidence = options.knowledgeState !== "BELIEVES_FALSE" || options.omitBeliefEvidence
    ? []
    : requests.flatMap((item) => {
        const atom = item.atom.atom;
        if (!("factId" in atom) || item.focalizerId === undefined) return [];
        const key = `${item.focalizerId}\u0000${atom.factId}\u0000${item.beatId}\u0000${item.atStoryEventId}`;
        if (beliefEvidenceKeys.has(key)) return [];
        beliefEvidenceKeys.add(key);
        const entry = registry.entries.find((candidate) => candidate.predicateSchemaId === atom.predicateSchemaId)!;
        const evidenceId = `belief-evidence-${atom.factId}-${item.focalizerId}-${item.beatId}`;
        const payload = {
          evidenceId,
          focalizerId: item.focalizerId,
          factId: atom.factId,
          beatId: item.beatId,
          atStoryEventId: item.atStoryEventId,
          predicateSchemaId: entry.predicateSchemaId,
          predicateSchemaVersion: 0 as const,
          believedValueHash: asHash(options.believedValue),
          modelText: {
            text: renderBelievedValue(atom.predicateSchemaId, options.believedValue, labels),
            sourceSpanIds: [`span-${evidenceId}`] as [string],
            projectionPolicyHash: policyHash,
            targetAudience: item.audience,
            derivationId: entry.derivationId,
          },
        };
        return [{ revisionRef: revision(evidenceId, asHash(payload)), payload }];
      });
  const spans = [...new Set([
    ...atoms.map((atom) => atom.sourceSpanId),
    ...labels.map((label) => label.sourceSpanId),
    ...(safeHints.length > 0 ? ["span-hint"] : []),
    ...beliefEvidence.flatMap((evidence) => evidence.payload.modelText.sourceSpanIds),
  ])].sort().map((sourceSpanId) => ({ sourceSpanId, contentHash: asHash({ sourceSpanId }) }));
  const orderedEvents = ["event-0", "event-1", "event-2"].map((eventId, index) => ({ eventId, index }));
  const eventOrder = { revision: revision("event-order", asHash(orderedEvents)), orderedEvents };
  const supportPayload = {
    registryVersion: "validation-support-v0",
    claimSchemas: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: 0 })),
    claimMatchers: registry.entries.map((entry) => ({
      claimSchemaId: entry.claimSchemaId,
      claimSchemaVersion: 0,
      matcherVersion: entry.matcherVersion,
      matcherKinds: ["TYPED_COMPARATOR" as const],
    })),
    expectedStateDeltaSchemas: options.omitDelta ? [] : registry.entries.map((entry) => ({ schemaId: entry.deltaSchemaId, schemaVersion: 0 })),
    supportedBindingSchemaVersions: options.omitBindingSupport ? [] : ["binding-v1"],
    supportedRuleSubjectKinds: ["ENTITY", "ROLE"] as const,
  };
  const validationSupportRegistry = { registryHash: asHash(supportPayload), payload: supportPayload };
  const grantKeys = new Set<string>();
  const grants = requests.flatMap((item) => {
    const atom = item.atom.atom;
    const atomRef = "factId" in atom
      ? { kind: "FACT" as const, factId: atom.factId, revision: atom.editorialRevision }
      : { kind: "RULE" as const, ruleId: atom.ruleId, revision: atom.editorialRevision };
    const key = JSON.stringify([atomRef, item.principal]);
    if (grantKeys.has(key)) return [];
    grantKeys.add(key);
    return [{ atomRef, principal: item.principal, readLevel: options.readLevel ?? "FULL" }];
  });
  const authorAccess = { authorityRevision: revision("author-access"), grants };
  const disclosurePolicies = facts.map((item) => ({
    factId: item.factId,
    ...(options.earliestExplicitAt === undefined ? {} : { earliestExplicitAt: options.earliestExplicitAt }),
    preRevealModes: options.withHint ? ["HINT" as const] : ["NONE" as const],
    allowedHintRefs: safeHints.filter((hint) => hint.payload.factId === item.factId).map((hint) => hint.revisionRef),
    forbiddenAliases: ["canonical secret alias"],
    authorityRevision: revision(`policy-${item.factId}`),
  }));
  const readerDisclosureStates = facts.map((item) => {
    const payload = {
      manuscriptSnapshotRevision: revision("manuscript"),
      factId: item.factId,
      state: options.readerState ?? "EXPLICIT",
      evidenceSpanRefs: [],
    };
    return { readerStateRevision: revision(`reader-state-${item.factId}`, asHash(payload)), payload };
  });
  const characterKnowledge = requests.flatMap((item) => {
    const atom = item.atom.atom;
    if (!("factId" in atom) || item.focalizerId === undefined) return [];
    const state = options.knowledgeState ?? "KNOWS";
    return [{
      focalizerId: item.focalizerId,
      factId: atom.factId,
      beatIds: [item.beatId] as [string],
      state,
      ...(state === "BELIEVES_FALSE" ? { believedValue: options.believedValue } : {}),
      authorityRevision: revision(`knowledge-${atom.factId}`),
    }];
  });
  const ruleBindings = requests.flatMap((item) => {
    const atom = item.atom.atom;
    if ("factId" in atom || atom.expression.kind !== "TEST" || atom.expression.test.subject.kind !== "ROLE") return [];
    return [{
      ruleRef: { kind: "RULE" as const, ruleId: atom.ruleId, revision: atom.editorialRevision },
      beatId: item.beatId,
      atStoryEventId: item.atStoryEventId,
      eventOrderSnapshotRevision: eventOrder.revision,
      roleBindings: { [atom.expression.test.subject.roleId]: "entity-role-bound" },
      bindingSchemaVersion: "binding-v1",
    }];
  });
  const atomRefs = requests.map((item) => {
    const atom = item.atom.atom;
    const ref = "factId" in atom
      ? { kind: "FACT" as const, factId: atom.factId, revision: atom.editorialRevision }
      : { kind: "RULE" as const, ruleId: atom.ruleId, revision: atom.editorialRevision };
    const predicateSchemaId = "factId" in atom
      ? atom.predicateSchemaId
      : atom.expression.kind === "TEST" ? atom.expression.test.predicateSchemaId : undefined;
    const entry = registry.entries.find((candidate) => candidate.predicateSchemaId === predicateSchemaId);
    return { ref, entry };
  });
  const closureKeys = new Set<string>();
  const profileClosures = requests.flatMap((item) => {
    const atom = item.atom.atom;
    const atomRef = "factId" in atom
      ? { kind: "FACT" as const, factId: atom.factId, revision: atom.editorialRevision }
      : { kind: "RULE" as const, ruleId: atom.ruleId, revision: atom.editorialRevision };
    const key = JSON.stringify([atomRef, item.profile]);
    if (closureKeys.has(key)) return [];
    closureKeys.add(key);
    const components = options.partialProfileClosure ? [] : PROFILE_COMPONENTS[item.profile];
    const coverage = components.flatMap((component) => {
      const refs = atomRefs.filter(({ entry }) => entry?.supportedClosureComponents.includes(component)).map(({ ref }) => ref)
        .sort((left, right) => JSON.stringify(left) === JSON.stringify(atomRef) ? -1 : JSON.stringify(right) === JSON.stringify(atomRef) ? 1 : 0)
        .slice(0, 1);
      return refs.length === 0 ? [] : [{ component, atomRefs: refs }];
    });
    const payload = {
      targetAtomRef: atomRef,
      profile: item.profile,
      closureVersion: "profile-closure-v0" as const,
      coverage,
    };
    return [{ closureHash: asHash(payload), payload }];
  });
  return {
    expectedRequestSetHash: asHash({
      schemaVersion: "surface-projector-v0",
      requests: [...requests].sort((left, right) => canonicalJsonStringify(left as never) < canonicalJsonStringify(right as never) ? -1 : canonicalJsonStringify(left as never) > canonicalJsonStringify(right as never) ? 1 : 0),
    }),
    registry,
    expectedRegistryHash: registry.registryHash,
    projectionPolicy: { policyHash, payload: policyPayload },
    expectedProjectionPolicyHash: policyHash,
    sourceSpans: { authorityHash: asHash(spans), spans },
    expectedSourceSpanAuthorityHash: asHash(spans),
    entityLabels: { authorityHash: asHash(labels), labels },
    expectedEntityLabelAuthorityHash: asHash(labels),
    eventOrder,
    expectedEventOrderRevision: eventOrder.revision,
    validationSupportRegistry,
    expectedValidationSupportRegistryHash: validationSupportRegistry.registryHash,
    authorAccess,
    expectedAuthorAccessHash: asHash(authorAccess),
    disclosurePolicies,
    expectedDisclosureAuthorityHash: asHash(disclosurePolicies),
    readerDisclosureStates,
    expectedReaderStateAuthorityHash: asHash(readerDisclosureStates),
    characterKnowledge,
    expectedKnowledgeAuthorityHash: asHash(characterKnowledge),
    beliefEvidence,
    expectedBeliefEvidenceAuthorityHash: asHash(beliefEvidence),
    safeHints,
    expectedSafeHintAuthorityHash: asHash(safeHints),
    safeHintDerivations,
    expectedSafeHintDerivationAuthorityHash: safeHintDerivations.authorityHash,
    ruleBindings,
    expectedRuleBindingAuthorityHash: asHash(ruleBindings),
    profileClosures,
    expectedProfileClosureAuthorityHash: asHash(profileClosures),
  };
}

function run(requests: readonly SurfaceProjectionRequestV0[], options: AuthorityOptions = {}) {
  const requestSet = { schemaVersion: "surface-projector-v0", requests };
  const authority = authorityFor(requests, options);
  const authorityHash = asHash(authority);
  return { requestSet, authority, authorityHash, result: surfaceProjectorV0(requestSet, authority, authorityHash) };
}

function invoke(requests: readonly SurfaceProjectionRequestV0[], authority: ReturnType<typeof authorityFor>) {
  return surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests }, authority, asHash(authority));
}

function expectCode(action: () => unknown, code: string): void {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe("surfaceProjectorV0", () => {
  it("projects and verifies the exact empty request universe", () => {
    const requestSet = { schemaVersion: "surface-projector-v0" as const, requests: [] };
    const authority = authorityFor([]);
    const authorityHash = asHash(authority);
    const result = surfaceProjectorV0(requestSet, authority, authorityHash);
    expect(result.payload.projections).toEqual([]);
    expect(result.payload.disclosureObligations).toEqual([]);
    expect(verifySurfaceProjectionResultV0(result, requestSet, authority, authorityHash)).toEqual(result);
  });

  it("requires exact disclosure policy and reader authority for every Fact projection", () => {
    const scalar = fact("fact-public-scalar", "m1.scalar.number", 10, "entity-public-scalar");
    const requests = [request(scalar, "CONSTRAIN", "SCALAR_MEASURE", {
      usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED",
    })];
    expect(run(requests).result.payload.projections).toHaveLength(1);

    const missing = authorityFor(requests);
    missing.disclosurePolicies = [];
    missing.expectedDisclosureAuthorityHash = asHash([]);
    missing.readerDisclosureStates = [];
    missing.expectedReaderStateAuthorityHash = asHash([]);
    expectCode(() => invoke(requests, missing), "DISCLOSURE_COVERAGE_UNAVAILABLE");

    const wrongPolicy = authorityFor(requests);
    wrongPolicy.disclosurePolicies[0]!.factId = "fact-other";
    wrongPolicy.expectedDisclosureAuthorityHash = asHash(wrongPolicy.disclosurePolicies);
    expectCode(() => invoke(requests, wrongPolicy), "DISCLOSURE_COVERAGE_UNAVAILABLE");

    const staleReader = authorityFor(requests);
    staleReader.readerDisclosureStates[0]!.payload.state = "HINTED";
    expectCode(() => invoke(requests, staleReader), "STALE_CONTEXT");
  });

  it("derives one immutable registry truth with executable, unit-exact comparators", () => {
    const first = surfaceProjectionRegistrySnapshotV0();
    const second = surfaceProjectionRegistrySnapshotV0();
    expect(first).toEqual(second);
    expect(canonicalJsonStringify(first as never)).toBe(canonicalJsonStringify(second as never));
    expect(first.registryHash).toBe("sha256:f331d7ba2f8f33d3bfbb15897c951ca1239130bd4d307f5e2b8b8f0b93cb98a2");
    expect(first.entries.map((entry) => entry.predicateSchemaId)).toEqual([
      "m1.scalar.number", "m1.duration", "m1.enum.status", "m1.ownership", "m1.ability-limit",
    ]);
    expect(first.entries.every((entry) => entry.supportedProfiles.length === 0)).toBe(true);
    expect(first.entries.every((entry) => [entry.parserVersion, entry.rendererVersion, entry.forbiddenVersion, entry.comparatorVersion, entry.matcherVersion].every((value) => value.endsWith(".v0")))).toBe(true);
    expect(first.entries.every((entry) => entry.behaviorManifestHash === surfaceProjectionBehaviorFingerprintV0(entry.predicateSchemaId))).toBe(true);
    const fingerprintScript = fileURLToPath(new URL("../../scripts/verify-surface-projector-source-fingerprint.mjs", import.meta.url));
    const fingerprintChecks = JSON.parse(execFileSync(process.execPath, [fingerprintScript, "--self-check"], { encoding: "utf8" })) as {
      baseline: string;
      probeDigests: Record<string, string>;
      graphProbe: string;
      graphDigest: string;
      graphProbeDiscovered: boolean;
      publicCoreEntrypointDiscovered: boolean;
      workingDivergenceRejected: boolean;
      fingerprintModuleDivergenceRejected: boolean;
      distMutationRejected: boolean;
      distMissingRejected: boolean;
      selfInitializerNormalized: boolean;
      stagedModuleRejected: boolean;
      markerBeforeRealRejected: boolean;
      changedExportRejected: boolean;
      alternateInitializerRejected: boolean;
      extraHashLiteralRejected: boolean;
    };
    const computedSourceSet = fingerprintChecks.baseline;
    expect(computedSourceSet).toBe(SURFACE_PROJECTOR_SOURCE_SET_DIGEST_V0);
    for (const probe of [
      "packages/writing-contracts/src/index.ts",
      "packages/writing-contracts/src/milestone1-projection-perimeter.ts",
      "packages/writing-contracts/src/milestone1-surface-projection.ts",
      "packages/writing-core/tsconfig.json",
    ]) {
      expect(fingerprintChecks.probeDigests[probe]).not.toBe(computedSourceSet);
    }
    const reachable = execFileSync(process.execPath, [fingerprintScript, "--list"], { encoding: "utf8" }).trim().split(/\r?\n/);
    expect(reachable).toContain("packages/writing-contracts/src/state.ts");
    expect(reachable).toContain("packages/writing-core/src/context/canonical-json.ts");
    expect(reachable).toContain("packages/writing-core/src/index.ts");
    expect(reachable).toContain("packages/writing-core/tsconfig.json");
    expect(fingerprintChecks.graphDigest).not.toBe(computedSourceSet);
    expect(fingerprintChecks.graphProbeDiscovered).toBe(true);
    expect(fingerprintChecks.publicCoreEntrypointDiscovered).toBe(true);
    expect(fingerprintChecks.workingDivergenceRejected).toBe(true);
    expect(fingerprintChecks.fingerprintModuleDivergenceRejected).toBe(true);
    expect(fingerprintChecks.distMutationRejected).toBe(true);
    expect(fingerprintChecks.distMissingRejected).toBe(true);
    expect(fingerprintChecks.selfInitializerNormalized).toBe(true);
    expect(fingerprintChecks.stagedModuleRejected).toBe(true);
    expect(fingerprintChecks.markerBeforeRealRejected).toBe(true);
    expect(fingerprintChecks.changedExportRejected).toBe(true);
    expect(fingerprintChecks.alternateInitializerRejected).toBe(true);
    expect(fingerprintChecks.extraHashLiteralRejected).toBe(true);
    const durationFingerprint = surfaceProjectionBehaviorFingerprintV0("m1.duration");
    expect(surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      render: (value) => (value as { amount: number; unit: string }).unit === "HOUR"
        ? `${(value as { amount: number }).amount * 60} MINUTE`
        : `${(value as { amount: number }).amount} ${(value as { unit: string }).unit}`,
    })).not.toBe(durationFingerprint);
    expect(surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      instruction: () => "Preserve one space.",
    })).not.toBe(surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      instruction: () => "Preserve  one space.",
    }));
    expect(surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      runtimeArtifacts: { canonicalSerializer: (value: unknown) => JSON.stringify(value) },
    })).not.toBe(durationFingerprint);
    expect(surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      runtimeArtifacts: { schemaDslIdentity: { type: "mutated-duration-schema" } },
    })).not.toBe(durationFingerprint);
    expect(compareSurfacePredicateValuesV0("m1.scalar.number", 0, 2, 2)).toBe(0);
    expect(compareSurfacePredicateValuesV0("m1.scalar.number", 0, 10, 2)).toBe(1);
    expect(compareSurfacePredicateValuesV0("m1.duration", 0, { amount: 60, unit: "MINUTE" }, { amount: 1, unit: "HOUR" })).not.toBe(0);
    expect(canonicalizeSurfaceRuleOperandV0("m1.enum.status", 0, "IN", ["UNKNOWN", "ACTIVE"])).toEqual(["ACTIVE", "UNKNOWN"]);
    const ownershipSet = Array.from({ length: 3_000 }, (_unused, index) => ({ ownerEntityId: `owner-${String(2_999 - index).padStart(4, "0")}` }));
    const canonicalOwnershipSet = canonicalizeSurfaceRuleOperandV0("m1.ownership", 0, "IN", ownershipSet) as readonly { ownerEntityId: string }[];
    expect(canonicalOwnershipSet[0]!.ownerEntityId).toBe("owner-0000");
    expect(canonicalOwnershipSet.at(-1)!.ownerEntityId).toBe("owner-2999");
    let comparatorAccessorCalls = 0;
    const comparatorAccessor = Object.defineProperty({}, "ownerEntityId", { enumerable: true, get: () => { comparatorAccessorCalls += 1; return "owner"; } });
    expectCode(() => compareSurfacePredicateValuesV0("m1.ownership", 0, comparatorAccessor, { ownerEntityId: "owner" }), "CONTEXT_WORK_LIMIT");
    expect(comparatorAccessorCalls).toBe(0);
    expect(() => compareSurfacePredicateValuesV0("m1.ability-limit", 0, { abilityId: "x", kind: "COOLDOWN", amount: 1 }, { abilityId: "x", kind: "PROHIBITED" })).toThrow();
    expect(() => compareSurfacePredicateValuesV0("m1.ownership", 0, { ownerEntityId: " owner " }, { ownerEntityId: "owner" })).toThrow();
    expect(Object.isFrozen(first.entries[0])).toBe(true);
  });

  it("projects built-in families only when real atom coverage closes the requested profile", () => {
    const requests = [
      request(fact("scalar", "m1.scalar.number", 4), "CONSTRAIN", "SCALAR_MEASURE", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" }),
      request(fact("duration", "m1.duration", { amount: 2, unit: "HOUR" }), "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" }),
      request(fact("status", "m1.enum.status", "ACTIVE"), "REVEAL", "STATUS"),
      request(fact("owner", "m1.ownership", { ownerEntityId: "owner-believed" }), "MENTION", "OWNERSHIP"),
      request(fact("ability", "m1.ability-limit", { abilityId: "blink", kind: "COOLDOWN", amount: 3, unit: "MINUTE" }), "CONSTRAIN", "ABILITY_LIMIT", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" }),
    ];
    const { result } = run(requests);
    expect(result.payload.projections).toHaveLength(5);
    expect(result.payload.projections.every((item) => item.projection.modelPayload.instruction.targetAudience === "PROSE_GENERATOR")).toBe(true);
    expect(Object.isFrozen(result.payload.projections[0]!.projection.modelPayload)).toBe(true);
    const auditAtom = fact("audit-status", "m1.enum.status", "ACTIVE");
    const auditRequest = request(auditAtom, "CONSTRAIN", "STATUS", { principal: "AUDITOR", audience: "AUDITOR", usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" });
    expect(run([auditRequest]).result.payload.projections[0]!.projection.modelPayload.value?.targetAudience).toBe("AUDITOR");
    expectCode(() => run([request(auditAtom, "PARTICIPATE", "STATUS")]), "UNSUPPORTED_CANON_CONSTRAINT");
    const unsupportedOperate = request(fact("operate-ability", "m1.ability-limit", { abilityId: "blink", kind: "COST", amount: 3 }), "OPERATE", "ABILITY_LIMIT");
    expectCode(() => run([unsupportedOperate]), "UNSUPPORTED_CANON_CONSTRAINT");
    const patchworkInputs = [
      unsupportedOperate,
      request(fact("patch-cost", "m1.scalar.number", 3), "CONSTRAIN", "SCALAR_MEASURE", { usage: "MUST_CONSTRAIN" }),
      request(fact("patch-duration", "m1.duration", { amount: 7, unit: "DAY" }), "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN" }),
      request(fact("patch-status", "m1.enum.status", "ACTIVE"), "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN" }),
    ];
    const patchworkAuthority = authorityFor(patchworkInputs);
    const operateClosure = patchworkAuthority.profileClosures.find((proof) => proof.payload.profile === "OPERATE")!;
    const patchRefs = patchworkInputs.slice(1).map((item) => item.atom.atom).map((atom) => ({ kind: "FACT" as const, factId: (atom as FactAtom).factId, revision: atom.editorialRevision }));
    for (const coverage of operateClosure.payload.coverage) {
      if (coverage.component === "COST" || coverage.component === "EFFECT") coverage.atomRefs = [patchRefs[0]!];
      if (coverage.component === "DURATION") coverage.atomRefs = [patchRefs[1]!];
      if (coverage.component === "CURRENT_AVAILABILITY") coverage.atomRefs = [patchRefs[2]!];
    }
    operateClosure.closureHash = asHash(operateClosure.payload);
    patchworkAuthority.expectedProfileClosureAuthorityHash = asHash(patchworkAuthority.profileClosures);
    expectCode(() => invoke(patchworkInputs, patchworkAuthority), "UNSUPPORTED_CANON_CONSTRAINT");
    const relationTarget = request(fact("relation-target", "m1.ownership", { ownerEntityId: "owner-believed" }, "shared-relation-entity"), "MENTION", "OWNERSHIP");
    const relationForeign = request(fact("relation-foreign", "m1.ownership", { ownerEntityId: "owner-secret" }, "shared-relation-entity"), "CONSTRAIN", "OWNERSHIP", { usage: "MUST_CONSTRAIN" });
    const relationAuthority = authorityFor([relationTarget, relationForeign]);
    const relationClosure = relationAuthority.profileClosures.find((proof) => proof.payload.targetAtomRef.kind === "FACT" && proof.payload.targetAtomRef.factId === "relation-target")!;
    relationClosure.payload.coverage.find((coverage) => coverage.component === "ALIASES")!.atomRefs = [{ kind: "FACT", factId: "relation-foreign", revision: 1 }];
    relationClosure.closureHash = asHash(relationClosure.payload);
    relationAuthority.expectedProfileClosureAuthorityHash = asHash(relationAuthority.profileClosures);
    expectCode(() => invoke([relationTarget, relationForeign], relationAuthority), "UNSUPPORTED_CANON_CONSTRAINT");
    const scopedTarget = request(fact("scope-target", "m1.ability-limit", { abilityId: "blink", kind: "COST", amount: 3 }, "shared-ability-entity"), "OPERATE", "ABILITY_LIMIT");
    const scopedForeign = request(fact("scope-foreign", "m1.ability-limit", { abilityId: "blink", kind: "COST", amount: 3 }, "shared-ability-entity"), "CONSTRAIN", "ABILITY_LIMIT", { beatId: "beat-2", usage: "MUST_CONSTRAIN" });
    const scopeAuthority = authorityFor([scopedTarget, scopedForeign]);
    const scopeClosure = scopeAuthority.profileClosures.find((proof) => proof.payload.targetAtomRef.kind === "FACT" && proof.payload.targetAtomRef.factId === "scope-target")!;
    scopeClosure.payload.coverage.find((coverage) => coverage.component === "COST")!.atomRefs = [{ kind: "FACT", factId: "scope-foreign", revision: 1 }];
    scopeClosure.closureHash = asHash(scopeClosure.payload);
    scopeAuthority.expectedProfileClosureAuthorityHash = asHash(scopeAuthority.profileClosures);
    expectCode(() => invoke([scopedTarget, scopedForeign], scopeAuthority), "UNSUPPORTED_CANON_CONSTRAINT");

    const costPatchwork = Array.from({ length: 8 }, (_unused, index) => request(
      fact(`cost-kind-${index}`, "m1.ability-limit", { abilityId: "blink", kind: "COST", amount: index + 1 }, "shared-ability-entity"),
      index === 0 ? "OPERATE" : "CONSTRAIN",
      "ABILITY_LIMIT",
      { requestId: `cost-kind-request-${index}`, usage: "MUST_CONSTRAIN" },
    ));
    const costPatchworkAuthority = authorityFor(costPatchwork);
    const costClosure = costPatchworkAuthority.profileClosures.find((proof) => proof.payload.profile === "OPERATE")!;
    costClosure.payload.coverage.forEach((coverage, index) => {
      coverage.atomRefs = [{ kind: "FACT", factId: `cost-kind-${index + 1}`, revision: 1 }];
    });
    costClosure.closureHash = asHash(costClosure.payload);
    costPatchworkAuthority.expectedProfileClosureAuthorityHash = asHash(costPatchworkAuthority.profileClosures);
    expectCode(() => invoke(costPatchwork, costPatchworkAuthority), "UNSUPPORTED_CANON_CONSTRAINT");

    const ownershipTarget = request(fact("ownership-target", "m1.ownership", { ownerEntityId: "owner-believed" }, "ownership-entity"), "MENTION", "OWNERSHIP");
    const ownershipExistsRule: RuleAtom = {
      ruleId: "ownership-exists-evidence",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "ownership-entity" }, predicateSchemaId: "m1.ownership", predicateSchemaVersion: 0, operator: "EXISTS" } },
      sourceSpanId: "span-ownership-exists-evidence", editorialRevision: 1, enforcement: "CONSTRAINT",
    };
    const ownershipExistsRequest = request(ownershipExistsRule, "CONSTRAIN", "OWNERSHIP", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" });
    const ownershipExistsAuthority = authorityFor([ownershipTarget, ownershipExistsRequest]);
    const ownershipClosure = ownershipExistsAuthority.profileClosures.find((proof) => proof.payload.profile === "MENTION")!;
    ownershipClosure.payload.coverage[0]!.atomRefs = [{ kind: "RULE", ruleId: ownershipExistsRule.ruleId, revision: 1 }];
    ownershipClosure.closureHash = asHash(ownershipClosure.payload);
    ownershipExistsAuthority.expectedProfileClosureAuthorityHash = asHash(ownershipExistsAuthority.profileClosures);
    expectCode(() => invoke([ownershipTarget, ownershipExistsRequest], ownershipExistsAuthority), "UNSUPPORTED_CANON_CONSTRAINT");
  });

  it("supports only TEST roots, allowed operators, and pinned ENTITY/ROLE bindings", () => {
    const entityRule: RuleAtom = {
      ruleId: "rule-entity",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "entity-rule" }, predicateSchemaId: "m1.duration", predicateSchemaVersion: 0, operator: "EXISTS" } },
      sourceSpanId: "span-rule-entity", editorialRevision: 1, enforcement: "CONSTRAINT",
    };
    expect(run([request(entityRule, "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]).result.payload.projections[0]!.projection.modelPayload.value?.text).toBe("exists");
    const secretSubjectRule = clone(entityRule);
    if (secretSubjectRule.expression.kind === "TEST" && secretSubjectRule.expression.test.subject.kind === "ENTITY") secretSubjectRule.expression.test.subject.entityId = "owner-secret";
    secretSubjectRule.ruleId = "rule-secret-subject";
    const secretSubjectProjection = run([request(secretSubjectRule, "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]).result;
    expect(JSON.stringify(secretSubjectProjection)).not.toContain("Secret Culprit");
    const ownershipExists: RuleAtom = {
      ...entityRule,
      ruleId: "rule-ownership-exists",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "owner-secret" }, predicateSchemaId: "m1.ownership", predicateSchemaVersion: 0, operator: "EXISTS" } },
    };
    const operationalExists = run([request(ownershipExists, "CONSTRAIN", "OWNERSHIP", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })], { readLevel: "OPERATIONAL" }).result;
    expect(operationalExists.payload.projections[0]!.projection.modelPayload.instruction.text).toContain("OWNERSHIP");
    expect(JSON.stringify(operationalExists)).not.toContain("Secret Culprit");
    expect(JSON.stringify(operationalExists)).not.toContain(":null");
    const rangeRule: RuleAtom = {
      ...entityRule,
      ruleId: "rule-range",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "entity-rule" }, predicateSchemaId: "m1.duration", predicateSchemaVersion: 0, operator: "RANGE", expected: [{ amount: 1, unit: "HOUR" }, { amount: 2, unit: "HOUR" }] } },
    };
    expectCode(() => run([request(rangeRule, "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_PROJECTION");
    const crossUnitRange = clone(rangeRule);
    if (crossUnitRange.expression.kind === "TEST") crossUnitRange.expression.test.expected = [{ amount: 1, unit: "HOUR" }, { amount: 2, unit: "MINUTE" }];
    expectCode(() => run([request(crossUnitRange, "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_CANON_CONSTRAINT");
    const inRule: RuleAtom = {
      ...entityRule,
      ruleId: "rule-in",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "entity-rule" }, predicateSchemaId: "m1.enum.status", predicateSchemaVersion: 0, operator: "IN", expected: ["ACTIVE", "UNKNOWN"] } },
    };
    expectCode(() => run([request(inRule, "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_PROJECTION");
    const duplicateIn = clone(inRule);
    if (duplicateIn.expression.kind === "TEST") duplicateIn.expression.test.expected = ["ACTIVE", "ACTIVE"];
    expectCode(() => run([request(duplicateIn, "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_CANON_CONSTRAINT");

    const roleRule: RuleAtom = {
      ...entityRule,
      ruleId: "rule-role",
      expression: { kind: "TEST", test: { subject: { kind: "ROLE", roleId: "owner" }, predicateSchemaId: "m1.enum.status", predicateSchemaVersion: 0, operator: "EXISTS" } },
    };
    const roleRequest = request(roleRule, "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" });
    expect(run([roleRequest]).result.payload.projections).toHaveLength(1);
    expectCode(() => invoke([roleRequest], authorityFor([roleRequest], { omitBindingSupport: true })), "UNSUPPORTED_CANON_CONSTRAINT");

    const unsupported = clone(roleRule);
    if (unsupported.expression.kind === "TEST") unsupported.expression.test.operator = "RANGE";
    expectCode(() => run([request(unsupported, "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_CANON_CONSTRAINT");
    const composite: RuleAtom = { ...entityRule, ruleId: "rule-all", expression: { kind: "ALL", items: [entityRule.expression] } };
    expectCode(() => run([request(composite, "CONSTRAIN", "DURATION", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_CANON_CONSTRAINT");
    const secretRule: RuleAtom = {
      ...entityRule,
      ruleId: "rule-secret-owner",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: "entity-rule" }, predicateSchemaId: "m1.ownership", predicateSchemaVersion: 0, operator: "EQ", expected: { ownerEntityId: "owner-secret" } } },
    };
    expectCode(() => run([request(secretRule, "CONSTRAIN", "OWNERSHIP", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" })]), "UNSUPPORTED_PROJECTION");
  });

  it("keeps author access, disclosure, POV knowledge, and usage policy independent", () => {
    const atom = fact("axes", "m1.duration", { amount: 7, unit: "DAY" });
    const item = request(atom, "CONSTRAIN", "DURATION", { focalizerId: "character-1", usage: "MUST_CONSTRAIN" });
    expect(run([item], { knowledgeState: "KNOWS" }).result.payload.projections).toHaveLength(1);
    expectCode(() => run([item], { readLevel: "NONE", knowledgeState: "KNOWS" }), "UNSUPPORTED_PROJECTION");
    const operationalItem = request(atom, "CONSTRAIN", "DURATION", { focalizerId: "character-1", usage: "MUST_CONSTRAIN", surface: "EXPLICIT_ALLOWED" });
    const operational = run([operationalItem], { readLevel: "OPERATIONAL", knowledgeState: "KNOWS" }).result.payload.projections[0]!.projection;
    expect(operational.writerView).toBe("OPERATIONAL_ONLY");
    expect(operational.surface).toBe("EXPLICIT_ALLOWED");
    expect(operational.modelPayload.value?.text).toBe("7 DAY");
    expect(operational.modelPayload.instruction.text).toContain("7 DAY");
    const missingKnowledge = authorityFor([item]);
    missingKnowledge.characterKnowledge = [];
    missingKnowledge.expectedKnowledgeAuthorityHash = asHash([]);
    expectCode(() => invoke([item], missingKnowledge), "POV_COVERAGE_UNAVAILABLE");
    const missingDisclosure = authorityFor([item], { knowledgeState: "KNOWS" });
    missingDisclosure.disclosurePolicies = [];
    missingDisclosure.expectedDisclosureAuthorityHash = asHash([]);
    expectCode(() => invoke([item], missingDisclosure), "DISCLOSURE_COVERAGE_UNAVAILABLE");
    const staleReader = authorityFor([item], { knowledgeState: "KNOWS" });
    staleReader.readerDisclosureStates[0]!.payload.state = "HINTED";
    staleReader.expectedReaderStateAuthorityHash = asHash(staleReader.readerDisclosureStates);
    expectCode(() => invoke([item], staleReader), "STALE_CONTEXT");

    const pinned = authorityFor([item], { knowledgeState: "KNOWS" });
    const pinnedRoot = asHash(pinned);
    const repinnedByCaller = clone(pinned);
    repinnedByCaller.entityLabels.labels[0]!.label = "Caller-chosen secret label";
    repinnedByCaller.entityLabels.authorityHash = asHash(repinnedByCaller.entityLabels.labels);
    repinnedByCaller.expectedEntityLabelAuthorityHash = repinnedByCaller.entityLabels.authorityHash;
    expectCode(() => surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests: [item] }, repinnedByCaller, pinnedRoot), "STALE_CONTEXT");
    const invented = clone(item);
    if ("factId" in invented.atom.atom) invented.atom.atom.value = "INACTIVE";
    invented.atom.atomHash = asHash(invented.atom.atom);
    expectCode(() => surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests: [invented] }, pinned, pinnedRoot), "STALE_CONTEXT");
    const driftedRegistry = clone(pinned);
    driftedRegistry.registry.entries[0]!.parserVersion = "parser.m1.scalar.number.v1";
    const driftedRegistryPayload = {
      registryVersion: driftedRegistry.registry.registryVersion,
      entries: driftedRegistry.registry.entries,
      validationCoverage: driftedRegistry.registry.validationCoverage,
    };
    driftedRegistry.registry.registryHash = asHash(driftedRegistryPayload);
    driftedRegistry.expectedRegistryHash = driftedRegistry.registry.registryHash;
    expectCode(() => invoke([item], driftedRegistry), "STALE_CONTEXT");
    const driftedBehavior = clone(pinned);
    driftedBehavior.registry.entries[1]!.behaviorManifestHash = surfaceProjectionBehaviorFingerprintV0("m1.duration", {
      render: (value) => (value as { amount: number; unit: string }).unit === "HOUR"
        ? `${(value as { amount: number }).amount * 60} MINUTE`
        : `${(value as { amount: number }).amount} ${(value as { unit: string }).unit}`,
    });
    driftedBehavior.registry.registryHash = asHash({
      registryVersion: driftedBehavior.registry.registryVersion,
      entries: driftedBehavior.registry.entries,
      validationCoverage: driftedBehavior.registry.validationCoverage,
    });
    driftedBehavior.expectedRegistryHash = driftedBehavior.registry.registryHash;
    expectCode(() => invoke([item], driftedBehavior), "STALE_CONTEXT");
  });

  it("allows future facts only through an approved hint or opaque constraint", () => {
    const atom = fact("future", "m1.ownership", { ownerEntityId: "owner-secret" });
    const hintRequest = request(atom, "FORESHADOW", "OWNERSHIP", { surface: "HINT_ONLY" });
    const hinted = run([hintRequest], { readerState: "UNREVEALED", withHint: true }).result.payload.projections[0]!.projection;
    expect(hinted.surfaceEvidence.kind).toBe("APPROVED_HINT");
    expect(JSON.stringify(hinted)).not.toContain("Secret Culprit");
    expect(JSON.stringify(hinted)).not.toContain("Label entity-future");
    expectCode(() => run([hintRequest], { readerState: "UNREVEALED" }), "UNSUPPORTED_PROJECTION");
    const opaqueRequest = request(atom, "CONSTRAIN", "OWNERSHIP", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" });
    const opaque = run([opaqueRequest], { readerState: "UNREVEALED" }).result.payload.projections[0]!.projection;
    expect(opaque.writerView).toBe("OPAQUE_CONSTRAINT");
    expect(JSON.stringify(opaque)).not.toContain("Secret Culprit");
    expect(JSON.stringify(opaque)).not.toContain("Label entity-future");
    expect(JSON.stringify(opaque)).not.toContain("canonical secret alias");

    const staleHintAuthority = authorityFor([hintRequest], { readerState: "UNREVEALED", withHint: true });
    staleHintAuthority.safeHints[0]!.revisionRef = { ...staleHintAuthority.safeHints[0]!.revisionRef, revision: "r2" };
    staleHintAuthority.expectedSafeHintAuthorityHash = asHash(staleHintAuthority.safeHints);
    expectCode(() => invoke([hintRequest], staleHintAuthority), "UNSUPPORTED_PROJECTION");
    const stalePinnedHintAuthority = authorityFor([hintRequest], { readerState: "UNREVEALED", withHint: true });
    stalePinnedHintAuthority.safeHints[0]!.payload.modelText.text = "Changed after the external pin.";
    expectCode(() => invoke([hintRequest], stalePinnedHintAuthority), "STALE_CONTEXT");
    const malformedHintAuthority = authorityFor([hintRequest], { readerState: "UNREVEALED", withHint: true });
    (malformedHintAuthority.safeHints[0]!.payload as unknown as Record<string, unknown>).rawCanonicalProse = "not a SafeHint field";
    expectCode(() => invoke([hintRequest], malformedHintAuthority), "UNSUPPORTED_CANON_CONSTRAINT");
    const unknownDerivation = authorityFor([hintRequest], { readerState: "UNREVEALED", withHint: true });
    unknownDerivation.safeHints[0]!.payload.modelText.derivationId = "caller-invented-hint-derivation";
    unknownDerivation.safeHints[0]!.revisionRef = revision("hint-1", asHash(unknownDerivation.safeHints[0]!.payload));
    unknownDerivation.disclosurePolicies[0]!.allowedHintRefs = [unknownDerivation.safeHints[0]!.revisionRef];
    unknownDerivation.expectedSafeHintAuthorityHash = asHash(unknownDerivation.safeHints);
    unknownDerivation.expectedDisclosureAuthorityHash = asHash(unknownDerivation.disclosurePolicies);
    expectCode(() => invoke([hintRequest], unknownDerivation), "PROJECTION_PERIMETER_VIOLATION");

    const hintOrder = authorityFor([hintRequest], { readerState: "UNREVEALED", withHint: true });
    const secondPayload = {
      ...clone(hintOrder.safeHints[0]!.payload),
      hintId: "hint-2",
      modelText: projected("A second shadow preserves the hidden constraint.", hintOrder.projectionPolicy.policyHash),
      forbiddenClaims: [projected("Do not identify the hidden owner.", hintOrder.projectionPolicy.policyHash)],
    };
    const secondPin = { revisionRef: revision("hint-2", asHash(secondPayload)), payload: secondPayload };
    hintOrder.safeHints.push(secondPin);
    hintOrder.disclosurePolicies[0]!.allowedHintRefs.push(secondPin.revisionRef);
    hintOrder.expectedSafeHintAuthorityHash = asHash(hintOrder.safeHints);
    hintOrder.expectedDisclosureAuthorityHash = asHash(hintOrder.disclosurePolicies);
    const forward = invoke([hintRequest], hintOrder);
    hintOrder.safeHints.reverse();
    hintOrder.disclosurePolicies[0]!.allowedHintRefs.reverse();
    hintOrder.expectedSafeHintAuthorityHash = asHash(hintOrder.safeHints);
    hintOrder.expectedDisclosureAuthorityHash = asHash(hintOrder.disclosurePolicies);
    const reverse = invoke([hintRequest], hintOrder);
    expect(forward.payload.projections).toEqual(reverse.payload.projections);
  });

  it("projects BELIEVES_FALSE only as the pinned belief and never canonical truth", () => {
    const atom = fact("belief", "m1.ownership", { ownerEntityId: "owner-secret" });
    const item = request(atom, "CONSTRAIN", "OWNERSHIP", { focalizerId: "character-1", usage: "MUST_CONSTRAIN" });
    for (const readLevel of ["FULL", "OPERATIONAL"] as const) {
      for (const readerState of ["UNREVEALED", "HINTED", "EXPLICIT"] as const) {
        const { result } = run([item], { readLevel, readerState, knowledgeState: "BELIEVES_FALSE", believedValue: { ownerEntityId: "owner-believed" } });
        const projection = result.payload.projections[0]!.projection;
        const serialized = JSON.stringify(projection);
        expect(serialized).toContain("Trusted Friend");
        expect(serialized).not.toContain("Secret Culprit");
        expect(serialized).not.toContain("owner-secret");
        expect(projection.modelPayload.value?.sourceSpanIds).toEqual(["span-belief-evidence-belief-character-1-beat-1"]);
        expect(projection.modelPayload.instruction.sourceSpanIds).toEqual(["span-belief-evidence-belief-character-1-beat-1"]);
        expect(Object.values(projection.modelPayload).every((leaf) => leaf.sourceSpanIds.every((span) => span === "span-belief-evidence-belief-character-1-beat-1"))).toBe(true);
        expect(projection.knowledgeByScope[0]!.believedValue?.sourceSpanIds).toEqual(["span-belief-evidence-belief-character-1-beat-1"]);
        expect(projection.writerView).toBe(readLevel === "FULL" ? "FULL_VALUE" : "OPERATIONAL_ONLY");
      }
    }

    for (const canary of [
      { id: "belief-scalar", schema: "m1.scalar.number", canonical: 9, believed: 4, role: "SCALAR_MEASURE", expected: "4" },
      { id: "belief-status", schema: "m1.enum.status", canonical: "ACTIVE", believed: "INACTIVE", role: "STATUS", expected: "INACTIVE" },
      { id: "belief-duration", schema: "m1.duration", canonical: { amount: 7, unit: "DAY" }, believed: { amount: 2, unit: "HOUR" }, role: "DURATION", expected: "2 HOUR" },
      { id: "belief-ability", schema: "m1.ability-limit", canonical: { abilityId: "blink", kind: "COOLDOWN", amount: 7, unit: "DAY" }, believed: { abilityId: "blink", kind: "COST", amount: 3 }, role: "ABILITY_LIMIT", expected: "blink COST 3" },
    ] as const) {
      const canaryAtom = fact(canary.id, canary.schema, canary.canonical);
      const canaryRequest = request(canaryAtom, "CONSTRAIN", canary.role, { focalizerId: "character-1", usage: "MUST_CONSTRAIN" });
      if (canary.schema === "m1.scalar.number") {
        expectCode(() => run([canaryRequest], {
          knowledgeState: "BELIEVES_FALSE",
          believedValue: canary.believed,
        }), "POV_COVERAGE_UNAVAILABLE");
        continue;
      }
      const canaryProjection = run([canaryRequest], { knowledgeState: "BELIEVES_FALSE", believedValue: canary.believed }).result.payload.projections[0]!.projection;
      expect(canaryProjection.modelPayload.value?.text).toBe(canary.expected);
      expect(canaryProjection.modelPayload.value?.sourceSpanIds).toEqual([`span-belief-evidence-${canary.id}-character-1-beat-1`]);
      expect(canaryProjection.modelPayload.value?.sourceSpanIds).not.toContain(canaryAtom.sourceSpanId);
      expectCode(() => run([canaryRequest], {
        knowledgeState: "BELIEVES_FALSE",
        believedValue: canary.canonical,
      }), "POV_COVERAGE_UNAVAILABLE");
    }

    expectCode(() => run([item], {
      knowledgeState: "BELIEVES_FALSE",
      believedValue: { ownerEntityId: "owner-secret" },
    }), "POV_COVERAGE_UNAVAILABLE");
    const renderCollisionAuthority = authorityFor([item], {
      knowledgeState: "BELIEVES_FALSE",
      believedValue: { ownerEntityId: "owner-believed" },
    });
    renderCollisionAuthority.entityLabels.labels.find((candidate) => candidate.entityId === "owner-believed")!.label = "Secret Culprit";
    renderCollisionAuthority.entityLabels.authorityHash = asHash(renderCollisionAuthority.entityLabels.labels);
    renderCollisionAuthority.expectedEntityLabelAuthorityHash = renderCollisionAuthority.entityLabels.authorityHash;
    renderCollisionAuthority.beliefEvidence[0]!.payload.modelText.text = "Secret Culprit";
    renderCollisionAuthority.beliefEvidence[0]!.revisionRef.contentHash = asHash(renderCollisionAuthority.beliefEvidence[0]!.payload);
    renderCollisionAuthority.expectedBeliefEvidenceAuthorityHash = asHash(renderCollisionAuthority.beliefEvidence);
    expectCode(() => invoke([item], renderCollisionAuthority), "POV_COVERAGE_UNAVAILABLE");

    expectCode(() => run([item], {
      readLevel: "FULL",
      readerState: "EXPLICIT",
      knowledgeState: "BELIEVES_FALSE",
      believedValue: { ownerEntityId: "owner-believed" },
      omitBeliefEvidence: true,
    }), "POV_COVERAGE_UNAVAILABLE");
    const canonicalSpanAuthority = authorityFor([item], { knowledgeState: "BELIEVES_FALSE", believedValue: { ownerEntityId: "owner-believed" } });
    canonicalSpanAuthority.beliefEvidence[0]!.payload.modelText.sourceSpanIds = [atom.sourceSpanId];
    canonicalSpanAuthority.beliefEvidence[0]!.revisionRef.contentHash = asHash(canonicalSpanAuthority.beliefEvidence[0]!.payload);
    canonicalSpanAuthority.expectedBeliefEvidenceAuthorityHash = asHash(canonicalSpanAuthority.beliefEvidence);
    expectCode(() => invoke([item], canonicalSpanAuthority), "POV_COVERAGE_UNAVAILABLE");
    for (const mutate of [
      (authority: ReturnType<typeof authorityFor>) => { authority.beliefEvidence[0]!.payload.modelText.projectionPolicyHash = asHash("foreign policy"); },
      (authority: ReturnType<typeof authorityFor>) => { authority.beliefEvidence[0]!.payload.modelText.derivationId = "caller-belief-derivation"; },
      (authority: ReturnType<typeof authorityFor>) => { authority.beliefEvidence[0]!.payload.modelText.sourceSpanIds = ["span-unpinned-belief"]; },
      (authority: ReturnType<typeof authorityFor>) => { authority.beliefEvidence[0]!.payload.modelText.targetAudience = "AUDITOR"; },
    ]) {
      const perimeterAuthority = authorityFor([item], { knowledgeState: "BELIEVES_FALSE", believedValue: { ownerEntityId: "owner-believed" } });
      mutate(perimeterAuthority);
      perimeterAuthority.beliefEvidence[0]!.revisionRef.contentHash = asHash(perimeterAuthority.beliefEvidence[0]!.payload);
      perimeterAuthority.expectedBeliefEvidenceAuthorityHash = asHash(perimeterAuthority.beliefEvidence);
      expectCode(() => invoke([item], perimeterAuthority), "PROJECTION_PERIMETER_VIOLATION");
    }
    const staleBeliefAuthority = authorityFor([item], { knowledgeState: "BELIEVES_FALSE", believedValue: { ownerEntityId: "owner-believed" } });
    staleBeliefAuthority.beliefEvidence[0]!.payload.modelText.text = "Secret Culprit";
    expectCode(() => invoke([item], staleBeliefAuthority), "STALE_CONTEXT");
    staleBeliefAuthority.beliefEvidence[0]!.revisionRef.contentHash = asHash(staleBeliefAuthority.beliefEvidence[0]!.payload);
    staleBeliefAuthority.expectedBeliefEvidenceAuthorityHash = asHash(staleBeliefAuthority.beliefEvidence);
    expectCode(() => invoke([item], staleBeliefAuthority), "POV_COVERAGE_UNAVAILABLE");
  });

  it("requires exact disclosure timing and POV authority for an explicit scalar constraint", () => {
    const atom = fact("scalar-public", "m1.scalar.number", 10);
    const scalar = request(atom, "CONSTRAIN", "SCALAR_MEASURE", {
      usage: "MUST_CONSTRAIN",
      focalizerId: "character-1",
      chapterNumber: 1,
    });
    const permitted = run([scalar], {
      readerState: "UNREVEALED",
      knowledgeState: "KNOWS",
      earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 1 },
    });
    expect(permitted.result.payload.disclosureObligations).toEqual([
      expect.objectContaining({ factId: atom.factId, mode: "EXPLICIT", nextState: "EXPLICIT" }),
    ]);

    expectCode(() => run([scalar], {
      readerState: "UNREVEALED",
      knowledgeState: "KNOWS",
      earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 2 },
    }), "DISCLOSURE_CONFLICT");
    expectCode(() => run([scalar], {
      readerState: "UNREVEALED",
      knowledgeState: "KNOWS",
      earliestExplicitAt: { kind: "EVENT", eventId: "event-2" },
    }), "DISCLOSURE_CONFLICT");
    for (const knowledgeState of ["UNKNOWN", "SUSPECTS"] as const) {
      expectCode(() => run([scalar], {
        readerState: "UNREVEALED",
        knowledgeState,
        earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 1 },
      }), "POV_COVERAGE_UNAVAILABLE");
    }
    for (const remove of ["policy", "reader"] as const) {
      const authority = authorityFor([scalar], {
        readerState: "UNREVEALED",
        knowledgeState: "KNOWS",
        earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 1 },
      });
      if (remove === "policy") {
        authority.disclosurePolicies = [];
        authority.expectedDisclosureAuthorityHash = asHash(authority.disclosurePolicies);
      } else {
        authority.readerDisclosureStates = [];
        authority.expectedReaderStateAuthorityHash = asHash(authority.readerDisclosureStates);
      }
      expectCode(() => invoke([scalar], authority), "DISCLOSURE_COVERAGE_UNAVAILABLE");
    }
  });

  it("enforces temporal applicability and Task11 claim/delta coverage", () => {
    const atom = fact("temporal", "m1.enum.status", "ACTIVE");
    const outside = request(atom, "REVEAL", "STATUS", { atStoryEventId: "event-9" });
    expectCode(() => run([outside]), "UNSUPPORTED_CANON_CONSTRAINT");
    const reveal = request(atom, "REVEAL", "STATUS");
    expectCode(() => invoke([reveal], authorityFor([reveal], { omitDelta: true })), "UNSUPPORTED_CANON_CONSTRAINT");
    const revealed = run([reveal], { readerState: "UNREVEALED", earliestExplicitAt: { kind: "EVENT", eventId: "event-1" } });
    expect(revealed.result.payload.disclosureObligations).toEqual([expect.objectContaining({ factId: "temporal", mode: "EXPLICIT", nextState: "EXPLICIT" })]);
    expect(revealed.result.payload.disclosureObligations[0]).toEqual(expect.objectContaining({
      manuscriptSnapshotRevision: revealed.authority.readerDisclosureStates[0]!.payload.manuscriptSnapshotRevision,
      disclosurePolicyAuthorityRevision: revealed.authority.disclosurePolicies[0]!.authorityRevision,
      timingBasis: { kind: "EVENT", eventId: "event-1" },
    }));
    const tamperedObligation = clone(revealed.result);
    tamperedObligation.payload.disclosureObligations[0]!.effectiveAtStoryEventId = "event-2";
    expectCode(() => verifySurfaceProjectionResultV0(tamperedObligation, revealed.requestSet, revealed.authority, revealed.authorityHash), "CONTEXT_HASH_MISMATCH");
    expectCode(() => run([reveal], { readerState: "UNREVEALED", earliestExplicitAt: { kind: "EVENT", eventId: "event-2" } }), "DISCLOSURE_CONFLICT");
    const chapterReveal = request(atom, "REVEAL", "STATUS", { chapterNumber: 3 });
    expect(run([chapterReveal], { readerState: "UNREVEALED", earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 3 } }).result.payload.disclosureObligations).toHaveLength(1);
    expectCode(() => run([reveal], { readerState: "UNREVEALED", earliestExplicitAt: { kind: "CHAPTER", chapterNumber: 3 } }), "DISCLOSURE_CONFLICT");
    const laterReveal = request(atom, "REVEAL", "STATUS", { requestId: "reveal-later", beatId: "beat-2", atStoryEventId: "event-2" });
    const consolidated = run([laterReveal, reveal], { readerState: "UNREVEALED", earliestExplicitAt: { kind: "EVENT", eventId: "event-1" } }).result.payload.disclosureObligations;
    expect(consolidated).toEqual([expect.objectContaining({
      effectiveAtStoryEventId: "event-1",
      eligibleScopes: [
        { beatId: "beat-1", atStoryEventId: "event-1" },
        { beatId: "beat-2", atStoryEventId: "event-2" },
      ],
    })]);

    const revealExistsRule: RuleAtom = {
      ruleId: "rule-reveal-exists-bypass",
      expression: { kind: "TEST", test: { subject: { kind: "ENTITY", entityId: atom.entityId }, predicateSchemaId: "m1.enum.status", predicateSchemaVersion: 0, operator: "EXISTS" } },
      sourceSpanId: "span-rule-reveal-exists-bypass", editorialRevision: 1, enforcement: "CONSTRAINT",
    };
    const revealExistsRequest = request(revealExistsRule, "CONSTRAIN", "STATUS", { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" });
    const revealBypassAuthority = authorityFor([reveal, revealExistsRequest], { readerState: "UNREVEALED" });
    const revealClosure = revealBypassAuthority.profileClosures.find((proof) => proof.payload.profile === "REVEAL")!;
    for (const coverage of revealClosure.payload.coverage) {
      coverage.atomRefs = [{ kind: "RULE", ruleId: revealExistsRule.ruleId, revision: 1 }];
    }
    revealClosure.closureHash = asHash(revealClosure.payload);
    revealBypassAuthority.expectedProfileClosureAuthorityHash = asHash(revealBypassAuthority.profileClosures);
    expectCode(() => invoke([reveal, revealExistsRequest], revealBypassAuthority), "UNSUPPORTED_CANON_CONSTRAINT");
  });

  it("requires full externally pinned profile closure and unions compatible beat scopes", () => {
    const atom = fact("scopes", "m1.enum.status", "ACTIVE");
    const beatOne = request(atom, "CONSTRAIN", "STATUS", { requestId: "scope-1", beatId: "beat-1", focalizerId: "character-1", usage: "MUST_CONSTRAIN" });
    const beatTwo = request(atom, "CONSTRAIN", "STATUS", { requestId: "scope-2", beatId: "beat-2", focalizerId: "character-1", usage: "MUST_CONSTRAIN" });
    expectCode(() => invoke([beatOne], authorityFor([beatOne], { knowledgeState: "KNOWS", partialProfileClosure: true })), "UNSUPPORTED_CANON_CONSTRAINT");
    const missingClosure = authorityFor([beatOne], { knowledgeState: "KNOWS" });
    missingClosure.profileClosures = [];
    missingClosure.expectedProfileClosureAuthorityHash = asHash([]);
    expectCode(() => invoke([beatOne], missingClosure), "UNSUPPORTED_CANON_CONSTRAINT");
    const fabricatedClosure = authorityFor([beatOne], { knowledgeState: "KNOWS" });
    fabricatedClosure.profileClosures[0]!.payload.coverage[0]!.atomRefs = [{ kind: "FACT", factId: "not-pinned", revision: 1 }];
    fabricatedClosure.profileClosures[0]!.closureHash = asHash(fabricatedClosure.profileClosures[0]!.payload);
    fabricatedClosure.expectedProfileClosureAuthorityHash = asHash(fabricatedClosure.profileClosures);
    expectCode(() => invoke([beatOne], fabricatedClosure), "UNSUPPORTED_CANON_CONSTRAINT");
    const conflictingAtom = clone(beatTwo);
    conflictingAtom.requestId = "scope-conflicting-atom";
    if ("factId" in conflictingAtom.atom.atom) conflictingAtom.atom.atom.value = "INACTIVE";
    conflictingAtom.atom.atomHash = asHash(conflictingAtom.atom.atom);
    expectCode(() => run([beatOne, conflictingAtom], { knowledgeState: "KNOWS" }), "AMBIGUOUS_FACT");
    const separateAuthority = authorityFor([beatOne, beatTwo], { knowledgeState: "KNOWS" });
    const separateMerged = invoke([beatOne, beatTwo], separateAuthority);
    expect(separateMerged.payload.projections).toHaveLength(1);
    expect(separateMerged.payload.projections[0]!.projection.knowledgeByScope[0]!.beatIds).toEqual(["beat-1", "beat-2"]);

    const authority = authorityFor([beatOne, beatTwo], { knowledgeState: "KNOWS" });
    authority.characterKnowledge = [{
      focalizerId: "character-1",
      factId: atom.factId,
      beatIds: ["beat-1", "beat-2"],
      state: "KNOWS",
      authorityRevision: revision("knowledge-scopes"),
    }];
    authority.expectedKnowledgeAuthorityHash = asHash(authority.characterKnowledge);
    const merged = invoke([beatOne, beatTwo], authority);
    expect(merged.payload.projections[0]!.projection.knowledgeByScope[0]!.beatIds).toEqual(["beat-1", "beat-2"]);

    const ambiguous = clone(authority);
    ambiguous.characterKnowledge.push({ ...ambiguous.characterKnowledge[0]!, beatIds: ["beat-1"], state: "UNKNOWN" });
    ambiguous.expectedKnowledgeAuthorityHash = asHash(ambiguous.characterKnowledge);
    expectCode(() => invoke([beatOne, beatTwo], ambiguous), "AMBIGUOUS_KNOWLEDGE");
  });

  it("aggregates identical projections deterministically and verifies every receipt hash", () => {
    const atom = fact("aggregate", "m1.enum.status", "ACTIVE");
    const left = request(atom, "CONSTRAIN", "STATUS", { requestId: "request-z", provenanceIds: ["z"], usage: "MUST_CONSTRAIN" });
    const right = request(atom, "CONSTRAIN", "STATUS", { requestId: "request-a", provenanceIds: ["a"], usage: "MUST_CONSTRAIN" });
    const first = run([left, right]);
    const second = run([right, left]);
    expect(first.result).toEqual(second.result);
    expect(first.result.payload.projections).toHaveLength(1);
    expect(first.result.payload.projections[0]!.provenanceIds).toEqual(["a", "z"]);
    expect(verifySurfaceProjectionResultV0(first.result, first.requestSet, first.authority, first.authorityHash)).toEqual(first.result);
    const tampered = clone(first.result);
    tampered.payload.projections[0]!.projection.modelPayload.instruction.text = "raw future secret";
    expectCode(() => verifySurfaceProjectionResultV0(tampered, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    const closureReceiptTamper = clone(first.result);
    closureReceiptTamper.payload.receipt.profileClosureAuthorityHash = asHash("wrong closure");
    expectCode(() => verifySurfaceProjectionResultV0(closureReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    const derivationReceiptTamper = clone(first.result);
    derivationReceiptTamper.payload.receipt.safeHintDerivationAuthorityHash = asHash("wrong derivation registry");
    expectCode(() => verifySurfaceProjectionResultV0(derivationReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    const beliefReceiptTamper = clone(first.result);
    beliefReceiptTamper.payload.receipt.beliefEvidenceAuthorityHash = asHash("wrong belief evidence");
    expectCode(() => verifySurfaceProjectionResultV0(beliefReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    const workReceiptTamper = clone(first.result);
    workReceiptTamper.payload.receipt.workUnits += 1;
    workReceiptTamper.payload.receipt.workLedger.authorityOperations += 1;
    expectCode(() => verifySurfaceProjectionResultV0(workReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    expect(first.result.payload.receipt.inputBytes).toBeGreaterThan(0);
    expect(first.result.payload.receipt.outputBytes).toBeGreaterThan(0);
    expect(first.result.payload.receipt.inputBytes).toBe(Buffer.byteLength(canonicalJsonStringify({
      requestSet: first.requestSet,
      authority: first.authority,
      expectedAuthorityHash: first.authorityHash,
    } as never), "utf8"));
    const { outputBytes: _outputBytes, workUnits: _workUnits, workLedger: _workLedger, ...accountedReceipt } = first.result.payload.receipt;
    expect(first.result.payload.receipt.outputByteExclusions).toEqual([
      "resultHash", "payload.receipt.outputBytes", "payload.receipt.workUnits", "payload.receipt.workLedger",
    ]);
    expect(first.result.payload.receipt.outputBytes).toBe(Buffer.byteLength(canonicalJsonStringify({
      payload: {
        projections: first.result.payload.projections,
        disclosureObligations: first.result.payload.disclosureObligations,
        receipt: accountedReceipt,
      },
    } as never), "utf8"));
    expect(first.result.payload.receipt.workUnits).toBeGreaterThan(
      2 * Math.ceil((first.result.payload.receipt.inputBytes + first.result.payload.receipt.outputBytes) / 1_024),
    );
    expect(first.result.payload.receipt.workLedger).toEqual(expect.objectContaining({
      ledgerVersion: "surface-work-ledger-v0",
      canonical: expect.objectContaining({ measurePasses: expect.any(Number), writePasses: expect.any(Number), hashPasses: expect.any(Number) }),
      comparisons: expect.objectContaining({ predicate: expect.any(Number), sort: expect.any(Number) }),
      task8: expect.objectContaining({ auditCalls: 2, aggregateCalls: 1 }),
      receiptConvergencePasses: 2,
    }));
    const ledgerReceiptTamper = clone(first.result);
    ledgerReceiptTamper.payload.receipt.workLedger.canonical.measurePasses += 1;
    expectCode(() => verifySurfaceProjectionResultV0(ledgerReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");
    const byteReceiptTamper = clone(first.result);
    byteReceiptTamper.payload.receipt.outputBytes += 1;
    expectCode(() => verifySurfaceProjectionResultV0(byteReceiptTamper, first.requestSet, first.authority, first.authorityHash), "CONTEXT_HASH_MISMATCH");

    const oversizedCandidate = clone(first.result) as typeof first.result & { padding?: string[] };
    oversizedCandidate.padding = Array.from({ length: 640 }, () => "x".repeat(16_384));
    expectCode(() => verifySurfaceProjectionResultV0(oversizedCandidate, first.requestSet, first.authority, first.authorityHash), "CONTEXT_WORK_LIMIT");
    const escapedLeaf = "\u0000".repeat(16_000);
    const escapedOversizedCandidate = clone(first.result) as typeof first.result & { padding?: string[] };
    escapedOversizedCandidate.padding = Array.from({ length: 1_700 }, () => escapedLeaf);
    expectCode(() => verifySurfaceProjectionResultV0(escapedOversizedCandidate, first.requestSet, first.authority, first.authorityHash), "CONTEXT_WORK_LIMIT");
  });

  it("fails closed on unknown prose leaves, accessors, cycles, and aggregate work overflow", () => {
    const atom = fact("bounds", "m1.scalar.number", 1);
    const item = request(atom, "CONSTRAIN", "SCALAR_MEASURE", { usage: "MUST_CONSTRAIN" });
    const raw = clone(item) as SurfaceProjectionRequestV0 & { future?: string };
    raw.future = "future secret: culprit is X";
    const boundAuthority = authorityFor([item]);
    expectCode(() => surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests: [raw] }, boundAuthority, asHash(boundAuthority)), "INCOMPLETE_CONTEXT_CONTRACT");

    let calls = 0;
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, "schemaVersion", { enumerable: true, get: () => { calls += 1; return "surface-projector-v0"; } });
    Object.defineProperty(accessor, "requests", { enumerable: true, value: [item] });
    expectCode(() => surfaceProjectorV0(accessor, boundAuthority, asHash(boundAuthority)), "CONTEXT_WORK_LIMIT");
    expect(calls).toBe(0);

    const cyclic: { schemaVersion: string; requests: unknown[]; self?: unknown } = { schemaVersion: "surface-projector-v0", requests: [item] };
    cyclic.self = cyclic;
    expectCode(() => surfaceProjectorV0(cyclic, boundAuthority, asHash(boundAuthority)), "CONTEXT_WORK_LIMIT");
    expectCode(() => surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests: Array.from({ length: 10_001 }, () => item) }, boundAuthority, asHash(boundAuthority)), "CONTEXT_WORK_LIMIT");
    const largeLeaf = "x".repeat(16_000);
    expectCode(() => surfaceProjectorV0({ schemaVersion: "surface-projector-v0", requests: [item], padding: Array.from({ length: 10_000 }, () => largeLeaf) }, boundAuthority, asHash(boundAuthority)), "CONTEXT_WORK_LIMIT");
    const expandingRequests = Array.from({ length: 520 }, (_unused, index) => request(
      fact(`expanding-${index}`, "m1.scalar.number", index, "shared-expanding-entity"),
      "CONSTRAIN",
      "SCALAR_MEASURE",
      { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" },
    ));
    const expandingAuthority = authorityFor(expandingRequests);
    expandingAuthority.entityLabels.labels[0]!.label = "L".repeat(16_000);
    expandingAuthority.entityLabels.authorityHash = asHash(expandingAuthority.entityLabels.labels);
    expandingAuthority.expectedEntityLabelAuthorityHash = expandingAuthority.entityLabels.authorityHash;
    expect(() => invoke(expandingRequests, expandingAuthority)).toThrow(/output exceeds the cumulative UTF-8 byte budget/);

    const escapedExpansionRequests = Array.from({ length: 120 }, (_unused, index) => request(
      fact(`escaped-${index}`, "m1.scalar.number", index, "shared-escaped-entity"),
      "CONSTRAIN",
      "SCALAR_MEASURE",
      { usage: "MUST_CONSTRAIN", surface: "FORBIDDEN" },
    ));
    const escapedExpansionAuthority = authorityFor(escapedExpansionRequests);
    escapedExpansionAuthority.entityLabels.labels[0]!.label = "\u0000".repeat(16_000);
    escapedExpansionAuthority.entityLabels.authorityHash = asHash(escapedExpansionAuthority.entityLabels.labels);
    escapedExpansionAuthority.expectedEntityLabelAuthorityHash = escapedExpansionAuthority.entityLabels.authorityHash;
    expectCode(() => invoke(escapedExpansionRequests, escapedExpansionAuthority), "CONTEXT_WORK_LIMIT");
  });

  it("indexes large request and authority sets once instead of multiplying scans", () => {
    const requests = Array.from({ length: 300 }, (_unused, index) =>
      request(fact(`indexed-${index}`, "m1.enum.status", "ACTIVE"), "CONSTRAIN", "STATUS", {
        usage: "MUST_CONSTRAIN",
        surface: "FORBIDDEN",
      })
    );
    const bounded = run(requests).result;
    expect(bounded.payload.projections).toHaveLength(300);
    expect(bounded.payload.receipt.workUnits).toBeLessThan(10_000_000);
  });
});
