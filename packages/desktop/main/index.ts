import { app, BrowserWindow, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { wireEventBridge } from './ipc/event-bridge'
import { wireBookHandlers } from './ipc/book-handlers'
import { wireBookshelfHandlers } from './ipc/bookshelf-handlers'
import { wirePromptBindingHandlers } from './ipc/prompt-binding-handlers'
import { wireSessionHandlers, makeBroadcast } from './ipc/session-handlers'
import { wireUiStateHandlers } from './ipc/ui-state-handlers'
import { wirePipelineHandlers, abortGeneratePlan, abortActiveRun, resumeStagedRun, retryStagedStage, getLiveRunsRegistry, hasPendingReviseGate, hasPendingContinuityGate } from './ipc/pipeline-handlers'
import { wireOrchestratorHandlers } from './ipc/orchestrator-handlers'
import { wireSettingsHandlers } from './ipc/settings-handlers'
import { wireFsHandlers } from './ipc/fs-handlers'
import { wireProviderHandlers } from './ipc/provider-handlers'
import { wireOutlineHandlers, composeBibleSummary } from './ipc/outline-handlers'
import { wireCodexHandlers } from './ipc/codex-handlers'
import { wireEditProposalHandlers } from './ipc/edit-proposal-handlers'
import { wireCodexProposalHandlers } from './ipc/codex-proposal-handlers'
import { wireScratchpadHandlers } from './ipc/scratchpad-handlers'
import { registerRoutingHandlers } from './ipc/routing-handlers'
import { wireDialogHandlers } from './ipc/dialog-handlers'
import { wireShellHandlers } from './ipc/shell-handlers'
import { wirePromptsHandlers } from './ipc/prompts-handlers'
import { createPromptTemplateStore } from './prompts/prompt-template-store'
import { createPromptBindingStore } from './prompts/prompt-binding-store'
import { wireEditorPromptHandlers } from './ipc/editor-prompt-handlers'
import { wireSkillsHandlers } from './ipc/skills-handlers'
import { wireOauthHandlers } from './ipc/oauth-handlers'
import { wireOracleHandlers } from './ipc/oracle-handlers'
import { registerAuditCommentHandlers } from './ipc/audit-comments'
import { registerLiveRunsHandlers } from './ipc/live-runs-handlers'
import { LiveRunRegistry } from './runs/live-run-registry'
import { OauthStore } from './oauth/oauth-store'
import { registerGoogleGeminiCliTransport } from './providers/adapter/compat/google-gemini-cli/register'
import { stopLogsTail, wireLogsTail } from './ipc/logs-tail'
import { settingsStore } from './stores/settings-store'
import { SessionStore } from './sessions/session-store'
import { UiStateStore } from './sessions/ui-state-store'
import { bookManager } from './book/book-manager'
import { bookStore } from './book/book-store'
import { createBookshelfStore } from './book/bookshelf-store'
import { maybeRestoreActiveBook, migrateRecentsToBookshelf } from './book/bookshelf-bootstrap'
import { BookWatcher } from './book/book-watcher'
import { providerStore } from './providers/provider-store'
import { PRESET_CATALOG } from './providers/preset-catalog'
import {
  reconcileOauthProfileModels,
} from './providers/oauth-model-catalog'
import { adapterForOauthProvider } from './providers/adapter/adapters'
import { registryManifestCatalog } from './providers/model-manifest'
import type { CatalogResult } from '../shared/catalog-types'
import type { ProviderProfile } from '../shared/ipc-contract'
import { PipelineHost } from './pipeline-host'
import { resolveOutlineAgentRoute } from './outline-agent-route'
import {
  AgentRegistry,
  installLlmKeepAliveDispatcher,
  isCodexRevealed,
  renderCodexBookRules,
  type AgentContext,
} from '@muses/writing-core'
import { OutlinerAgent } from '@muses/writing-agents'
import type { DraftProposal } from '@muses/writing-contracts'
import { maybeSeedTestProvider } from './dev-seed'

/**
 * Ship 3: standalone agent registry for the outliner workshop tool. Kept
 * separate from the chapter-pipeline registry in book-manager — the outliner
 * is invoked on demand from the outline workshop, not as a pipeline stage,
 * so it gets its own registry + a synthetic 'idle' AgentContext stage.
 */
const outlineAgentRegistry = new AgentRegistry()
outlineAgentRegistry.register(new OutlinerAgent({}))

const __dirname = dirname(fileURLToPath(import.meta.url))

function parnassusUserDir(): string {
  // app.getPath('userData') requires the app event loop to be ready — wrap in
  // try/catch so the module loads cleanly even before app.whenReady fires.
  try {
    return join(app.getPath('userData'), 'parnassus')
  } catch {
    return join(homedir(), '.parnassus')
  }
}

function resolveBuiltinPromptsDir(): string {
  const appPath = app.getAppPath()
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'prompts-builtin'),
        join(appPath, 'main', 'prompts', 'builtin'),
      ]
    : [
        join(appPath, 'main', 'prompts', 'builtin'),
        join(__dirname, '..', '..', 'main', 'prompts', 'builtin'),
        join(process.cwd(), 'main', 'prompts', 'builtin'),
        join(process.cwd(), 'packages', 'desktop', 'main', 'prompts', 'builtin'),
      ]
  return (
    candidates.find((candidate) => existsSync(candidate)) ??
    candidates[0] ??
    join(appPath, 'main', 'prompts', 'builtin')
  )
}

function resolveBuiltinSkillsDir(): string {
  const appPath = app.getAppPath()
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'skills-builtin'),
        join(appPath, 'main', 'skills', 'builtin'),
      ]
    : [
        join(appPath, 'main', 'skills', 'builtin'),
        join(__dirname, '..', '..', 'main', 'skills', 'builtin'),
        join(process.cwd(), 'main', 'skills', 'builtin'),
        join(process.cwd(), 'packages', 'desktop', 'main', 'skills', 'builtin'),
      ]
  return (
    candidates.find((candidate) => existsSync(candidate)) ??
    candidates[0] ??
    join(appPath, 'main', 'skills', 'builtin')
  )
}

const parnassusDir = parnassusUserDir()
const sessionStore = new SessionStore({
  scratchRoot: join(parnassusDir, 'scratch-sessions'),
})
const uiStateStore = new UiStateStore({
  scratchPath: join(parnassusDir, 'scratch-ui-state.json'),
})
const bookWatcher = new BookWatcher()
const sessionProviderStore = {
  getActive() {
    const defaultLLM = providerStore.getDefaultLLM()
    if (!defaultLLM) return null
    return {
      ...defaultLLM.provider,
      defaultModel: defaultLLM.model.slug,
    }
  },
  /**
   * P5-6: lookup-by-id support for per-message modelOverride. Flattens
   * each enabled provider × each enabled model into a ProviderLike where
   * `defaultModel` carries the candidate model slug. Resolver matches by
   * id (the providerId portion of `providerId::modelSlug`); the modelSlug
   * portion is what session-handlers actually uses to set route.model.
   */
  list() {
    return providerStore
      .list()
      .filter((p) => p.isEnabled)
      .map((p) => ({
        ...p,
        defaultModel: p.models[0]?.slug ?? '',
      }))
  },
}

function createWindow(): BrowserWindow {
  const bounds = settingsStore.get('windowBounds')
  const win = new BrowserWindow({
    width: bounds?.width ?? 1400,
    height: bounds?.height ?? 900,
    ...(bounds?.x !== undefined ? { x: bounds.x } : {}),
    ...(bounds?.y !== undefined ? { y: bounds.y } : {}),
    minWidth: 960,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#181311',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      sandbox: false,
    },
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[renderer load failed]', code, desc, url)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[render process gone]', details)
  })

  const saveBounds = () => {
    if (win.isDestroyed()) return
    const b = win.getBounds()
    settingsStore.set('windowBounds', b)
  }
  win.on('close', saveBounds)
  win.on('resized', saveBounds)
  win.on('moved', saveBounds)

  win.on('maximize', () => {
    win.webContents.send('window:maximized-change', true)
  })
  win.on('unmaximize', () => {
    win.webContents.send('window:maximized-change', false)
  })

  return win
}

function wireWindowControls(): void {
  ipcMain.on('window:minimize', (e) =>
    BrowserWindow.fromWebContents(e.sender)?.minimize(),
  )
  ipcMain.on('window:maximize', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
  })
  ipcMain.on('window:close', (e) =>
    BrowserWindow.fromWebContents(e.sender)?.close(),
  )
  ipcMain.handle('window:is-maximized', (e) => {
    return BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false
  })
}

void app.whenReady().then(async () => {
  // LLM hardening T1: keep-alive dispatcher so pi-ai's per-call SDK clients
  // reuse TCP/TLS sessions. Process-wide for main-process fetch (documented
  // in llm-keepalive.ts); must run before the first LLM dispatch.
  installLlmKeepAliveDispatcher()
  wireWindowControls()
  const pipelineHost = PipelineHost.get()
  wireEventBridge()
  // Shared bookId → bookRoot lookup: consults bookManager.current AND
  // persisted bookStore.recent. Used by both ui-state handlers (cross-book
  // pre-write during sidebar switch) and session handlers (multi-book
  // sidebar listByBook / createInBook for non-current books). Without it,
  // operations targeting any non-current book throw "No active book matching X".
  const resolveBookRoot = (bookId: string): string | null => {
    const current = bookManager.getCurrent()
    if (current?.summary.bookId === bookId) return current.summary.path
    const fromRecent = bookStore.listRecent().find((b) => b.bookId === bookId)
    return fromRecent?.path ?? null
  }
  const resolveBookTitle = (bookId: string): string => {
    const current = bookManager.getCurrent()
    if (current?.summary.bookId === bookId) return current.summary.bookTitle
    const fromRecent = bookStore.listRecent().find((b) => b.bookId === bookId)
    return fromRecent?.bookTitle ?? 'Untitled Book'
  }
  const outlineHandlers = wireOutlineHandlers({
    getBookRoot: (bookId) => {
      const root = resolveBookRoot(bookId)
      if (!root) throw new Error(`Cannot resolve book root for ${bookId}`)
      return root
    },
    getBookTitle: resolveBookTitle,
    getStagedOutlines: (bookId) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId === bookId) {
        return (current.pipeline.runtimeState() as any)?.stagedOutlines ?? []
      }
      return []
    },
    runAgent: async (name, bookId, input, signal) => {
      const runtime = pipelineHost.buildAgentRuntime(pipelineHost.bus)
      const ctx: AgentContext = {
        runtime,
        bus: pipelineHost.bus,
        bookId,
        chapter: 0,
        stage: 'idle',
        route: resolveOutlineAgentRoute(providerStore),
        ...(signal ? { signal } : {}),
      }
      const handler = outlineAgentRegistry.require(name)
      const output = await handler.invoke(input, ctx)
      return output as DraftProposal
    },
    getOutlineSnapshotStore: (bookId) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId === bookId) return current.outlineSnapshotStore
      return null
    },
    getChapterSeam: (bookId) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId === bookId) return current.chapterContentVersionStore
      return null
    },
    getBookBibleSummary: (bookId) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId !== bookId) return ''
      const rt = current.pipeline.runtimeState()
      // World rules are narrative truth and come from Codex (reveal-filtered),
      // not from bookBible.bookRules. Story frame / volume map remain author
      // documents. Projected here so composeBibleSummary stays a pure renderer.
      const revealed = current.codexStore
        .list()
        .filter(
          (entry) =>
            entry.status !== 'archived'
            && isCodexRevealed(entry, rt.worldClock.currentChapter),
        )
      return composeBibleSummary({
        storyFrame: rt.bookBible?.storyFrame ?? '',
        volumeMap: rt.bookBible?.volumeMap ?? '',
        bookRules: renderCodexBookRules(revealed),
      })
    },
  })
  wireScratchpadHandlers({
    getBookRoot: (bookId) => {
      const root = resolveBookRoot(bookId)
      if (!root) throw new Error(`Cannot resolve book root for ${bookId}`)
      return root
    },
  })
  wireCodexHandlers({
    getCodexStore: (bookId) => {
      const current = bookManager.getCurrent()
      if (current?.summary.bookId === bookId) return current.codexStore
      return null
    },
  })
  wireEditProposalHandlers({
    outlineHandlers,
    getCurrentBook: () => bookManager.getCurrent(),
    broadcast: makeBroadcast(),
  })
  wireCodexProposalHandlers({
    getCurrentBook: () => {
      const current = bookManager.getCurrent()
      if (!current) return null
      return {
        summary: { bookId: current.summary.bookId, path: current.summary.path },
        codexStore: current.codexStore,
        codexProposalStore: current.codexProposalStore,
      }
    },
    broadcast: makeBroadcast(),
  })
  const liveRunsRegistry = new LiveRunRegistry((delta) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('event:live-runs-changed', delta)
    }
  })
  // SP-K T2: instance retention across book switches follows live bindings.
  bookManager.setRunBindingsProbe((bookId) => liveRunsRegistry.hasBindingsForBook(bookId))
  wirePipelineHandlers({ outlineHandlers, liveRuns: liveRunsRegistry, resolveBookRoot })
  registerLiveRunsHandlers({
    registry: liveRunsRegistry,
    abortChapterWrite: (runId) => { abortActiveRun(runId) },
    cancelOutliner: (runId, bookId) => outlineHandlers.cancelOutliner({} as never, { runId, bookId }),
    abortGeneratePlan,
    resumeStagedRun: (runId, chapter) =>
      resumeStagedRun({ runId, chapter }).then(() => undefined),
    retryStagedStage: (runId, chapter) =>
      retryStagedStage({ runId, chapter }).then(() => undefined),
    hasPendingReviseGate,
    hasPendingContinuityGate,
    hasPendingProposal: (runId) => {
      const snap = liveRunsRegistry.list()
      const run = snap.runs.find((r) => r.id === runId)
      return run?.blockReason === 'pending-proposal'
    },
  })
  wireOrchestratorHandlers()
  wireSettingsHandlers()
  wireFsHandlers()
  // P9: register google-gemini-cli into the pinned pi-ai api registry once,
  // then construct the single OauthStore before provider/oauth wiring so
  // connection tests and PipelineHost share the exact same instance.
  registerGoogleGeminiCliTransport()
  const oauthStore = new OauthStore({})
  wireProviderHandlers({ oauthStore })
  wireOracleHandlers({
    oauthStore,
    sessionStore,
    bookManager,
    getActiveBook: () => {
      const cur = bookManager.getCurrent()
      if (!cur) return null
      const s = cur.summary
      return {
        id: s.bookId,
        ...(s.bookTitle ? { title: s.bookTitle } : {}),
        ...(s.genre ? { genre: s.genre } : {}),
      }
    },
  })
  registerRoutingHandlers()
  wireDialogHandlers()
  wireShellHandlers()
  const bookshelfStore = createBookshelfStore({
    storePath: join(app.getPath('userData'), 'bookshelf.json'),
  })
  migrateRecentsToBookshelf(bookStore, bookshelfStore)
  wireBookshelfHandlers({
    store: bookshelfStore,
    refreshOpenBookMetadata: (bookId) => {
      if (bookManager.instanceForBookId(bookId)) {
        bookManager.refreshMetadataFromDisk(bookId)
      }
    },
  })
  const promptBindingStore = createPromptBindingStore({
    storePath: join(app.getPath('userData'), 'prompt-bindings.json'),
  })
  wirePromptBindingHandlers({
    store: promptBindingStore,
    bookshelfStore,
  })
  const promptUserDataDir = app.getPath('userData')
  const promptsRoot = join(promptUserDataDir, 'prompts')
  await wirePromptsHandlers({
    userDataDir: promptUserDataDir,
    builtinDir: resolveBuiltinPromptsDir(),
    templateStore: createPromptTemplateStore({
      sidecarPath: join(promptsRoot, '.template-meta.json'),
      promptsRoot,
    }),
  })
  wireEditorPromptHandlers({
    buildRuntime: () => pipelineHost.buildAgentRuntime(pipelineHost.bus),
    resolveRoute: (modelOverride?: string) => {
      if (modelOverride) {
        const sep = modelOverride.indexOf('::')
        if (sep > 0 && sep + 2 < modelOverride.length) {
          const providerId = modelOverride.slice(0, sep)
          const modelSlug = modelOverride.slice(sep + 2)
          const p = providerStore.list().find((x) => x.id === providerId)
          if (p) {
            return {
              matched: false,
              provider: p.id,
              model: modelSlug,
              temperature: p.temperature,
              ...(p.maxTokens !== undefined ? { maxTokens: p.maxTokens } : {}),
            }
          }
        }
      }
      const def = providerStore.getDefaultLLM()
      if (!def) throw new Error('editor-prompt:run: no active provider configured')
      return {
        matched: false,
        provider: def.provider.id,
        model: def.model.slug,
        temperature: def.provider.temperature,
        ...(def.provider.maxTokens !== undefined
          ? { maxTokens: def.provider.maxTokens }
          : {}),
      }
    },
  })
  await wireSkillsHandlers({
    userDataDir: app.getPath('userData'),
    builtinDir: resolveBuiltinSkillsDir(),
  })
  wireBookHandlers({ bookWatcher, bookshelfStore })
  wireSessionHandlers({
    store: sessionStore,
    bookManager,
    providerStore: sessionProviderStore,
    pipelineHost,
    bus: pipelineHost.bus,
    broadcast: makeBroadcast(),
    bookManagerCreate: async (input) => {
      const summary = await bookManager.create(input)
      bookStore.upsertRecent(summary)
      bookStore.setActivePath(summary.path)
      return summary
    },
    bookshelfStore,
    resolveBookRoot,
    outlineHandlers,
  })
  wireUiStateHandlers({
    store: uiStateStore,
    bookManager,
    resolveBookRoot,
  })
  registerAuditCommentHandlers(ipcMain, { resolveBookRoot })
  // P5-5 / P9: reuse the single OauthStore constructed before provider wiring.
  pipelineHost.setOauthStore(oauthStore)
  wireOauthHandlers({
    store: oauthStore,
    broadcast: makeBroadcast(),
    resolveOauthProviderKey: (providerId) => {
      // Configured profile → its preset's key; else treat providerId as a
      // preset id (preset-draft OAuth). Throw if neither carries a key.
      const profile = providerStore.listWithKeys().find((p) => p.id === providerId)
      const presetId = profile?.presetId ?? providerId
      const preset = PRESET_CATALOG.find((p) => p.id === presetId)
      if (!preset?.oauthProviderKey) {
        throw new Error(`resolveOauthProviderKey: no OAuth provider key for '${providerId}'`)
      }
      return preset.oauthProviderKey
    },
    onLoginSuccess: async ({ providerId, oauthTokenRef }) => {
      // P5-5 follow-up: providerId may be either (a) a configured
      // ProviderProfile.id, OR (b) a preset.id when the user clicks
      // OAuth on a preset-draft (未启用) that hasn't been saved yet.
      // ProviderDetail builds drafts with id === preset.id (see
      // ProviderDetail.tsx:43). Upsert here: try update first; if not
      // found, configure the preset by promoting the draft to a real
      // profile with useOauth + oauthTokenRef set.
      // OAuth catalog ownership lives behind each provider adapter. OpenAI,
      // Anthropic, and Antigravity are account-aware; xAI keeps its controlled
      // registry + manifest overlay until its OAuth service exposes a list.
      const oauthCatalogFor = async (
        preset: (typeof PRESET_CATALOG)[number] | undefined,
        current?: ProviderProfile,
      ): Promise<CatalogResult> => {
        if (!preset?.oauthProviderKey) {
          return {
            status: 'failure',
            models: [],
            errorCategory: 'unsupported',
            error: 'OAuth preset has no provider key',
          }
        }
        const profile: ProviderProfile = current
          ? {
              ...current,
              authMode: 'oauth',
              activeOauthAccountRef: oauthTokenRef,
              useOauth: true,
              oauthTokenRef,
            }
          : {
              id: preset.id,
              label: preset.label,
              kind: 'preset',
              presetId: preset.id,
              baseURL: preset.baseURL,
              apiKeySource: preset.envVar ? 'env' : 'manual',
              ...(preset.envVar ? { apiKeyEnv: preset.envVar } : {}),
              apiKey: '',
              models: preset.defaultModels.map((model) => ({
                ...model,
                enabled: true,
              })),
              temperature: 0.7,
              isEnabled: true,
              authMode: 'oauth',
              activeOauthAccountRef: oauthTokenRef,
              useOauth: true,
              oauthTokenRef,
            }
        const adapter = adapterForOauthProvider(preset.oauthProviderKey)
        const fallback = (error: string): CatalogResult => {
          const models = registryManifestCatalog(
            preset.id,
            adapter.transport,
            profile.models,
          )
          return models.length > 0
            ? {
                status: 'fallback',
                models,
                warnings: [`OAuth catalog unavailable: ${error}`],
                errorCategory: 'protocol',
                error,
              }
            : {
                status: 'failure',
                models: [],
                warnings: [`OAuth catalog unavailable: ${error}`],
                errorCategory: 'protocol',
                error,
              }
        }
        const credentials = oauthStore.get(oauthTokenRef)
        if (!credentials) return fallback('stored OAuth credentials were not found')
        try {
          const auth = adapter.toRequestAuth({ mode: 'oauth', credentials })
          return await adapter.fetchCatalog(profile, auth)
        } catch (error) {
          return fallback(error instanceof Error ? error.message : String(error))
        }
      }

      const existing = providerStore
        .listWithKeys()
        .find((p) => p.id === providerId)
      if (existing) {
        // Existing profile path. Flip OAuth refs and reconcile with the
        // provider-specific ownership policy: exact account lists remove stale
        // registry rows, while transient failures preserve the prior profile.
        const preset =
          existing.kind === 'preset' && existing.presetId
            ? PRESET_CATALOG.find((p) => p.id === existing.presetId)
            : undefined
        const oauthCatalog = await oauthCatalogFor(preset, existing)
        const models = preset
          ? reconcileOauthProfileModels({
              preset,
              catalog: oauthCatalog,
              existingModels: existing.models,
            })
          : existing.models
        providerStore.update(providerId, {
          authMode: 'oauth',
          activeOauthAccountRef: oauthTokenRef,
          useOauth: true,
          oauthTokenRef,
          isEnabled: true,
          models,
        })
      } else {
        const preset = PRESET_CATALOG.find((p) => p.id === providerId)
        if (!preset) {
          throw new Error(
            `onLoginSuccess: providerId '${providerId}' is neither a configured profile nor a preset id`,
          )
        }
        // OAuth promotion uses its auth-specific catalog. OpenAI never falls
        // through to Platform defaults (gpt-5/gpt-5-mini).
        const oauthCatalog = await oauthCatalogFor(preset)
        const models = reconcileOauthProfileModels({
          preset,
          catalog: oauthCatalog,
        })
        providerStore.add({
          id: preset.id,
          label: preset.label,
          kind: 'preset',
          presetId: preset.id,
          baseURL: preset.baseURL,
          apiKeySource: preset.envVar ? 'env' : 'manual',
          ...(preset.envVar ? { apiKeyEnv: preset.envVar } : {}),
          apiKey: '',
          models,
          temperature: 0.7,
          isEnabled: true,
          authMode: 'oauth',
          activeOauthAccountRef: oauthTokenRef,
          useOauth: true,
          oauthTokenRef,
        })
      }
      // Broadcast event:provider-changed so ProviderForm re-renders
      // from the patched profile + flipped state.
      const broadcast = makeBroadcast()
      broadcast('event:provider-changed', undefined as never)
    },
    onSelectAccount: ({ providerId, oauthTokenRef }) => {
      const existing = providerStore.listWithKeys().find((p) => p.id === providerId)
      if (!existing) {
        throw new Error(`onSelectAccount: provider '${providerId}' not found`)
      }
      providerStore.update(providerId, {
        authMode: 'oauth',
        activeOauthAccountRef: oauthTokenRef,
        useOauth: true,
        oauthTokenRef,
        isEnabled: true,
      })
      makeBroadcast()('event:provider-changed', undefined as never)
    },
    onDisconnectOauth: ({ providerId }) => {
      const existing = providerStore.listWithKeys().find((p) => p.id === providerId)
      if (!existing) return
      providerStore.disconnectOauth(providerId)
      makeBroadcast()('event:provider-changed', undefined as never)
    },
    getActiveOauthAccountRef: (providerId) => {
      const profile = providerStore.listWithKeys().find((p) => p.id === providerId)
      return profile?.activeOauthAccountRef ?? profile?.oauthTokenRef
    },
  })
  wireLogsTail()

  // Dev-only: seed a test ProviderProfile from packages/desktop/test-fixtures/provider.local.json
  // if present. Gitignored fixture, no-op in production builds. See dev-seed.ts.
  maybeSeedTestProvider()

  // Restore last active book BEFORE creating window so renderer's initial
  // `useBook.refresh()` sees `current` populated rather than null.
  await maybeRestoreActiveBook({
    bookStore,
    bookshelfStore,
    bookManagerOpen: (path) => bookManager.open(path),
    attachWatcher: (summary, broadcast) => {
      bookWatcher.attach(summary.bookId, summary.path, broadcast)
    },
    broadcast: makeBroadcast(),
    warn: (message, err) => {
      console.warn(message, err)
    },
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  stopLogsTail()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
