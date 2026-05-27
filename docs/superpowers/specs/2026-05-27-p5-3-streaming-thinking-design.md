# P5-3 · Composer Text + Thinking Streaming — Sub-project Design

> **Status**: brainstormed 2026-05-27. Sub-project of the P5 phase.
> **Parent spec**: [docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md](2026-05-26-p5-pi-ai-phase-design.md)
> **Predecessor (delivered)**: P5-1 pi-ai foundation + agent runtime rewrite (tip `e5ad209`)
> **Worktree target**: branched off `feat/gui-rewrite`; merges back after T-final.

---

## §1 Context

The P5 master spec scopes P5-3 as "Composer text-delta streaming UX" — replace `await runtime.execute()` in the chat path with `runtime.stream()`, surface each `text_delta` as `event:chat-streaming`, render a pending bubble with blinking cursor, drop the Thread.tsx "思考中..." footer.

Two OOS items from the master spec are pulled INTO P5-3 after brainstorm:

1. **Thinking blocks rendering** (master spec §6 OOS: "Thinking blocks rendering (chat UI showing reasoning trace) — thinking_delta accumulated for token accounting but not painted").
   - **Reason**: reasoning models (gpt-5 / o-series / Claude 4 thinking / DeepSeek-R1) are mainstream now. Hiding the reasoning trace means the first 10s of a response shows no feedback — bad UX. pi-ai 0.74.2 emits `thinking_delta` natively in stream mode; backend forwarding is cheap. Cost is all in UI + schema, which is acceptable in P5-3.
2. **Mid-stream user abort** (master spec §6 OOS: "Mid-stream user abort (no stop button on composer)").
   - **Reason**: with streaming visible, users need a way to stop a clearly-wrong response without waiting it out. Implementation cost is small (AbortController + 1 IPC channel).

The P5 master spec risk #14 ("session-handlers chat path already mutated by P3-2-1 cancel-unification + P3-2-1.5 hard-abort. P5 streaming changes must coexist.") is **not actually a constraint**: code inspection of `session-handlers.ts:165` shows the chat path currently passes no `AbortSignal` and has no per-session cancel. P3-2-1 / P3-2-1.5 wired pipeline cancellation only. P5-3 introduces chat-path cancellation as part of stop button work; no coexistence dance needed.

Cost-benefit: scope grows ~1.8× over master spec's P5-3 sketch (thinking display = 1.5×, stop = 0.3×), but the result is a complete, defensible streaming UX rather than a strip-down that needs follow-up sub-projects for thinking and abort.

---

## §2 UX / UI specification

### Pending assistant bubble — composition

User clicks send → IPC `session:append-message` returns immediately after main writes a `pending: true` empty assistant message → `event:session-updated` fires → renderer mounts a pending bubble in the same code path as any other assistant bubble.

```
[ user bubble: "...你说的剧情怎么改？" ]

[ assistant bubble (pending=true):
  ┌─────────────────────────────────────┐
  │ 🧠 思考中... 142 字  [📕 收起]       │  ← thinking segment, default expanded
  │ ┌─────────────────────────────────┐ │
  │ │ 我先分析这个故事的语境...        │ │  ← thinking_delta streamed live
  │ │ 主角的动机应该是...              │ │
  │ └─────────────────────────────────┘ │
  └─────────────────────────────────────┘
  ┌─────────────────────────────────────┐
  │ 好的，那么我的建议是：故事核心...    │  ← text segment, cursor at end
  │ ...继续展开 token ▎                  │
  └─────────────────────────────────────┘
  ┌─────────────────────────────────────┐
  │ 🧠 再次思考... 54 字  [📕 收起]      │  ← second thinking segment
  │ ┌─────────────────────────────────┐ │
  │ │ 我需要补充一点 edge case...      │ │
  │ └─────────────────────────────────┘ │
  └─────────────────────────────────────┘
  ┌─────────────────────────────────────┐
  │ 补充：边界情况下...▎                  │  ← second text segment, cursor
  └─────────────────────────────────────┘
]

[ Composer footer: send button replaced by ⏸ 停止 ]
```

### Composition rules

- **Bubble shell** is the existing assistant bubble (no new wrapper). Its content area becomes a **vertical list of segments**, in arrival order, instead of a single `<div>{content}</div>`.
- **Segment kinds**:
  - `text` segment → rendered as plain prose, blinking cursor `▎` (CSS animation) on the last text segment if `pending=true`.
  - `thinking` segment → rendered as `<ThinkingBlock>`:
    - **Chip header**: `🧠 {streaming ? '思考中' : '已推理'}... {byteLen} 字  [{expanded ? '📕 收起' : '📜 展开'}]`
    - **Body** (when expanded): scrollable max-height 240px, monospace-ish ~0.92rem, muted color (`--text-3`); auto-scroll to bottom while streaming
    - **Default expanded state**:
      - During streaming (any segment in this message is being filled): expanded
      - After done (`pending=false`): collapsed to chip
    - User can click chip header to toggle anytime; explicit click overrides the default until next state change
- **Segment ordering** = arrival order from IPC events. Reducer (see §5) detects kind switches: a thinking_delta after text_delta opens a new thinking segment; a text_delta after thinking opens a new text segment; consecutive deltas of same kind append to last segment.

### Composer footer state machine

| State | `sending` | Button | Disabled |
|---|---|---|---|
| Idle | `false` | `[📤 发送]` | No |
| Streaming | `true` | `[⏸ 停止]` | No (click → `session:stop-chat`) |
| Aborting | `true`, click sent | `[⏸ 停止中...]` | Yes (waits for `event:chat-streaming-done`) |

Textarea is always **disabled while `sending=true`** (no concurrent send). Existing P2-1 per-session write-lock provides backend serialization; UI just disables to match.

### Composer "思考中..." footer removal

`Thread.tsx:71-83` currently renders `{sending && <div className="thinking-ghost">...思考中...</div>}` as a separate ghost ABOVE the composer. Deleted in P5-3 — the pending bubble itself is the latency indicator.

### Done / error / aborted UI

- **Done OK** → cursor disappears, thinking blocks auto-collapse to chips, bubble looks like any other assistant message.
- **Aborted** → cursor disappears, thinking blocks stay in their last expanded/collapsed state, a small chip `⏸ 已中止` appears at the bottom of the bubble. Bubble is otherwise normal.
- **Error** → cursor disappears, a red chip `✗ 流式中断: {error}` appears at bottom. Existing retry affordance (from chat-retry-model-avatars) can retry.

---

## §3 Schema changes

### `packages/desktop/shared/session.ts` — `ChatMessage`

```ts
export type ChatSegment =
  | { kind: 'text';     text: string }
  | { kind: 'thinking'; text: string }

export interface ChatMessage {
  // === existing fields preserved unchanged ===
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string  // semantics: all 'text' segments joined; preserved for search, copy, simple renders, fallback
  createdAt: string
  tokens?: { prompt: number; completion: number }
  cost?: number
  metadata?: ChatMessageMetadata

  // === P5-3 additions ===
  segments?: ChatSegment[]   // assistant messages only; absent on legacy messages → render falls back to content as single text segment
  pending?: boolean          // begin = true; finalize / abort / error = false
  aborted?: boolean          // partial because user pressed stop
  error?: string             // partial because stream threw (network / LLM error msg)
}
```

- `content` is **derived** at finalize time from `segments.filter(s => s.kind === 'text').map(s => s.text).join('')`. This keeps search and copy working unchanged.
- `segments` is **optional and additive** — no migration. Existing assistant messages render via the fallback path (`segments ?? [{ kind: 'text', text: content }]`).
- `pending`, `aborted`, `error` are also additive optional.
- Old `ChatMessage.thinking` field proposed earlier in brainstorm is **NOT added** — segments already capture thinking text; the field would be redundant.

### `packages/desktop/shared/ipc-contract.ts` — events

```ts
// Repurpose existing reserved slot:
'event:chat-streaming': {
  sessionId: string
  messageId: string
  kind: 'text' | 'thinking'
  delta: string
}

// NEW: stream lifecycle close
'event:chat-streaming-done': {
  sessionId: string
  messageId: string
  ok: boolean       // true on natural end; false on abort / error
  error?: string    // 'aborted' on user stop; LLM error message on failure
}
```

`event:chat-token-update` reserved slot in the current contract stays unused in P5-3 — token counts ride on the final `event:session-updated` snapshot rather than streaming per-delta. (Cheap, less event noise.)

### New IPC request — stop chat

```ts
// IpcRequest
'session:stop-chat': { sessionId: string }

// IpcResponse
'session:stop-chat': { ok: boolean; reason?: 'no-active-stream' }
```

Main process tracks `Map<sessionId, AbortController>` keyed during the stream window; handler aborts the controller if present, returns `{ ok: true }` if found, `{ ok: false, reason: 'no-active-stream' }` if not (e.g. user clicks stop after stream already ended).

### `session-store` API additions

```ts
// packages/desktop/main/sessions/session-store.ts

// Used by appendMessage path (new user msg + pending assistant atomic)
beginPendingAssistant(input: {
  id: string
  scope: 'scratch' | 'book'
  bookRoot?: string
  userText: string
  userMetadata?: ChatMessageMetadata
  assistantId?: string  // optional injected for testability; default: genId('msg')
}): { userMsgId: string; assistantMsgId: string }
// Atomic: writes both user message (final) and assistant message (pending: true, content: '', segments: []).
// Fires the same store-changed callback existing append paths use.

// Used by regenerateLast / editAndResend paths (no new user msg, just pending assistant)
beginPendingAssistantOnly(input: {
  id: string
  scope: 'scratch' | 'book'
  bookRoot?: string
  assistantId?: string  // optional, default genId('msg')
  versionGroupId?: string
  versionIndex?: number
}): { assistantMsgId: string }
// Writes only the assistant pending message (content: '', segments: [], pending: true).

finalizePendingAssistant(input: {
  id: string
  assistantMsgId: string
  segments: ChatSegment[]
  tokens?: { prompt: number; completion: number }
  cost?: number
  llmCallDetail?: SessionEvent['detail']
  assistantMetadata?: ChatMessageMetadata  // respondedModel etc.
  outcome: { kind: 'ok' } | { kind: 'aborted' } | { kind: 'error'; message: string }
}): void
// Updates the pending message in place: pending=false, content derived from segments, segments stored verbatim,
// aborted/error fields set per outcome, tokens/cost written.
```

These replace, for the chat path only, the existing atomic `appendMessages` call. Existing `appendMessages` and `appendAssistantOnly` stay for backward-compat with pipeline + retry/edit paths (which P5-3 also migrates, see §4 below).

---

## §4 Main process flow — `session-handlers.ts`

### Three paths converted: `appendMessage`, `regenerateLast`, `editAndResend`

All three share the LLM-call segment of `session-handlers.ts`. To avoid behavior split (where user-typed send is streaming but retry is blocking), all three migrate together.

### Shared helper: `runStreamingChatTurn(...)`

```ts
// Pseudocode for the shared streaming wrapper extracted from the three IPC handlers
async function runStreamingChatTurn(args: {
  sessionId: string
  scope: 'scratch' | 'book'
  bookRoot?: string
  userText: string  // empty string for regenerate (no new user msg)
  userMetadata?: ChatMessageMetadata
  newUserMessage: boolean  // false for regenerate (reuse last)
  history: ChatMessage[]
  route: ResolvedRoute
  thinkingLevel?: ReasoningEffort
  respondedModelKey: ModelOverrideKey  // for assistantMetadata.respondedModel
}): Promise<void> {
  const { userMsgId, assistantMsgId } = args.newUserMessage
    ? store.beginPendingAssistant({ /* user + pending assistant */ })
    : store.beginPendingAssistantOnly({ /* assistant only */ })

  emitSessionUpdated(sessionId)  // renderer mounts pending bubble

  const segments: ChatSegment[] = []
  let lastKind: 'text' | 'thinking' | null = null

  const append = (kind: 'text' | 'thinking', delta: string) => {
    if (lastKind === kind) {
      segments[segments.length - 1].text += delta
    } else {
      segments.push({ kind, text: delta })
      lastKind = kind
    }
    win.webContents.send('event:chat-streaming', {
      sessionId, messageId: assistantMsgId, kind, delta,
    })
  }

  const abortController = new AbortController()
  activeStreams.set(sessionId, abortController)

  try {
    const result = await runtime.stream({
      messages: args.history,
      route: args.route,
      thinkingLevel: args.thinkingLevel,
      signal: abortController.signal,
      callbacks: {
        onTextDelta:     (d) => append('text', d),
        onThinkingDelta: (d) => append('thinking', d),
      },
    })
    store.finalizePendingAssistant({
      id: sessionId,
      assistantMsgId,
      segments,
      tokens: result.tokens,
      cost: result.cost,
      llmCallDetail: result.llmCallDetail,
      assistantMetadata: { respondedModel: args.respondedModelKey },
      outcome: { kind: 'ok' },
    })
    win.webContents.send('event:chat-streaming-done', {
      sessionId, messageId: assistantMsgId, ok: true,
    })
  } catch (e) {
    if (isAbortError(e)) {
      store.finalizePendingAssistant({
        id: sessionId, assistantMsgId, segments,
        outcome: { kind: 'aborted' },
      })
      win.webContents.send('event:chat-streaming-done', {
        sessionId, messageId: assistantMsgId, ok: false, error: 'aborted',
      })
    } else {
      const message = e instanceof Error ? e.message : String(e)
      store.finalizePendingAssistant({
        id: sessionId, assistantMsgId, segments,
        outcome: { kind: 'error', message },
      })
      win.webContents.send('event:chat-streaming-done', {
        sessionId, messageId: assistantMsgId, ok: false, error: message,
      })
    }
  } finally {
    activeStreams.delete(sessionId)
    emitSessionUpdated(sessionId)  // final reconcile snapshot
  }
}
```

Each of the three handlers reduces to: resolve route + user/history + call `runStreamingChatTurn`.

### `AgentRuntime.stream(req, callbacks)` contract — `packages/writing-core/src/llm/agent-runtime.ts`

```ts
export interface AgentRuntimeStreamCallbacks {
  onTextDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
}

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  stream(
    req: AgentRuntimeRequest,
    callbacks: AgentRuntimeStreamCallbacks,
  ): Promise<AgentRuntimeResult>  // resolves with final usage/cost when stream ends naturally; throws on abort/error
}
```

- `MockAgentRuntime` (used by tests) gets a `stream` implementation that synchronously emits a sequence of fake deltas then resolves.
- `PiAgentRuntime` (production) wires to `pi-runner.stream(...)` which in turn invokes `pi-ai.stream()` from the pi-ai SDK, dispatching `text_delta` and `thinking_delta` chunks to the right callback.

### `pi-runner.stream` — `packages/writing-core/src/llm/pi-runner.ts`

Add a new exported function paralleling `pi-runner.complete`. Signature:

```ts
export async function executeStreamWithInstrumentation(args: {
  model: PiAiModelHandle
  context: PiAiContext
  bus: EventBus
  agentLabel: string
  signal?: AbortSignal
  callbacks: { onTextDelta?: (d: string) => void; onThinkingDelta?: (d: string) => void }
}): Promise<{ text: string; thinking: string; tokens: TokenUsage; cost?: number; llmCallDetail: ... }>
```

Internally: `for await (const event of pi.stream(...))` → dispatch by `event.type` (`text_delta` | `thinking_delta` | `done` | `error`, plus delta-bracketed `*_start` / `*_end` markers and `toolcall_*`) → emit bus events (per existing `executeWithInstrumentation` observability shape) → invoke user callbacks for delta types → accumulate. Final usage rides on the `done` event's `message.response.usage` (input/output tokens + cost.total). Error termination rides on the `error` event with `stopReason: 'aborted' | 'error'`.

The observability shape mirrors `executeWithInstrumentation` verbatim: emits a single `{ type: 'llm.call', status: 'success' | 'degraded' | 'failed', ... }` event at stream completion plus separate `{ type: 'degradation', source, reason, ... }` events for router-fallback / silent-failure / verbose-logger errors. The "12-step contract" phrase from earlier drafts is rhetorical — there is no enumerated step list; what matters is that the streaming variant matches the existing non-streaming bus contract so the LogsDivision UI consumes both paths uniformly.

> **Note**: An earlier draft of this section referred to a pi-ai event named `message_stop` and bus events `llm-call-start` / `llm-call-end` / `llm-call-failed`. Neither exists. `message_stop` was an invented name; the real pi-ai terminal events are `done` and `error`. The bus contract has always been `type: 'llm.call'` with `status` plus separate `type: 'degradation'` events — never split `start/end/failed` kinds. T3 implementation corrected these.

---

## §5 Renderer flow — `useSession` + components

### `useSession` state additions

```ts
// per messageId; cleared on event:chat-streaming-done
const [streamingSegmentsByMsgId, setStreamingSegmentsByMsgId] =
  useState<Record<string, ChatSegment[]>>({})

useEffect(() => {
  const off1 = window.muses.on('event:chat-streaming', ({ messageId, kind, delta }) => {
    setStreamingSegmentsByMsgId(prev => {
      const segs = prev[messageId] ?? []
      const last = segs[segs.length - 1]
      if (last?.kind === kind) {
        return { ...prev, [messageId]: [...segs.slice(0, -1), { ...last, text: last.text + delta }] }
      }
      return { ...prev, [messageId]: [...segs, { kind, text: delta }] }
    })
  })
  const off2 = window.muses.on('event:chat-streaming-done', ({ messageId }) => {
    setStreamingSegmentsByMsgId(prev => {
      const next = { ...prev }
      delete next[messageId]
      return next
    })
    // No reset of visible state — the subsequent event:session-updated brings the final
    // (or partial+aborted/error) message from store.
  })
  return () => { off1(); off2() }
}, [])
```

### Visible message resolution

For each `msg` in session.messages, the rendered shape is:

```ts
function resolveVisible(msg: ChatMessage): ChatMessage {
  const streaming = streamingSegmentsByMsgId[msg.id]
  if (streaming && msg.pending) {
    return { ...msg, segments: streaming }
    // content stays as-is (empty during pending); render path uses segments directly
  }
  return msg
}
```

### `Message.tsx` — assistant render path

```tsx
function AssistantMessage({ msg }: { msg: ChatMessage }) {
  const segments = msg.segments ?? [{ kind: 'text', text: msg.content } as const]
  const isPending = msg.pending === true

  return (
    <div className="msg msg-assistant" data-pending={isPending}>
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
    </div>
  )
}
```

### `ThinkingBlock` — new component

```tsx
interface ThinkingBlockProps {
  text: string
  defaultExpanded: boolean
  streaming: boolean
}

function ThinkingBlock({ text, defaultExpanded, streaming }: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyRef = useRef<HTMLDivElement>(null)
  // auto-scroll to bottom while streaming
  useEffect(() => {
    if (streaming && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [text, streaming, expanded])
  // when streaming flips false (done), auto-collapse unless user manually toggled
  useEffect(() => {
    if (!streaming) setExpanded(false)
  }, [streaming])

  const charLen = text.length
  return (
    <div className="thinking-block" data-expanded={expanded}>
      <button
        type="button"
        className="thinking-chip"
        onClick={() => setExpanded(v => !v)}
      >
        🧠 {streaming ? '思考中' : '已推理'}{streaming ? '...' : ''} {charLen} 字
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

### `Composer.tsx` — stop button

```tsx
const handleStop = () => {
  if (!session) return
  window.muses.session.stopChat(session.id)
  // optimistically: keep sending=true until event:chat-streaming-done arrives.
  // Button label flips to "停止中..." via local state for UX feedback.
  setStopping(true)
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

### `Thread.tsx` — delete thinking footer

Remove lines 71-83 entirely. No replacement needed (pending bubble is the indicator).

---

## §6 Error / abort / concurrency

| Scenario | Outcome |
|---|---|
| User clicks stop mid-stream | `session:stop-chat` → AbortController.abort() → pi-runner.stream() throws AbortError → finalize with `outcome.aborted` → message persisted with partial segments + `aborted: true` |
| LLM upstream errors mid-stream | finalize with `outcome.error` → message persisted with partial segments + `error: msg` |
| User starts a new session while stream in flight | Old stream continues to completion in main; renderer's `streamingSegmentsByMsgId` keys by msgId not sessionId, so the old session's pending message just stops being visible (resolveVisible runs over the new session's messages only); switching back later loads the finalized message from store |
| User clicks send during sending=true | Composer disables textarea + send button (visual). Backend P2-1 write-lock provides serialization regardless |
| Renderer crashes / refresh mid-stream | Main stream continues, store finalizes; on reload session shows finalized message |
| pi-ai stream throws synchronously (e.g. auth) | Wrapped by `try` → finalize with error outcome → user sees error chip |
| Network drop mid-stream | pi-ai stream throws → finalize with error outcome containing the error message |

---

## §7 Tests

### Unit

- `pi-runner.stream.test.ts` (new) — `executeStreamWithInstrumentation`:
  - text-only delta sequence → callbacks fire in order; final result has correct tokens
  - thinking + text interleaved → both callbacks fire in event order
  - AbortSignal triggered mid-stream → throws AbortError; partial state captured by caller
  - upstream error → throws with error message
  - degradation (silent failure / no content) → 12-step contract behaves as in non-streaming `executeWithInstrumentation`
- `agent-runtime.test.ts` (extend) — `MockAgentRuntime.stream` matches `execute` contract: same response shape, same callbacks invoked deterministically.
- `session-store.streaming.test.ts` (new) — `beginPendingAssistant` writes both messages atomically; `finalizePendingAssistant` updates in place with each outcome; partial state preserved on abort/error.
- `session-handlers.streaming.test.ts` (new) — `runStreamingChatTurn` orchestrates begin → emit deltas → finalize OK; abort path; error path; emits `event:session-updated` at correct phases.
- `use-session.streaming.test.ts` (new) — IPC event fakes drive `streamingSegmentsByMsgId`: same-kind delta appends to last segment; kind switch opens new segment; done clears state.

### Component

- `ThinkingBlock.test.tsx` (new) — default expanded during streaming; collapses on streaming→false transition; user manual toggle persists; auto-scroll triggers.
- `Message.thinking.test.tsx` (extend Message tests) — segments rendered in order; aborted/error chips appear correctly; pending+empty shows placeholder dots.
- `Composer.stop.test.tsx` (new) — sending=true flips button to stop; click sends `session:stop-chat` IPC.

### Gated live (optional, on `PI_AI_LIVE_KEY`)

- `p5-3-streaming-real.test.ts` — full streaming round trip with a cheap model (`gpt-4o-mini`) and one reasoning model (`deepseek-r1` or similar) where thinking_delta should fire. Budget ≤$0.10.

---

## §8 Out of scope (preserved)

- Pipeline streaming (pipeline agents continue using `complete()`)
- Per-provider rate limit / quota UI
- Tool call / tool result rendering during stream
- Image / attachment streaming
- Cross-provider mid-stream handoff
- Token-update events per delta (`event:chat-token-update` slot stays reserved; tokens reconcile via final `event:session-updated`)

---

## §9 Master spec deviations (catalog)

| # | Deviation | Reason |
|---|---|---|
| 1 | Thinking blocks rendering pulled from OOS into scope | reasoning model UX requirement; pi-ai stream already emits thinking_delta |
| 2 | Mid-stream user abort pulled from OOS into scope | natural pairing with visible streaming; small cost (1 IPC + 1 controller) |
| 3 | `ChatMessage` gains `segments?` instead of master spec's implied `pending/truncated` only | accommodates time-ordered text+thinking interleave; preserves `content` for search/copy |
| 4 | IPC `event:chat-streaming` payload gains `kind: 'text' \| 'thinking'` discriminator | accommodates dual streams; single event keeps consumer reducer simple |
| 5 | New IPC `event:chat-streaming-done` added | gives renderer an explicit close signal so it can drop streaming state without racing `event:session-updated` |
| 6 | New IPC `session:stop-chat` added | required for stop button |
| 7 | New `AgentRuntime.stream(req, callbacks)` method added (already stubbed in P5-1) | replaces `execute` in chat path |
| 8 | session-handlers chat-path migrated **plus** `regenerateLast` + `editAndResend` migrated together | avoids behavior split between user send and retry/edit |

---

## §10 Implementation order (rough — finalized by writing-plans)

Anticipated task decomposition (8-10 tasks, each independently passing `pnpm test`):

1. Schema: `ChatSegment`, `ChatMessage` additions, IPC contract changes — types only
2. `AgentRuntime.stream` interface + `MockAgentRuntime.stream` impl
3. `pi-runner.stream` (`executeStreamWithInstrumentation`) + tests
4. `session-store.beginPendingAssistant` + `finalizePendingAssistant` + tests
5. `runStreamingChatTurn` shared helper in session-handlers + `appendMessage` migration + tests
6. `regenerateLast` + `editAndResend` migration to streaming helper
7. `session:stop-chat` IPC + AbortController wiring
8. `useSession` event listeners + `streamingSegmentsByMsgId` reducer + tests
9. `ThinkingBlock` component + CSS + tests
10. `Message.tsx` assistant render rewrite + `Composer.tsx` stop button + `Thread.tsx` footer deletion + tests

Worktree: branched off `feat/gui-rewrite`; final state merges back.

---

## §11 Next steps after this spec is committed

1. agy renders this spec to a styled HTML at `docs/superpowers/specs/2026-05-27-p5-3-streaming-thinking-design.html` (per CLAUDE.md spec HTML convention) for user review.
2. User reviews HTML → approves / requests edits.
3. `superpowers:writing-plans` produces `docs/superpowers/plans/2026-05-27-p5-3-streaming-thinking.md` task-by-task implementation plan.
4. `superpowers:using-git-worktrees` creates isolated worktree.
5. Implementation kickoff via `superpowers:subagent-driven-development` (routing per CLAUDE.md: agy for boilerplate-heavy tasks with Opus verify, Codex for behavioral/integration tasks).
