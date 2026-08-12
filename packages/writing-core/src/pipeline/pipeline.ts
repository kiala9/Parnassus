import { AsyncLocalStorage } from "node:async_hooks";

import type {
  AgentName,
  AuditIssue,
  AuditReport,
  AuditScope,
  CandidateToken,
  ContinuityAuditCacheEntry,
  ChapterTag,
  CodexEntry,
  ComposerSource,
  ContinuityAuditFailureClass,
  ContinuityAuditIssue,
  ContinuityModelTrace,
  ContinuityAuditReview,
  CpfSuppressionMask,
  RuleWritebackPatch,
  StoryConflictWarning,
  CrossVersionWarning,
  PipelinePhase,
  PipelineComposerContextEvent,
  PredicateKeywordProposal,
  PredicateKeywordProposalStatus,
  OutlineDocument,
  ResolvedRoute,
  RoutePlan,
  RuntimeState,
  RuntimeStateDelta,
  SliceProvenance,
  StatePatchProposal,
  SynopsisCandidateSetV3,
  TemporalFact,
  SourceKind,
  RepairLevel,
  ReconcilerCodexDiagnostic,
  CodexOp,
  CodexMutationIntent,
  CodexAutoJournalEntry,
  LengthContract,
  EmergencyContextReceipt,
  Phase1GuardrailSnapshot,
  PipelinePhase1GuardrailEvent,
  ChapterSpecArtifactV2,
  ChapterSpecCandidateV0,
  PlannerMemoArtifactV0,
  PlanningCatalogSnapshotV0,
  RevisionRef,
  Sha256,
  UnboundMentionV0,
  UnboundMentionReportV0,
  ValidationSupportRegistryEnvelopeV0,
  WriterContextErrorCode,
  CommittedArtifactReceiptV0,
  FormalAuditProviderDecisionV0,
  FormalAuditIssueSetEnvelopeV1,
  FormalChainRootV0,
  FormalChainStageRecordV0,
  PipelineWriterContextLaunchTelemetryEvent,
  WriterContextLaunchModeV0,
  WriterContextLaunchTelemetryV0,
} from "@muses/writing-contracts";
import {
  frozenResolvedRouteTokenV0,
  resolvedRouteFromFrozenTokenV0,
  WriterContextMaterializerV0,
  type VerifiedReadyWriterContextV0,
  type FormalAuditorInvocationHandleV0,
  type FormalReviserInvocationHandleV0,
  type FormalChainRecoveryV0,
  type PipelineWriterContextMaterializerDependenciesV0,
  type FrozenWriterContextMaterializationInputV0,
  type WriterContextRuntimeV0,
  type VerifiedFormalAuditorInvocationV0,
  type VerifiedFormalReviserInvocationV0,
} from "../context/materialize-writer-context-v0.js";
import { buildMinimalWriterContextInputV0 } from "../context/minimal-writer-context-input-v0.js";
import {
  createFileSystemArtifactCommitPersistenceV0,
  createPipelineOwnedChapterSpecPersistenceV0,
  acquireFileSystemEpochLockScopeV0,
  captureFileSystemRuntimeRootIdentityV0,
  FileSystemAgentBundleStoreBackendV0,
  FileSystemContentCasBackendV0,
  FileSystemExecutionManifestStoreBackendV0,
  type ChapterSpecHeadRecordV0,
  type FileSystemEpochLockGuardV0,
  type FileSystemRuntimeRootIdentityV0,
} from "../context/filesystem-content-cas-v0.js";
import type { StableRootIoV0, StableRootMutableFileV0 } from "../context/stable-root-io-v0.js";
import {
  bindArtifactCommitPublicationGuardV0,
  buildFormalJournalMonotonicHeadV1,
  compareAndSetFormalJournalHeadForRuntimeV1,
  loadReaderDisclosureStateV0,
  readFormalJournalHeadForRuntimeV1,
  requirePriorCommittedArtifactForRuntimeV0,
  verifyPipelineCommittedArtifactV0,
  verifyPipelineCommittedArtifactV3,
  type ArtifactCommitPublicationAuthorityV0,
  type ArtifactCommitPublicationAuthorityV3,
  type FormalJournalMonotonicHeadV1,
  type RuntimeOwnedArtifactCommitPersistenceV0,
} from "../context/artifact-commit-v0.js";
import { AgentBundleStoreBoundaryV0 } from "../context/execution-context-v0.js";
import {
  ContentCasStoreBoundaryV0,
  ExecutionManifestStoreBoundaryV0,
  validationContextStoreCodecV0,
  validationPlanStoreCodecV0,
} from "../context/content-cas-v0.js";

type PipelineArtifactCommitAuthorityV0 =
  | (ArtifactCommitPublicationAuthorityV0 & { readonly runtime: WriterContextRuntimeV0 })
  | ({ readonly runtime: WriterContextRuntimeV0; readonly reviser: FormalReviserInvocationHandleV0; readonly draft: string })
  | ({ readonly runtime: WriterContextRuntimeV0; readonly recovery: "FORMAL_CHAIN_RECOVERY_V0" });
const pipelineWriterCommitAuthorityV0 = new AsyncLocalStorage<PipelineArtifactCommitAuthorityV0>();
const pipelineActiveArtifactCommitPersistencesV0 = new WeakSet<object>();
const pipelineWriterContextConstructionAuthoritiesV0 = new WeakMap<object, PipelineFormalPersistenceV0>();

/** Verifier-only physical seam used by runtime commit entrypoints. There is no
 * public marker/issuer; Pipeline revokes the exact capability on dispose. */
export function verifyPipelineOwnedArtifactCommitPersistenceV0(candidate: object): void {
  if (!pipelineActiveArtifactCommitPersistencesV0.has(candidate)) {
    throw new Error("CONTRACT_EDGE_MISMATCH: artifact commit persistence is not one active Pipeline issuance");
  }
}

/** One-shot verifier-only Materializer construction seam. The token is minted
 * lexically by Pipeline, consumed exactly once, and never returned to callers. */
export function consumePipelineWriterContextConstructionAuthorityV0(token: object): unknown {
  const persistence = pipelineWriterContextConstructionAuthoritiesV0.get(token);
  if (persistence === undefined) {
    throw new Error("CONTRACT_EDGE_MISMATCH: WriterContextMaterializer construction is not one active Pipeline issuance");
  }
  pipelineWriterContextConstructionAuthoritiesV0.delete(token);
  return persistence;
}
import {
  candidateTokensMatch,
  computeRiskBrief,
  CONTINUITY_AUDIT_SCHEDULE_BOUNDS,
  continuityBlockingIssues,
  isContinuitySettled,
  isBlankBook,
  emptyRuntimeState,
  RuntimeStateSchema,
  SynopsisCandidateSetV3Schema,
  StatePatchProposalSchema,
  validateContinuityInterval,
  PHASE1_GUARDRAIL_SCHEMA_VERSION,
  PHASE1_ROUTE_AUTHORITY,
  EmergencyContextReceiptSchema,
  Phase1GuardrailSnapshotSchema,
  ChapterSpecArtifactV2Schema,
  ChapterSpecCandidateV0Schema,
  ChapterSpecMaterializationAuthorityV0Schema,
  PlannerMemoArtifactV0Schema,
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  PlanningCatalogSnapshotV0Schema,
  RevisionRefSchema,
  Sha256Schema,
  UnboundMentionV0Schema,
  UnboundMentionReportV0Schema,
  ValidationSupportRegistryEnvelopeV0Schema,
  ValidationContextEnvelopeV0Schema,
  ValidationPlanEnvelopeSchema,
  FormalAuditIssueSetEnvelopeV1Schema,
  ProseGeneratorBoundDraftInputSchema,
  ReviserTaskSetEnvelopeSchema,
  FormalAuditProviderDecisionV0Schema,
  WriterContextLaunchModeV0Schema,
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import type { Router } from "../routing/router.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import type {
  ChapterContentVersionBasis,
  ChapterContentVersionStore,
} from "../snapshot/chapter-content-version-store.js";
import { applyDelta, detectCrossVersionDrift } from "../diff/apply-delta.js";
import { AgentRegistry, type AgentContext, type AgentDelta } from "./agent-registry.js";
import { dispatchAgent, type AgentDispatchRequest } from "./agent-dispatcher.js";
import type { AgentRuntime, AgentRuntimeRequest, AgentRuntimeResult } from "../llm/agent-runtime.js";
import { PipelineStateMachine } from "./state-machine.js";
import {
  WriterContextLaunchTelemetryLedgerV0,
  assessWriterContextFormalCanaryEligibilityV0,
  buildWriterContextFormalCanaryPreflightTelemetryV0,
  buildWriterContextLaunchTelemetryV0,
  type WriterContextFormalCanaryAdmittedInstallV0,
} from "./writer-context-launch-v0.js";
import {
  buildShadowCompileTelemetryV0,
  buildShadowPlanTelemetryV0,
  createShadowIsolationProbeV0,
  runShadowHarnessV0,
  type ShadowHarnessResultV0,
  type ShadowIsolationProbeV0,
  type ShadowLegacyComposerInputV0,
} from "../context/shadow-harness-v0.js";
import { hydrateRuntimeState } from "./hydrate-runtime-state.js";
import { genId, nowIso } from "../util/id.js";
import type { StyleBaselineStore } from "../style/style-baseline-store.js";
import {
  assertCodexReadyForGeneration,
  type CodexStore,
} from "../codex/fs-codex-store.js";
import {
  CHARACTER_LEGACY_PREFIX,
  projectCodexToRuntimeState,
  runtimeIdForEntry,
} from "../codex/project.js";
import { hashReconcilerEvidenceSource } from "../codex/reconciler-mutation-emitter.js";
import type { CodexProposalStore } from "../codex/codex-proposal-store.js";
import type { BookTransactionCoordinator } from "../codex/book-transaction-coordinator.js";
import type {
  BookTransactionPrepareFileInput,
  BookTransactionPrepareInput,
} from "../codex/book-transaction-manifest-store.js";
import {
  planApproveCodexChanges,
  planApproveUnitOfWork,
} from "../codex/approve-unit-of-work.js";
import { buildApproveTransactionId } from "../codex/approve-transaction-id.js";
import { buildRewindTransactionId } from "../codex/rewind-transaction-id.js";
import { planRewindCodexChanges } from "../codex/rewind-codex-changes.js";
import { captureRewoundArchiveFileRecords } from "../codex/rewind-archive-file-plan.js";
import { planRewindTargetTruthFile } from "../codex/rewind-target-truth-file-plan.js";
import { planRewindUnitOfWork } from "../codex/rewind-unit-of-work.js";
import { reloadApproveTransactionState } from "./reload-approve-transaction.js";
import {
  planRuleWritebackUnitOfWork,
  ruleWritebackRejectDelta,
  ruleWritebackTransactionId,
} from "./rule-writeback-unit-of-work.js";
import { ruleWritebackEntryId } from "../codex/rule-writeback-entry.js";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
} from "node:fs";
import { platform } from "node:os";
import { dirname as dirnamePath, join as joinPath, resolve as resolvePath } from "node:path";
import { planReconciliationPolicy } from "../codex/reconciliation-policy-plan.js";
import { applyReconciliationAutoTransaction } from "../codex/reconciliation-policy-transaction.js";
import {
  assertCheckpointCodexOpsCurrent,
  requireOccCodexOpsForApproval,
} from "../codex/checkpoint-codex-op.js";
import { createCodexReadTools } from "../codex/codex-read-tools.js";
import { resolveCodexEntryIds } from "../codex/codex-select.js";
import { findByPipelineChapter } from "../outline/outline-manager.js";
import { parsePendingHooksTable } from "../architect/pending-hooks-parser.js";
import { generateDiffView } from "../diff/diff-generator.js";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  sha256Utf8,
  type JsonValue,
} from "../context/canonical-json.js";
import {
  ChapterSpecV0Error,
  verifyChapterSpecCandidateSemanticsV0,
} from "../context/chapter-spec-v0.js";
import { effectiveTasteRules, renderTasteSpec } from "../memory/taste.js";
import { buildPlannerContext } from "../memory/planner-context.js";
import { buildNarrativeReadModel, type NarrativeReadModel } from "../memory/read-model.js";
import {
  buildClosedContinuityCacheEntry,
  buildContinuityAuditorInput,
  buildValidContinuityCacheEntry,
  ContinuityAuditError,
} from "./continuity-gate.js";
import { defaultIssueSelection } from "./issue-picker.js";
import { classifyRepairLevel } from "./inconsistency-router.js";
import {
  determineVerificationLevel,
  resolveAuditScope,
  type VerificationLevel,
} from "./revise-verification.js";
import { Curator } from "../curator/curator.js";
import { applyCpfMasks, expireMasks } from "../narrative/cpf-mask-filter.js";
import { consistencyPreflight } from "../narrative/consistency-preflight.js";
import { generateWritebackPatch, registerPatch } from "../narrative/rule-writeback.js";
import {
  type ArchiveIndexEntry,
  type ArchiveStore,
  type ArchiveStoreListFilter,
  type RejectedArchive,
  type RewoundManifest,
  NoopArchiveStore,
} from "../archive/archive-store.js";
import {
  NoopRunArchiveStore,
  type RunArchiveStore,
} from "../run-archive/run-archive-store.js";
import { createPipelineOwnedFsRunArchiveStoreV0 } from "../run-archive/fs-run-archive-store.js";
import {
  DraftCasError,
  type DraftStore,
  type DraftRevisionWorkspace,
  type PinnedDraft,
} from "../draft/draft-store.js";
import {
  createDraftEditScratch,
  executeDraftToolCall,
  parseDraftToolCall,
  type DraftEditScratch,
} from "../draft/edit-tool.js";
import {
  feedDogDraftFromToolCall,
  type FeedDogMemoDraft,
} from "./feed-dog-queue.js";
import { DRAFT_EDIT_TOOLS } from "../draft/edit-tool-defs.js";
import { evaluateDraftRevisionGuard } from "../draft/revision-guard.js";
import type { AgentToolHost, AgentToolResult } from "./agent-registry.js";
import type { ToolCall } from "@earendil-works/pi-ai";
import type {
  DraftAttemptCauseCategory,
  PipelineDraftEvent,
  PipelineDraftEventSink,
} from "./draft-events.js";
import { createHash, randomUUID } from "node:crypto";
import {
  LengthValidationError,
  assertSupportedLengthContract,
  createDefaultLengthContract,
  type PipelineLengthValidationSnapshot,
  validateLength,
} from "./length-contract.js";
import { phase1RequiredRefSetHash } from "../context/emergency-prompt-receipt.js";
import type { ContentCasBackendV0 } from "../context/content-cas-v0.js";
import {
  buildFormalChainStageRecordV0,
  buildReviserTaskResolutionAttestationV0,
  formalAuditIssueStoreCodecV1,
  formalChainAuthorityStoreCodecV0,
  formalChainRootLookupHashV0,
  formalChainRootStoreCodecV0,
  formalChainStageSlotHashV0,
  formalChainStageStoreCodecV0,
  formalReviserTaskStoreCodecV0,
} from "../context/formal-draft-chain-v0.js";
import {
  verifyPhase1RequiredContext,
  type Phase1RequiredContext,
} from "../codex/required-codex-context.js";

const PIPELINE_FORMAL_NAMESPACES = Object.freeze({
  root: "formal-chain-roots",
  stage: "formal-chain-stages",
  authority: "formal-chain-authorities",
  issue: "formal-audit-issues",
  task: "formal-reviser-tasks",
} as const);
const pipelineFormalRootOwners = new Map<string, object>();
const PIPELINE_FORMAL_HASH = /^sha256:[a-f0-9]{64}$/;
const PIPELINE_FORMAL_MAX_BYTES = 8 * 1024 * 1024;
const PIPELINE_FORMAL_MAX_JOURNAL_BYTES = 256 * 1024 * 1024;
const PIPELINE_FORMAL_MAX_LEGACY_ENTRIES = 100_000;
const PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES = 4 * 1024;
const PIPELINE_FORMAL_CHECKPOINT_BYTES = PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES * 2;
const PIPELINE_FORMAL_ZERO_HASH = `sha256:${"0".repeat(64)}` as Sha256;
type PipelineFormalNamespaceV1 = keyof typeof PIPELINE_FORMAL_NAMESPACES;
type PipelineFormalPersistenceBoundaryV1 =
  | "BEFORE_ACCEPTED_FRAME"
  | "AFTER_FRAME_FSYNC"
  | "AFTER_CHECKPOINT_FSYNC"
  | "AFTER_LOCAL_HEAD_FSYNC"
  | "AFTER_TASK15_HEAD_CAS"
  | "BEFORE_TASK15_HEAD_READ"
  | "AFTER_FULL_JOURNAL_REPARSE";
interface PipelineFormalPersistenceBoundaryEventV1 {
  readonly boundary: PipelineFormalPersistenceBoundaryV1;
  readonly namespace: PipelineFormalNamespaceV1;
  readonly sequence: number;
  readonly acceptedTransition: boolean;
}

interface PipelineFormalJournalRecordV1 {
  readonly schemaVersion: "pipeline-formal-journal-record-v1";
  readonly namespace: PipelineFormalNamespaceV1;
  readonly key: Sha256;
  readonly valueHash: Sha256;
  readonly value: JsonValue;
  readonly readyExecutionContextId: Sha256;
  readonly readyManifestHash: Sha256;
}

interface PipelineFormalReadyBindingV1 {
  readonly readyExecutionContextId: Sha256;
  readonly readyManifestHash: Sha256;
}

interface PipelineFormalJournalFrameV1 {
  readonly schemaVersion: "pipeline-formal-journal-frame-v1";
  readonly sequence: number;
  readonly previousFrameHash: Sha256;
  readonly record: PipelineFormalJournalRecordV1;
  readonly frameHash: Sha256;
}

interface PipelineFormalJournalCheckpointV1 {
  readonly schemaVersion: "pipeline-formal-journal-checkpoint-v1";
  readonly sequence: number;
  readonly committedOffset: number;
  readonly frameHash: Sha256;
  readonly previousFrameHash: Sha256;
  readonly checksum: Sha256;
}

interface PipelineFormalCommittedStateV1 {
  readonly checkpoint: PipelineFormalJournalCheckpointV1;
  readonly cacheKey: string;
  readonly journalSize: number;
}

interface PipelineFormalVerifiedSnapshotCacheV1 {
  readonly cacheKey: string;
  readonly records: ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>;
}

interface PipelineFormalVerifiedReadScopeV1 {
  readonly journal: PipelineFormalAuthorityJournalV1;
  readonly snapshot: Readonly<{
    checkpoint: PipelineFormalJournalCheckpointV1;
    records: ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>;
  }>;
  invalidated: boolean;
}

const pipelineFormalVerifiedReadScopeV1 = new AsyncLocalStorage<PipelineFormalVerifiedReadScopeV1>();

function parseFormalTaggedDraftV0(
  raw: string,
  openingTag: "CHAPTER_CONTENT" | "REVISED_CONTENT",
  closingTag: "CHAPTER_END" | "REVISION_END",
  label: string,
): string {
  const pattern = new RegExp(
    `^\\s*===\\s*${openingTag}\\s*===\\s*\\r?\\n([\\s\\S]*?)\\r?\\n===\\s*${closingTag}\\s*===\\s*$`,
  );
  const match = pattern.exec(raw);
  const draft = match?.[1]?.trim();
  if (draft === undefined || draft.length === 0) {
    throw new Error(`INCOMPLETE_CONTEXT_CONTRACT: ${label} response is not one exact nonempty ${openingTag}/${closingTag} envelope`);
  }
  return draft;
}

function parseFormalWriterResponseV0(raw: string): Readonly<{
  chapterTitle: string;
  chapterText: string;
  rawResponse: string;
}> {
  const pattern = /^\s*===\s*CHAPTER_TITLE\s*===\s*\r?\n([\s\S]*?)\r?\n===\s*CHAPTER_CONTENT\s*===\s*\r?\n([\s\S]*?)\r?\n===\s*CHAPTER_END\s*===\s*$/;
  const match = pattern.exec(raw);
  const chapterTitle = match?.[1]?.trim();
  const chapterText = match?.[2]?.trim();
  if (chapterTitle === undefined || chapterTitle.length === 0 || chapterText === undefined || chapterText.length === 0) {
    throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Writer response is not one exact nonempty chapter envelope");
  }
  return Object.freeze({ chapterTitle, chapterText, rawResponse: raw });
}

function stitchFormalWriterContinuationV0(accumulated: string, chunk: string): string {
  const window = Math.min(500, accumulated.length, chunk.length);
  for (let length = window; length > 0; length -= 1) {
    if (accumulated.endsWith(chunk.slice(0, length))) return accumulated + chunk.slice(length);
  }
  return accumulated + chunk;
}

function formalWriterContinuationAllowedV0(response: {
  readonly stopReason?: string;
}): boolean {
  const reason = response.stopReason?.toLowerCase();
  return reason === "length" || reason === "missing_finish_reason" || reason === "stream_closed_without_done";
}

function parseFormalAuditorResponseV0(rawResponse: string): FormalAuditProviderDecisionV0 {
  let raw: unknown;
  try {
    raw = JSON.parse(rawResponse) as unknown;
  } catch {
    throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor response is not one strict JSON object");
  }
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as { readonly issues?: unknown }).issues)) {
    for (const issue of (raw as { readonly issues: readonly unknown[] }).issues) {
      if (issue === null || typeof issue !== "object" || Array.isArray(issue)) continue;
      const unknownIssueFields = Object.keys(issue).filter((key) => key !== "id" && key !== "kind" && key !== "evidence");
      if (unknownIssueFields.length > 0) {
        throw Object.assign(
          new Error("PROJECTION_PERIMETER_VIOLATION: formal Auditor issue contains raw or authority-bearing fields"),
          { code: "PROJECTION_PERIMETER_VIOLATION" as const },
        );
      }
    }
  }
  const parsed = FormalAuditProviderDecisionV0Schema.safeParse(raw);
  if (
    !parsed.success ||
    canonicalJsonStringify(parsed.data as unknown as JsonValue) !== canonicalJsonStringify(raw as JsonValue)
  ) {
    throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor response requires exact no-repair parsing");
  }
  return Object.freeze(parsed.data);
}

class PipelineFormalPersistenceError extends Error {
  readonly code: "CONTEXT_HASH_MISMATCH" | "CONTEXT_WORK_LIMIT" | "CONTRACT_EDGE_MISMATCH" | "INCOMPLETE_CONTEXT_CONTRACT";
  constructor(code: PipelineFormalPersistenceError["code"], message: string, options?: { cause?: unknown }) {
    super(`${code}: ${message}`, options);
    this.name = "PipelineFormalPersistenceError";
    this.code = code;
  }
}

function pipelineFormalFs<T>(message: string, operation: () => T): T {
  try {
    return operation();
  } catch (cause) {
    if (cause instanceof PipelineFormalPersistenceError) throw cause;
    const errno = (cause as NodeJS.ErrnoException | undefined)?.code;
    throw new PipelineFormalPersistenceError(
      errno === "ENOSPC" || errno === "EDQUOT" || errno === "EFBIG"
        ? "CONTEXT_WORK_LIMIT"
        : "CONTEXT_HASH_MISMATCH",
      `${message}${errno === undefined ? "" : ` (${errno})`}`,
      { cause },
    );
  }
}

function pipelineFormalSamePath(left: string, right: string): boolean {
  return platform() === "win32"
    ? left.toLocaleLowerCase("en-US") === right.toLocaleLowerCase("en-US")
    : left === right;
}

function pipelineFormalEnsureDirectRuntimeRootV1(rootDir: string): string {
  const rootKey = resolvePath(rootDir);
  return pipelineFormalFs("formal journal runtime root verification failed", () => {
    const missing: string[] = [];
    let cursor = rootKey;
    while (true) {
      try {
        const retained = lstatSync(cursor);
        if (!retained.isDirectory() || retained.isSymbolicLink()) {
          throw new PipelineFormalPersistenceError(
            "CONTEXT_HASH_MISMATCH",
            "formal journal runtime root ancestry must contain direct directories only",
          );
        }
        const actual = resolvePath(realpathSync.native(cursor));
        if (!pipelineFormalSamePath(actual, cursor)) {
          throw new PipelineFormalPersistenceError(
            "CONTEXT_HASH_MISMATCH",
            "formal journal runtime root ancestry cannot traverse links or junctions",
          );
        }
        break;
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") throw cause;
        missing.push(cursor);
        const parent = dirnamePath(cursor);
        if (parent === cursor) throw cause;
        cursor = parent;
      }
    }
    for (const path of missing.reverse()) {
      mkdirSync(path);
      const retained = lstatSync(path);
      if (!retained.isDirectory() || retained.isSymbolicLink()) {
        throw new PipelineFormalPersistenceError(
          "CONTEXT_HASH_MISMATCH",
          "formal journal runtime root creation did not produce one direct directory",
        );
      }
    }
    const retained = lstatSync(rootKey);
    const actual = resolvePath(realpathSync.native(rootKey));
    if (!retained.isDirectory() || retained.isSymbolicLink() || !pipelineFormalSamePath(actual, rootKey)) {
      throw new PipelineFormalPersistenceError(
        "CONTEXT_HASH_MISMATCH",
        "formal journal runtime root must be one direct directory",
      );
    }
    return rootKey;
  });
}

function pipelineFormalExactKeys(candidate: object, expected: readonly string[], label: string): void {
  const actual = Object.keys(candidate).sort();
  const sorted = [...expected].sort();
  if (actual.length !== sorted.length || actual.some((key, index) => key !== sorted[index])) {
    throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", `${label} has unknown or missing fields`);
  }
}

function pipelineFormalCheckpointBase(
  checkpoint: Omit<PipelineFormalJournalCheckpointV1, "checksum">,
): PipelineFormalJournalCheckpointV1 {
  return Object.freeze({
    ...checkpoint,
    checksum: sha256CanonicalJson(checkpoint as unknown as JsonValue),
  });
}

function pipelineFormalSameCheckpoint(
  left: PipelineFormalJournalCheckpointV1,
  right: PipelineFormalJournalCheckpointV1,
): boolean {
  return canonicalJsonStringify(left as unknown as JsonValue) === canonicalJsonStringify(right as unknown as JsonValue);
}

function pipelineFormalReadyBindingFromValue(value: unknown): PipelineFormalReadyBindingV1 | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as {
    readonly schemaVersion?: unknown;
    readonly ready?: { readonly readyManifest?: unknown };
  };
  if (candidate.schemaVersion !== "formal-auditor-intent-authority-v0") return undefined;
  const manifest = candidate.ready?.readyManifest;
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal Auditor intent lacks exact READY authority");
  }
  const ready = manifest as { readonly state?: unknown; readonly executionContextId?: unknown };
  if (ready.state !== "READY" || typeof ready.executionContextId !== "string" || !PIPELINE_FORMAL_HASH.test(ready.executionContextId)) {
    throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal Auditor intent READY authority is invalid");
  }
  return Object.freeze({
    readyExecutionContextId: ready.executionContextId as Sha256,
    readyManifestHash: sha256CanonicalJson(manifest as JsonValue),
  });
}

function pipelineFormalRecordRequiresAnchorV1(
  namespace: PipelineFormalNamespaceV1,
  value: unknown,
): boolean {
  if (namespace === "root" || namespace === "stage" || namespace === "issue") return true;
  return namespace === "authority" && value !== null && typeof value === "object" && !Array.isArray(value) &&
    (value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v1";
}

function pipelineFormalLegacyPromotionRankV0(record: Readonly<{
  namespace: PipelineFormalNamespaceV1;
  value: JsonValue;
}>): number {
  if (record.namespace === "root") return 10;
  if (record.namespace === "issue") return 30;
  if (record.namespace === "task") return 60;
  if (record.namespace === "stage") {
    const stage = record.value !== null && typeof record.value === "object" && !Array.isArray(record.value)
      ? (record.value as { readonly stage?: unknown }).stage
      : undefined;
    return ({ AUDITOR_INTENT: 20, AUDITOR_RESULT: 50, REVISER_INTENT: 80, REVISER_RESULT: 100, COMMITTED: 120 } as const)[stage as "AUDITOR_INTENT"] ?? 1_000;
  }
  const schemaVersion = record.value !== null && typeof record.value === "object" && !Array.isArray(record.value)
    ? (record.value as { readonly schemaVersion?: unknown }).schemaVersion
    : undefined;
  return ({
    "formal-auditor-intent-authority-v0": 0,
    "formal-auditor-result-authority-v0": 40,
    "formal-reviser-intent-authority-v0": 70,
    "formal-reviser-result-authority-v0": 90,
    "formal-reviser-result-authority-v1": 90,
    "formal-chain-committed-authority-v0": 110,
  } as const)[schemaVersion as "formal-auditor-intent-authority-v0"] ?? 15;
}

type PipelineFormalLegacySnapshotV0 = ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>;
type PipelineFormalLegacyRecoveryInputV0 = Readonly<{
  runId: string;
  chapterSpecId: string;
  chapterSpecRevision: RevisionRef;
}>;
type PipelineFormalLegacyRecoveryModeV0 =
  | "NONE"
  | "MIGRATABLE"
  | "PENDING_V0_ARTIFACT_PROBE"
  | "COMMITTED_V0_READ_ONLY"
  | "COMMITTED_V0_ARTIFACT_READ_ONLY";

function upgradePendingPipelineFormalLegacyReviserResultV0(input: {
  readonly snapshot: PipelineFormalLegacySnapshotV0;
  readonly resultStage: ReturnType<ReturnType<typeof formalChainStageStoreCodecV0>["verify"]>;
}): ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> {
    const overrides = new Map<PipelineFormalNamespaceV1, Map<Sha256, JsonValue>>(
      (Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]).map((namespace) => [namespace, new Map()]),
    );
    const authorities = input.snapshot.get("authority")!;
    const stages = input.snapshot.get("stage")!;
    const resultStage = input.resultStage;
    const candidate = authorities.get(resultStage.authorityHash);
    if (
      candidate === undefined || candidate === null || typeof candidate !== "object" || Array.isArray(candidate) ||
      (candidate as { readonly schemaVersion?: unknown }).schemaVersion !== "formal-reviser-result-authority-v0"
    ) return overrides;
    const result = candidate as Readonly<Record<string, unknown>>;
    const exactResultKeys = [
      "draft", "draftContentHash", "parentDraftHash", "producerAgent", "producerContextHash",
      "reviserIntentAuthorityHash", "root", "schemaVersion",
    ];
    if (
      Object.keys(result).sort().join("|") !== exactResultKeys.sort().join("|") ||
      result.producerAgent !== "REVISER" || typeof result.draft !== "string" ||
      Sha256Schema.safeParse(result.draftContentHash).success === false ||
      sha256Utf8(result.draft) !== result.draftContentHash ||
      canonicalJsonStringify(result.root as JsonValue) !== canonicalJsonStringify(resultStage.root as unknown as JsonValue)
    ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser result v0 has an invalid exact shape");
    const reviserIntentHash = Sha256Schema.parse(result.reviserIntentAuthorityHash);
    const reviserIntentStageValue = stages.get(formalChainStageSlotHashV0(resultStage.root, "REVISER_INTENT"));
    const reviserIntentStage = reviserIntentStageValue === undefined
      ? undefined
      : formalChainStageStoreCodecV0().verify(reviserIntentStageValue);
    if (reviserIntentStage === undefined || reviserIntentStage.authorityHash !== reviserIntentHash) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser result v0 lacks one exact Reviser intent");
    }
    const reviserIntentValue = authorities.get(reviserIntentHash);
    if (reviserIntentValue === undefined || reviserIntentValue === null || typeof reviserIntentValue !== "object" || Array.isArray(reviserIntentValue)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser intent authority is absent");
    }
    const reviserIntent = reviserIntentValue as Readonly<Record<string, unknown>>;
    if (reviserIntent.schemaVersion !== "formal-reviser-intent-authority-v0") {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser intent version is unsupported");
    }
    const auditorResultHash = Sha256Schema.parse(reviserIntent.auditorResultAuthorityHash);
    const auditorResultValue = authorities.get(auditorResultHash);
    if (auditorResultValue === undefined || auditorResultValue === null || typeof auditorResultValue !== "object" || Array.isArray(auditorResultValue)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Auditor result authority is absent");
    }
    const auditorResult = auditorResultValue as Readonly<Record<string, unknown>>;
    if (auditorResult.schemaVersion !== "formal-auditor-result-authority-v0") {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Auditor result version is unsupported");
    }
    const auditorIntentHash = Sha256Schema.parse(auditorResult.auditorIntentAuthorityHash);
    const auditorIntentValue = authorities.get(auditorIntentHash);
    if (auditorIntentValue === undefined || auditorIntentValue === null || typeof auditorIntentValue !== "object" || Array.isArray(auditorIntentValue)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Auditor intent authority is absent");
    }
    const auditorIntent = auditorIntentValue as Readonly<Record<string, unknown>>;
    if (auditorIntent.schemaVersion !== "formal-auditor-intent-authority-v0") {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Auditor intent version is unsupported");
    }
    try {
      const resolutionAttestation = buildReviserTaskResolutionAttestationV0({
        issueSet: FormalAuditIssueSetEnvelopeV1Schema.parse(auditorResult.issueSet),
        taskSet: ReviserTaskSetEnvelopeSchema.parse(reviserIntent.taskSet),
        sourceDraft: ProseGeneratorBoundDraftInputSchema.parse(auditorIntent.reviserTargetDraft),
        revisedDraft: result.draft,
        reviserInvocationHash: Sha256Schema.parse(
          (reviserIntent.reviserInvocation as { readonly invocationHash?: unknown } | undefined)?.invocationHash,
        ),
      });
      const upgraded = JSON.parse(canonicalJsonStringify({
        ...result,
        schemaVersion: "formal-reviser-result-authority-v1",
        resolutionAttestation,
      } as unknown as JsonValue)) as JsonValue;
      const upgradedHash = sha256CanonicalJson(upgraded);
      const upgradedStage = buildFormalChainStageRecordV0({
        root: resultStage.root,
        stage: "REVISER_RESULT",
        authority: upgraded,
      });
      if (upgradedStage.slotHash !== resultStage.slotHash) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy Reviser result migration changed its durable stage slot");
      }
      overrides.get("authority")!.set(upgradedHash, upgraded);
      overrides.get("stage")!.set(resultStage.slotHash, upgradedStage as unknown as JsonValue);
    } catch (cause) {
      if (cause instanceof PipelineFormalPersistenceError) throw cause;
      throw new PipelineFormalPersistenceError(
        "INCOMPLETE_CONTEXT_CONTRACT",
        "legacy formal Reviser result v0 cannot prove the code-owned resolution rule; restart the revision from the retained Reviser intent",
        { cause },
      );
    }
    return overrides;
}

function loadPipelineFormalLegacySnapshotV0(scope: StableRootIoV0): PipelineFormalLegacySnapshotV0 {
  const empty = () => new Map<Sha256, JsonValue>();
  const records = new Map<PipelineFormalNamespaceV1, Map<Sha256, JsonValue>>(
    (Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]).map((namespace) => [namespace, empty()]),
  );
  scope.assertCurrent();
  const rootEntries = new Map(scope.listDirectory("", PIPELINE_FORMAL_MAX_LEGACY_ENTRIES)
    .map((entry) => [entry.name, entry] as const));
  const directories = (Object.entries(PIPELINE_FORMAL_NAMESPACES) as readonly (readonly [PipelineFormalNamespaceV1, string])[])
    .map(([namespace, directory]) => ({ namespace, directory, entry: rootEntries.get(directory) }));
  if (directories.every((entry) => entry.entry === undefined)) return records;
  if (!directories.every((entry) => entry.entry?.kind === "DIRECTORY")) {
    throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal namespace set is incomplete");
  }
  let entryCount = 0;
  let totalBytes = 0;
  const codecs = {
    root: formalChainRootStoreCodecV0(),
    stage: formalChainStageStoreCodecV0(),
    authority: formalChainAuthorityStoreCodecV0(),
    issue: formalAuditIssueStoreCodecV1(),
    task: formalReviserTaskStoreCodecV0(),
  } as const;
  for (const entry of directories) {
    const children = scope.listDirectory(entry.directory, PIPELINE_FORMAL_MAX_LEGACY_ENTRIES);
    for (const child of children) {
        entryCount += 1;
        if (entryCount > PIPELINE_FORMAL_MAX_LEGACY_ENTRIES) {
          throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "legacy formal namespace set exceeds 100000 entries");
        }
        const match = /^([a-f0-9]{64})\.json$/.exec(child.name);
        if (match === null || child.kind !== "FILE") {
          throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal namespace contains an ambiguous entry");
        }
        const key = `sha256:${match[1]}` as Sha256;
        const retained = scope.readFileWithMetadata(`${entry.directory}/${child.name}`, PIPELINE_FORMAL_MAX_BYTES);
        if (retained === undefined) {
          throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal record disappeared during retained-root snapshot");
        }
        if (retained.size > PIPELINE_FORMAL_MAX_BYTES) {
          throw new PipelineFormalPersistenceError(
            "CONTEXT_WORK_LIMIT",
            "legacy formal record is not one bounded direct file",
          );
        }
        totalBytes += retained.size;
        if (totalBytes > PIPELINE_FORMAL_MAX_JOURNAL_BYTES) {
          throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "legacy formal record set exceeds 256 MiB");
        }
        let raw: unknown;
        try { raw = JSON.parse(retained.bytes.toString("utf8")) as unknown; }
        catch (cause) { throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal record JSON is invalid", { cause }); }
        if (canonicalJsonStringify(raw as JsonValue) !== retained.bytes.toString("utf8")) {
          throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal record is not canonical JSON");
        }
        const verified = codecs[entry.namespace].verify(raw) as JsonValue;
        if (codecs[entry.namespace].key(verified as never) !== key) {
          throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal record filename/key binding is stale");
        }
        records.get(entry.namespace)!.set(key, JSON.parse(canonicalJsonStringify(verified)) as JsonValue);
    }
  }
  scope.assertCurrent();
  return records;
}

class PipelineFormalLegacyOverlayV0 {
  readonly #snapshot: PipelineFormalLegacySnapshotV0;
  readonly #accessed = new Map<PipelineFormalNamespaceV1, Set<Sha256>>();
  #overrides = new Map<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>();
  #mode: PipelineFormalLegacyRecoveryModeV0 = "NONE";
  #pendingV0ResultStage: FormalChainStageRecordV0 | undefined;
  constructor(snapshot: PipelineFormalLegacySnapshotV0) {
    this.#snapshot = snapshot;
    for (const namespace of Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]) {
      this.#accessed.set(namespace, new Set());
    }
  }
  beginRecovery(
    input: PipelineFormalLegacyRecoveryInputV0,
    journalContains: ((namespace: PipelineFormalNamespaceV1, key: Sha256) => boolean) | undefined,
  ): PipelineFormalLegacyRecoveryModeV0 {
    for (const values of this.#accessed.values()) values.clear();
    this.#overrides = new Map(
      (Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]).map((namespace) => [namespace, new Map()]),
    );
    this.#mode = "NONE";
    this.#pendingV0ResultStage = undefined;
    const lookup = formalChainRootLookupHashV0({ runId: input.runId, chapterSpecArtifactId: input.chapterSpecId });
    const pointerValue = this.#snapshot.get("root")!.get(lookup);
    if (pointerValue === undefined) return this.#mode;
    const pointer = formalChainRootStoreCodecV0().verify(pointerValue);
    if (
      canonicalJsonStringify(pointer.chapterSpecRevision as unknown as JsonValue) !==
        canonicalJsonStringify(input.chapterSpecRevision as unknown as JsonValue)
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal root is outside the requested ChapterSpec revision");
    }
    const stage = (name: "AUDITOR_INTENT" | "AUDITOR_RESULT" | "REVISER_INTENT" | "REVISER_RESULT" | "COMMITTED") => {
      const value = this.#snapshot.get("stage")!.get(formalChainStageSlotHashV0(pointer.root, name));
      return value === undefined ? undefined : formalChainStageStoreCodecV0().verify(value);
    };
    const resultStage = stage("REVISER_RESULT");
    if (resultStage === undefined) {
      this.#mode = "MIGRATABLE";
      return this.#mode;
    }
    const result = this.#snapshot.get("authority")!.get(resultStage.authorityHash);
    const isV0 = result !== undefined && result !== null && typeof result === "object" && !Array.isArray(result) &&
      (result as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v0";
    if (!isV0) {
      this.#mode = "MIGRATABLE";
      return this.#mode;
    }
    const committedStage = stage("COMMITTED");
    if (committedStage === undefined) {
      this.#pendingV0ResultStage = resultStage;
      this.#mode = "PENDING_V0_ARTIFACT_PROBE";
      return this.#mode;
    }
    const requiredStages = [stage("AUDITOR_INTENT"), stage("AUDITOR_RESULT"), stage("REVISER_INTENT"), resultStage, committedStage];
    if (requiredStages.some((candidate) => candidate === undefined)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 graph lacks one exact required stage");
    }
    for (const required of requiredStages) {
      const authority = this.#snapshot.get("authority")!.get(required!.authorityHash);
      if (authority === undefined) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 graph lacks one exact required authority");
      }
      formalChainAuthorityStoreCodecV0().verify(authority);
    }
    const auditorIntent = this.#snapshot.get("authority")!.get(requiredStages[0]!.authorityHash) as Readonly<Record<string, unknown>>;
    const auditorResult = this.#snapshot.get("authority")!.get(requiredStages[1]!.authorityHash) as Readonly<Record<string, unknown>>;
    const reviserIntent = this.#snapshot.get("authority")!.get(requiredStages[2]!.authorityHash) as Readonly<Record<string, unknown>>;
    const committed = this.#snapshot.get("authority")!.get(committedStage.authorityHash) as Readonly<Record<string, unknown>>;
    if (
      pointer.auditorIntentAuthorityHash !== requiredStages[0]!.authorityHash ||
      auditorResult.auditorIntentAuthorityHash !== requiredStages[0]!.authorityHash ||
      reviserIntent.auditorResultAuthorityHash !== requiredStages[1]!.authorityHash ||
      (result as Readonly<Record<string, unknown>>).reviserIntentAuthorityHash !== requiredStages[2]!.authorityHash ||
      committed.resultAuthorityHash !== resultStage.authorityHash ||
      [auditorIntent, auditorResult, reviserIntent, result as Readonly<Record<string, unknown>>, committed].some((authority) =>
        canonicalJsonStringify(authority.root as JsonValue) !== canonicalJsonStringify(pointer.root as unknown as JsonValue))
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 graph is cross-spliced");
    }
    const issueSet = auditorResult.issueSet as JsonValue;
    const taskSet = reviserIntent.taskSet as JsonValue;
    const issueKey = formalAuditIssueStoreCodecV1().key(formalAuditIssueStoreCodecV1().verify(issueSet));
    const taskKey = formalReviserTaskStoreCodecV0().key(formalReviserTaskStoreCodecV0().verify(taskSet));
    const retainedIssue = this.#snapshot.get("issue")!.get(issueKey);
    const retainedTask = this.#snapshot.get("task")!.get(taskKey);
    if (
      retainedIssue === undefined || retainedTask === undefined ||
      canonicalJsonStringify(retainedIssue) !== canonicalJsonStringify(issueSet) ||
      canonicalJsonStringify(retainedTask) !== canonicalJsonStringify(taskSet)
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 graph lacks its exact issue/task authority");
    }
    const targetKeys: readonly Readonly<{ namespace: PipelineFormalNamespaceV1; key: Sha256 }>[] = [
      { namespace: "root", key: lookup },
      ...requiredStages.map((required) => ({ namespace: "stage" as const, key: required!.slotHash })),
      ...requiredStages.map((required) => ({ namespace: "authority" as const, key: required!.authorityHash })),
      { namespace: "issue", key: issueKey },
      { namespace: "task", key: taskKey },
    ];
    if (journalContains !== undefined && targetKeys.some(({ namespace, key }) => journalContains(namespace, key))) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 graph is mixed with same-target journal authority");
    }
    this.#mode = "COMMITTED_V0_READ_ONLY";
    return this.#mode;
  }
  read(namespace: PipelineFormalNamespaceV1, key: Sha256): JsonValue | undefined {
    const value = this.#overrides.get(namespace)?.get(key) ?? this.#snapshot.get(namespace)!.get(key);
    if (value !== undefined) this.#accessed.get(namespace)!.add(key);
    return value;
  }
  keys(namespace: PipelineFormalNamespaceV1): readonly Sha256[] {
    return [...new Set([...this.#snapshot.get(namespace)!.keys(), ...(this.#overrides.get(namespace)?.keys() ?? [])])];
  }
  accessedRecords(): readonly Readonly<{ namespace: PipelineFormalNamespaceV1; key: Sha256; value: JsonValue }>[] {
    const out: Array<Readonly<{ namespace: PipelineFormalNamespaceV1; key: Sha256; value: JsonValue }>> = [];
    for (const namespace of Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]) {
      for (const key of this.#accessed.get(namespace)!) {
        const value = this.#overrides.get(namespace)?.get(key) ?? this.#snapshot.get(namespace)!.get(key);
        if (value === undefined) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal recovery access disappeared");
        if (
          namespace === "authority" && value !== null && typeof value === "object" && !Array.isArray(value) &&
          (value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v0"
        ) continue;
        out.push(Object.freeze({ namespace, key, value }));
      }
    }
    return out;
  }
  mode(): PipelineFormalLegacyRecoveryModeV0 {
    return this.#mode;
  }
  assertPendingV0Origin(input: Readonly<{
    root: FormalChainRootV0;
    resultStage: FormalChainStageRecordV0;
  }>): void {
    if (
      this.#mode !== "PENDING_V0_ARTIFACT_PROBE" &&
      this.#mode !== "COMMITTED_V0_ARTIFACT_READ_ONLY"
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical pending Reviser v0 result is outside its selected legacy recovery");
    }
    const retained = this.#pendingV0ResultStage;
    const authority = this.#snapshot.get("authority")!.get(input.resultStage.authorityHash);
    if (
      retained === undefined ||
      canonicalJsonStringify(retained as unknown as JsonValue) !== canonicalJsonStringify(input.resultStage as unknown as JsonValue) ||
      canonicalJsonStringify(retained.root as unknown as JsonValue) !== canonicalJsonStringify(input.root as unknown as JsonValue) ||
      authority === undefined || authority === null || typeof authority !== "object" || Array.isArray(authority) ||
      (authority as { readonly schemaVersion?: unknown }).schemaVersion !== "formal-reviser-result-authority-v0"
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical pending Reviser v0 result is not one exact legacy snapshot edge");
    }
  }
  resolvePendingV0ArtifactState(state: "ABSENT" | "COMMITTED"): void {
    if (this.#mode !== "PENDING_V0_ARTIFACT_PROBE" || this.#pendingV0ResultStage === undefined) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical pending Reviser v0 artifact probe is outside its selected request");
    }
    if (state === "COMMITTED") {
      this.#mode = "COMMITTED_V0_ARTIFACT_READ_ONLY";
      return;
    }
    this.#overrides = new Map(upgradePendingPipelineFormalLegacyReviserResultV0({
      snapshot: this.#snapshot,
      resultStage: this.#pendingV0ResultStage,
    }));
    this.#mode = "MIGRATABLE";
  }
  assertCommittedV0Origin(input: Readonly<{
    root: FormalChainRootV0;
    resultStage: FormalChainStageRecordV0;
    committedStage: FormalChainStageRecordV0;
  }>): void {
    if (this.#mode !== "COMMITTED_V0_READ_ONLY") {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical Reviser v0 result is outside the selected read-only legacy recovery");
    }
    const resultSlot = formalChainStageSlotHashV0(input.root, "REVISER_RESULT");
    const committedSlot = formalChainStageSlotHashV0(input.root, "COMMITTED");
    const retainedResultStage = this.#snapshot.get("stage")!.get(resultSlot);
    const retainedCommittedStage = this.#snapshot.get("stage")!.get(committedSlot);
    if (
      retainedResultStage === undefined || retainedCommittedStage === undefined ||
      canonicalJsonStringify(retainedResultStage) !== canonicalJsonStringify(input.resultStage as unknown as JsonValue) ||
      canonicalJsonStringify(retainedCommittedStage) !== canonicalJsonStringify(input.committedStage as unknown as JsonValue)
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical Reviser v0 stage origin is not the selected legacy overlay");
    }
    const result = this.#snapshot.get("authority")!.get(input.resultStage.authorityHash);
    const committed = this.#snapshot.get("authority")!.get(input.committedStage.authorityHash);
    if (
      result === undefined || committed === undefined || result === null || typeof result !== "object" || Array.isArray(result) ||
      committed === null || typeof committed !== "object" || Array.isArray(committed) ||
      (result as { readonly schemaVersion?: unknown }).schemaVersion !== "formal-reviser-result-authority-v0" ||
      (committed as { readonly resultAuthorityHash?: unknown }).resultAuthorityHash !== input.resultStage.authorityHash
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "historical Reviser v0 authority origin is cross-spliced");
    }
  }
}

class PipelineFormalAuthorityJournalV1 {
  readonly #rootKey: string;
  readonly #rootScope: StableRootIoV0;
  readonly #owner: object;
  readonly #fileOwner: FileSystemEpochLockGuardV0;
  readonly #journalFile: StableRootMutableFileV0;
  readonly #checkpointFile: StableRootMutableFileV0;
  readonly #headFile: StableRootMutableFileV0;
  readonly #boundary: ((event: PipelineFormalPersistenceBoundaryEventV1) => void) | undefined;
  #task15Anchor: {
    readonly read: () => { readonly state: "ABSENT" } | { readonly state: "PRESENT"; readonly head: FormalJournalMonotonicHeadV1 };
    readonly compareAndSet: (head: FormalJournalMonotonicHeadV1) => "APPLIED" | "IDEMPOTENT" | "CONFLICT";
  } | undefined;
  #latestReadyBinding: PipelineFormalReadyBindingV1 | undefined;
  #verifiedCheckpoints = new Map<number, PipelineFormalJournalCheckpointV1>();
  #verifiedReadyBindings = new Map<number, PipelineFormalReadyBindingV1>();
  #acceptedNamespaces = new Map<number, PipelineFormalNamespaceV1>();
  #acceptedCheckpoints: readonly PipelineFormalJournalCheckpointV1[] = [];
  #latestAcceptedCheckpoint: PipelineFormalJournalCheckpointV1 | undefined;
  #highestVerifiedSequence = 0;
  #highestVerifiedHash = PIPELINE_FORMAL_ZERO_HASH;
  #verifiedSnapshotCache: PipelineFormalVerifiedSnapshotCacheV1 | undefined;
  #closed = false;

  constructor(
    rootKey: string,
    owner: object,
    fileOwner: FileSystemEpochLockGuardV0,
    boundary: ((event: PipelineFormalPersistenceBoundaryEventV1) => void) | undefined,
    rootScope: StableRootIoV0,
  ) {
    this.#rootKey = rootKey;
    this.#owner = owner;
    this.#fileOwner = fileOwner;
    this.#boundary = boundary;
    this.#rootScope = rootScope;
    this.#rootScope.assertCurrent();
    this.#assertOwned();
    const opened: StableRootMutableFileV0[] = [];
    let journalFile: StableRootMutableFileV0 | undefined;
    let checkpointFile: StableRootMutableFileV0 | undefined;
    let headFile: StableRootMutableFileV0 | undefined;
    try {
      const paths = ["formal-chain.authority.journal", "formal-chain.authority.checkpoint", "formal-chain.authority.head"] as const;
      const existing = paths.map((path) => this.#rootScope.openMutableFile(path, "OPEN"));
      if (existing.some(Boolean) && !existing.every(Boolean)) {
        for (const file of existing) file?.close();
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal fixed-file set is incomplete");
      }
      const fresh = existing.every((value) => value === undefined);
      journalFile = fresh ? this.#rootScope.openMutableFile(paths[0], "CREATE") : existing[0];
      checkpointFile = fresh ? this.#rootScope.openMutableFile(paths[1], "CREATE") : existing[1];
      headFile = fresh ? this.#rootScope.openMutableFile(paths[2], "CREATE") : existing[2];
      for (const file of [journalFile, checkpointFile, headFile]) {
        if (file === undefined) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal fixed-file creation/open conflicted");
        opened.push(file);
      }
      this.#journalFile = journalFile!;
      this.#checkpointFile = checkpointFile!;
      this.#headFile = headFile!;
      if (fresh) this.#provisionGenesis();
      else this.#recoverAndVerify();
    } catch (cause) {
      for (const file of opened.reverse()) {
        try { file.close(); } catch { /* preserve construction cause */ }
      }
      throw cause;
    }
  }

  #assertOwned(): void {
    this.#rootScope.assertCurrent();
    if (this.#closed) {
      throw new PipelineFormalPersistenceError("CONTRACT_EDGE_MISMATCH", "formal journal is closed");
    }
    if (pipelineFormalRootOwners.get(this.#rootKey) !== this.#owner) {
      throw new PipelineFormalPersistenceError(
        "CONTRACT_EDGE_MISMATCH",
        "formal chain backend no longer owns this runtime root",
      );
    }
    this.#fileOwner.assertOwned();
    this.#rootScope.assertCurrent();
  }

  #assertFixedFilesLinked(): void {
    pipelineFormalFs("formal journal fixed-file identity verification failed", () => {
      this.#assertOwned();
      this.#rootScope.assertCurrent();
      for (const file of [this.#journalFile, this.#checkpointFile, this.#headFile]) file.assertCurrent();
      this.#rootScope.assertCurrent();
    });
  }

  #assertKey(key: Sha256): void {
    if (!PIPELINE_FORMAL_HASH.test(key)) {
      throw new PipelineFormalPersistenceError("CONTRACT_EDGE_MISMATCH", "formal chain content hash is invalid");
    }
  }

  #encodeCheckpoint(checkpoint: PipelineFormalJournalCheckpointV1): Buffer {
    const canonical = Buffer.from(canonicalJsonStringify(checkpoint as unknown as JsonValue), "utf8");
    if (canonical.length > PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES) {
      throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal checkpoint exceeds fixed slot");
    }
    const slot = Buffer.alloc(PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES);
    canonical.copy(slot);
    return slot;
  }

  #decodeCheckpointSlot(file: StableRootMutableFileV0, position: number): PipelineFormalJournalCheckpointV1 | undefined {
    const slot = file.readExact(position, PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES);
    const nul = slot.indexOf(0);
    const payload = slot.subarray(0, nul < 0 ? slot.length : nul);
    if (payload.length === 0) return undefined;
    try {
      const parsed = JSON.parse(payload.toString("utf8")) as PipelineFormalJournalCheckpointV1;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
      pipelineFormalExactKeys(parsed, ["schemaVersion", "sequence", "committedOffset", "frameHash", "previousFrameHash", "checksum"], "formal checkpoint");
      if (
        parsed.schemaVersion !== "pipeline-formal-journal-checkpoint-v1" ||
        !Number.isSafeInteger(parsed.sequence) || parsed.sequence < 0 ||
        !Number.isSafeInteger(parsed.committedOffset) || parsed.committedOffset < 0 ||
        !PIPELINE_FORMAL_HASH.test(parsed.frameHash) || !PIPELINE_FORMAL_HASH.test(parsed.previousFrameHash) ||
        !PIPELINE_FORMAL_HASH.test(parsed.checksum)
      ) return undefined;
      const { checksum: _checksum, ...base } = parsed;
      if (parsed.checksum !== sha256CanonicalJson(base as unknown as JsonValue)) return undefined;
      if (canonicalJsonStringify(parsed as unknown as JsonValue) !== payload.toString("utf8")) return undefined;
      return Object.freeze(parsed);
    } catch {
      return undefined;
    }
  }

  #readReplica(file: StableRootMutableFileV0, label: string, journalSize: number): PipelineFormalJournalCheckpointV1 {
    if (file.size() !== PIPELINE_FORMAL_CHECKPOINT_BYTES) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", `${label} fixed size changed`);
    }
    const slots = [
      this.#decodeCheckpointSlot(file, 0),
      this.#decodeCheckpointSlot(file, PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES),
    ].filter((value): value is PipelineFormalJournalCheckpointV1 => value !== undefined);
    if (slots.length === 0) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", `${label} has no authenticated slot`);
    if (slots.length === 2 && pipelineFormalSameCheckpoint(slots[0]!, slots[1]!)) return slots[0]!;
    const exact = slots.filter((slot) => slot.committedOffset === journalSize).sort((a, b) => b.sequence - a.sequence);
    if (exact.length === 1) return exact[0]!;
    throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", `${label} slots are ambiguous with the journal suffix`);
  }

  #writeReplica(file: StableRootMutableFileV0, checkpoint: PipelineFormalJournalCheckpointV1): void {
    const slot = this.#encodeCheckpoint(checkpoint);
    this.#assertFixedFilesLinked();
    file.writeAll(0, slot);
    file.fsync();
    this.#assertFixedFilesLinked();
    file.writeAll(PIPELINE_FORMAL_CHECKPOINT_SLOT_BYTES, slot);
    file.fsync();
    this.#assertFixedFilesLinked();
  }

  #provisionGenesis(): void {
    this.#assertFixedFilesLinked();
    this.#journalFile.truncate(0);
    this.#checkpointFile.truncate(PIPELINE_FORMAL_CHECKPOINT_BYTES);
    this.#headFile.truncate(PIPELINE_FORMAL_CHECKPOINT_BYTES);
    this.#journalFile.fsync();
    const genesis = pipelineFormalCheckpointBase({
      schemaVersion: "pipeline-formal-journal-checkpoint-v1",
      sequence: 0,
      committedOffset: 0,
      frameHash: PIPELINE_FORMAL_ZERO_HASH,
      previousFrameHash: PIPELINE_FORMAL_ZERO_HASH,
    });
    this.#writeReplica(this.#checkpointFile, genesis);
    this.#writeReplica(this.#headFile, genesis);
    this.#assertFixedFilesLinked();
    this.#rootScope.fsyncDirectory("");
    this.#highestVerifiedSequence = 0;
    this.#highestVerifiedHash = PIPELINE_FORMAL_ZERO_HASH;
  }

  #journalFingerprint(): { readonly key: string; readonly size: number } {
    const stat = this.#journalFile.snapshot();
    const size = stat.size;
    if (!Number.isSafeInteger(size)) {
      throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal journal size is not safely representable");
    }
    return {
      key: [stat.identity.volumeSerial, stat.identity.fileIdHex, stat.size, stat.mtimeToken, stat.ctimeToken].join(":"),
      size,
    };
  }

  #readCommittedState(): PipelineFormalCommittedStateV1 {
    const before = this.#journalFingerprint();
    const journalSize = before.size;
    if (journalSize > PIPELINE_FORMAL_MAX_JOURNAL_BYTES) {
      throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal journal exceeds 256 MiB bound");
    }
    const checkpoint = this.#readReplica(this.#checkpointFile, "formal checkpoint", journalSize);
    let head = this.#readReplica(this.#headFile, "formal monotonic head", journalSize);
    if (!pipelineFormalSameCheckpoint(checkpoint, head) && checkpoint.sequence === head.sequence + 1 && checkpoint.committedOffset === journalSize) {
      this.#writeReplica(this.#headFile, checkpoint);
      head = checkpoint;
    } else if (!pipelineFormalSameCheckpoint(checkpoint, head)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal checkpoint/head rollback or divergence detected");
    }
    const after = this.#journalFingerprint();
    if (before.key !== after.key) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal changed while reading its authenticated head");
    }
    return Object.freeze({
      checkpoint,
      journalSize,
      cacheKey: [
        canonicalJsonStringify(checkpoint as unknown as JsonValue),
        canonicalJsonStringify(head as unknown as JsonValue),
        after.key,
      ].join("\n"),
    });
  }

  #parseFrame(candidate: unknown): PipelineFormalJournalFrameV1 {
    if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame is not an object");
    }
    const frame = candidate as PipelineFormalJournalFrameV1;
    pipelineFormalExactKeys(frame, ["schemaVersion", "sequence", "previousFrameHash", "record", "frameHash"], "formal journal frame");
    if (frame.schemaVersion !== "pipeline-formal-journal-frame-v1" || !Number.isSafeInteger(frame.sequence) || frame.sequence < 1) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame header is invalid");
    }
    if (frame.record === null || typeof frame.record !== "object" || Array.isArray(frame.record)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal record is invalid");
    }
    pipelineFormalExactKeys(frame.record, ["schemaVersion", "namespace", "key", "valueHash", "value", "readyExecutionContextId", "readyManifestHash"], "formal journal record");
    if (
      frame.record.schemaVersion !== "pipeline-formal-journal-record-v1" ||
      !(frame.record.namespace in PIPELINE_FORMAL_NAMESPACES) ||
      !PIPELINE_FORMAL_HASH.test(frame.record.key) ||
      !PIPELINE_FORMAL_HASH.test(frame.record.valueHash) ||
      !PIPELINE_FORMAL_HASH.test(frame.record.readyExecutionContextId) ||
      !PIPELINE_FORMAL_HASH.test(frame.record.readyManifestHash) ||
      !PIPELINE_FORMAL_HASH.test(frame.previousFrameHash) || !PIPELINE_FORMAL_HASH.test(frame.frameHash) ||
      sha256CanonicalJson(frame.record.value) !== frame.record.valueHash
    ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal record authority is stale");
    if (
      frame.record.namespace === "authority" && frame.record.value !== null &&
      typeof frame.record.value === "object" && !Array.isArray(frame.record.value) &&
      (frame.record.value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v0"
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser result v0 cannot enter the authenticated journal");
    }
    const { frameHash: _frameHash, ...base } = frame;
    if (sha256CanonicalJson(base as unknown as JsonValue) !== frame.frameHash) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame hash is stale");
    }
    return frame;
  }

  #parseCommitted(checkpoint: PipelineFormalJournalCheckpointV1): ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> {
    if (checkpoint.committedOffset > this.#journalFile.size()) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal checkpoint points beyond journal bytes");
    }
    const bytes = this.#journalFile.readExact(0, checkpoint.committedOffset);
    const mutable = new Map<PipelineFormalNamespaceV1, Map<Sha256, JsonValue>>(
      (Object.keys(PIPELINE_FORMAL_NAMESPACES) as PipelineFormalNamespaceV1[]).map((namespace) => [namespace, new Map()]),
    );
    let cursor = 0;
    let sequence = 0;
    let previous = PIPELINE_FORMAL_ZERO_HASH;
    let previousPrevious = PIPELINE_FORMAL_ZERO_HASH;
    let latestReadyBinding: PipelineFormalReadyBindingV1 | undefined;
    const verifiedCheckpoints = new Map<number, PipelineFormalJournalCheckpointV1>();
    const verifiedReadyBindings = new Map<number, PipelineFormalReadyBindingV1>();
    const acceptedCheckpoints: PipelineFormalJournalCheckpointV1[] = [];
    const acceptedNamespaces = new Map<number, PipelineFormalNamespaceV1>();
    let latestAcceptedCheckpoint: PipelineFormalJournalCheckpointV1 | undefined;
    while (cursor < bytes.length) {
      if (cursor + 4 > bytes.length) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame length is truncated");
      const length = bytes.readUInt32BE(cursor); cursor += 4;
      if (length < 2 || length > PIPELINE_FORMAL_MAX_BYTES || cursor + length > bytes.length) {
        throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal journal frame length is invalid");
      }
      const encoded = bytes.subarray(cursor, cursor + length); cursor += length;
      let raw: unknown;
      try { raw = JSON.parse(encoded.toString("utf8")); }
      catch (cause) { throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame JSON is invalid", { cause }); }
      if (canonicalJsonStringify(raw as JsonValue) !== encoded.toString("utf8")) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame is not canonical JSON");
      }
      const frame = this.#parseFrame(raw);
      sequence += 1;
      if (frame.sequence !== sequence || frame.previousFrameHash !== previous) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal hash chain is discontinuous");
      }
      const namespace = mutable.get(frame.record.namespace)!;
      const retained = namespace.get(frame.record.key);
      if (retained !== undefined && canonicalJsonStringify(retained) !== canonicalJsonStringify(frame.record.value)) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal contains conflicting duplicate authority");
      }
      namespace.set(frame.record.key, frame.record.value);
      const embedded = pipelineFormalReadyBindingFromValue(frame.record.value);
      if (
        embedded !== undefined &&
        (embedded.readyExecutionContextId !== frame.record.readyExecutionContextId ||
          embedded.readyManifestHash !== frame.record.readyManifestHash)
      ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal frame READY binding is stale");
      latestReadyBinding = Object.freeze({
        readyExecutionContextId: frame.record.readyExecutionContextId,
        readyManifestHash: frame.record.readyManifestHash,
      });
      previousPrevious = previous;
      previous = frame.frameHash;
      const frameCheckpoint = pipelineFormalCheckpointBase({
        schemaVersion: "pipeline-formal-journal-checkpoint-v1",
        sequence: frame.sequence,
        committedOffset: cursor,
        frameHash: frame.frameHash,
        previousFrameHash: frame.previousFrameHash,
      });
      verifiedCheckpoints.set(frame.sequence, frameCheckpoint);
      verifiedReadyBindings.set(frame.sequence, latestReadyBinding);
      if (pipelineFormalRecordRequiresAnchorV1(frame.record.namespace, frame.record.value)) {
        acceptedCheckpoints.push(frameCheckpoint);
        acceptedNamespaces.set(frame.sequence, frame.record.namespace);
        latestAcceptedCheckpoint = frameCheckpoint;
      }
    }
    if (
      cursor !== checkpoint.committedOffset || sequence !== checkpoint.sequence ||
      previous !== checkpoint.frameHash || previousPrevious !== checkpoint.previousFrameHash
    ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal checkpoint does not bind the exact journal chain");
    if (
      checkpoint.sequence < this.#highestVerifiedSequence ||
      (checkpoint.sequence === this.#highestVerifiedSequence && checkpoint.frameHash !== this.#highestVerifiedHash)
    ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal rolled back behind verified authority");
    this.#highestVerifiedSequence = checkpoint.sequence;
    this.#highestVerifiedHash = checkpoint.frameHash;
    this.#latestReadyBinding = latestReadyBinding;
    this.#verifiedCheckpoints = verifiedCheckpoints;
    this.#verifiedReadyBindings = verifiedReadyBindings;
    this.#acceptedCheckpoints = Object.freeze(acceptedCheckpoints);
    this.#acceptedNamespaces = acceptedNamespaces;
    this.#latestAcceptedCheckpoint = latestAcceptedCheckpoint;
    return mutable;
  }

  #fullReparse(state: PipelineFormalCommittedStateV1): ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> {
    const records = this.#parseCommitted(state.checkpoint);
    const confirmed = this.#readCommittedState();
    if (confirmed.cacheKey !== state.cacheKey) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal changed during full verification");
    }
    this.#verifiedSnapshotCache = Object.freeze({ cacheKey: confirmed.cacheKey, records });
    this.#boundary?.({
      boundary: "AFTER_FULL_JOURNAL_REPARSE",
      namespace: "authority",
      sequence: confirmed.checkpoint.sequence,
      acceptedTransition: false,
    });
    return records;
  }

  #recordsForState(state: PipelineFormalCommittedStateV1): ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> {
    return this.#verifiedSnapshotCache?.cacheKey === state.cacheKey
      ? this.#verifiedSnapshotCache.records
      : this.#fullReparse(state);
  }

  #advanceVerifiedSnapshot(
    prior: ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>,
    frame: PipelineFormalJournalFrameV1,
    checkpoint: PipelineFormalJournalCheckpointV1,
    state: PipelineFormalCommittedStateV1,
  ): ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> {
    if (
      frame.sequence !== this.#highestVerifiedSequence + 1 ||
      frame.previousFrameHash !== this.#highestVerifiedHash ||
      state.journalSize !== checkpoint.committedOffset ||
      !pipelineFormalSameCheckpoint(state.checkpoint, checkpoint)
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal append did not advance the exact verified journal head");
    }
    const records = new Map<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>>(
      [...prior.entries()].map(([namespace, entries]) => [namespace, new Map(entries)]),
    );
    const namespace = new Map(records.get(frame.record.namespace)!);
    namespace.set(frame.record.key, frame.record.value);
    records.set(frame.record.namespace, namespace);

    const ready = Object.freeze({
      readyExecutionContextId: frame.record.readyExecutionContextId,
      readyManifestHash: frame.record.readyManifestHash,
    });
    const checkpoints = new Map(this.#verifiedCheckpoints);
    checkpoints.set(frame.sequence, checkpoint);
    const bindings = new Map(this.#verifiedReadyBindings);
    bindings.set(frame.sequence, ready);
    const acceptedNamespaces = new Map(this.#acceptedNamespaces);
    let acceptedCheckpoints = this.#acceptedCheckpoints;
    let latestAcceptedCheckpoint = this.#latestAcceptedCheckpoint;
    if (pipelineFormalRecordRequiresAnchorV1(frame.record.namespace, frame.record.value)) {
      acceptedCheckpoints = Object.freeze([...acceptedCheckpoints, checkpoint]);
      acceptedNamespaces.set(frame.sequence, frame.record.namespace);
      latestAcceptedCheckpoint = checkpoint;
    }

    this.#highestVerifiedSequence = checkpoint.sequence;
    this.#highestVerifiedHash = checkpoint.frameHash;
    this.#latestReadyBinding = ready;
    this.#verifiedCheckpoints = checkpoints;
    this.#verifiedReadyBindings = bindings;
    this.#acceptedCheckpoints = acceptedCheckpoints;
    this.#acceptedNamespaces = acceptedNamespaces;
    this.#latestAcceptedCheckpoint = latestAcceptedCheckpoint;
    return records;
  }

  #verifyTask15HeadAncestor():
    | { readonly state: "ABSENT" }
    | { readonly state: "PRESENT"; readonly head: FormalJournalMonotonicHeadV1 } {
    const anchor = this.#task15Anchor;
    if (anchor === undefined) {
      if (this.#highestVerifiedSequence !== 0) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal authority is not tied to the Task15 READY journal");
      }
      return { state: "ABSENT" };
    }
    this.#boundary?.({
      boundary: "BEFORE_TASK15_HEAD_READ",
      namespace: this.#acceptedNamespaces.get(this.#latestAcceptedCheckpoint?.sequence ?? 0) ?? "authority",
      sequence: this.#highestVerifiedSequence,
      acceptedTransition: false,
    });
    const retained = anchor.read();
    if (this.#highestVerifiedSequence === 0) {
      if (retained.state === "PRESENT") {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal files rolled back behind the Task15 monotonic head");
      }
      return retained;
    }
    if (retained.state === "PRESENT") {
      const local = this.#verifiedCheckpoints.get(retained.head.sequence);
      const binding = this.#verifiedReadyBindings.get(retained.head.sequence);
      if (
        local === undefined || binding === undefined ||
        retained.head.committedOffset !== local.committedOffset ||
        retained.head.frameHash !== local.frameHash ||
        retained.head.previousFrameHash !== local.previousFrameHash ||
        retained.head.readyExecutionContextId !== binding.readyExecutionContextId ||
        retained.head.readyManifestHash !== binding.readyManifestHash
      ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal checkpoint/head rollback or divergence detected");
    }
    const anchoredSequence = retained.state === "PRESENT" ? retained.head.sequence : 0;
    const pendingAccepted = this.#acceptedCheckpoints.filter((candidate) => candidate.sequence > anchoredSequence);
    if (
      pendingAccepted.length > 1 ||
      (pendingAccepted.length === 1 && pendingAccepted[0]!.sequence !== this.#highestVerifiedSequence)
    ) {
      throw new PipelineFormalPersistenceError(
        "CONTEXT_HASH_MISMATCH",
        "formal journal contains more than one unanchored accepted transition",
      );
    }
    return retained;
  }

  #anchorTask15Head(
    checkpoint: PipelineFormalJournalCheckpointV1,
    verifiedRetained?:
      | { readonly state: "ABSENT" }
      | { readonly state: "PRESENT"; readonly head: FormalJournalMonotonicHeadV1 },
  ): void {
    const anchor = this.#task15Anchor;
    if (anchor === undefined) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal authority is not tied to the Task15 READY journal");
    }
    const retained = verifiedRetained ?? this.#verifyTask15HeadAncestor();
    if (retained.state === "PRESENT" && retained.head.sequence === checkpoint.sequence) return;
    const binding = this.#verifiedReadyBindings.get(checkpoint.sequence);
    if (binding === undefined) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal accepted transition lacks a READY binding");
    }
    const next = buildFormalJournalMonotonicHeadV1({
      sequence: checkpoint.sequence,
      committedOffset: checkpoint.committedOffset,
      frameHash: checkpoint.frameHash,
      previousFrameHash: checkpoint.previousFrameHash,
      readyExecutionContextId: binding.readyExecutionContextId,
      readyManifestHash: binding.readyManifestHash,
      previousHeadHash: retained.state === "PRESENT" ? retained.head.headHash : null,
    });
    const outcome = anchor.compareAndSet(next);
    if (outcome === "CONFLICT") {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "Task15 formal journal head CAS conflicted");
    }
    const reread = anchor.read();
    if (reread.state !== "PRESENT" || canonicalJsonStringify(reread.head as unknown as JsonValue) !== canonicalJsonStringify(next as unknown as JsonValue)) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "Task15 formal journal head reread failed");
    }
    this.#boundary?.({
      boundary: "AFTER_TASK15_HEAD_CAS",
      namespace: this.#acceptedNamespaces.get(checkpoint.sequence)!,
      sequence: checkpoint.sequence,
      acceptedTransition: true,
    });
  }

  bindTask15Anchor(capability: RuntimeOwnedArtifactCommitPersistenceV0, owner: object): void {
    this.#assertOwned();
    if (this.#task15Anchor !== undefined) {
      throw new PipelineFormalPersistenceError("CONTRACT_EDGE_MISMATCH", "formal journal Task15 anchor cannot be rebound");
    }
    this.#task15Anchor = Object.freeze({
      read: () => readFormalJournalHeadForRuntimeV1(capability, owner),
      compareAndSet: (head: FormalJournalMonotonicHeadV1) =>
        compareAndSetFormalJournalHeadForRuntimeV1(capability, owner, head),
    });
    const state = this.#readCommittedState();
    this.#recordsForState(state);
    const retained = this.#verifyTask15HeadAncestor();
    if (
      this.#latestAcceptedCheckpoint !== undefined &&
      (retained.state === "ABSENT" || retained.head.sequence !== this.#latestAcceptedCheckpoint.sequence)
    ) {
      this.#anchorTask15Head(this.#latestAcceptedCheckpoint, retained);
    }
  }

  #recoverAndVerify(): void {
    if (
      this.#checkpointFile.size() !== PIPELINE_FORMAL_CHECKPOINT_BYTES ||
      this.#headFile.size() !== PIPELINE_FORMAL_CHECKPOINT_BYTES
    ) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal replicas have invalid fixed size");
    const state = this.#readCommittedState();
    const records = this.#fullReparse(state);
    if (state.journalSize > state.checkpoint.committedOffset) {
      this.#journalFile.truncate(state.checkpoint.committedOffset);
      this.#journalFile.fsync();
      const truncated = this.#readCommittedState();
      if (!pipelineFormalSameCheckpoint(truncated.checkpoint, state.checkpoint)) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal head changed while truncating an orphan tail");
      }
      this.#verifiedSnapshotCache = Object.freeze({ cacheKey: truncated.cacheKey, records });
    }
  }

  #freshSnapshot(): { readonly checkpoint: PipelineFormalJournalCheckpointV1; readonly records: ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> } {
    this.#assertFixedFilesLinked();
    const state = this.#readCommittedState();
    const checkpoint = state.checkpoint;
    const records = this.#recordsForState(state);
    const retained = this.#verifyTask15HeadAncestor();
    if (
      this.#latestAcceptedCheckpoint !== undefined &&
      (retained.state === "ABSENT" || retained.head.sequence !== this.#latestAcceptedCheckpoint.sequence)
    ) {
      this.#anchorTask15Head(this.#latestAcceptedCheckpoint, retained);
    }
    return { checkpoint, records };
  }

  #snapshot(): { readonly checkpoint: PipelineFormalJournalCheckpointV1; readonly records: ReadonlyMap<PipelineFormalNamespaceV1, ReadonlyMap<Sha256, JsonValue>> } {
    const scope = pipelineFormalVerifiedReadScopeV1.getStore();
    if (scope?.journal === this && !scope.invalidated) return scope.snapshot;
    return this.#freshSnapshot();
  }

  runVerifiedReadScope<T>(read: () => T): T {
    this.#assertOwned();
    const retained = pipelineFormalVerifiedReadScopeV1.getStore();
    if (retained?.journal === this && !retained.invalidated) return read();
    const scope: PipelineFormalVerifiedReadScopeV1 = {
      journal: this,
      snapshot: Object.freeze(this.#freshSnapshot()),
      invalidated: false,
    };
    return pipelineFormalVerifiedReadScopeV1.run(scope, read);
  }

  #invalidateVerifiedReadScope(): void {
    const scope = pipelineFormalVerifiedReadScopeV1.getStore();
    if (scope?.journal === this) scope.invalidated = true;
  }

  read(namespace: PipelineFormalNamespaceV1, key: Sha256): unknown {
    this.#assertKey(key);
    return pipelineFormalFs("formal journal read failed", () => {
      const retained = this.#snapshot().records.get(namespace)!.get(key);
      return retained === undefined ? { state: "ABSENT" } : { state: "PRESENT", value: retained };
    });
  }

  compareAndSetAbsent(namespace: PipelineFormalNamespaceV1, key: Sha256, value: unknown): unknown {
    this.#assertKey(key);
    return pipelineFormalFs("formal journal CAS failed", () => {
      this.#invalidateVerifiedReadScope();
      this.#assertFixedFilesLinked();
      if (
        namespace === "authority" && value !== null && typeof value === "object" && !Array.isArray(value) &&
        (value as { readonly schemaVersion?: unknown }).schemaVersion === "formal-reviser-result-authority-v0"
      ) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal Reviser result v0 cannot enter the authenticated journal");
      }
      let canonical: string;
      try { canonical = canonicalJsonStringify(value as JsonValue); }
      catch (cause) { throw new PipelineFormalPersistenceError("CONTRACT_EDGE_MISMATCH", "formal journal value is not canonical JSON", { cause }); }
      const valueBytes = Buffer.from(canonical, "utf8");
      if (valueBytes.length > PIPELINE_FORMAL_MAX_BYTES) {
        throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal journal value exceeds 8 MiB");
      }
      const snapshot = this.#snapshot();
      const retained = snapshot.records.get(namespace)!.get(key);
      if (retained !== undefined) {
        return canonicalJsonStringify(retained) === canonical
          ? { status: "IDEMPOTENT", current: retained }
          : { status: "CONFLICT", current: retained };
      }
      const record: PipelineFormalJournalRecordV1 = Object.freeze({
        schemaVersion: "pipeline-formal-journal-record-v1",
        namespace,
        key,
        valueHash: sha256CanonicalJson(value as JsonValue),
        value: JSON.parse(canonical) as JsonValue,
        ...(() => {
          const ready = pipelineFormalReadyBindingFromValue(value) ?? this.#latestReadyBinding;
          if (ready === undefined) {
            throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal write lacks its exact READY authority");
          }
          return ready;
        })(),
      });
      const base = {
        schemaVersion: "pipeline-formal-journal-frame-v1" as const,
        sequence: snapshot.checkpoint.sequence + 1,
        previousFrameHash: snapshot.checkpoint.frameHash,
        record,
      };
      const frame: PipelineFormalJournalFrameV1 = Object.freeze({
        ...base,
        frameHash: sha256CanonicalJson(base as unknown as JsonValue),
      });
      const encoded = Buffer.from(canonicalJsonStringify(frame as unknown as JsonValue), "utf8");
      const framed = Buffer.alloc(4 + encoded.length);
      framed.writeUInt32BE(encoded.length, 0);
      encoded.copy(framed, 4);
      const nextOffset = snapshot.checkpoint.committedOffset + framed.length;
      if (nextOffset > PIPELINE_FORMAL_MAX_JOURNAL_BYTES) {
        throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal journal exceeds 256 MiB bound");
      }
      const acceptedTransition = pipelineFormalRecordRequiresAnchorV1(namespace, record.value);
      if (acceptedTransition) {
        this.#boundary?.({
          boundary: "BEFORE_ACCEPTED_FRAME",
          namespace,
          sequence: frame.sequence,
          acceptedTransition,
        });
      }
      this.#assertFixedFilesLinked();
      this.#journalFile.writeAll(snapshot.checkpoint.committedOffset, framed);
      this.#journalFile.fsync();
      this.#boundary?.({
        boundary: "AFTER_FRAME_FSYNC",
        namespace,
        sequence: frame.sequence,
        acceptedTransition,
      });
      this.#assertFixedFilesLinked();
      const checkpoint = pipelineFormalCheckpointBase({
        schemaVersion: "pipeline-formal-journal-checkpoint-v1",
        sequence: frame.sequence,
        committedOffset: nextOffset,
        frameHash: frame.frameHash,
        previousFrameHash: frame.previousFrameHash,
      });
      this.#writeReplica(this.#checkpointFile, checkpoint);
      this.#boundary?.({
        boundary: "AFTER_CHECKPOINT_FSYNC",
        namespace,
        sequence: frame.sequence,
        acceptedTransition,
      });
      this.#writeReplica(this.#headFile, checkpoint);
      this.#boundary?.({
        boundary: "AFTER_LOCAL_HEAD_FSYNC",
        namespace,
        sequence: frame.sequence,
        acceptedTransition,
      });
      this.#assertFixedFilesLinked();
      const persistedFrame = this.#journalFile.readExact(snapshot.checkpoint.committedOffset, framed.length);
      if (!persistedFrame.equals(framed)) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal append read-back did not match the exact frame bytes");
      }
      const committedState = this.#readCommittedState();
      const advancedRecords = this.#advanceVerifiedSnapshot(snapshot.records, frame, checkpoint, committedState);
      if (acceptedTransition) {
        this.#anchorTask15Head(checkpoint);
      } else {
        this.#verifyTask15HeadAncestor();
      }
      this.#verifiedSnapshotCache = Object.freeze({ cacheKey: committedState.cacheKey, records: advancedRecords });
      return { status: "APPLIED", current: record.value };
    });
  }

  listKeys(namespace: PipelineFormalNamespaceV1, cursor: string | undefined, limit: number): unknown {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
      throw new PipelineFormalPersistenceError("CONTEXT_WORK_LIMIT", "formal chain page limit must be 1..1000");
    }
    return [...this.#snapshot().records.get(namespace)!.keys()]
      .sort()
      .filter((key) => cursor === undefined || key > cursor)
      .slice(0, limit);
  }

  promoteLegacyRecords(records: readonly Readonly<{
    namespace: PipelineFormalNamespaceV1;
    key: Sha256;
    value: JsonValue;
  }>[]): boolean {
    if (records.length === 0) return false;
    const ordered = [...records].sort((left, right) => {
      const rank = pipelineFormalLegacyPromotionRankV0(left) - pipelineFormalLegacyPromotionRankV0(right);
      return rank !== 0 ? rank : left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
    });
    for (const record of ordered) {
      const outcome = this.compareAndSetAbsent(record.namespace, record.key, record.value) as { readonly status: string };
      if (outcome.status !== "APPLIED" && outcome.status !== "IDEMPOTENT") {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy formal record conflicts with the authenticated journal");
      }
    }
    return true;
  }

  close(): void {
    if (this.#closed) return;
    let failure: unknown;
    try { this.#assertOwned(); } catch (cause) { failure = cause; }
    for (const file of [this.#headFile, this.#checkpointFile, this.#journalFile]) {
      try { file.close(); } catch (cause) {
        // Disposal must unconditionally release all native handles after an
        // already-detected alias deletion/replacement. Preserve only an actual
        // descriptor/HANDLE close failure; operation-time identity failures
        // remain fail-closed at every read/CAS boundary.
        if ((cause as Error).message.includes("mutable close failed")) failure ??= cause;
      }
    }
    this.#closed = true;
    try { this.#rootScope.assertCurrent(); } catch (cause) { failure ??= cause; }
    if (failure !== undefined) throw failure;
  }
}

class PipelineFormalJournalBackendV1 implements ContentCasBackendV0 {
  readonly #journal: () => PipelineFormalAuthorityJournalV1 | undefined;
  readonly #ensureJournal: () => PipelineFormalAuthorityJournalV1;
  readonly #namespace: PipelineFormalNamespaceV1;
  readonly #legacy: PipelineFormalLegacyOverlayV0;
  constructor(
    journal: () => PipelineFormalAuthorityJournalV1 | undefined,
    ensureJournal: () => PipelineFormalAuthorityJournalV1,
    namespace: PipelineFormalNamespaceV1,
    legacy: PipelineFormalLegacyOverlayV0,
  ) {
    this.#journal = journal;
    this.#ensureJournal = ensureJournal;
    this.#namespace = namespace;
    this.#legacy = legacy;
  }
  read(key: Sha256): unknown {
    const retained = this.#journal()?.read(this.#namespace, key) as { readonly state: "ABSENT" | "PRESENT"; readonly value?: JsonValue } | undefined;
    if (retained?.state === "PRESENT") return retained;
    const legacy = this.#legacy.read(this.#namespace, key);
    return legacy === undefined ? (retained ?? Object.freeze({ state: "ABSENT" as const })) : Object.freeze({ state: "PRESENT" as const, value: legacy });
  }
  compareAndSetAbsent(key: Sha256, value: unknown): unknown {
    if (
      this.#legacy.mode() === "COMMITTED_V0_READ_ONLY" ||
      this.#legacy.mode() === "COMMITTED_V0_ARTIFACT_READ_ONLY"
    ) {
      throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 recovery is read-only");
    }
    const retained = this.#journal()?.read(this.#namespace, key) as { readonly state: "ABSENT" | "PRESENT"; readonly value?: JsonValue } | undefined;
    if (retained === undefined || retained.state === "ABSENT") {
      const legacy = this.#legacy.read(this.#namespace, key);
      if (legacy !== undefined) {
        return canonicalJsonStringify(legacy) === canonicalJsonStringify(value as JsonValue)
          ? Object.freeze({ status: "IDEMPOTENT" as const, current: legacy })
          : Object.freeze({ status: "CONFLICT" as const, current: legacy });
      }
    }
    return this.#ensureJournal().compareAndSetAbsent(this.#namespace, key, value);
  }
  listKeys(cursor: string | undefined, limit: number): unknown {
    const current = (this.#journal()?.listKeys(this.#namespace, cursor, limit) ?? []) as readonly Sha256[];
    return [...new Set([...current, ...this.#legacy.keys(this.#namespace)])]
      .sort()
      .filter((key) => cursor === undefined || key > cursor)
      .slice(0, limit);
  }
}

interface PipelineFormalPersistenceV0 {
  readonly root: ContentCasBackendV0;
  readonly stage: ContentCasBackendV0;
  readonly authority: ContentCasBackendV0;
  readonly issue: ContentCasBackendV0;
  readonly task: ContentCasBackendV0;
  readonly release: () => void;
  readonly bindTask15Anchor: (
    capability: RuntimeOwnedArtifactCommitPersistenceV0,
    owner: object,
  ) => void;
  readonly beginLegacyRecovery: (input: PipelineFormalLegacyRecoveryInputV0) => PipelineFormalLegacyRecoveryModeV0;
  readonly runVerifiedReadScope: <T>(read: () => T) => T;
  readonly promoteVerifiedLegacyReads: () => boolean;
  readonly isLegacyCommittedReadOnly: () => boolean;
  readonly assertLegacyCommittedReviserV0: (input: {
    readonly root: FormalChainRootV0;
    readonly resultStage: FormalChainStageRecordV0;
    readonly committedStage: FormalChainStageRecordV0;
  }) => void;
  readonly assertLegacyPendingReviserV0: (input: {
    readonly root: FormalChainRootV0;
    readonly resultStage: FormalChainStageRecordV0;
  }) => void;
  readonly resolveLegacyPendingReviserV0ArtifactState: (state: "ABSENT" | "COMMITTED") => void;
}

interface PipelineActiveFormalCapabilityViewV0 {
  readonly runId: string;
  readonly chapter: number;
  readonly chapterSpecOwner: PipelineChapterSpecRuntimeOwnerV0;
  readonly runtime: WriterContextRuntimeV0;
  readonly artifactPersistence: RuntimeOwnedArtifactCommitPersistenceV0;
  readonly formalPersistence: PipelineFormalPersistenceV0;
}

interface PipelineWriterContextBoundLaunchV0 {
  readonly runId: string;
  readonly mode: WriterContextLaunchModeV0;
  readonly chapter: number | null;
}

function issuePipelineOwnedFormalChainPersistenceV0(
  rootDir: string,
  boundary: ((event: PipelineFormalPersistenceBoundaryEventV1) => void) | undefined,
): PipelineFormalPersistenceV0 {
  const rootKey = pipelineFormalEnsureDirectRuntimeRootV1(rootDir);
  const runtimeRootIdentity = captureFileSystemRuntimeRootIdentityV0(rootKey);
  runtimeRootIdentity.assertCurrent();
  if (pipelineFormalRootOwners.has(rootKey)) {
    throw new Error("CONTRACT_EDGE_MISMATCH: formal chain runtime root is already owned by another Pipeline");
  }
  const owner = Object.freeze({ kind: "pipeline-formal-root-owner-v0" });
  pipelineFormalRootOwners.set(rootKey, owner);
  let fileOwner: FileSystemEpochLockGuardV0 | undefined;
  let fileLease: ReturnType<typeof acquireFileSystemEpochLockScopeV0> | undefined;
  let released = false;
  try {
    runtimeRootIdentity.assertCurrent();
    fileLease = acquireFileSystemEpochLockScopeV0(joinPath(rootKey, "formal-chain-runtime-owner"), runtimeRootIdentity);
    fileOwner = fileLease.guard;
    const rootScope = fileLease.scope;
    runtimeRootIdentity.assertCurrent();
    const legacy = new PipelineFormalLegacyOverlayV0(loadPipelineFormalLegacySnapshotV0(rootScope));
    runtimeRootIdentity.assertCurrent();
    let journal: PipelineFormalAuthorityJournalV1 | undefined;
    let task15Binding: Readonly<{ capability: RuntimeOwnedArtifactCommitPersistenceV0; owner: object }> | undefined;
    const journalPaths = ["journal", "checkpoint", "head"].map((suffix) => `formal-chain.authority.${suffix}`);
    const existingJournal = (): boolean => {
      rootScope.assertCurrent();
      const entries = new Map(rootScope.listDirectory("", PIPELINE_FORMAL_MAX_LEGACY_ENTRIES)
        .map((entry) => [entry.name, entry] as const));
      const fixed = journalPaths.map((path) => entries.get(path));
      if (fixed.some((entry) => entry !== undefined) && !fixed.every((entry) => entry?.kind === "FILE")) {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal journal fixed-file set is incomplete or non-regular");
      }
      rootScope.assertCurrent();
      return fixed.every((entry) => entry?.kind === "FILE");
    };
    const ensureJournal = (): PipelineFormalAuthorityJournalV1 => {
      if (released) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal chain persistence owner was released");
      if (legacy.mode() === "COMMITTED_V0_READ_ONLY" || legacy.mode() === "COMMITTED_V0_ARTIFACT_READ_ONLY") {
        throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "legacy committed Reviser v0 recovery cannot create a formal journal");
      }
      if (journal === undefined) {
        runtimeRootIdentity.assertCurrent();
        journal = new PipelineFormalAuthorityJournalV1(rootKey, owner, fileOwner!, boundary, rootScope);
        if (task15Binding !== undefined) journal.bindTask15Anchor(task15Binding.capability, task15Binding.owner);
        runtimeRootIdentity.assertCurrent();
      }
      return journal;
    };
    const open = (namespace: PipelineFormalNamespaceV1) => new PipelineFormalJournalBackendV1(
      () => journal,
      ensureJournal,
      namespace,
      legacy,
    );
    const issued = {
      root: open("root"),
      stage: open("stage"),
      authority: open("authority"),
      issue: open("issue"),
      task: open("task"),
      release: () => {
        if (released) return;
        if (pipelineFormalRootOwners.get(rootKey) !== owner) {
          throw new Error("CONTRACT_EDGE_MISMATCH: formal chain runtime root release owner mismatched");
        }
        let failure: unknown;
        try { journal?.close(); } catch (cause) { failure = cause; }
        try { fileLease!.release(); } catch (cause) { failure ??= cause; }
        pipelineFormalRootOwners.delete(rootKey);
        released = true;
        try { runtimeRootIdentity.assertCurrent(); } catch (cause) { failure ??= cause; }
        if (failure !== undefined) throw failure;
      },
    } as Omit<PipelineFormalPersistenceV0, "bindTask15Anchor" | "beginLegacyRecovery" | "runVerifiedReadScope" | "promoteVerifiedLegacyReads" | "isLegacyCommittedReadOnly" | "assertLegacyCommittedReviserV0" | "assertLegacyPendingReviserV0" | "resolveLegacyPendingReviserV0ArtifactState"> &
      Partial<Pick<PipelineFormalPersistenceV0, "bindTask15Anchor" | "beginLegacyRecovery" | "runVerifiedReadScope" | "promoteVerifiedLegacyReads" | "isLegacyCommittedReadOnly" | "assertLegacyCommittedReviserV0" | "assertLegacyPendingReviserV0" | "resolveLegacyPendingReviserV0ArtifactState">>;
    Object.defineProperty(issued, "bindTask15Anchor", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: (capability: RuntimeOwnedArtifactCommitPersistenceV0, runtimeOwner: object) => {
        task15Binding = Object.freeze({ capability, owner: runtimeOwner });
        journal?.bindTask15Anchor(capability, runtimeOwner);
      },
    });
    Object.defineProperty(issued, "beginLegacyRecovery", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: (input: PipelineFormalLegacyRecoveryInputV0) => {
        const hasJournal = existingJournal();
        const retainedJournal = hasJournal ? ensureJournal() : undefined;
        return legacy.beginRecovery(
          input,
          retainedJournal === undefined
            ? undefined
            : (namespace, key) => (retainedJournal.read(namespace, key) as { readonly state: string }).state === "PRESENT",
        );
      },
    });
    Object.defineProperty(issued, "runVerifiedReadScope", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: <T>(read: () => T): T => {
        if (released) throw new PipelineFormalPersistenceError("CONTEXT_HASH_MISMATCH", "formal chain persistence owner was released");
        runtimeRootIdentity.assertCurrent();
        const retainedJournal = journal ?? (existingJournal() ? ensureJournal() : undefined);
        if (retainedJournal !== undefined) return retainedJournal.runVerifiedReadScope(read);
        if (task15Binding === undefined) {
          throw new PipelineFormalPersistenceError("CONTRACT_EDGE_MISMATCH", "formal recovery lacks its Task15 monotonic-head binding");
        }
        boundary?.({
          boundary: "BEFORE_TASK15_HEAD_READ",
          namespace: "root",
          sequence: 0,
          acceptedTransition: false,
        });
        runtimeRootIdentity.assertCurrent();
        const retainedHead = readFormalJournalHeadForRuntimeV1(task15Binding.capability, task15Binding.owner);
        runtimeRootIdentity.assertCurrent();
        if (retainedHead.state === "PRESENT") {
          throw new PipelineFormalPersistenceError(
            "CONTEXT_HASH_MISMATCH",
            "formal journal files rolled back behind the Task15 monotonic head",
          );
        }
        const result = read();
        runtimeRootIdentity.assertCurrent();
        return result;
      },
    });
    Object.defineProperty(issued, "promoteVerifiedLegacyReads", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: () => {
        if (legacy.mode() === "COMMITTED_V0_READ_ONLY" || legacy.mode() === "COMMITTED_V0_ARTIFACT_READ_ONLY") return false;
        const records = legacy.accessedRecords();
        return records.length === 0 ? false : ensureJournal().promoteLegacyRecords(records);
      },
    });
    Object.defineProperty(issued, "isLegacyCommittedReadOnly", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: () => legacy.mode() === "COMMITTED_V0_READ_ONLY" || legacy.mode() === "COMMITTED_V0_ARTIFACT_READ_ONLY",
    });
    Object.defineProperty(issued, "assertLegacyCommittedReviserV0", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: (input: Parameters<PipelineFormalPersistenceV0["assertLegacyCommittedReviserV0"]>[0]) =>
        legacy.assertCommittedV0Origin(input),
    });
    Object.defineProperty(issued, "assertLegacyPendingReviserV0", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: (input: Parameters<PipelineFormalPersistenceV0["assertLegacyPendingReviserV0"]>[0]) =>
        legacy.assertPendingV0Origin(input),
    });
    Object.defineProperty(issued, "resolveLegacyPendingReviserV0ArtifactState", {
      enumerable: false,
      configurable: false,
      writable: false,
      value: (state: "ABSENT" | "COMMITTED") => legacy.resolvePendingV0ArtifactState(state),
    });
    return Object.freeze(issued) as PipelineFormalPersistenceV0;
  } catch (cause) {
    if (fileLease !== undefined) {
      try { fileLease.release(); } catch { /* preserve construction failure */ }
    }
    if (pipelineFormalRootOwners.get(rootKey) === owner) pipelineFormalRootOwners.delete(rootKey);
    throw cause;
  }
}

/** TBO Ship1 B4 — classify a thrown stage error into a causeCategory.
 *  PiAiProviderError is a message-prefixed plain Error (pi-runner.ts). */
function causeFromThrown(error: unknown, aborted: boolean): DraftAttemptCauseCategory {
  if (aborted) return "cancelled";
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes("PiAiProviderError")) return "provider-error";
  return "stage-error";
}

/** TBO Ship1 B4 — classify a reviser tool-loop failure reason. The ONLY
 *  producer of 'tool-fail': max_tool_errors / rejected tool params. */
function causeFromReviseReason(reason: string): DraftAttemptCauseCategory {
  if (reason.includes("max_tool_errors") || reason.includes("工具参数")) return "tool-fail";
  return "stage-error";
}

declare module "./agent-registry.js" {
  interface AgentContext {
    /**
     * P3-2-1.5: optional abort signal. Agents pass this into
     * `ctx.runtime.execute({ ...req, signal: ctx.signal })`. Pipeline sets it
     * from the per-cycle AbortController in pipeline-handlers.ts.
     */
    readonly signal?: AbortSignal;
  }
}

/**
 * P3-2-1.5: Thrown from Pipeline.invokeAgent when the underlying chat
 * call rejects with an AbortError (signal-driven cancellation). Distinct
 * from generic errors so the IPC handler can map this to
 * `terminated:'aborted'` instead of `terminated:'errored'`.
 *
 * Original cause preserved via Error.cause.
 */
export class PipelineAbortError extends Error {
  constructor(cause?: unknown) {
    super("Pipeline aborted by user", { cause });
    this.name = "PipelineAbortError";
    Object.setPrototypeOf(this, PipelineAbortError.prototype);
  }
}

export type { ComposerSource, SourceKind } from "@muses/writing-contracts";

/** Execution order of the productive stages, for retry re-entry gating. */
/**
 * Audit Token Economy v1: audit-first critical path. Audit follows the
 * draft directly; extract/reconcile run once in the approve path, after
 * the revise loop settles. Resume ordinals follow this order — staged
 * runs recorded under the pre-reorder flow may resume with a different
 * stage-skip shape than they were staged with.
 */
export const STAGE_ORDER: readonly PipelinePhase[] = [
  "planning",
  "composing",
  "writing",
  "auditing",
  "revising",
  "extracting",
  "reconciling",
];

export function stageOrdinal(stage: PipelinePhase): number {
  const i = STAGE_ORDER.indexOf(stage);
  return i === -1 ? Number.MAX_SAFE_INTEGER : i;
}

export interface ComposerContextEvent {
  runId: string;
  sources: ComposerSource[];
}

type CpfMaskStatusUpdate = {
  readonly maskId: string;
  readonly status: CpfSuppressionMask["status"];
};

function isAbortError(e: unknown): boolean {
  return (
    typeof e === "object"
    && e !== null
    && (e as { name?: unknown }).name === "AbortError"
  );
}

function compareRawString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function restoreChapterSnapshot(
  store: SnapshotStore,
  chapter: number,
  previous: ChapterSnapshot | undefined,
): void {
  if (previous) {
    store.commit(structuredClone(previous));
    return;
  }
  if (store.delete) {
    store.delete(chapter);
    return;
  }
  if (store.get(chapter) !== undefined) {
    throw new Error(
      `SnapshotStore cannot roll back newly-created chapter ${chapter}: delete() unavailable`,
    );
  }
}

/**
 * Optional P9 UoW wiring. Desktop BookManager injects a coordinator that
 * shares the same BookTransactionManifestStore used for cold recoverAll, plus
 * the chapter content-version seam. When present, `approve()` commits through
 * the coordinator (no direct Codex applyOps / AUTO undo / snapshot.commit /
 * proposal upsert). Absent → legacy in-process approve path.
 *
 * `chapterContentVersionStore` may be the concrete store or a minimal
 * inspect-only facade.
 */
export interface BookTransactionContext {
  readonly coordinator: BookTransactionCoordinator;
  readonly chapterContentVersionStore:
    | ChapterContentVersionStore
    | {
        readonly inspect: (
          chapter: number,
        ) => Readonly<ChapterContentVersionBasis>;
      };
  /**
   * Optional rewind seam (transaction-rewind). When absent, approve UoW /
   * legacy paths stay unchanged. `codexAutoJournalStore` is read-through
   * (list from disk); no reload seam.
   */
  readonly rewind?: {
    readonly bookRoot: string;
    readonly codexAutoJournalStore: {
      readonly list: () => CodexAutoJournalEntry[];
    };
  };
}

export interface PipelineOptions {
  readonly bus: EventBus;
  readonly router: Router;
  readonly snapshotStore: SnapshotStore;
  readonly registry: AgentRegistry;
  readonly runtime: AgentRuntime;
  readonly bookId: string;
  readonly initialState?: RuntimeState;
  readonly initialChapter?: number;
  /**
   * Optional. When provided, every successful approve() feeds the chapter
   * text into this store. Pre-freeze chapters seed the baseline; post-freeze
   * chapters get compared and a `style.drift` event is emitted with the diff.
   */
  readonly styleBaselineStore?: StyleBaselineStore;
  readonly codexStore?: CodexStore;
  /** Durable author-review inbox for non-AUTO reconciler/architect changes. */
  readonly codexProposalStore?: CodexProposalStore;
  /**
   * Optional. When provided, reject() (and future rewind/etc.) archives the
   * proposal payload before clearing it. Defaults to NoopArchiveStore — the
   * Pipeline keeps working exactly as before, lifecycle events omit the
   * `archivePath` field.
   */
  readonly archiveStore?: ArchiveStore;
  /**
   * p7-2-ad: scheduled continuity-gate cadence. Defaults to
   * CONTINUITY_AUDIT_SCHEDULE_BOUNDS.defaultIntervalChapters (10). The global
   * config (Ship 4) plumbs the user's value in here; honors Ship-1 decision #6
   * (config is global, the per-book marker lives in RuntimeState).
   */
  readonly continuityAuditIntervalChapters?: number;
  /**
   * Ship 5: active-draft attempt store. When provided, writer/import/manual
   * edits publish committed attempts and the Reviser runs through the
   * transactional edit-tool path (pin head → scratch workspace → guard →
   * CAS publish or fail-closed). Absent → legacy whole-text behavior.
   */
  readonly draftStore?: DraftStore;
  /**
   * Component 5 v4: per-edit feed-dog emission. Fired from the reviser
   * edit-tool loop when a successful edit carried an entityImpact
   * declaration. The workflow layer stamps memoId/roundIndex and enqueues
   * into its coalescing watchdog queue. Absent → declarations are ignored
   * here (the whole-round ReviserOutput.entityImpacts fallback still
   * applies at the workflow layer).
   */
  readonly onFeedDog?: (draft: FeedDogMemoDraft, liveText: string) => void;
  /**
   * Optional cohesive P9 transaction context (coordinator + content-version
   * seam). Absent → legacy approve (direct store writes). Present → UoW path.
   */
  readonly bookTransactionContext?: BookTransactionContext;
  /**
   * Optional live generation readiness gate (e.g. BookManager / PipelineHost
   * book-scoped migration readiness). Retained as the callback reference —
   * **not** snapshotted at construct time — so host updates take effect on
   * the next entry without rebuilding Pipeline. Invoked at every generation
   * entry that also runs Codex forensic readiness. Throws to block; absent
   * preserves prior behavior.
   */
  readonly generationReadinessGuard?: () => void;
  /** Explicit host-owned rollout mode. Absence is always LEGACY. */
  readonly writerContextLaunchMode?: WriterContextLaunchModeV0;
  /** Side-effect-free admission pins. It must not open accepted heads or stores. */
  readonly chapterSpecCanaryPreflight?: PipelineChapterSpecCanaryPreflightV0;
  /** Invoked exactly after an eligible canary preflight, never at construction. */
  readonly chapterSpecRuntimeDependenciesFactory?: () => PipelineChapterSpecRuntimeDependenciesV0;
  /** Durable root enables Pipeline-owned Writer-context composition. */
  readonly writerContextRuntimeRootDir?: string;
  /**
   * Book root for Pipeline-owned run-archive construction. When set, Pipeline
   * mints the launch-issuance capability internally and exposes the store via
   * {@link Pipeline.runArchiveStore}. Desktop must not mint independently.
   */
  readonly runArchiveRootDir?: string;
  /** Non-authorizing durability fault seam. It exposes no bytes, stores, or capability. */
  readonly formalPersistenceBoundary?: (event: Readonly<{
    readonly boundary: PipelineFormalPersistenceBoundaryV1;
    readonly namespace: PipelineFormalNamespaceV1;
    readonly sequence: number;
    readonly acceptedTransition: boolean;
  }>) => void;
}

export interface PipelineAcceptedChapterSpecV0 {
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly planningCatalog: PlanningCatalogSnapshotV0;
}

export interface PipelineWriterRouteAuthoritySnapshotV0 {
  readonly routingPolicyVersion: Sha256;
  readonly routes: Readonly<Record<"planner" | "writer" | "reviser" | "auditor", ResolvedRoute>>;
}

export type PipelineRouteOverride = Pick<
  ResolvedRoute,
  "provider" | "model" | "temperature"
>;
export function applyRouteOverride(
  route: ResolvedRoute,
  override: PipelineRouteOverride | undefined,
): ResolvedRoute {
  if (!override || route.matched) return route;
  const resolved: ResolvedRoute = {
    matched: true,
    provider: override.provider,
    model: override.model,
    temperature: override.temperature,
  };
  if (route.matchedIndex !== undefined) resolved.matchedIndex = route.matchedIndex;
  if (route.retries !== undefined) resolved.retries = route.retries;
  return resolved;
}

export function selectCodexForChapter(
  codex: readonly CodexEntry[],
  characters: ReadonlyArray<{ readonly id: string }>,
  _atChapter: number,
): { readonly codex: readonly CodexEntry[]; readonly codexSelectIds: string[] } {
  const liveCharacterIds = new Set(characters.map((c) => c.id));
  const codexSelectIds: string[] = [];
  const seen = new Set<string>();

  for (const entry of codex) {
    if (entry.status === "archived") continue;
    if (entry.kind !== "character") continue;
    const runtimeId = runtimeIdForEntry(entry, CHARACTER_LEGACY_PREFIX);
    if (!liveCharacterIds.has(runtimeId)) continue;
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    codexSelectIds.push(entry.id);
  }

  return { codex, codexSelectIds };
}

export class Pipeline {
  private readonly bus: EventBus;
  public router: Router;
  private readonly snapshotStore: SnapshotStore;
  private readonly registry: AgentRegistry;
  private readonly runtime: AgentRuntime;
  private readonly sm: PipelineStateMachine;
  private readonly bookId: string;
  private readonly styleBaselineStore: StyleBaselineStore | undefined;
  private readonly codexStore: CodexStore | undefined;
  private readonly codexProposalStore: CodexProposalStore | undefined;
  /**
   * P9 UoW context when BookManager injects it. When set, approve() uses the
   * coordinator path; when absent, legacy direct writes remain.
   */
  private readonly bookTransactionContext: BookTransactionContext | undefined;
  /**
   * Live optional host readiness gate (see PipelineOptions.generationReadinessGuard).
   */
  private readonly generationReadinessGuard: (() => void) | undefined;
  #chapterSpecRuntimeOwner: PipelineChapterSpecRuntimeOwnerV0 | undefined;
  #writerContextRuntime: WriterContextRuntimeV0 | undefined;
  #writerContextArtifactPersistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined;
  #writerContextFormalPersistence: PipelineFormalPersistenceV0 | undefined;
  #installWriterContextFormalRuntime:
    | ((admitted: WriterContextFormalCanaryAdmittedInstallV0) => void)
    | undefined;
  readonly #writerContextHostLaunchMode: WriterContextLaunchModeV0;
  #writerContextBoundLaunch: PipelineWriterContextBoundLaunchV0 | undefined;
  readonly #chapterSpecCanaryPreflight: PipelineChapterSpecCanaryPreflightV0 | undefined;
  readonly #chapterSpecRuntimeDependenciesFactory: (() => PipelineChapterSpecRuntimeDependenciesV0) | undefined;
  #chapterSpecRuntimeDependencies: PipelineChapterSpecRuntimeDependenciesV0 | undefined;
  readonly #writerContextLaunchTelemetry = new WriterContextLaunchTelemetryLedgerV0();
  #readyWriterContext: VerifiedReadyWriterContextV0 | undefined;
  #formalAuditorContext: FormalAuditorInvocationHandleV0 | undefined;
  #formalReviserContext: FormalReviserInvocationHandleV0 | undefined;
  #formalWriterDraft: string | undefined;
  #formalRecoveredChain: FormalChainRecoveryV0 | undefined;
  readonly #committedWriterArtifacts = new Map<number, CommittedArtifactReceiptV0>();
  private outlineDocument: OutlineDocument | undefined;
  private readonly archiveStore: ArchiveStore;
  /**
   * Pipeline-owned run archive. Minting-capable only when constructed with
   * {@link PipelineOptions.runArchiveRootDir}; otherwise a noop.
   */
  readonly runArchiveStore: RunArchiveStore;
  private state: RuntimeState;
  private routeOverride: PipelineRouteOverride | undefined = undefined;
  private streamSink: ((d: AgentDelta) => void) | null = null;
  private resumeContinuation: string | undefined = undefined;
  /** Draft attempt id of the materialized aborted partial feeding
   *  resumeContinuation — consumed by write() as the committed attempt's
   *  parentAttemptId (resume lineage). Cleared with resumeContinuation. */
  private resumeContinuationAttemptId: string | undefined = undefined;
  private draftStore: DraftStore | undefined;
  private onFeedDog: ((draft: FeedDogMemoDraft, liveText: string) => void) | undefined;
  private draftEventSink: PipelineDraftEventSink | null = null;
  private activeRunId: string | null = null;
  private phase1Guardrail: Phase1GuardrailSnapshot | undefined = undefined;

  // Cross-stage cache for the current chapter cycle.
  // These use explicit `T | undefined` (not `?:`) so we can null them out
  // between chapters under exactOptionalPropertyTypes.
  private currentChapterTag: ChapterTag | undefined = undefined;
  private pendingProposal: StatePatchProposal | undefined = undefined;
  private pendingAudit: AuditReport | undefined = undefined;
  /** Codex ids changed by the last successful approve() (empty if none / no-op). */
  private lastApproveCodexChangedIds: string[] = [];
  private lastApproveReconciliationDiagnostics: ReconcilerCodexDiagnostic[] = [];
  /**
   * Frozen prepareInput from the first pure UoW plan for this proposal/chapter.
   * Retained across coordinator/reload faults so retry reuses exact bytes
   * without re-reading partially reloaded stores. Cleared on success / cycle reset.
   */
  private pendingApproveTransaction:
    | {
        readonly proposalId: string;
        readonly chapter: number;
        readonly bookId: string;
        readonly txId: string;
        readonly prepareInput: BookTransactionPrepareInput;
        readonly changedIds: readonly string[];
        readonly diagnostics: readonly ReconcilerCodexDiagnostic[];
        readonly intervalSuggestionEvent: Parameters<EventBus["emit"]>[0] | undefined;
      }
    | undefined = undefined;
  /**
   * Frozen prepareInput from the first pure rule-writeback UoW plan.
   *
   * Same contract as the approve cache: retained across coordinator/reload
   * faults so an exact retry replays these bytes rather than re-planning from
   * stores that may already be partially committed. While it is set the
   * Pipeline is globally read-only, because another delta landing on truth
   * would invalidate the frozen snapshot payload this transaction is going to
   * write, and the retry would no longer be safe.
   */
  private pendingRuleWritebackTransaction:
    | {
        readonly patchId: string;
        readonly chapter: number;
        readonly bookId: string;
        readonly txId: string;
        readonly prepareInput: BookTransactionPrepareInput;
        readonly postState: RuntimeState;
        readonly entryId: string;
        readonly changedIds: readonly string[];
      }
    | undefined = undefined;
  /**
   * Frozen prepareInput from the first pure rewind UoW plan for this target.
   * Retained across coordinator/reload faults so retry reuses exact bytes.
   * Cleared on success / cycle reset. Absent when rewind is legacy or noop.
   */
  private pendingRewindTransaction:
    | {
        readonly bookId: string;
        readonly txId: string;
        readonly targetChapter: number;
        readonly decidedAt: string;
        readonly performedBy: string;
        readonly prepareInput: BookTransactionPrepareInput;
        /** Absolute archive bucket path for event parity with ArchiveStore.list. */
        readonly archivePathAbs: string | undefined;
      }
    | undefined = undefined;
  /**
   * Audit Token Economy v1: re-audit scope computed from the last
   * audit-driven revise (verificationLevel + selected issues). Survives
   * revise() clearing pendingAudit — the workflow reads it AFTER revise
   * returns to decide the next audit's module subset. Cleared when a fresh
   * audit lands or the chapter cycle resets.
   */
  private lastVerificationScope: AuditScope | undefined = undefined;
  /** Component 5 v4: round-1 background extraction chain state (normal
   *  chapters). idle = never launched this cycle. */
  private extractionChain: {
    readonly status: "idle" | "running" | "fresh" | "degraded";
    readonly conflicts: number;
    readonly error?: string;
  } = { status: "idle", conflicts: 0 };
  private latestExtractorCandidates: unknown = undefined;
  private latestChapterTitle: string | undefined = undefined;
  private latestChapterText: string | undefined = undefined;
  private lengthContract: LengthContract | undefined = undefined;
  /**
   * Subproject E: the planner's output, cached between plan() and the
   * subsequent approve/reject decision. While set, the pipeline sits in
   * `awaiting_plan_review` and refuses composer/writer until the user
   * approves. Reset by beginChapter/reset/rewind so a new chapter cycle
   * starts clean.
   */
  private pendingPlanMemo: unknown | undefined = undefined;
  private pendingChapterSpecReceipt: PipelineChapterSpecReceiptV0 | undefined = undefined;
  /**
   * Subproject C: tracks whether the current chapter's draft was written
   * (or partially written) by the user via `editDraft()`. When true, the
   * approve() path suppresses StyleBaselineStore freeze/compare so the
   * AI-style fingerprint isn't polluted by human prose. Reset by
   * beginChapter() / reset() / skipPlanning() / importChapter().
   */
  private userEditedThisChapter: boolean = false;
  /**
   * Monotonic chapter-cycle epoch. Bumped whenever a new cycle is opened,
   * reset, or rehydrated — so a deferred continuity agent started on an
   * older cycle cannot write into a later retry that restored the same
   * chapter/proposal/token identity.
   */
  private chapterCycleNonce = 0;

  /**
   * Operation-level in-flight set for async work that keeps phase idle/
   * completed (consolidate / createBook). Transactional rewind fail-closes
   * while non-empty. Entries are only added/removed via try/finally — never
   * cleared by reset()/beginChapter (unsettled ops must stay visible).
   */
  private readonly inFlightBackgroundOps = new Set<symbol>();

  // Consolidation runs OUTSIDE the chapter cycle (only at idle/completed).
  // Keep its pending state separate so it can't collide with a mid-chapter
  // proposal.
  private pendingConsolidation: StatePatchProposal | undefined = undefined;

  // BookBible creation also lives outside the chapter cycle, runs at-most
  // once per book on a blank state. Separate pending field so it can't
  // collide with either chapter or consolidation flows.
  private pendingBookBible: StatePatchProposal | undefined = undefined;

  // p7-2-ad continuity gate. pendingContinuityAudit holds a VALID review while
  // the gate is parked; pendingContinuityFailure holds a fail-closed run that
  // can only be retried or skipped-once; continuitySkipped records an explicit
  // skip so approve() may proceed. All reset between chapters / on rewind.
  private pendingContinuityAudit: ContinuityAuditReview | undefined = undefined;
  private pendingContinuityPreflightWarnings: StoryConflictWarning[] = [];
  private pendingCpfMaskStatusUpdates: CpfMaskStatusUpdate[] = [];
  private pendingContinuityFailure:
    | {
        readonly failureClass: ContinuityAuditFailureClass;
        readonly reason?: string;
        readonly chapterRange: { from: number; to: number };
        readonly modelTrace: ContinuityModelTrace;
      }
    | undefined = undefined;
  private pendingContinuityFailureCacheEntries: ContinuityAuditCacheEntry[] = [];
  private continuitySkipped = false;
  private continuitySkipReason: string | undefined = undefined;
  private continuityAuditIntervalChapters: number;
  // P7-2-WRITEBACK story-conflict reconcile. Only 'accept-new' is pending here;
  // it is committed in approve() right after the proposal delta.
  private pendingStoryConflictDecisions: {
    readonly warningId: string;
    readonly action: "accept-new";
  }[] = [];

  // P7-3 sidecar + release gate state.
  private _pendingAuditDecision: {
    action: string;
    candidateToken: CandidateToken;
    status: "pending" | "released";
  } | undefined = undefined;

  private _caAttempt: {
    candidateToken: CandidateToken;
    status: "running" | "attached" | "stale";
    review?: ContinuityAuditReview;
  } | undefined = undefined;

  private _currentCandidateToken: CandidateToken | undefined = undefined;
  private _nextChapterCaDue = false;
  private _forceContinuityReauditForNextCandidate = false;
  private _caWarnBlockOverridden = false;
  private _caUnavailableOverridden = false;

  constructor(options: PipelineOptions) {
    this.bus = options.bus;
    this.router = options.router;
    this.snapshotStore = options.snapshotStore;
    this.registry = options.registry;
    this.runtime = options.runtime;
    this.bookId = options.bookId;
    this.styleBaselineStore = options.styleBaselineStore;
    this.codexStore = options.codexStore;
    this.codexProposalStore = options.codexProposalStore;
    this.bookTransactionContext = options.bookTransactionContext;
    this.generationReadinessGuard = options.generationReadinessGuard;
    if (options.writerContextLaunchMode === undefined) {
      this.#writerContextHostLaunchMode = "LEGACY";
    } else {
      const parsedHostMode = WriterContextLaunchModeV0Schema.safeParse(options.writerContextLaunchMode);
      if (!parsedHostMode.success) {
        throw Object.assign(new Error("ABORTED_RESTART_REQUIRED: host Writer-context launch mode is unknown"), {
          code: "ABORTED_RESTART_REQUIRED" as const,
        });
      }
      this.#writerContextHostLaunchMode = parsedHostMode.data;
    }
    this.#writerContextBoundLaunch = undefined;
    this.#chapterSpecCanaryPreflight = options.chapterSpecCanaryPreflight;
    this.#chapterSpecRuntimeDependenciesFactory = options.chapterSpecRuntimeDependenciesFactory;
    this.#chapterSpecRuntimeDependencies = undefined;
    this.#chapterSpecRuntimeOwner = undefined;
    this.#writerContextRuntime = undefined;
    this.#writerContextArtifactPersistence = undefined;
    this.#writerContextFormalPersistence = undefined;
    this.#installWriterContextFormalRuntime = undefined;
    const installWriterContextFormalRuntime = (
      admitted: WriterContextFormalCanaryAdmittedInstallV0,
    ): void => {
    const factoryDependencies = this.#chapterSpecRuntimeDependenciesFactory?.();
    if (factoryDependencies === undefined) {
      pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer runtime dependencies factory is unavailable");
    }
    const chapterNumber = this.#writerContextBoundLaunch?.chapter;
    if (chapterNumber === null || chapterNumber === undefined) {
      pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal canary install requires a bound chapter");
    }
    const request = Object.freeze({ bookId: this.bookId, chapterNumber });
    const factoryCatalog = pipelineChapterSpecParse(
      factoryDependencies.pinPlanningCatalog(request),
      PlanningCatalogSnapshotV0Schema,
      "formal canary factory planning catalog",
    );
    const factoryRegistry = pipelineChapterSpecParse(
      factoryDependencies.pinValidationSupportRegistry(request),
      ValidationSupportRegistryEnvelopeV0Schema,
      "formal canary factory validation support registry",
    );
    const factoryCatalogHash = sha256CanonicalJson(factoryCatalog as unknown as JsonValue);
    const factoryRegistryHash = sha256CanonicalJson(factoryRegistry as unknown as JsonValue);
    if (
      factoryCatalogHash !== admitted.planningCatalogHash
      || factoryRegistryHash !== admitted.validationSupportHash
      || canonicalJsonStringify(factoryCatalog as unknown as JsonValue)
        !== canonicalJsonStringify(admitted.planningCatalog as unknown as JsonValue)
      || canonicalJsonStringify(factoryRegistry as unknown as JsonValue)
        !== canonicalJsonStringify(admitted.validationSupportRegistry as unknown as JsonValue)
    ) {
      pipelineChapterSpecFail(
        "CONTEXT_HASH_MISMATCH",
        "Formal canary runtime factory diverged from the admitted preflight catalog/registry",
      );
    }
    if (this.#writerContextRuntime !== undefined) {
      const live = this.#chapterSpecRuntimeDependencies;
      if (live === undefined) {
        pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal canary runtime pins are unavailable for refresh");
      }
      // Mutate the same dependency object the runtime owner already closed over.
      (live as {
        pinPlanningCatalog: PipelineChapterSpecRuntimeDependenciesV0["pinPlanningCatalog"];
        pinValidationSupportRegistry: PipelineChapterSpecRuntimeDependenciesV0["pinValidationSupportRegistry"];
      }).pinPlanningCatalog = () => admitted.planningCatalog;
      (live as {
        pinPlanningCatalog: PipelineChapterSpecRuntimeDependenciesV0["pinPlanningCatalog"];
        pinValidationSupportRegistry: PipelineChapterSpecRuntimeDependenciesV0["pinValidationSupportRegistry"];
      }).pinValidationSupportRegistry = () => admitted.validationSupportRegistry;
      return;
    }
    const dependencies: PipelineChapterSpecRuntimeDependenciesV0 = {
      ...factoryDependencies,
      pinPlanningCatalog: () => admitted.planningCatalog,
      pinValidationSupportRegistry: () => admitted.validationSupportRegistry,
    };
    this.#chapterSpecRuntimeDependencies = dependencies;
    this.#chapterSpecRuntimeOwner = createPipelineChapterSpecRuntimeOwner(this.bookId, dependencies);
    const writerContextRuntimeRoot = options.writerContextRuntimeRootDir === undefined
      ? undefined
      : pipelineFormalEnsureDirectRuntimeRootV1(options.writerContextRuntimeRootDir);
    const artifactCommitPersistence = writerContextRuntimeRoot === undefined
      ? undefined
      : createFileSystemArtifactCommitPersistenceV0(writerContextRuntimeRoot);
    if (artifactCommitPersistence !== undefined) {
      pipelineActiveArtifactCommitPersistencesV0.add(artifactCommitPersistence);
    }
    const loadPipelineAcceptedChapterSpec = (artifactId: string): PipelineAcceptedChapterSpecV0 => {
        const formal = this.activeFormalCapabilityView();
        if (formal === undefined) {
          return pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal Writer runtime requires the Pipeline ChapterSpec owner");
        }
        return formal.chapterSpecOwner.loadAcceptedArtifact(artifactId);
    };
    const snapshotPipelineWriterRoutes = (chapterNumber: number): PipelineWriterRouteAuthoritySnapshotV0 => {
        const router = this.router;
        const override = this.routeOverride === undefined ? undefined : Object.freeze({ ...this.routeOverride });
        const agents = ["planner", "writer", "reviser", "auditor"] as const;
        const captured = router.captureRoutes(agents.map((agent) => ({ agent, chapterNumber })));
        const resolved = Object.fromEntries(captured.decisions.map((decision) => [
          decision.query.agent,
          Object.freeze({ ...applyRouteOverride(decision.resolved, override) }),
        ])) as Record<(typeof agents)[number], ResolvedRoute>;
        const routes = Object.freeze({
          planner: resolved.planner,
          writer: resolved.writer,
          reviser: resolved.reviser,
          auditor: resolved.auditor,
        });
        const authority = Object.freeze({
          routingPolicyVersion: sha256CanonicalJson({
            schemaVersion: "pipeline-writer-route-authority-v0",
            routerConfig: captured.config,
            routeOverride: override ?? null,
            routes,
          } as unknown as JsonValue),
          routes,
        });
        router.emitCaptured(captured);
        return authority;
    };
    if (writerContextRuntimeRoot !== undefined) {
      let formalPersistence: PipelineFormalPersistenceV0;
      try {
        formalPersistence = issuePipelineOwnedFormalChainPersistenceV0(
          writerContextRuntimeRoot,
          options.formalPersistenceBoundary,
        );
      } catch (cause) {
        pipelineActiveArtifactCommitPersistencesV0.delete(artifactCommitPersistence!);
        throw cause;
      }
      try {
        const bundleStore = new AgentBundleStoreBoundaryV0(
          new FileSystemAgentBundleStoreBackendV0(writerContextRuntimeRoot),
        );
        const validationContextStore = new ContentCasStoreBoundaryV0(
          new FileSystemContentCasBackendV0(writerContextRuntimeRoot, "validation-contexts"),
          validationContextStoreCodecV0((candidate) => {
            const envelope = ValidationContextEnvelopeV0Schema.parse(candidate);
            if (envelope.validationSubjectHash !== sha256CanonicalJson(envelope.payload as unknown as JsonValue)) {
              throw Object.assign(new Error("CONTEXT_HASH_MISMATCH: validation context content hash is stale"), { code: "CONTEXT_HASH_MISMATCH" as const });
            }
            return envelope;
          }),
        );
        const validationPlanStore = new ContentCasStoreBoundaryV0(
          new FileSystemContentCasBackendV0(writerContextRuntimeRoot, "validation-plans"),
          validationPlanStoreCodecV0((candidate) => {
            const envelope = ValidationPlanEnvelopeSchema.parse(candidate);
            if (envelope.validationPlanHash !== sha256CanonicalJson(envelope.payload as unknown as JsonValue)) {
              throw Object.assign(new Error("CONTEXT_HASH_MISMATCH: validation plan content hash is stale"), { code: "CONTEXT_HASH_MISMATCH" as const });
            }
            return envelope;
          }),
        );
        const executionManifestStore = new ExecutionManifestStoreBoundaryV0(
          new FileSystemExecutionManifestStoreBackendV0(writerContextRuntimeRoot),
        );
        const initialLedgerBase = (kind: "disclosure-ledger" | "character-knowledge"): RevisionRef => {
          const payload = { schemaVersion: `${kind}-base-v0`, bookId: this.bookId, entries: [] };
          return Object.freeze({
            authority: `pipeline:${this.bookId}:writer-context`,
            artifactId: `${kind}:${this.bookId}`,
            revision: "0",
            contentHash: sha256CanonicalJson(payload as unknown as JsonValue),
          });
        };
        const initialLedgerBases = Object.freeze({
          disclosureLedgerBaseRevision: initialLedgerBase("disclosure-ledger"),
          characterKnowledgeBaseRevision: initialLedgerBase("character-knowledge"),
        });
        const buildPipelineFrozenInput = (chapterSpecId: string): FrozenWriterContextMaterializationInputV0 => {
          const accepted = loadPipelineAcceptedChapterSpec(chapterSpecId);
          const chapterNumber = accepted.artifact.spec.chapterNumber;
          const routeAuthority = snapshotPipelineWriterRoutes(chapterNumber);
          const codexUse = accepted.artifact.spec.codexUses.length === 1
            ? accepted.artifact.spec.codexUses[0]
            : undefined;
          const codexEntry = codexUse === undefined
            ? undefined
            : this.codexStore?.get(codexUse.entityId) ?? undefined;
          if (codexUse !== undefined && codexEntry === undefined) {
            throw Object.assign(
              new Error("STALE_CONTEXT: accepted Writer Codex entry is no longer available"),
              { code: "STALE_CONTEXT" as const },
            );
          }
          const readerState = codexEntry === undefined
            ? undefined
            : loadReaderDisclosureStateV0(artifactCommitPersistence!, `fact:${codexEntry.id}:data.maxLevel`);
          const writerRoute = resolvedRouteFromFrozenTokenV0(
            frozenResolvedRouteTokenV0(routeAuthority.routes.writer),
          );
          const built = buildMinimalWriterContextInputV0({
            ...accepted,
            bundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
            promptTemplateVersion: "writer-template-v0",
            modelRoute: frozenResolvedRouteTokenV0(writerRoute),
            auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
            auditorPromptTemplateVersion: "auditor-template-v0",
            auditorModelRoute: frozenResolvedRouteTokenV0(routeAuthority.routes.auditor),
            reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
            reviserPromptTemplateVersion: "reviser-template-v0",
            reviserModelRoute: frozenResolvedRouteTokenV0(routeAuthority.routes.reviser),
            codexEntry,
            ...(readerState?.state === "PRESENT"
              ? { readerDisclosureState: { readerStateRevision: readerState.revision, payload: readerState.value } }
              : {}),
          });
          return {
            runProtocolFence: {
              contextContractVersion: "writer-context-v0",
              routingPolicyVersion: routeAuthority.routingPolicyVersion,
              validationPolicyVersion: accepted.validationSupportRegistry.payload.registryVersion,
              persistenceProtocolVersion: "writer-context-cas-v0",
            },
            planningRoutePlan: {
              stage: "PLANNING" as const,
              ruleSetVersion: routeAuthority.routingPolicyVersion,
              decisions: [{
                agent: "planner" as const,
                route: frozenResolvedRouteTokenV0(routeAuthority.routes.planner),
                reasons: ["runtime-owned-route"],
              }],
            },
            repeatableReadBases: {
              ...initialLedgerBases,
              manuscriptSnapshotRevision: accepted.artifact.planningInputSnapshot,
            },
            compileInput: built.compileInput,
            frozenCandidateSet: built.frozenCandidateSet,
            writerBundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
            auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
            reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
            projectionAuditSnapshot: built.projectionAuditSnapshot,
            machineTokenAuthorityHash: built.machineTokenAuthorityHash,
            promptTemplateVersion: "writer-template-v0",
            auditorPromptTemplateVersion: "auditor-template-v0",
            reviserPromptTemplateVersion: "reviser-template-v0",
            validators: built.validators,
            ...(built.codexEntryPin === undefined ? {} : { codexEntryPin: built.codexEntryPin }),
          };
        };
        const authenticateFrozenInput = <T extends Parameters<PipelineWriterContextMaterializerDependenciesV0["assertPinsCurrent"]>[0]>(
          input: T,
        ): T => {
          const accepted = loadPipelineAcceptedChapterSpec(input.compileInput.chapterSpec.artifactId);
          const routeAuthority = snapshotPipelineWriterRoutes(accepted.artifact.spec.chapterNumber);
          if (
            canonicalJsonStringify(input.compileInput.chapterSpec as unknown as JsonValue) !==
              canonicalJsonStringify(accepted.artifact as unknown as JsonValue) ||
            canonicalJsonStringify(input.compileInput.expectedChapterSpecRevision as unknown as JsonValue) !==
              canonicalJsonStringify(accepted.artifact.revision as unknown as JsonValue) ||
            canonicalJsonStringify(input.compileInput.unboundMentionReport as unknown as JsonValue) !==
              canonicalJsonStringify(accepted.unboundMentionReport as unknown as JsonValue) ||
            canonicalJsonStringify(input.compileInput.validationSupportRegistry as unknown as JsonValue) !==
              canonicalJsonStringify(accepted.validationSupportRegistry as unknown as JsonValue) ||
            input.runProtocolFence.routingPolicyVersion !== routeAuthority.routingPolicyVersion
          ) {
            throw Object.assign(
              new Error("STALE_CONTEXT: supplied Writer dependencies do not match Pipeline accepted ChapterSpec authority"),
              { code: "STALE_CONTEXT" as const },
            );
          }
          return input;
        };
        const assertPipelineWriterPinsCurrent = (
          snapshot: Parameters<PipelineWriterContextMaterializerDependenciesV0["assertPinsCurrent"]>[0],
          stage: Parameters<PipelineWriterContextMaterializerDependenciesV0["assertPinsCurrent"]>[1],
        ): void => {
          authenticateFrozenInput(snapshot);
          if (snapshot.codexEntryPin !== undefined) {
            if (this.codexStore === undefined) {
              throw Object.assign(new Error("STALE_CONTEXT: pinned Codex store is unavailable"), { code: "STALE_CONTEXT" as const });
            }
            this.codexStore.assertEntryCurrent({
              id: snapshot.codexEntryPin.entryId,
              version: snapshot.codexEntryPin.version,
              contentHash: snapshot.codexEntryPin.entryHash,
            });
          }
          const rebuilt = buildPipelineFrozenInput(snapshot.compileInput.chapterSpec.artifactId);
          if (
            canonicalJsonStringify(snapshot as unknown as JsonValue) !==
              canonicalJsonStringify(rebuilt as unknown as JsonValue)
          ) {
            throw Object.assign(
              new Error(`STALE_CONTEXT: Writer materialization pins changed before ${stage}`),
              { code: "STALE_CONTEXT" as const },
            );
          }
          authenticateFrozenInput(snapshot);
        };
        const authenticatedDependencies: PipelineWriterContextMaterializerDependenciesV0 = Object.freeze({
          bundleStore,
          validationContextStore,
          validationPlanStore,
          executionManifestStore,
          loadFrozenInput: async (input) => authenticateFrozenInput(buildPipelineFrozenInput(input.chapterSpecId)),
          assertPinsCurrent: assertPipelineWriterPinsCurrent,
          runUnderCurrentInvocationPinFence: (snapshot, stage, invoke) => {
            assertPipelineWriterPinsCurrent(snapshot, stage);
            return invoke();
          },
          commitUnderSourcePublicationFence: (snapshot, publish) => {
            authenticateFrozenInput(snapshot);
            if (snapshot.codexEntryPin === undefined) return publish();
            if (this.codexStore === undefined) {
              throw Object.assign(new Error("STALE_CONTEXT: pinned Codex store is unavailable"), { code: "STALE_CONTEXT" as const });
            }
            return this.codexStore.publishIfEntryCurrent({
              id: snapshot.codexEntryPin.entryId,
              version: snapshot.codexEntryPin.version,
              contentHash: snapshot.codexEntryPin.entryHash,
            }, publish);
          },
          derivePostPlanRoutePlan: (signals, fence) => {
            const authority = snapshotPipelineWriterRoutes(signals.chapterNumber);
            if (fence.routingPolicyVersion !== authority.routingPolicyVersion) {
              throw Object.assign(new Error("STALE_CONTEXT: supplied route plan does not match Pipeline route authority"), { code: "STALE_CONTEXT" as const });
            }
            return {
              stage: "POST_PLAN" as const,
              ruleSetVersion: authority.routingPolicyVersion,
              decisions: (["writer", "reviser", "auditor"] as const).map((agent) => ({
                agent,
                route: frozenResolvedRouteTokenV0(authority.routes[agent]),
                reasons: ["typed-compiler-signals"],
              })),
            };
          },
        });
        const constructionAuthority = Object.freeze({ kind: "pipeline-writer-context-construction-v0" });
        pipelineWriterContextConstructionAuthoritiesV0.set(constructionAuthority, formalPersistence);
        let materializer: WriterContextMaterializerV0;
        try {
          materializer = new WriterContextMaterializerV0(
            authenticatedDependencies,
            artifactCommitPersistence!,
            constructionAuthority,
          );
        } finally {
          pipelineWriterContextConstructionAuthoritiesV0.delete(constructionAuthority);
        }
        formalPersistence.bindTask15Anchor(artifactCommitPersistence!, materializer);
        bindArtifactCommitPublicationGuardV0(artifactCommitPersistence!, materializer, (authority) =>
          "writerInvocationHash" in authority
            ? exactPipelineWriterPublicationAuthorityV0(materializer, authority)
            : exactPipelineReviserPublicationAuthorityV0(materializer, authority));
        this.#writerContextRuntime = materializer;
        this.#writerContextArtifactPersistence = artifactCommitPersistence!;
        this.#writerContextFormalPersistence = formalPersistence;
      } catch (cause) {
        try { formalPersistence.release(); } catch { /* preserve exact composition failure */ }
        pipelineActiveArtifactCommitPersistencesV0.delete(artifactCommitPersistence!);
        throw cause;
      }
    } else {
      this.#writerContextRuntime = undefined;
      this.#writerContextArtifactPersistence = undefined;
      this.#writerContextFormalPersistence = undefined;
    }
    };
    if (this.#writerContextHostLaunchMode === "FORMAL_CANARY") {
      if (
        options.chapterSpecCanaryPreflight === undefined
        || options.chapterSpecRuntimeDependenciesFactory === undefined
        || options.writerContextRuntimeRootDir === undefined
      ) {
        throw Object.assign(new Error("INCOMPLETE_CONTEXT_CONTRACT: FORMAL_CANARY requires exact preflight, lazy ChapterSpec factory, and runtime root"), {
          code: "INCOMPLETE_CONTEXT_CONTRACT" as const,
        });
      }
      this.#installWriterContextFormalRuntime = installWriterContextFormalRuntime;
    } else if (
      options.chapterSpecCanaryPreflight !== undefined
      || options.chapterSpecRuntimeDependenciesFactory !== undefined
      || options.writerContextRuntimeRootDir !== undefined
    ) {
      throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: formal dependencies cannot authorize LEGACY or SHADOW"), {
        code: "CONTRACT_EDGE_MISMATCH" as const,
      });
    }
    this.archiveStore = options.archiveStore ?? new NoopArchiveStore();
    this.runArchiveStore = options.runArchiveRootDir !== undefined
      ? createPipelineOwnedFsRunArchiveStoreV0(options.runArchiveRootDir)
      : new NoopRunArchiveStore();
    this.draftStore = options.draftStore;
    this.onFeedDog = options.onFeedDog;
    this.continuityAuditIntervalChapters =
      options.continuityAuditIntervalChapters
      ?? CONTINUITY_AUDIT_SCHEDULE_BOUNDS.defaultIntervalChapters;
    this.state = options.initialState ?? emptyState();
    this.sm = new PipelineStateMachine({
      bus: this.bus,
      bookId: this.bookId,
      initialChapter:
        options.initialChapter ?? options.initialState?.worldClock.currentChapter ?? 0,
    });
  }

  phase(): PipelinePhase {
    return this.sm.phase();
  }

  /** Pin the one length policy for this chapter cycle. Identical recovery
   * re-pins are idempotent; any conflicting policy fails closed. */
  pinLengthContract(input: unknown): LengthContract {
    const contract = assertSupportedLengthContract(input);
    if (this.lengthContract !== undefined) {
      if (!sameLengthContract(this.lengthContract, contract)) {
        throw new Error("Pipeline.pinLengthContract: conflicting contract for current chapter cycle");
      }
      return assertSupportedLengthContract(this.lengthContract);
    }
    this.lengthContract = contract;
    return assertSupportedLengthContract(contract);
  }

  currentLengthValidation(text: string | undefined = this.latestChapterText): PipelineLengthValidationSnapshot {
    if (this.lengthContract === undefined) {
      return Object.freeze({ coverage: "UNAVAILABLE", valid: false, reason: "NO_LENGTH_CONTRACT" });
    }
    if (text === undefined) {
      return Object.freeze({ coverage: "UNAVAILABLE", valid: false, reason: "NO_DRAFT_TEXT" });
    }
    return Object.freeze({ coverage: "AVAILABLE", ...validateLength(text, this.lengthContract) });
  }

  /** Last acceptance fence. Legacy/imported cycles without a pinned contract
   * remain inspectable as coverage-unavailable; live generated cycles pin one. */
  assertArtifactAcceptable(text?: string): PipelineLengthValidationSnapshot {
    const validation = this.currentLengthValidation(text);
    if (
      this.phase1Guardrail !== undefined
      && this.phase1Guardrail.emergencyContextReceipt !== undefined
      && validation.coverage === "AVAILABLE"
    ) {
      const lengthPolicy = {
        coverage: "AVAILABLE" as const,
        countingPolicyVersion: validation.contract.countingPolicyVersion,
        actualCount: validation.actualCount,
        minimumRequired: validation.contract.minAcceptable,
      };
      if (!validation.valid && validation.violation) {
        this.emitPhase1Guardrail({
          ...this.phase1Guardrail,
          lifecycleStatus: "BLOCKED",
          stage: this.sm.phase(),
          blocker: {
            code: "LENGTH_FAIL",
            reason: `draft length ${validation.actualCount} is below required minimum ${validation.contract.minAcceptable}`,
            actualCount: validation.actualCount,
            requiredMinimum: validation.contract.minAcceptable,
          },
          validatorCoverage: { ...this.phase1Guardrail.validatorCoverage, lengthPolicy },
        });
      } else {
        const { blocker: _previousBlocker, ...validatedBase } = this.phase1Guardrail;
        this.emitPhase1Guardrail({
          ...validatedBase,
          lifecycleStatus: "VALIDATED",
          stage: this.sm.phase(),
          validatorCoverage: { ...this.phase1Guardrail.validatorCoverage, lengthPolicy },
        });
      }
    }
    if (validation.coverage === "AVAILABLE" && !validation.valid && validation.violation) {
      throw new LengthValidationError({ ...validation, violation: validation.violation });
    }
    return validation;
  }

  private activeWriterContextLaunchBinding(
    chapter: number = this.chapter(),
  ): PipelineWriterContextBoundLaunchV0 | undefined {
    const runId = this.activeRunId?.trim();
    const bound = this.#writerContextBoundLaunch;
    if (
      !runId
      || bound === undefined
      || bound.runId !== runId
      || bound.chapter !== chapter
    ) return undefined;
    return bound;
  }

  private activeFormalCapabilityView(
    chapter: number = this.chapter(),
  ): PipelineActiveFormalCapabilityViewV0 | undefined {
    const bound = this.activeWriterContextLaunchBinding(chapter);
    if (
      bound?.mode !== "FORMAL_CANARY"
      || this.#chapterSpecRuntimeOwner === undefined
      || this.#writerContextRuntime === undefined
      || this.#writerContextArtifactPersistence === undefined
      || this.#writerContextFormalPersistence === undefined
    ) {
      return undefined;
    }
    return Object.freeze({
      runId: bound.runId,
      chapter,
      chapterSpecOwner: this.#chapterSpecRuntimeOwner,
      runtime: this.#writerContextRuntime,
      artifactPersistence: this.#writerContextArtifactPersistence,
      formalPersistence: this.#writerContextFormalPersistence,
    });
  }

  private clearFormalRunState(): void {
    this.#readyWriterContext = undefined;
    this.#formalAuditorContext = undefined;
    this.#formalReviserContext = undefined;
    this.#formalWriterDraft = undefined;
    this.#formalRecoveredChain = undefined;
  }

  private assertFormalDraftMutationAllowed(action: string): void {
    if (
      this.activeFormalCapabilityView() !== undefined
      && !this.#committedWriterArtifacts.has(this.chapter())
    ) {
      throw Object.assign(
        new Error(
          `CONTEXT_HASH_MISMATCH: Pipeline.${action} cannot mutate a nonterminal formal draft`,
        ),
        { code: "CONTEXT_HASH_MISMATCH" as const },
      );
    }
  }

  private assertFormalCommittedDraftCurrent(action: string): void {
    if (this.activeFormalCapabilityView() === undefined) return;
    const receipt = this.#committedWriterArtifacts.get(this.chapter());
    const draft = this.latestChapterText;
    if (
      receipt === undefined
      || receipt.status !== "COMMITTED"
      || typeof draft !== "string"
      || sha256Utf8(draft) !== receipt.draftContentHash
    ) {
      throw Object.assign(
        new Error(
          `CONTEXT_HASH_MISMATCH: Pipeline.${action} current draft does not match its verified formal COMMITTED receipt`,
        ),
        { code: "CONTEXT_HASH_MISMATCH" as const },
      );
    }
  }

  /**
   * p7-2-ad: is a scheduled continuity audit due? True once the current chapter
   * is at least `interval` chapters past the last valid continuity audit.
   */
  isContinuityAuditDue(): boolean {
    if (this._nextChapterCaDue || this.state.forceContinuityAuditNextChapter) {
      return true;
    }
    const lastValid = this.state.lastValidContinuityAuditChapter ?? 0;
    return this.chapter() - lastValid >= this.effectiveContinuityAuditInterval();
  }

  // ---------------------------------------------------------------------------
  // P7-3: sidecar + release gate state methods
  // ---------------------------------------------------------------------------

  preselectAuditDecision(action: string, token: CandidateToken): void {
    this.assertNoFrozenTransaction("preselectAuditDecision");
    this._pendingAuditDecision = { action, candidateToken: token, status: "pending" };
  }

  pendingAuditDecision() {
    return this._pendingAuditDecision;
  }

  setCurrentCandidateToken(token: CandidateToken): void {
    this.assertNoFrozenTransaction("setCurrentCandidateToken");
    this._currentCandidateToken = token;
    this.invalidateStaleCandidates(token);
  }

  currentCandidateToken(): CandidateToken | undefined {
    return this._currentCandidateToken;
  }

  invalidateStaleCandidates(currentToken: CandidateToken): void {
    this.assertNoFrozenTransaction("invalidateStaleCandidates");
    if (this._pendingAuditDecision
      && !candidateTokensMatch(this._pendingAuditDecision.candidateToken, currentToken)) {
      this._pendingAuditDecision = undefined;
    }
    if (this._caAttempt
      && !candidateTokensMatch(this._caAttempt.candidateToken, currentToken)) {
      this._caAttempt = { ...this._caAttempt, status: "stale" };
    }
  }

  caAttempt() {
    return this._caAttempt;
  }

  isNextChapterCaDue(): boolean {
    return this._nextChapterCaDue;
  }

  requestContinuityReauditForNextCandidate(): void {
    this.assertNoFrozenTransaction("requestContinuityReauditForNextCandidate");
    this.pendingContinuityAudit = undefined;
    this.pendingContinuityPreflightWarnings = [];
    this.pendingCpfMaskStatusUpdates = [];
    this.pendingContinuityFailure = undefined;
    this.pendingContinuityFailureCacheEntries = [];
    this.continuitySkipped = false;
    this.continuitySkipReason = undefined;
    this._pendingAuditDecision = undefined;
    this._caAttempt = undefined;
    this._currentCandidateToken = undefined;
    this._caWarnBlockOverridden = false;
    this._caUnavailableOverridden = false;
    this._forceContinuityReauditForNextCandidate = true;
  }

  consumeContinuityReauditRequest(): boolean {
    this.assertNoFrozenTransaction("consumeContinuityReauditRequest");
    const requested = this._forceContinuityReauditForNextCandidate;
    this._forceContinuityReauditForNextCandidate = false;
    return requested;
  }

  attachCaResult(result: {
    review: ContinuityAuditReview;
    token: CandidateToken;
  }): void {
    this.assertNoFrozenTransaction("attachCaResult");
    if (
      !this._currentCandidateToken
      || !candidateTokensMatch(result.token, this._currentCandidateToken)
    ) {
      return; // stale
    }
    this._caAttempt = {
      candidateToken: result.token,
      status: "attached",
      review: result.review,
    };
    if (this.pendingContinuityAudit?.reviewId === result.review.reviewId) {
      this.pendingContinuityAudit = result.review;
    }

    this.releasePendingDecisionOnCaPass(result.review, result.token);
  }

  requiresSecondConfirmation(): boolean {
    if (!this._caAttempt?.review || !this._pendingAuditDecision) return false;
    const review = this._caAttempt.review;
    if (review.status !== "blocked") return false;
    return isContinuitySettled(review)
      && this._pendingAuditDecision.status === "pending";
  }

  confirmPendingAfterCaSettle(token: CandidateToken): void {
    this.assertNoFrozenTransaction("confirmPendingAfterCaSettle");
    if (
      !this._pendingAuditDecision
      || !candidateTokensMatch(this._pendingAuditDecision.candidateToken, token)
    ) {
      throw new Error("Pipeline.confirmPendingAfterCaSettle: no matching pending decision");
    }
    this._pendingAuditDecision = { ...this._pendingAuditDecision, status: "released" };
    // warn/block accept resets consecutive pass counter (tracked at approve time)
    this._caWarnBlockOverridden = true;
  }

  overrideCaUnavailable(token: CandidateToken): void {
    this.assertNoFrozenTransaction("overrideCaUnavailable");
    if (
      !this._currentCandidateToken
      || !candidateTokensMatch(token, this._currentCandidateToken)
    ) {
      return;
    }
    // Release pending decision
    if (
      this._pendingAuditDecision
      && candidateTokensMatch(this._pendingAuditDecision.candidateToken, token)
    ) {
      this._pendingAuditDecision = { ...this._pendingAuditDecision, status: "released" };
    }
    // Do NOT write pass, do NOT increment/reset counter
    // Force next chapter CA due
    this._nextChapterCaDue = true;
    this._caUnavailableOverridden = true;
  }

  consecutiveCaPasses(): number {
    return this.state.consecutiveContinuityPasses ?? 0;
  }

  setContinuityInterval(intervalChapters: number): void {
    this.assertNoFrozenTransaction("setContinuityInterval");
    this.continuityAuditIntervalChapters =
      validateContinuityInterval(intervalChapters).value;
  }

  /** p7-2-ad: the chapter window a due continuity audit must cover. */
  continuityAuditWindow(): { from: number; to: number } {
    const lastValid = this.state.lastValidContinuityAuditChapter ?? 0;
    return { from: Math.max(1, lastValid + 1), to: this.chapter() };
  }

  private effectiveContinuityAuditIntervalFor(state: RuntimeState): number {
    return state.continuityIntervalOverride ?? this.continuityAuditIntervalChapters;
  }

  private effectiveContinuityAuditInterval(): number {
    return this.effectiveContinuityAuditIntervalFor(this.state);
  }

  private withContinuityPassOutcome(
    state: RuntimeState,
    passed: boolean,
    chapter: number,
  ): {
    readonly state: RuntimeState;
    readonly event?: Parameters<EventBus["emit"]>[0];
  } {
    if (!passed) {
      return {
        state: {
          ...state,
          consecutiveContinuityPasses: 0,
        },
      };
    }

    const consecutivePasses = (state.consecutiveContinuityPasses ?? 0) + 1;
    let next: RuntimeState = {
      ...state,
      consecutiveContinuityPasses: consecutivePasses,
    };
    const currentIntervalChapters = this.effectiveContinuityAuditIntervalFor(next);
    const maxIntervalChapters = CONTINUITY_AUDIT_SCHEDULE_BOUNDS.maxIntervalChapters;
    const hasPendingSuggestion = (next.continuityIntervalSuggestions ?? []).some(
      (suggestion) => suggestion.status === "pending",
    );
    if (
      consecutivePasses < CONTINUITY_INTERVAL_SUGGESTION_PASS_THRESHOLD
      || currentIntervalChapters >= maxIntervalChapters
      || hasPendingSuggestion
    ) {
      return { state: next };
    }

    const timestamp = nowIso();
    const suggestedIntervalChapters = Math.min(
      maxIntervalChapters,
      Math.max(currentIntervalChapters + 1, currentIntervalChapters * 2),
    );
    const suggestion = {
      id: genId("cis"),
      kind: "continuity_interval_suggestion" as const,
      status: "pending" as const,
      triggerPasses: consecutivePasses,
      currentIntervalChapters,
      suggestedIntervalChapters,
      createdAt: timestamp,
    };
    next = {
      ...next,
      continuityIntervalSuggestions: [
        ...(next.continuityIntervalSuggestions ?? []),
        suggestion,
      ],
    };
    return {
      state: next,
      event: {
        type: "continuity.intervalSuggestion",
        eventId: genId("cis_evt"),
        timestamp,
        bookId: this.bookId,
        chapter,
        suggestionId: suggestion.id,
        consecutivePasses,
        currentIntervalChapters,
        suggestedIntervalChapters,
      },
    };
  }

  async runContinuityGate(
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ): Promise<{ blocked: boolean }> {
    this.assertNoFrozenTransaction("runContinuityGate");
    const phase = this.sm.phase();
    // awaiting_decisions = first run; awaiting_continuity_acceptance = a retry
    // after a fail-closed/blocked gate (retryContinuityGate self-loops there).
    if (phase !== "awaiting_decisions" && phase !== "awaiting_continuity_acceptance") {
      throw new Error(
        `Pipeline.runContinuityGate: only allowed at awaiting_decisions or awaiting_continuity_acceptance, current phase is ${phase}`,
      );
    }

    const cycle = this.captureContinuityContinuationCycle();
    const chapterRange = this.continuityAuditWindow();
    // Audit the CANDIDATE truth (current state + the pending chapter proposal),
    // not last-committed state — otherwise chapter N's own proposed continuity
    // changes are invisible to the gate even though approve() will then mark the
    // window audited through N.
    const auditState = this.pendingProposal
      ? applyDelta(this.state, this.pendingProposal.jsonDelta)
      : this.state;
    const displayedPreflightWarnings =
      this.prepareContinuityPreflightWarnings(preflightWarnings);
    const input = buildContinuityAuditorInput(auditState, chapterRange, {
      preflightWarnings: displayedPreflightWarnings,
      recalledFacts: this.recentLongRangeContinuityFacts(chapterRange.from),
      codex: this.codexEntries(),
    }, this.narrativeReadModelFor(auditState));
    const attemptedModelTrace = this.continuityAttemptModelTrace();

    try {
      const review = (await this.invokeAgent(
        "auditor-consistency",
        "auditing",
        input,
        signal,
      )) as ContinuityAuditReview;
      // Approve may have completed (stale) or frozen while the agent ran.
      if (!this.continuityContinuationCycleCurrent(cycle)) {
        return { blocked: false };
      }
      this.assertNoFrozenTransaction("runContinuityGate");
      this.pendingContinuityAudit = review;
      this.pendingContinuityPreflightWarnings = [...displayedPreflightWarnings];
      this.pendingContinuityFailure = undefined;
      this.continuitySkipped = false;
      this.continuitySkipReason = undefined;
      if (continuityBlockingIssues(review).length > 0) {
        this.sm.transitionTo("awaiting_continuity_acceptance", "auto");
        return { blocked: true };
      }
      return { blocked: false };
    } catch (e) {
      if (!this.continuityContinuationCycleCurrent(cycle)) {
        return { blocked: false };
      }
      // Frozen → throw with zero writes. Do not regex error messages
      // (providers may say "model frozen").
      this.assertNoFrozenTransaction("runContinuityGate");
      const failureClass = continuityFailureClass(e);
      const reason = errorMessage(e);
      this.pendingContinuityAudit = undefined;
      this.pendingContinuityPreflightWarnings = [];
      this.pendingContinuityFailureCacheEntries.push(
        buildClosedContinuityCacheEntry({
          chapterRange,
          outcome: "failed",
          failureClass,
          ...(reason !== undefined ? { reason } : {}),
          modelTrace: attemptedModelTrace,
        }),
      );
      this.pendingContinuityFailure = {
        failureClass,
        ...(reason !== undefined ? { reason } : {}),
        chapterRange,
        modelTrace: attemptedModelTrace,
      };
      this.continuitySkipped = false;
      this.continuitySkipReason = undefined;
      this.sm.transitionTo("awaiting_continuity_acceptance", "auto");
      return { blocked: true };
    }
  }

  async runContinuitySidecar(
    token: CandidateToken,
    preflightWarnings: StoryConflictWarning[],
    signal?: AbortSignal,
  ): Promise<{ attached: boolean }> {
    this.assertNoFrozenTransaction("runContinuitySidecar");
    // 1. Record CA attempt as running
    this._caAttempt = { candidateToken: token, status: "running" };
    const cycle = this.captureContinuityContinuationCycle(token);

    const chapterRange = this.continuityAuditWindow();
    const auditState = this.pendingProposal
      ? applyDelta(this.state, this.pendingProposal.jsonDelta)
      : this.state;
    const displayedPreflightWarnings =
      this.prepareContinuityPreflightWarnings(preflightWarnings);
    const input = buildContinuityAuditorInput(auditState, chapterRange, {
      preflightWarnings: displayedPreflightWarnings,
      recalledFacts: this.recentLongRangeContinuityFacts(chapterRange.from),
      codex: this.codexEntries(),
    }, this.narrativeReadModelFor(auditState));

    try {
      const review = (await this.invokeAgent(
        "auditor-consistency",
        "auditing",
        input,
        signal,
      )) as ContinuityAuditReview;

      if (!this.continuityContinuationCycleCurrent(cycle)) {
        return { attached: false };
      }
      this.assertNoFrozenTransaction("runContinuitySidecar");

      // 2. Check if token is still current before attaching
      if (!this._currentCandidateToken) {
        this._caAttempt = undefined;
        this.pendingCpfMaskStatusUpdates = [];
        return { attached: false };
      }
      if (!candidateTokensMatch(token, this._currentCandidateToken)) {
        this._caAttempt = { candidateToken: token, status: "stale" };
        this.pendingCpfMaskStatusUpdates = [];
        return { attached: false };
      }

      // 3. Attach review to the attempt
      this._caAttempt = {
        candidateToken: token,
        status: "attached",
        review,
      };
      this.releasePendingDecisionOnCaPass(review, token);

      // 4. Store preflight warnings for cache entry (but don't project into CA)
      this.pendingContinuityPreflightWarnings = [...displayedPreflightWarnings];
      this.pendingContinuityFailure = undefined;
      this.continuitySkipped = false;
      this.continuitySkipReason = undefined;
      // A fresh attach is the authoritative CA verdict for the current
      // candidate: blocking issues park at the gate; a clean review must also
      // CLEAR any stale blocked review left pending by an earlier attach,
      // otherwise continuitySettled() keeps reading the outdated block.
      this.pendingContinuityAudit =
        continuityBlockingIssues(review).length > 0 ? review : undefined;

      return { attached: true };
    } catch (e) {
      if (!this.continuityContinuationCycleCurrent(cycle)) {
        return { attached: false };
      }
      this.assertNoFrozenTransaction("runContinuitySidecar");
      if (!this._currentCandidateToken) {
        this._caAttempt = undefined;
        this.pendingCpfMaskStatusUpdates = [];
        return { attached: false };
      }
      if (!candidateTokensMatch(token, this._currentCandidateToken)) {
        this._caAttempt = { candidateToken: token, status: "stale" };
        this.pendingCpfMaskStatusUpdates = [];
        return { attached: false };
      }
      // Fail-closed: record failure but still bound to token
      const failureClass = continuityFailureClass(e);
      const reason = errorMessage(e);
      this.pendingContinuityFailureCacheEntries.push(
        buildClosedContinuityCacheEntry({
          chapterRange,
          outcome: "failed",
          failureClass,
          ...(reason !== undefined ? { reason } : {}),
          modelTrace: this.continuityAttemptModelTrace(),
        }),
      );
      this.pendingContinuityAudit = undefined;
      this.pendingContinuityPreflightWarnings = [];
      this.pendingCpfMaskStatusUpdates = [];
      this.pendingContinuityFailure = {
        failureClass,
        ...(reason !== undefined ? { reason } : {}),
        chapterRange,
        modelTrace: this.continuityAttemptModelTrace(),
      };
      this.continuitySkipped = false;
      this.continuitySkipReason = undefined;
      this._caAttempt = { candidateToken: token, status: "stale" };
      return { attached: false };
    }
  }

  continuitySettled(): boolean {
    if (this.pendingContinuityFailure !== undefined) {
      return this.continuitySkipped;
    }
    if (this.pendingContinuityAudit !== undefined) {
      return isContinuitySettled(this.pendingContinuityAudit);
    }
    if (this._caAttempt?.status === "attached" && this._caAttempt.review !== undefined) {
      return isContinuitySettled(this._caAttempt.review);
    }
    if (!this.isContinuityAuditDue()) {
      return true;
    }
    return false;
  }

  /** Read-only accessor for the attached CA review (if any). */
  attachedCaReview():
    | { candidateToken: CandidateToken; review: ContinuityAuditReview }
    | undefined {
    if (this._caAttempt?.status === "attached" && this._caAttempt.review) {
      return {
        candidateToken: this._caAttempt.candidateToken,
        review: this._caAttempt.review,
      };
    }
    return undefined;
  }

  acceptContinuityIssue(issueId: string, note?: string, decidedBy = "user"): void {
    void decidedBy;
    this.assertNoFrozenTransaction("acceptContinuityIssue");
    if (!this.pendingContinuityAudit) {
      throw new Error("Pipeline.acceptContinuityIssue: no pending continuity audit");
    }
    const issue = continuityBlockingIssues(this.pendingContinuityAudit).find(
      (i) => i.id === issueId,
    );
    if (!issue) {
      throw new Error(`Pipeline.acceptContinuityIssue: no blocking continuity issue ${issueId}`);
    }
    // Idempotent: re-accepting an already-accepted issue must not append a
    // duplicate acceptance record into the persisted review.
    if (this.pendingContinuityAudit.acceptances.some((a) => a.issueId === issueId)) {
      return;
    }
    this.pendingContinuityAudit = {
      ...this.pendingContinuityAudit,
      acceptances: [
        ...this.pendingContinuityAudit.acceptances,
        {
          issueId,
          decision: "accepted",
          ...(note !== undefined ? { userNote: note } : {}),
          acceptedAtChapter: this.chapter(),
          createdAt: nowIso(),
        },
      ],
    };
    this.syncSidecarReviewFromPendingContinuityAudit();
  }

  /**
   * Record or revoke a user "采纳本章" (accept-new) decision for a flagged
   * story conflict. accept-new is validated against the pending proposal and
   * committed in approve(); revoke only removes a pending decision and is a
   * no-op for unknown/stale warning IDs.
   */
  resolveStoryConflict(warningId: string, action: "accept-new" | "revoke"): void {
    this.assertNoFrozenTransaction("resolveStoryConflict");
    if (this.sm.phase() !== "awaiting_decisions") {
      throw new Error(
        `Pipeline.resolveStoryConflict: only at awaiting_decisions, current phase is ${this.sm.phase()}`,
      );
    }
    if (action === "revoke") {
      this.pendingStoryConflictDecisions = this.pendingStoryConflictDecisions.filter(
        (d) => d.warningId !== warningId,
      );
      return;
    }
    const warnings = this.pendingProposal?.storyConflictWarnings ?? [];
    if (!warnings.some((w) => w.id === warningId)) {
      throw new Error(`Pipeline.resolveStoryConflict: no such story conflict warning ${warningId}`);
    }
    this.pendingStoryConflictDecisions = [
      ...this.pendingStoryConflictDecisions.filter((d) => d.warningId !== warningId),
      { warningId, action },
    ];
  }

  snapshotStoryConflictDecisions(): ReadonlyArray<{ warningId: string; action: "accept-new" }> {
    return this.pendingStoryConflictDecisions.map((d) => ({ ...d }));
  }

  rehydrateStoryConflictDecisions(
    decisions: ReadonlyArray<{ warningId: string; action: "accept-new" }>,
  ): void {
    this.assertNoFrozenTransaction("rehydrateStoryConflictDecisions");
    this.pendingStoryConflictDecisions = decisions.map((d) => ({ ...d }));
  }

  currentStoryConflictWarnings(): ReadonlyArray<StoryConflictWarning> {
    return [...(this.pendingProposal?.storyConflictWarnings ?? [])];
  }

  /**
   * Undo a prior acceptContinuityIssue before the gate is approved — the author
   * accepted a risk by mistake and wants to reconsider. Removing the acceptance
   * un-settles the review (the issue blocks again). No-op if the issue was never
   * accepted; idempotent like acceptContinuityIssue.
   */
  revokeContinuityAcceptance(issueId: string, decidedBy = "user"): void {
    void decidedBy;
    this.assertNoFrozenTransaction("revokeContinuityAcceptance");
    if (!this.pendingContinuityAudit) {
      throw new Error("Pipeline.revokeContinuityAcceptance: no pending continuity audit");
    }
    const acceptances = this.pendingContinuityAudit.acceptances.filter(
      (a) => a.issueId !== issueId,
    );
    if (acceptances.length === this.pendingContinuityAudit.acceptances.length) {
      return; // issue was not accepted — nothing to revoke
    }
    this.pendingContinuityAudit = {
      ...this.pendingContinuityAudit,
      acceptances,
    };
    this.syncSidecarReviewFromPendingContinuityAudit();
  }

  acceptAllWarnContinuity(decidedBy = "user"): void {
    this.assertNoFrozenTransaction("acceptAllWarnContinuity");
    if (!this.pendingContinuityAudit) {
      throw new Error("Pipeline.acceptAllWarnContinuity: no pending continuity audit");
    }
    const warnIssues = continuityBlockingIssues(this.pendingContinuityAudit).filter(
      (i) => i.severity === "warn",
    );
    for (const issue of warnIssues) {
      this.acceptContinuityIssue(issue.id, undefined, decidedBy);
    }
  }

  skipContinuityGateOnce(reason: string, decidedBy = "user"): void {
    void decidedBy;
    this.assertNoFrozenTransaction("skipContinuityGateOnce");
    if (!this.pendingContinuityFailure) {
      throw new Error("Pipeline.skipContinuityGateOnce: no pending continuity failure");
    }
    this.continuitySkipped = true;
    this.continuitySkipReason = reason;
    this.overrideCurrentSidecarUnavailableIfNeeded();
  }

  acceptContinuityIntervalSuggestion(id: string, decidedBy = "user"): RuntimeState {
    void decidedBy;
    return this.setContinuityIntervalSuggestionStatus(id, "accepted");
  }

  dismissContinuityIntervalSuggestion(id: string, decidedBy = "user"): RuntimeState {
    void decidedBy;
    return this.setContinuityIntervalSuggestionStatus(id, "dismissed");
  }

  retryContinuityGate(): void {
    this.assertNoFrozenTransaction("retryContinuityGate");
    const phase = this.sm.phase();
    const sidecarGateActive = this._caAttempt !== undefined;
    if (phase === "awaiting_decisions" && this.hasPendingContinuityGate() && !sidecarGateActive) {
      this.parkAtContinuityAcceptance();
    } else if (phase !== "awaiting_decisions") {
      this.sm.transitionTo("awaiting_continuity_acceptance", "user-invoke");
    }
    this.pendingContinuityAudit = undefined;
    this.pendingContinuityPreflightWarnings = [];
    this.pendingCpfMaskStatusUpdates = [];
    this.pendingContinuityFailure = undefined;
    this.continuitySkipped = false;
    this.continuitySkipReason = undefined;
    this.clearSidecarAttemptState();
  }

  ensureContinuityGateParked(): void {
    this.assertNoFrozenTransaction("ensureContinuityGateParked");
    if (!this.hasPendingContinuityGate()) return;
    this.parkAtContinuityAcceptance();
  }

  private setContinuityIntervalSuggestionStatus(
    id: string,
    status: "accepted" | "dismissed",
  ): RuntimeState {
    const suggestions = this.state.continuityIntervalSuggestions ?? [];
    const target = suggestions.find((suggestion) => suggestion.id === id);
    if (!target) {
      throw new Error(`Pipeline.setContinuityIntervalSuggestionStatus: no suggestion ${id}`);
    }
    if (target.status !== "pending") {
      throw new Error(
        `Pipeline.setContinuityIntervalSuggestionStatus: suggestion ${id} is ${target.status}`,
      );
    }
    const decidedAt = nowIso();
    const next: RuntimeState = {
      ...this.state,
      ...(status === "accepted"
        ? {
          continuityIntervalOverride: validateContinuityInterval(
            target.suggestedIntervalChapters,
          ).value,
        }
        : {}),
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: suggestions.map((suggestion) =>
        suggestion.id === id
          ? { ...suggestion, status, decidedAt }
          : suggestion
      ),
    };
    return this.persistRuntimeState(next);
  }

  private persistRuntimeState(next: RuntimeState): RuntimeState {
    this.assertNoFrozenTransaction("persistRuntimeState");
    const chapterNumber = this.chapter();
    const existing = this.snapshotStore.get(chapterNumber);
    // Truth-only re-persist (interval accept / pass counter / taste re-persist).
    // Prefer optional atomic commitTruthOnly when the store implements it
    // (FileSystemSnapshotStore). Legacy / test stores without the method fall
    // back to the previous carry-forward full commit payload (#104961).
    // Pipeline memory flips only after durable success.
    if (typeof this.snapshotStore.commitTruthOnly === "function") {
      this.snapshotStore.commitTruthOnly({
        chapter: chapterNumber,
        truth: next,
        ...(existing !== undefined ? { base: existing } : {}),
      });
    } else {
      this.snapshotStore.commit({
        chapter: chapterNumber,
        ...(existing?.title !== undefined ? { title: existing.title } : {}),
        text: existing?.text ?? "",
        truth: next,
        candidates: existing?.candidates,
        traces: existing?.traces ?? [],
        committedAt: existing?.committedAt ?? nowIso(),
        promptVersions: existing?.promptVersions ?? {},
      });
    }
    this.state = next;
    return next;
  }

  /**
   * P7-1: run a single agent once, outside the chapter state machine.
   * Used by the orchestrator IPC handler. Reuses this pipeline's registry,
   * router, runtime, bus and bookId; never reads or transitions phase.
   */
  async dispatchStandalone(req: AgentDispatchRequest): Promise<unknown> {
    this.assertNoFrozenTransaction("dispatchStandalone");
    // Host readiness (live), then original Codex forensic check.
    this.generationReadinessGuard?.();
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    const requestedChapter = req.chapter ?? (
      typeof req.input === "object"
      && req.input !== null
      && typeof (req.input as { readonly chapterNumber?: unknown }).chapterNumber === "number"
        ? (req.input as { readonly chapterNumber: number }).chapterNumber
        : undefined
    );
    const dispatchInput = req.agent === "planner"
      ? this.enrichPlannerInputWithCodex(req.input, requestedChapter)
      : req.agent === "auditor"
        ? this.enrichAuditorInputWithCodex(req.input)
        : req.input;
    const dispatchRequest = {
      ...req,
      input: dispatchInput,
    };
    return dispatchAgent(
      {
        registry: this.registry,
        router: this.router,
        runtime: this.runtime,
        bus: this.bus,
        bookId: this.bookId,
      },
      dispatchRequest,
    );
  }

  chapter(): number {
    return this.sm.chapter();
  }

  runtimeState(): RuntimeState {
    return this.state;
  }

  setOutlineDocument(doc: OutlineDocument | undefined): void {
    this.outlineDocument = doc;
  }

  private codexEntries(): readonly CodexEntry[] {
    return this.codexStore?.list() ?? [];
  }

  private narrativeReadModelFor(state: RuntimeState): NarrativeReadModel {
    if (!this.codexStore) {
      throw new Error(
        "Pipeline.narrativeReadModelFor: CodexStore unavailable",
      );
    }
    return buildNarrativeReadModel({
      state,
      codexEntries: this.codexStore.list(),
      ...(this.outlineDocument
        ? { outlineDocument: this.outlineDocument }
        : {}),
    });
  }

  /**
   * PM-5a: apply an out-of-band decision delta (from the orchestrator chat's
   * recordDecision tool) and persist it immediately. Unlike chapter approve,
   * this fires mid-session on user consent — the decision must survive even if
   * no chapter is approved this session (cross-session recall is the point).
   * Updates in-memory truth, commits a snapshot at the current chapter for
   * durability (preserving any existing chapter text/candidates/traces), and
   * emits one decision.lifecycle event per recorded/status-changed decision.
   */
  applyDecisionDelta(delta: RuntimeStateDelta): RuntimeState {
    this.assertNoFrozenTransaction("applyDecisionDelta");
    const next = applyDelta(this.state, delta);
    this.state = next;
    const chapterNumber = this.chapter();
    const existing = this.snapshotStore.get(chapterNumber);
    this.snapshotStore.commit({
      chapter: chapterNumber,
      text: existing?.text ?? "",
      truth: next,
      candidates: existing?.candidates,
      traces: existing?.traces ?? [],
      committedAt: nowIso(),
      promptVersions: {},
    });
    for (const d of delta.decisionOps?.upsert ?? []) {
      this.bus.emit({
        type: "decision.lifecycle",
        eventId: genId("dec"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        decisionId: d.id,
        text: d.text,
        kind: d.kind,
        action: "recorded",
        actor: "orchestrator",
      });
    }
    for (const s of delta.decisionOps?.setStatus ?? []) {
      const d = next.decisions.find((x) => x.id === s.id);
      this.bus.emit({
        type: "decision.lifecycle",
        eventId: genId("dec"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        decisionId: s.id,
        text: d?.text ?? "",
        kind: d?.kind ?? "process",
        action: s.status === "superseded" ? "superseded" : "retracted",
        actor: "orchestrator",
      });
    }
    return next;
  }

  /**
   * PM-5b: apply an out-of-band taste-rule delta (recordTaste / seeding) and
   * persist it immediately — mirrors applyDecisionDelta.
   */
  applyTasteDelta(delta: RuntimeStateDelta): RuntimeState {
    this.assertNoFrozenTransaction("applyTasteDelta");
    const next = applyDelta(this.state, delta);
    this.state = next;
    const chapterNumber = this.chapter();
    const existing = this.snapshotStore.get(chapterNumber);
    this.snapshotStore.commit({
      chapter: chapterNumber,
      text: existing?.text ?? "",
      truth: next,
      candidates: existing?.candidates,
      traces: existing?.traces ?? [],
      committedAt: nowIso(),
      promptVersions: {},
    });
    for (const t of delta.tasteRuleOps?.upsert ?? []) {
      this.bus.emit({
        type: "taste.lifecycle",
        eventId: genId("taste"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        tasteRuleId: t.id,
        text: t.text,
        category: t.category,
        action: t.source === "seeded" ? "seeded" : "recorded",
        actor: "orchestrator",
      });
    }
    for (const s of delta.tasteRuleOps?.setStatus ?? []) {
      const t = next.tasteRules.find((x) => x.id === s.id);
      this.bus.emit({
        type: "taste.lifecycle",
        eventId: genId("taste"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        tasteRuleId: s.id,
        text: t?.text ?? "",
        category: t?.category ?? "ai-tell",
        action: "retracted",
        actor: "orchestrator",
      });
    }
    return next;
  }

  applyStagedOutlineDelta(delta: RuntimeStateDelta): RuntimeState {
    this.assertNoFrozenTransaction("applyStagedOutlineDelta");
    const next = applyDelta(this.state, delta);
    this.state = next;
    const chapterNumber = this.chapter();
    const existing = this.snapshotStore.get(chapterNumber);
    this.snapshotStore.commit({
      chapter: chapterNumber,
      text: existing?.text ?? "",
      truth: next,
      candidates: existing?.candidates,
      traces: existing?.traces ?? [],
      committedAt: nowIso(),
      promptVersions: {},
    });
    return next;
  }

  /**
   * p7-2-ad Ship 5: apply Curator keyword-proposal deltas immediately. Mirrors
   * applyDecisionDelta/applyTasteDelta persistence, but emits no lifecycle
   * event because the contracts package has no keyword-proposal event yet.
   */
  applyKeywordProposalDelta(delta: RuntimeStateDelta): RuntimeState {
    this.assertNoFrozenTransaction("applyKeywordProposalDelta");
    const next = applyDelta(this.state, delta);
    this.state = next;
    const chapterNumber = this.chapter();
    const existing = this.snapshotStore.get(chapterNumber);
    this.snapshotStore.commit({
      chapter: chapterNumber,
      text: existing?.text ?? "",
      truth: next,
      candidates: existing?.candidates,
      traces: existing?.traces ?? [],
      committedAt: nowIso(),
      promptVersions: {},
    });
    return next;
  }

  runCurator(): PredicateKeywordProposal[] {
    this.assertNoFrozenTransaction("runCurator");
    const cache = this.state.continuityAuditCache ?? [];
    const unparsedCache = cache.filter((entry) =>
      (entry.curatorParseStatus ?? "unparsed") === "unparsed",
    );
    if (unparsedCache.length === 0) return [];

    const reviewIds = new Set(
      cache
        .map((entry) => entry.reviewId)
        .filter((reviewId): reviewId is string => reviewId !== undefined),
    );
    const reviews = (this.state.continuityAuditReviews ?? []).filter((review) =>
      reviewIds.has(review.reviewId),
    );
    const allGenerated = Curator.generateProposals(Curator.parse(reviews, cache));
    const existingById = new Map(
      (this.state.predicateKeywordProposals ?? []).map((proposal) => [
        proposal.id,
        proposal,
      ]),
    );
    const proposals = allGenerated.filter((proposal) => {
      const existing = existingById.get(proposal.id);
      return existing === undefined || existing.status === "proposed";
    });
    const generatedIssueProposalIds = new Map<string, Set<string>>();
    for (const proposal of allGenerated) {
      for (const example of proposal.examples) {
        const key = curatorIssueKey(example.reviewId, example.issueId);
        const ids = generatedIssueProposalIds.get(key) ?? new Set<string>();
        ids.add(proposal.id);
        generatedIssueProposalIds.set(key, ids);
      }
    }
    const reviewById = new Map(reviews.map((review) => [review.reviewId, review]));
    const cacheStatusUpdates = unparsedCache.flatMap((entry) => {
      const review = entry.reviewId ? reviewById.get(entry.reviewId) : undefined;
      if (!review) {
        return [{
          cacheId: entry.cacheId,
          status: "parsed" as const,
          proposalIds: [] as string[],
        }];
      }
      // Task 1.1: predicate_signal_gap removed from issue kind enum; Task 3.4
      // will introduce a new curator source. Until then no issues feed the
      // curator, so issueKeys is always empty and every cache entry marks parsed.
      const accepted = new Set(review.acceptances.map((a) => a.issueId));
      void accepted;
      const issueKeys: string[] = [];
      if (issueKeys.length === 0) {
        return [{
          cacheId: entry.cacheId,
          status: "parsed" as const,
          proposalIds: [] as string[],
        }];
      }
      if (!issueKeys.every((key) => generatedIssueProposalIds.has(key))) {
        return [];
      }
      const proposalIds = [
        ...new Set(issueKeys.flatMap((key) => [...(generatedIssueProposalIds.get(key) ?? [])])),
      ];
      return [{
        cacheId: entry.cacheId,
        status: "parsed" as const,
        proposalIds,
      }];
    });
    if (proposals.length === 0 && cacheStatusUpdates.length === 0) return [];

    this.applyKeywordProposalDelta({
      chapter: this.chapter(),
      summaryAppends: [],
      summaryConsolidations: [],
      predicateKeywordProposalOps: {
        upsert: proposals,
        setStatus: [],
      },
      continuityAuditCacheOps: {
        upsert: [],
        setCuratorStatus: cacheStatusUpdates,
      },
      notes: [],
    });
    return proposals;
  }

  setKeywordProposalStatus(
    id: string,
    status: PredicateKeywordProposalStatus,
    decidedBy = "user",
  ): RuntimeState {
    this.assertNoFrozenTransaction("setKeywordProposalStatus");
    void decidedBy;
    if (!(this.state.predicateKeywordProposals ?? []).some((proposal) => proposal.id === id)) {
      throw new Error(`Pipeline.setKeywordProposalStatus: no keyword proposal ${id}`);
    }
    return this.applyKeywordProposalDelta({
      chapter: this.chapter(),
      summaryAppends: [],
      summaryConsolidations: [],
      predicateKeywordProposalOps: {
        upsert: [],
        setStatus: [{ id, status }],
      },
      notes: [],
    });
  }

  /** Mark a staged outline consumed in-memory only (no snapshot commit). The
   * consumed status persists when the chapter's snapshot commits at approve();
   * an aborted run therefore leaves it "staged" and re-claimable. */
  markStagedOutlineConsumed(chapter: number): void {
    this.assertNoFrozenTransaction("markStagedOutlineConsumed");
    this.state = applyDelta(this.state, {
      chapter,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      stagedOutlineOps: {
        upsert: [],
        setStatus: [{ chapter, status: "consumed" }],
      },
    });
  }

  get eventBus(): EventBus {
    return this.bus;
  }

  latestPhase1GuardrailSnapshot(): Phase1GuardrailSnapshot | undefined {
    return this.phase1Guardrail === undefined
      ? undefined
      : freezePhase1GuardrailSnapshot(this.phase1Guardrail);
  }

  rehydratePhase1GuardrailSnapshot(snapshot: Phase1GuardrailSnapshot): void {
    const frozen = freezePhase1GuardrailSnapshot(snapshot);
    if (frozen.chapter !== this.chapter()) {
      throw new Error(
        `Pipeline.rehydratePhase1GuardrailSnapshot: chapter ${frozen.chapter} does not match ${this.chapter()}`,
      );
    }
    if (this.activeRunId !== null && frozen.runId !== this.activeRunId) {
      throw new Error(
        `Pipeline.rehydratePhase1GuardrailSnapshot: run ${frozen.runId} does not match ${this.activeRunId}`,
      );
    }
    this.phase1Guardrail = frozen;
  }

  private emitPhase1Guardrail(snapshot: Phase1GuardrailSnapshot): void {
    const frozen = freezePhase1GuardrailSnapshot(snapshot);
    this.phase1Guardrail = frozen;
    this.bus.emit({
      type: "pipeline.phase1Guardrail",
      eventId: genId("p1g"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: frozen.chapter,
      snapshot: frozen,
    } satisfies PipelinePhase1GuardrailEvent);
  }

  private emitWriterContextLaunchTelemetry(record: WriterContextLaunchTelemetryV0): void {
    if (this.#writerContextLaunchTelemetry.accept(record) === "IDEMPOTENT") return;
    this.bus.emit({
      type: "pipeline.writerContextLaunchTelemetry",
      eventId: genId("wcl"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: record.chapter,
      telemetry: record,
    } satisfies PipelineWriterContextLaunchTelemetryEvent);
  }

  private prepareWriterContextLaunch(chapter: number): void {
    const runId = this.activeRunId?.trim();
    if (!runId) {
      if (this.#writerContextHostLaunchMode === "LEGACY") return;
      throw Object.assign(new Error(`${this.#writerContextHostLaunchMode} requires an active run before chapter launch`), {
        code: "INCOMPLETE_CONTEXT_CONTRACT" as const,
      });
    }
    const retained = this.#writerContextBoundLaunch;
    if (retained === undefined || retained.runId !== runId) {
      throw Object.assign(new Error("INCOMPLETE_CONTEXT_CONTRACT: active run has no exact Writer-context launch binding"), {
        code: "INCOMPLETE_CONTEXT_CONTRACT" as const,
      });
    }
    if (retained.chapter !== null && retained.chapter !== chapter) {
      throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: active run launch binding belongs to a different chapter"), {
        code: "CONTRACT_EDGE_MISMATCH" as const,
      });
    }
    const bound = retained.chapter === chapter
      ? retained
      : Object.freeze({ ...retained, chapter });
    this.#writerContextBoundLaunch = bound;
    const launchMode = bound.mode;
    this.emitWriterContextLaunchTelemetry(buildWriterContextLaunchTelemetryV0({
      schemaVersion: "writer-context-launch-telemetry-v0",
      runId,
      bookId: this.bookId,
      chapter,
      stage: "LAUNCH",
      mode: launchMode,
      launchConfigHash: sha256CanonicalJson({
        schemaVersion: "writer-context-launch-config-v0",
        mode: launchMode,
      }),
    }));
    if (launchMode !== "FORMAL_CANARY") return;

    const preflight = this.#chapterSpecCanaryPreflight;
    if (preflight === undefined) {
      pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal canary ChapterSpec preflight is unavailable");
    }
    const request = Object.freeze({ bookId: this.bookId, chapterNumber: chapter });
    const planningCatalog = pipelineChapterSpecParse(
      preflight.pinPlanningCatalog(request),
      PlanningCatalogSnapshotV0Schema,
      "formal canary planning catalog",
    );
    const validationSupportRegistry = pipelineChapterSpecParse(
      preflight.pinValidationSupportRegistry(request),
      ValidationSupportRegistryEnvelopeV0Schema,
      "formal canary validation support registry",
    );
    const eligibility = assessWriterContextFormalCanaryEligibilityV0({
      codexEntries: this.codexEntries(),
      outlineCodexEntryIds: this.outlineCodexEntryIdsForChapter(chapter),
      planningCatalog,
      validationSupportRegistry,
    });
    this.emitWriterContextLaunchTelemetry(buildWriterContextFormalCanaryPreflightTelemetryV0({
      runId,
      bookId: this.bookId,
      chapter,
      eligibility,
    }));
    if (!eligibility.eligible) {
      const blocker = eligibility.blocker!;
      // Spec §12: identity/hash mismatch vs unsupported canon constraint.
      // Registry envelope hash drift is CONTEXT_HASH_MISMATCH (not a universe gate).
      const code = blocker.code === "CONTEXT_HASH_MISMATCH"
        || blocker.code === "STALE_CONTEXT"
        ? blocker.code
        : "UNSUPPORTED_CANON_CONSTRAINT";
      throw Object.assign(new Error(`${code}: ${blocker.detail}`), {
        code,
        blocker,
      });
    }
    this.#installWriterContextFormalRuntime?.(Object.freeze({
      planningCatalog: eligibility.planningCatalog,
      validationSupportRegistry: eligibility.validationSupportRegistry,
      planningCatalogHash: eligibility.planningCatalogHash,
      validationSupportHash: eligibility.validationSupportHash,
    }));
    if (this.activeFormalCapabilityView(chapter) === undefined) {
      pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Formal canary runtime installation did not complete");
    }
  }

  /**
   * Open the SHADOW isolation observation window.
   *
   * Every boundary is bound to state the Pipeline actually owns and re-read
   * when the window closes, so a net change is reported as an observed write.
   * Nothing here can declare a boundary clean: a boundary that is never bound
   * stays UNOBSERVED and the gate rejects it.
   *
   * The window spans `plan()` — planner invocation included — which is the
   * span in which a SHADOW run could plausibly accept a ChapterSpec, mint
   * authority, or publish. It does not attest to the rest of the run.
   */
  private openShadowIsolationWindowV0(chapter: number): ShadowIsolationProbeV0 {
    const probe = createShadowIsolationProbeV0();
    const fingerprint = (value: unknown): string => safeStringify(value);
    probe.watch("CHAPTER_SPEC_ACCEPTANCE", "pipeline-chapter-spec-receipts", () => fingerprint({
      pending: this.pendingChapterSpecReceipt ?? null,
      accepted: this.#chapterSpecRuntimeOwner?.acceptedReceiptForChapter(chapter) ?? null,
    }));
    probe.watch("READY_MANIFEST", "pipeline-ready-writer-context", () => fingerprint({
      readyWriterContext: this.#readyWriterContext ?? null,
      writerContextRuntimeInstalled: this.#writerContextRuntime !== undefined,
    }));
    probe.watch("ARCHIVE", "pipeline-archive-store-index", () =>
      fingerprint(this.archiveStore.list()));
    probe.watch("AUTHORITY_MINT", "pipeline-formal-authority-handles", () => fingerprint({
      formalPersistenceInstalled: this.#writerContextFormalPersistence !== undefined,
      artifactPersistenceInstalled: this.#writerContextArtifactPersistence !== undefined,
      formalCapability: this.activeFormalCapabilityView(chapter) !== undefined,
    }));
    probe.watch("RUN_STATE", "pipeline-runtime-state", () => fingerprint(this.state));
    return probe;
  }

  /**
   * Legacy Composer compile inputs for this chapter — the same values
   * `compose()` would hand ComposerAgent, so the legacy side of the dual run
   * hashes the real chain rather than an empty stand-in.
   */
  private liveShadowLegacyComposerInputV0(
    chapter: number,
    plannerOutput: unknown,
  ): ShadowLegacyComposerInputV0 {
    const enriched = this.enrichComposerInputWithCodex({
      plan: this.shadowLegacyPlanFromPlannerOutputV0(chapter, plannerOutput),
    });
    const source = enriched as {
      readonly plan: ShadowLegacyComposerInputV0["plan"];
      readonly codex?: readonly CodexEntry[];
      readonly readModel?: NarrativeReadModel;
      readonly outlineCodexEntryIds?: readonly string[];
      readonly codexSelectIds?: readonly string[];
      readonly recentChapterCount?: number;
      readonly totalContextBudgetTokens?: number;
    };
    return {
      state: this.state,
      plan: source.plan,
      atChapter: chapter,
      codex: source.codex ?? [...this.codexEntries()],
      readModel: source.readModel ?? this.narrativeReadModelFor(this.state),
      ...(source.outlineCodexEntryIds === undefined
        ? { outlineCodexEntryIds: [...this.outlineCodexEntryIdsForChapter(chapter)] }
        : { outlineCodexEntryIds: source.outlineCodexEntryIds }),
      ...(source.codexSelectIds === undefined ? {} : { codexSelectIds: source.codexSelectIds }),
      ...(source.recentChapterCount === undefined ? {} : { recentChapterCount: source.recentChapterCount }),
      ...(source.totalContextBudgetTokens === undefined
        ? {}
        : { totalContextBudgetTokens: source.totalContextBudgetTokens }),
    };
  }

  private shadowLegacyPlanFromPlannerOutputV0(
    chapter: number,
    plannerOutput: unknown,
  ): ShadowLegacyComposerInputV0["plan"] {
    const record = plannerOutput !== null && typeof plannerOutput === "object"
      ? plannerOutput as {
        readonly body?: unknown;
        readonly frontmatter?: { readonly goal?: unknown; readonly threadRefs?: unknown };
      }
      : undefined;
    const body = typeof record?.body === "string" ? record.body : safeStringify(plannerOutput);
    const goal = typeof record?.frontmatter?.goal === "string" ? record.frontmatter.goal : undefined;
    const threadRefs = Array.isArray(record?.frontmatter?.threadRefs)
      ? record.frontmatter.threadRefs.filter((ref): ref is string => typeof ref === "string")
      : [];
    return {
      frontmatter: { chapter, threadRefs, ...(goal === undefined ? {} : { goal }) },
      body,
    };
  }

  /** Real per-agent routing decision for this chapter, from the live Router. */
  private liveShadowLegacyRoutePlanV0(chapter: number): RoutePlan | undefined {
    const agents = ["writer", "reviser", "auditor"] as const;
    try {
      const override = this.routeOverride === undefined ? undefined : Object.freeze({ ...this.routeOverride });
      const captured = this.router.captureRoutes(agents.map((agent) => ({ agent, chapterNumber: chapter })));
      return {
        stage: "POST_PLAN",
        ruleSetVersion: sha256CanonicalJson({
          schemaVersion: "pipeline-writer-route-authority-v0",
          routerConfig: captured.config,
          routeOverride: override ?? null,
        } as unknown as JsonValue),
        decisions: captured.decisions.map((decision) => ({
          agent: decision.query.agent,
          route: frozenResolvedRouteTokenV0(applyRouteOverride(decision.resolved, override)),
          reasons: ["live-router-capture"],
        })),
      };
    } catch {
      // No routing decision is better than a synthesized one.
      return undefined;
    }
  }

  private runLiveShadowHarnessV0(
    input: unknown,
    output: unknown,
    probe: ShadowIsolationProbeV0,
  ): ShadowHarnessResultV0 {
    const bound = this.activeWriterContextLaunchBinding();
    if (bound?.mode !== "SHADOW") {
      throw new Error("runLiveShadowHarnessV0: requires active SHADOW launch binding");
    }
    const chapter = this.chapter();
    const frozenInputHash = sha256Utf8(safeStringify(input));
    const candidate = output !== null && typeof output === "object" && "chapterSpecCandidate" in output
      ? (output as { readonly chapterSpecCandidate: unknown }).chapterSpecCandidate
      : undefined;
    const candidateHash = candidate === undefined ? null : sha256Utf8(safeStringify(candidate));
    const legacyRoutePlan = this.liveShadowLegacyRoutePlanV0(chapter);
    return runShadowHarnessV0({
      bookId: this.bookId,
      chapter,
      frozenInputHash,
      candidateHash,
      isolationProbe: probe,
      legacy: this.liveShadowLegacyComposerInputV0(chapter, output),
      ...(legacyRoutePlan === undefined ? {} : { legacyRoutePlan }),
      // A frozen Writer-context input is reachable only through an ACCEPTED
      // ChapterSpec (`buildPipelineFrozenInput` → `loadAcceptedArtifact`), and
      // acceptance is authority. A SHADOW Pipeline additionally cannot be
      // constructed with the formal runtime root at all (CONTRACT_EDGE_MISMATCH),
      // so the closure that builds the frozen input does not exist here. The v2
      // side is therefore genuinely unavailable, and says so rather than
      // reporting an empty comparison. See task-21-report.md item 1.
      v2: {
        kind: "UNAVAILABLE",
        runId: bound.runId,
        blockerCodes: ["SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC"],
      },
    });
  }

  private emitShadowPlannerTelemetry(
    input: unknown,
    output: unknown,
    probe: ShadowIsolationProbeV0,
  ): void {
    const bound = this.activeWriterContextLaunchBinding();
    if (bound?.mode !== "SHADOW") return;
    const runId = bound.runId;
    const chapter = this.chapter();
    const harness = this.runLiveShadowHarnessV0(input, output, probe);
    const candidate = output !== null && typeof output === "object" && "chapterSpecCandidate" in output
      ? (output as { readonly chapterSpecCandidate: unknown }).chapterSpecCandidate
      : undefined;
    // Every stage record names the record it descends from, so the gate can
    // verify one chain instead of three loose rows that happen to agree.
    const launchRecord = this.#writerContextLaunchTelemetry.retainedRecord(runId, chapter, "LAUNCH");
    if (launchRecord?.stage !== "LAUNCH") {
      throw Object.assign(
        new Error("INCOMPLETE_CONTEXT_CONTRACT: SHADOW dual-run telemetry requires a retained LAUNCH record"),
        { code: "INCOMPLETE_CONTEXT_CONTRACT" as const },
      );
    }
    // Preferred isolation: mandatory authorityIsolation on SHADOW_COMPILE
    // (bound to plan identity hashes). Structural gates still prevent accept /
    // READY / archive / authority writes under SHADOW.
    const planRecord = buildShadowPlanTelemetryV0({
      runId,
      bookId: this.bookId,
      chapter,
      parentLaunchRecordHash: launchRecord.recordHash,
      frozenInputHash: sha256Utf8(safeStringify(input)),
      candidateHash: candidate === undefined ? null : sha256Utf8(safeStringify(candidate)),
      legacyOutputHash: sha256Utf8(safeStringify(output)),
      harness,
    });
    this.emitWriterContextLaunchTelemetry(planRecord);
    this.emitWriterContextLaunchTelemetry(buildShadowCompileTelemetryV0({
      runId,
      bookId: this.bookId,
      chapter,
      parentLaunchRecordHash: launchRecord.recordHash,
      parentPlanRecordHash: planRecord.recordHash,
      harness,
    }));
  }

  setRouter(router: Router): void {
    this.router = router;
  }

  /**
   * P6-3a: hot-swap the streaming sink (mirrors setRouter). Main process
   * sets this per-run so agent deltas reach the RunRecorder; clears (null)
   * at run end.
   */
  setStreamSink(sink: ((d: AgentDelta) => void) | null): void {
    this.streamSink = sink;
  }

  /**
   * Ship 5: run correlation for DraftStore attempt provenance. The IPC layer
   * sets this when a run starts and clears (null) at run end.
   */
  writerContextHostLaunchMode(): WriterContextLaunchModeV0 {
    return this.#writerContextHostLaunchMode;
  }

  /** Replays exact launch admission before staged-run state is rehydrated. */
  prepareWriterContextRecovery(chapter: number): void {
    this.prepareWriterContextLaunch(chapter);
  }

  setActiveRunId(runId: string | null, archivedMode?: WriterContextLaunchModeV0): void {
    if (runId === null) {
      const phase = this.sm.phase();
      if (phase !== "idle" && phase !== "completed" && phase !== "failed") {
        throw Object.assign(
          new Error(
            "ABORTED_RESTART_REQUIRED: cannot clear Writer-context launch binding while pipeline is non-idle",
          ),
          { code: "ABORTED_RESTART_REQUIRED" as const },
        );
      }
      this.activeRunId = null;
      this.#writerContextBoundLaunch = undefined;
      this.clearFormalRunState();
      this.#committedWriterArtifacts.clear();
      return;
    }
    const normalizedRunId = runId.trim();
    if (normalizedRunId.length === 0) {
      throw Object.assign(new Error("INCOMPLETE_CONTEXT_CONTRACT: active run id must be non-empty"), {
        code: "INCOMPLETE_CONTEXT_CONTRACT" as const,
      });
    }
    const rawMode = archivedMode ?? this.#writerContextHostLaunchMode;
    const parsedMode = WriterContextLaunchModeV0Schema.safeParse(rawMode);
    if (!parsedMode.success) {
      throw Object.assign(new Error("ABORTED_RESTART_REQUIRED: archived Writer-context launch mode is unknown"), {
        code: "ABORTED_RESTART_REQUIRED" as const,
      });
    }
    const mode = parsedMode.data;
    if (
      mode === "FORMAL_CANARY"
      && (
        this.#chapterSpecCanaryPreflight === undefined
        || this.#chapterSpecRuntimeDependenciesFactory === undefined
        || (
          this.#writerContextRuntime === undefined
          && this.#installWriterContextFormalRuntime === undefined
        )
      )
    ) {
      throw Object.assign(new Error("ABORTED_RESTART_REQUIRED: archived FORMAL_CANARY run requires the host canary runtime"), {
        code: "ABORTED_RESTART_REQUIRED" as const,
      });
    }
    const retained = this.#writerContextBoundLaunch;
    if (retained?.runId === normalizedRunId && retained.mode !== mode) {
      throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: active run launch mode conflicts with its retained binding"), {
        code: "CONTRACT_EDGE_MISMATCH" as const,
      });
    }
    const exactRetained = retained?.runId === normalizedRunId && retained.mode === mode
      ? retained
      : undefined;
    if (exactRetained === undefined) {
      const phase = this.sm.phase();
      if (phase !== "idle" && phase !== "completed" && phase !== "failed") {
        throw Object.assign(new Error("CONTRACT_EDGE_MISMATCH: cannot switch active Writer-context run while pipeline is non-idle"), {
          code: "CONTRACT_EDGE_MISMATCH" as const,
        });
      }
      this.clearFormalRunState();
      this.#committedWriterArtifacts.clear();
    }
    this.activeRunId = normalizedRunId;
    this.#writerContextBoundLaunch = exactRetained
      ?? Object.freeze({ runId: normalizedRunId, mode, chapter: null });
  }

  /**
   * Ship 5: draft-attempt / edit-op event sink. The IPC layer bridges this
   * to RunRecorder.draftAttempt()/editOp(); clears (null) at run end.
   */
  setDraftEventSink(sink: PipelineDraftEventSink | null): void {
    this.draftEventSink = sink;
  }

  /** Event delivery is telemetry — never let a sink error break the pipeline. */
  private emitDraftEvent(event: PipelineDraftEvent): void {
    try {
      this.draftEventSink?.(event);
    } catch {
      // allow-silent-fallback: recorder bridge failures must not block writes.
    }
  }

  /** P6-3c Ship 4 — one-shot continuation context for the next agent call.
   *  `partialAttemptId` (Ship 2 resume lineage) is the materialized aborted
   *  attempt backing the partial, if any. */
  setResumeContinuation(partial: string | null, partialAttemptId?: string | null): void {
    this.assertNoFrozenTransaction("setResumeContinuation");
    this.resumeContinuation = partial ?? undefined;
    this.resumeContinuationAttemptId = partialAttemptId ?? undefined;
  }

  /**
   * Host-scoped override for a single full run. This lets desktop pipe the
   * Composer's current model into Pipeline agents without rebuilding the
   * book's Router or changing persisted routing policy.
   */
  setRouteOverrideForRun(override: PipelineRouteOverride | undefined): void {
    this.routeOverride = override;
  }

  /** Begin a new chapter cycle. Must be called before plan(). */
  beginChapter(chapter: number, tag?: ChapterTag): void {
    this.assertNoFrozenTransaction("beginChapter");
    // Host guard before any mutation (including completed/failed reset).
    this.generationReadinessGuard?.();
    // Phase/reset wins before rollout preflight or formal persistence install.
    const phase = this.sm.phase();
    if (phase === "completed" || phase === "failed") {
      this.reset();
    } else if (phase !== "idle") {
      throw new Error(
        `Pipeline.beginChapter: only allowed at idle/completed/failed, current phase is ${phase}`,
      );
    }
    this.prepareWriterContextLaunch(chapter);
    // Original Codex forensic position (after phase/reset, before chapter mutate).
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    this.sm.setChapter(chapter);
    if (tag !== undefined) this.currentChapterTag = tag;
    else this.currentChapterTag = undefined;
    this.pendingProposal = undefined;
    this.pendingAudit = undefined;
    this.lastVerificationScope = undefined;
    this.extractionChain = { status: "idle", conflicts: 0 };
    this.pendingPlanMemo = undefined;
    this.clearPendingContinuityGate();
    this.clearPendingApproveTransaction();
    this.latestChapterTitle = undefined;
    this.latestChapterText = undefined;
    this.lengthContract = undefined;
    this.phase1Guardrail = undefined;
    this.latestExtractorCandidates = undefined;
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.userEditedThisChapter = false;
    this.bumpChapterCycleNonce();
  }

  /**
   * Skip the LLM Planner — caller already has a chapter memo. Transitions
   * idle → awaiting_compose. Caller is responsible for caching the memo
   * (typically in the adapter's session.cache.plan) so compose() can pick
   * it up on the next stage call.
   *
   * Pre: phase === idle/completed/failed (will reset first if completed/failed,
   *      mirroring beginChapter).
   * Post: phase === awaiting_compose, chapter context set.
   */
  skipPlanning(chapter: number, tag?: ChapterTag): void {
    this.assertNoFrozenTransaction("skipPlanning");
    // Host guard before any mutation (including completed/failed reset).
    this.generationReadinessGuard?.();
    // Phase/reset wins before rollout preflight or formal persistence install.
    const phase = this.sm.phase();
    if (phase === "completed" || phase === "failed") {
      this.reset();
    } else if (phase !== "idle") {
      throw new Error(
        `Pipeline.skipPlanning: only allowed at idle/completed/failed, current phase is ${phase}`,
      );
    }
    this.prepareWriterContextLaunch(chapter);
    // Original Codex forensic position (after phase/reset, before chapter mutate).
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    this.sm.setChapter(chapter);
    if (tag !== undefined) this.currentChapterTag = tag;
    else this.currentChapterTag = undefined;
    this.pendingProposal = undefined;
    this.pendingAudit = undefined;
    this.lastVerificationScope = undefined;
    this.extractionChain = { status: "idle", conflicts: 0 };
    this.pendingPlanMemo = undefined;
    this.latestChapterTitle = undefined;
    this.latestChapterText = undefined;
    this.lengthContract = undefined;
    this.phase1Guardrail = undefined;
    this.latestExtractorCandidates = undefined;
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.userEditedThisChapter = false;
    this.clearPendingContinuityGate();
    this.bumpChapterCycleNonce();
    const retained = this.activeFormalCapabilityView(chapter)?.chapterSpecOwner.acceptedReceiptForChapter(chapter);
    if (retained !== undefined) {
      this.pendingChapterSpecReceipt = pipelineChapterSpecCloneFrozen(
        retained,
        "recovered pending ChapterSpec receipt",
      );
    }
    this.sm.transitionTo("awaiting_compose", "user-invoke");
  }

  /**
   * Import a fully-written chapter — caller has the prose ready. Transitions
   * idle → awaiting_review with latestChapterText populated. Caller can
   * subsequently muses_extract → reconcile → audit as normal, or jump
   * straight to muses_audit_only.
   *
   * Pre: phase === idle/completed/failed.
   * Post: phase === awaiting_review, latestChapterText = text, chapter set.
   */
  importChapter(input: { chapter: number; text: string; tag?: ChapterTag; lengthContract?: LengthContract }): void {
    this.assertNoFrozenTransaction("importChapter");
    const phase = this.sm.phase();
    if (phase === "completed" || phase === "failed") {
      this.reset();
    } else if (phase !== "idle") {
      throw new Error(
        `Pipeline.importChapter: only allowed at idle/completed/failed, current phase is ${phase}`,
      );
    }
    if (!input.text || input.text.trim().length === 0) {
      throw new Error("Pipeline.importChapter: text must be non-empty");
    }
    this.sm.setChapter(input.chapter);
    if (input.tag !== undefined) this.currentChapterTag = input.tag;
    else this.currentChapterTag = undefined;
    this.pendingProposal = undefined;
    this.pendingAudit = undefined;
    this.lastVerificationScope = undefined;
    this.extractionChain = { status: "idle", conflicts: 0 };
    this.pendingPlanMemo = undefined;
    this.latestChapterTitle = undefined;
    this.latestChapterText = input.text;
    this.lengthContract = undefined;
    this.phase1Guardrail = undefined;
    if (input.lengthContract !== undefined) this.pinLengthContract(input.lengthContract);
    this.latestExtractorCandidates = undefined;
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.clearPendingContinuityGate();
    // Imported chapters are also user-authored — treat them the same as a
    // direct editDraft() for style-baseline purposes.
    this.userEditedThisChapter = true;
    if (this.draftStore) {
      const pinned = this.draftStore.createImportAttempt({
        runId: this.activeRunId ?? "no-run",
        chapter: input.chapter,
        text: input.text,
      });
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter: input.chapter,
        attemptId: pinned.attemptId,
        revision: pinned.revision,
        agent: "importer",
        stage: "import",
        status: "committed",
        issueIds: [],
      });
    }
    this.bumpChapterCycleNonce();
    this.sm.transitionTo("awaiting_review", "user-invoke");
  }

  /**
   * Subproject C — User-direct chapter text edit. No LLM call. Caller
   * provides the new full chapter text; Pipeline replaces
   * `latestChapterText` and stays at the same phase (awaiting_review).
   * Provenance is tracked separately for style baseline (this edit
   * shouldn't pollute the AI-style fingerprint).
   *
   * Pre: phase === awaiting_review (writer must have produced a draft
   *      first, whether via write() or importChapter()).
   * Post: latestChapterText = newText; phase unchanged; userEdited flag set.
   */
  editDraft(input: { newText: string }): void {
    this.assertNoFrozenTransaction("editDraft");
    const phase = this.sm.phase();
    if (phase !== "awaiting_review") {
      throw new Error(
        `Pipeline.editDraft: only allowed at awaiting_review, current phase is ${phase}`,
      );
    }
    this.assertFormalDraftMutationAllowed("editDraft");
    if (!input.newText || input.newText.trim().length === 0) {
      throw new Error("Pipeline.editDraft: newText must be non-empty");
    }
    const previousLength = this.latestChapterText?.length ?? 0;
    // Ship 5: deliberate user edits get the same attempt/rollback semantics
    // as writer/reviser output (spec §10.5). Pin the head BEFORE updating.
    if (this.draftStore) {
      const chapter = this.chapter();
      const head = this.draftStore.tryPinHead(chapter);
      const pinned = head !== undefined
        ? this.draftStore.createManualEditAttempt({
            runId: this.activeRunId ?? "no-run",
            chapter,
            parentAttemptId: head.attemptId,
            expectedParentRevision: head.revision,
            text: input.newText,
          })
        : this.draftStore.createImportAttempt({
            runId: this.activeRunId ?? "no-run",
            chapter,
            text: input.newText,
          });
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter,
        attemptId: pinned.attemptId,
        ...(head !== undefined
          ? { parentAttemptId: head.attemptId, parentRevision: head.revision }
          : {}),
        revision: pinned.revision,
        agent: head !== undefined ? "user" : "importer",
        stage: head !== undefined ? "manual-edit" : "import",
        status: "committed",
        issueIds: [],
      });
    }
    this.latestChapterText = input.newText;
    this.userEditedThisChapter = true;
    // Emit a synthetic event so the audit trail captures the manual edit.
    // The `edited` action on ProposalLifecycleEvent is the established
    // channel for non-LLM edits (see events.ts schema).
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId: `user-edit-${this.chapter()}-${Date.now()}`,
      action: "edited",
      actor: "user",
      note: `Manual draft edit (no LLM). Length: ${previousLength} → ${input.newText.length} chars`,
    });
  }

  /**
   * Skip extract + reconcile, go directly to audit. Useful for QA-ing a draft
   * without mutating runtime state. After this completes, awaiting_decisions
   * has no pendingProposal (approve() will refuse) — user can only revise /
   * rewrite / reject.
   *
   * Pre: phase === awaiting_review.
   * Post: phase === awaiting_audit (auditor.invoke() will then advance to auditing).
   */
  auditOnly(): void {
    this.assertNoFrozenTransaction("auditOnly");
    this.sm.transitionTo("awaiting_audit", "user-invoke");
  }

  /**
   * Audit Token Economy v1: approve-path reconcile parks at awaiting_audit
   * (reconciling → awaiting_audit is the table's auto edge); this returns
   * the cycle to the decision point with the proposal in hand so the CA
   * sidecar/release gate and approve() run with unchanged preconditions.
   *
   * Pre: phase === awaiting_audit (right after the approve-path reconcile).
   * Post: phase === awaiting_decisions.
   */
  returnToDecisions(): void {
    this.assertNoFrozenTransaction("returnToDecisions");
    this.sm.transitionTo("awaiting_decisions", "auto");
  }

  // -------------------------------------------------------------------------
  // Stage methods (each transitions the state machine + invokes an agent)
  // -------------------------------------------------------------------------

  async plan(input: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertNoFrozenTransaction("plan");
    // Subproject E: from awaiting_plan_review (re-plan after the user
    // rejected the previous memo via re-invocation rather than reject) we
    // need to step back to awaiting_plan first; the contract allows that
    // edge so re-rolls don't require a full reset.
    this.sm.transitionTo("awaiting_plan", "user-invoke");
    this.sm.transitionTo("planning", "user-invoke");
    // Clear any pre-existing memo so the failure-mode test where invoke
    // throws doesn't leave stale state behind.
    this.pendingPlanMemo = undefined;
    this.pendingChapterSpecReceipt = undefined;
    this.clearFormalRunState();
    const formal = this.activeFormalCapabilityView();
    // Opened before the planner runs so the observation window covers the
    // whole planning turn, not just the dual run that reports on it.
    const shadowIsolationProbe = this.activeWriterContextLaunchBinding()?.mode === "SHADOW"
      ? this.openShadowIsolationWindowV0(this.chapter())
      : undefined;
    const { plannerInput, chapterSpecAttempt } = preparePipelineChapterSpecPlannerInvocation(
      formal?.chapterSpecOwner,
      this.enrichPlannerInputWithCodex(input),
      this.chapter(),
    );
    const result = await this.invokeAgent("planner", "planning", plannerInput, signal);
    if (shadowIsolationProbe !== undefined) {
      this.emitShadowPlannerTelemetry(plannerInput, result, shadowIsolationProbe);
    }
    if (
      typeof result === "object" && result !== null &&
      "chapterSpecCandidate" in result && "plannerMemoArtifact" in result
    ) {
      if (chapterSpecAttempt === undefined && this.activeWriterContextLaunchBinding()?.mode !== "SHADOW") {
        throw new Error("Pipeline.plan: strict ChapterSpec output requires trusted runtime dependencies");
      }
      if (chapterSpecAttempt !== undefined) {
        const accepted = chapterSpecAttempt.acceptPlannerOutput({
          candidate: (result as { chapterSpecCandidate: unknown }).chapterSpecCandidate,
          plannerMemoArtifact: (result as { plannerMemoArtifact: unknown }).plannerMemoArtifact,
        });
        this.pendingChapterSpecReceipt = pipelineChapterSpecCloneFrozen({
          status: accepted.status,
          artifactId: accepted.artifact.artifactId,
          revision: accepted.artifact.revision,
        }, "pending ChapterSpec receipt");
      }
    }
    // Subproject E: halt at the planner-memo approval gate. The caller
    // must invoke approvePlanMemo()/rejectPlanMemo() before composer/
    // writer can run.
    this.pendingPlanMemo = result;
    this.sm.transitionTo("awaiting_plan_review", "auto");
    return result;
  }

  pendingChapterSpecReceiptView(): PipelineChapterSpecReceiptV0 | undefined {
    return this.pendingChapterSpecReceipt === undefined
      ? undefined
      : pipelineChapterSpecCloneFrozen(
        this.pendingChapterSpecReceipt,
        "pending ChapterSpec receipt view",
      );
  }

  private enrichPlannerInputWithCodex(
    input: unknown,
    trustedChapter?: number,
  ): unknown {
    // Always require CodexStore — fail loud via narrativeReadModelFor when absent.
    const readModel = this.narrativeReadModelFor(this.state);
    if (typeof input !== "object" || input === null) return input;
    const chapterNumber = (input as { readonly chapterNumber?: unknown }).chapterNumber;
    const pipelineChapter = this.chapter();
    const planAtChapter = trustedChapter !== undefined && trustedChapter > 0
      ? trustedChapter
      : pipelineChapter > 0
        ? pipelineChapter
        : typeof chapterNumber === "number"
          ? chapterNumber
          : 0;
    const codexSlots = buildPlannerContext(
      this.state,
      planAtChapter,
      // CodexStore present ⇒ always project; reveal filtering is chapter-based
      // (no generation-style gate on the retired seed flag).
      this.codexEntries(),
      readModel,
    );
    const base = { ...(input as Record<string, unknown>) };
    if (planAtChapter > 0) base["chapterNumber"] = planAtChapter;
    // Desktop may have prefilled these slots from an unfiltered projected
    // read model. Replace the complete derived slot set, including keys that
    // disappear after reveal filtering, so omitted future data cannot survive
    // the object spread into the actual Planner request.
    for (const key of [
      "arcFocus",
      "protagonistState",
      "recentSummaries",
      "relevantThreads",
      "recyclableHooks",
      "codexConstraints",
      "readModel",
      "codex",
    ]) {
      delete base[key];
    }
    return { ...base, ...codexSlots };
  }

  /**
   * Subproject E — approve the in-flight planner memo. Transitions
   * `awaiting_plan_review → awaiting_compose` and clears the pending
   * memo. Returns the approved memo so callers can hand it to compose()
   * without keeping a separate reference.
   *
   * Pre: phase === awaiting_plan_review with pendingPlanMemo set.
   */
  approvePlanMemo(decidedBy = "user"): unknown {
    this.assertNoFrozenTransaction("approvePlanMemo");
    if (this.pendingPlanMemo === undefined) {
      throw new Error("Pipeline.approvePlanMemo: no pending plan memo");
    }
    const memo = this.pendingPlanMemo;
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId: `plan-memo-${this.chapter()}`,
      action: "approved",
      actor: decidedBy,
      note: "planner memo approved",
    });
    this.sm.transitionTo("awaiting_compose", "user-approve");
    this.pendingPlanMemo = undefined;
    return memo;
  }

  /**
   * Subproject E — reject the in-flight planner memo. Transitions
   * `awaiting_plan_review → failed` and archives the memo for later
   * inspection (mirrors the rejectBookBible / reject pattern).
   *
   * v1 wrapping rationale: the planner memo is NOT a StatePatchProposal,
   * but ArchiveStore.archiveRejectedProposal() expects one. Rather than
   * widening the archive schema for a single case, we wrap the memo in a
   * degenerate StatePatchProposal-shaped record whose jsonDelta is empty
   * and whose diffView.yamlPatch carries the memo payload as readable
   * JSON. Downstream archive tooling (muses_show_archive) will display
   * the memo via the standard rendering path.
   *
   * Pre: phase === awaiting_plan_review with pendingPlanMemo set.
   */
  rejectPlanMemo(reason: string, decidedBy = "user"): void {
    this.assertNoFrozenTransaction("rejectPlanMemo");
    if (this.pendingPlanMemo === undefined) {
      throw new Error("Pipeline.rejectPlanMemo: no pending plan memo");
    }
    const memoSerialized = safeStringify(this.pendingPlanMemo);
    const proposalId = `plan-memo-${this.chapter()}`;
    const route = this.resolveRoute({ agent: "planner" });

    // Archive FIRST — failure here must NOT clear pendingPlanMemo so the
    // user can retry. The lifecycle emit + state transition + clear only
    // happen after the archive write succeeds. Mirrors reject() /
    // rejectConsolidation() / rejectBookBible().
    const { archivePath } = this.archiveStore.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId,
      decidedBy,
      reason,
      proposal: {
        proposalId,
        generatedAt: nowIso(),
        generatedBy: {
          agent: "planner",
          agentVersion: "0.0.0",
          promptVersion: "0.0.0",
          model: route.model,
          provider: route.provider,
        },
        chapter: this.chapter(),
        jsonDelta: {
          chapter: this.chapter(),
          summaryAppends: [],
          summaryConsolidations: [],
          notes: [],
        },
        diffView: { line: "", table: "", yamlPatch: memoSerialized },
        rationale: `Planner memo rejected: ${reason}`,
        crossVersionWarnings: [],
        decision: "pending",
      } satisfies StatePatchProposal,
      context: {
        bookId: this.bookId,
        chapter: this.chapter(),
        phaseAtReject: this.sm.phase(),
      },
    });

    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId,
      action: "rejected",
      actor: decidedBy,
      note: reason,
      ...(archivePath ? { archivePath } : {}),
    });
    this.sm.transitionTo("failed", "user-reject");
    this.pendingPlanMemo = undefined;
  }

  /** Subproject E — inspect the in-flight plan memo, if any. */
  pendingPlanMemoView(): unknown {
    return this.pendingPlanMemo;
  }

  async compose(input: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertNoFrozenTransaction("compose");
    this.sm.transitionTo("composing", "auto");
    // Subproject G-2 + G-3: enrich the composer input with the frozen
    // style baseline (when one exists) and a small set of style-anchor
    // excerpts pulled from the most-recently committed chapters. We do
    // this here rather than asking each tool to plumb it because the
    // Pipeline owns both stores; tools just hand off a plain ComposerInput.
    //
    // Caller-provided values (already in `input`) win, so a smoke test
    // or a host that wants to override the auto-pulled anchors can do
    // so. We only fill the slots when the caller left them empty.
    const formal = this.activeFormalCapabilityView();
    if (formal !== undefined) {
      const { runId, runtime, chapterSpecOwner, artifactPersistence } = formal;
      const chapterSpecId = this.pendingChapterSpecReceipt?.artifactId;
      const chapterSpecRevision = this.pendingChapterSpecReceipt?.revision;
      if (!runId || chapterSpecId === undefined || chapterSpecRevision === undefined) {
        throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Writer materialization requires the active run and accepted ChapterSpec");
      }
      const recovered = await this.recoverPipelineFormalChainV0(formal, { runId, chapterSpecId, chapterSpecRevision });
      if (recovered.status !== "ABSENT") {
        this.#formalRecoveredChain = recovered;
        this.#readyWriterContext = recovered.ready;
        this.#formalWriterDraft = recovered.writerDraft;
        this.#formalAuditorContext = recovered.status === "AWAITING_AUDITOR" || recovered.status === "AUDITOR_RESULT_PENDING"
          ? recovered.auditor
          : undefined;
        this.#formalReviserContext = recovered.status === "AWAITING_REVISER"
          ? recovered.reviser
          : recovered.status === "COMMITTED" ? recovered.reviser : undefined;
        this.sm.transitionTo("awaiting_write", "auto");
        return Object.freeze({
          formalWriterContextBuild: recovered.ready.result,
          formalRecoveryStatus: recovered.status,
        });
      }
      this.#formalRecoveredChain = undefined;
      chapterSpecOwner.assertAcceptedArtifact(chapterSpecId);
      if (this.chapter() > 1) {
        const priorReceipt = requirePriorCommittedArtifactForRuntimeV0(artifactPersistence, runtime, this.chapter() - 1);
        this.#committedWriterArtifacts.set(this.chapter() - 1, priorReceipt);
      }
      const materialized = await runtime.materializeWriterContext({ runId, chapterSpecId });
      if (materialized.status !== "READY") {
        const blocker = materialized.result.blockers[0]!;
        throw Object.assign(new Error(`${blocker.code}: ${blocker.detailKey}`), {
          code: blocker.code,
          blockers: materialized.result.blockers,
        });
      }
      this.#readyWriterContext = materialized;
      const formalResult = Object.freeze({
        formalWriterContextBuild: materialized.result,
      });
      this.bus.emit({
        type: "pipeline.composerContext",
        eventId: genId("ctx"),
        timestamp: nowIso(),
        bookId: this.bookId,
        ...(this.chapter() > 0 ? { chapter: this.chapter() } : {}),
        runId,
        sources: [],
      } satisfies PipelineComposerContextEvent);
      this.sm.transitionTo("awaiting_write", "auto");
      return formalResult;
    }
    const enriched = this.enrichComposerInputWithCodex(this.enrichComposerInput(input));
    let selectedRoute: ResolvedRoute | undefined;
    let result: unknown;
    try {
      result = await this.invokeAgent(
        "composer",
        "composing",
        enriched,
        signal,
        undefined,
        { onResolvedRoute: (route) => { selectedRoute = route; } },
      );
    } catch (error) {
      const blocker = phase1BlockerFromError(error);
      if (blocker !== undefined) {
        this.emitPhase1Guardrail({
          schemaVersion: PHASE1_GUARDRAIL_SCHEMA_VERSION,
          runId: phase1RunId(this.activeRunId, enriched, this.bookId, this.chapter(), this.chapterCycleNonce),
          chapter: this.chapter(),
          lifecycleStatus: "BLOCKED",
          stage: "composing",
          resolvedRefIds: blocker.resolvedRefIds,
          requiredRefSetHash: blocker.requiredRefSetHash,
          blocker: blocker.blocker,
          validatorCoverage: {
            requiredRefResolution: blocker.blocker.code === "UNRESOLVED_REF"
              ? "UNAVAILABLE"
              : "AVAILABLE",
            receiptByteVerification: "UNAVAILABLE",
            lengthPolicy: { coverage: "UNAVAILABLE" },
          },
          routeAuthority: PHASE1_ROUTE_AUTHORITY,
          ...(selectedRoute !== undefined ? { selectedRoute } : {}),
          writerInvocationCount: 0,
          writerModelCallCount: 0,
        });
      }
      throw error;
    }
    const phase1RequiredContext = readPhase1RequiredContext(result);
    if (phase1RequiredContext !== undefined) {
      this.emitPhase1Guardrail({
        schemaVersion: PHASE1_GUARDRAIL_SCHEMA_VERSION,
        runId: phase1RunId(this.activeRunId, enriched, this.bookId, this.chapter(), this.chapterCycleNonce),
        chapter: this.chapter(),
        lifecycleStatus: "CONTEXT_READY",
        stage: "composing",
        resolvedRefIds: phase1RequiredContext.requiredProjections
          .map((projection) => projection.refId)
          .sort((left, right) => left.localeCompare(right)),
        requiredRefSetHash: phase1RequiredRefSetHash(phase1RequiredContext.requiredProjections),
        validatorCoverage: {
          requiredRefResolution: "AVAILABLE",
          receiptByteVerification: "UNAVAILABLE",
          lengthPolicy: { coverage: "UNAVAILABLE" },
        },
        routeAuthority: PHASE1_ROUTE_AUTHORITY,
        ...(selectedRoute !== undefined ? { selectedRoute } : {}),
        writerInvocationCount: 0,
        writerModelCallCount: 0,
      });
    }
    // Composer source mapping for the drawer:
    // - contextPackage.recentSummaries -> chapter
    // - contextPackage.relevantHooks / relevantCharacters -> note
    // - ruleStack.styleSpec / styleAnchors -> style
    // The composer currently has no archive/research-file input, so archive
    // sources stay empty until that structured context exists.
    const contextSources = buildComposerSources(result);
    this.bus.emit({
      type: "pipeline.composerContext",
      eventId: genId("ctx"),
      timestamp: nowIso(),
      bookId: this.bookId,
      ...(this.chapter() > 0 ? { chapter: this.chapter() } : {}),
      runId: extractComposerRunId(enriched),
      sources: contextSources,
    } satisfies PipelineComposerContextEvent);
    this.sm.transitionTo("awaiting_write", "auto");
    return result;
  }

  /**
   * Subproject G — Pipeline-side enrichment of ComposerInput. Fills in
   * styleBaseline + styleAnchors when the caller didn't already provide
   * them, using the Pipeline's StyleBaselineStore and SnapshotStore.
   * Returns the original input untouched when it isn't an object (the
   * agent layer's parse logic will produce the right error if it's bad).
   */
  private enrichComposerInput(input: unknown): unknown {
    if (typeof input !== "object" || input === null) return input;
    const obj = input as {
      styleBaseline?: unknown;
      styleAnchors?: unknown;
      styleAnchorCount?: unknown;
      [k: string]: unknown;
    };
    const out: Record<string, unknown> = { ...obj };

    if (out["styleBaseline"] === undefined && this.styleBaselineStore) {
      const baseline = this.styleBaselineStore.current();
      if (baseline !== undefined) out["styleBaseline"] = baseline;
    }

    if (out["styleAnchors"] === undefined) {
      const rawCount = obj["styleAnchorCount"];
      const count =
        typeof rawCount === "number" && rawCount >= 0
          ? Math.floor(rawCount)
          : 2;
      out["styleAnchors"] = this.buildStyleAnchors(count);
    }

    return out;
  }

  private enrichComposerInputWithCodex(input: unknown): unknown {
    // Always require CodexStore — fail loud via narrativeReadModelFor when absent.
    // Canonical SSOT: always overwrite caller readModel with store projection.
    const readModel = this.narrativeReadModelFor(this.state);
    if (typeof input !== "object" || input === null) return input;
    const obj = input as {
      readonly plan?: { readonly frontmatter?: { readonly chapter?: unknown } };
    };
    const planChapter = obj.plan?.frontmatter?.chapter;
    const atChapter = typeof planChapter === "number" ? planChapter : this.chapter();
    const codexSelection = selectCodexForChapter(
      this.codexEntries(),
      readModel.characters,
      atChapter,
    );
    const outlineCodexEntryIds = this.outlineCodexEntryIdsForChapter(atChapter);
    const outlineSlot = "outlineCodexEntryIds" in (input as object)
      ? {}
      : { outlineCodexEntryIds };
    return {
      ...(input as object),
      ...codexSelection,
      ...outlineSlot,
      readModel,
    };
  }

  private outlineCodexEntryIdsForChapter(atChapter: number): string[] {
    const document = this.outlineDocument;
    if (!document) return [];
    const node = findByPipelineChapter(document, atChapter);
    if (!node) return [];

    const activePlan = node.activePlanId
      ? document.plans[node.activePlanId]
      : undefined;
    const resolved = new Set(
      resolveCodexEntryIds({
        ...(activePlan !== undefined ? { usedContext: activePlan.usedContext } : {}),
        beats: node.synopsis.beats,
        codexLinks: document.codexLinks,
      }),
    );
    // Node-level links without a beat are still explicit Outline references.
    for (const link of Object.values(document.codexLinks)) {
      if (link.nodeId === node.id) resolved.add(link.entryId);
    }
    return [...resolved].sort((a, b) => a.localeCompare(b));
  }

  /**
   * Subproject G-3: pull N most-recent committed chapter excerpts from
   * the snapshot store as style anchors for the Writer. Each excerpt is
   * trimmed to ~500 chars (the first ~500 characters of the chapter
   * text, after trimming whitespace). Returns [] when the store has no
   * committed chapters yet (early in a book) or when count <= 0.
   */
  buildStyleAnchors(
    count: number,
  ): ReadonlyArray<{ chapter: number; excerpt: string }> {
    if (count <= 0) return [];
    const snapshots = [...this.snapshotStore.list()]
      .sort((a, b) => b.chapter - a.chapter)
      .slice(0, count);
    return snapshots
      .map((s) => ({
        chapter: s.chapter,
        excerpt: extractAnchorExcerpt(s.text, 500),
      }))
      .filter((a) => a.excerpt.length > 0);
  }

  private async executeFormalProviderV0(
    request: AgentRuntimeRequest,
    beforePhysicalProviderCall: () => void,
  ): Promise<AgentRuntimeResult> {
    const execute = this.runtime.executeWithPhysicalProviderFence;
    if (execute === undefined) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal provider runtime lacks the physical-call fence protocol");
    }
    return execute.call(this.runtime, request, beforePhysicalProviderCall);
  }

  private async invokeFormalWriterV0(
    ready: VerifiedReadyWriterContextV0,
    signal: AbortSignal | undefined,
    beforePhysicalProviderCall: () => void,
  ): Promise<Readonly<{ chapterTitle: string; chapterText: string; rawResponse: string }>> {
    const invocation = ready.invocation;
    if (
      ready.result.status !== "READY" ||
      invocation.payload.targetAgent !== "WRITER" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.executionContextId !== ready.result.executionContextId ||
      invocation.agentContextId !== ready.result.agentContextId ||
      invocation.bundleHash !== ready.result.bundleHash ||
      ready.bundleEnvelope.bundleHash !== ready.result.bundleHash ||
      ready.validationPlan.validationPlanHash !== ready.result.validationPlanHash ||
      ready.validationPlan.payload.validationSubjectHash !== ready.validationContext.validationSubjectHash ||
      !Object.isFrozen(ready.result) || !Object.isFrozen(invocation)
    ) {
      throw new Error("CONTEXT_HASH_MISMATCH: formal Writer context is not one exact verified READY issuance");
    }
    const route = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    const baseMessages = [
        {
          role: "system" as const,
          content: "你是冻结上下文正文生成器。只能依据所给 WRITER bundle 写作；不得检索、调用工具、读取当前数据或输出任何后置状态。",
        },
        {
          role: "user" as const,
          content: [
            `FROZEN_BUNDLE_ID=${ready.bundleEnvelope.bundleId}`,
            canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as JsonValue),
            "只输出 === CHAPTER_TITLE ===、=== CHAPTER_CONTENT === 两个区块和最终 === CHAPTER_END === 哨兵。",
          ].join("\n\n"),
        },
      ] as const;
    let accumulated = "";
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const messages = attempt === 0
        ? baseMessages
        : [
            ...baseMessages,
            { role: "assistant" as const, content: accumulated },
            {
              role: "user" as const,
              content: "继续完成同一冻结 WRITER invocation。不得重复已输出内容；只补完正文并以独立一行 === CHAPTER_END === 结束。",
            },
          ];
      const response = await this.executeFormalProviderV0({
        agent: "writer",
        stage: "writing",
        bookId: this.bookId,
        ...(this.chapter() > 0 ? { chapter: this.chapter() } : {}),
        messages,
        route,
        ...(signal === undefined ? {} : { signal }),
      }, beforePhysicalProviderCall);
      if ((response.toolCalls?.length ?? 0) !== 0) {
        throw new Error("PROJECTION_PERIMETER_VIOLATION: formal Writer provider emitted a tool call");
      }
      accumulated = stitchFormalWriterContinuationV0(accumulated, response.content);
      try {
        return parseFormalWriterResponseV0(accumulated);
      } catch (cause) {
        if (attempt === 3 || !formalWriterContinuationAllowedV0(response)) throw cause;
      }
    }
    throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Writer exhausted its bounded continuation budget");
  }

  private async recoverPipelineFormalChainV0(
    formal: PipelineActiveFormalCapabilityViewV0,
    input: {
    readonly runId: string;
    readonly chapterSpecId: string;
    readonly chapterSpecRevision: RevisionRef;
    },
  ): Promise<FormalChainRecoveryV0> {
    const active = this.activeFormalCapabilityView(formal.chapter);
    if (
      active === undefined
      || active.runId !== formal.runId
      || active.runtime !== formal.runtime
      || active.formalPersistence !== formal.formalPersistence
    ) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal recovery requires the exact active run capability");
    }
    const { runtime, formalPersistence: persistence } = active;
    const recover = () => {
      persistence.beginLegacyRecovery(input);
      return persistence.runVerifiedReadScope(async () => {
      return pipelineWriterCommitAuthorityV0.run(
        { runtime, recovery: "FORMAL_CHAIN_RECOVERY_V0" },
        () => runtime.recoverFormalChain(input),
      );
      });
    };
    const recovered = await recover();
    if (persistence.isLegacyCommittedReadOnly()) return recovered;
    if (!persistence.promoteVerifiedLegacyReads()) return recovered;
    const journalOnly = await recover();
    if (canonicalJsonStringify(journalOnly as unknown as JsonValue) !== canonicalJsonStringify(recovered as unknown as JsonValue)) {
      throw new Error("CONTEXT_HASH_MISMATCH: migrated formal chain does not reproduce the exact legacy recovery authority");
    }
    if (persistence.promoteVerifiedLegacyReads()) {
      throw new Error("CONTEXT_HASH_MISMATCH: migrated formal chain still depends on legacy fixed-file authority");
    }
    return journalOnly;
  }

  private async invokeFormalAuditorV0(
    verified: VerifiedFormalAuditorInvocationV0,
    signal: AbortSignal | undefined,
    beforePhysicalProviderCall: () => void,
  ): Promise<FormalAuditProviderDecisionV0> {
    const invocation = verified.invocation;
    if (
      invocation.payload.targetAgent !== "AUDITOR" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.bundleHash !== verified.bundleEnvelope.bundleHash ||
      invocation.agentContextId !== verified.bundleEnvelope.agentContextId ||
      invocation.executionContextId !== verified.handle.root.executionContextId
    ) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Auditor invocation authority is inconsistent");
    }
    const route = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    const response = await this.executeFormalProviderV0({
      agent: "auditor",
      stage: "auditing",
      bookId: this.bookId,
      ...(this.chapter() > 0 ? { chapter: this.chapter() } : {}),
      messages: [
        {
          role: "system",
          content: "你是冻结上下文审计器。只输出一个严格 JSON 对象，形状必须完全匹配 formal-audit-provider-decision-v0；只能给出已注册问题 ID/种类和正文 UTF-8 字节范围，不得输出审计说明、原始秘密、哈希、authority、修订任务、模板或提示词，不得检索、调用工具或输出额外文本。",
        },
        {
          role: "user",
          content: canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as JsonValue),
        },
      ],
      route,
      ...(signal === undefined ? {} : { signal }),
    }, beforePhysicalProviderCall);
    if ((response.toolCalls?.length ?? 0) !== 0) {
      throw Object.assign(
        new Error("PROJECTION_PERIMETER_VIOLATION: formal Auditor provider emitted a tool call"),
        { code: "PROJECTION_PERIMETER_VIOLATION" as const },
      );
    }
    return parseFormalAuditorResponseV0(response.content);
  }

  private async invokeFormalReviserV0(
    verified: VerifiedFormalReviserInvocationV0,
    signal: AbortSignal | undefined,
    beforePhysicalProviderCall: () => void,
  ): Promise<Readonly<{ revisedText: string; rawResponse: string }>> {
    const invocation = verified.invocation;
    if (
      invocation.payload.targetAgent !== "REVISER" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.bundleHash !== verified.bundleEnvelope.bundleHash ||
      invocation.agentContextId !== verified.bundleEnvelope.agentContextId ||
      invocation.executionContextId !== verified.handle.root.executionContextId
    ) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Reviser invocation authority is inconsistent");
    }
    const route = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    const response = await this.executeFormalProviderV0({
      agent: "reviser",
      stage: "revising",
      bookId: this.bookId,
      ...(this.chapter() > 0 ? { chapter: this.chapter() } : {}),
      messages: [
        {
          role: "system",
          content: "你是冻结上下文修订器。不得检索或调用工具；只能依据所给 PROSE_GENERATOR bundle 修订全文。",
        },
        {
          role: "user",
          content: [
            canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as JsonValue),
            "只输出 === REVISED_CONTENT === 区块和最终 === REVISION_END === 哨兵。",
          ].join("\n\n"),
        },
      ],
      route,
      ...(signal === undefined ? {} : { signal }),
    }, beforePhysicalProviderCall);
    if ((response.toolCalls?.length ?? 0) !== 0) {
      throw new Error("PROJECTION_PERIMETER_VIOLATION: formal Reviser provider emitted a tool call");
    }
    return Object.freeze({
      revisedText: parseFormalTaggedDraftV0(response.content, "REVISED_CONTENT", "REVISION_END", "formal Reviser"),
      rawResponse: response.content,
    });
  }

  async write(input: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertNoFrozenTransaction("write");
    const formal = this.activeFormalCapabilityView();
    if (
      formal !== undefined &&
      this.#formalWriterDraft !== undefined &&
      (this.#formalAuditorContext !== undefined || this.#formalReviserContext !== undefined)
    ) {
      const runId = this.activeRunId?.trim();
      const chapterSpecId = this.pendingChapterSpecReceipt?.artifactId;
      const chapterSpecRevision = this.pendingChapterSpecReceipt?.revision;
      if (!runId || chapterSpecId === undefined || chapterSpecRevision === undefined) {
        throw new Error("INCOMPLETE_CONTEXT_CONTRACT: retained formal Writer intent lacks its exact recovery identity");
      }
      const recovered = await this.recoverPipelineFormalChainV0(formal, { runId, chapterSpecId, chapterSpecRevision });
      if (recovered.status === "ABSENT") {
        throw new Error("CONTEXT_HASH_MISMATCH: accepted formal Writer intent cannot become absent on same-process retry");
      }
      this.#formalRecoveredChain = recovered;
      this.#readyWriterContext = recovered.ready;
      this.#formalWriterDraft = recovered.writerDraft;
      this.#formalAuditorContext = recovered.status === "AWAITING_AUDITOR" || recovered.status === "AUDITOR_RESULT_PENDING"
        ? recovered.auditor
        : undefined;
      this.#formalReviserContext = recovered.status === "AWAITING_REVISER"
        ? recovered.reviser
        : recovered.status === "COMMITTED" ? recovered.reviser : undefined;
      if (this.sm.phase() === "awaiting_write") {
        this.sm.transitionTo("writing", "user-invoke");
        this.sm.transitionTo("awaiting_review", "auto");
      }
      return Object.freeze({
        chapterText: recovered.status === "COMMITTED" ? recovered.finalDraft : recovered.writerDraft,
        formalDraftStatus: recovered.status === "COMMITTED"
          ? "COMMITTED"
          : recovered.status === "AWAITING_REVISER" ? "AWAITING_REVISER" : "AWAITING_AUDITOR",
        formalRecoveryStatus: recovered.status,
        ...(recovered.status === "COMMITTED" ? { formalArtifactCommit: recovered.artifactCommit } : {}),
      });
    }
    let writerInput: unknown;
    let frozenWriterRoute: ResolvedRoute | undefined;
    if (
      formal !== undefined &&
      this.#formalRecoveredChain !== undefined &&
      this.#formalRecoveredChain.status !== "ABSENT"
    ) {
      writerInput = input;
    } else if (formal !== undefined) {
      if (this.#readyWriterContext === undefined) {
        throw new Error("CONTEXT_HASH_MISMATCH: formal Writer runtime has no verified READY context");
      }
      const verified = await formal.runtime.verifyReadyWriterContext(this.#readyWriterContext);
      this.#readyWriterContext = verified;
      if (!isRecord(input)) {
        throw new Error("INCOMPLETE_CONTEXT_CONTRACT: Writer input must be an object");
      }
      const frozenLength = verified.validationContext.payload.lengthContract;
      const callerTarget = readWriterTargetWords(input);
      if (callerTarget !== undefined && callerTarget !== frozenLength.target) {
        throw new Error("CONTRACT_EDGE_MISMATCH: caller Writer target conflicts with frozen ChapterSpec length");
      }
      writerInput = {
        ...input,
        targetWords: frozenLength.target,
        softMin: frozenLength.minAcceptable,
        formalWriterContext: verified,
      };
      frozenWriterRoute = resolvedRouteFromFrozenTokenV0(verified.invocation.payload.payload.modelRoute);
      this.pinLengthContract(frozenLength);
    } else if (isRecord(input)) {
      const { formalWriterContext: _callerCraftedFormalContext, ...legacyInput } = input;
      writerInput = legacyInput;
    } else {
      writerInput = input;
    }
    const writerTargetWords = readWriterTargetWords(writerInput);
    if (writerTargetWords !== undefined && formal === undefined) {
      this.pinLengthContract(createDefaultLengthContract(writerTargetWords));
    }
    const phase = this.sm.phase();
    if (phase === "awaiting_review" || phase === "awaiting_decisions") {
      this.pendingProposal = undefined;
      this.pendingAudit = undefined;
      this.latestExtractorCandidates = undefined;
      this.sm.transitionTo("awaiting_write", "user-invoke");
    }
    this.sm.transitionTo("writing", "user-invoke");
    if (formal !== undefined && this.#formalRecoveredChain !== undefined && this.#formalRecoveredChain.status !== "ABSENT") {
      const recovered = this.#formalRecoveredChain;
      const chapterText = recovered.status === "COMMITTED" ? recovered.finalDraft : recovered.writerDraft;
      this.latestChapterText = chapterText;
      if (recovered.status === "COMMITTED") {
        this.#committedWriterArtifacts.set(this.chapter(), recovered.artifactCommit);
      }
      this.sm.transitionTo("awaiting_review", "auto");
      return Object.freeze({
        chapterText,
        formalDraftStatus: recovered.status === "COMMITTED"
          ? "COMMITTED"
          : recovered.status === "AWAITING_REVISER"
            ? "AWAITING_REVISER"
            : "AWAITING_AUDITOR",
        formalRecoveryStatus: recovered.status,
        ...(recovered.status === "COMMITTED" ? { formalArtifactCommit: recovered.artifactCommit } : {}),
      });
    }
    if (this.phase1Guardrail !== undefined) {
      const {
        selectedRoute: _composerRoute,
        blocker: _previousBlocker,
        emergencyContextReceipt: _previousReceipt,
        ...writerEntry
      } = this.phase1Guardrail;
      this.emitPhase1Guardrail({
        ...writerEntry,
        lifecycleStatus: "CONTEXT_READY",
        stage: "writing",
        validatorCoverage: {
          ...writerEntry.validatorCoverage,
          receiptByteVerification: "UNAVAILABLE",
          lengthPolicy: { coverage: "UNAVAILABLE" },
        },
        writerInvocationCount: this.phase1Guardrail.writerInvocationCount + 1,
      });
    }
    let selectedRoute: ResolvedRoute | undefined;
    const unsubscribeWriterCalls = this.bus.on("llm.call", (event) => {
      if (event.agent !== "writer") return;
      if (event.chapter !== undefined && event.chapter !== this.chapter()) return;
      selectedRoute = event.route;
      if (this.phase1Guardrail !== undefined) {
        this.emitPhase1Guardrail({
          ...this.phase1Guardrail,
          selectedRoute: event.route,
          writerModelCallCount:
            this.phase1Guardrail.writerModelCallCount + (event.providerRequestCount ?? 1),
        });
      }
    });
    let result: unknown;
    try {
      if (formal !== undefined) {
        const invokeUnderFence = formal.runtime.invokeFormalWriterUnderCurrentPinFence;
        if (invokeUnderFence === undefined) {
          throw new Error("CONTRACT_EDGE_MISMATCH: formal Writer runtime lacks one synchronous current-pin invocation fence");
        }
        result = await formal.runtime.invokeFormalWriterUnderCurrentPinFence!(
          this.#readyWriterContext!,
          (verified, beforePhysicalProviderCall) =>
            this.invokeFormalWriterV0(verified, signal, beforePhysicalProviderCall),
        );
        selectedRoute = frozenWriterRoute;
      } else {
        result = await this.invokeAgent(
          "writer",
          "writing",
          writerInput,
          signal,
          this.writerCodexReadToolHost(),
          {
            onResolvedRoute: (route) => {
              selectedRoute = route;
              if (this.phase1Guardrail !== undefined) {
                this.emitPhase1Guardrail({ ...this.phase1Guardrail, selectedRoute: route });
              }
            },
          },
        );
      }
    } catch (error) {
      if (formal !== undefined && this.sm.phase() === "writing") {
        this.sm.transitionTo("awaiting_write", "auto");
      }
      if (this.phase1Guardrail !== undefined && isEmergencyReceiptMismatch(error)) {
        this.emitPhase1Guardrail({
          ...this.phase1Guardrail,
          lifecycleStatus: "BLOCKED",
          stage: "writing",
          blocker: {
            code: "EMERGENCY_RECEIPT_MISMATCH",
            reason: error.reason,
          },
          validatorCoverage: {
            ...this.phase1Guardrail.validatorCoverage,
            receiptByteVerification: "UNAVAILABLE",
          },
          ...(selectedRoute !== undefined ? { selectedRoute } : {}),
        });
      }
      // TBO Ship1 B4: a cancelled/failed WRITING attempt used to leave no
      // trace (throw preceded the only emit) — the timeline then showed
      // nothing, or legacy synthesis mislabelled it a revision failure.
      // Emit an honest record, then rethrow unchanged (control flow intact).
      const aborted = error instanceof PipelineAbortError;
      const parentAttemptId = this.resumeContinuationAttemptId;
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter: this.chapter(),
        attemptId: `writer-${aborted ? "aborted" : "failed"}-${randomUUID()}`,
        ...(parentAttemptId !== undefined ? { parentAttemptId } : {}),
        agent: "writer",
        stage: "writing",
        status: aborted ? "aborted" : "failed",
        issueIds: [],
        reason: error instanceof Error ? error.message : String(error),
        causeCategory: causeFromThrown(error, aborted),
      });
      throw error;
    } finally {
      unsubscribeWriterCalls();
    }
    if (
      formal !== undefined &&
      this.#readyWriterContext !== undefined &&
      typeof result === "object" && result !== null && "chapterText" in result
    ) {
      const runtime = formal.runtime;
      const ready = this.#readyWriterContext;
      const formalDraft = String((result as { chapterText: unknown }).chapterText);
      try {
        this.#formalAuditorContext = await runtime.prepareFormalAuditor({ ready, draft: formalDraft });
        this.#formalReviserContext = undefined;
        this.#formalWriterDraft = formalDraft;
      } catch (error) {
        this.sm.transitionTo("awaiting_write", "auto");
        throw error;
      }
      result = Object.freeze({ ...result, formalDraftStatus: "AWAITING_AUDITOR" as const });
    }
    const receipt = readEmergencyContextReceipt(result);
    if (this.phase1Guardrail !== undefined && receipt !== undefined) {
      this.emitPhase1Guardrail({
        ...this.phase1Guardrail,
        lifecycleStatus: "PROMPT_VERIFIED",
        stage: "writing",
        emergencyContextReceipt: receipt,
        requiredRefSetHash: receipt.requiredRefSetHash,
        validatorCoverage: {
          ...this.phase1Guardrail.validatorCoverage,
          receiptByteVerification: "AVAILABLE",
        },
        ...(selectedRoute !== undefined ? { selectedRoute } : {}),
      });
    }
    // CORE PROMISE: Writer halts at awaiting_review. No automatic chain.
    this.sm.transitionTo("awaiting_review", "auto");
    if (typeof result === "object" && result !== null && "chapterText" in result) {
      this.latestChapterText = String((result as { chapterText: unknown }).chapterText);
    }
    const title = typeof result === "object" && result !== null && "chapterTitle" in result
      ? (result as { chapterTitle: unknown }).chapterTitle
      : undefined;
    this.latestChapterTitle =
      typeof title === "string" && title.trim().length > 0
        ? title.trim()
        : undefined;
    // Ship 5: the writer's draft becomes the committed root attempt. Draft
    // writes are authoritative — failures propagate (fail loud, spec §6).
    if (formal === undefined && this.draftStore && typeof this.latestChapterText === "string"
      && this.latestChapterText.trim().length > 0) {
      const parentAttemptId = this.resumeContinuationAttemptId;
      this.resumeContinuationAttemptId = undefined;
      const pinned = this.draftStore.createWriterAttempt({
        runId: this.activeRunId ?? "no-run",
        chapter: this.chapter(),
        ...(this.latestChapterTitle !== undefined ? { title: this.latestChapterTitle } : {}),
        text: this.latestChapterText,
        ...(parentAttemptId !== undefined ? { parentAttemptId } : {}),
      });
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter: this.chapter(),
        attemptId: pinned.attemptId,
        revision: pinned.revision,
        ...(parentAttemptId !== undefined ? { parentAttemptId } : {}),
        agent: "writer",
        stage: "writing",
        status: "committed",
        issueIds: [],
      });
    }
    return result;
  }

  private writerCodexReadToolHost(): AgentToolHost | undefined {
    // Codex is the only role/character source the Writer sees, so the store
    // alone gates these tools. The old seed-flag check guarded against a
    // partial Codex competing with the legacy compatibility context; that
    // context is gone, and generation cannot start before the migration has
    // committed anyway.
    if (!this.codexStore) return undefined;
    const atChapter = this.chapter();
    const readTools = createCodexReadTools({
      entries: this.codexEntries(),
      atChapter,
    });
    const attemptId = `writer-codex-read-${randomUUID()}`;
    return {
      attemptId,
      // AgentToolHost predates read-only tools and still carries a pinned
      // draft. This sentinel is never exposed as a mutation surface; Writer
      // filters the host to the two Codex read tools below.
      draft: {
        chapter: atChapter,
        attemptId,
        revision: "readonly",
        text: "",
        path: `codex://readonly/${this.bookId}/${atChapter}`,
      },
      tools: readTools.tools,
      executeTool: async (call) => readTools.execute(call.name, call.arguments),
    };
  }

  async extract(input: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertNoFrozenTransaction("extract");
    this.sm.transitionTo("awaiting_extract", "user-invoke");
    this.sm.transitionTo("extracting", "user-invoke");
    const result = await this.invokeAgent(
      "extractor",
      "extracting",
      input,
      signal,
    );
    this.latestExtractorCandidates = result;
    this.sm.transitionTo("awaiting_reconcile", "auto");
    return result;
  }

  async reconcile(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<StatePatchProposal> {
    this.assertNoFrozenTransaction("reconcile");
    this.sm.transitionTo("reconciling", "user-invoke");
    const reconcilerInput = this.enrichReconcilerInputWithCodex(input);
    const raw = (await this.invokeAgent(
      "reconciler",
      "reconciling",
      reconcilerInput,
      signal,
    )) as StatePatchProposal;
    const result = this.adoptProposal(raw);
    this.sm.transitionTo("awaiting_audit", "auto");
    return result;
  }

  private enrichReconcilerInputWithCodex(
    input: unknown,
    trustedChapterText = this.latestChapterText,
  ): unknown {
    // Always require CodexStore — fail loud via narrativeReadModelFor when absent.
    const readModel = this.narrativeReadModelFor(this.state);
    if (typeof input !== "object" || input === null) return input;
    const record = input as Record<string, unknown>;
    const sanitized = { ...record };
    delete sanitized.trustedEvidenceSourceHash;
    const trustedEvidenceSourceHash = typeof trustedChapterText === "string"
      ? hashReconcilerEvidenceSource(trustedChapterText)
      : undefined;
    return {
      ...sanitized,
      codexStore: this.codexStore,
      readModel,
      ...(trustedEvidenceSourceHash !== undefined ? { trustedEvidenceSourceHash } : {}),
    };
  }

  /**
   * Shared proposal adoption (reconcile() + the v4 background extraction
   * chain): attach cross-version drift warnings (plan §8) — computed here
   * rather than inside the agent so the contract stays narrow: the agent
   * owns delta + rationale; the pipeline owns "is this delta safe to
   * apply?" — then install as pendingProposal and announce.
   */
  private adoptProposal(raw: StatePatchProposal): StatePatchProposal {
    const parsedRaw = StatePatchProposalSchema.parse(raw);
    const activeChapter = this.chapter();
    if (parsedRaw.chapter !== activeChapter) {
      throw new Error(
        `Pipeline.adoptProposal: proposal chapter ${parsedRaw.chapter} does not match active chapter ${activeChapter}`,
      );
    }
    const newProv: SliceProvenance = {
      agent: parsedRaw.generatedBy.agent,
      promptVersion: parsedRaw.generatedBy.promptVersion,
      model: parsedRaw.generatedBy.model,
      chapter: this.chapter(),
    };
    const conflicts = detectCrossVersionDrift(
      this.state,
      parsedRaw.jsonDelta,
      newProv,
    );
    const warnings: CrossVersionWarning[] = conflicts.map((c) => ({
      sliceKey: c.sliceKey,
      existingPromptVersion: c.existing.promptVersion,
      existingAgent: c.existing.agent,
      newPromptVersion: newProv.promptVersion,
      newAgent: newProv.agent,
    }));
    const result: StatePatchProposal = {
      ...parsedRaw,
      crossVersionWarnings: warnings,
    };
    this.pendingProposal = result;
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId: result.proposalId,
      action: "created",
      actor: "system",
    });
    return result;
  }

  /** Ship4 B3: cached extraction-chain products. The key folds BOTH the
   *  draft text and the truth state (kole YELLOW-2): the cached raw proposal
   *  was generated against a specific truth — truth moved ⇒ natural miss and
   *  a full rerun, never a semantically stale patch. Cache holds LLM
   *  products only; safety (drift/小CA) is recomputed on every adopt. */
  private extractionCache?: {
    key: string;
    candidates: unknown;
    raw: StatePatchProposal;
  };

  /**
   * Component 5 v4 (spec §7.1): the round-1 background extraction chain on
   * normal chapters — extract → reconcile (initial proposal build) → 小CA
   * (the proposal carries the preflight verdict) — run OFF the phase
   * machine, sidecar-style, in parallel with the first audit. The revise
   * gate waits on `extractionChainState()` before releasing. Failures mark
   * the chain degraded (escape hatch: gate releases, accept routes through
   * the checkpoint repair lane) and emit a degradation event — never thrown
   * into the caller, never silent.
   */
  async runExtractionChain(
    input: {
      readonly chapterNumber: number;
      readonly chapterTitle: string;
      readonly chapterText: string;
    },
    signal?: AbortSignal,
  ): Promise<void> {
    this.assertNoFrozenTransaction("runExtractionChain");
    const cycleNonce = this.chapterCycleNonce;
    // Ship4 B3: same draft text + same truth ⇒ reuse the cached extractor/
    // reconciler products and skip the LLM chain (retry auditing re-entered
    // the chain at ~90s+ a pass). adoptProposal still runs: drift + conflict
    // surfaces are recomputed against the CURRENT truth every time.
    const cacheKey = extractionCacheKey(input.chapterText, this.state);
    const cached = this.extractionCache;
    if (cached !== undefined && cached.key === cacheKey) {
      if (!this.extractionContinuationStillCurrent(cycleNonce)) return;
      this.latestExtractorCandidates = cached.candidates;
      const adopted = this.adoptProposal(cached.raw);
      this.extractionChain = {
        status: "fresh",
        conflicts: adopted.storyConflictWarnings?.length ?? 0,
      };
      return;
    }
    this.extractionChain = { status: "running", conflicts: 0 };
    try {
      const candidates = await this.invokeAgent(
        "extractor",
        "extracting",
        {
          chapterNumber: input.chapterNumber,
          chapterTitle: input.chapterTitle,
          chapterText: input.chapterText,
        },
        signal,
      );
      if (!this.extractionContinuationStillCurrent(cycleNonce)) return;

      const reconcilerInput = this.enrichReconcilerInputWithCodex(
        {
          chapterNumber: input.chapterNumber,
          candidates,
          currentTruth: this.state,
        },
        input.chapterText,
      );
      const raw = (await this.invokeAgent(
        "reconciler",
        "reconciling",
        reconcilerInput,
        signal,
      )) as StatePatchProposal;
      if (!this.extractionContinuationStillCurrent(cycleNonce)) return;

      this.latestExtractorCandidates = candidates;
      const adopted = this.adoptProposal(raw);
      this.extractionCache = { key: cacheKey, candidates, raw };
      this.extractionChain = {
        status: "fresh",
        conflicts: adopted.storyConflictWarnings?.length ?? 0,
      };
    } catch (err) {
      // Frozen / cycle-stale: zero writes — no degraded bookkeeping or emit.
      if (!this.extractionContinuationStillCurrent(cycleNonce)) return;
      const aborted = err instanceof Error && err.name === "AbortError";
      this.extractionChain = {
        status: "degraded",
        conflicts: 0,
        error: err instanceof Error ? err.message : String(err),
      };
      if (!aborted) {
        this.bus.emit({
          type: "degradation",
          eventId: genId("deg"),
          timestamp: nowIso(),
          bookId: this.bookId,
          chapter: this.chapter(),
          source: "extraction-chain",
          reason: err instanceof Error ? err.message : String(err),
          attemptedAction: "background extract→reconcile→小CA (Component 5 v4)",
          fallbackAction:
            "gate releases degraded; accept routes through the checkpoint repair lane",
        });
      }
    }
  }

  /** Component 5 v4: read-only views for the workflow layer to seed its
   *  extraction workspace after the background chain lands. */
  pendingProposalView(): StatePatchProposal | undefined {
    return this.pendingProposal;
  }

  latestExtractorCandidatesView(): unknown {
    return this.latestExtractorCandidates;
  }

  /** v4 gate-readiness surface. idle → chain never launched this cycle
   *  (大CA chapters / legacy paths). */
  extractionChainState(): {
    readonly status: "idle" | "running" | "fresh" | "degraded";
    readonly conflicts: number;
    readonly error?: string;
  } {
    return this.extractionChain;
  }

  /**
   * Component 5 v4: adopt the watchdog-edited proposal after a round
   * publishes (workspace merge), then re-run 小CA over the edited delta's
   * chapter-new facts and rewrite the proposal's conflict surface so the
   * gate/story-conflict machinery sees the post-edit truth. Pure
   * deterministic re-check — no LLM.
   */
  replacePendingProposal(proposal: StatePatchProposal): StatePatchProposal {
    this.assertNoFrozenTransaction("replacePendingProposal");
    if (this.pendingProposal === undefined) {
      throw new Error(
        "Pipeline.replacePendingProposal: no pending proposal to replace (chain never seeded)",
      );
    }
    const chapter = proposal.jsonDelta.chapter;
    const newFacts = (proposal.jsonDelta.temporalFactOps?.upsert ?? []).filter(
      (fact) => fact.sourceChapter === chapter,
    );
    const preflight = consistencyPreflight(newFacts, this.state, chapter);
    const refreshed: StatePatchProposal = {
      ...proposal,
      storyConflictWarnings: preflight.warnings,
      riskBrief: computeRiskBrief(preflight.warnings),
    };
    this.pendingProposal = refreshed;
    if (this.extractionChain.status === "fresh" || this.extractionChain.status === "degraded") {
      this.extractionChain = {
        status: "fresh",
        conflicts: preflight.warnings.length,
      };
    }
    return refreshed;
  }

  /** Component 5 v4: route per-edit feed-dog drafts to the active run's
   *  coalescing queue. Mirrors setDraftEventSink — the Pipeline is
   *  constructed once at boot, the sink swaps per run. */
  setFeedDogSink(
    sink: ((draft: FeedDogMemoDraft, liveText: string) => void) | undefined,
  ): void {
    this.onFeedDog = sink;
  }

  async audit(input: unknown, signal?: AbortSignal): Promise<AuditReport> {
    this.assertNoFrozenTransaction("audit");
    const formal = this.activeFormalCapabilityView();
    if (formal !== undefined) {
      const { runtime, artifactPersistence } = formal;
      const recovered = this.#formalRecoveredChain;
      if (
        recovered !== undefined &&
        (recovered.status === "AWAITING_REVISER" || recovered.status === "COMMITTED")
      ) {
        if (this.sm.phase() === "awaiting_review") this.sm.transitionTo("awaiting_audit", "user-invoke");
        this.sm.transitionTo("auditing", "user-invoke");
        if (recovered.status === "AWAITING_REVISER") {
          this.#formalReviserContext = recovered.reviser;
        } else {
          this.#committedWriterArtifacts.set(this.chapter(), recovered.artifactCommit);
          this.#formalReviserContext = recovered.producerAgent === "REVISER" ? recovered.reviser : undefined;
        }
        const report = formalAuditReportFromIssueSetV0(recovered.issueSet, this.chapter());
        this.pendingAudit = report;
        this.lastVerificationScope = undefined;
        this.emitAuditLifecycleAndAdvance(report);
        return report;
      }
      const auditor = this.#formalAuditorContext;
      const ready = this.#readyWriterContext;
      const draft = this.#formalWriterDraft;
      if (auditor === undefined || ready === undefined || draft === undefined) {
        throw new Error("CONTEXT_HASH_MISMATCH: formal Auditor runtime has no exact Writer draft intent");
      }
      if (this.sm.phase() === "awaiting_review") {
        this.sm.transitionTo("awaiting_audit", "user-invoke");
      }
      this.sm.transitionTo("auditing", "user-invoke");
      try {
        let decision = await recoverPipelineFormalAuditorV0(
          runtime,
          artifactPersistence,
          ready,
          draft,
          auditor,
        );
        if (decision === undefined) {
          const invokeUnderFence = runtime.invokeFormalAuditorUnderCurrentPinFence;
          if (invokeUnderFence === undefined) {
            throw new Error("CONTRACT_EDGE_MISMATCH: formal Auditor runtime lacks one synchronous current-pin invocation fence");
          }
          const formalIssueDecision = await runtime.invokeFormalAuditorUnderCurrentPinFence!(
            auditor,
            (verified, beforePhysicalProviderCall) =>
              this.invokeFormalAuditorV0(verified, signal, beforePhysicalProviderCall),
          );
          decision = await acceptPipelineFormalAuditorV0(
            runtime,
            artifactPersistence,
            ready,
            draft,
            auditor,
            formalIssueDecision,
          );
        }
        if (decision.status === "WRITER_ACCEPTED") {
          this.#committedWriterArtifacts.set(this.chapter(), decision.artifactCommit);
          this.#formalReviserContext = undefined;
        } else {
          this.#formalReviserContext = decision.reviser;
        }
        const report = formalAuditReportV0(decision, this.chapter());
        this.pendingAudit = report;
        this.lastVerificationScope = undefined;
        this.emitAuditLifecycleAndAdvance(report);
        return report;
      } catch (error) {
        if (this.sm.phase() === "auditing") this.sm.transitionTo("awaiting_review", "auto");
        throw error;
      }
    }
    this.sm.transitionTo("auditing", "user-invoke");
    const auditorInput = this.enrichAuditorInputWithCodex(input);
    const result = (await this.invokeAgent(
      "auditor",
      "auditing",
      auditorInput,
      signal,
    )) as AuditReport;
    this.pendingAudit = result;
    // A fresh audit supersedes the scope derived from the previous revise.
    this.lastVerificationScope = undefined;
    this.emitAuditLifecycleAndAdvance(result);
    return result;
  }

  private enrichAuditorInputWithCodex(input: unknown): unknown {
    // Always require CodexStore — fail loud via narrativeReadModelFor when absent.
    const readModel = this.narrativeReadModelFor(this.state);
    if (typeof input !== "object" || input === null) return input;
    return {
      ...(input as object),
      codex: this.codexEntries(),
      readModel,
    };
  }

  /**
   * Audit Token Economy v1: the re-audit scope derived from the last
   * audit-driven revise. The workflow reads this after revise() returns to
   * decide whether (and with which module subset) to re-audit. undefined →
   * no audit-driven revise has run since the last audit / cycle reset.
   */
  verificationScope(): AuditScope | undefined {
    return this.lastVerificationScope;
  }

  /**
   * Audit Token Economy v1: install a deterministically synthesized audit
   * report for a "targeted" round — no auditor LLM call. Walks the same
   * state transitions and emits the same audit.lifecycle event as audit(),
   * so the run recorder, transcript and approve() preconditions are
   * indistinguishable from a real audit.
   */
  installSynthesizedAudit(report: AuditReport): AuditReport {
    this.assertNoFrozenTransaction("installSynthesizedAudit");
    this.sm.transitionTo("auditing", "user-invoke");
    this.pendingAudit = report;
    this.lastVerificationScope = undefined;
    this.emitAuditLifecycleAndAdvance(report);
    return report;
  }

  private emitAuditLifecycleAndAdvance(result: AuditReport): void {
    this.bus.emit({
      type: "audit.lifecycle",
      eventId: genId("alf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      reportId: result.reportId,
      action: "generated",
      actor: "system",
    });
    this.sm.transitionTo("awaiting_decisions", "auto");
  }

  /**
   * Revise the current chapter draft.
   *
   * Two entry shapes:
   *
   * - **Audit-driven (the 6 original modes)**: Caller must be at
   *   `awaiting_decisions` with a generated audit. Input includes
   *   `{ mode, issues, chapterText }` where mode is one of polish /
   *   rewrite / rework / anti-detect / spot-fix / auto.
   *
   * - **Instruct (Subproject D)**: Caller passes `{ mode: "instruct",
   *   instruction, scope? }`. No `pendingAudit` is required. The pipeline
   *   accepts the call from either `awaiting_decisions` (legacy path —
   *   user iterated audit then realized they want a single tweak) or
   *   `awaiting_review` (no audit was ever run for this draft).
   *
   * On success the revised chapter text replaces `latestChapterText` so
   * the snapshot at approve-time captures the revision, not the
   * pre-revision draft. State / hooks / summaries remain untouched —
   * they are re-derived by Extractor/Reconciler if the caller re-runs
   * those stages.
   */
  async revise(input: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertNoFrozenTransaction("revise");
    const formal = this.activeFormalCapabilityView();
    if (formal !== undefined) {
      const { runtime, artifactPersistence } = formal;
      const reviser = this.#formalReviserContext;
      if (reviser === undefined) throw new Error("CONTEXT_HASH_MISMATCH: formal Reviser runtime has no exact issue/task intent");
      if (this.sm.phase() !== "awaiting_decisions") {
        throw new Error(`Pipeline.revise: formal Reviser only allowed at awaiting_decisions, current phase is ${this.sm.phase()}`);
      }
      this.sm.transitionTo("awaiting_revise", "user-invoke");
      this.sm.transitionTo("revising", "user-invoke");
      let result: unknown;
      try {
        const retainedDraft = await runtime.readFormalReviserResultDraft({ reviser });
        if (retainedDraft === undefined) {
          const invokeUnderFence = runtime.invokeFormalReviserUnderCurrentPinFence;
          if (invokeUnderFence === undefined) {
            throw new Error("CONTRACT_EDGE_MISMATCH: formal Reviser runtime lacks one synchronous current-pin invocation fence");
          }
          result = await runtime.invokeFormalReviserUnderCurrentPinFence!(
            reviser,
            (verified, beforePhysicalProviderCall) =>
              this.invokeFormalReviserV0(verified, signal, beforePhysicalProviderCall),
          );
        } else {
          result = Object.freeze({ revisedText: retainedDraft });
        }
      } catch (error) {
        this.sm.transitionTo("awaiting_decisions", "auto");
        throw error;
      }
      try {
        if (!isRecord(result) || typeof result.revisedText !== "string") {
          throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Reviser returned no exact revised draft");
        }
        const formalCommit = await finalizePipelineReviserArtifactV0(
          runtime,
          artifactPersistence,
          reviser,
          result.revisedText,
        );
        if (formalCommit.status === "BLOCKED") {
          throw Object.assign(new Error(`${formalCommit.code}: formal Reviser artifact finalization blocked`), {
            code: formalCommit.code,
            artifactCommit: formalCommit,
          });
        }
        this.#committedWriterArtifacts.set(this.chapter(), formalCommit);
        this.latestChapterText = result.revisedText;
        this.pendingAudit = undefined;
        this.#formalReviserContext = undefined;
        this.#formalRecoveredChain = undefined;
        this.sm.transitionTo("awaiting_review", "auto");
        return Object.freeze({ ...result, formalArtifactCommit: formalCommit });
      } catch (error) {
        if (this.sm.phase() === "revising") this.sm.transitionTo("awaiting_decisions", "auto");
        throw error;
      }
    }
    const phase = this.sm.phase();
    const mode = extractMode(input);
    const isInstruct = mode === "instruct";
    let agentInput = input;

    if (!isInstruct) {
      // Audit-driven modes keep the original pre-audit guard.
      if (!this.pendingAudit) {
        throw new Error(
          "Pipeline.revise: no pending audit; reviser cannot run without an audit report (instruct mode is the only exception)",
        );
      }
      if (phase !== "awaiting_decisions") {
        throw new Error(
          `Pipeline.revise: audit-driven modes only allowed at awaiting_decisions, current phase is ${phase}`,
        );
      }
      const enriched = enrichAuditDrivenReviseInput(input, this.pendingAudit, mode);
      agentInput = enriched;
      // Audit Token Economy v1: stash the next re-audit's scope. Computed
      // here (not in the workflow) because only the enriched input carries
      // the authoritative verificationLevel + selected working set.
      this.lastVerificationScope = resolveAuditScope(
        enriched.verificationLevel,
        enriched.selectedIssues,
      );
    } else {
      // Instruct mode: allow awaiting_review (no audit yet) OR
      // awaiting_decisions (audit ran, user wants a freeform tweak now).
      if (phase !== "awaiting_review" && phase !== "awaiting_decisions") {
        throw new Error(
          `Pipeline.revise (instruct): only allowed at awaiting_review or awaiting_decisions, current phase is ${phase}`,
        );
      }
    }

    const tasteSpec = renderTasteSpec(effectiveTasteRules(this.state)).join("\n");
    if (tasteSpec) {
      agentInput = withTasteSpec(agentInput, tasteSpec);
    }

    this.sm.transitionTo("awaiting_revise", "user-invoke");
    this.sm.transitionTo("revising", "user-invoke");
    // Ship 4/5: audit-driven modes run through the transactional edit-tool
    // path when a DraftStore is configured. instruct + store-less callers
    // keep the legacy whole-text contract.
    const result = this.draftStore && !isInstruct
      ? await this.reviseThroughDraftStore(this.draftStore, agentInput, mode, signal)
      : await this.invokeAgent("reviser", "revising", agentInput, signal);
    // Capture revised text so snapshot at approve-time reflects the revision.
    if (
      typeof result === "object"
      && result !== null
      && "revisedText" in result
    ) {
      const text = (result as { revisedText: unknown }).revisedText;
      if (typeof text === "string" && text.length > 0) {
        this.latestChapterText = text;
      }
    }
    // Component 5 v4: on streaming-watchdog chapters the pending proposal is
    // chain-owned — seeded off-phase by runExtractionChain and incrementally
    // maintained across revise rounds (watchdog merge → replacePendingProposal).
    // Clearing it here would strand that merge ("no pending proposal to
    // replace"). Chain idle/degraded keeps the v3 invalidation: those shapes
    // rebuild the proposal in the post-accept extract/reconcile segment.
    if (this.extractionChain.status !== "fresh") {
      this.pendingProposal = undefined;
      this.latestExtractorCandidates = undefined;
    }
    this.pendingAudit = undefined;
    this.sm.transitionTo("awaiting_review", "auto");
    return result;
  }

  /**
   * Ship 4/5 — transactional Reviser invocation over the DraftStore:
   *
   *   pin head (lazy import seed) → begin revision workspace → scratch +
   *   toolHost → agent edit-tool loop → deterministic guard → CAS publish
   *   or fail-closed (head untouched).
   *
   * Always returns a ReviserOutput-shaped object whose `revisedText` is the
   * published head text on success or the parent text on failure, so the
   * downstream handler contract (checkpoints, rounds, effectiveChapterText)
   * keeps working unchanged.
   */
  private async reviseThroughDraftStore(
    store: DraftStore,
    agentInput: unknown,
    mode: string | undefined,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const chapter = this.chapter();
    const runId = this.activeRunId ?? "no-run";
    const inputRecord = isRecord(agentInput) ? agentInput : {};
    const liveText = typeof inputRecord.chapterText === "string"
      ? inputRecord.chapterText
      : this.latestChapterText ?? "";

    // 1. Pin head. Seed an import root when the store has no head for this
    //    chapter (restored/staged runs predating the attempt model) or the
    //    live working text drifted from the head (state restored without
    //    going through the store). Head is authority going forward.
    let head = store.tryPinHead(chapter);
    if (head === undefined || head.text !== liveText) {
      if (liveText.trim().length === 0) {
        throw new Error("Pipeline.revise: no chapter text available to seed the draft head");
      }
      head = store.createImportAttempt({ runId, chapter, text: liveText });
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter,
        attemptId: head.attemptId,
        revision: head.revision,
        agent: "importer",
        stage: "import",
        status: "committed",
        issueIds: [],
      });
    }

    const issues = auditIssuesFromUnknown(inputRecord.issues) ?? [];
    const issueIds = issues.map((issue) => issue.id);

    // 2. Begin workspace + scratch + tool host.
    const workspace = store.beginRevisionAttempt({
      runId,
      chapter,
      parentAttemptId: head.attemptId,
      parentRevision: head.revision,
      mode: mode ?? "auto",
      issueIds,
    });
    this.emitDraftEvent({
      kind: "draft-attempt",
      chapter,
      attemptId: workspace.attemptId,
      parentAttemptId: head.attemptId,
      parentRevision: head.revision,
      agent: "reviser",
      stage: "revising",
      status: "working",
      issueIds,
    });
    const scratch = createDraftEditScratch({
      attemptId: workspace.attemptId,
      text: workspace.text,
    });
    const toolHost: AgentToolHost = {
      attemptId: workspace.attemptId,
      draft: {
        chapter,
        attemptId: head.attemptId,
        revision: head.revision,
        text: head.text,
        path: head.path,
      },
      tools: DRAFT_EDIT_TOOLS,
      executeTool: async (call) => {
        const result = await executeDraftToolCall(scratch, call);
        this.emitEditOpEvent(workspace.attemptId, call, result, scratch);
        // Component 5 v4: a successful edit carrying an entityImpact
        // declaration feeds the dog. Lenient re-parse — a malformed call
        // already surfaced through `result`, never through this hook.
        if (result.ok && this.onFeedDog) {
          try {
            const draft = feedDogDraftFromToolCall(parseDraftToolCall({
              id: call.id,
              name: call.name,
              arguments: call.arguments,
            }));
            // scratch.text is post-edit at this point — the live revising
            // draft, so the watchdog's clips can locate mid-round anchors.
            if (draft) this.onFeedDog(draft, scratch.text);
          } catch {
            // allow-silent-fallback: feed-dog is an auxiliary signal; the
            // edit itself succeeded and 小CA re-validation remains the
            // backstop for undeclared impacts.
          }
        }
        return result;
      },
    };

    const failClosed = (
      reason: string,
      status: "failed" | "aborted",
      causeCategory?: DraftAttemptCauseCategory,
    ): void => {
      try {
        store.failAttempt({ workspaceId: workspace.workspaceId, reason });
      } catch {
        // allow-silent-fallback: attempt bookkeeping must not mask the
        // original failure; head was never touched.
      }
      this.emitDraftEvent({
        kind: "draft-attempt",
        chapter,
        attemptId: workspace.attemptId,
        parentAttemptId: head.attemptId,
        parentRevision: head.revision,
        agent: "reviser",
        stage: "revising",
        status,
        issueIds,
        reason,
        // B4: default every reviser failure to stage-error so archived
        // events always carry a cause; call sites override with specifics.
        causeCategory: causeCategory ?? "stage-error",
      });
    };

    // 3. Agent-side bounded edit-tool loop.
    let agentResult: unknown;
    try {
      agentResult = await this.invokeAgent("reviser", "revising", agentInput, signal, toolHost);
    } catch (error) {
      const aborted = error instanceof PipelineAbortError;
      failClosed(
        aborted ? "aborted" : (error instanceof Error ? error.message : String(error)),
        aborted ? "aborted" : "failed",
        causeFromThrown(error, aborted),
      );
      throw error;
    }

    const resultRecord = isRecord(agentResult) ? agentResult : {};
    const toolLoop = isRecord(resultRecord.toolLoop) ? resultRecord.toolLoop : undefined;
    const unresolvedOutput = (reason: string): unknown => ({
      ...resultRecord,
      revisedText: head.text,
      fixedIssueIds: [],
      revisionAttempt: {
        attemptId: workspace.attemptId,
        status: "failed",
        reason,
      },
    });
    const issueIdsWithAppliedEdits = (): string[] => {
      const seen = new Set<string>();
      for (const edit of scratch.applied) {
        for (const issueId of edit.operation.issueIds) {
          if (issueIds.includes(issueId)) seen.add(issueId);
        }
      }
      return [...seen];
    };

    if (toolLoop === undefined || toolLoop.status !== "finished") {
      const reason = typeof toolLoop?.reason === "string"
        ? toolLoop.reason
        : "reviser tool loop did not finish";
      const evidencedIssueIds = issueIdsWithAppliedEdits();
      if (evidencedIssueIds.length === 0) {
        failClosed(reason, "failed", causeFromReviseReason(reason));
        return unresolvedOutput(reason);
      }
      const guard = evaluateDraftRevisionGuard({
        parent: head,
        finalText: scratch.text,
        selectedIssues: issues,
        fixedIssueIds: evidencedIssueIds,
        appliedEdits: scratch.applied,
        mode: isBroaderRewriteMode(mode) ? "broad-rewrite" : "issue-bundle",
      });
      if (guard.status === "failed") {
        const guardReason = guard.errors
          .map((entry) => `${entry.code}: ${entry.detail}`)
          .join("; ");
        failClosed(guardReason, "failed");
        return unresolvedOutput(guardReason);
      }
      return this.publishDraftStoreRevision({
        store,
        workspace,
        head,
        scratch,
        chapter,
        issueIds,
        acceptedIssueIds: guard.acceptedIssueIds,
        resultRecord,
        unresolvedOutput,
        failClosed,
      });
    }

    // 4. Deterministic guard before publish (spec §9).
    const finish = isRecord(toolLoop.finish) ? toolLoop.finish : {};
    const claimedIds = Array.isArray(finish.fixedIssueIds)
      ? finish.fixedIssueIds.filter((id): id is string => typeof id === "string")
      : [];
    const guard = evaluateDraftRevisionGuard({
      parent: head,
      finalText: scratch.text,
      selectedIssues: issues,
      fixedIssueIds: claimedIds,
      appliedEdits: scratch.applied,
      mode: isBroaderRewriteMode(mode) ? "broad-rewrite" : "issue-bundle",
    });
    if (guard.status === "failed") {
      const reason = guard.errors
        .map((entry) => `${entry.code}: ${entry.detail}`)
        .join("; ");
      failClosed(reason, "failed");
      return unresolvedOutput(reason);
    }

    // 5. Atomic CAS publish.
    return this.publishDraftStoreRevision({
      store,
      workspace,
      head,
      scratch,
      chapter,
      issueIds,
      acceptedIssueIds: guard.acceptedIssueIds,
      resultRecord,
      unresolvedOutput,
      failClosed,
    });
  }

  private publishDraftStoreRevision(args: {
    readonly store: DraftStore;
    readonly workspace: DraftRevisionWorkspace;
    readonly head: PinnedDraft;
    readonly scratch: DraftEditScratch;
    readonly chapter: number;
    readonly issueIds: readonly string[];
    readonly acceptedIssueIds: readonly string[];
    readonly resultRecord: Record<string, unknown>;
    readonly unresolvedOutput: (reason: string) => unknown;
    readonly failClosed: (reason: string, status: "failed" | "aborted") => void;
  }): unknown {
    const {
      store,
      workspace,
      head,
      scratch,
      chapter,
      issueIds,
      acceptedIssueIds,
      resultRecord,
      unresolvedOutput,
      failClosed,
    } = args;
    let published: PinnedDraft;
    try {
      published = store.publishRevisionAttempt({
        workspaceId: workspace.workspaceId,
        expectedParentRevision: head.revision,
        finalText: scratch.text,
        editOps: scratch.applied.map((edit) => edit.operation),
      });
    } catch (error) {
      if (error instanceof DraftCasError) {
        // The store already marked the workspace failed (stale_head).
        this.emitDraftEvent({
          kind: "draft-attempt",
          chapter,
          attemptId: workspace.attemptId,
          parentAttemptId: head.attemptId,
          parentRevision: head.revision,
          agent: "reviser",
          stage: "revising",
          status: "failed",
          issueIds,
          reason: "stale_head",
        });
        return unresolvedOutput("stale_head");
      }
      failClosed(error instanceof Error ? error.message : String(error), "failed");
      throw error;
    }
    this.emitDraftEvent({
      kind: "draft-attempt",
      chapter,
      attemptId: published.attemptId,
      parentAttemptId: head.attemptId,
      parentRevision: head.revision,
      revision: published.revision,
      agent: "reviser",
      stage: "revising",
      status: "committed",
      issueIds,
    });
    return {
      ...resultRecord,
      revisedText: published.text,
      fixedIssueIds: acceptedIssueIds,
    };
  }

  /** Translate one tool-call result into a transcript edit-op event. */
  private emitEditOpEvent(
    attemptId: string,
    call: ToolCall,
    result: AgentToolResult,
    scratch: DraftEditScratch,
  ): void {
    const toolName = isDraftToolName(call.name) ? call.name : "replace_range";
    if (!result.ok) {
      const args = isRecord(call.arguments) ? call.arguments : {};
      this.emitDraftEvent({
        kind: "edit-op",
        attemptId,
        opId: `err-${call.id}`,
        state: "failed",
        tool: toolName,
        issueIds: Array.isArray(args.issueIds)
          ? args.issueIds.filter((id): id is string => typeof id === "string")
          : [],
        summary: typeof args.summary === "string" ? args.summary : "",
        error: {
          code: result.error?.code ?? "tool_error",
          message: result.error?.message ?? "tool call failed",
        },
      });
      return;
    }
    const data = isRecord(result.data) ? result.data : {};
    if (data.kind === "finish-revision") {
      this.emitDraftEvent({
        kind: "edit-op",
        attemptId,
        opId: `finish-${call.id}`,
        state: "applied",
        tool: "finish_revision",
        issueIds: Array.isArray(data.fixedIssueIds)
          ? data.fixedIssueIds.filter((id): id is string => typeof id === "string")
          : [],
        summary: typeof data.summary === "string" ? data.summary : "",
      });
      return;
    }
    if (data.kind === "edit-applied") {
      const edit = scratch.applied.at(-1);
      if (edit === undefined) return;
      this.emitDraftEvent({
        kind: "edit-op",
        attemptId,
        opId: edit.operation.opId,
        state: "applied",
        tool: edit.operation.tool,
        issueIds: [...edit.operation.issueIds],
        summary: edit.operation.summary,
        range: {
          baselineRevision: edit.range.baselineRevision,
          charStart: edit.range.charStart,
          charEnd: edit.range.charEnd,
          lineStart: edit.range.lineStart,
          lineEnd: edit.range.lineEnd,
        },
        ...(edit.operation.oldText !== undefined
          ? { oldSnippet: truncateSnippet(edit.operation.oldText) }
          : {}),
        ...(edit.operation.newText !== undefined
          ? { newSnippet: truncateSnippet(edit.operation.newText) }
          : {}),
        stats: edit.stats,
      });
    }
  }

  /**
   * Apply the pending proposal and commit a chapter snapshot.
   * Requires the pipeline to be at `awaiting_decisions` with both a
   * proposal and an audit recorded for this cycle. This is the only
   * code path that mutates `state`.
   */
  /** Codex entry ids written by the last successful approve() batch (deduped). */
  getLastApproveCodexChangedIds(): string[] {
    return [...this.lastApproveCodexChangedIds];
  }

  getLastApproveReconciliationDiagnostics(): ReconcilerCodexDiagnostic[] {
    return structuredClone(this.lastApproveReconciliationDiagnostics);
  }

  approve(decidedBy = "user"): RuntimeState {
    // Frozen rewind blocks approve before any lastApprove clear / gate work.
    if (this.pendingRewindTransaction) {
      throw new Error(
        `Pipeline.approve: rewind transaction ${this.pendingRewindTransaction.txId} is frozen; `
          + "Pipeline is globally read-only until rewind() exact-resume succeeds (fail-closed)",
      );
    }
    // Same position, same reason: a frozen rule-writeback holds a snapshot
    // payload for this chapter that it will write verbatim on resume, so
    // approve must not commit its own truth first. Must sit ahead of the
    // lastApprove clears and every continuity gate below — refusing later would
    // already have mutated observable state under a frozen read-only Pipeline.
    if (this.pendingRuleWritebackTransaction) {
      throw new Error(
        `Pipeline.approve: rule-writeback transaction `
          + `${this.pendingRuleWritebackTransaction.txId} is frozen; `
          + "Pipeline is globally read-only until it resolves (fail-closed)",
      );
    }
    this.assertFormalCommittedDraftCurrent("approve");
    this.assertArtifactAcceptable();
    this.lastApproveCodexChangedIds = [];
    this.lastApproveReconciliationDiagnostics = [];
    if (!this.pendingProposal || !this.pendingAudit) {
      throw new Error(
        "Pipeline.approve: no pending proposal/audit; nothing to apply",
      );
    }
    if (
      (this.pendingContinuityAudit !== undefined
        && !isContinuitySettled(this.pendingContinuityAudit))
      || (this.pendingContinuityFailure !== undefined && !this.continuitySkipped)
      || (this.isContinuityAuditDue()
        && this.pendingContinuityAudit === undefined
        && this.pendingContinuityFailure === undefined
        // P7-3 sidecar-only: allow through when sidecar has an attached review or
        // CA was overridden as unavailable (no old gate ran in either case).
        && this._caAttempt?.status !== "attached"
        && !this._caUnavailableOverridden)
      || this.sidecarReleaseGateUnresolved()
    ) {
      throw new Error("Pipeline.approve: continuity gate unresolved");
    }
    const proposal = this.pendingProposal;

    // Frozen UoW retry: memory gates only — never re-run OCC / list /
    // reconciliation / state transforms against partially reloaded stores.
    if (this.bookTransactionContext && this.pendingApproveTransaction) {
      return this.resumeFrozenApproveTransaction(decidedBy, proposal);
    }

    const checkpointCodexOps = proposal.codexOps ?? [];
    // Compatibility checkpoints may be parsed for inspection, but an old
    // versionless op has no OCC baseline. Reject it while the gate is still
    // retryable; `applying` is a durable post-approval signal to desktop.
    const approvedCheckpointCodexOps = checkpointCodexOps.length > 0
      ? requireOccCodexOpsForApproval(checkpointCodexOps)
      : [];
    if (this.codexStore && approvedCheckpointCodexOps.length > 0) {
      assertCheckpointCodexOpsCurrent(
        approvedCheckpointCodexOps,
        this.codexStore.list(),
      );
    }
    if (proposal.codexEmission && !this.codexStore) {
      throw new Error(
        "Pipeline.approve: codexEmission requires the current book CodexStore",
      );
    }
    const reconciliationPlan = proposal.codexEmission
      ? planReconciliationPolicy({
          bookId: this.bookId,
          emission: proposal.codexEmission,
          entries: this.codexStore!.list(),
          createdAt: proposal.generatedAt,
          generatedBy: {
            agent: proposal.generatedBy.agent,
            ...(proposal.generatedBy.model !== undefined
              ? { model: proposal.generatedBy.model }
              : {}),
          },
        })
      : undefined;
    if (
      reconciliationPlan
      && reconciliationPlan.pendingProposals.length > 0
      && !this.codexProposalStore
    ) {
      throw new Error(
        "Pipeline.approve: pending Codex proposals require the current book CodexProposalStore",
      );
    }
    const provenance: SliceProvenance = {
      agent: this.pendingProposal.generatedBy.agent,
      promptVersion: this.pendingProposal.generatedBy.promptVersion,
      model: this.pendingProposal.generatedBy.model,
      chapter: this.chapter(),
    };

    if (this.bookTransactionContext) {
      return this.approveViaBookTransaction({
        decidedBy,
        proposal,
        approvedCheckpointCodexOps,
        reconciliationPlan,
        provenance,
      });
    }

    let newState: RuntimeState;
    const batchChangedIds: string[] = [];
    if (this.codexStore && checkpointCodexOps.length > 0) {
      const first = this.codexStore.applyOps(approvedCheckpointCodexOps, "extracted");
      batchChangedIds.push(...first.changedIds);
      // RETIRE-b T9: no routing step. The reconciler strips the Codex-owned
      // buckets from every proposal it emits and nothing else in production
      // writes them, so there is nothing here to translate.
      newState = applyDelta(this.state, proposal.jsonDelta, {
        generatedBy: provenance,
      });
    } else {
      newState = applyDelta(this.state, proposal.jsonDelta, {
        generatedBy: provenance,
      });
    }
    const chapterNumber = this.chapter();
    if (this.pendingStoryConflictDecisions.length > 0) {
      const warnings = this.pendingProposal.storyConflictWarnings ?? [];
      const upserts: TemporalFact[] = [];
      for (const decision of this.pendingStoryConflictDecisions) {
        const warning = warnings.find((w) => w.id === decision.warningId);
        if (!warning) continue;
        const oldId = warning.oldFactIds[0];
        const newId = warning.newFactIds[0];
        const oldFact = newState.temporalFacts.find((f) => f.id === oldId);
        const newFactRec = newState.temporalFacts.find((f) => f.id === newId);
        if (!oldFact || !newFactRec) continue;
        upserts.push({
          ...oldFact,
          status: "superseded",
          validUntil: newFactRec.validFrom - 1,
        });
        upserts.push({ ...newFactRec, status: "canonical" });
      }
      if (upserts.length > 0) {
        newState = applyDelta(newState, {
          chapter: chapterNumber,
          summaryAppends: [],
          summaryConsolidations: [],
          notes: [],
          temporalFactOps: { upsert: upserts, retract: [], expire: [] },
        });
      }
    }
    let intervalSuggestionEvent: Parameters<EventBus["emit"]>[0] | undefined;
    let committedContinuityReview: ContinuityAuditReview | undefined;
    if (this.pendingContinuityFailureCacheEntries.length > 0) {
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditCacheOps: {
          upsert: [...this.pendingContinuityFailureCacheEntries],
          setCuratorStatus: [],
        },
        notes: [],
      });
    }
    if (this.pendingContinuityAudit !== undefined) {
      committedContinuityReview = this.pendingContinuityAudit;
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditReviewOps: {
          upsert: [this.pendingContinuityAudit],
          addAcceptance: [],
        },
        continuityAuditCacheOps: {
          upsert: [
            buildValidContinuityCacheEntry(
              this.pendingContinuityAudit,
              this.pendingContinuityPreflightWarnings,
            ),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        lastValidContinuityAuditChapter: chapterNumber,
        forceContinuityAuditNextChapter: false,
      };
      // P7-3 sidecar: when sidecar data is present, derive pass outcome from it.
      // A "clean" pass requires the sidecar review to be passed with no overrides.
      // If CA was unavailable (overridden), skip the counter update entirely.
      // If the sidecar has no data, fall back to the old continuity-gate pass logic.
      if (!this._caUnavailableOverridden) {
        const caPassedClean = this._caAttempt?.status === "attached"
          && this._caAttempt.review?.status === "passed"
          && !this._caWarnBlockOverridden
          && !this._caUnavailableOverridden;
        const passed = this._caAttempt !== undefined
          ? !!caPassedClean
          : continuityBlockingIssues(this.pendingContinuityAudit).length === 0;
        const passUpdate = this.withContinuityPassOutcome(newState, passed, chapterNumber);
        newState = passUpdate.state;
        intervalSuggestionEvent = passUpdate.event;
      }
      // else: CA unavailable override — leave consecutiveContinuityPasses unchanged
    } else if (this.pendingContinuityFailure !== undefined && this.continuitySkipped) {
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditCacheOps: {
          upsert: [
            buildClosedContinuityCacheEntry({
              chapterRange: this.pendingContinuityFailure.chapterRange,
              outcome: "skipped",
              failureClass: this.pendingContinuityFailure.failureClass,
              reason:
                this.continuitySkipReason
                ?? this.pendingContinuityFailure.reason
                ?? "continuity gate skipped",
              modelTrace: this.pendingContinuityFailure.modelTrace,
            }),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        ...(!this._caUnavailableOverridden
          ? { lastValidContinuityAuditChapter: chapterNumber }
          : {}),
        forceContinuityAuditNextChapter: this._caUnavailableOverridden ? true : false,
        // P7-3: CA unavailable override leaves the counter unchanged; only
        // a genuine skip (no sidecar override) resets the pass counter.
        ...(!this._caUnavailableOverridden ? { consecutiveContinuityPasses: 0 } : {}),
      };
    } else if (
      this._caAttempt?.status === "attached"
      && this._caAttempt.review !== undefined
    ) {
      // P7-3 sidecar-only path: the sidecar ran instead of the old serial gate.
      // Persist the sidecar review as the committed CA review + cache entry.
      const sidecarReview = this._caAttempt.review;
      committedContinuityReview = sidecarReview;
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditReviewOps: {
          upsert: [sidecarReview],
          addAcceptance: [],
        },
        continuityAuditCacheOps: {
          upsert: [
            buildValidContinuityCacheEntry(
              sidecarReview,
              this.pendingContinuityPreflightWarnings,
            ),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        lastValidContinuityAuditChapter: chapterNumber,
        forceContinuityAuditNextChapter: false,
      };

      // Counter logic: same as the pendingContinuityAudit branch
      if (!this._caUnavailableOverridden) {
        const caPassedClean =
          sidecarReview.status === "passed"
          && !this._caWarnBlockOverridden;
        const passUpdate = this.withContinuityPassOutcome(
          newState,
          caPassedClean,
          chapterNumber,
        );
        newState = passUpdate.state;
        intervalSuggestionEvent = passUpdate.event;
      }
    } else if (this._caUnavailableOverridden) {
      // P7-3: CA was unavailable and user overrode. No review to persist,
      // and no pass marker to advance. Counter is left unchanged and the
      // durable force-due flag makes the next chapter run CA again.
      newState = { ...newState, forceContinuityAuditNextChapter: true };
    }
    const cpfWritebackDelta = this.buildCpfMaskWritebackDelta(
      newState,
      committedContinuityReview,
      this.pendingContinuityPreflightWarnings,
      chapterNumber,
    );
    if (cpfWritebackDelta) {
      newState = applyDelta(newState, cpfWritebackDelta);
    }

    const previousSnapshot = this.snapshotStore.get(chapterNumber);
    let autoTransaction:
      | ReturnType<typeof applyReconciliationAutoTransaction>
      | undefined;
    let snapshotAttempted = false;
    const promptVersions: Record<string, string> = {};
    try {
      if (reconciliationPlan && this.codexStore) {
        autoTransaction = applyReconciliationAutoTransaction(
          this.codexStore,
          reconciliationPlan.autoIntents,
        );
        batchChangedIds.push(...autoTransaction.changedIds);
      }

      if (this.codexStore) {
        const projected = projectCodexToRuntimeState(this.codexStore.list(), newState);
        newState = {
          ...newState,
          characters: projected.characters,
          hooks: projected.hooks,
          secrets: projected.secrets,
        };
      }

      snapshotAttempted = true;
      this.snapshotStore.commit({
        chapter: chapterNumber,
        ...(this.latestChapterTitle ? { title: this.latestChapterTitle } : {}),
        text: this.latestChapterText ?? "",
        truth: newState,
        candidates: this.latestExtractorCandidates,
        traces: [...this.bus.historyOf("llm.call")].filter(
          (e) => e.chapter === chapterNumber,
        ),
        committedAt: nowIso(),
        promptVersions,
      });

      if (reconciliationPlan && reconciliationPlan.pendingProposals.length > 0) {
        this.codexProposalStore!.upsertIncomingBatch(
          reconciliationPlan.pendingProposals,
        );
      }
    } catch (error) {
      const rollbackErrors: unknown[] = [];
      if (snapshotAttempted) {
        try {
          restoreChapterSnapshot(
            this.snapshotStore,
            chapterNumber,
            previousSnapshot,
          );
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      if (autoTransaction) {
        try {
          autoTransaction.undo();
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      this.lastApproveCodexChangedIds = [];
      this.lastApproveReconciliationDiagnostics = [];
      if (rollbackErrors.length > 0) {
        throw new AggregateError(
          [error, ...rollbackErrors],
          "Pipeline.approve: reconciliation transaction and rollback failed",
        );
      }
      throw error;
    }

    this.lastApproveCodexChangedIds = [...new Set(batchChangedIds)].sort(compareRawString);
    this.lastApproveReconciliationDiagnostics = reconciliationPlan
      ? [...structuredClone(reconciliationPlan.diagnostics)]
      : [];
    this.pendingStoryConflictDecisions = [];
    this.state = newState;
    this.clearPendingContinuityGate();
    this.sm.transitionTo("applying", "user-approve");
    this.sm.transitionTo("completed", "auto");

    if (intervalSuggestionEvent) {
      this.bus.emit(intervalSuggestionEvent);
    }

    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId: this.pendingProposal.proposalId,
      action: "applied",
      actor: decidedBy,
    });

    this.bus.emit({
      type: "snapshot",
      eventId: genId("snap"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: chapterNumber,
      action: "committed",
      artifacts: ["text", "truth", "candidates", "traces"],
    });

    // Style fingerprint hook — opt-in: only runs if a baseline store was
    // wired into the Pipeline. Pre-freeze chapters seed the baseline,
    // post-freeze chapters emit a style.drift event with the diff.
    //
    // Subproject C: when the chapter was user-edited (manual editDraft
    // or importChapter), we suppress the baseline record entirely. The
    // baseline is meant to capture *the AI's* writing style — feeding
    // human prose into it would skew the fingerprint and produce
    // misleading drift comparisons on later chapters. We surface this
    // skip as a `compared` style.drift event with no drift payload so
    // the audit trail still records that a chapter was approved but the
    // fingerprint was deliberately not updated.
    if (this.styleBaselineStore && this.latestChapterText) {
      if (this.userEditedThisChapter) {
        this.bus.emit({
          type: "style.drift",
          eventId: genId("sty"),
          timestamp: nowIso(),
          bookId: this.bookId,
          chapter: chapterNumber,
          action: "compared",
          comparedChapter: chapterNumber,
        });
      } else {
        const result = this.styleBaselineStore.recordChapter(
          chapterNumber,
          this.latestChapterText,
        );
        if (result.baselineJustFrozen) {
          this.bus.emit({
            type: "style.drift",
            eventId: genId("sty"),
            timestamp: nowIso(),
            bookId: this.bookId,
            chapter: chapterNumber,
            action: "baseline-frozen",
          });
        } else if (result.drift) {
          const action = result.drift.axes.length > 0 ? "drift-detected" : "compared";
          this.bus.emit({
            type: "style.drift",
            eventId: genId("sty"),
            timestamp: nowIso(),
            bookId: this.bookId,
            chapter: chapterNumber,
            action,
            drift: result.drift,
            comparedChapter: chapterNumber,
          });
        }
      }
    }

    return newState;
  }

  reject(reason: string, decidedBy = "user"): void {
    this.assertNoFrozenTransaction("reject");
    if (!this.pendingProposal) {
      throw new Error("Pipeline.reject: no pending proposal");
    }

    // Archive FIRST — failure here must NOT clear pendingProposal so the
    // user can retry. The lifecycle emit + state transition + clear only
    // happen after the archive write succeeds.
    const { archivePath } = this.archiveStore.archiveRejectedProposal({
      type: "chapter-proposal",
      proposalId: this.pendingProposal.proposalId,
      decidedBy,
      reason,
      proposal: this.pendingProposal,
      context: {
        bookId: this.bookId,
        chapter: this.chapter(),
        phaseAtReject: this.sm.phase(),
      },
    });

    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.chapter(),
      proposalId: this.pendingProposal.proposalId,
      action: "rejected",
      actor: decidedBy,
      note: reason,
      ...(archivePath ? { archivePath } : {}),
    });
    this.sm.transitionTo("failed", "user-reject");
    this.pendingProposal = undefined;
    this.clearPendingContinuityGate();
  }

  /** After completed/failed, call this to begin the next chapter. */
  reset(): void {
    this.assertNoFrozenTransaction("reset");
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.latestChapterTitle = undefined;
    this.lengthContract = undefined;
    this.phase1Guardrail = undefined;
    this.clearPendingContinuityGate();
    this.bumpChapterCycleNonce();
    this.sm.transitionTo("idle", "user-invoke");
  }

  /**
   * Recover from an aborted or errored run without rewinding committed data.
   * The current chapter number and runtime truth are preserved so callers can
   * immediately begin the same chapter again.
   */
  resetAfterAbort(): void {
    this.assertNoFrozenTransaction("resetAfterAbort");
    if (
      this.sm.phase() === "idle"
      && this.pendingProposal === undefined
      && this.pendingBookBible === undefined
      && this.pendingContinuityAudit === undefined
      && this.pendingContinuityPreflightWarnings.length === 0
      && this.pendingContinuityFailure === undefined
      && !this.continuitySkipped
    ) {
      return;
    }

    this.pendingProposal = undefined;
    this.pendingBookBible = undefined;
    this.clearPendingContinuityGate();
    this.clearPendingApproveTransaction();
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.latestChapterTitle = undefined;
    this.lengthContract = undefined;
    this.lastVerificationScope = undefined;
    this.extractionChain = { status: "idle", conflicts: 0 };
    this.bumpChapterCycleNonce();
    this.sm.forceTo("idle", { chapter: this.chapter() });
  }

  /**
   * P6-3c Ship 3 — restore cached stage state from durable checkpoints so a
   * downstream stage can be retried without re-running upstream stages.
   * Forces the state machine to `targetPhase` (bypassing the transition
   * table, like resetAfterAbort). Caller is responsible for passing only the
   * fields the target stage needs.
   *
   * Pre: phase === idle (call resetAfterAbort() first).
   */
  rehydrateForRetry(input: {
    chapter: number;
    targetPhase: PipelinePhase;
    tag?: ChapterTag;
    chapterTitle?: string;
    chapterText?: string;
    extractorCandidates?: unknown;
    reconcilerProposal?: StatePatchProposal;
    auditReport?: AuditReport;
    lengthContract?: LengthContract;
  }): void {
    this.assertNoFrozenTransaction("rehydrateForRetry");
    const reconcilerProposal = input.reconcilerProposal === undefined
      ? undefined
      : StatePatchProposalSchema.parse(input.reconcilerProposal);
    if (
      reconcilerProposal !== undefined
      && reconcilerProposal.chapter !== input.chapter
    ) {
      throw new Error(
        `Pipeline.rehydrateForRetry: proposal chapter ${reconcilerProposal.chapter} does not match retry chapter ${input.chapter}`,
      );
    }

    this.sm.setChapter(input.chapter);
    this.currentChapterTag = input.tag;
    this.latestChapterTitle =
      input.chapterTitle !== undefined && input.chapterTitle.trim().length > 0
        ? input.chapterTitle.trim()
        : undefined;
    this.latestChapterText = input.chapterText;
    this.lengthContract = undefined;
    if (input.lengthContract !== undefined) this.pinLengthContract(input.lengthContract);
    this.latestExtractorCandidates = input.extractorCandidates;
    this.pendingProposal = reconcilerProposal;
    this.pendingAudit = input.auditReport;
    this.pendingPlanMemo = undefined;
    this.clearPendingContinuityGate();
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.userEditedThisChapter = false;
    this.bumpChapterCycleNonce();
    this.sm.forceTo(input.targetPhase, { chapter: input.chapter });
  }

  /**
   * Restore a staged serial continuity gate from durable checkpoints. This is
   * intentionally narrower than sidecar recovery: sidecar release state also
   * needs candidate-token/decision persistence before it can be safely restored.
   */
  rehydrateContinuityGate(input: {
    chapter: number;
    tag?: ChapterTag;
    chapterTitle?: string;
    chapterText?: string;
    extractorCandidates?: unknown;
    reconcilerProposal: StatePatchProposal;
    auditReport: AuditReport;
    continuityReview: ContinuityAuditReview;
    preflightWarnings?: readonly StoryConflictWarning[];
    lengthContract?: LengthContract;
  }): void {
    this.assertNoFrozenTransaction("rehydrateContinuityGate");
    this.rehydrateForRetry({
      chapter: input.chapter,
      targetPhase: "awaiting_continuity_acceptance",
      ...(input.tag !== undefined ? { tag: input.tag } : {}),
      ...(input.chapterTitle !== undefined ? { chapterTitle: input.chapterTitle } : {}),
      ...(input.chapterText !== undefined ? { chapterText: input.chapterText } : {}),
      ...(input.extractorCandidates !== undefined
        ? { extractorCandidates: input.extractorCandidates }
        : {}),
      reconcilerProposal: input.reconcilerProposal,
      auditReport: input.auditReport,
      ...(input.lengthContract !== undefined ? { lengthContract: input.lengthContract } : {}),
    });
    this.pendingContinuityAudit = input.continuityReview;
    this.pendingContinuityPreflightWarnings = [...(input.preflightWarnings ?? [])];
    this.pendingContinuityFailure = undefined;
    this.pendingContinuityFailureCacheEntries = [];
    this.continuitySkipped = false;
    this.continuitySkipReason = undefined;
    this.clearSidecarState();
    this.sm.forceTo("awaiting_continuity_acceptance", { chapter: input.chapter });
  }

  /**
   * P6-3c revise-loop v2 — restore a previously-captured revision round so
   * the orchestrator can "revert to the previous draft" when a revise made
   * the audit worse. Swaps only the four approve()-relevant fields (draft +
   * extractor candidates + reconciler proposal + audit) and re-enters
   * `awaiting_decisions`, so a subsequent approve() snapshots the restored
   * draft. Unlike `rehydrateForRetry` this preserves the chapter tag and the
   * rest of the mid-flight context — it is a within-cycle rewind, not a
   * cross-run rehydrate.
   */
  loadRevisionSnapshot(snapshot: {
    chapterText: string;
    extractorCandidates?: unknown;
    /** Audit Token Economy v1: rounds no longer carry a proposal (extract/
     * reconcile run once in the approve path); absent → pendingProposal is
     * cleared and re-derived at approve time. */
    proposal?: unknown;
    audit: AuditReport;
    continuity?: ContinuityAuditReview;
  }): void {
    this.assertNoFrozenTransaction("loadRevisionSnapshot");
    this.assertFormalDraftMutationAllowed("loadRevisionSnapshot");
    this.latestChapterText = snapshot.chapterText;
    this.latestExtractorCandidates = snapshot.extractorCandidates;
    this.pendingProposal = snapshot.proposal === undefined
      ? undefined
      : StatePatchProposalSchema.parse(snapshot.proposal);
    this.pendingAudit = snapshot.audit;
    // Component 5 v3: the 大CA verdict is range-scoped (candidate-blind) —
    // it survives round restores untouched. Pre-v3 snapshots carried a
    // per-round `continuity` review; that field is ignored now.
    this.sm.forceTo("awaiting_decisions", { chapter: this.chapter() });
  }

  /**
   * Rewind to a previously-committed chapter. Drops every chapter above
   * `targetChapter` from the snapshot store (and disk if FS-backed),
   * restores the truth to the target chapter's snapshot, and force-resets
   * the state machine to `idle` at chapter `targetChapter`. Clears the
   * per-chapter cache (whatever was mid-flight is gone).
   *
   * Throws if `targetChapter` has no committed snapshot.
   *
   * This is destructive — callers (the muses_rewind tool) MUST gate it
   * behind a ctx.ask permission prompt before invoking.
   */
  /**
   * Run the Consolidator agent for a chapter range. Allowed only when the
   * pipeline is at `idle` or `completed` — consolidation never runs
   * mid-chapter. Returns a StatePatchProposal whose delta has one
   * summaryConsolidations op. State is NOT yet applied; caller approves
   * via `approveConsolidation()`.
   */
  async consolidate(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<StatePatchProposal> {
    this.assertNoFrozenTransaction("consolidate");
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `Pipeline.consolidate: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    if (this.pendingConsolidation) {
      throw new Error(
        "Pipeline.consolidate: a pending consolidation already exists; approve or reject it before starting another",
      );
    }
    const op = this.beginBackgroundOp("consolidate");
    try {
      const raw = (await this.invokeAgent(
        "consolidator",
        // Stage label uses an existing phase string for AgentContext typing;
        // consolidation does NOT actually transition the state machine.
        phase,
        input,
        signal,
      )) as StatePatchProposal;

      // Compute cross-version drift relative to current state, same shape as
      // Pipeline.reconcile().
      const newProv: SliceProvenance = {
        agent: raw.generatedBy.agent,
        promptVersion: raw.generatedBy.promptVersion,
        model: raw.generatedBy.model,
        chapter: raw.chapter,
      };
      const conflicts = detectCrossVersionDrift(
        this.state,
        raw.jsonDelta,
        newProv,
      );
      const result: StatePatchProposal = {
        ...raw,
        crossVersionWarnings: conflicts.map((c) => ({
          sliceKey: c.sliceKey,
          existingPromptVersion: c.existing.promptVersion,
          existingAgent: c.existing.agent,
          newPromptVersion: newProv.promptVersion,
          newAgent: newProv.agent,
        })),
      };
      this.pendingConsolidation = result;
      this.bus.emit({
        type: "proposal.lifecycle",
        eventId: genId("plf"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: result.chapter,
        proposalId: result.proposalId,
        action: "created",
        actor: "system",
      });
      return result;
    } finally {
      this.endBackgroundOp(op);
    }
  }

  /**
   * Apply a pending consolidation proposal. State machine stays where it
   * is — consolidation is orthogonal to the chapter cycle.
   */
  approveConsolidation(decidedBy = "user"): RuntimeState {
    this.assertNoFrozenTransaction("approveConsolidation");
    if (!this.pendingConsolidation) {
      throw new Error(
        "Pipeline.approveConsolidation: no pending consolidation",
      );
    }
    const proposal = this.pendingConsolidation;
    const provenance: SliceProvenance = {
      agent: proposal.generatedBy.agent,
      promptVersion: proposal.generatedBy.promptVersion,
      model: proposal.generatedBy.model,
      chapter: proposal.chapter,
    };
    const newState = applyDelta(this.state, proposal.jsonDelta, {
      generatedBy: provenance,
    });
    this.state = newState;
    this.pendingConsolidation = undefined;
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: proposal.chapter,
      proposalId: proposal.proposalId,
      action: "applied",
      actor: decidedBy,
    });
    return newState;
  }

  /** Reject a pending consolidation. Source summaries stay untouched. */
  rejectConsolidation(reason: string, decidedBy = "user"): void {
    this.assertNoFrozenTransaction("rejectConsolidation");
    if (!this.pendingConsolidation) {
      throw new Error(
        "Pipeline.rejectConsolidation: no pending consolidation",
      );
    }

    // Archive FIRST — failure here must NOT clear pendingConsolidation so
    // the user can retry. The lifecycle emit + clear only happen after the
    // archive write succeeds.
    const { archivePath } = this.archiveStore.archiveRejectedProposal({
      type: "consolidation",
      proposalId: this.pendingConsolidation.proposalId,
      decidedBy,
      reason,
      proposal: this.pendingConsolidation,
      context: {
        bookId: this.bookId,
        chapter: this.pendingConsolidation.chapter,
        phaseAtReject: this.sm.phase(),
      },
    });

    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: this.pendingConsolidation.chapter,
      proposalId: this.pendingConsolidation.proposalId,
      action: "rejected",
      actor: decidedBy,
      note: reason,
      ...(archivePath ? { archivePath } : {}),
    });
    this.pendingConsolidation = undefined;
  }

  /** Inspect the in-flight consolidation, if any. */
  pendingConsolidationProposal(): StatePatchProposal | undefined {
    return this.pendingConsolidation;
  }

  // -------------------------------------------------------------------------
  // Architect / createBook flow (outside the chapter cycle)
  // -------------------------------------------------------------------------

  /**
   * Run the Architect agent to produce an initial BookBible. Only allowed
   * when:
   *   - phase is `idle` or `completed`, and
   *   - state is blank (no book has been built yet — `isBlankBook(state)`).
   *
   * Returns a StatePatchProposal whose delta has `bookBiblePatch` (the 4
   * prose sections + raw pending_hooks text). Hook projection is deferred
   * until approval so callers can persist and format-gate the exact Architect
   * output before any strict runtime application. State is NOT yet applied;
   * caller approves via `approveBookBible()`.
   */
  async createBook(
    input: unknown,
    signal?: AbortSignal,
    foundationVersion: 1 | 2 = 1,
  ): Promise<StatePatchProposal> {
    this.assertNoFrozenTransaction("createBook");
    // RETIRE-b/P7: this is the legacy StatePatchProposal flow whose jsonDelta
    // carries a full roles/bookRules/rawPendingHooks bookBiblePatch. V2 books
    // seed Codex directly through their own finalization and must never obtain a
    // legacy patch here — fail loud BEFORE emitting one rather than let the
    // caller's downstream roles/bookRules read fail further along.
    if (foundationVersion === 2) {
      throw new Error(
        "Pipeline.createBook: V2 books do not use the legacy StatePatchProposal flow "
          + "(roles/bookRules/rawPendingHooks are Codex-owned; use the V2 finalization path)",
      );
    }
    // Phase validation first (read-only) — preserves invalid-phase precedence.
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `Pipeline.createBook: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    // Host guard after phase check, before mutations / invoke.
    this.generationReadinessGuard?.();
    // Original Codex forensic position.
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    if (!isBlankBook(this.state)) {
      throw new Error(
        "Pipeline.createBook: book bible already exists. Rewind to a blank state if you really mean to re-architect.",
      );
    }
    if (this.pendingBookBible) {
      throw new Error(
        "Pipeline.createBook: a pending book bible already exists; approve or reject it before starting another",
      );
    }

    const op = this.beginBackgroundOp("createBook");
    try {
      // Nested invoke keeps Codex check; skip host to avoid double host call.
      const result = await this.invokeAgent(
        "architect",
        phase,
        input,
        signal,
        undefined,
        { skipHostGenerationReadiness: true },
      );

      // The architect returns ArchitectOutput { storyFrame, volumeMap, roles,
      // bookRules, pendingHooks, rawResponse }. Build a delta + proposal here
      // — the agent layer doesn't know about RuntimeState.
      if (typeof result !== "object" || result === null) {
        throw new Error(
          "Pipeline.createBook: architect returned non-object output",
        );
      }
      const arch = result as {
        storyFrame: string;
        volumeMap: string;
        roles: string;
        bookRules: string;
        pendingHooks: string;
      };

      const delta: RuntimeStateDelta = {
        chapter: 0,
        bookBiblePatch: {
          storyFrame: arch.storyFrame,
          volumeMap: arch.volumeMap,
          roles: arch.roles,
          bookRules: arch.bookRules,
          rawPendingHooks: arch.pendingHooks,
          createdAt: nowIso(),
        },
        hookOps: {
          upsert: [],
          mention: [],
          resolve: [],
          defer: [],
        },
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      };

      const queryArgs: Parameters<Router["resolve"]>[0] = { agent: "architect" };
      const route = this.resolveRoute(queryArgs);
      const proposal: StatePatchProposal = {
        proposalId: genId("bb"),
        generatedAt: nowIso(),
        generatedBy: {
          agent: "architect",
          agentVersion: "0.0.1",
          promptVersion: "0.0.1",
          model: route.model,
          provider: route.provider,
        },
        chapter: 0,
        jsonDelta: delta,
        diffView: generateDiffView(this.state, delta),
        rationale: "Architect produced raw pending hooks and 4 prose sections; Hook projection is deferred until format validation.",
        crossVersionWarnings: [],
        decision: "pending",
      };

      this.pendingBookBible = proposal;
      this.bus.emit({
        type: "proposal.lifecycle",
        eventId: genId("plf"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: 0,
        proposalId: proposal.proposalId,
        action: "created",
        actor: "system",
      });
      return proposal;
    } finally {
      this.endBackgroundOp(op);
    }
  }

  /**
   * Stream the Architect agent with section callbacks. Used by the workshop's
   * incremental checkpoint flow. Does not create a proposal or mutate state;
   * caller owns draft persistence.
   */
  async streamArchitect(
    input: unknown,
    callbacks: unknown,
    resume?: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.assertNoFrozenTransaction("streamArchitect");
    // Phase validation first (read-only) — preserves invalid-phase precedence.
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `pipeline.streamArchitect: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    // Host guard after phase check, before handler.
    this.generationReadinessGuard?.();
    // Original Codex forensic position.
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    const handler = this.registry.get("architect") as
      | {
          invokeStreaming(
            input: unknown,
            ctx: AgentContext,
            callbacks: unknown,
            resume?: unknown,
          ): Promise<unknown>;
        }
      | undefined;
    if (!handler) throw new Error("ArchitectAgent not registered");

    const queryArgs: Parameters<Router["resolve"]>[0] = { agent: "architect" };
    if (this.chapter() > 0) queryArgs.chapterNumber = this.chapter();
    const route = this.resolveRoute(queryArgs);
    const ctx: AgentContext = {
      runtime: this.runtime,
      bus: this.bus,
      bookId: this.bookId,
      chapter: this.chapter(),
      stage: phase,
      route,
      ...(signal ? { signal } : {}),
      ...(this.streamSink ? { onAgentDelta: this.streamSink } : {}),
    };

    try {
      return await handler.invokeStreaming(input, ctx, callbacks, resume);
    } catch (error) {
      if (isAbortError(error)) {
        throw new PipelineAbortError(error);
      }
      throw error;
    }
  }

  /**
   * Run the FoundationReviewerAgent against a draft Architect output and
   * return its audit report. Standalone — does not mutate pipeline state.
   * Used by the renderer's Workshop bootstrap-cycle to attach audit results
   * to draft files persisted by BookBibleDraftStore.
   */
  async invokeFoundationReviewer(
    architectOutput: unknown,
    mode: "original" | "fanfic" | "series" = "original",
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.assertNoFrozenTransaction("invokeFoundationReviewer");
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `Pipeline.invokeFoundationReviewer: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    // Return type intentionally `unknown` here — typed at handler boundary.
    // foundation-reviewer agent's BookBibleReviewResult lives in writing-agents.
    return this.invokeAgent(
      "foundation-reviewer",
      phase,
      {
        foundation: architectOutput,
        mode,
      },
      signal,
    );
  }

  /**
   * Run the RevisionRelevanceReviewerAgent against a manual-edit child
   * draft. Independent of the main score reviewer; used by the Workshop's
   * reaudit harness to evaluate whether the user's revision addresses
   * the previous audit's feedback. Standalone — does not mutate pipeline
   * state. Same phase guard as invokeFoundationReviewer.
   */
  async invokeRevisionRelevanceReviewer(
    input: {
      parent: {
        dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>;
        overallFeedback: string;
      };
      diffStats: ReadonlyArray<{
        field:
          | "storyFrame"
          | "volumeMap"
          | "roles"
          | "bookRules"
          | "codexEntries"
          | "pendingHooks";
        added: number;
        removed: number;
      }>;
      child: {
        storyFrame: string;
        volumeMap: string;
        roles: string;
        bookRules: string;
        pendingHooks: string;
      };
    },
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.assertNoFrozenTransaction("invokeRevisionRelevanceReviewer");
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `Pipeline.invokeRevisionRelevanceReviewer: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    // Return type intentionally `unknown` — typed at handler boundary.
    return this.invokeAgent(
      "revision-relevance-reviewer",
      phase,
      input,
      signal,
    );
  }

  /** Apply the pending book bible. State machine stays put. */
  approveBookBible(decidedBy = "user"): RuntimeState {
    this.assertNoFrozenTransaction("approveBookBible");
    if (!this.pendingBookBible) {
      throw new Error("Pipeline.approveBookBible: no pending book bible");
    }
    const proposal = this.pendingBookBible;
    const rawPendingHooks = proposal.jsonDelta.bookBiblePatch?.rawPendingHooks;
    if (typeof rawPendingHooks !== "string") {
      throw new Error("Pipeline.approveBookBible: pending proposal has no raw Hook document");
    }
    const seedHooks = parsePendingHooksTable(rawPendingHooks);
    const delta: RuntimeStateDelta = {
      ...proposal.jsonDelta,
      hookOps: {
        upsert: seedHooks,
        mention: proposal.jsonDelta.hookOps?.mention ?? [],
        resolve: proposal.jsonDelta.hookOps?.resolve ?? [],
        defer: proposal.jsonDelta.hookOps?.defer ?? [],
      },
    };
    const provenance: SliceProvenance = {
      agent: proposal.generatedBy.agent,
      promptVersion: proposal.generatedBy.promptVersion,
      model: proposal.generatedBy.model,
      chapter: 0,
    };
    const newState = applyDelta(this.state, delta, {
      generatedBy: provenance,
    });
    this.state = newState;
    this.pendingBookBible = undefined;
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: 0,
      proposalId: proposal.proposalId,
      action: "applied",
      actor: decidedBy,
    });
    return newState;
  }

  /**
   * Apply a specific architect-output draft as the bookBible. Unlike
   * approveBookBible (which reads from this.pendingBookBible singleton),
   * this method takes draft content directly so the multi-draft Workshop
   * flow can swap finals.
   *
   * Throws if chapter() > 0 (Chapter 1 has started — bookBible locked).
   * On re-apply (state already has bookBible), overwrites the bookBible slice.
   */
  /**
   * Read-only peek at a chapter snapshot (for UoW planners). No disk write.
   */
  getChapterSnapshot(chapter: number): ChapterSnapshot | undefined {
    return this.snapshotStore.get(chapter);
  }

  /**
   * Pure Chapter-0 bookBible projection for durable Architect finalization.
   * Does **not** mutate pipeline memory or SnapshotStore — callers must commit
   * truth bytes via BookTransactionManifest before calling
   * {@link acceptBookBibleDraftAfterDurableCommit}.
   */
  previewBookBibleDraftState(
    architectOutput: {
      storyFrame: string;
      volumeMap: string;
      roles: string;
      bookRules: string;
      pendingHooks: string;
    },
    foundationVersion: 1 | 2 = 1,
    options: { readonly createdAt?: string } = {},
  ): RuntimeState {
    this.assertNoFrozenTransaction("previewBookBibleDraftState");
    if (this.chapter() > 0) {
      throw new Error(
        `Pipeline.previewBookBibleDraftState: bookBible is locked after chapter 1 starts (current chapter: ${this.chapter()})`,
      );
    }
    return this.computeBookBibleDraftState(
      this.state,
      architectOutput,
      foundationVersion,
      options.createdAt ?? nowIso(),
    );
  }

  /**
   * Post-durable-commit memory adoption for Chapter-0 bible finalization.
   * Snapshot/Codex files must already be on disk; this only updates pipeline
   * memory and emits lifecycle. Never writes SnapshotStore.
   */
  acceptBookBibleDraftAfterDurableCommit(
    truth: RuntimeState,
    decidedBy = "user",
  ): void {
    this.assertNoFrozenTransaction("acceptBookBibleDraftAfterDurableCommit");
    if (this.chapter() > 0) {
      throw new Error(
        `Pipeline.acceptBookBibleDraftAfterDurableCommit: bookBible is locked after chapter 1 starts (current chapter: ${this.chapter()})`,
      );
    }
    this.state = structuredClone(truth);
    try {
      this.emitBookBibleAppliedLifecycle(decidedBy);
    } catch (error) {
      console.error(
        "[pipeline] post-commit bookBible lifecycle listener failed:",
        error,
      );
    }
  }

  /**
   * @deprecated Soft-undo Chapter-0 path kept for transitional tests only.
   * Production Architect finalization uses BookTransactionManifest UoW.
   */
  applyBookBibleDraftTransaction(
    architectOutput: {
      storyFrame: string;
      volumeMap: string;
      roles: string;
      bookRules: string;
      pendingHooks: string;
    },
    decidedBy = "user",
    foundationVersion: 1 | 2 = 1,
  ): { state: RuntimeState; commit: () => void; undo: () => void } {
    this.assertNoFrozenTransaction("applyBookBibleDraftTransaction");
    if (this.chapter() > 0) {
      throw new Error(
        `Pipeline.applyBookBibleDraftTransaction: bookBible is locked after chapter 1 starts (current chapter: ${this.chapter()})`,
      );
    }

    const previous = structuredClone(this.state);
    const snapshotChapter = this.chapter();
    const previousSnapshot = this.snapshotStore.get(snapshotChapter);
    const state = this.applyBookBibleContent(architectOutput, decidedBy, {
      persist: true,
      foundationVersion,
      emitLifecycle: false,
    });
    let committed = false;
    let undone = false;
    return {
      state,
      commit: () => {
        if (committed || undone) return;
        committed = true;
        try {
          this.emitBookBibleAppliedLifecycle(decidedBy);
        } catch (error) {
          console.error(
            "[pipeline] post-commit bookBible lifecycle listener failed:",
            error,
          );
        }
      },
      undo: () => {
        if (undone || committed) return;
        if (previousSnapshot) {
          this.persistRuntimeState(previous);
        } else if (this.snapshotStore.delete) {
          this.snapshotStore.delete(snapshotChapter);
          this.state = previous;
        } else {
          this.persistRuntimeState(previous);
        }
        undone = true;
      },
    };
  }

  private emitBookBibleAppliedLifecycle(decidedBy: string): void {
    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: 0,
      proposalId: genId("bb-apply"),
      action: "applied",
      actor: decidedBy,
    });
  }

  applyLiveBibleEdit(
    architectOutput: {
      storyFrame: string;
      volumeMap: string;
      roles: string;
      bookRules: string;
      pendingHooks: string;
    },
    decidedBy = "user",
    foundationVersion: 1 | 2 = 1,
  ): RuntimeState {
    this.assertNoFrozenTransaction("applyLiveBibleEdit");
    return this.applyBookBibleContent(architectOutput, decidedBy, { foundationVersion });
  }

  /**
   * Pure bookBible draft application against an arbitrary base state.
   * Does not touch `this.state` or disk.
   */
  private computeBookBibleDraftState(
    base: RuntimeState,
    architectOutput: {
      storyFrame: string;
      volumeMap: string;
      roles: string;
      bookRules: string;
      pendingHooks: string;
    },
    foundationVersion: 1 | 2,
    createdAt: string,
  ): RuntimeState {
    const isV2 = foundationVersion === 2;
    const seedHooks = isV2 ? [] : parsePendingHooksTable(architectOutput.pendingHooks);
    const delta: RuntimeStateDelta = {
      chapter: 0,
      bookBiblePatch: {
        storyFrame: architectOutput.storyFrame,
        volumeMap: architectOutput.volumeMap,
        // V2: story frame + Codex only. The legacy prose stays empty rather than
        // being persisted as a fork of the Codex entries seeded alongside it.
        roles: isV2 ? "" : architectOutput.roles,
        bookRules: isV2 ? "" : architectOutput.bookRules,
        rawPendingHooks: isV2 ? "" : architectOutput.pendingHooks,
        createdAt,
      },
      hookOps: {
        upsert: seedHooks,
        mention: [],
        resolve: [],
        defer: [],
      },
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    };

    const queryArgs: Parameters<Router["resolve"]>[0] = { agent: "architect" };
    const route = this.resolveRoute(queryArgs);
    const provenance: SliceProvenance = {
      agent: "architect",
      promptVersion: "0.0.1",
      model: route.model,
      chapter: 0,
    };

    return applyDelta(base, delta, { generatedBy: provenance });
  }

  private applyBookBibleContent(
    architectOutput: {
      storyFrame: string;
      volumeMap: string;
      roles: string;
      bookRules: string;
      pendingHooks: string;
    },
    decidedBy: string,
    options: {
      readonly persist?: boolean;
      /**
       * RETIRE-b/P7: a V2 book's canonical sources are the typed story frame +
       * Codex, so V2 never writes the legacy roles/bookRules/rawPendingHooks
       * prose and never seeds runtime hooks from pendingHooks. Absent → V1.
       */
      readonly foundationVersion?: 1 | 2;
      readonly emitLifecycle?: boolean;
    } = {},
  ): RuntimeState {
    const foundationVersion = options.foundationVersion ?? 1;
    const newState = this.computeBookBibleDraftState(
      this.state,
      architectOutput,
      foundationVersion,
      nowIso(),
    );
    if (options.persist) {
      this.persistRuntimeState(newState);
    } else {
      this.state = newState;
    }

    if (options.emitLifecycle !== false) {
      this.emitBookBibleAppliedLifecycle(decidedBy);
    }

    return newState;
  }

  /**
   * Reset the bookBible to blank so the Architect can be re-run.
   * Only allowed when chapter === 0 (no writing has started).
   * Used by the Workshop retry flow: user selected a final, wants
   * to try again — the pipeline must return to blank-book state
   * so createBook() accepts the call.
   */
  resetBookBibleForRetry(): void {
    this.assertNoFrozenTransaction("resetBookBibleForRetry");
    if (this.chapter() > 0) {
      throw new Error(
        `Pipeline.resetBookBibleForRetry: bookBible is locked after chapter 1 starts (current chapter: ${this.chapter()})`,
      );
    }
    if (isBlankBook(this.state)) return;
    const blank = emptyRuntimeState();
    this.state = {
      ...this.state,
      bookBible: blank.bookBible,
      hooks: [],
    };
    this.pendingBookBible = undefined;
  }

  /** Reject the pending book bible. State stays blank. */
  rejectBookBible(reason: string, decidedBy = "user"): void {
    this.assertNoFrozenTransaction("rejectBookBible");
    if (!this.pendingBookBible) {
      throw new Error("Pipeline.rejectBookBible: no pending book bible");
    }

    // Archive FIRST — failure here must NOT clear pendingBookBible so the
    // user can retry. The lifecycle emit + clear only happen after the
    // archive write succeeds. Mirrors reject() / rejectConsolidation().
    const { archivePath } = this.archiveStore.archiveRejectedProposal({
      type: "book-bible",
      proposalId: this.pendingBookBible.proposalId,
      decidedBy,
      reason,
      proposal: this.pendingBookBible,
      context: {
        bookId: this.bookId,
        chapter: 0, // book bible is pre-chapter
        phaseAtReject: this.sm.phase(),
      },
    });

    this.bus.emit({
      type: "proposal.lifecycle",
      eventId: genId("plf"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: 0,
      proposalId: this.pendingBookBible.proposalId,
      action: "rejected",
      actor: decidedBy,
      note: reason,
      ...(archivePath ? { archivePath } : {}),
    });
    this.pendingBookBible = undefined;
  }

  pendingBookBibleProposal(): StatePatchProposal | undefined {
    return this.pendingBookBible;
  }

  /**
   * List archived items (rejected proposals + rewound chapter buckets).
   * Pass-through to the configured ArchiveStore.
   */
  listArchives(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    return this.archiveStore.list(filter);
  }

  /**
   * Read a single archive entry by its absolute path (as returned in
   * `ArchiveIndexEntry.archivePath`). Throws if the path is outside the
   * archive directory or doesn't exist.
   */
  readArchive(archivePath: string): RejectedArchive | RewoundManifest {
    return this.archiveStore.read(archivePath);
  }

  /**
   * Zero-IO gate for BookManager cache-hit disk refresh (RETIRE-a Slice 0).
   * Fail-closed when the Pipeline is not parked or has frozen / in-flight work.
   */
  assertCanRefreshAfterBookDiskReload(): void {
    if (this.pendingRuleWritebackTransaction) {
      throw new Error(
        `Pipeline.refreshAfterBookDiskReload: rule-writeback transaction `
          + `${this.pendingRuleWritebackTransaction.txId} is frozen (fail-closed)`,
      )
    }
    if (this.pendingApproveTransaction) {
      throw new Error(
        `Pipeline.refreshAfterBookDiskReload: approve transaction `
          + `${this.pendingApproveTransaction.txId} is frozen (fail-closed)`,
      );
    }
    if (this.pendingRewindTransaction) {
      throw new Error(
        `Pipeline.refreshAfterBookDiskReload: rewind transaction `
          + `${this.pendingRewindTransaction.txId} is frozen (fail-closed)`,
      );
    }
    if (this.inFlightBackgroundOps.size > 0) {
      throw new Error(
        `Pipeline.refreshAfterBookDiskReload: refuse while background op in-flight `
          + `(${this.inFlightBackgroundOps.size} pending); `
          + "wait for consolidate/createBook to settle (fail-closed)",
      );
    }
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed" && phase !== "failed") {
      throw new Error(
        `Pipeline.refreshAfterBookDiskReload: only allowed at idle/completed/failed, `
          + `current phase is ${phase} (fail-closed)`,
      );
    }
  }

  /**
   * Apply durable snapshot truth into this Pipeline instance after BookManager
   * has reloaded stores from disk. Preserves bus / router / store identity.
   * Does not emit `snapshot.rewound`. Validates all inputs before mutation.
   *
   * Optional `bookBibleDraft`: when provided, synthesizes the final hydrated
   * truth (blank → apply draft; drifted → live-edit equivalent) in memory
   * before the single memory apply. Failures throw with zero Pipeline mutation.
   * Does not emit bookBible lifecycle events (system hydrate).
   *
   * Uses silent SM `hydrateTo` (no `pipeline.transition`) so post-commit
   * observers cannot turn a successful disk refresh into a thrown half-failure.
   * Rewind continues to use `forceTo` (with emit).
   */
  refreshAfterBookDiskReload(input: {
    readonly truth: RuntimeState;
    readonly chapter: number;
    readonly bookBibleDraft?: {
      readonly storyFrame: string;
      readonly volumeMap: string;
      readonly roles: string;
      readonly bookRules: string;
      readonly pendingHooks: string;
    };
    /** Durable final-draft envelope timestamp; defaults to now for legacy callers. */
    readonly bookBibleCreatedAt?: string;
    /** Book foundation version; absent → V1. Gates V2 legacy-mirror clearing. */
    readonly foundationVersion?: 1 | 2;
  }): RuntimeState {
    this.assertCanRefreshAfterBookDiskReload();
    const finalTruth = hydrateRuntimeState({
      truth: input.truth,
      chapter: input.chapter,
      ...(input.foundationVersion !== undefined
        ? { foundationVersion: input.foundationVersion }
        : {}),
      ...(input.bookBibleDraft !== undefined
        ? {
            bookBibleDraft: input.bookBibleDraft,
            bookBibleCreatedAt: input.bookBibleCreatedAt ?? nowIso(),
          }
        : {}),
      context: "Pipeline.refreshAfterBookDiskReload",
    });

    // Single mutation point — silent SM hydrate (no transition emit).
    this.applyDiskReloadedMemoryState(finalTruth, input.chapter);
    return this.state;
  }

  rewind(targetChapter: number, performedBy = "user"): RuntimeState {
    // Approve freeze blocks rewind entirely (global read-only).
    if (this.pendingRuleWritebackTransaction) {
      throw new Error(
        `Pipeline.rewind: rule-writeback transaction `
          + `${this.pendingRuleWritebackTransaction.txId} is frozen; `
          + "resolve it before rewinding (fail-closed)",
      )
    }
    if (this.pendingApproveTransaction) {
      throw new Error(
        `Pipeline.rewind: approve transaction ${this.pendingApproveTransaction.txId} is frozen; `
          + "Pipeline is globally read-only until approve() exact-resume succeeds (fail-closed)",
      );
    }
    // Frozen rewind UoW retry: identity check only — never re-plan.
    // Resume is allowed even if phase was left mid-flight before the freeze.
    if (this.pendingRewindTransaction) {
      return this.resumeFrozenRewindTransaction(targetChapter, performedBy);
    }
    // Transaction path only when rewind seam is present.
    if (this.bookTransactionContext?.rewind) {
      // Active-stage gate is UoW-only — legacy fallback must stay unchanged.
      this.assertRewindNotDuringActiveStage();
      return this.rewindViaBookTransaction(targetChapter, performedBy);
    }
    return this.rewindLegacy(targetChapter, performedBy);
  }

  /**
   * Fail-closed when an agent stage is actively running, or when a phase-
   * preserving background op (consolidate / createBook) is awaiting.
   * Prevents concurrent stage completion from mutating Pipeline after rewind
   * planning/freeze. UoW-only — legacy rewind does not call this.
   */
  private assertRewindNotDuringActiveStage(): void {
    const phase = this.sm.phase();
    const active: ReadonlySet<PipelinePhase> = new Set([
      "planning",
      "composing",
      "writing",
      "extracting",
      "reconciling",
      "auditing",
      "revising",
      "applying",
    ]);
    if (active.has(phase)) {
      throw new Error(
        `Pipeline.rewind: refuse while phase is ${phase} (in-flight stage); `
          + "wait for the stage to settle or abort first (fail-closed)",
      );
    }
    if (this.inFlightBackgroundOps.size > 0) {
      throw new Error(
        `Pipeline.rewind: refuse while background op in-flight `
          + `(${this.inFlightBackgroundOps.size} pending); `
          + "wait for consolidate/createBook to settle or abort first (fail-closed)",
      );
    }
  }

  private beginBackgroundOp(kind: "consolidate" | "createBook"): symbol {
    const id = Symbol(kind);
    this.inFlightBackgroundOps.add(id);
    return id;
  }

  private endBackgroundOp(id: symbol): void {
    this.inFlightBackgroundOps.delete(id);
  }

  /**
   * Legacy rewind: archiveStore move + snapshotStore.rewind (no Manifest UoW).
   * Preserved when `bookTransactionContext.rewind` is absent.
   */
  private rewindLegacy(targetChapter: number, performedBy: string): RuntimeState {
    // Validate target FIRST (non-mutating) — fail fast on bad input so we
    // don't destructively archive chapters when the caller passed a typo.
    if (!this.snapshotStore.get(targetChapter)) {
      throw new Error(
        `Pipeline.rewind: no snapshot for chapter ${targetChapter}; cannot rewind to it.`,
      );
    }

    const droppedSpecs = this.snapshotStore
      .list()
      .filter((s) => s.chapter > targetChapter)
      .map((s) => ({
        chapter: s.chapter,
        sourceDir: this.snapshotStore.dirOf(s.chapter),
      }));

    let archivePath = "";
    const archivable = droppedSpecs.filter(
      (d): d is { chapter: number; sourceDir: string } =>
        d.sourceDir !== undefined,
    );
    if (archivable.length > 0) {
      const result = this.archiveStore.archiveRewoundChapters({
        performedBy,
        targetChapter,
        droppedChapters: archivable,
      });
      archivePath = result.archivePath;
    }

    const truthAtTarget = this.snapshotStore.rewind(targetChapter);
    if (!truthAtTarget) {
      throw new Error(
        `Pipeline.rewind: snapshot for chapter ${targetChapter} disappeared between validation and rewind (race condition?)`,
      );
    }

    const clampedTruthAtTarget =
      truthAtTarget.lastValidContinuityAuditChapter !== undefined
      && truthAtTarget.lastValidContinuityAuditChapter > targetChapter
        ? { ...truthAtTarget, lastValidContinuityAuditChapter: targetChapter }
        : truthAtTarget;
    this.applyRewoundMemoryState(clampedTruthAtTarget, targetChapter);
    this.emitRewoundSnapshot(targetChapter, archivePath || undefined);
    return clampedTruthAtTarget;
  }

  /**
   * P9 UoW rewind: pure plan (or reuse frozen prepareInput) → coordinator.execute
   * → reloadApproveTransactionState(target). Only then mutates Pipeline memory /
   * SM / events. Noop skips coordinator. Ordinary failures keep freeze.
   */
  private rewindViaBookTransaction(
    targetChapter: number,
    performedBy: string,
  ): RuntimeState {
    const ctx = this.bookTransactionContext;
    const rewind = ctx?.rewind;
    if (!ctx || !rewind) {
      throw new Error("Pipeline.rewindViaBookTransaction: rewind context required");
    }
    if (this.pendingRewindTransaction) {
      throw new Error(
        "Pipeline.rewindViaBookTransaction: frozen cache present; use resumeFrozenRewindTransaction",
      );
    }

    // One get — reuse for truth planning (no re-read after validation).
    const targetSnapshot = this.snapshotStore.get(targetChapter);
    if (!targetSnapshot) {
      throw new Error(
        `Pipeline.rewind: no snapshot for chapter ${targetChapter}; cannot rewind to it.`,
      );
    }
    const truthAtTarget = targetSnapshot.truth;

    const droppedChapters = this.snapshotStore
      .list()
      .filter((s) => s.chapter > targetChapter)
      .map((s) => s.chapter);

    // One decidedAt for txId / Stage A / archive / Stage B.
    const decidedAt = nowIso();
    const txId = buildRewindTransactionId({
      bookId: this.bookId,
      targetChapter,
      decidedAt,
      performedBy,
      droppedChapters,
    });

    const stageA = planRewindCodexChanges({
      bookId: this.bookId,
      txId,
      targetChapter,
      decidedAt,
      currentEntries: this.codexStore?.list() ?? [],
      journals: rewind.codexAutoJournalStore.list(),
    });

    let archiveFiles: BookTransactionPrepareFileInput[] | undefined;
    let archivePathAbs: string | undefined;
    if (droppedChapters.length > 0) {
      // Full archive contract: every dropped snapshot chapter must have a
      // real on-disk sourceDir via inspect — never silently skip missing dirs.
      const archivable = droppedChapters.map((chapter) => {
        const basis = ctx.chapterContentVersionStore.inspect(chapter);
        const sourceDir = resolvePath(rewind.bookRoot, basis.chapterDir);
        if (!existsSync(sourceDir)) {
          throw new Error(
            `Pipeline.rewind: dropped chapter ${chapter} sourceDir missing at `
              + `${sourceDir} (inspect.chapterDir=${basis.chapterDir}); `
              + "refuse incomplete archive (fail-closed)",
          );
        }
        return { chapter, sourceDir };
      });
      const archivePlan = captureRewoundArchiveFileRecords({
        bookRoot: rewind.bookRoot,
        performedBy,
        targetChapter,
        decidedAt,
        dropped: archivable,
      });
      archiveFiles = archivePlan.files;
      archivePathAbs =
        archivePlan.archivePathAbs
        ?? resolvePath(rewind.bookRoot, archivePlan.archivePathRel);
    }

    const targetBasis = ctx.chapterContentVersionStore.inspect(targetChapter);
    const truthPlan = planRewindTargetTruthFile({
      targetChapter,
      chapterDir: targetBasis.chapterDir,
      truth: truthAtTarget,
    });

    const stageB = planRewindUnitOfWork({
      bookId: this.bookId,
      txId,
      targetChapter,
      decidedAt,
      stageA,
      currentProposals: this.codexProposalStore?.list() ?? [],
      droppedChapters,
      ...(archiveFiles !== undefined ? { archiveFiles } : {}),
      targetTruthFiles: truthPlan.files,
    });

    if (stageB.kind === "noop") {
      // Legal rewind-to-current / empty plan — no coordinator; memory clear only.
      const clamped =
        truthPlan.changed
          ? truthPlan.truth
          : truthAtTarget.lastValidContinuityAuditChapter !== undefined
            && truthAtTarget.lastValidContinuityAuditChapter > targetChapter
            ? {
              ...truthAtTarget,
              lastValidContinuityAuditChapter: targetChapter,
            }
            : truthAtTarget;
      this.applyRewoundMemoryState(clamped, targetChapter);
      this.emitRewoundSnapshot(targetChapter, undefined);
      return clamped;
    }

    this.pendingRewindTransaction = {
      bookId: this.bookId,
      txId,
      targetChapter,
      decidedAt,
      performedBy,
      prepareInput: structuredClone(stageB.prepareInput),
      archivePathAbs,
    };

    return this.commitPendingRewindTransaction();
  }

  private resumeFrozenRewindTransaction(
    targetChapter: number,
    performedBy: string,
  ): RuntimeState {
    const cached = this.pendingRewindTransaction;
    if (!cached) {
      throw new Error("Pipeline.resumeFrozenRewindTransaction: no frozen cache");
    }
    if (
      cached.targetChapter !== targetChapter
      || cached.bookId !== this.bookId
      || cached.performedBy !== performedBy
    ) {
      throw new Error(
        "Pipeline.rewind: pendingRewindTransaction identity mismatch "
          + `(cached ${cached.bookId}/${cached.targetChapter}/${cached.performedBy} `
          + `vs ${this.bookId}/${targetChapter}/${performedBy})`,
      );
    }
    return this.commitPendingRewindTransaction();
  }

  /** Execute frozen prepareInput → reload → success tail (or keep freeze on fault). */
  private commitPendingRewindTransaction(): RuntimeState {
    const ctx = this.bookTransactionContext;
    const cached = this.pendingRewindTransaction;
    if (!ctx || !cached) {
      throw new Error("Pipeline.commitPendingRewindTransaction: context/cache required");
    }
    const targetChapter = cached.targetChapter;

    let reloaded: ReturnType<typeof reloadApproveTransactionState>;
    try {
      ctx.coordinator.execute(structuredClone(cached.prepareInput));
      // Codex → proposal → snapshot → target chapter (reuse approve reload helper).
      reloaded = reloadApproveTransactionState({
        chapter: targetChapter,
        snapshotStore: this.snapshotStore,
        codexStore: this.codexStore ?? null,
        codexProposalStore: this.codexProposalStore ?? null,
      });
    } catch (error) {
      throw error;
    }

    // Durable OK: update state/tail, clear freeze (inside apply), then emit.
    const archivePathAbs = cached.archivePathAbs;
    this.applyRewoundMemoryState(reloaded.truth, targetChapter);

    const postCommitErrors: unknown[] = [];
    try {
      this.emitRewoundSnapshot(targetChapter, archivePathAbs);
    } catch (error) {
      postCommitErrors.push(error);
    }
    if (postCommitErrors.length === 1) {
      throw postCommitErrors[0];
    }
    if (postCommitErrors.length > 1) {
      throw new AggregateError(
        postCommitErrors,
        "Pipeline.rewind: post-commit observers failed",
      );
    }
    return reloaded.truth;
  }

  /** Shared mid-flight clear + SM idle after a successful rewind (legacy or UoW). */
  private applyRewoundMemoryState(
    truth: RuntimeState,
    targetChapter: number,
  ): void {
    this.clearMidFlightAndApplyTruth(truth);
    this.sm.forceTo("idle", { chapter: targetChapter });
  }

  /**
   * Disk-reload memory apply: same mid-flight clear as rewind, but SM uses
   * silent `hydrateTo` (no `pipeline.transition`) so observer throws cannot
   * half-fail an already-validated refresh.
   */
  private applyDiskReloadedMemoryState(
    truth: RuntimeState,
    targetChapter: number,
  ): void {
    this.clearMidFlightAndApplyTruth(truth);
    this.sm.hydrateTo("idle", { chapter: targetChapter });
  }

  private clearMidFlightAndApplyTruth(truth: RuntimeState): void {
    this.state = truth;
    this.pendingProposal = undefined;
    this.pendingAudit = undefined;
    this.pendingConsolidation = undefined;
    this.pendingBookBible = undefined;
    this.pendingPlanMemo = undefined;
    this.clearPendingContinuityGate();
    this.clearPendingApproveTransaction();
    this.clearPendingRewindTransaction();
    this.latestChapterTitle = undefined;
    this.latestChapterText = undefined;
    this.latestExtractorCandidates = undefined;
    this.currentChapterTag = undefined;
    this.resumeContinuation = undefined;
    this.resumeContinuationAttemptId = undefined;
    this.userEditedThisChapter = false;
    this.bumpChapterCycleNonce();
  }

  private emitRewoundSnapshot(
    targetChapter: number,
    archivePath: string | undefined,
  ): void {
    this.bus.emit({
      type: "snapshot",
      eventId: genId("rew"),
      timestamp: nowIso(),
      bookId: this.bookId,
      chapter: targetChapter,
      action: "rewound",
      artifacts: ["truth"],
      targetChapter,
      ...(archivePath ? { archivePath } : {}),
    });
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async invokeAgent(
    name: AgentName,
    stage: PipelinePhase,
    input: unknown,
    signal?: AbortSignal,
    toolHost?: AgentToolHost,
    options?: {
      readonly skipHostGenerationReadiness?: boolean;
      readonly onResolvedRoute?: (route: ResolvedRoute) => void;
    },
  ): Promise<unknown> {
    // Host readiness unless nested under an entry that already ran it
    // (createBook → invokeAgent). Codex forensic always runs here as before.
    if (!options?.skipHostGenerationReadiness) {
      this.generationReadinessGuard?.();
    }
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    const handler = this.registry.require(name);
    const queryArgs: Parameters<Router["resolve"]>[0] = { agent: name };
    if (this.chapter() > 0) queryArgs.chapterNumber = this.chapter();
    const route = this.resolveRoute(queryArgs);
    options?.onResolvedRoute?.(route);
    // Ship4 B2: reroute candidates for content-filter rejections. Skipped
    // while a per-run route override pins the model (the override IS the
    // user's explicit choice — silently touring other providers would
    // violate it).
    const alternateRoutes =
      this.routeOverride === undefined
        ? this.router.alternates(queryArgs)
        : [];
    const continuationFrom = this.resumeContinuation;
    this.resumeContinuation = undefined;
    const ctx: AgentContext = Object.freeze({
      runtime: this.runtime,
      bus: this.bus,
      bookId: this.bookId,
      chapter: this.chapter(),
      stage,
      route,
      ...(alternateRoutes.length > 0 ? { alternateRoutes } : {}),
      ...(signal ? { signal } : {}),
      ...(this.streamSink ? { onAgentDelta: this.streamSink } : {}),
      ...(continuationFrom !== undefined ? { continuationFrom } : {}),
      ...(toolHost !== undefined ? { toolHost } : {}),
    });
    try {
      return await handler.invoke(input, ctx);
    } catch (e) {
      if (isAbortError(e)) {
        throw new PipelineAbortError(e);
      }
      throw e;
    }
  }

  private resolveRoute(
    queryArgs: Parameters<Router["resolve"]>[0],
  ): ResolvedRoute {
    return applyRouteOverride(this.router.resolve(queryArgs), this.routeOverride);
  }

  private continuityAttemptModelTrace(): ContinuityModelTrace {
    const queryArgs: Parameters<Router["resolve"]>[0] = { agent: "auditor-consistency" };
    if (this.chapter() > 0) queryArgs.chapterNumber = this.chapter();
    const route = this.resolveRoute(queryArgs);
    return {
      provider: route.provider,
      model: route.model,
      promptVersion: "0.0.1",
      generatedAt: nowIso(),
    };
  }

  private clearPendingApproveTransaction(): void {
    this.pendingApproveTransaction = undefined;
  }

  private clearPendingRewindTransaction(): void {
    this.pendingRewindTransaction = undefined;
  }

  /** True while a rule-writeback UoW is frozen for this exact patch. */
  frozenRuleWritebackPatchId(): string | undefined {
    return this.pendingRuleWritebackTransaction?.patchId;
  }

  /**
   * Whether a rule-writeback patch may still be rejected.
   *
   * Reject is legal only while nothing durable exists for it. Once a
   * transaction is frozen (prepared/committing) or its entry has landed, the
   * rule may already be truth on disk, and flipping the patch to `rejected`
   * would strand it. Those states fail closed and remain recovery-required —
   * a failed resume is precisely when we know least about what committed, so
   * "fall back to reject" would be the most dangerous possible default.
   */
  ruleWritebackRejectable(
    patchId: string,
  ): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const frozen = this.pendingRuleWritebackTransaction;
    if (frozen) {
      return {
        ok: false,
        reason:
          `a rule-writeback transaction for ${frozen.patchId} is frozen; resume or `
          + "explicitly discard it before rejecting (fail-closed)",
      };
    }
    // Without a store we cannot tell whether a durable entry exists, and
    // "cannot see one" must never be read as "there is none" — that would let a
    // patch backed by real truth be rejected.
    if (!this.codexStore) {
      return {
        ok: false,
        reason:
          "codexStore unavailable; cannot prove no durable rule-writeback entry exists "
          + "(fail-closed)",
      };
    }
    const entryId = ruleWritebackEntryId(patchId);
    if (this.codexEntries().some((entry) => entry.id === entryId)) {
      return {
        ok: false,
        reason:
          `patch ${patchId} already has a durable Codex entry ${entryId}; `
          + "it cannot be rejected (fail-closed)",
      };
    }
    return { ok: true };
  }

  /**
   * Plan + commit a rule-writeback as ONE durable transaction.
   *
   * Pipeline owns this end to end: callers route a patch here and never
   * pre-commit Codex or classify an existing entry themselves, because doing so
   * ahead of the frozen-cache/manifest check is exactly how a partially
   * committed transaction gets mistaken for fresh work.
   *
   * Same patch while frozen → exact resume of the cached bytes. Different patch
   * while frozen → the generic guard refuses.
   */
  applyRuleWritebackTransaction(args: {
    readonly patch: RuleWritebackPatch;
    readonly sourceMaskIds: readonly string[];
  }): { readonly entryId: string; readonly changedIds: readonly string[] } {
    const ctx = this.bookTransactionContext;
    if (!ctx) {
      throw new Error("Pipeline.applyRuleWritebackTransaction: bookTransactionContext required");
    }
    // Checked BEFORE anything is planned or committed. The success tail reloads
    // and verifies through the Codex store, so a book with a coordinator but no
    // store would commit durably and then fail verification forever, leaving the
    // Pipeline permanently frozen with no way to converge.
    if (!this.codexStore) {
      throw new Error("Pipeline.applyRuleWritebackTransaction: codexStore required");
    }

    const frozen = this.pendingRuleWritebackTransaction;
    if (frozen) {
      if (frozen.patchId !== args.patch.id) {
        // Fall through to the generic guard so the message is uniform.
        this.assertNoFrozenTransaction("applyRuleWritebackTransaction");
      }
      return this.commitPendingRuleWritebackTransaction();
    }
    this.assertNoFrozenTransaction("applyRuleWritebackTransaction");

    const chapter = this.chapter();
    const txId = ruleWritebackTransactionId(this.bookId, args.patch.id);
    const existingSnapshot = this.snapshotStore.get(chapter);
    const basis = ctx.chapterContentVersionStore?.inspect(chapter);

    const planned = planRuleWritebackUnitOfWork({
      bookId: this.bookId,
      txId,
      createdAt: args.patch.createdAt,
      patch: args.patch,
      sourceMaskIds: args.sourceMaskIds,
      chapter,
      preState: this.state,
      currentEntries: this.codexEntries(),
      ...(existingSnapshot ? { existingSnapshot } : {}),
      ...(basis ? { contentVersionBasis: basis } : {}),
      ...(existingSnapshot
        ? {}
        : {
            fallbackSnapshot: {
              chapter,
              text: this.latestChapterText ?? "",
              truth: this.state,
              candidates: this.latestExtractorCandidates,
              traces: [],
              committedAt: args.patch.createdAt,
              promptVersions: {},
            } as ChapterSnapshot,
          }),
    });

    this.pendingRuleWritebackTransaction = {
      patchId: args.patch.id,
      chapter,
      bookId: this.bookId,
      txId,
      prepareInput: structuredClone(planned.prepareInput),
      postState: structuredClone(planned.postState),
      entryId: planned.entryId,
      changedIds: [...planned.changedIds],
    };

    return this.commitPendingRuleWritebackTransaction();
  }

  /**
   * Durably reject a rule-writeback patch.
   *
   * Snapshot-only — deliberately NOT the apply path's transaction. Reject flips
   * one runtime status and has no Codex half, so it goes through
   * `persistRuntimeState` (atomic commitTruthOnly, memory only after the durable
   * write) and never opens a manifest.
   *
   * It used to go through `applyDecisionDelta`, which mutates memory before
   * committing the snapshot: a snapshot fault then left memory `rejected` while
   * disk stayed `pending`, and because the handler only looks up pending patches
   * the retry was refused forever. Here nothing in memory moves until the commit
   * lands.
   */
  rejectRuleWritebackTransaction(args: {
    readonly patchId: string;
    readonly masks: readonly CpfSuppressionMask[];
  }): void {
    // No bookTransactionContext precondition: reject is snapshot-only now and
    // never touches the coordinator. `ruleWritebackRejectable` enforces the
    // codexStore requirement, which is the one that actually matters here.
    const verdict = this.ruleWritebackRejectable(args.patchId);
    if (!verdict.ok) {
      throw new Error(`Pipeline.rejectRuleWritebackTransaction: ${verdict.reason}`);
    }
    this.assertNoFrozenTransaction("rejectRuleWritebackTransaction");

    const chapter = this.chapter();
    const postState = applyDelta(
      this.state,
      ruleWritebackRejectDelta(chapter, args.patchId, args.masks),
    );
    // Snapshot-only persist through the existing helper, deliberately NOT a
    // coordinator transaction.
    //
    // Reject flips one runtime status and has no Codex half, so it needs
    // ordering, not multi-file atomicity. A transaction here would need a
    // frozen prepareInput plus a global read-only window to be retry-safe — and
    // a stable tx id WITHOUT those is worse than none: a retry that re-plans
    // different bytes (a fresh `committedAt` in the no-snapshot case) hits a
    // files mismatch on the same id and can never converge. It would also have
    // to hash the patch id, since `RuleWritebackPatch.id` is an unconstrained
    // string and one containing `/` or `..` would be rejected as an unsafe tx id.
    //
    // `persistRuntimeState` already does the right thing: atomic commitTruthOnly
    // when the store supports it, carry-forward full commit otherwise, and
    // memory flips only after the durable write succeeds. So a fault here leaves
    // the patch `pending` in BOTH memory and on disk, and the retry is clean.
    this.persistRuntimeState(postState);
  }

  /**
   * Durable commit + reload, then a single state update. Structured exactly
   * like commitPendingApproveTransaction: only the durable half is inside the
   * try, so a post-reload failure cannot fake-rollback a committed transaction.
   */
  private commitPendingRuleWritebackTransaction(): {
    readonly entryId: string;
    readonly changedIds: readonly string[];
  } {
    const ctx = this.bookTransactionContext;
    const cached = this.pendingRuleWritebackTransaction;
    if (!ctx || !cached) {
      throw new Error("Pipeline.commitPendingRuleWritebackTransaction: context/cache required");
    }

    let reloaded: ChapterSnapshot;
    try {
      ctx.coordinator.execute(structuredClone(cached.prepareInput));
      reloaded = reloadApproveTransactionState({
        chapter: cached.chapter,
        snapshotStore: this.snapshotStore,
        codexStore: this.codexStore ?? null,
        codexProposalStore: null,
      });
    } catch (error) {
      // Keep the frozen cache so the exact bytes can be replayed. Never
      // fake-rollback: the transaction may be committing on disk.
      throw error;
    }

    // Scoped verification: the two lifecycle facts plus the entry landing. Not
    // a deep state compare — that would be slow and brittle without adding
    // safety.
    const patch = (reloaded.truth.ruleWritebackPatches ?? []).find(
      (candidate) => candidate.id === cached.patchId,
    );
    if (patch?.status !== "applied") {
      throw new Error(
        `Pipeline.commitPendingRuleWritebackTransaction: patch ${cached.patchId} `
          + `is ${String(patch?.status)} after commit (expected applied)`,
      );
    }
    const stillActiveMask = (reloaded.truth.cpfSuppressionMasks ?? []).find(
      (mask) =>
        cached.postState.cpfSuppressionMasks?.some(
          (expected) => expected.maskId === mask.maskId && expected.status === "expired",
        )
        && mask.status !== "expired",
    );
    if (stillActiveMask) {
      throw new Error(
        `Pipeline.commitPendingRuleWritebackTransaction: mask ${stillActiveMask.maskId} `
          + "was not expired after commit",
      );
    }
    if (!this.codexEntries().some((entry) => entry.id === cached.entryId)) {
      throw new Error(
        `Pipeline.commitPendingRuleWritebackTransaction: entry ${cached.entryId} missing after commit`,
      );
    }

    const result = { entryId: cached.entryId, changedIds: [...cached.changedIds] };
    this.state = reloaded.truth;
    this.pendingRuleWritebackTransaction = undefined;
    return result;
  }

  private assertNoFrozenTransaction(action: string): void {
    if (this.pendingApproveTransaction) {
      throw new Error(
        `Pipeline.${action}: approve transaction ${this.pendingApproveTransaction.txId} is frozen; `
          + "Pipeline is globally read-only until approve() exact-resume succeeds (fail-closed)",
      );
    }
    if (this.pendingRewindTransaction) {
      throw new Error(
        `Pipeline.${action}: rewind transaction ${this.pendingRewindTransaction.txId} is frozen; `
          + "Pipeline is globally read-only until rewind() exact-resume succeeds (fail-closed)",
      );
    }
    if (this.pendingRuleWritebackTransaction) {
      throw new Error(
        `Pipeline.${action}: rule-writeback transaction `
          + `${this.pendingRuleWritebackTransaction.txId} is frozen; Pipeline is globally `
          + "read-only until the exact-resume succeeds (fail-closed)",
      );
    }
  }

  private bumpChapterCycleNonce(): void {
    this.pendingChapterSpecReceipt = undefined;
    this.clearFormalRunState();
    this.chapterCycleNonce += 1;
  }

  disposeWriterContextRuntime(): void {
    try {
      this.#writerContextRuntime?.disposeFormalChainPersistence();
    } finally {
      if (this.#writerContextArtifactPersistence !== undefined) {
        pipelineActiveArtifactCommitPersistencesV0.delete(this.#writerContextArtifactPersistence);
      }
    }
  }

  /**
   * Background extraction chain continuation gate. Silent stale when the
   * chapter cycle moved, approve/rewind froze a prepareInput, or the chapter
   * cycle already finished — never overwrite pendingProposal / extractionCache
   * under a frozen exact-retry or into a completed cycle.
   */
  private extractionContinuationStillCurrent(cycleNonce: number): boolean {
    if (this.chapterCycleNonce !== cycleNonce) return false;
    if (this.pendingApproveTransaction) return false;
    if (this.pendingRewindTransaction) return false;
    if (this.pendingRuleWritebackTransaction) return false;
    const phase = this.sm.phase();
    if (phase === "completed" || phase === "failed") return false;
    return true;
  }

  private captureContinuityContinuationCycle(token?: CandidateToken): {
    readonly nonce: number;
    readonly chapter: number;
    readonly proposalId: string | undefined;
    readonly phase: PipelinePhase;
    readonly token: CandidateToken | undefined;
  } {
    return {
      nonce: this.chapterCycleNonce,
      chapter: this.chapter(),
      proposalId: this.pendingProposal?.proposalId,
      phase: this.sm.phase(),
      token: token ? structuredClone(token) : undefined,
    };
  }

  private continuityContinuationCycleCurrent(capture: {
    readonly nonce: number;
    readonly chapter: number;
    readonly proposalId: string | undefined;
    readonly phase: PipelinePhase;
    readonly token: CandidateToken | undefined;
  }): boolean {
    // Nonce is authoritative: reset/rehydrate can restore identical
    // chapter/proposal/token while opening a new cycle.
    if (this.chapterCycleNonce !== capture.nonce) return false;
    if (this.chapter() !== capture.chapter) return false;
    if (this.pendingProposal?.proposalId !== capture.proposalId) return false;
    const phase = this.sm.phase();
    // Approve (or fail) finished the chapter cycle while the agent was in flight.
    if (phase === "completed" || phase === "failed") return false;
    // Started at a decision/continuity gate, but phase left that set.
    if (
      (capture.phase === "awaiting_decisions"
        || capture.phase === "awaiting_continuity_acceptance")
      && phase !== "awaiting_decisions"
      && phase !== "awaiting_continuity_acceptance"
    ) {
      return false;
    }
    if (capture.token) {
      if (
        !this._currentCandidateToken
        || !candidateTokensMatch(capture.token, this._currentCandidateToken)
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * P9 UoW approve: pure plan (or reuse frozen prepareInput) → coordinator.execute
   * → reloadApproveTransactionState. Only then mutates Pipeline memory / SM / events.
   * Ordinary failures keep awaiting_decisions + pending + empty lastApprove (no fake rollback).
   *
   * Callers must already have cleared the frozen-retry early path in approve() —
   * this method always plans from scratch and freezes prepareInput.
   */
  private approveViaBookTransaction(args: {
    readonly decidedBy: string;
    readonly proposal: StatePatchProposal;
    readonly approvedCheckpointCodexOps: readonly CodexOp[];
    readonly reconciliationPlan: ReturnType<typeof planReconciliationPolicy> | undefined;
    readonly provenance: SliceProvenance;
  }): RuntimeState {
    const ctx = this.bookTransactionContext;
    if (!ctx) {
      throw new Error("Pipeline.approveViaBookTransaction: bookTransactionContext required");
    }
    if (this.pendingApproveTransaction) {
      throw new Error(
        "Pipeline.approveViaBookTransaction: frozen cache present; use resumeFrozenApproveTransaction",
      );
    }
    const chapterNumber = this.chapter();
    const proposal = args.proposal;
    const txId = buildApproveTransactionId({
      bookId: this.bookId,
      chapter: chapterNumber,
      proposalId: proposal.proposalId,
    });
    // Journal appliedAt / snapshot committedAt must be canonical ISO UTC.
    // Do NOT reuse proposal.generatedAt — StatePatchProposal schema still
    // accepts legacy short values like "t", which break AUTO journal list/rewind.
    // Frozen prepareInput retains this timestamp so retry reuses exact bytes.
    const createdAt = nowIso();

    // First pure plan — never write stores here.
    const stageA = planApproveCodexChanges({
      bookId: this.bookId,
      txId,
      createdAt,
      currentEntries: this.codexStore?.list() ?? [],
      checkpointOps: args.approvedCheckpointCodexOps,
      runtimeDelta: proposal.jsonDelta,
      autoIntents: (args.reconciliationPlan?.autoIntents ?? []) as CodexMutationIntent[],
      journalProvenance: {
        agent: proposal.generatedBy.agent,
        source: "reconciler",
        note: "approve",
      },
      proposalId: proposal.proposalId,
    });

    let newState = applyDelta(this.state, stageA.runtimeDelta, {
      generatedBy: args.provenance,
    });
    const transforms = this.applyApprovePureStateTransforms(newState, chapterNumber);
    newState = transforms.newState;

    if (this.codexStore) {
      const projected = projectCodexToRuntimeState(stageA.finalEntries, newState);
      newState = {
        ...newState,
        characters: projected.characters,
        hooks: projected.hooks,
        secrets: projected.secrets,
      };
    }

    const basis = ctx.chapterContentVersionStore.inspect(chapterNumber);
    const promptVersions: Record<string, string> = {};
    const snapshot: ChapterSnapshot = {
      chapter: chapterNumber,
      ...(this.latestChapterTitle ? { title: this.latestChapterTitle } : {}),
      text: this.latestChapterText ?? "",
      truth: newState,
      candidates: this.latestExtractorCandidates,
      traces: [...this.bus.historyOf("llm.call")].filter(
        (e) => e.chapter === chapterNumber,
      ),
      committedAt: createdAt,
      promptVersions,
    };

    const stageB = planApproveUnitOfWork({
      bookId: this.bookId,
      txId,
      createdAt,
      stageA,
      existingProposals: this.codexProposalStore?.list() ?? [],
      incomingProposals: args.reconciliationPlan?.pendingProposals ?? [],
      snapshot,
      contentVersionBasis: basis,
    });

    this.pendingApproveTransaction = {
      proposalId: proposal.proposalId,
      chapter: chapterNumber,
      bookId: this.bookId,
      txId,
      prepareInput: structuredClone(stageB.prepareInput),
      changedIds: [...stageA.changedIds],
      diagnostics: args.reconciliationPlan
        ? structuredClone(args.reconciliationPlan.diagnostics)
        : [],
      intervalSuggestionEvent: transforms.intervalSuggestionEvent,
    };

    return this.commitPendingApproveTransaction(args.decidedBy, proposal);
  }

  /**
   * Resume a frozen UoW after coordinator/reload fault. Identity-check only —
   * never re-plan from stores (checkpoint may already be committed).
   */
  private resumeFrozenApproveTransaction(
    decidedBy: string,
    proposal: StatePatchProposal,
  ): RuntimeState {
    const cached = this.pendingApproveTransaction;
    if (!cached) {
      throw new Error("Pipeline.resumeFrozenApproveTransaction: no frozen cache");
    }
    const chapterNumber = this.chapter();
    const txId = buildApproveTransactionId({
      bookId: this.bookId,
      chapter: chapterNumber,
      proposalId: proposal.proposalId,
    });
    if (
      cached.proposalId !== proposal.proposalId
      || cached.chapter !== chapterNumber
      || cached.bookId !== this.bookId
      || cached.txId !== txId
    ) {
      throw new Error(
        "Pipeline.approve: pendingApproveTransaction identity mismatch "
          + `(cached ${cached.bookId}/${cached.chapter}/${cached.proposalId} `
          + `vs ${this.bookId}/${chapterNumber}/${proposal.proposalId})`,
      );
    }
    return this.commitPendingApproveTransaction(decidedBy, proposal);
  }

  /** Execute frozen prepareInput → reload → success tail (or keep freeze on fault). */
  private commitPendingApproveTransaction(
    decidedBy: string,
    proposal: StatePatchProposal,
  ): RuntimeState {
    const ctx = this.bookTransactionContext;
    const cached = this.pendingApproveTransaction;
    if (!ctx || !cached) {
      throw new Error("Pipeline.commitPendingApproveTransaction: context/cache required");
    }
    const chapterNumber = cached.chapter;

    // Durable commit only. Post-reload memory/events/style must NOT share this
    // catch — a listener/style throw after reload must not clear lastApprove or
    // fake-rollback a successful transaction (no cache left to retry).
    let reloaded: ReturnType<typeof reloadApproveTransactionState>;
    try {
      ctx.coordinator.execute(structuredClone(cached.prepareInput));
      reloaded = reloadApproveTransactionState({
        chapter: chapterNumber,
        snapshotStore: this.snapshotStore,
        codexStore: this.codexStore ?? null,
        codexProposalStore: this.codexProposalStore ?? null,
      });
    } catch (error) {
      // Keep frozen cache + gate pending. Do not fake-rollback partial reload.
      this.lastApproveCodexChangedIds = [];
      this.lastApproveReconciliationDiagnostics = [];
      throw error;
    }

    this.lastApproveCodexChangedIds = [...new Set(cached.changedIds)].sort(compareRawString);
    this.lastApproveReconciliationDiagnostics = structuredClone([...cached.diagnostics]);
    this.pendingStoryConflictDecisions = [];
    this.state = reloaded.truth;
    this.clearPendingContinuityGate();
    this.clearPendingApproveTransaction();

    // Post-commit side effects: best-effort. Observer/SM emit failures must not
    // clear lastApprove or restore the freeze cache. Collect and throw at end.
    const postCommitErrors: unknown[] = [];
    const runPostCommit = (_label: string, fn: () => void): void => {
      try {
        fn();
      } catch (error) {
        // Keep raw unknown — never String()/toString() (hostile objects may throw).
        postCommitErrors.push(error);
      }
    };

    runPostCommit("transition applying", () => {
      this.sm.transitionTo("applying", "user-approve");
    });
    runPostCommit("transition completed", () => {
      this.sm.transitionTo("completed", "auto");
    });

    if (cached.intervalSuggestionEvent) {
      const event = cached.intervalSuggestionEvent;
      runPostCommit("intervalSuggestionEvent", () => {
        this.bus.emit(event);
      });
    }

    runPostCommit("proposal.lifecycle", () => {
      this.bus.emit({
        type: "proposal.lifecycle",
        eventId: genId("plf"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: this.chapter(),
        proposalId: proposal.proposalId,
        action: "applied",
        actor: decidedBy,
      });
    });

    runPostCommit("snapshot", () => {
      this.bus.emit({
        type: "snapshot",
        eventId: genId("snap"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        action: "committed",
        artifacts: ["text", "truth", "candidates", "traces"],
      });
    });

    runPostCommit("styleDrift", () => {
      this.emitApproveStyleDrift(chapterNumber);
    });

    if (postCommitErrors.length === 1) {
      throw postCommitErrors[0];
    }
    if (postCommitErrors.length > 1) {
      throw new AggregateError(
        postCommitErrors,
        `Pipeline.approve: ${postCommitErrors.length} post-commit observer errors after durable success`,
      );
    }
    return this.state;
  }

  /**
   * Story-conflict / continuity / CPF pure transforms shared by UoW approve.
   * Does not touch CodexStore / SnapshotStore.
   */
  private applyApprovePureStateTransforms(
    initial: RuntimeState,
    chapterNumber: number,
  ): {
    newState: RuntimeState;
    intervalSuggestionEvent: Parameters<EventBus["emit"]>[0] | undefined;
  } {
    let newState = initial;
    let intervalSuggestionEvent: Parameters<EventBus["emit"]>[0] | undefined;
    let committedContinuityReview: ContinuityAuditReview | undefined;

    if (this.pendingStoryConflictDecisions.length > 0) {
      const warnings = this.pendingProposal?.storyConflictWarnings ?? [];
      const upserts: TemporalFact[] = [];
      for (const decision of this.pendingStoryConflictDecisions) {
        const warning = warnings.find((w) => w.id === decision.warningId);
        if (!warning) continue;
        const oldId = warning.oldFactIds[0];
        const newId = warning.newFactIds[0];
        const oldFact = newState.temporalFacts.find((f) => f.id === oldId);
        const newFactRec = newState.temporalFacts.find((f) => f.id === newId);
        if (!oldFact || !newFactRec) continue;
        upserts.push({
          ...oldFact,
          status: "superseded",
          validUntil: newFactRec.validFrom - 1,
        });
        upserts.push({ ...newFactRec, status: "canonical" });
      }
      if (upserts.length > 0) {
        newState = applyDelta(newState, {
          chapter: chapterNumber,
          summaryAppends: [],
          summaryConsolidations: [],
          notes: [],
          temporalFactOps: { upsert: upserts, retract: [], expire: [] },
        });
      }
    }

    if (this.pendingContinuityFailureCacheEntries.length > 0) {
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditCacheOps: {
          upsert: [...this.pendingContinuityFailureCacheEntries],
          setCuratorStatus: [],
        },
        notes: [],
      });
    }
    if (this.pendingContinuityAudit !== undefined) {
      committedContinuityReview = this.pendingContinuityAudit;
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditReviewOps: {
          upsert: [this.pendingContinuityAudit],
          addAcceptance: [],
        },
        continuityAuditCacheOps: {
          upsert: [
            buildValidContinuityCacheEntry(
              this.pendingContinuityAudit,
              this.pendingContinuityPreflightWarnings,
            ),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        lastValidContinuityAuditChapter: chapterNumber,
        forceContinuityAuditNextChapter: false,
      };
      if (!this._caUnavailableOverridden) {
        const caPassedClean = this._caAttempt?.status === "attached"
          && this._caAttempt.review?.status === "passed"
          && !this._caWarnBlockOverridden
          && !this._caUnavailableOverridden;
        const passed = this._caAttempt !== undefined
          ? !!caPassedClean
          : continuityBlockingIssues(this.pendingContinuityAudit).length === 0;
        const passUpdate = this.withContinuityPassOutcome(newState, passed, chapterNumber);
        newState = passUpdate.state;
        intervalSuggestionEvent = passUpdate.event;
      }
    } else if (this.pendingContinuityFailure !== undefined && this.continuitySkipped) {
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditCacheOps: {
          upsert: [
            buildClosedContinuityCacheEntry({
              chapterRange: this.pendingContinuityFailure.chapterRange,
              outcome: "skipped",
              failureClass: this.pendingContinuityFailure.failureClass,
              reason:
                this.continuitySkipReason
                ?? this.pendingContinuityFailure.reason
                ?? "continuity gate skipped",
              modelTrace: this.pendingContinuityFailure.modelTrace,
            }),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        ...(!this._caUnavailableOverridden
          ? { lastValidContinuityAuditChapter: chapterNumber }
          : {}),
        forceContinuityAuditNextChapter: this._caUnavailableOverridden ? true : false,
        ...(!this._caUnavailableOverridden ? { consecutiveContinuityPasses: 0 } : {}),
      };
    } else if (
      this._caAttempt?.status === "attached"
      && this._caAttempt.review !== undefined
    ) {
      const sidecarReview = this._caAttempt.review;
      committedContinuityReview = sidecarReview;
      newState = applyDelta(newState, {
        chapter: chapterNumber,
        summaryAppends: [],
        summaryConsolidations: [],
        continuityAuditReviewOps: {
          upsert: [sidecarReview],
          addAcceptance: [],
        },
        continuityAuditCacheOps: {
          upsert: [
            buildValidContinuityCacheEntry(
              sidecarReview,
              this.pendingContinuityPreflightWarnings,
            ),
          ],
          setCuratorStatus: [],
        },
        notes: [],
      });
      newState = {
        ...newState,
        lastValidContinuityAuditChapter: chapterNumber,
        forceContinuityAuditNextChapter: false,
      };
      if (!this._caUnavailableOverridden) {
        const caPassedClean =
          sidecarReview.status === "passed"
          && !this._caWarnBlockOverridden;
        const passUpdate = this.withContinuityPassOutcome(
          newState,
          caPassedClean,
          chapterNumber,
        );
        newState = passUpdate.state;
        intervalSuggestionEvent = passUpdate.event;
      }
    } else if (this._caUnavailableOverridden) {
      newState = { ...newState, forceContinuityAuditNextChapter: true };
    }

    const cpfWritebackDelta = this.buildCpfMaskWritebackDelta(
      newState,
      committedContinuityReview,
      this.pendingContinuityPreflightWarnings,
      chapterNumber,
    );
    if (cpfWritebackDelta) {
      newState = applyDelta(newState, cpfWritebackDelta);
    }

    return { newState, intervalSuggestionEvent };
  }

  private emitApproveStyleDrift(chapterNumber: number): void {
    if (!this.styleBaselineStore || !this.latestChapterText) return;
    if (this.userEditedThisChapter) {
      this.bus.emit({
        type: "style.drift",
        eventId: genId("sty"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        action: "compared",
        comparedChapter: chapterNumber,
      });
      return;
    }
    const result = this.styleBaselineStore.recordChapter(
      chapterNumber,
      this.latestChapterText,
    );
    if (result.baselineJustFrozen) {
      this.bus.emit({
        type: "style.drift",
        eventId: genId("sty"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        action: "baseline-frozen",
      });
    } else if (result.drift) {
      const action = result.drift.axes.length > 0 ? "drift-detected" : "compared";
      this.bus.emit({
        type: "style.drift",
        eventId: genId("sty"),
        timestamp: nowIso(),
        bookId: this.bookId,
        chapter: chapterNumber,
        action,
        drift: result.drift,
        comparedChapter: chapterNumber,
      });
    }
  }

  private clearPendingContinuityGate(): void {
    this.pendingContinuityAudit = undefined;
    this.pendingContinuityPreflightWarnings = [];
    this.pendingCpfMaskStatusUpdates = [];
    this.pendingContinuityFailure = undefined;
    this.pendingContinuityFailureCacheEntries = [];
    this.continuitySkipped = false;
    this.continuitySkipReason = undefined;
    this.pendingStoryConflictDecisions = [];
    this.clearSidecarState();
  }

  private clearSidecarState(): void {
    this._pendingAuditDecision = undefined;
    this._caAttempt = undefined;
    this._currentCandidateToken = undefined;
    this._nextChapterCaDue = false;
    this._forceContinuityReauditForNextCandidate = false;
    this._caWarnBlockOverridden = false;
    this._caUnavailableOverridden = false;
  }

  private clearSidecarAttemptState(): void {
    this._caAttempt = undefined;
    this._nextChapterCaDue = false;
    this._forceContinuityReauditForNextCandidate = false;
    this._caWarnBlockOverridden = false;
    this._caUnavailableOverridden = false;
  }

  private prepareContinuityPreflightWarnings(
    preflightWarnings: ReadonlyArray<StoryConflictWarning>,
  ): StoryConflictWarning[] {
    const masks = this.state.cpfSuppressionMasks ?? [];
    if (masks.length === 0) {
      return [...preflightWarnings];
    }

    const filterResult = applyCpfMasks(preflightWarnings, masks);
    const expiredMasks = expireMasks(masks, {
      currentChapter: this.chapter(),
      matchedMaskIds: new Set(filterResult.maskedRepeats.map((repeat) => repeat.maskId)),
      cpfPassCompleted: true,
    });
    this.queueCpfMaskStatusUpdates(
      expiredMasks.flatMap((mask, index) => {
        const current = masks[index];
        return current && current.status !== mask.status
          ? [{ maskId: mask.maskId, status: mask.status }]
          : [];
      }),
    );
    return filterResult.displayed;
  }

  private queueCpfMaskStatusUpdates(updates: ReadonlyArray<CpfMaskStatusUpdate>): void {
    if (updates.length === 0) return;
    const byMaskId = new Map(
      this.pendingCpfMaskStatusUpdates.map((update) => [update.maskId, update]),
    );
    for (const update of updates) {
      byMaskId.set(update.maskId, update);
    }
    this.pendingCpfMaskStatusUpdates = [...byMaskId.values()];
  }

  private buildCpfMaskWritebackDelta(
    state: RuntimeState,
    committedReview: ContinuityAuditReview | undefined,
    preflightWarnings: ReadonlyArray<StoryConflictWarning>,
    chapterNumber: number,
  ): RuntimeStateDelta | undefined {
    const originalMasks = state.cpfSuppressionMasks ?? [];
    const masksById = new Map(originalMasks.map((mask) => [mask.maskId, mask]));

    for (const update of this.pendingCpfMaskStatusUpdates) {
      const current = masksById.get(update.maskId);
      if (current && current.status !== update.status) {
        masksById.set(update.maskId, { ...current, status: update.status });
      }
    }

    const newMasks = committedReview
      ? this.createCpfMasksForSettledReview(
        committedReview,
        preflightWarnings,
        chapterNumber,
      )
      : [];
    for (const mask of newMasks) {
      for (const existing of masksById.values()) {
        if (shouldSupersedeMask(existing, mask)) {
          masksById.set(existing.maskId, { ...existing, status: "superseded" });
        }
      }
      masksById.set(mask.maskId, mask);
    }

    const originalMaskById = new Map(originalMasks.map((mask) => [mask.maskId, mask]));
    const maskUpserts = [...masksById.values()].filter((mask) => {
      const original = originalMaskById.get(mask.maskId);
      return original === undefined
        || original.status !== mask.status
        || original.writebackRejected !== mask.writebackRejected;
    });

    const originalPatches = state.ruleWritebackPatches ?? [];
    let registeredPatches: RuleWritebackPatch[] = [...originalPatches];
    for (const mask of newMasks) {
      registeredPatches = registerPatch(
        generateWritebackPatch(mask, { entityVersion: 0, entityHash: "" }),
        registeredPatches,
      );
    }
    const originalPatchById = new Map(originalPatches.map((patch) => [patch.id, patch]));
    const patchUpserts = registeredPatches.filter((patch) => {
      const original = originalPatchById.get(patch.id);
      return original === undefined
        || original.status !== patch.status
        || !sameStringArray(original.supersedesPatchIds, patch.supersedesPatchIds);
    });

    if (maskUpserts.length === 0 && patchUpserts.length === 0) {
      return undefined;
    }
    return {
      chapter: chapterNumber,
      summaryAppends: [],
      summaryConsolidations: [],
      ...(maskUpserts.length > 0
        ? {
          cpfSuppressionMaskOps: {
            upsert: maskUpserts,
            setStatus: [],
          },
        }
        : {}),
      ...(patchUpserts.length > 0
        ? {
          ruleWritebackPatchOps: {
            upsert: patchUpserts,
            setStatus: [],
          },
        }
        : {}),
      notes: [],
    };
  }

  private createCpfMasksForSettledReview(
    review: ContinuityAuditReview,
    preflightWarnings: ReadonlyArray<StoryConflictWarning>,
    chapterNumber: number,
  ): CpfSuppressionMask[] {
    if (!isContinuitySettled(review)) return [];

    const acceptancesByIssueId = new Map(
      review.acceptances.map((acceptance) => [acceptance.issueId, acceptance]),
    );
    const settledIssues = continuityBlockingIssues(review).filter((issue) =>
      acceptancesByIssueId.has(issue.id),
    );
    const usedWarningIds = new Set<string>();
    const masks: CpfSuppressionMask[] = [];
    for (const issue of settledIssues) {
      const warning = findCpfWarningForIssue(
        issue,
        preflightWarnings.filter((candidate) => !usedWarningIds.has(candidate.id)),
        settledIssues.length,
      );
      if (!warning) continue;

      usedWarningIds.add(warning.id);
      const acceptance = acceptancesByIssueId.get(issue.id);
      masks.push({
        maskId: genId("cpf_mask"),
        issueFingerprint: {
          kind: issue.kind,
          subject: warning.subject,
          predicateFamily: warning.predicateFamily,
          scope: {
            fromChapter: review.chapterRange.from,
            toChapter: review.chapterRange.to,
          },
        },
        sourceReviewId: review.reviewId,
        sourceIssueId: issue.id,
        settledAt: acceptance?.createdAt ?? nowIso(),
        chapterAtCreation: chapterNumber,
        writebackRejected: false,
        status: "active",
      });
    }
    return masks;
  }

  private releasePendingDecisionOnCaPass(
    review: ContinuityAuditReview,
    token: CandidateToken,
  ): void {
    if (
      review.status === "passed"
      && this._pendingAuditDecision
      && candidateTokensMatch(this._pendingAuditDecision.candidateToken, token)
    ) {
      this._pendingAuditDecision = { ...this._pendingAuditDecision, status: "released" };
    }
  }

  private parkAtContinuityAcceptance(): void {
    if (this.sm.phase() === "awaiting_decisions") {
      this.sm.transitionTo("awaiting_continuity_acceptance", "auto");
    }
  }

  private hasPendingContinuityGate(): boolean {
    return this.pendingContinuityAudit !== undefined
      || this.pendingContinuityFailure !== undefined;
  }

  private syncSidecarReviewFromPendingContinuityAudit(): void {
    if (
      !this.pendingContinuityAudit
      || this._caAttempt?.status !== "attached"
      || !this._caAttempt.review
      || this._caAttempt.review.reviewId !== this.pendingContinuityAudit.reviewId
    ) {
      return;
    }
    this._caAttempt = {
      ...this._caAttempt,
      review: this.pendingContinuityAudit,
    };
  }

  private overrideCurrentSidecarUnavailableIfNeeded(): void {
    if (
      !this.pendingContinuityFailure
      || !this._currentCandidateToken
      || this._caAttempt?.status !== "stale"
      || !candidateTokensMatch(this._caAttempt.candidateToken, this._currentCandidateToken)
    ) {
      return;
    }
    this.overrideCaUnavailable(this._currentCandidateToken);
  }

  private sidecarReleaseGateUnresolved(): boolean {
    if (this._caAttempt?.status !== "attached" || !this._caAttempt.review) {
      return false;
    }
    const review = this._caAttempt.review;
    if (review.status !== "blocked") {
      return false;
    }
    if (!isContinuitySettled(review)) {
      return true;
    }
    if (!this._pendingAuditDecision) {
      return true;
    }
    return this._pendingAuditDecision.status !== "released"
      || !candidateTokensMatch(
        this._pendingAuditDecision.candidateToken,
        this._caAttempt.candidateToken,
      );
  }

  private recentLongRangeContinuityFacts(
    windowFrom: number,
  ): Array<{ readonly chapter: number; readonly text: string }> {
    return [...(this.state.temporalFacts ?? [])]
      .filter((fact) => fact.sourceChapter < windowFrom)
      .sort((a, b) => a.sourceChapter - b.sourceChapter)
      .slice(-12)
      .map((fact) => ({
        chapter: fact.sourceChapter,
        text: `第${fact.sourceChapter}章 ${fact.subject} ${fact.predicate} ${fact.object}`,
      }));
  }

  /**
   * Generate or revise only the reader-facing synopsis for one selected
   * Foundation V2 revision. Synopsis owns an independent agent identity and
   * model route; Architect is never invoked and the rest of the Bible is never
   * regenerated.
   */
  async generateSynopsis(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<SynopsisCandidateSetV3> {
    this.assertNoFrozenTransaction('generateSynopsis');
    const phase = this.sm.phase();
    if (phase !== 'idle' && phase !== 'completed') {
      throw new Error(
        `pipeline.generateSynopsis: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    this.generationReadinessGuard?.();
    if (this.codexStore) {
      assertCodexReadyForGeneration(this.codexStore);
    }
    const handler = this.registry.get('synopsis');
    if (!handler) throw new Error('SynopsisAgent not registered');

    const queryArgs: Parameters<Router['resolve']>[0] = { agent: 'synopsis' };
    if (this.chapter() > 0) queryArgs.chapterNumber = this.chapter();
    const route = this.resolveRoute(queryArgs);
    const alternateRoutes =
      this.routeOverride === undefined ? this.router.alternates(queryArgs) : [];
    const ctx: AgentContext = {
      runtime: this.runtime,
      bus: this.bus,
      bookId: this.bookId,
      chapter: this.chapter(),
      stage: phase,
      route,
      ...(alternateRoutes.length > 0 ? { alternateRoutes } : {}),
      ...(signal ? { signal } : {}),
      ...(this.streamSink ? { onAgentDelta: this.streamSink } : {}),
    };

    try {
      return SynopsisCandidateSetV3Schema.parse(await handler.invoke(input, ctx));
    } catch (error) {
      if (isAbortError(error)) {
        throw new PipelineAbortError(error);
      }
      throw error;
    }
  }
}

function findCpfWarningForIssue(
  issue: ContinuityAuditIssue,
  warnings: ReadonlyArray<StoryConflictWarning>,
  settledIssueCount: number,
): StoryConflictWarning | undefined {
  const compatibleWarnings = warnings.filter((warning) =>
    warning.kind === cpfWarningKindForContinuityIssue(issue.kind),
  );
  return compatibleWarnings.find((warning) => warning.id === issue.id)
    ?? compatibleWarnings.find((warning) => warningSharesRelatedFact(warning, issue))
    ?? compatibleWarnings.find((warning) => warningMatchesPreflightEvidence(warning, issue))
    ?? (settledIssueCount === 1 && compatibleWarnings.length === 1
      ? compatibleWarnings[0]
      : undefined);
}

function cpfWarningKindForContinuityIssue(
  kind: ContinuityAuditIssue["kind"],
): StoryConflictWarning["kind"] {
  return kind === "missing_transition" || kind === "hook_debt"
    ? "missing_transition"
    : "exclusive_state_overlap";
}

function warningSharesRelatedFact(
  warning: StoryConflictWarning,
  issue: ContinuityAuditIssue,
): boolean {
  const relatedFactIds = issue.relatedFactIds ?? [];
  if (relatedFactIds.length === 0) return false;
  const warningFactIds = new Set([...warning.oldFactIds, ...warning.newFactIds]);
  return relatedFactIds.some((id) => warningFactIds.has(id));
}

function warningMatchesPreflightEvidence(
  warning: StoryConflictWarning,
  issue: ContinuityAuditIssue,
): boolean {
  return issue.evidence.some((evidence) =>
    evidence.source === "preflight"
    && evidence.quote !== undefined
    && (
      evidence.quote.includes(warning.id)
      || evidence.quote.includes(warning.subject)
      || evidence.quote.includes(warning.predicateFamily)
    ),
  );
}

function shouldSupersedeMask(
  existing: CpfSuppressionMask,
  next: CpfSuppressionMask,
): boolean {
  return existing.status === "active"
    && existing.maskId !== next.maskId
    && existing.issueFingerprint.subject === next.issueFingerprint.subject
    && existing.issueFingerprint.predicateFamily === next.issueFingerprint.predicateFamily
    && maskScopesOverlap(existing, next);
}

function maskScopesOverlap(left: CpfSuppressionMask, right: CpfSuppressionMask): boolean {
  const leftScope = left.issueFingerprint.scope;
  const rightScope = right.issueFingerprint.scope;
  return leftScope.fromChapter <= rightScope.toChapter
    && rightScope.fromChapter <= leftScope.toChapter;
}

function sameStringArray(
  left: ReadonlyArray<string> | undefined,
  right: ReadonlyArray<string> | undefined,
): boolean {
  const leftValues = left ?? [];
  const rightValues = right ?? [];
  return leftValues.length === rightValues.length
    && leftValues.every((value, index) => rightValues[index] === value);
}

function continuityFailureClass(e: unknown): ContinuityAuditFailureClass {
  if (e instanceof ContinuityAuditError) return e.failureClass;
  if (e instanceof PipelineAbortError || isAbortError(e)) return "aborted";
  return "provider_failure";
}

const CONTINUITY_INTERVAL_SUGGESTION_PASS_THRESHOLD = 3;

function curatorIssueKey(reviewId: string, issueId: string): string {
  return `${reviewId}\u0000${issueId}`;
}

function errorMessage(e: unknown): string | undefined {
  if (typeof e !== "object" || e === null) return undefined;
  const message = (e as { message?: unknown }).message;
  return typeof message === "string" && message.length > 0 ? message : undefined;
}

/**
 * Best-effort extraction of `mode` from a ReviserInput payload. The
 * pipeline doesn't depend on the ReviserAgent module, so it can't import
 * the type — and the agent layer is the one that owns input validation
 * anyway. We only need a string discriminant here, used by Pipeline.revise
 * to decide whether to enforce the pre-audit guard.
 */
function extractMode(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const m = (input as { mode?: unknown }).mode;
  return typeof m === "string" ? m : undefined;
}

function withTasteSpec(input: unknown, tasteSpec: string): Record<string, unknown> {
  const base = isRecord(input) ? input : { rawInput: input };
  return {
    ...base,
    tasteSpec,
  };
}

type ClassifiedAuditIssue = AuditIssue & { repairLevel: RepairLevel };

interface ReviseRepairPlanEntry {
  readonly issueId: string;
  readonly repairLevel: RepairLevel;
}

interface EnrichedAuditDrivenReviseInput extends Record<string, unknown> {
  readonly auditReport: AuditReport;
  readonly selectedIssues: readonly ClassifiedAuditIssue[];
  readonly revisionConstraints: readonly ClassifiedAuditIssue[];
  readonly repairLevels: Readonly<Record<string, RepairLevel>>;
  readonly repairPlan: readonly ReviseRepairPlanEntry[];
  readonly verificationLevel: VerificationLevel;
}

function enrichAuditDrivenReviseInput(
  input: unknown,
  auditReport: AuditReport,
  mode: string | undefined,
): EnrichedAuditDrivenReviseInput {
  const base = isRecord(input) ? input : { rawInput: input };
  const selectedFromInput =
    auditIssuesFromUnknown(base.selectedIssues)
    ?? auditIssuesFromUnknown(base.issues);
  const selectedIssues = (
    selectedFromInput ?? defaultIssueSelection(auditReport.issues)
  ).map((issue): ClassifiedAuditIssue => ({
    ...issue,
    repairLevel: classifyRepairLevel(issue),
  }));
  const repairPlan = selectedIssues.map(
    (issue): ReviseRepairPlanEntry => ({
      issueId: issue.id,
      repairLevel: issue.repairLevel,
    }),
  );
  const repairLevels = Object.fromEntries(
    repairPlan.map((entry) => [entry.issueId, entry.repairLevel]),
  ) as Record<string, RepairLevel>;
  const verificationLevel = determineVerificationLevel({
    selectedIssues,
    hasBroaderRewrite: base.hasBroaderRewrite === true || isBroaderRewriteMode(mode),
    hasRepeatedVerifyFailure: base.hasRepeatedVerifyFailure === true,
    largeDiffThreshold: base.largeDiffThreshold === true,
    largeDeletionAcknowledged: base.largeDeletionAcknowledged === true,
  });

  return {
    ...base,
    auditReport,
    issues: selectedIssues,
    selectedIssues,
    revisionConstraints: selectedIssues,
    repairLevels,
    repairPlan,
    verificationLevel,
  };
}

function auditIssuesFromUnknown(value: unknown): AuditIssue[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every(isAuditIssueLike)) return undefined;
  return value;
}

function isAuditIssueLike(value: unknown): value is AuditIssue {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string"
    && isAuditSeverity(value.severity)
    && typeof value.dimension === "string"
    && typeof value.description === "string"
  );
}

function isAuditSeverity(value: unknown): value is AuditIssue["severity"] {
  return value === "block" || value === "warn" || value === "info";
}

function isBroaderRewriteMode(mode: string | undefined): boolean {
  return mode === "rewrite" || mode === "rework";
}

const DRAFT_TOOL_NAMES = ["replace_range", "insert", "delete", "finish_revision"] as const;

function isDraftToolName(value: string): value is (typeof DRAFT_TOOL_NAMES)[number] {
  return (DRAFT_TOOL_NAMES as readonly string[]).includes(value);
}

/** Edit-op events carry short previews; full text lives in DraftStore refs. */
function truncateSnippet(text: string, maxChars = 160): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`;
}

/**
 * Subproject E helper — serialize an arbitrary planner memo payload for
 * the archive's yamlPatch slot. Falls back to String(value) if the memo
 * contains circular references, so the archive write never blocks the
 * reject path on serialization.
 */
function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    // allow-silent-fallback: serialization fallback for the archive's
    // yamlPatch slot. JSON.stringify only throws on circular references
    // or BigInt; emitting an event here would be overkill since the
    // archive write itself surfaces the memo via String() unambiguously.
    return String(value);
  }
}

/**
 * Subproject G-3 helper: pull the leading `maxChars` characters of a
 * chapter text, skipping leading whitespace and obvious title lines so
 * the anchor is actually prose. If the text is shorter than maxChars,
 * return the trimmed whole. Returns "" for empty/whitespace input.
 */
function extractAnchorExcerpt(text: string, maxChars: number): string {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return trimmed.slice(0, Math.max(0, maxChars));
}

function freezePhase1GuardrailSnapshot(
  snapshot: Phase1GuardrailSnapshot,
): Phase1GuardrailSnapshot {
  return deepFreezePhase1(Phase1GuardrailSnapshotSchema.parse(snapshot));
}

function deepFreezePhase1<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) {
      deepFreezePhase1(Reflect.get(value, key));
    }
    Object.freeze(value);
  }
  return value;
}

function phase1RunId(
  activeRunId: string | null,
  input: unknown,
  bookId: string,
  chapter: number,
  cycle: number,
): string {
  const inputRunId = extractComposerRunId(input).trim();
  return activeRunId?.trim() || inputRunId || `pipeline:${bookId}:${chapter}:${cycle}`;
}

function readPhase1RequiredContext(output: unknown): Phase1RequiredContext | undefined {
  if (!isRecord(output) || !isRecord(output["phase1RequiredContext"])) return undefined;
  const candidate = output["phase1RequiredContext"] as unknown as Phase1RequiredContext;
  return verifyPhase1RequiredContext(candidate).ok ? candidate : undefined;
}

function readEmergencyContextReceipt(output: unknown): EmergencyContextReceipt | undefined {
  if (!isRecord(output)) return undefined;
  const parsed = EmergencyContextReceiptSchema.safeParse(output["emergencyContextReceipt"]);
  return parsed.success ? parsed.data : undefined;
}

function phase1BlockerFromError(error: unknown): {
  readonly blocker: NonNullable<Phase1GuardrailSnapshot["blocker"]>;
  readonly resolvedRefIds: string[];
  readonly requiredRefSetHash: Sha256;
} | undefined {
  if (!isRecord(error)) return undefined;
  const code = error["code"];
  if (
    code !== "UNRESOLVED_REF"
    && code !== "UNSUPPORTED_PROJECTION"
    && code !== "EMERGENCY_SCOPE_BLOCKED"
    && code !== "EMERGENCY_CORE_OVER_BUDGET"
  ) return undefined;
  const reason = typeof error["reason"] === "string" && error["reason"].trim().length > 0
    ? error["reason"].trim()
    : code;
  const rawIds = Array.isArray(error["resolvedRefIds"])
    ? error["resolvedRefIds"].filter((value): value is string => typeof value === "string")
    : [];
  const resolvedRefIds = [...new Set(rawIds.map((id) => id.trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
  const parsedHash = Sha256Schema.safeParse(error["requiredRefSetHash"]);
  const requiredRefSetHash = parsedHash.success
    ? parsedHash.data
    : phase1RequiredRefSetHash([]);
  const requiredTokens = error["requiredTokens"];
  return {
    blocker: {
      code,
      reason,
      ...(typeof error["refId"] === "string" && error["refId"].trim().length > 0
        ? { refId: error["refId"].trim() }
        : {}),
      ...(typeof requiredTokens === "number" && Number.isInteger(requiredTokens) && requiredTokens >= 0
        ? { actualCount: requiredTokens }
        : {}),
    },
    resolvedRefIds,
    requiredRefSetHash,
  };
}

function isEmergencyReceiptMismatch(error: unknown): error is { readonly reason: string } {
  return isRecord(error)
    && error["code"] === "EMERGENCY_RECEIPT_MISMATCH"
    && typeof error["reason"] === "string"
    && error["reason"].trim().length > 0;
}

function extractComposerRunId(input: unknown): string {
  if (!isRecord(input)) return "";
  const runId = input["runId"];
  return typeof runId === "string" ? runId : "";
}

function buildComposerSources(output: unknown): ComposerSource[] {
  const sources: ComposerSource[] = [];
  const seen = new Set<string>();
  const add = (
    kind: SourceKind,
    label: string,
    rich: Partial<Pick<ComposerSource, "reason" | "excerpt" | "layer">> = {},
  ): void => {
    const trimmed = label.trim();
    if (trimmed.length === 0) return;
    const key = `${kind}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    sources.push({ kind, label: trimmed, ...rich });
  };

  if (!isRecord(output)) return sources;
  const contextPackage = output["contextPackage"];
  if (isRecord(contextPackage)) {
    for (const summary of recordsFrom(contextPackage["recentSummaries"])) {
      const chapter = numberFrom(summary["chapter"]);
      if (chapter === undefined) continue;
      const title = stringFrom(summary["title"]);
      add(
        "chapter",
        title === undefined || title.trim().length === 0
          ? `第 ${chapter} 章`
          : `第 ${chapter} 章 · ${title}`,
      );
    }

    for (const hook of recordsFrom(contextPackage["relevantHooks"])) {
      const id = stringFrom(hook["id"]);
      const description = stringFrom(hook["description"]);
      if (id !== undefined && description !== undefined) {
        add("note", `伏笔 ${id} · ${description}`);
      } else if (id !== undefined) {
        add("note", `伏笔 ${id}`);
      } else if (description !== undefined) {
        add("note", description);
      }
    }

    for (const character of recordsFrom(contextPackage["relevantCharacters"])) {
      const name = stringFrom(character["name"]);
      if (name !== undefined) add("note", `角色 · ${name}`);
    }

    for (const role of recordsFrom(contextPackage["relevantRoles"])) {
      const name = stringFrom(role["name"]);
      if (name !== undefined) add("note", `角色设定 · ${name}`);
    }
  }

  const writerCodexContext = output["writerCodexContext"];
  if (isRecord(writerCodexContext)) {
    for (const character of recordsFrom(writerCodexContext["selectedCharacters"])) {
      const name = stringFrom(character["name"]);
      if (name !== undefined) add("note", `Codex 角色 · ${name}`);
    }
    for (const cheat of recordsFrom(writerCodexContext["cheats"])) {
      const name = stringFrom(cheat["name"]);
      if (name !== undefined) add("note", `Codex 金手指 · ${name}`);
    }
    for (const glossary of recordsFrom(writerCodexContext["glossary"])) {
      const name = stringFrom(glossary["name"]);
      if (name !== undefined) add("note", `Codex 术语 · ${name}`);
    }
  }

  const ruleStack = output["ruleStack"];
  if (isRecord(ruleStack) && recordsOrValues(ruleStack["styleSpec"]).length > 0) {
    add("style", "风格基线");
  }

  for (const anchor of recordsFrom(output["styleAnchors"])) {
    const chapter = numberFrom(anchor["chapter"]);
    add(
      "style",
      chapter === undefined ? "风格锚点" : `风格锚点 · 第 ${chapter} 章`,
    );
  }

  const compiled = output["compiled"];
  if (isRecord(compiled)) {
    const KIND: Record<string, SourceKind> = { summary: "chapter", style: "style", fact: "note", hook: "note", character: "note", bible: "note" };
    for (const key of ["longTerm", "recent", "query"] as const) {
      for (const it of recordsFrom(compiled[key])) {
        const excerpt = stringFrom(it["excerpt"]);
        const reason = stringFrom(it["reason"]);
        const layer = stringFrom(it["layer"]);
        const sourceKind = stringFrom(it["sourceKind"]) ?? "fact";
        const label = stringFrom(it["sourceId"]) ?? excerpt ?? "";
        if (!label) continue;
        add(KIND[sourceKind] ?? "note", label, {
          ...(reason ? { reason } : {}),
          ...(excerpt ? { excerpt } : {}),
          ...(layer ? { layer: layer as "long_term" | "recent" | "query" } : {}),
        });
      }
    }
  }

  return sources;
}

export { buildComposerSources as buildComposerSourcesForTest };

/** Ship4 B3: extraction-chain cache key — sha256 over the draft text AND the
 *  serialized truth state, NUL-separated. Truth has no monotonic version
 *  counter, so the serialized state is the state identity: any applied
 *  proposal / rewind / restore changes the JSON and misses the cache. */
export function extractionCacheKey(chapterText: string, state: unknown): string {
  return createHash("sha256")
    .update(chapterText)
    .update("\0")
    .update(JSON.stringify(state) ?? "")
    .digest("hex");
}

function readWriterTargetWords(input: unknown): number | undefined {
  if (typeof input !== "object" || input === null || !("targetWords" in input)) {
    return undefined;
  }
  const targetWords = (input as { readonly targetWords: unknown }).targetWords;
  if (!Number.isInteger(targetWords) || (targetWords as number) <= 0) {
    throw new Error("Pipeline.write: Writer targetWords must be a positive integer");
  }
  return targetWords as number;
}

function sameLengthContract(left: LengthContract, right: LengthContract): boolean {
  return left.target === right.target
    && left.minAcceptable === right.minAcceptable
    && left.metric === right.metric
    && left.includePunctuation === right.includePunctuation
    && left.countingPolicyVersion === right.countingPolicyVersion;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordsFrom(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function recordsOrValues(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringFrom(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberFrom(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function emptyState(): RuntimeState {
  return {
    worldClock: { currentChapter: 0 },
    bookBible: {
      storyFrame: "",
      volumeMap: "",
      roles: "",
      bookRules: "",
      rawPendingHooks: "",
    },
    characters: [],
    hooks: [],
    summaries: [],
    particleLedger: {},
    subplotBoard: {},
    emotionalArcs: {},
    provenance: {},
    temporalFacts: [],
    factUsageStats: {},
    decisions: [],
    tasteRules: [],
    secrets: [],
    stagedOutlines: [],
    continuityAuditReviews: [],
    continuityAuditCache: [],
    predicateKeywordProposals: [],
    // lastValidContinuityAuditChapter intentionally omitted (optional/undefined).
    consecutiveContinuityPasses: 0,
    continuityIntervalSuggestions: [],
    forceContinuityAuditNextChapter: false,
    cpfSuppressionMasks: [],
    ruleWritebackPatches: [],
    cheatProgress: [],
  };
}
export interface PipelineChapterSpecRuntimePinRequestV0 {
  readonly bookId: string;
  readonly chapterNumber: number;
}

export interface PipelineChapterSpecRuntimeIssuanceRequestV0
extends PipelineChapterSpecRuntimePinRequestV0 {
  readonly chapterId: string;
  readonly planningCatalogSnapshotId: string;
  readonly candidateHash: Sha256;
  readonly expectedHeadRevision: RevisionRef | null;
}

export interface PipelineChapterSpecRuntimePreparedIssuanceV0 {
  readonly commitToken: string;
  readonly runtimeArtifactId: string;
  readonly runtimeStampedAt: string;
  readonly authority: string;
  readonly revision: string;
}

export interface PipelineChapterSpecRuntimeCommitRequestV0 {
  readonly commitToken: string;
  readonly expectedHeadRevision: RevisionRef | null;
  readonly committedRevision: RevisionRef;
}

export interface PipelineChapterSpecRuntimeAcceptedCommitRequestV0 extends PipelineChapterSpecRuntimeCommitRequestV0 {
  readonly authorityRecord: PipelineAcceptedChapterSpecAuthorityRecordV0;
}

export interface PipelineAcceptedChapterSpecAuthorityRecordV0 {
  readonly operationKey: Sha256;
  readonly candidateHash: Sha256;
  readonly memoUtf8Hash: Sha256;
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly planningCatalog: PlanningCatalogSnapshotV0;
}

/** Trusted host-owned sources; no per-plan authority root is accepted. */
export interface PipelineChapterSpecRuntimeDependenciesV0 {
  readonly detectorId: string;
  readonly detectorVersion: string;
  readonly normalizationPolicyVersion: typeof PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0;
  readonly pinPlanningCatalog: (
    request: PipelineChapterSpecRuntimePinRequestV0,
  ) => PlanningCatalogSnapshotV0;
  readonly pinPlanningInputSnapshot: (
    request: PipelineChapterSpecRuntimePinRequestV0,
  ) => RevisionRef;
  readonly pinValidationSupportRegistry: (
    request: PipelineChapterSpecRuntimePinRequestV0,
  ) => ValidationSupportRegistryEnvelopeV0;
  readonly detectUnboundMentions: (input: {
    readonly candidate: ChapterSpecCandidateV0;
    readonly plannerMemoArtifact: PlannerMemoArtifactV0;
    readonly planningCatalog: PlanningCatalogSnapshotV0;
  }) => readonly UnboundMentionV0[];
  readonly prepareRevision: (
    request: PipelineChapterSpecRuntimeIssuanceRequestV0,
  ) => PipelineChapterSpecRuntimePreparedIssuanceV0;
  readonly commitRevision: (
    request: PipelineChapterSpecRuntimeCommitRequestV0,
  ) => void;
  readonly loadAcceptedAuthorityRecords?: () => readonly PipelineAcceptedChapterSpecAuthorityRecordV0[];
  readonly commitAcceptedAuthorityRecord?: (record: PipelineAcceptedChapterSpecAuthorityRecordV0) => void;
  /** Production atomic authority publication: durable record, then cross-process head CAS. */
  readonly commitAcceptedRevision?: (request: PipelineChapterSpecRuntimeAcceptedCommitRequestV0) => void;
  /** Production root consumed only by the private Pipeline ChapterSpec owner. */
  readonly persistenceRoot?: string;
  readonly prepareAcceptedRevisionCommit?: (
    request: PipelineChapterSpecRuntimeAcceptedCommitRequestV0,
  ) => ChapterSpecHeadRecordV0;
  readonly completeAcceptedRevisionCommit?: (
    request: PipelineChapterSpecRuntimeAcceptedCommitRequestV0,
  ) => void;
}

export interface PipelineChapterSpecCanaryPreflightV0 {
  readonly pinPlanningCatalog: (
    request: PipelineChapterSpecRuntimePinRequestV0,
  ) => PlanningCatalogSnapshotV0;
  readonly pinValidationSupportRegistry: (
    request: PipelineChapterSpecRuntimePinRequestV0,
  ) => ValidationSupportRegistryEnvelopeV0;
}

interface PipelineChapterSpecRuntimeOwnerV0 {
  preparePlannerAttempt(input: {
    readonly chapterNumber: number;
  }): PipelineChapterSpecRuntimeAttemptV0;
  assertAcceptedArtifact(artifactId: string): void;
  loadAcceptedArtifact(artifactId: string): PipelineAcceptedChapterSpecV0;
  acceptedReceiptForChapter(chapterNumber: number): PipelineChapterSpecReceiptV0 | undefined;
}

interface PipelineChapterSpecRuntimeAttemptV0 {
  readonly planningCatalogSnapshotId: string;
  readonly planningCatalogView: PlanningCatalogSnapshotV0;
  acceptPlannerOutput(input: {
    readonly candidate: unknown;
    readonly plannerMemoArtifact: unknown;
  }): { readonly status: "APPLIED" | "IDEMPOTENT"; readonly artifact: ChapterSpecArtifactV2 };
}

export interface PipelineChapterSpecReceiptV0 {
  readonly status: "APPLIED" | "IDEMPOTENT";
  readonly artifactId: string;
  readonly revision: RevisionRef;
}

const pipelineChapterSpecBrand = Symbol("PipelineChapterSpecRuntimeArtifactV0");
type PipelineOwnedChapterSpecArtifactV0 = {
  readonly operationKey: Sha256;
  readonly candidateHash: Sha256;
  readonly memoUtf8Hash: Sha256;
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
  readonly planningCatalog: PlanningCatalogSnapshotV0;
  readonly [pipelineChapterSpecBrand]: true;
};

function pipelineChapterSpecFail(code: WriterContextErrorCode, message: string): never {
  throw new ChapterSpecV0Error(code, message);
}

function pipelineChapterSpecIsPlain(input: unknown): boolean {
  type Frame = { readonly value: unknown; readonly exit: boolean };
  const stack: Frame[] = [{ value: input, exit: false }];
  const active = new Set<object>();
  let nodes = 0;
  try {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.exit) {
        active.delete(frame.value as object);
        continue;
      }
      nodes += 1;
      if (nodes > 50_000) return false;
      const value = frame.value;
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
      ) continue;
      if (typeof value !== "object" || active.has(value)) return false;
      active.add(value);
      stack.push({ value, exit: true });
      const prototype = Object.getPrototypeOf(value);
      if (Array.isArray(value)) {
        if (prototype !== Array.prototype || value.length > 10_000) return false;
      } else if (prototype !== Object.prototype && prototype !== null) {
        return false;
      }
      const keys = Reflect.ownKeys(value);
      if (keys.length > 10_001) return false;
      for (const key of keys) {
        if (typeof key !== "string" || (Array.isArray(value) && key === "length")) continue;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
          return false;
        }
        stack.push({ value: descriptor.value, exit: false });
      }
    }
    return true;
  } catch {
    return false;
  }
}

function pipelineChapterSpecCanonical(input: unknown, label: string): string {
  if (!pipelineChapterSpecIsPlain(input)) {
    return pipelineChapterSpecFail(
      "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} must be bounded, acyclic plain JSON data without accessors`,
    );
  }
  try {
    return canonicalJsonStringify(input as JsonValue);
  } catch {
    return pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", `${label} is not canonical JSON`);
  }
}

function pipelineChapterSpecParse<T>(
  input: unknown,
  schema: { safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error?: { issues?: readonly unknown[] } } },
  label: string,
): T {
  const canonical = pipelineChapterSpecCanonical(input, label);
  const parsed = schema.safeParse(JSON.parse(canonical) as unknown);
  if (!parsed.success) {
    const contractCode = parsed.error?.issues
      ?.map((issue) => {
        if (issue === null || typeof issue !== "object" || !("params" in issue)) return undefined;
        const params = issue.params;
        return params !== null && typeof params === "object" && "contractCode" in params
          ? params.contractCode
          : undefined;
      })
      .find((code): code is WriterContextErrorCode =>
        code === "AMBIGUOUS_FACT" || code === "CONTEXT_WORK_LIMIT");
    return pipelineChapterSpecFail(
      contractCode ?? "INCOMPLETE_CONTEXT_CONTRACT",
      `${label} violates its strict schema`,
    );
  }
  if (pipelineChapterSpecCanonical(parsed.data, `parsed ${label}`) !== canonical) {
    return pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", `${label} must not require repair`);
  }
  return parsed.data;
}

function pipelineChapterSpecCloneFrozen<T>(input: T, label: string): T {
  const clone = JSON.parse(pipelineChapterSpecCanonical(input, label)) as T;
  const stack: object[] = clone !== null && typeof clone === "object" ? [clone] : [];
  while (stack.length > 0) {
    const value = stack.pop()!;
    for (const child of Object.values(value)) {
      if (child !== null && typeof child === "object" && !Object.isFrozen(child)) stack.push(child);
    }
    Object.freeze(value);
  }
  return clone;
}

function pipelineChapterSpecHash(input: unknown): Sha256 {
  return sha256CanonicalJson(
    JSON.parse(pipelineChapterSpecCanonical(input, "ChapterSpec hash input")) as JsonValue,
  );
}

function pipelineChapterSpecSame(left: unknown, right: unknown): boolean {
  return pipelineChapterSpecCanonical(left, "left ChapterSpec identity") ===
    pipelineChapterSpecCanonical(right, "right ChapterSpec identity");
}

function pipelineChapterSpecUnique(
  values: readonly string[],
  code: WriterContextErrorCode,
  label: string,
): void {
  if (new Set(values).size !== values.length) pipelineChapterSpecFail(code, `${label} must be unique`);
}

function validatePipelineChapterSpecCandidate(
  candidate: ChapterSpecCandidateV0,
  catalog: PlanningCatalogSnapshotV0,
  registry: ValidationSupportRegistryEnvelopeV0,
): void {
  verifyChapterSpecCandidateSemanticsV0({
    candidate,
    planningCatalog: catalog,
    validationSupportRegistry: registry,
  });
}

function preparePipelineChapterSpecPlannerInvocation(
  owner: PipelineChapterSpecRuntimeOwnerV0 | undefined,
  enrichedInput: unknown,
  currentChapter: number,
): { readonly plannerInput: unknown; readonly chapterSpecAttempt: PipelineChapterSpecRuntimeAttemptV0 | undefined } {
  const requestedChapter = typeof enrichedInput === "object" && enrichedInput !== null
    ? (enrichedInput as { readonly chapterNumber?: unknown }).chapterNumber
    : undefined;
  const chapterNumber = typeof requestedChapter === "number" && Number.isInteger(requestedChapter) && requestedChapter > 0
    ? requestedChapter
    : currentChapter;
  const chapterSpecAttempt = owner?.preparePlannerAttempt({ chapterNumber });
  if (chapterSpecAttempt === undefined || typeof enrichedInput !== "object" || enrichedInput === null || Array.isArray(enrichedInput)) {
    return { plannerInput: enrichedInput, chapterSpecAttempt };
  }
  const existingConstraints = typeof (enrichedInput as { readonly codexConstraints?: unknown }).codexConstraints === "string"
    ? (enrichedInput as { readonly codexConstraints: string }).codexConstraints.trim()
    : "";
  const catalogView = {
    planningCatalogSnapshotId: chapterSpecAttempt.planningCatalogSnapshotId,
    normalizationPolicyVersion: chapterSpecAttempt.planningCatalogView.normalizationPolicyVersion,
    entities: chapterSpecAttempt.planningCatalogView.entities,
    openingContractIds: chapterSpecAttempt.planningCatalogView.openingContracts.map((item) => item.openingContractId),
  };
  const catalogInstruction = [
    "## Runtime-pinned ChapterSpec planning catalog",
    "Echo planningCatalogSnapshotId exactly in CHAPTER_SPEC_CANDIDATE_V0; do not invent or rewrite it.",
    JSON.stringify(catalogView),
  ].join("\n");
  return {
    chapterSpecAttempt,
    plannerInput: {
      ...(enrichedInput as Record<string, unknown>),
      planningCatalogSnapshotId: chapterSpecAttempt.planningCatalogSnapshotId,
      planningCatalogView: pipelineChapterSpecCloneFrozen(catalogView, "Planner planning catalog view"),
      codexConstraints: existingConstraints.length === 0
        ? catalogInstruction
        : `${existingConstraints}\n\n${catalogInstruction}`,
    },
  };
}

function createPipelineChapterSpecRuntimeOwner(
  bookId: string,
  dependencies: PipelineChapterSpecRuntimeDependenciesV0,
): PipelineChapterSpecRuntimeOwnerV0 {
  const persistence = dependencies.persistenceRoot === undefined
    ? undefined
    : createPipelineOwnedChapterSpecPersistenceV0(dependencies.persistenceRoot);
  const records = new Map<string, PipelineOwnedChapterSpecArtifactV0>();
  const operationKeys = new Map<string, PipelineOwnedChapterSpecArtifactV0>();
  const persistedRecords = persistence === undefined
    ? dependencies.loadAcceptedAuthorityRecords?.() ?? []
    : persistence.listHeads(bookId).map((head) => {
      const result = persistence.readAcceptedAuthority(head.operationKey) as { state?: unknown; value?: unknown };
      if (result.state !== "PRESENT") pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "accepted ChapterSpec head record is missing");
      return result.value as PipelineAcceptedChapterSpecAuthorityRecordV0;
    });
  for (const raw of persistedRecords) {
    const artifact = pipelineChapterSpecParse(raw.artifact, ChapterSpecArtifactV2Schema, "persisted ChapterSpec artifact");
    const report = pipelineChapterSpecParse(raw.unboundMentionReport, UnboundMentionReportV0Schema, "persisted unbound mention report");
    const registry = pipelineChapterSpecParse(raw.validationSupportRegistry, ValidationSupportRegistryEnvelopeV0Schema, "persisted validation registry");
    const catalog = pipelineChapterSpecParse(raw.planningCatalog, PlanningCatalogSnapshotV0Schema, "persisted planning catalog");
    const artifactBase = {
      artifactId: artifact.artifactId,
      spec: artifact.spec,
      planningInputSnapshot: artifact.planningInputSnapshot,
      runtimeStampedAt: artifact.runtimeStampedAt,
    };
    const { resultHash: _persistedReportHash, ...reportPayload } = report;
    const expectedOperationKey = pipelineChapterSpecHash({
      candidateHash: raw.candidateHash,
      memoUtf8Hash: raw.memoUtf8Hash,
      catalogRevision: catalog.revision,
      planningInputSnapshot: artifact.planningInputSnapshot,
      registryHash: registry.registryHash,
      reportHash: report.resultHash,
    });
    if (
      artifact.revision.contentHash !== pipelineChapterSpecHash(artifactBase)
      || report.resultHash !== pipelineChapterSpecHash(reportPayload)
      || report.candidateHash !== raw.candidateHash
      || report.memoUtf8Hash !== raw.memoUtf8Hash
      || artifact.spec.planningCatalogSnapshotId !== catalog.planningCatalogSnapshotId
      || raw.operationKey !== expectedOperationKey
      || operationKeys.has(raw.operationKey)
    ) {
      pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Persisted accepted ChapterSpec authority is inconsistent");
    }
    const owned = Object.freeze({
      operationKey: raw.operationKey,
      candidateHash: raw.candidateHash,
      memoUtf8Hash: raw.memoUtf8Hash,
      artifact: pipelineChapterSpecCloneFrozen(artifact, "persisted accepted artifact"),
      unboundMentionReport: pipelineChapterSpecCloneFrozen(report, "persisted unbound report"),
      validationSupportRegistry: pipelineChapterSpecCloneFrozen(registry, "persisted support registry"),
      planningCatalog: pipelineChapterSpecCloneFrozen(catalog, "persisted planning catalog"),
      [pipelineChapterSpecBrand]: true as const,
    });
    const retained = records.get(artifact.spec.chapterId);
    if (retained !== undefined) {
      if (
        retained.artifact.artifactId !== artifact.artifactId
        || retained.artifact.revision.authority !== artifact.revision.authority
        || retained.artifact.revision.revision === artifact.revision.revision
      ) {
        pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Persisted ChapterSpec revision chain is inconsistent");
      }
      const retainedRevision = /^r(\d+)$/.exec(retained.artifact.revision.revision);
      const candidateRevision = /^r(\d+)$/.exec(artifact.revision.revision);
      if (retainedRevision === null || candidateRevision === null) {
        pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Persisted ChapterSpec revision is not orderable");
      }
      if (Number(candidateRevision[1]) > Number(retainedRevision[1])) {
        records.set(artifact.spec.chapterId, owned);
      }
    } else {
      records.set(artifact.spec.chapterId, owned);
    }
    operationKeys.set(raw.operationKey, owned);
  }
  return Object.freeze({
    acceptedReceiptForChapter(chapterNumber: number): PipelineChapterSpecReceiptV0 | undefined {
      const accepted = [...records.values()].find((record) => record.artifact.spec.chapterNumber === chapterNumber);
      return accepted === undefined ? undefined : pipelineChapterSpecCloneFrozen({
        status: "IDEMPOTENT" as const,
        artifactId: accepted.artifact.artifactId,
        revision: accepted.artifact.revision,
      }, "recovered accepted ChapterSpec receipt");
    },
    loadAcceptedArtifact(artifactId: string): PipelineAcceptedChapterSpecV0 {
      const accepted = [...records.values()].find((record) => record.artifact.artifactId === artifactId);
      if (accepted === undefined || accepted[pipelineChapterSpecBrand] !== true) {
        return pipelineChapterSpecFail("UNRESOLVED_REF", "Formal Writer materialization requires a runtime-owned accepted ChapterSpec");
      }
      return pipelineChapterSpecCloneFrozen({
        artifact: accepted.artifact,
        unboundMentionReport: accepted.unboundMentionReport,
        validationSupportRegistry: accepted.validationSupportRegistry,
        planningCatalog: accepted.planningCatalog,
      }, "accepted ChapterSpec materialization authority");
    },
    assertAcceptedArtifact(artifactId: string): void {
      this.loadAcceptedArtifact(artifactId);
    },
    preparePlannerAttempt(input: { readonly chapterNumber: number }) {
      if (!Number.isInteger(input.chapterNumber) || input.chapterNumber <= 0) {
        pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "ChapterSpec planning requires a positive chapter number");
      }
      const pinRequest = Object.freeze({ bookId, chapterNumber: input.chapterNumber });
      const catalog = pipelineChapterSpecCloneFrozen(
        pipelineChapterSpecParse(
          dependencies.pinPlanningCatalog(pinRequest),
          PlanningCatalogSnapshotV0Schema,
          "runtime planning catalog",
        ),
        "pinned runtime planning catalog",
      );
      const planningInputSnapshot = pipelineChapterSpecCloneFrozen(
        pipelineChapterSpecParse(
          dependencies.pinPlanningInputSnapshot(pinRequest),
          RevisionRefSchema,
          "runtime planning input snapshot",
        ),
        "pinned runtime planning input snapshot",
      );
      if (
        dependencies.normalizationPolicyVersion !== PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0
        || catalog.normalizationPolicyVersion !== dependencies.normalizationPolicyVersion
      ) {
        pipelineChapterSpecFail("STALE_CONTEXT", "Planning catalog normalization policy drifted");
      }
      const registry = pipelineChapterSpecCloneFrozen(
        pipelineChapterSpecParse(
          dependencies.pinValidationSupportRegistry(pinRequest),
          ValidationSupportRegistryEnvelopeV0Schema,
          "runtime validation support registry",
        ),
        "pinned runtime validation support registry",
      );
      if (registry.registryHash !== pipelineChapterSpecHash(registry.payload)) {
        pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Validation support registry hash drifted");
      }

      const attempt: PipelineChapterSpecRuntimeAttemptV0 = {
        planningCatalogSnapshotId: catalog.planningCatalogSnapshotId,
        planningCatalogView: pipelineChapterSpecCloneFrozen(catalog, "Planner attempt catalog view"),
        acceptPlannerOutput(attemptInput: { readonly candidate: unknown; readonly plannerMemoArtifact: unknown }) {
          if (pipelineChapterSpecIsPlain(attemptInput.candidate)) {
            const rawBeats = (attemptInput.candidate as { readonly beats?: unknown }).beats;
            if (Array.isArray(rawBeats)) {
              for (const rawBeat of rawBeats) {
                const edgeIds = (rawBeat as {
                  readonly dependency?: { readonly codexUseIds?: unknown };
                }).dependency?.codexUseIds;
                if (Array.isArray(edgeIds) && new Set(edgeIds).size !== edgeIds.length) {
                  pipelineChapterSpecFail("CONTRACT_EDGE_MISMATCH", "Beat Codex edges must be unique");
                }
              }
            }
          }
          const candidate = pipelineChapterSpecParse(attemptInput.candidate, ChapterSpecCandidateV0Schema, "Planner ChapterSpec candidate");
          const memo = pipelineChapterSpecParse(attemptInput.plannerMemoArtifact, PlannerMemoArtifactV0Schema, "Planner memo artifact");
          const candidateHash = pipelineChapterSpecHash(candidate);
          if (
            memo.candidateHash !== candidateHash ||
            memo.chapterNumber !== candidate.chapterNumber ||
            candidate.chapterNumber !== input.chapterNumber ||
            memo.memoUtf8Hash !== sha256Utf8(memo.memoText) ||
            memo.memoByteLength !== new TextEncoder().encode(memo.memoText).byteLength
          ) {
            pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Planner memo/candidate pins drifted");
          }
          validatePipelineChapterSpecCandidate(candidate, catalog, registry);
          const detectorCandidate = pipelineChapterSpecCloneFrozen(candidate, "detector ChapterSpec candidate");
          const detectorMemo = pipelineChapterSpecCloneFrozen(memo, "detector Planner memo artifact");
          const detectorCatalog = pipelineChapterSpecCloneFrozen(catalog, "detector planning catalog");
          const mentionsRaw = dependencies.detectUnboundMentions({
            candidate: detectorCandidate,
            plannerMemoArtifact: detectorMemo,
            planningCatalog: detectorCatalog,
          });
          if (
            pipelineChapterSpecHash(detectorCandidate) !== candidateHash
            || pipelineChapterSpecHash(detectorMemo) !== pipelineChapterSpecHash(memo)
            || pipelineChapterSpecHash(detectorCatalog) !== pipelineChapterSpecHash(catalog)
          ) {
            pipelineChapterSpecFail("CONTEXT_HASH_MISMATCH", "Runtime detector mutated a pinned input");
          }
          const mentions = pipelineChapterSpecParse(mentionsRaw, { safeParse(value: unknown) {
            if (!Array.isArray(value) || value.length > 10_000) return { success: false as const };
            const parsed: UnboundMentionV0[] = [];
            for (const item of value) {
              const result = UnboundMentionV0Schema.safeParse(item);
              if (!result.success) return { success: false as const };
              parsed.push(result.data);
            }
            return { success: true as const, data: parsed };
          } }, "runtime unbound mention detector output");
          pipelineChapterSpecUnique(mentions.map((item) => item.mentionId), "INCOMPLETE_CONTEXT_CONTRACT", "unbound mention IDs");
          if (mentions.length > 0) pipelineChapterSpecFail("UNBOUND_CODEX_MENTION", "Runtime detector found unbound Codex mentions");
          const reportPayload = {
            candidateHash,
            memoUtf8Hash: memo.memoUtf8Hash,
            memoByteLength: memo.memoByteLength,
            planningCatalogSnapshotId: catalog.planningCatalogSnapshotId,
            planningCatalogRevision: catalog.revision,
            detectorId: dependencies.detectorId,
            detectorVersion: dependencies.detectorVersion,
            normalizationPolicyVersion: dependencies.normalizationPolicyVersion,
            mentions,
          };
          const report = pipelineChapterSpecParse(
            { ...reportPayload, resultHash: pipelineChapterSpecHash(reportPayload) },
            UnboundMentionReportV0Schema,
            "runtime unbound mention report",
          );
          const operationKey = pipelineChapterSpecHash({ candidateHash, memoUtf8Hash: memo.memoUtf8Hash, catalogRevision: catalog.revision, planningInputSnapshot, registryHash: registry.registryHash, reportHash: report.resultHash });
          const accepted = operationKeys.get(operationKey);
          if (accepted !== undefined) {
            if (accepted[pipelineChapterSpecBrand] !== true) {
              pipelineChapterSpecFail("STALE_CONTEXT", "Runtime ChapterSpec idempotency record is missing");
            }
            return Object.freeze({ status: "IDEMPOTENT" as const, artifact: pipelineChapterSpecCloneFrozen(accepted.artifact, "idempotent ChapterSpec artifact") });
          }
          const requiredUses = new Set(candidate.beats.filter((beat) => beat.required).flatMap((beat) => beat.dependency.codexUseIds));
          const openingContractRef = candidate.openingContractId === undefined
            ? undefined
            : catalog.openingContracts.find((item) => item.openingContractId === candidate.openingContractId)?.revision;
          if (candidate.openingContractId !== undefined && openingContractRef === undefined) {
            pipelineChapterSpecFail("UNRESOLVED_REF", "Unknown opening contract ID");
          }
          const spec = {
            schemaVersion: 2 as const,
            chapterId: candidate.chapterId,
            chapterNumber: candidate.chapterNumber,
            planningCatalogSnapshotId: catalog.planningCatalogSnapshotId,
            objective: candidate.objective,
            narrativeFunctions: candidate.narrativeFunctions,
            riskFlags: candidate.riskFlags,
            beats: candidate.beats,
            codexUses: candidate.codexUses.map((use) => ({ ...use, required: use.required || requiredUses.has(use.useId) })),
            focalization: candidate.focalization,
            length: candidate.length,
            ...(openingContractRef === undefined ? {} : { openingContractRef }),
            expectedStateDeltas: candidate.expectedStateDeltas,
          };
          const current = records.get(candidate.chapterId);
          const expectedHeadRevision = current?.artifact.revision ?? null;
          const issuanceRequest = Object.freeze({
            bookId,
            chapterId: candidate.chapterId,
            chapterNumber: candidate.chapterNumber,
            planningCatalogSnapshotId: catalog.planningCatalogSnapshotId,
            candidateHash,
            expectedHeadRevision,
          });
          const issuance = dependencies.prepareRevision(issuanceRequest);
          pipelineChapterSpecCanonical(issuance, "prepared ChapterSpec revision");
          if (typeof issuance.commitToken !== "string" || issuance.commitToken.length === 0) {
            pipelineChapterSpecFail("INCOMPLETE_CONTEXT_CONTRACT", "Prepared ChapterSpec revision requires an opaque commit token");
          }
          const authority = pipelineChapterSpecParse({
            normalizationPolicyVersion: dependencies.normalizationPolicyVersion,
            planningCatalog: catalog,
            planningInputSnapshot,
            validationSupportRegistry: registry,
            runtimeArtifactId: issuance.runtimeArtifactId,
            runtimeStampedAt: issuance.runtimeStampedAt,
            revisionIssuance: { authority: issuance.authority, artifactId: issuance.runtimeArtifactId, revision: issuance.revision },
          }, ChapterSpecMaterializationAuthorityV0Schema, "runtime ChapterSpec authority");
          if (current !== undefined) {
            if (current.artifact.revision.authority !== issuance.authority || current.artifact.artifactId !== issuance.runtimeArtifactId) {
              pipelineChapterSpecFail("CONTRACT_EDGE_MISMATCH", "Runtime issuance crossed artifact authority");
            }
            if (current.artifact.revision.revision === issuance.revision) {
              pipelineChapterSpecFail("STALE_CONTEXT", "Changed ChapterSpec cannot reuse the current revision");
            }
          }
          const artifactBase = { artifactId: authority.runtimeArtifactId, spec, planningInputSnapshot, runtimeStampedAt: authority.runtimeStampedAt };
          const artifact = pipelineChapterSpecParse({
            ...artifactBase,
            revision: { authority: issuance.authority, artifactId: authority.runtimeArtifactId, revision: issuance.revision, contentHash: pipelineChapterSpecHash(artifactBase) },
          }, ChapterSpecArtifactV2Schema, "runtime ChapterSpec artifact");
          const owned = Object.freeze({
            operationKey,
            candidateHash,
            memoUtf8Hash: memo.memoUtf8Hash,
            artifact: pipelineChapterSpecCloneFrozen(artifact, "owned ChapterSpec artifact"),
            unboundMentionReport: pipelineChapterSpecCloneFrozen(report, "owned unbound mention report"),
            validationSupportRegistry: pipelineChapterSpecCloneFrozen(registry, "owned validation support registry"),
            planningCatalog: pipelineChapterSpecCloneFrozen(catalog, "owned planning catalog"),
            [pipelineChapterSpecBrand]: true as const,
          });
          const acceptedResult = Object.freeze({ status: "APPLIED" as const, artifact: pipelineChapterSpecCloneFrozen(artifact, "accepted ChapterSpec artifact") });
          const commitRequest = Object.freeze({
            commitToken: issuance.commitToken,
            expectedHeadRevision,
            committedRevision: pipelineChapterSpecCloneFrozen(artifact.revision, "committed ChapterSpec revision"),
          });
          const authorityRecord = pipelineChapterSpecCloneFrozen({
            operationKey,
            candidateHash,
            memoUtf8Hash: memo.memoUtf8Hash,
            artifact,
            unboundMentionReport: report,
            validationSupportRegistry: registry,
            planningCatalog: catalog,
          }, "accepted ChapterSpec durable authority");
          const acceptedCommitRequest = Object.freeze({ ...commitRequest, authorityRecord });
          if (persistence !== undefined) {
            const head = dependencies.prepareAcceptedRevisionCommit?.(acceptedCommitRequest);
            if (head === undefined) pipelineChapterSpecFail("CONTRACT_EDGE_MISMATCH", "production ChapterSpec persistence requires a host precommit authority");
            const status = persistence.publish(authorityRecord as unknown as JsonValue, head);
            if (status === "CONFLICT") pipelineChapterSpecFail("STALE_CONTEXT", "accepted ChapterSpec head CAS conflicted");
            dependencies.completeAcceptedRevisionCommit?.(acceptedCommitRequest);
          } else if (dependencies.commitAcceptedRevision !== undefined) {
            dependencies.commitAcceptedRevision(acceptedCommitRequest);
          } else {
            dependencies.commitAcceptedAuthorityRecord?.(authorityRecord);
            dependencies.commitRevision(commitRequest);
          }
          records.set(candidate.chapterId, owned);
          operationKeys.set(operationKey, owned);
          return acceptedResult;
        },
      };
      return Object.freeze(attempt);
    },
  });
}

function exactPipelineWriterPublicationAuthorityV0(
  runtime: WriterContextRuntimeV0,
  authority: ArtifactCommitPublicationAuthorityV0,
): boolean {
  const current = pipelineWriterCommitAuthorityV0.getStore();
  if (current !== undefined && "recovery" in current && current.runtime === runtime) return true;
  return current !== undefined && "writerInvocationHash" in current && current.runtime === runtime &&
    current.executionContextId === authority.executionContextId &&
    current.invocationAuthorityHash === authority.invocationAuthorityHash &&
    current.writerInvocationHash === authority.writerInvocationHash &&
    current.draftContentHash === authority.draftContentHash &&
    canonicalJsonStringify(current.chapterSpecRevision as unknown as JsonValue) === canonicalJsonStringify(authority.chapterSpecRevision as unknown as JsonValue) &&
    canonicalJsonStringify(current.manuscriptSnapshotRevision as unknown as JsonValue) === canonicalJsonStringify(authority.manuscriptSnapshotRevision as unknown as JsonValue) &&
    canonicalJsonStringify(current.retainedReadyAuthority as unknown as JsonValue) === canonicalJsonStringify(authority.retainedReadyAuthority as unknown as JsonValue);
}

function exactPipelineReviserPublicationAuthorityV0(
  runtime: WriterContextRuntimeV0,
  authority: ArtifactCommitPublicationAuthorityV3,
): boolean {
  const current = pipelineWriterCommitAuthorityV0.getStore();
  if (current !== undefined && "recovery" in current && current.runtime === runtime) return true;
  return current !== undefined && "reviser" in current && current.runtime === runtime &&
    runtime.isFormalReviserPublicationAuthority({
      reviser: current.reviser,
      draft: current.draft,
      authority,
    });
}

async function finalizePipelineWriterArtifactV0(
  runtime: WriterContextRuntimeV0,
  persistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined,
  ready: VerifiedReadyWriterContextV0,
  draft: string,
): Promise<Awaited<ReturnType<WriterContextRuntimeV0["finalizeWriterDraft"]>>> {
  if (persistence === undefined) throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Writer artifact persistence is unavailable");
  const publicationAuthority = buildPipelineWriterPublicationAuthorityV0(ready, draft);
  return pipelineWriterCommitAuthorityV0.run(
    { runtime, ...publicationAuthority },
    async () => {
      const candidate = await runtime.finalizeWriterDraft({ ready, draft });
      return candidate.status === "BLOCKED"
        ? candidate
        : verifyPipelineCommittedArtifactV0(persistence, runtime, publicationAuthority, candidate);
    },
  );
}

function buildPipelineWriterPublicationAuthorityV0(
  ready: VerifiedReadyWriterContextV0,
  draft: string,
): ArtifactCommitPublicationAuthorityV0 {
  return Object.freeze({
    executionContextId: ready.result.executionContextId,
    invocationAuthorityHash: ready.invocation.authorityHash,
    writerInvocationHash: ready.invocation.invocationHash,
    draftContentHash: sha256Utf8(draft),
    ...(ready.sourceDependency === undefined ? {} : { sourceDependency: ready.sourceDependency }),
    chapterSpecRevision: ready.result.compilationKey.chapterSpecRevision,
    manuscriptSnapshotRevision: ready.result.repeatableReadBases.manuscriptSnapshotRevision,
    retainedReadyAuthority: Object.freeze({
      schemaVersion: "artifact-publication-authority-v2" as const,
      executionContextId: ready.result.executionContextId,
      compilationKey: ready.result.compilationKey,
      compilationKeyHash: ready.result.compilationKeyHash,
      manuscriptSnapshotRevision: ready.result.repeatableReadBases.manuscriptSnapshotRevision,
      sourceDependency: ready.sourceDependency ?? null,
      invocationAuthorityHash: ready.invocation.authorityHash,
      validationContextHash: ready.validationContext.validationSubjectHash,
      validationPlanHash: ready.validationPlan.validationPlanHash,
      writerAgentContextId: ready.readyManifest.writerAgentContextId,
      machineTokenAuthorityHash: ready.readyManifest.machineTokenAuthorityHash,
      bundleHash: ready.readyManifest.bundleHash,
    }),
  });
}

async function acceptPipelineFormalAuditorV0(
  runtime: WriterContextRuntimeV0,
  persistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined,
  ready: VerifiedReadyWriterContextV0,
  draft: string,
  auditor: FormalAuditorInvocationHandleV0,
  decision: FormalAuditProviderDecisionV0,
): Promise<Awaited<ReturnType<WriterContextRuntimeV0["acceptFormalAuditorResult"]>>> {
  if (persistence === undefined) throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor artifact persistence is unavailable");
  const publicationAuthority = buildPipelineWriterPublicationAuthorityV0(ready, draft);
  return pipelineWriterCommitAuthorityV0.run({ runtime, ...publicationAuthority }, async () => {
    const result = await runtime.acceptFormalAuditorResult({ auditor, decision });
    if (result.status !== "WRITER_ACCEPTED") return result;
    const artifactCommit = verifyPipelineCommittedArtifactV0(
      persistence,
      runtime,
      publicationAuthority,
      result.artifactCommit,
    );
    return Object.freeze({ ...result, artifactCommit });
  });
}

async function recoverPipelineFormalAuditorV0(
  runtime: WriterContextRuntimeV0,
  persistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined,
  ready: VerifiedReadyWriterContextV0,
  draft: string,
  auditor: FormalAuditorInvocationHandleV0,
): Promise<Awaited<ReturnType<WriterContextRuntimeV0["recoverFormalAuditorResult"]>>> {
  if (persistence === undefined) throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Auditor artifact persistence is unavailable");
  const publicationAuthority = buildPipelineWriterPublicationAuthorityV0(ready, draft);
  return pipelineWriterCommitAuthorityV0.run({ runtime, ...publicationAuthority }, async () => {
    const result = await runtime.recoverFormalAuditorResult({ auditor });
    if (result === undefined || result.status !== "WRITER_ACCEPTED") return result;
    const artifactCommit = verifyPipelineCommittedArtifactV0(
      persistence,
      runtime,
      publicationAuthority,
      result.artifactCommit,
    );
    return Object.freeze({ ...result, artifactCommit });
  });
}

async function finalizePipelineReviserArtifactV0(
  runtime: WriterContextRuntimeV0,
  persistence: RuntimeOwnedArtifactCommitPersistenceV0 | undefined,
  reviser: FormalReviserInvocationHandleV0,
  draft: string,
): Promise<Awaited<ReturnType<WriterContextRuntimeV0["finalizeFormalReviser"]>>> {
  if (persistence === undefined) throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Reviser artifact persistence is unavailable");
  return pipelineWriterCommitAuthorityV0.run({ runtime, reviser, draft }, async () => {
    const candidate = await runtime.finalizeFormalReviser({ reviser, draft });
    if (candidate.status === "BLOCKED") return candidate;
    const publicationAuthority = runtime.formalReviserPublicationAuthority({ reviser, draft });
    return verifyPipelineCommittedArtifactV3(persistence, runtime, publicationAuthority, candidate);
  });
}

function formalAuditReportV0(
  decision: Awaited<ReturnType<WriterContextRuntimeV0["acceptFormalAuditorResult"]>>,
  chapter: number,
): AuditReport {
  return formalAuditReportFromIssueSetV0(decision.issueSet, chapter);
}

function formalAuditReportFromIssueSetV0(
  issueSet: FormalAuditIssueSetEnvelopeV1,
  chapter: number,
): AuditReport {
  const issues = issueSet.payload.issues.map((issue) => ({
    id: issue.id,
    severity: "block" as const,
    dimension: "Formal Revision",
    description: "The frozen formal audit requires the registered safe revision task.",
    evidence: `draft-bytes:${issue.evidence[0]!.startUtf8Byte}-${issue.evidence[0]!.endUtf8Byte}:${issue.evidence[0]!.contentHash}`,
    suggestion: "Apply the runtime-owned safe revision task.",
  }));
  const report: AuditReport = {
    reportId: `formal-audit:${issueSet.issueSetHash}`,
    generatedAt: nowIso(),
    chapter,
    passed: issues.length === 0,
    issues,
    summary: issues.length === 0 ? "Formal audit accepted the Writer draft." : "Formal audit requires one registered safe revision.",
    generatedBy: {
      agent: { name: "auditor" as const, version: "formal-v0" },
      promptRef: { agent: "auditor" as const, version: "formal-v0", language: "zh", domain: "webnovel" },
      model: "frozen-formal-route",
      provider: "formal-runtime",
    },
  };
  return Object.freeze(report);
}
