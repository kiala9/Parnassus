import { z } from "zod";

import { BoundDraftIdentitySchema } from "./milestone1-agent-bundle.js";
import {
  DisclosureCandidateFactSetEnvelopeV0Schema,
  DisclosureDeltaAttestationV0Schema,
  DisclosureDeltaSetEnvelopeV0Schema,
  DisclosureEvidenceSetEnvelopeV0Schema,
  ValidationAttestationSchema,
} from "./milestone1-validation.js";
import {
  ReaderDisclosureStateV0Schema,
} from "./milestone1-context-contract.js";
import {
  RevisionRefSchema,
  Sha256Schema,
  WriterContextErrorCodeSchema,
} from "./writer-context-contract.js";
import { CompilationKeySchema } from "./milestone1-execution-context.js";

const MAX_ITEMS = 10_000;
const NonBlankStringSchema = z.string().min(1).refine(
  (value) => value === value.trim() && new TextEncoder().encode(value).byteLength <= 16_384,
  { message: "Expected a bounded nonblank string without surrounding whitespace" },
);

export const ArtifactLifecycleStateV0Schema = z.enum(["PENDING", "COMMITTED"]);
export type ArtifactLifecycleStateV0 = z.infer<typeof ArtifactLifecycleStateV0Schema>;

export const ReaderDisclosureStateTransitionV0Schema = z.object({
  factId: NonBlankStringSchema,
  baseRevision: RevisionRefSchema,
  baseState: ReaderDisclosureStateV0Schema,
  nextRevision: RevisionRefSchema,
  nextState: ReaderDisclosureStateV0Schema,
}).strict();
export type ReaderDisclosureStateTransitionV0 = z.infer<
  typeof ReaderDisclosureStateTransitionV0Schema
>;

export const ArtifactChapterHeadV0Schema = z.object({
  schemaVersion: z.literal("artifact-chapter-head-v0"),
  chapterNumber: z.number().int().positive(),
  revision: z.number().int().positive(),
  artifactId: NonBlankStringSchema,
  artifactCommitHash: Sha256Schema,
  predecessorHeadHash: Sha256Schema.nullable(),
  headHash: Sha256Schema,
}).strict();
export type ArtifactChapterHeadV0 = z.infer<typeof ArtifactChapterHeadV0Schema>;

export const ArtifactChapterHeadPredecessorV0Schema = ArtifactChapterHeadV0Schema.pick({
  chapterNumber: true,
  revision: true,
  artifactId: true,
  artifactCommitHash: true,
  headHash: true,
}).strict();
export type ArtifactChapterHeadPredecessorV0 = z.infer<typeof ArtifactChapterHeadPredecessorV0Schema>;

export const ArtifactPublicationAuthorityV1Schema = z.object({
  schemaVersion: z.literal("artifact-publication-authority-v1"),
  executionContextId: Sha256Schema,
  compilationKey: CompilationKeySchema,
  compilationKeyHash: Sha256Schema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  sourceDependency: RevisionRefSchema.nullable(),
  invocationAuthorityHash: Sha256Schema,
  validationContextHash: Sha256Schema,
  validationPlanHash: Sha256Schema,
}).strict();
export type ArtifactPublicationAuthorityV1 = z.infer<typeof ArtifactPublicationAuthorityV1Schema>;

export const ArtifactPublicationAuthorityV2Schema = ArtifactPublicationAuthorityV1Schema.extend({
  schemaVersion: z.literal("artifact-publication-authority-v2"),
  writerAgentContextId: Sha256Schema,
  machineTokenAuthorityHash: Sha256Schema,
  bundleHash: Sha256Schema,
}).strict();
export type ArtifactPublicationAuthorityV2 = z.infer<typeof ArtifactPublicationAuthorityV2Schema>;

export const ArtifactDraftPublicationGrantV2Schema = z.object({
  schemaVersion: z.literal("artifact-draft-publication-grant-v2"),
  readyAuthorityHash: Sha256Schema,
  readyAuthority: ArtifactPublicationAuthorityV2Schema,
  executionContextId: Sha256Schema,
  writerInvocationHash: Sha256Schema,
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
}).strict();
export type ArtifactDraftPublicationGrantV2 = z.infer<typeof ArtifactDraftPublicationGrantV2Schema>;

export const ArtifactPublicationAuthorityV3Schema = ArtifactPublicationAuthorityV2Schema.extend({
  schemaVersion: z.literal("artifact-publication-authority-v3"),
  producerAgent: z.literal("REVISER"),
  parentDraftHash: Sha256Schema,
  producerBundleHash: Sha256Schema,
  producerAgentContextId: Sha256Schema,
  producerContextHash: Sha256Schema,
  formalChainAuthorityHash: Sha256Schema,
}).strict();
export type ArtifactPublicationAuthorityV3 = z.infer<typeof ArtifactPublicationAuthorityV3Schema>;

export const ArtifactDraftPublicationGrantV3Schema = z.object({
  schemaVersion: z.literal("artifact-draft-publication-grant-v3"),
  readyAuthorityHash: Sha256Schema,
  readyAuthority: ArtifactPublicationAuthorityV2Schema,
  finalAuthorityHash: Sha256Schema,
  finalAuthority: ArtifactPublicationAuthorityV3Schema,
  executionContextId: Sha256Schema,
  producerInvocationHash: Sha256Schema,
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
}).strict();
export type ArtifactDraftPublicationGrantV3 = z.infer<typeof ArtifactDraftPublicationGrantV3Schema>;

const ArtifactCommitPayloadFields = {
  artifactId: NonBlankStringSchema,
  chapterSpecArtifactId: NonBlankStringSchema,
  chapterNumber: z.number().int().positive(),
  sourceDependency: RevisionRefSchema.nullable(),
  expectedChapterHead: ArtifactChapterHeadPredecessorV0Schema.nullable(),
  expectedLifecycle: z.literal("PENDING"),
  nextLifecycle: z.literal("COMMITTED"),
  draftUtf8ByteLength: z.number().int().nonnegative(),
  draftUtf8Base64: z.string().min(1).max(12 * 1024 * 1024).regex(/^[A-Za-z0-9_-]+$/),
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
  writerBundleHash: Sha256Schema,
  writerAgentContextId: Sha256Schema,
  writerExecutionContextId: Sha256Schema,
  writerProducerContextHash: Sha256Schema,
  writerInvocationHash: Sha256Schema,
  validationContextHash: Sha256Schema,
  validationPlanHash: Sha256Schema,
  validationAuthorityHash: Sha256Schema,
  disclosureAuthorityHash: Sha256Schema,
  validationAttestation: ValidationAttestationSchema,
  disclosureCandidateSet: DisclosureCandidateFactSetEnvelopeV0Schema,
  disclosureEvidenceSet: DisclosureEvidenceSetEnvelopeV0Schema,
  disclosureDeltaSet: DisclosureDeltaSetEnvelopeV0Schema,
  disclosureDeltaAttestation: DisclosureDeltaAttestationV0Schema,
  candidateFactSetHash: Sha256Schema,
  evidenceSetHash: Sha256Schema,
  readerStateTransitions: z.array(ReaderDisclosureStateTransitionV0Schema).max(MAX_ITEMS),
  validationPolicyVersion: NonBlankStringSchema,
  extractionPolicyVersion: NonBlankStringSchema,
  extractorVersion: NonBlankStringSchema,
  disclosureReducerVersion: NonBlankStringSchema,
  commitPolicyVersion: NonBlankStringSchema,
};

const {
  writerBundleHash: _writerBundleHash,
  writerAgentContextId: _writerAgentContextId,
  writerExecutionContextId: _writerExecutionContextId,
  writerProducerContextHash: _writerProducerContextHash,
  writerInvocationHash: _writerInvocationHash,
  ...ArtifactCommitPayloadV3BaseFields
} = ArtifactCommitPayloadFields;
void _writerBundleHash;
void _writerAgentContextId;
void _writerExecutionContextId;
void _writerProducerContextHash;
void _writerInvocationHash;

function uniqueTransitions<T extends { readerStateTransitions: readonly { factId: string }[] }>(payload: T, ctx: z.RefinementCtx): void {
  const ids = payload.readerStateTransitions.map((transition) => transition.factId);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "readerStateTransitions factId values must be unique" });
  }
}

/** Exact pre-fix4 legacy shape. Recognized only for narrow incompatibility handling. */
export const ArtifactCommitPayloadV0Schema = z.object({
  schemaVersion: z.literal("artifact-commit-v0"),
  ...ArtifactCommitPayloadFields,
}).strict().superRefine(uniqueTransitions);
export type ArtifactCommitPayloadV0 = z.infer<typeof ArtifactCommitPayloadV0Schema>;

export const ArtifactCommitEnvelopeV0Schema = z.object({
  artifactCommitHash: Sha256Schema,
  payload: ArtifactCommitPayloadV0Schema,
}).strict();
export type ArtifactCommitEnvelopeV0 = z.infer<typeof ArtifactCommitEnvelopeV0Schema>;

/** Exact pre-draft-grant legacy authority payload. */
export const ArtifactCommitPayloadV1Schema = z.object({
  schemaVersion: z.literal("artifact-commit-v1"),
  ...ArtifactCommitPayloadFields,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationAuthorityHash: Sha256Schema,
}).strict().superRefine(uniqueTransitions);
export type ArtifactCommitPayloadV1 = z.infer<typeof ArtifactCommitPayloadV1Schema>;

export const ArtifactCommitEnvelopeV1Schema = z.object({
  artifactCommitHash: Sha256Schema,
  payload: ArtifactCommitPayloadV1Schema,
}).strict();
export type ArtifactCommitEnvelopeV1 = z.infer<typeof ArtifactCommitEnvelopeV1Schema>;

export const ArtifactCommitPayloadV2Schema = z.object({
  schemaVersion: z.literal("artifact-commit-v2"),
  ...ArtifactCommitPayloadFields,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationGrantHash: Sha256Schema,
}).strict().superRefine(uniqueTransitions);
export type ArtifactCommitPayloadV2 = z.infer<typeof ArtifactCommitPayloadV2Schema>;

export const ArtifactCommitEnvelopeV2Schema = z.object({
  artifactCommitHash: Sha256Schema,
  payload: ArtifactCommitPayloadV2Schema,
}).strict();
export type ArtifactCommitEnvelopeV2 = z.infer<typeof ArtifactCommitEnvelopeV2Schema>;

export const ArtifactCommitPayloadV3Schema = z.object({
  schemaVersion: z.literal("artifact-commit-v3"),
  ...ArtifactCommitPayloadV3BaseFields,
  producerAgent: z.literal("REVISER"),
  parentDraftHash: Sha256Schema,
  producerBundleHash: Sha256Schema,
  producerAgentContextId: Sha256Schema,
  producerExecutionContextId: Sha256Schema,
  producerContextHash: Sha256Schema,
  producerInvocationHash: Sha256Schema,
  formalChainAuthorityHash: Sha256Schema,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationGrantHash: Sha256Schema,
}).strict().superRefine(uniqueTransitions);
export type ArtifactCommitPayloadV3 = z.infer<typeof ArtifactCommitPayloadV3Schema>;

export const ArtifactCommitEnvelopeV3Schema = z.object({
  artifactCommitHash: Sha256Schema,
  payload: ArtifactCommitPayloadV3Schema,
}).strict();
export type ArtifactCommitEnvelopeV3 = z.infer<typeof ArtifactCommitEnvelopeV3Schema>;

export const ArtifactPendingRecordV0Schema = z.object({
  schemaVersion: z.literal("artifact-pending-v0"),
  artifactId: NonBlankStringSchema,
  chapterSpecArtifactId: NonBlankStringSchema,
  chapterNumber: z.number().int().positive(),
  sourceDependency: RevisionRefSchema.nullable(),
  lifecycle: z.literal("PENDING"),
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
  /** Exact self-hash-free commit-payload digest intended by this preparation. */
  intendedArtifactCommitHash: Sha256Schema,
  expectedChapterHead: ArtifactChapterHeadPredecessorV0Schema.nullable(),
}).strict();
export type ArtifactPendingRecordV0 = z.infer<typeof ArtifactPendingRecordV0Schema>;

export const ArtifactPendingRecordV1Schema = z.object({
  schemaVersion: z.literal("artifact-pending-v1"),
  artifactId: NonBlankStringSchema,
  chapterSpecArtifactId: NonBlankStringSchema,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationAuthorityHash: Sha256Schema,
  chapterNumber: z.number().int().positive(),
  sourceDependency: RevisionRefSchema.nullable(),
  lifecycle: z.literal("PENDING"),
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
  intendedArtifactCommitHash: Sha256Schema,
  expectedChapterHead: ArtifactChapterHeadPredecessorV0Schema.nullable(),
}).strict();
export type ArtifactPendingRecordV1 = z.infer<typeof ArtifactPendingRecordV1Schema>;

export const ArtifactPendingRecordV2Schema = z.object({
  schemaVersion: z.literal("artifact-pending-v2"),
  artifactId: NonBlankStringSchema,
  chapterSpecArtifactId: NonBlankStringSchema,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationGrantHash: Sha256Schema,
  chapterNumber: z.number().int().positive(),
  sourceDependency: RevisionRefSchema.nullable(),
  lifecycle: z.literal("PENDING"),
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
  intendedArtifactCommitHash: Sha256Schema,
  expectedChapterHead: ArtifactChapterHeadPredecessorV0Schema.nullable(),
}).strict();
export type ArtifactPendingRecordV2 = z.infer<typeof ArtifactPendingRecordV2Schema>;

export const ArtifactPendingRecordV3Schema = z.object({
  schemaVersion: z.literal("artifact-pending-v3"),
  artifactId: NonBlankStringSchema,
  chapterSpecArtifactId: NonBlankStringSchema,
  chapterSpecRevision: RevisionRefSchema,
  manuscriptSnapshotRevision: RevisionRefSchema,
  publicationGrantHash: Sha256Schema,
  chapterNumber: z.number().int().positive(),
  sourceDependency: RevisionRefSchema.nullable(),
  lifecycle: z.literal("PENDING"),
  draftContentHash: Sha256Schema,
  boundDraftIdentity: BoundDraftIdentitySchema,
  producerAgent: z.literal("REVISER"),
  parentDraftHash: Sha256Schema,
  producerContextHash: Sha256Schema,
  formalChainAuthorityHash: Sha256Schema,
  intendedArtifactCommitHash: Sha256Schema,
  expectedChapterHead: ArtifactChapterHeadPredecessorV0Schema.nullable(),
}).strict();
export type ArtifactPendingRecordV3 = z.infer<typeof ArtifactPendingRecordV3Schema>;

export const BlockedArtifactCommitResultV0Schema = z.object({
  status: z.literal("BLOCKED"),
  artifactId: NonBlankStringSchema,
  code: WriterContextErrorCodeSchema,
}).strict();
export type BlockedArtifactCommitResultV0 = z.infer<typeof BlockedArtifactCommitResultV0Schema>;

/** Structural receipt only; authority remains in the runtime-owned store. */
export const CommittedArtifactReceiptV0Schema = z.object({
  status: z.literal("COMMITTED"),
  artifactId: NonBlankStringSchema,
  artifactCommitHash: Sha256Schema,
  draftContentHash: Sha256Schema,
  executionContextId: Sha256Schema,
}).strict();
export type CommittedArtifactReceiptV0 = z.infer<typeof CommittedArtifactReceiptV0Schema>;

export const ArtifactCommitResultV0Schema = z.discriminatedUnion("status", [
  BlockedArtifactCommitResultV0Schema,
  CommittedArtifactReceiptV0Schema,
]);
export type ArtifactCommitResultV0 = z.infer<typeof ArtifactCommitResultV0Schema>;
