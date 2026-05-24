# P2-2 · Composer Real LLM — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [docs/superpowers/specs/2026-05-24-p2-2-composer-real-llm-design.md](docs/superpowers/specs/2026-05-24-p2-2-composer-real-llm-design.md)

**Goal:** Switch composer chat from `chat:send → MockSubagentClient` to `session:append-message → real provider`, retire all legacy mock chat infrastructure, deliver end-to-end "type a message → real LLM responds → restart preserves history" in Parnassus.

**Architecture:** Five additive prep commits land the building blocks (pipeline-host real factory, multi-turn context in session-handlers, useSession + useActiveSession hooks). A sixth atomic-switch commit flips composer/Thread to the real path AND deletes the legacy `chat:send` / `useChat` / `MockSubagentClient` field / legacy ChatMessage type / THREAD mock / SessionChatMessage alias in one go. Renderer hook tests use jsdom environment via per-file `@vitest-environment jsdom` comments (no global vitest config change needed — Task 0 verifies).

**Tech Stack:** TypeScript 5.6 · React 18 · Electron 33 · vitest 2 (+ jsdom env per-file) · @testing-library/react 16 (NEW, devDep) · existing `@muses/writing-core` exports (`StandaloneSubagentClient`, `InstrumentedLLMClient`, `EventBus`).

---

## Context

Parnassus shipped P2-1 with the data layer (session storage, IPC, preload). P2-2 is the renderer-side flip plus the pipeline-host upgrade that makes `session:append-message` actually route to the user's configured provider.

Today, `pipeline-host.ts` only exposes a `MockSubagentClient` singleton via the `subagent` property. The P2-1 wrapper `pipelineHost: { buildSubagentClient: () => PipelineHost.get().subagent }` in `main/index.ts` makes `session:append-message` route to that same mock. P2-2 adds a real `buildSubagentClient()` method that wraps `OpenAILikeClient → InstrumentedLLMClient → StandaloneSubagentClient` bound to the active provider — proven shape, lifted from `book-manager.ts:126-130` where the same factory is already used for per-book pipelines.

Book-manager.ts unchanged — its pipeline-construction continues to instantiate its own subagent locally. The P2-2 changes are scoped to: (a) PipelineHost gets the factory method, (b) session-handlers routes chat through it with multi-turn message history, (c) renderer hooks consume it, (d) composer flips, (e) legacy dies.

Note on multi-turn LLM context (locked decision from spec): session-handlers.appendMessage must pass session.messages history (last 20 user/assistant pairs) into spawn().messages so the LLM has memory across turns. P2-1's handler passes only `userMessage: input.text`, which would make every chat turn context-free. Task 2 fixes this.

---

## File structure

```
packages/desktop/

main/
  pipeline-host.ts                          AMEND  +buildSubagentClient, simplify constructor; subagent field stays in Task 1, removed in Task 5
  pipeline-host.test.ts                     AMEND  +2 it blocks for buildSubagentClient
  ipc/
    chat-handlers.ts                        DELETE in Task 5
    session-handlers.ts                     AMEND  multi-turn context in appendMessage (Task 2)
    session-handlers.test.ts                AMEND  +tests verifying history flows into spawn (Task 2)
  index.ts                                  AMEND  Task 5: drop wireChatHandlers, switch pipelineHost wire to direct
  index.wiring.test.ts                      AMEND  Task 5: remove chat-handlers it blocks
  book/                                     UNCHANGED  (book-manager has its own subagent factory)

shared/
  ipc-contract.ts                           AMEND  Task 5: drop chat:send + legacy ChatMessage + SessionChatMessage alias

preload/index.ts                            AMEND  Task 5: drop chat namespace
renderer/src/types/global.d.ts              AMEND  Task 5: mirror preload

renderer/src/hooks/
  use-session.ts                            NEW    Task 3
  use-session.test.ts                       NEW    Task 3 (per-file @vitest-environment jsdom)
  use-active-session.ts                     NEW    Task 4 (transitional; deleted in P2-3)
  use-active-session.test.ts                NEW    Task 4
  use-chat.ts                               DELETE in Task 5

renderer/src/components/canvas/
  CanvasView.tsx                            AMEND  Task 5: consume useActiveSession + useSession; thread sessionState; composer wires
  Thread.tsx                                AMEND  Task 5: prop type ChatMessage[], auto-scroll on length change
  Composer.tsx                              AMEND  Task 5: onSend → useSession.appendMessage; sending UI; error banner with retry + provider link

renderer/src/mock-data/index.ts             AMEND  Task 5: remove THREAD / ThreadMessage / MessageRole exports

package.json                                AMEND  Task 0 (conditional): add jsdom + @testing-library/react devDeps if absent
```

Total: 4 NEW, 9 AMEND, 2 DELETE = 15 file touches across 6 logical commits.

---

## Tasks

### Task 0: Renderer vitest scaffolding decision

**Files:**
- Inspect: `packages/desktop/vitest.config.*` (likely absent — Codex earlier reported "does not exist")
- Inspect: `packages/desktop/package.json` devDeps for `jsdom` / `happy-dom` / `@testing-library/react`
- Modify (conditionally): `packages/desktop/package.json`

- [ ] **Step 1: Confirm vitest config state**

Run from repo root:
```bash
ls packages/desktop/vitest.config.* 2>&1
```

Expected: no matches (file doesn't exist). If a vitest.config exists, read it and treat as "already configured" — skip to Step 5 (still add jsdom + testing-library if absent).

- [ ] **Step 2: Check current devDeps**

```bash
grep -E '"(jsdom|happy-dom|@testing-library/react)"' packages/desktop/package.json
```

Expected: no matches (none installed yet).

- [ ] **Step 3: Install jsdom + @testing-library/react as desktop devDeps**

Run from repo root:
```bash
corepack pnpm --filter @muses/desktop add -D jsdom @testing-library/react@^16 @testing-library/react-hooks
```

Note: `@testing-library/react-hooks` may be deprecated in favor of `@testing-library/react`'s `renderHook`. Verify by checking install output. If the deprecated package errors, drop it — `@testing-library/react` v16 includes `renderHook`.

Expected: install succeeds, pnpm-lock.yaml updated, packages/desktop/package.json devDeps now include the three.

- [ ] **Step 4: Verify install**

```bash
corepack pnpm --filter @muses/desktop exec node -e "console.log(require('jsdom').JSDOM); console.log(typeof require('@testing-library/react').renderHook)"
```

Expected: prints `[class JSDOM]` and `function`.

- [ ] **Step 5: Per-file environment pattern**

This plan uses per-file `// @vitest-environment jsdom` comments at the top of renderer hook test files instead of adding a global vitest config. This keeps main-side tests in Node environment (current behavior) and only opts renderer tests into jsdom. Tasks 3 and 4 demonstrate the pattern. No file change in this step — just locking the decision.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/package.json pnpm-lock.yaml
git commit -m "chore(desktop): add jsdom + @testing-library/react devDeps for renderer hook tests (P2-2 Task 0)"
```

Expected: clean commit, two files staged (package.json + pnpm-lock.yaml).

---

### Task 1: pipeline-host.buildSubagentClient — real provider factory

**Files:**
- Modify: `packages/desktop/main/pipeline-host.ts`
- Modify: `packages/desktop/main/pipeline-host.test.ts`

- [ ] **Step 1: Extend pipeline-host.test.ts with 2 failing it blocks**

Open `packages/desktop/main/pipeline-host.test.ts`. The file currently has a `describe('pipeline host full chapter run', ...)` block with multiple `it` blocks. Find the closing `})` of that describe block. After it, append a new describe block at the bottom of the file:

```ts
import { providerStore } from './providers/provider-store'
import { PipelineHost } from './pipeline-host'
import { StandaloneSubagentClient } from '@muses/writing-core'

describe('PipelineHost.buildSubagentClient', () => {
  let originalGetActive: typeof providerStore.getActive

  beforeEach(() => {
    originalGetActive = providerStore.getActive.bind(providerStore)
  })

  afterEach(() => {
    providerStore.getActive = originalGetActive
  })

  it('throws when no active provider is configured', () => {
    providerStore.getActive = () => null
    expect(() => PipelineHost.get().buildSubagentClient()).toThrow(
      /no active provider/i,
    )
  })

  it('returns a StandaloneSubagentClient wrapping the active provider', () => {
    providerStore.getActive = () => ({
      id: 'test-id',
      label: 'Test Provider',
      baseURL: 'https://example.com/v1',
      apiKey: 'sk-test',
      defaultModel: 'test-model',
      temperature: 0.5,
      isActive: true,
    })
    const client = PipelineHost.get().buildSubagentClient()
    expect(client).toBeInstanceOf(StandaloneSubagentClient)
  })
})
```

Note: imports at the top of `pipeline-host.test.ts` may already include some of these — verify and merge, don't duplicate. Specifically `describe / it / expect / beforeEach / afterEach` may already be imported from vitest.

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd packages/desktop && corepack pnpm test pipeline-host
```

Expected: the two new it blocks FAIL because `PipelineHost.buildSubagentClient` is not defined. The existing pipeline-host tests should still PASS (Task 1 doesn't break them).

- [ ] **Step 3: Replace pipeline-host.ts with the new implementation**

Replace the entire content of `packages/desktop/main/pipeline-host.ts` with:

```ts
import {
  EventBus,
  InstrumentedLLMClient,
  MockSubagentClient,
  StandaloneSubagentClient,
  type SubagentClient,
} from '@muses/writing-core'
import type {
  MusesEvent,
  SubagentSpawnRequest,
  SubagentSpawnResult,
} from '@muses/writing-contracts'
import { providerStore } from './providers/provider-store'
import { createClientFromProfile } from './providers/openai-like-provider-factory'

let _instance: PipelineHost | null = null

// Mock fallback retained ONLY for the legacy chat:send path until it's removed
// in P2-2 Task 5. After Task 5, the subagent field and FRIENDLY_RESPONSES go
// away — buildSubagentClient is the only producer of SubagentClient instances.
const FRIENDLY_RESPONSES = [
  '让我读一下你刚才的稿子，给你两个改写方向。',
  '这段落的节奏可以试着压一压——以物写心比明说更耐读。',
  '动作和心理交替着写，读者跟得上人物的内心节奏。',
  '把"知道"改成具体动作——"目光收回来"比"他知道"更克制。',
]

export class PipelineHost {
  readonly bus = new EventBus()
  readonly subagent: MockSubagentClient

  private constructor() {
    this.subagent = new MockSubagentClient()
    this.subagent.setDefault((req: SubagentSpawnRequest): SubagentSpawnResult => {
      const idx = Math.floor(Math.random() * FRIENDLY_RESPONSES.length)
      const echo = req.userMessage.length > 40 ? `${req.userMessage.slice(0, 40)}…` : req.userMessage
      const content = `${FRIENDLY_RESPONSES[idx]}\n\n（mock 回复 · 收到你说："${echo}"）`
      return {
        content,
        sessionId: `mock-${Date.now().toString(36)}`,
        tokens: { prompt: Math.max(8, Math.floor(req.userMessage.length / 4)), completion: 32 },
      }
    })
  }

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
   *
   * Mirrors the construction pattern in book-manager.ts:126-130 used for
   * per-book pipeline subagents. P2-1 had a wrapper in main/index.ts that
   * fell back to the mock subagent; this method replaces that with a real
   * provider-bound client.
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

What changed vs current: added `StandaloneSubagentClient`, `InstrumentedLLMClient`, `providerStore`, `createClientFromProfile` imports + the `buildSubagentClient` method. Mock setup stays — chat-handlers still depends on `this.subagent` until Task 5 deletes it.

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test pipeline-host
```

Expected: all pipeline-host tests PASS, including the 2 new buildSubagentClient ones.

- [ ] **Step 5: Typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean. The wrapper `pipelineHost: { buildSubagentClient: () => PipelineHost.get().subagent }` in main/index.ts:118-120 still satisfies its interface — Task 1 doesn't touch main/index.ts; Task 5 will.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/main/pipeline-host.ts packages/desktop/main/pipeline-host.test.ts
git commit -m "feat(desktop): PipelineHost.buildSubagentClient — real provider factory (P2-2 Task 1)"
```

---

### Task 2: session-handlers multi-turn LLM context

**Files:**
- Modify: `packages/desktop/main/ipc/session-handlers.ts`
- Modify: `packages/desktop/main/ipc/session-handlers.test.ts`

Per spec section "Locked decisions": session-handlers.appendMessage must pass the last 20 user/assistant message pairs from session.messages into the subagent's spawn() call so the LLM has multi-turn memory. P2-1's handler only sent `userMessage: input.text` (no history).

The current `SubagentSpawnRequest` interface in writing-contracts has `systemMessage: string` and `userMessage: string` — single user message, no history field. The way history flows is via a richer `messages: ChatMessage[]` array, but spawn() doesn't expose that. **Verify** by reading `packages/writing-contracts/src/subagent.ts` (which I read during brainstorming: spawn takes `userMessage: string`, no array).

Two implementation options:
- (a) Concatenate the last 20 pairs as a single multi-turn user message with role labels:
  ```
  [前文 user]: ...
  [前文 assistant]: ...
  ...
  [当前 user]: <input.text>
  ```
  Send that as `userMessage`. Workable but the underlying LLM sees one big user prompt, not a proper multi-turn conversation.
- (b) Bypass SubagentClient.spawn() for this case and call `InstrumentedLLMClient.chat()` directly with a proper `messages: ChatMessage[]` array. Skips the spawn abstraction. Better fidelity.

**Pick (b)** — it's what `chat-handlers.ts` actually did before (kind of), and InstrumentedLLMClient is what writing-core exposes for richer multi-message conversations.

But: this means `session-handlers.appendMessage` constructs its own InstrumentedLLMClient instead of going through `pipelineHost.buildSubagentClient()`. That breaks the abstraction the spec describes ("Composer onSend → useSession.appendMessage → session-handlers → pipelineHost.buildSubagentClient → spawn()").

**Resolution:** add a second method to PipelineHost: `buildLLMClient(): InstrumentedLLMClient` that returns just the instrumented client (same construction, drops the SubagentClient wrapper). session-handlers uses `buildLLMClient` and calls `.chat({messages: [...history, currentUserMsg]})` directly. The SubagentClient abstraction remains available via `buildSubagentClient` for callers (like the orchestrator) that want session-isolated single-shot spawns.

- [ ] **Step 1: Extend pipeline-host.ts with buildLLMClient()**

Open `packages/desktop/main/pipeline-host.ts`. After the `buildSubagentClient()` method, add:

```ts
  /**
   * Build a fresh InstrumentedLLMClient bound to the currently active provider.
   * Used by session-handlers.appendMessage to send multi-turn chat conversations
   * (which need to pass a full `messages: ChatMessage[]` array, not the
   * single userMessage shape that SubagentClient.spawn() exposes).
   *
   * Throws if no active provider is configured.
   */
  buildLLMClient(): InstrumentedLLMClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    return new InstrumentedLLMClient(raw, this.bus)
  }
```

- [ ] **Step 2: Extend pipeline-host.test.ts with buildLLMClient tests**

In the `describe('PipelineHost.buildSubagentClient', ...)` block from Task 1, before its closing `})`, add 2 more `it` blocks for buildLLMClient:

```ts
  it('buildLLMClient throws when no active provider is configured', () => {
    providerStore.getActive = () => null
    expect(() => PipelineHost.get().buildLLMClient()).toThrow(/no active provider/i)
  })

  it('buildLLMClient returns an InstrumentedLLMClient bound to the active provider', () => {
    providerStore.getActive = () => ({
      id: 'test-id-2',
      label: 'Test Provider 2',
      baseURL: 'https://example.com/v1',
      apiKey: 'sk-test',
      defaultModel: 'test-model',
      temperature: 0.5,
      isActive: true,
    })
    const client = PipelineHost.get().buildLLMClient()
    expect(client).toBeInstanceOf(InstrumentedLLMClient)
  })
```

And add `InstrumentedLLMClient` to the imports at the top of pipeline-host.test.ts:
```ts
import { InstrumentedLLMClient, StandaloneSubagentClient } from '@muses/writing-core'
```

- [ ] **Step 3: Run tests to verify (Task 1 tests still pass, Task 2 new tests pass)**

```bash
cd packages/desktop && corepack pnpm test pipeline-host
```

Expected: all PASS (4 buildSubagentClient + buildLLMClient blocks).

- [ ] **Step 4: Extend session-handlers.ts SessionHandlersDeps + appendMessage**

Open `packages/desktop/main/ipc/session-handlers.ts`.

(a) Update `PipelineHostLike` interface (around line 24-26) to include `buildLLMClient`:

Find the existing `interface PipelineHostLike` block — should read like:
```ts
interface PipelineHostLike {
  buildSubagentClient(bus?: unknown): SubagentClient
}
```

Replace with:
```ts
interface PipelineHostLike {
  buildSubagentClient(bus?: unknown): SubagentClient
  buildLLMClient(): InstrumentedLLMClient
}
```

(b) Add `InstrumentedLLMClient` + `ChatMessage as LlmChatMessage` to imports at the top of the file:
```ts
import type { ChatMessage as LlmChatMessage, InstrumentedLLMClient } from '@muses/writing-core'
```

(`ChatMessage` from writing-core is the LLM-layer ChatMessage shape — different from Session.ChatMessage which is the application-layer message). Aliasing as `LlmChatMessage` keeps them distinct in this file.

(c) Replace the body of `appendMessage()` (around lines 95-145, the current method).

Find the existing method that starts:
```ts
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
      ...
```

Replace the whole method with:
```ts
  async appendMessage(
    input: IpcRequest['session:append-message'],
  ): Promise<IpcResponse['session:append-message']> {
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const provider = this.deps.providerStore.getActive()
    if (!provider) throw new Error('No active provider configured')

    const llm = this.deps.pipelineHost.buildLLMClient()
    const systemMsg = lookupSystemPrompt(session.systemPromptKey)
    // Build multi-turn message history: last 20 user/assistant pairs from
    // existing session.messages, then the new userText as the latest user msg.
    const history = takeLastTurns(session.messages, 20)
    const llmMessages: LlmChatMessage[] = [
      { role: 'system', content: systemMsg },
      ...history.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
      { role: 'user', content: input.text },
    ]

    const startedAt = Date.now()
    const response = await llm.chat({
      agent: pickAgentName(session) as 'reviser' | 'planner',
      stage: 'chat',
      bookId: session.bookId ?? 'scratch',
      messages: llmMessages,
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
        assistantText: response.content,
        ...(response.usage ? { assistantTokens: response.usage } : {}),
        llmCallDetail: {
          model: provider.defaultModel,
          latencyMs,
          ...(response.usage ? { tokens: response.usage } : {}),
        },
      }),
    )
    const updated = this.readEither(session.id)
    if (!updated) {
      throw new Error(`Session vanished mid-append: ${session.id}`)
    }
    this.deps.broadcast('event:session-updated', { id: session.id, ref: this.toRef(updated) })
    return { userMsg, assistantMsg }
  }
```

(d) Below the SessionHandlers class (at the bottom of the file, after `makeBroadcast`), add a helper:

```ts
/**
 * Take the last N user/assistant message pairs from a session's full history.
 * Excludes system messages (those come from systemPromptKey lookup, not
 * session storage). Walks backward from the end, counting user+assistant
 * pairs. Returns oldest-first so they can be prepended to the new user msg.
 */
function takeLastTurns(messages: readonly ChatMessage[], maxPairs: number): ChatMessage[] {
  const filtered = messages.filter((m) => m.role === 'user' || m.role === 'assistant')
  if (filtered.length === 0) return []
  // last 2*maxPairs entries cover up to maxPairs user/assistant pairs
  const start = Math.max(0, filtered.length - maxPairs * 2)
  return filtered.slice(start)
}
```

And add `ChatMessage` to the existing imports from `'../../shared/session'`:
```ts
import type { ChatMessage, Session, SessionEvent, SessionRef } from '../../shared/session'
```

(`ChatMessage` may already be imported — verify and merge.)

Note on the readEither-null change: the prior code used `this.readEither(session.id)!` non-null assertion. Opus flagged this in P2-1 final review. We're swapping to an explicit throw — matches the spec's open implementation detail.

- [ ] **Step 5: Extend session-handlers.test.ts with multi-turn assertion**

Open `packages/desktop/main/ipc/session-handlers.test.ts`. Find the existing it block:
```ts
it('append-message returns user + assistant, broadcasts session-updated', ...)
```

Below it, add a new it block:

```ts
  it('append-message passes prior session.messages as multi-turn LLM context', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed two prior user/assistant turns by appending directly to the store
    // (bypass handler so we can isolate "what does handler do with existing history")
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'first user',
      assistantText: 'first assistant',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'second user',
      assistantText: 'second assistant',
    })

    // Replace pipelineHost.buildLLMClient with a spy that captures the chat() call
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return {
          content: 'third assistant',
          tokens: { prompt: 10, completion: 5 },
        }
      },
    }) as never

    await handlers.appendMessage({ sessionId: ref.id, text: 'third user' })

    // Expect: 1 system + 2 prior user + 2 prior assistant + 1 new user = 6 messages
    expect(capturedMessages).not.toBeNull()
    expect(capturedMessages!.length).toBe(6)
    expect(capturedMessages![0]!.role).toBe('system')
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'first user' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'first assistant' })
    expect(capturedMessages![3]).toEqual({ role: 'user', content: 'second user' })
    expect(capturedMessages![4]).toEqual({ role: 'assistant', content: 'second assistant' })
    expect(capturedMessages![5]).toEqual({ role: 'user', content: 'third user' })
  })

  it('append-message caps history at last 20 user/assistant pairs', async () => {
    const ref = await handlers.createScratch({})
    // Pre-seed 25 turns
    for (let i = 0; i < 25; i++) {
      store.appendMessages({
        id: ref.id,
        scope: 'scratch',
        userText: `u${i}`,
        assistantText: `a${i}`,
      })
    }
    let capturedMessages: { role: string; content: string }[] | null = null
    pipelineHost.buildLLMClient = () => ({
      chat: async (req: { messages: { role: string; content: string }[] }) => {
        capturedMessages = req.messages
        return { content: 'reply', tokens: { prompt: 1, completion: 1 } }
      },
    }) as never

    await handlers.appendMessage({ sessionId: ref.id, text: 'new' })

    // Expect: 1 system + last 20 user + last 20 assistant + 1 new user = 42
    expect(capturedMessages!.length).toBe(42)
    expect(capturedMessages![0]!.role).toBe('system')
    // First captured user/assistant pair should be u5/a5 (since we kept last 20 pairs of 25)
    expect(capturedMessages![1]).toEqual({ role: 'user', content: 'u5' })
    expect(capturedMessages![2]).toEqual({ role: 'assistant', content: 'a5' })
    expect(capturedMessages![capturedMessages!.length - 1]).toEqual({
      role: 'user',
      content: 'new',
    })
  })
```

Also extend the existing test setup (`beforeEach` block) to add `buildLLMClient` to `pipelineHost`. Find:
```ts
pipelineHost = { buildSubagentClient: () => makeMockSubagent() }
```

Replace with:
```ts
pipelineHost = {
  buildSubagentClient: () => makeMockSubagent(),
  buildLLMClient: () => ({
    chat: async () => ({ content: 'mocked reply', tokens: { prompt: 5, completion: 3 } }),
  }) as never,
}
```

The existing `it('append-message returns user + assistant, ...')` test currently asserts `result.assistantMsg.content === 'mocked assistant reply'` (from the makeMockSubagent default). Since we're switching the handler to call `buildLLMClient().chat()` instead of `buildSubagentClient().spawn()`, this assertion's expected string changes to `'mocked reply'`. Update the existing assertion accordingly:

Find the existing line:
```ts
expect(result.assistantMsg.content).toBe('mocked assistant reply')
```

Replace with:
```ts
expect(result.assistantMsg.content).toBe('mocked reply')
```

- [ ] **Step 6: Run tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test session-handlers
```

Expected: all session-handlers tests PASS, including the 2 new multi-turn tests and the adjusted 'append-message returns...' assertion.

- [ ] **Step 7: Typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add packages/desktop/main/pipeline-host.ts packages/desktop/main/pipeline-host.test.ts packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.test.ts
git commit -m "feat(desktop): multi-turn LLM context in session:append-message + PipelineHost.buildLLMClient (P2-2 Task 2)"
```

---

### Task 3: useSession renderer hook

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-session.ts`
- Create: `packages/desktop/renderer/src/hooks/use-session.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/desktop/renderer/src/hooks/use-session.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ChatMessage, Session } from '../../../shared/session'
import { useSession } from './use-session'

function fakeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-abc-123456',
    title: 'untitled',
    bookId: null,
    scope: 'scratch',
    systemPromptKey: 'scratch-brainstorm',
    createdAt: '2026-05-24T10:00:00Z',
    updatedAt: '2026-05-24T10:00:00Z',
    messages: [],
    events: [],
    ...overrides,
  }
}

describe('useSession', () => {
  let mockSession: Session
  let mockListeners: { [k: string]: ((...args: unknown[]) => void)[] }
  let appendCalls: { sessionId: string; text: string }[]

  beforeEach(() => {
    mockSession = fakeSession()
    mockListeners = {}
    appendCalls = []
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        read: vi.fn(async () => mockSession),
        appendMessage: vi.fn(async (sessionId: string, text: string) => {
          appendCalls.push({ sessionId, text })
          const userMsg: ChatMessage = {
            id: 'msg-u',
            role: 'user',
            content: text,
            createdAt: '2026-05-24T10:01:00Z',
          }
          const assistantMsg: ChatMessage = {
            id: 'msg-a',
            role: 'assistant',
            content: 'reply',
            createdAt: '2026-05-24T10:01:01Z',
          }
          mockSession = {
            ...mockSession,
            messages: [...mockSession.messages, userMsg, assistantMsg],
            updatedAt: '2026-05-24T10:01:01Z',
          }
          return { userMsg, assistantMsg }
        }),
        rename: vi.fn(async () => mockSession),
      },
      events: {
        onSessionUpdated: (cb: (p: { id: string }) => void) => {
          ;(mockListeners['session-updated'] ??= []).push(cb as never)
          return () => {
            mockListeners['session-updated'] = (mockListeners['session-updated'] ?? []).filter((c) => c !== cb)
          }
        },
      },
    }
  })

  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('loads session on mount', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => {
      expect(result.current.session).not.toBeNull()
    })
    expect(result.current.session?.id).toBe('session-abc-123456')
    expect(result.current.loading).toBe(false)
  })

  it('returns null session when sessionId is null', async () => {
    const { result } = renderHook(() => useSession(null))
    expect(result.current.session).toBeNull()
    expect(result.current.loading).toBe(false)
  })

  it('appendMessage toggles sending true then false', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    expect(result.current.sending).toBe(false)
    let sendingDuringCall: boolean | null = null
    await act(async () => {
      const p = result.current.appendMessage('hello')
      sendingDuringCall = result.current.sending
      await p
    })
    expect(sendingDuringCall).toBe(true)
    expect(result.current.sending).toBe(false)
    expect(appendCalls).toEqual([{ sessionId: 'session-abc-123456', text: 'hello' }])
  })

  it('appendMessage error sets error state and re-throws', async () => {
    ;(window as { muses?: { session: { appendMessage: unknown } } }).muses!.session.appendMessage = vi.fn(async () => {
      throw new Error('mocked LLM failure')
    })
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())
    await act(async () => {
      await expect(result.current.appendMessage('hello')).rejects.toThrow(/mocked LLM failure/)
    })
    expect(result.current.error).toMatch(/mocked LLM failure/)
    expect(result.current.sending).toBe(false)
  })

  it('event:session-updated for matching id re-reads session', async () => {
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())

    // Simulate the main process broadcasting a session-updated event
    mockSession = fakeSession({ title: 'renamed externally' })
    await act(async () => {
      mockListeners['session-updated']?.forEach((cb) => cb({ id: 'session-abc-123456' }))
      // give the hook's async re-read a tick
      await new Promise((r) => setTimeout(r, 0))
    })
    await waitFor(() => {
      expect(result.current.session?.title).toBe('renamed externally')
    })
  })

  it('clearError resets error to null', async () => {
    ;(window as { muses?: { session: { appendMessage: unknown } } }).muses!.session.appendMessage = vi.fn(async () => {
      throw new Error('bad')
    })
    const { result } = renderHook(() => useSession('session-abc-123456'))
    await waitFor(() => expect(result.current.session).not.toBeNull())
    await act(async () => {
      try {
        await result.current.appendMessage('x')
      } catch {}
    })
    expect(result.current.error).not.toBeNull()
    act(() => {
      result.current.clearError()
    })
    expect(result.current.error).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd packages/desktop && corepack pnpm test use-session
```

Expected: tests FAIL — `useSession` is not defined.

- [ ] **Step 3: Implement useSession**

Create `packages/desktop/renderer/src/hooks/use-session.ts`:

```ts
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

/**
 * Single-session content + mutations. Renders out the messages/events for
 * the given sessionId, and exposes appendMessage/rename. Subscribes to
 * event:session-updated to keep the local copy fresh when other windows /
 * external processes mutate the session.
 */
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
      setLoading(false)
      return
    }
    setLoading(true)
    let cancelled = false
    void (async () => {
      try {
        const s = await window.muses?.session.read(sessionId)
        if (cancelled) return
        if (s) setSession(s)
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
      } catch {
        // swallow — UI keeps showing last good state
      }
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
        // event:session-updated will trigger re-read above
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

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test use-session
```

Expected: all 6 use-session tests PASS.

- [ ] **Step 5: Typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-session.ts packages/desktop/renderer/src/hooks/use-session.test.ts
git commit -m "feat(desktop): useSession hook — per-session content + appendMessage (P2-2 Task 3)"
```

---

### Task 4: useActiveSession bridge hook

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-active-session.ts`
- Create: `packages/desktop/renderer/src/hooks/use-active-session.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/desktop/renderer/src/hooks/use-active-session.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { SessionRef } from '../../../shared/session'
import { useActiveSession } from './use-active-session'

function ref(overrides: Partial<SessionRef> = {}): SessionRef {
  return {
    id: 'session-abc-111111',
    title: 'whatever',
    scope: 'scratch',
    bookId: null,
    updatedAt: '2026-05-24T10:00:00Z',
    messageCount: 0,
    ...overrides,
  }
}

describe('useActiveSession', () => {
  beforeEach(() => {
    ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  })

  afterEach(() => {
    delete (globalThis.window as { muses?: unknown }).muses
  })

  it('returns existing scratch id when listScratch is non-empty', async () => {
    const existing = ref({ id: 'session-existing-222222', updatedAt: '2026-05-24T10:30:00Z' })
    const older = ref({ id: 'session-older-333333', updatedAt: '2026-05-24T09:00:00Z' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => [existing, older]),
        createScratch: vi.fn(),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-existing-222222'))
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(((globalThis.window as { muses: { session: { createScratch: { mock: { calls: unknown[] } } } } }).muses).session.createScratch.mock.calls.length).toBe(0)
  })

  it('calls createScratch and returns new id when listScratch is empty', async () => {
    const created = ref({ id: 'session-fresh-444444' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => []),
        createScratch: vi.fn(async () => created),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-fresh-444444'))
    expect(result.current.loading).toBe(false)
  })

  it('error state set when listScratch fails', async () => {
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => {
          throw new Error('IPC down')
        }),
        createScratch: vi.fn(),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.error).toMatch(/IPC down/))
    expect(result.current.activeSessionId).toBeNull()
    expect(result.current.loading).toBe(false)
  })

  it('retry re-runs init and recovers from previous error', async () => {
    let fail = true
    const created = ref({ id: 'session-retry-555555' })
    ;(globalThis.window as { muses?: unknown }).muses = {
      session: {
        listScratch: vi.fn(async () => {
          if (fail) throw new Error('first attempt failed')
          return []
        }),
        createScratch: vi.fn(async () => created),
      },
    }
    const { result } = renderHook(() => useActiveSession())
    await waitFor(() => expect(result.current.error).not.toBeNull())

    fail = false
    await act(async () => {
      await result.current.retry()
    })
    await waitFor(() => expect(result.current.activeSessionId).toBe('session-retry-555555'))
    expect(result.current.error).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd packages/desktop && corepack pnpm test use-active-session
```

Expected: FAIL — useActiveSession not defined.

- [ ] **Step 3: Implement useActiveSession**

Create `packages/desktop/renderer/src/hooks/use-active-session.ts`:

```ts
import { useCallback, useEffect, useState } from 'react'

export interface UseActiveSessionResult {
  activeSessionId: string | null
  loading: boolean
  error: string | null
  retry: () => Promise<void>
}

/**
 * Transitional bridge hook: P2-2 only.
 *
 * On mount, list scratch sessions. If any exist, take the most recent (refs
 * are pre-sorted by updatedAt desc by SessionStore.listScratch). If none,
 * call createScratch to make one. Either way, the resulting id becomes the
 * single global active session for the window.
 *
 * P2-3 deletes this hook when useTabs({kind: 'scratch'}) provides the
 * activeSessionId from persisted ui-state.
 */
export function useActiveSession(): UseActiveSessionResult {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const init = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const refs = (await window.muses?.session.listScratch()) ?? []
      if (refs.length > 0) {
        // refs are pre-sorted by updatedAt desc; first is most recent
        setActiveSessionId(refs[0]!.id)
      } else {
        const ref = await window.muses?.session.createScratch()
        if (ref) setActiveSessionId(ref.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setActiveSessionId(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void init()
  }, [init])

  const retry = useCallback(async () => {
    await init()
  }, [init])

  return { activeSessionId, loading, error, retry }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd packages/desktop && corepack pnpm test use-active-session
```

Expected: all 4 use-active-session tests PASS.

- [ ] **Step 5: Typecheck**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-active-session.ts packages/desktop/renderer/src/hooks/use-active-session.test.ts
git commit -m "feat(desktop): useActiveSession transitional bridge hook (P2-2 Task 4)"
```

---

### Task 5: ATOMIC SWITCH — composer wires + legacy retirement

This is the big commit. Single atomic action that:
- Flips Composer + Thread + CanvasView + App.tsx from `useChat` / `chat:send` to `useSession` / `session:append-message`
- Deletes the legacy `chat-handlers.ts`, `useChat.ts`, the `chat:send` IPC channel, legacy `ChatMessage` interface, `SessionChatMessage` alias, `THREAD` / `ThreadMessage` / `MessageRole` mock exports, `PipelineHost.subagent` field + `FRIENDLY_RESPONSES` constant, `wireChatHandlers` import + call, `chat` namespace in preload + global.d.ts
- Updates `main/index.ts` to pass `pipelineHost: PipelineHost.get()` directly (drop the wrapper)
- Updates `main/index.wiring.test.ts` to remove chat-handlers it blocks

**Files:**
- Modify: `packages/desktop/main/pipeline-host.ts`
- Modify: `packages/desktop/main/index.ts`
- Modify: `packages/desktop/main/index.wiring.test.ts`
- Delete: `packages/desktop/main/ipc/chat-handlers.ts`
- Modify: `packages/desktop/shared/ipc-contract.ts`
- Modify: `packages/desktop/preload/index.ts`
- Modify: `packages/desktop/renderer/src/types/global.d.ts`
- Delete: `packages/desktop/renderer/src/hooks/use-chat.ts`
- Modify: `packages/desktop/renderer/src/App.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/CanvasView.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Composer.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Thread.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Message.tsx` (verify time-field handling)
- Modify: `packages/desktop/renderer/src/mock-data/index.ts`

- [ ] **Step 1: Drop PipelineHost.subagent + FRIENDLY_RESPONSES + mock-related imports**

Open `packages/desktop/main/pipeline-host.ts`. Replace the file content with the minimal version:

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
   * No caching; each call instantiates fresh wrappers.
   */
  buildSubagentClient(): SubagentClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    const instrumented = new InstrumentedLLMClient(raw, this.bus)
    return new StandaloneSubagentClient(instrumented)
  }

  /**
   * Build a fresh InstrumentedLLMClient bound to the currently active provider.
   * Used by session:append-message for multi-turn chat (which passes a full
   * messages[] array, not the single userMessage shape spawn() exposes).
   */
  buildLLMClient(): InstrumentedLLMClient {
    const active = providerStore.getActive()
    if (!active) throw new Error('No active provider configured')
    const raw = createClientFromProfile(active)
    return new InstrumentedLLMClient(raw, this.bus)
  }

  emitMockEvent(event: MusesEvent): void {
    this.bus.emit(event)
  }
}
```

Gone: `MockSubagentClient`, `SubagentSpawnRequest`, `SubagentSpawnResult` imports; `FRIENDLY_RESPONSES`; `this.subagent` field; constructor body.

- [ ] **Step 2: Delete chat-handlers.ts**

```bash
rm packages/desktop/main/ipc/chat-handlers.ts
```

- [ ] **Step 3: Update main/index.ts — drop wireChatHandlers + use direct PipelineHost.get() for the dep**

Open `packages/desktop/main/index.ts`.

(a) Remove the `wireChatHandlers` import line:
```ts
import { wireChatHandlers } from './ipc/chat-handlers'
```

(b) Remove the `wireChatHandlers()` call inside `app.whenReady().then(...)` block.

(c) Replace the pipelineHost wiring in wireSessionHandlers call. Currently:
```ts
  wireSessionHandlers({
    store: sessionStore,
    bookManager,
    providerStore,
    pipelineHost: {
      buildSubagentClient: () => PipelineHost.get().subagent,
    },
    broadcast: makeBroadcast(),
    bookManagerCreate: async (input) => { ... },
  })
```

Change `pipelineHost` to direct reference:
```ts
  wireSessionHandlers({
    store: sessionStore,
    bookManager,
    providerStore,
    pipelineHost: PipelineHost.get(),
    broadcast: makeBroadcast(),
    bookManagerCreate: async (input) => { ... },
  })
```

(Keep the existing bookManagerCreate wrapper untouched.)

- [ ] **Step 4: Update main/index.wiring.test.ts — remove wireChatHandlers it blocks**

Open `packages/desktop/main/index.wiring.test.ts`. There are currently 6 `it` blocks, two of which reference wireBookHandlers, two reference wireSessionHandlers, two reference wireUiStateHandlers. If the file ALSO contains it blocks for wireChatHandlers, remove them. (At the time of this plan there might not be any wireChatHandlers assertions — but if present they'll start failing post-Step 3.)

Verify by reading the current file and removing any block matching pattern `wireChatHandlers` or `chat-handlers`. Likely none — but explicit check is needed.

Additionally adjust the wireSessionHandlers assertion if it currently expects a wrapper. The existing it block:
```ts
it('calls wireSessionHandlers() inside the whenReady block with at least one argument', () => {
  expect(indexSource).toMatch(/wireSessionHandlers\s*\(\s*\{/)
})
```
still passes because we pass an options object — no change needed.

- [ ] **Step 5: Update ipc-contract.ts — drop chat:send + legacy ChatMessage + SessionChatMessage alias**

Open `packages/desktop/shared/ipc-contract.ts`.

(a) Find the import alias at the top:
```ts
import type {
  ChatMessage as SessionChatMessage,
  ...
} from './session'
```

Change to direct import:
```ts
import type {
  ChatMessage,
  ...
} from './session'
```

(Other imports from session — Session, SessionRef, etc — stay as-is.)

(b) Find and DELETE the legacy `ChatMessage` interface definition (around lines 32-38 per Opus's earlier report). It looked like:
```ts
export interface ChatMessage {
  role: 'assistant'
  content: string
  time: string
  sessionId: string
  tokens?: { prompt: number; completion: number }
}
```

(c) Find the `'chat:send'` channel in `IpcRequest`:
```ts
'chat:send': { sessionId: string; text: string }
```
DELETE.

(d) Find the matching response in `IpcResponse`:
```ts
'chat:send': ChatMessage
```
DELETE.

(e) In `IpcResponse`, find the `session:append-message` entry that still references `SessionChatMessage`:
```ts
'session:append-message':   { userMsg: SessionChatMessage; assistantMsg: SessionChatMessage }
```
Change `SessionChatMessage` to `ChatMessage`:
```ts
'session:append-message':   { userMsg: ChatMessage; assistantMsg: ChatMessage }
```

- [ ] **Step 6: Update preload/index.ts — drop chat namespace**

Open `packages/desktop/preload/index.ts`. Remove the `chat: { send: ... }` block from the `api` const.

- [ ] **Step 7: Update renderer/src/types/global.d.ts — mirror preload**

Open `packages/desktop/renderer/src/types/global.d.ts`. Remove the `chat: { send: ... }` block from the MusesApi interface.

If the file is a thin re-export of preload's MusesApi (some setups do that), nothing to edit — types flow automatically.

- [ ] **Step 8: Delete useChat.ts**

```bash
rm packages/desktop/renderer/src/hooks/use-chat.ts
```

- [ ] **Step 9: Update Thread.tsx**

Replace the entire content of `packages/desktop/renderer/src/components/canvas/Thread.tsx`:

```tsx
import { useEffect, useRef } from 'react'
import { Message } from './Message'
import type { ChatMessage } from '../../../../shared/session'

export interface ThreadProps {
  messages: ChatMessage[]
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function Thread({ messages }: ThreadProps) {
  const endRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  return (
    <div className="thread">
      <div className="thread-inner">
        {messages.map((msg, i) => (
          <Message
            key={msg.id}
            role={msg.role}
            content={msg.content}
            time={fmtTime(msg.createdAt)}
            msgIdx={i}
          />
        ))}
        <div ref={endRef} aria-hidden />
      </div>
    </div>
  )
}
```

Notes:
- Old Thread used `ThreadMessage[]` from mock-data; now uses `ChatMessage[]` from shared/session.
- `key={msg.id}` instead of `key={i}` — stable across re-renders.
- `fmtTime` derives `HH:MM` from `createdAt` ISO (was a separate field before).
- Auto-scroll on `messages.length` change (smooth).

- [ ] **Step 10: Verify Message.tsx accepts the new prop shape**

Open `packages/desktop/renderer/src/components/canvas/Message.tsx`. It should accept `role`, `content`, `time`, `msgIdx` props. If it uses `role: 'system' | 'user' | 'assistant'` it's compatible with ChatMessage.role. If it adds anything Thread doesn't pass, leave defaults. If it requires extra props Thread doesn't have, update the call site in Thread.tsx Step 9.

This is a verification step — likely no edits. Read the file, confirm compatible, move on.

- [ ] **Step 11: Update Composer.tsx — accept appendMessage callback + sending UI + error banner**

Open `packages/desktop/renderer/src/components/canvas/Composer.tsx`.

Replace the `ComposerProps` interface:
```ts
export interface ComposerProps {
  onSend: (text: string) => Promise<void>
  sending: boolean
  error: string | null
  onClearError: () => void
  onOpenSettings: () => void
  hasActiveProvider: boolean
  initialAttachments?: { id: string; text: string }[]
}
```

Replace the `Composer` function signature + handleSend + textarea + send button accordingly. Key changes:

(a) Signature:
```ts
export function Composer({
  onSend,
  sending,
  error,
  onClearError,
  onOpenSettings,
  hasActiveProvider,
  initialAttachments = [],
}: ComposerProps) {
```
(Default `initialAttachments` to empty array — drops the mock quote that was hardcoded.)

(b) handleSend becomes async + keeps text on failure:
```ts
const handleSend = async () => {
  const trimmed = text.trim()
  if (!trimmed || sending || !hasActiveProvider) return
  try {
    await onSend(trimmed)
    setText('')  // clear only on success
    setSlashOpen(false)
  } catch {
    // error already surfaced via prop; keep text so user can retry
  }
}
```

(c) onTextKey: replace the call site of handleSend with `void handleSend()` (since it's now async):
```ts
if (e.key === 'Enter' && !e.shiftKey && !slashOpen) {
  e.preventDefault()
  void handleSend()
}
```

(d) Render the error banner at the top of the composer-area. Insert directly inside `<div className="composer-area">`, before `<div className="composer-box">`:

```tsx
{error && (
  <div className="composer-error-banner" role="alert">
    <span className="composer-error-text">{error}</span>
    {error.toLowerCase().includes('no active provider') && (
      <button
        type="button"
        className="composer-error-link"
        onClick={onOpenSettings}
      >
        → 配置 Provider
      </button>
    )}
    <button
      type="button"
      className="composer-error-retry"
      onClick={() => void handleSend()}
      disabled={!text.trim() || sending}
    >
      重试
    </button>
    <button
      type="button"
      className="composer-error-dismiss"
      onClick={onClearError}
      aria-label="dismiss"
    >
      ×
    </button>
  </div>
)}
```

(e) Update the textarea placeholder + disabled state:
```tsx
<textarea
  ref={textareaRef}
  name="composer-input"
  aria-label="消息编辑器"
  className="composer-input"
  placeholder={sending ? '思考中...' : '随便问点什么...   按 / 触发命令'}
  rows={3}
  value={text}
  onChange={(e) => setText(e.target.value)}
  onKeyDown={onTextKey}
  onBlur={() => {
    window.setTimeout(() => setSlashOpen(false), 120)
  }}
  disabled={false}
/>
```

(textarea stays editable even while sending — per spec.)

(f) Update the send button to show spinner + disable correctly:
```tsx
<button
  className="composer-send"
  aria-label="发送"
  onClick={() => void handleSend()}
  disabled={sending || !text.trim() || !hasActiveProvider}
>
  {sending ? <span className="composer-spinner" aria-hidden /> : <IconArrowUp size={14} />}
</button>
```

(g) DELETE the `SLASH_COMMANDS` import from mock-data (it's gone in Step 13). The slash menu functionality stays — change the import to local fallback constant. Add the existing SLASH_COMMANDS array INLINE to Composer.tsx since no other component uses it. Find the existing import:
```ts
import { SLASH_COMMANDS, type SlashCommand } from '../../mock-data'
```

Replace with an inline definition (move the SLASH_COMMANDS array verbatim from mock-data/index.ts into a top-level const inside Composer.tsx, before the component, plus an inline SlashCommand type):

```ts
interface SlashCommand {
  cat: string
  cmd: string
  desc: string
}

const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'compose', cmd: 'expand', desc: '扩写段落，增加细节' },
  { cat: 'compose', cmd: 'rephrase', desc: '改写选段' },
  { cat: 'compose', cmd: 'shorten', desc: '精简文字' },
  { cat: 'compose', cmd: 'critique', desc: '诚实评点这段' },
  { cat: 'analyze', cmd: 'rhythm', desc: '叙事节奏分析' },
  { cat: 'analyze', cmd: 'style', desc: '风格一致性检查' },
  { cat: 'analyze', cmd: 'character', desc: '人物动机 / 原型梳理' },
  { cat: 'analyze', cmd: 'structure', desc: '章节结构分析' },
  { cat: 'chat', cmd: 'clear', desc: '清空当前会话' },
  { cat: 'chat', cmd: 'reasoning', desc: '设置推理调度：low / medium / high' },
  { cat: 'chat', cmd: 'rewind', desc: '回退到某条消息，丢弃后续' },
  { cat: 'chat', cmd: 'retry', desc: '重新生成最后一条 AI 回复' },
  { cat: 'project', cmd: 'new', desc: '新建对话或章节' },
  { cat: 'project', cmd: 'search', desc: '在项目中搜索' },
  { cat: 'project', cmd: 'import', desc: '导入文件到对话' },
  { cat: 'project', cmd: 'export', desc: '导出对话为 Markdown' },
]
```

- [ ] **Step 12: Update CanvasView.tsx — consume useActiveSession + useSession; thread sessionState + composer wires**

Replace `packages/desktop/renderer/src/components/canvas/CanvasView.tsx`:

```tsx
import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { useActiveSession } from '../../hooks/use-active-session'
import { useSession } from '../../hooks/use-session'
import { useProviders } from '../../hooks/use-providers'
import { CanvasUtilityBar } from './CanvasUtilityBar'
import { Composer } from './Composer'
import { Thread } from './Thread'
import { NoBookEmptyState } from '../empty-state/NoBookEmptyState'

export interface CanvasViewProps {
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  onBeginChapter: (chapter: number, tag: ChapterTagLite) => void
  runInFlight: boolean
  onOpenBookPicker: () => void
  onOpenNewBookWizard: () => void
  onOpenSettings: () => void
}

export function CanvasView({
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  onBeginChapter,
  runInFlight,
  onOpenBookPicker,
  onOpenNewBookWizard,
  onOpenSettings,
}: CanvasViewProps) {
  const { current } = useBook()
  const { activeSessionId } = useActiveSession()
  const sessionState = useSession(activeSessionId)
  const { list: providers } = useProviders()
  const hasActiveProvider = providers.some((p) => p.isActive)

  if (!current && !activeSessionId) {
    return (
      <main className="canvas" aria-label="Writing canvas">
        <CanvasUtilityBar
          onToggleRightSidebar={onToggleRightSidebar}
          isRightSidebarVisible={isRightSidebarVisible}
          onTogglePipeline={onTogglePipeline}
          isPipelineOpen={isPipelineOpen}
          onBeginChapter={onBeginChapter}
          runInFlight={runInFlight}
        />
        <NoBookEmptyState
          onOpenExisting={onOpenBookPicker}
          onCreateNew={onOpenNewBookWizard}
        />
      </main>
    )
  }

  return (
    <main className="canvas" aria-label="Writing canvas">
      <CanvasUtilityBar
        onToggleRightSidebar={onToggleRightSidebar}
        isRightSidebarVisible={isRightSidebarVisible}
        onTogglePipeline={onTogglePipeline}
        isPipelineOpen={isPipelineOpen}
        onBeginChapter={onBeginChapter}
        runInFlight={runInFlight}
      />
      <Thread messages={sessionState.session?.messages ?? []} />
      <Composer
        onSend={sessionState.appendMessage}
        sending={sessionState.sending}
        error={sessionState.error}
        onClearError={sessionState.clearError}
        onOpenSettings={onOpenSettings}
        hasActiveProvider={hasActiveProvider}
      />
    </main>
  )
}
```

Notes:
- Drops the `sessionId` prop (CanvasView now self-sources from useActiveSession).
- Adds `onOpenSettings` prop wired from App.tsx (existing handler).
- Verify `useProviders` exists and exposes a `list` field with `ProviderProfile[]`. If the existing shape differs, adapt the `hasActiveProvider` derivation accordingly. Read use-providers.ts to confirm.

- [ ] **Step 13: Update App.tsx — drop sessionId prop, add onOpenSettings**

Open `packages/desktop/renderer/src/App.tsx`. Find the `<CanvasView>` JSX block (around line 122-132).

(a) Remove the `sessionId={activeId}` prop from CanvasView.
(b) Add `onOpenSettings={() => setShowSettings(true)}` prop.
(c) The local `useTabs(INITIAL_TABS)` + `activeId`/`setActiveId` are still used by AppTitleBar — keep them, but understand they're orthogonal to chat sessions in P2-2 (will be tied together in P2-3).
(d) The `INITIAL_TABS` import from mock-data was used by useTabs — keep this import; mock-data still exports it.

Actual edit:
```tsx
<CanvasView
  onToggleRightSidebar={() => setRightOpen((o) => !o)}
  isRightSidebarVisible={rightOpen}
  onTogglePipeline={() => setShowPipeline((s) => !s)}
  isPipelineOpen={showPipeline}
  onBeginChapter={(chapter, tag) => void begin(chapter, tag)}
  runInFlight={runInFlight}
  onOpenBookPicker={() => setBookPickerTab('recent')}
  onOpenNewBookWizard={() => setBookPickerTab('new')}
  onOpenSettings={() => setShowSettings(true)}
/>
```

- [ ] **Step 14: Update mock-data/index.ts — drop THREAD / ThreadMessage / MessageRole exports**

Open `packages/desktop/renderer/src/mock-data/index.ts`.

Delete:
- `MessageRole` type export
- `ThreadMessage` interface export
- `THREAD` const export
- Verify SLASH_COMMANDS is also deleted (moved to Composer.tsx in Step 11). DELETE that too.
- Verify SlashCommand / SlashCategory types are only used by Composer/SlashMenu — if SlashMenu uses them, keep. Otherwise drop.

Keep: `INITIAL_TABS` (used by useTabs), `WORKSPACES` (used by SidebarContent), `SEARCH_RESULTS` (used by GlobalSearchModal), `CHAT_PREVIEW` (used by TranscriptDivision), `TRANSCRIPT_EVENTS` (TranscriptDivision), `FILE_TREE` (FilesDivision fallback), `HISTORY` (SessionHistoryDivision), `LOG_LINES` (LogsDivision fallback), `PROGRESS_ITEMS` / `OUTPUT_ITEMS` / `SOURCE_ITEMS` (MusesPipelinePopover).

- [ ] **Step 15: Run typecheck — catch broken imports across all touched files**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean. Likely several iterations: if SLASH_COMMANDS or other moved values are imported elsewhere, those imports break. Fix by either: (a) reverting the move to mock-data if it has other consumers, or (b) updating the other consumer's import. Most likely SlashMenu component imports SlashCommand type from mock-data — if so, move the type definition to a shared location like `renderer/src/types/slash.ts` or inline in SlashMenu.

If `useProviders` hook doesn't have a `list` field with the right shape (Step 12 assumed it), adjust CanvasView's hasActiveProvider derivation. Read use-providers.ts and adapt.

- [ ] **Step 16: Run full desktop test suite — adjust any P1/P2-1 tests that broke**

```bash
cd packages/desktop && corepack pnpm test
```

Expected: most existing tests pass. Tests that might break:
- `book-manager.test.ts` if it imported anything chat-related (unlikely — it has its own subagent factory)
- `index.wiring.test.ts` if it asserted wireChatHandlers presence (handled in Step 4)
- pipeline-host.test.ts buildSubagentClient tests — should still pass; subagent field removal doesn't affect them

If anything fails, read the failure and adjust per cause. Common pattern: a test still references the deleted MockSubagentClient field on PipelineHost — update test to use buildSubagentClient instead.

Target: 11 test files / ~65+ tests pass (P2-1's 63 minus some adjusted, plus Task 1-4's additions: 4 pipeline-host buildSubagentClient/buildLLMClient + 2 session-handlers multi-turn + 6 useSession + 4 useActiveSession = 16 new). Net should be around ~75-79.

- [ ] **Step 17: Stage exactly the changed files and commit**

```bash
git add packages/desktop/main/pipeline-host.ts \
        packages/desktop/main/index.ts \
        packages/desktop/main/index.wiring.test.ts \
        packages/desktop/main/ipc/chat-handlers.ts \
        packages/desktop/shared/ipc-contract.ts \
        packages/desktop/preload/index.ts \
        packages/desktop/renderer/src/types/global.d.ts \
        packages/desktop/renderer/src/hooks/use-chat.ts \
        packages/desktop/renderer/src/App.tsx \
        packages/desktop/renderer/src/components/canvas/CanvasView.tsx \
        packages/desktop/renderer/src/components/canvas/Composer.tsx \
        packages/desktop/renderer/src/components/canvas/Thread.tsx \
        packages/desktop/renderer/src/mock-data/index.ts
```

(Plus any other touched files from Step 15 fixups.)

Verify staging is what you expect:
```bash
git status -s
```

You should see roughly 13-15 files staged: a mix of M (modified) and D (deleted).

Commit with heredoc:
```bash
git commit -m "$(cat <<'EOF'
feat(desktop): P2-2 atomic switch — composer real LLM via session:append-message; retire chat:send

Composer.onSend now calls useSession.appendMessage which goes through
session:append-message IPC → PipelineHost.buildLLMClient (real provider
via OpenAILikeClient + InstrumentedLLMClient). Last 20 user/assistant
message pairs from session.messages are passed as multi-turn LLM context.

Renderer wires:
- App.tsx drops sessionId prop on CanvasView; adds onOpenSettings wire
- CanvasView consumes useActiveSession + useSession + useProviders
- Composer wires onSend to useSession.appendMessage; sending state shows
  spinner in send button + "思考中..." textarea placeholder; textarea stays
  editable; error banner with retry + "→ 配置 Provider" link special-case
- Thread reads ChatMessage[] from useSession; auto-scrolls to bottom on
  append; derives display time from createdAt ISO

Legacy deleted (single atomic commit):
- packages/desktop/main/ipc/chat-handlers.ts entire file
- packages/desktop/renderer/src/hooks/use-chat.ts entire file
- chat:send IPC channel + legacy ChatMessage interface +
  SessionChatMessage alias (canonical ChatMessage imported direct from
  shared/session.ts)
- chat namespace in preload/index.ts and global.d.ts
- THREAD / ThreadMessage / MessageRole / SLASH_COMMANDS / SlashCommand /
  SlashCategory exports from mock-data/index.ts (SLASH_COMMANDS inlined
  into Composer.tsx)
- PipelineHost.subagent field + FRIENDLY_RESPONSES + MockSubagentClient
  import (the field had no remaining consumer after chat-handlers.ts deletion)
- wireChatHandlers import + call in main/index.ts
- Wrapper { buildSubagentClient: () => PipelineHost.get().subagent }
  in main/index.ts wireSessionHandlers — now passes PipelineHost.get()
  direct (matches the post-P2-1 interface PipelineHost actually exposes)
EOF
)"
```

Note: Co-Authored-By trailer omitted from this commit since it's the largest in the series — keep the message focused on what changed. (The smaller per-task commits in Tasks 0-4 carry the trailer per project convention.)

- [ ] **Step 18: Verify the commit landed and tree is clean**

```bash
git log --oneline -8
git status -s
```

Expected: top commit is the atomic switch. No staged/unstaged files except untracked `.parnassus-design/` (pre-existing).

---

### Task 6: Final verification + manual smoke

**Files:** none modified — verification only.

- [ ] **Step 1: Run the full repo check**

```bash
corepack pnpm check
```

Expected: typecheck + lint + tests across the whole monorepo clean. The `@muses/desktop` package test count is now ~75-79 tests across ~13 files.

- [ ] **Step 2: Confirm test fixture exists**

```bash
ls -la test-fixtures/provider.local.json
```

Expected: file present with a real OpenCode Go key (set up earlier per docs/dev/test-fixtures.md).

- [ ] **Step 3: Launch dev**

```bash
cd packages/desktop && corepack pnpm dev
```

Wait for the Electron window. In the dev terminal, look for:
```
[dev-seed] seeded provider opencode-go-test from test fixture
```

(If the provider was already seeded from a prior run, the message says "already present, re-activated" — that's fine.)

- [ ] **Step 4: Smoke test 1 — basic chat round-trip**

In the Parnassus window:
1. Verify Provider badge top-right shows green dot + provider label.
2. Verify the canvas shows a thread area + composer (auto-created scratch session).
3. Type into the composer: "你好，能帮我改一下这段开头吗？"
4. Press Enter.
5. Expect: send button shows spinner; placeholder changes to "思考中..."; textarea stays editable but you don't type anything else.
6. Within 1-5 seconds, an assistant reply appears in the Thread; Thread auto-scrolls to show it.
7. Type a follow-up: "再短一点呢？" Send. Expect: LLM has multi-turn context (mentions previous turn or continues coherently).

- [ ] **Step 5: Smoke test 2 — persistence across restart**

1. Ctrl+C the dev terminal to quit.
2. `corepack pnpm dev` again.
3. Verify Thread shows the prior conversation history (loaded from `~/.parnassus/scratch-sessions/<id>.json`).

- [ ] **Step 6: Smoke test 3 — error path**

In the running app:
1. Open Settings (⌘,) → Providers → remove the active provider.
2. Try sending a message in the composer.
3. Expect: error banner appears above composer with "No active provider configured" + "→ 配置 Provider" link + "重试" button.
4. Click "→ 配置 Provider". SettingsModal opens.
5. Re-add the provider (or reload dev to re-seed).
6. Click "重试" in the banner. Send should succeed.
7. Dismiss the banner with × button.

- [ ] **Step 7: Smoke test 4 — DevTools sanity**

DevTools console:
```js
// chat:send should be gone — old endpoint
await window.muses.chat?.send  // → undefined (chat namespace removed)
// new path should work
await window.muses.session.listScratch()  // → [SessionRef] containing the seeded session
```

- [ ] **Step 8: Cleanup**

Ctrl+C dev terminal. Optionally clean test session:
```bash
# Windows
rm -rf "$APPDATA/@muses/desktop"
# OR macOS
# rm -rf ~/Library/Application\ Support/@muses/desktop
```

(Only if you want a fresh provider seed on next launch.)

- [ ] **Step 9: Final tree state confirmation**

```bash
git log --oneline cbafac9..HEAD
git status -s
```

Expected commits (Tasks 0 + 1 + 2 + 3 + 4 + 5 = 6 new since P2-1's last commit):
```
<hash> feat(desktop): P2-2 atomic switch ...
<hash> feat(desktop): useActiveSession transitional bridge hook (P2-2 Task 4)
<hash> feat(desktop): useSession hook — per-session content + appendMessage (P2-2 Task 3)
<hash> feat(desktop): multi-turn LLM context in session:append-message + PipelineHost.buildLLMClient (P2-2 Task 2)
<hash> feat(desktop): PipelineHost.buildSubagentClient — real provider factory (P2-2 Task 1)
<hash> chore(desktop): add jsdom + @testing-library/react devDeps for renderer hook tests (P2-2 Task 0)
<hash> docs(superpowers): P2-2 composer real LLM design spec
...
```

(`git status -s` should show only `.parnassus-design/` untracked.)

---

## Verification

End-to-end:
1. `corepack pnpm check` — all packages typecheck + lint + tests pass.
2. `@muses/desktop` tests ~75-79 across ~13 files.
3. Dev launch with `test-fixtures/provider.local.json` seeded: chat works with real LLM, multi-turn context preserved, history persists across restart.
4. Removing active provider mid-session surfaces a clear error banner with retry + provider-config link.

## Out of scope (next plans)

- **P2-3**: Tab strip persistence + scope-aware useTabs (will delete `use-active-session.ts`)
- **P2-4**: Right-sidebar Transcript + SessionHistory real data (session.events already populated by Task 2's appendMessage — P2-4 just consumes)
- **P2-5**: Sidebar restructure (草稿 / 书籍 two sections)
- **P2-6**: Adopt-to-book UI (button + NewBookWizard pre-fill)
- **Pi-ai integration**: streaming, multi-provider OAuth, real session.create+prompt — separate sub-project, decoupled from P2 chat slice

## Known debt entering P2-2

- `useActiveSession` is transient by design. If the user clears `~/.parnassus/scratch-sessions/` while the app is running, activeSessionId points to a missing session — `useSession` will error gracefully, user must refresh. P2-3 fixes via tab-strip subscriptions.
- Multi-window: P2-2 single-window assumption. Two windows would both pick the most-recent scratch session — interleaved writes are sequenced by SessionStore's per-session lock; safe but not idiomatic.
- No "switch session" UI yet — user is stuck on whatever useActiveSession picked at mount. P2-3 unblocks via tab strip.
- The atomic switch commit is large (~15 files). It's the right shape for an atomic semantic change but makes review noisier. Mitigate by reviewing per-file diff rather than the squashed view.
