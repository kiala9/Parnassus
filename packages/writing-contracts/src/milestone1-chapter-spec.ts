import { z } from "zod";
import { CodexKindSchema } from "./codex.js";
import {
  foldPlanningCatalogCodePointV0,
  PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0,
} from "./unicode-case-fold-v0.js";

export { PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0 } from "./unicode-case-fold-v0.js";
export { PLANNING_CATALOG_UNICODE_CASE_FOLD_ENTRY_COUNT_V0 } from "./unicode-case-fold-v0.js";

import {
  BeatContractV0Schema,
  ChapterRiskFlagSchema,
  CodexUseProfileSchema,
  CodexUseV0Schema,
  NarrativeFunctionSchema,
} from "./milestone1-context-contract.js";
import {
  ExpectedStateDeltaV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
} from "./milestone1-validation.js";
import {
  LengthContractSchema,
  RevisionRefSchema,
  Sha256Schema,
} from "./writer-context-contract.js";

const MAX_COLLECTION_ITEMS = 10_000;
export const PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0 = 16_384;
export const PLANNING_CATALOG_MAX_UTF8_BYTES_V0 = 1_048_576;
export const PLANNING_CATALOG_ALIASES_MAX_ITEMS_V0 = MAX_COLLECTION_ITEMS;
export const PLANNING_CATALOG_ALIASES_MAX_RAW_UTF8_BYTES_V0 = PLANNING_CATALOG_MAX_UTF8_BYTES_V0;
export const PLANNING_CATALOG_NORMALIZATION_MAX_INPUT_CODE_POINTS_V0 = 1_000_000;
export const PLANNING_CATALOG_NORMALIZATION_MAX_OUTPUT_UTF8_BYTES_V0 = 4_000_000;
const utf8Encoder = new TextEncoder();
const ambiguousStableIdCodePoint = /[\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
const forbiddenCatalogSurfaceCodePoint = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

export class PlanningCatalogNormalizationLimitV0Error extends RangeError {
  readonly code = "CONTEXT_WORK_LIMIT" as const;
}

export interface PlanningCatalogNormalizationLimitsV0 {
  readonly maxInputCodePoints?: number;
  readonly maxOutputUtf8Bytes?: number;
}

export function normalizePlanningCatalogSurfaceV0(
  value: string,
  limits: PlanningCatalogNormalizationLimitsV0 = {},
): string {
  const maxInputCodePoints = limits.maxInputCodePoints
    ?? PLANNING_CATALOG_NORMALIZATION_MAX_INPUT_CODE_POINTS_V0;
  const maxOutputUtf8Bytes = limits.maxOutputUtf8Bytes
    ?? PLANNING_CATALOG_NORMALIZATION_MAX_OUTPUT_UTF8_BYTES_V0;
  const foldedParts: string[] = [];
  let foldedChunk = "";
  let inputCodePoints = 0;
  let outputUtf8Bytes = 0;
  const append = (part: string) => {
    const codePoint = part.codePointAt(0)!;
    outputUtf8Bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    if (outputUtf8Bytes > maxOutputUtf8Bytes) {
      throw new PlanningCatalogNormalizationLimitV0Error(
        `Unicode ${PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0} fold exceeds ${maxOutputUtf8Bytes} output UTF-8 bytes`,
      );
    }
    foldedChunk += part;
    if (foldedChunk.length >= 4_096) {
      foldedParts.push(foldedChunk);
      foldedChunk = "";
    }
  };
  for (const rawCodePoint of value) {
    inputCodePoints += 1;
    if (inputCodePoints > maxInputCodePoints) {
      throw new PlanningCatalogNormalizationLimitV0Error(
        `Unicode ${PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0} fold exceeds ${maxInputCodePoints} input code points`,
      );
    }
    if (forbiddenCatalogSurfaceCodePoint.test(rawCodePoint)) {
      continue;
    }
    for (const compatibleCodePoint of rawCodePoint.normalize("NFKC")) {
      if (forbiddenCatalogSurfaceCodePoint.test(compatibleCodePoint)) {
        continue;
      }
      const folded = foldPlanningCatalogCodePointV0(compatibleCodePoint.codePointAt(0)!);
      for (const foldedCodePoint of folded) {
        if (forbiddenCatalogSurfaceCodePoint.test(foldedCodePoint)) {
          continue;
        } else {
          append(foldedCodePoint);
        }
      }
    }
  }
  if (foldedChunk.length > 0) foldedParts.push(foldedChunk);
  const normalized = foldedParts.join("")
    .trim()
    .replace(/\s+/gu, " ")
    .normalize("NFKC");
  if (utf8Encoder.encode(normalized).byteLength > maxOutputUtf8Bytes) {
    throw new PlanningCatalogNormalizationLimitV0Error(
      `Normalized Unicode ${PLANNING_CATALOG_UNICODE_CASE_FOLD_VERSION_V0} fold exceeds ${maxOutputUtf8Bytes} output UTF-8 bytes`,
    );
  }
  return normalized;
}

export function planningCatalogRawAliasesLimitV0(
  aliases: readonly unknown[],
): "COUNT" | "BYTES" | null {
  if (aliases.length > PLANNING_CATALOG_ALIASES_MAX_ITEMS_V0) return "COUNT";
  let bytes = 0;
  for (const alias of aliases) {
    if (typeof alias !== "string") continue;
    bytes += utf8Encoder.encode(alias).byteLength;
    if (bytes > PLANNING_CATALOG_ALIASES_MAX_RAW_UTF8_BYTES_V0) return "BYTES";
  }
  return null;
}

export function planningCatalogUtf8BytesV0(input: {
  readonly entities: ReadonlyArray<{
    readonly entityId: string;
    readonly canonicalName: string;
    readonly aliases: readonly string[];
    readonly kind: string;
    readonly supportedProfiles: readonly string[];
  }>;
  readonly openingContracts: ReadonlyArray<{ readonly openingContractId: string }>;
}): number {
  return utf8Encoder.encode(JSON.stringify(input)).byteLength;
}

const StableIdSchema = z
  .string()
  .min(1)
  .refine((value) => !ambiguousStableIdCodePoint.test(value), {
    message: "Stable IDs must not contain control, format, or separator code points",
  })
  .refine((value) => utf8Encoder.encode(value).byteLength <= PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0, {
    message: `Stable IDs exceed ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} UTF-8 bytes`,
    params: { contractCode: "CONTEXT_WORK_LIMIT" },
  });
export const PlanningCatalogStableIdV0Schema = StableIdSchema;
const BoundedTextSchema = z.string().min(1).refine(
  (value) => utf8Encoder.encode(value).byteLength <= PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
  {
    message: `Text exceeds ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} UTF-8 bytes`,
    params: { contractCode: "CONTEXT_WORK_LIMIT" },
  },
);
export const PlanningCatalogSurfaceTextV0Schema = BoundedTextSchema.refine(
  (value) => !forbiddenCatalogSurfaceCodePoint.test(value),
  { message: "Planning catalog surfaces must not contain invisible or model-framing controls" },
);
const BoundedArray = <T extends z.ZodTypeAny>(item: T) =>
  z.array(item).max(MAX_COLLECTION_ITEMS);
const PlanningCatalogAliasesV0Schema = z.preprocess(
  (value, ctx) => {
    if (!Array.isArray(value)) return value;
    const limit = planningCatalogRawAliasesLimitV0(value);
    if (limit !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: limit === "COUNT"
          ? `Planning catalog aliases exceed ${PLANNING_CATALOG_ALIASES_MAX_ITEMS_V0} raw items`
          : `Planning catalog aliases exceed ${PLANNING_CATALOG_ALIASES_MAX_RAW_UTF8_BYTES_V0} raw UTF-8 bytes`,
        params: { contractCode: "CONTEXT_WORK_LIMIT" },
      });
      return z.NEVER;
    }
    return value;
  },
  BoundedArray(PlanningCatalogSurfaceTextV0Schema),
);

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicateIndexes: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicateIndexes.push(index);
    seen.add(value);
  });
  return duplicateIndexes;
}

function uniqueStableIds(message: string) {
  return BoundedArray(StableIdSchema).superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
    }
  });
}

/** Narrow V0 completion for the design's otherwise undefined Focalization. */
export const FocalizationV0Schema = z
  .object({
    mode: z.enum(["SINGLE", "SHIFTING", "OMNISCIENT"]),
    scopeIds: uniqueStableIds("focalization scopeIds must be unique").min(1),
  })
  .strict();
export type FocalizationV0 = z.infer<typeof FocalizationV0Schema>;

/** Planner-owned proposal only. It contains no authoritative RevisionRef. */
export const ChapterSpecCandidateV0Schema = z
  .object({
    schemaVersion: z.literal(0),
    chapterId: StableIdSchema,
    chapterNumber: z.number().int().positive(),
    planningCatalogSnapshotId: StableIdSchema,
    objective: BoundedTextSchema,
    narrativeFunctions: BoundedArray(NarrativeFunctionSchema),
    riskFlags: BoundedArray(ChapterRiskFlagSchema),
    beats: BoundedArray(BeatContractV0Schema).min(1),
    codexUses: BoundedArray(CodexUseV0Schema).min(1),
    focalization: FocalizationV0Schema,
    length: LengthContractSchema,
    openingContractId: StableIdSchema.optional(),
    expectedStateDeltas: BoundedArray(ExpectedStateDeltaV0Schema),
  })
  .strict();
export type ChapterSpecCandidateV0 = z.infer<
  typeof ChapterSpecCandidateV0Schema
>;

export const PlannerChapterSpecCandidateEnvelopeV0Schema = z
  .object({
    kind: z.literal("CHAPTER_SPEC_CANDIDATE_V0"),
    payload: ChapterSpecCandidateV0Schema,
  })
  .strict();
export type PlannerChapterSpecCandidateEnvelopeV0 = z.infer<
  typeof PlannerChapterSpecCandidateEnvelopeV0Schema
>;

/** Parsed author memo with the machine-only candidate envelope removed. */
export const PlannerMemoArtifactV0Schema = z
  .object({
    schemaVersion: z.literal(0),
    parserVersion: StableIdSchema,
    chapterNumber: z.number().int().positive(),
    memoText: z.string().min(1).max(1_000_000),
    memoUtf8Hash: Sha256Schema,
    memoByteLength: z.number().int().positive(),
    candidateHash: Sha256Schema,
  })
  .strict();
export type PlannerMemoArtifactV0 = z.infer<typeof PlannerMemoArtifactV0Schema>;

export const ChapterSpecV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    chapterId: StableIdSchema,
    chapterNumber: z.number().int().positive(),
    planningCatalogSnapshotId: StableIdSchema,
    objective: BoundedTextSchema,
    narrativeFunctions: BoundedArray(NarrativeFunctionSchema),
    riskFlags: BoundedArray(ChapterRiskFlagSchema),
    beats: BoundedArray(BeatContractV0Schema).min(1),
    codexUses: BoundedArray(CodexUseV0Schema).min(1),
    focalization: FocalizationV0Schema,
    length: LengthContractSchema,
    openingContractRef: RevisionRefSchema.optional(),
    expectedStateDeltas: BoundedArray(ExpectedStateDeltaV0Schema),
  })
  .strict();
export type ChapterSpecV2 = z.infer<typeof ChapterSpecV2Schema>;

export const ChapterSpecArtifactV2Schema = z
  .object({
    artifactId: StableIdSchema,
    revision: RevisionRefSchema,
    spec: ChapterSpecV2Schema,
    planningInputSnapshot: RevisionRefSchema,
    runtimeStampedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type ChapterSpecArtifactV2 = z.infer<
  typeof ChapterSpecArtifactV2Schema
>;

export const PlanningCatalogEntityV0Schema = z
  .object({
    entityId: StableIdSchema,
    canonicalName: PlanningCatalogSurfaceTextV0Schema,
    aliases: PlanningCatalogAliasesV0Schema,
    kind: CodexKindSchema,
    supportedProfiles: BoundedArray(CodexUseProfileSchema).min(1),
  })
  .strict()
  .superRefine((entity, ctx) => {
    const surfaces = [entity.canonicalName, ...entity.aliases];
    for (const [index, surface] of surfaces.entries()) {
      if (utf8Encoder.encode(surface).byteLength > PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0) continue;
      let normalizedSurface: string;
      try {
        normalizedSurface = normalizePlanningCatalogSurfaceV0(surface, {
          maxInputCodePoints: PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
          maxOutputUtf8Bytes: PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0,
        });
      } catch (error) {
        if (!(error instanceof PlanningCatalogNormalizationLimitV0Error)) throw error;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: index === 0 ? ["canonicalName"] : ["aliases", index - 1],
          message: `Normalized planning catalog surface exceeds ${PLANNING_CATALOG_STRING_MAX_UTF8_BYTES_V0} UTF-8 bytes`,
          params: { contractCode: "CONTEXT_WORK_LIMIT" },
        });
        continue;
      }
      if (surface !== normalizedSurface) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: index === 0 ? ["canonicalName"] : ["aliases", index - 1],
          message: "Planning catalog surfaces must use the code-owned canonical normalization",
        });
      }
    }
    const sortedAliases = [...entity.aliases].sort();
    if (
      new Set(entity.aliases).size !== entity.aliases.length
      || sortedAliases.some((value, index) => value !== entity.aliases[index])
      || entity.aliases.includes(entity.canonicalName)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["aliases"],
        message: "Planning catalog aliases must be sorted, unique, and distinct from canonicalName",
      });
    }
    const sortedProfiles = [...entity.supportedProfiles].sort();
    if (
      new Set(entity.supportedProfiles).size !== entity.supportedProfiles.length
      || sortedProfiles.some((value, index) => value !== entity.supportedProfiles[index])
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["supportedProfiles"],
        message: "Planning catalog profiles must be sorted and unique",
      });
    }
  });
export type PlanningCatalogEntityV0 = z.infer<
  typeof PlanningCatalogEntityV0Schema
>;

export const PlanningOpeningContractV0Schema = z
  .object({
    openingContractId: StableIdSchema,
    revision: RevisionRefSchema,
  })
  .strict();
export type PlanningOpeningContractV0 = z.infer<
  typeof PlanningOpeningContractV0Schema
>;

export const PlanningCatalogSnapshotV0Schema = z
  .object({
    planningCatalogSnapshotId: StableIdSchema,
    revision: RevisionRefSchema,
    entities: BoundedArray(PlanningCatalogEntityV0Schema),
    openingContracts: BoundedArray(PlanningOpeningContractV0Schema),
  })
  .strict()
  .superRefine((catalog, ctx) => {
    for (const [path, ids] of [
      ["entities", catalog.entities.map((entity) => entity.entityId)],
      ["openingContracts", catalog.openingContracts.map((item) => item.openingContractId)],
    ] as const) {
      const sorted = [...ids].sort();
      if (new Set(ids).size !== ids.length || sorted.some((value, index) => value !== ids[index])) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message: `${path} must be sorted and unique by stable ID`,
        });
      }
    }
    const surfaces = new Map<string, string>();
    for (const entity of catalog.entities) {
      for (const surface of [entity.canonicalName, ...entity.aliases]) {
        const normalizedSurface = normalizePlanningCatalogSurfaceV0(surface);
        const priorEntityId = surfaces.get(normalizedSurface);
        if (priorEntityId !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entities"],
            message: `Planning catalog surface ${normalizedSurface} is ambiguous between ${priorEntityId} and ${entity.entityId}`,
            params: { contractCode: "AMBIGUOUS_FACT" },
          });
        } else {
          surfaces.set(normalizedSurface, entity.entityId);
        }
      }
    }
    if (planningCatalogUtf8BytesV0({
      entities: catalog.entities,
      openingContracts: catalog.openingContracts,
    }) > PLANNING_CATALOG_MAX_UTF8_BYTES_V0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["entities"],
        message: `Planning catalog exceeds ${PLANNING_CATALOG_MAX_UTF8_BYTES_V0} aggregate UTF-8 bytes`,
        params: { contractCode: "CONTEXT_WORK_LIMIT" },
      });
    }
  });
export type PlanningCatalogSnapshotV0 = z.infer<
  typeof PlanningCatalogSnapshotV0Schema
>;

export const ChapterSpecRevisionIssuanceV0Schema = z
  .object({
    authority: StableIdSchema,
    artifactId: StableIdSchema,
    revision: StableIdSchema,
  })
  .strict();
export type ChapterSpecRevisionIssuanceV0 = z.infer<
  typeof ChapterSpecRevisionIssuanceV0Schema
>;

export const ChapterSpecMaterializationAuthorityV0Schema = z
  .object({
    planningCatalog: PlanningCatalogSnapshotV0Schema,
    planningInputSnapshot: RevisionRefSchema,
    validationSupportRegistry: ValidationSupportRegistryEnvelopeV0Schema,
    runtimeArtifactId: StableIdSchema,
    runtimeStampedAt: z.string().datetime({ offset: true }),
    revisionIssuance: ChapterSpecRevisionIssuanceV0Schema,
  })
  .strict();
export type ChapterSpecMaterializationAuthorityV0 = z.infer<
  typeof ChapterSpecMaterializationAuthorityV0Schema
>;

export const UnboundMentionV0Schema = z
  .object({
    mentionId: StableIdSchema,
    detectedSurfaceHash: Sha256Schema,
  })
  .strict();
export type UnboundMentionV0 = z.infer<typeof UnboundMentionV0Schema>;

export const UnboundMentionReportV0Schema = z
  .object({
    candidateHash: Sha256Schema,
    memoUtf8Hash: Sha256Schema,
    memoByteLength: z.number().int().positive(),
    planningCatalogSnapshotId: StableIdSchema,
    planningCatalogRevision: RevisionRefSchema,
    detectorId: StableIdSchema,
    detectorVersion: StableIdSchema,
    mentions: BoundedArray(UnboundMentionV0Schema),
    resultHash: Sha256Schema,
  })
  .strict()
  .superRefine((report, ctx) => {
    for (const index of duplicateIndexes(report.mentions.map((item) => item.mentionId))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unbound mention IDs must be unique",
        path: ["mentions", index, "mentionId"],
      });
    }
  });
export type UnboundMentionReportV0 = z.infer<
  typeof UnboundMentionReportV0Schema
>;

/**
 * Externally supplied verification root. Runtime fixes these pins before any
 * artifact is materialized or accepted by a repository.
 */
export const ChapterSpecRuntimeVerificationRootV0Schema = z
  .object({
    candidate: ChapterSpecCandidateV0Schema,
    plannerMemoArtifact: PlannerMemoArtifactV0Schema,
    unboundMentionReport: UnboundMentionReportV0Schema,
    materializationAuthority: ChapterSpecMaterializationAuthorityV0Schema,
    expectedUnboundMentionReportHash: Sha256Schema,
    expectedMaterializationAuthorityHash: Sha256Schema,
    expectedValidationSupportRegistryHash: Sha256Schema,
    expectedPlanningCatalogRevision: RevisionRefSchema,
    expectedDetectorId: StableIdSchema,
    expectedDetectorVersion: StableIdSchema,
    expectedHeadRevision: RevisionRefSchema.nullable(),
  })
  .strict();
export type ChapterSpecRuntimeVerificationRootV0 = z.infer<
  typeof ChapterSpecRuntimeVerificationRootV0Schema
>;

export const OutlineCodexLinkCandidateV0Schema = z
  .object({
    linkId: StableIdSchema,
    beatId: StableIdSchema,
    entityId: StableIdSchema,
  })
  .strict();
export type OutlineCodexLinkCandidateV0 = z.infer<
  typeof OutlineCodexLinkCandidateV0Schema
>;

export const OutlineBeatCodexSeedInputV0Schema = z
  .object({
    beatId: StableIdSchema,
    required: z.boolean(),
    codexLinkIds: BoundedArray(StableIdSchema).min(1),
    links: BoundedArray(OutlineCodexLinkCandidateV0Schema),
    catalogEntities: BoundedArray(PlanningCatalogEntityV0Schema),
  })
  .strict();
export type OutlineBeatCodexSeedInputV0 = z.infer<
  typeof OutlineBeatCodexSeedInputV0Schema
>;

export const OutlineBeatCodexSeedResultV0Schema = z
  .object({
    dependency: BeatContractV0Schema.shape.dependency,
    codexUses: BoundedArray(CodexUseV0Schema).min(1),
  })
  .strict();
export type OutlineBeatCodexSeedResultV0 = z.infer<
  typeof OutlineBeatCodexSeedResultV0Schema
>;
