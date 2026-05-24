# P2-1 · Session Foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [docs/superpowers/specs/2026-05-24-p2-chat-slice-design.md](docs/superpowers/specs/2026-05-24-p2-chat-slice-design.md) — sub-project P2-1 scope only.

**Goal:** Land the data model + filesystem storage + IPC contract for sessions and per-scope UI state. After this plan ships: the new `session:*` and `ui-state:*` IPC channels are live and unit-tested, but no renderer UI consumes them yet — the canvas still chats via the existing `chat:send → MockSubagentClient` path. P2-2 (next plan) swaps the renderer to use the new channels.

**Architecture:** Three layers added in the desktop main process. (1) `shared/session.ts` defines the cross-process types (Session / ChatMessage / SessionEvent / SessionRef / UiState / SystemPromptKey). (2) `main/sessions/session-store.ts` + `ui-state-store.ts` own filesystem CRUD against `<bookRoot>/.swarm/sessions/` (book scope) and `~/.parnassus/scratch-sessions/` (global scope), plus matching `ui-state.json` files. (3) `main/ipc/session-handlers.ts` + `ui-state-handlers.ts` expose 9 session channels + 2 ui-state channels, call `PipelineHost.buildSubagentClient` for the real LLM (active provider via `OpenAILikeClient`), and broadcast `event:session-*` to all windows. P2-1 does **not** touch any renderer file beyond `preload/index.ts` + `renderer/src/types/global.d.ts` (typing surface only).

**Tech Stack:** TypeScript 5.6 · Electron 33 · vitest 2 · existing `genId` from `@muses/writing-core/util/id`. No new dependencies.

---

## Context

The P2 spec describes a full chat slice (storage + composer real LLM + tabs + sidebar + adopt-to-book), too large for one plan. P2-1 carves out the **foundation**: data model, storage, IPC handlers. After P2-1:

- Unit tests cover every new file.
- `session:list-scratch` / `session:create-in-book` / `session:append-message` etc. all return correct shapes when invoked from a test harness.
- `event:session-updated` broadcasts on any mutation.
- Renderer UI is unchanged: composer continues to use `chat:send` → `MockSubagentClient` until P2-2 wires it to `useSession.appendMessage` → `session:append-message`.
- `main/index.wiring.test.ts` is extended with 2 new `it` blocks (one per new wire function), continuing the P0 pattern.

P2-2 onwards will consume this foundation. Doing P2-1 alone (no renderer churn) keeps the diff inspectable and ensures the storage shape is locked before any UI commits to it.

This plan covers Tasks 1-11. **Task ownership routing (per user's standing instruction):** Tasks involving heavy backend logic (sessions store, adopt-to-book handler, integration tests) → Codex. Tasks involving type definitions, IPC contract entries, preload extensions, wiring boilerplate → agy. Reviewers (Codex + Opus second opinion) run after the last commit lands.

---

## File structure

```
packages/desktop/shared/
  session.ts                                  NEW  — cross-process types
  ipc-contract.ts                             AMEND — append session:* / ui-state:* / event:session-*

packages/desktop/main/
  sessions/                                   NEW DIR
    session-store.ts                          NEW  — JSON CRUD for book + scratch sessions
    session-store.test.ts                     NEW  — unit tests
    ui-state-store.ts                         NEW  — JSON CRUD for ui-state files
    ui-state-store.test.ts                    NEW  — unit tests
    system-prompts.ts                         NEW  — hardcoded SystemPromptKey → text lookup + agent-name selector
  ipc/
    session-handlers.ts                       NEW  — 9 IPC handlers
    session-handlers.test.ts                  NEW  — integration tests
    ui-state-handlers.ts                      NEW  — 2 IPC handlers
    ui-state-handlers.test.ts                 NEW  — unit tests
    session-handlers.adopt.test.ts            NEW  — adopt-to-book atomic-semantics tests
  index.ts                                    AMEND — wire both new handler modules
  index.wiring.test.ts                        AMEND — assert 2 new wire functions imported + called

packages/desktop/preload/
  index.ts                                    AMEND — expose session.* + uiState.* namespaces

packages/desktop/renderer/src/
  types/global.d.ts                           AMEND — match preload surface
```

Total new files: 9. Modified files: 4. No renderer component / hook / mock-data changes in this plan.

---

## Tasks

### Task 1: Define cross-process types in `shared/session.ts`

**Files:**
- Create: `packages/desktop/shared/session.ts`

- [ ] **Step 1: Write the types file with full content**

```ts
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

/**
 * Hardcoded prompt variants. Real text lives in main/sessions/system-prompts.ts;
 * sessions store only the key so prompt wording can change without migrating data.
 */
export type SystemPromptKey = 'scratch-brainstorm' | 'book-revision'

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
   * Reserved for P4 (Model + Reasoning per-message override popovers).
   * P2 reads/writes but does not consume these fields.
   */
  metadata?: {
    modelOverride?: string
    reasoningLevel?: 'low' | 'medium' | 'high'
  }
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
}

/**
 * Per-scope UI state. Stored at <bookRoot>/.swarm/ui-state.json (per book)
 * or ~/.parnassus/scratch-ui-state.json (global scratch).
 */
export interface UiState {
  /** Session ids in tab-strip order. */
  openTabs: string[]
  /** null when openTabs is empty or no tab focused. */
  activeTabId: string | null
}

/**
 * Discriminated scope identifier used by ui-state IPC and renderer hooks.
 */
export type ScopeRef = { kind: 'scratch' } | { kind: 'book'; bookId: string }

/** Default UiState shape returned when no file exists yet. */
export const EMPTY_UI_STATE: UiState = { openTabs: [], activeTabId: null }
```

- [ ] **Step 2: Run typecheck to verify the file parses**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean exit. No consumer yet, so the file just needs to compile.

- [ ] **Step 3: Commit**

```bash
git add packages/desktop/shared/session.ts
git commit -m "feat(desktop): shared/session.ts — cross-process types for chat session layer (P2-1)"
```

---

### Task 2: Extend `shared/ipc-contract.ts` with session + ui-state channels and events

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts`

- [ ] **Step 1: Read the existing contract file to find anchor points**

The file has three top-level interfaces: `IpcRequest`, `IpcResponse`, `RendererEvents`. Each has comment-grouped sections. Append the new entries at the end of each interface (do not interleave with existing channels). Type imports go at the top.

- [ ] **Step 2: Add the imports at the top of the file (above the existing imports if any)**

Find the existing top-of-file imports (currently `import type { ... } from '@muses/writing-contracts'`) and append:

```ts
import type {
  ChatMessage,
  Session,
  SessionRef,
  SessionScope,
  ScopeRef,
  UiState,
} from './session'
```

If no imports exist at the top of ipc-contract.ts, add the block as the first lines of the file.

- [ ] **Step 3: Append new channels to `IpcRequest` interface**

Locate the `IpcRequest` interface's closing brace. **Inside** the interface, after the last existing entry, append:

```ts
  // === NEW in P2-1 — Session lifecycle ===
  'session:list-scratch':     void
  'session:list-by-book':     { bookId: string }
  'session:create-scratch':   { title?: string }
  'session:create-in-book':   { bookId: string; title?: string }
  'session:read':             { id: string }
  'session:append-message':   { sessionId: string; text: string }
  'session:rename':           { id: string; title: string }
  'session:delete':           { id: string }
  'session:adopt-to-book':    {
    sessionId: string
    bookCreate: IpcRequest['book:create']
  }

  // === NEW in P2-1 — UI state ===
  'ui-state:read':            { scope: ScopeRef }
  'ui-state:write':           { scope: ScopeRef; state: UiState }
```

- [ ] **Step 4: Append response shapes to `IpcResponse` interface**

Locate `IpcResponse` and append at end:

```ts
  // === NEW in P2-1 — Session lifecycle ===
  'session:list-scratch':     SessionRef[]
  'session:list-by-book':     SessionRef[]
  'session:create-scratch':   SessionRef
  'session:create-in-book':   SessionRef
  'session:read':             Session
  'session:append-message':   { userMsg: ChatMessage; assistantMsg: ChatMessage }
  'session:rename':           SessionRef
  'session:delete':           void
  'session:adopt-to-book':    { book: BookSummary; sessionId: string }

  // === NEW in P2-1 — UI state ===
  'ui-state:read':            UiState
  'ui-state:write':           void
```

(`BookSummary` is already imported by the file from earlier P1 work — reuse it.)

- [ ] **Step 5: Append events to `RendererEvents` interface**

Locate `RendererEvents` and append at end:

```ts
  // === NEW in P2-1 — Session events ===
  'event:session-created':    { ref: SessionRef }
  'event:session-updated':    { id: string; ref: SessionRef }
  'event:session-deleted':    { id: string; scope: SessionScope; bookId: string | null }
  // RESERVED — not emitted in P2-1. Reserved for future streaming transport.
  'event:chat-streaming':     { sessionId: string; messageId: string; delta: string }
  'event:chat-token-update':  { sessionId: string; messageId: string; tokens: { prompt: number; completion: number } }
```

- [ ] **Step 6: Run typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean exit. No consumer yet beyond shape checking.

- [ ] **Step 7: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts
git commit -m "feat(desktop): extend ipc-contract with session:* and ui-state:* channels + events (P2-1)"
```

---

### Task 3: Hardcoded system prompts + agent-name selector in `main/sessions/system-prompts.ts`

**Files:**
- Create: `packages/desktop/main/sessions/system-prompts.ts`

- [ ] **Step 1: Create the file**

```ts
import type { Session, SystemPromptKey } from '../../shared/session'

/**
 * Hardcoded system-prompt text lookup. Sessions store only the key so we can
 * tune wording here without migrating session JSON files.
 *
 * P5+ will add a Custom Prompts settings page (reference: fanfande_studio
 * project layout) that lets users override these. For P2 the two defaults are
 * fixed.
 */
export const SYSTEM_PROMPTS: Record<SystemPromptKey, string> = {
  'scratch-brainstorm':
    '你是一位帮助中文网络小说作者做新书构思与头脑风暴的写作助手。引导用户从模糊概念逐步落到清晰前提：核心冲突、主角与对手、世界观锚点、目标平台/题材。回应克制、具体，不要替用户做决定，但敢于指出薄弱处。',
  'book-revision':
    '你是一位帮助中文网络小说作者修订正文与节奏的写作助手。回应简洁、克制，不要解释明显的事。',
}

export function lookupSystemPrompt(key: SystemPromptKey): string {
  return SYSTEM_PROMPTS[key]
}

/**
 * Pick the SubagentClient `agent` name based on session scope. Reuses existing
 * AgentName values from writing-contracts (no new agent kind introduced in P2).
 */
export function pickAgentName(session: Session): 'reviser' | 'planner' {
  return session.scope === 'book' ? 'reviser' : 'planner'
}

/**
 * Pick the default systemPromptKey for a new session based on its scope.
 */
export function defaultPromptKeyFor(scope: Session['scope']): SystemPromptKey {
  return scope === 'book' ? 'book-revision' : 'scratch-brainstorm'
}
```

- [ ] **Step 2: Typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add packages/desktop/main/sessions/system-prompts.ts
git commit -m "feat(desktop): system-prompts lookup + agent-name selector (P2-1)"
```

---

### Task 4: `SessionStore` filesystem CRUD

**Files:**
- Create: `packages/desktop/main/sessions/session-store.ts`
- Create: `packages/desktop/main/sessions/session-store.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `packages/desktop/main/sessions/session-store.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from './session-store'
import type { Session } from '../../shared/session'

describe('SessionStore', () => {
  let tmp: string
  let scratchDir: string
  let store: SessionStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-session-test-'))
    scratchDir = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot: scratchDir })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('creates a scratch session with auto-generated id', () => {
    const ref = store.createScratch({})
    expect(ref.scope).toBe('scratch')
    expect(ref.bookId).toBeNull()
    expect(ref.title).toBe('untitled')
    expect(ref.id).toMatch(/^session-/)
    expect(ref.messageCount).toBe(0)
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(true)
  })

  it('creates a book session under the given book root', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const ref = store.createInBook({ bookRoot, bookId: 'book-123' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('book-123')
    expect(existsSync(join(bookRoot, '.swarm', 'sessions', `${ref.id}.json`))).toBe(true)
  })

  it('list-scratch returns all scratch session refs sorted by updatedAt desc', () => {
    const a = store.createScratch({ title: 'a' })
    const b = store.createScratch({ title: 'b' })
    const refs = store.listScratch()
    expect(refs.map((r) => r.id)).toEqual([b.id, a.id])
  })

  it('list-by-book returns only that book\'s sessions', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.createInBook({ bookRoot, bookId: 'book-A' })
    store.createScratch({})
    const refs = store.listByBook({ bookRoot, bookId: 'book-A' })
    expect(refs.length).toBe(1)
    expect(refs[0]!.bookId).toBe('book-A')
  })

  it('read returns full Session including messages and events', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })
    expect(session).not.toBeNull()
    expect(session!.id).toBe(ref.id)
    expect(session!.messages).toEqual([])
    expect(session!.events).toEqual([])
  })

  it('read returns null for unknown id', () => {
    const session = store.read({ id: 'session-doesnotexist-123456', scope: 'scratch' })
    expect(session).toBeNull()
  })

  it('appendMessages adds user + assistant msgs, fires title autogen on first user msg', () => {
    const ref = store.createScratch({})
    const result = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '帮我看一下这段过渡',
      assistantText: '试试以物写心',
      assistantTokens: { prompt: 12, completion: 8 },
      llmCallDetail: { model: 'gpt-mock', latencyMs: 1100, tokens: { prompt: 12, completion: 8 } },
    })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.tokens).toEqual({ prompt: 12, completion: 8 })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages.length).toBe(2)
    expect(session.events.length).toBe(3) // user-message, assistant-message, llm-call
    expect(session.title).toBe('帮我看一下这段过渡') // autogen from first user msg (<24 chars)
  })

  it('appendMessages truncates long titles to 24 chars + ellipsis', () => {
    const ref = store.createScratch({})
    const longText = '这是一段非常非常非常非常非常非常长的初始用户消息，远远超过24字符'
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: longText,
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title.length).toBe(25) // 24 chars + ellipsis
    expect(session.title.endsWith('…')).toBe(true)
  })

  it('does NOT change title if title is already user-set (not "untitled")', () => {
    const ref = store.createScratch({ title: 'my custom name' })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'something',
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('my custom name')
  })

  it('rename updates title and returns updated ref', () => {
    const ref = store.createScratch({})
    const renamed = store.rename({ id: ref.id, scope: 'scratch', title: 'new title' })
    expect(renamed.title).toBe('new title')
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('new title')
  })

  it('delete removes the file and subsequent read returns null', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    expect(existsSync(path)).toBe(true)
    store.delete({ id: ref.id, scope: 'scratch' })
    expect(existsSync(path)).toBe(false)
    expect(store.read({ id: ref.id, scope: 'scratch' })).toBeNull()
  })

  it('moveScratchToBook moves the file and updates scope/bookId in JSON', () => {
    const ref = store.createScratch({})
    const bookRoot = join(tmp, 'newbook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.moveScratchToBook({ id: ref.id, bookRoot, bookId: 'book-NEW' })
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(false)
    const moved = store.read({ id: ref.id, scope: 'book', bookRoot })
    expect(moved).not.toBeNull()
    expect(moved!.bookId).toBe('book-NEW')
    expect(moved!.scope).toBe('book')
    expect(moved!.systemPromptKey).toBe('book-revision')
  })

  it('returns null for corrupted JSON files (does not throw)', () => {
    const id = 'session-corrupt-123456'
    mkdirSync(scratchDir, { recursive: true })
    writeFileSync(join(scratchDir, `${id}.json`), '{not valid json')
    const session = store.read({ id, scope: 'scratch' })
    expect(session).toBeNull()
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd packages/desktop && corepack pnpm test session-store
```

Expected: all tests FAIL because `SessionStore` is not defined yet.

- [ ] **Step 3: Implement `SessionStore` in `packages/desktop/main/sessions/session-store.ts`**

```ts
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { genId, nowIso } from '@muses/writing-core'
import type {
  ChatMessage,
  Session,
  SessionEvent,
  SessionRef,
  SessionScope,
} from '../../shared/session'
import { defaultPromptKeyFor } from './system-prompts'

export interface SessionStoreOptions {
  /** Directory holding scratch sessions, e.g. ~/.parnassus/scratch-sessions */
  scratchRoot: string
}

type ReadLocation =
  | { id: string; scope: 'scratch' }
  | { id: string; scope: 'book'; bookRoot: string }

type AppendInput = {
  id: string
  userText: string
  assistantText: string
  assistantTokens?: { prompt: number; completion: number }
  llmCallDetail?: SessionEvent['detail']
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

const TITLE_MAX_LEN = 24
const DEFAULT_TITLE = 'untitled'

export class SessionStore {
  private readonly scratchRoot: string

  constructor(opts: SessionStoreOptions) {
    this.scratchRoot = opts.scratchRoot
  }

  // ─── Create ───────────────────────────────────────────────────────────────

  createScratch(input: { title?: string }): SessionRef {
    const session = this.buildEmpty({
      title: input.title ?? DEFAULT_TITLE,
      bookId: null,
      scope: 'scratch',
    })
    this.writeFile(this.scratchPath(session.id), session)
    return this.toRef(session)
  }

  createInBook(input: {
    bookRoot: string
    bookId: string
    title?: string
  }): SessionRef {
    const session = this.buildEmpty({
      title: input.title ?? DEFAULT_TITLE,
      bookId: input.bookId,
      scope: 'book',
    })
    this.writeFile(this.bookPath(input.bookRoot, session.id), session)
    return this.toRef(session)
  }

  // ─── List ─────────────────────────────────────────────────────────────────

  listScratch(): SessionRef[] {
    return this.listDir(this.scratchRoot).sort(byUpdatedAtDesc)
  }

  listByBook(input: { bookRoot: string; bookId: string }): SessionRef[] {
    return this.listDir(this.bookSessionsDir(input.bookRoot))
      .filter((r) => r.bookId === input.bookId)
      .sort(byUpdatedAtDesc)
  }

  // ─── Read ─────────────────────────────────────────────────────────────────

  read(loc: ReadLocation): Session | null {
    const path =
      loc.scope === 'scratch'
        ? this.scratchPath(loc.id)
        : this.bookPath(loc.bookRoot, loc.id)
    return this.readFile(path)
  }

  // ─── Mutate ───────────────────────────────────────────────────────────────

  appendMessages(input: AppendInput): {
    userMsg: ChatMessage
    assistantMsg: ChatMessage
  } {
    const session = this.requireRead(input)
    const userMsg: ChatMessage = {
      id: genId('msg'),
      role: 'user',
      content: input.userText,
      createdAt: nowIso(),
    }
    const assistantMsg: ChatMessage = {
      id: genId('msg'),
      role: 'assistant',
      content: input.assistantText,
      createdAt: nowIso(),
      ...(input.assistantTokens ? { tokens: input.assistantTokens } : {}),
    }
    session.messages.push(userMsg, assistantMsg)
    session.events.push(
      {
        id: genId('evt'),
        type: 'user-message',
        at: userMsg.createdAt,
        refMessageId: userMsg.id,
      },
      {
        id: genId('evt'),
        type: 'assistant-message',
        at: assistantMsg.createdAt,
        refMessageId: assistantMsg.id,
      },
      {
        id: genId('evt'),
        type: 'llm-call',
        at: assistantMsg.createdAt,
        refMessageId: assistantMsg.id,
        ...(input.llmCallDetail ? { detail: input.llmCallDetail } : {}),
      },
    )
    if (session.title === DEFAULT_TITLE && session.messages.filter((m) => m.role === 'user').length === 1) {
      session.title = deriveTitle(userMsg.content)
    }
    session.updatedAt = nowIso()
    this.writeBack(input, session)
    return { userMsg, assistantMsg }
  }

  rename(input: { id: string; scope: SessionScope; title: string; bookRoot?: string }): SessionRef {
    const session = this.requireRead(this.locFrom(input))
    session.title = input.title
    session.updatedAt = nowIso()
    this.writeBack(this.locFrom(input), session)
    return this.toRef(session)
  }

  delete(input: { id: string; scope: SessionScope; bookRoot?: string }): void {
    const path = this.pathFor(this.locFrom(input))
    if (existsSync(path)) unlinkSync(path)
  }

  moveScratchToBook(input: { id: string; bookRoot: string; bookId: string }): void {
    const src = this.scratchPath(input.id)
    const dst = this.bookPath(input.bookRoot, input.id)
    const session = this.readFile(src)
    if (!session) throw new Error(`Cannot adopt missing scratch session ${input.id}`)
    session.bookId = input.bookId
    session.scope = 'book'
    session.systemPromptKey = defaultPromptKeyFor('book')
    session.updatedAt = nowIso()
    mkdirSync(dirname(dst), { recursive: true })
    this.writeFile(dst, session)
    unlinkSync(src)
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private buildEmpty(input: {
    title: string
    bookId: string | null
    scope: SessionScope
  }): Session {
    const now = nowIso()
    return {
      id: genId('session'),
      title: input.title,
      bookId: input.bookId,
      scope: input.scope,
      systemPromptKey: defaultPromptKeyFor(input.scope),
      createdAt: now,
      updatedAt: now,
      messages: [],
      events: [],
    }
  }

  private toRef(session: Session): SessionRef {
    return {
      id: session.id,
      title: session.title,
      scope: session.scope,
      bookId: session.bookId,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    }
  }

  private scratchPath(id: string): string {
    return join(this.scratchRoot, `${id}.json`)
  }

  private bookSessionsDir(bookRoot: string): string {
    return join(bookRoot, '.swarm', 'sessions')
  }

  private bookPath(bookRoot: string, id: string): string {
    return join(this.bookSessionsDir(bookRoot), `${id}.json`)
  }

  private locFrom(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
  }): ReadLocation {
    if (input.scope === 'scratch') return { id: input.id, scope: 'scratch' }
    if (!input.bookRoot) throw new Error('bookRoot required for book-scope op')
    return { id: input.id, scope: 'book', bookRoot: input.bookRoot }
  }

  private pathFor(loc: ReadLocation): string {
    return loc.scope === 'scratch'
      ? this.scratchPath(loc.id)
      : this.bookPath(loc.bookRoot, loc.id)
  }

  private requireRead(loc: ReadLocation): Session {
    const session = this.readFile(this.pathFor(loc))
    if (!session) throw new Error(`Session not found at ${this.pathFor(loc)}`)
    return session
  }

  private writeBack(loc: ReadLocation, session: Session): void {
    this.writeFile(this.pathFor(loc), session)
  }

  private readFile(path: string): Session | null {
    if (!existsSync(path)) return null
    try {
      const raw = readFileSync(path, 'utf8')
      return JSON.parse(raw) as Session
    } catch {
      return null
    }
  }

  private writeFile(path: string, session: Session): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(session, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private listDir(dir: string): SessionRef[] {
    if (!existsSync(dir)) return []
    const entries = readdirSync(dir).filter((n) => n.endsWith('.json'))
    const refs: SessionRef[] = []
    for (const name of entries) {
      const session = this.readFile(join(dir, name))
      if (session) refs.push(this.toRef(session))
    }
    return refs
  }
}

function deriveTitle(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= TITLE_MAX_LEN) return flat
  return flat.slice(0, TITLE_MAX_LEN) + '…'
}

function byUpdatedAtDesc(a: SessionRef, b: SessionRef): number {
  return b.updatedAt.localeCompare(a.updatedAt)
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test session-store
```

Expected: all 12 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/sessions/session-store.ts packages/desktop/main/sessions/session-store.test.ts
git commit -m "feat(desktop): SessionStore — filesystem CRUD for scratch + book sessions (P2-1)"
```

---

### Task 5: `UiStateStore` filesystem CRUD

**Files:**
- Create: `packages/desktop/main/sessions/ui-state-store.ts`
- Create: `packages/desktop/main/sessions/ui-state-store.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UiStateStore } from './ui-state-store'
import { EMPTY_UI_STATE } from '../../shared/session'

describe('UiStateStore', () => {
  let tmp: string
  let store: UiStateStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-uistate-test-'))
    store = new UiStateStore({ scratchPath: join(tmp, 'scratch-ui-state.json') })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('read of nonexistent scratch file returns EMPTY_UI_STATE', () => {
    expect(store.read({ kind: 'scratch' })).toEqual(EMPTY_UI_STATE)
  })

  it('read of nonexistent book file returns EMPTY_UI_STATE', () => {
    const bookRoot = join(tmp, 'bookA')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    expect(store.read({ kind: 'book', bookRoot })).toEqual(EMPTY_UI_STATE)
  })

  it('write + read round-trips scratch ui-state', () => {
    const state = { openTabs: ['session-a', 'session-b'], activeTabId: 'session-b' }
    store.write({ kind: 'scratch' }, state)
    expect(store.read({ kind: 'scratch' })).toEqual(state)
  })

  it('write + read round-trips book ui-state under <bookRoot>/.swarm/ui-state.json', () => {
    const bookRoot = join(tmp, 'bookB')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const state = { openTabs: ['session-x'], activeTabId: 'session-x' }
    store.write({ kind: 'book', bookRoot }, state)
    expect(store.read({ kind: 'book', bookRoot })).toEqual(state)
    expect(existsSync(join(bookRoot, '.swarm', 'ui-state.json'))).toBe(true)
  })

  it('write to one scope does not affect the other', () => {
    const bookRoot = join(tmp, 'bookC')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.write({ kind: 'scratch' }, { openTabs: ['s1'], activeTabId: 's1' })
    store.write({ kind: 'book', bookRoot }, { openTabs: ['s2'], activeTabId: 's2' })
    expect(store.read({ kind: 'scratch' }).openTabs).toEqual(['s1'])
    expect(store.read({ kind: 'book', bookRoot }).openTabs).toEqual(['s2'])
  })

  it('returns EMPTY_UI_STATE for corrupted file (does not throw)', () => {
    const bookRoot = join(tmp, 'bookD')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const path = join(bookRoot, '.swarm', 'ui-state.json')
    writeFileSync(path, '{not valid json')
    expect(store.read({ kind: 'book', bookRoot })).toEqual(EMPTY_UI_STATE)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd packages/desktop && corepack pnpm test ui-state-store
```

Expected: FAIL because `UiStateStore` not defined.

- [ ] **Step 3: Implement `UiStateStore`**

Important type detail: the IPC-level `ScopeRef` (in `shared/session.ts`) uses `{kind:'book'; bookId}` — because the renderer only knows logical book ids. But `UiStateStore` needs the filesystem path. So the store uses its own narrower local type `UiStateScope` with `bookRoot`. The handler layer (Task 8) translates `bookId → bookRoot` before calling the store.

Create `packages/desktop/main/sessions/ui-state-store.ts`:

```ts
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { UiState } from '../../shared/session'
import { EMPTY_UI_STATE } from '../../shared/session'

export interface UiStateStoreOptions {
  /** Absolute path to ~/.parnassus/scratch-ui-state.json */
  scratchPath: string
}

/**
 * Internal scope used by UiStateStore. Differs from IPC-level ScopeRef:
 * the store needs the filesystem path, not the logical bookId. The handler
 * layer translates.
 */
export type UiStateScope = { kind: 'scratch' } | { kind: 'book'; bookRoot: string }

export class UiStateStore {
  private readonly scratchPath: string

  constructor(opts: UiStateStoreOptions) {
    this.scratchPath = opts.scratchPath
  }

  read(scope: UiStateScope): UiState {
    const path = this.pathFor(scope)
    if (!existsSync(path)) return EMPTY_UI_STATE
    try {
      const raw = readFileSync(path, 'utf8')
      const parsed = JSON.parse(raw) as UiState
      // Defensive: ensure both fields present even if file was hand-edited
      return {
        openTabs: Array.isArray(parsed.openTabs) ? parsed.openTabs : [],
        activeTabId: parsed.activeTabId ?? null,
      }
    } catch {
      return EMPTY_UI_STATE
    }
  }

  write(scope: UiStateScope, state: UiState): void {
    const path = this.pathFor(scope)
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private pathFor(scope: UiStateScope): string {
    if (scope.kind === 'scratch') return this.scratchPath
    return join(scope.bookRoot, '.swarm', 'ui-state.json')
  }
}
```

The test file from Step 1 already passes `{ kind: 'book', bookRoot }` — matches this signature exactly.

- [ ] **Step 4: Run tests**

```bash
cd packages/desktop && corepack pnpm test ui-state-store
```

Expected: all 6 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/sessions/ui-state-store.ts packages/desktop/main/sessions/ui-state-store.test.ts
git commit -m "feat(desktop): UiStateStore — filesystem CRUD for per-scope tab state (P2-1)"
```

---

### Task 6: `session-handlers.ts` — basic 6 channels (excluding adopt-to-book)

**Files:**
- Create: `packages/desktop/main/ipc/session-handlers.ts`
- Create: `packages/desktop/main/ipc/session-handlers.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `packages/desktop/main/ipc/session-handlers.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'
import type { SubagentClient } from '@muses/writing-contracts'

function makeMockSubagent(content = 'mocked assistant reply'): SubagentClient {
  return {
    spawn: vi.fn().mockResolvedValue({
      content,
      sessionId: 'mock-session-1',
      tokens: { prompt: 10, completion: 5 },
    }),
  }
}

describe('SessionHandlers (basic 6 channels)', () => {
  let tmp: string
  let store: SessionStore
  let bus: EventEmitter
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: { getActive: () => { defaultModel: string; temperature: number } | null }
  let pipelineHost: { buildSubagentClient: () => SubagentClient }
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-handlers-test-'))
    const scratchRoot = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot })
    bus = new EventEmitter()
    bookManager = { getCurrent: () => null }
    providerStore = {
      getActive: () => ({ defaultModel: 'gpt-mock', temperature: 0.7 }),
    }
    pipelineHost = { buildSubagentClient: () => makeMockSubagent() }
    broadcast = vi.fn()
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      broadcast,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('list-scratch returns empty when no sessions', async () => {
    expect(await handlers.listScratch()).toEqual([])
  })

  it('create-scratch then list-scratch returns the new ref', async () => {
    const ref = await handlers.createScratch({ title: 'brainstorm' })
    expect(ref.title).toBe('brainstorm')
    const refs = await handlers.listScratch()
    expect(refs.length).toBe(1)
    expect(refs[0]!.id).toBe(ref.id)
    expect(broadcast).toHaveBeenCalledWith('event:session-created', { ref })
  })

  it('create-in-book errors if no current book', async () => {
    await expect(handlers.createInBook({ bookId: 'b1' })).rejects.toThrow(/no active book/i)
  })

  it('create-in-book succeeds when book matches current', async () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    bookManager.getCurrent = () => ({ summary: { path: bookRoot, bookId: 'b1' } })
    const ref = await handlers.createInBook({ bookId: 'b1' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('b1')
  })

  it('read returns full session for scratch', async () => {
    const ref = await handlers.createScratch({})
    const session = await handlers.read({ id: ref.id })
    expect(session.id).toBe(ref.id)
  })

  it('read throws for unknown id', async () => {
    await expect(handlers.read({ id: 'session-fake-000000' })).rejects.toThrow(/not found/i)
  })

  it('append-message returns user + assistant, broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    const result = await handlers.appendMessage({ sessionId: ref.id, text: '帮我看一下' })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.content).toBe('mocked assistant reply')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('append-message errors if no active provider', async () => {
    providerStore.getActive = () => null
    const ref = await handlers.createScratch({})
    await expect(handlers.appendMessage({ sessionId: ref.id, text: 'hi' })).rejects.toThrow(
      /no active provider/i,
    )
  })

  it('append-message errors if session id not found', async () => {
    await expect(
      handlers.appendMessage({ sessionId: 'session-fake-000000', text: 'hi' }),
    ).rejects.toThrow(/not found/i)
  })

  it('rename updates title and broadcasts session-updated', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    const updated = await handlers.rename({ id: ref.id, title: 'renamed' })
    expect(updated.title).toBe('renamed')
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-updated',
      expect.objectContaining({ id: ref.id }),
    )
  })

  it('delete removes session and broadcasts session-deleted', async () => {
    const ref = await handlers.createScratch({})
    broadcast.mockClear()
    await handlers.delete({ id: ref.id })
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: ref.id, scope: 'scratch', bookId: null }),
    )
    expect(await handlers.listScratch()).toEqual([])
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd packages/desktop && corepack pnpm test session-handlers
```

Expected: all FAIL — `SessionHandlers` not defined.

- [ ] **Step 3: Implement `SessionHandlers` (basic 6 channels)**

Create `packages/desktop/main/ipc/session-handlers.ts`:

```ts
import { ipcMain, BrowserWindow } from 'electron'
import type { SubagentClient } from '@muses/writing-contracts'
import type {
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract'
import type {
  ChatMessage,
  Session,
  SessionEvent,
  SessionRef,
} from '../../shared/session'
import type { SessionStore } from '../sessions/session-store'
import {
  lookupSystemPrompt,
  pickAgentName,
} from '../sessions/system-prompts'

// Type-only interfaces matching the shapes we need from existing stores.
interface BookManagerLike {
  getCurrent(): { summary: { path: string; bookId: string } } | null
}
interface ProviderLike {
  defaultModel: string
  temperature: number
}
interface ProviderStoreLike {
  getActive(): ProviderLike | null
}
interface PipelineHostLike {
  buildSubagentClient(bus?: unknown): SubagentClient
}

export interface SessionHandlersDeps {
  store: SessionStore
  bookManager: BookManagerLike
  providerStore: ProviderStoreLike
  pipelineHost: PipelineHostLike
  /**
   * Side-channel for tests; in prod this is a webContents broadcast wrapper.
   */
  broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
}

export class SessionHandlers {
  constructor(private readonly deps: SessionHandlersDeps) {}

  async listScratch(): Promise<SessionRef[]> {
    return this.deps.store.listScratch()
  }

  async listByBook(input: IpcRequest['session:list-by-book']): Promise<SessionRef[]> {
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== input.bookId) {
      throw new Error(`No active book matching ${input.bookId}`)
    }
    return this.deps.store.listByBook({
      bookRoot: current.summary.path,
      bookId: input.bookId,
    })
  }

  async createScratch(input: IpcRequest['session:create-scratch']): Promise<SessionRef> {
    const ref = this.deps.store.createScratch({ ...(input.title ? { title: input.title } : {}) })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async createInBook(input: IpcRequest['session:create-in-book']): Promise<SessionRef> {
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== input.bookId) {
      throw new Error(`No active book matching ${input.bookId}`)
    }
    const ref = this.deps.store.createInBook({
      bookRoot: current.summary.path,
      bookId: input.bookId,
      ...(input.title ? { title: input.title } : {}),
    })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async read(input: IpcRequest['session:read']): Promise<Session> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    return session
  }

  async appendMessage(
    input: IpcRequest['session:append-message'],
  ): Promise<IpcResponse['session:append-message']> {
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const provider = this.deps.providerStore.getActive()
    if (!provider) throw new Error('No active provider configured')
    const subagent = this.deps.pipelineHost.buildSubagentClient()
    const startedAt = Date.now()
    const spawnResult = await subagent.spawn({
      agent: pickAgentName(session),
      stage: 'chat',
      bookId: session.bookId ?? 'scratch',
      systemMessage: lookupSystemPrompt(session.systemPromptKey),
      userMessage: input.text,
      route: {
        matched: false,
        provider: 'openai-like',
        model: provider.defaultModel,
        temperature: provider.temperature,
      },
    })
    const latencyMs = Date.now() - startedAt
    const { userMsg, assistantMsg } = this.deps.store.appendMessages(
      this.appendLocFor(session, {
        userText: input.text,
        assistantText: spawnResult.content,
        ...(spawnResult.tokens ? { assistantTokens: spawnResult.tokens } : {}),
        llmCallDetail: {
          model: provider.defaultModel,
          latencyMs,
          ...(spawnResult.tokens ? { tokens: spawnResult.tokens } : {}),
        },
      }),
    )
    const updated = this.readEither(session.id)!
    this.deps.broadcast('event:session-updated', { id: session.id, ref: this.toRef(updated) })
    return { userMsg, assistantMsg }
  }

  async rename(input: IpcRequest['session:rename']): Promise<SessionRef> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    const renamed = this.deps.store.rename(this.renameLocFor(session, input.title))
    this.deps.broadcast('event:session-updated', { id: session.id, ref: renamed })
    return renamed
  }

  async delete(input: IpcRequest['session:delete']): Promise<void> {
    const session = this.readEither(input.id)
    if (!session) return
    this.deps.store.delete(this.deleteLocFor(session))
    this.deps.broadcast('event:session-deleted', {
      id: session.id,
      scope: session.scope,
      bookId: session.bookId,
    })
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  /** Try scratch first, then current book. */
  private readEither(id: string): Session | null {
    const scratch = this.deps.store.read({ id, scope: 'scratch' })
    if (scratch) return scratch
    const current = this.deps.bookManager.getCurrent()
    if (!current) return null
    return this.deps.store.read({ id, scope: 'book', bookRoot: current.summary.path })
  }

  private appendLocFor(
    session: Session,
    rest: {
      userText: string
      assistantText: string
      assistantTokens?: { prompt: number; completion: number }
      llmCallDetail?: SessionEvent['detail']
    },
  ): Parameters<SessionStore['appendMessages']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch', ...rest }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path, ...rest }
  }

  private renameLocFor(session: Session, title: string): Parameters<SessionStore['rename']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch', title }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', title, bookRoot: current.summary.path }
  }

  private deleteLocFor(session: Session): Parameters<SessionStore['delete']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch' }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path }
  }

  private toRef(session: Session): SessionRef {
    return {
      id: session.id,
      title: session.title,
      scope: session.scope,
      bookId: session.bookId,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    }
  }
}

/**
 * Wire the production handler instance into Electron ipcMain.
 * Called from main/index.ts inside app.whenReady().
 */
export function wireSessionHandlers(deps: SessionHandlersDeps): void {
  const h = new SessionHandlers(deps)
  ipcMain.handle('session:list-scratch', () => h.listScratch())
  ipcMain.handle('session:list-by-book', (_e, input: IpcRequest['session:list-by-book']) =>
    h.listByBook(input),
  )
  ipcMain.handle('session:create-scratch', (_e, input: IpcRequest['session:create-scratch']) =>
    h.createScratch(input),
  )
  ipcMain.handle('session:create-in-book', (_e, input: IpcRequest['session:create-in-book']) =>
    h.createInBook(input),
  )
  ipcMain.handle('session:read', (_e, input: IpcRequest['session:read']) => h.read(input))
  ipcMain.handle('session:append-message', (_e, input: IpcRequest['session:append-message']) =>
    h.appendMessage(input),
  )
  ipcMain.handle('session:rename', (_e, input: IpcRequest['session:rename']) => h.rename(input))
  ipcMain.handle('session:delete', (_e, input: IpcRequest['session:delete']) => h.delete(input))
  // session:adopt-to-book wired separately in Task 7's wireSessionAdoptHandler.
}

/**
 * Production helper to broadcast events to all renderer windows.
 * Used by wireSessionHandlers' deps when called from main/index.ts.
 */
export function makeBroadcast(): SessionHandlersDeps['broadcast'] {
  return (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel as string, payload)
    }
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test session-handlers
```

Expected: all 11 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.test.ts
git commit -m "feat(desktop): session-handlers — 8 basic IPC channels + event broadcasts (P2-1)"
```

---

### Task 7: Adopt-to-book handler with atomic semantics

**Files:**
- Modify: `packages/desktop/main/ipc/session-handlers.ts` (append `adoptToBook` method + extend `wireSessionHandlers`)
- Create: `packages/desktop/main/ipc/session-handlers.adopt.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `packages/desktop/main/ipc/session-handlers.adopt.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from '../sessions/session-store'
import { SessionHandlers } from './session-handlers'

describe('SessionHandlers.adoptToBook', () => {
  let tmp: string
  let store: SessionStore
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let providerStore: { getActive: () => { defaultModel: string; temperature: number } | null }
  let pipelineHost: { buildSubagentClient: () => never }
  let bookManagerCreate: ReturnType<typeof vi.fn>
  let broadcast: ReturnType<typeof vi.fn>
  let handlers: SessionHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-adopt-test-'))
    store = new SessionStore({ scratchRoot: join(tmp, 'scratch-sessions') })
    bookManager = { getCurrent: () => null }
    providerStore = { getActive: () => ({ defaultModel: 'gpt', temperature: 0.7 }) }
    pipelineHost = {
      buildSubagentClient: () => {
        throw new Error('not used in adopt tests')
      },
    }
    broadcast = vi.fn()
    bookManagerCreate = vi.fn().mockImplementation(async (input: { bookTitle: string }) => {
      const bookRoot = join(tmp, `book-${input.bookTitle.replace(/\s+/g, '-')}`)
      mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
      return { path: bookRoot, bookId: 'newbook-1', bookTitle: input.bookTitle }
    })
    handlers = new SessionHandlers({
      store,
      bookManager: bookManager as never,
      providerStore: providerStore as never,
      pipelineHost: pipelineHost as never,
      broadcast,
      bookManagerCreate,
    })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('happy path: moves scratch session file to book + updates scope', async () => {
    const scratch = await handlers.createScratch({ title: 'idea' })
    broadcast.mockClear()
    const result = await handlers.adoptToBook({
      sessionId: scratch.id,
      bookCreate: { path: '', bookTitle: 'New Book', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
    })
    expect(result.book.bookId).toBe('newbook-1')
    expect(result.sessionId).toBe(scratch.id)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(false)
    expect(existsSync(join(result.book.path, '.swarm', 'sessions', `${scratch.id}.json`))).toBe(true)
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-deleted',
      expect.objectContaining({ id: scratch.id, scope: 'scratch' }),
    )
    expect(broadcast).toHaveBeenCalledWith(
      'event:session-created',
      expect.objectContaining({ ref: expect.objectContaining({ scope: 'book' }) }),
    )
  })

  it('rolls back when book creation fails: scratch session unchanged', async () => {
    bookManagerCreate.mockRejectedValueOnce(new Error('book create failed'))
    const scratch = await handlers.createScratch({})
    await expect(
      handlers.adoptToBook({
        sessionId: scratch.id,
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/book create failed/)
    expect(existsSync(join(tmp, 'scratch-sessions', `${scratch.id}.json`))).toBe(true)
  })

  it('rejects when sessionId is not a scratch session', async () => {
    await expect(
      handlers.adoptToBook({
        sessionId: 'session-not-existing-x',
        bookCreate: { path: '', bookTitle: 'X', genre: '玄幻', platform: '起点', targetChapters: 300, chapterWordCount: 2000 } as never,
      }),
    ).rejects.toThrow(/scratch session not found/i)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd packages/desktop && corepack pnpm test session-handlers.adopt
```

Expected: FAIL — `adoptToBook` method not defined.

- [ ] **Step 3: Extend `SessionHandlers` with `adoptToBook` + extend deps interface**

In `packages/desktop/main/ipc/session-handlers.ts`:

1. Add to the `SessionHandlersDeps` interface (right after `pipelineHost`). **Mark optional** so the basic-channel tests from Task 6 (which don't exercise adopt-to-book) don't have to provide a stub:

```ts
  /**
   * Bound reference to bookManager.create. Optional because only adoptToBook
   * needs it; basic-channel handlers don't. Production passes
   * `bookManager.create.bind(bookManager)`; tests can omit when not adopting.
   */
  bookManagerCreate?: (input: IpcRequest['book:create']) => Promise<{
    path: string
    bookId: string
    bookTitle: string
  }>
```

(The full BookSummary type is wider, but adoptToBook only uses these three fields. Tests pass a minimal stub; production passes `bookManager.create.bind(bookManager)`. The `adoptToBook` method below throws clearly when the dep is missing.)

2. Add the `adoptToBook` method to the class:

```ts
  async adoptToBook(
    input: IpcRequest['session:adopt-to-book'],
  ): Promise<IpcResponse['session:adopt-to-book']> {
    if (!this.deps.bookManagerCreate) {
      throw new Error('adoptToBook requires bookManagerCreate dep (wire it in main/index.ts)')
    }
    const scratch = this.deps.store.read({ id: input.sessionId, scope: 'scratch' })
    if (!scratch) throw new Error(`Scratch session not found: ${input.sessionId}`)
    // 1) Create the book (failure here is fully recoverable: scratch unchanged)
    const book = await this.deps.bookManagerCreate(input.bookCreate)
    // 2) Move the scratch file to <bookRoot>/.swarm/sessions/<id>.json
    try {
      this.deps.store.moveScratchToBook({
        id: input.sessionId,
        bookRoot: book.path,
        bookId: book.bookId,
      })
    } catch (err) {
      // "Adopted but retained" mode: book created, scratch retained, log + rethrow
      console.error(
        '[session:adopt-to-book] book created but scratch move failed:',
        err,
      )
      throw new Error(
        `Book created (${book.bookId}) but scratch session move failed; both files retained for manual recovery`,
      )
    }
    // 3) Broadcast deletion of scratch ref + creation of new book ref
    this.deps.broadcast('event:session-deleted', {
      id: input.sessionId,
      scope: 'scratch',
      bookId: null,
    })
    const newRef = this.deps.store
      .listByBook({ bookRoot: book.path, bookId: book.bookId })
      .find((r) => r.id === input.sessionId)
    if (newRef) {
      this.deps.broadcast('event:session-created', { ref: newRef })
    }
    return {
      book: {
        path: book.path,
        bookId: book.bookId,
        bookTitle: book.bookTitle,
      } as never,
      sessionId: input.sessionId,
    }
  }
```

3. Extend `wireSessionHandlers` at the bottom of the file:

```ts
  ipcMain.handle('session:adopt-to-book', (_e, input: IpcRequest['session:adopt-to-book']) =>
    h.adoptToBook(input),
  )
```

(Inside `wireSessionHandlers`, after the existing 8 handlers.)

- [ ] **Step 4: Run the adopt tests + the basic-channel tests**

```bash
cd packages/desktop && corepack pnpm test session-handlers
```

Expected: all 11 basic tests + 3 adopt tests PASS (14 total).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.adopt.test.ts
git commit -m "feat(desktop): session:adopt-to-book handler with atomic semantics (P2-1)"
```

---

### Task 8: `ui-state-handlers.ts`

**Files:**
- Create: `packages/desktop/main/ipc/ui-state-handlers.ts`
- Create: `packages/desktop/main/ipc/ui-state-handlers.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UiStateStore } from '../sessions/ui-state-store'
import { UiStateHandlers } from './ui-state-handlers'

describe('UiStateHandlers', () => {
  let tmp: string
  let store: UiStateStore
  let bookManager: { getCurrent: () => { summary: { path: string; bookId: string } } | null }
  let handlers: UiStateHandlers

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-ui-handlers-test-'))
    store = new UiStateStore({ scratchPath: join(tmp, 'scratch-ui-state.json') })
    bookManager = { getCurrent: () => null }
    handlers = new UiStateHandlers({ store, bookManager: bookManager as never })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('read scratch returns empty when no file', async () => {
    const state = await handlers.read({ scope: { kind: 'scratch' } })
    expect(state).toEqual({ openTabs: [], activeTabId: null })
  })

  it('read book errors if no active book', async () => {
    await expect(
      handlers.read({ scope: { kind: 'book', bookId: 'b1' } }),
    ).rejects.toThrow(/no active book/i)
  })

  it('write + read round-trips scratch', async () => {
    await handlers.write({
      scope: { kind: 'scratch' },
      state: { openTabs: ['s1', 's2'], activeTabId: 's1' },
    })
    const state = await handlers.read({ scope: { kind: 'scratch' } })
    expect(state).toEqual({ openTabs: ['s1', 's2'], activeTabId: 's1' })
  })

  it('write + read round-trips book', async () => {
    const bookRoot = join(tmp, 'b')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    bookManager.getCurrent = () => ({ summary: { path: bookRoot, bookId: 'b1' } })
    await handlers.write({
      scope: { kind: 'book', bookId: 'b1' },
      state: { openTabs: ['s9'], activeTabId: 's9' },
    })
    const state = await handlers.read({ scope: { kind: 'book', bookId: 'b1' } })
    expect(state).toEqual({ openTabs: ['s9'], activeTabId: 's9' })
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd packages/desktop && corepack pnpm test ui-state-handlers
```

Expected: FAIL — `UiStateHandlers` not defined.

- [ ] **Step 3: Implement `UiStateHandlers`**

Create `packages/desktop/main/ipc/ui-state-handlers.ts`:

```ts
import { ipcMain } from 'electron'
import type {
  IpcRequest,
  IpcResponse,
} from '../../shared/ipc-contract'
import type { UiStateStore } from '../sessions/ui-state-store'

interface BookManagerLike {
  getCurrent(): { summary: { path: string; bookId: string } } | null
}

export interface UiStateHandlersDeps {
  store: UiStateStore
  bookManager: BookManagerLike
}

export class UiStateHandlers {
  constructor(private readonly deps: UiStateHandlersDeps) {}

  async read(input: IpcRequest['ui-state:read']): Promise<IpcResponse['ui-state:read']> {
    if (input.scope.kind === 'scratch') {
      return this.deps.store.read({ kind: 'scratch' })
    }
    const bookRoot = this.resolveBookRoot(input.scope.bookId)
    return this.deps.store.read({ kind: 'book', bookRoot })
  }

  async write(input: IpcRequest['ui-state:write']): Promise<void> {
    if (input.scope.kind === 'scratch') {
      this.deps.store.write({ kind: 'scratch' }, input.state)
      return
    }
    const bookRoot = this.resolveBookRoot(input.scope.bookId)
    this.deps.store.write({ kind: 'book', bookRoot }, input.state)
  }

  private resolveBookRoot(bookId: string): string {
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== bookId) {
      throw new Error(`No active book matching ${bookId}`)
    }
    return current.summary.path
  }
}

export function wireUiStateHandlers(deps: UiStateHandlersDeps): void {
  const h = new UiStateHandlers(deps)
  ipcMain.handle('ui-state:read', (_e, input: IpcRequest['ui-state:read']) => h.read(input))
  ipcMain.handle('ui-state:write', (_e, input: IpcRequest['ui-state:write']) => h.write(input))
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test ui-state-handlers
```

Expected: all 4 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/ui-state-handlers.ts packages/desktop/main/ipc/ui-state-handlers.test.ts
git commit -m "feat(desktop): ui-state-handlers — 2 IPC channels for per-scope tab state (P2-1)"
```

---

### Task 9: Wire both handler modules in `main/index.ts` and extend the wiring regression test

**Files:**
- Modify: `packages/desktop/main/index.ts`
- Modify: `packages/desktop/main/index.wiring.test.ts`

- [ ] **Step 1: Extend the wiring regression test first (TDD)**

Replace the entire contents of `packages/desktop/main/index.wiring.test.ts` with:

```ts
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const indexSource = readFileSync(join(here, 'index.ts'), 'utf8')

describe('main/index.ts handler wiring', () => {
  it('imports wireBookHandlers from ./ipc/book-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*wireBookHandlers\s*\}\s*from\s*['"]\.\/ipc\/book-handlers['"]/,
    )
  })

  it('calls wireBookHandlers() inside the whenReady block', () => {
    expect(indexSource).toMatch(/wireBookHandlers\(\s*\)/)
  })

  it('imports wireSessionHandlers from ./ipc/session-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{[^}]*\bwireSessionHandlers\b[^}]*\}\s*from\s*['"]\.\/ipc\/session-handlers['"]/,
    )
  })

  it('calls wireSessionHandlers() inside the whenReady block with at least one argument', () => {
    expect(indexSource).toMatch(/wireSessionHandlers\s*\(\s*\{/)
  })

  it('imports wireUiStateHandlers from ./ipc/ui-state-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*wireUiStateHandlers\s*\}\s*from\s*['"]\.\/ipc\/ui-state-handlers['"]/,
    )
  })

  it('calls wireUiStateHandlers() inside the whenReady block with at least one argument', () => {
    expect(indexSource).toMatch(/wireUiStateHandlers\s*\(\s*\{/)
  })
})
```

- [ ] **Step 2: Run the regression test to verify the new `it` blocks fail**

```bash
cd packages/desktop && corepack pnpm test index.wiring
```

Expected: existing 2 tests PASS; 4 new tests FAIL (imports and calls not yet present).

- [ ] **Step 3: Edit `packages/desktop/main/index.ts`**

(a) Add 3 new imports near the existing handler imports (after `wireBookHandlers`, before `wireChatHandlers`):

```ts
import { wireSessionHandlers, makeBroadcast } from './ipc/session-handlers'
import { wireUiStateHandlers } from './ipc/ui-state-handlers'
```

(b) Add new imports to the existing import block. The existing top-of-file imports use `app`, `BrowserWindow`, `ipcMain` from electron and `dirname`, `join` from node:path. Add these alongside (no alias needed):

```ts
import { homedir } from 'node:os'
import { SessionStore } from './sessions/session-store'
import { UiStateStore } from './sessions/ui-state-store'
import { bookManager } from './book/book-manager'
import { providerStore } from './providers/provider-store'
import { PipelineHost } from './pipeline-host'
```

(`app`, `BrowserWindow`, `ipcMain`, `dirname`, `join`, `fileURLToPath` already imported by P1.)

Then, after the `const __dirname = dirname(fileURLToPath(import.meta.url))` line, add the store construction:

```ts
function parnassusUserDir(): string {
  // app.getPath('userData') requires the app event loop to be ready — wrap in
  // try/catch so the module loads cleanly even before app.whenReady fires.
  try {
    return join(app.getPath('userData'), 'parnassus')
  } catch {
    return join(homedir(), '.parnassus')
  }
}

const parnassusDir = parnassusUserDir()
const sessionStore = new SessionStore({
  scratchRoot: join(parnassusDir, 'scratch-sessions'),
})
const uiStateStore = new UiStateStore({
  scratchPath: join(parnassusDir, 'scratch-ui-state.json'),
})
```

(c) Inside `app.whenReady().then(() => { ... })`, add calls after `wireBookHandlers()` and before `wireLogsTail()`:

```ts
  wireSessionHandlers({
    store: sessionStore,
    bookManager,
    providerStore,
    pipelineHost: PipelineHost.get(),
    broadcast: makeBroadcast(),
    bookManagerCreate: bookManager.create.bind(bookManager),
  })
  wireUiStateHandlers({
    store: uiStateStore,
    bookManager,
  })
```

The `whenReady` block should now read:

```ts
void app.whenReady().then(() => {
  wireWindowControls()
  wireEventBridge()
  wireChatHandlers()
  wirePipelineHandlers()
  wireSettingsHandlers()
  wireFsHandlers()
  wireProviderHandlers()
  wireDialogHandlers()
  wireBookHandlers()
  wireSessionHandlers({
    store: sessionStore,
    bookManager,
    providerStore,
    pipelineHost: PipelineHost.get(),
    broadcast: makeBroadcast(),
    bookManagerCreate: bookManager.create.bind(bookManager),
  })
  wireUiStateHandlers({
    store: uiStateStore,
    bookManager,
  })
  wireLogsTail()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
```

- [ ] **Step 4: Run the regression test to verify it now passes**

```bash
cd packages/desktop && corepack pnpm test index.wiring
```

Expected: all 6 `it` blocks PASS.

- [ ] **Step 5: Run typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean. If errors mention `bookManager`, `providerStore`, or `PipelineHost` not being exported from their respective modules — open each module and verify the named export exists; the imports above match the canonical names from P1.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/main/index.ts packages/desktop/main/index.wiring.test.ts
git commit -m "feat(desktop): wire wireSessionHandlers + wireUiStateHandlers in main + extend regression test (P2-1)"
```

---

### Task 10: Expose session.* + uiState.* on the preload bridge

**Files:**
- Modify: `packages/desktop/preload/index.ts`
- Modify: `packages/desktop/renderer/src/types/global.d.ts`

- [ ] **Step 1: Extend preload/index.ts**

Locate the existing `api` const inside `packages/desktop/preload/index.ts`. After the `book:` namespace (and before `fs:`), insert two new namespaces:

```ts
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
    appendMessage: (sessionId: string, text: string): Promise<IpcResponse['session:append-message']> =>
      ipcRenderer.invoke('session:append-message', {
        sessionId,
        text,
      } satisfies IpcRequest['session:append-message']),
    rename: (id: string, title: string): Promise<SessionRef> =>
      ipcRenderer.invoke('session:rename', { id, title } satisfies IpcRequest['session:rename']),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke('session:delete', { id } satisfies IpcRequest['session:delete']),
    adoptToBook: (sessionId: string, bookCreate: IpcRequest['book:create']): Promise<IpcResponse['session:adopt-to-book']> =>
      ipcRenderer.invoke('session:adopt-to-book', { sessionId, bookCreate } satisfies IpcRequest['session:adopt-to-book']),
  },
  uiState: {
    read: (scope: IpcRequest['ui-state:read']['scope']): Promise<UiState> =>
      ipcRenderer.invoke('ui-state:read', { scope } satisfies IpcRequest['ui-state:read']),
    write: (scope: IpcRequest['ui-state:write']['scope'], state: UiState): Promise<void> =>
      ipcRenderer.invoke('ui-state:write', { scope, state } satisfies IpcRequest['ui-state:write']),
  },
```

Then extend the type imports at the top of the file. Find the existing import block:

```ts
import type {
  AuditGateSummary,
  BookSummary,
  ChatMessage,
  ChapterTagLite,
  FileEntry,
  IpcRequest,
  LogLine,
  PipelineStatus,
  ProviderProfile,
  ProviderTestResult,
  RendererEvents,
  Theme,
} from '../shared/ipc-contract'
```

Replace with:

```ts
import type {
  AuditGateSummary,
  BookSummary,
  ChatMessage,
  ChapterTagLite,
  FileEntry,
  IpcRequest,
  IpcResponse,
  LogLine,
  PipelineStatus,
  ProviderProfile,
  ProviderTestResult,
  RendererEvents,
  Theme,
} from '../shared/ipc-contract'
import type { Session, SessionRef, UiState } from '../shared/session'
```

Then extend the `events` namespace in the same file with 3 new subscribers. Find the existing `events:` block (the one with `onMusesEvent`, `onLog`, `onPipelinePhase`, etc.) and append at the end of that object:

```ts
    onSessionCreated: (
      cb: (p: RendererEvents['event:session-created']) => void,
    ): (() => void) => subscribe('event:session-created', cb),
    onSessionUpdated: (
      cb: (p: RendererEvents['event:session-updated']) => void,
    ): (() => void) => subscribe('event:session-updated', cb),
    onSessionDeleted: (
      cb: (p: RendererEvents['event:session-deleted']) => void,
    ): (() => void) => subscribe('event:session-deleted', cb),
```

Finally update the re-export block at the bottom of preload/index.ts. Find:

```ts
export type {
  BookSummary,
  ChapterTagLite,
  ProviderProfile,
  ProviderTestResult,
  AuditGateSummary,
}
```

Replace with:

```ts
export type {
  BookSummary,
  ChapterTagLite,
  ProviderProfile,
  ProviderTestResult,
  AuditGateSummary,
  Session,
  SessionRef,
  UiState,
}
```

- [ ] **Step 2: Extend `renderer/src/types/global.d.ts`**

Open `packages/desktop/renderer/src/types/global.d.ts`. The file should already re-export `MusesApi` from preload. If it does (verify with a grep first), no change needed — types flow automatically.

If the global.d.ts uses an explicit interface declaration instead of re-exporting `MusesApi`, then the engineer should mirror the new `session` + `uiState` namespaces + 3 new event subscribers into that interface. Confirm shape by reading the file before editing.

```bash
cd packages/desktop && cat renderer/src/types/global.d.ts
```

If the file looks like:
```ts
import type { MusesApi } from '../../../preload'
declare global {
  interface Window { muses: MusesApi }
}
```
then nothing to edit — preload types flow.

If it has explicit `interface MusesApi { ... }` instead, add a `session` and `uiState` block mirroring preload exactly, plus the 3 new `events` methods.

- [ ] **Step 3: Run typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add packages/desktop/preload/index.ts packages/desktop/renderer/src/types/global.d.ts
git commit -m "feat(desktop): preload bridge exposes session.* + uiState.* namespaces + session events (P2-1)"
```

---

### Task 11: Final cross-package verification

**Files:** None modified — verification only.

- [ ] **Step 1: Run the full @muses/desktop test suite**

```bash
corepack pnpm -r --filter @muses/desktop test
```

Expected: all tests pass. New count should be roughly:
- existing `pipeline-host.consolidate.test.ts` (2)
- existing `pipeline-host.revise-branch.test.ts` (1)
- existing `pipeline-host.test.ts` (1)
- existing `book/book-manager.test.ts` (7)
- existing `providers/provider-store.test.ts` (8)
- existing `index.wiring.test.ts` (now 6, was 2)
- NEW `sessions/session-store.test.ts` (12)
- NEW `sessions/ui-state-store.test.ts` (6)
- NEW `ipc/session-handlers.test.ts` (11)
- NEW `ipc/session-handlers.adopt.test.ts` (3)
- NEW `ipc/ui-state-handlers.test.ts` (4)

Total: ~61 tests across ~11 test files.

- [ ] **Step 2: Run full repo check**

```bash
corepack pnpm check
```

Expected: typecheck + lint clean across the whole monorepo. The new types should not break any other package.

- [ ] **Step 3: Sanity-check the running Electron app does not crash on startup**

```bash
cd packages/desktop && corepack pnpm dev
```

Wait for the window to open. Confirm:
- Title bar appears (P1 surfaces unchanged).
- Provider badge shows (✅ existing).
- No DevTools error spam about "No handler registered for session:* or ui-state:*".
- The new IPC channels exist but are unused by the renderer (no UI consumer yet).

Quit the dev session with Ctrl+C in the terminal.

If the renderer crashes due to a typing error in `global.d.ts`, debug per Task 10 Step 2. No commit on this step (verification only).

- [ ] **Step 4: Final summary commit (optional)**

If any small fixes landed during Step 3 verification, commit them separately. Otherwise no commit needed — P2-1 is done.

---

## Verification

End-to-end:
1. `corepack pnpm check` passes.
2. `corepack pnpm -r --filter @muses/desktop test` passes (61 tests across 11 files).
3. `pnpm dev` boots without `session:* / ui-state:*` error chatter in DevTools.
4. The renderer still uses `chat:send → MockSubagentClient` for chat (the new path is dormant until P2-2 wires it).
5. The new IPC channels can be invoked from the DevTools console:
   ```js
   await window.muses.session.listScratch()        // → []
   await window.muses.session.createScratch('test') // → SessionRef
   await window.muses.session.listScratch()        // → [SessionRef]
   ```
   This is a manual sanity check, not gated on by automated tests.

---

## Out of scope (next plan, P2-2)

- Composer → real LLM via `useSession.appendMessage` (replaces existing `useChat` wiring)
- Thread reads from `useSession.session.messages`
- `chat:send` → MockSubagentClient old path removed
- TranscriptDivision / SessionHistoryDivision real data
- Sidebar 草稿/书籍 restructure
- Tab strip → useTabs(scope) rewrite + `<SessionTabStrip>` consumes real data
- Adopt-to-book UI (button + NewBookWizard prefill from session) — note: handler itself is in P2-1, only the UI is deferred
- Custom Prompts settings (P5+ regardless)

Subsequent plans: `2026-05-24-p2-2-composer-real-llm.md`, `2026-05-24-p2-3-tab-strip-persistence.md`, `2026-05-24-p2-4-right-sidebar-real.md`, `2026-05-24-p2-5-sidebar-restructure.md`, `2026-05-24-p2-6-adopt-to-book-ui.md`.
