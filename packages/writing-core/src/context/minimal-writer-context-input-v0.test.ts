import { describe, expect, it } from "vitest";
import { validateAgentMachineTokensV0, type ChapterSpecArtifactV2 } from "@muses/writing-contracts";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import { sha256CanonicalJson, sha256Utf8, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { compileContextV0, deriveRequiredPlan, verifyCompileContextV0 } from "./compile-context-v0.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);

function accepted() {
  const spec = {
    schemaVersion: 2 as const, chapterId: "chapter-empty", chapterNumber: 1,
    planningCatalogSnapshotId: "catalog-empty", objective: "Write the empty-universe canary",
    narrativeFunctions: ["SETUP" as const], riskFlags: [], beats: [], codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: { target: 2000, minAcceptable: 1700, metric: "CJK_CONTENT_CHARS" as const, includePunctuation: false, countingPolicyVersion: "count-v0" },
    expectedStateDeltas: [],
  };
  const planningInputSnapshot = { authority: "test", artifactId: "planning-input", revision: "r1", contentHash: hash({ planning: 1 }) };
  const base = { artifactId: "chapter-spec:book-test:chapter-empty", spec, planningInputSnapshot, runtimeStampedAt: "2026-08-09T00:00:00.000Z" };
  const artifact: ChapterSpecArtifactV2 = {
    ...base,
    revision: { authority: "test", artifactId: base.artifactId, revision: "r1", contentHash: hash(base) },
  };
  const reportPayload = {
    candidateHash: hash({ candidate: "empty" }), memoUtf8Hash: sha256Utf8("memo"), memoByteLength: 4,
    planningCatalogSnapshotId: spec.planningCatalogSnapshotId,
    planningCatalogRevision: { authority: "test", artifactId: "catalog-empty", revision: "r1", contentHash: hash({ catalog: 1 }) },
    detectorId: "detector-v0", detectorVersion: "0", normalizationPolicyVersion: "normalization-v0", mentions: [],
  };
  const registry = surfaceProjectionRegistrySnapshotV0();
  const support = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: registry.registryVersion,
    claimSchemas: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: entry.claimSchemaVersion })),
    claimMatchers: registry.entries.map((entry) => ({ claimSchemaId: entry.claimSchemaId, claimSchemaVersion: entry.claimSchemaVersion, matcherVersion: entry.matcherVersion, matcherKinds: [entry.matcherKind] })),
    expectedStateDeltaSchemas: registry.entries.map((entry) => ({ schemaId: entry.deltaSchemaId, schemaVersion: entry.deltaSchemaVersion })),
  });
  return { artifact, unboundMentionReport: { ...reportPayload, resultHash: hash(reportPayload) }, support };
}

describe("minimal production Writer context input", () => {
  it("builds a real deterministic empty-universe compiler READY input", () => {
    const value = accepted();
    const built = buildMinimalWriterContextInputV0({
      artifact: value.artifact,
      unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support,
      bundleId: "writer-bundle-v0", promptTemplateVersion: "writer-template-v0", modelRoute: "mock/model",
    });
    expect(deriveRequiredPlan(built.compileInput)).toMatchObject({ requirements: [], blockers: [] });
    const compiled = compileContextV0(built.compileInput, built.frozenCandidateSet);
    expect(compiled.status, JSON.stringify(compiled)).toBe("READY");
    if (compiled.status === "READY") {
      expect(
        validateAgentMachineTokensV0(
          { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
          built.projectionAuditSnapshot.machineTokenAuthority.tokensByField,
        ),
        JSON.stringify(compiled.contexts.proseContext),
      ).toBe(true);
    }
    expect(verifyCompileContextV0(compiled, built.compileInput, built.frozenCandidateSet)).toEqual(compiled);
  });

  it("blocks instead of inventing typed atoms for nonempty legacy Codex", () => {
    const value = accepted();
    value.artifact.spec.codexUses.push({
      useId: "use-legacy", entityId: "legacy-entry", profile: "MENTION", surfaceIntent: "EXPLICIT", required: true,
    });
    expect(() => buildMinimalWriterContextInputV0({
      artifact: value.artifact, unboundMentionReport: value.unboundMentionReport,
      validationSupportRegistry: value.support, bundleId: "b", promptTemplateVersion: "p", modelRoute: "r",
    })).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
  });
});
