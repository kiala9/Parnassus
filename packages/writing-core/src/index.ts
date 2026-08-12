/**
 * @muses/writing-core
 *
 * Pipeline state machine, EventBus, Router, Diff generator, SnapshotStore,
 * Agent runtime, pipeline orchestration, routing, events, snapshots, and
 * audit/archive stores. Depends on writing-contracts. Agents register into
 * this layer via factories — core does not know any specific agent.
 */

export const MUSES_CORE_VERSION = "0.0.1";

export * from "./context/canonical-json.js";
export * from "./context/emergency-prompt-receipt.js";
export * from "./context/agent-bundle-v0.js";
export * from "./context/execution-context-v0.js";
export * from "./context/validation-v0.js";
export * from "./context/surface-projector-v0.js";
export * from "./context/compile-context-v0.js";
export * from "./context/content-cas-v0.js";
export {
  FormalDraftChainV0Error,
  formalChainRootLookupHashV0,
  formalChainStageSlotHashV0,
  verifyFormalChainRootPointerV0,
  verifyFormalChainStageRecordV0,
} from "./context/formal-draft-chain-v0.js";
export {
  FileSystemContentCasBackendV0,
  FileSystemAgentBundleStoreBackendV0,
  FileSystemExecutionManifestStoreBackendV0,
  FileSystemChapterSpecAuthorityReaderV0,
  type FileSystemContentCasOptionsV0,
  type FileSystemWriterContextFaultHooksV0,
  type ChapterSpecHeadRecordV0,
} from "./context/filesystem-content-cas-v0.js";
export {
  frozenResolvedRouteTokenV0,
  resolvedRouteFromFrozenTokenV0,
  type WriterContextValidatorDescriptorV0,
  type FrozenWriterContextMaterializationInputV0,
  type WriterContextMaterializationBoundaryV0,
  type VerifiedReadyWriterContextV0,
  type FormalAuditorInvocationHandleV0,
  type FormalReviserInvocationHandleV0,
  type VerifiedFormalAuditorInvocationV0,
  type VerifiedFormalReviserInvocationV0,
  type FormalAuditorDecisionV0,
  type FormalChainRecoveryV0,
  type WriterContextRuntimeV0,
  type MaterializedWriterContextV0,
} from "./context/materialize-writer-context-v0.js";
export {
  ArtifactCommitV0Error,
  buildArtifactPendingRecordV0,
  buildArtifactCommitEnvelopeV0,
  verifyArtifactCommitEnvelopeV0,
  verifyArtifactCommitAuthorityBlobsV0,
  type FormalWriterInvocationIdentityV0,
  type ArtifactCommitAuthorityV0,
  type RuntimeOwnedArtifactCommitPersistenceV0,
} from "./context/artifact-commit-v0.js";
export * from "./context/minimal-writer-context-input-v0.js";
export * from "./context/shadow-gate-v0.js";
export * from "./context/shadow-harness-v0.js";
export * from "./context/shadow-harness-fixtures-v0.js";
export {
  ChapterSpecV0Error,
  chapterSpecCandidateHashV0,
  buildOutlineConstrainCandidateV0,
  verifyChapterSpecCandidateSemanticsV0,
  type ChapterSpecImmutable,
  type VerifiedChapterSpecCandidateSemanticsV0,
  type VerifiedChapterSpecArtifactV2,
  type ChapterSpecRepositoryReadV0,
  type ChapterSpecRepositoryCasOutcomeV0,
  type ChapterSpecArtifactRepositoryV0,
} from "./context/chapter-spec-v0.js";

export * from "./events/event-bus.js";
export * from "./routing/router.js";
export * from "./routing/migrate.js";
export * from "./routing/model-classes.js";
export {
  deriveLegacyChapterTagFromRouteSignals,
  resolveDisplayChapterTag,
  type LegacyTagDisplayInput,
  type LegacyTagRouteSignalInput,
} from "./routing/legacy-tag-adapter.js";
export {
  WRITER_CONTEXT_LAUNCH_MODE_DEFAULT_V0,
  WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_ID_V0,
  WRITER_CONTEXT_SCALAR_CLAIM_SCHEMA_VERSION_V0,
  WRITER_CONTEXT_SCALAR_MATCHER_VERSION_V0,
  WRITER_CONTEXT_SCALAR_MATCHER_KIND_V0,
  WRITER_CONTEXT_CODE_OWNED_REGISTRY_VERSION_V0,
  assessWriterContextFormalCanaryEligibilityV0,
  resolveArchivedWriterContextLaunchModeV0,
  WriterContextLaunchTelemetryLedgerV0,
  buildWriterContextLaunchTelemetryV0,
  type WriterContextFormalCanaryAdmittedInstallV0,
  type WriterContextFormalCanaryEligibilityInputV0,
  type WriterContextFormalCanaryEligibilityV0,
} from "./pipeline/writer-context-launch-v0.js";
export * from "./diff/diff-generator.js";
export * from "./diff/apply-delta.js";
export * from "./codex/fs-codex-store.js";
export * from "./codex/codex-proposal-store.js";
export * from "./codex/architect-finalization-v1.js";
export * from "./codex/architect-finalization-v2.js";
export * from "./codex/architect-finalization-receipt.js";
export * from "./codex/architect-finalization-transaction-id.js";
export * from "./codex/architect-finalization-uow.js";
export * from "./codex/architect-change-proposal.js";
export * from "./codex/architect-bible-proposal.js";
export * from "./codex/codex-id.js";
export * from "./codex/project.js";
export * from "./codex/seed.js";
export * from "./codex/book-transaction.js";
export * from "./codex/book-transaction-manifest-store.js";
export * from "./codex/book-transaction-coordinator.js";
export * from "./codex/book-transaction-file-plan.js";
export * from "./codex/reconciler-target-resolver.js";
export * from "./codex/reconciler-mutation-emitter.js";
export * from "./codex/reconciliation-policy.js";
export * from "./codex/reconciliation-policy-plan.js";
export * from "./codex/reconciliation-policy-transaction.js";
export * from "./codex/codex-proposal-inbox.js";
export * from "./codex/codex-proposal-resolution.js";
export * from "./codex/codex-proposal-review-plan.js";
export * from "./codex/codex-proposal-review-service.js";
export * from "./codex/codex-auto-journal.js";
export * from "./codex/codex-auto-journal-store.js";
export * from "./codex/codex-auto-rewind.js";
export * from "./codex/codex-proposal-rewind.js";
export * from "./codex/rewind-codex-changes.js";
export * from "./codex/rewind-unit-of-work.js";
export * from "./codex/rewind-target-truth-file-plan.js";
export * from "./codex/rewind-transaction-id.js";
export * from "./codex/rewind-archive-file-plan.js";
export * from "./codex/checkpoint-codex-op.js";
export * from "./codex/approve-unit-of-work.js";
export * from "./codex/codex-migration-meta.js";
export * from "./codex/legacy-codex-migration.js";
export * from "./codex/legacy-codex-migration-coordinator.js";
export * from "./codex/author-codex-transaction.js";
export * from "./codex/author-secret-intents.js";
export {
  buildNarrativeReadModel,
  filterNarrativeReadModelForCodexChapter,
  resolveChars,
  resolveHooks,
  resolveSecrets,
  resolveSummaries,
  type NarrativeReadModel,
  type BuildReadModelInput,
} from "./memory/read-model.js";
export * from "./codex/codex-select.js";
export * from "./codex/codex-render.js";
export * from "./codex/codex-read-tools.js";
export * from "./codex/writer-codex-context.js";
export * from "./codex/required-codex-context.js";
export { factsValidAt, factsAbout } from "./memory/temporal-facts.js";
export {
  type FactCategory,
  type DerivedFactMeta,
  classify,
  deriveFactMeta,
  recencyScore,
} from "./memory/importance.js";
export {
  type RetrievalPurpose,
  type TemporalScope,
  type RetrievalQuery,
  type NormalizedRetrievalQuery,
  buildAliasMap,
  normalizeQuery,
} from "./memory/normalize.js";
export {
  type CandidateFact,
  type CandidateReason,
  type RetrievalIndex,
  buildRetrievalIndex,
  generateCandidates,
} from "./memory/candidates.js";
export {
  type GateContext,
  type TemporalGateResult,
  type StatusGateResult,
  temporalGate,
  statusGate,
} from "./memory/gates.js";
export {
  type RetrievalFactors,
  type RerankWeights,
  type RankedFact,
  DEFAULT_WEIGHTS,
  weightedGeomean,
  matchScore,
  retrieve,
} from "./memory/retrieval.js";
export * from "./narrative/attention.js";
export * from "./narrative/predicate-family.js";
export * from "./narrative/consistency-preflight.js";
export {
  type CompileContextInput,
  compileContext,
} from "./memory/compile.js";
export {
  type ParsedRole,
  parseRoles,
  selectRelevantRoles,
  protagonistName,
  extractSection,
} from "./memory/bible.js";
export {
  type PlannerContextSlots,
  buildPlannerContext,
} from "./memory/planner-context.js";
export {
  type BuildPlannerInputOpts,
  type PlannerInputLike,
  buildPlannerInput,
  parseChapterRange,
} from "./memory/planner-input.js";
export { buildDecisionDelta } from "./memory/decisions.js";
export type {
  RecordDecisionArgs,
  BuildDecisionDeltaContext,
  BuiltDecisionDelta,
} from "./memory/decisions.js";
export {
  buildTasteDelta,
  effectiveTasteRules,
  renderTasteSpec,
  renderTasteForAuditor,
  seedDefaultTasteRules,
} from "./memory/taste.js";
export type {
  RecordTasteArgs,
  BuildTasteDeltaContext,
} from "./memory/taste.js";
export {
  effectiveSecrets,
  renderSecretsForWriter,
  renderSecretsForAuditor,
} from "./memory/secrets.js";
export type {
  RecordSecretArgs,
  RecordClueArgs,
} from "./memory/secrets.js";
export {
  type FactUsageSignal,
  type FactUsageEvent,
  usageScore,
  recordFactUsage,
  foldUsageEvents,
} from "./memory/reinforcement.js";
export * from "./snapshot/snapshot-store.js";
export * from "./snapshot/fs-snapshot-store.js";
export * from "./snapshot/chapter-content-version-store.js";
export * from "./draft/draft-store.js";
export * from "./draft/fs-draft-store.js";
export * from "./draft/continuity-patch-guard.js";
export * from "./draft/edit-tool.js";
export * from "./draft/edit-tool-defs.js";
export * from "./draft/semantic-edit-tool.js";
export * from "./draft/semantic-edit-tool-defs.js";
export * from "./draft/revision-guard.js";
export * from "./pipeline/draft-events.js";
export {
  type AgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
  type AgentRuntimeStreamCallbacks,
  type AgentAttemptRollbackInfo,
  type ToolCallDeltaEvent,
  type AgentMessage,
  type VerboseCallHandler,
  type ApiCallLogInfo,
  type ApiCallLogHandler,
  type AgentReasoningEffort,
  type PiAiAgentRuntimeOptions,
  PiAiAgentRuntime,
} from "./llm/agent-runtime.js";
export type { Tool, ToolCall } from "@earendil-works/pi-ai";
export {
  runToolLoop,
  describeToolCalls,
  type AgentToolLoopConfig,
  type AgentToolLoopResult,
  type AgentToolLoopToolResult,
} from "./llm/agent-tool-loop.js";
export {
  createToolFieldTracker,
  type ToolFieldTracker,
  type SettledField,
} from "./llm/tool-field-tracker.js";
export {
  createBibleReadTools,
  DEFAULT_PAGE_CHARS,
  MIN_PAGE_CHARS,
  MAX_PAGE_CHARS,
  type BibleReadTools,
} from "./bible/bible-read-tools.js";
export {
  buildBibleSummary,
  type BibleSummaryStageHint,
} from "./bible/bible-summary.js";
export {
  BIBLE_FIELDS,
  type BibleContent,
  type BibleField,
  type ToolExecutionResult,
  type ReadResultMeta,
  type ToolTrace,
  type ToolTraceRound,
  type ReadRecord,
  type FieldCoverage,
  type ToolTraceError,
  type ValidationResult,
  type CoveragePolicy,
} from "./bible/bible-types.js";
export { type AgentStreamResponder } from "./llm/pi-mock.js";
export {
  type ProviderConfig,
  type PresetConfig,
  type ProviderStoreReadable,
  type OauthStore,
  type OauthCredentials,
  type ModelHandle,
  type RuntimeModelDescriptor,
  type RuntimeModelResolution,
  getModelHandle,
  apiFromRuntimeDescriptor,
} from "./llm/model-handle.js";
export { MockAgentRuntime, type AgentResponder } from "./llm/pi-mock.js";
export { installLlmKeepAliveDispatcher } from "./llm/llm-keepalive.js";
export {
  supportedThinkingLevels,
  type PiThinkingLevel,
} from "./llm/reasoning-capability.js";
export * from "./pipeline/state-machine.js";
export * from "./pipeline/agent-registry.js";
export * from "./pipeline/hydrate-runtime-state.js";
export * from "./pipeline/pipeline.js";
export * from "./pipeline/continuity-gate.js";
export * from "./pipeline/agent-dispatcher.js";
export * from "./pipeline/issue-picker.js";
export * from "./pipeline/inconsistency-router.js";
export * from "./pipeline/revise-verification.js";
export * from "./pipeline/word-count.js";
export * from "./pipeline/length-contract.js";
export * from "./pipeline/word-count-governance.js";
export * from "./pipeline/extraction-workspace.js";
export * from "./pipeline/feed-dog-queue.js";
export * from "./pipeline/watchdog-support.js";
export * from "./curator/curator.js";
export { auditIssueFingerprint } from "./audit/issue-fingerprint.js";
export { ContractViolationError } from "./pipeline/contract-violation.js";
export * from "./util/id.js";
export * from "./run-archive/anchor-matcher.js";
export { convertPlannerOutputToPlan } from "./outline/outline-migration.js";
export * from "./run-archive/run-archive-store.js";
// FsRunArchiveStore is public for read-only reopen; the Pipeline-owned minting
// factory is intentionally NOT re-exported (issuance capability must stay
// unreachable from the package surface).
export {
  FsRunArchiveStore,
  type FsRunArchiveStoreOptions,
} from "./run-archive/fs-run-archive-store.js";
export * from "./util/hash.js";
export * from "./edit-proposals/anchor-engine.js";
export * from "./edit-proposals/edit-proposal-store.js";
export * from "./style/style-analyzer.js";
export * from "./style/style-comparator.js";
export * from "./style/style-baseline-store.js";
export * from "./audit-trail/decisions-log.js";
export * from "./audit-trail/verbose-prompt-logger.js";
export * from "./audit-trail/token-cumulator.js";
export * from "./architect/pending-hooks-parser.js";
export * from "./archive/index.js";
export * from "./outline/index.js";
