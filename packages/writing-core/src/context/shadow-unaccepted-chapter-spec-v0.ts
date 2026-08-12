import {
  ChapterSpecArtifactV2Schema,
  UnboundMentionReportV0Schema,
  type CodexEntry,
  type LengthContract,
  type Sha256,
  type ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
import { buildValidationSupportRegistryEnvelopeV0 } from "./validation-v0.js";
import type { FrozenWriterContextChapterSpecSourceV0 } from "./frozen-writer-context-input-v0.js";

const hash = (value: unknown): Sha256 => sha256CanonicalJson(value as JsonValue);

/** The code-owned scalar claim schema the M1 adapter pins. */
function scalarClaimSchemaV0(): { readonly claimSchemaId: string; readonly claimSchemaVersion: number } {
  const entry = surfaceProjectionRegistrySnapshotV0().entries
    .find((candidate) => candidate.predicateSchemaId === "m1.scalar.number"
      && candidate.predicateSchemaVersion === 0);
  if (entry === undefined) {
    throw Object.assign(
      new Error("UNSUPPORTED_CANON_CONSTRAINT: the code-owned scalar registry entry is unavailable"),
      { code: "UNSUPPORTED_CANON_CONSTRAINT" as const },
    );
  }
  return { claimSchemaId: entry.claimSchemaId, claimSchemaVersion: entry.claimSchemaVersion };
}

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
  /**
   * Codex refs the chapter's outline declares as required — the same
   * authority-free source the legacy side reads through
   * `outlineCodexEntryIdsForChapter`. Reading the outline needs no acceptance
   * authority, which is why the projection is allowed to resolve them.
   */
  readonly declaredRequiredCodexRefs?: readonly string[];
  /** Current entry for a declared ref; `undefined` means it does not resolve. */
  readonly resolveCodexEntry?: (entityId: string) => CodexEntry | undefined;
}

/**
 * The one CodexUse the M1 V0 compiler can execute, or nothing.
 *
 * This mirrors the admission rules of `buildScalarWriterContextInputV0` exactly:
 * one active `cheat` entry inside the maxLevel closed world. Anything else —
 * another kind, a populated cheat, more than one ref, a ref that no longer
 * resolves — is left unprojected rather than approximated, so the required-ref
 * comparison reports a real disagreement instead of a guess.
 */
function projectedScalarUseV0(
  input: ShadowUnacceptedChapterSpecProjectionInputV0,
): { readonly entry: CodexEntry; readonly maxLevel: number } | undefined {
  const declared = [...new Set((input.declaredRequiredCodexRefs ?? [])
    .map((ref) => ref.trim())
    .filter((ref) => ref.length > 0))];
  if (declared.length !== 1) return undefined;
  const entry = input.resolveCodexEntry?.(declared[0]!);
  if (entry === undefined || entry.id !== declared[0]) return undefined;
  if (entry.status !== undefined && entry.status !== "active") return undefined;
  if (entry.kind !== "cheat") return undefined;
  if (entry.revealChapter !== undefined || entry.visibilityRange !== undefined) return undefined;
  const data = entry.data;
  if (typeof data.maxLevel !== "number") return undefined;
  if (
    data.currentLevel !== undefined
    || data.progress !== undefined
    || data.abilities.length !== 0
    || data.usageConstraints.length !== 0
    || (data.sideEffects !== undefined && data.sideEffects.length !== 0)
  ) return undefined;
  return { entry, maxLevel: data.maxLevel };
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
 *  - Nothing about planner-authored beat semantics. The CodexUse entity ids ARE
 *    derived from a real authority-free source (the chapter's outline, the same
 *    source `outlineCodexEntryIdsForChapter` gives the legacy side), so the
 *    required-ref comparison is a real diff of two resolution rule sets. The
 *    beat wrapped around them is not: its proof criterion is copied from the
 *    entry it resolves against, because no authority-free source carries a
 *    planner-authored criterion. Beat-proof and candidate agreement are
 *    therefore tautological and excluded from every evidence claim.
 *  - Narrative functions, risk flags and expected state deltas stay empty
 *    because the outline declares none of them in any typed form; the v2 side
 *    exercises only what M1's V0 slice can express.
 *  - A CodexUse the V0 slice cannot express (any kind but an active `cheat` in
 *    the maxLevel closed world, or more than one ref) is left unprojected. The
 *    resulting `REQUIRED_REF_SET_DIVERGENCE` means "M1 cannot express what the
 *    outline requires", not "v2 compiled the chapter wrongly".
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
  const scalar = projectedScalarUseV0(input);
  const useId = scalar === undefined ? undefined : `shadow-projection-use:${scalar.entry.id}`;
  const spec = {
    schemaVersion: 2 as const,
    chapterId,
    chapterNumber: input.chapterNumber,
    planningCatalogSnapshotId,
    objective: input.objective,
    narrativeFunctions: [],
    riskFlags: [],
    beats: scalar === undefined ? [] : [{
      beatId: `shadow-projection-beat:${scalar.entry.id}`,
      required: true,
      dependency: { kind: "BOUND" as const, codexUseIds: [useId!] },
      intent: `Hold the constraint declared by ${scalar.entry.id}`,
      orderAfter: [],
      // TAUTOLOGICAL BY CONSTRUCTION — never evidence. A planner-authored proof
      // criterion is validated against a pinned planning catalog at acceptance,
      // and no authority-free source carries one. The only value available here
      // is the entry's own `maxLevel`, so this criterion is copied from the very
      // atom the requirement resolves against and can never disagree with it.
      // It exists solely to make the M1 compiler admit the use; beat-proof and
      // candidate agreement must stay excluded from every evidence claim.
      proofCriteria: [{
        criterionId: `shadow-projection-proof:${scalar.entry.id}`,
        claimSchemaId: scalarClaimSchemaV0().claimSchemaId,
        claimSchemaVersion: scalarClaimSchemaV0().claimSchemaVersion,
        expected: scalar.maxLevel,
      }],
      expectedStateDeltaIds: [],
    }],
    codexUses: scalar === undefined ? [] : [{
      useId: useId!,
      entityId: scalar.entry.id,
      profile: "CONSTRAIN" as const,
      surfaceIntent: "EXPLICIT" as const,
      required: true,
    }],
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
