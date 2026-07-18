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
  | { kind: 'thinking'; text: string }
  | {
      kind: 'toolCall'
      toolCallId: string
      agent: 'planner' | 'auditor' | 'orchestrator' | 'oracle'
      summary: string
      args: unknown
      state: ToolCallSegmentState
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
