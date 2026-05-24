# P2-2 · Composer Real LLM (atomic switch + chat:send retirement) — Design Spec

> **Status**: brainstormed 2026-05-24, awaiting user review.
> **Branch target**: `feat/gui-rewrite` (continues from P2-1 + test-fixtures relocation `bb5ec23`).
> **Parent spec**: [docs/superpowers/specs/2026-05-24-p2-chat-slice-design.md](docs/superpowers/specs/2026-05-24-p2-chat-slice-design.md) — sub-project P2-2 scope only.
> **Successor sub-projects** (still queued, untouched here):
> - P2-3 = tab-strip persistence + scope-aware useTabs (replaces this spec's transitional `useActiveSession` bridge)
> - P2-4 = right-sidebar Transcript + SessionHistory wire
> - P2-5 = sidebar restructure (草稿 / 书籍 two sections)
> - P2-6 = adopt-to-book UI

## Context

P2-1 shipped the data layer: session storage, IPC handlers, preload bridge. The renderer didn't get touched — composer still routes `chat:send → PipelineHost.subagent` (a `MockSubagentClient` from P1), and the canvas thread displays `THREAD` mock data. Until P2-2 lands, the new `session:*` IPC surface is dormant in the renderer.

P2-2 is the **atomic switch** that flips composer chat to the real LLM via `session:append-message`, retires the legacy `chat:send` path, and delivers an end-to-end "open Parnassus → type a message → real LLM responds → restart preserves history" experience in a single commit.

Three coupled changes that must happen together:
1. **`pipeline-host.ts` gets a real `buildSubagentClient()` method** — replaces the inline wrapper `{ buildSubagentClient: () => PipelineHost.get().subagent }` that P2-1 used to satisfy the type. With the real method present, `session:append-message` actually routes to the user's configured provider.
2. **Composer + Thread switch from `useChat` to `useSession`** — new hooks read/write the real session, persisted to disk.
3. **Legacy retirement** — delete `chat-handlers.ts`, `useChat.ts`, the legacy `ChatMessage` interface in `ipc-contract.ts`, the `SessionChatMessage` alias (it goes back to a direct `ChatMessage` import from `shared/session.ts`), the `THREAD` / `ThreadMessage` / `MessageRole` exports from `mock-data/index.ts`, and the `PipelineHost.subagent` field (orphaned after chat-handlers is gone).

The cost-benefit case for atomic switch (rather than rolled out across multiple commits): the seam is small, the legacy path has no other consumer once composer moves, and a parallel-coexistence window would introduce duplicate semantics (which path "owns" the chat? which displays?) that confuse renderer logic. One commit, clear before-and-after.

Tab strip stays as P1 local-state — `useTabs(INITIAL_TABS)` is unchanged in P2-2; P2-3 rewrites it to `useTabs(scope)`. To bridge until then, P2-2 introduces a transitional `useActiveSession()` hook that auto-creates-or-reuses a single scratch session globally. App.tsx threads its id down to CanvasView → useSession.

---

## Goals & non-goals

**Goals**

1. `session:append-message` IPC routes through the user's active provider (via `StandaloneSubagentClient(InstrumentedLLMClient(OpenAILikeClient))`), not `MockSubagentClient`.
2. Composer's `onSend` calls `useSession.appendMessage`. While sending: send button shows a spinner, send is disabled, textarea remains editable, composer footer shows "思考中..." status text.
3. Thread reads `useSession.session.messages` and auto-scrolls to the bottom on every append.
4. On send error, an inline banner above the composer shows the error message + a "重试" action that re-sends the last user message. Special-cased "No active provider configured" error includes a "→ 配置 Provider" hyperlink that opens `SettingsModal`.
5. App.tsx mount sequence: a new `useActiveSession()` hook lists scratch sessions; uses the most-recent if any exist, otherwise creates a new one. The resulting `sessionId` becomes the active session for the whole window.
6. Restart preserves chat history (the session JSON is already persisted by P2-1; this verifies the read path works end-to-end).
7. `chat:send` IPC + handler + renderer hook + legacy `ChatMessage` type + `SessionChatMessage` alias + `THREAD` mock all removed in the same commit.
8. `PipelineHost.subagent` field removed (orphaned).
9. After P2-2: `pnpm dev` launches with the test fixture pre-seeded, user opens window, types in composer, real LLM responds, app closes and reopens with chat history intact. End-to-end real chat works.

**Non-goals (deferred)**

- **Streaming LLM output.** `event:chat-streaming` IPC channel reserved in P2-1 stays unused. Sync RPC pattern. Reconsidered when `@earendil-works/pi-ai` (or similar streaming transport) lands.
- **Per-message model / reasoning override popovers.** `ChatMessage.metadata.modelOverride / reasoningLevel` fields read/written by storage but no UI surface in P2-2. P4.
- **Tab strip swap to `useTabs(scope)`.** Tab strip in title bar stays as P1 local-state. P2-3.
- **Sidebar restructure** (草稿 / 书籍 two sections, real workspace list, session list per workspace). P2-5.
- **TranscriptDivision / SessionHistoryDivision real data.** Still read mock; the session's `events` array IS being written by `session-handlers.appendMessage` per P2-1, so the data is there — just no consumer yet. P2-4.
- **InlineSideChat** stays dormant.
- **`useActiveSession` permanence.** Explicitly transitional; P2-3 deletes the file when `useTabs(scope)` lands.
- **Provider client caching.** Each `buildSubagentClient()` call instantiates fresh wrappers. Caching deferred to the eventual pi-ai integration (real benefit comes with the streaming/session-aware client; trivial perf savings now).
- **Composer auto-resume after error.** "重试" is one-click manual; no exponential backoff, no auto-retry.
- **Composer keyboard shortcuts for retry.** P2+ polish.
- **`SettingsModal` deep-link to Providers tab from the error banner.** P2-2 opens SettingsModal at default tab; user clicks Providers manually. Direct tab targeting can land later when (or if) SettingsModal grows more tabs.

---

## Architecture

### Data flow (typical chat turn)

```
[App mount]
  ↓
useActiveSession()                             ← bridge hook (P2-2 only)
  ├─ ipc session:list-scratch → SessionRef[]
  ├─ if [] → ipc session:create-scratch → SessionRef
  └─ activeSessionId = refs[0]?.id ?? createdRef.id
  ↓
App.tsx renders CanvasView with sessionId prop
  ↓
useSession(sessionId)                          ← P2 spec sec "renderer hooks"
  ├─ ipc session:read → Session
  ├─ subscribe event:session-updated → re-read on this id
  └─ state: { session, sending, appendMessage, rename, adoptToBook }

[Composer.onSend("帮我看一下这段...")]
  ↓ sending=true; spinner; textarea still editable; "思考中..." footer text
  ↓ ipc session:append-message { sessionId, text }
  │
  └─ main session-handlers.appendMessage(input)
       ├─ store.read(input.sessionId) → Session
       ├─ providerStore.getActive() → ProviderProfile  (throws if null)
       ├─ subagent = pipelineHost.buildSubagentClient()      ← NEW IMPL (was wrapped mock)
       │   └─ providerStore.getActive() (re-read for safety)
       │   └─ const raw = createClientFromProfile(active)    [OpenAILikeClient]
       │   └─ const instrumented = new InstrumentedLLMClient(raw, this.bus)
       │   └─ return new StandaloneSubagentClient(instrumented)
       ├─ subagent.spawn({agent, stage:'chat', userMessage:input.text, route:{model, temperature}, ...})
       │   └─ instrumented.chat() → emits llm.call event on bus
       │   └─ raw.chat() → HTTP POST https://opencode.ai/zen/go/v1/chat/completions
       │   └─ returns { content, tokens }
       ├─ store.appendMessages({userText, assistantText: result.content, assistantTokens, llmCallDetail})
       │   └─ writes session JSON to disk
       │   └─ derives title from first user msg if untitled
       ├─ broadcast event:session-updated → all windows
       └─ return { userMsg, assistantMsg }
  │
  └─ useSession captures response, sending=false
  ↓ event:session-updated triggers re-read of session
  ↓ Thread re-renders messages (now includes assistantMsg)
  ↓ Thread useEffect scrolls to bottom
```

### Atomic switch summary

| Layer | Before P2-2 | After P2-2 |
|---|---|---|
| Composer onSend target | `chat:send` (main → MockSubagentClient) | `session:append-message` (main → real provider via buildSubagentClient) |
| Thread data source | `THREAD` mock | `useSession.session.messages` |
| `pipeline-host.ts` | `subagent: MockSubagentClient` + ad-hoc wrapper in main/index.ts | `buildSubagentClient(): SubagentClient` real method; `subagent` field gone |
| `main/index.ts` `wireSessionHandlers` pipelineHost wiring | `{ buildSubagentClient: () => PipelineHost.get().subagent }` shim | `pipelineHost: PipelineHost.get()` direct |
| `chat:send` IPC | live, mocked | DELETED |
| `useChat` hook | renders mock thread | DELETED |
| `useSession` hook | absent | NEW |
| `useActiveSession` hook | absent | NEW (transitional) |
| Legacy `ChatMessage` in ipc-contract.ts | exists, used by `chat:send` | DELETED; alias `SessionChatMessage` reverts to `ChatMessage` import from shared/session.ts |
| `THREAD`/`ThreadMessage`/`MessageRole` in mock-data | exported, consumed by Thread+Composer | DELETED |
| `wireChatHandlers` in main/index.ts | called | call + import DELETED |

---

## File structure

```
packages/desktop/

main/
  pipeline-host.ts                    AMEND  - subagent field, + buildSubagentClient(), simplify constructor
  pipeline-host.test.ts               AMEND  + buildSubagentClient tests (no-active-provider / happy path)
  index.ts                            AMEND  - wireChatHandlers import + call, - pipelineHost wrapper (use direct)
  index.wiring.test.ts                AMEND  - wireChatHandlers it blocks, simplify pipelineHost wire check
  ipc/chat-handlers.ts                DELETE

shared/ipc-contract.ts                AMEND  - chat:send channel/response, - legacy ChatMessage interface, simplify session.ChatMessage import (drop alias)

preload/index.ts                      AMEND  - chat namespace
renderer/src/types/global.d.ts        AMEND  - chat namespace mirror

renderer/src/hooks/
  use-active-session.ts               NEW   bridge hook (deleted in P2-3)
  use-active-session.test.ts          NEW
  use-session.ts                      NEW   per-session content + appendMessage + rename + adoptToBook
  use-session.test.ts                 NEW
  use-chat.ts                         DELETE

renderer/src/components/canvas/
  CanvasView.tsx                      AMEND  consume useActiveSession + useSession; pass session messages/sending to Thread/Composer
  Thread.tsx                          AMEND  props: messages: ChatMessage[]; auto-scroll on length change
  Composer.tsx                        AMEND  onSend → useSession.appendMessage; sending UI; error banner with retry + provider link

renderer/src/mock-data/index.ts       AMEND  - THREAD, ThreadMessage, MessageRole exports

(no new vitest config files unless Task 0 reveals one is needed)
```

Total: 4 NEW, 9 AMEND, 2 DELETE = 15 file touches.

---

## Component / hook details

### `pipeline-host.ts` rewrite

```ts
import {
  EventBus,
  InstrumentedLLMClient,
  StandaloneSubagentClient,
  type SubagentClient,
} from '@muses/writing-core'
import type { MusesEvent } from '@muses/writing-contracts'
import { providerStore } from './providers/provider-store'
import { createClientFromProfile } from './providers/openai-like-provider-factory'

let _instance: PipelineHost | null = null

export class PipelineHost {
  readonly bus = new EventBus()

  private constructor() {}

  static get(): PipelineHost {
    if (!_instance) _instance = new PipelineHost()
    return _instance
  }

  /**
   * Build a fresh SubagentClient bound to the currently active provider.
   * Throws if no active provider is configured. Each call instantiates new
   * OpenAILikeClient → InstrumentedLLMClient → StandaloneSubagentClient
   * wrappers — no caching, so a provider change takes effect on the very
   * next spawn().
   */
  buildSubagentClient(): SubagentClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    const instrumented = new InstrumentedLLMClient(raw, this.bus)
    return new StandaloneSubagentClient(instrumented)
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }
}
```

`FRIENDLY_RESPONSES` + `subagent` field + the mock-defaulting constructor body all gone. `emitMockEvent` retained (no consumer audit done yet — if no one uses it, Plan Task 1 deletes it).

### `useActiveSession()` (transitional bridge)

```ts
// packages/desktop/renderer/src/hooks/use-active-session.ts
import { useCallback, useEffect, useState } from 'react'
import type { SessionRef } from '../../../shared/session'

export function useActiveSession(): {
  activeSessionId: string | null
  loading: boolean
  error: string | null
} {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const init = async () => {
      try {
        const refs = (await window.muses?.session.listScratch()) ?? []
        if (cancelled) return
        if (refs.length > 0) {
          // refs sorted by updatedAt desc per SessionStore; first = most recent
          setActiveSessionId(refs[0]!.id)
        } else {
          const ref = await window.muses?.session.createScratch()
          if (cancelled) return
          if (ref) setActiveSessionId(ref.id)
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void init()
    return () => {
      cancelled = true
    }
  }, [])

  return { activeSessionId, loading, error }
}
```

Notes:
- One-shot on mount. No re-subscription. Doesn't react to session deletions or new sessions created elsewhere — sufficient for P2-2 single-window single-user flow.
- Deleted entirely in P2-3 when `useTabs({kind:'scratch'})` provides `activeSessionId`.

### `useSession(sessionId)`

```ts
// packages/desktop/renderer/src/hooks/use-session.ts
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '../../../shared/session'

export interface UseSessionResult {
  session: Session | null
  loading: boolean
  sending: boolean
  error: string | null
  appendMessage: (text: string) => Promise<void>
  rename: (title: string) => Promise<void>
  clearError: () => void
}

export function useSession(sessionId: string | null): UseSessionResult {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currentIdRef = useRef<string | null>(null)

  useEffect(() => {
    currentIdRef.current = sessionId
    if (!sessionId) {
      setSession(null)
      return
    }
    setLoading(true)
    let cancelled = false
    void (async () => {
      try {
        const s = await window.muses?.session.read(sessionId)
        if (!cancelled && s) setSession(s)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    const off = window.muses?.events.onSessionUpdated(async (p) => {
      if (p.id !== sessionId) return
      try {
        const s = await window.muses?.session.read(sessionId)
        if (currentIdRef.current === sessionId && s) setSession(s)
      } catch {}
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [sessionId])

  const appendMessage = useCallback(
    async (text: string) => {
      if (!sessionId) throw new Error('No active session')
      setSending(true)
      setError(null)
      try {
        await window.muses?.session.appendMessage(sessionId, text)
        // event:session-updated will re-read and update state
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        throw e
      } finally {
        setSending(false)
      }
    },
    [sessionId],
  )

  const rename = useCallback(
    async (title: string) => {
      if (!sessionId) return
      await window.muses?.session.rename(sessionId, title)
    },
    [sessionId],
  )

  const clearError = useCallback(() => setError(null), [])

  return { session, loading, sending, error, appendMessage, rename, clearError }
}
```

Notes:
- `appendMessage` re-throws so the Composer can keep the user's text in textarea on error (Composer doesn't clear textarea until promise resolves successfully — see below).
- `adoptToBook` deliberately omitted — P2-6's concern.
- Subscribes to `event:session-updated`; on receipt re-reads the full session. Re-reading is small (single JSON file) and keeps event handling logic simple.

### `Composer.tsx` changes

```ts
const { sending, error, appendMessage, clearError } = useSession(activeSessionId)
const [text, setText] = useState('')
const activeProvider = useActiveProvider()  // existing P1 hook

const handleSend = async () => {
  if (!text.trim() || sending) return
  try {
    await appendMessage(text)
    setText('')  // clear only on success
  } catch {
    // error already set by appendMessage; keep text so user can retry
  }
}

const handleRetry = async () => {
  await handleSend()
}

return (
  <div className="composer">
    {error && (
      <div className="composer-error-banner">
        <span>{error}</span>
        {error.includes('No active provider') && (
          <button onClick={onOpenSettings}>→ 配置 Provider</button>
        )}
        <button onClick={handleRetry} disabled={!text || sending}>重试</button>
        <button onClick={clearError} aria-label="dismiss">×</button>
      </div>
    )}
    <textarea
      value={text}
      onChange={(e) => setText(e.target.value)}
      placeholder={sending ? '思考中...' : '按 Enter 发送'}
    />
    <button
      className="composer-send"
      onClick={handleSend}
      disabled={sending || !text.trim() || !activeProvider}
    >
      {sending ? <Spinner /> : <IconArrowUp />}
    </button>
  </div>
)
```

`activeProvider` check: use the existing `useProviders` hook's "any active" derivation — disable send when none configured.

### `Thread.tsx` auto-scroll

```ts
import { useEffect, useRef } from 'react'
import type { ChatMessage } from '../../../shared/session'

export function Thread({ messages }: { messages: ChatMessage[] }) {
  const endRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  return (
    <div className="thread">
      <div className="thread-inner">
        {messages.map((msg) => (
          <Message key={msg.id} role={msg.role} content={msg.content} time={fmtTime(msg.createdAt)} />
        ))}
        <div ref={endRef} />
      </div>
    </div>
  )
}
```

`fmtTime(createdAt)` is a small helper that derives `HH:MM` for display. Equivalent to the prior mock's `time` field.

### `CanvasView.tsx` wire

```ts
const { activeSessionId, loading: sessionLoading, error: sessionError } = useActiveSession()
const sessionState = useSession(activeSessionId)

return (
  // ... existing layout
  {!book && !activeSessionId && <NoBookEmptyState ... />}
  {activeSessionId && (
    <>
      <Thread messages={sessionState.session?.messages ?? []} />
      <Composer
        activeSessionId={activeSessionId}
        onOpenSettings={onOpenSettings}
      />
    </>
  )}
)
```

Notes:
- P2-2 keeps the existing `<NoBookEmptyState />` branch as-is. With scratch sessions always available, NoBookEmptyState rendering now indicates "scratch session being created" rather than "no chat possible." Wording adjustment is P2-5 (sidebar restructure) territory.
- `onOpenSettings` is the existing handler in App.tsx that opens `SettingsModal`.

---

## IPC contract changes

Subtractive only:

| Channel | Before P2-2 | After P2-2 |
|---|---|---|
| `chat:send` (request + response) | live, mocked | DELETED |
| `event:muses` from chat-handlers | (chat-handlers didn't emit these) | unchanged elsewhere |
| All `session:*` channels | added in P2-1, dormant in renderer | renderer consumes via useSession |
| `ChatMessage` interface | defined as legacy shape (with `time`, `sessionId`) | DELETED; canonical `ChatMessage` from `shared/session.ts` becomes the only one |
| `SessionChatMessage` alias in ipc-contract.ts | re-exports session.ChatMessage to dodge collision | DELETED; direct import `import type { ChatMessage } from './session'` |

No new channels added. The `chat:send` shape goes away alongside the legacy ChatMessage type.

---

## Error handling

| Scenario | UX | State |
|---|---|---|
| `appendMessage` throws `No active provider configured` | Inline error banner above composer with → 配置 Provider link (opens SettingsModal); 重试 button disabled until provider configured | Composer textarea retains user's text |
| Provider auth (401) | Banner shows the 401 message; 重试 enabled (user might have fixed the key in another window); session event records the error | Same |
| Provider rate limit (429) | Banner shows "节流" + retry message; 重试 enabled but user should wait | Same |
| Network failure / 5xx | Banner shows error; 重试 enabled | Same |
| Session JSON read fails on mount | `useSession.error` populates; Thread shows empty state; Composer disabled with a message | activeSessionId stays; user can refresh |
| `useActiveSession` `session:create-scratch` fails | `useActiveSession.error` populates; CanvasView shows a degraded state "Session 系统异常 — 重启应用" + an explicit retry button (calls `useActiveSession.retry`, P2-2 must add this — see "Open implementation details" below) | activeSessionId stays null; Composer disabled |
| User rapidly hits send twice | `sending` guard short-circuits the second call; no double-fire | Single LLM call |
| App offline / IPC fails entirely | `appendMessage` rejects; banner shows error | Composer keeps text |

**Open implementation detail**: `useActiveSession` returns `{activeSessionId, loading, error}` as defined above but doesn't expose `retry`. The error UX in the "session create fails" row requires it. **Plan task adds `retry: () => void` to the hook's return.** (Adjustment is small enough to handle in implementation; flagging here for completeness.)

---

## Testing strategy

### Unit (main, vitest)

**`pipeline-host.test.ts` extension** — add 2 it blocks:
```ts
it('buildSubagentClient throws when no active provider configured')
it('buildSubagentClient returns a SubagentClient bound to the active provider')
```
The "bound to active provider" assertion mocks `providerStore.getActive()` to return a fake profile and asserts the returned client is a `StandaloneSubagentClient` (typeof check) wrapping an `InstrumentedLLMClient` (peek into private — or, less brittly, smoke-test by calling `.spawn()` with a mocked OpenAILikeClient).

**`index.wiring.test.ts` adjustment**:
- DELETE the 2 `chat:send` / `wireChatHandlers` it blocks (chat-handlers.ts is gone)
- The `pipelineHost` wiring it block now asserts the direct `PipelineHost.get()` pass (no wrapper signature)

### Unit (renderer)

**Plan Task 0**: grep packages/desktop/ for existing renderer-side vitest config. Likely none (P1 only set up main-side). If absent, add:
- `packages/desktop/vitest.renderer.config.ts` with `jsdom` / `happy-dom` environment + react testing library
- `packages/desktop/package.json` script `test:renderer` or extend the existing `scripts/run-vitest.mjs` to also pick up renderer paths
- `packages/desktop/renderer/src/test-setup.ts` for window.muses mock injector

**`use-session.test.ts`** (NEW):
```ts
it('reads session on mount and exposes via state')
it('appendMessage triggers IPC, sets sending=true → false')
it('event:session-updated for matching id re-reads session')
it('appendMessage error sets error state and re-throws')
it('changing sessionId clears state and re-fetches')
```

**`use-active-session.test.ts`** (NEW):
```ts
it('returns existing scratch session id when listScratch is non-empty')
it('calls createScratch and returns new id when listScratch is empty')
it('error state set when listScratch and createScratch both fail')
```

If renderer vitest isn't added in P2-2 (Plan Task 0 decides), these tests are written as main-side tests with `window.muses` mocked via global injection — less idiomatic but functional.

### Smoke (manual after impl, dev fixture seeded)

1. Ensure `/test-fixtures/provider.local.json` exists with real key. `cd packages/desktop && corepack pnpm dev`.
2. Dev terminal: see `[dev-seed] seeded provider opencode-go-test from test fixture`.
3. Provider badge top-right shows green `● OpenCode Go (test)`.
4. App auto-creates a scratch session (or reuses if a previous session exists). Composer ready.
5. Type "你好，能帮我修订一下这段吗？" + Enter.
6. Send button shows spinner; "思考中..." in footer; textarea retains text (but you cleared by sending, so it's empty).
7. After 1-3s assistant reply appears in Thread; scrolls into view.
8. Type another message, send again — context continues (the LLM sees prior messages — *but only if Composer also resends history; verify this in plan*).
9. Ctrl+C to quit. Relaunch. Same chat history shown in Thread.
10. Test provider error: temporarily corrupt the apiKey in fixture (or just remove the active provider via Settings → Remove). Try sending. Error banner with "→ 配置 Provider" appears.

**Note on step 8 — multi-turn context:**
The current `session-handlers.appendMessage` builds `userMessage: input.text` only — it does NOT include prior session.messages in the prompt. That's a SEMANTIC GAP: LLM has no context past the latest message. **Plan task** must either: (a) modify session-handlers to pass full message history (most-recent N or all) into `spawn().messages`, OR (b) explicitly accept "single-turn for P2-2" and document multi-turn-context as P2-2-followup. Recommend (a) — implementing properly while we're in there. Cap at last 20 message pairs for token-budget safety (configurable later).

---

## Locked decisions

| Decision | Locked value | Why |
|---|---|---|
| Switch shape | Atomic — single commit lands all renderer wires + legacy deletions | Avoids parallel-coexistence semantics confusion |
| `pipelineHost.buildSubagentClient` caching | No cache — fresh wrappers per call | Provider switching takes effect immediately; cache invalidation cost > perf win at this scale |
| `useActiveSession` location | `renderer/src/hooks/use-active-session.ts` | Standard hook directory; P2-3 deletes the file |
| `useActiveSession` reuse-or-create | Reuse most-recent if any scratch exists; else create new | Matches "single global active session for P2-2" intent |
| Composer sending UI | Spinner in send button + "思考中..." footer text + textarea still editable | Mainstream chat-UX convention; no overlay/modal |
| Auto-scroll trigger | `useEffect` on `messages.length` change | Simple, performant; smooth scroll |
| Error banner placement | Inline above composer textarea | Always visible, in user's focus zone |
| Error banner actions | 重试 (re-send last text) + dismiss × + special-case → 配置 Provider link for No-active-provider | Three actions cover all common errors |
| Open SettingsModal from banner | Calls existing `onOpenSettings` callback that App.tsx wires to `setShowSettings(true)` | No deep-link to Providers tab in P2-2; just opens at default tab |
| Multi-turn LLM context | session-handlers.appendMessage passes session.messages (last 20 user/assistant pairs) into spawn().messages | Otherwise LLM has no memory across turns — Cursor-parity bar requires context |
| Test fixture model | `deepseek-v4-flash` (largest quota allowance) per docs/dev/test-fixtures.md | Cheapest tier, plenty for smoke |
| `PipelineHost.subagent` removal | Same commit | Orphaned after chat-handlers deletion; clean up immediately |
| `emitMockEvent` retention | Keep in P2-2 spec; Plan Task 1 audits consumers and deletes if no live caller | Deferred to plan-stage exploration |
| renderer vitest config | Plan Task 0 explores; **if no existing config**: add `vitest.renderer.config.ts` (jsdom env + react testing library) + test:renderer script + setup file. **If existing**: reuse. Hook tests written either way. | Spec defers the concrete choice to Plan exploration (path of least resistance to existing scaffolding); the binary is locked here so Plan doesn't re-debate. |

---

## Cross-phase dependencies

- **P2-1**: All session storage / IPC consumed here. P2-2 doesn't change any of the P2-1 IPC contract. The P2-1 `SessionChatMessage` alias dance gets cleaned up in P2-2 because legacy `ChatMessage` is dying.
- **P2-3 prereq for replacing useActiveSession**: when `useTabs({kind:'scratch'})` lands, the activeSessionId comes from the tab-strip's `activeTabId` instead of useActiveSession. P2-3 deletes `use-active-session.ts` and rewires CanvasView.
- **P2-4 (Transcript / SessionHistory real)**: session.events is already being populated by P2-1's appendMessage handler. P2-4 just consumes; doesn't need P2-2 changes beyond what P2-2 already lands.
- **P2-5 (sidebar restructure)**: NoBookEmptyState wording adjustment can land in P2-5 ("scratch session always available" implies the empty state needs different copy).
- **P2-6 (adopt-to-book UI)**: useSession.adoptToBook is the entry point. P2-2 deliberately leaves `adoptToBook` off the hook return — P2-6 adds it (small additive change).

---

## Out of scope (recap from P2 spec, still deferred)

- Streaming output (revisit when pi-ai or similar lands)
- Custom prompts settings (P5+)
- Per-message model / reasoning popovers (P4)
- InlineSideChat real impl
- Sidebar real data (P2-5)
- Files / Editor / Logs real (P3)
- 系统/工具 sidebar nav items real behavior (P3+)
- Markdown rendering in Composer/Thread polish — P2 spec didn't require it, Message component renders text as plaintext today. Markdown polish is a separate UX pass when desired.
- Composer file attachment / quote-attach real behavior (still mock)

## Open known debt entering P2-2

- `useActiveSession` doesn't react to external session changes. If user clears `~/.parnassus/scratch-sessions/` while app running, the activeSessionId points to a missing session. `useSession` will error gracefully; user has to refresh app. P2-3 fixes via `useTabs(scope)` which subscribes to event:session-deleted.
- Multi-window: P2-2 single-window assumption. Two windows would both try to "activeSessionId from most-recent scratch" and pick the same; their writes interleave per P2-1's per-session lock. Acceptable, not idiomatic.
- No "switch session" UI in P2-2 — user is stuck on whatever useActiveSession picked at mount. Workaround: delete `<bookRoot>/.swarm/sessions/<id>.json` and restart, or wait for P2-3.
