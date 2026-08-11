import type {
  AuditGateSummary,
  BookFileSnapshot,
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
  // ── P8-2 S4: codex lifecycle
  CodexChangedEvent,
  CodexHistoryRef,
  CodexIntegrityReport,
  // ── P9 proposal review
  CodexProposalUpdatedEvent,
  // ── live-runs contract (Agents Kanban)
  LiveRun,
  LiveRunCommand,
} from '../../../shared/ipc-contract'
import type {
  ChatMessageMetadata,
  Session,
  SessionRef,
  UiState,
} from '../../../shared/session'
import type {
  CandidateToken,
  CodexEntry,
  CodexEntryInput,
  MusesEvent,
  RouterConfig,
  OutlineDocument,
  ScratchpadDocument,
} from '@muses/writing-contracts'

export type ContinuitySidecarResolvePayload = {
  action: 'confirm' | 'override-unavailable'
  token?: CandidateToken
}

/** Renderer view of continuity:get-state once P7-3 sidecar + writeback are wired. */
export type ContinuityAuditStateView = IpcResponse['continuity:get-state']

export {}

declare global {
  interface Window {
    muses: {
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
        isMaximized: () => Promise<boolean>
        onMaximizedChange: (cb: (maximized: boolean) => void) => () => void
      }
      pipeline: {
        status: () => Promise<PipelineStatus>
        beginChapterFullRun: (
          input: IpcRequest['pipeline:begin-chapter-full-run'],
        ) => Promise<{ runId: string }>
        resolveReviseGate: (
          input: IpcRequest['pipeline:resolve-revise-gate'],
        ) => Promise<void>
        resolveStoryConflict: (
          input: IpcRequest['pipeline:resolve-story-conflict'],
        ) => Promise<IpcResponse['pipeline:resolve-story-conflict']>
        abort: (input?: IpcRequest['pipeline:abort']) => Promise<void>
        purgeStagedRun: (
          runId: string,
        ) => Promise<IpcResponse['pipeline:purge-staged-run']>
        retryStagedStage: (
          runId: string,
          chapter: number,
        ) => Promise<IpcResponse['pipeline:retry-staged-stage']>
        resumeStagedRun: (
          runId: string,
          chapter: number,
        ) => Promise<IpcResponse['pipeline:resume-staged-run']>
        takeoverStagedRun: (
          chapter: number,
          modelOverride?: IpcRequest['pipeline:takeover-staged-run']['modelOverride'],
        ) => Promise<IpcResponse['pipeline:takeover-staged-run']>
        releaseStagedStage: (
          runId: string,
          chapter: number,
        ) => Promise<IpcResponse['pipeline:release-staged-stage']>
        bootstrapArchitectCycle: (
          bookId: string,
        ) => Promise<IpcResponse['pipeline:bootstrap-architect-cycle']>
        retryArchitect: (
          bookId: string,
        ) => Promise<IpcResponse['pipeline:retry-architect']>
        saveManualBookBibleEdit: (
          input: IpcRequest['pipeline:save-manual-bookbible-edit'],
        ) => Promise<IpcResponse['pipeline:save-manual-bookbible-edit']>
        listBibleRevisions: (
          input: IpcRequest['pipeline:list-bible-revisions'],
        ) => Promise<IpcResponse['pipeline:list-bible-revisions']>
        restoreBibleRevision: (
          input: IpcRequest['pipeline:restore-bible-revision'],
        ) => Promise<IpcResponse['pipeline:restore-bible-revision']>
        requestRevisionReaudit: (
          bookId: string,
          draftIndex: number,
          revision?: number,
        ) => Promise<void>
        streamArchitectCycle: (bookId: string, reviewFeedback?: string) => Promise<{ draftIndex: number }>
        reviseBookSynopsis: (
          input: IpcRequest['pipeline:revise-book-synopsis'],
        ) => Promise<IpcResponse['pipeline:revise-book-synopsis']>
        retryBookSynopsis: (
          input: IpcRequest['pipeline:retry-book-synopsis'],
        ) => Promise<IpcResponse['pipeline:retry-book-synopsis']>
        saveAuthorSynopsis: (
          input: IpcRequest['pipeline:save-author-synopsis'],
        ) => Promise<IpcResponse['pipeline:save-author-synopsis']>
        /** Optional during renderer HMR until Electron reloads the updated preload bridge. */
        discardBookSynopsisCandidates?: (
          input: IpcRequest['pipeline:discard-book-synopsis-candidates'],
        ) => Promise<IpcResponse['pipeline:discard-book-synopsis-candidates']>
        resumeArchitect: (bookId: string, draftIndex: number) => Promise<{ draftIndex: number }>
        discardGeneratingDraft: (bookId: string, draftIndex: number) => Promise<void>
        reauditDraft: (
          bookId: string,
          draftIndex: number,
          revision?: number,
          mode?: 'foundation' | 'auto',
        ) => Promise<void>
        renameBookBibleRevision: (
          input: IpcRequest['pipeline:rename-bookbible-revision'],
        ) => Promise<IpcResponse['pipeline:rename-bookbible-revision']>
        approveBookBibleSecret: (
          input: IpcRequest['pipeline:approve-bookbible-secret'],
        ) => Promise<IpcResponse['pipeline:approve-bookbible-secret']>
        purgeBookBibleRevision: (
          input: IpcRequest['pipeline:purge-bookbible-revision'],
        ) => Promise<IpcResponse['pipeline:purge-bookbible-revision']>
        setBookBibleFinal: (
          bookId: string,
          draftIndex: number,
          revision?: number,
          expectedSynopsisVersion?: number,
        ) => Promise<IpcResponse['pipeline:set-bookbible-final']>
        listBookBibleDrafts: (
          bookId: string,
        ) => Promise<IpcResponse['pipeline:list-bookbible-drafts']>
        readBookBibleDraft: (
          bookId: string,
          draftIndex: number,
        ) => Promise<IpcResponse['pipeline:read-bookbible-draft']>
        readWorkingSidecar: (
          bookId: string,
          draftIndex: number,
        ) => Promise<IpcResponse['pipeline:read-working-sidecar']>
        discardWorkingSidecar: (
          bookId: string,
          draftIndex: number,
        ) => Promise<void>
        setBookBibleMarkerIssueState: (
          input: IpcRequest['pipeline:set-bookbible-marker-issue-state'],
        ) => Promise<IpcResponse['pipeline:set-bookbible-marker-issue-state']>
        runBookBibleMarker: (
          input: IpcRequest['pipeline:run-bookbible-marker'],
        ) => Promise<IpcResponse['pipeline:run-bookbible-marker']>
        startBookBibleRevisionStream: (
          input: IpcRequest['pipeline:start-bookbible-revision-stream'],
        ) => Promise<IpcResponse['pipeline:start-bookbible-revision-stream']>
        startBookBibleBatchRevision: (
          input: IpcRequest['pipeline:start-bookbible-batch-revision'],
        ) => Promise<IpcResponse['pipeline:start-bookbible-batch-revision']>
        stopBookBibleRevisionStream: (
          input: IpcRequest['pipeline:stop-bookbible-revision-stream'],
        ) => Promise<IpcResponse['pipeline:stop-bookbible-revision-stream']>
        acceptBookBibleRevision: (
          input: IpcRequest['pipeline:accept-bookbible-revision'],
        ) => Promise<IpcResponse['pipeline:accept-bookbible-revision']>
      }
      provider: {
        list: () => Promise<ProviderProfile[]>
        listPresets: () => Promise<PresetProvider[]>
        add: (profile: ProviderProfile) => Promise<ProviderProfile>
        update: (
          id: string,
          patch: Partial<ProviderProfile>,
        ) => Promise<ProviderProfile>
        remove: (id: string) => Promise<void>
        setEnabled: (id: string, enabled: boolean) => Promise<void>
        addModel: (providerId: string, model: ModelEntry) => Promise<ProviderProfile>
        updateModel: (
          providerId: string,
          slug: string,
          patch: Partial<ModelEntry>,
        ) => Promise<ProviderProfile>
        removeModel: (providerId: string, slug: string) => Promise<ProviderProfile>
        test: (providerId: string) => Promise<ProviderTestResult>
        testDraft: (profile: ProviderProfile) => Promise<ProviderTestResult>
        testAll: () => Promise<Record<string, ProviderTestResult>>
        testModel: (providerId: string, modelSlug: string) => Promise<ProviderTestResult>
        fetchModels: (input: IpcRequest['provider:fetch-models']) => Promise<IpcResponse['provider:fetch-models']>
      }
      oracle: {
        parseSlash: (
          input: IpcRequest['oracle:parse-slash'],
        ) => Promise<IpcResponse['oracle:parse-slash']>
        consentPreview: (
          input: IpcRequest['oracle:consent-preview'],
        ) => Promise<IpcResponse['oracle:consent-preview']>
        resolveRoute: () => Promise<IpcResponse['oracle:resolve-route']>
        runInSession: (
          input: IpcRequest['oracle:run-in-session'],
        ) => Promise<IpcResponse['oracle:run-in-session']>
        cancel: (
          input?: IpcRequest['oracle:cancel'],
        ) => Promise<IpcResponse['oracle:cancel']>
      }
      routing: {
        get: () => Promise<RouterConfig>
        set: (cfg: RouterConfig) => Promise<{ ok: true }>
        onUpdated: (cb: (cfg: RouterConfig) => void) => () => void
      }
      continuityAudit: {
        get: () => Promise<{ intervalChapters: number }>
        set: (cfg: { intervalChapters: number }) => Promise<{ ok: true }>
        getState: () => Promise<ContinuityAuditStateView>
        resolveIntervalSuggestion: (
          payload: IpcRequest['continuity:resolve-interval-suggestion'],
        ) => Promise<IpcResponse['continuity:resolve-interval-suggestion']>
        runNow: () => Promise<unknown>
        resolveGate: (payload: IpcRequest['continuity:resolve-gate']) => Promise<void>
        resolveSidecar: (payload: ContinuitySidecarResolvePayload) => Promise<IpcResponse['continuity:resolve-sidecar']>
        applyRulePatch: (patchId: string) => Promise<IpcResponse['continuity:apply-rule-patch']>
        rejectRulePatch: (patchId: string) => Promise<IpcResponse['continuity:reject-rule-patch']>
        onUpdated: (cb: (cfg: { intervalChapters: number }) => void) => () => void
        onGateUpdated: (
          cb: (p: RendererEvents['event:continuity-audit-gate']) => void,
        ) => () => void
      }
      runs: {
        list: () => Promise<IpcResponse['runs:list']>
        read: (runId: string, bookId?: string) => Promise<IpcResponse['runs:read']>
      }
      liveRuns: {
        list: () => Promise<IpcResponse['live-runs:list']>
        command: (runId: string, command: LiveRunCommand) => Promise<IpcResponse['live-runs:command']>
        onChanged: (cb: (payload: RendererEvents['event:live-runs-changed']) => void) => () => void
      }
      drafts: {
        readAttempt: (
          input: IpcRequest['drafts:read-attempt'],
        ) => Promise<IpcResponse['drafts:read-attempt']>
      }
      gateDraft: {
        read: (runId: string) => Promise<IpcResponse['gate-draft:read']>
        save: (
          runId: string,
          draft: IpcRequest['gate-draft:save']['draft'],
        ) => Promise<IpcResponse['gate-draft:save']>
        clear: (runId: string) => Promise<IpcResponse['gate-draft:clear']>
      }
      audit: {
        readChapter: (
          input: IpcRequest['audit:read-chapter'],
        ) => Promise<IpcResponse['audit:read-chapter']>
        resolveIssue: (
          input: IpcRequest['audit:resolve-issue'],
        ) => Promise<IpcResponse['audit:resolve-issue']>
      }
      prompts: {
        list: () => Promise<IpcResponse['prompts:list']>
        listTemplates: () => Promise<IpcResponse['prompts:list-templates']>
        get: (id: string) => Promise<IpcResponse['prompts:get']>
        update: (
          id: string,
          body: string,
          metaPatch?: IpcRequest['prompts:update']['metaPatch'],
        ) => Promise<IpcResponse['prompts:update']>
        addCustom: (
          input: IpcRequest['prompts:add-custom'],
        ) => Promise<IpcResponse['prompts:add-custom']>
        deleteCustom: (id: string) => Promise<IpcResponse['prompts:delete-custom']>
        reset: (id: string) => Promise<IpcResponse['prompts:reset']>
        readRevisions: (promptId: string) => Promise<IpcResponse['prompts:read-revisions']>
        restoreRevision: (
          promptId: string,
          revision: number,
        ) => Promise<IpcResponse['prompts:restore-revision']>
        updateTemplateVariables: (
          promptId: string,
          variables: IpcRequest['prompts:update-template-variables']['variables'],
        ) => Promise<IpcResponse['prompts:update-template-variables']>
        setRoleBinding: (
          role: 'system' | 'plan' | 'sideChat',
          promptId: string,
        ) => Promise<IpcResponse['prompts:set-role-binding']>
        revealInFolder: (id: string) => Promise<IpcResponse['prompts:reveal-in-folder']>
      }
      bookshelf: {
        list: () => Promise<IpcResponse['bookshelf:list']>
        read: (entryId: string) => Promise<IpcResponse['bookshelf:read']>
        updateMeta: (
          input: IpcRequest['bookshelf:update-meta'],
        ) => Promise<IpcResponse['bookshelf:update-meta']>
        updateSynopsis: (
          input: IpcRequest['bookshelf:update-synopsis'],
        ) => Promise<IpcResponse['bookshelf:update-synopsis']>
        readSynopsisState: (
          entryId: string,
        ) => Promise<IpcResponse['bookshelf:read-synopsis-state']>
        restoreSynopsis: (
          input: IpcRequest['bookshelf:restore-synopsis'],
        ) => Promise<IpcResponse['bookshelf:restore-synopsis']>
        acceptSynopsisProposal: (
          input: IpcRequest['bookshelf:accept-synopsis-proposal'],
        ) => Promise<IpcResponse['bookshelf:accept-synopsis-proposal']>
        remove: (entryId: string) => Promise<IpcResponse['bookshelf:remove']>
        discover: (
          input: IpcRequest['bookshelf:discover'],
        ) => Promise<IpcResponse['bookshelf:discover']>
        import: (
          input: IpcRequest['bookshelf:import'],
        ) => Promise<IpcResponse['bookshelf:import']>
        onBookshelfUpdated: (
          cb: (payload: RendererEvents['event:bookshelf-updated']) => void,
        ) => () => void
      }
      promptBinding: {
        list: () => Promise<IpcResponse['prompt-binding:list']>
        set: (
          input: IpcRequest['prompt-binding:set'],
        ) => Promise<IpcResponse['prompt-binding:set']>
        remove: (entryId: string) => Promise<IpcResponse['prompt-binding:remove']>
      }
      skills: {
        list: () => Promise<IpcResponse['skills:list']>
        get: (name: string) => Promise<IpcResponse['skills:get']>
        update: (
          name: string,
          body: string,
          metaPatch?: IpcRequest['skills:update']['metaPatch'],
        ) => Promise<IpcResponse['skills:update']>
        addCustom: (
          input: IpcRequest['skills:add-custom'],
        ) => Promise<IpcResponse['skills:add-custom']>
        deleteCustom: (name: string) => Promise<IpcResponse['skills:delete-custom']>
        setEnabled: (name: string, enabled: boolean) => Promise<IpcResponse['skills:set-enabled']>
        revealInFolder: (name: string) => Promise<IpcResponse['skills:reveal-in-folder']>
      }
      book: {
        listRecent: () => Promise<BookSummary[]>
        open: (path: string) => Promise<BookSummary>
        create: (input: IpcRequest['book:create']) => Promise<BookSummary>
        getCurrent: () => Promise<BookSummary | null>
        close: () => Promise<void>
        upgradeFoundationV2: (
          bookId: string,
          sourceDraftIndex: number,
        ) => Promise<IpcResponse['book:upgrade-foundation-v2']>
      }
      session: {
        listScratch: () => Promise<SessionRef[]>
        listByBook: (bookId: string) => Promise<SessionRef[]>
        createScratch: (title?: string) => Promise<SessionRef>
        createInBook: (bookId: string, title?: string) => Promise<SessionRef>
        read: (id: string) => Promise<Session>
        appendMessage: (
          sessionId: string,
          text: string,
          metadata?: ChatMessageMetadata,
        ) => Promise<IpcResponse['session:append-message']>
        answerQuestion: (
          input: IpcRequest['session:answer-question'],
        ) => Promise<IpcResponse['session:answer-question']>
        recoverFoundation: (
          input: IpcRequest['session:recover-foundation'],
        ) => Promise<IpcResponse['session:recover-foundation']>
        foundationCommand: (
          input: IpcRequest['foundation:command'],
        ) => Promise<IpcResponse['foundation:command']>
        rewindTo: (sessionId: string, messageId: string) => Promise<IpcResponse['session:rewind-to']>
        regenerateLast: (sessionId: string) => Promise<IpcResponse['session:regenerate-last']>
        editAndResend: (
          sessionId: string,
          messageId: string,
          newContent: string,
          metadata?: ChatMessageMetadata,
        ) => Promise<IpcResponse['session:edit-and-resend']>
        setActiveVersion: (
          sessionId: string,
          versionGroupId: string,
          versionIndex: number,
        ) => Promise<SessionRef>
        rename: (id: string, title: string) => Promise<SessionRef>
        delete: (id: string) => Promise<void>
        adoptToBook: (
          sessionId: string,
          bookCreate: IpcRequest['book:create'],
          briefGuard?: Omit<IpcRequest['session:adopt-to-book'], 'sessionId' | 'bookCreate'>,
        ) => Promise<IpcResponse['session:adopt-to-book']>
        stopChat: (sessionId: string) => Promise<{ ok: boolean; reason?: 'no-active-stream' }>
        togglePin: (id: string) => Promise<SessionRef>
        clearMessages: (sessionId: string) => Promise<SessionRef>
      }
      chat: {
        resolveToolCall: (
          input: IpcRequest['chat:resolve-tool-call'],
        ) => Promise<IpcResponse['chat:resolve-tool-call']>
        onToolCallProposal: (
          cb: (p: RendererEvents['event:tool-call-proposal']) => void,
        ) => () => void
        onToolCallState: (
          cb: (p: RendererEvents['event:tool-call-state']) => void,
        ) => () => void
      }
      oauth: {
        start: (providerId: string) => Promise<IpcResponse['oauth:start']>
        status: () => Promise<IpcResponse['oauth:status']>
        cancel: () => Promise<IpcResponse['oauth:cancel']>
        submitCode: (code: string) => Promise<IpcResponse['oauth:submit-code']>
        listAccounts: (providerId?: string) => Promise<IpcResponse['oauth:list-accounts']>
        renameAccount: (ref: string, label: string) => Promise<IpcResponse['oauth:rename-account']>
        selectAccount: (
          providerId: string,
          ref: string,
        ) => Promise<IpcResponse['oauth:select-account']>
        deleteAccount: (
          providerId: string,
          ref: string,
        ) => Promise<IpcResponse['oauth:delete-account']>
      }
      uiState: {
        read: (scope: IpcRequest['ui-state:read']['scope']) => Promise<UiState>
        write: (scope: IpcRequest['ui-state:write']['scope'], state: Partial<UiState>) => Promise<void>
      }
      fs: {
        scanBook: (bookId: string) => Promise<BookFileSnapshot>
        readFile: (
          bookId: string,
          relPath: string,
          extract?: IpcRequest['fs:read-file']['extract'],
        ) => Promise<IpcResponse['fs:read-file']>
    writeFile: (
      bookId: string,
      relPath: string,
      content: string,
    ) => Promise<IpcResponse['fs:write-file']>
      }
      editorPrompt: {
        assemble: (
          req: IpcRequest['editor-prompt:assemble'],
        ) => Promise<IpcResponse['editor-prompt:assemble']>
        run: (
          req: IpcRequest['editor-prompt:run'],
        ) => Promise<IpcResponse['editor-prompt:run']>
        stop: (streamId: string) => Promise<IpcResponse['editor-prompt:stop']>
      }
      settings: {
        getTheme: () => Promise<Theme>
        setTheme: (theme: Theme) => Promise<void>
      }
      dialog: {
        pickFolder: () => Promise<{ path: string | null }>
        saveTextFile: (
          input: IpcRequest['dialog:save-text-file'],
        ) => Promise<IpcResponse['dialog:save-text-file']>
      }
      shell: {
        openExternal: (url: string) => Promise<void>
      }
      outline: {
        load: (bookId: string) => Promise<OutlineDocument>
        createNode: (input: { bookId: string; parentId: string; node: unknown; position?: number; expectedVersion: number }) => Promise<OutlineDocument>
        updateNode: (input: { bookId: string; nodeId: string; patch: unknown; expectedVersion: number }) => Promise<OutlineDocument>
        deleteNode: (input: { bookId: string; nodeId: string; expectedVersion: number }) => Promise<OutlineDocument>
        moveNode: (input: { bookId: string; nodeId: string; newParentId: string; position?: number; expectedVersion: number }) => Promise<OutlineDocument>
        reorderChildren: (input: { bookId: string; parentId: string; newOrder: string[]; expectedVersion: number }) => Promise<OutlineDocument>
        updateSynopsis: (input: { bookId: string; nodeId: string; synopsisPatch: unknown; expectedVersion: number }) => Promise<OutlineDocument>
        certify: (input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }) => Promise<OutlineDocument>
        addPlan: (input: { bookId: string; nodeId: string; plan: unknown; expectedVersion: number }) => Promise<OutlineDocument>
        setActivePlan: (input: { bookId: string; nodeId: string; planId: string; expectedVersion: number }) => Promise<OutlineDocument>
        updatePlanStatus: (input: { bookId: string; planId: string; status: string; expectedVersion: number }) => Promise<OutlineDocument>
        markStale: (input: { bookId: string; nodeId: string; expectedVersion: number }) => Promise<OutlineDocument>
        generatePlan: (
          input: IpcRequest['outline:generate-plan'],
        ) => Promise<IpcResponse['outline:generate-plan']>
        abortGeneratePlan: (
          input: IpcRequest['outline:abort-generate-plan'],
        ) => Promise<IpcResponse['outline:abort-generate-plan']>
        chapterPreviews: (
          input: IpcRequest['outline:chapter-previews'],
        ) => Promise<IpcResponse['outline:chapter-previews']>
        onChange: (cb: (doc: OutlineDocument) => void) => () => void
        // -- Ship 3 Outliner IPC surface (renderer-facing contract) --
        // Single source of truth: the named ipc-contract types below (tuna
        // D1/D2/D3/D4/D5). preload/index.ts + main/ipc/outline-handlers.ts
        // reference the same types, so tsc enforces alignment across all
        // three layers. Guardrail #11/#17: renderer never imports writing-core;
        // all proposal ops go through preload IPC.
        //
        // D1: runOutliner uses baseDocumentVersion (async run stamps its own
        // base version at produce time — not a version guard).
        // D2: both run events carry bookId for the per-book useOutlinerRun filter.
        // D3: applyItems returns impactSet (cascade badge flow) + newVersion.
        // D4: resolveProposal resolution is rejected|cancelled (accepted/reverted
        // are set internally by apply/revert, never by the renderer).
        // D5: cancelOutliner returns {cancelled}; revert/resolve/acknowledge
        // return the updated OutlineDocument.
        runOutliner: (input: OutlinerRunInput) => Promise<OutlinerRunResult>
        cancelOutliner: (input: CancelOutlinerInput) => Promise<{ cancelled: boolean }>
        applyItems: (input: ApplyItemsInput) => Promise<ApplyItemsResult>
        revertProposal: (input: RevertProposalInput) => Promise<OutlineDocument>
        resolveProposal: (input: ResolveProposalInput) => Promise<OutlineDocument>
        acknowledgeImpact: (input: AcknowledgeImpactInput) => Promise<OutlineDocument>
        acknowledgeImpacts: (input: AcknowledgeImpactsInput) => Promise<OutlineDocument>
        onOutlinerComplete: (
          cb: (payload: OutlinerCompletePayload) => void,
        ) => () => void
        onOutlinerFailed: (
          cb: (payload: OutlinerFailedPayload) => void,
        ) => () => void
      }
      codex: {
        list: (bookId: string) => Promise<CodexEntry[]>
        read: (bookId: string, id: string) => Promise<CodexEntry | null>
        /** OCC: expectedVersion null = create; number = update at that version (no lookup). */
        upsert: (
          bookId: string,
          entry: CodexEntryInput,
          expectedVersion: number | null,
        ) => Promise<CodexEntry>
        delete: (
          bookId: string,
          id: string,
          expectedVersion: number,
        ) => Promise<{ deleted: boolean; report: CodexIntegrityReport }>
        history: (bookId: string, id: string) => Promise<CodexHistoryRef[]>
        integrity: (bookId: string) => Promise<CodexIntegrityReport>
        onChange: (cb: (payload: CodexChangedEvent) => void) => () => void
      }
      codexProposal: {
        list: (
          input: IpcRequest['codex-proposal:list'],
        ) => Promise<IpcResponse['codex-proposal:list']>
        read: (
          input: IpcRequest['codex-proposal:read'],
        ) => Promise<IpcResponse['codex-proposal:read']>
        accept: (
          input: IpcRequest['codex-proposal:accept'],
        ) => Promise<IpcResponse['codex-proposal:accept']>
        acceptEdited: (
          input: IpcRequest['codex-proposal:accept-edited'],
        ) => Promise<IpcResponse['codex-proposal:accept-edited']>
        reject: (
          input: IpcRequest['codex-proposal:reject'],
        ) => Promise<IpcResponse['codex-proposal:reject']>
        onChange: (cb: (payload: CodexProposalUpdatedEvent) => void) => () => void
      }
      editProposal: {
        create: (
          input: IpcRequest['edit-proposal:create'],
        ) => Promise<IpcResponse['edit-proposal:create']>
        list: (
          input: IpcRequest['edit-proposal:list'],
        ) => Promise<IpcResponse['edit-proposal:list']>
        read: (
          input: IpcRequest['edit-proposal:read'],
        ) => Promise<IpcResponse['edit-proposal:read']>
        resolve: (
          input: IpcRequest['edit-proposal:resolve'],
        ) => Promise<IpcResponse['edit-proposal:resolve']>
        applyItems: (
          input: IpcRequest['edit-proposal:apply-items'],
        ) => Promise<IpcResponse['edit-proposal:apply-items']>
        revertItem: (
          input: IpcRequest['edit-proposal:revert-item'],
        ) => Promise<IpcResponse['edit-proposal:revert-item']>
      }
      scratchpad: {
        load: (bookId: string) => Promise<ScratchpadDocument>
        save: (bookId: string, notes: string) => Promise<ScratchpadDocument>
        onChange: (cb: (bookId: string, doc: ScratchpadDocument) => void) => () => void
      }
      events: {
        onMusesEvent: (cb: (event: MusesEvent) => void) => () => void
        onLog: (cb: (line: LogLine) => void) => () => void
        onPipelinePhase: (
          cb: (p: RendererEvents['event:pipeline-phase']) => void,
        ) => () => void
        onPipelineStageExited: (
          cb: (p: RendererEvents['event:pipeline-stage-exited']) => void,
        ) => () => void
        onComposerContext: (
          cb: (p: RendererEvents['event:composer-context']) => void,
        ) => () => void
        onGateAutoApproved: (
          cb: (p: RendererEvents['event:gate-auto-approved']) => void,
        ) => () => void
        onStagedOutlineClaimed: (
          cb: (p: RendererEvents['event:staged-outline-claimed']) => void,
        ) => () => void
        onReviseGatePending: (
          cb: (p: RendererEvents['event:revise-gate-pending']) => void,
        ) => () => void
        onRunError: (
          cb: (p: RendererEvents['event:run-error']) => void,
        ) => () => void
        onRunCompleted: (
          cb: (p: RendererEvents['event:run-completed']) => void,
        ) => () => void
        onRunEnded: (
          cb: (p: RendererEvents['event:run-ended']) => void,
        ) => () => void
        onRunStaged: (
          cb: (p: RendererEvents['event:run-staged']) => void,
        ) => () => void
        onRunPurged: (
          cb: (p: RendererEvents['event:run-purged']) => void,
        ) => () => void
        onStageRetryStarted: (
          cb: (p: RendererEvents['event:stage-retry-started']) => void,
        ) => () => void
        onStageResumeStarted: (
          cb: (p: RendererEvents['event:stage-resume-started']) => void,
        ) => () => void
        onStageReleased: (
          cb: (p: RendererEvents['event:stage-released']) => void,
        ) => () => void
        onChapterSaved: (
          cb: (p: RendererEvents['event:chapter-saved']) => void,
        ) => () => void
        onBookBibleDraftCreated: (
          cb: (p: RendererEvents['event:bookbible-draft-created']) => void,
        ) => () => void
        onBookBibleDraftAudited: (
          cb: (p: RendererEvents['event:bookbible-draft-audited']) => void,
        ) => () => void
        onBookBibleFinalSet: (
          cb: (p: RendererEvents['event:bookbible-final-set']) => void,
        ) => () => void
        onBookBibleLiveEdited: (
          cb: (p: RendererEvents['event:bookbible-live-edited']) => void,
        ) => () => void
        onEditProposalUpdated: (
          cb: (p: RendererEvents['event:edit-proposal-updated']) => void,
        ) => () => void
        onBookBibleDraftDeleted: (
          cb: (p: RendererEvents['event:bookbible-draft-deleted']) => void,
        ) => () => void
        onBookBibleSectionCompleted: (cb: (p: RendererEvents['event:bookbible-section-completed']) => void) => () => void
        onBookBibleSectionProgress: (cb: (p: RendererEvents['event:bookbible-section-progress']) => void) => () => void
        onBookBibleRevisionsChanged: (cb: (p: RendererEvents['event:bookbible-revisions-changed']) => void) => () => void
        onBookBibleRunStage: (cb: (p: RendererEvents['event:bookbible-run-stage']) => void) => () => void
        onBookBibleSynopsisStatus: (cb: (p: RendererEvents['event:bookbible-synopsis-status']) => void) => () => void
        onBookBibleMarkerUpdated: (
          cb: (p: RendererEvents['event:bookbible-marker-updated']) => void,
        ) => () => void
        onBookBibleRevisionDelta: (
          cb: (p: RendererEvents['event:bookbible-revision-delta']) => void,
        ) => () => void
        onBookBibleRevisionOperation: (
          cb: (p: RendererEvents['event:bookbible-revision-operation']) => void,
        ) => () => void
        onBookBibleRevisionDone: (
          cb: (p: RendererEvents['event:bookbible-revision-done']) => void,
        ) => () => void
        onBookFilesChanged: (
          cb: (p: RendererEvents['event:book-files-changed']) => void,
        ) => () => void
        onSessionCreated: (
          cb: (p: RendererEvents['event:session-created']) => void,
        ) => () => void
        onSessionUpdated: (
          cb: (p: RendererEvents['event:session-updated']) => void,
        ) => () => void
        onSessionDeleted: (
          cb: (p: RendererEvents['event:session-deleted']) => void,
        ) => () => void
        onChatStreaming: (
          cb: (p: RendererEvents['event:chat-streaming']) => void,
        ) => () => void
        onChatStreamingDone: (
          cb: (p: RendererEvents['event:chat-streaming-done']) => void,
        ) => () => void
        onChatStreamingRollback: (
          cb: (p: RendererEvents['event:chat-streaming-rollback']) => void,
        ) => () => void
        onEditorStream: (
          cb: (p: RendererEvents['event:editor-stream']) => void,
        ) => () => void
        onEditorStreamDone: (
          cb: (p: RendererEvents['event:editor-stream-done']) => void,
        ) => () => void
        onPipelineStream: (
          cb: (p: RendererEvents['event:pipeline-stream']) => void,
        ) => () => void
        onPipelineEditOp: (
          cb: (p: RendererEvents['event:pipeline-edit-op']) => void,
        ) => () => void
        onPipelineDraftAttempt: (
          cb: (p: RendererEvents['event:pipeline-draft-attempt']) => void,
        ) => () => void
        onPipelineStreamDone: (
          cb: (p: RendererEvents['event:pipeline-stream-done']) => void,
        ) => () => void
        onPipelineAuditReport: (
          cb: (p: RendererEvents['event:pipeline-audit-report']) => void,
        ) => () => void
        onOauthProgress: (
          cb: (p: RendererEvents['event:oauth-progress']) => void,
        ) => () => void
        onBookChanged: (cb: () => void) => () => void
        onProviderChanged: (cb: () => void) => () => void
        onPromptsChanged: (cb: () => void) => () => void
        onSkillsChanged: (cb: () => void) => () => void
      }
    }
  }
  // re-export for direct import as needed in TSX
  type MusesAuditGateSummary = AuditGateSummary
  type MusesChapterTagLite = ChapterTagLite
}
