import { contextBridge, ipcRenderer } from 'electron'
import type {
  AuditGateSummary,
  BookSummary,
  ChapterTagLite,
  IpcRequest,
  IpcResponse,
  LogLine,
  ModelEntry,
  PipelineStatus,
  PresetProvider,
  ProviderProfile,
  ProviderTestResult,
  RendererEvents,
  Theme,
  // ── P8-1 Ship 3: outline proposal lifecycle (renderer-safe; no writing-core)
  AcknowledgeImpactInput,
  AcknowledgeImpactsInput,
  ApplyItemsInput,
  ApplyItemsResult,
  CancelOutlinerInput,
  OutlinerCompletePayload,
  OutlinerFailedPayload,
  OutlinerRunInput,
  OutlinerRunResult,
  RevertProposalInput,
  ResolveProposalInput,
  LiveRun,
  LiveRunCommand,
  // ── P8-2 S4: codex lifecycle
  CodexChangedEvent,
  CodexHistoryRef,
  CodexIntegrityReport,
  // ── P9 proposal review
  CodexProposalUpdatedEvent,
} from '../shared/ipc-contract'
import type { ChatMessageMetadata, Session, SessionRef, UiState } from '../shared/session'
import type {
  CandidateToken,
  CodexEntry,
  CodexEntryInput,
  MusesEvent,
  OutlineDocument,
  RouterConfig,
  ScratchpadDocument,
} from '@muses/writing-contracts'

// Per-channel listener cap. Node's EventEmitter defaults to 10, which we
// blow past with even a modest tab/hook count (use-session subscribes
// per session, plus 4 sidebar hooks all share the same renderer
// EventEmitter). Hitting the cap emits noisy MaxListenersExceeded
// warnings even when every subscriber cleans up correctly — the warning
// fires on the high-water mark, not on leaks. Raise the ceiling so the
// console stays useful; a real leak would still grow unbounded.
ipcRenderer.setMaxListeners(64)

function subscribe<K extends keyof RendererEvents>(
  channel: K,
  cb: (payload: RendererEvents[K]) => void,
): () => void {
  const handler = (_: unknown, payload: RendererEvents[K]) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

type ScratchpadChangedPayload = {
  bookId: string
  doc: ScratchpadDocument
}

const api = {
  window: {
    minimize: (): void => ipcRenderer.send('window:minimize'),
    maximize: (): void => ipcRenderer.send('window:maximize'),
    close: (): void => ipcRenderer.send('window:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChange: (cb: (maximized: boolean) => void): (() => void) =>
      subscribe('window:maximized-change', cb),
  },
  pipeline: {
    status: (): Promise<PipelineStatus> => ipcRenderer.invoke('pipeline:status'),
    beginChapterFullRun: (
      input: IpcRequest['pipeline:begin-chapter-full-run'],
    ): Promise<{ runId: string }> =>
      ipcRenderer.invoke('pipeline:begin-chapter-full-run', input),
    resolveReviseGate: (
      input: IpcRequest['pipeline:resolve-revise-gate'],
    ): Promise<void> =>
      ipcRenderer.invoke('pipeline:resolve-revise-gate', input),
    resolveStoryConflict: (
      input: IpcRequest['pipeline:resolve-story-conflict'],
    ): Promise<IpcResponse['pipeline:resolve-story-conflict']> =>
      ipcRenderer.invoke('pipeline:resolve-story-conflict', input),
    abort: (input?: { runId?: string }): Promise<void> =>
      ipcRenderer.invoke('pipeline:abort', input),
    purgeStagedRun: (
      runId: string,
    ): Promise<IpcResponse['pipeline:purge-staged-run']> =>
      ipcRenderer.invoke('pipeline:purge-staged-run', {
        runId,
      } satisfies IpcRequest['pipeline:purge-staged-run']),
    retryStagedStage: (
      runId: string,
      chapter: number,
    ): Promise<IpcResponse['pipeline:retry-staged-stage']> =>
      ipcRenderer.invoke('pipeline:retry-staged-stage', {
        runId,
        chapter,
      } satisfies IpcRequest['pipeline:retry-staged-stage']),
    resumeStagedRun: (
      runId: string,
      chapter: number,
    ): Promise<IpcResponse['pipeline:resume-staged-run']> =>
      ipcRenderer.invoke('pipeline:resume-staged-run', {
        runId,
        chapter,
      } satisfies IpcRequest['pipeline:resume-staged-run']),
    takeoverStagedRun: (
      chapter: number,
      modelOverride?: IpcRequest['pipeline:takeover-staged-run']['modelOverride'],
    ): Promise<IpcResponse['pipeline:takeover-staged-run']> =>
      ipcRenderer.invoke('pipeline:takeover-staged-run', {
        chapter,
        ...(modelOverride !== undefined ? { modelOverride } : {}),
      } satisfies IpcRequest['pipeline:takeover-staged-run']),
    releaseStagedStage: (
      runId: string,
      chapter: number,
    ): Promise<IpcResponse['pipeline:release-staged-stage']> =>
      ipcRenderer.invoke('pipeline:release-staged-stage', {
        runId,
        chapter,
      } satisfies IpcRequest['pipeline:release-staged-stage']),
    bootstrapArchitectCycle: (
      bookId: string,
    ): Promise<IpcResponse['pipeline:bootstrap-architect-cycle']> =>
      ipcRenderer.invoke('pipeline:bootstrap-architect-cycle', {
        bookId,
      } satisfies IpcRequest['pipeline:bootstrap-architect-cycle']),
    retryArchitect: (
      bookId: string,
    ): Promise<IpcResponse['pipeline:retry-architect']> =>
      ipcRenderer.invoke('pipeline:retry-architect', {
        bookId,
      } satisfies IpcRequest['pipeline:retry-architect']),
    saveManualBookBibleEdit: (
      input: IpcRequest['pipeline:save-manual-bookbible-edit'],
    ): Promise<IpcResponse['pipeline:save-manual-bookbible-edit']> =>
      ipcRenderer.invoke('pipeline:save-manual-bookbible-edit', input),
    listBibleRevisions: (
      input: IpcRequest['pipeline:list-bible-revisions'],
    ): Promise<IpcResponse['pipeline:list-bible-revisions']> =>
      ipcRenderer.invoke('pipeline:list-bible-revisions', input),
    restoreBibleRevision: (
      input: IpcRequest['pipeline:restore-bible-revision'],
    ): Promise<IpcResponse['pipeline:restore-bible-revision']> =>
      ipcRenderer.invoke('pipeline:restore-bible-revision', input),
    requestRevisionReaudit: (
      bookId: string,
      draftIndex: number,
      revision?: number,
    ): Promise<IpcResponse['pipeline:request-revision-reaudit']> =>
      ipcRenderer.invoke('pipeline:request-revision-reaudit', {
        bookId,
        ...(revision !== undefined
          ? { draftIndex, revision }
          : { childDraftIndex: draftIndex }),
      } satisfies IpcRequest['pipeline:request-revision-reaudit']),
    streamArchitectCycle: (
      bookId: string,
      reviewFeedback?: string,
    ): Promise<IpcResponse['pipeline:stream-architect-cycle']> =>
      ipcRenderer.invoke('pipeline:stream-architect-cycle', {
        bookId,
        ...(reviewFeedback !== undefined ? { reviewFeedback } : {}),
      } satisfies IpcRequest['pipeline:stream-architect-cycle']),
    reviseBookSynopsis: (
      input: IpcRequest['pipeline:revise-book-synopsis'],
    ): Promise<IpcResponse['pipeline:revise-book-synopsis']> =>
      ipcRenderer.invoke('pipeline:revise-book-synopsis', input),
    retryBookSynopsis: (
      input: IpcRequest['pipeline:retry-book-synopsis'],
    ): Promise<IpcResponse['pipeline:retry-book-synopsis']> =>
      ipcRenderer.invoke('pipeline:retry-book-synopsis', input),
    saveAuthorSynopsis: (
      input: IpcRequest['pipeline:save-author-synopsis'],
    ): Promise<IpcResponse['pipeline:save-author-synopsis']> =>
      ipcRenderer.invoke('pipeline:save-author-synopsis', input),
    discardBookSynopsisCandidates: (
      input: IpcRequest['pipeline:discard-book-synopsis-candidates'],
    ): Promise<IpcResponse['pipeline:discard-book-synopsis-candidates']> =>
      ipcRenderer.invoke('pipeline:discard-book-synopsis-candidates', input),
    resumeArchitect: (
      bookId: string,
      draftIndex: number,
    ): Promise<IpcResponse['pipeline:resume-architect']> =>
      ipcRenderer.invoke('pipeline:resume-architect', {
        bookId,
        draftIndex,
      } satisfies IpcRequest['pipeline:resume-architect']),
    discardGeneratingDraft: (
      bookId: string,
      draftIndex: number,
    ): Promise<IpcResponse['pipeline:discard-generating-draft']> =>
      ipcRenderer.invoke('pipeline:discard-generating-draft', {
        bookId,
        draftIndex,
      } satisfies IpcRequest['pipeline:discard-generating-draft']),
    reauditDraft: (
      bookId: string,
      draftIndex: number,
      revision?: number,
      mode?: IpcRequest['pipeline:reaudit-draft']['mode'],
    ): Promise<IpcResponse['pipeline:reaudit-draft']> =>
      ipcRenderer.invoke('pipeline:reaudit-draft', {
        bookId,
        draftIndex,
        ...(revision !== undefined ? { revision } : {}),
        ...(mode !== undefined ? { mode } : {}),
      } satisfies IpcRequest['pipeline:reaudit-draft']),
    renameBookBibleRevision: (
      input: IpcRequest['pipeline:rename-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:rename-bookbible-revision']> =>
      ipcRenderer.invoke('pipeline:rename-bookbible-revision', input),
    approveBookBibleSecret: (
      input: IpcRequest['pipeline:approve-bookbible-secret'],
    ): Promise<IpcResponse['pipeline:approve-bookbible-secret']> =>
      ipcRenderer.invoke('pipeline:approve-bookbible-secret', input),
    purgeBookBibleRevision: (
      input: IpcRequest['pipeline:purge-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:purge-bookbible-revision']> =>
      ipcRenderer.invoke('pipeline:purge-bookbible-revision', input),
    setBookBibleFinal: (
      bookId: string,
      draftIndex: number,
      revision?: number,
      expectedSynopsisVersion = 0,
    ): Promise<IpcResponse['pipeline:set-bookbible-final']> =>
      ipcRenderer.invoke('pipeline:set-bookbible-final', {
        bookId,
        draftIndex,
        expectedSynopsisVersion,
        ...(revision !== undefined ? { revision } : {}),
      } satisfies IpcRequest['pipeline:set-bookbible-final']),
    listBookBibleDrafts: (
      bookId: string,
    ): Promise<IpcResponse['pipeline:list-bookbible-drafts']> =>
      ipcRenderer.invoke('pipeline:list-bookbible-drafts', {
        bookId,
      } satisfies IpcRequest['pipeline:list-bookbible-drafts']),
    readBookBibleDraft: (
      bookId: string,
      draftIndex: number,
    ): Promise<IpcResponse['pipeline:read-bookbible-draft']> =>
      ipcRenderer.invoke('pipeline:read-bookbible-draft', {
        bookId,
        draftIndex,
      } satisfies IpcRequest['pipeline:read-bookbible-draft']),
    readWorkingSidecar: (
      bookId: string,
      draftIndex: number,
    ): Promise<IpcResponse['pipeline:read-working-sidecar']> =>
      ipcRenderer.invoke('pipeline:read-working-sidecar', {
        bookId,
        draftIndex,
      } satisfies IpcRequest['pipeline:read-working-sidecar']),
    discardWorkingSidecar: (
      bookId: string,
      draftIndex: number,
    ): Promise<IpcResponse['pipeline:discard-working-sidecar']> =>
      ipcRenderer.invoke('pipeline:discard-working-sidecar', {
        bookId,
        draftIndex,
      } satisfies IpcRequest['pipeline:discard-working-sidecar']),
    setBookBibleMarkerIssueState: (
      input: IpcRequest['pipeline:set-bookbible-marker-issue-state'],
    ): Promise<IpcResponse['pipeline:set-bookbible-marker-issue-state']> =>
      ipcRenderer.invoke('pipeline:set-bookbible-marker-issue-state', input),
    runBookBibleMarker: (
      input: IpcRequest['pipeline:run-bookbible-marker'],
    ): Promise<IpcResponse['pipeline:run-bookbible-marker']> =>
      ipcRenderer.invoke('pipeline:run-bookbible-marker', input),
    startBookBibleRevisionStream: (
      input: IpcRequest['pipeline:start-bookbible-revision-stream'],
    ): Promise<IpcResponse['pipeline:start-bookbible-revision-stream']> =>
      ipcRenderer.invoke('pipeline:start-bookbible-revision-stream', input),
    startBookBibleBatchRevision: (
      input: IpcRequest['pipeline:start-bookbible-batch-revision'],
    ): Promise<IpcResponse['pipeline:start-bookbible-batch-revision']> =>
      ipcRenderer.invoke('pipeline:start-bookbible-batch-revision', input),
    stopBookBibleRevisionStream: (
      input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
    ): Promise<IpcResponse['pipeline:stop-bookbible-revision-stream']> =>
      ipcRenderer.invoke('pipeline:stop-bookbible-revision-stream', input),
    acceptBookBibleRevision: (
      input: IpcRequest['pipeline:accept-bookbible-revision'],
    ): Promise<IpcResponse['pipeline:accept-bookbible-revision']> =>
      ipcRenderer.invoke('pipeline:accept-bookbible-revision', input),
  },
  orchestrator: {
    dispatchAgent: (
      input: IpcRequest['orchestrator:dispatch-agent'],
    ): Promise<IpcResponse['orchestrator:dispatch-agent']> =>
      ipcRenderer.invoke('orchestrator:dispatch-agent', input),
  },
  oracle: {
    parseSlash: (
      input: IpcRequest['oracle:parse-slash'],
    ): Promise<IpcResponse['oracle:parse-slash']> =>
      ipcRenderer.invoke('oracle:parse-slash', input),
    consentPreview: (
      input: IpcRequest['oracle:consent-preview'],
    ): Promise<IpcResponse['oracle:consent-preview']> =>
      ipcRenderer.invoke('oracle:consent-preview', input),
    resolveRoute: (): Promise<IpcResponse['oracle:resolve-route']> =>
      ipcRenderer.invoke('oracle:resolve-route'),
    // #99269: no standalone oracle.run — only session-backed pending consent.
    runInSession: (
      input: IpcRequest['oracle:run-in-session'],
    ): Promise<IpcResponse['oracle:run-in-session']> =>
      ipcRenderer.invoke('oracle:run-in-session', input),
    cancel: (
      input?: IpcRequest['oracle:cancel'],
    ): Promise<IpcResponse['oracle:cancel']> =>
      ipcRenderer.invoke('oracle:cancel', input ?? {}),
  },
  chat: {
    resolveToolCall: (
      input: IpcRequest['chat:resolve-tool-call'],
    ): Promise<IpcResponse['chat:resolve-tool-call']> =>
      ipcRenderer.invoke('chat:resolve-tool-call', input),
    onToolCallProposal: (
      cb: (p: RendererEvents['event:tool-call-proposal']) => void,
    ): (() => void) => subscribe('event:tool-call-proposal', cb),
    onToolCallState: (
      cb: (p: RendererEvents['event:tool-call-state']) => void,
    ): (() => void) => subscribe('event:tool-call-state', cb),
  },
  provider: {
    list: (): Promise<ProviderProfile[]> => ipcRenderer.invoke('provider:list'),
    listPresets: (): Promise<PresetProvider[]> => ipcRenderer.invoke('provider:list-presets'),
    add: (profile: ProviderProfile): Promise<ProviderProfile> =>
      ipcRenderer.invoke('provider:add', profile),
    update: (
      id: string,
      patch: Partial<ProviderProfile>,
    ): Promise<ProviderProfile> =>
      ipcRenderer.invoke('provider:update', {
        id,
        patch,
      } satisfies IpcRequest['provider:update']),
    remove: (id: string): Promise<void> =>
      ipcRenderer.invoke('provider:remove', {
        id,
      } satisfies IpcRequest['provider:remove']),
    setEnabled: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke('provider:set-enabled', {
        id,
        enabled,
      } satisfies IpcRequest['provider:set-enabled']),
    addModel: (providerId: string, model: ModelEntry): Promise<ProviderProfile> =>
      ipcRenderer.invoke('provider:add-model', {
        providerId,
        model,
      } satisfies IpcRequest['provider:add-model']),
    updateModel: (
      providerId: string,
      slug: string,
      patch: Partial<ModelEntry>,
    ): Promise<ProviderProfile> =>
      ipcRenderer.invoke('provider:update-model', {
        providerId,
        slug,
        patch,
      } satisfies IpcRequest['provider:update-model']),
    removeModel: (providerId: string, slug: string): Promise<ProviderProfile> =>
      ipcRenderer.invoke('provider:remove-model', {
        providerId,
        slug,
      } satisfies IpcRequest['provider:remove-model']),
    test: (providerId: string): Promise<ProviderTestResult> =>
      ipcRenderer.invoke('provider:test', {
        providerId,
      } satisfies IpcRequest['provider:test']),
    testDraft: (profile: ProviderProfile): Promise<ProviderTestResult> =>
      ipcRenderer.invoke('provider:test-draft', profile),
    testAll: (): Promise<Record<string, ProviderTestResult>> =>
      ipcRenderer.invoke('provider:test-all'),
    testModel: (
      providerId: string,
      modelSlug: string,
    ): Promise<ProviderTestResult> =>
      ipcRenderer.invoke('provider:test-model', {
        providerId,
        modelSlug,
      } satisfies IpcRequest['provider:test-model']),
    fetchModels: (
      input: IpcRequest['provider:fetch-models'],
    ): Promise<IpcResponse['provider:fetch-models']> =>
      ipcRenderer.invoke('provider:fetch-models', input),
  },
  routing: {
    get: (): Promise<RouterConfig> => ipcRenderer.invoke('routing:get'),
    set: (cfg: RouterConfig): Promise<{ ok: true }> =>
      ipcRenderer.invoke('routing:set', cfg),
    onUpdated: (cb: (cfg: RouterConfig) => void) => {
      const handler = (_e: unknown, cfg: RouterConfig) => cb(cfg)
      ipcRenderer.on('event:routing-updated', handler)
      return () => ipcRenderer.removeListener('event:routing-updated', handler)
    },
  },
  continuityAudit: {
    get: (): Promise<{ intervalChapters: number }> => ipcRenderer.invoke('continuity:get-config'),
    set: (cfg: { intervalChapters: number }): Promise<{ ok: true }> =>
      ipcRenderer.invoke('continuity:set-config', cfg),
    getState: (): Promise<IpcResponse['continuity:get-state']> =>
      ipcRenderer.invoke('continuity:get-state'),
    resolveIntervalSuggestion: (
      payload: IpcRequest['continuity:resolve-interval-suggestion'],
    ): Promise<IpcResponse['continuity:resolve-interval-suggestion']> =>
      ipcRenderer.invoke('continuity:resolve-interval-suggestion', payload),
    runNow: (): Promise<unknown> => ipcRenderer.invoke('continuity:run-now'),
    resolveGate: (payload: {
      runId: string
      action: 'accept-issue' | 'revoke-issue' | 'accept-all-warn' | 'skip-once' | 'retry' | 'approve'
      issueId?: string
      note?: string
      reason?: string
    }): Promise<void> =>
      ipcRenderer.invoke('continuity:resolve-gate', payload),
    resolveSidecar: (payload: {
      action: 'confirm' | 'override-unavailable'
      token?: CandidateToken
    }): Promise<IpcResponse['continuity:resolve-sidecar']> =>
      ipcRenderer.invoke('continuity:resolve-sidecar', payload),
    applyRulePatch: (patchId: string): Promise<IpcResponse['continuity:apply-rule-patch']> =>
      ipcRenderer.invoke('continuity:apply-rule-patch', { patchId }),
    rejectRulePatch: (patchId: string): Promise<IpcResponse['continuity:reject-rule-patch']> =>
      ipcRenderer.invoke('continuity:reject-rule-patch', { patchId }),
    onUpdated: (cb: (cfg: { intervalChapters: number }) => void) => {
      const handler = (_e: unknown, cfg: { intervalChapters: number }) => cb(cfg)
      ipcRenderer.on('event:continuity-config-updated', handler)
      return () => ipcRenderer.removeListener('event:continuity-config-updated', handler)
    },
    onGateUpdated: (
      cb: (p: {
        runId: string
        chapter: number
        phase: string
        pending: unknown
      }) => void,
    ): (() => void) => {
      const handler = (
        _e: unknown,
        p: { runId: string; chapter: number; phase: string; pending: unknown },
      ) => cb(p)
      ipcRenderer.on('event:continuity-audit-gate', handler)
      return () => ipcRenderer.removeListener('event:continuity-audit-gate', handler)
    },
  },
  runs: {
    list: (): Promise<IpcResponse['runs:list']> =>
      ipcRenderer.invoke('runs:list'),
    read: (runId: string, bookId?: string): Promise<IpcResponse['runs:read']> =>
      ipcRenderer.invoke(
        'runs:read',
        { runId, ...(bookId !== undefined ? { bookId } : {}) } satisfies IpcRequest['runs:read'],
      ),
  },
  liveRuns: {
    list: (): Promise<IpcResponse['live-runs:list']> =>
      ipcRenderer.invoke('live-runs:list'),
    command: (runId: string, command: LiveRunCommand): Promise<IpcResponse['live-runs:command']> =>
      ipcRenderer.invoke('live-runs:command', { runId, command } satisfies IpcRequest['live-runs:command']),
    onChanged: (cb: (payload: RendererEvents['event:live-runs-changed']) => void): (() => void) =>
      subscribe('event:live-runs-changed', cb),
  },
  drafts: {
    readAttempt: (
      input: IpcRequest['drafts:read-attempt'],
    ): Promise<IpcResponse['drafts:read-attempt']> =>
      ipcRenderer.invoke('drafts:read-attempt', input),
  },
  gateDraft: {
    read: (runId: string): Promise<IpcResponse['gate-draft:read']> =>
      ipcRenderer.invoke('gate-draft:read', { runId } satisfies IpcRequest['gate-draft:read']),
    save: (
      runId: string,
      draft: IpcRequest['gate-draft:save']['draft'],
    ): Promise<IpcResponse['gate-draft:save']> =>
      ipcRenderer.invoke('gate-draft:save', { runId, draft } satisfies IpcRequest['gate-draft:save']),
    clear: (runId: string): Promise<IpcResponse['gate-draft:clear']> =>
      ipcRenderer.invoke('gate-draft:clear', { runId } satisfies IpcRequest['gate-draft:clear']),
  },
  audit: {
    readChapter: (
      input: IpcRequest['audit:read-chapter'],
    ): Promise<IpcResponse['audit:read-chapter']> =>
      ipcRenderer.invoke('audit:read-chapter', input),
    resolveIssue: (
      input: IpcRequest['audit:resolve-issue'],
    ): Promise<IpcResponse['audit:resolve-issue']> =>
      ipcRenderer.invoke('audit:resolve-issue', input),
  },
  prompts: {
    list: (): Promise<IpcResponse['prompts:list']> =>
      ipcRenderer.invoke('prompts:list'),
    listTemplates: (): Promise<IpcResponse['prompts:list-templates']> =>
      ipcRenderer.invoke('prompts:list-templates'),
    get: (id: string): Promise<IpcResponse['prompts:get']> =>
      ipcRenderer.invoke('prompts:get', {
        id,
      } satisfies IpcRequest['prompts:get']),
    update: (
      id: string,
      body: string,
      metaPatch?: IpcRequest['prompts:update']['metaPatch'],
    ): Promise<IpcResponse['prompts:update']> =>
      ipcRenderer.invoke('prompts:update', {
        id,
        body,
        ...(metaPatch ? { metaPatch } : {}),
      } satisfies IpcRequest['prompts:update']),
    addCustom: (
      input: IpcRequest['prompts:add-custom'],
    ): Promise<IpcResponse['prompts:add-custom']> =>
      ipcRenderer.invoke('prompts:add-custom', input),
    deleteCustom: (id: string): Promise<IpcResponse['prompts:delete-custom']> =>
      ipcRenderer.invoke('prompts:delete-custom', {
        id,
      } satisfies IpcRequest['prompts:delete-custom']),
    reset: (id: string): Promise<IpcResponse['prompts:reset']> =>
      ipcRenderer.invoke('prompts:reset', {
        id,
      } satisfies IpcRequest['prompts:reset']),
    readRevisions: (
      promptId: string,
    ): Promise<IpcResponse['prompts:read-revisions']> =>
      ipcRenderer.invoke('prompts:read-revisions', {
        promptId,
      } satisfies IpcRequest['prompts:read-revisions']),
    restoreRevision: (
      promptId: string,
      revision: number,
    ): Promise<IpcResponse['prompts:restore-revision']> =>
      ipcRenderer.invoke('prompts:restore-revision', {
        promptId,
        revision,
      } satisfies IpcRequest['prompts:restore-revision']),
    updateTemplateVariables: (
      promptId: string,
      variables: IpcRequest['prompts:update-template-variables']['variables'],
    ): Promise<IpcResponse['prompts:update-template-variables']> =>
      ipcRenderer.invoke('prompts:update-template-variables', {
        promptId,
        variables,
      } satisfies IpcRequest['prompts:update-template-variables']),
    setRoleBinding: (
      role: 'system' | 'plan' | 'sideChat',
      promptId: string,
    ): Promise<IpcResponse['prompts:set-role-binding']> =>
      ipcRenderer.invoke('prompts:set-role-binding', {
        role,
        promptId,
      } satisfies IpcRequest['prompts:set-role-binding']),
    revealInFolder: (id: string): Promise<IpcResponse['prompts:reveal-in-folder']> =>
      ipcRenderer.invoke('prompts:reveal-in-folder', {
        id,
      } satisfies IpcRequest['prompts:reveal-in-folder']),
  },
  bookshelf: {
    list: (): Promise<IpcResponse['bookshelf:list']> =>
      ipcRenderer.invoke('bookshelf:list'),
    read: (entryId: string): Promise<IpcResponse['bookshelf:read']> =>
      ipcRenderer.invoke('bookshelf:read', {
        entryId,
      } satisfies IpcRequest['bookshelf:read']),
    updateMeta: (
      input: IpcRequest['bookshelf:update-meta'],
    ): Promise<IpcResponse['bookshelf:update-meta']> =>
      ipcRenderer.invoke('bookshelf:update-meta', input),
    updateSynopsis: (
      input: IpcRequest['bookshelf:update-synopsis'],
    ): Promise<IpcResponse['bookshelf:update-synopsis']> =>
      ipcRenderer.invoke('bookshelf:update-synopsis', input),
    readSynopsisState: (
      entryId: string,
    ): Promise<IpcResponse['bookshelf:read-synopsis-state']> =>
      ipcRenderer.invoke('bookshelf:read-synopsis-state', {
        entryId,
      } satisfies IpcRequest['bookshelf:read-synopsis-state']),
    restoreSynopsis: (
      input: IpcRequest['bookshelf:restore-synopsis'],
    ): Promise<IpcResponse['bookshelf:restore-synopsis']> =>
      ipcRenderer.invoke('bookshelf:restore-synopsis', input),
    acceptSynopsisProposal: (
      input: IpcRequest['bookshelf:accept-synopsis-proposal'],
    ): Promise<IpcResponse['bookshelf:accept-synopsis-proposal']> =>
      ipcRenderer.invoke('bookshelf:accept-synopsis-proposal', input),
    remove: (entryId: string): Promise<IpcResponse['bookshelf:remove']> =>
      ipcRenderer.invoke('bookshelf:remove', {
        entryId,
      } satisfies IpcRequest['bookshelf:remove']),
    discover: (
      input: IpcRequest['bookshelf:discover'],
    ): Promise<IpcResponse['bookshelf:discover']> =>
      ipcRenderer.invoke('bookshelf:discover', input),
    import: (
      input: IpcRequest['bookshelf:import'],
    ): Promise<IpcResponse['bookshelf:import']> =>
      ipcRenderer.invoke('bookshelf:import', input),
    onBookshelfUpdated: (
      cb: (payload: RendererEvents['event:bookshelf-updated']) => void,
    ): (() => void) => subscribe('event:bookshelf-updated', cb),
  },
  promptBinding: {
    list: (): Promise<IpcResponse['prompt-binding:list']> =>
      ipcRenderer.invoke('prompt-binding:list'),
    set: (
      input: IpcRequest['prompt-binding:set'],
    ): Promise<IpcResponse['prompt-binding:set']> =>
      ipcRenderer.invoke('prompt-binding:set', input),
    remove: (entryId: string): Promise<IpcResponse['prompt-binding:remove']> =>
      ipcRenderer.invoke('prompt-binding:remove', {
        entryId,
      } satisfies IpcRequest['prompt-binding:remove']),
  },
  editorPrompt: {
    assemble: (
      req: IpcRequest['editor-prompt:assemble'],
    ): Promise<IpcResponse['editor-prompt:assemble']> =>
      ipcRenderer.invoke('editor-prompt:assemble', req),
    run: (
      req: IpcRequest['editor-prompt:run'],
    ): Promise<IpcResponse['editor-prompt:run']> =>
      ipcRenderer.invoke('editor-prompt:run', req),
    stop: (streamId: string): Promise<IpcResponse['editor-prompt:stop']> =>
      ipcRenderer.invoke('editor-prompt:stop', {
        streamId,
      } satisfies IpcRequest['editor-prompt:stop']),
  },
  skills: {
    list: (): Promise<IpcResponse['skills:list']> =>
      ipcRenderer.invoke('skills:list'),
    get: (name: string): Promise<IpcResponse['skills:get']> =>
      ipcRenderer.invoke('skills:get', { name } satisfies IpcRequest['skills:get']),
    update: (
      name: string,
      body: string,
      metaPatch?: IpcRequest['skills:update']['metaPatch'],
    ): Promise<IpcResponse['skills:update']> =>
      ipcRenderer.invoke('skills:update', {
        name,
        body,
        ...(metaPatch ? { metaPatch } : {}),
      } satisfies IpcRequest['skills:update']),
    addCustom: (
      input: IpcRequest['skills:add-custom'],
    ): Promise<IpcResponse['skills:add-custom']> =>
      ipcRenderer.invoke('skills:add-custom', input),
    deleteCustom: (name: string): Promise<IpcResponse['skills:delete-custom']> =>
      ipcRenderer.invoke('skills:delete-custom', { name } satisfies IpcRequest['skills:delete-custom']),
    setEnabled: (name: string, enabled: boolean): Promise<IpcResponse['skills:set-enabled']> =>
      ipcRenderer.invoke('skills:set-enabled', { name, enabled } satisfies IpcRequest['skills:set-enabled']),
    revealInFolder: (name: string): Promise<IpcResponse['skills:reveal-in-folder']> =>
      ipcRenderer.invoke('skills:reveal-in-folder', { name } satisfies IpcRequest['skills:reveal-in-folder']),
  },
  book: {
    listRecent: (): Promise<BookSummary[]> =>
      ipcRenderer.invoke('book:list-recent'),
    open: (path: string): Promise<BookSummary> =>
      ipcRenderer.invoke('book:open', {
        path,
      } satisfies IpcRequest['book:open']),
    create: (input: IpcRequest['book:create']): Promise<BookSummary> =>
      ipcRenderer.invoke('book:create', input),
    getCurrent: (): Promise<BookSummary | null> =>
      ipcRenderer.invoke('book:get-current'),
    close: (): Promise<void> => ipcRenderer.invoke('book:close'),
    upgradeFoundationV2: (
      bookId: string,
      sourceDraftIndex: number,
    ): Promise<IpcResponse['book:upgrade-foundation-v2']> =>
      ipcRenderer.invoke('book:upgrade-foundation-v2', {
        bookId,
        sourceDraftIndex,
      } satisfies IpcRequest['book:upgrade-foundation-v2']),
  },
  session: {
    listScratch: (): Promise<SessionRef[]> =>
      ipcRenderer.invoke('session:list-scratch'),
    listByBook: (bookId: string): Promise<SessionRef[]> =>
      ipcRenderer.invoke('session:list-by-book', { bookId } satisfies IpcRequest['session:list-by-book']),
    createScratch: (title?: string): Promise<SessionRef> =>
      ipcRenderer.invoke('session:create-scratch', { ...(title ? { title } : {}) } satisfies IpcRequest['session:create-scratch']),
    createInBook: (bookId: string, title?: string): Promise<SessionRef> =>
      ipcRenderer.invoke('session:create-in-book', {
        bookId,
        ...(title ? { title } : {}),
      } satisfies IpcRequest['session:create-in-book']),
    read: (id: string): Promise<Session> =>
      ipcRenderer.invoke('session:read', { id } satisfies IpcRequest['session:read']),
    appendMessage: (
      sessionId: string,
      text: string,
      metadata?: ChatMessageMetadata,
    ): Promise<IpcResponse['session:append-message']> =>
      ipcRenderer.invoke('session:append-message', {
        sessionId,
        text,
        ...(metadata ? { metadata } : {}),
      } satisfies IpcRequest['session:append-message']),
    answerQuestion: (
      input: IpcRequest['session:answer-question'],
    ): Promise<IpcResponse['session:answer-question']> =>
      ipcRenderer.invoke('session:answer-question', input),
    recoverFoundation: (
      input: IpcRequest['session:recover-foundation'],
    ): Promise<IpcResponse['session:recover-foundation']> =>
      ipcRenderer.invoke('session:recover-foundation', input),
    foundationCommand: (
      input: IpcRequest['foundation:command'],
    ): Promise<IpcResponse['foundation:command']> =>
      ipcRenderer.invoke('foundation:command', input),
    rewindTo: (sessionId: string, messageId: string): Promise<IpcResponse['session:rewind-to']> =>
      ipcRenderer.invoke('session:rewind-to', {
        sessionId,
        messageId,
      } satisfies IpcRequest['session:rewind-to']),
    regenerateLast: (sessionId: string): Promise<IpcResponse['session:regenerate-last']> =>
      ipcRenderer.invoke('session:regenerate-last', {
        sessionId,
      } satisfies IpcRequest['session:regenerate-last']),
    editAndResend: (
      sessionId: string,
      messageId: string,
      newContent: string,
      metadata?: ChatMessageMetadata,
    ): Promise<IpcResponse['session:edit-and-resend']> =>
      ipcRenderer.invoke('session:edit-and-resend', {
        sessionId,
        messageId,
        newContent,
        ...(metadata ? { metadata } : {}),
      } satisfies IpcRequest['session:edit-and-resend']),
    setActiveVersion: (
      sessionId: string,
      versionGroupId: string,
      versionIndex: number,
    ): Promise<SessionRef> =>
      ipcRenderer.invoke('session:set-active-version', {
        sessionId,
        versionGroupId,
        versionIndex,
      } satisfies IpcRequest['session:set-active-version']),
    rename: (id: string, title: string): Promise<SessionRef> =>
      ipcRenderer.invoke('session:rename', { id, title } satisfies IpcRequest['session:rename']),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke('session:delete', { id } satisfies IpcRequest['session:delete']),
    adoptToBook: (
      sessionId: string,
      bookCreate: IpcRequest['book:create'],
      briefGuard?: Omit<IpcRequest['session:adopt-to-book'], 'sessionId' | 'bookCreate'>,
    ): Promise<IpcResponse['session:adopt-to-book']> =>
      ipcRenderer.invoke('session:adopt-to-book', {
        sessionId,
        bookCreate,
        ...briefGuard,
      } satisfies IpcRequest['session:adopt-to-book']),
    stopChat: (sessionId: string): Promise<IpcResponse['session:stop-chat']> =>
      ipcRenderer.invoke('session:stop-chat', { sessionId } satisfies IpcRequest['session:stop-chat']),
    togglePin: (id: string): Promise<SessionRef> =>
      ipcRenderer.invoke('session:toggle-pin', { id } satisfies IpcRequest['session:toggle-pin']),
    clearMessages: (sessionId: string): Promise<IpcResponse['session:clear-messages']> =>
      ipcRenderer.invoke('session:clear-messages', { sessionId } satisfies IpcRequest['session:clear-messages']),
  },
  oauth: {
    start: (providerId: string): Promise<IpcResponse['oauth:start']> =>
      ipcRenderer.invoke('oauth:start', { providerId } satisfies IpcRequest['oauth:start']),
    status: (): Promise<IpcResponse['oauth:status']> =>
      ipcRenderer.invoke('oauth:status', {} satisfies IpcRequest['oauth:status']),
    cancel: (): Promise<IpcResponse['oauth:cancel']> =>
      ipcRenderer.invoke('oauth:cancel', {} satisfies IpcRequest['oauth:cancel']),
    submitCode: (code: string): Promise<IpcResponse['oauth:submit-code']> =>
      ipcRenderer.invoke('oauth:submit-code', { code } satisfies IpcRequest['oauth:submit-code']),
    listAccounts: (providerId?: string): Promise<IpcResponse['oauth:list-accounts']> =>
      ipcRenderer.invoke(
        'oauth:list-accounts',
        { ...(providerId !== undefined ? { providerId } : {}) } satisfies IpcRequest['oauth:list-accounts'],
      ),
    renameAccount: (ref: string, label: string): Promise<IpcResponse['oauth:rename-account']> =>
      ipcRenderer.invoke(
        'oauth:rename-account',
        { ref, label } satisfies IpcRequest['oauth:rename-account'],
      ),
    selectAccount: (
      providerId: string,
      ref: string,
    ): Promise<IpcResponse['oauth:select-account']> =>
      ipcRenderer.invoke(
        'oauth:select-account',
        { providerId, ref } satisfies IpcRequest['oauth:select-account'],
      ),
    deleteAccount: (
      providerId: string,
      ref: string,
    ): Promise<IpcResponse['oauth:delete-account']> =>
      ipcRenderer.invoke(
        'oauth:delete-account',
        { providerId, ref } satisfies IpcRequest['oauth:delete-account'],
      ),
  },
  uiState: {
    read: (scope: IpcRequest['ui-state:read']['scope']): Promise<UiState> =>
      ipcRenderer.invoke('ui-state:read', { scope } satisfies IpcRequest['ui-state:read']),
    write: (scope: IpcRequest['ui-state:write']['scope'], state: Partial<UiState>): Promise<void> =>
      ipcRenderer.invoke('ui-state:write', { scope, state } satisfies IpcRequest['ui-state:write']),
  },
  fs: {
    // P3-1: fs.listFiles removed (was always-broken; used process.cwd()).
    scanBook: (bookId: string): Promise<IpcResponse['fs:scan-book']> =>
      ipcRenderer.invoke('fs:scan-book', {
        bookId,
      } satisfies IpcRequest['fs:scan-book']),
    readFile: (
      bookId: string,
      relPath: string,
      extract?: IpcRequest['fs:read-file']['extract'],
    ): Promise<IpcResponse['fs:read-file']> =>
      ipcRenderer.invoke('fs:read-file', {
        bookId,
        relPath,
        ...(extract ? { extract } : {}),
      } satisfies IpcRequest['fs:read-file']),
    writeFile: (
      bookId: string,
      relPath: string,
      content: string,
    ): Promise<IpcResponse['fs:write-file']> =>
      ipcRenderer.invoke('fs:write-file', {
        bookId,
        relPath,
        content,
      } satisfies IpcRequest['fs:write-file']),
  },
  settings: {
    getTheme: (): Promise<Theme> => ipcRenderer.invoke('settings:get-theme'),
    setTheme: (theme: Theme): Promise<void> =>
      ipcRenderer.invoke('settings:set-theme', {
        theme,
      } satisfies IpcRequest['settings:set-theme']),
  },
  dialog: {
    pickFolder: (): Promise<{ path: string | null }> =>
      ipcRenderer.invoke('dialog:pick-folder'),
    saveTextFile: (
      input: IpcRequest['dialog:save-text-file'],
    ): Promise<IpcResponse['dialog:save-text-file']> =>
      ipcRenderer.invoke('dialog:save-text-file', input),
  },
  shell: {
    openExternal: (url: string): Promise<void> =>
      ipcRenderer.invoke('shell:open-external', {
        url,
      } satisfies IpcRequest['shell:open-external']),
  },
  outline: {
    load: (bookId: string) => ipcRenderer.invoke('outline:load', { bookId }),
    createNode: (input: { bookId: string; parentId: string; node: unknown; position?: number; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:create-node', input),
    updateNode: (input: { bookId: string; nodeId: string; patch: unknown; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:update-node', input),
    deleteNode: (input: { bookId: string; nodeId: string; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:delete-node', input),
    moveNode: (input: { bookId: string; nodeId: string; newParentId: string; position?: number; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:move-node', input),
    reorderChildren: (input: { bookId: string; parentId: string; newOrder: string[]; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:reorder-children', input),
    updateSynopsis: (input: { bookId: string; nodeId: string; synopsisPatch: unknown; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:update-synopsis', input),
    certify: (input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:certify', input),
    addPlan: (input: { bookId: string; nodeId: string; plan: unknown; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:add-plan', input),
    setActivePlan: (input: { bookId: string; nodeId: string; planId: string; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:set-active-plan', input),
    updatePlanStatus: (input: { bookId: string; planId: string; status: string; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:update-plan-status', input),
    markStale: (input: { bookId: string; nodeId: string; expectedVersion: number }) =>
      ipcRenderer.invoke('outline:mark-stale', input),
    generatePlan: (
      input: IpcRequest['outline:generate-plan'],
    ): Promise<IpcResponse['outline:generate-plan']> =>
      ipcRenderer.invoke('outline:generate-plan', input),
    abortGeneratePlan: (
      input: IpcRequest['outline:abort-generate-plan'],
    ): Promise<IpcResponse['outline:abort-generate-plan']> =>
      ipcRenderer.invoke('outline:abort-generate-plan', input),
    chapterPreviews: (input: IpcRequest['outline:chapter-previews']) =>
      ipcRenderer.invoke('outline:chapter-previews', input) as Promise<
        IpcResponse['outline:chapter-previews']
      >,
    onChange: (cb: (doc: unknown) => void): (() => void) => {
      const handler = (_e: unknown, doc: unknown) => cb(doc)
      ipcRenderer.on('outline:changed', handler)
      return () => ipcRenderer.removeListener('outline:changed', handler)
    },
    // ── Ship 3: outliner proposal lifecycle ──────────────────────────────
    // Named ipc-contract types are the single source of truth (tuna D1/D2/D3/
    // D4/D5). runOutliner is async: returns {runId} immediately; the result
    // lands via onOutlinerComplete/onOutlinerFailed. cancelOutliner returns
    // {cancelled}; revert/resolve/acknowledge return the updated OutlineDocument
    // (the renderer re-reads via the new version). Both run events carry
    // bookId so the per-book useOutlinerRun hook can filter. Guardrail #11/#17:
    // the renderer never imports writing-core; all proposal ops go via IPC.
    runOutliner: (input: OutlinerRunInput): Promise<OutlinerRunResult> =>
      ipcRenderer.invoke('outline:run-outliner', input),
    cancelOutliner: (input: CancelOutlinerInput): Promise<{ cancelled: boolean }> =>
      ipcRenderer.invoke('outline:cancel-outliner', input),
    applyItems: (input: ApplyItemsInput): Promise<ApplyItemsResult> =>
      ipcRenderer.invoke('outline:apply-items', input),
    revertProposal: (input: RevertProposalInput): Promise<OutlineDocument> =>
      ipcRenderer.invoke('outline:revert-proposal', input),
    resolveProposal: (input: ResolveProposalInput): Promise<OutlineDocument> =>
      ipcRenderer.invoke('outline:resolve-proposal', input),
    acknowledgeImpact: (input: AcknowledgeImpactInput): Promise<OutlineDocument> =>
      ipcRenderer.invoke('outline:acknowledge-impact', input),
    acknowledgeImpacts: (input: AcknowledgeImpactsInput): Promise<OutlineDocument> =>
      ipcRenderer.invoke('outline:acknowledge-impacts', input),
    snapshotNode: (input: IpcRequest['outline:snapshotNode']): Promise<IpcResponse['outline:snapshotNode']> =>
      ipcRenderer.invoke('outline:snapshotNode', input),
    nodeHistory: (input: IpcRequest['outline:nodeHistory']): Promise<IpcResponse['outline:nodeHistory']> =>
      ipcRenderer.invoke('outline:nodeHistory', input),
    restoreNode: (input: IpcRequest['outline:restoreNode']): Promise<IpcResponse['outline:restoreNode']> =>
      ipcRenderer.invoke('outline:restoreNode', input),
    readSnapshot: (input: IpcRequest['outline:readSnapshot']): Promise<IpcResponse['outline:readSnapshot']> =>
      ipcRenderer.invoke('outline:readSnapshot', input),
    onNodeSnapshot: (
      cb: (payload: RendererEvents['event:node-snapshot']) => void,
    ): (() => void) => {
      const handler = (_e: unknown, payload: RendererEvents['event:node-snapshot']) => cb(payload)
      ipcRenderer.on('event:node-snapshot', handler)
      return () => ipcRenderer.removeListener('event:node-snapshot', handler)
    },
    onOutlinerComplete: (
      cb: (payload: OutlinerCompletePayload) => void,
    ): (() => void) => {
      const handler = (_e: unknown, payload: OutlinerCompletePayload) => cb(payload)
      ipcRenderer.on('event:outliner-complete', handler)
      return () => ipcRenderer.removeListener('event:outliner-complete', handler)
    },
    onOutlinerFailed: (
      cb: (payload: OutlinerFailedPayload) => void,
    ): (() => void) => {
      const handler = (_e: unknown, payload: OutlinerFailedPayload) => cb(payload)
      ipcRenderer.on('event:outliner-failed', handler)
      return () => ipcRenderer.removeListener('event:outliner-failed', handler)
    },
  },
  // ── P8-2 S4: codex (CRUD + integrity + change events) ──────────────
  codex: {
    list: (bookId: string): Promise<CodexEntry[]> =>
      ipcRenderer.invoke('codex:list', { bookId }),
    read: (bookId: string, id: string): Promise<CodexEntry | null> =>
      ipcRenderer.invoke('codex:read', { bookId, id }),
    upsert: (
      bookId: string,
      entry: CodexEntryInput,
      expectedVersion: number | null,
    ): Promise<CodexEntry> =>
      ipcRenderer.invoke('codex:upsert', { bookId, entry, expectedVersion }),
    delete: (
      bookId: string,
      id: string,
      expectedVersion: number,
    ): Promise<{ deleted: boolean; report: CodexIntegrityReport }> =>
      ipcRenderer.invoke('codex:delete', { bookId, id, expectedVersion }),
    history: (bookId: string, id: string): Promise<CodexHistoryRef[]> =>
      ipcRenderer.invoke('codex:history', { bookId, id }),
    integrity: (bookId: string): Promise<CodexIntegrityReport> =>
      ipcRenderer.invoke('codex:integrity', { bookId }),
    onChange: (cb: (payload: CodexChangedEvent) => void): (() => void) => {
      const handler = (_e: unknown, payload: CodexChangedEvent) => cb(payload)
      ipcRenderer.on('event:codex-changed', handler)
      return () => ipcRenderer.removeListener('event:codex-changed', handler)
    },
  },
  codexProposal: {
    list: (
      input: IpcRequest['codex-proposal:list'],
    ): Promise<IpcResponse['codex-proposal:list']> =>
      ipcRenderer.invoke('codex-proposal:list', input),
    read: (
      input: IpcRequest['codex-proposal:read'],
    ): Promise<IpcResponse['codex-proposal:read']> =>
      ipcRenderer.invoke('codex-proposal:read', input),
    accept: (
      input: IpcRequest['codex-proposal:accept'],
    ): Promise<IpcResponse['codex-proposal:accept']> =>
      ipcRenderer.invoke('codex-proposal:accept', input),
    acceptEdited: (
      input: IpcRequest['codex-proposal:accept-edited'],
    ): Promise<IpcResponse['codex-proposal:accept-edited']> =>
      ipcRenderer.invoke('codex-proposal:accept-edited', input),
    reject: (
      input: IpcRequest['codex-proposal:reject'],
    ): Promise<IpcResponse['codex-proposal:reject']> =>
      ipcRenderer.invoke('codex-proposal:reject', input),
    onChange: (cb: (payload: CodexProposalUpdatedEvent) => void): (() => void) =>
      subscribe('event:codex-proposal-updated', cb),
  },
  editProposal: {
    create: (
      input: IpcRequest['edit-proposal:create'],
    ): Promise<IpcResponse['edit-proposal:create']> =>
      ipcRenderer.invoke('edit-proposal:create', input),
    list: (
      input: IpcRequest['edit-proposal:list'],
    ): Promise<IpcResponse['edit-proposal:list']> =>
      ipcRenderer.invoke('edit-proposal:list', input),
    read: (
      input: IpcRequest['edit-proposal:read'],
    ): Promise<IpcResponse['edit-proposal:read']> =>
      ipcRenderer.invoke('edit-proposal:read', input),
    resolve: (
      input: IpcRequest['edit-proposal:resolve'],
    ): Promise<IpcResponse['edit-proposal:resolve']> =>
      ipcRenderer.invoke('edit-proposal:resolve', input),
    applyItems: (
      input: IpcRequest['edit-proposal:apply-items'],
    ): Promise<IpcResponse['edit-proposal:apply-items']> =>
      ipcRenderer.invoke('edit-proposal:apply-items', input),
    revertItem: (
      input: IpcRequest['edit-proposal:revert-item'],
    ): Promise<IpcResponse['edit-proposal:revert-item']> =>
      ipcRenderer.invoke('edit-proposal:revert-item', input),
  },
  scratchpad: {
    load: (bookId: string): Promise<ScratchpadDocument> =>
      ipcRenderer.invoke('scratchpad:load', { bookId }),
    save: (bookId: string, notes: string): Promise<ScratchpadDocument> =>
      ipcRenderer.invoke('scratchpad:save', { bookId, notes }),
    onChange: (cb: (bookId: string, doc: ScratchpadDocument) => void): (() => void) => {
      const handler = (_e: unknown, payload: ScratchpadChangedPayload) => cb(payload.bookId, payload.doc)
      ipcRenderer.on('scratchpad:changed', handler)
      return () => ipcRenderer.removeListener('scratchpad:changed', handler)
    },
  },
  events: {
    onMusesEvent: (cb: (event: MusesEvent) => void): (() => void) =>
      subscribe('event:muses', cb),
    onLog: (cb: (line: LogLine) => void): (() => void) =>
      subscribe('event:log', cb),
    onPipelinePhase: (
      cb: (p: RendererEvents['event:pipeline-phase']) => void,
    ): (() => void) => subscribe('event:pipeline-phase', cb),
    onPipelineStageExited: (
      cb: (p: RendererEvents['event:pipeline-stage-exited']) => void,
    ): (() => void) => subscribe('event:pipeline-stage-exited', cb),
    onComposerContext: (
      cb: (p: RendererEvents['event:composer-context']) => void,
    ): (() => void) => subscribe('event:composer-context', cb),
    onGateAutoApproved: (
      cb: (p: RendererEvents['event:gate-auto-approved']) => void,
    ): (() => void) => subscribe('event:gate-auto-approved', cb),
    onStagedOutlineClaimed: (
      cb: (p: RendererEvents['event:staged-outline-claimed']) => void,
    ): (() => void) => subscribe('event:staged-outline-claimed', cb),
    onReviseGatePending: (
      cb: (p: RendererEvents['event:revise-gate-pending']) => void,
    ): (() => void) => subscribe('event:revise-gate-pending', cb),
    onRunError: (
      cb: (p: RendererEvents['event:run-error']) => void,
    ): (() => void) => subscribe('event:run-error', cb),
    onRunCompleted: (
      cb: (p: RendererEvents['event:run-completed']) => void,
    ): (() => void) => subscribe('event:run-completed', cb),
    onRunEnded: (
      cb: (p: RendererEvents['event:run-ended']) => void,
    ): (() => void) => subscribe('event:run-ended', cb),
    onRunStaged: (
      cb: (p: RendererEvents['event:run-staged']) => void,
    ): (() => void) => subscribe('event:run-staged', cb),
    onRunPurged: (
      cb: (p: RendererEvents['event:run-purged']) => void,
    ): (() => void) => subscribe('event:run-purged', cb),
    onStageRetryStarted: (
      cb: (p: RendererEvents['event:stage-retry-started']) => void,
    ): (() => void) => subscribe('event:stage-retry-started', cb),
    onStageResumeStarted: (
      cb: (p: RendererEvents['event:stage-resume-started']) => void,
    ): (() => void) => subscribe('event:stage-resume-started', cb),
    onStageReleased: (
      cb: (p: RendererEvents['event:stage-released']) => void,
    ): (() => void) => subscribe('event:stage-released', cb),
    onChapterSaved: (
      cb: (p: RendererEvents['event:chapter-saved']) => void,
    ): (() => void) => subscribe('event:chapter-saved', cb),
    onBookBibleDraftCreated: (
      cb: (p: RendererEvents['event:bookbible-draft-created']) => void,
    ): (() => void) => subscribe('event:bookbible-draft-created', cb),
    onBookBibleDraftAudited: (
      cb: (p: RendererEvents['event:bookbible-draft-audited']) => void,
    ): (() => void) => subscribe('event:bookbible-draft-audited', cb),
    onBookBibleFinalSet: (
      cb: (p: RendererEvents['event:bookbible-final-set']) => void,
    ): (() => void) => subscribe('event:bookbible-final-set', cb),
    onBookBibleLiveEdited: (
      cb: (p: RendererEvents['event:bookbible-live-edited']) => void,
    ): (() => void) => subscribe('event:bookbible-live-edited', cb),
    onEditProposalUpdated: (
      cb: (p: RendererEvents['event:edit-proposal-updated']) => void,
    ): (() => void) => subscribe('event:edit-proposal-updated', cb),
    onBookBibleDraftDeleted: (
      cb: (p: RendererEvents['event:bookbible-draft-deleted']) => void,
    ): (() => void) => subscribe('event:bookbible-draft-deleted', cb),
    onBookBibleSectionCompleted: (
      cb: (p: RendererEvents['event:bookbible-section-completed']) => void,
    ): (() => void) => subscribe('event:bookbible-section-completed', cb),
    onBookBibleRevisionsChanged: (
      cb: (p: RendererEvents['event:bookbible-revisions-changed']) => void,
    ): (() => void) => subscribe('event:bookbible-revisions-changed', cb),
    onBookBibleSectionProgress: (
      cb: (p: RendererEvents['event:bookbible-section-progress']) => void,
    ): (() => void) => subscribe('event:bookbible-section-progress', cb),
    onBookBibleRunStage: (
      cb: (p: RendererEvents['event:bookbible-run-stage']) => void,
    ): (() => void) => subscribe('event:bookbible-run-stage', cb),
    onBookBibleSynopsisStatus: (
      cb: (p: RendererEvents['event:bookbible-synopsis-status']) => void,
    ): (() => void) => subscribe('event:bookbible-synopsis-status', cb),
    onBookBibleMarkerUpdated: (
      cb: (p: RendererEvents['event:bookbible-marker-updated']) => void,
    ): (() => void) => subscribe('event:bookbible-marker-updated', cb),
    onBookBibleRevisionDelta: (
      cb: (p: RendererEvents['event:bookbible-revision-delta']) => void,
    ): (() => void) => subscribe('event:bookbible-revision-delta', cb),
    onBookBibleRevisionOperation: (
      cb: (p: RendererEvents['event:bookbible-revision-operation']) => void,
    ): (() => void) => subscribe('event:bookbible-revision-operation', cb),
    onBookBibleRevisionDone: (
      cb: (p: RendererEvents['event:bookbible-revision-done']) => void,
    ): (() => void) => subscribe('event:bookbible-revision-done', cb),
    onBookFilesChanged: (
      cb: (p: RendererEvents['event:book-files-changed']) => void,
    ): (() => void) => subscribe('event:book-files-changed', cb),
    onSessionCreated: (
      cb: (p: RendererEvents['event:session-created']) => void,
    ): (() => void) => subscribe('event:session-created', cb),
    onSessionUpdated: (
      cb: (p: RendererEvents['event:session-updated']) => void,
    ): (() => void) => subscribe('event:session-updated', cb),
    onSessionDeleted: (
      cb: (p: RendererEvents['event:session-deleted']) => void,
    ): (() => void) => subscribe('event:session-deleted', cb),
    onChatStreaming: (
      cb: (p: RendererEvents['event:chat-streaming']) => void,
    ): (() => void) => subscribe('event:chat-streaming', cb),
    onChatStreamingDone: (
      cb: (p: RendererEvents['event:chat-streaming-done']) => void,
    ): (() => void) => subscribe('event:chat-streaming-done', cb),
    onChatStreamingRollback: (
      cb: (p: RendererEvents['event:chat-streaming-rollback']) => void,
    ): (() => void) => subscribe('event:chat-streaming-rollback', cb),
    onEditorStream: (
      cb: (p: RendererEvents['event:editor-stream']) => void,
    ): (() => void) => subscribe('event:editor-stream', cb),
    onEditorStreamDone: (
      cb: (p: RendererEvents['event:editor-stream-done']) => void,
    ): (() => void) => subscribe('event:editor-stream-done', cb),
    onPipelineStream: (
      cb: (p: RendererEvents['event:pipeline-stream']) => void,
    ): (() => void) => subscribe('event:pipeline-stream', cb),
    onPipelineEditOp: (
      cb: (p: RendererEvents['event:pipeline-edit-op']) => void,
    ): (() => void) => subscribe('event:pipeline-edit-op', cb),
    onPipelineDraftAttempt: (
      cb: (p: RendererEvents['event:pipeline-draft-attempt']) => void,
    ): (() => void) => subscribe('event:pipeline-draft-attempt', cb),
    onPipelineStreamDone: (
      cb: (p: RendererEvents['event:pipeline-stream-done']) => void,
    ): (() => void) => subscribe('event:pipeline-stream-done', cb),
    onPipelineAuditReport: (
      cb: (p: RendererEvents['event:pipeline-audit-report']) => void,
    ): (() => void) => subscribe('event:pipeline-audit-report', cb),
    onOauthProgress: (
      cb: (p: RendererEvents['event:oauth-progress']) => void,
    ): (() => void) => subscribe('event:oauth-progress', cb),
    onBookChanged: (cb: () => void): (() => void) =>
      subscribe('event:book-changed', () => cb()),
    onProviderChanged: (cb: () => void): (() => void) =>
      subscribe('event:provider-changed', cb),
    onPromptsChanged: (cb: () => void): (() => void) =>
      subscribe('event:prompts-changed', cb),
    onSkillsChanged: (cb: () => void): (() => void) =>
      subscribe('event:skills-changed', cb),
  },
} as const

contextBridge.exposeInMainWorld('muses', api)

export type MusesApi = typeof api
// Re-export so global.d.ts can build off it
export type {
  BookSummary,
  ChapterTagLite,
  ModelEntry,
  PresetProvider,
  ProviderProfile,
  ProviderTestResult,
  AuditGateSummary,
  Session,
  SessionRef,
  UiState,
  RouterConfig,
}
