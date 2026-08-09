import { z } from "zod";

import {
  ChapterRiskFlagSchema,
  CodexUseProfileSchema,
  JsonValueSchema,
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
const PathPartSchema = z.union([MachineTokenSchema, NonnegativeIntegerSchema]);
const BoundedArray = <T extends z.ZodTypeAny>(item: T) =>
  z.array(item).max(CONTEXT_COMPILER_MAX_ITEMS_V0);

/** Canonical ordering is unsigned UTF-8 byte lexicographic order, never locale order. */
export function compareCanonicalUtf8V0(left: string, right: string): number {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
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
    if (previous !== undefined && compareCanonicalUtf8V0(previous, current) >= 0) {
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

function cloneAndDeepFreezeV0<T>(value: T): DeepReadonlyV0<T> {
  const clone = (current: unknown): unknown => {
    if (current === null || typeof current !== "object") return current;
    if (Array.isArray(current)) {
      return Object.freeze(current.map((item) => clone(item)));
    }
    const output: Record<string, unknown> = {};
    for (const key of Reflect.ownKeys(current) as string[]) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key)!;
      output[key] = clone((descriptor as PropertyDescriptor & { value: unknown }).value);
    }
    return Object.freeze(output);
  };
  return clone(value) as DeepReadonlyV0<T>;
}

function guardedSchema<T extends z.ZodTypeAny>(schema: T): z.ZodType<DeepReadonlyV0<z.output<T>>> {
  return z.unknown().transform((input, ctx): DeepReadonlyV0<z.output<T>> => {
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
        if (samePlainDataValueV0(input, parsed.data)) return cloneAndDeepFreezeV0(parsed.data);
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Compiler contracts never normalize, default, or repair caller data" });
        return z.NEVER;
      }
      for (const issue of parsed.error.issues) {
        const forwarded = {
          code: z.ZodIssueCode.custom,
          message: issue.message,
          path: issue.path,
          ...(issue.code === "custom" && issue.params !== undefined ? { params: issue.params } : {}),
        };
        ctx.addIssue(forwarded);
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

export const CompileStageErrorCodeV0Schema = z.enum([
  "INCOMPLETE_CONTEXT_CONTRACT",
  "CONTRACT_EDGE_MISMATCH",
  "UNBOUND_CODEX_MENTION",
  "UNRESOLVED_REF",
  "UNSUPPORTED_PROJECTION",
  "UNSUPPORTED_CANON_CONSTRAINT",
  "UNVALIDATED_HARD_CLAIM",
  "AMBIGUOUS_FACT",
  "POLICY_CONFLICT",
  "DISCLOSURE_CONFLICT",
  "DISCLOSURE_COVERAGE_UNAVAILABLE",
  "POV_POLICY_CONFLICT",
  "POV_COVERAGE_UNAVAILABLE",
  "AMBIGUOUS_KNOWLEDGE",
  "STALE_CONTEXT",
  "CONTEXT_HASH_MISMATCH",
  "PROJECTION_PERIMETER_VIOLATION",
  "CONTEXT_WORK_LIMIT",
  "CORE_OVER_BUDGET",
  "OPTIONAL_SOURCE_CONFLICT",
]);
export type CompileStageErrorCodeV0 = z.infer<typeof CompileStageErrorCodeV0Schema>;

const CompileErrorV0InnerSchema = z.object({
  errorId: MachineTokenSchema,
  code: CompileStageErrorCodeV0Schema,
  requirementId: MachineTokenSchema.optional(),
  dependencyKey: MachineTokenSchema.optional(),
  path: BoundedArray(PathPartSchema),
  detailKey: MachineTokenSchema,
}).strict();
export const CompileErrorV0Schema = guardedSchema(CompileErrorV0InnerSchema);
export type CompileErrorV0 = DeepReadonlyV0<z.infer<typeof CompileErrorV0InnerSchema>>;

export const RequirementStatusV0Schema = z.enum([
  "RESOLVED", "MISSING", "AMBIGUOUS", "POLICY_CONFLICT", "REVISION_CONFLICT",
]);
export type RequirementStatusV0 = z.infer<typeof RequirementStatusV0Schema>;

function atomRefKey(ref: CanonicalAtomRef): string {
  return ref.kind === "FACT"
    ? `FACT:${ref.factId}@${ref.revision}`
    : `RULE:${ref.ruleId}@${ref.revision}`;
}

const RequirementResultV0InnerSchema = z.object({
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
  if (requirement.status !== "RESOLVED" && requirement.atomRefs.length !== 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Unresolved requirements cannot expose partial atomRefs", path: ["atomRefs"] });
  }
});
export const RequirementResultV0Schema = guardedSchema(RequirementResultV0InnerSchema);
export type RequirementResultV0 = DeepReadonlyV0<z.infer<typeof RequirementResultV0InnerSchema>>;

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
  const expectedRequired = plan.requirements.filter((item) => item.effectiveRequired).map((item) => item.requirementId);
  const expectedOptional = plan.requirements.filter((item) => !item.effectiveRequired).map((item) => item.requirementId);
  if (JSON.stringify(plan.requiredRequirementIds) !== JSON.stringify(expectedRequired)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "requiredRequirementIds must exactly equal effectiveRequired requirements", path: ["requiredRequirementIds"] });
  }
  if (JSON.stringify(plan.optionalRequirementIds) !== JSON.stringify(expectedOptional)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "optionalRequirementIds must exactly equal non-required requirements", path: ["optionalRequirementIds"] });
  }
  const byId = new Map(plan.requirements.map((item) => [item.requirementId, item]));
  const blockingRequirementIds = new Set<string>();
  plan.blockers.forEach((blocker, index) => {
    if (blocker.code === "OPTIONAL_SOURCE_CONFLICT") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "OPTIONAL_SOURCE_CONFLICT is trace-only and cannot block compilation", path: ["blockers", index, "code"] });
    }
    if (blocker.requirementId === undefined) return;
    const requirement = byId.get(blocker.requirementId);
    if (requirement === undefined || !requirement.effectiveRequired || requirement.status === "RESOLVED") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Requirement blocker must identify an unresolved effective-required item", path: ["blockers", index, "requirementId"] });
    }
    blockingRequirementIds.add(blocker.requirementId);
  });
  plan.requirements.forEach((requirement, index) => {
    if (requirement.effectiveRequired && requirement.status !== "RESOLVED" && !blockingRequirementIds.has(requirement.requirementId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Every unresolved required requirement needs a blocker", path: ["requirements", index, "status"] });
    }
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

const StableReadHandleV0InnerSchema = z.object({
  stableId: MachineTokenSchema,
  authority: MachineTokenSchema,
  revision: MachineTokenSchema,
  contentHash: Sha256Schema,
}).strict();
export const StableReadHandleV0Schema = guardedSchema(StableReadHandleV0InnerSchema);
export type StableReadHandleV0 = DeepReadonlyV0<z.infer<typeof StableReadHandleV0InnerSchema>>;

function stableReadIdentityKeyV0(category: string, handle: z.infer<typeof StableReadHandleV0InnerSchema>): string {
  // Canonical JSON tuple framing is collision-safe for embedded ':'/'@' token characters.
  return JSON.stringify([category, handle.authority, handle.stableId, handle.revision]);
}

const CompileDependencyEvidenceEntryV0InnerSchema = z.object({
  category: CompileDependencyCategoryV0Schema,
  handles: BoundedArray(StableReadHandleV0Schema),
  dependencySetHash: Sha256Schema,
}).strict().superRefine((entry, ctx) => {
  addCanonicalUniqueIssues(entry.handles, (item) => stableReadIdentityKeyV0(entry.category, item), ctx, "handles");
  const hashesByIdentity = new Map<string, string>();
  entry.handles.forEach((handle, index) => {
    const identity = stableReadIdentityKeyV0(entry.category, handle);
    const prior = hashesByIdentity.get(identity);
    if (prior !== undefined && prior !== handle.contentHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "One stable read identity cannot resolve to divergent content hashes",
        path: ["handles", index, "contentHash"],
        params: { contractCode: "CONTEXT_HASH_MISMATCH" },
      });
    }
    hashesByIdentity.set(identity, handle.contentHash);
  });
});
export const CompileDependencyEvidenceEntryV0Schema = guardedSchema(CompileDependencyEvidenceEntryV0InnerSchema);

const CompileDependencyEvidenceV0InnerSchema = z.object({
  entries: BoundedArray(CompileDependencyEvidenceEntryV0Schema),
}).strict().superRefine((evidence, ctx) => {
  addCanonicalUniqueIssues(evidence.entries, (item) => item.category, ctx, "evidence entries");
});
export const CompileDependencyEvidenceV0Schema = guardedSchema(CompileDependencyEvidenceV0InnerSchema);
export type CompileDependencyEvidenceV0 = DeepReadonlyV0<z.infer<typeof CompileDependencyEvidenceV0InnerSchema>>;

export const CandidateProvenanceV0Schema = z.enum(["REQUIRED", "OPTIONAL"]);
export const CandidateSourceV0Schema = z.enum(["REQUIRED_PLAN", "OUTLINE", "CONTEXT_SCOUT"]);

const FrozenCanonicalCandidateV0InnerSchema = z.object({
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
export const FrozenCanonicalCandidateV0Schema = guardedSchema(FrozenCanonicalCandidateV0InnerSchema);

const FrozenProjectedTextCandidateV0InnerSchema = z.object({
  kind: z.enum(["CONTINUITY", "ANCHOR", "STYLE", "REFERENCE_TEXT"]),
  candidateId: MachineTokenSchema,
  provenance: CandidateProvenanceV0Schema,
  source: CandidateSourceV0Schema,
  sourceHandle: StableReadHandleV0Schema,
  provenanceIds: BoundedArray(MachineTokenSchema).min(1),
  projectedText: ProseGeneratorProjectedTextSchema,
  nonCanonicalFlavor: z.boolean().optional(),
}).strict();
export const FrozenProjectedTextCandidateV0Schema = guardedSchema(FrozenProjectedTextCandidateV0InnerSchema);

const FrozenCandidateV0InnerSchema = z.union([
  FrozenCanonicalCandidateV0Schema,
  FrozenProjectedTextCandidateV0Schema,
]);
export const FrozenCandidateV0Schema = guardedSchema(FrozenCandidateV0InnerSchema);
export type FrozenCandidateV0 = DeepReadonlyV0<z.infer<typeof FrozenCandidateV0InnerSchema>>;

const FrozenCandidateSetV0InnerSchema = z.object({
  schemaVersion: z.literal("frozen-candidate-set-v0"),
  candidateSetId: MachineTokenSchema,
  revision: MachineTokenSchema,
  contentHash: Sha256Schema,
  candidates: BoundedArray(FrozenCandidateV0Schema),
}).strict().superRefine((set, ctx) => {
  addCanonicalUniqueIssues(set.candidates, (item) => item.candidateId, ctx, "candidates");
  const sourceHashesByIdentity = new Map<string, string>();
  set.candidates.forEach((candidate, index) => {
    addCanonicalUniqueIssues(candidate.provenanceIds, (value) => value, ctx, `candidate ${index} provenanceIds`);
    if (candidate.source === "CONTEXT_SCOUT" && candidate.provenance !== "OPTIONAL") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ContextScout candidates are optional", path: ["candidates", index, "provenance"] });
    }
    if (candidate.kind === "CANONICAL_ATOM") {
      addCanonicalUniqueIssues(candidate.beatIds, (value) => value, ctx, `candidate ${index} beatIds`);
    }
    const sourceIdentity = stableReadIdentityKeyV0(candidate.kind, candidate.sourceHandle);
    const priorHash = sourceHashesByIdentity.get(sourceIdentity);
    if (priorHash !== undefined && priorHash !== candidate.sourceHandle.contentHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "One frozen candidate source identity cannot resolve to divergent content hashes",
        path: ["candidates", index, "sourceHandle"],
        params: { contractCode: "CONTEXT_HASH_MISMATCH" },
      });
    }
    sourceHashesByIdentity.set(sourceIdentity, candidate.sourceHandle.contentHash);
  });
});
export const FrozenCandidateSetV0Schema = guardedSchema(FrozenCandidateSetV0InnerSchema);
export type FrozenCandidateSetV0 = DeepReadonlyV0<z.infer<typeof FrozenCandidateSetV0InnerSchema>>;

const CodexUseClosureBindingV0InnerSchema = z.object({
  codexUseId: MachineTokenSchema,
  entityId: MachineTokenSchema,
  profile: CodexUseProfileSchema,
  targetAtomRefs: BoundedArray(CanonicalAtomRefSchema).min(1),
}).strict().superRefine((binding, ctx) => {
  addCanonicalUniqueIssues(binding.targetAtomRefs, atomRefKey, ctx, "targetAtomRefs");
});
export const CodexUseClosureBindingV0Schema = guardedSchema(CodexUseClosureBindingV0InnerSchema);
export type CodexUseClosureBindingV0 = DeepReadonlyV0<z.infer<typeof CodexUseClosureBindingV0InnerSchema>>;

const CodexUseClosureAuthorityPayloadV0InnerSchema = z.object({
  schemaVersion: z.literal("codex-use-closure-authority-v0"),
  authorityId: MachineTokenSchema,
  revision: MachineTokenSchema,
  chapterSpecRevision: RevisionRefSchema,
  bindings: BoundedArray(CodexUseClosureBindingV0Schema),
}).strict().superRefine((authority, ctx) => {
  addCanonicalUniqueIssues(authority.bindings, (binding) => binding.codexUseId, ctx, "CodexUse closure bindings");
});
export const CodexUseClosureAuthorityPayloadV0Schema = guardedSchema(CodexUseClosureAuthorityPayloadV0InnerSchema);
export type CodexUseClosureAuthorityPayloadV0 = DeepReadonlyV0<z.infer<typeof CodexUseClosureAuthorityPayloadV0InnerSchema>>;

/** Shape-only commitment envelope; schema validation does not authenticate the payload digest. */
const CodexUseClosureAuthorityV0InnerSchema = z.object({
  contentHash: Sha256Schema,
  payload: CodexUseClosureAuthorityPayloadV0Schema,
}).strict();
export const CodexUseClosureAuthorityV0Schema = guardedSchema(CodexUseClosureAuthorityV0InnerSchema);
export type CodexUseClosureAuthorityV0 = DeepReadonlyV0<z.infer<typeof CodexUseClosureAuthorityV0InnerSchema>>;

/**
 * Exact self-hash-free payload committed by `contentHash`.
 * `compileContextV0` must canonical-serialize this payload, hash it, and compare the result
 * with both the envelope hash and the independently supplied expected hash.
 */
export function selectCodexUseClosureAuthorityHashPayloadV0(
  authority: CodexUseClosureAuthorityV0,
): CodexUseClosureAuthorityPayloadV0 {
  return authority.payload;
}

const PinnedCanonicalAtomSourceV0InnerSchema = z.object({
  atomRef: CanonicalAtomRefSchema,
  sourceHandle: StableReadHandleV0Schema,
  atom: PinnedCanonicalAtomEnvelopeV0Schema,
}).strict().superRefine((source, ctx) => {
  const actualRef = "factId" in source.atom.atom
    ? { kind: "FACT" as const, factId: source.atom.atom.factId, revision: source.atom.atom.editorialRevision }
    : { kind: "RULE" as const, ruleId: source.atom.atom.ruleId, revision: source.atom.atom.editorialRevision };
  if (atomRefKey(actualRef) !== atomRefKey(source.atomRef)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pinned atom envelope must exactly match atomRef", path: ["atom"] });
  }
  if (source.sourceHandle.contentHash !== source.atom.atomHash) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Pinned atom source handle must bind the exact atom hash",
      path: ["sourceHandle", "contentHash"],
      params: { contractCode: "CONTEXT_HASH_MISMATCH" },
    });
  }
});
export const PinnedCanonicalAtomSourceV0Schema = guardedSchema(PinnedCanonicalAtomSourceV0InnerSchema);
export type PinnedCanonicalAtomSourceV0 = DeepReadonlyV0<z.infer<typeof PinnedCanonicalAtomSourceV0InnerSchema>>;
export type PinnedCanonicalAtomHashPayloadV0 = PinnedCanonicalAtomSourceV0["atom"]["atom"];

/**
 * Exact canonical atom payload committed by `atom.atomHash` and the stable read handle.
 * Structural parsing does not authenticate these bytes: `compileContextV0` must rederive
 * the canonical payload hash and compare it with both declared hashes before using the atom.
 */
export function selectPinnedCanonicalAtomHashPayloadV0(
  source: PinnedCanonicalAtomSourceV0,
): PinnedCanonicalAtomHashPayloadV0 {
  return source.atom.atom;
}

export const ChapterFieldKindV0Schema = z.enum([
  "OBJECTIVE", "BEAT_INTENT", "FOCALIZATION_INSTRUCTION", "CONTINUITY",
  "STYLE", "ANCHOR", "REFERENCE_TEXT",
]);

const ChapterFieldProjectionRecordV0InnerSchema = z.object({
  projectionId: MachineTokenSchema,
  fieldKind: ChapterFieldKindV0Schema,
  fieldId: MachineTokenSchema,
  sourceHandle: StableReadHandleV0Schema,
  sourcePath: BoundedArray(PathPartSchema).min(1),
  sourceTextHash: Sha256Schema,
  proseProjection: ProseGeneratorProjectedTextSchema,
  auditorProjection: AuditorProjectedTextSchema.optional(),
}).strict();
export const ChapterFieldProjectionRecordV0Schema = guardedSchema(ChapterFieldProjectionRecordV0InnerSchema);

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

const CompilerPolicyPinsV0InnerSchema = z.object({
  compilerVersion: z.literal("muses-context-compiler-v0"),
  canonicalSerializationVersion: z.literal("muses-canonical-json-v0"),
  tokenizerId: z.literal("muses-context-tokenizer-v0"),
  tokenizerVersion: z.literal("0"),
  packerVersion: z.literal("muses-context-packer-v0"),
  workPolicyVersion: z.literal("muses-context-work-v0"),
  chapterFieldProjectorVersion: z.literal("muses-chapter-field-projector-v0"),
}).strict();
export const CompilerPolicyPinsV0Schema = guardedSchema(CompilerPolicyPinsV0InnerSchema);

export const CODE_OWNED_COMPILER_POLICY_PINS_V0 = Object.freeze({
  compilerVersion: "muses-context-compiler-v0",
  canonicalSerializationVersion: "muses-canonical-json-v0",
  tokenizerId: "muses-context-tokenizer-v0",
  tokenizerVersion: "0",
  packerVersion: "muses-context-packer-v0",
  workPolicyVersion: "muses-context-work-v0",
  chapterFieldProjectorVersion: "muses-chapter-field-projector-v0",
});

const CompileContextInputV0InnerSchema = z.object({
  schemaVersion: z.literal("compile-context-input-v0"),
  chapterSpec: ChapterSpecArtifactV2Schema,
  expectedChapterSpecRevision: RevisionRefSchema,
  unboundMentionReport: UnboundMentionReportV0Schema,
  expectedUnboundMentionReportHash: Sha256Schema,
  proseProjectionAuthority: SurfaceProjectionAuthorityV0Schema,
  expectedProseProjectionAuthorityHash: Sha256Schema,
  auditorProjectionAuthority: SurfaceProjectionAuthorityV0Schema,
  expectedAuditorProjectionAuthorityHash: Sha256Schema,
  codexUseClosureAuthority: CodexUseClosureAuthorityV0Schema,
  expectedCodexUseClosureAuthorityHash: Sha256Schema,
  canonicalAtomSources: BoundedArray(PinnedCanonicalAtomSourceV0Schema),
  chapterFieldProjectionAuthority: ChapterFieldProjectionAuthorityV0Schema,
  expectedChapterFieldProjectionAuthorityHash: Sha256Schema,
  validationSupportRegistry: ValidationSupportRegistryEnvelopeV0Schema,
  expectedValidationSupportRegistryHash: Sha256Schema,
  eventOrder: EventOrderAuthorityV0Schema,
  disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
  readerDisclosureStates: BoundedArray(PinnedReaderDisclosureStateV0Schema),
  characterKnowledge: BoundedArray(CharacterKnowledgeV0Schema),
  ruleBindings: BoundedArray(RuleEvaluationBindingSchema),
  policyPins: CompilerPolicyPinsV0Schema,
}).strict().superRefine((input, ctx) => {
  if (input.proseProjectionAuthority.projectionPolicy.payload.audience !== "PROSE_GENERATOR") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Prose authority must be independently pinned for PROSE_GENERATOR", path: ["proseProjectionAuthority", "projectionPolicy", "payload", "audience"] });
  }
  if (input.auditorProjectionAuthority.projectionPolicy.payload.audience !== "AUDITOR") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Auditor authority must be independently pinned for AUDITOR", path: ["auditorProjectionAuthority", "projectionPolicy", "payload", "audience"] });
  }
  if (input.expectedProseProjectionAuthorityHash === input.expectedAuditorProjectionAuthorityHash) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Prose and Auditor authorities require distinct independent pins", path: ["expectedAuditorProjectionAuthorityHash"] });
  }
  if (input.codexUseClosureAuthority.contentHash !== input.expectedCodexUseClosureAuthorityHash) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "CodexUse closure authority must match its external pin",
      path: ["expectedCodexUseClosureAuthorityHash"],
      params: { contractCode: "CONTEXT_HASH_MISMATCH" },
    });
  }
  if (!samePlainDataValueV0(input.codexUseClosureAuthority.payload.chapterSpecRevision, input.expectedChapterSpecRevision) ||
      !samePlainDataValueV0(input.codexUseClosureAuthority.payload.chapterSpecRevision, input.chapterSpec.revision)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "CodexUse closure authority must target the exact pinned ChapterSpec revision",
      path: ["codexUseClosureAuthority", "payload", "chapterSpecRevision"],
      params: { contractCode: "STALE_CONTEXT" },
    });
  }
  addCanonicalUniqueIssues(input.chapterSpec.spec.codexUses, (use) => use.useId, ctx, "ChapterSpec codexUses.useId");
  addCanonicalUniqueIssues(input.chapterSpec.spec.beats, (beat) => beat.beatId, ctx, "ChapterSpec beats.beatId");
  addCanonicalUniqueIssues(input.chapterSpec.spec.expectedStateDeltas, (delta) => delta.deltaId, ctx, "ChapterSpec expectedStateDeltas.deltaId");
  if (input.chapterSpec.spec.focalization.mode === "SINGLE" && input.chapterSpec.spec.focalization.scopeIds.length !== 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "SINGLE focalization requires exactly one scope", path: ["chapterSpec", "spec", "focalization", "scopeIds"], params: { contractCode: "POV_COVERAGE_UNAVAILABLE" } });
  }
  addCanonicalUniqueIssues(input.canonicalAtomSources, (source) => atomRefKey(source.atomRef), ctx, "canonical atom sources");
  const usesById = new Map(input.chapterSpec.spec.codexUses.map((use) => [use.useId, use]));
  const bindingsById = new Map(input.codexUseClosureAuthority.payload.bindings.map((binding) => [binding.codexUseId, binding]));
  input.chapterSpec.spec.codexUses.forEach((use, index) => {
    const binding = bindingsById.get(use.useId);
    if (binding === undefined || binding.entityId !== use.entityId || binding.profile !== use.profile) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Every CodexUse needs one exact entity/profile closure binding", path: ["codexUseClosureAuthority", "payload", "bindings", index], params: { contractCode: "UNRESOLVED_REF" } });
      return;
    }
    binding.targetAtomRefs.forEach((targetRef, targetIndex) => {
      const proseProofs = input.proseProjectionAuthority.profileClosures.filter((proof) =>
        proof.payload.profile === binding.profile && atomRefKey(proof.payload.targetAtomRef) === atomRefKey(targetRef)
      );
      const auditorProofs = input.auditorProjectionAuthority.profileClosures.filter((proof) =>
        proof.payload.profile === binding.profile && atomRefKey(proof.payload.targetAtomRef) === atomRefKey(targetRef)
      );
      if (proseProofs.length !== 1 || auditorProofs.length !== 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Each bound target requires one exact profile-closure proof per audience", path: ["codexUseClosureAuthority", "payload", "bindings", index, "targetAtomRefs", targetIndex], params: { contractCode: "UNSUPPORTED_CANON_CONSTRAINT" } });
        return;
      }
      if (!samePlainDataValueV0(proseProofs[0], auditorProofs[0])) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Prose and Auditor profile-closure proofs must be structurally compatible", path: ["auditorProjectionAuthority", "profileClosures"] });
      }
      const refs = [targetRef, ...proseProofs[0]!.payload.coverage.flatMap((coverage) => coverage.atomRefs)];
      refs.forEach((ref) => {
        const sources = input.canonicalAtomSources.filter((source) => atomRefKey(source.atomRef) === atomRefKey(ref));
        if (sources.length !== 1) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Every profile-closure ref must resolve to one exact pinned atom source", path: ["canonicalAtomSources"], params: { contractCode: "UNRESOLVED_REF" } });
        }
      });
      const targetSource = input.canonicalAtomSources.find((source) => atomRefKey(source.atomRef) === atomRefKey(targetRef));
      if (targetSource !== undefined) {
        const targetAtom = targetSource.atom.atom;
        const targetEntityId = "factId" in targetAtom
          ? targetAtom.entityId
          : targetAtom.expression.kind === "TEST" && targetAtom.expression.test.subject.kind === "ENTITY"
            ? targetAtom.expression.test.subject.entityId
            : undefined;
        if (targetEntityId !== undefined && targetEntityId !== binding.entityId) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Bound target atom must belong to the CodexUse entity", path: ["canonicalAtomSources"] });
        }
      }
    });
  });
  input.codexUseClosureAuthority.payload.bindings.forEach((binding, index) => {
    if (!usesById.has(binding.codexUseId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Closure authority cannot bind an unknown CodexUse", path: ["codexUseClosureAuthority", "payload", "bindings", index, "codexUseId"] });
    }
  });
  if (!samePlainDataValueV0(input.policyPins, CODE_OWNED_COMPILER_POLICY_PINS_V0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Compiler policy pins must equal the code-owned V0 identities", path: ["policyPins"] });
  }
  if (input.chapterFieldProjectionAuthority.projectorVersion !== CODE_OWNED_COMPILER_POLICY_PINS_V0.chapterFieldProjectorVersion) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Chapter-field projector must match the code-owned pin", path: ["chapterFieldProjectionAuthority", "projectorVersion"] });
  }
  if (input.chapterFieldProjectionAuthority.contentHash !== input.expectedChapterFieldProjectionAuthorityHash) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Chapter-field projection authority must match its independent external pin",
      path: ["expectedChapterFieldProjectionAuthorityHash"],
      params: { contractCode: "CONTEXT_HASH_MISMATCH" },
    });
  }
});
export const CompileContextInputV0Schema = guardedSchema(CompileContextInputV0InnerSchema);
export type CompileContextInputV0 = DeepReadonlyV0<z.infer<typeof CompileContextInputV0InnerSchema>>;

const UnboundAgentContextsV0InnerSchema = z.object({
  proseContext: ProseGeneratorContextPayloadSchema,
  auditorOnlyProjections: BoundedArray(AuditorAgentConstraintProjectionSchema),
}).strict();
export const UnboundAgentContextsV0Schema = guardedSchema(UnboundAgentContextsV0InnerSchema);
export type UnboundAgentContextsV0 = DeepReadonlyV0<z.infer<typeof UnboundAgentContextsV0InnerSchema>>;

const CompiledClaimValidationObligationV0Schema = ClaimValidationObligationSchema.extend({
  requirementId: MachineTokenSchema,
  beatId: MachineTokenSchema,
  projectionRequestId: MachineTokenSchema,
}).strict();
const CompiledSurfaceEvidenceBindingV0Schema = SurfaceEvidenceBindingV0Schema.extend({
  beatId: MachineTokenSchema,
  projectionRequestId: MachineTokenSchema,
}).strict();
const BeatProofValidationObligationV0Schema = z.object({
  obligationId: MachineTokenSchema,
  beatId: MachineTokenSchema,
  criterionId: MachineTokenSchema,
  atomRef: CanonicalAtomRefSchema,
  expected: JsonValueSchema,
  claimMatcherRef: z.object({
    claimSchemaId: MachineTokenSchema,
    claimSchemaVersion: NonnegativeIntegerSchema,
    matcherVersion: MachineTokenSchema,
  }).strict(),
}).strict();

const UnboundValidationObligationsV0InnerSchema = z.object({
  beats: BoundedArray(BeatContractV0Schema),
  claimValidationObligations: BoundedArray(CompiledClaimValidationObligationV0Schema),
  beatProofValidationObligations: BoundedArray(BeatProofValidationObligationV0Schema),
  claimMatchers: BoundedArray(FrozenClaimMatcherSchema),
  surfaceEvidence: BoundedArray(CompiledSurfaceEvidenceBindingV0Schema),
  expectedStateDeltas: BoundedArray(ExpectedStateDeltaV0Schema),
  disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
  readerDisclosureStates: BoundedArray(ReaderDisclosureStateV0Schema),
  characterKnowledge: BoundedArray(CharacterKnowledgeV0Schema),
  lengthContract: LengthContractSchema,
}).strict().superRefine((value, ctx) => {
  addCanonicalUniqueIssues(value.claimValidationObligations, (item) => item.obligationId, ctx, "claim obligations");
  addCanonicalUniqueIssues(value.beatProofValidationObligations, (item) => item.obligationId, ctx, "beat proof obligations");
  addCanonicalUniqueIssues(value.claimMatchers, (item) => `${item.claimSchemaId}@${item.claimSchemaVersion}@${item.matcherVersion}`, ctx, "claim matchers");
  addCanonicalUniqueIssues(value.surfaceEvidence, (item) => `${item.requirementId}:${item.beatId}:${atomRefKey(item.atomRef)}`, ctx, "surface evidence");
  const criterionKeys = value.beats.flatMap((beat) => beat.proofCriteria.map((criterion) => `${beat.beatId}:${criterion.criterionId}`)).sort(compareCanonicalUtf8V0);
  const obligationKeys = value.beatProofValidationObligations.map((item) => `${item.beatId}:${item.criterionId}`).sort(compareCanonicalUtf8V0);
  if (!samePlainDataValueV0(criterionKeys, obligationKeys)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Beat proof criteria and executable obligations must be an exact bijection", path: ["beatProofValidationObligations"] });
  }
});
export const UnboundValidationObligationsV0Schema = guardedSchema(UnboundValidationObligationsV0InnerSchema);
export type UnboundValidationObligationsV0 = DeepReadonlyV0<z.infer<typeof UnboundValidationObligationsV0InnerSchema>>;

const TypedRouteSignalsV0InnerSchema = z.object({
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
export const TypedRouteSignalsV0Schema = guardedSchema(TypedRouteSignalsV0InnerSchema);
export type TypedRouteSignalsV0 = DeepReadonlyV0<z.infer<typeof TypedRouteSignalsV0InnerSchema>>;

const TokenizerPolicyV0InnerSchema = z.object({
  tokenizerId: z.literal("muses-context-tokenizer-v0"),
  tokenizerVersion: z.literal("0"),
  countingUnit: z.literal("MODEL_INPUT_TOKEN"),
}).strict();
export const TokenizerPolicyV0Schema = guardedSchema(TokenizerPolicyV0InnerSchema);
const PackerPolicyV0InnerSchema = z.object({
  packerVersion: z.literal("muses-context-packer-v0"),
  hardTokenCap: z.literal(14_000),
  optionalTokenCap: z.literal(1_200),
  optionalShareBasisPointsCap: z.literal(1_500),
  requiredCompressionModes: z.tuple([z.literal("FULL")]),
  truncationPolicy: z.literal("FORBIDDEN"),
}).strict();
export const PackerPolicyV0Schema = guardedSchema(PackerPolicyV0InnerSchema);
const CompilerWorkPolicyV0InnerSchema = z.object({
  workPolicyVersion: z.literal("muses-context-work-v0"),
  maxNodes: z.literal(CONTEXT_COMPILER_MAX_NODES_V0),
  maxEdges: z.literal(100_000),
  maxDepth: z.literal(CONTEXT_COMPILER_MAX_DEPTH_V0),
  maxFanOut: z.literal(CONTEXT_COMPILER_MAX_WIDTH_V0),
  maxCandidateCount: z.literal(CONTEXT_COMPILER_MAX_ITEMS_V0),
  maxCandidateBytes: z.literal(CONTEXT_COMPILER_MAX_INPUT_UTF8_BYTES_V0),
  maxWorkUnits: z.literal(1_000_000),
}).strict();
export const CompilerWorkPolicyV0Schema = guardedSchema(CompilerWorkPolicyV0InnerSchema);

const CompilePolicySnapshotV0InnerSchema = z.object({
  tokenizer: TokenizerPolicyV0Schema,
  packer: PackerPolicyV0Schema,
  work: CompilerWorkPolicyV0Schema,
}).strict();
export const CompilePolicySnapshotV0Schema = guardedSchema(CompilePolicySnapshotV0InnerSchema);
export type CompilePolicySnapshotV0 = DeepReadonlyV0<z.infer<typeof CompilePolicySnapshotV0InnerSchema>>;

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
    requiredCompressionModes: Object.freeze(["FULL"] as const),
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

const CompileTokenStatsV0InnerSchema = z.object({
  hardTokenCap: PositiveIntegerSchema,
  proseTargetTokens: NonnegativeIntegerSchema,
  auditorTargetTokens: NonnegativeIntegerSchema,
  requiredCoreTokens: NonnegativeIntegerSchema,
  optionalCandidateTokens: NonnegativeIntegerSchema,
  admittedOptionalTokens: NonnegativeIntegerSchema,
  admittedOptionalCount: NonnegativeIntegerSchema,
  totalPackedTokens: NonnegativeIntegerSchema,
  droppedOptionalCount: NonnegativeIntegerSchema,
  requiredShortRenderingCount: NonnegativeIntegerSchema,
}).strict().superRefine((stats, ctx) => {
  if (stats.admittedOptionalTokens > stats.optionalCandidateTokens) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Admitted optional tokens cannot exceed optional candidates", path: ["admittedOptionalTokens"] });
  }
  const maxTargetTokens = Math.max(stats.proseTargetTokens, stats.auditorTargetTokens);
  if (stats.totalPackedTokens !== maxTargetTokens || stats.requiredCoreTokens > stats.totalPackedTokens) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Aggregate token totals must equal the final target maximum and contain required core", path: ["totalPackedTokens"] });
  }
});
export const CompileTokenStatsV0Schema = guardedSchema(CompileTokenStatsV0InnerSchema);
const CompileWorkStatsV0InnerSchema = z.object({
  nodesVisited: NonnegativeIntegerSchema,
  edgesVisited: NonnegativeIntegerSchema,
  maxDepthObserved: NonnegativeIntegerSchema,
  maxFanOutObserved: NonnegativeIntegerSchema,
  candidatesVisited: NonnegativeIntegerSchema,
  candidateBytesVisited: NonnegativeIntegerSchema,
  workUnits: NonnegativeIntegerSchema,
}).strict();
export const CompileWorkStatsV0Schema = guardedSchema(CompileWorkStatsV0InnerSchema);

export const PackTraceActionV0Schema = z.enum([
  "ADMIT_REQUIRED", "ADMIT_OPTIONAL", "MERGE_OPTIONAL_PROVENANCE", "DROP_OPTIONAL_CONFLICT",
  "DROP_OPTIONAL_BUDGET", "USE_REGISTERED_SHORT_RENDERING", "DEDUPE", "BLOCK_CORE_OVER_BUDGET",
]);

const PackCandidateAccountingV0InnerSchema = z.object({
  candidateId: MachineTokenSchema,
  fullTokens: NonnegativeIntegerSchema,
  registeredShortTokens: NonnegativeIntegerSchema.optional(),
}).strict().superRefine((candidate, ctx) => {
  if (candidate.registeredShortTokens !== undefined && candidate.registeredShortTokens >= candidate.fullTokens) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Registered short rendering must be strictly shorter", path: ["registeredShortTokens"] });
  }
});
export const PackCandidateAccountingV0Schema = guardedSchema(PackCandidateAccountingV0InnerSchema);

const ModelVisibleTargetAccountingV0InnerSchema = z.object({
  target: z.enum(["PROSE_SHARED", "AUDITOR"]),
  contentHash: Sha256Schema,
  tokens: NonnegativeIntegerSchema,
}).strict();
export const ModelVisibleTargetAccountingV0Schema = guardedSchema(ModelVisibleTargetAccountingV0InnerSchema);

const PackTraceEntryV0InnerSchema = z.object({
  sequence: NonnegativeIntegerSchema,
  candidateId: MachineTokenSchema,
  action: PackTraceActionV0Schema,
  beforeTokens: NonnegativeIntegerSchema,
  afterTokens: NonnegativeIntegerSchema,
  relatedCandidateId: MachineTokenSchema.optional(),
  reasonCode: CompileStageErrorCodeV0Schema.optional(),
  rendererId: MachineTokenSchema.optional(),
}).strict().superRefine((entry, ctx) => {
  if (entry.action === "DROP_OPTIONAL_CONFLICT" && entry.reasonCode !== "OPTIONAL_SOURCE_CONFLICT") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Optional conflict drops require OPTIONAL_SOURCE_CONFLICT", path: ["reasonCode"] });
  }
  if (entry.action === "BLOCK_CORE_OVER_BUDGET" && entry.reasonCode !== "CORE_OVER_BUDGET") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Core budget blocks require CORE_OVER_BUDGET", path: ["reasonCode"] });
  }
  if (entry.action === "BLOCK_CORE_OVER_BUDGET" && entry.afterTokens !== entry.beforeTokens) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Blocking cannot publish partial packed tokens", path: ["afterTokens"] });
  }
  if (
    entry.action !== "DROP_OPTIONAL_CONFLICT"
    && entry.action !== "BLOCK_CORE_OVER_BUDGET"
    && entry.reasonCode !== undefined
  ) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Only typed conflict/block trace actions may carry reasonCode", path: ["reasonCode"] });
  }
  const needsRelated = entry.action === "MERGE_OPTIONAL_PROVENANCE" || entry.action === "DEDUPE";
  if (needsRelated !== (entry.relatedCandidateId !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Only merge/dedupe actions require exactly one relatedCandidateId", path: ["relatedCandidateId"] });
  }
  if ((entry.action === "USE_REGISTERED_SHORT_RENDERING") !== (entry.rendererId !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Registered-short actions require exactly one typed rendererId", path: ["rendererId"] });
  }
});
export const PackTraceEntryV0Schema = guardedSchema(PackTraceEntryV0InnerSchema);
const DeterministicPackTraceV0InnerSchema = z.object({
  policy: CompilePolicySnapshotV0Schema,
  candidateSet: FrozenCandidateSetV0Schema,
  candidateTokens: BoundedArray(PackCandidateAccountingV0Schema),
  entries: BoundedArray(PackTraceEntryV0Schema),
  requiredModelVisibleTargets: z.tuple([ModelVisibleTargetAccountingV0Schema, ModelVisibleTargetAccountingV0Schema]),
  modelVisibleTargets: z.tuple([ModelVisibleTargetAccountingV0Schema, ModelVisibleTargetAccountingV0Schema]),
}).strict().superRefine((trace, ctx) => {
  if (trace.requiredModelVisibleTargets[0].target !== "AUDITOR" || trace.requiredModelVisibleTargets[1].target !== "PROSE_SHARED"
      || trace.modelVisibleTargets[0].target !== "AUDITOR" || trace.modelVisibleTargets[1].target !== "PROSE_SHARED") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Model-visible targets require canonical AUDITOR then PROSE_SHARED order", path: ["modelVisibleTargets"] });
  }
  addCanonicalUniqueIssues(trace.candidateTokens, (candidate) => candidate.candidateId, ctx, "candidate token records");
  if (trace.candidateTokens.length !== trace.candidateSet.candidates.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Candidate token records must cover the full frozen candidate set exactly", path: ["candidateTokens"] });
  }
  trace.candidateSet.candidates.forEach((candidate, index) => {
    if (trace.candidateTokens[index]?.candidateId !== candidate.candidateId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Candidate token records must match frozen candidate order and identity exactly", path: ["candidateTokens", index, "candidateId"] });
    }
  });
  trace.entries.forEach((entry, index) => {
    if (entry.sequence !== index) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace sequence must be contiguous", path: ["entries", index, "sequence"] });
    const requiredStart = Math.max(...trace.requiredModelVisibleTargets.map((target) => target.tokens));
    if (index === 0 && entry.beforeTokens !== requiredStart) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace must begin at the exact required-only target maximum", path: ["entries", index, "beforeTokens"] });
    if (index > 0 && entry.beforeTokens !== trace.entries[index - 1]!.afterTokens) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace token totals must form one exact chain", path: ["entries", index, "beforeTokens"] });
    }
  });
});
export const DeterministicPackTraceV0Schema = guardedSchema(DeterministicPackTraceV0InnerSchema);

const CompileStatsV0InnerSchema = z.object({
  token: CompileTokenStatsV0Schema,
  work: CompileWorkStatsV0Schema,
}).strict();
export const CompileStatsV0Schema = guardedSchema(CompileStatsV0InnerSchema);
export type CompileStatsV0 = DeepReadonlyV0<z.infer<typeof CompileStatsV0InnerSchema>>;

const ProjectionReceiptSetV0InnerSchema = z.object({
  proseSurface: BoundedArray(SurfaceProjectionReceiptV0Schema),
  auditorSurface: BoundedArray(SurfaceProjectionReceiptV0Schema),
  proseProjectionAuthorityHash: Sha256Schema,
  auditorProjectionAuthorityHash: Sha256Schema,
  chapterFieldAuthorityHash: Sha256Schema,
}).strict().superRefine((receipts, ctx) => {
  if (receipts.proseProjectionAuthorityHash === receipts.auditorProjectionAuthorityHash) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Prose and Auditor receipt sets require independent authority pins", path: ["auditorProjectionAuthorityHash"] });
  }
});
export const ProjectionReceiptSetV0Schema = guardedSchema(ProjectionReceiptSetV0InnerSchema);

function workLimitExceededV0(stats: z.infer<typeof CompileWorkStatsV0InnerSchema>): boolean {
  const policy = CODE_OWNED_COMPILE_POLICY_V0.work;
  return stats.nodesVisited > policy.maxNodes
    || stats.edgesVisited > policy.maxEdges
    || stats.maxDepthObserved > policy.maxDepth
    || stats.maxFanOutObserved > policy.maxFanOut
    || stats.candidatesVisited > policy.maxCandidateCount
    || stats.candidateBytesVisited > policy.maxCandidateBytes
    || stats.workUnits > policy.maxWorkUnits;
}

function addStatsPolicyIssuesV0(
  stats: z.infer<typeof CompileStatsV0InnerSchema>,
  ctx: z.RefinementCtx,
  allowWorkOverflow: boolean,
  allowCoreOverflow: boolean,
): void {
  const { token } = stats;
  const policy = CODE_OWNED_COMPILE_POLICY_V0;
  if (token.hardTokenCap !== policy.packer.hardTokenCap) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Token stats must bind the code-owned hard cap", path: ["stats", "token", "hardTokenCap"] });
  }
  if (allowCoreOverflow !== (token.requiredCoreTokens > policy.packer.hardTokenCap)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "CORE_OVER_BUDGET must exactly agree with required-core token overflow", path: ["stats", "token", "requiredCoreTokens"] });
  }
  if (!allowCoreOverflow && token.totalPackedTokens > policy.packer.hardTokenCap) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Packed tokens exceed the code-owned hard cap", path: ["stats", "token", "totalPackedTokens"] });
  }
  if (token.admittedOptionalTokens > policy.packer.optionalTokenCap) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Admitted optional tokens exceed the code-owned optional cap", path: ["stats", "token", "admittedOptionalTokens"] });
  }
  if (
    token.totalPackedTokens > 0
    && token.admittedOptionalTokens * 10_000 > token.totalPackedTokens * policy.packer.optionalShareBasisPointsCap
  ) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Admitted optional share exceeds the code-owned basis-point cap", path: ["stats", "token", "admittedOptionalTokens"] });
  }
  if (allowWorkOverflow !== workLimitExceededV0(stats.work)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "CONTEXT_WORK_LIMIT must exactly agree with code-owned work limits", path: ["stats", "work"] });
  }
}

type PackCandidateStateV0 = {
  status: "UNSEEN" | "ADMITTED_FULL" | "ADMITTED_SHORT" | "DROPPED" | "MERGED" | "DEDUPED";
  tokens: number;
};

function samePackSourceV0(
  left: z.infer<typeof FrozenCandidateV0InnerSchema>,
  right: z.infer<typeof FrozenCandidateV0InnerSchema>,
): boolean {
  return left.kind === right.kind
    && stableReadIdentityKeyV0(left.kind, left.sourceHandle)
      === stableReadIdentityKeyV0(right.kind, right.sourceHandle)
    && left.sourceHandle.contentHash === right.sourceHandle.contentHash;
}

type PackReplayCandidateV0 = {
  candidate: DeepReadonlyV0<z.infer<typeof FrozenCandidateV0InnerSchema>>;
  token: DeepReadonlyV0<z.infer<typeof PackCandidateAccountingV0InnerSchema>>;
};

function derivePackAccountingV0(
  trace: DeepReadonlyV0<z.infer<typeof DeterministicPackTraceV0InnerSchema>>,
  ctx: z.RefinementCtx,
): {
  requiredCoreTokens: number;
  optionalCandidateTokens: number;
  admittedOptionalTokens: number;
  admittedOptionalCount: number;
  totalPackedTokens: number;
  droppedOptionalCount: number;
  requiredShortRenderingCount: number;
} {
  const candidates = new Map<string, PackReplayCandidateV0>();
  trace.candidateSet.candidates.forEach((candidate, index) => {
    const token = trace.candidateTokens[index];
    if (token !== undefined && token.candidateId === candidate.candidateId) {
      candidates.set(candidate.candidateId, { candidate, token });
    }
  });
  const states = new Map<string, PackCandidateStateV0>(
    trace.candidateSet.candidates.map((candidate) => [candidate.candidateId, { status: "UNSEEN", tokens: 0 }]),
  );
  let runningTokens = Math.max(...trace.requiredModelVisibleTargets.map((target) => target.tokens));
  let droppedOptionalCount = 0;
  let requiredShortRenderingCount = 0;

  trace.entries.forEach((entry, index) => {
    const replayCandidate = candidates.get(entry.candidateId);
    const state = states.get(entry.candidateId);
    if (replayCandidate === undefined || state === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace references an unknown candidateId", path: ["packTrace", "entries", index, "candidateId"] });
      return;
    }
    const { candidate, token } = replayCandidate;
    if (entry.beforeTokens !== runningTokens) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace beforeTokens must equal mechanically derived running total", path: ["packTrace", "entries", index, "beforeTokens"] });
    }
    let delta = 0;
    if (entry.action === "ADMIT_REQUIRED" || entry.action === "ADMIT_OPTIONAL") {
      const expectedProvenance = entry.action === "ADMIT_REQUIRED" ? "REQUIRED" : "OPTIONAL";
      if (candidate.provenance !== expectedProvenance) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Admission action must match candidate provenance", path: ["packTrace", "entries", index, "action"] });
      }
      if (state.status !== "UNSEEN") {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Candidate may be admitted only once from UNSEEN", path: ["packTrace", "entries", index, "candidateId"] });
      } else {
        state.status = "ADMITTED_FULL";
        state.tokens = token.fullTokens;
        delta = token.fullTokens;
      }
    } else if (entry.action === "DROP_OPTIONAL_CONFLICT" || entry.action === "DROP_OPTIONAL_BUDGET") {
      if (candidate.provenance !== "OPTIONAL" || state.status !== "UNSEEN") {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Only one unseen optional candidate may be dropped", path: ["packTrace", "entries", index, "action"] });
      } else {
        state.status = "DROPPED";
        droppedOptionalCount += 1;
      }
    } else if (entry.action === "MERGE_OPTIONAL_PROVENANCE") {
      const related = entry.relatedCandidateId === undefined ? undefined : candidates.get(entry.relatedCandidateId);
      const relatedState = entry.relatedCandidateId === undefined ? undefined : states.get(entry.relatedCandidateId);
      if (
        candidate.provenance !== "OPTIONAL"
        || state.status !== "UNSEEN"
        || related === undefined
        || (relatedState?.status !== "ADMITTED_FULL" && relatedState?.status !== "ADMITTED_SHORT")
        || !samePackSourceV0(candidate, related.candidate)
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Optional provenance may merge only into an admitted candidate with the same stable source", path: ["packTrace", "entries", index] });
      } else {
        state.status = "MERGED";
      }
    } else if (entry.action === "USE_REGISTERED_SHORT_RENDERING") {
      if (
        candidate.provenance !== "REQUIRED"
        || state.status !== "ADMITTED_FULL"
        || token.registeredShortTokens === undefined
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Only an admitted required candidate with a registered shorter rendering may be compressed", path: ["packTrace", "entries", index] });
      } else {
        delta = token.registeredShortTokens - state.tokens;
        state.tokens = token.registeredShortTokens;
        state.status = "ADMITTED_SHORT";
        requiredShortRenderingCount += 1;
      }
    } else if (entry.action === "DEDUPE") {
      const related = entry.relatedCandidateId === undefined ? undefined : candidates.get(entry.relatedCandidateId);
      const relatedState = entry.relatedCandidateId === undefined ? undefined : states.get(entry.relatedCandidateId);
      if (
        (state.status !== "ADMITTED_FULL" && state.status !== "ADMITTED_SHORT")
        || related === undefined
        || entry.relatedCandidateId === entry.candidateId
        || (relatedState?.status !== "ADMITTED_FULL" && relatedState?.status !== "ADMITTED_SHORT")
        || !samePackSourceV0(candidate, related.candidate)
        || (candidate.provenance === "REQUIRED" && related.candidate.provenance !== "REQUIRED")
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Dedupe requires the same stable source and a representative that preserves required provenance", path: ["packTrace", "entries", index] });
      } else {
        delta = -state.tokens;
        state.tokens = 0;
        state.status = "DEDUPED";
      }
    }
    runningTokens += delta;
    if (entry.afterTokens !== runningTokens) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pack trace afterTokens must equal the action-derived token delta", path: ["packTrace", "entries", index, "afterTokens"] });
    }
  });

  for (const [candidateId, state] of states) {
    if (state.status === "UNSEEN") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Every frozen candidate needs exactly one terminal accounting path", path: ["packTrace", "candidateSet", "candidates", candidateId] });
    }
  }
  const requiredCoreTokens = Math.max(...trace.requiredModelVisibleTargets.map((target) => target.tokens));
  let admittedOptionalTokens = 0;
  let admittedOptionalCount = 0;
  for (const candidate of trace.candidateSet.candidates) {
    const state = states.get(candidate.candidateId)!;
    if (state.status !== "ADMITTED_FULL" && state.status !== "ADMITTED_SHORT") continue;
    if (candidate.provenance === "OPTIONAL") {
      admittedOptionalTokens += state.tokens;
      admittedOptionalCount += 1;
    }
  }
  return {
    requiredCoreTokens,
    optionalCandidateTokens: trace.candidateSet.candidates
      .filter((candidate) => candidate.provenance === "OPTIONAL")
      .reduce((sum, candidate) => sum + (candidates.get(candidate.candidateId)?.token.fullTokens ?? 0), 0),
    admittedOptionalTokens,
    admittedOptionalCount,
    totalPackedTokens: runningTokens,
    droppedOptionalCount,
    requiredShortRenderingCount,
  };
}

const ReadyUnboundCompileResultV0InnerSchema = z.object({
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
}).strict().superRefine((result, ctx) => {
  addCanonicalUniqueIssues(result.requirements, (item) => item.requirementId, ctx, "requirements");
  result.requirements.forEach((requirement, index) => {
    if (requirement.effectiveRequired && requirement.status !== "RESOLVED") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "READY requires every effective-required item to be resolved", path: ["requirements", index, "status"] });
    }
  });
  if (!samePlainDataValueV0(result.packTrace.policy, CODE_OWNED_COMPILE_POLICY_V0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "READY pack trace must bind the exact code-owned policy", path: ["packTrace", "policy"] });
  }
  addStatsPolicyIssuesV0(result.stats, ctx, false, false);
  const entries = result.packTrace.entries;
  if (result.stats.token.requiredShortRenderingCount !== 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "V0 has no authenticated registered-short renderer", path: ["stats", "token", "requiredShortRenderingCount"] });
  }
  entries.forEach((entry, index) => {
    if (entry.action === "BLOCK_CORE_OVER_BUDGET") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "READY trace cannot contain a blocking action", path: ["packTrace", "entries", index, "action"] });
    }
    if (
      (entry.action === "DROP_OPTIONAL_CONFLICT" || entry.action === "DROP_OPTIONAL_BUDGET" || entry.action === "MERGE_OPTIONAL_PROVENANCE")
      && entry.afterTokens !== entry.beforeTokens
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Non-admitted optional trace actions cannot change packed tokens", path: ["packTrace", "entries", index, "afterTokens"] });
    }
    if ((entry.action === "ADMIT_REQUIRED" || entry.action === "ADMIT_OPTIONAL") && entry.afterTokens < entry.beforeTokens) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Admission cannot reduce packed tokens", path: ["packTrace", "entries", index, "afterTokens"] });
    }
    if ((entry.action === "DEDUPE" || entry.action === "USE_REGISTERED_SHORT_RENDERING") && entry.afterTokens > entry.beforeTokens) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Dedupe/compression cannot increase packed tokens", path: ["packTrace", "entries", index, "afterTokens"] });
    }
  });
  const derived = derivePackAccountingV0(result.packTrace, ctx);
  for (const key of [
    "optionalCandidateTokens",
    "admittedOptionalTokens",
    "admittedOptionalCount",
    "droppedOptionalCount",
    "requiredShortRenderingCount",
  ] as const) {
    if (result.stats.token[key] !== derived[key]) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${key} must equal the mechanically replayed candidate trace`, path: ["stats", "token", key] });
    }
  }
  const targets = new Map(result.packTrace.modelVisibleTargets.map((item) => [item.target, item.tokens]));
  if (result.stats.token.proseTargetTokens !== targets.get("PROSE_SHARED") || result.stats.token.auditorTargetTokens !== targets.get("AUDITOR")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Target token stats must equal exact model-visible trace accounting", path: ["stats", "token"] });
  }
  const requiredTargets = new Map(result.packTrace.requiredModelVisibleTargets.map((item) => [item.target, item.tokens]));
  if (result.stats.token.requiredCoreTokens !== Math.max(requiredTargets.get("PROSE_SHARED") ?? 0, requiredTargets.get("AUDITOR") ?? 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Required-core tokens must equal the exact required-only target maximum", path: ["stats", "token", "requiredCoreTokens"] });
  }
  if (derived.totalPackedTokens !== Math.max(targets.get("PROSE_SHARED") ?? 0, targets.get("AUDITOR") ?? 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Trace deltas must end at the exact final target maximum", path: ["packTrace", "entries"] });
  }
});

const BlockedUnboundCompileResultV0InnerSchema = z.object({
  status: z.literal("BLOCKED"),
  requirements: BoundedArray(RequirementResultV0Schema),
  blockers: BoundedArray(CompileErrorV0Schema).min(1),
  evidence: CompileDependencyEvidenceV0Schema,
  stats: CompileStatsV0Schema,
}).strict().superRefine((result, ctx) => {
  addCanonicalUniqueIssues(result.requirements, (item) => item.requirementId, ctx, "requirements");
  addCanonicalUniqueIssues(result.blockers, (item) => item.errorId, ctx, "blockers");
  const requirementsById = new Map(result.requirements.map((item) => [item.requirementId, item]));
  const blockedRequirementIds = new Set<string>();
  result.blockers.forEach((blocker, index) => {
    if (blocker.code === "OPTIONAL_SOURCE_CONFLICT") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Optional conflicts are trace-only and cannot create BLOCKED", path: ["blockers", index, "code"] });
    }
    if (blocker.requirementId !== undefined) {
      const requirement = requirementsById.get(blocker.requirementId);
      if (requirement === undefined || !requirement.effectiveRequired || requirement.status === "RESOLVED") {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BLOCKED requirement errors must bind unresolved effective-required items", path: ["blockers", index, "requirementId"] });
      }
      blockedRequirementIds.add(blocker.requirementId);
    }
  });
  result.requirements.forEach((requirement, index) => {
    if (requirement.effectiveRequired && requirement.status !== "RESOLVED" && !blockedRequirementIds.has(requirement.requirementId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Unresolved required results need an exact blocker", path: ["requirements", index, "status"] });
    }
  });
  const codes = new Set(result.blockers.map((blocker) => blocker.code));
  addStatsPolicyIssuesV0(result.stats, ctx, codes.has("CONTEXT_WORK_LIMIT"), codes.has("CORE_OVER_BUDGET"));
});

const UnboundCompileResultV0InnerSchema = z.discriminatedUnion("status", [
  ReadyUnboundCompileResultV0InnerSchema,
  BlockedUnboundCompileResultV0InnerSchema,
]);
export const ReadyUnboundCompileResultV0Schema = guardedSchema(ReadyUnboundCompileResultV0InnerSchema);
export const BlockedUnboundCompileResultV0Schema = guardedSchema(BlockedUnboundCompileResultV0InnerSchema);
export const UnboundCompileResultV0Schema = guardedSchema(UnboundCompileResultV0InnerSchema);
export type ReadyUnboundCompileResultV0 = DeepReadonlyV0<z.infer<typeof ReadyUnboundCompileResultV0InnerSchema>>;
export type BlockedUnboundCompileResultV0 = DeepReadonlyV0<z.infer<typeof BlockedUnboundCompileResultV0InnerSchema>>;
export type UnboundCompileResultV0 = ReadyUnboundCompileResultV0 | BlockedUnboundCompileResultV0;
