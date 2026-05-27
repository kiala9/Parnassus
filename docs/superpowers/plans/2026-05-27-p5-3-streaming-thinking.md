# P5-3 · Composer Text + Thinking Streaming — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec**: [docs/superpowers/specs/2026-05-27-p5-3-streaming-thinking-design.md](../specs/2026-05-27-p5-3-streaming-thinking-design.md)

**Goal**: Wire pi-ai `stream()` into the chat path so the Composer renders assistant responses token-by-token, with thinking_delta blocks interleaved in arrival order. Three handlers migrate together (`appendMessage`, `regenerateLast`, `editAndResend`); composer gets a stop button.

**Architecture**: New `AgentRuntime.stream(req, callbacks)` (mocked for tests, real impl in `pi-runner.executeStreamWithInstrumentation`). Session-store gains atomic `beginPendingAssistant` + `finalizePendingAssistant`. Session-handlers extracts a shared `runStreamingChatTurn` helper used by all three chat-path entry points. Renderer's `useSession` consumes a single discriminated `event:chat-streaming` event (kind: 'text' | 'thinking') and maintains a per-msgId segments map; `Message.tsx` renders the segments array via a new `<ThinkingBlock>` component.

**Tech Stack**: Electron 33+ / TypeScript 5.6+ / React 18.3.1 / vitest / @testing-library/react / @earendil-works/pi-ai 0.74.2 / pnpm workspace.

---

## Setup notes

**Worktree (do this before T1)**: create an isolated worktree off `feat/gui-rewrite` via `superpowers:using-git-worktrees`. All T1–T10 commits land in the worktree; T10 final state fast-forwards into `feat/gui-rewrite`.

**Routing (per CLAUDE.md)**:
- **T1** (types only), **T2** (interface + Mock), **T8** (useSession listeners), **T9** (ThinkingBlock component) → **agy** + mandatory Opus DRB verify (boilerplate/typescript heavy)
- **T3** (pi-runner stream + 12-step contract), **T4** (session-store transactions), **T5** (runStreamingChatTurn helper + appendMessage migration), **T6** (regenerate/edit migration), **T7** (stop IPC + AbortController), **T10** (UI integration) → **Codex** (behavioral / integration risk)
- Final cross-commit dual review: Codex + Opus over the whole worktree before merge.

**Test commands cheatsheet**:
- `pnpm test` — full repo vitest
- `pnpm typecheck` — all packages
- `pnpm --filter @muses/desktop test` — desktop-scoped
- `pnpm --filter @muses/writing-core test` — writing-core-scoped
- `pnpm --filter @muses/desktop test -- <pattern>` — filtered

---

## File Structure

| File | Op | Responsibility |
|---|---|---|
| `packages/desktop/shared/session.ts` | Modify | Add `ChatSegment` type + `segments?` / `pending?` / `aborted?` / `error?` fields on `ChatMessage`. |
| `packages/desktop/shared/ipc-contract.ts` | Modify | Replace `event:chat-streaming` payload with discriminated `{ kind, delta }`. Add `event:chat-streaming-done` event. Add `session:stop-chat` request/response. |
| `packages/desktop/preload/index.ts` | Modify | Bridge `session.stopChat(sessionId)`. |
| `packages/desktop/renderer/src/types/global.d.ts` | Modify | Mirror preload `session.stopChat` signature. |
| `packages/writing-core/src/llm/agent-runtime.ts` | Modify | Define `AgentRuntimeStreamCallbacks` + `stream` method on `AgentRuntime`. Add real impl that delegates to pi-runner. `MockAgentRuntime.stream` deterministic fake. |
| `packages/writing-core/src/llm/pi-runner.ts` | Modify | Add `executeStreamWithInstrumentation` paralleling `executeWithInstrumentation` (12-step contract + bus emit + degradation handling). |
| `packages/desktop/main/sessions/session-store.ts` | Modify | Add `beginPendingAssistant(input)` + `beginPendingAssistantOnly(input)` + `finalizePendingAssistant(input)`. |
| `packages/desktop/main/ipc/session-handlers.ts` | Modify | Extract `runStreamingChatTurn(args)` shared helper; migrate `appendMessage` / `regenerateLast` / `editAndResend`; add `Map<sessionId, AbortController>` + `session:stop-chat` handler. |
| `packages/desktop/renderer/src/hooks/use-session.ts` | Modify | Add `streamingSegmentsByMsgId` state + `event:chat-streaming` / `event:chat-streaming-done` listeners + `resolveVisible` helper. |
| `packages/desktop/renderer/src/components/canvas/Message.tsx` | Modify | Assistant render switches from `{content}` to per-segment loop; renders `<ThinkingBlock>` and `<TextSegment>` with cursor on last segment if `pending`. |
| `packages/desktop/renderer/src/components/canvas/ThinkingBlock.tsx` | Create | Chip header + collapsible body. `defaultExpanded` while streaming, auto-collapse on streaming→false. |
| `packages/desktop/renderer/src/components/canvas/Composer.tsx` | Modify | Send button becomes stop button when sending; `stopping` local state for "停止中..."; click → `session.stopChat(sessionId)`. |
| `packages/desktop/renderer/src/components/canvas/Thread.tsx` | Modify | Remove "思考中..." footer at lines ~71-83. |
| `packages/desktop/renderer/src/styles/globals.css` | Modify | Add `.thinking-block`, `.thinking-chip`, `.thinking-body`, `.msg-cursor`, `.msg-status-aborted`, `.msg-status-error`, `.composer-send-btn.is-streaming` rules. |
| Test files | Create/Modify | One vitest file per major unit; see test mapping per task. |

---

## Task T1: Schema + IPC contract additions (types only)

**Files:**
- Modify: `packages/desktop/shared/session.ts`
- Modify: `packages/desktop/shared/ipc-contract.ts`
- Modify: `packages/desktop/preload/index.ts`
- Modify: `packages/desktop/renderer/src/types/global.d.ts`

---

- [ ] **Step T1.1: Read existing `ChatMessage` shape first**

Read `packages/desktop/shared/session.ts` lines 1-60. Take note of current `ChatMessage` field order and `ChatMessageMetadata` shape (added in chat-retry-model-avatars).

- [ ] **Step T1.2: Add `ChatSegment` type and ChatMessage additions**

In `packages/desktop/shared/session.ts`, add the type export and amend `ChatMessage`:

```ts
export type ChatSegment =
  | { kind: 'text';     text: string }
  | { kind: 'thinking'; text: string }

export interface ChatMessage {
  // ... existing fields preserved unchanged (id, role, content, createdAt, tokens, cost, metadata) ...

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
```

- [ ] **Step T1.3: Update `event:chat-streaming` payload + add new events/IPC**

In `packages/desktop/shared/ipc-contract.ts`, find the `'event:chat-streaming':` reserved slot (around line 660). Replace its payload and add the two new entries adjacent:

```ts
'event:chat-streaming': {
  sessionId: string
  messageId: string
  kind: 'text' | 'thinking'
  delta: string
}
'event:chat-streaming-done': {
  sessionId: string
  messageId: string
  ok: boolean
  error?: string   // 'aborted' on user stop; LLM error message on failure
}
```

Add to `IpcRequest`:

```ts
'session:stop-chat': { sessionId: string }
```

Add to `IpcResponse`:

```ts
'session:stop-chat': { ok: boolean; reason?: 'no-active-stream' }
```

- [ ] **Step T1.4: Add preload bridge for stop**

In `packages/desktop/preload/index.ts`, find the `session` object (with `appendMessage`, `regenerateLast`, etc.) and add:

```ts
stopChat: (sessionId: string): Promise<IpcResponse['session:stop-chat']> =>
  ipcRenderer.invoke('session:stop-chat', { sessionId } satisfies IpcRequest['session:stop-chat']),
```

- [ ] **Step T1.5: Mirror in renderer global.d.ts**

In `packages/desktop/renderer/src/types/global.d.ts`, find the `session:` block of the `MusesApi` interface and add:

```ts
stopChat: (sessionId: string) => Promise<{ ok: boolean; reason?: 'no-active-stream' }>
```

- [ ] **Step T1.6: Typecheck**

Run: `pnpm --filter @muses/desktop typecheck`
Expected: PASS — no consumer references the new fields yet, so type-only additions are non-breaking.

- [ ] **Step T1.7: Commit**

```bash
git add packages/desktop/shared/session.ts packages/desktop/shared/ipc-contract.ts packages/desktop/preload/index.ts packages/desktop/renderer/src/types/global.d.ts
git commit -m "P5-3 T1: ChatSegment + pending/aborted/error fields + chat-streaming-done + session:stop-chat IPC contract"
```

---

## Task T2: AgentRuntime.stream interface + Mock implementation

> **Revised after first T2 dispatch BLOCKED.** Existing `MockAgentRuntime` lives in `packages/writing-core/src/llm/pi-mock.ts` (not `agent-runtime.ts`) and uses a **responder-based** pattern (`onAgent(name, responder)` + `setDefault(responder)`), not a queue/`enqueue`. 6 callers depend on this shape: `pipeline.test.ts`, `pi-mock.test.ts`, `writing-agents/src/test-runtime.ts`, `writing-agents/src/foundation-reviewer.test.ts`, `omo-adapter/src/session/session-store.ts`, `desktop/main/pipeline-host.test-utils.ts`. Must NOT break them. This T2 revision adds streaming additively on top of the responder pattern.
>
> Additional fact corrections vs the original T2 draft: `AgentRuntimeRequest.agent` (not `agentLabel`), `route: { matched, provider, model, temperature }` (with `matched` boolean), `AgentRuntimeResult` has `{ content, sessionId, tokens?, cost? }` and NO `thinking` field (thinking flows via callbacks only — segments are reconstructed on the consumer side).

**Files:**
- Modify: `packages/writing-core/src/llm/agent-runtime.ts` (add `AgentRuntimeStreamCallbacks` + interface method + production stub)
- Modify: `packages/writing-core/src/llm/pi-mock.ts` (add stream responder map + `stream()` with fallback)
- Modify: `packages/writing-core/src/llm/pi-mock.test.ts` (new test cases)

---

- [ ] **Step T2.1: Read current AgentRuntime interface + Mock**

Read in order:
- `packages/writing-core/src/llm/agent-runtime.ts` — note stub comment near line 19; note actual `AgentRuntimeRequest` shape (`agent`, `stage`, `bookId`, `messages`, `route`, `reasoningEffort?`, `signal?`, `sessionId?`, etc.); note actual `AgentRuntimeResult` shape (`content`, `sessionId`, `tokens?`, `cost?` — NO `thinking`).
- `packages/writing-core/src/llm/pi-mock.ts` — note `MockAgentRuntime` is here with `responders: Map<AgentName|'chat', AgentResponder>` + `defaultResponder`. `onAgent`/`setDefault`/`execute` are the existing API.
- `packages/writing-core/src/llm/pi-mock.test.ts` — note existing test style: uses `makeReq` helper, `route: { matched: true, provider: 'p1', model: 'm', temperature: 0 }`.

- [ ] **Step T2.2: Write failing tests in pi-mock.test.ts**

In `packages/writing-core/src/llm/pi-mock.test.ts`, append after the existing `MockAgentRuntime` describe block:

```ts
describe('MockAgentRuntime.stream', () => {
  it('uses stream responder to emit text deltas in order then resolves', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async (_req, callbacks) => {
      callbacks.onTextDelta?.('Hello')
      callbacks.onTextDelta?.(' world')
      return { content: 'Hello world', sessionId: 'sess-x', tokens: { prompt: 5, completion: 2 } }
    })
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['Hello', ' world'])
    expect(result.content).toBe('Hello world')
    expect(result.tokens).toEqual({ prompt: 5, completion: 2 })
  })

  it('interleaves text and thinking deltas in responder-emitted order', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async (_req, callbacks) => {
      callbacks.onThinkingDelta?.('analyzing')
      callbacks.onTextDelta?.('answer ')
      callbacks.onThinkingDelta?.(' more')
      callbacks.onTextDelta?.('42')
      return { content: 'answer 42', sessionId: 'sess-x' }
    })
    const calls: string[] = []
    await m.stream(makeReq('chat'), {
      onTextDelta: (d) => calls.push(`text:${d}`),
      onThinkingDelta: (d) => calls.push(`thinking:${d}`),
    })
    expect(calls).toEqual([
      'thinking:analyzing',
      'text:answer ',
      'thinking: more',
      'text:42',
    ])
  })

  it('falls back to non-stream responder, emitting whole content as one text delta', async () => {
    const m = new MockAgentRuntime()
    m.setDefault(() => ({ content: 'fallback-content', sessionId: 'sess-d' }))
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['fallback-content'])
    expect(result.content).toBe('fallback-content')
  })

  it('onAgentStream registers per-agent stream responder', async () => {
    const m = new MockAgentRuntime()
    m.onAgentStream('chat', async (_req, callbacks) => {
      callbacks.onTextDelta?.('chat-stream-reply')
      return { content: 'chat-stream-reply', sessionId: 'sess-c' }
    })
    const seen: string[] = []
    const result = await m.stream(makeReq('chat'), {
      onTextDelta: (d) => seen.push(d),
    })
    expect(seen).toEqual(['chat-stream-reply'])
    expect(result.content).toBe('chat-stream-reply')
  })

  it('unregistered agent + no default stream + no fallback responder → throws clear error', async () => {
    const m = new MockAgentRuntime()
    await expect(m.stream(makeReq('writer'), {})).rejects.toThrow(
      /MockAgentRuntime: no stream responder for agent='writer' and no fallback non-stream responder/,
    )
  })

  it('throws AbortError when signal is aborted before stream() is invoked', async () => {
    const m = new MockAgentRuntime()
    m.setDefaultStream(async () => ({ content: 'never', sessionId: 'sess-x' }))
    const controller = new AbortController()
    controller.abort()
    const req = { ...makeReq('chat'), signal: controller.signal }
    await expect(m.stream(req, {})).rejects.toMatchObject({ name: 'AbortError' })
  })
})
```

- [ ] **Step T2.3: Run failing test**

Run: `pnpm --filter @muses/writing-core test -- pi-mock`
Expected: FAIL — `m.stream is not a function` or `m.setDefaultStream is not a function`.

- [ ] **Step T2.4: Extend `AgentRuntime` interface in agent-runtime.ts**

In `packages/writing-core/src/llm/agent-runtime.ts`:

Add the callbacks type (exported, before the interface):

```ts
export interface AgentRuntimeStreamCallbacks {
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
}
```

Extend the `AgentRuntime` interface to require `stream`. **Remove** the `// P5-3 will add:` comment:

```ts
export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  /** Streaming variant. Callbacks fire in event arrival order. Resolves with the
   * same shape as execute() when stream completes naturally; throws AbortError
   * when signal aborted; throws underlying error on LLM failure. */
  stream(req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult>
}
```

Add a placeholder `stream` to `PiAiAgentRuntime` so the production class still satisfies the interface. T3 replaces this with the real impl:

```ts
async stream(_req: AgentRuntimeRequest, _callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult> {
  throw new Error('PiAiAgentRuntime.stream not yet implemented (T3 fills this in)')
}
```

- [ ] **Step T2.5: Implement stream on MockAgentRuntime in pi-mock.ts**

In `packages/writing-core/src/llm/pi-mock.ts`:

1. Update the import to include the new callbacks type:

```ts
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from './agent-runtime.js'
```

2. Add the stream responder type (exported, alongside `AgentResponder`):

```ts
export type AgentStreamResponder = (
  req: AgentRuntimeRequest,
  callbacks: AgentRuntimeStreamCallbacks,
) => Promise<AgentRuntimeResult> | AgentRuntimeResult
```

3. In `MockAgentRuntime`, add stream responder map fields (after the existing two responder fields):

```ts
private readonly streamResponders = new Map<AgentName | 'chat', AgentStreamResponder>()
private defaultStreamResponder?: AgentStreamResponder
```

4. Add registration methods (after the existing `onAgent` and `setDefault`):

```ts
onAgentStream(name: AgentName | 'chat', responder: AgentStreamResponder): this {
  this.streamResponders.set(name, responder)
  return this
}

setDefaultStream(responder: AgentStreamResponder): this {
  this.defaultStreamResponder = responder
  return this
}
```

5. Add the `stream` method (after the existing `execute`):

```ts
async stream(
  req: AgentRuntimeRequest,
  callbacks: AgentRuntimeStreamCallbacks,
): Promise<AgentRuntimeResult> {
  if (req.signal?.aborted) {
    const err = new Error('aborted')
    err.name = 'AbortError'
    throw err
  }
  const streamResponder = this.streamResponders.get(req.agent) ?? this.defaultStreamResponder
  if (streamResponder) {
    return streamResponder(req, callbacks)
  }
  // Fallback: use the non-stream responder; emit the whole final content as
  // one text_delta so consumers exercising only the streaming path still see
  // it arrive via callbacks.
  const responder = this.responders.get(req.agent) ?? this.defaultResponder
  if (!responder) {
    throw new Error(
      `MockAgentRuntime: no stream responder for agent='${req.agent}' and no fallback non-stream responder either`,
    )
  }
  const result = await responder(req)
  callbacks.onTextDelta?.(result.content)
  return result
}
```

- [ ] **Step T2.6: Run test, verify pass**

Run: `pnpm --filter @muses/writing-core test -- pi-mock`
Expected: PASS — 6 new stream tests + 4 existing execute tests = 10 tests, all green.

Then verify nothing downstream broke:

Run: `pnpm --filter @muses/writing-core test`
Expected: ALL PASS.

Run: `pnpm --filter @muses/writing-agents test`
Expected: ALL PASS.

- [ ] **Step T2.7: Commit**

```bash
git add packages/writing-core/src/llm/agent-runtime.ts packages/writing-core/src/llm/pi-mock.ts packages/writing-core/src/llm/pi-mock.test.ts
git commit -m "P5-3 T2: AgentRuntime.stream interface + MockAgentRuntime.stream impl with responder fallback"
```

---

## Task T3: pi-runner `executeStreamWithInstrumentation`

**Files:**
- Modify: `packages/writing-core/src/llm/pi-runner.ts`
- Modify: `packages/writing-core/src/llm/pi-runner.test.ts`

---

- [ ] **Step T3.1: Read pi-runner.executeWithInstrumentation + its 12-step contract**

Read `packages/writing-core/src/llm/pi-runner.ts` start to end. Note `executeWithInstrumentation` structure: bus.emit('llm-call-start') → call pi.complete() → bus.emit('llm-call-end' or 'llm-call-failed') → degradation/silent-failure detection → return result. The new streaming variant mirrors this structure, but iterates pi.stream() events instead.

Also note pi-ai stream API (read `node_modules/@earendil-works/pi-ai/dist/index.d.ts` for type signatures, especially the event union returned by `pi.stream(...)`). The relevant event types are `text_delta` (carrying `.text`), `thinking_delta` (carrying `.text`), `message_stop` (carrying final `usage` info), and any error event type.

- [ ] **Step T3.2: Write failing test**

In `packages/writing-core/src/llm/pi-runner.test.ts`, append a describe block:

```ts
describe('executeStreamWithInstrumentation', () => {
  it('emits text and thinking deltas in event order and returns final usage', async () => {
    const bus = new MockEventBus()
    // Mock the pi-ai stream call: return an async iterable that yields fake events
    const fakeStream = async function* () {
      yield { type: 'thinking_delta', delta: 'analyzing' } as const
      yield { type: 'text_delta', delta: 'Hi' } as const
      yield { type: 'text_delta', delta: ' world' } as const
      yield { type: 'message_stop', usage: { input_tokens: 5, output_tokens: 3, cache_read_tokens: 0, cost: { total: 0.0001 } } } as const
    }
    const fakeModel = { /* stub */ } as any
    vi.spyOn(piAi as any, 'stream').mockImplementation((_model: unknown, _ctx: unknown, _opts: unknown) => fakeStream())
    const seenText: string[] = []
    const seenThink: string[] = []

    const result = await executeStreamWithInstrumentation({
      model: fakeModel,
      context: { messages: [{ role: 'user', content: 'hi' }] } as any,
      bus,
      agentLabel: 'test-agent',
      callbacks: {
        onTextDelta: (d) => seenText.push(d),
        onThinkingDelta: (d) => seenThink.push(d),
      },
    })

    expect(seenText).toEqual(['Hi', ' world'])
    expect(seenThink).toEqual(['analyzing'])
    expect(result.text).toBe('Hi world')
    expect(result.thinking).toBe('analyzing')
    expect(result.tokens).toEqual({ prompt: 5, completion: 3 })
    expect(result.cost).toBe(0.0001)
    const startEv = bus.events.find((e) => e.kind === 'llm-call-start')
    const endEv = bus.events.find((e) => e.kind === 'llm-call-end')
    expect(startEv).toBeDefined()
    expect(endEv).toBeDefined()
  })

  it('throws AbortError when signal aborts mid-stream', async () => {
    const bus = new MockEventBus()
    const fakeStream = async function* () {
      yield { type: 'text_delta', delta: 'partial' } as const
      // never reaches next yield because abort fires in callback
      yield { type: 'text_delta', delta: 'never' } as const
    }
    vi.spyOn(piAi as any, 'stream').mockImplementation(() => fakeStream())
    const controller = new AbortController()
    await expect(
      executeStreamWithInstrumentation({
        model: {} as any,
        context: { messages: [] } as any,
        bus,
        agentLabel: 'test',
        signal: controller.signal,
        callbacks: {
          onTextDelta: (d) => { if (d === 'partial') controller.abort() },
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('throws underlying error when pi-ai stream throws and emits llm-call-failed', async () => {
    const bus = new MockEventBus()
    vi.spyOn(piAi as any, 'stream').mockImplementation(() => {
      throw new Error('pi-ai network failure')
    })
    await expect(
      executeStreamWithInstrumentation({
        model: {} as any,
        context: { messages: [] } as any,
        bus,
        agentLabel: 'test',
        callbacks: {},
      }),
    ).rejects.toThrow('pi-ai network failure')
    const failedEv = bus.events.find((e) => e.kind === 'llm-call-failed')
    expect(failedEv).toBeDefined()
  })

  it('treats empty content + empty thinking as silent-failure degradation', async () => {
    const bus = new MockEventBus()
    const fakeStream = async function* () {
      yield { type: 'message_stop', usage: { input_tokens: 1, output_tokens: 0, cache_read_tokens: 0 } } as const
    }
    vi.spyOn(piAi as any, 'stream').mockImplementation(() => fakeStream())
    const result = await executeStreamWithInstrumentation({
      model: {} as any,
      context: { messages: [] } as any,
      bus,
      agentLabel: 'test',
      callbacks: {},
    })
    expect(result.text).toBe('')
    const failedEv = bus.events.find((e) => e.kind === 'llm-call-failed')
    expect(failedEv).toBeDefined()  // silent-failure detection emits failure event
  })
})
```

(`MockEventBus`, `piAi` import, `vi` import etc. — match the existing pattern in this test file.)

- [ ] **Step T3.3: Run failing test**

Run: `pnpm --filter @muses/writing-core test -- pi-runner`
Expected: FAIL — `executeStreamWithInstrumentation is not exported`.

- [ ] **Step T3.4: Implement `executeStreamWithInstrumentation`**

In `packages/writing-core/src/llm/pi-runner.ts`, add the new exported function paralleling `executeWithInstrumentation`:

```ts
export interface ExecuteStreamArgs {
  model: PiAiModelHandle
  context: PiAiContext
  bus: EventBus
  agentLabel: string
  signal?: AbortSignal
  callbacks: { onTextDelta?: (d: string) => void; onThinkingDelta?: (d: string) => void }
}

export interface ExecuteStreamResult {
  text: string
  thinking: string
  tokens: { prompt: number; completion: number }
  cost?: number
  llmCallDetail: LlmCallEventDetail
}

export async function executeStreamWithInstrumentation(args: ExecuteStreamArgs): Promise<ExecuteStreamResult> {
  const { model, context, bus, agentLabel, signal, callbacks } = args
  const startedAt = Date.now()
  bus.emit({ kind: 'llm-call-start', agentLabel, startedAt })

  let text = ''
  let thinking = ''
  let tokens = { prompt: 0, completion: 0 }
  let cost: number | undefined

  try {
    const stream = piAi.stream(model, context, signal ? { signal } : {})
    for await (const event of stream) {
      if (signal?.aborted) {
        const err = new Error('aborted') as Error & { name: string }
        err.name = 'AbortError'
        throw err
      }
      switch (event.type) {
        case 'text_delta': {
          const delta = (event as { delta: string }).delta
          text += delta
          callbacks.onTextDelta?.(delta)
          break
        }
        case 'thinking_delta': {
          const delta = (event as { delta: string }).delta
          thinking += delta
          callbacks.onThinkingDelta?.(delta)
          break
        }
        case 'message_stop': {
          const usage = (event as { usage?: { input_tokens?: number; output_tokens?: number; cost?: { total?: number } } }).usage
          tokens = {
            prompt: usage?.input_tokens ?? 0,
            completion: usage?.output_tokens ?? 0,
          }
          cost = usage?.cost?.total
          break
        }
        default:
          // unknown event type — ignore (forward-compat)
          break
      }
    }
  } catch (e) {
    const finishedAt = Date.now()
    const message = e instanceof Error ? e.message : String(e)
    bus.emit({
      kind: 'llm-call-failed',
      agentLabel,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      error: message,
    })
    throw e
  }

  const finishedAt = Date.now()
  const isSilentFailure = text.length === 0 && thinking.length === 0
  if (isSilentFailure) {
    bus.emit({
      kind: 'llm-call-failed',
      agentLabel,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      error: 'silent-failure: empty text and thinking',
    })
  } else {
    bus.emit({
      kind: 'llm-call-end',
      agentLabel,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      tokens,
      cost,
    })
  }

  const llmCallDetail: LlmCallEventDetail = {
    agentLabel,
    durationMs: finishedAt - startedAt,
    tokens,
    cost,
  }
  return { text, thinking, tokens, cost, llmCallDetail }
}
```

(Adapt field names — `LlmCallEventDetail` etc. — to the existing types in this module.)

- [ ] **Step T3.5: Run tests, verify pass**

Run: `pnpm --filter @muses/writing-core test -- pi-runner`
Expected: PASS — 4 new test cases plus existing.

- [ ] **Step T3.6: Wire AgentRuntime.stream to executeStreamWithInstrumentation**

Open `packages/writing-core/src/llm/agent-runtime.ts`. Find the real (non-Mock) `AgentRuntime` impl (probably `PiAgentRuntime` or constructed inside `buildAgentRuntime(bus)`). Add the `stream` method:

```ts
async stream(req: AgentRuntimeRequest, callbacks: AgentRuntimeStreamCallbacks): Promise<AgentRuntimeResult> {
  const model = getModelHandle(req.route)  // existing helper
  const context = buildPiContext(req)       // existing helper
  const r = await executeStreamWithInstrumentation({
    model, context, bus: this.bus,
    agentLabel: req.agentLabel,
    signal: req.signal,
    callbacks,
  })
  return {
    content: r.text,
    thinking: r.thinking,
    tokens: r.tokens,
    cost: r.cost,
    llmCallDetail: r.llmCallDetail,
  }
}
```

(If the existing `execute` method has slight differences in shape, mirror exactly; `content` ↔ `text` mapping is the only nuance.)

- [ ] **Step T3.7: Typecheck**

Run: `pnpm --filter @muses/writing-core typecheck`
Expected: PASS.

- [ ] **Step T3.8: Commit**

```bash
git add packages/writing-core/src/llm/pi-runner.ts packages/writing-core/src/llm/pi-runner.test.ts packages/writing-core/src/llm/agent-runtime.ts
git commit -m "P5-3 T3: pi-runner executeStreamWithInstrumentation + AgentRuntime.stream wiring with 12-step contract"
```

---

## Task T4: session-store `beginPendingAssistant` + `finalizePendingAssistant`

**Files:**
- Modify: `packages/desktop/main/sessions/session-store.ts`
- Modify: `packages/desktop/main/sessions/session-store.test.ts`

---

- [ ] **Step T4.1: Read current `appendMessages` + `appendAssistantOnly`**

Read `packages/desktop/main/sessions/session-store.ts`. Pay attention to: (a) how `appendMessages` writes user + assistant atomically with versionGroupId; (b) how it computes new `updatedAt`; (c) how it persists to scratch JSON vs book directory; (d) which callback / event fires on store change.

- [ ] **Step T4.2: Write failing test for `beginPendingAssistant` atomicity**

In `packages/desktop/main/sessions/session-store.test.ts`, append:

```ts
describe('beginPendingAssistant', () => {
  it('atomically writes user message + pending assistant placeholder; returns both ids', async () => {
    const store = await createStore()  // existing helper; uses scratch scope by default
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { userMsgId, assistantMsgId } = store.beginPendingAssistant({
      id: session.id,
      scope: 'scratch',
      userText: '你好',
      userMetadata: { modelOverride: 'p:m' },
    })
    expect(userMsgId).toBeTruthy()
    expect(assistantMsgId).toBeTruthy()
    const after = store.getSession(session.id)
    expect(after.messages).toHaveLength(2)
    expect(after.messages[0]).toMatchObject({
      id: userMsgId, role: 'user', content: '你好',
      metadata: { modelOverride: 'p:m' },
    })
    expect(after.messages[1]).toMatchObject({
      id: assistantMsgId, role: 'assistant', content: '', pending: true,
    })
    expect(after.messages[1].segments).toEqual([])
  })
})

describe('finalizePendingAssistant', () => {
  it('replaces pending placeholder content/segments and clears pending flag on OK outcome', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [
        { kind: 'thinking', text: 'reasoning' },
        { kind: 'text', text: 'answer' },
      ],
      tokens: { prompt: 1, completion: 2 },
      cost: 0.0001,
      assistantMetadata: { respondedModel: 'p:m' },
      outcome: { kind: 'ok' },
    })
    const after = store.getSession(session.id)
    const msg = after.messages[1]
    expect(msg.pending).toBe(false)
    expect(msg.aborted).toBeUndefined()
    expect(msg.error).toBeUndefined()
    expect(msg.content).toBe('answer')  // derived from text segments
    expect(msg.segments).toEqual([
      { kind: 'thinking', text: 'reasoning' },
      { kind: 'text', text: 'answer' },
    ])
    expect(msg.tokens).toEqual({ prompt: 1, completion: 2 })
    expect(msg.cost).toBe(0.0001)
    expect(msg.metadata?.respondedModel).toBe('p:m')
  })

  it('marks aborted=true on aborted outcome, preserving partial segments', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'partial...' }],
      outcome: { kind: 'aborted' },
    })
    const msg = store.getSession(session.id).messages[1]
    expect(msg.aborted).toBe(true)
    expect(msg.pending).toBe(false)
    expect(msg.content).toBe('partial...')
  })

  it('marks error=msg on error outcome', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [],
      outcome: { kind: 'error', message: 'rate limited' },
    })
    const msg = store.getSession(session.id).messages[1]
    expect(msg.error).toBe('rate limited')
    expect(msg.pending).toBe(false)
  })

  it('beginPendingAssistantOnly writes only assistant pending (used by regenerate/edit paths)', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    // seed an existing message pair
    store.appendMessages({ id: session.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const before = store.getSession(session.id).messages.length
    const { assistantMsgId } = store.beginPendingAssistantOnly({
      id: session.id, scope: 'scratch',
    })
    const after = store.getSession(session.id)
    expect(after.messages.length).toBe(before + 1)
    const tail = after.messages[after.messages.length - 1]
    expect(tail.id).toBe(assistantMsgId)
    expect(tail.role).toBe('assistant')
    expect(tail.pending).toBe(true)
  })
})
```

- [ ] **Step T4.3: Run failing test**

Run: `pnpm --filter @muses/desktop test -- session-store`
Expected: FAIL — methods not implemented.

- [ ] **Step T4.4: Implement methods**

In `packages/desktop/main/sessions/session-store.ts`, add inside the SessionStore class:

```ts
beginPendingAssistant(input: {
  id: string
  scope: SessionScope
  bookRoot?: string
  userText: string
  userMetadata?: ChatMessageMetadata
  assistantId?: string
}): { userMsgId: string; assistantMsgId: string } {
  const now = new Date().toISOString()
  const userMsg: ChatMessage = {
    id: genId('msg'),
    role: 'user',
    content: input.userText,
    createdAt: now,
    ...(input.userMetadata ? { metadata: input.userMetadata } : {}),
  }
  const assistantMsg: ChatMessage = {
    id: input.assistantId ?? genId('msg'),
    role: 'assistant',
    content: '',
    createdAt: now,
    segments: [],
    pending: true,
  }
  this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
    session.messages.push(userMsg, assistantMsg)
    session.updatedAt = now
  })
  return { userMsgId: userMsg.id, assistantMsgId: assistantMsg.id }
}

beginPendingAssistantOnly(input: {
  id: string
  scope: SessionScope
  bookRoot?: string
  assistantId?: string
  versionGroupId?: string
  versionIndex?: number
}): { assistantMsgId: string } {
  const now = new Date().toISOString()
  const assistantMsg: ChatMessage = {
    id: input.assistantId ?? genId('msg'),
    role: 'assistant',
    content: '',
    createdAt: now,
    segments: [],
    pending: true,
    ...(input.versionGroupId !== undefined ? { versionGroupId: input.versionGroupId } : {}),
    ...(input.versionIndex !== undefined ? { versionIndex: input.versionIndex } : {}),
  }
  this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
    session.messages.push(assistantMsg)
    session.updatedAt = now
  })
  return { assistantMsgId: assistantMsg.id }
}

finalizePendingAssistant(input: {
  id: string
  scope: SessionScope
  bookRoot?: string
  assistantMsgId: string
  segments: ChatSegment[]
  tokens?: { prompt: number; completion: number }
  cost?: number
  llmCallDetail?: SessionEvent['detail']
  assistantMetadata?: ChatMessageMetadata
  outcome:
    | { kind: 'ok' }
    | { kind: 'aborted' }
    | { kind: 'error'; message: string }
}): void {
  const content = input.segments.filter((s) => s.kind === 'text').map((s) => s.text).join('')
  this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
    const idx = session.messages.findIndex((m) => m.id === input.assistantMsgId)
    if (idx < 0) throw new Error(`finalizePendingAssistant: msg ${input.assistantMsgId} not found`)
    const existing = session.messages[idx]
    const merged: ChatMessage = {
      ...existing,
      content,
      segments: input.segments,
      pending: false,
      ...(input.tokens ? { tokens: input.tokens } : {}),
      ...(input.cost !== undefined ? { cost: input.cost } : {}),
      ...(input.assistantMetadata
        ? { metadata: { ...(existing.metadata ?? {}), ...input.assistantMetadata } }
        : {}),
      ...(input.outcome.kind === 'aborted' ? { aborted: true } : {}),
      ...(input.outcome.kind === 'error' ? { error: input.outcome.message } : {}),
    }
    session.messages[idx] = merged
    session.updatedAt = new Date().toISOString()
    if (input.llmCallDetail) {
      session.events = session.events ?? []
      session.events.push({
        kind: 'llm-call',
        at: session.updatedAt,
        detail: input.llmCallDetail,
      } as SessionEvent)
    }
  })
}
```

(`mutateSession` is assumed pre-existing; if not, refactor `appendMessages` to share a load → mutate → write → emit helper, and use it here. `genId` is the existing id factory.)

- [ ] **Step T4.5: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- session-store`
Expected: PASS — 5 new test cases plus existing suite.

- [ ] **Step T4.6: Commit**

```bash
git add packages/desktop/main/sessions/session-store.ts packages/desktop/main/sessions/session-store.test.ts
git commit -m "P5-3 T4: session-store beginPendingAssistant + beginPendingAssistantOnly + finalizePendingAssistant with outcome state machine"
```

---

## Task T5: `runStreamingChatTurn` helper + `appendMessage` migration

**Files:**
- Modify: `packages/desktop/main/ipc/session-handlers.ts`
- Modify: `packages/desktop/main/ipc/session-handlers.test.ts`

---

- [ ] **Step T5.1: Read current `appendMessage` handler**

Read `packages/desktop/main/ipc/session-handlers.ts` focusing on the `appendMessage` handler (around line 165). Note the existing flow: resolve route via Router → modelOverride lookup → call `runtime.execute(...)` → write via `store.appendMessages(...)` → emit `event:session-updated`. The shared helper extracts steps 3-5 into a reusable function.

- [ ] **Step T5.2: Write failing test for `runStreamingChatTurn` happy path**

In `packages/desktop/main/ipc/session-handlers.test.ts`, append:

```ts
describe('runStreamingChatTurn (via session:append-message)', () => {
  it('writes pending bubble immediately, emits chat-streaming deltas, finalizes on OK', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    runtime.enqueue({
      streamEvents: [
        { kind: 'text', delta: 'Hello' },
        { kind: 'text', delta: ' world' },
      ],
      result: { content: 'Hello world', thinking: '', tokens: { prompt: 1, completion: 2 } },
    })
    const sendSpy = vi.spyOn(win.webContents, 'send')

    const handler = handlers.get('session:append-message')!
    await handler({}, { sessionId: session.id, text: 'hi', metadata: {} })

    // Verify event ordering: session-updated (with pending) → chat-streaming × 2 → chat-streaming-done → session-updated (final)
    const events = sendSpy.mock.calls.map((c) => c[0])
    expect(events.filter((e) => e === 'event:chat-streaming').length).toBe(2)
    expect(events).toContain('event:chat-streaming-done')

    const final = store.getSession(session.id)
    const assistantMsg = final.messages[1]
    expect(assistantMsg.pending).toBe(false)
    expect(assistantMsg.content).toBe('Hello world')
  })

  it('emits chat-streaming with kind=text and kind=thinking', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    runtime.enqueue({
      streamEvents: [
        { kind: 'thinking', delta: 'thinking...' },
        { kind: 'text', delta: 'answer' },
      ],
      result: { content: 'answer', thinking: 'thinking...', tokens: { prompt: 1, completion: 2 } },
    })
    const sendSpy = vi.spyOn(win.webContents, 'send')
    await handlers.get('session:append-message')!({}, { sessionId: session.id, text: 'q' })

    const streamingPayloads = sendSpy.mock.calls
      .filter((c) => c[0] === 'event:chat-streaming')
      .map((c) => c[1])
    expect(streamingPayloads).toEqual([
      expect.objectContaining({ sessionId: session.id, kind: 'thinking', delta: 'thinking...' }),
      expect.objectContaining({ sessionId: session.id, kind: 'text', delta: 'answer' }),
    ])
  })

  it('finalizes with error outcome when runtime.stream throws', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    runtime.enqueueError(new Error('LLM down'))
    const sendSpy = vi.spyOn(win.webContents, 'send')
    await handlers.get('session:append-message')!({}, { sessionId: session.id, text: 'q' })

    const final = store.getSession(session.id)
    const msg = final.messages[1]
    expect(msg.pending).toBe(false)
    expect(msg.error).toBe('LLM down')

    const done = sendSpy.mock.calls.find((c) => c[0] === 'event:chat-streaming-done')
    expect(done?.[1]).toMatchObject({ ok: false, error: 'LLM down' })
  })
})
```

(`wireFreshHandlers` is assumed to mock runtime/store/win. Extend it if needed; the existing test suite likely already has a fixture for this.)

- [ ] **Step T5.3: Run failing test**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: FAIL — handler still uses `runtime.execute`, not the new shape.

- [ ] **Step T5.4: Extract `runStreamingChatTurn` helper + migrate `session:append-message`**

In `packages/desktop/main/ipc/session-handlers.ts`, add module-level state:

```ts
const activeStreams = new Map<string, AbortController>()
```

Add the shared helper (place above the `wireSessionHandlers` function or as a class method depending on existing pattern):

```ts
interface RunStreamingChatTurnArgs {
  sessionId: string
  scope: SessionScope
  bookRoot?: string
  userText: string             // empty string skipped if newUserMessage=false
  userMetadata?: ChatMessageMetadata
  newUserMessage: boolean      // true: write user+assistant; false: assistant only (regenerate/edit)
  history: ChatMessage[]
  route: ResolvedRoute
  reasoningLevel?: ReasoningEffort
  respondedModelKey: ModelOverrideKey
  versionGroupId?: string      // for regenerate/edit paths
  versionIndex?: number
  win: BrowserWindow
  store: SessionStore
  runtime: AgentRuntime
}

async function runStreamingChatTurn(args: RunStreamingChatTurnArgs): Promise<void> {
  const { sessionId, win, store, runtime } = args
  const { assistantMsgId } = args.newUserMessage
    ? store.beginPendingAssistant({
        id: sessionId, scope: args.scope, bookRoot: args.bookRoot,
        userText: args.userText, userMetadata: args.userMetadata,
      })
    : store.beginPendingAssistantOnly({
        id: sessionId, scope: args.scope, bookRoot: args.bookRoot,
        versionGroupId: args.versionGroupId, versionIndex: args.versionIndex,
      })

  win.webContents.send('event:session-updated', { id: sessionId, ref: store.getSessionRef(sessionId) })

  const segments: ChatSegment[] = []
  let lastKind: 'text' | 'thinking' | null = null
  const append = (kind: 'text' | 'thinking', delta: string) => {
    if (lastKind === kind) {
      segments[segments.length - 1].text += delta
    } else {
      segments.push({ kind, text: delta })
      lastKind = kind
    }
    win.webContents.send('event:chat-streaming', { sessionId, messageId: assistantMsgId, kind, delta })
  }

  const abortController = new AbortController()
  activeStreams.set(sessionId, abortController)
  try {
    const result = await runtime.stream(
      {
        messages: args.history,
        route: args.route,
        reasoningLevel: args.reasoningLevel,
        signal: abortController.signal,
        agentLabel: 'chat',
      },
      {
        onTextDelta: (d) => append('text', d),
        onThinkingDelta: (d) => append('thinking', d),
      },
    )
    store.finalizePendingAssistant({
      id: sessionId, scope: args.scope, bookRoot: args.bookRoot,
      assistantMsgId,
      segments,
      tokens: result.tokens,
      cost: result.cost,
      llmCallDetail: result.llmCallDetail,
      assistantMetadata: { respondedModel: args.respondedModelKey },
      outcome: { kind: 'ok' },
    })
    win.webContents.send('event:chat-streaming-done', { sessionId, messageId: assistantMsgId, ok: true })
  } catch (e) {
    const isAbort = e instanceof Error && e.name === 'AbortError'
    const errorMsg = e instanceof Error ? e.message : String(e)
    store.finalizePendingAssistant({
      id: sessionId, scope: args.scope, bookRoot: args.bookRoot,
      assistantMsgId,
      segments,
      outcome: isAbort ? { kind: 'aborted' } : { kind: 'error', message: errorMsg },
    })
    win.webContents.send('event:chat-streaming-done', {
      sessionId, messageId: assistantMsgId,
      ok: false,
      error: isAbort ? 'aborted' : errorMsg,
    })
  } finally {
    activeStreams.delete(sessionId)
    win.webContents.send('event:session-updated', { id: sessionId, ref: store.getSessionRef(sessionId) })
  }
}
```

In the `session:append-message` handler, replace the existing `runtime.execute(...)` + `store.appendMessages(...)` block with a `runStreamingChatTurn` call:

```ts
ipcMain.handle('session:append-message', async (_e, input: IpcRequest['session:append-message']) => {
  const session = store.getSession(input.sessionId)
  if (!session) return { ok: false, error: 'session not found' }
  const route = resolveRoute(session, providerStore, input.metadata)
  const reasoningLevel = input.metadata?.reasoningLevel
  const respondedModelKey = `${route.provider}:${route.model}` as ModelOverrideKey
  const history = buildHistory(session.messages, route, 20)  // existing helper

  await runStreamingChatTurn({
    sessionId: input.sessionId,
    scope: session.scope,
    bookRoot: session.bookRoot,
    userText: input.text,
    userMetadata: input.metadata,
    newUserMessage: true,
    history,
    route,
    reasoningLevel,
    respondedModelKey,
    win, store, runtime,
  })
  return { ok: true }
})
```

(Adapt `resolveRoute`, `buildHistory`, `route.provider`, etc. to the existing names in `session-handlers.ts` — most likely they exist as local helpers; keep their wiring identical to current `appendMessage`.)

- [ ] **Step T5.5: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: PASS — 3 new tests plus existing suite. Existing `appendMessage` tests may need updating to expect new event ordering (begin-pending → deltas → done → final session-updated).

- [ ] **Step T5.6: Update any existing appendMessage test assertions that broke**

Re-run the test; if existing tests fail because they asserted "single session-updated emit" or "no chat-streaming events", update them to match the new flow.

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: PASS — all tests including pre-existing.

- [ ] **Step T5.7: Commit**

```bash
git add packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.test.ts
git commit -m "P5-3 T5: runStreamingChatTurn helper + appendMessage migration with text/thinking delta streaming"
```

---

## Task T6: `regenerateLast` + `editAndResend` migration

**Files:**
- Modify: `packages/desktop/main/ipc/session-handlers.ts`
- Modify: `packages/desktop/main/ipc/session-handlers.test.ts`

---

- [ ] **Step T6.1: Read current `regenerateLast` and `editAndResend` handlers**

Read both handlers in `packages/desktop/main/ipc/session-handlers.ts`. Confirm: `regenerateLast` re-uses the last user message; `editAndResend` truncates trailing messages then writes a new user message with edited text + metadata then expects assistant reply. Both currently call `runtime.execute(...)` + `store.appendAssistantOnly(...)` or similar.

- [ ] **Step T6.2: Write failing tests for both migrated paths**

In `session-handlers.test.ts`, append:

```ts
describe('session:regenerate-last (streaming)', () => {
  it('writes assistant pending placeholder, streams, finalizes with versionGroupId preserved', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    store.appendMessages({ id: session.id, scope: 'scratch', userText: 'q', assistantText: 'old-answer' })
    runtime.enqueue({
      streamEvents: [{ kind: 'text', delta: 'new-answer' }],
      result: { content: 'new-answer', thinking: '', tokens: { prompt: 1, completion: 1 } },
    })
    const sendSpy = vi.spyOn(win.webContents, 'send')
    await handlers.get('session:regenerate-last')!({}, { sessionId: session.id })

    const after = store.getSession(session.id)
    // expect 3 messages: user, old-assistant, new-assistant
    expect(after.messages).toHaveLength(3)
    expect(after.messages[2]).toMatchObject({
      role: 'assistant', content: 'new-answer', pending: false,
    })
    expect(sendSpy.mock.calls.some((c) => c[0] === 'event:chat-streaming')).toBe(true)
    expect(sendSpy.mock.calls.some((c) => c[0] === 'event:chat-streaming-done')).toBe(true)
  })
})

describe('session:edit-and-resend (streaming)', () => {
  it('truncates trailing, writes new user + pending assistant, streams new response', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    store.appendMessages({ id: session.id, scope: 'scratch', userText: 'q1', assistantText: 'a1' })
    const userMsgId = store.getSession(session.id).messages[0].id
    runtime.enqueue({
      streamEvents: [{ kind: 'text', delta: 'edited-answer' }],
      result: { content: 'edited-answer', thinking: '', tokens: { prompt: 1, completion: 1 } },
    })
    const sendSpy = vi.spyOn(win.webContents, 'send')
    await handlers.get('session:edit-and-resend')!({}, {
      sessionId: session.id, messageId: userMsgId, newText: 'q1-edited', metadata: { modelOverride: 'p:m' },
    })

    const after = store.getSession(session.id)
    expect(after.messages).toHaveLength(2)
    expect(after.messages[0]).toMatchObject({ role: 'user', content: 'q1-edited' })
    expect(after.messages[1]).toMatchObject({ role: 'assistant', content: 'edited-answer', pending: false })
    expect(sendSpy.mock.calls.some((c) => c[0] === 'event:chat-streaming')).toBe(true)
  })
})
```

- [ ] **Step T6.3: Run failing test**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: FAIL — handlers still on old non-streaming path.

- [ ] **Step T6.4: Migrate `session:regenerate-last`**

Replace its body. Skeleton:

```ts
ipcMain.handle('session:regenerate-last', async (_e, input: IpcRequest['session:regenerate-last']) => {
  const session = store.getSession(input.sessionId)
  if (!session) return { ok: false, error: 'session not found' }
  const lastUser = findLastUserMessage(session.messages)  // existing helper
  if (!lastUser) return { ok: false, error: 'no user message to regenerate from' }
  const route = resolveRoute(session, providerStore, lastUser.metadata)
  const reasoningLevel = lastUser.metadata?.reasoningLevel
  const respondedModelKey = `${route.provider}:${route.model}` as ModelOverrideKey
  const history = buildHistory(session.messages, route, 20)
  // Optionally: compute next versionGroupId/versionIndex if existing assistant message has versioning
  const lastAssistant = session.messages.findLast?.((m) => m.role === 'assistant')
  const versionGroupId = lastAssistant?.versionGroupId
  const versionIndex = lastAssistant ? (lastAssistant.versionIndex ?? 0) + 1 : undefined

  await runStreamingChatTurn({
    sessionId: input.sessionId,
    scope: session.scope,
    bookRoot: session.bookRoot,
    userText: '',
    newUserMessage: false,
    history,
    route, reasoningLevel, respondedModelKey,
    versionGroupId, versionIndex,
    win, store, runtime,
  })
  return { ok: true }
})
```

- [ ] **Step T6.5: Migrate `session:edit-and-resend`**

The edit path needs to: (1) truncate trailing messages after the edited user message, (2) replace that user message's content with `newText` + `metadata`, (3) then call `runStreamingChatTurn` with `newUserMessage: false` (the user message is already in place). Skeleton:

```ts
ipcMain.handle('session:edit-and-resend', async (_e, input: IpcRequest['session:edit-and-resend']) => {
  const session = store.getSession(input.sessionId)
  if (!session) return { ok: false, error: 'session not found' }
  const editIdx = session.messages.findIndex((m) => m.id === input.messageId)
  if (editIdx < 0 || session.messages[editIdx].role !== 'user') {
    return { ok: false, error: 'message not found or not a user message' }
  }
  // Truncate trailing + replace edited message in place
  store.truncateAfterAndReplace({
    id: input.sessionId, scope: session.scope, bookRoot: session.bookRoot,
    editIdx, newContent: input.newText, newMetadata: input.metadata,
  })
  // Re-fetch updated session
  const updated = store.getSession(input.sessionId)
  const route = resolveRoute(updated, providerStore, input.metadata)
  const reasoningLevel = input.metadata?.reasoningLevel
  const respondedModelKey = `${route.provider}:${route.model}` as ModelOverrideKey
  const history = buildHistory(updated.messages, route, 20)

  win.webContents.send('event:session-updated', { id: input.sessionId, ref: store.getSessionRef(input.sessionId) })

  await runStreamingChatTurn({
    sessionId: input.sessionId,
    scope: updated.scope,
    bookRoot: updated.bookRoot,
    userText: '',
    newUserMessage: false,
    history,
    route, reasoningLevel, respondedModelKey,
    win, store, runtime,
  })
  return { ok: true }
})
```

If `store.truncateAfterAndReplace` doesn't exist, add it as a wrapper around `mutateSession` (one of: truncate `messages` slice after editIdx, replace `messages[editIdx].content` + `messages[editIdx].metadata`).

- [ ] **Step T6.6: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: PASS — 2 new tests for regenerate / edit-resend plus full existing suite.

- [ ] **Step T6.7: Commit**

```bash
git add packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.test.ts packages/desktop/main/sessions/session-store.ts packages/desktop/main/sessions/session-store.test.ts
git commit -m "P5-3 T6: migrate regenerateLast + editAndResend to streaming via runStreamingChatTurn"
```

---

## Task T7: `session:stop-chat` IPC + AbortController wiring

**Files:**
- Modify: `packages/desktop/main/ipc/session-handlers.ts`
- Modify: `packages/desktop/main/ipc/session-handlers.test.ts`

---

- [ ] **Step T7.1: Write failing test for stop IPC**

Append to `session-handlers.test.ts`:

```ts
describe('session:stop-chat', () => {
  it('returns ok:false reason:no-active-stream when no stream in flight', async () => {
    const { handlers, store } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const result = await handlers.get('session:stop-chat')!({}, { sessionId: session.id })
    expect(result).toEqual({ ok: false, reason: 'no-active-stream' })
  })

  it('aborts in-flight stream; assistant message finalizes with aborted=true', async () => {
    const { handlers, runtime, store, win } = await wireFreshHandlers()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    runtime.enqueue({
      streamEvents: [
        { kind: 'text', delta: 'partial' },
        { kind: 'text', delta: 'unreached' },
      ],
      result: { content: 'partial unreached', thinking: '', tokens: { prompt: 1, completion: 2 } },
      abortAfterEventCount: 1,  // mock will check signal after first delta
    })
    const sendSpy = vi.spyOn(win.webContents, 'send')

    // Schedule abort during the stream — first text_delta callback triggers stop-chat
    const appendPromise = handlers.get('session:append-message')!({}, { sessionId: session.id, text: 'q' })
    // wait a tick for stream to start + first event
    await new Promise((r) => setTimeout(r, 5))
    const stopResult = await handlers.get('session:stop-chat')!({}, { sessionId: session.id })
    await appendPromise

    expect(stopResult.ok).toBe(true)

    const final = store.getSession(session.id)
    const assistantMsg = final.messages[1]
    expect(assistantMsg.aborted).toBe(true)
    expect(assistantMsg.content).toBe('partial')

    const doneEv = sendSpy.mock.calls.find((c) => c[0] === 'event:chat-streaming-done')
    expect(doneEv?.[1]).toMatchObject({ ok: false, error: 'aborted' })
  })
})
```

(The mock `abortAfterEventCount` was already implemented in T2; the test relies on it.)

- [ ] **Step T7.2: Run failing test**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: FAIL — handler not registered.

- [ ] **Step T7.3: Implement handler**

In `wireSessionHandlers`, register the new handler:

```ts
ipcMain.handle('session:stop-chat', async (_e, input: IpcRequest['session:stop-chat']): Promise<IpcResponse['session:stop-chat']> => {
  const controller = activeStreams.get(input.sessionId)
  if (!controller) {
    return { ok: false, reason: 'no-active-stream' }
  }
  controller.abort()
  return { ok: true }
})
```

- [ ] **Step T7.4: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- session-handlers`
Expected: PASS.

- [ ] **Step T7.5: Commit**

```bash
git add packages/desktop/main/ipc/session-handlers.ts packages/desktop/main/ipc/session-handlers.test.ts
git commit -m "P5-3 T7: session:stop-chat IPC + AbortController abort wiring"
```

---

## Task T8: `useSession` event listeners + `streamingSegmentsByMsgId` reducer

**Files:**
- Modify: `packages/desktop/renderer/src/hooks/use-session.ts`
- Modify: `packages/desktop/renderer/src/hooks/use-session.test.ts`

---

- [ ] **Step T8.1: Read existing `useSession` hook**

Read `packages/desktop/renderer/src/hooks/use-session.ts` start to end. Note the existing `event:session-updated` subscription (around line 147) + `pendingUserMsgBySession` Map (around line 56) + the way `visibleSession` is derived for render.

- [ ] **Step T8.2: Write failing test for reducer**

In `use-session.test.ts`, append:

```ts
describe('useSession streaming reducer', () => {
  it('appends same-kind deltas to last segment', async () => {
    const { result, emit } = renderUseSessionWithIpcMock()
    act(() => {
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'Hello' })
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: ' world' })
    })
    expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
      { kind: 'text', text: 'Hello world' },
    ])
  })

  it('opens new segment on kind change', async () => {
    const { result, emit } = renderUseSessionWithIpcMock()
    act(() => {
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: 'analyzing' })
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'answer' })
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'thinking', delta: ' wait more' })
    })
    expect(result.current.streamingSegmentsByMsgId['m1']).toEqual([
      { kind: 'thinking', text: 'analyzing' },
      { kind: 'text', text: 'answer' },
      { kind: 'thinking', text: ' wait more' },
    ])
  })

  it('clears msgId state when chat-streaming-done fires', async () => {
    const { result, emit } = renderUseSessionWithIpcMock()
    act(() => {
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'hi' })
    })
    expect(result.current.streamingSegmentsByMsgId['m1']).toBeDefined()
    act(() => {
      emit('event:chat-streaming-done', { sessionId: 's1', messageId: 'm1', ok: true })
    })
    expect(result.current.streamingSegmentsByMsgId['m1']).toBeUndefined()
  })

  it('resolveVisible substitutes streaming segments for pending message', async () => {
    const { result, emit, seedSession } = renderUseSessionWithIpcMock()
    seedSession({
      id: 's1',
      messages: [
        { id: 'um', role: 'user', content: 'q', createdAt: 't', },
        { id: 'm1', role: 'assistant', content: '', segments: [], pending: true, createdAt: 't' },
      ],
    })
    act(() => {
      emit('event:chat-streaming', { sessionId: 's1', messageId: 'm1', kind: 'text', delta: 'Hi' })
    })
    const visible = result.current.visibleSession?.messages.find((m) => m.id === 'm1')
    expect(visible?.segments).toEqual([{ kind: 'text', text: 'Hi' }])
  })
})
```

(`renderUseSessionWithIpcMock` is a test helper that mocks `window.muses` event subscription so `emit(channel, payload)` triggers the registered listener. Build on whatever existing pattern is in use-session.test.ts.)

- [ ] **Step T8.3: Run failing test**

Run: `pnpm --filter @muses/desktop test -- use-session`
Expected: FAIL — reducer not implemented.

- [ ] **Step T8.4: Add state + listeners + `resolveVisible`**

In `packages/desktop/renderer/src/hooks/use-session.ts`, add state near the existing pending-user-msg state:

```ts
const [streamingSegmentsByMsgId, setStreamingSegmentsByMsgId] = useState<Record<string, ChatSegment[]>>({})
```

Add the listeners (in the existing `useEffect` that wires up event subscriptions, or a new `useEffect` if separation is cleaner):

```ts
useEffect(() => {
  const offStreaming = window.muses!.on('event:chat-streaming', ({ messageId, kind, delta }) => {
    setStreamingSegmentsByMsgId((prev) => {
      const segs = prev[messageId] ?? []
      const last = segs[segs.length - 1]
      if (last?.kind === kind) {
        return { ...prev, [messageId]: [...segs.slice(0, -1), { ...last, text: last.text + delta }] }
      }
      return { ...prev, [messageId]: [...segs, { kind, text: delta }] }
    })
  })
  const offDone = window.muses!.on('event:chat-streaming-done', ({ messageId }) => {
    setStreamingSegmentsByMsgId((prev) => {
      const next = { ...prev }
      delete next[messageId]
      return next
    })
  })
  return () => { offStreaming(); offDone() }
}, [])
```

Update the visible message resolution. Find where `visibleSession` is derived from `session` (around line 180); add the substitution:

```ts
const visibleSession = useMemo(() => {
  if (!session) return undefined
  const messages = session.messages.map((m) => {
    const streaming = streamingSegmentsByMsgId[m.id]
    if (streaming && m.pending) {
      return { ...m, segments: streaming }
    }
    return m
  })
  // existing pendingUserMsg injection logic preserved below
  // ...
  return { ...session, messages }
}, [session, streamingSegmentsByMsgId, pendingUserMsgBySession])
```

Export `streamingSegmentsByMsgId` from the returned object so the test can assert on it:

```ts
return {
  // ... existing returns ...
  streamingSegmentsByMsgId,
}
```

- [ ] **Step T8.5: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- use-session`
Expected: PASS — 4 new tests plus existing.

- [ ] **Step T8.6: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-session.ts packages/desktop/renderer/src/hooks/use-session.test.ts
git commit -m "P5-3 T8: useSession streamingSegmentsByMsgId reducer + chat-streaming/done listeners + visible substitution"
```

---

## Task T9: `<ThinkingBlock>` component

**Files:**
- Create: `packages/desktop/renderer/src/components/canvas/ThinkingBlock.tsx`
- Create: `packages/desktop/renderer/src/components/canvas/ThinkingBlock.test.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

---

- [ ] **Step T9.1: Write failing test**

Create `packages/desktop/renderer/src/components/canvas/ThinkingBlock.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ThinkingBlock } from './ThinkingBlock'

afterEach(cleanup)

describe('ThinkingBlock', () => {
  it('renders chip with char count and 思考中 label when streaming', () => {
    render(<ThinkingBlock text="hello" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText(/思考中/)).toBeInTheDocument()
    expect(screen.getByText(/5 字/)).toBeInTheDocument()
  })

  it('renders 已推理 label when streaming=false', () => {
    render(<ThinkingBlock text="hello" defaultExpanded={false} streaming={false} />)
    expect(screen.getByText(/已推理/)).toBeInTheDocument()
  })

  it('shows body when defaultExpanded=true', () => {
    render(<ThinkingBlock text="reasoning content here" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText('reasoning content here')).toBeInTheDocument()
  })

  it('hides body when defaultExpanded=false', () => {
    render(<ThinkingBlock text="reasoning content" defaultExpanded={false} streaming={false} />)
    expect(screen.queryByText('reasoning content')).not.toBeInTheDocument()
  })

  it('toggles body on chip click', () => {
    render(<ThinkingBlock text="some thinking" defaultExpanded={false} streaming={false} />)
    expect(screen.queryByText('some thinking')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('some thinking')).toBeInTheDocument()
  })

  it('auto-collapses when streaming flips from true to false', () => {
    const { rerender } = render(<ThinkingBlock text="t" defaultExpanded={true} streaming={true} />)
    expect(screen.getByText('t')).toBeInTheDocument()
    rerender(<ThinkingBlock text="t" defaultExpanded={true} streaming={false} />)
    expect(screen.queryByText('t')).not.toBeInTheDocument()
  })
})
```

- [ ] **Step T9.2: Run failing test**

Run: `pnpm --filter @muses/desktop test -- ThinkingBlock`
Expected: FAIL — component doesn't exist.

- [ ] **Step T9.3: Create `ThinkingBlock.tsx`**

```tsx
import { useEffect, useRef, useState } from 'react'

export interface ThinkingBlockProps {
  text: string
  defaultExpanded: boolean
  streaming: boolean
}

export function ThinkingBlock({ text, defaultExpanded, streaming }: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom while streaming with body expanded
  useEffect(() => {
    if (streaming && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [text, streaming, expanded])

  // Auto-collapse when streaming transitions to done
  const prevStreamingRef = useRef(streaming)
  useEffect(() => {
    if (prevStreamingRef.current && !streaming) {
      setExpanded(false)
    }
    prevStreamingRef.current = streaming
  }, [streaming])

  const charLen = text.length
  const label = streaming ? '思考中' : '已推理'
  const dots = streaming ? '...' : ''

  return (
    <div className="thinking-block" data-expanded={expanded}>
      <button
        type="button"
        className="thinking-chip"
        onClick={() => setExpanded((v) => !v)}
      >
        🧠 {label}{dots} {charLen} 字
        <span className="thinking-chip-toggle">{expanded ? '📕 收起' : '📜 展开'}</span>
      </button>
      {expanded && (
        <div className="thinking-body" ref={bodyRef}>
          {text}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step T9.4: Add CSS for ThinkingBlock**

Append to `packages/desktop/renderer/src/styles/globals.css`:

```css
.thinking-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 6px 0;
}

.thinking-chip {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--surface-hover);
  border: 1px solid var(--border-subtle);
  color: var(--text-3);
  font-size: 0.85rem;
  cursor: pointer;
  transition: background 120ms ease;
}

.thinking-chip:hover {
  background: var(--surface-hover-strong);
}

.thinking-chip-toggle {
  color: var(--text-4);
  font-size: 0.78rem;
}

.thinking-body {
  max-height: 240px;
  overflow-y: auto;
  padding: 10px 12px;
  border-left: 2px solid var(--brand);
  background: var(--surface-hover);
  border-radius: 0 8px 8px 0;
  color: var(--text-3);
  font-size: 0.92rem;
  line-height: 1.5;
  white-space: pre-wrap;
}
```

- [ ] **Step T9.5: Run test, verify pass**

Run: `pnpm --filter @muses/desktop test -- ThinkingBlock`
Expected: PASS — 6 tests.

- [ ] **Step T9.6: Commit**

```bash
git add packages/desktop/renderer/src/components/canvas/ThinkingBlock.tsx packages/desktop/renderer/src/components/canvas/ThinkingBlock.test.tsx packages/desktop/renderer/src/styles/globals.css
git commit -m "P5-3 T9: ThinkingBlock component + auto-collapse-on-done + chip CSS"
```

---

## Task T10: UI integration — Message + Composer + Thread

**Files:**
- Modify: `packages/desktop/renderer/src/components/canvas/Message.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Composer.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Thread.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`
- Modify: `packages/desktop/renderer/src/components/canvas/Message.test.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Composer.test.tsx`

---

- [ ] **Step T10.1: Read current Message, Composer, Thread**

Read all three files. Locate:
- `Message.tsx` assistant branch (around line 273-292) — where `{content}` is rendered
- `Composer.tsx` send button (around line 290+) — placeholder text + button logic
- `Thread.tsx` thinking ghost (lines 71-83) — `{sending && ...}` block

- [ ] **Step T10.2: Write failing tests for Message segments rendering**

Append to `Message.test.tsx`:

```tsx
describe('Message.tsx — assistant segments', () => {
  it('renders thinking + text segments in order', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'answer', createdAt: 't',
      segments: [
        { kind: 'thinking', text: 'reasoning' },
        { kind: 'text', text: 'answer' },
      ],
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('reasoning')).toBeInTheDocument()
    expect(screen.getByText('answer')).toBeInTheDocument()
  })

  it('falls back to content as single text segment when segments absent (legacy)', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'legacy answer', createdAt: 't',
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText('legacy answer')).toBeInTheDocument()
  })

  it('renders blinking cursor on last text segment when pending', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'streaming', createdAt: 't',
      segments: [{ kind: 'text', text: 'streaming' }],
      pending: true,
    } as ChatMessage
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-cursor')).toBeInTheDocument()
  })

  it('renders aborted chip when aborted=true', () => {
    const msg = {
      id: 'm', role: 'assistant', content: 'partial', createdAt: 't',
      segments: [{ kind: 'text', text: 'partial' }],
      aborted: true,
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/已中止/)).toBeInTheDocument()
  })

  it('renders error chip when error set', () => {
    const msg = {
      id: 'm', role: 'assistant', content: '', createdAt: 't',
      segments: [],
      error: 'rate limited',
    } as ChatMessage
    render(<Message msg={msg} />)
    expect(screen.getByText(/rate limited/)).toBeInTheDocument()
  })
})
```

- [ ] **Step T10.3: Write failing tests for Composer stop button**

Append to `Composer.test.tsx`:

```tsx
describe('Composer stop button', () => {
  it('shows 发送 label when not sending', () => {
    render(<Composer sessionId="s" sending={false} canSend={true} onSend={vi.fn()} />)
    expect(screen.getByRole('button', { name: /发送/ })).toBeInTheDocument()
  })

  it('shows 停止 label when sending=true', () => {
    render(<Composer sessionId="s" sending={true} canSend={false} onSend={vi.fn()} />)
    expect(screen.getByRole('button', { name: /停止/ })).toBeInTheDocument()
  })

  it('calls window.muses.session.stopChat with sessionId on stop click', async () => {
    const stopSpy = vi.fn(async () => ({ ok: true }))
    ;(window as any).muses = {
      ...(window as any).muses,
      session: { ...(window as any).muses?.session, stopChat: stopSpy },
    }
    render(<Composer sessionId="abc" sending={true} canSend={false} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /停止/ }))
    expect(stopSpy).toHaveBeenCalledWith('abc')
  })

  it('flips label to 停止中... after stop click until sending toggles off', async () => {
    const stopSpy = vi.fn(async () => ({ ok: true }))
    ;(window as any).muses = {
      ...(window as any).muses,
      session: { ...(window as any).muses?.session, stopChat: stopSpy },
    }
    render(<Composer sessionId="s" sending={true} canSend={false} onSend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /停止/ }))
    await waitFor(() => expect(screen.getByText(/停止中/)).toBeInTheDocument())
  })
})
```

- [ ] **Step T10.4: Run failing tests**

Run: `pnpm --filter @muses/desktop test -- "(Message|Composer).test"`
Expected: FAIL on new tests.

- [ ] **Step T10.5: Implement Message.tsx assistant branch**

In `packages/desktop/renderer/src/components/canvas/Message.tsx`, locate the assistant render block. Replace the simple `{content}` with segment-mapping:

```tsx
{msg.role === 'assistant' && (() => {
  const segments = msg.segments ?? [{ kind: 'text' as const, text: msg.content }]
  const isPending = msg.pending === true
  return (
    <>
      <div className="msg-segments">
        {segments.map((seg, i) => {
          if (seg.kind === 'thinking') {
            return (
              <ThinkingBlock
                key={i}
                text={seg.text}
                defaultExpanded={isPending}
                streaming={isPending && i === segments.length - 1}
              />
            )
          }
          const isLastTextSegment =
            i === segments.length - 1 && seg.kind === 'text'
          return (
            <div className="msg-text-segment" key={i}>
              {seg.text}
              {isPending && isLastTextSegment && <span className="msg-cursor" />}
            </div>
          )
        })}
        {isPending && segments.length === 0 && (
          <div className="msg-text-segment msg-text-placeholder">...</div>
        )}
      </div>
      {msg.aborted && <span className="msg-status msg-status-aborted">⏸ 已中止</span>}
      {msg.error && <span className="msg-status msg-status-error">✗ 流式中断: {msg.error}</span>}
    </>
  )
})()}
```

Make sure existing user message render path is preserved unchanged.

- [ ] **Step T10.6: Implement Composer stop button**

In `Composer.tsx`, find the existing send button. Replace with:

```tsx
const [stopping, setStopping] = useState(false)

// reset stopping when sending flips to false (stream done)
useEffect(() => {
  if (!sending) setStopping(false)
}, [sending])

const handleStop = async () => {
  if (!sessionId) return
  setStopping(true)
  try {
    await window.muses!.session.stopChat(sessionId)
  } catch {
    setStopping(false)
  }
}

<button
  type="button"
  className={`composer-send-btn${sending ? ' is-streaming' : ''}`}
  onClick={sending ? handleStop : handleSend}
  disabled={(!sending && !canSend) || stopping}
>
  {sending ? (stopping ? '⏸ 停止中...' : '⏸ 停止') : '📤 发送'}
</button>
```

(Adapt to actual existing JSX shape in Composer.tsx. The textarea continues to be `disabled={sending}` — verify it already is; if not, add.)

- [ ] **Step T10.7: Delete Thread.tsx "思考中..." footer**

In `Thread.tsx`, delete the block at lines ~71-83:

```tsx
// REMOVE THIS BLOCK:
{sending && (
  <div className="thinking-ghost">
    <div className="thinking-ghost-avatar">M</div>
    <div className="thinking-ghost-label">思考中<span className="thinking-ghost-dot" /></div>
  </div>
)}
```

The pending assistant bubble in session.messages now serves as the latency indicator.

- [ ] **Step T10.8: Add cursor + status chip CSS**

Append to `globals.css`:

```css
.msg-text-segment {
  white-space: pre-wrap;
  word-wrap: break-word;
}

.msg-text-placeholder {
  color: var(--text-4);
  font-style: italic;
}

.msg-cursor {
  display: inline-block;
  width: 2px;
  height: 1.1em;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: var(--text-1);
  animation: msg-cursor-blink 1s steps(2) infinite;
}

@keyframes msg-cursor-blink {
  0%, 50% { opacity: 1; }
  50.01%, 100% { opacity: 0; }
}

.msg-status {
  display: inline-block;
  margin-top: 6px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 0.82rem;
}

.msg-status-aborted {
  color: var(--text-3);
  background: var(--surface-hover);
}

.msg-status-error {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
}

.composer-send-btn.is-streaming {
  background: var(--surface-hover-strong);
  color: var(--text-1);
}
```

- [ ] **Step T10.9: Run tests, verify pass**

Run: `pnpm --filter @muses/desktop test`
Expected: ALL PASS — Message tests, Composer tests, plus full existing suite. If Thread tests assert the footer existed, update them.

- [ ] **Step T10.10: Typecheck full repo**

Run: `pnpm typecheck`
Expected: PASS.

- [ ] **Step T10.11: Commit**

```bash
git add packages/desktop/renderer/src/components/canvas/Message.tsx packages/desktop/renderer/src/components/canvas/Composer.tsx packages/desktop/renderer/src/components/canvas/Thread.tsx packages/desktop/renderer/src/components/canvas/Message.test.tsx packages/desktop/renderer/src/components/canvas/Composer.test.tsx packages/desktop/renderer/src/styles/globals.css
git commit -m "P5-3 T10: Message segments rendering + Composer stop button + remove Thread thinking-ghost footer + CSS"
```

---

## Final verification

- [ ] **Step F.1: Full repo typecheck**

Run: `pnpm typecheck`
Expected: 0 errors.

- [ ] **Step F.2: Full repo test suite**

Run: `pnpm test`
Expected: ALL PASS, 0 fail.

- [ ] **Step F.3: Production build**

Run: `pnpm build`
Expected: PASS — electron-vite produces main/preload/renderer dist.

- [ ] **Step F.4: Optional gated live test**

If `PI_AI_LIVE_KEY` is set in env, run:

Run: `pnpm --filter @muses/desktop test:live -- p5-3-streaming-real`
Expected: PASS with real provider (budget ≤$0.10). Verifies text streaming with a cheap model (`gpt-4o-mini`) and thinking_delta surfacing with a reasoning model (e.g. `deepseek-r1`).

- [ ] **Step F.5: Manual smoke (post-merge, in app)**

1. Boot Electron app (`pnpm --filter @muses/desktop dev`).
2. Open / create a session, select a text-only model (e.g. `gpt-4o-mini`).
3. Type a short message + send. Observe:
   - Pending assistant bubble appears immediately (no "思考中..." footer above composer).
   - Text streams token-by-token with blinking cursor at end.
   - Composer send button shows `⏸ 停止` during stream.
   - On natural completion, cursor disappears, message persists.
4. Switch to a reasoning model (e.g. `deepseek-r1` or `o1-mini`). Send another message. Observe:
   - Thinking block appears with chip expanded by default during stream.
   - Body auto-scrolls as `thinking_delta` accumulates.
   - When text_delta starts (model has finished initial reasoning), a new text block appears below the thinking block.
   - On done, thinking block auto-collapses to chip.
5. Send another, click `⏸ 停止` mid-stream. Observe:
   - Cursor stops, partial content preserved.
   - `⏸ 已中止` chip appears at message bottom.
6. Click retry (chat-retry-model-avatars existing affordance). Confirm retry path also streams.
7. Edit a prior user message + resend. Confirm edit path also streams.

- [ ] **Step F.6: Report to user**

Summarize: which tasks landed, which test files passed, observed runtime behavior of (text streaming, thinking streaming, abort, retry, edit). Open: any optional follow-ups (e.g. tighten edge cases discovered in smoke).

---

## Notes for execution worker

- **TDD discipline**: every task starts with failing test before impl. If a test pre-passes (writing test against already-existing behavior), that's a sign you missed something — re-read spec.
- **Commit cadence**: one commit per task minimum (10 commits + final verification commits). Each commit independently passes `pnpm test`.
- **Routing reminder** (CLAUDE.md): T1/T2/T8/T9 → agy + Opus DRB verify; T3/T4/T5/T6/T7/T10 → Codex (filesystem CRUD + tests + IPC handlers + integration). Final cross-commit dual review before merging worktree back.
- **Existing test fixtures**: `wireFreshHandlers`, `createStore`, `renderUseSessionWithIpcMock` are assumed to exist or be straightforward to extend; if any is missing, build it as the first step within the affected task — do NOT skip.
- **No backwards-compatibility shims**: per user policy (CLAUDE.md), don't leave deprecated re-exports, `// removed` comments, or unused vars after the migration. Clean delete.
