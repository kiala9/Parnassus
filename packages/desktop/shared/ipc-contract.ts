/**
 * IPC contract between Electron main and renderer.
 * Both sides import these types to keep the wire format consistent.
 *
 * P1 additions (2026-05-24): provider:* / book:* / pipeline:begin-chapter-* /
 * dialog:pick-folder channels + 5 new event types. Existing channels are
 * unchanged.
 */

import type { ProviderFetchModelsResponse } from './catalog-types'
import type { WorkshopSectionId } from './bookbible-draft-content'
export type { WorkshopSectionId } from './bookbible-draft-content'
export type {
  CatalogErrorCategory,
  CatalogFetchStatus,
  CatalogResult,
  ModelDescriptor,
  ProviderFetchModelsResponse,
} from './catalog-types'

import type {
  AuditIssue,
  AuditReport,
  BookBibleFormatReport,
  BookBibleSemanticTarget,
  CandidateToken,
  CodexChangeProposal,
  CodexEntry,
  CodexEntryInput,
  ContinuityIntervalSuggestion,
  ContinuityAuditReview,
  CpfSuppressionMask,
  EditAnchor,
  EditBaseRef,
  EditProposal,
  EditProposalTarget,
  MusesEvent,
  OutlineSnapshotPayload,
  OutlineNodePlan,
  OutlineDocument,
  ProposalMode,
  PromptRevision,
  PromptVariable,
  RiskBrief,
  RouterConfig,
  RuleWritebackPatch,
  RunArchiveEvent,
  RunIndexEntry,
  RunMeta,
  RunStagedInfo,
  StoryConflictWarning,
  AuditAnchor,
  BookshelfDiscoveryCandidate,
  BookshelfEntry,
  BookshelfImportResponse,
  BookshelfStoreEntry,
  FoundationDraft,
  FoundationDraftV1,
  FoundationDraftV2,
  SynopsisCandidateSetRead,
  SynopsisCandidateSetV3,
  SynopsisCandidateId,
  SynopsisCoverageBasis,
  SynopsisPhase,
  SynopsisProposal,
  SynopsisSubmission,
  SynopsisVersion,
  SynopsisVersionSource,
  SynopsisWorksetBinding,
  SynopsisWorkset,
} from '@muses/writing-contracts'
import type { DraftAppliedEdit, PipelineLengthValidationSnapshot } from '@muses/writing-core'
import type {
  ChatMessage,
  ChatMessageMetadata,
  AskQuestionResponse,
  FoundationAnchorKey,
  FoundationFusionDraft,
  ModelOverrideKey,
  ReasoningEffort,
  Session,
  SessionRef,
  SessionScope,
  ScopeRef,
  ToolCallChecklistItem,
  UiState,
} from './session'
import type {
  LiveRun,
  LiveRunCommand,
  LiveRunCommandResult,
} from './live-run-types'

export type Theme = 'dark' | 'light'

// ── Shared payload types ────────────────────────────────────────────────────

export interface FoundationBriefBookRef {
  readonly sessionId: string
  readonly interviewId: string
  readonly briefId: string
  readonly revision: number
  readonly basisFingerprint: string
  readonly contentHash?: string
  readonly generatedAgainstFingerprint?: string
  readonly confirmationId?: string
  readonly confirmedAgainstFingerprint?: string
  readonly confirmationMode?: import('./session').FoundationBriefConfirmationMode
}

export interface FoundationLifecycleExpectation {
  readonly expectedBasisRevision: number
  readonly expectedBasisFingerprint: string
  readonly expectedBriefRef: import('./session').FoundationBriefRefV1
  readonly expectedConfirmationId: string | null
  readonly operationId: string
}

export interface ContinuityAuditRuntimeOverview {
  consecutiveContinuityPasses: number
  continuityIntervalOverride?: number
  continuityIntervalSuggestions: ContinuityIntervalSuggestion[]
  caSidecar?: {
    currentToken?: CandidateToken
    attempt?: {
      candidateToken: CandidateToken
      status: string
      review?: ContinuityAuditReview
    }
    pendingDecision?: {
      action: string
      candidateToken: CandidateToken
      status: string
    }
    requiresSecondConfirmation: boolean
    nextChapterCaDue: boolean
  }
  cpfSuppressionMasks: CpfSuppressionMask[]
  ruleWritebackPatches: RuleWritebackPatch[]
}

export type ActiveRunKind =
  | 'chapter'
  | 'bookbible-bootstrap'
  | 'bookbible-retry'
  | 'bookbible-reaudit'
  | 'bookbible-revise'

export interface DraftAttemptReadResult {
  attemptId: string
  revision: string
  text: string
}

export interface PipelineStatus {
  bookId: string | null
  phase: string
  chapter: number | null
  chapterTag: string | null
  hasPipeline: boolean
  /** P3-2-1: present when activeRun is set. Used by drawer + chip for kind-aware rendering. */
  kind?: ActiveRunKind
  /** Present while an active run is in flight (chapter or bookbible). */
  runId?: string
  /** Epoch ms when the active run started. */
  startedAt?: number
  /** Epoch ms of the last non-empty Architect/agent text|thinking delta. */
  lastOutputAt?: number
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
}

/**
 * Right-sidebar Logs Division row.
 *
 * P5-4 restructured this into a discriminated union to carry structured
 * LLM-call metadata (agent / model / tokens / cost) alongside the
 * existing free-form text rows. Renderers branch on `kind`:
 *   - `text`: legacy single-line message (info / debug / warn / error)
 *   - `llm-call`: structured row showing per-call audit columns
 */
export type LogLine =
  | {
      kind: 'text'
      time: string
      level: 'info' | 'debug' | 'warn' | 'error'
      text: string
      /** P4-2: optional source label (agent name / 'system' / etc.) */
      src?: string
    }
  | {
      kind: 'llm-call'
      time: string
      agent: string
      /** Composite identifier 'providerId::modelSlug' for icon lookup. */
      model: string
      tokens?: { prompt: number; completion: number }
      cost?: number
      durationMs?: number
      status?: 'success' | 'retry' | 'degraded' | 'failed'
      stopReason?: string
      errorMessage?: string
    }

export interface SnapshotRef {
  id: string
  nodeId: string
  version: number
  label: string
  trigger: 'auto' | 'manual'
  protected: boolean
  takenAt: string
}

// ── P1 new types ────────────────────────────────────────────────────────────

export interface ModelProfile {
  contextTokens?: number
  maxOutputTokens?: number
  reasoningEfforts?: ReasoningEffort[]
  adaptiveThinking?: boolean
  inputModalities?: Array<'text' | 'image' | 'audio' | 'video' | 'pdf'>
  outputModalities?: Array<'text' | 'image' | 'audio' | 'video' | 'pdf'>
}

export interface ModelEntry {
  slug: string
  name: string
  enabled: boolean
  capabilities?: string[]
  profile?: ModelProfile
  /** Catalog/runtime metadata honesty; stamped on provider:add-model. */
  metadataStatus?: 'complete' | 'partial'
}

export interface ProviderProfile {
  id: string
  label: string
  kind: 'preset' | 'custom'
  presetId?: string
  baseURL: string
  apiKeySource: 'env' | 'manual'
  apiKeyEnv?: string
  apiKey: string
  models: ModelEntry[]
  temperature: number
  maxTokens?: number
  isEnabled: boolean
  lastTest?: {
    at: string
    ok: boolean
    latencyMs?: number
    modelTested?: string
    error?: string
  }

  // === P9 Provider Core — canonical auth fields ===
  /**
   * Canonical auth mode. Persist truth for dispatch; `useOauth` /
   * `oauthTokenRef` remain compatibility projections for unchanged UI.
   */
  /**
   * Canonical auth mode. Persist truth for dispatch; `useOauth` /
   * `oauthTokenRef` remain compatibility projections for unchanged UI.
   * Fail-closed OAuth delete retains `oauth` with cleared refs and
   * `isEnabled: false` — never invent a third authMode value.
   */
  authMode?: 'api_key' | 'oauth'
  /**
   * Active OAuth credential ref in OauthStore. Canonical sibling of
   * `authMode: 'oauth'`; projected to `oauthTokenRef` for UI.
   */
  activeOauthAccountRef?: string

  // === P5-5 additions (lifts P5-2 schema) — projection fields ===
  /**
   * Opaque key into the OAuth credentials store (`oauth-store.ts`).
   * Projection of `activeOauthAccountRef` for unchanged UI.
   */
  oauthTokenRef?: string
  /**
   * Projection of `authMode === 'oauth'`. Prefer reading `authMode`.
   */
  useOauth?: boolean

  // === Ship4 B4 (E22) ===
  /**
   * Custom-provider request/stream dialect. Absent ⇒ 'openai-chat' (the
   * historical behaviour — existing profiles need zero migration). Ignored
   * for preset profiles (the pi-ai registry owns their dialect).
   */
  transport?: 'openai-chat' | 'anthropic' | 'openai-responses'
}

/**
 * OAuth provider identifiers.
 * Path A (pi-ai 0.74.2): `openai-codex` | `anthropic`.
 * Compat bridge: `xai` | `google-antigravity`.
 * `github-copilot` / `vertex-ai` remain deferred — never map vertex → Antigravity.
 */
export type OAuthProviderKey =
  | 'openai-codex'
  | 'anthropic'
  | 'xai'
  | 'google-antigravity'
  | 'github-copilot'
  | 'vertex-ai'

/** P9 2A — non-secret OAuth account row for settings UI. */
export interface OauthAccountSummary {
  ref: string
  label: string
  email?: string
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  /** `invalid` = corrupt / undecryptable; still listed, never silently dropped. */
  status: 'valid' | 'invalid'
  createdAt: string
  updatedAt: string
}

/**
 * P9 2A — discriminated OAuth progress (browser / manual code / device code).
 * `message` retained for legacy progress strips.
 */
export type OauthProgressEvent =
  | {
      providerId: string
      phase: 'browser'
      message: string
      uri: string
      kind?: 'info' | 'warn'
    }
  | {
      providerId: string
      phase: 'manual-code'
      message: string
      kind?: 'info' | 'warn' | 'awaiting-code'
    }
  | {
      providerId: string
      phase: 'device-code'
      message: string
      userCode: string
      verificationUri?: string
      expiresAt?: string
      kind?: 'info' | 'warn' | 'awaiting-code'
    }
  | {
      providerId: string
      phase: 'status'
      message: string
      kind?: 'info' | 'warn' | 'error' | 'done' | 'awaiting-code'
    }

export interface PresetProvider {
  id: string
  label: string
  baseURL: string
  envVar: string
  letter: string
  tone: string
  defaultModels: ReadonlyArray<{
    slug: string
    name: string
    capabilities: string[]
    profile?: ModelProfile
  }>
  requiresApiKey?: boolean

  // === P5-5 addition ===
  /**
   * Presence ⇒ this preset offers OAuth as alternative auth.
   * Value identifies pi-ai's OAuth provider id (matches
   * `@earendil-works/pi-ai/oauth` registered providers).
   */
  oauthProviderKey?: OAuthProviderKey
}

export interface BookSummary {
  path: string
  bookId: string
  bookTitle: string
  /** Missing only on legacy renderer fixtures; main-process hydration always normalizes it. */
  foundationVersion?: 1 | 2
  genre: string
  platform: string
  targetChapters: number
  chapterWordCount: number
  synopsis?: string
  synopsisPhase?: SynopsisPhase
  synopsisVersion?: number
  synopsisSource?: SynopsisVersionSource
  pendingSynopsisProposals?: number
  brief?: string
  /** Structured Foundation Brief V3 handoff for Architect/Bible. */
  foundationContract?: import('@muses/writing-agents').FoundationContractV1
  lastOpenedAt: string
  currentChapter: number | null
  currentPhase: string                       // PipelinePhase as string for IPC stability
  totalChapters: number
  hasBookBible: boolean
}

export interface SynopsisStateView {
  text: string
  phase: SynopsisPhase
  activeVersion: number
  versions: SynopsisVersion[]
  proposals: Array<SynopsisProposal & { stale: boolean }>
  /** The synopsis save succeeded, but its transient draft candidate artifact remains. */
  candidateCleanupPending?: boolean
}

export interface WorkshopSynopsisSaveResult {
  synopsis: SynopsisStateView
  /** Present when a draft-scoped candidate was accepted. */
  generation?: SynopsisGenerationState
  /** The version append succeeded, but transient candidate cleanup must be retried. */
  candidateCleanupPending?: boolean
}

export type WorkshopSynopsisSaveInput =
  | {
      bookId: string
      text: string
      expectedVersion: number
      source: 'author'
    }
  | {
      bookId: string
      text: string
      expectedVersion: number
      source: 'synopsis'
      draftIndex: number
      draftRevision: number
      candidateProvenance:
        | {
            schemaVersion: 2
            candidateId: SynopsisCandidateId
          }
        | {
            schemaVersion: 3
            candidateId: SynopsisCandidateId
            worksetBinding: SynopsisWorksetBinding
          }
    }

export type ChapterTagLite =
  | 'opening' | 'buildup' | 'climax' | 'aftermath' | 'transit' | 'filler'

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  modelEcho?: string
  error?: string
}

export interface OrchestratorDispatchInput {
  readonly agent: 'planner' | 'auditor' | 'orchestrator' | 'oracle'
  readonly input: unknown
  readonly chapter?: number
}

export type OrchestratorDispatchResult =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: string }

// ── P4-3 prompts ────────────────────────────────────────────────────────────

export type PromptSurface = 'chapter' | 'synopsis'
export type PromptApplyMode = 'replace-selection' | 'insert-after-selection'

export interface PromptMeta {
  id: string
  label: string
  kind: 'bundled' | 'editor-preset' | 'custom'
  role?: 'system' | 'plan' | 'sideChat'
  desc?: string
  group?: string
  /** Explicit editor surface. Legacy prompts are normalized by PromptStore. */
  surface?: PromptSurface
  /** Explicit application semantics for in-place rewrites. */
  applyMode?: PromptApplyMode
  /** Editor-preset routing: 'compose' → composer pipeline, 'rewrite' → in-place rewrite. */
  dispatch?: 'rewrite' | 'compose'
  filePath: string                       // relative path under prompts root, e.g. 'bundled/system-default.md'
}

export interface Prompt extends PromptMeta {
  body: string
}

export interface PromptTemplate extends Prompt {
  revision: number
  variables: PromptVariable[]
  updatedAt: string
}

export interface RoleBindings {
  system: string
  plan: string
  sideChat: string
}

// ── P4-4 skills ─────────────────────────────────────────────────────────────

export interface SkillMeta {
  name: string                              // file slug, kebab-case, stable identifier
  label: string                             // 中文 (or any) 显示名
  short: string                             // 1-3 char avatar code (auto-derived if missing)
  description: string                       // one-sentence "Use when ..." trigger hint
  triggers: string[]                        // chip labels (e.g. ["章末自动", "/check"])
  tools: string[]                           // chip labels (e.g. ["Read", "Grep"])
  enabled: boolean                          // global toggle
}

export interface Skill extends SkillMeta {
  body: string
  filePath: string                          // relative to skills root, e.g. 'builtin/rhythm-analyst.md'
  builtin: boolean                          // inferred: filePath.startsWith('builtin/')
  lastUpdated: string                       // ISO timestamp from fs.statSync(filePath).mtime
}

export type SkillListItem = SkillMeta & Pick<Skill, 'filePath' | 'builtin' | 'lastUpdated'>

// Subset of AuditReport surfaced to the renderer for the revise-gate panel.
export interface AuditGateSummary {
  moduleResults: Array<{
    module: 'prose-surface' | 'memo-compliance' | 'continuity' | 'structural' | 'fair-play'
    passed: boolean
    issueCount: number
    topIssues: string[]                      // up to 5 short bullet summaries
  }>
  totalIssues: number
  // revise-loop v2: surface the pass/fail verdict + severity breakdown so the
  // gate can show "✓ 通过 (无硬伤)" vs "✗ 未通过 (N 硬伤)" instead of just a
  // raw issue count (which made a passing draft look problematic).
  passed: boolean
  overallScore: number
  severityCounts: { block: number; warn: number; info: number }
  // Present from the 2nd gate onward: the PREVIOUS round's verdict, so the
  // gate can show a trend (79→81 · 硬伤 4→3) and offer "回到上一稿" when a
  // revise made the audit worse.
  prev?: { overallScore: number; blockCount: number }
  // Present when an earlier round scored better than the current one: the
  // best round's verdict so the gate can offer "回到最优稿" (jump straight to
  // the highest-scoring draft, parallel to the one-step "回到上一稿").
  best?: { overallScore: number; blockCount: number }
}

// P7-3 Revise Loop 2.0 issue picker: per-issue digest so the revise gate can
// render a checkbox list and the user can pick which issues the reviser fixes.
// Slim renderer-facing projection of @muses/writing-contracts AuditIssue.
export interface ReviseIssueDigest {
  id: string
  severity: 'block' | 'warn' | 'info'
  dimension: string
  description: string
  suggestion?: string
  evidence?: AuditIssue['evidence']
  module?: 'prose-surface' | 'memo-compliance' | 'continuity' | 'structural' | 'fair-play'
  majorCategory?: AuditIssue['majorCategory']
  repairLevel?: 'textual_patch' | 'continuity_patch' | 'replan_required'
  continuityPatchContext?: AuditIssue['continuityPatchContext']
  /** SP1: true for issues injected by the user via 改本章. */
  userAdded?: boolean
}

// P3-1 BookBible workshop wire types. These intentionally duplicate the
// main-process BookBibleDraftStore shapes so shared code does not import main.
export interface BookBibleReviewResult {
  passed: boolean
  totalScore: number
  dimensions: ReadonlyArray<{
    name: string
    score: number
    feedback: string
  }>
  overallFeedback: string
  /**
   * P2-8: 仅修订重审存在；fresh audited / pending 不含此字段。
   * 不计入 totalScore；UI 单独可视化。
   */
  revisionRelevance?: {
    passed: boolean
    rationale: string  // 简洁中文短句；renderer 负责完整显示
    diffStats: ReadonlyArray<{
      field: WorkshopSectionId
      added: number
      removed: number
    }>
  }
}

type V1FoundationExclusive = {
  schemaVersion?: never
  story_frame?: never
  volume_map?: never
  codex_entries?: never
  pending_hooks?: never
}

export type BookBibleFinalizationResult =
  | {
      mode: 'applied'
      changedIds: string[]
      conflicts: Array<{ code: string; message: string; entryId?: string }>
    }
  | {
      mode: 'proposed'
      codexProposalId?: string
      bibleProposalIds: string[]
      synopsisProposalId?: string
    }

type V2FoundationExclusive = {
  storyFrame?: never
  volumeMap?: never
  roles?: never
  bookRules?: never
  pendingHooks?: never
  rawResponse?: never
}

export type BookBibleDraftEditableContentV1 = FoundationDraftV1 & V1FoundationExclusive
export type BookBibleDraftEditableContentV2 = FoundationDraftV2 & V2FoundationExclusive

export type BookBibleDraftContentV1 = BookBibleDraftEditableContentV1 & {
  rawResponse?: string
}

export type BookBibleDraftContentV2 = BookBibleDraftEditableContentV2

export type BookBibleDraftContent = BookBibleDraftContentV1 | BookBibleDraftContentV2

export type BookBibleDraftEditableContent =
  | BookBibleDraftEditableContentV1
  | BookBibleDraftEditableContentV2

/** Permanent V1 five-string UI axis (progress / deck). AI-revise IPC uses WorkshopSectionId for codexEntries. */
export type EditableField =
  | 'storyFrame'
  | 'volumeMap'
  | 'roles'
  | 'bookRules'
  | 'pendingHooks'

export type BookBibleRevisionPhase =
  | 'running'
  | 'reviewing'
  | 'no_change'
  | 'failed'
  | 'aborted'
  | 'conflict'

/** Host-neutral validated edit operation projected across the IPC boundary. */
export type BookBibleRevisionOperation = DraftAppliedEdit

/** Renderer-only projection of the current scratch against its immutable baseline. */
export interface SectionRevisionChange {
  id: string
  from: number
  to: number
  oldText: string
  newText: string
}

export interface MarkerIssue {
  id: string
  dimension: string
  severity: 'block' | 'warn' | 'info'
  section: WorkshopSectionId
  evidence: string
  description: string
  suggestion: string
  anchor: AuditAnchor
  /**
   * Deterministic semantic location for Hook/volume issues (Task 6).
   * Present only when mapping is unique. Other sections omit these fields.
   */
  semanticTarget?: BookBibleSemanticTarget
  /**
   * For Hook/volume: false means location unavailable — never use range tools.
   * Undefined = legacy payload / non-structured section.
   */
  semanticTargetAvailable?: boolean
  /**
   * Exact section source-map contentHash at Marker enrichment time.
   * Live section hash must match before trusting semanticTarget.
   */
  semanticSourceHash?: string
}

export interface MarkerResult {
  issues: MarkerIssue[]
  runId: string
  generatedAt: string
  model: string
  provider: string
  promptRef: string
  markerStatus: 'complete' | 'failed' | 'retryable'
  error?: string
}

export type MarkerIssueState = 'open' | 'accepted' | 'dismissed'

/** User-managed state transitions; acceptance remains main-process owned. */
export type MarkerIssueDismissalState = Exclude<MarkerIssueState, 'accepted'>

export type MarkerIssueStates = Record<string, MarkerIssueState>

export interface RevisionMutableState {
  markerIssueStates: MarkerIssueStates
}

export interface DraftRevision {
  version: number
  label: string
  content: BookBibleDraftEditableContent
  createdAt: string
  source: 'architect' | 'manual' | 'ai-revise' | 'user-live-edit'
  baseRevision?: number
  auditReport?: BookBibleReviewResult
  formatReport?: BookBibleFormatReport
  markerResult?: MarkerResult
  diffStats?: { added: number; removed: number }
}

export interface BibleSnapshotRef {
  revision: number
  label: string
  source: DraftRevision['source']
  createdAt: string
  trigger: 'auto' | 'manual'
  diffStats?: { added: number; removed: number }
}

export interface WorkingSynopsisLane {
  checkpointVersion: number
  checkpointText: string
  workingText: string
  /** Frozen author text behind the current candidate attempt/review. */
  generationOriginText?: string
}

export interface WorkingSidecar {
  /** Missing on legacy sidecars; all new writes use V2. */
  schemaVersion?: 2
  baseRevision: number
  content: BookBibleDraftEditableContent
  dirtyFields: WorkshopSectionId[]
  updatedAt: string
  clientSessionId: string
  saveSeq: number
  /**
   * Content-aligned workshop format gate report for `content`.
   * Copied onto the DraftRevision when the sidecar is committed.
   * Must not describe a different text than `content`.
   */
  formatReport?: BookBibleFormatReport
  /**
   * Issue ids accepted via AI revision into this working sidecar only.
   * Discard rolls these back to `open` when the sidecar is dropped before commit.
   * Not a blanket reopen list — only provenance-tied accepts.
   */
  acceptedIssueIds?: string[]
  /** Independent SynopsisStore lane that shares the Section Edit lifecycle. */
  synopsisLane?: WorkingSynopsisLane
}

export type DraftStatus =
  | 'generating'
  | 'pending'
  | 'audited'
  | 'manual-edit'
  | 'final'
  | 'superseded'

export type SectionStatus = 'empty' | 'partial' | 'complete'

export type SynopsisGenerationState =
  | { status: 'pending' }
  | { status: 'generating' }
  | { status: 'ready' }
  | {
      status: 'error'
      message: string
      code?: 'generation-failed' | 'preflight-missing-bases'
      missingBases?: SynopsisCoverageBasis[]
    }

export interface SynopsisCandidateGenerationView {
  candidateSet: SynopsisCandidateSetV3
  workset: SynopsisWorkset
}

export interface BookBibleDraft {
  index: number
  revisions?: DraftRevision[]
  activeRevision?: number
  finalRevision?: number
  committedSeq?: number
  revisionStates?: Record<number, RevisionMutableState>

  // Legacy projection — READ PROJECTIONS of active revision
  architectOutput: BookBibleDraftContent
  /** Final raw model output lives on the envelope for V2; V1 inline remains readable. */
  rawResponse?: string
  auditReport: BookBibleReviewResult | null
  status: DraftStatus
  createdAt: string
  parentIndex?: number
  sectionProgress?: Partial<Record<WorkshopSectionId, SectionStatus>>
  /** Raw durable checkpoint buffers for generating/stalled V2 drafts. */
  sectionBuffers?: Partial<Record<WorkshopSectionId, string>>
  /** True when a generating draft has a sidecar but no active run. */
  stalled?: boolean
  /**
   * Transient A/B/C review material produced by the standalone Synopsis Agent.
   * Cleared after a candidate is accepted (or the revision is finalized); it is
   * not part of canonical synopsis history.
   */
  synopsisCandidates?: SynopsisCandidateSetRead
  /** Exact host-owned evidence snapshot used to validate/present V3 candidates. */
  synopsisWorkset?: SynopsisWorkset
  /** Durable, renderer-safe lifecycle for the independent Synopsis Agent. */
  synopsisGeneration?: SynopsisGenerationState
}

// Add near the BookBibleDraft definitions:
export interface BookBibleDraftWithDiff extends BookBibleDraft {
  /**
   * P2-8: present only when this draft is a manual-edit child
   * (parentIndex !== undefined). Computed by main on-demand each read.
  */
  diffAgainstParent?: ReadonlyArray<{
    field: WorkshopSectionId
    added: number
    removed: number
  }>
}

export interface BookBibleDraftIndex {
  drafts: Array<{
    index: number
    status: DraftStatus
    createdAt: string
    auditPassed?: boolean
    auditTotalScore?: number
    activeRevision?: number
    revisionCount?: number
    finalRevision?: number
    hasWorkingDraft?: boolean
    openMarkerCount?: number
    synopsisPreview?: string
    synopsisSource?: DraftRevision['source']
  }>
  finalIndex: number | null
  nextIndex: number
}

// === P3-1 NEW — three-group file snapshot ===

export interface BookFileSnapshot {
  bookId: string
  chapters: ChapterFileEntry[]                 // sorted ascending by chapter
  truthFiles: TruthFileEntry[]                 // sorted ascending by chapter
  settings: SettingFileEntry[]                 // virtual rows first, then legacy top-md (alphabetical)
  scannedAt: string                            // ISO timestamp; debugging aid
}

export interface ChapterFileEntry {
  chapter: number                              // 1..N (zero-padded to 4 chars in UI)
  textPath: string                             // '.swarm/chapters/0001/text.md'
  hasText: boolean                             // text.md present on disk
  byteCount: number                            // 0 when !hasText
  /**
   * Chapter title for display. Read from chapter meta.json first, then the
   * leading h1 in text.md, then legacy completed writer run checkpoints.
   * undefined when no committed/writer title can be found. UI falls back to
   * 'text.md' display when undefined.
   */
  title?: string
}

export interface TruthFileEntry {
  chapter: number                              // 1..N
  filePath: string                             // '.swarm/chapters/0001/truth.json'
  byteCount: number
}

export type SettingFileEntry =
  | {
      kind: 'bookbible-section'
      section:
        | 'storyFrame' | 'volumeMap'
        | 'roles' | 'bookRules' | 'pendingHooks'
      draftIndex: number                       // from bookbible-drafts/index.json.finalIndex
      sourcePath: string                       // '.swarm/bookbible-drafts/draft-N.json'
      byteCount: number                        // length of the section string
    }
  | {
      kind: 'top-md'
      filename: string                         // 'reference.md' etc
      filePath: string                         // '.swarm/<filename>'
      byteCount: number
    }

/**
 * Unsubmitted gate UI draft, persisted per run as
 * `<bookRoot>/.swarm/runs/<runId>/gate-draft.json` (Ship 2 of gate-state
 * persistence). The renderer's GateDraft type aliases this — single source.
 */
export interface GateDraftPayload {
  reviseSelection: string[]
  reviseSelectionSig: string | null
  continuitySig: string | null
  continuitySkipReason: string
  continuityShowSkipInput: boolean
  continuityNoteInputs: Record<string, string>
}

/**
 * P8-1 Fix C — Kanban prose preview source.
 * 'chapter-text' = committed prose at .swarm/chapters/<NNNN>/text.md
 * 'draft' = in-progress draft at .swarm/drafts/<NNNN>/draft.md, used
 * when committed text is missing.
 */
export type ChapterPreviewSource = 'chapter-text' | 'draft'

export interface ChapterPreview {
  readonly text: string
  readonly source: ChapterPreviewSource
  readonly truncated: boolean
}

// ── P8-1 Ship 3 — outline proposal lifecycle IPC types ───────────────────────
// Renderer-safe shapes (no @muses/writing-core import — the renderer consumes
// this file). The apply-status literal union mirrors writing-core's
// ApplyItemResult.status without importing it (plain strings stay
// renderer-safe). The main handler is the single source of truth for behavior.

/** Kick off an async outliner run. Returns {runId} immediately; the result
 *  arrives via `event:outliner-complete` / `event:outliner-failed`. */
export interface OutlinerRunInput {
  mode: ProposalMode
  /** Serialized mode-specific context (ColdStartContext | VolumeExpandContext
   *  | SingleChapterContext | RestructureContext). The renderer assembles the
   *  full context — including bookBibleSummary where the mode needs it — and
   *  the handler forwards it verbatim, attaching the loaded outline snapshot. */
  context: unknown
  bookId: string
  /** doc.version the renderer acted on; stamped onto the proposal as
   *  baseDocumentVersion for stale-detection. Not a version guard (async run). */
  baseDocumentVersion: number
}

export interface OutlinerRunResult {
  runId: string
}

export interface CancelOutlinerInput {
  runId: string
  bookId: string
}

export interface ApplyItemsInput {
  bookId: string
  proposalId: string
  itemIds: string[]
  expectedVersion: number
}

export interface ApplyItemsResult {
  results: Array<{ itemId: string; status: 'applied' | 'skipped' | 'conflict' | 'failed'; reason?: string }>
  applyId: string
  impactSet: string[]
  /** doc.version after apply — revert needs this as its expectedVersion. */
  newVersion: number
}

export interface ResolveProposalInput {
  bookId: string
  proposalId: string
  resolution: 'rejected' | 'cancelled'
  expectedVersion: number
}

export interface RevertProposalInput {
  bookId: string
  proposalId: string
  expectedVersion: number
}

export interface AcknowledgeImpactInput {
  bookId: string
  impactId: string
  expectedVersion: number
}

export interface AcknowledgeImpactsInput {
  bookId: string
  impactIds: string[]
  expectedVersion: number
}

// ── P8-2 S4 — Codex IPC types ────────────────────────────────────────────────
// Renderer-safe DTOs mirroring writing-core shapes (no @muses/writing-core
// import — the renderer consumes this file). The main handler adapts
// CodexStore.delete's { deleted; internalDangling } and
// checkCodexInternalIntegrity's string[] into these DTOs.

/** IPC-facing mirror of writing-core's CodexEntryVersionRef (renderer-safe). */
export interface CodexHistoryRef {
  id: string
  version: number
  updatedAt: string
  path: string
}

/** IPC-facing wrapper for checkCodexInternalIntegrity's dangling target ids. */
export interface CodexIntegrityReport {
  internalDangling: string[]
}

/** P9·CONTRACT: includes proposal lifecycle + batch apply. */
export type CodexChangeReason =
  | 'upsert'
  | 'delete'
  | 'proposal-pending'
  | 'proposal-accepted'
  | 'proposal-rejected'
  | 'batch'
  | 'archive'

export interface CodexChangedEvent {
  bookId: string
  /** Deduped changed entry ids (non-empty on emit). */
  changedIds: string[]
  reason: CodexChangeReason
}

/**
 * P9 proposal-review wire edit — explicit set/unset discriminant.
 * Do not encode unset as `value: undefined`.
 */
export type CodexProposalFieldEdit =
  | {
      intentIndex: number
      field: string
      edit: { kind: 'set'; value: unknown }
    }
  | {
      intentIndex: number
      field: string
      edit: { kind: 'unset' }
    }

/** One field path after three-way compare (review UI row). */
export interface CodexProposalFieldRow {
  intentIndex: number
  field: string
  base: unknown
  current: unknown
  proposed: unknown
  evidence: string
  outcome: 'apply' | 'noop' | 'conflict'
}

export interface CodexProposalReviewConflict {
  intentIndex: number
  field: string
  reason: string
  base: unknown
  current: unknown
  proposed: unknown
}

/** `codex-proposal:read` detail payload. */
export interface CodexProposalReviewDetail {
  proposal: CodexChangeProposal
  rows: CodexProposalFieldRow[]
  conflicts: CodexProposalReviewConflict[]
}

/** Accept / accept-edited / reject decision payload. */
export interface CodexProposalDecisionResult {
  outcome: 'applied' | 'noop' | 'conflict'
  proposal: CodexChangeProposal
  changedIds: string[]
  rows: CodexProposalFieldRow[]
  conflicts: CodexProposalReviewConflict[]
}

export type CodexProposalUpdatedReason = 'accept' | 'accept-edited' | 'reject'

export interface CodexProposalUpdatedEvent {
  bookId: string
  proposalId: string
  proposal: CodexChangeProposal
  reason: CodexProposalUpdatedReason
  changedIds: string[]
}

/** `event:outliner-complete` payload. `bookId` lets the renderer's per-book
 *  useOutlinerRun hook filter events from a different book's run. */
export interface OutlinerCompletePayload {
  runId: string
  bookId: string
  proposalId: string
}

/** `event:outliner-failed` payload. `reason` is 'cancelled' when a cancel
 *  triggered the try/finally termination path. `bookId` mirrors the complete
 *  payload so the per-book hook can filter identically. */
export interface OutlinerFailedPayload {
  runId: string
  bookId: string
  reason: string
}

export type EditorPromptDocumentTarget =
  | {
      target?: 'chapter'
      chapter: number
    }
  | {
      target: 'synopsis'
      draftIndex: number
      draftRevision: number
      synopsisVersion: number
      documentText: string
    }

export type EditorPromptAssembleInput = EditorPromptDocumentTarget & {
  bookId: string
  promptId?: string
  selection: string
  range?: { from: number; to: number }
  instruction?: string
  attach?: string[]
}

export type EditorPromptRunInput = EditorPromptAssembleInput & {
  modelOverride?: string
}

export type SynopsisCandidateDiscardGuard =
  | { schemaVersion: 2 }
  | { schemaVersion: 3; worksetBinding: SynopsisWorksetBinding }

export type OutlineNodePlanInput = Omit<OutlineNodePlan, 'id' | 'createdAt' | 'updatedAt'>

// ── Request channels (renderer → main, await for reply) ────────────────────

export interface IpcRequest {
  // existing
  'fs:scan-book':   { bookId: string }
  'fs:read-file':   {
    bookId: string
    relPath: string                                // project-relative inside bookRoot
    extract?: {                                    // OPTIONAL: JSON-parse + pull one field
      kind: 'bookbible-section'
      section:
        | 'storyFrame' | 'volumeMap'
        | 'roles' | 'bookRules' | 'pendingHooks'
    }
  }
  'fs:write-file':  {
    bookId: string
    relPath: string                                // must resolve inside bookRoot; chapter text.md only
    content: string                                // full UTF-8 chapter prose
  }
  'editor-prompt:assemble': EditorPromptAssembleInput
  'editor-prompt:run': EditorPromptRunInput
  'editor-prompt:stop': { streamId: string }
  'pipeline:status': void
  'settings:get-theme': void
  'settings:set-theme': { theme: Theme }
  'window:is-maximized': void

  // P1: providers
  'provider:list': void
  'provider:list-presets':  undefined
  'provider:add': ProviderProfile
  'provider:update':        { id: string; patch: Partial<ProviderProfile> }
  'provider:remove': { id: string }
  'provider:set-active': { id: string }
  'provider:set-enabled':   { id: string; enabled: boolean }
  'provider:add-model':     { providerId: string; model: ModelEntry }
  'provider:update-model':  { providerId: string; slug: string; patch: Partial<ModelEntry> }
  'provider:remove-model':  { providerId: string; slug: string }
  'provider:test': { providerId: string }
  'provider:test-draft':    ProviderProfile
  'provider:test-all':      undefined
  'provider:test-model':    { providerId: string; modelSlug: string }
  'provider:fetch-models':
    | { kind: 'persisted'; providerId: string }
    | { kind: 'draft'; profile: ProviderProfile }

  // P4-3: prompts
  'prompts:list':                  undefined
  'prompts:list-templates':        undefined
  'prompts:get':                   { id: string }
  'prompts:update':                { id: string; body: string; metaPatch?: Partial<Pick<PromptMeta, 'label' | 'desc' | 'group' | 'surface' | 'dispatch' | 'applyMode'>> }
  'prompts:add-custom':            { kind: 'role' | 'editor-preset'; label: string; body: string; role?: 'system' | 'plan' | 'sideChat'; desc?: string; group?: string; surface?: PromptSurface; dispatch?: 'rewrite' | 'compose'; applyMode?: PromptApplyMode }
  'prompts:delete-custom':         { id: string }
  'prompts:reset':                 { id: string }
  'prompts:read-revisions':        { promptId: string }
  'prompts:restore-revision':      { promptId: string; revision: number }
  'prompts:update-template-variables': { promptId: string; variables: PromptVariable[] }
  'prompts:set-role-binding':      { role: 'system' | 'plan' | 'sideChat'; promptId: string }
  'prompts:reveal-in-folder':      { id: string }

  // P4-4: skills
  'skills:list': void
  'skills:get': { name: string }
  'skills:update': {
    name: string
    body: string
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'label' | 'short' | 'description' | 'triggers' | 'tools'>>
  }
  'skills:add-custom': { name: string; label: string; short?: string; description: string; body: string; triggers?: string[]; tools?: string[] }
  'skills:delete-custom': { name: string }
  'skills:set-enabled': { name: string; enabled: boolean }
  'skills:reveal-in-folder': { name: string }

  // P1: books
  'book:list-recent': void
  'book:open': { path: string }
  'book:create': {
    path: string
    bookTitle: string
    genre: string
    platform: string
    targetChapters: number
    chapterWordCount: number
    synopsis?: string
    brief?: string
    foundationBriefRef?: FoundationBriefBookRef
    foundationContract?: import('@muses/writing-agents').FoundationContractV1
  }
  'book:get-current': void
  'book:close': void
  /** Explicit pre-Chapter-1 V1 → V2 foundation upgrade; archives one V1 draft. */
  'book:upgrade-foundation-v2': { bookId: string; sourceDraftIndex: number }

  // P8-4 S1: bookshelf
  'bookshelf:list': void
  'bookshelf:read': { entryId: string }
  'bookshelf:update-meta': {
    entryId: string
    patch: Partial<Pick<BookshelfStoreEntry, 'favorite' | 'tags' | 'coverAccent' | 'customCoverPath' | 'sortOrder'>>
  }
  'bookshelf:update-synopsis': {
    entryId: string
    synopsis: string
    expectedVersion: number
    intent?: 'author-save' | 'migration'
  }
  'bookshelf:read-synopsis-state': { entryId: string }
  'bookshelf:restore-synopsis': {
    entryId: string
    version: number
    expectedVersion: number
  }
  'bookshelf:accept-synopsis-proposal': {
    entryId: string
    proposalId: string
    expectedVersion: number
    allowRebase?: boolean
  }
  'bookshelf:remove': { entryId: string }
  'bookshelf:discover': { rootPath: string; maxDepth?: number; followSymlinks?: boolean }
  'bookshelf:import': { paths: string[] }

  // P8-4 S3b: prompt bindings (per-entry, keyed by entryId)
  'prompt-binding:list': void
  'prompt-binding:set': {
    entryId: string
    bookId: string
    enabledPromptIds: string[]
  }
  'prompt-binding:remove': { entryId: string }

  // P1: pipeline orchestrator
  'pipeline:begin-chapter-full-run': {
    chapter: number
    tag?: ChapterTagLite
    modelOverride?: ModelOverrideKey
    ignorePlan?: boolean
    /** Explicit 用旧计划 from the plan gate: honor the chapter's active
     *  plan even when its status is no longer approved (consumed/stale). */
    usePlan?: boolean
  }
  'pipeline:resolve-revise-gate': {
    runId: string
    /** Caller-sourced chapter for staged-resolve recovery identity. */
    chapter: number
    action: 'skip' | 'run' | 'revert' | 'revert-best'
    selectedIssueIds?: string[]
  }
  'pipeline:resolve-story-conflict': {
    runId: string
    warningId: string
    /** 'accept-new' records a pending ledger decision (committed on approve);
     *  'rewrite-chapter' injects a pre-checked user issue into the revise gate's
     *  picker (routed to the reviser like an audit issue when 运行 Revise runs).
     *  'revoke' removes a pending accept-new decision before approve.
     *  '两说待定' is front-end-only and does NOT use this channel. */
    action: 'accept-new' | 'rewrite-chapter' | 'revoke'
    /** Required when action==='rewrite-chapter': becomes the user issue's
     *  description (the 补写…过渡 text the reviser acts on). */
    instruction?: string
    note?: string
  }
  'pipeline:abort': { runId?: string } | undefined
  'pipeline:purge-staged-run': { runId: string }
  'pipeline:retry-staged-stage': { runId: string; chapter: number }
  'pipeline:resume-staged-run': { runId: string; chapter: number }
  'pipeline:takeover-staged-run': {
    chapter: number
    /** Current composer model pick. Takeover re-captures it (boss 2026-07-05:
     *  composer 选的就是导演) instead of silently inheriting the staged run's
     *  original override; absent → keep the original. */
    modelOverride?: ModelOverrideKey
  }
  'pipeline:release-staged-stage': { runId: string; chapter: number }
  'orchestrator:dispatch-agent': OrchestratorDispatchInput
  'chat:resolve-tool-call': { toolCallId: string; decision: 'approve' | 'decline'; editedArgs?: unknown }

  // P9 2B Oracle
  'oracle:parse-slash': { line: string }
  'oracle:consent-preview': import('@muses/writing-contracts').OracleInput
  'oracle:resolve-route': void
  // no oracle:run — session-backed pending consent only (#99269)
  'oracle:run-in-session': {
    sessionId: string
    input: import('@muses/writing-contracts').OracleInput
    userText: string
  }
  'oracle:cancel': { runId?: string }

  // P3-1: BookBible workshop
  'pipeline:bootstrap-architect-cycle': { bookId: string }
  'pipeline:stream-architect-cycle': { bookId: string; reviewFeedback?: string }
  'pipeline:revise-book-synopsis': {
    bookId: string
    draftIndex: number
    baseRevision: number
    /** Unsaved author edit used as the authoritative intent baseline for this run. */
    intentText?: string
    instruction?: string
  }
  'pipeline:retry-book-synopsis': {
    bookId: string
    draftIndex: number
  }
  'pipeline:save-author-synopsis': WorkshopSynopsisSaveInput
  'pipeline:discard-book-synopsis-candidates': {
    bookId: string
    draftIndex: number
    draftRevision: number
    guard: SynopsisCandidateDiscardGuard
  }
  'pipeline:resume-architect': { bookId: string; draftIndex: number }
  'pipeline:discard-generating-draft': { bookId: string; draftIndex: number }
  'pipeline:retry-architect': { bookId: string }
  'pipeline:save-manual-bookbible-edit': {
    bookId: string
    draftIndex?: number
    /** Legacy child-draft caller; kept during renderer migration. */
    fromDraftIndex?: number
    baseRevision?: number
    edited: BookBibleDraftEditableContent
    /** Revision label when committing (fork / manual save). */
    label?: string
    isAutoSave?: boolean
    clientSessionId?: string
    saveSeq?: number
    synopsisLane?: WorkingSynopsisLane
  }
  'pipeline:list-bible-revisions': { bookId: string }
  'pipeline:restore-bible-revision': { bookId: string; revision: number }
  'pipeline:request-revision-reaudit': {
    bookId: string
    draftIndex?: number
    revision?: number
    /** Legacy child-draft caller; kept during renderer migration. */
    childDraftIndex?: number
  }
  'pipeline:reaudit-draft': {
    bookId: string
    draftIndex: number
    revision?: number
    /**
     * `foundation` — always run a fresh FoundationReviewer pass on the exact
     * revision (no revision-relevance; does not require the base revision to
     * be audited). Used by “补全并审核” after saving a structured fix over an
     * unaudited needs_input primary.
     * Omitted / `auto` — preserve legacy routing: revisions with baseRevision
     * go through reAuditBookBibleRevision (relevance + foundation).
     */
    mode?: 'foundation' | 'auto'
  }
  'pipeline:set-bookbible-final': {
    bookId: string
    draftIndex: number
    revision?: number
    expectedSynopsisVersion: number
  }
  'pipeline:rename-bookbible-revision': {
    bookId: string
    draftIndex: number
    revision: number
    label: string
  }
  'pipeline:approve-bookbible-secret': {
    bookId: string
    draftIndex: number
    revision?: number
    entryId: string
    approved: boolean
  }
  'pipeline:purge-bookbible-revision': {
    bookId: string
    draftIndex: number
    revision: number
  }
  'pipeline:list-bookbible-drafts': { bookId: string }
  'pipeline:read-bookbible-draft': { bookId: string; draftIndex: number }
  'pipeline:read-working-sidecar': { bookId: string; draftIndex: number }
  'pipeline:discard-working-sidecar': { bookId: string; draftIndex: number }

  'pipeline:set-bookbible-marker-issue-state': {
    bookId: string
    draftIndex: number
    revision: number
    issueId: string
    state: MarkerIssueDismissalState
  }

  'pipeline:run-bookbible-marker': {
    bookId: string; draftIndex: number; revision: number
  }

  'pipeline:start-bookbible-revision-stream': {
    bookId: string
    draftIndex: number
    baseRevision: number
    /** V1 five-axis or V2 workshop sections (incl. codexEntries semantic revise). */
    section: WorkshopSectionId
    issueId: string
    /** Optional host-neutral user instruction; empty/omitted keeps issue semantics unchanged. */
    prompt?: string
  }

  'pipeline:start-bookbible-batch-revision': {
    bookId: string; draftIndex: number; baseRevision: number; issueIds: string[]
  }

  'pipeline:stop-bookbible-revision-stream': {
    bookId: string; sessionId?: string; batchId?: string
  }

  'pipeline:accept-bookbible-revision': {
    bookId: string; draftIndex: number; sessionId: string
  }

  // P1: native folder picker (used by NewBookWizard)
  'dialog:pick-folder': void
  'dialog:save-text-file': {
    content: string
    defaultName?: string
    filters?: Array<{ name: string; extensions: string[] }>
  }

  // Open external URLs in OS default browser (guard against ReactMarkdown
  // rendering <a href> elements that would otherwise navigate the
  // BrowserWindow away from the React app and destroy all state).
  // Main allowlists http://, https://, mailto: schemes; everything else
  // (file:, javascript:, etc.) is silently dropped with a warning.
  'shell:open-external': { url: string }

  // === NEW in P2-1 — Session lifecycle ===
  'session:list-scratch':     void
  'session:list-by-book':     { bookId: string }
  'session:create-scratch':   { title?: string }
  'session:create-in-book':   { bookId: string; title?: string }
  'session:read':             { id: string }
  'session:append-message':   { sessionId: string; text: string; metadata?: ChatMessageMetadata }
  'session:answer-question':  {
    sessionId: string
    messageId: string
    questionId: string
    revision: number
    response: AskQuestionResponse
  }
  'session:recover-foundation': {
    sessionId: string
    command:
      | { kind: 'restore'; recoveryId: string }
      | { kind: 'restart'; confirmed: true; expectedRecoveryId?: string }
  }
  'foundation:command': {
    sessionId: string
    command:
      | {
          kind: 'start'
          modelOverride?: ModelOverrideKey
          reasoningLevel?: ReasoningEffort
        }
      | { kind: 'pause' }
      | { kind: 'resume' }
      | { kind: 'restart'; confirmed: true }
      | {
          kind: 'toggle-lock'
          messageId: string
          questionId: string
          revision: number
          optionId: string
        }
      | {
          kind: 'reroll'
          messageId: string
          questionId: string
          revision: number
          tags: string[]
          note?: string
        }
      | {
          kind: 'update-fusion-draft'
          messageId: string
          questionId: string
          revision: number
          draft: FoundationFusionDraft
        }
      | {
          kind: 'generate-fusion'
          messageId: string
          questionId: string
          revision: number
          draft: FoundationFusionDraft
        }
      | { kind: 'mark-na'; anchorKey: FoundationAnchorKey }
      | { kind: 'revise-anchor'; anchorKey: FoundationAnchorKey }
      | { kind: 'ask-supplemental' }
      | { kind: 'revise-supplemental'; supplementalId: string }
      | { kind: 'set-brief-page'; page: number }
      | {
          kind: 'return-to-brief'
          messageId: string
          questionId: string
          revision: number
        }
      | ({ kind: 'generate-brief' } & Partial<FoundationLifecycleExpectation>)
      | ({ kind: 'confirm-brief' } & FoundationLifecycleExpectation)
      | ({ kind: 'carry-forward-brief' } & FoundationLifecycleExpectation)
      | ({
          kind: 'dispose-weak-link'
          weakLinkId: string
          disposition: 'revise' | 'accept_risk' | 'mark_non_blocking'
          note?: string
        } & FoundationLifecycleExpectation)
      | {
          kind: 'switch-model'
          modelOverride: ModelOverrideKey
          reasoningLevel?: ReasoningEffort
          confirmed: true
        }
  }
  'session:rewind-to':        { sessionId: string; messageId: string }
  'session:regenerate-last':  { sessionId: string }
  'session:edit-and-resend':  { sessionId: string; messageId: string; newContent: string; metadata?: ChatMessageMetadata }
  'session:set-active-version': { sessionId: string; versionGroupId: string; versionIndex: number }
  'session:rename':           { id: string; title: string }
  'session:delete':           { id: string }
  'session:adopt-to-book':    {
    sessionId: string
    bookCreate: IpcRequest['book:create']
    expectedBriefId?: string
    basisFingerprint?: string
    expectedBasisRevision?: number
    expectedConfirmationId?: string
    idempotencyKey?: string
  }
  'session:stop-chat':        { sessionId: string }
  'session:toggle-pin':       { id: string }
  'session:clear-messages':   { sessionId: string }

  // === P5-5 / P9 2A — OAuth ===
  'oauth:start':              { providerId: string }
  'oauth:status':             Record<string, never>
  'oauth:cancel':             Record<string, never>
  'oauth:submit-code':        { code: string }
  'oauth:list-accounts':      { providerId?: string }
  'oauth:rename-account':     { ref: string; label: string }
  'oauth:select-account':     { providerId: string; ref: string }
  'oauth:delete-account':     { providerId: string; ref: string }

  // === NEW in P2-1 — UI state ===
  'ui-state:read':            { scope: ScopeRef }
  'ui-state:write':           { scope: ScopeRef; state: Partial<UiState> }

  // === NEW in P6-1 — Routing ===
  'routing:get':              void
  'routing:set':              RouterConfig

  // P6-3a: run archive reads
  'runs:list':                void
  'runs:read':                { runId: string; bookId?: string }
  'drafts:read-attempt':      { bookId: string; chapter: number; attemptId: string }

  // Gate-state persistence Ship 2: unsubmitted gate UI drafts
  'gate-draft:read':          { runId: string }
  'gate-draft:save':          { runId: string; draft: GateDraftPayload }
  'gate-draft:clear':         { runId: string }

  // Editor audit comments
  'audit:read-chapter':       { bookId: string; chapter: number }
  'audit:resolve-issue':      { bookId: string; chapter: number; issueId: string; resolved: boolean }

  // P7-2-ad: Continuity Audit Gate
  'continuity:get-config':    void
  'continuity:set-config':    { intervalChapters: number }
  'continuity:get-state':     void
  'continuity:resolve-interval-suggestion': {
    suggestionId: string
    action: 'accept' | 'dismiss'
  }
  'continuity:run-now':       void
  'continuity:resolve-gate':  {
    runId: string
    /** Caller-sourced chapter for staged-resolve recovery identity. */
    chapter: number
    action:
      | 'accept-issue'
      | 'revoke-issue'
      | 'accept-all-warn'
      | 'skip-once'
      | 'retry'
      | 'approve'
      | 'delegate-to-reviser'
      | 'revoke-delegation'
    issueId?: string
    note?: string
    reason?: string
  }
  'continuity:resolve-sidecar': {
    action: 'confirm' | 'override-unavailable'
    token?: CandidateToken
  }
  'continuity:apply-rule-patch': { patchId: string }
  'continuity:reject-rule-patch': { patchId: string }

  // P8-1 Fix C — batch fetch of Kanban prose previews. Renderer sends
  // every written chapter nodeId in one call; main resolves bookRoot
  // server-side and reads text.md/draft.md, returning a dict keyed by
  // nodeId. Nodes with no resolvable source / non-chapter type are
  // simply omitted from the response.
  'outline:chapter-previews': {
    bookId: string
    nodeIds: string[]
    /**
     * Default 140. 0 = no truncation (full chapter body, for the Kanban
     * card's scroll region). Counted by Unicode code point, not bytes.
     */
    maxChars?: number
  }
  'outline:snapshotNode': { bookId: string; nodeId: string; expectedVersion: number }
  'outline:nodeHistory': { bookId: string; nodeId: string }
  'outline:restoreNode': { bookId: string; nodeId: string; snapshotVersion: number; expectedVersion: number }
  'outline:readSnapshot': { bookId: string; nodeId: string; snapshotVersion: number }
  'outline:generate-plan': {
    bookId: string
    nodeId: string
    chapter?: number
    baseVersion: number
    brief?: string
    pregenerated?: OutlineNodePlanInput
  }
  'outline:abort-generate-plan': { bookId: string }
  'outline:acknowledge-impacts': AcknowledgeImpactsInput

  // P8-2 S4: Codex CRUD + integrity
  'codex:list': { bookId: string }
  'codex:read': { bookId: string; id: string }
  /** OCC: expectedVersion null = create; number = full-field replace of the version the caller read. Required on the wire (no silent coalesce). */
  'codex:upsert': { bookId: string; entry: CodexEntryInput; expectedVersion: number | null }
  /** OCC: expectedVersion is the version the caller actually read. Required. */
  'codex:delete': { bookId: string; id: string; expectedVersion: number }
  'codex:history': { bookId: string; id: string }
  'codex:integrity': { bookId: string }

  // P9 proposal review — renderer may list/read/decide; never upsert from renderer
  'codex-proposal:list': { bookId: string; status?: CodexChangeProposal['status'] }
  'codex-proposal:read': { bookId: string; proposalId: string }
  'codex-proposal:accept': { bookId: string; proposalId: string }
  'codex-proposal:accept-edited': {
    bookId: string
    proposalId: string
    edits: CodexProposalFieldEdit[]
  }
  'codex-proposal:reject': { bookId: string; proposalId: string; reason?: string }

  // P8-3 S3: anchored edit proposals
  'edit-proposal:create': {
    bookId: string
    id?: string
    target: EditProposalTarget
    baseRef?: EditBaseRef
    segments: Array<{
      id?: string
      anchor: EditAnchor
      newText: string
      reason?: string
      diffPreview?: string
    }>
    createdAt?: string
  }
  'edit-proposal:list': { bookId: string; target?: EditProposalTarget }
  'edit-proposal:read': { bookId: string; proposalId: string }
  'edit-proposal:resolve': {
    bookId: string
    proposalId: string
    resolution: 'rejected' | 'cancelled'
    itemIds?: string[]
    reason?: string
  }
  'edit-proposal:apply-items': {
    bookId: string
    proposalId: string
    itemIds: string[]
    expectedOutlineVersion?: number
  }
  'edit-proposal:revert-item': {
    bookId: string
    proposalId: string
    itemId: string
    expectedOutlineVersion?: number
  }

  // ── live-runs contract ──
  'live-runs:list': Record<string, never>
  'live-runs:command': { runId: string; command: LiveRunCommand }
}

// ── Response channels (matched 1:1 to requests) ────────────────────────────

export interface IpcResponse {
  // existing
  'fs:scan-book':   BookFileSnapshot
  'fs:read-file':   {
    relPath: string
    content: string                                // UTF-8; head of file if truncated
    truncated: boolean                             // true if source file > 2MB
  }
  'fs:write-file':  { relPath: string; bytesWritten: number; savedAt: string; contentVersion?: number }
  'editor-prompt:assemble': {
    system: string
    user: string
    matchedCharacters: Array<{ id: string; name: string; role: string }>
  }
  'editor-prompt:run': { streamId: string }
  'editor-prompt:stop': void
  'pipeline:status': PipelineStatus
  'settings:get-theme': Theme
  'settings:set-theme': void
  'window:is-maximized': boolean

  // P1: providers
  'provider:list': ProviderProfile[]         // apiKey field redacted to '***'
  'provider:list-presets':  PresetProvider[]
  'provider:add': ProviderProfile
  'provider:update':        ProviderProfile
  'provider:remove': void
  'provider:set-active': void
  'provider:set-enabled':   void
  'provider:add-model':     ProviderProfile
  'provider:update-model':  ProviderProfile
  'provider:remove-model':  ProviderProfile
  'provider:test': ProviderTestResult
  'provider:test-draft':    ProviderTestResult
  'provider:test-all':      Record<string, ProviderTestResult>
  'provider:test-model':    ProviderTestResult
  'provider:fetch-models': ProviderFetchModelsResponse

  // P4-3: prompts
  'prompts:list':                  { prompts: Prompt[]; roleBindings: RoleBindings }
  'prompts:list-templates':        { prompts: PromptTemplate[]; roleBindings: RoleBindings }
  'prompts:get':                   Prompt
  'prompts:update':                Prompt
  'prompts:add-custom':            Prompt
  'prompts:delete-custom':         void
  'prompts:reset':                 Prompt
  'prompts:read-revisions':        PromptRevision[]
  'prompts:restore-revision':      Prompt
  'prompts:update-template-variables': PromptTemplate
  'prompts:set-role-binding':      RoleBindings
  'prompts:reveal-in-folder':      void

  // P4-4: skills
  'skills:list': SkillListItem[]
  'skills:get': Skill
  'skills:update': Skill
  'skills:add-custom': Skill
  'skills:delete-custom': void
  'skills:set-enabled': Skill
  'skills:reveal-in-folder': void

  // P1: books
  'book:list-recent': BookSummary[]
  'book:open': BookSummary
  'book:create': BookSummary
  'book:get-current': BookSummary | null
  'book:close': void
  'book:upgrade-foundation-v2': { draftIndex: number; summary: BookSummary }

  // P8-4 S1: bookshelf
  'bookshelf:list': BookshelfEntry[]
  'bookshelf:read': BookshelfStoreEntry | null
  'bookshelf:update-meta': BookshelfEntry
  'bookshelf:update-synopsis': BookshelfEntry
  'bookshelf:read-synopsis-state': SynopsisStateView
  'bookshelf:restore-synopsis': BookshelfEntry
  'bookshelf:accept-synopsis-proposal': BookshelfEntry
  'bookshelf:remove': void
  'bookshelf:discover': BookshelfDiscoveryCandidate[]
  'bookshelf:import': BookshelfImportResponse

  // P8-4 S3b: prompt bindings
  'prompt-binding:list': Array<{ entryId: string; bookId: string; enabledPromptIds: string[]; updatedAt: string }>
  'prompt-binding:set': { entryId: string; bookId: string; enabledPromptIds: string[]; updatedAt: string }
  'prompt-binding:remove': void

  // P1: pipeline orchestrator
  'pipeline:begin-chapter-full-run': { runId: string }
  'pipeline:resolve-revise-gate': void
  'pipeline:resolve-story-conflict': {
    /** Current pending accept-new decisions after this call, so the renderer
     *  can sync the "已选" state without an optimistic-only guess. */
    pendingDecisions: ReadonlyArray<{ warningId: string; action: 'accept-new' }>
  }
  'pipeline:abort': void
  'pipeline:purge-staged-run': { purgedRefs: number }
  'pipeline:retry-staged-stage': { runId: string; stage: string; nextAttempt: number }
  'pipeline:resume-staged-run': { runId: string; stage: string; attempt: number; degraded: boolean }
  'pipeline:takeover-staged-run': {
    runId: string
    phase: string
    gateSurface?: unknown
    attempt: number
    degraded: boolean
  }
  'pipeline:release-staged-stage': { runId: string; stage: string; productRef: string }
  'orchestrator:dispatch-agent': OrchestratorDispatchResult
  'chat:resolve-tool-call':
    | { ok: true }
    | { ok: false; error: 'unknown_or_stale_toolCallId' | string }

  // P9 2B Oracle
  'oracle:parse-slash':
    | { ok: true; input: import('@muses/writing-contracts').OracleInput }
    | { ok: false; error: string }
  'oracle:consent-preview': {
    track: string
    agentCount: number
    quotaWarning: string
    summary: string
  }
  'oracle:resolve-route':
    | {
        ok: true
        kind: string
        providerId: string
        modelSlug: string
        rail: string
        oauthAccountRef?: string
      }
    | { ok: false; error: string }
  'oracle:run-in-session':
    | {
        ok: true
        artifact: import('@muses/writing-contracts').OracleReportArtifact
        reportHeadline: string
        toolCallId: string
        messageId: string
        runId: string
      }
    | {
        ok: false
        error: string
        code: string
        consent?: 'decline' | 'pending'
      }
  'oracle:cancel':
    | { ok: true; aborted: number; runId?: string }
    | { ok: false; error: string }

  // P3-1: BookBible workshop
  'pipeline:bootstrap-architect-cycle': { draftIndex: number }
  'pipeline:stream-architect-cycle': { draftIndex: number }
  'pipeline:revise-book-synopsis': SynopsisCandidateGenerationView
  'pipeline:retry-book-synopsis': SynopsisCandidateGenerationView
  'pipeline:save-author-synopsis': WorkshopSynopsisSaveResult
  'pipeline:discard-book-synopsis-candidates': void
  'pipeline:resume-architect': { draftIndex: number }
  'pipeline:discard-generating-draft': void
  'pipeline:retry-architect': { draftIndex: number }
  'pipeline:save-manual-bookbible-edit': {
    draftIndex: number
    revision: number
    /** Sequence of a retained Synopsis-only sidecar rebased after Bible commit. */
    retainedSidecarSaveSeq?: number
  }
  'pipeline:list-bible-revisions': BibleSnapshotRef[]
  'pipeline:restore-bible-revision': { revision: number }
  'pipeline:request-revision-reaudit': void
  'pipeline:reaudit-draft': void
  'pipeline:set-bookbible-final': BookBibleFinalizationResult
  'pipeline:rename-bookbible-revision': { ok: true }
  'pipeline:approve-bookbible-secret': { ok: true }
  'pipeline:purge-bookbible-revision': { ok: true; activeRevision: number }
  'pipeline:list-bookbible-drafts': BookBibleDraftIndex
  'pipeline:read-bookbible-draft': BookBibleDraftWithDiff | null
  'pipeline:read-working-sidecar': WorkingSidecar | null
  'pipeline:discard-working-sidecar': void
  'pipeline:set-bookbible-marker-issue-state': void

  'pipeline:run-bookbible-marker': {
    issueCount: number
    markerStatus: 'complete' | 'failed' | 'retryable'
  }
  'pipeline:start-bookbible-revision-stream': {
    sessionId: string
    baselineRevision: string
    /** Canonical owner, including when an existing section session is reused. */
    issueId: string
    /**
     * Session phase snapshot so a fresh renderer can reconstruct UI without
     * relying on event rebroadcast timing (zombie-session recovery).
     */
    status: BookBibleRevisionPhase
    /** Current scratch/candidate text for the section. */
    candidate: string
    /** Diff projection of originalText → candidate for overlay reconstruction. */
    changes: SectionRevisionChange[]
    /** Last emitted operation index; the next event must be exactly +1. */
    lastOpIndex: number
    reason?: string
  }
  'pipeline:start-bookbible-batch-revision': { batchId: string }
  'pipeline:stop-bookbible-revision-stream': void
  'pipeline:accept-bookbible-revision':
    | { ok: true; content: string; rebased: boolean; saveSeq: number }
    | {
        ok: false
        code: 'format_needs_input' | 'format_invalid'
        message: string
        formatReport: BookBibleFormatReport
      }

  // P1: native folder picker
  'dialog:pick-folder': { path: string | null }
  'dialog:save-text-file': { path: string | null }

  // Shell open external — fire-and-forget; resolves once the OS has been asked to open.
  'shell:open-external': void
  'outline:acknowledge-impacts': OutlineDocument
  'outline:snapshotNode': SnapshotRef
  'outline:nodeHistory': SnapshotRef[]
  'outline:restoreNode': OutlineDocument
  'outline:readSnapshot': OutlineSnapshotPayload | null
  'outline:generate-plan':
    | { outcome: 'applied'; doc: OutlineDocument }
    | { outcome: 'stale-base'; plan: OutlineNodePlanInput; currentVersion: number }
    | { outcome: 'no-active-book' }
    | { outcome: 'needs-book-bible' }
    | { outcome: 'needs-pipeline-chapter' }
    | { outcome: 'chapter-conflict' }
    | { outcome: 'chapter-mismatch' }
    | { outcome: 'aborted' }
  'outline:abort-generate-plan': { ok: boolean }

  // P8-2 S4: Codex CRUD + integrity
  'codex:list': CodexEntry[]
  'codex:read': CodexEntry | null
  'codex:upsert': CodexEntry
  'codex:delete': { deleted: boolean; report: CodexIntegrityReport }
  'codex:history': CodexHistoryRef[]
  'codex:integrity': CodexIntegrityReport

  // P9 proposal review
  'codex-proposal:list': CodexChangeProposal[]
  'codex-proposal:read': CodexProposalReviewDetail | null
  'codex-proposal:accept': CodexProposalDecisionResult
  'codex-proposal:accept-edited': CodexProposalDecisionResult
  'codex-proposal:reject': CodexProposalDecisionResult

  // P8-3 S3: anchored edit proposals
  'edit-proposal:create': EditProposal
  'edit-proposal:list': EditProposal[]
  'edit-proposal:read': EditProposal | null
  'edit-proposal:resolve': EditProposal
  'edit-proposal:apply-items': EditProposal
  'edit-proposal:revert-item': EditProposal

  // === NEW in P2-1 — Session lifecycle ===
  'session:list-scratch':     SessionRef[]
  'session:list-by-book':     SessionRef[]
  'session:create-scratch':   SessionRef
  'session:create-in-book':   SessionRef
  'session:read':             Session
  'session:append-message':   { userMsg: ChatMessage; assistantMsg: ChatMessage }
  'session:answer-question':  Session
  'session:recover-foundation': Session
  'foundation:command':       Session
  'session:rewind-to':        SessionRef
  'session:regenerate-last':  { assistantMsg: ChatMessage }
  'session:edit-and-resend':  { editedMsg: ChatMessage; assistantMsg: ChatMessage }
  'session:set-active-version': SessionRef
  'session:rename':           SessionRef
  'session:delete':           void
  'session:adopt-to-book':    { book: BookSummary; sessionId: string }
  'session:stop-chat':        { ok: boolean; reason?: 'no-active-stream' }
  'session:toggle-pin':       SessionRef
  'session:clear-messages':   SessionRef

  // === P5-5 / P9 2A — OAuth ===
  'oauth:start':              { ok: true } | { ok: false; error: 'oauth-in-progress' | 'cancelled' | 'timeout' | 'pi-ai-error'; message?: string }
  'oauth:status':             { active: false } | { active: true; providerId: string; startedAt: string; currentMessage: string }
  'oauth:cancel':             { ok: true }
  'oauth:submit-code':        { ok: true } | { ok: false; error: 'no-pending' | 'no-active-flow' }
  'oauth:list-accounts':      { accounts: OauthAccountSummary[] }
  'oauth:rename-account':     { account: OauthAccountSummary }
  'oauth:select-account':     { ok: true } | { ok: false; error: 'not-found' | 'invalid' | 'provider-mismatch'; message?: string }
  'oauth:delete-account':     { ok: true; disconnected: boolean } | { ok: false; error: 'not-found'; message?: string }

  // === NEW in P2-1 — UI state ===
  'ui-state:read':            UiState
  'ui-state:write':           void

  // === NEW in P6-1 — Routing ===
  'routing:get':              RouterConfig
  'routing:set':              { ok: true }

  // P6-3a: run archive reads
  'runs:list':                RunIndexEntry[]
  'runs:read':                { meta: RunMeta; events: RunArchiveEvent[] }
  'drafts:read-attempt':      DraftAttemptReadResult

  'gate-draft:read':          GateDraftPayload | null
  'gate-draft:save':          { ok: boolean }
  'gate-draft:clear':         { ok: boolean }

  // Editor audit comments
  'audit:read-chapter':       { report: AuditReport | null; resolvedIds: string[] }
  'audit:resolve-issue':      { resolvedIds: string[] }

  // P7-2-ad: Continuity Audit Gate
  'continuity:get-config':    { intervalChapters: number }
  'continuity:set-config':    { ok: true }
  'continuity:get-state':     ContinuityAuditRuntimeOverview
  'continuity:resolve-interval-suggestion': ContinuityAuditRuntimeOverview
  'continuity:run-now':       unknown
  'continuity:resolve-gate':  void
  'continuity:resolve-sidecar': ContinuityAuditRuntimeOverview
  'continuity:apply-rule-patch': ContinuityAuditRuntimeOverview
  'continuity:reject-rule-patch': ContinuityAuditRuntimeOverview

  // P8-1 Fix C — Kanban prose preview batch fetch response.
  'outline:chapter-previews': {
    previews: Record<string, ChapterPreview>
  }

  // ── live-runs contract ──
  'live-runs:list': { snapshotVersion: number; runs: LiveRun[] }
  'live-runs:command': LiveRunCommandResult
}

export type IpcChannel = keyof IpcRequest

// ── One-way events from main → renderer ────────────────────────────────────
// Current bridge in main/ipc/event-bridge.ts only forwards EventBus.onAny()
// as 'event:muses'. 'event:log' is sent from main/ipc/logs-tail.ts. The new
// P1 events below are emitted by the pipeline orchestrator directly via
// webContents.send (see main/ipc/pipeline-handlers.ts).

export interface RendererEvents {
  'event:bookshelf-updated': undefined
  /** Canonical Outline V2 document changed outside direct outline IPC (for
   * example, a Composer planner tool completed and persisted a plan). */
  'outline:changed': OutlineDocument
  // existing
  'event:muses': MusesEvent
  'event:log': LogLine
  'window:maximized-change': boolean
  'event:skills-changed': void
  'event:node-snapshot': { bookId: string; nodeId: string; reason: 'snapshot' | 'restore' }

  // P7-2-ad: Continuity Audit Gate
  'event:continuity-audit-gate': {
    runId: string
    chapter: number
    phase: string
    pending: unknown
    delegatedContinuityIssueIds?: string[]
    lengthValidation?: PipelineLengthValidationSnapshot
  }

  // P1
  'event:pipeline-phase': {
    runId: string
    phase: string                            // PipelinePhase as string
    chapter: number | null
    seq?: number
  }
  'event:pipeline-stage-exited': {
    runId: string
    stage: string
    seq: number
  }
  'event:composer-context': {
    runId: string
    sources: Array<{ kind: 'chapter' | 'note' | 'archive' | 'style'; label: string }>
  }
  'event:gate-auto-approved':
    | {
        runId: string
        gate: 'chapter-proposal'
        chapter: number
        storyConflictWarnings: ReadonlyArray<StoryConflictWarning>
        riskBrief: RiskBrief
      }
    | {
        runId: string
        gate: 'plan' | 'consolidation' | 'book-bible'
        chapter: number
        storyConflictWarnings?: ReadonlyArray<StoryConflictWarning>
        riskBrief?: RiskBrief
      }
  'event:revise-gate-pending': {
    runId: string
    chapter: number
    auditReport: AuditGateSummary
    reviseIssues: ReviseIssueDigest[]
    suggestedReviseMode: 'spot-fix' | 'tighten' | 'rewrite' | 'instruct'
    storyConflictWarnings: ReadonlyArray<StoryConflictWarning>
    pendingDecisions?: ReadonlyArray<{ warningId: string; action: 'accept-new' }>
    riskBrief: RiskBrief
    continuitySettled: boolean
    /** Explicit per-run action advertisement. Older archived payloads omit it. */
    availableActions?: Array<'run' | 'revert' | 'revert-best' | 'skip'>
    lengthValidation?: PipelineLengthValidationSnapshot
    continuityPatchGuard?: {
      status: 'passed' | 'unresolved'
      unresolved: Array<{ issueId: string; reason: string; detail: string }>
    }
    /**
     * Whether a continuity audit is due when this chapter reaches the decision
     * point. The renderer holds the NAK StoryConflict cards when an audit is
     * due (the audit becomes the sole authority); see story-conflict-visibility.
     */
    continuityAuditDue: boolean
    /**
     * Component 5 v4: 小CA state at gate time (normal chapters only).
     * "fresh" — deterministic ledger check ran against the current round's
     * merged extraction; "pending" — round-1 background chain still running;
     * "degraded" — chain failed/timed out, gate released via the escape
     * hatch (accept routes through the checkpoint repair lane). Absent on
     * 大CA chapters (extraction post-released) and on pre-v4 payloads.
     * Renderer may ignore (UI 留白拍板 2026-06-12).
     */
    smallCa?: {
      status: 'fresh' | 'pending' | 'degraded'
      conflicts: number
    }
  }
  'event:run-error': {
    runId: string
    phase: string
    message: string
    retriable: boolean
  }
  'event:run-completed': {
    runId: string
    chapter: number
    chapterPath: string
    durationMs: number
    totalTokens: { prompt: number; completion: number }
    totalCostUsd: number
  }
  'event:run-ended': {
    runId: string
    kind: ActiveRunKind
    terminated: 'completed' | 'aborted' | 'errored' | 'staged' | 'purged'
  }
  'event:run-staged': {
    runId: string
    chapter: number
    seq?: number
    /** Wall-clock epoch ms of the staging (incident modal time column). */
    at?: number
  } & RunStagedInfo
  'event:staged-outline-claimed': {
    runId: string
    chapter: number
  }
  'event:run-purged': {
    runId: string
    chapter: number
    purgedRefs: number
  }
  'event:stage-retry-started': {
    runId: string
    chapter: number
    seq?: number
    stage: string
    previousAttempt: number
    nextAttempt: number
  }
  'event:stage-resume-started': {
    runId: string
    chapter: number
    seq?: number
    stage: string
    attempt: number
    degraded: boolean
  }
  'event:stage-released': {
    runId: string
    chapter: number
    stage: string
    attempt: number
    reason: string
    productRef: string
  }
  'event:chapter-saved': {
    chapter: number
    path: string
  }
  'event:bookbible-draft-created': {
    bookId: string
    index: number
  }
  'event:bookbible-draft-audited': {
    bookId: string
    index: number
    passed: boolean
    totalScore: number
    /** P2-8: present only for request-revision-reaudit; fresh audits omit. */
    revisionRelevancePassed?: boolean
  }
  'event:bookbible-final-set': {
    bookId: string
    index: number
  }
  'event:bookbible-live-edited': {
    bookId: string
    revision: number
  }
  'event:edit-proposal-updated': {
    bookId: string
    proposalId: string
    proposal: EditProposal
    reason: 'create' | 'resolve' | 'apply' | 'revert' | 'rebase'
  }
  'event:codex-proposal-updated': CodexProposalUpdatedEvent
  'event:bookbible-draft-deleted': {
    bookId: string
    index: number
  }
  'event:bookbible-section-completed': {
    bookId: string
    index: number
    field: WorkshopSectionId
    /** Canonical section text at complete time — renderer merges before openDraft refresh. */
    content: string
  }
  /**
   * Mid-section streaming progress. Emitted while a section is still being
   * generated, so the Draft Viewer can grow field by field instead of jumping
   * a whole section at a time. Semantic checkpoints (Story Frame fields) are
   * unthrottled; plain buffer updates ride the same 5s throttle as the disk
   * write. Always followed by `event:bookbible-section-completed`, whose
   * canonical content supersedes anything delivered here.
   */
  'event:bookbible-section-progress': {
    bookId: string
    index: number
    field: WorkshopSectionId
    /** Readable partial text accumulated so far — never canonical. */
    buffer: string
    /** Present when the update came from a settled Story Frame field. */
    target?: {
      section: 'story_frame'
      cardId: string
      field: string
    }
  }
  /**
   * Book-bible run phase transition. Architect start is already implied by the
   * run itself; this marks the hand-off to foundation review, which otherwise
   * has no signal of its own (draft-created fires at architect start,
   * draft-audited fires after review finishes).
   */
  'event:bookbible-run-stage': {
    runId: string
    bookId: string
    stage: 'synopsis' | 'reviewing'
  }
  /** Durable Synopsis state changed; payload is safe to render verbatim. */
  'event:bookbible-synopsis-status': {
    bookId: string
    index: number
    state: SynopsisGenerationState
  }
  /** A revision was renamed or purged — the picker must re-read the draft. */
  'event:bookbible-revisions-changed': {
    bookId: string
    index: number
    activeRevision: number
  }
  'event:bookbible-marker-updated': {
    bookId: string
    draftIndex: number
    revision: number
    issueCount: number
    status: 'complete' | 'failed' | 'retryable'
  }
  /** @deprecated D2R uses validated operation events as revision truth. */
  'event:bookbible-revision-delta': {
    streamId: string
    batchId?: string
    issueId: string
    section: EditableField
    delta: string
    charIndex: number
  }
  'event:bookbible-revision-operation': {
    sessionId: string
    issueId: string
    section: WorkshopSectionId
    opIndex: number
    operation: BookBibleRevisionOperation
    changes: SectionRevisionChange[]
  }
  'event:bookbible-revision-done': {
    sessionId: string
    issueId: string
    section: WorkshopSectionId
    baselineRevision: string
    status: Exclude<BookBibleRevisionPhase, 'running'>
    reason?: string
  }

  // Books / providers mutated — empty payload, consumers refetch list+current.
  // useBook / useProviders subscribe so multi-instance consumers stay in sync
  // (previously each hook instance held independent state and only refreshed
  // when its owner called refresh()).
  'event:book-changed':       null
  'event:provider-changed':   void
  'event:book-files-changed': {
    bookId: string
    paths: string[]                                // changed paths (relative to bookRoot)
                                                   // empty array = caller should full rescan
  }
  'event:prompts-changed':         void

  // === NEW in P2-1 — Session events ===
  'event:session-created':    { ref: SessionRef }
  'event:session-updated':    { id: string; ref: SessionRef }
  'event:session-deleted':    { id: string; scope: SessionScope; bookId: string | null }
  // RESERVED — not emitted in P2-1. Reserved for future streaming transport.
  'event:chat-streaming': {
    sessionId: string
    messageId: string
    kind: 'text' | 'thinking'
    delta: string
  }
  'event:chat-streaming-done': {
    sessionId: string
    messageId: string
    ok: boolean
    error?: string   // 'aborted' on user stop; LLM error message on failure
  }
  // Ship 5 layer-1: a thinking-only attempt died mid-stream and is being
  // retried — drop the trailing thinking run for this message's buffer
  // (main persists the same truncation via patchPendingAssistantSegments).
  'event:chat-streaming-rollback': {
    sessionId: string
    messageId: string
  }
  'event:chat-token-update':  { sessionId: string; messageId: string; tokens: { prompt: number; completion: number } }
  'event:tool-call-proposal': {
    sessionId: string
    messageId: string
    toolCallId: string
    agent: 'planner' | 'auditor' | 'orchestrator' | 'oracle'
    summary: string
    args: unknown
    /** Ship 2: set on auto-created consent-free read-tool proposals (compact card). */
    readonly?: true
  }
  'event:tool-call-state': {
    sessionId: string
    messageId: string
    toolCallId: string
    state: 'pending' | 'running' | 'done' | 'declined'
    resultText?: string
    items?: ToolCallChecklistItem[]
    /** Durable Oracle report artifact (never reverse-parse resultText). */
    artifact?: import('@muses/writing-contracts').OracleReportArtifact
    /** Identity-addressed cancel for concurrent Oracle runs (#98946 A). */
    runId?: string
  }
  'event:editor-stream': {
    streamId: string
    delta: string
  }
  'event:editor-stream-done': {
    streamId: string
    ok: boolean
    error?: string
    errorKind?: 'provider' | 'output-guard' | 'stale-binding' | 'aborted'
  }

  // ── Pipeline streaming (P6-3a) ───────────────────────────────
  'event:pipeline-stream': {
    runId: string
    stage: string
    agent: string
    kind: 'text' | 'thinking'
    delta: string
    seq: number
  }
  'event:pipeline-edit-op': {
    runId: string
    stage: 'revising'
    agent: 'reviser'
    attemptId: string
    attempt: number
    opId: string
    seq: number
    state: 'proposed' | 'running' | 'applied' | 'failed' | 'skipped'
    tool:
      | 'replace_range'
      | 'insert'
      | 'delete'
      | 'finish_revision'
      | 'write_field'
      | 'insert_list_item'
      | 'delete_list_item'
    issueIds: string[]
    summary: string
    range?: {
      baselineRevision: string
      charStart: number
      charEnd: number
      lineStart?: number
      lineEnd?: number
    }
    oldSnippet?: string
    newSnippet?: string
    stats?: { added: number; removed: number }
    error?: { code: string; message: string }
  }
  'event:pipeline-draft-attempt': {
    runId: string
    chapter: number
    attemptId: string
    seq: number
    parentAttemptId?: string
    revision?: string
    parentRevision?: string
    agent: 'writer' | 'reviser' | 'user' | 'importer'
    stage: 'writing' | 'revising' | 'manual-edit' | 'import'
    status: 'working' | 'committed' | 'failed' | 'aborted'
    issueIds: string[]
    reason?: string
    causeCategory?: 'cancelled' | 'tool-fail' | 'provider-error' | 'stage-error'
  }
  'event:pipeline-stream-done': {
    runId: string
    ok: boolean
    error?: string
  }
  'event:pipeline-audit-report': {
    runId: string
    report: AuditReport
    attemptId?: string
    seq?: number
  }

  // P5-5 / P9 2A — OAuth progress (discriminated phases)
  'event:oauth-progress':     OauthProgressEvent

  // === NEW in P6-1 — Routing ===
  'event:routing-updated':    RouterConfig

  // P7-2-ad: Continuity Audit Gate
  'event:continuity-config-updated': { intervalChapters: number }

  // P8-2 S4: Codex store changed (upsert/delete/proposal/batch/archive). bookId lets the
  // per-book useCodex hook filter events from a different book.
  'event:codex-changed': CodexChangedEvent

  // ── live-runs contract ──
  'event:live-runs-changed': {
    version: number
  } & (
    | { kind: 'upsert'; run: LiveRun }
    | { kind: 'remove'; id: string }
  )
}

/** Composite staged gate surface when continuity + revise coexist at awaiting_decisions. */
export type CoexistingGateSurface = {
  kind: 'coexisting-gates'
  reviseGate: RendererEvents['event:revise-gate-pending']
  continuityGate: RendererEvents['event:continuity-audit-gate']
  continuitySettled: boolean
}

export type {
  LiveRun,
  LiveRunBase,
  LiveRunType,
  LiveRunStatus,
  LiveRunBlockReason,
  LiveRunSnapshot,
  LiveRunPatch,
  LiveRunDelta,
  LiveRunCommand,
  LiveRunCommandResult,
  LiveRunDTO,
} from './live-run-types'

