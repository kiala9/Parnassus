import { z } from "zod";

import { AuditIssueSchema } from "./audit.js";
import {
  CanonicalAtomRefSchema,
  NarrativeFunctionSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
  type CanonicalAtomRef,
} from "./milestone1-context-contract.js";
import {
  AuditorAgentConstraintProjectionSchema,
  AuditorProjectedTextSchema,
  ProseGeneratorAgentConstraintProjectionSchema,
  ProseGeneratorProjectedTextSchema,
  type ProjectionAudience,
  type ProjectedText,
} from "./milestone1-projection-perimeter.js";
import { LengthContractSchema, RevisionRefSchema, Sha256Schema } from "./writer-context-contract.js";

export const OPAQUE_MACHINE_TOKEN_MAX_LENGTH = 256;
export const OpaqueMachineTokenSchema = z
  .string()
  .min(1)
  .max(OPAQUE_MACHINE_TOKEN_MAX_LENGTH)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@/+~-]*$/, {
    message: "Expected a bounded opaque ASCII machine token",
  });

const NonBlankStringSchema = OpaqueMachineTokenSchema;

export const AgentMachineTokenFieldSchema = z.enum([
  "schemaVersion",
  "beatId",
  "scopeId",
  "stateAtomId",
  "anchorId",
  "referenceId",
  "requirementId",
  "atomId",
  "entityId",
  "claimSchemaId",
  "hintId",
  "storyEventId",
  "sourceSpanId",
  "derivationId",
  "countingPolicyVersion",
  "artifactId",
  "taskId",
  "issueId",
  "evidenceSpanId",
  "taskProjectorVersion",
  "bundleId",
  "promptTemplateVersion",
  "modelRoute",
]);
export type AgentMachineTokenField = z.infer<typeof AgentMachineTokenFieldSchema>;

const trustedTokenFields = AgentMachineTokenFieldSchema.options;
const tokenArrays = Object.fromEntries(
  trustedTokenFields.map((field) => [field, uniqueStringArraySchema(`${field} tokens must be unique`)]),
) as Record<AgentMachineTokenField, ReturnType<typeof uniqueStringArraySchema>>;

export const AgentMachineTokenRegistryV0Schema = z.object(tokenArrays).strict();
export type AgentMachineTokenRegistryV0 = z.infer<typeof AgentMachineTokenRegistryV0Schema>;

export const AgentMachineTokenAuthorityV0Schema = z
  .object({ authorityHash: Sha256Schema, tokensByField: AgentMachineTokenRegistryV0Schema })
  .strict();
export type AgentMachineTokenAuthorityV0 = z.infer<typeof AgentMachineTokenAuthorityV0Schema>;

const tokenFieldByProperty: Readonly<Record<string, AgentMachineTokenField>> = {
  schemaVersion: "schemaVersion",
  beatId: "beatId",
  beatIds: "beatId",
  orderAfter: "beatId",
  focalizationScopeId: "scopeId",
  scopeIds: "scopeId",
  focalizerId: "scopeId",
  stateAtomId: "stateAtomId",
  anchorId: "anchorId",
  referenceId: "referenceId",
  requirementId: "requirementId",
  factId: "atomId",
  ruleId: "atomId",
  entityId: "entityId",
  claimSchemaId: "claimSchemaId",
  allowedHintIds: "hintId",
  atStoryEventId: "storyEventId",
  sourceSpanIds: "sourceSpanId",
  derivationId: "derivationId",
  countingPolicyVersion: "countingPolicyVersion",
  artifactId: "artifactId",
  taskId: "taskId",
  sourceIssueId: "issueId",
  allowedEvidenceSpanIds: "evidenceSpanId",
  taskProjectorVersion: "taskProjectorVersion",
  bundleId: "bundleId",
  promptTemplateVersion: "promptTemplateVersion",
  modelRoute: "modelRoute",
};

interface AgentMachineTokenLeafV0 {
  readonly field: AgentMachineTokenField;
  readonly token: string;
  readonly path: readonly (string | number)[];
}

const fixedMachineStringValuesByProperty: Readonly<Record<string, ReadonlySet<string>>> = {
  targetAgent: new Set(["WRITER", "REVISER", "AUDITOR"]),
  targetAudience: new Set(["PROSE_GENERATOR", "AUDITOR"]),
  projectionAudience: new Set(["PROSE_GENERATOR", "AUDITOR"]),
  kind: new Set(["FACT", "RULE", "NONE", "EXPLICIT_CLAIM", "APPROVED_HINT"]),
  usage: new Set(["MUST_SURFACE", "MUST_CONSTRAIN", "MAY_ENRICH"]),
  writerView: new Set(["FULL_VALUE", "OPERATIONAL_ONLY", "OPAQUE_CONSTRAINT"]),
  surface: new Set(["EXPLICIT_ALLOWED", "HINT_ONLY", "FORBIDDEN"]),
  state: new Set(["KNOWS", "SUSPECTS", "BELIEVES_FALSE", "UNKNOWN"]),
  mode: new Set(["SINGLE", "SHIFTING", "OMNISCIENT"]),
  metric: new Set(["CJK_CONTENT_CHARS", "UNICODE_GRAPHEMES", "SEGMENTED_WORDS"]),
  narrativeFunctions: new Set([
    "HOOK", "SETUP", "ESCALATION", "REVERSAL", "REVEAL", "PAYOFF", "RECOVERY", "TRANSITION",
  ]),
};

type TrustedMachineStringV0 = "PROJECTED_TEXT" | "SHA256" | ReadonlySet<string> | undefined;

function isTrustedMachineString(value: string, authority: TrustedMachineStringV0): boolean {
  if (authority === "PROJECTED_TEXT") return true;
  if (authority === "SHA256") return /^sha256:[0-9a-f]{64}$/.test(value);
  return authority instanceof Set && authority.has(value);
}

function isExactProjectedTextV0(value: object): boolean {
  if (!isDescriptorSafePlainData(value)) return false;
  const audience = Object.getOwnPropertyDescriptor(value, "targetAudience");
  if (
    audience === undefined ||
    !("value" in audience) ||
    !audience.enumerable ||
    (audience.value !== "PROSE_GENERATOR" && audience.value !== "AUDITOR")
  ) {
    return false;
  }
  const schema = audience.value === "PROSE_GENERATOR"
    ? ProseGeneratorProjectedTextSchema
    : AuditorProjectedTextSchema;
  const parsed = schema.safeParse(value);
  return parsed.success && exactPlainStructure(value, parsed.data);
}

function collectAgentMachineTokenLeavesV0(value: unknown): AgentMachineTokenLeafV0[] | undefined {
  const leaves: AgentMachineTokenLeafV0[] = [];
  const stack: Array<{
    value: unknown;
    field: AgentMachineTokenField | undefined;
    path: (string | number)[];
    exit: boolean;
    trustedSchemaString: TrustedMachineStringV0;
  }> = [
    { value, field: undefined, path: [], exit: false, trustedSchemaString: undefined },
  ];
  const active = new Set<object>();
  let entries = 0;
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.exit) {
      active.delete(current.value as object);
      continue;
    }
    entries += 1;
    if (entries > 50_000) return undefined;
    if (typeof current.value === "string") {
      if (current.field !== undefined) {
        leaves.push({ field: current.field, token: current.value, path: current.path });
      } else if (!isTrustedMachineString(current.value, current.trustedSchemaString)) {
        return undefined;
      }
      continue;
    }
    if (current.value === null || typeof current.value !== "object") continue;
    if (active.has(current.value)) return undefined;
    active.add(current.value);
    try {
      const prototype = Object.getPrototypeOf(current.value);
      if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) {
        return undefined;
      }
      const keys = Reflect.ownKeys(current.value);
      if (keys.length > 10_001 || entries + keys.length > 50_000) return undefined;
      stack.push({ ...current, exit: true });
      const projectedText = isExactProjectedTextV0(current.value);
      for (const key of keys) {
        if (Array.isArray(current.value) && key === "length") continue;
        if (typeof key !== "string") return undefined;
        const descriptor = Object.getOwnPropertyDescriptor(current.value, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined;
        stack.push({
          value: descriptor.value,
          field: tokenFieldByProperty[key] ?? current.field,
          path: [...current.path, key],
          exit: false,
          trustedSchemaString:
            (Array.isArray(current.value) ? current.trustedSchemaString : undefined) ??
            (projectedText && key === "text" ? "PROJECTED_TEXT" : undefined) ??
            (key.endsWith("Hash") || key === "executionContextId" || key === "agentContextId" ||
                key === "sourceAgentContextId" || key === "auditorAgentContextId"
              ? "SHA256"
              : undefined) ??
            fixedMachineStringValuesByProperty[key],
        });
      }
    } catch {
      return undefined;
    }
  }
  return leaves;
}

export function validateAgentMachineTokensV0(
  value: unknown,
  registry: AgentMachineTokenRegistryV0,
): boolean {
  if (!isDescriptorSafePlainData(registry)) return false;
  const parsedRegistry = AgentMachineTokenRegistryV0Schema.safeParse(registry);
  if (!parsedRegistry.success || !exactPlainStructure(registry, parsedRegistry.data)) return false;
  const allowed = Object.fromEntries(
    trustedTokenFields.map((field) => [field, new Set(parsedRegistry.data[field])]),
  ) as Record<AgentMachineTokenField, Set<string>>;
  const leaves = collectAgentMachineTokenLeavesV0(value);
  return leaves !== undefined && leaves.every((leaf) => allowed[leaf.field].has(leaf.token));
}

function addOpaqueMachineStringIssues(
  value: unknown,
  ctx: z.RefinementCtx,
  path: (string | number)[] = [],
): void {
  if (typeof value === "string") {
    if (!OpaqueMachineTokenSchema.safeParse(value).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Machine string leaves must be bounded opaque ASCII tokens",
        path,
      });
    }
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((entry, index) => addOpaqueMachineStringIssues(entry, ctx, [...path, index]));
    return;
  }
  const record = value as Record<string, unknown>;
  const projectedText = record.targetAudience === "PROSE_GENERATOR" || record.targetAudience === "AUDITOR";
  for (const [key, entry] of Object.entries(record)) {
    if (projectedText && key === "text") continue;
    addOpaqueMachineStringIssues(entry, ctx, [...path, key]);
  }
}

function exactPlainStructure(left: unknown, right: unknown): boolean {
  type Pair = readonly [unknown, unknown];
  const stack: Pair[] = [[left, right]];
  const seen = new WeakMap<object, WeakSet<object>>();
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (Object.is(a, b)) continue;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    const paired = seen.get(a);
    if (paired?.has(b)) continue;
    if (paired === undefined) seen.set(a, new WeakSet([b]));
    else paired.add(b);
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const aKeys = Reflect.ownKeys(a);
    const bKeys = Reflect.ownKeys(b);
    if (aKeys.length !== bKeys.length) return false;
    const bKeySet = new Set(bKeys);
    for (const key of aKeys) {
      if (typeof key !== "string" || !bKeySet.has(key)) return false;
      const aDescriptor = Object.getOwnPropertyDescriptor(a, key);
      const bDescriptor = Object.getOwnPropertyDescriptor(b, key);
      if (Array.isArray(a) && Array.isArray(b) && key === "length") {
        if (
          aDescriptor === undefined || bDescriptor === undefined ||
          !("value" in aDescriptor) || !("value" in bDescriptor) ||
          aDescriptor.value !== bDescriptor.value
        ) return false;
        continue;
      }
      if (
        aDescriptor === undefined || bDescriptor === undefined ||
        !("value" in aDescriptor) || !("value" in bDescriptor) ||
        !aDescriptor.enumerable || !bDescriptor.enumerable
      ) return false;
      stack.push([aDescriptor.value, bDescriptor.value]);
    }
  }
  return true;
}

function isDescriptorSafePlainData(value: unknown): boolean {
  const stack: unknown[] = [value];
  const seen = new Set<object>();
  let entries = 0;
  try {
    while (stack.length > 0) {
      const current = stack.pop();
      entries += 1;
      if (entries > 50_000) return false;
      if (
        current === null || typeof current === "string" || typeof current === "boolean" ||
        (typeof current === "number" && Number.isFinite(current))
      ) continue;
      if (typeof current !== "object" || seen.has(current)) return false;
      seen.add(current);
      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return false;
      const keys = Reflect.ownKeys(current);
      if (keys.length > 10_000) return false;
      for (const key of keys) {
        if (Array.isArray(current) && key === "length") continue;
        if (typeof key !== "string") return false;
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return false;
        stack.push(descriptor.value);
      }
    }
    return true;
  } catch {
    return false;
  }
}

const StrictLegacyAuditIssueSchema = AuditIssueSchema.strict();
const ExactAuditIssueSchema = z.unknown().transform((input, ctx) => {
  if (!isDescriptorSafePlainData(input)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Audit issue must be descriptor-safe plain data" });
    return z.NEVER;
  }
  let parsed: ReturnType<typeof StrictLegacyAuditIssueSchema.safeParse>;
  try {
    parsed = StrictLegacyAuditIssueSchema.safeParse(input);
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Audit issue could not be safely parsed" });
    return z.NEVER;
  }
  if (!parsed.success || !exactPlainStructure(input, parsed.data)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Audit issue must already have the exact recursive legacy shape",
    });
    return z.NEVER;
  }
  return parsed.data;
});

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicates.push(index);
    seen.add(value);
  });
  return duplicates;
}

function uniqueStringArraySchema(message: string, nonempty = false) {
  const array = z.array(NonBlankStringSchema);
  const cardinality = nonempty ? array.min(1) : array;
  return cardinality.superRefine((values, ctx) => {
    for (const index of duplicateIndexes(values)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [index] });
    }
  });
}

function addDuplicateIdIssues<T>(
  values: readonly T[],
  id: (value: T) => string,
  path: string,
  ctx: z.RefinementCtx,
): void {
  for (const index of duplicateIndexes(values.map(id))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${path} must be unique`,
      path: [index, path],
    });
  }
}

function atomKey(atomRef: CanonicalAtomRef): string {
  return atomRef.kind === "FACT"
    ? JSON.stringify(["FACT", atomRef.factId, atomRef.revision])
    : JSON.stringify(["RULE", atomRef.ruleId, atomRef.revision]);
}

export const AgentBundleTargetSchema = z.enum(["WRITER", "REVISER", "AUDITOR"]);
export type AgentBundleTarget = z.infer<typeof AgentBundleTargetSchema>;

export const WriterBeatInstructionSchema = z
  .object({
    beatId: NonBlankStringSchema,
    instruction: ProseGeneratorProjectedTextSchema,
    required: z.boolean(),
    orderAfter: uniqueStringArraySchema("orderAfter IDs must be unique").optional(),
    focalizationScopeId: NonBlankStringSchema.optional(),
  })
  .strict();
export type WriterBeatInstruction = z.infer<typeof WriterBeatInstructionSchema>;

export const WriterChapterProjectionSchema = z
  .object({
    writerObjective: ProseGeneratorProjectedTextSchema,
    writerBeats: z.array(WriterBeatInstructionSchema),
    narrativeFunctions: z.array(NarrativeFunctionSchema),
    focalization: z
      .object({
        mode: z.enum(["SINGLE", "SHIFTING", "OMNISCIENT"]),
        scopeIds: uniqueStringArraySchema("focalization scope IDs must be unique"),
        instruction: ProseGeneratorProjectedTextSchema,
      })
      .strict(),
    length: LengthContractSchema,
  })
  .strict()
  .superRefine((chapter, ctx) => {
    addDuplicateIdIssues(chapter.writerBeats, (beat) => beat.beatId, "beatId", ctx);
    const beatIds = new Set(chapter.writerBeats.map((beat) => beat.beatId));
    chapter.writerBeats.forEach((beat, beatIndex) => {
      beat.orderAfter?.forEach((predecessorId, orderIndex) => {
        if (!beatIds.has(predecessorId) || predecessorId === beat.beatId) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "orderAfter must reference a different beat in this chapter",
            path: ["writerBeats", beatIndex, "orderAfter", orderIndex],
          });
        }
      });
      if (
        beat.focalizationScopeId !== undefined &&
        !chapter.focalization.scopeIds.includes(beat.focalizationScopeId)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "focalizationScopeId must reference chapter.focalization.scopeIds",
          path: ["writerBeats", beatIndex, "focalizationScopeId"],
        });
      }
    });
  });
export type WriterChapterProjection = z.infer<typeof WriterChapterProjectionSchema>;

export const ContinuityStateAtomProjectionSchema = z
  .object({
    stateAtomId: NonBlankStringSchema,
    canonicalValueHash: Sha256Schema,
    renderedText: ProseGeneratorProjectedTextSchema,
  })
  .strict();
export type ContinuityStateAtomProjection = z.infer<
  typeof ContinuityStateAtomProjectionSchema
>;

export const WriterContinuityProjectionSchema = z
  .object({ stateAtoms: z.array(ContinuityStateAtomProjectionSchema) })
  .strict()
  .superRefine((continuity, ctx) => {
    addDuplicateIdIssues(continuity.stateAtoms, (atom) => atom.stateAtomId, "stateAtomId", ctx);
  });
export type WriterContinuityProjection = z.infer<
  typeof WriterContinuityProjectionSchema
>;

export const ProseAnchorProjectionSchema = z
  .object({
    anchorId: NonBlankStringSchema,
    text: ProseGeneratorProjectedTextSchema,
  })
  .strict();
export type ProseAnchorProjection = z.infer<typeof ProseAnchorProjectionSchema>;

export const ProjectedReferenceTextSchema = z
  .object({
    referenceId: NonBlankStringSchema,
    text: ProseGeneratorProjectedTextSchema,
    nonCanonicalFlavor: z.boolean(),
  })
  .strict();
export type ProjectedReferenceText = z.infer<typeof ProjectedReferenceTextSchema>;

export const WriterFinalChecklistItemSchema = z
  .object({
    requirementId: NonBlankStringSchema,
    atomRef: CanonicalAtomRefSchema.optional(),
    usage: UsageRequirementSchema,
    surface: SurfacePolicySchema,
  })
  .strict();
export type WriterFinalChecklistItem = z.infer<
  typeof WriterFinalChecklistItemSchema
>;

function projectedTextLeaves(payload: ProseGeneratorContextPayload): ProjectedText<"PROSE_GENERATOR">[] {
  const leaves: ProjectedText<"PROSE_GENERATOR">[] = [
    payload.chapter.writerObjective,
    payload.chapter.focalization.instruction,
    ...payload.chapter.writerBeats.map((beat) => beat.instruction),
    ...payload.forbiddenSurfaceClaims,
    ...payload.continuity.stateAtoms.map((atom) => atom.renderedText),
    ...payload.proseAnchors.map((anchor) => anchor.text),
    ...payload.styleRules,
    ...payload.optionalEnrichment.map((reference) => reference.text),
  ];
  for (const projection of [
    ...payload.canonicalConstraints,
    ...payload.allowedToState,
    ...payload.hintOnly,
  ]) {
    leaves.push(
      projection.modelPayload.entityLabel,
      projection.modelPayload.predicate,
      projection.modelPayload.instruction,
    );
    if (projection.modelPayload.value !== undefined) leaves.push(projection.modelPayload.value);
    for (const knowledge of projection.knowledgeByScope) {
      if (knowledge.believedValue !== undefined) leaves.push(knowledge.believedValue);
    }
    leaves.push(...(projection.forbiddenClaims ?? []));
  }
  return leaves;
}

export const ProseGeneratorContextPayloadSchema: z.ZodType<ProseGeneratorContextPayload> = z
  .object({
    schemaVersion: NonBlankStringSchema,
    projectionPolicyHash: Sha256Schema,
    chapter: WriterChapterProjectionSchema,
    canonicalConstraints: z.array(ProseGeneratorAgentConstraintProjectionSchema),
    allowedToState: z.array(ProseGeneratorAgentConstraintProjectionSchema),
    hintOnly: z.array(ProseGeneratorAgentConstraintProjectionSchema),
    forbiddenSurfaceClaims: z.array(ProseGeneratorProjectedTextSchema),
    continuity: WriterContinuityProjectionSchema,
    proseAnchors: z.array(ProseAnchorProjectionSchema),
    styleRules: z.array(ProseGeneratorProjectedTextSchema),
    optionalEnrichment: z.array(ProjectedReferenceTextSchema),
    finalChecklist: z.array(WriterFinalChecklistItemSchema),
  })
  .strict()
  .superRefine((payload, ctx) => {
    addOpaqueMachineStringIssues(payload, ctx);
    addDuplicateIdIssues(payload.proseAnchors, (anchor) => anchor.anchorId, "anchorId", ctx);
    addDuplicateIdIssues(
      payload.optionalEnrichment,
      (reference) => reference.referenceId,
      "referenceId",
      ctx,
    );
    addDuplicateIdIssues(
      payload.finalChecklist,
      (item) => item.requirementId,
      "requirementId",
      ctx,
    );

    const categories = [
      ["canonicalConstraints", payload.canonicalConstraints, "MUST_CONSTRAIN", undefined],
      ["allowedToState", payload.allowedToState, "MUST_SURFACE", "EXPLICIT_ALLOWED"],
      ["hintOnly", payload.hintOnly, "MUST_SURFACE", "HINT_ONLY"],
    ] as const;
    const seenAtoms = new Set<string>();
    for (const [category, projections, requiredUsage, requiredSurface] of categories) {
      projections.forEach((projection, index) => {
        if (requiredUsage !== undefined && projection.usage !== requiredUsage) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${category} entries must use ${requiredUsage}`,
            path: [category, index, "usage"],
          });
        }
        if (requiredSurface !== undefined && projection.surface !== requiredSurface) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${category} entries must use ${requiredSurface}`,
            path: [category, index, "surface"],
          });
        }
        const key = atomKey(projection.atomRef);
        if (seenAtoms.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "An effective atom key may occur in only one projection category",
            path: [category, index, "atomRef"],
          });
        }
        seenAtoms.add(key);
      });
    }

    projectedTextLeaves(payload).forEach((leaf, index) => {
      if (
        leaf.targetAudience !== "PROSE_GENERATOR" ||
        leaf.projectionPolicyHash !== payload.projectionPolicyHash
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Every prose-context text leaf must agree with its audience and policy hash",
          path: ["projectedTextLeaves", index],
        });
      }
    });
  });

export interface ProseGeneratorContextPayload {
  schemaVersion: string;
  projectionPolicyHash: string;
  chapter: WriterChapterProjection;
  canonicalConstraints: z.infer<typeof ProseGeneratorAgentConstraintProjectionSchema>[];
  allowedToState: z.infer<typeof ProseGeneratorAgentConstraintProjectionSchema>[];
  hintOnly: z.infer<typeof ProseGeneratorAgentConstraintProjectionSchema>[];
  forbiddenSurfaceClaims: ProjectedText<"PROSE_GENERATOR">[];
  continuity: WriterContinuityProjection;
  proseAnchors: ProseAnchorProjection[];
  styleRules: ProjectedText<"PROSE_GENERATOR">[];
  optionalEnrichment: ProjectedReferenceText[];
  finalChecklist: WriterFinalChecklistItem[];
}

export const WriterBundlePayloadSchema = ProseGeneratorContextPayloadSchema;
export type WriterBundlePayload = ProseGeneratorContextPayload;

export const BoundDraftIdentitySchema = z
  .object({
    artifactId: NonBlankStringSchema,
    draftContentHash: Sha256Schema,
    executionContextId: Sha256Schema,
    sourceBundleHash: Sha256Schema,
    sourceAgentContextId: Sha256Schema,
    producerContextHash: Sha256Schema,
  })
  .strict();
export type BoundDraftIdentity = z.infer<typeof BoundDraftIdentitySchema>;

export interface BoundDraftInput<A extends ProjectionAudience = ProjectionAudience> {
  identityHash: string;
  identity: BoundDraftIdentity;
  content: ProjectedText<A>;
}

export function createBoundDraftInputSchema<A extends ProjectionAudience>(audience: A) {
  const content = audience === "PROSE_GENERATOR"
    ? ProseGeneratorProjectedTextSchema
    : AuditorProjectedTextSchema;
  return z
    .object({
      identityHash: Sha256Schema,
      identity: BoundDraftIdentitySchema,
      content,
    })
    .strict() as unknown as z.ZodType<BoundDraftInput<A>>;
}

export const ProseGeneratorBoundDraftInputSchema = createBoundDraftInputSchema("PROSE_GENERATOR");
export const AuditorBoundDraftInputSchema = createBoundDraftInputSchema("AUDITOR");
export const BoundDraftInputSchema = z.union([
  ProseGeneratorBoundDraftInputSchema,
  AuditorBoundDraftInputSchema,
]);

export const WriterAgentContextKeySchema = z
  .object({ targetAgent: z.literal("WRITER"), executionContextId: Sha256Schema })
  .strict();
export const AuditorAgentContextKeySchema = z
  .object({
    targetAgent: z.literal("AUDITOR"),
    executionContextId: Sha256Schema,
    auditedDraftIdentityHash: Sha256Schema,
  })
  .strict();
export const ReviserAgentContextKeySchema = z
  .object({
    targetAgent: z.literal("REVISER"),
    executionContextId: Sha256Schema,
    targetDraftIdentityHash: Sha256Schema,
    taskSetHash: Sha256Schema,
  })
  .strict();
export const AgentContextKeySchema = z.discriminatedUnion("targetAgent", [
  WriterAgentContextKeySchema,
  AuditorAgentContextKeySchema,
  ReviserAgentContextKeySchema,
]);
export type AgentContextKey = z.infer<typeof AgentContextKeySchema>;

export const ReviserTaskProjectionSchema = z
  .object({
    taskId: NonBlankStringSchema,
    sourceIssueId: NonBlankStringSchema,
    instruction: ProseGeneratorProjectedTextSchema,
    allowedEvidenceSpanIds: uniqueStringArraySchema(
      "allowedEvidenceSpanIds must be unique",
      true,
    ),
  })
  .strict();
export type ReviserTaskProjection = z.infer<typeof ReviserTaskProjectionSchema>;

export const FormalAuditIssueKindV0Schema = z.literal("SAFE_REVISION_REQUIRED_V0");
export type FormalAuditIssueKindV0 = z.infer<typeof FormalAuditIssueKindV0Schema>;

export const DraftEvidenceSpanV0Schema = z
  .object({
    evidenceSpanId: NonBlankStringSchema,
    startUtf8Byte: z.number().int().nonnegative(),
    endUtf8Byte: z.number().int().positive(),
    contentHash: Sha256Schema,
  })
  .strict()
  .superRefine((span, ctx) => {
    if (span.endUtf8Byte <= span.startUtf8Byte) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Draft evidence span must be nonempty and ordered",
        path: ["endUtf8Byte"],
      });
    }
  });
export type DraftEvidenceSpanV0 = z.infer<typeof DraftEvidenceSpanV0Schema>;

/**
 * Closed Milestone-1 Auditor output. The provider may describe the issue only
 * in AUDITOR-projected text and select a code-owned issue kind. It cannot
 * author Reviser prose, a task template, or any task/envelope hash.
 */
export const FormalAuditIssueV0Schema = z
  .object({
    id: NonBlankStringSchema,
    kind: FormalAuditIssueKindV0Schema,
    auditDetail: AuditorProjectedTextSchema,
    evidence: z.array(DraftEvidenceSpanV0Schema).length(1),
  })
  .strict();
export type FormalAuditIssueV0 = z.infer<typeof FormalAuditIssueV0Schema>;

/** Exact provider-owned decision surface. Runtime provenance and every content
 * hash are deliberately absent: the materializer rebuilds those fields from
 * the verified Auditor intent before issuing the durable IssueSet. */
export const FormalAuditProviderIssueV0Schema = z
  .object({
    id: NonBlankStringSchema,
    kind: FormalAuditIssueKindV0Schema,
    evidence: z
      .object({
        startUtf8Byte: z.number().int().nonnegative(),
        endUtf8Byte: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();
export type FormalAuditProviderIssueV0 = z.infer<typeof FormalAuditProviderIssueV0Schema>;

export const FormalAuditProviderDecisionV0Schema = z
  .object({
    schemaVersion: z.literal("formal-audit-provider-decision-v0"),
    issues: z.array(FormalAuditProviderIssueV0Schema).max(1),
  })
  .strict()
  .superRefine((decision, ctx) => {
    addDuplicateIdIssues(decision.issues, (issue) => issue.id, "id", ctx);
  });
export type FormalAuditProviderDecisionV0 = z.infer<typeof FormalAuditProviderDecisionV0Schema>;

export const AuditIssueSetPayloadSchema = z
  .object({
    auditedDraftIdentityHash: Sha256Schema,
    auditorAgentContextId: Sha256Schema,
    auditorInvocationHash: Sha256Schema,
    auditorBundleHash: Sha256Schema,
    issues: z.array(ExactAuditIssueSchema),
  })
  .strict()
  .superRefine((payload, ctx) => {
    addDuplicateIdIssues(payload.issues, (issue) => issue.id, "id", ctx);
    payload.issues.forEach((issue, index) => {
      if (!OpaqueMachineTokenSchema.safeParse(issue.id).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Issue IDs must be bounded opaque ASCII tokens",
          path: ["issues", index, "id"],
        });
      }
    });
  });
export type AuditIssueSetPayload = z.infer<typeof AuditIssueSetPayloadSchema>;

export const AuditIssueSetEnvelopeSchema = z
  .object({ issueSetHash: Sha256Schema, payload: AuditIssueSetPayloadSchema })
  .strict();
export type AuditIssueSetEnvelope = z.infer<typeof AuditIssueSetEnvelopeSchema>;

/**
 * Task 18 formal Auditor result. This is a new versioned wire/hash shape so
 * the already-persisted Milestone-1 V0 issue-set contract remains immutable.
 */
export const FormalAuditIssueSetPayloadV1Schema = z
  .object({
    schemaVersion: z.literal("formal-audit-issue-set-v1"),
    auditedDraftIdentityHash: Sha256Schema,
    auditedDraftContentHash: Sha256Schema,
    executionContextId: Sha256Schema,
    writerProducerContextHash: Sha256Schema,
    auditorAgentContextId: Sha256Schema,
    auditorInvocationHash: Sha256Schema,
    auditorBundleHash: Sha256Schema,
    issues: z.array(FormalAuditIssueV0Schema).max(1),
  })
  .strict()
  .superRefine((payload, ctx) => {
    addDuplicateIdIssues(payload.issues, (issue) => issue.id, "id", ctx);
    payload.issues.forEach((issue, index) => {
      if (!OpaqueMachineTokenSchema.safeParse(issue.id).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Issue IDs must be bounded opaque ASCII tokens",
          path: ["issues", index, "id"],
        });
      }
    });
  });
export type FormalAuditIssueSetPayloadV1 = z.infer<typeof FormalAuditIssueSetPayloadV1Schema>;

export const FormalAuditIssueSetEnvelopeV1Schema = z
  .object({
    schemaVersion: z.literal("formal-audit-issue-set-envelope-v1"),
    issueSetHash: Sha256Schema,
    payload: FormalAuditIssueSetPayloadV1Schema,
  })
  .strict();
export type FormalAuditIssueSetEnvelopeV1 = z.infer<typeof FormalAuditIssueSetEnvelopeV1Schema>;

export const FormalChainStageNameV0Schema = z.enum([
  "AUDITOR_INTENT",
  "AUDITOR_RESULT",
  "REVISER_INTENT",
  "REVISER_RESULT",
  "COMMITTED",
]);
export type FormalChainStageNameV0 = z.infer<typeof FormalChainStageNameV0Schema>;

export const FormalChainRootV0Schema = z
  .object({
    runId: NonBlankStringSchema,
    chapterSpecArtifactId: NonBlankStringSchema,
    executionContextId: Sha256Schema,
  })
  .strict();
export type FormalChainRootV0 = z.infer<typeof FormalChainRootV0Schema>;

/** Durable discovery record for restart. Its lookup key intentionally excludes
 * executionContextId so a run/ChapterSpec pair can bind at most one formal root. */
export const FormalChainRootPointerV0Schema = z
  .object({
    schemaVersion: z.literal("formal-chain-root-pointer-v0"),
    chainSchemaVersion: z.literal("formal-chain-v0"),
    lookupHash: Sha256Schema,
    root: FormalChainRootV0Schema,
    chapterSpecRevision: RevisionRefSchema,
    compilationKeyHash: Sha256Schema,
    readyManifestHash: Sha256Schema,
    auditorIntentAuthorityHash: Sha256Schema,
  })
  .strict();
export type FormalChainRootPointerV0 = z.infer<typeof FormalChainRootPointerV0Schema>;

/** Immutable stage slot. authorityHash addresses the exact, separately stored
 * stage payload; slotHash is derived from root+stage and is never caller supplied. */
export const FormalChainStageRecordV0Schema = z
  .object({
    schemaVersion: z.literal("formal-chain-stage-v0"),
    slotHash: Sha256Schema,
    root: FormalChainRootV0Schema,
    stage: FormalChainStageNameV0Schema,
    authorityHash: Sha256Schema,
  })
  .strict();
export type FormalChainStageRecordV0 = z.infer<typeof FormalChainStageRecordV0Schema>;

export const ReviserTaskSetPayloadSchema = z
  .object({
    sourceIssueSetHash: Sha256Schema,
    targetDraftIdentityHash: Sha256Schema,
    taskProjectorVersion: NonBlankStringSchema,
    tasks: z.array(ReviserTaskProjectionSchema).min(1),
  })
  .strict()
  .superRefine((payload, ctx) => {
    addDuplicateIdIssues(payload.tasks, (task) => task.taskId, "taskId", ctx);
  });
export type ReviserTaskSetPayload = z.infer<typeof ReviserTaskSetPayloadSchema>;

export const ReviserTaskSetEnvelopeSchema = z
  .object({ taskSetHash: Sha256Schema, payload: ReviserTaskSetPayloadSchema })
  .strict();
export type ReviserTaskSetEnvelope = z.infer<typeof ReviserTaskSetEnvelopeSchema>;

export const ReviserTaskResolutionV0Schema = z.object({
  taskId: NonBlankStringSchema,
  sourceIssueId: NonBlankStringSchema,
  evidenceSpanId: NonBlankStringSchema,
  sourceStartUtf8Byte: z.number().int().nonnegative(),
  sourceEndUtf8Byte: z.number().int().positive(),
  sourceEvidenceContentHash: Sha256Schema,
  replacementContentHash: Sha256Schema,
  replacementUtf8ByteLength: z.number().int().positive(),
}).strict().superRefine((resolution, ctx) => {
  if (resolution.sourceEndUtf8Byte <= resolution.sourceStartUtf8Byte) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Resolution evidence span must be ordered", path: ["sourceEndUtf8Byte"] });
  }
});
export type ReviserTaskResolutionV0 = z.infer<typeof ReviserTaskResolutionV0Schema>;

export const ReviserTaskResolutionAttestationPayloadV0Schema = z.object({
  schemaVersion: z.literal("reviser-task-resolution-attestation-payload-v0"),
  resolutionRuleVersion: z.literal("safe-revision-evidence-replacement-v0"),
  issueSetHash: Sha256Schema,
  taskSetHash: Sha256Schema,
  sourceDraftIdentityHash: Sha256Schema,
  sourceDraftContentHash: Sha256Schema,
  revisedDraftContentHash: Sha256Schema,
  reviserInvocationHash: Sha256Schema,
  resolutions: z.array(ReviserTaskResolutionV0Schema).length(1),
}).strict();
export type ReviserTaskResolutionAttestationPayloadV0 = z.infer<
  typeof ReviserTaskResolutionAttestationPayloadV0Schema
>;

export const ReviserTaskResolutionAttestationV0Schema = z.object({
  schemaVersion: z.literal("reviser-task-resolution-attestation-v0"),
  resolutionAttestationHash: Sha256Schema,
  payload: ReviserTaskResolutionAttestationPayloadV0Schema,
}).strict();
export type ReviserTaskResolutionAttestationV0 = z.infer<typeof ReviserTaskResolutionAttestationV0Schema>;

export const ReviserBundlePayloadSchema = z
  .object({
    schemaVersion: NonBlankStringSchema,
    proseContext: ProseGeneratorContextPayloadSchema,
    targetDraft: ProseGeneratorBoundDraftInputSchema,
    taskSet: ReviserTaskSetEnvelopeSchema,
  })
  .strict()
  .superRefine((payload, ctx) => {
    addOpaqueMachineStringIssues(payload, ctx);
    const policyHash = payload.proseContext.projectionPolicyHash;
    if (payload.targetDraft.content.projectionPolicyHash !== policyHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Target draft policy hash must match the prose context",
        path: ["targetDraft", "content", "projectionPolicyHash"],
      });
    }
    payload.taskSet.payload.tasks.forEach((task, index) => {
      if (task.instruction.projectionPolicyHash !== policyHash) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Reviser task policy hash must match the prose context",
          path: ["taskSet", "payload", "tasks", index, "instruction", "projectionPolicyHash"],
        });
      }
    });
  });
export type ReviserBundlePayload = z.infer<typeof ReviserBundlePayloadSchema>;

export const AuditorBundlePayloadSchema = z
  .object({
    schemaVersion: NonBlankStringSchema,
    proseContext: ProseGeneratorContextPayloadSchema,
    auditedDraft: AuditorBoundDraftInputSchema,
    auditOnlyProjections: z.array(AuditorAgentConstraintProjectionSchema),
  })
  .strict()
  .superRefine((payload, ctx) => {
    addOpaqueMachineStringIssues(payload, ctx);
    if (
      payload.auditedDraft.content.projectionPolicyHash !==
      payload.proseContext.projectionPolicyHash
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Audited draft policy hash must match the prose context",
        path: ["auditedDraft", "content", "projectionPolicyHash"],
      });
    }
    const seen = new Set<string>();
    payload.auditOnlyProjections.forEach((projection, index) => {
      const auditLeaves = [
        projection.modelPayload.entityLabel,
        projection.modelPayload.predicate,
        projection.modelPayload.instruction,
        ...(projection.modelPayload.value === undefined ? [] : [projection.modelPayload.value]),
        ...projection.knowledgeByScope.flatMap((knowledge) =>
          knowledge.believedValue === undefined ? [] : [knowledge.believedValue]
        ),
        ...(projection.forbiddenClaims ?? []),
      ];
      if (
        auditLeaves.some(
          (leaf) => leaf.projectionPolicyHash !== payload.proseContext.projectionPolicyHash,
        )
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Audit-only projections must use the bundle projection policy hash",
          path: ["auditOnlyProjections", index],
        });
      }
      const key = atomKey(projection.atomRef);
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "auditOnlyProjections effective atom keys must be unique",
          path: ["auditOnlyProjections", index, "atomRef"],
        });
      }
      seen.add(key);
    });
  });
export type AuditorBundlePayload = z.infer<typeof AuditorBundlePayloadSchema>;

export const AgentBundleProjectionAuditSnapshotV0Schema = z
  .object({
    projectionPolicyHash: Sha256Schema,
    machineTokenAuthority: AgentMachineTokenAuthorityV0Schema,
    registeredDerivationIds: uniqueStringArraySchema(
      "registeredDerivationIds must be unique",
    ),
    registeredSourceSpanIds: uniqueStringArraySchema(
      "registeredSourceSpanIds must be unique",
    ),
  })
  .strict();
export type AgentBundleProjectionAuditSnapshotV0 = z.infer<
  typeof AgentBundleProjectionAuditSnapshotV0Schema
>;

export const WriterAgentBundlePayloadSchema = z
  .object({ targetAgent: z.literal("WRITER"), payload: WriterBundlePayloadSchema })
  .strict();
export const ReviserAgentBundlePayloadSchema = z
  .object({ targetAgent: z.literal("REVISER"), payload: ReviserBundlePayloadSchema })
  .strict();
export const AuditorAgentBundlePayloadSchema = z
  .object({ targetAgent: z.literal("AUDITOR"), payload: AuditorBundlePayloadSchema })
  .strict();
export const AgentBundlePayloadSchema = z.discriminatedUnion("targetAgent", [
  WriterAgentBundlePayloadSchema,
  ReviserAgentBundlePayloadSchema,
  AuditorAgentBundlePayloadSchema,
]);
export type AgentBundlePayload = z.infer<typeof AgentBundlePayloadSchema>;

export const AgentBundleEnvelopeSchema = z
  .object({
    bundleId: NonBlankStringSchema,
    executionContextId: Sha256Schema,
    agentContextId: Sha256Schema,
    targetAgent: AgentBundleTargetSchema,
    bundleHash: Sha256Schema,
    payload: AgentBundlePayloadSchema,
  })
  .strict()
  .superRefine((envelope, ctx) => {
    if (envelope.targetAgent !== envelope.payload.targetAgent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Envelope and payload targetAgent must agree",
        path: ["payload", "targetAgent"],
      });
    }
  });
export type AgentBundleEnvelope = z.infer<typeof AgentBundleEnvelopeSchema>;

const EmptyToolCatalogSchema = z.tuple([]).readonly();

export const WriterInvocationPayloadSchema = z
  .object({
    bundlePayload: WriterBundlePayloadSchema,
    frozenToolCatalog: EmptyToolCatalogSchema,
    promptTemplateVersion: NonBlankStringSchema,
    modelRoute: NonBlankStringSchema,
  })
  .strict();
export type WriterInvocationPayload = z.infer<typeof WriterInvocationPayloadSchema>;

export const ReviserInvocationPayloadSchema = z
  .object({
    bundlePayload: ReviserBundlePayloadSchema,
    frozenToolCatalog: EmptyToolCatalogSchema,
    promptTemplateVersion: NonBlankStringSchema,
    modelRoute: NonBlankStringSchema,
  })
  .strict();
export type ReviserInvocationPayload = z.infer<typeof ReviserInvocationPayloadSchema>;

export const AuditorInvocationPayloadSchema = z
  .object({
    bundlePayload: AuditorBundlePayloadSchema,
    frozenToolCatalog: EmptyToolCatalogSchema,
    promptTemplateVersion: NonBlankStringSchema,
    modelRoute: NonBlankStringSchema,
  })
  .strict();
export type AuditorInvocationPayload = z.infer<typeof AuditorInvocationPayloadSchema>;

export const WriterAgentInvocationPayloadSchema = z
  .object({ targetAgent: z.literal("WRITER"), payload: WriterInvocationPayloadSchema })
  .strict();
export const ReviserAgentInvocationPayloadSchema = z
  .object({ targetAgent: z.literal("REVISER"), payload: ReviserInvocationPayloadSchema })
  .strict();
export const AuditorAgentInvocationPayloadSchema = z
  .object({ targetAgent: z.literal("AUDITOR"), payload: AuditorInvocationPayloadSchema })
  .strict();
export const AgentInvocationPayloadSchema = z.discriminatedUnion("targetAgent", [
  WriterAgentInvocationPayloadSchema,
  ReviserAgentInvocationPayloadSchema,
  AuditorAgentInvocationPayloadSchema,
]);
export type AgentInvocationPayload = z.infer<typeof AgentInvocationPayloadSchema>;
