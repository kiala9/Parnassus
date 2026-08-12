import {
  ChapterSpecArtifactV2Schema,
  UnboundMentionReportV0Schema,
  type LengthContract,
  type Sha256,
  type ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import type { FrozenWriterContextChapterSpecSourceV0 } from "./frozen-writer-context-input-v0.js";

const hash = (value: unknown): Sha256 => sha256CanonicalJson(value as JsonValue);

/**
 * Stamped into every revision this module produces. Nothing reads it as
 * authority; it exists so that a projection is recognisable on sight and can
 * never be mistaken for an issued ChapterSpec revision.
 */
export const SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0 = "shadow-unaccepted-projection-v0";

/** A projection has no runtime stamp, so it carries a fixed one. */
const PROJECTION_RUNTIME_STAMP_V0 = "1970-01-01T00:00:00.000Z";

/** Used only when the run has not pinned a real LengthContract yet. */
export const SHADOW_PROJECTION_FALLBACK_LENGTH_CONTRACT_V0: LengthContract = Object.freeze({
  target: 2000,
  minAcceptable: 1700,
  metric: "CJK_CONTENT_CHARS" as const,
  includePunctuation: false,
  countingPolicyVersion: "shadow-projection-count-v0",
});

export interface ShadowUnacceptedChapterSpecProjectionInputV0 {
  readonly bookId: string;
  readonly chapterNumber: number;
  /** Objective text taken from the same planner output the legacy side compiled. */
  readonly objective: string;
  /** Binds the projection to the real planner turn, so it is not a constant. */
  readonly plannerFingerprint: Sha256;
  /** The run's pinned contract when it has one. */
  readonly length?: LengthContract;
}

/**
 * Project an unaccepted ChapterSpec for a SHADOW dual run.
 *
 * WHAT A COMPARISON AGAINST THIS PROVES: that the v2 compile → bundle →
 * route-derivation chain runs end to end on the same planner turn the legacy
 * side compiled, that it tracks that turn rather than emitting a constant, and
 * that the per-agent route decisions of the two sides can be diffed.
 * Everything the projection zeroes out is excluded from that claim — in
 * particular the required-ref diff is empty-vs-empty, see below.
 *
 * WHAT IT DOES NOT PROVE, and must never be reported as proving:
 *  - Nothing about the accepted-artifact path. Revision issuance, the head CAS,
 *    idempotency by operation key and every check in `acceptPlannerOutput` are
 *    skipped, so this says nothing about whether the ChapterSpec a Planner
 *    emits would be accepted.
 *  - Nothing about candidate validation. `validatePipelineChapterSpecCandidate`
 *    against a pinned planning catalog never runs, because SHADOW has no
 *    catalog authority.
 *  - The empty unbound-mention report is asserted, not measured: the real
 *    detector never ran, so this cannot witness `UNBOUND_CODEX_MENTION`.
 *  - Beats, CodexUses, narrative functions, risk flags and expected state
 *    deltas are all empty because SHADOW has no authority to resolve them.
 *    The v2 side therefore exercises the empty-universe compile path only,
 *    and a matching required-ref set between the two sides is agreement on
 *    "nothing required", not agreement on a populated chapter.
 *  - The validation support registry is the code-owned surface-projector
 *    snapshot, not a host-pinned registry.
 *  - The length contract is the run's pinned one when it exists and a fallback
 *    otherwise; a fallback contract is not the chapter's real length policy.
 *
 * It is strictly weaker evidence than the accepted path, and the shadow gate
 * must keep treating it that way.
 */
export function buildShadowUnacceptedChapterSpecProjectionV0(
  input: ShadowUnacceptedChapterSpecProjectionInputV0,
): FrozenWriterContextChapterSpecSourceV0 {
  const chapterId = `shadow-projection:${input.bookId}:ch${input.chapterNumber}`;
  const artifactId = `chapter-spec-projection:${input.bookId}:ch${input.chapterNumber}`;
  const planningCatalogSnapshotId = `shadow-projection-catalog:${input.bookId}`;
  const spec = {
    schemaVersion: 2 as const,
    chapterId,
    chapterNumber: input.chapterNumber,
    planningCatalogSnapshotId,
    objective: input.objective,
    narrativeFunctions: [],
    riskFlags: [],
    beats: [],
    codexUses: [],
    focalization: { mode: "OMNISCIENT" as const, scopeIds: ["narrator"] },
    length: input.length ?? SHADOW_PROJECTION_FALLBACK_LENGTH_CONTRACT_V0,
    expectedStateDeltas: [],
  };
  const planningInputSnapshot = {
    authority: SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0,
    artifactId: `planning-input-projection:${input.bookId}:ch${input.chapterNumber}`,
    revision: `projection:${input.plannerFingerprint}`,
    contentHash: input.plannerFingerprint,
  };
  const base = {
    artifactId,
    spec,
    planningInputSnapshot,
    runtimeStampedAt: PROJECTION_RUNTIME_STAMP_V0,
  };
  const artifact = ChapterSpecArtifactV2Schema.parse({
    ...base,
    revision: {
      authority: SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0,
      artifactId,
      revision: `projection:${input.plannerFingerprint}`,
      contentHash: hash(base),
    },
  });
  const reportPayload = {
    candidateHash: input.plannerFingerprint,
    memoUtf8Hash: input.plannerFingerprint,
    memoByteLength: 1,
    planningCatalogSnapshotId,
    planningCatalogRevision: {
      authority: SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0,
      artifactId: planningCatalogSnapshotId,
      revision: "projection",
      contentHash: hash({ catalog: planningCatalogSnapshotId }),
    },
    detectorId: "shadow-projection-detector-v0",
    detectorVersion: "0",
    normalizationPolicyVersion: "shadow-projection-normalization-v0",
    mentions: [],
  };
  const unboundMentionReport = UnboundMentionReportV0Schema.parse({
    ...reportPayload,
    resultHash: hash(reportPayload),
  });
  const registry = surfaceProjectionRegistrySnapshotV0();
  const validationSupportRegistry = buildValidationSupportRegistryEnvelopeV0({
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
  return Object.freeze({
    artifact,
    unboundMentionReport,
    validationSupportRegistry: JSON.parse(
      JSON.stringify(validationSupportRegistry),
    ) as unknown as ValidationSupportRegistryEnvelopeV0,
  });
}
