# Parnassus P1 — Foundation + Single-Shot Full Pipeline · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [docs/superpowers/specs/2026-05-24-parnassus-p1-design.md](docs/superpowers/specs/2026-05-24-parnassus-p1-design.md) (Codex-validated)

**Goal:** Wire Parnassus v1 shell to a real LLM and writing-core Pipeline so a writer can configure a provider, open or create a book, click one button, watch the full pipeline run (auto-approve plan/compose/write/extract/reconcile, one interactive revise gate after audit, auto-approve final), and see the resulting chapter persisted to `<book>/.swarm/chapters/NNNN/text.md`. After this lands, "Parnassus is usable" — single-book, single-run, no orchestrated multi-chapter scenarios yet.

**Architecture:** Three layers. (1) `@muses/writing-core` gets a new `OpenAILikeClient` (HTTP, OpenAI Chat Completions shape). (2) Electron main process gets `ProviderStore` (electron-store + safeStorage), `BookStore` (recent books), `BookManager` (per-book Pipeline + FileSystemSnapshotStore + FileSystemArchiveStore), and an orchestrator inside `pipeline-host` that sequences `beginChapter → plan → approvePlanMemo → compose → write → extract → reconcile → audit → [revise-gate] → approve → consolidate-if-buffer-≥-10`. (3) Renderer gets settings UI, book picker, begin-chapter button, and a run-progress drawer; chat composer remains unchanged.

**Tech Stack:** existing — Electron 33 · Vite 5 · React 18 · TypeScript 5.6 · electron-store 10 · chokidar 4 · `@muses/writing-core` / `writing-contracts` / `writing-agents` (workspace deps). One added: nothing — `electron.safeStorage` is built into Electron.

**Work distribution (per project memory):** Heavy backend tasks delegated to Codex via `codex-collab run` (background, read-only review afterward); UI/TSX/TypeScript-shape work done inline. Tasks below tag `[CODEX]` vs `[INLINE]` accordingly.

---

## Context

P1 takes the v1 shell shipped earlier in this session (mock data, MockSubagentClient) and replaces the mock layer with a real seam to writing-core. The Codex adversarial review caught seven blockers and several majors in the original spec; the spec has been corrected and Codex v3 re-review confirms the corrections hold. This plan is built against the corrected spec — every Pipeline call shape, state transition, and agent-input field has been verified against `packages/writing-core/src/pipeline/pipeline.ts`, `packages/writing-contracts/src/pipeline.ts`, and the `packages/writing-agents/*/Input` interfaces.

The single interactive gate in P1 is the **revise gate** after audit. Everything else auto-approves. The orchestrator that drives the full-run lives in the main process — renderer fires one IPC and observes event stream.

---

## File structure

```
packages/writing-core/src/llm/
  openai-like-client.ts                 NEW    OpenAI Chat Completions HTTP impl of LLMClient
  openai-like-client.test.ts            NEW    fetch-mocked unit tests

packages/desktop/shared/
  ipc-contract.ts                       AMEND  add provider:* / book:* / pipeline:begin-* / events

packages/desktop/main/
  pipeline-host.ts                      AMEND  per-book Pipeline; StandaloneSubagentClient wraps OpenAILikeClient
  pipeline-host.test.ts                 NEW    full-run orchestrator test with MockSubagentClient
  pipeline-host.revise-branch.test.ts   NEW    [运行 Revise] path
  pipeline-host.consolidate.test.ts     NEW    Q1 sliding-window buffer-10
  providers/
    provider-store.ts                   NEW    electron-store + safeStorage CRUD
    provider-store.test.ts              NEW
    openai-like-provider-factory.ts     NEW    ProviderProfile → OpenAILikeClient builder
  book/
    book-manager.ts                     NEW    open/create/close + per-book Pipeline lifecycle
    book-manager.test.ts                NEW
    book-store.ts                       NEW    recent-books persistence
  ipc/
    provider-handlers.ts                NEW
    book-handlers.ts                    NEW
    pipeline-handlers.ts                AMEND  real status + begin-chapter-full-run + abort + resolve-revise-gate
    event-bridge.ts                     AMEND  forward new event types
  stores/
    settings-store.ts                   AMEND  no schema change; tests added

packages/desktop/preload/
  index.ts                              AMEND  expose provider/book/pipeline namespaces + new event subscriptions

packages/desktop/renderer/src/
  types/global.d.ts                     AMEND  expand window.muses surface
  hooks/
    use-providers.ts                    NEW
    use-book.ts                         NEW
    use-begin-chapter.ts                NEW    run lifecycle + revise gate resolution
    use-pipeline-status.ts              NEW    replaces use-pipeline.ts
  components/
    empty-state/NoBookEmptyState.tsx    NEW
    titlebar/ProviderBadge.tsx          NEW
    settings/
      SettingsModal.tsx                 NEW
      ProviderList.tsx                  NEW
      ProviderForm.tsx                  NEW
    book/
      BookPickerModal.tsx               NEW
      NewBookWizard.tsx                 NEW
    canvas/
      BeginChapterButton.tsx            NEW
      PipelineRunDrawer.tsx             NEW
      CanvasView.tsx                    AMEND  empty-state branch
      CanvasUtilityBar.tsx              AMEND  insert <BeginChapterButton/> + real phase chip
    status/
      PipelinePhaseChip.tsx             NEW
  App.tsx                               AMEND  wire new hooks + modals

docs/
  superpowers/plans/2026-05-24-parnassus-p1-implementation.md   THIS FILE
```

---

## Tasks

### Phase A · Foundation: real LLM client

#### Task A1: OpenAILikeClient (writing-core) [CODEX]

**Files:**
- Create: `packages/writing-core/src/llm/openai-like-client.ts`
- Create: `packages/writing-core/src/llm/openai-like-client.test.ts`
- Modify: `packages/writing-core/src/index.ts` (barrel export)

**Delegation prompt for Codex:**

Implement `OpenAILikeClient` matching the existing `LLMClient` interface in [packages/writing-core/src/llm/client.ts](packages/writing-core/src/llm/client.ts). It must POST to `<baseURL>/chat/completions` with `Authorization: Bearer <apiKey>`, body `{ model, messages, temperature, max_tokens?, stream:false }`. Use Node 20+ global `fetch`. Map the OpenAI response to `LLMResponse` (`{ content, tokens: {prompt, completion}, finishReason }`). Throw structured errors on `401/403` (auth), `429` (rate limit with `Retry-After` parsing if present), `5xx` (server). No silent fallback — preserve the project's NoSilentFallback principle.

Add `openai-like-client.test.ts` with fetch-mocked cases: nominal success, 401, 429 with Retry-After, 5xx, empty content (should NOT throw — return empty string per existing client contract; agents handle empty via degradation), non-JSON body. Export from `packages/writing-core/src/index.ts`.

Verification: `cd packages/writing-core && corepack pnpm test openai-like-client` passes. Then `corepack pnpm typecheck` clean.

- [ ] **Step 1: Spec the implementation contract to Codex** (above prompt)
- [ ] **Step 2: Run `codex-collab run` in background, wait for completion**
- [ ] **Step 3: Read Codex output diff; sanity-check the throw shapes match the rest of writing-core**
- [ ] **Step 4: Run `corepack pnpm -r --filter @muses/writing-core test` — verify pass**
- [ ] **Step 5: Run `corepack pnpm -r --filter @muses/writing-core typecheck` — verify clean**
- [ ] **Step 6: Commit**

```bash
git add packages/writing-core/src/llm/openai-like-client.ts packages/writing-core/src/llm/openai-like-client.test.ts packages/writing-core/src/index.ts
git commit -m "feat(writing-core): OpenAILikeClient — HTTP impl of LLMClient (OpenAI Chat Completions)"
```

---

### Phase B · Shared IPC contract types

#### Task B1: Extend ipc-contract.ts [INLINE]

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts`

Append the new request/response/event types described in the spec's "IPC contract" section. Keep all existing channels untouched. New types: `ProviderProfile`, `BookSummary`, plus the channels and events listed.

- [ ] **Step 1: Add `ProviderProfile` and `BookSummary` interfaces** (verbatim from spec)
- [ ] **Step 2: Extend `IpcRequest` with the 11 new channels**
- [ ] **Step 3: Extend `IpcResponse` with matching response shapes (every new request needs a response entry)**
- [ ] **Step 4: Extend `RendererEvents` with the 5 new event types**
- [ ] **Step 5: Run `corepack pnpm -r --filter @muses/desktop typecheck` — confirm no consumer is broken (handlers / preload don't reference the new types yet, so this is just a structural check)**
- [ ] **Step 6: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts
git commit -m "feat(desktop): extend IPC contract with provider/book/pipeline-run channels + events"
```

---

### Phase C · Provider store + handlers

#### Task C1: ProviderStore with safeStorage [CODEX]

**Files:**
- Create: `packages/desktop/main/providers/provider-store.ts`
- Create: `packages/desktop/main/providers/provider-store.test.ts`

**Delegation prompt for Codex:**

Implement `ProviderStore` in `packages/desktop/main/providers/provider-store.ts`. Backed by `electron-store` (already a dependency). Stores `ProviderProfile[]` shape from [packages/desktop/shared/ipc-contract.ts](packages/desktop/shared/ipc-contract.ts). The `apiKey` field MUST be encrypted at rest via `electron.safeStorage.encryptString` and only decrypted in-memory on read; do not log the decrypted key. On `safeStorage.isEncryptionAvailable() === false`, throw at the first call attempting to add a provider (do not silently store plaintext).

API: `list(): ProviderProfile[]` (returns with `apiKey` redacted as the literal string `"***"` for the IPC surface), `listWithKeys(): ProviderProfile[]` (returns decrypted; used by the LLM factory only inside main), `add(profile)`, `remove(id)`, `setActive(id)`, `getActive(): ProviderProfile | null` (decrypted).

Tests in `provider-store.test.ts`: round-trip add/list/remove, set-active mutual exclusion (only one isActive at a time), encryption availability error path, redaction in `list()`. Mock `electron.safeStorage` and `electron-store`.

Verification: `cd packages/desktop && corepack pnpm test provider-store` passes.

- [ ] **Step 1: Spec to Codex** (above)
- [ ] **Step 2: `codex-collab run` background; wait**
- [ ] **Step 3: Read Codex diff; verify NO logging of decrypted keys; verify `list()` redacts**
- [ ] **Step 4: Run tests; verify clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/providers/provider-store.ts packages/desktop/main/providers/provider-store.test.ts
git commit -m "feat(desktop): ProviderStore with safeStorage-encrypted API keys"
```

#### Task C2: provider-handlers + OpenAILikeProvider factory [INLINE]

**Files:**
- Create: `packages/desktop/main/providers/openai-like-provider-factory.ts`
- Create: `packages/desktop/main/ipc/provider-handlers.ts`
- Modify: `packages/desktop/main/index.ts` (wire `wireProviderHandlers()`)

- [ ] **Step 1: Write the factory**

```ts
// openai-like-provider-factory.ts
import { OpenAILikeClient } from '@muses/writing-core'
import type { ProviderProfile } from '../../shared/ipc-contract'

export function createClientFromProfile(profile: ProviderProfile): OpenAILikeClient {
  return new OpenAILikeClient({
    baseURL: profile.baseURL,
    apiKey: profile.apiKey,
    defaultModel: profile.defaultModel,
    temperature: profile.temperature,
    ...(profile.maxTokens !== undefined ? { maxTokens: profile.maxTokens } : {}),
  })
}
```

- [ ] **Step 2: Write provider-handlers.ts wiring `provider:list / add / remove / set-active / test`**

```ts
// provider-handlers.ts
import { ipcMain } from 'electron'
import { providerStore } from './provider-store'
import { createClientFromProfile } from './openai-like-provider-factory'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'

export function wireProviderHandlers(): void {
  ipcMain.handle('provider:list', async (): Promise<IpcResponse['provider:list']> => {
    return providerStore.list()
  })

  ipcMain.handle('provider:add', async (_e, profile: IpcRequest['provider:add']) => {
    return providerStore.add(profile)
  })

  ipcMain.handle('provider:remove', async (_e, input: IpcRequest['provider:remove']) => {
    providerStore.remove(input.id)
  })

  ipcMain.handle('provider:set-active', async (_e, input: IpcRequest['provider:set-active']) => {
    providerStore.setActive(input.id)
  })

  ipcMain.handle('provider:test', async (_e, input: IpcRequest['provider:test']): Promise<IpcResponse['provider:test']> => {
    const profile = providerStore.listWithKeys().find(p => p.id === input.id)
    if (!profile) return { ok: false, latencyMs: 0, error: 'profile not found' }
    const client = createClientFromProfile(profile)
    const t0 = Date.now()
    try {
      const r = await client.chat({
        messages: [{ role: 'user', content: 'ping' }],
        model: profile.defaultModel,
        temperature: 0,
      })
      return { ok: true, latencyMs: Date.now() - t0, modelEcho: profile.defaultModel, ...(r.content ? {} : { error: 'empty content' }) }
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - t0, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
```

- [ ] **Step 3: Wire `wireProviderHandlers()` in main/index.ts after `wireWindowControls()`**
- [ ] **Step 4: Run `corepack pnpm -r --filter @muses/desktop typecheck` — clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/providers/openai-like-provider-factory.ts packages/desktop/main/ipc/provider-handlers.ts packages/desktop/main/index.ts
git commit -m "feat(desktop): provider IPC handlers + OpenAI-like factory"
```

---

### Phase D · Book lifecycle

#### Task D1: BookStore (recent books) [INLINE]

**Files:**
- Create: `packages/desktop/main/book/book-store.ts`

```ts
import Store from 'electron-store'
import type { BookSummary } from '../../shared/ipc-contract'

interface BookStoreShape {
  recents: BookSummary[]    // ordered by lastOpenedAt desc, max 20
  activePath: string | null
}

const store = new Store<BookStoreShape>({
  name: 'parnassus-books',
  defaults: { recents: [], activePath: null },
})

export const bookStore = {
  listRecent(): BookSummary[] {
    return store.get('recents')
  },
  upsertRecent(summary: BookSummary): void {
    const filtered = store.get('recents').filter(b => b.path !== summary.path)
    const next = [summary, ...filtered].slice(0, 20)
    store.set('recents', next)
  },
  removeRecent(path: string): void {
    store.set('recents', store.get('recents').filter(b => b.path !== path))
  },
  getActivePath(): string | null {
    return store.get('activePath')
  },
  setActivePath(path: string | null): void {
    store.set('activePath', path)
  },
}
```

- [ ] **Step 1: Write book-store.ts** (above)
- [ ] **Step 2: typecheck clean**
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/main/book/book-store.ts
git commit -m "feat(desktop): BookStore for recent-books persistence"
```

#### Task D2: BookManager [CODEX]

**Files:**
- Create: `packages/desktop/main/book/book-manager.ts`
- Create: `packages/desktop/main/book/book-manager.test.ts`

**Delegation prompt for Codex:**

Implement `BookManager` in `packages/desktop/main/book/book-manager.ts`. Singleton with API:
- `getCurrent(): { summary: BookSummary; pipeline: Pipeline } | null`
- `open(path: string): Promise<BookSummary>` — validates `<path>/.swarm/book.json` exists, builds fresh Pipeline + `FileSystemSnapshotStore` + `FileSystemArchiveStore` + `EventBus` rooted at `<path>`. Tears down any previous Pipeline first (call `bus.removeAllListeners?.()` if available, drop the reference). Reads bookId/title/etc. from book.json. Computes `currentChapter` from `pipeline.chapter()`, `currentPhase` from `pipeline.phase()`, `totalChapters` from `snapshotStore.list().length`, `hasBookBible` from `pipeline.runtimeState().bookBible` truthiness.
- `create(input: { path; bookTitle; genre; platform; targetChapters; chapterWordCount; brief? }): Promise<BookSummary>` — `mkdir -p <path>/.swarm/chapters` and `archive/` and `truth/`, write `book.json` with the fields + `createdAt` + generated bookId (use `crypto.randomUUID()`), then `open()`. Refuses if `book.json` already exists at the path.
- `close(): void` — drops current pipeline, sets bookStore activePath null.

The Pipeline constructor signature is `PipelineOptions { bus, router, snapshotStore, registry, llm, bookId, initialState?, initialChapter?, styleBaselineStore?, archiveStore?, subagent? }` (per writing-core/src/pipeline/pipeline.ts:54+). Take `router` + `registry` + `subagent` as constructor args to BookManager — the wiring code (main/index.ts) will inject them.

Important: per-book lifecycle means any in-flight pipeline run MUST be allowed to abort before swap. Add a `runInFlight: boolean` flag; if true, `open()` / `create()` throw a typed `RunInFlightError`. Renderer will surface this; caller should call `pipeline:abort` first.

Tests: open existing dir initializes pipeline with the right book.json fields; create fails on collision; create then open round-trips; close drops the pipeline; double-open swaps Pipeline correctly.

Verification: `cd packages/desktop && corepack pnpm test book-manager` passes.

- [ ] **Step 1: Spec to Codex**
- [ ] **Step 2: `codex-collab run` background; wait**
- [ ] **Step 3: Review diff; check Pipeline construction matches PipelineOptions; check FS path safety (no `..` escapes)**
- [ ] **Step 4: Run tests; clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/book/book-manager.ts packages/desktop/main/book/book-manager.test.ts
git commit -m "feat(desktop): BookManager with per-book Pipeline lifecycle"
```

#### Task D3: book-handlers [INLINE]

**Files:**
- Create: `packages/desktop/main/ipc/book-handlers.ts`
- Modify: `packages/desktop/main/index.ts` (wire `wireBookHandlers()`)

```ts
import { ipcMain, dialog } from 'electron'
import { bookManager } from '../book/book-manager'
import { bookStore } from '../book/book-store'
import type { BookSummary, IpcRequest } from '../../shared/ipc-contract'

export function wireBookHandlers(): void {
  ipcMain.handle('book:list-recent', async (): Promise<BookSummary[]> => bookStore.listRecent())

  ipcMain.handle('book:open', async (_e, input: IpcRequest['book:open']): Promise<BookSummary> => {
    const summary = await bookManager.open(input.path)
    bookStore.upsertRecent(summary)
    bookStore.setActivePath(summary.path)
    return summary
  })

  ipcMain.handle('book:create', async (_e, input: IpcRequest['book:create']): Promise<BookSummary> => {
    const summary = await bookManager.create(input)
    bookStore.upsertRecent(summary)
    bookStore.setActivePath(summary.path)
    return summary
  })

  ipcMain.handle('book:get-current', async (): Promise<BookSummary | null> => {
    const current = bookManager.getCurrent()
    return current?.summary ?? null
  })

  ipcMain.handle('book:close', async () => {
    bookManager.close()
    bookStore.setActivePath(null)
  })
}
```

- [ ] **Step 1: Write book-handlers.ts**
- [ ] **Step 2: Wire in main/index.ts**
- [ ] **Step 3: typecheck clean**
- [ ] **Step 4: Commit**

```bash
git add packages/desktop/main/ipc/book-handlers.ts packages/desktop/main/index.ts
git commit -m "feat(desktop): book IPC handlers"
```

---

### Phase E · Pipeline orchestrator + handlers + events

#### Task E1: pipeline-host rewrite + StandaloneSubagentClient swap [INLINE]

**Files:**
- Modify: `packages/desktop/main/pipeline-host.ts`

The current `pipeline-host.ts` holds a `MockSubagentClient` directly. Refactor so it instead exposes a *factory* that produces a real `StandaloneSubagentClient` wrapping `OpenAILikeClient` given an active provider profile, and is consumed by BookManager when constructing each Pipeline.

```ts
import { EventBus, StandaloneSubagentClient, type SubagentClient, Router, AgentRegistry } from '@muses/writing-core'
import { providerStore } from './providers/provider-store'
import { createClientFromProfile } from './providers/openai-like-provider-factory'
// agent registry: build from writing-agents
import {
  ArchitectAgent, PlannerAgent, ComposerAgent, WriterAgent,
  ExtractorAgent, ReconcilerAgent, AuditorAgent, ReviserAgent, ConsolidatorAgent,
} from '@muses/writing-agents'

let _instance: PipelineHost | null = null

export class PipelineHost {
  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  /** Build a fresh SubagentClient bound to the current active provider. */
  buildSubagentClient(bus: EventBus): SubagentClient {
    const profile = providerStore.getActive()
    if (!profile) throw new Error('No active provider configured')
    const llm = createClientFromProfile(profile)
    return new StandaloneSubagentClient({ llm, bus })
  }

  buildAgentRegistry(): AgentRegistry {
    const reg = new AgentRegistry()
    reg.register(new ArchitectAgent({}))
    reg.register(new PlannerAgent({}))
    reg.register(new ComposerAgent({}))
    reg.register(new WriterAgent({}))
    reg.register(new ExtractorAgent({}))
    reg.register(new ReconcilerAgent({}))
    reg.register(new AuditorAgent({}))
    reg.register(new ReviserAgent({}))
    reg.register(new ConsolidatorAgent({}))
    return reg
  }

  buildRouter(): Router {
    // P1: defaults from active provider; no per-agent routing UI yet.
    const profile = providerStore.getActive()
    if (!profile) throw new Error('No active provider configured')
    return new Router({
      defaults: { provider: 'openai-like', model: profile.defaultModel, temperature: profile.temperature },
      routes: [],
    })
  }
}
```

- [ ] **Step 1: Replace pipeline-host.ts** with the above (verifying actual constructor shapes of `Router`, `AgentRegistry`, `StandaloneSubagentClient` — read those files first)
- [ ] **Step 2: typecheck clean**
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/main/pipeline-host.ts
git commit -m "feat(desktop): pipeline-host builds real SubagentClient + Router + AgentRegistry per provider"
```

#### Task E2: Update event-bridge with new event types [INLINE]

**Files:**
- Modify: `packages/desktop/main/ipc/event-bridge.ts`

The current bridge forwards `bus.onAny → event:muses`. P1 additionally needs `event:pipeline-phase` / `event:gate-auto-approved` / `event:revise-gate-pending` / `event:run-completed` / `event:run-error` / `event:chapter-saved`. These are emitted by the orchestrator (Task E3) directly via `webContents.send`, NOT through the EventBus. The bridge needs no logic change for them — they're sent from `pipeline-handlers.ts` directly. But document the split.

- [ ] **Step 1: Add a header comment in event-bridge.ts** describing which events come from `bus.onAny` (the existing `event:muses` only) and which come from `pipeline-handlers.ts` (the new P1 events). No code change required other than the comment.
- [ ] **Step 2: typecheck clean**

#### Task E3: pipeline-handlers full implementation [CODEX]

**Files:**
- Modify: `packages/desktop/main/ipc/pipeline-handlers.ts`

**Delegation prompt for Codex:**

Implement `pipeline-handlers.ts` for the desktop package. Three new IPC handlers replacing the stub, plus the orchestrator they invoke. The orchestrator's job: run the full chapter pipeline per the design spec at [docs/superpowers/specs/2026-05-24-parnassus-p1-design.md](docs/superpowers/specs/2026-05-24-parnassus-p1-design.md) "Core data flow" section. Read that section in full before implementing.

**Public IPC surface:**
- `ipcMain.handle('pipeline:status', …)` → returns real `PipelineStatus` from `BookManager.getCurrent()`. `hasPipeline: false` when no book open.
- `ipcMain.handle('pipeline:begin-chapter-full-run', async (_e, {chapter, tag}) => { runId })` → kicks off the orchestrator, returns `runId` immediately (synthesize via `crypto.randomUUID()`). Rejects sync with typed error when (a) no active book, (b) no active provider, (c) a run is already in flight.
- `ipcMain.handle('pipeline:resolve-revise-gate', async (_e, {runId, action}) => void)` → resolves the pending revise gate for the given run.
- `ipcMain.handle('pipeline:abort', async () => void)` → flips a cancel flag; in-flight LLM call completes naturally, no more stages fire.

**Orchestrator implementation requirements** (single function, no class):
1. Read the active book's Pipeline from `bookManager.getCurrent()`.
2. Emit `event:pipeline-phase` on every `pipeline.phase()` transition observed.
3. If `runtimeState.bookBible` is empty: call `pipeline.createBook(architectInputFromBookSummary)` then `pipeline.approveBookBible()`. Emit `event:gate-auto-approved` for the book-bible gate.
4. Sequence: `beginChapter → plan → approvePlanMemo → compose → write → extract → reconcile → audit`. Wire agent inputs per the spec's design choice #7 (PlannerOutput.body for memo, whole plannerOutput for ComposerInput.plan, etc.). After each stage emit `event:pipeline-phase` with the new phase.
5. After audit returns: emit `event:revise-gate-pending` with the audit summary, store the resolver promise, await user resolution.
6. On `[跳过]`: call `pipeline.approve()`. Emit `event:gate-auto-approved { gate: 'chapter-proposal' }`.
7. On `[运行 Revise]`: call `pipeline.revise({mode:'instruct', instruction:'address audit issues', chapterText, chapterNumber, chapterTitle})`. Then re-run extract → reconcile → audit (no second gate). Then `pipeline.approve()` and emit `event:gate-auto-approved { gate: 'chapter-proposal' }`.
8. Q1 consolidation: after `phase === 'completed'`, sliding-window-scan `runtimeState.summaries.filter(s => s.kind === 'chapter').sort(byChapter)` for first contiguous 10-window. If found: `consolidate({ rangeStart, rangeEnd, summaries, currentTruth })` then `approveConsolidation()`. Else: emit `event:log` with "consolidate skipped: no contiguous 10-window".
9. Emit `event:run-completed` with `{chapter, chapterPath, durationMs, totalTokens, totalCostUsd}`. Compute totals by subscribing to `bus.on('llm.call', …)` during the run and aggregating.
10. Emit `event:chapter-saved` with the resolved disk path from `snapshotStore.dirOf(chapter) + '/text.md'`.
11. On any thrown error: catch, emit `event:run-error` with `{runId, phase: currentPhase, message, retriable: shouldRetry(error)}`. Mark `retriable = true` for 429/5xx, false for 401/400.
12. Abort flag: check before each `pipeline.*` call; if true, stop and emit `event:run-error { message: 'aborted', retriable: false }`.

Webcontents.send: broadcast each event to all `BrowserWindow.getAllWindows()`.

Tests: NOT in this task — see Task E4 below.

Verification: `corepack pnpm -r --filter @muses/desktop typecheck` clean.

- [ ] **Step 1: Spec to Codex (above; also paste the relevant spec data-flow section into the prompt body so Codex sees both)**
- [ ] **Step 2: `codex-collab run` background; wait**
- [ ] **Step 3: Review diff carefully — this is the biggest piece. Check:**
  - Every `pipeline.*` call site has correct input shape per the spec (no `plannerOutput.memo`, etc.)
  - `chapterNumber` in extract/reconcile
  - Revise re-runs extract/reconcile/audit before approve
  - State transitions tracked correctly (annotate them in comments)
  - Abort flag checked between stages
  - No `unknown` swallowed
- [ ] **Step 4: typecheck clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/pipeline-handlers.ts
git commit -m "feat(desktop): pipeline orchestrator — begin-chapter-full-run + revise gate"
```

#### Task E4: pipeline-host orchestrator tests [CODEX]

**Files:**
- Create: `packages/desktop/main/pipeline-host.test.ts`
- Create: `packages/desktop/main/pipeline-host.revise-branch.test.ts`
- Create: `packages/desktop/main/pipeline-host.consolidate.test.ts`

**Delegation prompt for Codex:**

Write integration tests for the orchestrator in `packages/desktop/main/ipc/pipeline-handlers.ts`. Use the existing `MockSubagentClient` (`packages/writing-core/src/llm/mock-subagent-client.ts`) for the LLM layer — register per-agent responders that return realistic-shape outputs. Use `tmpdir()` + `FileSystemSnapshotStore` + `FileSystemArchiveStore` for the FS layer. Mock `electron.ipcMain` / `BrowserWindow` (use `ipcMain.handle` directly via a small test harness).

**Test 1 (`pipeline-host.test.ts`)** — new book, first chapter, `[跳过]` branch:
- Pre-seed an active provider profile (mock OpenAILike client).
- Create a fresh book via BookManager.
- Invoke `pipeline:begin-chapter-full-run({chapter: 1, tag: 'opening'})`.
- Capture all events sent via `webContents.send`.
- Resolve the revise gate with `action: 'skip'`.
- Assert the event sequence in order: `pipeline-phase: awaiting_plan`, …, `gate-auto-approved: book-bible`, …, `pipeline-phase: awaiting_decisions`, `revise-gate-pending`, `gate-auto-approved: chapter-proposal`, `pipeline-phase: completed`, `chapter-saved`, `run-completed`.
- Assert `<tmpdir>/.swarm/chapters/0001/text.md` exists with content from the mocked writer output.
- Assert consolidate did NOT fire (only 1 unconsolidated chapter).

**Test 2 (`pipeline-host.revise-branch.test.ts`)** — same setup, `[运行 Revise]` branch:
- Same as Test 1 but resolve gate with `action: 'run'`.
- Mock reviser responder to return revised text.
- Assert sequence after revise-gate-pending: `pipeline-phase: awaiting_revise` → `revising` → `awaiting_review` → re-`extracting` → re-`awaiting_reconcile` → re-`reconciling` → re-`awaiting_audit` → re-`auditing` → re-`awaiting_decisions` → `gate-auto-approved: chapter-proposal` → `applying` → `completed`.
- Assert NO second `revise-gate-pending` event.
- Assert final `text.md` contains the revised text, not the original.

**Test 3 (`pipeline-host.consolidate.test.ts`)** — buffer-10 sliding window:
- Variant A: pre-seed runtimeState.summaries with 10 contiguous chapter summaries (chapters 1-10). Complete chapter 11 via full run. Assert consolidate fires with `rangeStart=1, rangeEnd=10, summaries=[1..10]`. Assert `approveConsolidation` fires.
- Variant B: pre-seed with chapters 1-5 + 7-11 (gap at 6). Complete chapter 12. Assert consolidate does NOT fire and an `event:log` is emitted with the skip reason.

Use `vitest` + `tmpdir` cleanup in `afterEach`. Each test should be self-contained.

Verification: `cd packages/desktop && corepack pnpm test pipeline-host` — all three pass.

- [ ] **Step 1: Spec to Codex**
- [ ] **Step 2: `codex-collab run` background; wait**
- [ ] **Step 3: Read each test, verify it actually exercises the corrected state machine order (not the old wrong order)**
- [ ] **Step 4: Run tests; clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/pipeline-host.test.ts packages/desktop/main/pipeline-host.revise-branch.test.ts packages/desktop/main/pipeline-host.consolidate.test.ts
git commit -m "test(desktop): pipeline orchestrator integration tests (skip / run-revise / consolidate)"
```

---

### Phase F · Preload + renderer global types

#### Task F1: Preload bridge expansion [INLINE]

**Files:**
- Modify: `packages/desktop/preload/index.ts`
- Modify: `packages/desktop/renderer/src/types/global.d.ts`

Expose three new namespaces on `window.muses`: `provider`, `book`, plus extensions to `pipeline` (`beginChapterFullRun`, `resolveReviseGate`, `abort`). Plus new event subscriptions (`onPipelinePhase`, `onGateAutoApproved`, `onReviseGatePending`, `onRunCompleted`, `onRunError`, `onChapterSaved`).

- [ ] **Step 1: Update preload/index.ts** to expose all new channels via `ipcRenderer.invoke` / `ipcRenderer.on` patterns matching existing surface
- [ ] **Step 2: Update renderer/src/types/global.d.ts** matching surface exactly
- [ ] **Step 3: typecheck clean**
- [ ] **Step 4: Commit**

```bash
git add packages/desktop/preload/index.ts packages/desktop/renderer/src/types/global.d.ts
git commit -m "feat(desktop): preload exposes provider/book/pipeline-full-run channels + events"
```

---

### Phase G · Renderer hooks

#### Task G1: use-providers [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-providers.ts`

Simple hook exposing `{ list, add, remove, setActive, test, refresh, loading }` over the preload `provider.*` surface.

- [ ] **Step 1: Write use-providers.ts**
- [ ] **Step 2: typecheck clean**
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-providers.ts
git commit -m "feat(desktop): use-providers hook"
```

#### Task G2: use-book [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-book.ts`

Hook: `{ current, recent, open, create, close, refresh, loading }`. On mount, calls `book:get-current` to restore state.

- [ ] **Step 1: Write use-book.ts**
- [ ] **Step 2: typecheck clean**
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-book.ts
git commit -m "feat(desktop): use-book hook"
```

#### Task G3: use-begin-chapter [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-begin-chapter.ts`

Hook: orchestrates the full-run lifecycle from the renderer side. State: `{ runId, phase, tokens, costUsd, llmCallCount, logTail, reviseGate, error, status }` where `status ∈ {idle, running, awaiting-revise-decision, completed, errored, aborted}`. On `beginChapter(N, tag)` it calls the IPC, subscribes to all event types, and updates state. On `resolveRevise(action)` it calls `pipeline:resolve-revise-gate`. On `abort()` it calls `pipeline:abort`. Cleans up subscriptions on unmount.

- [ ] **Step 1: Write use-begin-chapter.ts**
- [ ] **Step 2: typecheck clean**
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-begin-chapter.ts
git commit -m "feat(desktop): use-begin-chapter hook (run lifecycle + revise gate resolution)"
```

#### Task G4: use-pipeline-status (replaces use-pipeline.ts) [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-pipeline-status.ts`
- Delete: `packages/desktop/renderer/src/hooks/use-pipeline.ts`
- Modify: any importers

- [ ] **Step 1: Write use-pipeline-status.ts** — polls `pipeline:status` on mount + re-polls on `event:pipeline-phase` or `event:run-completed`
- [ ] **Step 2: Delete use-pipeline.ts**
- [ ] **Step 3: Update CanvasView.tsx / any others** to import the new hook
- [ ] **Step 4: typecheck clean**
- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-pipeline-status.ts packages/desktop/renderer/src/hooks/use-pipeline.ts packages/desktop/renderer/src/components/canvas/CanvasView.tsx
git commit -m "refactor(desktop): use-pipeline-status replaces use-pipeline; subscribes to real run events"
```

---

### Phase H · Renderer UI components

#### Task H1: NoBookEmptyState [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/empty-state/NoBookEmptyState.tsx`

CSS for `.empty-state-*` will fit within the existing canvas area. Big centered IconBook + heading "尚未打开书籍" + two CTAs ("打开已有书籍", "新建书籍") that emit a callback to open `BookPickerModal`.

- [ ] **Step 1: Write component**
- [ ] **Step 2: Add minimal CSS in globals.css for `.empty-state` classes** (centered flex, brand-soft button accents)
- [ ] **Step 3: typecheck clean**
- [ ] **Step 4: Commit**

#### Task H2: ProviderBadge [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/titlebar/ProviderBadge.tsx`
- Modify: `packages/desktop/renderer/src/components/titlebar/AppTitleBar.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css` (add `.provider-badge` styles)

Small chip between search icon and window controls. Red-tinged "⚠ 未配置 Provider" or green-dot "● <label>". onClick opens SettingsModal.

- [ ] **Step 1: Write ProviderBadge.tsx**
- [ ] **Step 2: Insert into AppTitleBar trailing slot**
- [ ] **Step 3: Add CSS**
- [ ] **Step 4: typecheck + visual check via dev server**
- [ ] **Step 5: Commit**

#### Task H3: SettingsModal + ProviderList + ProviderForm [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/settings/SettingsModal.tsx`
- Create: `packages/desktop/renderer/src/components/settings/ProviderList.tsx`
- Create: `packages/desktop/renderer/src/components/settings/ProviderForm.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

Modal reuses existing `.modal-backdrop` + `.search-modal` styling pattern. Tabs: `Providers` (default) / `About`. ProviderList shows the active dot + edit button per row + an "添加 Provider" footer button. ProviderForm has label / baseURL / apiKey (masked) / defaultModel / temperature slider / "Test connection" button calling `provider.test()`.

- [ ] **Step 1: Write SettingsModal.tsx** (Tabs container)
- [ ] **Step 2: Write ProviderList.tsx**
- [ ] **Step 3: Write ProviderForm.tsx** with masked apiKey input + test button
- [ ] **Step 4: Add CSS for tabs / form rows / test button states**
- [ ] **Step 5: Wire keyboard shortcut ⌘, to open SettingsModal in App.tsx**
- [ ] **Step 6: typecheck + visual check**
- [ ] **Step 7: Commit**

#### Task H4: BookPickerModal + NewBookWizard [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/book/BookPickerModal.tsx`
- Create: `packages/desktop/renderer/src/components/book/NewBookWizard.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

BookPickerModal: Tabs `最近 / 新建`. 最近 lists `useBook().recent`. 新建 hosts `<NewBookWizard />`.

NewBookWizard fields per spec (bookTitle / genre / platform / targetChapters / chapterWordCount / brief) + folder picker. Folder picker uses a new preload helper that invokes `dialog.showOpenDialog({ properties: ['openDirectory'] })` in main (add IPC `dialog:pick-folder` in Task H4-extra below).

- [ ] **Step 1: Add `dialog:pick-folder` IPC in main + preload** — small helper that wraps `dialog.showOpenDialog`. Single new request, no response shape change beyond `{ path: string | null }`.
- [ ] **Step 2: Write BookPickerModal.tsx**
- [ ] **Step 3: Write NewBookWizard.tsx** matching the spec's field list exactly
- [ ] **Step 4: CSS**
- [ ] **Step 5: typecheck + visual check**
- [ ] **Step 6: Commit**

#### Task H5: BeginChapterButton + CanvasUtilityBar refactor [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/canvas/BeginChapterButton.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/CanvasUtilityBar.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

BeginChapterButton: inline chapter-number input + tag select + primary button. Defaults `chapter = (currentChapter ?? 0) + 1`, `tag = 'buildup'`. Disabled if no provider or run in flight.

CanvasUtilityBar replaces hardcoded `CH·03 · 3/4` with `<PipelinePhaseChip />` and inserts `<BeginChapterButton />`.

- [ ] **Step 1: Write BeginChapterButton.tsx**
- [ ] **Step 2: Refactor CanvasUtilityBar**
- [ ] **Step 3: CSS**
- [ ] **Step 4: typecheck + visual check**
- [ ] **Step 5: Commit**

#### Task H6: PipelineRunDrawer [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

Biggest UI piece. Sections per spec: Header (chapter + duration ticker + abort), Phase tracker (vertical phase list with check/dot/pending), Counters (tokens / cost / call-count), Tail (last 6 log lines), Revise gate panel (visible only when reviseGate prop set; module summary + top issues + 跳过/运行 buttons + "查看完整 audit 报告" link). Driven by `useBeginChapter()` state.

- [ ] **Step 1: Write component (rough — get every section rendering)**
- [ ] **Step 2: Write CSS for drawer position (bottom-right overlay over right sidebar)**
- [ ] **Step 3: Wire revise-gate buttons to call `resolveRevise(action)`**
- [ ] **Step 4: Wire abort button**
- [ ] **Step 5: typecheck + visual check (with mock data first)**
- [ ] **Step 6: Commit**

#### Task H7: PipelinePhaseChip [INLINE]

**Files:**
- Create: `packages/desktop/renderer/src/components/status/PipelinePhaseChip.tsx`

Small, reads `usePipelineStatus()`. Renders "未打开书" / "就绪" / "<phase>" with brand pulse during mid-run.

- [ ] **Step 1: Write component**
- [ ] **Step 2: Wire CSS for pulse**
- [ ] **Step 3: typecheck + visual check**
- [ ] **Step 4: Commit**

---

### Phase I · A11y polish (zero visual impact)

#### Task I1: Add aria-labels to icon-only buttons [INLINE]

**Files:**
- Modify: `packages/desktop/renderer/src/components/right-sidebar/RsTabs.tsx`
- Modify: `packages/desktop/renderer/src/components/titlebar/SessionTab.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Composer.tsx`

- [ ] **Step 1: RsTabs close span** — add `aria-label="Close tab"`
- [ ] **Step 2: SessionTab close span** — same
- [ ] **Step 3: Composer textarea** — add `name="composer-input"` + `aria-label="消息编辑器"`
- [ ] **Step 4: Sweep every other `<button>` whose content is only an `<Icon*>` and verify it has `aria-label` (most do — confirm)**
- [ ] **Step 5: Commit**

#### Task I2: Lighthouse a11y verification [INLINE]

- [ ] **Step 1: `pnpm dev` (background) → wait for Vite ready**
- [ ] **Step 2: Use chrome-devtools MCP `navigate_page` to http://localhost:5173/, `lighthouse_audit` mode=snapshot**
- [ ] **Step 3: Assert `accessibility >= 95` and no `aria-command-name` failures**
- [ ] **Step 4: Kill dev server**

---

### Phase J · App.tsx wire-up + final verification

#### Task J1: App.tsx + integration [INLINE]

**Files:**
- Modify: `packages/desktop/renderer/src/App.tsx`

App now:
- Mounts `<SettingsModal>` when open (state) + `<BookPickerModal>` + `<PipelineRunDrawer>`
- `<CanvasView>` branches on `useBook().current === null` → renders `<NoBookEmptyState />` instead of thread+composer
- ⌘, opens SettingsModal
- ⌘O opens BookPickerModal
- ProviderBadge in titlebar opens SettingsModal too

- [ ] **Step 1: Refactor App.tsx** to manage settings/book/drawer modal state
- [ ] **Step 2: Add ⌘O keyboard shortcut**
- [ ] **Step 3: typecheck + visual check via dev**
- [ ] **Step 4: Commit**

#### Task J2: Full repo check + smoke test [INLINE]

- [ ] **Step 1: From repo root, run `corepack pnpm check`** — expect typecheck + lint + 350+ tests pass
- [ ] **Step 2: From `packages/desktop`, run `pnpm dev`**
- [ ] **Step 3: Walk the 7-step smoke checklist from the spec:**
  1. First launch: badge "未配置 Provider"
  2. Click badge → SettingsModal → add provider → Test connection passes
  3. NoBookEmptyState → 新建书籍 → wizard → create
  4. UtilityBar shows BeginChapterButton "开始本章 1"
  5. Click button → drawer → phases tick → revise gate appears → click 跳过 → completes → Editor loads chapter 1
  6. Click again "开始本章 2" → repeat → this time pick 运行 Revise at gate → revised text lands
  7. Quit + relaunch → window bounds restored, theme restored, last book auto-opens, provider persisted
- [ ] **Step 4: Add a `KNOWN_GAPS.md` line under packages/desktop noting any smoke-test polish items found**
- [ ] **Step 5: Commit any final polish**

#### Task J3: Documentation update [INLINE]

**Files:**
- Modify: `packages/desktop/README.md`
- Modify: `docs/subprojects.md`

- [ ] **Step 1: README.md** — update "What's wired" table to reflect P1 (mark provider config / book lifecycle / chapter run / revise gate / consolidate-buffer-10 / a11y polish as ✅). Move corresponding items out of "intentionally deferred" section.
- [ ] **Step 2: docs/subprojects.md** — add a line under the existing Parnassus entry noting P1 landed
- [ ] **Step 3: Commit**

```bash
git add packages/desktop/README.md docs/subprojects.md
git commit -m "docs: P1 Parnassus foundation + single-shot full pipeline complete"
```

---

## Verification

End-to-end test:
1. Clean clone → `corepack pnpm install` → `corepack pnpm build`
2. `corepack pnpm check` — all 350+ tests + typecheck + lint clean
3. `cd packages/desktop && pnpm dev` — Electron window opens
4. Walk the 7-step smoke test in J2 Step 3
5. Verify `<book>/.swarm/chapters/0001/text.md` contains real LLM-generated text after a full run

**Known gaps still deferred** (P2+):
- Approval gates for plan / chapter-proposal / book-bible (P3)
- Chat → planner context flow (P2)
- Slash commands triggering Pipeline operations (P3)
- Editor save / autosave (P3)
- Audit-report viewer division (P3)
- Real diff division (P3)
- Per-agent routing UI (P3)
- Color-contrast token rework (separate effort)
- Multi-book switching (P3)

These are not P1 scope. After P1 ships, brainstorm + spec + plan P2 next.
