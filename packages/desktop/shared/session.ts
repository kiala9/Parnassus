/**
 * Cross-process types for the chat session layer (P2).
 *
 * Storage:
 *   - Book-scoped sessions:    <bookRoot>/.swarm/sessions/<id>.json
 *   - Scratch sessions:        ~/.parnassus/scratch-sessions/<id>.json
 *   - Per-book ui-state:       <bookRoot>/.swarm/ui-state.json
 *   - Scratch ui-state:        ~/.parnassus/scratch-ui-state.json
 */

export type SessionScope = 'scratch' | 'book'

export type ReasoningEffort =
  | 'default'
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

/**
 * Composite key encoding (providerId, modelSlug) into one string for IPC
 * transport. Uses `::` as delimiter because provider-prefixed model slugs
 * can contain `/` (e.g. `provider/model-name`).
 *
 * Parse with the first occurrence of `::` (provider ids never contain `::`).
 */
export type ModelOverrideKey = `${string}::${string}`

export interface ChatMessageMetadata {
  modelOverride?: ModelOverrideKey
  reasoningLevel?: ReasoningEffort
  /** Written on assistant messages: "providerId::modelSlug" of the model that produced this response. */
  respondedModel?: ModelOverrideKey
  /** P6-2-③ Path B: editor selections sent into the chat from the editor. */
  attachments?: EditorAttach[]
}

/**
 * An editor selection forwarded into a chat turn (P6-2-③ "compose" dispatch).
 * Carries the selected prose plus the ② assembled context so the chat agent can
 * locate and discuss it.
 */
export interface EditorAttach {
  kind: 'editor'
  selection: string
  context: string
  bookId: string
  chapter: number
  range?: { from: number; to: number }
  promptLabel?: string
}

/**
 * Hardcoded prompt variants. Real text lives in main/sessions/system-prompts.ts;
 * sessions store only the key so prompt wording can change without migrating data.
 */
export type SystemPromptKey = 'scratch-brainstorm' | 'book-revision'

export type ToolCallSegmentState = 'pending' | 'running' | 'done' | 'declined'

export interface AskQuestionOption {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly consequence?: string
  readonly slotId?: string
}

export const FOUNDATION_FUSION_STRATEGIES = {
  free: {
    label: '自由融合',
    structure: '不预设关系 · 自由组合',
    hint: '不预设关系结构，仅生成三张有区分度的融合方案',
    prompt: '不预设主从、递进、并行或闭环等固定关系结构；仅基于给定来源自由组合，三张候选必须有明确区分度，不得只是同一方案换措辞。',
  },
  dominant: {
    label: '主从嫁接',
    structure: 'A 核心 · B/C 提供变量',
    hint: 'A 固定为核心规则，B / C 只提供变量、执行方式或代价',
    prompt: 'A 必须是唯一核心规则；B / C 只能提供变量、执行方式或代价。',
  },
  staged: {
    label: '阶段递进',
    structure: 'A → B → C / 终局',
    hint: '把来源拆成前期、中期与终局的升级顺序',
    prompt: '按 A → B → C 的顺序构造阶段升级；双案时由 A 进入 B 后完成收束。',
  },
  parallel: {
    label: '并行分工',
    structure: '二至三线并行生效',
    hint: '让来源分别处理不同对象、场景或权限层级',
    prompt: '让各来源负责不同对象、场景或权限层级，并明确它们的交汇点。',
  },
  causal: {
    label: '因果闭环',
    structure: 'A → B → C → A',
    hint: '让来源依次触发，并把最后一环的代价回灌 A',
    prompt: '让来源依次触发，并让最后一环的代价或结果回灌 A，形成可追踪闭环。',
  },
} as const

export type FoundationFusionStrategy = keyof typeof FOUNDATION_FUSION_STRATEGIES

export interface FoundationFusionDraft {
  readonly sourceOptionIds: string[]
  readonly strategy: FoundationFusionStrategy
  readonly instruction?: string
}

export interface FoundationFusionCandidate extends Omit<AskQuestionOption, 'consequence'> {
  readonly structureLabel: string
  readonly consequence: string
}

export interface FoundationFusionGeneration {
  readonly generation: number
  readonly inputFingerprint: string
  readonly sourceOptions: AskQuestionOption[]
  readonly strategy: FoundationFusionStrategy
  readonly instruction?: string
  readonly candidates: FoundationFusionCandidate[]
  /**
   * Candidates carried forward by pin can outlive the Recipe that created them.
   * Keep their original provenance so selecting one never attributes it to a
   * later source order or strategy.
   */
  readonly candidateProvenance?: Record<string, FoundationFusionProvenance>
  readonly lockedCandidateIds?: string[]
  readonly stale: boolean
}

export interface FoundationFusionState {
  readonly draft: FoundationFusionDraft
  readonly generation?: FoundationFusionGeneration
}

export interface FoundationFusionProvenance {
  readonly generation: number
  readonly sourceOptions: AskQuestionOption[]
  readonly strategy: FoundationFusionStrategy
  readonly instruction?: string
}

export type AskQuestionResponse =
  | { readonly kind: 'option'; readonly optionId: string; readonly note?: string }
  | { readonly kind: 'freeform'; readonly text: string }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'cancelled' }

export type AskQuestionSegmentState =
  | 'waiting'
  | 'answered'
  | 'skipped'
  | 'cancelled'
  | 'error'

export interface AskQuestionSegment {
  readonly kind: 'askQuestion'
  readonly toolCallId: string
  readonly questionId: string
  readonly interviewId?: string
  readonly anchorKey?: FoundationAnchorKey
  readonly question: string
  readonly options: AskQuestionOption[]
  readonly progress?: { readonly current: number; readonly total: number; readonly label?: string }
  readonly allowFreeform: boolean
  readonly allowSkip: boolean
  readonly allowCancel: boolean
  readonly revision: number
  readonly state: AskQuestionSegmentState
  readonly lockedOptionIds?: string[]
  readonly rerollCount?: number
  readonly foundationFusion?: FoundationFusionState
  readonly response?: AskQuestionResponse
  readonly error?: string
}

export interface ToolCallChecklistItem {
  readonly label: string
  /** 'failed' is additive (TBO Ship3 B7): a chapter whose dispatch threw for a
   *  non-user-abort reason (including the per-chapter timeout). A user abort
   *  keeps un-run chapters 'pending' — an un-run chapter is not a failure. */
  readonly state: 'pending' | 'doing' | 'done' | 'failed'
  /** Transcript link: the synthetic planning run recorded for this chapter
   *  (planner only, set once the chapter's outline is staged). Clicking the
   *  item opens this run in the right-sidebar transcript (PlanCards). */
  readonly runId?: string
  readonly chapter?: number
  /** Film-frame caption (TBO Ship3 B7), dual-purpose by state:
   *  done → the staged outline's goal line; failed → the short error line. */
  readonly detail?: string
}

export type ChatSegment =
  | { kind: 'text';     text: string }
  | {
      kind: 'thinking'
      text: string
      /**
       * Ship 2: short derived label (see shared/segment-reducer.ts
       * deriveThinkingTitle). Optional — legacy persisted thinking segments
       * have no title and must load unchanged.
       */
      title?: string
    }
  | AskQuestionSegment
  | {
      kind: 'toolCall'
      toolCallId: string
      agent: 'planner' | 'auditor' | 'orchestrator' | 'oracle'
      summary: string
      args: unknown
      state: ToolCallSegmentState
      /**
       * Ship 2: auto-created segment for a consent-free read tool (readBible,
       * readChapter, …). Renders as a compact auto-done card — no consent
       * buttons. Absent on consent-gated dispatches.
       */
      readonly?: true
      items?: ToolCallChecklistItem[]
      resultText?: string
      /**
       * Structured Oracle artifact — never reverse-parse from resultText.
       * Typed as OracleReportArtifact shape (kind + report).
       */
      artifact?: import('@muses/writing-contracts').OracleReportArtifact
      /** Oracle (or other long-running) cancel identity — published while running. */
      runId?: string
    }

export const FOUNDATION_ANCHOR_KEYS = [
  'premise_hook',
  'protagonist_core',
  'conflict_mechanism',
  'win_loss_conditions',
  'irreversible_cost',
  'long_term_opponent',
  'escalation_engine',
  'emotional_promise',
] as const

export type FoundationAnchorKey = typeof FOUNDATION_ANCHOR_KEYS[number]

export type FoundationAnchorStatus =
  | 'unanswered'
  | 'answered'
  | 'custom'
  | 'skipped'
  | 'na'
  | 'needs_review'

export interface FoundationAnchorDecision {
  readonly key: FoundationAnchorKey
  readonly label: string
  readonly status: FoundationAnchorStatus
  readonly option?: AskQuestionOption
  readonly customText?: string
  readonly reason?: string
  readonly fusion?: FoundationFusionProvenance
  readonly reviewReason?: string
  readonly updatedAt?: string
}

export type FoundationSupplementalStatus = 'answered' | 'custom' | 'skipped'

/**
 * Append-only decision created when the author explicitly asks Grill for one
 * more question after the fixed eight-anchor pass. Supplemental decisions are
 * deliberately not FoundationAnchorKey values: they enrich the ledger without
 * changing the eight-axis readiness contract.
 */
export interface FoundationSupplementalDecision {
  readonly id: string
  readonly question: string
  readonly status: FoundationSupplementalStatus
  readonly option?: AskQuestionOption
  readonly customText?: string
  readonly reason?: string
  readonly fusion?: FoundationFusionProvenance
  readonly createdAt: string
  readonly updatedAt: string
}

export interface FoundationUsageTotals {
  readonly calls: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly costUsd?: number
  readonly costReportedCalls: number
  readonly cacheReadTokens?: number
  readonly cacheReadReportedCalls: number
  readonly cacheWriteTokens?: number
  readonly cacheWriteReportedCalls: number
}

export interface FoundationUsageLineage {
  readonly id: string
  readonly providerId: string
  readonly modelSlug: string
  readonly usage: FoundationUsageTotals
  readonly createdAt: string
}

export type FoundationEvidenceKind =
  | 'source_message'
  | 'question'
  | 'card'
  | 'fusion_recipe'
  | 'fusion_card'
  | 'decision'
  | 'comment'
  | 'brief'

export type FoundationEvidenceAuthority =
  | 'author'
  | 'author_confirmed'
  | 'model_proposal'
  | 'derived'

export interface FoundationEvidenceArtifact {
  readonly artifactId: string
  readonly sequence: number
  readonly kind: FoundationEvidenceKind
  readonly revision: number
  readonly contentHash: string
  readonly capturedAt: string
  readonly parentRefs: string[]
  readonly authority: FoundationEvidenceAuthority
  readonly content: string
  readonly title?: string
  readonly anchorKey?: FoundationAnchorKey
  readonly questionId?: string
  readonly optionId?: string
  readonly sourceMessageId?: string
  readonly supersedes?: string
}

export interface FoundationEvidenceArchiveV1 {
  readonly version: 1
  readonly completeness: 'complete' | 'legacy_partial'
  readonly artifacts: FoundationEvidenceArtifact[]
  readonly nextSequence: number
}

export interface FoundationEvidenceRef {
  readonly artifactId: string
  readonly revision: number
  readonly contentHash: string
  readonly excerptHash: string
  readonly excerptSnapshot?: string
}

export type FoundationCommentResolutionStatus =
  | 'self_contained'
  | 'grounded'
  | 'unresolved'

export interface FoundationCommentResolution {
  readonly commentId: string
  readonly commentHash: string
  /** Hash of the selected decision snapshot this interpretation was grounded against. */
  readonly decisionHash?: string
  readonly authorCommentRaw: string
  readonly status: FoundationCommentResolutionStatus
  readonly interpretation?: string
  readonly canonicalSupplement?: string
  readonly evidenceRefs: FoundationEvidenceRef[]
  readonly unresolvedReason?: string
  readonly resolvedAt: string
  readonly model: {
    readonly providerId: string
    readonly modelSlug: string
    readonly cacheLineageId: string
  }
}

export type FoundationDecisionRef =
  | { readonly kind: 'anchor'; readonly key: FoundationAnchorKey }
  | { readonly kind: 'supplemental'; readonly id: string }

export interface DerivedClaim {
  readonly text: string
  readonly decisionRefs: FoundationDecisionRef[]
}

export type FoundationWeakLinkDisposition =
  | 'revise'
  | 'accept_risk'
  | 'mark_non_blocking'

export interface FoundationWeakLink {
  readonly id: string
  readonly kind:
    | 'contradiction'
    | 'unsupported_bridge'
    | 'serialization_gap'
    | 'terminal_gap'
  readonly statement: string
  readonly decisionRefs: FoundationDecisionRef[]
  readonly severity: 'watch' | 'blocking'
  readonly missingInformation?: string | undefined
}

export interface FoundationSynthesisV1 {
  readonly projectDefinition: DerivedClaim
  readonly coherenceClaims: DerivedClaim[]
  readonly serializationLogic: {
    readonly repeatableLoop: DerivedClaim
    readonly escalationPath: DerivedClaim
    readonly oppositionPressure?: DerivedClaim | undefined
    readonly costPropagation?: DerivedClaim | undefined
  }
  readonly terminalPromise: DerivedClaim
  readonly weakLinks: FoundationWeakLink[]
}

export interface FoundationBriefAnchor {
  readonly key: FoundationAnchorKey
  readonly label: string
  readonly status: 'answered' | 'custom' | 'na'
  readonly value: string
  readonly reason?: string
  readonly fusion?: FoundationFusionProvenance
  readonly commentResolution?: FoundationCommentResolution
}

export interface FoundationBriefSupplemental {
  readonly id: string
  readonly question: string
  readonly status: FoundationSupplementalStatus
  readonly value: string
  readonly reason?: string
  readonly fusion?: FoundationFusionProvenance
  readonly commentResolution?: FoundationCommentResolution
}

export interface FoundationBriefV1 {
  readonly version: 1 | 2
  readonly createdAt: string
  readonly sourceSummary: string
  readonly narrativeSummary: string
  readonly anchors: FoundationBriefAnchor[]
  readonly supplementalQuestions?: FoundationBriefSupplemental[]
  readonly negativePreferences: string[]
  readonly unresolved: FoundationAnchorKey[]
  readonly briefId?: string
  readonly revision?: number
  readonly basisFingerprint?: string
  readonly reviewState?: 'ready' | 'needs_review'
  readonly unresolvedCommentIds?: string[]
}

export interface FoundationBriefV2 extends FoundationBriefV1 {
  readonly version: 2
  readonly briefId: string
  readonly revision: number
  readonly basisFingerprint: string
  readonly reviewState: 'ready' | 'needs_review'
  readonly unresolvedCommentIds: string[]
}

export interface FoundationBriefAnchorV3 {
  readonly key: FoundationAnchorKey
  readonly label: string
  readonly status: 'answered' | 'custom' | 'na'
  readonly option?: AskQuestionOption
  readonly customText?: string
  readonly fusion?: FoundationFusionProvenance
  readonly commentResolution?: FoundationCommentResolution
}

export interface FoundationBriefSupplementalV3 {
  readonly id: string
  readonly question: string
  readonly status: FoundationSupplementalStatus
  readonly option?: AskQuestionOption
  readonly customText?: string
  readonly fusion?: FoundationFusionProvenance
  readonly commentResolution?: FoundationCommentResolution
}

export interface FoundationBriefV3 {
  readonly version: 3
  readonly createdAt: string
  readonly briefId: string
  readonly revision: number
  readonly basisFingerprint: string
  readonly reviewState: 'ready' | 'needs_review'
  readonly unresolvedCommentIds: string[]
  readonly anchors: FoundationBriefAnchorV3[]
  readonly supplementalQuestions?: FoundationBriefSupplementalV3[]
  readonly negativePreferences: string[]
  readonly unresolved: FoundationAnchorKey[]
  readonly synthesis: FoundationSynthesisV1
}

export type FoundationBrief = FoundationBriefV1 | FoundationBriefV3

export function isFoundationBriefV3(
  brief: FoundationBrief,
): brief is FoundationBriefV3 {
  return brief.version === 3
}

export type FoundationBriefRevision = FoundationBriefV2 | FoundationBriefV3

export const FOUNDATION_BASIS_COMPONENT_KEYS = [
  'messages',
  'activeVersions',
  'anchors',
  'supplemental',
  'comments',
  'fusion',
  'negativePreferences',
  'readinessConflicts',
  'model',
] as const

/**
 * Persisted sentinel for a basis component that did not exist in an older
 * checkpoint. Producers and validators must share this value: it is neither a
 * content hash nor permission to accept arbitrary strings.
 */
export const FOUNDATION_BASIS_HASH_UNKNOWN = 'legacy-unknown' as const

export type FoundationBasisComponentKey = typeof FOUNDATION_BASIS_COMPONENT_KEYS[number]

/**
 * Older persisted V1 snapshots predate the `readinessConflicts` component.
 * New snapshots always write it, while this optional shape keeps legacy JSON
 * readable long enough for normalization to install its `legacy-unknown`
 * sentinel and force a safe reconciliation.
 */
export type FoundationBasisComponentsV1 =
  & Record<Exclude<FoundationBasisComponentKey, 'readinessConflicts'>, string>
  & Partial<Record<'readinessConflicts', string>>

export interface FoundationBasisSnapshotV1 {
  readonly version: 1
  readonly revision: number
  readonly fingerprint: string
  readonly capturedAt: string
  readonly components: FoundationBasisComponentsV1
}

export interface FoundationBasisChangeV1 {
  readonly id: string
  readonly component: FoundationBasisComponentKey | 'legacy'
  readonly label: string
  readonly previousHash?: string
  readonly currentHash: string
}

export interface FoundationBriefRefV1 {
  readonly briefId: string
  readonly revision: number
  readonly contentHash: string
}

export interface FoundationWeakLinkDispositionV1 {
  readonly version: 1
  readonly briefRef: FoundationBriefRefV1
  readonly weakLinkId: string
  readonly disposition: FoundationWeakLinkDisposition
  readonly note?: string
  readonly disposedAt: string
}

export interface FoundationBriefArtifactV1 {
  readonly version: 1
  readonly ref: FoundationBriefRefV1
  readonly createdAt: string
  readonly generatedAgainstFingerprint: string
  readonly generatedAgainst?: FoundationBasisSnapshotV1
  readonly legacyVerification?: 'verified' | 'unverified'
  readonly brief: FoundationBrief
}

export type FoundationBriefConfirmationMode =
  | 'confirm_generated'
  | 'carry_forward'
  | 'legacy_import'

export interface FoundationBriefConfirmationV1 {
  readonly version: 1
  readonly confirmationId: string
  readonly briefRef: FoundationBriefRefV1
  readonly confirmedAgainst: FoundationBasisSnapshotV1
  readonly confirmedAt: string
  readonly mode: FoundationBriefConfirmationMode
  readonly acknowledgedChangeIds: string[]
}

export interface FoundationBriefConfirmationReceiptV1 {
  readonly operationId: string
  readonly confirmationId: string
  readonly briefRef: FoundationBriefRefV1
  readonly basisRevision: number
  readonly basisFingerprint: string
  readonly previousConfirmationId: string | null
}

export type FoundationBriefOperationV1 =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'generating'
      readonly operationId: string
      readonly expectedBasisFingerprint: string
      readonly startedAt: string
    }
  | {
      readonly kind: 'failed'
      readonly message: string
      readonly failedAt: string
    }

export type FoundationCommentGateV1 =
  | { readonly kind: 'clear'; readonly commentIds: string[] }
  | { readonly kind: 'needs_resolution'; readonly commentIds: string[] }
  | { readonly kind: 'unresolved'; readonly commentIds: string[] }

export type FoundationWeakLinkGateV1 =
  | { readonly kind: 'clear'; readonly weakLinkIds: string[] }
  | { readonly kind: 'needs_disposition'; readonly weakLinkIds: string[] }

export interface FoundationBriefLifecycleViewV1 {
  readonly phase: 'none' | 'candidate' | 'confirmed'
  readonly freshness: 'none' | 'unconfirmed' | 'fresh' | 'stale'
  readonly candidateState: 'none' | 'ready' | 'stale'
  readonly adoptable: boolean
  readonly commentGate: FoundationCommentGateV1
  readonly weakLinkGate: FoundationWeakLinkGateV1
  readonly staleChanges: FoundationBasisChangeV1[]
  readonly confirmedBriefRef?: FoundationBriefRefV1
  readonly candidateBriefRef?: FoundationBriefRefV1
  readonly displayBriefRef?: FoundationBriefRefV1
  readonly activeConfirmation?: FoundationBriefConfirmationV1
}

export interface FoundationBriefLifecycleV1 {
  readonly version: 1
  readonly liveBasis: FoundationBasisSnapshotV1
  readonly artifacts: FoundationBriefArtifactV1[]
  readonly candidateRef?: FoundationBriefRefV1
  readonly confirmations: FoundationBriefConfirmationV1[]
  readonly weakLinkDispositions: FoundationWeakLinkDispositionV1[]
  readonly activeConfirmationId?: string
  /** Durable idempotency receipt for the most recent confirm/carry command. */
  readonly lastConfirmationOperation?: FoundationBriefConfirmationReceiptV1
  readonly operation: FoundationBriefOperationV1
  readonly view: FoundationBriefLifecycleViewV1
}

/**
 * Durable routing intent for the active Foundation interaction.
 *
 * Older session JSON omits this field and is interpreted as `explore`.
 * A Brief revision is deliberately a one-anchor detour. Once that anchor is
 * answered, Main returns to `brief_review` without spending another model
 * call. The author can revise more anchors and refresh the Brief once.
 */
export type FoundationInteractionMode =
  | { readonly kind: 'explore' }
  | {
      readonly kind: 'brief_review'
      readonly briefCreatedAt: string
      readonly pendingAnchorKeys: FoundationAnchorKey[]
    }
  | {
      readonly kind: 'brief_revision'
      readonly anchorKey: FoundationAnchorKey
      readonly briefCreatedAt: string
      /** Revisions already made since the saved Brief was generated. */
      readonly pendingAnchorKeys?: FoundationAnchorKey[]
      /** Restored when the author leaves this revision without submitting. */
      readonly returnStatus?: Exclude<FoundationAnchorStatus, 'needs_review'>
    }
  | {
      readonly kind: 'supplemental_question'
      /** Existing item id when reopening a supplemental decision. */
      readonly supplementalId?: string
      /** Preserve an already-stale Brief review while the question is open. */
      readonly briefCreatedAt?: string
      readonly pendingAnchorKeys?: FoundationAnchorKey[]
    }

export interface FoundationInterviewV1 {
  readonly version: 1 | 2 | 3
  readonly id: string
  readonly status: 'active' | 'paused' | 'ready' | 'confirmed' | 'error'
  readonly sourceSnapshot: string
  readonly sourceHash: string
  readonly sourceMessageIds: string[]
  readonly model: {
    readonly providerId: string
    readonly modelSlug: string
    readonly reasoningLevel?: ReasoningEffort
  }
  readonly cacheLineageId: string
  readonly anchors: Record<FoundationAnchorKey, FoundationAnchorDecision>
  readonly supplementalQuestions?: FoundationSupplementalDecision[]
  /** Zero-based ledger page, persisted so revision round-trips restore context. */
  readonly briefPage?: number
  readonly negativePreferences: string[]
  readonly usage: FoundationUsageTotals
  readonly usageLineages: FoundationUsageLineage[]
  readonly interactionMode?: FoundationInteractionMode
  readonly currentQuestion?: {
    readonly messageId: string
    readonly questionId: string
    readonly revision: number
  }
  readonly readinessRationale?: string
  readonly readinessConflicts?: string[]
  /**
   * V3 only promotes readiness conflicts into its derived review layer when
   * they were generated from the canonical ledger rather than raw source
   * material. Older sessions deliberately omit this marker.
   */
  readonly readinessConflictsBasis?: 'canonical_ledger'
  readonly briefDraft?: FoundationBrief
  readonly confirmedBrief?: FoundationBrief
  readonly evidenceArchive?: FoundationEvidenceArchiveV1
  readonly briefHistory?: FoundationBriefRevision[]
  readonly briefLifecycle?: FoundationBriefLifecycleV1
  readonly error?: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface FoundationInterviewV2 extends FoundationInterviewV1 {
  readonly version: 2
  readonly evidenceArchive: FoundationEvidenceArchiveV1
  readonly briefDraft?: FoundationBriefV2
  readonly confirmedBrief?: FoundationBriefV2
  readonly briefHistory: FoundationBriefV2[]
}

export interface FoundationInterviewV3 extends Omit<
  FoundationInterviewV1,
  'version' | 'evidenceArchive' | 'briefHistory' | 'briefLifecycle'
> {
  readonly version: 3
  readonly evidenceArchive: FoundationEvidenceArchiveV1
  readonly briefHistory: FoundationBriefRevision[]
  readonly briefLifecycle: FoundationBriefLifecycleV1
}

export interface ChatMessage {
  /** genId('msg') */
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  /** ISO timestamp */
  createdAt: string
  /** Populated for assistant messages when the underlying client returns usage info. */
  tokens?: { prompt: number; completion: number }
  /**
   * Per-message cost (USD float). Populated by `finalizePendingAssistant`
   * when the underlying provider reports `usage.cost.total`. Undefined when
   * legacy sessions persisted before P5-1 are loaded, or when a custom
   * OpenAI-compat backend omits the cost block. NEVER `0` as a sentinel
   * for missing — `0` means mock or zero-priced model and renders as
   * `$0.0000`. Surfaced in Message chip, TranscriptDivision per-row, and
   * (indirectly via LlmCallEvent fan-out on the MusesEvent bus)
   * LogsDivision rows (P5-4).
   */
  cost?: number
  /**
   * Passive per-message selection metadata. P5-5 writes this for UI/state
   * continuity; P5-6 owns route consumption.
   */
  metadata?: ChatMessageMetadata
  /** Shared by assistant sibling versions created by retry. */
  versionGroupId?: string
  /** Zero-based index within versionGroupId. */
  versionIndex?: number

  // === P5-3 additions ===
  /** Assistant time-ordered segments (text + thinking interleaved). Absent on legacy messages — render falls back to `content` as single text segment. */
  segments?: ChatSegment[]
  /** true between beginPendingAssistant and finalizePendingAssistant. */
  pending?: boolean
  /** Partial because user pressed stop. */
  aborted?: boolean
  /** Partial because stream threw (network / LLM error msg). */
  error?: string
  /**
   * Ship 3: terminal finish state of the completed turn — written ONLY when
   * the turn was not fully ok (`length` = truncated by the provider's max
   * tokens; `degraded` = completed via a fallback/degraded path, stopReason
   * carries the machine cause when known). A plain ok turn writes nothing.
   */
  finish?: { status: 'degraded' | 'length'; stopReason?: string }
  /**
   * Ship 3: stamped when an orphan `pending: true` message (the process died
   * mid-stream, so no finalize ever landed) is normalized at read time to
   * `pending: false, aborted: true`. Distinguishes crash-recovered partials
   * from user-stopped aborts (`aborted` alone).
   */
  recovered?: true
}

export interface FoundationRecoveryStateV1 {
  readonly version: 1
  readonly reason: 'validation_failed'
  readonly quarantinedAt: string
  /**
   * `verified` means Main has an immutable, digest-checked recovery envelope.
   * `unavailable` keeps the session read-only until the author explicitly
   * restarts Foundation, so an ordinary chat write cannot destroy the raw data.
   */
  readonly backupStatus: 'verified' | 'unavailable'
  readonly recoveryId?: string
}

export interface SessionEvent {
  /** genId('evt') */
  id: string
  type: 'user-message' | 'assistant-message' | 'llm-call' | 'error'
  /** ISO timestamp */
  at: string
  /** Pointer to a ChatMessage.id in the same session (when applicable). */
  refMessageId?: string
  detail?: {
    model?: string
    latencyMs?: number
    tokens?: { prompt: number; completion: number }
    cost?: number
    errorMessage?: string
  }
}

export interface Session {
  /** genId('session') */
  id: string
  /** Default 'untitled'; auto-derived from first user message in main. */
  title: string
  /**
   * Auto-title ownership flag (Ship 1 — 自动标题).
   * - true: title is the machine placeholder from deriveTitle(); the one-shot
   *   auto-title call may overwrite it.
   * - false: title is locked — renamed manually or already replaced by the
   *   one-shot auto title. The machine must never overwrite it again.
   * - absent: legacy session (or explicit creation title); the auto-title
   *   pipeline never touches it.
   */
  titleAuto?: boolean
  /** null iff scope === 'scratch'. */
  bookId: string | null
  scope: SessionScope
  systemPromptKey: SystemPromptKey
  /** ISO. */
  createdAt: string
  /** ISO. Updated on every mutation. */
  updatedAt: string
  messages: ChatMessage[]
  events: SessionEvent[]
  /** groupId -> active versionIndex for assistant sibling versions. */
  activeVersionByGroup?: Record<string, number>
  /** Scratch-only persisted Ask/Grill checkpoint. Optional for legacy sessions. */
  foundationInterview?: FoundationInterviewV1
  /** Main-owned quarantine identity. Never contains or accepts a filesystem path. */
  foundationRecovery?: FoundationRecoveryStateV1
  /** Foundation subtree was quarantined while the Scratch transcript remained readable. */
  foundationRecoveryError?: string
  pinned?: boolean
}

/**
 * Lightweight session pointer for list endpoints + sidebar / tab strip rendering.
 * Excludes messages and events to keep payloads small.
 */
export interface SessionRef {
  id: string
  title: string
  scope: SessionScope
  bookId: string | null
  updatedAt: string
  messageCount: number
  pinned?: boolean
}

/**
 * Per-scope UI state. Stored at <bookRoot>/.swarm/ui-state.json (per book)
 * or ~/.parnassus/scratch-ui-state.json (global scratch).
 *
 * P3-2 adds `editorTabs` slice. Optional for backward-compat with pre-P3-2
 * ui-state.json files: legacy files load with editorTabs === undefined,
 * which the renderer hook treats as no open editor tabs.
 */
export interface UiState {
  /** Session ids in tab-strip order. */
  openTabs: string[]
  /** null when openTabs is empty or no tab focused. */
  activeTabId: string | null
  /** P3-2: persisted editor (right-sidebar Editor division) tabs per scope. */
  editorTabs?: {
    openFiles: Array<{ id: string; relPath: string; title?: string }>
    activeFileId: string | null
  }
}

/**
 * Discriminated scope identifier used by ui-state IPC and renderer hooks.
 */
export type ScopeRef = { kind: 'scratch' } | { kind: 'book'; bookId: string }

/** Default UiState shape returned when no file exists yet. */
export const EMPTY_UI_STATE: UiState = { openTabs: [], activeTabId: null }
