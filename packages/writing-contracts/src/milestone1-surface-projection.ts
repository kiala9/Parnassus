import { z } from "zod";

import {
  AuthorAccessPrincipalV0Schema,
  AuthorAccessV0Schema,
  CharacterKnowledgeV0Schema,
  CanonicalAtomRefSchema,
  CodexUseProfileSchema,
  DisclosurePolicyV0Schema,
  FactAtomSchema,
  RuleAtomSchema,
  RuleEvaluationBindingSchema,
  SurfacePolicySchema,
  UsageRequirementSchema,
} from "./milestone1-context-contract.js";
import {
  AgentConstraintProjectionSchema,
  ProjectedTextSchema,
  ProjectionAudienceSchema,
  SafeHintV0Schema,
} from "./milestone1-projection-perimeter.js";
import {
  EventOrderAuthorityV0Schema,
  PinnedReaderDisclosureStateV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
} from "./milestone1-validation.js";
import { RevisionRefSchema, Sha256Schema } from "./writer-context-contract.js";

const MAX_ITEMS = 10_000;
const NonBlankStringSchema = z.string().min(1).refine(
  (value) => value === value.trim() && new TextEncoder().encode(value).byteLength <= 16_384,
  { message: "Expected a bounded nonblank string without surrounding whitespace" },
);
const BoundedArray = <T extends z.ZodTypeAny>(item: T) => z.array(item).max(MAX_ITEMS);

function uniqueBy<T>(items: readonly T[], key: (item: T) => string, ctx: z.RefinementCtx, path: string) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const value = key(item);
    if (seen.has(value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${path} must be unique`, path: [index] });
    }
    seen.add(value);
  });
}

export const SurfacePredicateSchemaIdV0Schema = z.enum([
  "m1.scalar.number",
  "m1.duration",
  "m1.enum.status",
  "m1.ownership",
  "m1.ability-limit",
]);
export type SurfacePredicateSchemaIdV0 = z.infer<typeof SurfacePredicateSchemaIdV0Schema>;

export const DurationUnitV0Schema = z.enum([
  "SECOND", "MINUTE", "HOUR", "DAY", "WEEK", "MONTH", "YEAR",
]);
export const DurationValueV0Schema = z.object({
  amount: z.number().finite().nonnegative(),
  unit: DurationUnitV0Schema,
}).strict();
export type DurationValueV0 = z.infer<typeof DurationValueV0Schema>;

export const StatusValueV0Schema = z.enum(["ACTIVE", "INACTIVE", "UNKNOWN"]);
export const OwnershipValueV0Schema = z.object({ ownerEntityId: NonBlankStringSchema }).strict();

export const AbilityLimitKindV0Schema = z.enum([
  "MAX_USES", "COOLDOWN", "COST", "PROHIBITED",
]);
export const AbilityLimitValueV0Schema = z.object({
  abilityId: NonBlankStringSchema,
  kind: AbilityLimitKindV0Schema,
  amount: z.number().finite().nonnegative().optional(),
  unit: DurationUnitV0Schema.optional(),
}).strict().superRefine((value, ctx) => {
  const amountRequired = value.kind === "MAX_USES" || value.kind === "COOLDOWN" || value.kind === "COST";
  const unitRequired = value.kind === "COOLDOWN";
  if (amountRequired !== (value.amount !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ability limit amount does not match kind", path: ["amount"] });
  }
  if (unitRequired !== (value.unit !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ability limit unit does not match kind", path: ["unit"] });
  }
});
export type AbilityLimitValueV0 = z.infer<typeof AbilityLimitValueV0Schema>;

export const PredicateSemanticRoleV0Schema = z.enum([
  "SCALAR_MEASURE", "DURATION", "STATUS", "OWNERSHIP", "ABILITY_LIMIT",
]);
export type PredicateSemanticRoleV0 = z.infer<typeof PredicateSemanticRoleV0Schema>;

export const ProfileClosureComponentV0Schema = z.enum([
  "IDENTITY", "ALIASES", "CURRENT_STATE", "LOCATION", "POV_RELATION", "BEHAVIOR", "VOICE",
  "PRECONDITIONS", "COST", "EFFECT", "DURATION", "EXCEPTIONS", "FAILURE", "CURRENT_AVAILABILITY",
  "CANON_RULE", "APPROVED_HINTS", "FORBIDDEN_NAMES", "CERTAINTY", "EXPLICIT_TRUTH", "DISCLOSURE_DELTA",
]);
export type ProfileClosureComponentV0 = z.infer<typeof ProfileClosureComponentV0Schema>;

export const ProfileClosureComponentCoverageV0Schema = z.object({
  component: ProfileClosureComponentV0Schema,
  atomRefs: BoundedArray(CanonicalAtomRefSchema).min(1),
}).strict().superRefine((coverage, ctx) => uniqueBy(
  coverage.atomRefs,
  (ref) => ref.kind === "FACT" ? `FACT:${ref.factId}@${ref.revision}` : `RULE:${ref.ruleId}@${ref.revision}`,
  ctx,
  "atomRefs",
));
export type ProfileClosureComponentCoverageV0 = z.infer<typeof ProfileClosureComponentCoverageV0Schema>;

export const ProfileClosureProofV0Schema = z.object({
  closureHash: Sha256Schema,
  payload: z.object({
    targetAtomRef: CanonicalAtomRefSchema,
    profile: CodexUseProfileSchema,
    closureVersion: z.literal("profile-closure-v0"),
    coverage: BoundedArray(ProfileClosureComponentCoverageV0Schema),
  }).strict().superRefine((payload, ctx) => uniqueBy(payload.coverage, (value) => value.component, ctx, "coverage.component")),
}).strict();
export type ProfileClosureProofV0 = z.infer<typeof ProfileClosureProofV0Schema>;

export const PredicateRegistryEntryMetadataV0Schema = z.object({
  predicateSchemaId: SurfacePredicateSchemaIdV0Schema,
  predicateSchemaVersion: z.literal(0),
  semanticRole: PredicateSemanticRoleV0Schema,
  supportedProfiles: BoundedArray(CodexUseProfileSchema),
  supportedClosureComponents: BoundedArray(ProfileClosureComponentV0Schema),
  supportedOperators: BoundedArray(z.enum(["EQ", "NE", "IN", "RANGE", "EXISTS"])).min(1),
  rendererId: NonBlankStringSchema,
  parserVersion: NonBlankStringSchema,
  rendererVersion: NonBlankStringSchema,
  forbiddenVersion: NonBlankStringSchema,
  comparatorVersion: NonBlankStringSchema,
  behaviorCoverageHash: Sha256Schema,
  behaviorManifestHash: Sha256Schema,
  derivationId: NonBlankStringSchema,
  claimSchemaId: NonBlankStringSchema,
  claimSchemaVersion: z.literal(0),
  deltaSchemaId: NonBlankStringSchema,
  deltaSchemaVersion: z.literal(0),
  matcherVersion: NonBlankStringSchema,
  matcherKind: z.literal("TYPED_COMPARATOR"),
}).strict().superRefine((entry, ctx) => {
  uniqueBy(entry.supportedProfiles, (value) => value, ctx, "supportedProfiles");
  uniqueBy(entry.supportedClosureComponents, (value) => value, ctx, "supportedClosureComponents");
  uniqueBy(entry.supportedOperators, (value) => value, ctx, "supportedOperators");
});
export type PredicateRegistryEntryMetadataV0 = z.infer<typeof PredicateRegistryEntryMetadataV0Schema>;

export const SurfaceProjectionRegistrySnapshotV0Schema = z.object({
  registryVersion: z.literal("surface-registry-v0"),
  registryHash: Sha256Schema,
  entries: BoundedArray(PredicateRegistryEntryMetadataV0Schema).min(1),
  validationCoverage: z.object({
    supportedPredicateSchemas: BoundedArray(NonBlankStringSchema),
    supportedRuleOperators: BoundedArray(NonBlankStringSchema),
    supportedRuleSubjectKinds: BoundedArray(z.enum(["ENTITY", "ROLE"])),
    supportedBindingSchemaVersions: BoundedArray(NonBlankStringSchema),
    supportedClaimTypes: BoundedArray(NonBlankStringSchema),
    validatorSetVersion: NonBlankStringSchema,
  }).strict(),
}).strict().superRefine((snapshot, ctx) => {
  uniqueBy(snapshot.entries, (entry) => `${entry.predicateSchemaId}@${entry.predicateSchemaVersion}`, ctx, "entries");
});
export type SurfaceProjectionRegistrySnapshotV0 = z.infer<typeof SurfaceProjectionRegistrySnapshotV0Schema>;

export const PinnedCanonicalAtomEnvelopeV0Schema = z.object({
  atomHash: Sha256Schema,
  atom: z.union([FactAtomSchema, RuleAtomSchema]),
}).strict();
export type PinnedCanonicalAtomEnvelopeV0 = z.infer<typeof PinnedCanonicalAtomEnvelopeV0Schema>;

export const SurfaceProjectionRequestV0Schema = z.object({
  requestId: NonBlankStringSchema,
  atom: PinnedCanonicalAtomEnvelopeV0Schema,
  profile: CodexUseProfileSchema,
  semanticRole: PredicateSemanticRoleV0Schema,
  principal: AuthorAccessPrincipalV0Schema,
  audience: ProjectionAudienceSchema,
  usage: UsageRequirementSchema,
  surface: SurfacePolicySchema,
  beatId: NonBlankStringSchema,
  atStoryEventId: NonBlankStringSchema,
  chapterNumber: z.number().int().positive().optional(),
  focalizerId: NonBlankStringSchema.optional(),
  provenanceIds: BoundedArray(NonBlankStringSchema).min(1),
}).strict().superRefine((request, ctx) => uniqueBy(request.provenanceIds, (value) => value, ctx, "provenanceIds"));
export type SurfaceProjectionRequestV0 = z.infer<typeof SurfaceProjectionRequestV0Schema>;

export const SurfaceProjectionRequestSetV0Schema = z.object({
  schemaVersion: z.literal("surface-projector-v0"),
  requests: BoundedArray(SurfaceProjectionRequestV0Schema).min(1),
}).strict().superRefine((set, ctx) => uniqueBy(set.requests, (request) => request.requestId, ctx, "requestId"));
export type SurfaceProjectionRequestSetV0 = z.infer<typeof SurfaceProjectionRequestSetV0Schema>;

export const ProjectionPolicyAuthorityV0Schema = z.object({
  policyHash: Sha256Schema,
  payload: z.object({
    policyVersion: NonBlankStringSchema,
    audience: ProjectionAudienceSchema,
  }).strict(),
}).strict();
export type ProjectionPolicyAuthorityV0 = z.infer<typeof ProjectionPolicyAuthorityV0Schema>;

export const SourceSpanAuthorityV0Schema = z.object({
  authorityHash: Sha256Schema,
  spans: BoundedArray(z.object({
    sourceSpanId: NonBlankStringSchema,
    contentHash: Sha256Schema,
  }).strict()),
}).strict().superRefine((value, ctx) => uniqueBy(value.spans, (span) => span.sourceSpanId, ctx, "sourceSpanId"));
export type SourceSpanAuthorityV0 = z.infer<typeof SourceSpanAuthorityV0Schema>;

export const EntityLabelAuthorityV0Schema = z.object({
  authorityHash: Sha256Schema,
  labels: BoundedArray(z.object({
    entityId: NonBlankStringSchema,
    label: NonBlankStringSchema,
    sourceSpanId: NonBlankStringSchema,
  }).strict()),
}).strict().superRefine((value, ctx) => uniqueBy(value.labels, (label) => label.entityId, ctx, "entityId"));
export type EntityLabelAuthorityV0 = z.infer<typeof EntityLabelAuthorityV0Schema>;

export const PinnedSafeHintV0Schema = z.object({
  revisionRef: RevisionRefSchema,
  payload: SafeHintV0Schema,
}).strict().superRefine((hint, ctx) => {
  if (hint.revisionRef.artifactId !== hint.payload.hintId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "SafeHint artifactId must match hintId", path: ["revisionRef", "artifactId"] });
  }
});
export type PinnedSafeHintV0 = z.infer<typeof PinnedSafeHintV0Schema>;

export const PinnedBeliefEvidenceV0Schema = z.object({
  revisionRef: RevisionRefSchema,
  payload: z.object({
    evidenceId: NonBlankStringSchema,
    focalizerId: NonBlankStringSchema,
    factId: NonBlankStringSchema,
    beatId: NonBlankStringSchema,
    atStoryEventId: NonBlankStringSchema,
    predicateSchemaId: SurfacePredicateSchemaIdV0Schema,
    predicateSchemaVersion: z.literal(0),
    believedValueHash: Sha256Schema,
    modelText: ProjectedTextSchema,
  }).strict(),
}).strict().superRefine((evidence, ctx) => {
  if (evidence.revisionRef.artifactId !== evidence.payload.evidenceId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Belief evidence artifactId must match evidenceId", path: ["revisionRef", "artifactId"] });
  }
});
export type PinnedBeliefEvidenceV0 = z.infer<typeof PinnedBeliefEvidenceV0Schema>;

export const SafeHintDerivationAuthorityV0Schema = z.object({
  authorityHash: Sha256Schema,
  registryVersion: NonBlankStringSchema,
  derivationIds: BoundedArray(NonBlankStringSchema),
}).strict().superRefine((authority, ctx) => uniqueBy(authority.derivationIds, (value) => value, ctx, "derivationIds"));
export type SafeHintDerivationAuthorityV0 = z.infer<typeof SafeHintDerivationAuthorityV0Schema>;

export const SurfaceProjectionAuthorityV0Schema = z.object({
  expectedRequestSetHash: Sha256Schema,
  registry: SurfaceProjectionRegistrySnapshotV0Schema,
  expectedRegistryHash: Sha256Schema,
  projectionPolicy: ProjectionPolicyAuthorityV0Schema,
  expectedProjectionPolicyHash: Sha256Schema,
  sourceSpans: SourceSpanAuthorityV0Schema,
  expectedSourceSpanAuthorityHash: Sha256Schema,
  entityLabels: EntityLabelAuthorityV0Schema,
  expectedEntityLabelAuthorityHash: Sha256Schema,
  eventOrder: EventOrderAuthorityV0Schema,
  expectedEventOrderRevision: RevisionRefSchema,
  validationSupportRegistry: ValidationSupportRegistryEnvelopeV0Schema,
  expectedValidationSupportRegistryHash: Sha256Schema,
  authorAccess: AuthorAccessV0Schema,
  expectedAuthorAccessHash: Sha256Schema,
  disclosurePolicies: BoundedArray(DisclosurePolicyV0Schema),
  expectedDisclosureAuthorityHash: Sha256Schema,
  readerDisclosureStates: BoundedArray(PinnedReaderDisclosureStateV0Schema),
  expectedReaderStateAuthorityHash: Sha256Schema,
  characterKnowledge: BoundedArray(CharacterKnowledgeV0Schema),
  expectedKnowledgeAuthorityHash: Sha256Schema,
  beliefEvidence: BoundedArray(PinnedBeliefEvidenceV0Schema),
  expectedBeliefEvidenceAuthorityHash: Sha256Schema,
  safeHints: BoundedArray(PinnedSafeHintV0Schema),
  expectedSafeHintAuthorityHash: Sha256Schema,
  safeHintDerivations: SafeHintDerivationAuthorityV0Schema,
  expectedSafeHintDerivationAuthorityHash: Sha256Schema,
  ruleBindings: BoundedArray(RuleEvaluationBindingSchema),
  expectedRuleBindingAuthorityHash: Sha256Schema,
  profileClosures: BoundedArray(ProfileClosureProofV0Schema),
  expectedProfileClosureAuthorityHash: Sha256Schema,
}).strict().superRefine((authority, ctx) => {
  uniqueBy(authority.disclosurePolicies, (item) => item.factId, ctx, "disclosurePolicies.factId");
  uniqueBy(authority.readerDisclosureStates, (item) => item.payload.factId, ctx, "readerDisclosureStates.factId");
  uniqueBy(authority.beliefEvidence, (item) => `${item.payload.focalizerId}\u0000${item.payload.factId}\u0000${item.payload.beatId}\u0000${item.payload.atStoryEventId}`, ctx, "beliefEvidence scope");
  uniqueBy(authority.beliefEvidence, (item) => item.payload.evidenceId, ctx, "beliefEvidence.evidenceId");
  uniqueBy(authority.safeHints, (item) => item.payload.hintId, ctx, "safeHints.hintId");
  uniqueBy(authority.ruleBindings, (item) => `${item.ruleRef.ruleId}\u0000${item.ruleRef.revision}\u0000${item.beatId}\u0000${item.atStoryEventId}`, ctx, "ruleBindings scope");
  uniqueBy(authority.profileClosures, (item) => `${JSON.stringify(item.payload.targetAtomRef)}\u0000${item.payload.profile}`, ctx, "profileClosures atom/profile");
});
export type SurfaceProjectionAuthorityV0 = z.infer<typeof SurfaceProjectionAuthorityV0Schema>;

export const SurfaceProjectionWorkLedgerV0Schema = z.object({
  ledgerVersion: z.literal("surface-work-ledger-v0"),
  canonical: z.object({
    measurePasses: z.number().int().nonnegative(),
    measureUnits: z.number().int().nonnegative(),
    writePasses: z.number().int().nonnegative(),
    writeUnits: z.number().int().nonnegative(),
    hashPasses: z.number().int().nonnegative(),
    hashUnits: z.number().int().nonnegative(),
  }).strict(),
  comparisons: z.object({
    predicate: z.number().int().nonnegative(),
    sort: z.number().int().nonnegative(),
  }).strict(),
  task8: z.object({
    auditCalls: z.number().int().nonnegative(),
    auditUnits: z.number().int().nonnegative(),
    aggregateCalls: z.number().int().nonnegative(),
    aggregateUnits: z.number().int().nonnegative(),
  }).strict(),
  receiptConvergencePasses: z.number().int().nonnegative(),
  authorityOperations: z.number().int().nonnegative(),
}).strict();
export type SurfaceProjectionWorkLedgerV0 = z.infer<typeof SurfaceProjectionWorkLedgerV0Schema>;

export const SurfaceProjectionReceiptV0Schema = z.object({
  accountingVersion: z.literal("surface-accounting-v1"),
  outputByteExclusions: z.tuple([
    z.literal("resultHash"),
    z.literal("payload.receipt.outputBytes"),
    z.literal("payload.receipt.workUnits"),
    z.literal("payload.receipt.workLedger"),
  ]),
  requestSetHash: Sha256Schema,
  authorityHash: Sha256Schema,
  registryHash: Sha256Schema,
  projectionPolicyHash: Sha256Schema,
  sourceSpanAuthorityHash: Sha256Schema,
  entityLabelAuthorityHash: Sha256Schema,
  eventOrderAuthorityHash: Sha256Schema,
  validationSupportRegistryHash: Sha256Schema,
  authorAccessHash: Sha256Schema,
  disclosureAuthorityHash: Sha256Schema,
  readerStateAuthorityHash: Sha256Schema,
  knowledgeAuthorityHash: Sha256Schema,
  beliefEvidenceAuthorityHash: Sha256Schema,
  safeHintAuthorityHash: Sha256Schema,
  safeHintDerivationAuthorityHash: Sha256Schema,
  ruleBindingAuthorityHash: Sha256Schema,
  profileClosureAuthorityHash: Sha256Schema,
  inputBytes: z.number().int().nonnegative(),
  outputBytes: z.number().int().nonnegative(),
  workUnits: z.number().int().nonnegative(),
  workLedger: SurfaceProjectionWorkLedgerV0Schema,
  outputHash: Sha256Schema,
}).strict().superRefine((receipt, ctx) => {
  const ledger = receipt.workLedger;
  const expected = ledger.canonical.measureUnits + ledger.canonical.writeUnits + ledger.canonical.hashUnits +
    ledger.comparisons.predicate + ledger.comparisons.sort + ledger.task8.auditUnits + ledger.task8.aggregateUnits +
    ledger.receiptConvergencePasses + ledger.authorityOperations;
  if (receipt.workUnits !== expected) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "workUnits must equal the complete work ledger", path: ["workUnits"] });
  }
});
export type SurfaceProjectionReceiptV0 = z.infer<typeof SurfaceProjectionReceiptV0Schema>;

export const UnboundDisclosureObligationV0Schema = z.object({
  obligationId: NonBlankStringSchema,
  atomRef: z.object({
    kind: z.literal("FACT"),
    factId: NonBlankStringSchema,
    revision: z.number().int().nonnegative(),
  }).strict(),
  factId: NonBlankStringSchema,
  effectiveAtStoryEventId: NonBlankStringSchema,
  eligibleScopes: BoundedArray(z.object({
    beatId: NonBlankStringSchema,
    atStoryEventId: NonBlankStringSchema,
    chapterNumber: z.number().int().positive().optional(),
  }).strict()).min(1),
  mode: z.literal("EXPLICIT"),
  nextState: z.literal("EXPLICIT"),
  baseReaderStateRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  disclosurePolicyAuthorityRevision: RevisionRefSchema,
  timingBasis: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("IMMEDIATE") }).strict(),
    z.object({ kind: z.literal("EVENT"), eventId: NonBlankStringSchema }).strict(),
    z.object({ kind: z.literal("CHAPTER"), chapterNumber: z.number().int().positive() }).strict(),
  ]),
  deltaSchemaId: NonBlankStringSchema,
  deltaSchemaVersion: z.literal(0),
}).strict().superRefine((obligation, ctx) => {
  if (obligation.atomRef.factId !== obligation.factId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "atomRef factId must match obligation factId", path: ["atomRef", "factId"] });
  }
  uniqueBy(obligation.eligibleScopes, (scope) => `${scope.beatId}\u0000${scope.atStoryEventId}\u0000${scope.chapterNumber ?? ""}`, ctx, "eligibleScopes");
});
export type UnboundDisclosureObligationV0 = z.infer<typeof UnboundDisclosureObligationV0Schema>;

export const EffectiveSurfaceProjectionV0Schema = z.object({
  projectionKey: NonBlankStringSchema,
  provenanceIds: BoundedArray(NonBlankStringSchema).min(1),
  projection: AgentConstraintProjectionSchema,
}).strict();
export type EffectiveSurfaceProjectionV0 = z.infer<typeof EffectiveSurfaceProjectionV0Schema>;

export const SurfaceProjectionResultV0Schema = z.object({
  resultHash: Sha256Schema,
  payload: z.object({
    projections: BoundedArray(EffectiveSurfaceProjectionV0Schema).min(1),
    disclosureObligations: BoundedArray(UnboundDisclosureObligationV0Schema),
    receipt: SurfaceProjectionReceiptV0Schema,
  }).strict(),
}).strict().superRefine((result, ctx) => {
  uniqueBy(result.payload.projections, (item) => item.projectionKey, ctx, "projectionKey");
  uniqueBy(result.payload.disclosureObligations, (item) => item.obligationId, ctx, "obligationId");
  uniqueBy(result.payload.disclosureObligations, (item) => `${item.factId}\u0000${item.atomRef.revision}`, ctx, "disclosure obligation fact revision");
});
export type SurfaceProjectionResultV0 = z.infer<typeof SurfaceProjectionResultV0Schema>;
