# P2 · Real Chat Slice — Design Spec

> **Status**: brainstormed 2026-05-24, awaiting user review.
> **Branch target**: `feat/gui-rewrite` (continues from P0 hotfix `04a47ae`).
> **Parent roadmap**: [docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md](docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md)
> **Successor sub-projects (out of scope, deferred)**:
> - P3 = Files/Editor/Logs real + 系统/工具 nav items polish
> - P4 = Model / Reasoning / basic Slash popovers wired
> - P5+ = Custom Prompts settings, 题材, 市场雷达, 文风审校 sub-tabs, etc.

## Context

P0 hotfix (`04a47ae`) made `book:*` IPC actually wired. The chat composer in the canvas is still mocked: `chat:send` runs through `MockSubagentClient`, `Thread` reads `THREAD` mock data, `useTabs` is pure local React state with no persistence, and sidebar workspaces / session lists are static mock arrays. Closing the app loses all chat history; the tab strip can't really represent independent conversations because there's no notion of a session.

P2 turns the chat layer real and persistent across the whole app surface: composer talks to the active provider, sessions live on disk (per-book + scratch), tab strip = real session references, sidebar reorganizes into "草稿 / 书籍" two-section structure with real session lists per workspace, and scratch chats can be one-click-adopted into a new book (Inkos-style brainstorm-then-create-book flow).

The cost-benefit case for this scope: P2 is the highest-value GUI work because it unlocks daily use. Without persistent multi-session chat against the user's books, Parnassus is "I clicked begin-chapter and watched the pipeline" — useful but narrow. With P2 done, the writer can sit down, brainstorm a new book, adopt it, switch between books and sessions, chat about chapters, and close + reopen without losing anything. That's the Cursor-replacement bar from the roadmap.

---

## Goals & non-goals

**Goals**

1. Composer chat sends to the **active provider** (`providerStore.getActive()`), not `MockSubagentClient`. System prompt selected by `session.systemPromptKey` (two hardcoded variants for scratch vs book).
2. **Per-book session storage** at `<bookRoot>/.swarm/sessions/<sessionId>.json`; **scratch session storage** at `~/.parnassus/scratch-sessions/<sessionId>.json`. One JSON per session (messages + events embedded).
3. Tab strip = list of open session IDs persisted to `<bookRoot>/.swarm/ui-state.json` (per-book) or `~/.parnassus/scratch-ui-state.json` (scratch). Restored on app start.
4. Sidebar restructured into **two top-level sections**: "草稿" (above) and "书籍" (below). Both list real sessions. `+ 新建草稿` / `+ 新建书籍` / `+ 新建会话` buttons all wired.
5. `TranscriptDivision` reads real session **events** (LLM call traces, user/assistant message markers). `SessionHistoryDivision` reads real session **messages** (per user clarification, same data as Thread but no UI chrome).
6. **Adopt-to-book**: scratch session can be one-click promoted into a new book via NewBookWizard pre-filled from scratch session content; session file atomically moved from scratch storage into the new book's `.swarm/sessions/`.
7. Chat survives app restart: relaunch reopens the previously-active book + its open tabs + scratch tabs as they were.

**Non-goals (deferred)**

- **Streaming LLM output.** `event:chat-streaming` IPC channel is reserved in the contract but P2 does **not** emit it. Sync `await` pattern in main; composer shows "思考中..." indicator. Streaming becomes a follow-up that swaps the underlying transport (pi-ai or stream-enabled `OpenAILikeClient`) without changing the IPC surface.
- **Per-message model / reasoning override popovers.** `ChatMessage.metadata.modelOverride` / `reasoningLevel` fields are reserved in the schema but no UI consumes them. P4.
- **Custom prompts settings page.** Reference: `~/Documents/GitMiscellaneous/fanfande_studio`. Will live as a new tab in `SettingsModal`. P5+.
- **InlineSideChat** (the "Ask a follow-up about this reply" panel triggered by `AddToDialoguePopup`). Currently dormant — `App.tsx` doesn't even mount it. Stays dormant in P2.
- **FilesDivision / EditorDivision / LogsDivision** real-data wiring. P3.
- **Sidebar 系统/工具 nav items** behavior (题材 / 模型配置 / 日志 / 文风 / 导入 / 市场雷达 / 环境诊断). P3 will wire 模型配置 / 日志 to existing modals, P5+ everything else.
- **Real per-message context injection** (book title, current chapter, style baseline auto-injected into system prompt). Cursor parity comes later; P2 uses fixed system prompt with no auto-context.
- **GlobalSearchModal real backend.** Still mock. P4.
- **MusesPipelinePopover real data.** Optional P4 extension; not committed here.
- **`SessionTab.title` user-renaming UI** in the tab strip directly. The `session:rename` IPC exists and is used by the sidebar context menu (P3-extending-into-P2), but the tab strip itself only displays — rename happens in sidebar.
- **Tab drag-reordering, tab pinning, tab grouping.** Out.
- **Side-chat sessions** (sub-threads anchored to a message). Out.

---

## Architecture

### Layered overview

```
Renderer (React)
  ├─ App.tsx
  │    └─ scope = useBook().current ? {bookId} : 'scratch'
  ├─ Sidebar
  │    ├─ ScratchSection      ← useScratchSessions()
  │    └─ WorkspacesSection   ← useBookSessions(bookId) per workspace
  ├─ TitleBar
  │    └─ SessionTabStrip     ← useTabs(scope)
  ├─ Canvas
  │    ├─ Thread              ← useSession(activeSessionId)
  │    └─ Composer            ← useSession.appendMessage
  └─ RightSidebar
       ├─ TranscriptDivision  ← useSession.events
       └─ SessionHistoryDivision ← useSession.messages

           ↕ preload bridge

Main (Electron)
  ├─ session-handlers.ts      ← 9 IPC channels
  │    └─ session-store.ts    ← per-book + scratch JSON CRUD
  ├─ ui-state-handlers.ts     ← 2 IPC channels
  │    └─ ui-state-store.ts   ← per-book + scratch UiState
  └─ chat-handlers.ts         ← REWRITE: drop hardcoded MOCK_ROUTE
       └─ PipelineHost.buildSubagentClient (real OpenAILikeClient via active provider)
```

### Core data flow — chat send

```
USER TYPES + PRESSES SEND
  │
  ▼
Composer.onSend(text) ──▶ useSession.appendMessage(text)
                              │
                              ▼ ipc.invoke('session:append-message', {sessionId, text})
                              │
Main · session-handlers ──┤
                              │
                  ┌─────────┴───────────────┐
                  ▼                          │
       sessionStore.read(sessionId)          │
                  │                          │
                  ▼                          │
       userMsg = newChatMessage('user', text)│
       session.messages.push(userMsg)        │
       session.events.push(                  │
         {type:'user-message', refMessageId:userMsg.id, at:nowIso()}
       )                                     │
       session.updatedAt = nowIso()          │
       sessionStore.write(session)           │
                  │                          │
                  ▼                          │
       broadcast event:session-updated      │ (ref-only; renderer 知道 list 需要刷新)
                  │                          │
                  ▼                          │
       activeProvider = providerStore.getActive()
       if (!activeProvider) throw NoProviderError
                  │                          │
                  ▼                          │
       subagent = pipelineHost.buildSubagentClient(bus)
       systemMessage = lookupSystemPrompt(session.systemPromptKey)
       agentName = session.scope === 'book' ? 'reviser' : 'planner'
                  │                          │
                  ▼                          │
       result = await subagent.spawn({       │
         agent: agentName,                   │
         stage: 'chat',                      │
         bookId: session.bookId ?? 'scratch',│
         systemMessage,                      │
         userMessage: text,                  │
         route: { matched:false, provider:'openai-like',
                  model: activeProvider.defaultModel,
                  temperature: activeProvider.temperature },
       })
                  │                          │
                  ▼                          │
       assistantMsg = newChatMessage('assistant', result.content, {tokens: result.tokens})
       session.messages.push(assistantMsg)   │
       session.events.push(                  │
         {type:'assistant-message', refMessageId:assistantMsg.id, at:nowIso()},
         {type:'llm-call', refMessageId:assistantMsg.id, at:nowIso(),
          detail:{model: activeProvider.defaultModel, latencyMs, tokens: result.tokens}}
       )                                     │
       sessionStore.write(session)           │
                  │                          │
                  ▼                          │
       broadcast event:session-updated      │
                  │                          │
                  ▼                          │
       return { userMsg, assistantMsg }     │
                  │                          │
                  ▼                          │
useSession state appends both ─▶ Thread re-renders ─▶ TranscriptDivision re-renders
                                                 (right sidebar also picks up events)
```

### Title-auto-generation

When `session.title === 'untitled'` AND `session.messages.length === 1` (i.e., the user just sent the first message), main automatically derives a title:

```
title = userMessage.content.replace(/\s+/g, ' ').trim().slice(0, 24)
if (title.length === 24) title += '…'
sessionStore.write(session)  // already writing; one extra field
broadcast event:session-updated
```

User can rename anytime via `session:rename`, surfaced through the sidebar right-click context menu on `FolderSessionItem` (the menu also exposes "删除" wired to `session:delete`). Tab strip itself is display-only — rename is sidebar-driven.

---

## Data model

```ts
// shared/session.ts (NEW)

export type SessionScope = 'scratch' | 'book'

export type SystemPromptKey = 'scratch-brainstorm' | 'book-revision'

export interface ChatMessage {
  id: string                           // genId('msg')
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string                    // ISO
  tokens?: { prompt: number; completion: number }
  metadata?: {
    modelOverride?: string             // P4 reserved
    reasoningLevel?: 'low' | 'medium' | 'high'  // P4 reserved
  }
}

export interface SessionEvent {
  id: string                           // genId('evt')
  type: 'user-message' | 'assistant-message' | 'llm-call' | 'error'
  at: string                           // ISO
  refMessageId?: string                // pointer to a ChatMessage in same session
  detail?: {
    model?: string
    latencyMs?: number
    tokens?: { prompt: number; completion: number }
    errorMessage?: string
  }
}

export interface Session {
  id: string                           // genId('session')
  title: string                        // default 'untitled'; auto from first user msg
  bookId: string | null                // null = scratch
  scope: SessionScope                  // 'scratch' iff bookId === null
  systemPromptKey: SystemPromptKey     // determines which hardcoded prompt to use
  createdAt: string                    // ISO
  updatedAt: string                    // ISO
  messages: ChatMessage[]
  events: SessionEvent[]
}

export interface SessionRef {
  id: string
  title: string
  scope: SessionScope
  bookId: string | null
  updatedAt: string
  messageCount: number
}

export interface UiState {
  openTabs: string[]                   // session ids; tab strip order
  activeTabId: string | null           // null when scope has no tabs open
}

// Hardcoded prompt lookup table (main-side const)
export const SYSTEM_PROMPTS: Record<SystemPromptKey, string> = {
  'scratch-brainstorm': '你是一位帮助中文网络小说作者做新书构思与头脑风暴的写作助手。引导用户从模糊概念逐步落到清晰前提：核心冲突、主角与对手、世界观锚点、目标平台/题材。回应克制、具体，不要替用户做决定，但敢于指出薄弱处。',
  'book-revision':       '你是一位帮助中文网络小说作者修订正文与节奏的写作助手。回应简洁、克制，不要解释明显的事。',
}
```

### Why these shapes

- **`systemPromptKey` is an enum, not a free string.** Storing the full prompt text in each session JSON would force migrations every time we tune wording. Enum + lookup table in main keeps prompts versionable as code.
- **`scope` field is redundant with `bookId`** (`bookId === null` iff `scope === 'scratch'`). Stored explicitly for sidebar grouping clarity and to fail loudly if the two ever drift in a corrupted file (validator catches mismatch).
- **`events` lives in same file as `messages`.** Per-session event volume is low (~3 events per turn × <100 turns); splitting into a separate `.events.jsonl` is YAGNI for P2. Revisit if a single session's JSON crosses ~500KB.
- **`refMessageId` links events to messages bidirectionally.** Lets TranscriptDivision highlight the message corresponding to a clicked event.
- **`SessionRef` excludes `messages` and `events`.** Sidebar / tab strip list operations would otherwise load N×MB of JSON. List endpoints return `SessionRef[]`; full reads go through `session:read`.

---

## Storage layout

```
<bookRoot>/.swarm/
  sessions/                                  NEW
    session-mt2x4l-a8b3c1.json               ← Session, scope='book', bookId=<book>
    session-mt2yzz-f1e2d3.json               ← another book-scoped session
  ui-state.json                              NEW
                                                {
                                                  openTabs: ['session-mt2x4l-a8b3c1', ...],
                                                  activeTabId: 'session-mt2x4l-a8b3c1'
                                                }

~/.parnassus/                                  NEW DIR (created on first scratch session)
  scratch-sessions/                            NEW
    session-mt2x5p-9c0b1a.json               ← Session, scope='scratch', bookId=null
  scratch-ui-state.json                        NEW
```

**Why split per scope:**
- Scratch sessions are pre-book; storing them inside any specific book would falsely bind them. Inkos's brainstorm-before-book pattern needs them accessible without any book being open.
- Per-machine global location (`~/.parnassus/`) is fine for v1; per-user-profile is a future shape if profiles land.
- Per-book sessions live inside `.swarm/` so that copying / syncing a book's directory carries its chat history.

**Path resolution rules:**
- `<bookRoot>` = `bookManager.getCurrent()?.summary.path`. If no current book, book-scope operations error.
- `~/.parnassus/` = `app.getPath('userData')`-style location, computed once at app start. Falls back to `os.homedir() + '/.parnassus'` if Electron API unavailable in test environments.

---

## IPC contract

Additions to [packages/desktop/shared/ipc-contract.ts](packages/desktop/shared/ipc-contract.ts). 9 new request channels + 2 ui-state channels + 5 new events. Existing channels unchanged.

```ts
interface IpcRequest {
  // existing: chat:send, fs:list-files, fs:read-chapter, pipeline:*, settings:*, 
  //          provider:*, book:*, dialog:pick-folder
  
  // === NEW in P2 — Session lifecycle ===
  'session:list-scratch':     void
  'session:list-by-book':     { bookId: string }
  'session:create-scratch':   { title?: string }
  'session:create-in-book':   { bookId: string; title?: string }
  'session:read':             { id: string }
  'session:append-message':   {
    sessionId: string
    text: string                                 // user message; assistant is generated server-side
  }
  'session:rename':           { id: string; title: string }
  'session:delete':           { id: string }
  'session:adopt-to-book':    {
    sessionId: string                            // must be a scratch session
    bookCreate: IpcRequest['book:create']        // verbatim shape from book:create
  }
  
  // === NEW in P2 — UI state ===
  'ui-state:read':            { scope: 'scratch' } | { scope: 'book'; bookId: string }
  'ui-state:write':           ({ scope: 'scratch' } | { scope: 'book'; bookId: string }) & { state: UiState }
}

interface IpcResponse {
  // existing unchanged...
  
  'session:list-scratch':     SessionRef[]
  'session:list-by-book':     SessionRef[]
  'session:create-scratch':   SessionRef
  'session:create-in-book':   SessionRef
  'session:read':             Session
  'session:append-message':   { userMsg: ChatMessage; assistantMsg: ChatMessage }
  'session:rename':           SessionRef
  'session:delete':           void
  'session:adopt-to-book':    { book: BookSummary; sessionId: string }   // sessionId unchanged
  
  'ui-state:read':            UiState
  'ui-state:write':           void
}

interface RendererEvents {
  // existing: event:muses, event:log, event:pipeline-phase, event:gate-auto-approved,
  //           event:revise-gate-pending, event:run-error, event:run-completed, event:chapter-saved
  
  // NEW in P2
  'event:session-updated':    { id: string; ref: SessionRef }
  'event:session-created':    { ref: SessionRef }
  'event:session-deleted':    { id: string; scope: SessionScope; bookId: string | null }
  'event:chat-streaming':     {                                          // RESERVED — P2 does not emit
    sessionId: string
    messageId: string
    delta: string
  }
  'event:chat-token-update':  {                                          // RESERVED — P2 does not emit
    sessionId: string
    messageId: string
    tokens: { prompt: number; completion: number }
  }
}
```

### IPC invariants

- `session:list-by-book` rejects sync if no book matching `bookId` is currently registered (BookManager-known).
- `session:append-message` rejects sync if (a) no active provider, (b) session id not found, (c) session is mid-write from another in-flight call (single-writer-per-session lock in main).
- `session:adopt-to-book` is atomic: book creation + session move + ui-state update either all succeed or session stays scratch (rollback). Implementation uses temp-file move + finalize pattern.
- `ui-state:write` is fire-and-forget but debounced in renderer (200ms) to avoid hammering disk on rapid tab clicks.
- `event:session-updated` includes only `SessionRef`, not full Session, to keep payloads small. Consumers needing messages call `session:read` themselves.

---

## Renderer hooks

### `use-scratch-sessions.ts` (NEW)

```ts
export function useScratchSessions(): {
  refs: SessionRef[]
  loading: boolean
  create: (title?: string) => Promise<SessionRef>
  delete: (id: string) => Promise<void>
  refresh: () => Promise<void>
}
```

On mount: `refresh()` → `session:list-scratch`. Subscribes to `event:session-created` / `event:session-updated` / `event:session-deleted`, filters for `scope === 'scratch'`, mutates local cache without re-fetching.

### `use-book-sessions.ts` (NEW)

```ts
export function useBookSessions(bookId: string | null): {
  refs: SessionRef[]
  loading: boolean
  create: (title?: string) => Promise<SessionRef>
  delete: (id: string) => Promise<void>
  refresh: () => Promise<void>
}
```

Same pattern, scoped to `bookId`. When `bookId === null`, returns `{ refs: [], loading: false }` with no-ops; saves the consumer from null-checking.

### `use-session.ts` (NEW)

```ts
export function useSession(sessionId: string | null): {
  session: Session | null
  loading: boolean
  sending: boolean
  appendMessage: (text: string) => Promise<void>
  rename: (title: string) => Promise<void>
  adoptToBook: (input: IpcRequest['book:create']) => Promise<BookSummary>
}
```

On `sessionId` change: clears local state and `session:read`. Subscribes to `event:session-updated` for this id; on receipt re-fetches full Session (events are too small to defer). `appendMessage` toggles `sending` true → IPC → updates local on response. `adoptToBook` calls `session:adopt-to-book`; on success the hook unmounts naturally because parent component re-renders with new `bookId` context.

### `use-tabs.ts` (REWRITE)

```ts
export function useTabs(scope: { kind: 'scratch' } | { kind: 'book'; bookId: string }): {
  openSessionIds: string[]
  activeSessionId: string | null
  openSession: (id: string) => void          // add to openTabs if not present + activate
  closeTab: (id: string) => void
  setActive: (id: string) => void
  newTab: () => Promise<SessionRef>          // create session in current scope + open + activate
}
```

On scope change (book switched, or scratch ⇄ book): `ui-state:read` for new scope; restores `openTabs` + `activeTabId`. Mutations all write back via `ui-state:write` (debounced 200ms). When closing the last tab, `activeTabId` falls back to the rightmost remaining tab, or null if empty.

The current local-state `useTabs(INITIAL_TABS)` consumers in `App.tsx` need updating: tab id was a `t${Date.now()}` synthetic; now it's a real `sessionId`.

---

## Component changes

| File | Change | Notes |
|---|---|---|
| `App.tsx` | scope derived from `useBook().current`; `useTabs(scope)`; mounts `<NoActiveSessionState />` when active session = null but scope has sessions | drop mock `THREAD` / `INITIAL_TABS` imports |
| `components/sidebar/SidebarContent.tsx` | renders `<ScratchSection />` + `<WorkspacesSection />` + existing 系统/工具 | drop `WORKSPACES` mock |
| `components/sidebar/ScratchSection.tsx` | NEW — header "草稿" + "+ 新建草稿" button + list from `useScratchSessions()` | click → `openSession(id)` (sets scope='scratch' implicitly via book close, then opens) |
| `components/sidebar/WorkspacesSection.tsx` | NEW — pulls from BookStore via `useBookList()` (small new helper hook around `book:list-recent`); each workspace renders `<WorkspaceFolder bookId={...} />` | reuses existing folder layout |
| `components/sidebar/WorkspaceFolder.tsx` | sessions list now sourced from `useBookSessions(bookId)`; "+ 新建会话" button added | drops `sessions` prop in favor of bookId |
| `components/sidebar/FolderSessionItem.tsx` | adds `onClick` prop, wires to parent's `openSession(id)` | also adds right-click context menu for rename/delete (`session:rename` / `session:delete`) |
| `components/titlebar/SessionTabStrip.tsx` | displays session.title (loaded via lightweight in-component cache of refs); `setActive` / `closeTab` / `newTab` from `useTabs` | tab id is now real `sessionId` |
| `components/titlebar/SessionTab.tsx` | unchanged props shape; data flows real | — |
| `components/canvas/CanvasView.tsx` | branches: no-book + no-scratch → `<NoBookEmptyState />`; scope set but `activeSessionId === null` → `<NoActiveSessionState />`; otherwise existing thread+composer with `useSession` | drops mocked session prop |
| `components/canvas/Composer.tsx` | `onSend` calls `useSession.appendMessage`; disabled when `sending` OR no active provider; renders "思考中..." status when `sending` | drop `initialAttachments` mock |
| `components/canvas/Thread.tsx` | reads `useSession.session.messages` directly via prop | drop mock import |
| `components/empty-state/NoBookEmptyState.tsx` | adds third CTA "或开始头脑风暴" → creates a new scratch session + opens it | wording adjusted to reflect scratch as a valid path |
| `components/empty-state/NoActiveSessionState.tsx` | NEW — shown when scope has sessions but none active; "选择会话或新建" + list refs + "+ 新建会话" button | parallel to NoBookEmptyState |
| `components/canvas/AdoptToBookButton.tsx` | NEW — visible only when active session is scratch; opens `NewBookWizard` prefilled from session | reuses existing wizard |
| `components/book/NewBookWizard.tsx` | accepts optional `initialFromSession?: Session` prop; prefills bookTitle from session.title, brief from concatenated message text (≤1500 chars); on submit calls `session:adopt-to-book` if `initialFromSession` set, else `book:create` | additive prop, no breaking change |
| `components/right-sidebar/TranscriptDivision.tsx` | reads `useSession.session.events`; renders per event type | drop `TRANSCRIPT_EVENTS` mock |
| `components/right-sidebar/SessionHistoryDivision.tsx` | reads `useSession.session.messages` (pure text stream, no UI chrome) | drop `HISTORY` mock |
| `components/canvas/Message.tsx` | no functional change; consumes ChatMessage shape (rename `time` → derive from `createdAt`) | minor field-name adjustment |
| `mock-data/index.ts` | delete THREAD, INITIAL_TABS, WORKSPACES, CHAT_PREVIEW, TRANSCRIPT_EVENTS, HISTORY exports | keep SEARCH_RESULTS, LOG_LINES, PROGRESS_ITEMS etc (consumed by surfaces not in P2 scope) |
| `main/ipc/chat-handlers.ts` | REWRITE: route everything through new `session:append-message` handler; the old `chat:send` channel becomes a thin shim that creates an ephemeral session (kept for backward compat in tests), then delegates | callers transition gradually |
| `main/sessions/session-store.ts` | NEW — JSON CRUD, scratch + per-book paths, single-writer locks | similar in spirit to provider-store |
| `main/sessions/ui-state-store.ts` | NEW — JSON CRUD for ui-state files, per-book + scratch | trivial |
| `main/ipc/session-handlers.ts` | NEW — 9 channel handlers from contract above | calls into session-store + pipelineHost.subagent |
| `main/ipc/ui-state-handlers.ts` | NEW — 2 channel handlers | calls into ui-state-store |
| `main/index.ts` | AMEND — `wireSessionHandlers()` + `wireUiStateHandlers()` after `wireBookHandlers()` | follows the P0 wiring pattern; matching regression-test additions |
| `main/index.wiring.test.ts` | EXTEND — add 2 `it` blocks (one per new wire function) | reuses the static source-check pattern from P0 |
| `preload/index.ts` | EXTEND — expose `session.*` + `uiState.*` namespaces matching contract | additive |
| `renderer/src/types/global.d.ts` | EXTEND — match preload | additive |

---

## Adopt-to-book flow

```
User in scratch session "灵感: 反派塑造" with 8 messages
  │
  ▼
Click "🌱 转为新书" button (top of canvas, visible only when active session is scratch)
  │
  ▼
NewBookWizard opens with initialFromSession set:
  bookTitle:    derived from session.title (e.g., "反派塑造")
                user can edit
  genre:        empty, user picks
  platform:     empty, user picks
  targetChapters:   300 default
  chapterWordCount: 2000 default
  brief:        concat of session.messages.map(m => `[${m.role}] ${m.content}`).join('\n\n')
                truncated to 1500 chars
                user can edit
  │
  ▼
User fills required fields + clicks "创建"
  │
  ▼ ipc.invoke('session:adopt-to-book', {sessionId, bookCreate})
  │
Main · session-handlers.adoptToBook
  ├─ TRY: book = await bookManager.create(bookCreate)
  │      ON FAIL: throw, session stays scratch unchanged. Renderer toasts error.
  │
  ├─ TRY: 
  │     readFile ~/.parnassus/scratch-sessions/<sessionId>.json
  │     mutate: bookId = book.bookId, scope = 'book', systemPromptKey = 'book-revision', updatedAt = now
  │     writeFile <book.path>/.swarm/sessions/<sessionId>.json   (atomic via writeFileSync to .tmp + rename)
  │     unlinkFile ~/.parnassus/scratch-sessions/<sessionId>.json
  │     ON FAIL of write: book already created — fall back to "copy retained" mode:
  │       leave scratch file in place
  │       attempt cleanup: bookManager.close + delete book.path (best-effort)
  │       throw → renderer toasts "book created but session move failed; both retained"
  │     ON FAIL of unlink: not catastrophic; log warning + continue (will leave a leftover scratch file that user can manually delete)
  │
  ├─ ui-state: remove sessionId from scratch ui-state.openTabs (if present)
  │            add sessionId to <book.path>/.swarm/ui-state.json.openTabs + setActive
  │            both calls are best-effort; failures logged, not rethrown
  │
  ├─ broadcast event:session-deleted {scope: 'scratch'}
  │   broadcast event:session-created {ref: <new book-scoped ref>}
  │
  └─ return { book, sessionId }
  │
  ▼
Renderer
  ├─ NewBookWizard closes
  ├─ App.tsx: useBook().refresh() picks up new active book
  ├─ scope re-derives to {bookId: book.bookId}
  ├─ useTabs(newScope) loads new ui-state → session already in openTabs + active
  ├─ Thread renders session content
  └─ Sidebar: scratch list loses entry, book workspace list gains entry, defaultOpen
```

**Why move (not copy):**
- Scratch sessions and book sessions have semantically different `bookId` + `scope` fields; copy would create two divergent sessions with same id (or require id reissue).
- User's mental model: "I brainstormed, then this became my book." The scratch should be consumed, not lingering as a confusing duplicate.
- "Adopted but retained" mode only triggers on filesystem failure mid-operation, as data-safety fallback.

---

## Error handling

| Scenario | UX | State |
|---|---|---|
| `chat:append-message` with no active provider | Composer disabled; tooltip "先配置 Provider"; click composer-side action to open SettingsModal | Session unchanged |
| LLM 401 / network error during chat | Append SessionEvent of type 'error' with detail.errorMessage; composer shows retry banner with "Retry last message" button (re-sends last user msg); user msg stays in history (no rollback) | User msg saved; no assistant msg appended |
| LLM 429 rate limit | Same as 401 but banner shows "节流：等候 X 秒"; retry button auto-enabled after timeout | Same |
| Session JSON corruption on read | Toast "Session 加载失败 <id>"; auto-close that tab; session file untouched (user can manually inspect / delete) | Active session → null; ui-state.activeTabId cleared |
| Concurrent appendMessage to same session (e.g., two windows) | Main per-session write lock; second call queues until first completes (no error, just delay) | Sequential writes; total ordering preserved |
| `session:create-in-book` for unknown bookId | Sync IPC rejection; renderer hook surfaces error to caller | No file created |
| `session:adopt-to-book` book creation fails | Session stays scratch; wizard shows error; user can retry | Atomic |
| `session:adopt-to-book` file move fails after book created | "Adopted but retained" mode — book lives, scratch session also kept; toast warns user, suggests manual fix | Data-safe but inconsistent (only mode where state diverges) |
| ui-state:write fails | Logged; not propagated to user; next mutation tries again | Eventual consistency acceptable |

---

## Testing strategy

### Unit (vitest in `packages/desktop/main/`)

- **`sessions/session-store.test.ts`** — CRUD round-trip for scratch + book; title autogen on first user message; concurrent-write lock prevents interleaving; corrupt JSON read returns typed error; scope vs bookId validator catches mismatch.
- **`sessions/ui-state-store.test.ts`** — Read empty defaults; write + read round-trip; per-book + scratch paths don't collide; debounced write semantics not tested at store level (hook responsibility).
- **`ipc/session-handlers.test.ts`** — All 9 handlers: happy path + 1 error path each. Mock `pipelineHost.buildSubagentClient` for `session:append-message`. Verify `event:session-updated` broadcasts.
- **`ipc/ui-state-handlers.test.ts`** — 2 handlers happy/error.
- **`adopt-to-book.test.ts`** — Atomic semantics: book creation fail → session unchanged; file move fail → "retained" mode triggered + warning event; ui-state cleanup tolerates partial failures.

### Integration

- **`chat-flow.test.ts`** — End-to-end against MockSubagentClient + `FileSystemSessionStore` in tmpdir: create scratch session → append message → verify both user + assistant ChatMessage saved with correct ids/refs, both SessionEvent entries written (user-message + assistant-message + llm-call), session.title auto-derived from first user msg, broadcast event:session-updated fired exactly twice.

### Smoke (manual after impl)

1. Launch with no books, no scratch sessions → sidebar 草稿 empty + 书籍 empty + canvas shows `<NoBookEmptyState />` with three CTAs.
2. Click "或开始头脑风暴" → scratch session created → tab opens → composer sends real LLM message (presumes provider configured) → assistant reply lands.
3. Quit + relaunch → app restores: book open, tab open, session content visible.
4. Click "🌱 转为新书" → wizard prefilled → fill remaining fields → 创建 → sidebar updates (scratch entry gone, book appears with the migrated session inside).
5. Open second book → tab strip swaps to second book's tabs (each book has independent ui-state).
6. Right-click session in sidebar → context menu shows 重命名/删除 → both work.
7. Delete the only open tab → canvas falls back to `<NoActiveSessionState />`.

### Static regression (extends P0 pattern)

- `main/index.wiring.test.ts` extended with `it` blocks for `wireSessionHandlers` and `wireUiStateHandlers` (same source-check regex pattern). Catches the "forgot to call the new wire function" bug class for these too.

---

## Locked decisions / explicit defaults

These are decided in this spec; sub-projects should not re-litigate without raising a new spec:

| Decision | Locked value | Why |
|---|---|---|
| Session storage scope | per-book `<bookRoot>/.swarm/sessions/` + global `~/.parnassus/scratch-sessions/` | Roadmap decision; brainstorm-before-book pattern needs global scratch |
| Session file format | one JSON per session, messages+events embedded | YAGNI for splitting; <500KB per session realistic |
| ID format | `genId(prefix)` = `prefix-ts36-rand6` | Project standard (matches writing-core util/id.ts) |
| Tab persistence | `<bookRoot>/.swarm/ui-state.json` + `~/.parnassus/scratch-ui-state.json` | Roadmap decision |
| LLM transport in P2 | `StandaloneSubagentClient(OpenAILikeClient)` via active provider | pi-ai deferred to follow-up sub-project |
| Streaming | NOT in P2 — sync RPC; "思考中..." indicator in composer | Roadmap defer; pi-ai integration is natural unlock |
| Per-message routing override | Schema field reserved (`ChatMessage.metadata`); no UI consumer | P4 |
| System prompt strategy | Two hardcoded variants (scratch-brainstorm / book-revision); not user-configurable | Custom Prompts settings is P5+ |
| Agent name for chat | `session.scope === 'book' ? 'reviser' : 'planner'` | Reuse existing AgentName values; avoid writing-contracts churn |
| Adopt-to-book | atomic file MOVE (not copy); fallback to "retained both" on filesystem error | Clean mental model; data-safe fallback |
| Side chats | Stay dormant in P2 | Not mounted today; deferred entirely |
| No-book scratch chat | Always allowed; not a degraded mode | Inkos pattern; brainstorm-before-book |
| Sidebar restructure | In P2 (草稿 + 书籍 two sections) | Required for "Chat 需要分类好" |

---

## Out of scope (P5+ explicitly tracked)

- Custom Prompts settings page (per-prompt configurable, with Settings modal entry; reference: fanfande_studio)
- 题材 / 模型配置-extended / 市场雷达 / 环境诊断 / 文风 / 导入 (sidebar 系统/工具 entries with real behavior)
- 文风审校 right-sidebar sub-tabs (Inkos migration UI)
- Real per-message book context injection (book bible / current chapter / style baseline into system prompt)
- InlineSideChat real implementation (sub-thread sessions anchored to a message)
- GlobalSearchModal real backend
- MusesPipelinePopover real data
- Tab drag-reorder / pinning / grouping
- Streaming LLM output (will swap transport later, IPC channel already reserved)
- Multi-window support (single-window assumption persists)
- Multi-book parallel open (singleton BookManager persists)
- Sidebar session-list multi-select / batch operations
- Search-within-session
- Export session (to markdown / clipboard)
- Conversation forking (branching off a message)

---

## Cross-phase considerations

- **P3 dependencies on P2:** sidebar workspace data wiring, sidebar "+ 新建会话" button, `system → 模型配置 / 日志` nav onClicks — P3 will assume the session storage + IPC contract from P2 is stable. P2 spec lock on the data model + IPC table is the gate.
- **P4 dependencies on P2:** Model selector / Reasoning popover write into `ChatMessage.metadata`. P2 reserves the schema field; P4 wires the UI + main consumes.
- **Future SDK swap (pi-ai):** Composer's `useSession.appendMessage` is the only path to LLM. Swapping `StandaloneSubagentClient → PiSubagentClient` lives entirely in `chat-handlers.ts` + a new factory. Streaming becomes possible by emitting `event:chat-streaming` from the new client. No renderer change required beyond consuming the event.
- **Pipeline coexistence:** `pipeline:begin-chapter-full-run` continues to work independently. It also generates SessionEvents-like data (already emits to bus). Pipeline events flow through `event:muses` for cross-cutting cost tracking; session events from chat are isolated per-session in the session JSON. The two streams may converge later (one unified event store) but not in P2.

---

## Known debt entering P2

- `mock-data/index.ts` deletions remove dependencies for components not in P2 scope (e.g., `MusesPipelinePopover` still reads PROGRESS_ITEMS). Keep those exports.
- `SessionTab.title` long-text truncation: tab strip CSS already handles overflow with `text-overflow: ellipsis`. Verify behavior with Chinese long titles.
- Concurrent session write lock is per-session in main; cross-process concurrency (two Parnassus windows) is out of scope but lock semantics should not break if extended later.
- "Adopted but retained" mode in adopt-to-book is a defensive fallback that should never trigger in normal use. Telemetry would help; for P2 we just log + toast.
