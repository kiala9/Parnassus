import { z } from "zod";

import {
  RuleSubjectKindSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
  type CanonicalAtomRef,
  type RuleSubjectKind,
  type SurfacePolicy,
  type UsageRequirement,
  type ValidationCoverageV0,
} from "./milestone1-context-contract.js";
import { Sha256Schema } from "./writer-context-contract.js";

const NonBlankStringSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0 && value === value.trim(), {
    message: "Expected a nonblank string without surrounding whitespace",
  });
const ModelVisibleTextSchema = z.string().refine((value) => value.trim().length > 0, {
  message: "Expected nonblank model-visible text",
});
const NonnegativeIntegerSchema = z.number().int().nonnegative();

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicates.push(index);
    seen.add(value);
  });
  return duplicates;
}

function uniqueNonemptyTupleSchema(message: string) {
  return z
    .tuple([NonBlankStringSchema], NonBlankStringSchema)
    .superRefine((values, ctx) => {
      for (const index of duplicateIndexes(values)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
      }
    });
}

function uniqueStringArraySchema(message: string) {
  return z.array(NonBlankStringSchema).superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
    }
  });
}

export const ProjectionAudienceSchema = z.enum(["PROSE_GENERATOR", "AUDITOR"]);
export type ProjectionAudience = z.infer<typeof ProjectionAudienceSchema>;

export interface ProjectedText<A extends ProjectionAudience = ProjectionAudience> {
  text: string;
  sourceSpanIds: [string, ...string[]];
  projectionPolicyHash: string;
  targetAudience: A;
  derivationId: string;
}

export function createProjectedTextSchema<A extends ProjectionAudience>(audience: A) {
  return z
    .object({
      text: ModelVisibleTextSchema,
      sourceSpanIds: uniqueNonemptyTupleSchema("sourceSpanIds must be unique"),
      projectionPolicyHash: Sha256Schema,
      targetAudience: z.literal(audience),
      derivationId: NonBlankStringSchema,
    })
    .strict() as z.ZodType<ProjectedText<A>>;
}

export const ProseGeneratorProjectedTextSchema = createProjectedTextSchema(
  "PROSE_GENERATOR",
);
export const AuditorProjectedTextSchema = createProjectedTextSchema("AUDITOR");
export const ProjectedTextSchema = z.union([
  ProseGeneratorProjectedTextSchema,
  AuditorProjectedTextSchema,
]);

export type ProseGeneratorProjectedText = ProjectedText<"PROSE_GENERATOR">;
export type AuditorProjectedText = ProjectedText<"AUDITOR">;

export const SurfaceEvidenceRequirementSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("EXPLICIT_CLAIM"), claimSchemaId: NonBlankStringSchema })
    .strict(),
  z
    .object({
      kind: z.literal("APPROVED_HINT"),
      allowedHintIds: uniqueNonemptyTupleSchema("allowedHintIds must be unique"),
    })
    .strict(),
  z.object({ kind: z.literal("NONE") }).strict(),
]);
export type SurfaceEvidenceRequirement = z.infer<
  typeof SurfaceEvidenceRequirementSchema
>;

export const KnowledgeProjectionStateSchema = z.enum([
  "KNOWS",
  "SUSPECTS",
  "BELIEVES_FALSE",
  "UNKNOWN",
]);
export type KnowledgeProjectionState = z.infer<
  typeof KnowledgeProjectionStateSchema
>;

export interface KnowledgeProjection<
  A extends ProjectionAudience = ProjectionAudience,
> {
  focalizerId: string;
  beatIds: [string, ...string[]];
  atStoryEventId: string;
  state: KnowledgeProjectionState;
  believedValue?: ProjectedText<A> | undefined;
}

export function createKnowledgeProjectionSchema<A extends ProjectionAudience>(
  audience: A,
) {
  const projectedText = createProjectedTextSchema(audience);
  const common = {
    focalizerId: NonBlankStringSchema,
    beatIds: uniqueNonemptyTupleSchema("beatIds must be unique"),
    atStoryEventId: NonBlankStringSchema,
  };
  return z.discriminatedUnion("state", [
    z.object({ ...common, state: z.literal("KNOWS") }).strict(),
    z.object({ ...common, state: z.literal("SUSPECTS") }).strict(),
    z.object({ ...common, state: z.literal("UNKNOWN") }).strict(),
    z
      .object({
        ...common,
        state: z.literal("BELIEVES_FALSE"),
        believedValue: projectedText,
      })
      .strict(),
  ]) as z.ZodType<KnowledgeProjection<A>>;
}

export const ProseGeneratorKnowledgeProjectionSchema =
  createKnowledgeProjectionSchema("PROSE_GENERATOR");
export const AuditorKnowledgeProjectionSchema =
  createKnowledgeProjectionSchema("AUDITOR");
export const KnowledgeProjectionSchema = z.union([
  ProseGeneratorKnowledgeProjectionSchema,
  AuditorKnowledgeProjectionSchema,
]);

export const WriterViewSchema = z.enum([
  "FULL_VALUE",
  "OPERATIONAL_ONLY",
  "OPAQUE_CONSTRAINT",
]);
export type WriterView = z.infer<typeof WriterViewSchema>;

const ProjectionCanonicalAtomRefSchema: z.ZodType<CanonicalAtomRef> =
  z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("FACT"),
        factId: NonBlankStringSchema,
        revision: NonnegativeIntegerSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("RULE"),
        ruleId: NonBlankStringSchema,
        revision: NonnegativeIntegerSchema,
      })
      .strict(),
  ]);

export interface AgentConstraintProjection<
  A extends ProjectionAudience = ProjectionAudience,
> {
  atomRef: CanonicalAtomRef;
  entityId?: string | undefined;
  projectionAudience: A;
  usage: UsageRequirement;
  writerView: WriterView;
  surface: SurfacePolicy;
  surfaceEvidence: SurfaceEvidenceRequirement;
  knowledgeByScope: KnowledgeProjection<A>[];
  modelPayload: {
    entityLabel: ProjectedText<A>;
    predicate: ProjectedText<A>;
    value?: ProjectedText<A> | undefined;
    instruction: ProjectedText<A>;
  };
  allowedHintIds?: [string, ...string[]] | undefined;
  forbiddenClaims?: ProjectedText<A>[] | undefined;
  closedWorld?: boolean | undefined;
}

function projectedTextLeaves<A extends ProjectionAudience>(
  projection: AgentConstraintProjection<A>,
): ProjectedText<A>[] {
  const leaves: ProjectedText<A>[] = [
    projection.modelPayload.entityLabel,
    projection.modelPayload.predicate,
    projection.modelPayload.instruction,
  ];
  if (projection.modelPayload.value !== undefined) {
    leaves.push(projection.modelPayload.value);
  }
  for (const knowledge of projection.knowledgeByScope) {
    if (knowledge.believedValue !== undefined) leaves.push(knowledge.believedValue);
  }
  leaves.push(...(projection.forbiddenClaims ?? []));
  return leaves;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}

export function createAgentConstraintProjectionSchema<
  A extends ProjectionAudience,
>(audience: A) {
  const projectedText = createProjectedTextSchema(audience);
  const knowledge = createKnowledgeProjectionSchema(audience);
  return z
    .object({
      atomRef: ProjectionCanonicalAtomRefSchema,
      entityId: NonBlankStringSchema.optional(),
      projectionAudience: z.literal(audience),
      usage: UsageRequirementSchema,
      writerView: WriterViewSchema,
      surface: SurfacePolicySchema,
      surfaceEvidence: SurfaceEvidenceRequirementSchema,
      knowledgeByScope: z.array(knowledge),
      modelPayload: z
        .object({
          entityLabel: projectedText,
          predicate: projectedText,
          value: projectedText.optional(),
          instruction: projectedText,
        })
        .strict(),
      allowedHintIds: uniqueNonemptyTupleSchema("allowedHintIds must be unique").optional(),
      forbiddenClaims: z.array(projectedText).optional(),
      closedWorld: z.boolean().optional(),
    })
    .strict()
    .superRefine((projection, ctx) => {
      if (
        projection.writerView === "FULL_VALUE" &&
        projection.modelPayload.value === undefined
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "FULL_VALUE requires modelPayload.value",
          path: ["modelPayload", "value"],
          params: { contractCode: "UNSUPPORTED_PROJECTION" },
        });
      }
      if (projection.surface === "HINT_ONLY") {
        if (projection.allowedHintIds === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "HINT_ONLY requires allowedHintIds",
            path: ["allowedHintIds"],
            params: { contractCode: "POLICY_CONFLICT" },
          });
        }
      } else if (projection.allowedHintIds !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Only HINT_ONLY may carry allowedHintIds",
          path: ["allowedHintIds"],
          params: { contractCode: "POLICY_CONFLICT" },
        });
      }
      if (projection.surfaceEvidence.kind === "APPROVED_HINT") {
        if (
          projection.surface !== "HINT_ONLY" ||
          projection.allowedHintIds === undefined ||
          !sameStringSet(
            projection.surfaceEvidence.allowedHintIds,
            projection.allowedHintIds,
          )
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "APPROVED_HINT must agree exactly with HINT_ONLY allowedHintIds",
            path: ["surfaceEvidence"],
            params: { contractCode: "POLICY_CONFLICT" },
          });
        }
      }
      if (
        projection.surfaceEvidence.kind === "EXPLICIT_CLAIM" &&
        projection.surface !== "EXPLICIT_ALLOWED"
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "EXPLICIT_CLAIM requires EXPLICIT_ALLOWED surface policy",
          path: ["surfaceEvidence"],
          params: { contractCode: "POLICY_CONFLICT" },
        });
      }
      if (projection.usage === "MUST_SURFACE") {
        if (projection.surface === "FORBIDDEN") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "MUST_SURFACE conflicts with FORBIDDEN",
            path: ["surface"],
            params: { contractCode: "POLICY_CONFLICT" },
          });
        } else if (
          projection.surface === "EXPLICIT_ALLOWED" &&
          projection.surfaceEvidence.kind !== "EXPLICIT_CLAIM"
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "MUST_SURFACE with EXPLICIT_ALLOWED requires EXPLICIT_CLAIM",
            path: ["surfaceEvidence"],
            params: { contractCode: "POLICY_CONFLICT" },
          });
        } else if (
          projection.surface === "HINT_ONLY" &&
          projection.surfaceEvidence.kind !== "APPROVED_HINT"
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "MUST_SURFACE with HINT_ONLY requires APPROVED_HINT",
            path: ["surfaceEvidence"],
            params: { contractCode: "POLICY_CONFLICT" },
          });
        }
      }
      const knowledgeScopes = new Set<string>();
      projection.knowledgeByScope.forEach((knowledge, knowledgeIndex) => {
        knowledge.beatIds.forEach((beatId, beatIndex) => {
          const key = JSON.stringify([
            knowledge.focalizerId,
            beatId,
          ]);
          if (knowledgeScopes.has(key)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Knowledge scopes must not overlap for one focalizer/beat",
              path: ["knowledgeByScope", knowledgeIndex, "beatIds", beatIndex],
              params: { contractCode: "AMBIGUOUS_KNOWLEDGE" },
            });
          }
          knowledgeScopes.add(key);
        });
      });
      const hashes = new Set(projectedTextLeaves(projection).map((leaf) => leaf.projectionPolicyHash));
      if (hashes.size !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Every projected text leaf must use one projection policy hash",
          path: [],
          params: { contractCode: "PROJECTION_PERIMETER_VIOLATION" },
        });
      }
    }) as z.ZodType<AgentConstraintProjection<A>>;
}

export const ProseGeneratorAgentConstraintProjectionSchema =
  createAgentConstraintProjectionSchema("PROSE_GENERATOR");
export const AuditorAgentConstraintProjectionSchema =
  createAgentConstraintProjectionSchema("AUDITOR");
export const AgentConstraintProjectionSchema = z.union([
  ProseGeneratorAgentConstraintProjectionSchema,
  AuditorAgentConstraintProjectionSchema,
]);

export type AgentConstraintProjectionValidationResultV0 =
  | { valid: true; data: AgentConstraintProjection; issues: [] }
  | { valid: false; issues: ProjectionPerimeterIssueV0[] };

export const SafeHintV0Schema = z
  .object({
    hintId: NonBlankStringSchema,
    factId: NonBlankStringSchema,
    revision: NonnegativeIntegerSchema,
    modelText: ProseGeneratorProjectedTextSchema,
    forbiddenClaims: z.array(ProseGeneratorProjectedTextSchema),
  })
  .strict()
  .superRefine((hint, ctx) => {
    hint.forbiddenClaims.forEach((claim, index) => {
      if (claim.projectionPolicyHash !== hint.modelText.projectionPolicyHash) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "SafeHint model text and forbidden claims must use one policy hash",
          path: ["forbiddenClaims", index, "projectionPolicyHash"],
          params: { contractCode: "PROJECTION_PERIMETER_VIOLATION" },
        });
      }
    });
  });
export type SafeHintV0 = z.infer<typeof SafeHintV0Schema>;
export const SafeHintSchema = SafeHintV0Schema;
export type SafeHint = SafeHintV0;

export const ProjectionPerimeterErrorCodeSchema = z.enum([
  "POLICY_CONFLICT",
  "UNSUPPORTED_CANON_CONSTRAINT",
  "UNSUPPORTED_PROJECTION",
  "PROJECTION_PERIMETER_VIOLATION",
  "AMBIGUOUS_KNOWLEDGE",
  "CONTEXT_WORK_LIMIT",
]);
export type ProjectionPerimeterErrorCode = z.infer<
  typeof ProjectionPerimeterErrorCodeSchema
>;

export const ProjectionPerimeterIssueV0Schema = z
  .object({
    code: ProjectionPerimeterErrorCodeSchema,
    path: z.array(z.union([z.string(), z.number().int().nonnegative()])),
    message: NonBlankStringSchema,
  })
  .strict();
export type ProjectionPerimeterIssueV0 = z.infer<
  typeof ProjectionPerimeterIssueV0Schema
>;

/** Standard-code, never-throw wrapper for unknown projection inputs. */
export function validateAgentConstraintProjectionV0(
  candidate: unknown,
  workCounter: ProjectionPerimeterWorkCounterV0 = createProjectionPerimeterWorkCounterV0(),
): AgentConstraintProjectionValidationResultV0 {
  try {
    if (!isSafePlainDataTree(candidate, false, { counter: workCounter, kind: "AGGREGATE" })) {
      return {
        valid: false,
        issues: [{
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: [],
          message: "Agent constraint projection must be finite, acyclic plain data",
        }],
      };
    }
    const entryResult = candidate !== null && typeof candidate === "object"
      ? safelyReadDataEntries(candidate)
      : undefined;
    const entries = Array.isArray(entryResult) ? entryResult : undefined;
    const audience = entries === undefined
      ? undefined
      : entries.find(([key]) => key === "projectionAudience")?.[1];
    const schema = audience === "PROSE_GENERATOR"
      ? ProseGeneratorAgentConstraintProjectionSchema
      : audience === "AUDITOR"
        ? AuditorAgentConstraintProjectionSchema
        : AgentConstraintProjectionSchema;
    const parsed = schema.safeParse(candidate);
    chargeProjectionWork(workCounter, "AGGREGATE");
    if (parsed.success) return { valid: true, data: parsed.data, issues: [] };
    return {
      valid: false,
      issues: parsed.error.issues.map((issue) => mapProjectionZodIssue(issue)).sort(issueSort),
    };
  } catch (error) {
    if (error instanceof ProjectionPerimeterWorkLimitV0) return workLimitResult("Agent constraint projection validation exceeds deterministic work bounds");
    // allow-silent-fallback: public validator converts inspection faults to a deterministic fail-closed issue
    return {
      valid: false,
      issues: [{
        code: "PROJECTION_PERIMETER_VIOLATION",
        path: [],
        message: "Agent constraint projection could not safely inspect the input",
      }],
    };
  }
}

export const ProjectionCandidateV0Schema = z
  .object({
    provenanceIds: uniqueNonemptyTupleSchema("provenanceIds must be unique"),
    projection: AgentConstraintProjectionSchema,
  })
  .strict();
export type ProjectionCandidateV0 = z.infer<typeof ProjectionCandidateV0Schema>;

export interface EffectiveProjectionV0 {
  projectionKey: string;
  provenanceIds: [string, ...string[]];
  projection: AgentConstraintProjection;
}

export type EffectiveProjectionAggregationResultV0 =
  | { valid: true; projections: EffectiveProjectionV0[]; issues: [] }
  | { valid: false; issues: ProjectionPerimeterIssueV0[] };

export interface ProjectionPerimeterWorkCounterV0 {
  readonly maxWorkUnits: number;
  workUnits: number;
  auditUnits: number;
  aggregateUnits: number;
}

export function createProjectionPerimeterWorkCounterV0(
  maxWorkUnits = 10_000_000,
): ProjectionPerimeterWorkCounterV0 {
  if (!Number.isSafeInteger(maxWorkUnits) || maxWorkUnits <= 0) {
    throw new TypeError("Projection perimeter work limit must be a positive safe integer");
  }
  return { maxWorkUnits, workUnits: 0, auditUnits: 0, aggregateUnits: 0 };
}

class ProjectionPerimeterWorkLimitV0 extends RangeError {}

function chargeProjectionWork(
  counter: ProjectionPerimeterWorkCounterV0,
  kind: "AUDIT" | "AGGREGATE",
  units = 1,
): void {
  if (!Number.isSafeInteger(units) || units < 0) throw new ProjectionPerimeterWorkLimitV0();
  counter.workUnits += units;
  if (kind === "AUDIT") counter.auditUnits += units;
  else counter.aggregateUnits += units;
  if (counter.workUnits > counter.maxWorkUnits) throw new ProjectionPerimeterWorkLimitV0();
}

function workLimitResult(message: string): { valid: false; issues: ProjectionPerimeterIssueV0[] } {
  return { valid: false, issues: [{ code: "CONTEXT_WORK_LIMIT", path: [], message }] };
}

export function projectionIdentityKeyV0(
  atomRef: CanonicalAtomRef,
  audience: ProjectionAudience,
): string {
  const atomId = atomRef.kind === "FACT" ? atomRef.factId : atomRef.ruleId;
  return JSON.stringify([atomRef.kind, atomId, atomRef.revision, audience]);
}

const WRITER_VIEW_INFORMATION_ORDER: Readonly<Record<WriterView, number>> = {
  OPAQUE_CONSTRAINT: 0,
  OPERATIONAL_ONLY: 1,
  FULL_VALUE: 2,
};
const SURFACE_INFORMATION_ORDER: Readonly<Record<SurfacePolicy, number>> = {
  FORBIDDEN: 0,
  HINT_ONLY: 1,
  EXPLICIT_ALLOWED: 2,
};

export type InformationOrderComparison = "NARROWER" | "EQUAL" | "WIDER";

function compareOrdinal(left: number, right: number): InformationOrderComparison {
  return left < right ? "NARROWER" : left > right ? "WIDER" : "EQUAL";
}

export function compareWriterViewInformationOrder(
  left: WriterView,
  right: WriterView,
): InformationOrderComparison {
  return compareOrdinal(
    WRITER_VIEW_INFORMATION_ORDER[left],
    WRITER_VIEW_INFORMATION_ORDER[right],
  );
}

export function compareSurfaceInformationOrder(
  left: SurfacePolicy,
  right: SurfacePolicy,
): InformationOrderComparison {
  return compareOrdinal(
    SURFACE_INFORMATION_ORDER[left],
    SURFACE_INFORMATION_ORDER[right],
  );
}

function stableJson(value: unknown, charge?: (units?: number) => void): string {
  charge?.();
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item, charge)).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort((left, right) => { charge?.(); return compareCodeUnits(left, right); })
    .map((key) => { charge?.(); return `${JSON.stringify(key)}:${stableJson(record[key], charge)}`; })
    .join(",")}}`;
}

function projectionComparable(projection: AgentConstraintProjection, charge?: (units?: number) => void): unknown {
  const clone = (value: unknown): unknown => {
    charge?.();
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(clone);
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((left, right) => { charge?.(); return compareCodeUnits(left, right); })) {
      charge?.();
      if (key === "sourceSpanIds" || key === "usage") continue;
      result[key] = clone(record[key]);
    }
    return result;
  };
  return clone(projection);
}

function cloneProjection(
  projection: AgentConstraintProjection,
): AgentConstraintProjection {
  return AgentConstraintProjectionSchema.parse(projection);
}

function mergeProjectedTextSpans(
  target: AgentConstraintProjection,
  source: AgentConstraintProjection,
  charge?: (units?: number) => void,
): void {
  const left = projectedTextLeaves(target);
  const right = projectedTextLeaves(source);
  charge?.(left.length + right.length);
  for (let index = 0; index < left.length; index += 1) {
    charge?.(left[index]!.sourceSpanIds.length + right[index]!.sourceSpanIds.length);
    left[index]!.sourceSpanIds = [
      ...new Set([...left[index]!.sourceSpanIds, ...right[index]!.sourceSpanIds]),
    ].sort((a, b) => { charge?.(); return compareCodeUnits(a, b); }) as [string, ...string[]];
  }
}

function projectedTextSpansAreWithin(
  candidate: AgentConstraintProjection,
  required: AgentConstraintProjection,
  charge?: (units?: number) => void,
): boolean {
  const candidateLeaves = projectedTextLeaves(candidate);
  const requiredLeaves = projectedTextLeaves(required);
  if (candidateLeaves.length !== requiredLeaves.length) return false;
  return candidateLeaves.every((leaf, index) => {
    const available = new Set(requiredLeaves[index]!.sourceSpanIds);
    charge?.(requiredLeaves[index]!.sourceSpanIds.length);
    return leaf.sourceSpanIds.every((spanId) => { charge?.(); return available.has(spanId); });
  });
}

function issueSort(left: ProjectionPerimeterIssueV0, right: ProjectionPerimeterIssueV0) {
  const path = compareCodeUnits(JSON.stringify(left.path), JSON.stringify(right.path));
  if (path !== 0) return path;
  const code = compareCodeUnits(left.code, right.code);
  return code !== 0 ? code : compareCodeUnits(left.message, right.message);
}

function mapProjectionZodIssue(
  issue: z.core.$ZodIssue,
  candidateIndex?: number,
): ProjectionPerimeterIssueV0 {
  const explicit =
    issue.code === "custom" && typeof issue.params?.contractCode === "string"
      ? issue.params.contractCode
      : undefined;
  const code = ProjectionPerimeterErrorCodeSchema.safeParse(explicit).success
    ? (explicit as ProjectionPerimeterErrorCode)
    : "PROJECTION_PERIMETER_VIOLATION";
  return {
    code,
    path: candidateIndex === undefined
      ? issue.path.map((part) => typeof part === "number" ? part : String(part))
      : [candidateIndex, ...issue.path.map((part) => typeof part === "number" ? part : String(part))],
    message: issue.message || "Invalid projection",
  };
}

const USAGE_ORDER: Readonly<Record<UsageRequirement, number>> = {
  MAY_ENRICH: 0,
  MUST_CONSTRAIN: 1,
  MUST_SURFACE: 2,
};

/** Pure deterministic one-effective-projection aggregation. */
export function aggregateEffectiveProjectionsV0(
  candidate: unknown,
  workCounter: ProjectionPerimeterWorkCounterV0 = createProjectionPerimeterWorkCounterV0(),
): EffectiveProjectionAggregationResultV0 {
  try {
    const charge = (units = 1) => chargeProjectionWork(workCounter, "AGGREGATE", units);
    charge();
    if (!isSafePlainDataTree(candidate, false, { counter: workCounter, kind: "AGGREGATE" })) {
      return {
        valid: false,
        issues: [{
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: [],
          message: "Projection aggregation input must be finite, acyclic plain data",
        }],
      };
    }
    if (Array.isArray(candidate)) {
      const candidateEntries = safelyReadDataEntries(candidate, Number.POSITIVE_INFINITY, charge);
      if (Array.isArray(candidateEntries)) {
        const projectionIssues: ProjectionPerimeterIssueV0[] = [];
        candidateEntries.forEach(([candidateIndex, rawCandidate]) => {
          charge();
          if (rawCandidate === null || typeof rawCandidate !== "object") return;
          const rawCandidateEntries = safelyReadDataEntries(rawCandidate, Number.POSITIVE_INFINITY, charge);
          if (!Array.isArray(rawCandidateEntries)) return;
          const rawProjection = rawCandidateEntries.find(
            ([key]) => key === "projection",
          )?.[1];
          if (rawProjection === undefined) return;
          const projectionResult = validateAgentConstraintProjectionV0(rawProjection, workCounter);
          if (!projectionResult.valid) {
            projectionIssues.push(...projectionResult.issues.map((issue) => ({
              ...issue,
              path: [Number(candidateIndex), "projection", ...issue.path],
            })));
          }
        });
        if (projectionIssues.length > 0) {
          return { valid: false, issues: projectionIssues.sort((left, right) => { charge(); return issueSort(left, right); }) };
        }
      }
    }
    const parsed = z.array(ProjectionCandidateV0Schema).safeParse(candidate);
    charge(Array.isArray(candidate) ? candidate.length + 1 : 1);
    if (!parsed.success) {
      return {
        valid: false,
        issues: parsed.error.issues.map((issue) => { charge(); return mapProjectionZodIssue(issue); }).sort((left, right) => { charge(); return issueSort(left, right); }),
      };
    }
    const groups = new Map<string, Array<{ index: number; candidate: ProjectionCandidateV0 }>>();
    parsed.data.forEach((item, index) => {
      charge();
      const key = projectionIdentityKeyV0(
        item.projection.atomRef,
        item.projection.projectionAudience,
      );
      const group = groups.get(key) ?? [];
      group.push({ index, candidate: item });
      groups.set(key, group);
    });

    const output: EffectiveProjectionV0[] = [];
    const issues: ProjectionPerimeterIssueV0[] = [];
    for (const [key, group] of [...groups.entries()].sort(([a], [b]) => { charge(); return compareCodeUnits(a, b); })) {
      charge(group.length);
      const required = group.filter(
        ({ candidate: item }) => item.projection.usage !== "MAY_ENRICH",
      );
      const baselineEntry = (required.length > 0 ? required : group)
        .slice()
        .sort((left, right) => {
          charge();
          const usage = USAGE_ORDER[right.candidate.projection.usage] -
            USAGE_ORDER[left.candidate.projection.usage];
          return usage !== 0 ? usage : left.index - right.index;
        })[0]!;
      const baseline = cloneProjection(baselineEntry.candidate.projection);
      charge();
      const baselineComparable = stableJson(projectionComparable(baseline, charge), charge);
      const provenance = new Set<string>();

      const requiredFirst = group.slice().sort((left, right) => {
        charge();
        const leftOptional = left.candidate.projection.usage === "MAY_ENRICH" ? 1 : 0;
        const rightOptional = right.candidate.projection.usage === "MAY_ENRICH" ? 1 : 0;
        return leftOptional - rightOptional || left.index - right.index;
      });
      for (const entry of requiredFirst) {
        charge();
        charge(entry.candidate.provenanceIds.length);
        entry.candidate.provenanceIds.forEach((id) => provenance.add(id));
        const projection = entry.candidate.projection;
        if (projection.usage === "MAY_ENRICH" && required.length > 0) {
          if (
            compareWriterViewInformationOrder(
              projection.writerView,
              baseline.writerView,
            ) === "WIDER" ||
            compareSurfaceInformationOrder(projection.surface, baseline.surface) === "WIDER"
          ) {
            issues.push({
              code: "PROJECTION_PERIMETER_VIOLATION",
              path: [entry.index, "projection"],
              message: "MAY_ENRICH cannot widen a required projection",
            });
            continue;
          }
          if (!projectedTextSpansAreWithin(projection, baseline, charge)) {
            issues.push({
              code: "PROJECTION_PERIMETER_VIOLATION",
              path: [entry.index, "projection"],
              message: "MAY_ENRICH may add provenance only and cannot expand required source spans",
            });
            continue;
          }
        }
        if (stableJson(projectionComparable(projection, charge), charge) !== baselineComparable) {
          issues.push({
            code: "POLICY_CONFLICT",
            path: [entry.index, "projection"],
            message: `Divergent projection for effective key ${key}`,
          });
          continue;
        }
        if (projection.usage !== "MAY_ENRICH" || required.length === 0) {
          mergeProjectedTextSpans(baseline, projection, charge);
        }
        if (USAGE_ORDER[projection.usage] > USAGE_ORDER[baseline.usage]) {
          baseline.usage = projection.usage;
        }
      }
      if (issues.length === 0 || !issues.some((issue) => issue.message.includes(key))) {
        output.push({
          projectionKey: key,
          provenanceIds: [...provenance].sort((left, right) => { charge(); return compareCodeUnits(left, right); }) as [string, ...string[]],
          projection: baseline,
        });
      }
    }
    if (issues.length > 0) return { valid: false, issues: issues.sort((left, right) => { charge(); return issueSort(left, right); }) };
    return { valid: true, projections: output, issues: [] };
  } catch (error) {
    if (error instanceof ProjectionPerimeterWorkLimitV0) return workLimitResult("Projection aggregation exceeds deterministic work bounds");
    // allow-silent-fallback: public validator converts inspection faults to a deterministic fail-closed issue
    return {
      valid: false,
      issues: [{
        code: "PROJECTION_PERIMETER_VIOLATION",
        path: [],
        message: "Projection aggregation could not safely inspect the input",
      }],
    };
  }
}

export const ProjectionCoverageRequirementsV0Schema = z
  .object({
    predicateSchemas: uniqueStringArraySchema("predicateSchemas must be unique"),
    ruleOperators: uniqueStringArraySchema("ruleOperators must be unique"),
    ruleSubjectKinds: z.array(RuleSubjectKindSchema).superRefine((values, ctx) => {
      for (const index of duplicateIndexes(values)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ruleSubjectKinds must be unique",
          path: [index],
        });
      }
    }),
    bindingSchemaVersions: uniqueStringArraySchema(
      "bindingSchemaVersions must be unique",
    ),
    claimTypes: uniqueStringArraySchema("claimTypes must be unique"),
    rendererIds: uniqueStringArraySchema("rendererIds must be unique"),
    derivationIds: uniqueStringArraySchema("derivationIds must be unique"),
    sourceSpanIds: uniqueStringArraySchema("sourceSpanIds must be unique"),
  })
  .strict();
export type ProjectionCoverageRequirementsV0 = z.infer<
  typeof ProjectionCoverageRequirementsV0Schema
>;

export const ProjectionRegistrySnapshotV0Schema = z
  .object({
    rendererIds: uniqueStringArraySchema("rendererIds must be unique"),
    derivationIds: uniqueStringArraySchema("derivationIds must be unique"),
    sourceSpanIds: uniqueStringArraySchema("sourceSpanIds must be unique"),
  })
  .strict();
export type ProjectionRegistrySnapshotV0 = z.infer<
  typeof ProjectionRegistrySnapshotV0Schema
>;

const StrictValidationCoverageV0Schema: z.ZodType<ValidationCoverageV0> = z
  .object({
    supportedPredicateSchemas: uniqueStringArraySchema(
      "supportedPredicateSchemas must be unique",
    ),
    supportedRuleOperators: uniqueStringArraySchema(
      "supportedRuleOperators must be unique",
    ),
    supportedRuleSubjectKinds: z.array(RuleSubjectKindSchema).superRefine(
      (values, ctx) => {
        for (const index of duplicateIndexes(values)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "supportedRuleSubjectKinds must be unique",
            path: [index],
          });
        }
      },
    ),
    supportedBindingSchemaVersions: uniqueStringArraySchema(
      "supportedBindingSchemaVersions must be unique",
    ),
    supportedClaimTypes: uniqueStringArraySchema(
      "supportedClaimTypes must be unique",
    ),
    validatorSetVersion: NonBlankStringSchema,
  })
  .strict();

export const ProjectionRegistryCoverageInputV0Schema = z
  .object({
    validationCoverage: StrictValidationCoverageV0Schema,
    requirements: ProjectionCoverageRequirementsV0Schema,
    registry: ProjectionRegistrySnapshotV0Schema,
  })
  .strict();
export type ProjectionRegistryCoverageInputV0 = z.infer<
  typeof ProjectionRegistryCoverageInputV0Schema
>;

export type ProjectionRegistryCoverageResultV0 =
  | { valid: true; issues: [] }
  | { valid: false; issues: ProjectionPerimeterIssueV0[] };

function isSafePlainDataTree(
  input: unknown,
  requireFrozen: boolean,
  work?: { counter: ProjectionPerimeterWorkCounterV0; kind: "AUDIT" | "AGGREGATE" },
): boolean {
  type Frame = { value: unknown; exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      const value = frame.value;
      if (frame.exit) {
        active.delete(value as object);
        continue;
      }
      nodes += 1;
      if (work !== undefined) chargeProjectionWork(work.counter, work.kind);
      if (nodes > MODEL_VISIBLE_AUDIT_MAX_NODES) return false;
      if (value === null || typeof value !== "object") continue;
      if (active.has(value)) return false;
      active.add(value);
      if (requireFrozen && !Object.isFrozen(value)) return false;
      const entryResult = safelyReadDataEntries(
        value,
        MODEL_VISIBLE_AUDIT_MAX_NODES - nodes,
        work === undefined ? undefined : (units = 1) => chargeProjectionWork(work.counter, work.kind, units),
      );
      if (!Array.isArray(entryResult)) return false;
      stack.push({ value, exit: true });
      for (const [, child] of entryResult) {
        stack.push({ value: child, exit: false });
      }
    }
    return true;
  } catch (error) {
    if (error instanceof ProjectionPerimeterWorkLimitV0) throw error;
    // allow-silent-fallback: descriptor walker treats any inspection fault as unsafe plain data
    return false;
  }
}

function isDeepFrozenPlainData(input: unknown): boolean {
  return isSafePlainDataTree(input, true);
}

function coverageMissing(
  required: readonly string[],
  available: readonly string[],
): string[] {
  const availableSet = new Set(available);
  return required.filter((value) => !availableSet.has(value)).sort(compareCodeUnits);
}

/** Checks a frozen declarative registry snapshot; it never reads a live registry. */
export function validateProjectionRegistryCoverageV0(
  candidate: unknown,
): ProjectionRegistryCoverageResultV0 {
  try {
    if (!isDeepFrozenPlainData(candidate)) {
      return {
        valid: false,
        issues: [{
          code: "UNSUPPORTED_PROJECTION",
          path: [],
          message: "Projection registry coverage input must be deeply frozen plain data",
        }],
      };
    }
    const parsed = ProjectionRegistryCoverageInputV0Schema.safeParse(candidate);
    if (!parsed.success) {
      return {
        valid: false,
        issues: parsed.error.issues.map((issue) => {
          const dimension = issue.path[0] === "requirements" ? issue.path[1] : undefined;
          const canonDimensions = new Set([
            "predicateSchemas",
            "ruleOperators",
            "ruleSubjectKinds",
            "bindingSchemaVersions",
            "claimTypes",
          ]);
          const mapped = mapProjectionZodIssue(issue);
          return canonDimensions.has(String(dimension))
            ? { ...mapped, code: "UNSUPPORTED_CANON_CONSTRAINT" as const }
            : mapped;
        }).sort(issueSort),
      };
    }
    const { validationCoverage: coverage, requirements, registry } = parsed.data;
    const issues: ProjectionPerimeterIssueV0[] = [];
    const addMissing = (
      required: readonly string[],
      available: readonly string[],
      path: string,
      code: ProjectionPerimeterErrorCode,
    ) => {
      for (const value of coverageMissing(required, available)) {
        issues.push({ code, path: ["requirements", path], message: `Unsupported ${path}: ${value}` });
      }
    };
    addMissing(requirements.predicateSchemas, coverage.supportedPredicateSchemas, "predicateSchemas", "UNSUPPORTED_CANON_CONSTRAINT");
    addMissing(requirements.ruleOperators, coverage.supportedRuleOperators, "ruleOperators", "UNSUPPORTED_CANON_CONSTRAINT");
    addMissing(requirements.ruleSubjectKinds, coverage.supportedRuleSubjectKinds, "ruleSubjectKinds", "UNSUPPORTED_CANON_CONSTRAINT");
    addMissing(requirements.bindingSchemaVersions, coverage.supportedBindingSchemaVersions, "bindingSchemaVersions", "UNSUPPORTED_CANON_CONSTRAINT");
    addMissing(requirements.claimTypes, coverage.supportedClaimTypes, "claimTypes", "UNSUPPORTED_CANON_CONSTRAINT");
    addMissing(requirements.rendererIds, registry.rendererIds, "rendererIds", "UNSUPPORTED_PROJECTION");
    addMissing(requirements.derivationIds, registry.derivationIds, "derivationIds", "UNSUPPORTED_PROJECTION");
    addMissing(requirements.sourceSpanIds, registry.sourceSpanIds, "sourceSpanIds", "PROJECTION_PERIMETER_VIOLATION");
    issues.sort(issueSort);
    return issues.length === 0 ? { valid: true, issues: [] } : { valid: false, issues };
  } catch {
    // allow-silent-fallback: public validator converts inspection faults to a deterministic fail-closed issue
    return {
      valid: false,
      issues: [{
        code: "UNSUPPORTED_PROJECTION",
        path: [],
        message: "Projection registry coverage could not safely inspect the input",
      }],
    };
  }
}

export const ModelVisibleLeafAuditOptionsV0Schema = z
  .object({
    targetAudience: ProjectionAudienceSchema,
    projectionPolicyHash: Sha256Schema,
    registeredDerivationIds: uniqueStringArraySchema(
      "registeredDerivationIds must be unique",
    ),
    registeredSourceSpanIds: uniqueStringArraySchema(
      "registeredSourceSpanIds must be unique",
    ),
    machineOnlyPaths: z.record(z.string().startsWith("/"), z.literal(true)),
  })
  .strict();
export type ModelVisibleLeafAuditOptionsV0 = z.infer<
  typeof ModelVisibleLeafAuditOptionsV0Schema
>;

export type ModelVisibleLeafAuditResultV0 =
  | { valid: true; issues: [] }
  | { valid: false; issues: ProjectionPerimeterIssueV0[] };

export const MODEL_VISIBLE_AUDIT_MAX_DEPTH = 512;
export const MODEL_VISIBLE_AUDIT_MAX_NODES = 50_000;

function escapePointerPart(part: string): string {
  return part.replace(/~/g, "~0").replace(/\//g, "~1");
}

function pointer(path: readonly (string | number)[]): string {
  return `/${path.map((part) => escapePointerPart(String(part))).join("/")}`;
}

const DATA_ENTRY_LIMIT = Symbol("DATA_ENTRY_LIMIT");

function safelyReadDataEntries(
  value: object,
  maxEntries = Number.POSITIVE_INFINITY,
  charge?: (units?: number) => void,
): Array<[string, unknown]> | typeof DATA_ENTRY_LIMIT | undefined {
  try {
    charge?.();
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value)) {
      if (prototype !== Array.prototype) return undefined;
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
      if (
        lengthDescriptor === undefined ||
        !("value" in lengthDescriptor) ||
        !Number.isInteger(lengthDescriptor.value) ||
        lengthDescriptor.value < 0
      ) return undefined;
      if (lengthDescriptor.value > maxEntries) return DATA_ENTRY_LIMIT;
      const keys = Reflect.ownKeys(value);
      charge?.(keys.length + 1);
      if (keys.length !== lengthDescriptor.value + 1) return undefined;
      const entries: Array<[string, unknown]> = [];
      for (let index = 0; index < lengthDescriptor.value; index += 1) {
        charge?.();
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
          return undefined;
        }
        entries.push([String(index), descriptor.value]);
      }
      return entries;
    }
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const keys = Reflect.ownKeys(value);
    charge?.(keys.length + 1);
    if (keys.length > maxEntries) return DATA_ENTRY_LIMIT;
    if (keys.some((key) => typeof key !== "string")) return undefined;
    const entries: Array<[string, unknown]> = [];
    for (const key of (keys as string[]).sort((left, right) => {
      charge?.();
      return compareCodeUnits(left, right);
    })) {
      charge?.();
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
        return undefined;
      }
      entries.push([key, descriptor.value]);
    }
    return entries;
  } catch (error) {
    if (error instanceof ProjectionPerimeterWorkLimitV0) throw error;
    // allow-silent-fallback: descriptor walker treats any inspection fault as unsafe plain data
    return undefined;
  }
}

function projectedTextCandidate(
  entries: Array<[string, unknown]>,
  currentPath: readonly (string | number)[],
  machineOnlyPaths: Readonly<Record<string, true>>,
): boolean {
  const keys = new Set(entries.map(([key]) => key));
  if (!keys.has("text")) return false;
  const textValue = entries.find(([key]) => key === "text")?.[1];
  const hasProjectionMetadata = [
    "sourceSpanIds",
    "projectionPolicyHash",
    "targetAudience",
    "derivationId",
  ].some((key) => keys.has(key));
  if (typeof textValue !== "string") return hasProjectionMetadata;
  return hasProjectionMetadata || machineOnlyPaths[pointer([...currentPath, "text"])] !== true;
}

/** Recursively audits unknown final payloads without invoking accessors or repairing text. */
export function auditModelVisibleLeavesV0(
  payload: unknown,
  optionsCandidate: unknown,
  workCounter: ProjectionPerimeterWorkCounterV0 = createProjectionPerimeterWorkCounterV0(),
): ModelVisibleLeafAuditResultV0 {
  try {
    chargeProjectionWork(workCounter, "AUDIT");
    if (!isSafePlainDataTree(optionsCandidate, false, { counter: workCounter, kind: "AUDIT" })) {
      return {
        valid: false,
        issues: [{
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: ["options"],
          message: "Model-visible audit options must be finite, acyclic plain data",
        }],
      };
    }
    const options = ModelVisibleLeafAuditOptionsV0Schema.safeParse(optionsCandidate);
    chargeProjectionWork(workCounter, "AUDIT");
    if (!options.success) {
      return {
        valid: false,
        issues: options.error.issues.map((issue) => ({
          ...mapProjectionZodIssue(issue),
          path: ["options", ...issue.path.map((part) => typeof part === "number" ? part : String(part))],
        })).sort(issueSort),
      };
    }
    const registeredDerivations = new Set(options.data.registeredDerivationIds);
    const registeredSpans = new Set(options.data.registeredSourceSpanIds);
    chargeProjectionWork(workCounter, "AUDIT", options.data.registeredDerivationIds.length + options.data.registeredSourceSpanIds.length);
    type Frame = { value: unknown; path: Array<string | number>; depth: number; exit?: object };
    const stack: Frame[] = [{ value: payload, path: [], depth: 0 }];
    const active = new Set<object>();
    const issues: ProjectionPerimeterIssueV0[] = [];
    let visitedNodes = 0;
    let scheduledNodes = 1;
    while (stack.length > 0) {
      const frame = stack.pop()!;
      chargeProjectionWork(workCounter, "AUDIT");
      if (frame.exit !== undefined) {
        active.delete(frame.exit);
        continue;
      }
      visitedNodes += 1;
      if (
        visitedNodes > MODEL_VISIBLE_AUDIT_MAX_NODES ||
        frame.depth > MODEL_VISIBLE_AUDIT_MAX_DEPTH
      ) {
        return {
          valid: false,
          issues: [{
            code: "PROJECTION_PERIMETER_VIOLATION",
            path: frame.path,
            message: "Model-visible payload exceeds deterministic audit bounds",
          }],
        };
      }
      const currentPointer = pointer(frame.path);
      if (typeof frame.value === "string") {
        if (options.data.machineOnlyPaths[currentPointer] === true) continue;
        issues.push({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: frame.path,
          message: "Model-visible string leaf must be an audience-bound ProjectedText",
        });
        continue;
      }
      if (
        frame.value === null ||
        typeof frame.value === "boolean" ||
        (typeof frame.value === "number" && Number.isFinite(frame.value))
      ) continue;
      if (typeof frame.value !== "object") {
        issues.push({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: frame.path,
          message: "Model-visible payload must contain only finite JSON-like data",
        });
        continue;
      }
      if (active.has(frame.value)) {
        issues.push({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: frame.path,
          message: "Model-visible payload must be acyclic",
        });
        continue;
      }
      const entryResult = safelyReadDataEntries(
        frame.value,
        MODEL_VISIBLE_AUDIT_MAX_NODES - scheduledNodes,
        (units = 1) => chargeProjectionWork(workCounter, "AUDIT", units),
      );
      if (entryResult === DATA_ENTRY_LIMIT) {
        return {
          valid: false,
          issues: [{
            code: "PROJECTION_PERIMETER_VIOLATION",
            path: frame.path,
            message: "Model-visible payload exceeds deterministic audit bounds",
          }],
        };
      }
      if (entryResult === undefined) {
        issues.push({
          code: "PROJECTION_PERIMETER_VIOLATION",
          path: frame.path,
          message: "Model-visible payload must contain only strict plain data",
        });
        continue;
      }
      const entries = entryResult;
      scheduledNodes += entries.length;
      if (
        !Array.isArray(frame.value) &&
        projectedTextCandidate(
          entries,
          frame.path,
          options.data.machineOnlyPaths,
        )
      ) {
        chargeProjectionWork(workCounter, "AUDIT", entries.length);
        const record = Object.fromEntries(entries);
        if (!isSafePlainDataTree(record, false, { counter: workCounter, kind: "AUDIT" })) {
          issues.push({
            code: "PROJECTION_PERIMETER_VIOLATION",
            path: frame.path,
            message: "ProjectedText must contain only strict finite plain data",
          });
          continue;
        }
        const schema = createProjectedTextSchema(options.data.targetAudience);
        const parsed = schema.safeParse(record);
        chargeProjectionWork(workCounter, "AUDIT", entries.length + 1);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            issues.push({
              code: "PROJECTION_PERIMETER_VIOLATION",
              path: [
                ...frame.path,
                ...issue.path.map((part) => typeof part === "number" ? part : String(part)),
              ],
              message: issue.message || "Invalid ProjectedText",
            });
          }
        } else if (parsed.data.projectionPolicyHash !== options.data.projectionPolicyHash) {
          issues.push({
            code: "PROJECTION_PERIMETER_VIOLATION",
            path: [...frame.path, "projectionPolicyHash"],
            message: "ProjectedText policy hash does not match the audited payload policy",
          });
        } else {
          chargeProjectionWork(workCounter, "AUDIT");
          if (!registeredDerivations.has(parsed.data.derivationId)) {
            issues.push({
              code: "PROJECTION_PERIMETER_VIOLATION",
              path: [...frame.path, "derivationId"],
              message: "ProjectedText derivationId is not registered",
            });
          }
          parsed.data.sourceSpanIds.forEach((spanId, index) => {
            chargeProjectionWork(workCounter, "AUDIT");
            if (!registeredSpans.has(spanId)) {
              issues.push({
                code: "PROJECTION_PERIMETER_VIOLATION",
                path: [...frame.path, "sourceSpanIds", index],
                message: "ProjectedText source span is not registered",
              });
            }
          });
        }
        continue;
      }
      active.add(frame.value);
      stack.push({ value: null, path: frame.path, depth: frame.depth, exit: frame.value });
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const [key, value] = entries[index]!;
        stack.push({
          value,
          path: [...frame.path, Array.isArray(frame.value) ? Number(key) : key],
          depth: frame.depth + 1,
        });
      }
    }
    issues.sort((left, right) => {
      chargeProjectionWork(workCounter, "AUDIT");
      return issueSort(left, right);
    });
    return issues.length === 0 ? { valid: true, issues: [] } : { valid: false, issues };
  } catch (error) {
    if (error instanceof ProjectionPerimeterWorkLimitV0) return workLimitResult("Model-visible perimeter audit exceeds deterministic work bounds");
    // allow-silent-fallback: public audit converts inspection faults to a deterministic fail-closed issue
    return {
      valid: false,
      issues: [{
        code: "PROJECTION_PERIMETER_VIOLATION",
        path: [],
        message: "Model-visible perimeter audit could not safely inspect the input",
      }],
    };
  }
}
