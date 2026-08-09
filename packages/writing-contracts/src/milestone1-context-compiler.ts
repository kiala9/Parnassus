import { z } from "zod";

import {
  ChapterRiskFlagSchema,
  CodexUseProfileSchema,
  NarrativeFunctionSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
  type CanonicalAtomRef,
} from "./milestone1-context-contract.js";
import {
  AuditorAgentConstraintProjectionSchema,
  ProseGeneratorProjectedTextSchema,
  AuditorProjectedTextSchema,
} from "./milestone1-projection-perimeter.js";
import {
  PinnedCanonicalAtomEnvelopeV0Schema,
  ProfileClosureProofV0Schema,
  SurfaceProjectionAuthorityV0Schema,
  SurfaceProjectionReceiptV0Schema,
} from "./milestone1-surface-projection.js";
import {
  ProseGeneratorContextPayloadSchema,
} from "./milestone1-agent-bundle.js";
import {
  BeatContractV0Schema,
  CanonicalAtomRefSchema,
  CharacterKnowledgeV0Schema,
  DisclosurePolicyV0Schema,
  ReaderDisclosureStateV0Schema,
  RuleEvaluationBindingSchema,
} from "./milestone1-context-contract.js";
import {
  ClaimValidationObligationSchema,
  EventOrderAuthorityV0Schema,
  ExpectedStateDeltaV0Schema,
  FrozenClaimMatcherSchema,
  PinnedReaderDisclosureStateV0Schema,
  SurfaceEvidenceBindingV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
} from "./milestone1-validation.js";
import {
  ChapterSpecArtifactV2Schema,
  UnboundMentionReportV0Schema,
} from "./milestone1-chapter-spec.js";
import {
  LengthContractSchema,
  RevisionRefSchema,
  Sha256Schema,
  WriterContextErrorCodeSchema,
} from "./writer-context-contract.js";

export const CONTEXT_COMPILER_MAX_DEPTH_V0 = 64;
export const CONTEXT_COMPILER_MAX_NODES_V0 = 50_000;
export const CONTEXT_COMPILER_MAX_WIDTH_V0 = 10_000;
export const CONTEXT_COMPILER_MAX_INPUT_UTF8_BYTES_V0 = 4_194_304;
export const CONTEXT_COMPILER_MAX_ITEMS_V0 = 10_000;
export const CONTEXT_COMPILER_MAX_TEXT_UTF8_BYTES_V0 = 65_536;

const encoder = new TextEncoder();
const NonnegativeIntegerSchema = z.number().int().nonnegative();
const PositiveIntegerSchema = z.number().int().positive();
const MachineTokenSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:@/+~-]*$/);
const BoundedTextSchema = z.string().min(1).refine(
  (value) => encoder.encode(value).byteLength <= CONTEXT_COMPILER_MAX_TEXT_UTF8_BYTES_V0,
  { message: "Text exceeds compiler-contract UTF-8 limit", params: { contractCode: "CONTEXT_WORK_LIMIT" } },
);
const PathPartSchema = z.union([MachineTokenSchema, NonnegativeIntegerSchema]);
const BoundedArray = <T extends z.ZodTypeAny>(item: T) =>
  z.array(item).max(CONTEXT_COMPILER_MAX_ITEMS_V0);

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function addCanonicalUniqueIssues<T>(
  values: readonly T[],
  key: (value: T) => string,
  ctx: z.RefinementCtx,
  label: string,
): void {
  let previous: string | undefined;
  values.forEach((value, index) => {
    const current = key(value);
    if (previous !== undefined && compareCodeUnits(previous, current) >= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${label} must be canonical-sorted and unique`,
        path: [index],
      });
    }
    previous = current;
  });
}

type SafeTreeResult = { ok: true } | { ok: false; message: string };

/** Descriptor-only preflight. It never invokes caller accessors or repairs input. */
function inspectCompilerPlainDataV0(root: unknown): SafeTreeResult {
  type Frame = { value: unknown; depth: number; exit: boolean };
  const stack: Frame[] = [{ value: root, depth: 0, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  let bytes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      const value = frame.value;
      if (frame.exit) {
        active.delete(value as object);
        continue;
      }
      nodes += 1;
      if (nodes > CONTEXT_COMPILER_MAX_NODES_V0) return { ok: false, message: "Input exceeds node limit" };
      if (frame.depth > CONTEXT_COMPILER_MAX_DEPTH_V0) return { ok: false, message: "Input exceeds depth limit" };
      if (typeof value === "string") {
        bytes += encoder.encode(value).byteLength;
      } else if (value === null || typeof value === "boolean") {
        bytes += 5;
      } else if (typeof value === "number") {
        if (!Number.isFinite(value)) return { ok: false, message: "Input contains a non-finite number" };
        bytes += 24;
      } else if (typeof value !== "object") {
        return { ok: false, message: "Input contains a non-data value" };
      } else {
        if (active.has(value)) return { ok: false, message: "Input must be acyclic" };
        active.add(value);
        stack.push({ value, depth: frame.depth, exit: true });
        const prototype = Object.getPrototypeOf(value);
        if (Array.isArray(value)) {
          if (prototype !== Array.prototype) return { ok: false, message: "Arrays must use the standard prototype" };
          const length = Object.getOwnPropertyDescriptor(value, "length");
          if (length === undefined || !("value" in length) || !Number.isSafeInteger(length.value) || length.value < 0) {
            return { ok: false, message: "Array length is not a safe data property" };
          }
          if (length.value > CONTEXT_COMPILER_MAX_WIDTH_V0) return { ok: false, message: "Input exceeds width limit" };
          const keys = Reflect.ownKeys(value);
          if (keys.length !== length.value + 1) return { ok: false, message: "Arrays must be dense and exact" };
          for (let index = length.value - 1; index >= 0; index -= 1) {
            const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
            if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
              return { ok: false, message: "Arrays must contain enumerable data properties only" };
            }
            stack.push({ value: descriptor.value, depth: frame.depth + 1, exit: false });
          }
          if (keys.some((key) => key !== "length" && (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= length.value))) {
            return { ok: false, message: "Arrays must not contain extra properties" };
          }
        } else {
          if (prototype !== Object.prototype && prototype !== null) return { ok: false, message: "Objects must be plain data" };
          const keys = Reflect.ownKeys(value);
          if (keys.length > CONTEXT_COMPILER_MAX_WIDTH_V0) return { ok: false, message: "Input exceeds width limit" };
          if (keys.some((key) => typeof key !== "string")) return { ok: false, message: "Symbol keys are not allowed" };
          for (let index = keys.length - 1; index >= 0; index -= 1) {
            const key = keys[index] as string;
            bytes += encoder.encode(key).byteLength;
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
              return { ok: false, message: "Objects must contain enumerable data properties only" };
            }
            stack.push({ value: descriptor.value, depth: frame.depth + 1, exit: false });
          }
        }
      }
      if (bytes > CONTEXT_COMPILER_MAX_INPUT_UTF8_BYTES_V0) return { ok: false, message: "Input exceeds UTF-8 byte limit" };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Input could not be safely inspected" };
  }
}

function samePlainDataValueV0(left: unknown, right: unknown): boolean {
  const stack: Array<readonly [unknown, unknown]> = [[left, right]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (Object.is(a, b)) continue;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const aKeys = Reflect.ownKeys(a).filter((key) => key !== "length");
    const bKeys = Reflect.ownKeys(b).filter((key) => key !== "length");
    if (aKeys.length !== bKeys.length) return false;
    const bKeySet = new Set(bKeys);
    for (const key of aKeys) {
      if (!bKeySet.has(key)) return false;
      const aDescriptor = Object.getOwnPropertyDescriptor(a, key);
      const bDescriptor = Object.getOwnPropertyDescriptor(b, key);
      if (aDescriptor === undefined || bDescriptor === undefined || !("value" in aDescriptor) || !("value" in bDescriptor)) return false;
      stack.push([aDescriptor.value, bDescriptor.value]);
    }
  }
  return true;
}

function guardedSchema<T extends z.ZodTypeAny>(schema: T): z.ZodType<z.output<T>> {
  return z.unknown().transform((input, ctx): z.output<T> => {
    const inspection = inspectCompilerPlainDataV0(input);
    if (!inspection.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: inspection.message,
        params: { contractCode: "CONTEXT_WORK_LIMIT" },
      });
      return z.NEVER;
    }
    try {
      const parsed = schema.safeParse(input);
      if (parsed.success) {
        if (samePlainDataValueV0(input, parsed.data)) return parsed.data;
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Compiler contracts never normalize, default, or repair caller data" });
        return z.NEVER;
      }
      for (const issue of parsed.error.issues) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: issue.message,
          path: issue.path,
        });
      }
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Input could not be safely parsed" });
    }
    return z.NEVER;
  });
}

export type DeepReadonlyV0<T> =
  T extends (...args: never[]) => unknown ? T
    : T extends readonly (infer U)[] ? ReadonlyArray<DeepReadonlyV0<U>>
      : T extends object ? { readonly [K in keyof T]: DeepReadonlyV0<T[K]> }
        : T;

export const CompileErrorV0Schema = z.object({
  errorId: MachineTokenSchema,
  code: WriterContextErrorCodeSchema,
  requirementId: MachineTokenSchema.optional(),
  dependencyKey: MachineTokenSchema.optional(),
  path: BoundedArray(PathPartSchema),
  detailKey: MachineTokenSchema,
}).strict();
export type CompileErrorV0 = DeepReadonlyV0<z.infer<typeof CompileErrorV0Schema>>;

export const RequirementStatusV0Schema = z.enum([
  "RESOLVED", "MISSING", "AMBIGUOUS", "POLICY_CONFLICT", "REVISION_CONFLICT",
]);
export type RequirementStatusV0 = z.infer<typeof RequirementStatusV0Schema>;

function atomRefKey(ref: CanonicalAtomRef): string {
  return ref.kind === "FACT"
    ? `FACT:${ref.factId}@${ref.revision}`
    : `RULE:${ref.ruleId}@${ref.revision}`;
}

export const RequirementResultV0Schema = z.object({
  requirementId: MachineTokenSchema,
  codexUseId: MachineTokenSchema,
  entityId: MachineTokenSchema,
  profile: CodexUseProfileSchema,
  effectiveRequired: z.boolean(),
  usage: UsageRequirementSchema,
  surface: SurfacePolicySchema,
  beatIds: BoundedArray(MachineTokenSchema).min(1),
  atomRefs: BoundedArray(CanonicalAtomRefSchema),
  provenanceIds: BoundedArray(MachineTokenSchema).min(1),
  status: RequirementStatusV0Schema,
}).strict().superRefine((requirement, ctx) => {
  addCanonicalUniqueIssues(requirement.beatIds, (value) => value, ctx, "beatIds");
  addCanonicalUniqueIssues(requirement.atomRefs, atomRefKey, ctx, "atomRefs");
  addCanonicalUniqueIssues(requirement.provenanceIds, (value) => value, ctx, "provenanceIds");
  if (requirement.status === "RESOLVED" && requirement.atomRefs.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "RESOLVED requirements need atomRefs", path: ["atomRefs"] });
  }
});
export type RequirementResultV0 = DeepReadonlyV0<z.infer<typeof RequirementResultV0Schema>>;

const RequiredPlanV0InnerSchema = z.object({
  schemaVersion: z.literal("required-plan-v0"),
  chapterSpecRevision: RevisionRefSchema,
  requirements: BoundedArray(RequirementResultV0Schema),
  requiredRequirementIds: BoundedArray(MachineTokenSchema),
  optionalRequirementIds: BoundedArray(MachineTokenSchema),
  blockers: BoundedArray(CompileErrorV0Schema),
}).strict().superRefine((plan, ctx) => {
  addCanonicalUniqueIssues(plan.requirements, (item) => item.requirementId, ctx, "requirements");
  addCanonicalUniqueIssues(plan.requiredRequirementIds, (value) => value, ctx, "requiredRequirementIds");
  addCanonicalUniqueIssues(plan.optionalRequirementIds, (value) => value, ctx, "optionalRequirementIds");
  addCanonicalUniqueIssues(plan.blockers, (item) => item.errorId, ctx, "blockers");
  const known = new Set(plan.requirements.map((item) => item.requirementId));
  const required = new Set(plan.requiredRequirementIds);
  plan.requiredRequirementIds.forEach((id, index) => {
    if (!known.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Unknown required requirement", path: ["requiredRequirementIds", index] });
  });
  plan.optionalRequirementIds.forEach((id, index) => {
    if (!known.has(id) || required.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Optional requirement must be known and disjoint", path: ["optionalRequirementIds", index] });
  });
});
export const RequiredPlanV0Schema = guardedSchema(RequiredPlanV0InnerSchema);
export type RequiredPlanV0 = DeepReadonlyV0<z.infer<typeof RequiredPlanV0InnerSchema>>;

export const CompileDependencyCategoryV0Schema = z.enum([
  "CHAPTER_SPEC", "ENTITY_CATALOG", "ALIAS_CATALOG", "OUTLINE", "CANONICAL_ATOM",
  "STORY_EVENT", "STORY_EVENT_ORDER", "DISCLOSURE_POLICY", "SAFE_HINT",
  "READER_DISCLOSURE", "CHARACTER_KNOWLEDGE", "AUTHOR_ACCESS", "MANUSCRIPT_ANCHOR",
  "REFERENCE_TEXT", "OPENING_CONTRACT", "RULE_STACK", "STYLE", "PROJECTION_REGISTRY",
  "VALIDATION_REGISTRY", "CLAIM_MATCHER_REGISTRY", "PROFILE_CLOSURE_REGISTRY",
  "CHAPTER_FIELD_PROJECTOR",
]);
export type CompileDependencyCategoryV0 = z.infer<typeof CompileDependencyCategoryV0Schema>;

export const StableReadHandleV0Schema = z.object({
  stableId: MachineTokenSchema,
  authority: MachineTokenSchema,
  revision: MachineTokenSchema,
  contentHash: Sha256Schema,
}).strict();
export type StableReadHandleV0 = DeepReadonlyV0<z.infer<typeof StableReadHandleV0Schema>>;

export const CompileDependencyEvidenceEntryV0Schema = z.object({
  category: CompileDependencyCategoryV0Schema,
  handles: BoundedArray(StableReadHandleV0Schema),
  dependencySetHash: Sha256Schema,
}).strict().superRefine((entry, ctx) => {
  addCanonicalUniqueIssues(entry.handles, (item) => `${item.stableId}@${item.revision}@${item.contentHash}`, ctx, "handles");
});

export const CompileDependencyEvidenceV0Schema = z.object({
  entries: BoundedArray(CompileDependencyEvidenceEntryV0Schema),
}).strict().superRefine((evidence, ctx) => {
  addCanonicalUniqueIssues(evidence.entries, (item) => item.category, ctx, "evidence entries");
});
export type CompileDependencyEvidenceV0 = DeepReadonlyV0<z.infer<typeof CompileDependencyEvidenceV0Schema>>;

export const CandidateProvenanceV0Schema = z.enum(["REQUIRED", "OPTIONAL"]);
export const CandidateSourceV0Schema = z.enum(["REQUIRED_PLAN", "OUTLINE", "CONTEXT_SCOUT"]);

export const FrozenCanonicalCandidateV0Schema = z.object({
  kind: z.literal("CANONICAL_ATOM"),
  candidateId: MachineTokenSchema,
  provenance: CandidateProvenanceV0Schema,
  source: CandidateSourceV0Schema,
  sourceHandle: StableReadHandleV0Schema,
  provenanceIds: BoundedArray(MachineTokenSchema).min(1),
  codexUseId: MachineTokenSchema,
  beatIds: BoundedArray(MachineTokenSchema).min(1),
  profile: CodexUseProfileSchema,
  atom: PinnedCanonicalAtomEnvelopeV0Schema,
  profileClosure: ProfileClosureProofV0Schema,
}).strict();

export const FrozenProjectedTextCandidateV0Schema = z.object({
  kind: z.enum(["CONTINUITY", "ANCHOR", "STYLE", "REFERENCE_TEXT"]),
  candidateId: MachineTokenSchema,
  provenance: CandidateProvenanceV0Schema,
  source: CandidateSourceV0Schema,
  sourceHandle: StableReadHandleV0Schema,
  provenanceIds: BoundedArray(MachineTokenSchema).min(1),
  projectedText: ProseGeneratorProjectedTextSchema,
  nonCanonicalFlavor: z.boolean().optional(),
}).strict();

export const FrozenCandidateV0Schema = z.union([
  FrozenCanonicalCandidateV0Schema,
  FrozenProjectedTextCandidateV0Schema,
]);
export type FrozenCandidateV0 = DeepReadonlyV0<z.infer<typeof FrozenCandidateV0Schema>>;

const FrozenCandidateSetV0InnerSchema = z.object({
  schemaVersion: z.literal("frozen-candidate-set-v0"),
  candidateSetId: MachineTokenSchema,
  revision: MachineTokenSchema,
  contentHash: Sha256Schema,
  candidates: BoundedArray(FrozenCandidateV0Schema),
}).strict().superRefine((set, ctx) => {
  addCanonicalUniqueIssues(set.candidates, (item) => item.candidateId, ctx, "candidates");
  set.candidates.forEach((candidate, index) => {
    addCanonicalUniqueIssues(candidate.provenanceIds, (value) => value, ctx, `candidate ${index} provenanceIds`);
    if (candidate.source === "CONTEXT_SCOUT" && candidate.provenance !== "OPTIONAL") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ContextScout candidates are optional", path: ["candidates", index, "provenance"] });
    }
    if (candidate.kind === "CANONICAL_ATOM") {
      addCanonicalUniqueIssues(candidate.beatIds, (value) => value, ctx, `candidate ${index} beatIds`);
    }
  });
});
export const FrozenCandidateSetV0Schema = guardedSchema(FrozenCandidateSetV0InnerSchema);
export type FrozenCandidateSetV0 = DeepReadonlyV0<z.infer<typeof FrozenCandidateSetV0InnerSchema>>;

export const ChapterFieldKindV0Schema = z.enum([
  "OBJECTIVE", "BEAT_INTENT", "FOCALIZATION_INSTRUCTION", "CONTINUITY",
  "STYLE", "ANCHOR", "REFERENCE_TEXT",
]);

export const ChapterFieldProjectionRecordV0Schema = z.object({
  projectionId: MachineTokenSchema,
  fieldKind: ChapterFieldKindV0Schema,
  fieldId: MachineTokenSchema,
  sourceHandle: StableReadHandleV0Schema,
  sourcePath: BoundedArray(PathPartSchema).min(1),
  sourceTextHash: Sha256Schema,
  proseProjection: ProseGeneratorProjectedTextSchema,
  auditorProjection: AuditorProjectedTextSchema.optional(),
}).strict();

const ChapterFieldProjectionAuthorityV0InnerSchema = z.object({
  authorityId: MachineTokenSchema,
  revision: MachineTokenSchema,
  contentHash: Sha256Schema,
  projectorVersion: MachineTokenSchema,
  projectionPolicyHash: Sha256Schema,
  records: BoundedArray(ChapterFieldProjectionRecordV0Schema),
}).strict().superRefine((authority, ctx) => {
  addCanonicalUniqueIssues(authority.records, (record) => `${record.fieldKind}:${record.fieldId}`, ctx, "projection records");
  authority.records.forEach((record, index) => {
    if (record.proseProjection.projectionPolicyHash !== authority.projectionPolicyHash ||
        (record.auditorProjection !== undefined && record.auditorProjection.projectionPolicyHash !== authority.projectionPolicyHash)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Field projections must use the pinned policy", path: ["records", index] });
    }
  });
});
export const ChapterFieldProjectionAuthorityV0Schema = guardedSchema(ChapterFieldProjectionAuthorityV0InnerSchema);
export type ChapterFieldProjectionAuthorityV0 = DeepReadonlyV0<z.infer<typeof ChapterFieldProjectionAuthorityV0InnerSchema>>;

export const CompilerPolicyPinsV0Schema = z.object({
  compilerVersion: MachineTokenSchema,
  canonicalSerializationVersion: MachineTokenSchema,
  tokenizerId: MachineTokenSchema,
  tokenizerVersion: MachineTokenSchema,
  packerVersion: MachineTokenSchema,
  workPolicyVersion: MachineTokenSchema,
  chapterFieldProjectorVersion: MachineTokenSchema,
}).strict();

const CompileContextInputV0InnerSchema = z.object({
  schemaVersion: z.literal("compile-context-input-v0"),
  chapterSpec: ChapterSpecArtifactV2Schema,
  expectedChapterSpecRevision: RevisionRefSchema,
  unboundMentionReport: UnboundMentionReportV0Schema,
  expectedUnboundMentionReportHash: Sha256Schema,
  surfaceProjectionAuthority: SurfaceProjectionAuthorityV0Schema,
  chapterFieldProjectionAuthority: ChapterFieldProjectionAuthorityV0Schema,
  validationSupportRegistry: ValidationSupportRegistryEnvelopeV0Schema,
  expectedValidationSupportRegistryHash: Sha256Schema,
  eventOrder: EventOrderAuthorityV0Schema,
  disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
  readerDisclosureStates: BoundedArray(PinnedReaderDisclosureStateV0Schema),
  characterKnowledge: BoundedArray(CharacterKnowledgeV0Schema),
  ruleBindings: BoundedArray(RuleEvaluationBindingSchema),
  policyPins: CompilerPolicyPinsV0Schema,
}).strict();
export const CompileContextInputV0Schema = guardedSchema(CompileContextInputV0InnerSchema);
export type CompileContextInputV0 = DeepReadonlyV0<z.infer<typeof CompileContextInputV0InnerSchema>>;

export const UnboundAgentContextsV0Schema = z.object({
  proseContext: ProseGeneratorContextPayloadSchema,
  auditorOnlyProjections: BoundedArray(AuditorAgentConstraintProjectionSchema),
}).strict();
export type UnboundAgentContextsV0 = DeepReadonlyV0<z.infer<typeof UnboundAgentContextsV0Schema>>;

export const UnboundValidationObligationsV0Schema = z.object({
  beats: BoundedArray(BeatContractV0Schema),
  claimValidationObligations: BoundedArray(ClaimValidationObligationSchema),
  claimMatchers: BoundedArray(FrozenClaimMatcherSchema),
  surfaceEvidence: BoundedArray(SurfaceEvidenceBindingV0Schema),
  expectedStateDeltas: BoundedArray(ExpectedStateDeltaV0Schema),
  disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
  readerDisclosureStates: BoundedArray(ReaderDisclosureStateV0Schema),
  characterKnowledge: BoundedArray(CharacterKnowledgeV0Schema),
  lengthContract: LengthContractSchema,
}).strict().superRefine((value, ctx) => {
  addCanonicalUniqueIssues(value.claimValidationObligations, (item) => item.obligationId, ctx, "claim obligations");
  addCanonicalUniqueIssues(value.claimMatchers, (item) => `${item.claimSchemaId}@${item.claimSchemaVersion}@${item.matcherVersion}`, ctx, "claim matchers");
  addCanonicalUniqueIssues(value.surfaceEvidence, (item) => item.requirementId, ctx, "surface evidence");
});
export type UnboundValidationObligationsV0 = DeepReadonlyV0<z.infer<typeof UnboundValidationObligationsV0Schema>>;

export const TypedRouteSignalsV0Schema = z.object({
  chapterId: MachineTokenSchema,
  chapterNumber: PositiveIntegerSchema,
  narrativeFunctions: BoundedArray(NarrativeFunctionSchema),
  riskFlags: BoundedArray(ChapterRiskFlagSchema),
  openingContractRef: RevisionRefSchema.optional(),
  codexUseProfiles: BoundedArray(CodexUseProfileSchema),
  requiredBeatCount: NonnegativeIntegerSchema,
  disclosureOperationCount: NonnegativeIntegerSchema,
  expectedStateDeltaCount: NonnegativeIntegerSchema,
  forbiddenProjectionCount: NonnegativeIntegerSchema,
  hintOnlyProjectionCount: NonnegativeIntegerSchema,
}).strict().superRefine((signals, ctx) => {
  addCanonicalUniqueIssues(signals.narrativeFunctions, (value) => value, ctx, "narrativeFunctions");
  addCanonicalUniqueIssues(signals.riskFlags, (value) => value, ctx, "riskFlags");
  addCanonicalUniqueIssues(signals.codexUseProfiles, (value) => value, ctx, "codexUseProfiles");
});
export type TypedRouteSignalsV0 = DeepReadonlyV0<z.infer<typeof TypedRouteSignalsV0Schema>>;

export const TokenizerPolicyV0Schema = z.object({
  tokenizerId: MachineTokenSchema,
  tokenizerVersion: MachineTokenSchema,
  countingUnit: z.literal("MODEL_INPUT_TOKEN"),
}).strict();
export const PackerPolicyV0Schema = z.object({
  packerVersion: MachineTokenSchema,
  hardTokenCap: PositiveIntegerSchema,
  optionalTokenCap: NonnegativeIntegerSchema,
  optionalShareBasisPointsCap: z.number().int().min(0).max(10_000),
  requiredCompressionModes: z.tuple([z.literal("FULL"), z.literal("REGISTERED_SHORT")]),
  truncationPolicy: z.literal("FORBIDDEN"),
}).strict();
export const CompilerWorkPolicyV0Schema = z.object({
  workPolicyVersion: MachineTokenSchema,
  maxNodes: PositiveIntegerSchema,
  maxEdges: PositiveIntegerSchema,
  maxDepth: PositiveIntegerSchema,
  maxFanOut: PositiveIntegerSchema,
  maxCandidateCount: PositiveIntegerSchema,
  maxCandidateBytes: PositiveIntegerSchema,
  maxWorkUnits: PositiveIntegerSchema,
}).strict();

export const CompilePolicySnapshotV0Schema = z.object({
  tokenizer: TokenizerPolicyV0Schema,
  packer: PackerPolicyV0Schema,
  work: CompilerWorkPolicyV0Schema,
}).strict();
export type CompilePolicySnapshotV0 = DeepReadonlyV0<z.infer<typeof CompilePolicySnapshotV0Schema>>;

/** V0 policy is code-owned; callers may pin these identities but cannot tune the values. */
export const CODE_OWNED_COMPILE_POLICY_V0 = Object.freeze({
  tokenizer: Object.freeze({
    tokenizerId: "muses-context-tokenizer-v0",
    tokenizerVersion: "0",
    countingUnit: "MODEL_INPUT_TOKEN" as const,
  }),
  packer: Object.freeze({
    packerVersion: "muses-context-packer-v0",
    hardTokenCap: 14_000,
    optionalTokenCap: 1_200,
    optionalShareBasisPointsCap: 1_500,
    requiredCompressionModes: Object.freeze(["FULL", "REGISTERED_SHORT"] as const),
    truncationPolicy: "FORBIDDEN" as const,
  }),
  work: Object.freeze({
    workPolicyVersion: "muses-context-work-v0",
    maxNodes: CONTEXT_COMPILER_MAX_NODES_V0,
    maxEdges: 100_000,
    maxDepth: CONTEXT_COMPILER_MAX_DEPTH_V0,
    maxFanOut: CONTEXT_COMPILER_MAX_WIDTH_V0,
    maxCandidateCount: CONTEXT_COMPILER_MAX_ITEMS_V0,
    maxCandidateBytes: CONTEXT_COMPILER_MAX_INPUT_UTF8_BYTES_V0,
    maxWorkUnits: 1_000_000,
  }),
}) satisfies CompilePolicySnapshotV0;

export const CompileTokenStatsV0Schema = z.object({
  hardTokenCap: PositiveIntegerSchema,
  requiredCoreTokens: NonnegativeIntegerSchema,
  optionalCandidateTokens: NonnegativeIntegerSchema,
  admittedOptionalTokens: NonnegativeIntegerSchema,
  totalPackedTokens: NonnegativeIntegerSchema,
  droppedOptionalCount: NonnegativeIntegerSchema,
  requiredShortRenderingCount: NonnegativeIntegerSchema,
}).strict();
export const CompileWorkStatsV0Schema = z.object({
  nodesVisited: NonnegativeIntegerSchema,
  edgesVisited: NonnegativeIntegerSchema,
  maxDepthObserved: NonnegativeIntegerSchema,
  maxFanOutObserved: NonnegativeIntegerSchema,
  candidatesVisited: NonnegativeIntegerSchema,
  candidateBytesVisited: NonnegativeIntegerSchema,
  workUnits: NonnegativeIntegerSchema,
}).strict();

export const PackTraceActionV0Schema = z.enum([
  "ADMIT_REQUIRED", "ADMIT_OPTIONAL", "MERGE_OPTIONAL_PROVENANCE", "DROP_OPTIONAL_CONFLICT",
  "DROP_OPTIONAL_BUDGET", "USE_REGISTERED_SHORT_RENDERING", "DEDUPE", "BLOCK_CORE_OVER_BUDGET",
]);
export const PackTraceEntryV0Schema = z.object({
  sequence: NonnegativeIntegerSchema,
  candidateId: MachineTokenSchema,
  action: PackTraceActionV0Schema,
  beforeTokens: NonnegativeIntegerSchema,
  afterTokens: NonnegativeIntegerSchema,
  reasonCode: WriterContextErrorCodeSchema.optional(),
}).strict();
export const DeterministicPackTraceV0Schema = z.object({
  policy: CompilePolicySnapshotV0Schema,
  entries: BoundedArray(PackTraceEntryV0Schema),
}).strict().superRefine((trace, ctx) => {
  trace.entries.forEach((entry, index) => {
    if (entry.sequence !== index) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace sequence must be contiguous", path: ["entries", index, "sequence"] });
  });
});

export const CompileStatsV0Schema = z.object({
  token: CompileTokenStatsV0Schema,
  work: CompileWorkStatsV0Schema,
}).strict();
export type CompileStatsV0 = DeepReadonlyV0<z.infer<typeof CompileStatsV0Schema>>;

export const ProjectionReceiptSetV0Schema = z.object({
  surface: BoundedArray(SurfaceProjectionReceiptV0Schema),
  chapterFieldAuthorityHash: Sha256Schema,
}).strict();

export const ReadyUnboundCompileResultV0Schema = z.object({
  status: z.literal("READY"),
  requirements: BoundedArray(RequirementResultV0Schema),
  blockers: z.tuple([]),
  contexts: UnboundAgentContextsV0Schema,
  validation: UnboundValidationObligationsV0Schema,
  routeSignals: TypedRouteSignalsV0Schema,
  evidence: CompileDependencyEvidenceV0Schema,
  stats: CompileStatsV0Schema,
  packTrace: DeterministicPackTraceV0Schema,
  requiredCoreHash: Sha256Schema,
  projectionReceipts: ProjectionReceiptSetV0Schema,
}).strict();

export const BlockedUnboundCompileResultV0Schema = z.object({
  status: z.literal("BLOCKED"),
  requirements: BoundedArray(RequirementResultV0Schema),
  blockers: BoundedArray(CompileErrorV0Schema).min(1),
  evidence: CompileDependencyEvidenceV0Schema,
  stats: CompileStatsV0Schema,
}).strict();

const UnboundCompileResultV0InnerSchema = z.discriminatedUnion("status", [
  ReadyUnboundCompileResultV0Schema,
  BlockedUnboundCompileResultV0Schema,
]);
export const UnboundCompileResultV0Schema = guardedSchema(UnboundCompileResultV0InnerSchema);
export type ReadyUnboundCompileResultV0 = DeepReadonlyV0<z.infer<typeof ReadyUnboundCompileResultV0Schema>>;
export type BlockedUnboundCompileResultV0 = DeepReadonlyV0<z.infer<typeof BlockedUnboundCompileResultV0Schema>>;
export type UnboundCompileResultV0 = ReadyUnboundCompileResultV0 | BlockedUnboundCompileResultV0;
