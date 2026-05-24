# P4 · Pi-AI Native Transport + Streaming + OAuth + Settings 6-Page + Editor v2 — Design Spec

> **Status**: brainstormed 2026-05-24; amended 2026-05-25 to incorporate design-package decisions (Settings 6-page, Editor v2 prompt-panel hookup). Preview / preparatory spec — P3 (right-sidebar Files/Editor/Logs + Editor selection-UI shell + sidebar polish) ships first; this spec is the next phase queued behind it.
> **Branch target**: continues `feat/gui-rewrite` after P3's last sub-project lands. No separate top-level branch needed; P4-1 through P4-7 each get their own implementation worktree per existing workflow.
> **Parent roadmap**: [docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md](2026-05-24-gui-wireup-roadmap.md)
> **Predecessors**:
>   - [P2 chat slice spec](2026-05-24-p2-chat-slice-design.md) — locks IPC contract for `session:append-message`; reserves `event:chat-streaming` channel that P4-3 starts emitting.
>   - [P3 right-sidebar spec](2026-05-24-p3-files-editor-polish-design.md) — P4-7 (Editor v2 prompt hookup) requires P3-2's Editor selection-UI shell (visual surface ported but disabled). P4-7 flips disabled flags + adds send wire.
> **Design assets**: `docs/design-assets/parnassus-ui-package/jsx/{modals.jsx, settings-pages.jsx}` is the canonical reference for P4-6 (Settings 6-page). `editor.jsx` is the reference for P3-2 shell + P4-7 functional hookup.
> **Successor (P5+, explicitly out)**: per-message model / reasoning override popovers (P4 reserves the metadata, but the popover UX itself stays in P5+); multi-window OAuth races; image / file attachments on chat; full sidebar redesign per design package (footer "设置" button + drop 系统 section) — slated for a later "UI overhaul" phase.

## Context

After P2 ships, Parnassus chat is real and persistent: composer routes to the active provider via `session:append-message`, sessions live on disk per-book and scratch, tab strip + sidebar present real session refs. After P3 ships, the right sidebar reads real Files/Editor/Logs from the current book and the sidebar 系统/工具 nav items have meaningful onClicks. At that point the entire surface is "wired" — but the underlying LLM transport is still the P1-era `OpenAILikeClient` with a sync `await` pattern, a single OpenAI-flavored auth method, and a manually-computed cost approximation.

P4 swaps the substrate. Drop our hand-rolled `LLMClient` / `InstrumentedLLMClient` / `SubagentClient` abstraction in favor of [`@earendil-works/pi-ai`](https://github.com/earendil-works/pi-mono) native Context API across both composer chat and pipeline agents. With pi-ai underneath, composer chat gains text-delta streaming (`event:chat-streaming` was reserved in P2-1 and starts emitting now); the provider list expands to include OAuth-authed Codex (ChatGPT subscription) and Copilot (GitHub) alongside API-key providers; cost and token tracking come from pi-ai's `usage.cost.total` instead of a manual table.

The cost-benefit case for doing this as one phase: the foundation change (retiring `LLMClient` + agent rewrite) is atomic — there is no useful partial state. Stretching it across multiple phases would either leave two transports coexisting (which path "owns" the call? which mock?) or require a temporary adapter layer that exists purely to be removed. Doing it all at once, with rigorous sub-project decomposition, contains the blast radius without paying for transitional baggage.

---

## Goals & non-goals

**Goals**

1. **Native pi-ai Context API across writing-core.** `LLMClient`, `InstrumentedLLMClient`, `StandaloneSubagentClient`, `MockSubagentClient`, and the entire `@muses/writing-contracts/subagent` interface module are deleted. All 10 writing-agents consume pi-ai's `Context`, `stream()`, `complete()` directly through a thin `executeWithInstrumentation` helper that preserves bus event emission, route-fallback degradation, silent-failure detection, and the verbose-prompt logger hook.
2. **Router preserved.** `Router.resolve(query)` still produces `ResolvedRoute { provider, model, temperature, maxTokens }`. The `proseModelClass` guard for Writer/Reviser stays enforced. Agents translate `ResolvedRoute` into pi-ai's `getModel(provider, model)` via a `model-handle.ts` adapter.
3. **Composer text-delta streaming.** `event:chat-streaming` (reserved in P2-1) is emitted per pi-ai `text_delta` event. The renderer shows an assistant message bubble immediately (with a `pending: true` marker) and accumulates deltas into its `content`. No "思考中..." indicator. On `done`, `event:session-updated` carries the authoritative final message (tokens, cost, `pending: false`).
4. **`ProviderProfile` schema migrated** to a pi-ai-flavored shape with a `provider` field (`'openai' | 'anthropic' | 'google' | 'mistral' | 'openai-codex' | 'github-copilot' | 'vertex-ai' | 'custom'`) and an `authMethod: 'api-key' | 'oauth'` discriminator. Legacy apiKey-only profiles auto-migrate to `provider: 'custom'`. `SettingsModal` gains a provider-type dropdown.
5. **OAuth Codex/Copilot.** `SettingsModal` gains an "添加 OAuth provider" button. Browser-redirect flow with a local HTTP callback server (random port, `http://127.0.0.1:<port>/callback`). Token stored via Electron `safeStorage`. Auto refresh on 401 mid-call.
6. **Cost tracking** uses pi-ai's `usage.cost.total`. The manual cost approximation in writing-core is removed. `llm.call` events gain `cost?: number`. `LogsDivision` shows per-call cost; `TranscriptDivision` shows per-message cost; the status bar shows session-cumulative cost.
7. **`SettingsModal` 6-page rewrite.** Replace today's ProviderForm-only modal with the 6-page architecture from `docs/design-assets/parnassus-ui-package/jsx/{modals.jsx,settings-pages.jsx}`: Providers (rich), Prompts (bundled + custom library with role mapping), Skills (registry with triggers/tools/stats), MCP (server cards), Tools (group by source + permission selector), Logs (table). Persistence layer added for prompts/skills/MCP-config/tool-perms. Live enforcement of Skills/MCP/Tools may still be partly stubbed if substrate isn't ready, but choices persist and reflect correctly in UI.
8. **Editor v2 — Prompt panel functional path.** P3-2 shipped the visual shell (selection toolbar + Prompt panel + Presets dropdown all rendered but disabled). P4 flips disabled flags + wires the Prompt panel's "发送" through a new `pipeline:editor-prompt` channel (streaming via the same pi-ai `stream()` seam as composer chat). B/I/U/S inline format buttons also become functional (client-side markdown wrap, no LLM call). Editor body becomes editable; conflict-with-pipeline guard added.
9. **Pipeline unchanged behaviorally.** A pipeline run after P4 produces the same chapters/audit reports as before P4; only the transport and the cost numbers change.

**Non-goals (deferred)**

- **Thinking / tool-call / handoff UI.** Pi-ai surfaces `thinking_*` and `toolcall_*` and supports cross-provider handoff. None of these are rendered in P4. The IPC events drop these silently. (`thinking_delta` collected for token accounting but not shown.)
- **Per-message model / reasoning override popovers.** P2 reserved `ChatMessage.metadata.{modelOverride, reasoningLevel}`; P4 still does not consume them. Slated for P5+.
- **Pipeline streaming.** Pipeline agents use `complete()`, not `stream()`. No progressive UI for chapter generation. Could revisit later if a pipeline-progress division wants live narration; not in P4.
- **Tool calling for pipeline agents.** Pi-ai's tool API is unused. Pipeline agents stay prompt-driven with response parsing. The agent shape would need a separate spec to adopt tools meaningfully.
- **Cross-provider handoff for chat or pipeline.** Not exposed.
- **Multi-window OAuth race.** OAuth flow assumes a single in-flight authorization per app instance. Second concurrent flow is rejected.
- **Image / file attachments on chat.** Composer stays text-only.
- **Streaming cancellation by user.** No "stop" button on composer in P4. (Streams complete or error; user cannot abort mid-stream.)
- **Per-provider rate limit / quota UI.** Pi-ai errors surface as inline retry banners but no proactive quota display.
- **Verbose-prompt-logger reader UI.** The verbose-prompt JSON files keep getting written, but no UI consumes them in P4.
- **Backwards compatibility shim for the deleted SubagentClient interface.** External consumers (the `@muses/omo-adapter` package) get updated in P4-1. No deprecated re-exports retained.

---

## Architecture

### Layered overview (post-P4)

```
writing-agents/                                 — REWRITE (all 10 agents)
  base.ts                                       — helpers (rewritten):
                                                    buildPiContext(systemPrompt, messages) → Context
                                                    executeWithInstrumentation(model, ctx, meta, bus) → final result
                                                    consumeStream(events, onDelta?) → final result
  architect.ts | auditor.ts | composer.ts |     — each picks ResolvedRoute → getModelHandle()
   consolidator.ts | extractor.ts | planner.ts    → buildPiContext() → executeWithInstrumentation()
   reconciler.ts | reviser.ts | writer.ts         response parsing unchanged
  *.test.ts                                     — REWRITE: use mockPiAi() helper from writing-core
  smoke.test.ts                                 — REWRITE

writing-core/
  llm/
    pi-runner.ts                                — NEW: executeWithInstrumentation +
                                                    bus.emit('llm.call'), degradation on
                                                    !route.matched, silent-failure detection,
                                                    verbose prompt hook fan-out
    model-handle.ts                             — NEW: ResolvedRoute + ProviderProfile →
                                                    pi-ai model handle. Special-cases
                                                    'custom' (OpenAI-compat baseURL+apiKey)
    pi-mock.ts                                  — NEW: test helper exposing
                                                    {stream, complete} contract-matching stubs
    DELETE:                                     — client.ts, openai-like-client.ts,
                                                    instrumented-client.ts,
                                                    standalone-subagent-client.ts,
                                                    mock-subagent-client.ts (+ all *.test.ts)
  routing/                                      — UNCHANGED
    router.ts / model-classes.ts                — Router.resolve() stays; proseModelClass guard stays
                                                  (model-classes.ts grows to cover any new pi-ai
                                                   model ids referenced by user route configs)
  pipeline/
    pipeline.ts                                 — AMEND: drop `subagent` constructor field
    agent-registry.ts                           — AMEND: agent factories no longer take
                                                    SubagentClient; they construct via
                                                    executeWithInstrumentation helper

writing-contracts/
  subagent.ts                                   — DELETE
  routing.ts                                    — UNCHANGED
  events.ts                                     — AMEND: LlmCallEvent gains optional `cost?: number`

packages/desktop/
  main/
    pipeline-host.ts                            — REWRITE: buildSubagentClient() removed.
                                                    Replaces with buildAgentRuntime(bus) — a
                                                    main-process factory that bundles
                                                    {piApi, bus, providerStore, verboseHandler}
                                                    into an AgentRuntime object. Both pipeline
                                                    and session-handlers receive an AgentRuntime
                                                    at construction. Agents call
                                                    runtime.execute(model, ctx, meta) which
                                                    delegates to executeWithInstrumentation
                                                    (the per-call helper in pi-runner.ts).
    providers/
      provider-store.ts                         — AMEND: schema migration (legacy apiKey-only →
                                                    provider:'custom'); OAuth profile shape
      openai-like-provider-factory.ts           — DELETE (subsumed by model-handle.ts in
                                                    writing-core)
      oauth/
        oauth-flow.ts                           — NEW (P4-4): local HTTP callback server,
                                                    browser launch, token receive
        oauth-store.ts                          — NEW: token storage via safeStorage,
                                                    refresh handling
    ipc/
      session-handlers.ts                       — AMEND: chat path uses pi.stream() directly,
                                                    forwards text_delta as event:chat-streaming.
                                                    Final message reconcile + cost field on
                                                    appendMessage response.
      oauth-handlers.ts                         — NEW (P4-4)
    index.ts                                    — AMEND: wireOauthHandlers() after
                                                    wireProviderHandlers()
  preload/
    index.ts                                    — AMEND: oauth.* namespace + new event types
  renderer/
    hooks/use-session.ts                        — AMEND: subscribe to event:chat-streaming;
                                                    accumulate delta onto pending message.id;
                                                    reconcile on event:session-updated
    components/
      canvas/Message.tsx                        — AMEND: render pending bubble (blinking cursor),
                                                    show cost line under final assistant msgs
      canvas/Thread.tsx                         — AMEND: scroll-to-bottom on delta
      canvas/Composer.tsx                       — AMEND: drop "思考中..." footer; sending
                                                    means streaming-in-progress
      settings/SettingsModal.tsx                — AMEND: provider type dropdown; OAuth subflow
      settings/AddOauthProviderModal.tsx        — NEW (P4-4): wizard wrapping oauth:start
      right-sidebar/LogsDivision.tsx            — AMEND: per-call cost column
      right-sidebar/TranscriptDivision.tsx      — AMEND: per-message cost display
      AppStatusBar.tsx (or equivalent)          — AMEND: session-cumulative cost

  omo-adapter/                                  — AMEND: any place that imports
    src/                                          @muses/writing-contracts/subagent gets
                                                  rewritten to use the new agent-runtime export
```

### Core data flow — composer chat with streaming

```
[Composer.onSend("帮我看一下这段...")]
  ↓ sending=true; an empty assistant bubble with blinking cursor appears immediately
  ↓ ipc.invoke('session:append-message', {sessionId, text})
  │
Main · session-handlers.appendMessage
  ├─ store.read(sessionId) → Session
  ├─ activeProvider = providerStore.getActive()   (throws NoProviderError if null)
  ├─ userMsg = newChatMessage('user', text)
  │  session.messages.push(userMsg); store.write(session)
  │  broadcast event:session-updated              ← renderer reconciles user msg
  ├─ assistantMsg = newChatMessage('assistant', '', { pending: true })
  │  session.messages.push(assistantMsg); store.write(session)
  │  broadcast event:session-updated              ← renderer renders pending bubble
  │
  ├─ route = router.resolve({
  │     agent: session.scope === 'book' ? 'reviser' : 'planner',
  │     chapterTag: undefined, mode: undefined, chapterNumber: undefined
  │   })
  ├─ model = getModelHandle(route, activeProvider)
  ├─ context = buildPiContext({
  │     systemPrompt: SYSTEM_PROMPTS[session.systemPromptKey],
  │     messages: session.messages.slice(0, -1).map(toContextMessage)   // exclude pending
  │   })
  │
  ├─ stream = pi.stream(model, context)
  ├─ accumulated = ''
  ├─ for await event of stream:
  │     switch event.type:
  │       case 'text_delta':
  │         webContents.send('event:chat-streaming', {
  │           sessionId, messageId: assistantMsg.id, delta: event.delta
  │         })
  │         accumulated += event.delta
  │       case 'thinking_*':    /* IGNORED */
  │       case 'toolcall_*':    /* unexpected in chat path — log + ignore */
  │       case 'error':         /* handled in catch below by stream.result() throw */
  │       case 'done':          break
  │
  ├─ final = await stream.result()
  │  // sanity: final.content text blocks concat ≡ accumulated
  │  assistantMsg.content = finalText(final)
  │  assistantMsg.pending = false
  │  assistantMsg.tokens = { prompt: final.usage.input, completion: final.usage.output }
  │  assistantMsg.cost = final.usage.cost.total
  │
  │  session.events.push({
  │    type: 'llm-call', refMessageId: assistantMsg.id, at: nowIso(),
  │    detail: { model: model.model, latencyMs, tokens: ..., cost: assistantMsg.cost }
  │  })
  │
  ├─ store.write(session)
  ├─ broadcast event:session-updated              ← renderer reconciles authoritative state
  └─ return { userMsg, assistantMsg }
  ↓
useSession
  ├─ on event:chat-streaming({sessionId, messageId, delta}): merge delta into
  │  session.messages[message.id === messageId].content
  ├─ on event:session-updated(this id): re-read full Session, replaces local state
  └─ appendMessage Promise resolves → sending=false
```

### Core data flow — pipeline agent (no streaming surface)

```
[pipeline runs writer for chapter 5]
  ↓
writer.run(input)
  ├─ route = router.resolve({agent:'writer', chapterTag:'climax', chapterNumber:5})
  ├─ model = getModelHandle(route, activeProvider)
  ├─ context = buildPiContext({
  │     systemPrompt: WRITER_SYSTEM,
  │     messages: [{ role:'user', content: writerPrompt(input) }]
  │   })
  ├─ result = await executeWithInstrumentation(model, context, {
  │     agent:'writer', stage:'write', bookId, chapter:5, route, bus, verboseHandler
  │   })
  │   ↳ internal: pi.complete(model, context)
  │   ↳ bus.emit('llm.call', {..., tokens, cost, durationMs})
  │   ↳ if !route.matched: bus.emit('degradation', {...})
  │   ↳ if silent-failure (empty content + zero tokens): bus.emit('degradation') + emit failed status
  │   ↳ verboseHandler({event, messages, response}) — best-effort
  └─ return parseWriterResponse(result.content)
```

The `executeWithInstrumentation` helper is dependency-injected with the pi-ai surface (`{ stream, complete }`). Production wiring passes the real pi-ai module; tests pass `mockPiAi()`.

---

## Data model & IPC diffs

### `ProviderProfile` (P4-2)

```ts
// shared/ipc-contract.ts — REPLACE existing ProviderProfile

export type PiAiProviderKey =
  | 'openai' | 'anthropic' | 'google' | 'mistral'
  | 'openai-codex' | 'github-copilot' | 'vertex-ai'
  | 'custom'

export type AuthMethod = 'api-key' | 'oauth'

export interface ProviderProfile {
  id: string
  label: string
  provider: PiAiProviderKey                        // NEW
  authMethod: AuthMethod                           // NEW
  apiKey?: string                                  // only when authMethod === 'api-key'
                                                    // (plaintext over IPC; encrypted at rest via safeStorage)
  oauthTokenRef?: string                           // safeStorage handle when authMethod === 'oauth'
  baseURL?: string                                 // only when provider === 'custom'
  defaultModel: string
  temperature: number
  maxTokens?: number
  isActive: boolean
}
```

**Legacy migration** runs at `provider-store.load()`: any profile lacking the `provider` field is rewritten in place as `{provider:'custom', authMethod:'api-key', baseURL: <existing>, apiKey: <existing>}`. The migration is one-shot; subsequent loads see the new shape. A migration unit test asserts the in-place rewrite happens exactly once and that subsequent loads are idempotent.

### `ChatMessage` (P4-3)

```ts
// shared/session.ts — ADD optional fields

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string
  tokens?: { prompt: number; completion: number }
  cost?: number                                     // NEW (P4-5)
  pending?: boolean                                 // NEW (P4-3): true while streaming, false on done
  truncated?: boolean                               // NEW (P4-3): true if stream aborted mid-flight (defensive — v1 has no user abort)
  metadata?: {
    modelOverride?: string                          // RESERVED still
    reasoningLevel?: 'low' | 'medium' | 'high'      // RESERVED still
  }
}
```

### `SessionEvent.detail` (P4-5)

```ts
// shared/session.ts — ADD cost to llm-call detail

export interface SessionEvent {
  id: string
  type: 'user-message' | 'assistant-message' | 'llm-call' | 'error'
  at: string
  refMessageId?: string
  detail?: {
    model?: string
    latencyMs?: number
    tokens?: { prompt: number; completion: number }
    cost?: number                                    // NEW (P4-5)
    errorMessage?: string
  }
}
```

### IPC contract additions

```ts
interface IpcRequest {
  // existing P1/P2 channels unchanged ...

  // === NEW in P4-4 — OAuth lifecycle ===
  'oauth:start':   { provider: 'openai-codex' | 'github-copilot' | 'vertex-ai' }
  'oauth:status':  { flowId: string }
  'oauth:cancel':  { flowId: string }
}

interface IpcResponse {
  // existing unchanged ...

  'oauth:start':   { flowId: string; verificationUri: string; userCode?: string }
  'oauth:status':  { status: 'pending' | 'authorized' | 'denied' | 'expired'; profile?: ProviderProfile }
  'oauth:cancel':  void
}

interface RendererEvents {
  // existing P1/P2 events unchanged ...

  // === P4-3 — start emitting the channel that P2-1 only reserved ===
  'event:chat-streaming':     { sessionId: string; messageId: string; delta: string }
  // event:chat-token-update stays reserved in P4 (optional later)

  // === NEW in P4-4 — OAuth progress ===
  'event:oauth-progress':     {
    flowId: string
    status: 'opened-browser' | 'awaiting' | 'completed' | 'error'
    message?: string
  }
}
```

### IPC invariants

- `session:append-message` returns after `done`; never returns mid-stream. Streaming deltas arrive on `event:chat-streaming` strictly *before* the request's response.
- `event:chat-streaming` is fire-and-forget; renderer may drop deltas if it has unsubscribed (e.g., session navigated away mid-stream); main does not buffer or replay.
- `oauth:start` rejects synchronously if another OAuth flow is in-flight (`flowId` already active).
- OAuth tokens are written to `safeStorage` keyed by `oauthTokenRef`; raw tokens never travel over IPC after the initial flow.

---

## Renderer hook + component changes

### `use-session.ts` (REWRITE — P4-3)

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

On `event:chat-streaming({sessionId, messageId, delta})` where `sessionId === currentSessionId`:

```
const idx = session.messages.findIndex(m => m.id === messageId)
if (idx >= 0 && session.messages[idx].pending) {
  session.messages[idx].content += delta
  setSession({...session})   // shallow re-render
}
```

On `event:session-updated({id})` where `id === currentSessionId`: re-read full Session (existing behavior). This reconciles the authoritative final state (clears `pending`, sets `tokens` + `cost`).

If a delta arrives for a message not yet in local state (race: `event:session-updated` for the new assistantMsg hasn't been processed yet), the hook buffers the delta with a 500ms TTL and applies it once the message id appears.

### `Message.tsx` (AMEND — P4-3, P4-5)

```
- pending → render assistant content + blinking cursor (▍ at end)
- pending=false + cost defined → render content + tiny cost line "$0.0012 · 250+50 tokens"
- pending=false + cost undefined → render content (no cost line; old pre-P4 messages)
- role='assistant' AND content==='' AND pending=false AND not in error state → render "⟨空响应⟩"
```

### `SettingsModal.tsx` (AMEND — P4-2, P4-4)

```
+ Provider list now distinguishes 'API key' vs 'OAuth' badges
+ "新增 Provider" splits into two buttons:
    - "添加 API key provider" → existing ProviderForm with provider-type dropdown prepended
    - "添加 OAuth provider"  → AddOauthProviderModal wizard
+ Per-row edit/test:
    - 'custom' provider edit form shows baseURL field
    - non-'custom' edit form hides baseURL
    - oauth profile edit form shows "重新授权" button instead of apiKey field
```

### `AddOauthProviderModal.tsx` (NEW — P4-4)

Wizard steps:
1. Pick provider (`openai-codex` | `github-copilot` | `vertex-ai`) — radio
2. Click "开始授权" → calls `oauth:start({provider})` → receives `{flowId, verificationUri}` → opens external browser via Electron `shell.openExternal(verificationUri)`
3. Polls `oauth:status({flowId})` every 1.5s while subscribed to `event:oauth-progress`
4. On `status === 'authorized'`: shows the newly-created `ProviderProfile`, lets user set the label/defaultModel, then closes
5. On `denied | expired | error`: shows reason + "重试" button (calls `oauth:cancel({flowId})` then re-enters step 2)

Cancel anytime: calls `oauth:cancel` and unmounts.

---

## Sub-project decomposition

Each sub-project gets its own brainstorm-light + spec-light + plan + ship cycle when started. This master spec locks the scope split.

| Sub | Title | Scope | UI Δ | IPC Δ |
|---|---|---|---|---|
| **P4-1** | pi-ai foundation + agent rewrite | Atomic commit. Drop LLMClient/InstrumentedLLMClient/SubagentClient + all impls + tests. Add pi-ai dependency (pin exact 0.75.5). Build pi-runner.ts + model-handle.ts + pi-mock.ts. Rewrite all 10 agents + their tests. Rewrite pipeline-host.ts to expose `buildAgentRuntime(bus)`. session-handlers + pipeline-handlers consume the new runtime. behaviorally backwards-compatible from the user's POV (sync `await` still, no streaming yet). | none | none |
| **P4-2** | ProviderProfile schema migration | Add `provider`+`authMethod` fields to ProviderProfile. Implement one-shot legacy migration in provider-store. Update SettingsModal with provider-type dropdown. `model-handle.ts` consumes the new fields. `'custom'` branch preserves the OpenAI-compatible flow. | SettingsModal | `provider:*` response shape grows |
| **P4-3** | Composer streaming UX | Emit `event:chat-streaming` from session-handlers chat path. `useSession` accumulates delta onto pending message. `Message.tsx` renders blinking-cursor pending bubble. `Composer.tsx` drops "思考中..." footer. | Thread / Message / Composer | `event:chat-streaming` starts emitting |
| **P4-4** | OAuth Codex/Copilot | `oauth-flow.ts` local callback HTTP server + browser launch. `oauth-store.ts` token storage via safeStorage. `oauth-handlers.ts` 3 IPC channels. `AddOauthProviderModal.tsx` wizard. Auto-refresh-on-401 in pi-runner. | SettingsModal + new wizard | `oauth:*` channels + `event:oauth-progress` |
| **P4-5** | Cost tracking adoption | `LlmCallEvent.cost` field added. `ChatMessage.cost` / `SessionEvent.detail.cost` filled by session-handlers. LogsDivision cost column. TranscriptDivision cost display. Status bar session-cumulative cost. | Logs / Transcript / status bar | event payload shape grows |
| **P4-6** | SettingsModal 6-page rewrite | Replace existing ProviderForm-only SettingsModal with the 6-page nav + content shell from `docs/design-assets/parnassus-ui-package/jsx/{modals.jsx,settings-pages.jsx}`. Pages: Providers (rich list with provider model registry + advanced settings; consumes P4-2 schema), Prompts (bundled + custom library with role mapping, edit/preview), Skills (Claude-Code-style skill registry with triggers/tools/stats, enable toggle, body editor), MCP (server cards with connect/error/disconnect status, expandable tool list, add server), Tools (built-in / MCP / custom groups with per-tool permission selector + enable), Logs (table with level filter + clear/export). Each page is its own component file; main page index in SettingsModal nav. Backend storage for prompts/skills/MCP-config/tool-perms is part of this sub. Live behavior of Skills/MCP/Tools may stay partly stub if the underlying runtime support isn't there yet — surface persists user choices and shows correct state, but enforcement of disabled MCP / denied tool happens when those substrates land. | SettingsModal full rewrite + 6 page components + persistence stores for prompts/skills/mcp-config/tool-perms | new IPC for prompts/skills/mcp/tools CRUD + persistence; provider:* unchanged from P4-2 |
| **P4-7** | Editor v2 — Prompt panel LLM hookup | Flip the disabled flags on the selection toolbar's Prompt-send button and the format buttons (B/I/U/S inline format also functional). Send wires through a new `pipeline:editor-prompt` IPC (preferred: streaming via the same pi-ai stream() seam as composer chat). Format buttons either wrap inline syntax client-side (markdown `**bold**` etc) or skip if model handles it. Editor body becomes editable (writes back through new `fs:write-file` channel — must coexist with chokidar / pipeline writes). Conflict handling: simple "another writer changed this file" prompt on save when external change detected mid-edit. | Editor body editable + Prompt panel send functional + new format actions live | +pipeline:editor-prompt streaming, +fs:write-file, +event:file-saved |

### Dependency graph

```
P4-1 (atomic foundation: pi-ai swap, agent rewrite)
  ├──→ P4-2 (ProviderProfile schema migration + minimal SettingsModal update)
  │      ├──→ P4-4 (OAuth needs new schema)
  │      └──→ P4-6 (full SettingsModal 6-page rewrite — supersedes P4-2's minimal update)
  ├──→ P4-3 (composer streaming UX)
  │      └──→ P4-7 (Editor v2 prompt panel reuses the same pi-ai stream seam)
  └──→ P4-5 (cost surfacing)

P3-2 (Editor selection UI shell, disabled) ──→ P4-7 (flips disabled flags + wires send)
```

### Recommended ship order

`P4-1 → P4-2 → P4-3 → P4-5 → P4-6 → P4-7 → P4-4`

Rationale:
- P4-1 is blocking everything; ship first.
- P4-2 before P4-3 so when streaming lights up, users can already select non-OpenAI providers in Settings (otherwise mid-window between streaming-enabled and OAuth-enabled would be confusing).
- P4-5 before P4-6 because cost adoption is small and orthogonal; gets a polish win + locks LlmCallEvent shape that LogsDivision page in P4-6 consumes.
- P4-6 before P4-7 because Editor v2's Prompt panel "Presets" list should be edit-able from the new Prompts settings page; shipping P4-7 first would force a re-design when P4-6 lands.
- P4-7 before P4-4 because Editor v2 is user-facing whereas OAuth is power-user; user feedback rate is higher on the editor.
- P4-4 last because it's largest (new wizard + browser flow + safeStorage); landing it last avoids forcing other sub-projects to coordinate with mid-flight OAuth code.

---

## Locked cross-phase decisions

| Decision | Locked value | Why |
|---|---|---|
| LLM transport | `@earendil-works/pi-ai`, pinned exact 0.75.5 at P4-1 | API still evolving; pin gives reproducible builds. Bumps are separate tasks. |
| Abstraction layer | Drop `LLMClient` / `InstrumentedLLMClient` / `SubagentClient`. Keep `Router`. | Native Context API direct in agents; routing concept (proseClass guard, condition-based) still valuable |
| Agent boundary | Agents directly consume pi-ai Context | User explicit choice; unlocks future thinking/tool/handoff use |
| Streaming surface | text-delta only; `thinking_*` ignored; `toolcall_*` unexpected in chat path (logged) | YAGNI; P4-3 contained |
| Streaming render model | Server creates pending message → renderer renders empty bubble → delta accumulates → final reconcile on `event:session-updated` | User explicit choice: accumulation, not "buffered then dumped" |
| Auth model | API key + OAuth Codex/Copilot/Vertex-AI; OAuth via browser-redirect + local callback server | User explicit choice; device-code declined |
| Cost adoption | pi-ai's `usage.cost.total` replaces manual cost approximation; surfaced in Logs, Transcript, status bar | User explicit choice: 多面露出 |
| Cost backward-compat | Old session events without `cost` field render without cost line; no migration of old session JSONs | Sessions are user data; non-destructive |
| Pipeline streaming | Not exposed | Pipeline has no progressive UI today; out of scope |
| Tool calls in pipeline | Not adopted in P4 | Separate spec |
| Transitional dual-transport | Forbidden — P4-1 is atomic | Two transports = ambiguous mock + ownership |
| Schema migration | Auto-rewrite legacy `ProviderProfile` to `{provider:'custom', authMethod:'api-key'}` on load | No user action needed; backwards-compat |
| Test mock shape | `mockPiAi()` helper exposes `{stream, complete}`; agents inject via existing executeWithInstrumentation seam | Avoids agents importing pi-ai directly in tests |
| OAuth concurrency | One in-flight OAuth flow per app instance; second `oauth:start` rejects | YAGNI; user not expected to authorize two at once |
| OAuth token storage | Electron `safeStorage` keyed by random `oauthTokenRef`; raw tokens never travel over IPC after initial flow | Consistent with provider apiKey storage today |
| Verbose-prompt logger | Hook fan-out moves into pi-runner; schema of dumped JSON changes (pi-ai Context vs flat messages); existing readers must update | Necessary breaking change |
| Cost arithmetic | Naive floating-point accumulation acceptable for session-cumulative cost (errors << $0.01 per session); no kahan summation | YAGNI |
| `ResolvedRoute.retries` semantics | Split: pi-ai's built-in handling covers rate-limit + timeout retries (its native behavior); agent-side wrappers only retry on `parse-error` (when set). Router's `retries.on: 'any'` maps to "agent-side retry on parse-error AND let pi-ai handle network/rate-limit on top." | pi-ai owns transport-level retry; parse-error is application-level |
| Settings 6-page rewrite (P4-6) | Replace SettingsModal entirely; persistence layer for prompts/skills/MCP-config/tool-perms ships in same sub-project; live enforcement of Skills/MCP/Tools may be partly stub if substrate not ready | Single design-pass; matches `docs/design-assets/parnassus-ui-package/jsx/{modals.jsx,settings-pages.jsx}` |
| Editor v2 prompt path (P4-7) | Flips disabled flags on the P3-2 shell + wires send through new `pipeline:editor-prompt` (streaming); B/I/U/S also functional; body editable | Reuses P3-2 visual surface; no design rework |
| Editor write conflict | Simple "another writer changed this file" prompt on save when external chokidar event lands mid-edit | Pragmatic v1; full conflict resolution is a separate spec |
| Editor write IPC | `fs:write-file` (counterpart to P3-1's `fs:read-file`) | Symmetric API; same path-validation rules |
| Settings persistence | Prompts/skills/MCP-config/tool-perms each get their own JSON file under `~/.parnassus/settings/` (user-scope, not per-book) | Same scope as ProviderProfile today |
| Sidebar full redesign | NOT in P4 — future "UI overhaul" phase (post-P4) | Out-of-scope: per user direction, the design package's sidebar topology (footer settings button, drop 系统 section) is a later goal |

---

## Error handling

| Scenario | Composer UX | Pipeline behavior | State |
|---|---|---|---|
| No active provider | Composer disabled; tooltip "先配置 Provider"; "→ 配置 Provider" hyperlink opens SettingsModal | Throws on `buildAgentRuntime`; pipeline emits `run-error` event | Session unchanged |
| pi-ai network / 401 | Stream errors; pending assistant message is deleted from session (not left as a half-rendered ghost); inline retry banner with last user msg | LLM call throws; pipeline emits `run-error` for that phase | userMsg preserved; assistantMsg removed |
| pi-ai 429 rate limit | Same as 401 but banner shows "节流：等候 Xs"; pi-ai's `retryAfter` (if present) drives the auto-enable countdown | Same as 401 | userMsg preserved |
| Stream aborted mid-flight (not exposed in P4 UI but defensive) | Partial accumulated text written to assistantMsg.content; `pending=false`; `truncated=true` flag marks it; UI renders the partial with a "(已中断)" suffix | N/A | Partial content preserved |
| pi-ai silent failure (empty content + 0 tokens reported) | Treated as 401-equivalent (banner + retry); pi-runner emits degradation event before re-throwing | LLM call throws; degradation event emitted; pipeline `run-error` | userMsg preserved |
| `!route.matched` (router fell back to defaults) | Transparent to composer; chat continues; degradation event emitted | Transparent to pipeline; degradation event emitted | Normal completion |
| OAuth token expired mid-call | pi-runner auto-refreshes via `oauth-store.refresh(profile)` once; on refresh success, retries the call once; on refresh failure, treats as 401 | Same as composer | Session unchanged on retry success |
| `ProseClassMixing` throw from Router enforce | Composer not affected (planner/reviser are non-prose) | Pipeline immediately throws; `run-error` event; user must edit route config | Pipeline run terminated |
| OAuth: second `oauth:start` while one in-flight | First flow's modal stays; new `oauth:start` returns error "already in flight" | N/A | First flow unaffected |
| OAuth: user closes browser without authorizing | After 5min timeout, flow auto-cancels; `event:oauth-progress` emits `expired`; wizard offers retry | N/A | No profile created |
| OAuth: callback server port conflict | `oauth:start` retries up to 3 random ports; if all fail, returns "could not bind local port" error | N/A | No flow started |

---

## Testing strategy

### Unit (vitest)

```
writing-core/src/llm/pi-runner.test.ts            NEW
  - stream() event forwarding (text_delta, done, error)
  - complete() returns content + usage
  - bus.emit('llm.call') shape (success, degraded, failed)
  - degradation emitted on !route.matched (pre-call) + on silent-failure (post-call)
  - silent-failure detection (empty + 0 tokens)
  - verbose hook fan-out; handler throw isolated as degradation event
  - cost field threaded through to LlmCallEvent

writing-core/src/llm/model-handle.test.ts         NEW
  - ProviderProfile {provider:'openai', apiKey} → pi-ai handle
  - ProviderProfile {provider:'custom', baseURL, apiKey} → pi-ai OpenAI-compat handle
  - ProviderProfile {provider:'openai-codex', authMethod:'oauth', oauthTokenRef} → handle
    using token from oauth-store
  - Throws clear error if profile shape inconsistent (e.g., 'custom' without baseURL)

writing-core/src/llm/pi-mock.test.ts              NEW
  - mock complete() returns programmed responses keyed by inferred agent
  - mock stream() yields chunked deltas + final done
  - mock surface satisfies the same {stream, complete} shape pi-runner expects

writing-agents/src/architect.test.ts              REWRITE (and 4 sibling .test.ts files)
  - Each test that previously instantiated MockSubagentClient now constructs
    an agent runtime via the new factory + mockPiAi() helper

writing-core/src/llm/{client,openai-like,instrumented,
  standalone-subagent,mock-subagent}.test.ts      DELETE
```

### Sub-project specific

```
P4-2:
  packages/desktop/main/providers/provider-store.migration.test.ts   NEW
    - legacy {apiKey, baseURL, defaultModel} on-disk → loaded as {provider:'custom', authMethod:'api-key'}
    - migration is idempotent (second load is a no-op)
  packages/desktop/shared/ipc-contract.types.test.ts (or types-only)  AMEND

P4-3:
  packages/desktop/main/ipc/session-handlers.streaming.test.ts        NEW
    - mock pi.stream with chunked deltas
    - assert event:chat-streaming broadcasts in order with correct sessionId/messageId
    - assert final event:session-updated reconciles pending → final with cost set
    - error mid-stream: assert assistantMsg removed from session; userMsg preserved
  packages/desktop/renderer/src/hooks/use-session.streaming.test.tsx  NEW
    - simulate event:chat-streaming + event:session-updated; assert content reconciles
    - buffer-delta-with-TTL when message id not yet in local state

P4-4:
  packages/desktop/main/providers/oauth/oauth-flow.test.ts            NEW
    - local HTTP callback server binds random port; receives token; releases port
    - concurrency reject
    - 5min timeout fires `expired` status
    - port-bind retry up to 3
  packages/desktop/main/providers/oauth/oauth-store.test.ts           NEW
    - safeStorage round-trip
    - refresh on expired access token
  packages/desktop/main/ipc/oauth-handlers.test.ts                    NEW
    - 3 handlers happy + error paths
  packages/desktop/main/index.wiring.test.ts                          EXTEND
    - it block for wireOauthHandlers

P4-5:
  packages/desktop/main/ipc/session-handlers.cost.test.ts             NEW (or extend P4-3 file)
    - assistantMsg.cost set from pi-ai usage.cost.total
    - SessionEvent.detail.cost set
  packages/desktop/renderer/src/components/right-sidebar/
    LogsDivision.cost.test.tsx                                        NEW
  packages/desktop/renderer/src/components/canvas/
    Message.cost.test.tsx                                             NEW

P4-6 (Settings 6-page rewrite):
  packages/desktop/main/settings/{prompts,skills,mcp,tools}-store.test.ts    NEW (4 files)
    - per-store CRUD round-trip (JSON under ~/.parnassus/settings/)
    - legacy-empty load → defaults
  packages/desktop/main/ipc/{prompts,skills,mcp,tools}-handlers.test.ts     NEW (4 files)
    - each handler: happy + error path
  packages/desktop/main/index.wiring.test.ts                          EXTEND
    - it blocks for wirePromptsHandlers / wireSkillsHandlers / wireMcpHandlers / wireToolsHandlers
  packages/desktop/renderer/src/components/settings/
    SettingsModal.test.tsx                                            REWRITE
    SettingsProvidersPage.test.tsx                                    REWRITE (from P4-2)
    SettingsPromptsPage.test.tsx                                      NEW
    SettingsSkillsPage.test.tsx                                       NEW
    SettingsMCPPage.test.tsx                                          NEW
    SettingsToolsPage.test.tsx                                        NEW
    SettingsLogsPage.test.tsx                                         NEW
    - per-page: render with seed data, toggle/enable, edit/save flows
  Manual smoke: nav between 6 pages; create + edit + delete a custom prompt;
                toggle a skill; mock-connect/error an MCP server; flip tool perm

P4-7 (Editor v2 prompt panel + LLM hookup):
  packages/desktop/main/ipc/editor-prompt-handler.test.ts             NEW
    - pipeline:editor-prompt streaming: emits chunks; final result; error
  packages/desktop/main/ipc/fs-handlers.write.test.ts                 EXTEND
    - fs:write-file happy path
    - PathEscape rejection
    - external-change conflict: write fails with 'StaleFile' when chokidar
      saw a change after the read snapshot
  packages/desktop/renderer/src/components/right-sidebar/
    EditorDivision.prompt.test.tsx                                    NEW
    - Prompt panel send button now enabled; click triggers pipeline:editor-prompt
    - Streaming chunks accumulate into the response display area
    - B/I/U/S buttons functional: select + click bold → markdown wrap **...**
    EditorDivision.write.test.tsx                                     NEW
    - editable mode: ctrl-S triggers fs:write-file
    - StaleFile error → modal prompt + user choice
  Manual smoke: select text → Prompt → Presets → send → see streaming reply;
                edit a paragraph + save; modify same file externally → save → conflict prompt
```

### Integration (gated; only runs when `PI_AI_LIVE_KEY` env present)

```
packages/desktop/main/integration/p4-pipeline-real.test.ts            NEW (P4-1)
  - end-to-end: configure a profile pointing at a cheap model (gpt-4o-mini),
    run pipeline.begin-chapter-full-run on a small fixture book, assert
    chapter file written + total cost < $0.05

packages/desktop/main/integration/p4-chat-real.test.ts                NEW (P4-3)
  - end-to-end: real pi-ai key, real provider, send a chat message in a
    scratch session, assert event:chat-streaming arrived ≥2 times,
    final assistantMsg.content non-empty, cost > 0
```

CI without `PI_AI_LIVE_KEY` skips these integration tests. Local dev runs them when iterating on the transport.

### Static regression (extends P0/P2 pattern)

- `main/index.wiring.test.ts` extended with `it` blocks for `wireOauthHandlers` (P4-4) and `wirePromptsHandlers / wireSkillsHandlers / wireMcpHandlers / wireToolsHandlers` (P4-6) — same source-check regex pattern.

---

## Migration risks

1. **P4-1 atomic-commit size.** Estimated ~30-50 files in diff, ~2000+ LOC churn. Dual-source review (Codex + Opus) mandatory. If tests break mid-implementation, single commit makes `git bisect` useless; mitigate by structuring the work as a sequence of internal-only commits on the P4-1 branch (e.g., "add pi-runner", "rewrite architect", "rewrite auditor", ..., "delete old llm/") that can each pass `pnpm test` independently, then squash-merge or fast-forward into `feat/gui-rewrite` as one logical sub-project boundary.

2. **`ProseClassMixing` guard model list staleness.** `model-classes.ts` enumerates known model ids and their class (opus/sonnet/mini). Pi-ai's model registry covers many more ids than we currently know. If a user configures a route to e.g. `claude-opus-4-7` and our map says "unknown", the guard becomes a no-op (per current `enforceClassLock` semantics: unknown → skip check). Acceptable but document loudly in P4-1 spec; consider auto-importing pi-ai's model registry into `model-classes.ts` as a one-shot grow.

3. **Verbose prompt logger reader breakage.** Existing readers (manual inspection) consume the current flat-messages schema. Pi-ai Context has content blocks (text / thinking / toolCall / toolResult). The dumped JSON shape changes. Old logs become a historical archive; new logs use new shape. No backwards-compat shim. Document in P4-1 plan and update the dev docs that point at verbose logs.

4. **Integration test cost.** Real pi-ai calls cost real money. Per-sub-project integration runs use the cheapest model available (`gpt-4o-mini` or equivalent) and small fixture inputs. Per-run budget should be ≤$0.10. Bursts above that warrant investigation (test fixture got too big).

5. **OAuth callback server port conflicts.** Local HTTP server binds a random port in the ephemeral range. Some user environments (corporate firewalls, antivirus) may block `127.0.0.1` listeners. P4-4 ships with a clear error message ("could not bind local port for OAuth callback — check firewall settings") rather than silent failure.

6. **pi-ai version drift.** Pi-ai is at `0.75.5` with active development. Pinned exact at P4-1; bumps are separate tasks. Each bump needs a smoke pass over the integration tests because pi-ai event shapes may evolve.

7. **OAuth UX confusion for users with multiple ChatGPT accounts.** Browser-redirect always uses the system default browser's logged-in user. If user has multiple ChatGPT accounts, OAuth grabs whichever is signed in. Not solvable in P4; document.

8. **Session JSON forward-compat.** P4 adds `cost` to ChatMessage + SessionEvent.detail. Older session files lack these fields; new code reads them as `undefined` (already the schema). No migration needed; UI handles missing cost gracefully.

9. **Pipeline behavioral regression risk.** Even with the same prompts + same model, pi-ai may produce subtly different responses than `OpenAILikeClient` (e.g., differences in how it formats system messages, how it serializes tool definitions, etc.). The pipeline tests use mocked LLM, so they don't catch this. Live integration test in P4-1 must verify a real chapter generation succeeds end-to-end before declaring P4-1 done.

10. **Streaming + session reconciliation race.** A user could send a second message while the first is still streaming. Current `session:append-message` is per-session-write-locked (from P2-1), so the second call queues. UI shows `sending=true` continuously; composer disabled during stream. Acceptable v1.

11. **P4-6 size + "live enforcement" coverage gaps.** Settings 6-page rewrite is large (6 page components + 4 persistence stores + 4 IPC surfaces + ~12 test files). Substrate gaps: Skills runtime doesn't exist; MCP runtime is partial; Tools enforcement is per-agent. P4-6 ships the persistence + UI faithfully but may render "fake" state for Skills/MCP that the runtime can't yet enforce. Document scope in P4-6 spec when brainstormed: which pages have live behavior vs UI-only persistence.

12. **P4-7 conflict-with-pipeline.** Editor v2 makes the body editable; chokidar emits `event:book-files-changed` when the pipeline writes a chapter. If user edits a chapter the pipeline is currently writing, save will collide. P4-7's "StaleFile" prompt is a v1 escape hatch — user picks "overwrite mine / discard mine" — but does not auto-merge. More sophisticated conflict resolution is a P5+ spec.

13. **P4-6 vs P4-2 SettingsModal overlap.** P4-2 ships a minimal SettingsModal update (provider-type dropdown for the new schema); P4-6 replaces the entire SettingsModal. To avoid wasted work, P4-2 should keep its SettingsModal touch minimal (only the provider-type dropdown + showing it in the existing list); P4-6 then replaces wholesale. Whoever picks up P4-2 should NOT polish SettingsModal beyond what schema migration strictly needs.

14. **P4-7 Presets coupling to P4-6 Prompts page.** The Editor v2 Prompt panel's Presets dropdown shows a hardcoded list (`PROMPT_PRESETS`) in P3-2. P4-6's Prompts settings page makes custom prompts editable. P4-7 should switch Presets dropdown to read from the same store P4-6 writes, so user-added prompts appear in the Editor v2 Presets. This is why P4-6 ships before P4-7 in the recommended order.

15. **`fs:write-file` symmetry with `fs:read-file`.** P3-1 added `fs:read-file` with safe-path validation. P4-7's `fs:write-file` must apply the same validation (no path escape, no symlink shenanigans) + add an `expectedByteCount` field (the byteCount from last scan) so main can detect external changes since read. If byteCount mismatch, throws StaleFile; renderer surfaces conflict prompt.

---

## Cross-phase considerations

- **P4 vs P3 ordering.** P3 (Files/Editor/Logs + sidebar polish) lands first; P4 follows. P4 does not depend on P3's right-sidebar code paths. P3 is small and ready to spec; P4 is large preview material recorded here.
- **P5+ dependencies on P4.** Per-message Model / Reasoning popovers (currently slated for P4 in the roadmap but renamed away from P4-the-pi-ai-phase to P5+ in this spec): once they need to plumb override metadata into the pi-ai Context build, they slot cleanly into the `buildPiContext()` helper.
- **Future tool calling.** If a future phase wants pipeline agents to use pi-ai tools (e.g., extractor calls an explicit "fetch_chapter_text" tool instead of being handed text in the prompt), the architecture supports it — agents already have the full Context shape.
- **OmO adapter compatibility.** `packages/omo-adapter` currently imports `SubagentClient` from `@muses/writing-contracts`. P4-1 deletes that interface. The omo-adapter must be updated in the same commit (it owns its own equivalent now via the agent runtime).
- **Future SDK swaps (away from pi-ai).** The agent boundary is pi-ai Context. A future swap would need to either reverse-translate from Context back to a new vendor's shape (likely impractical) or restart from agent-boundary down. Pin yourselves to pi-ai for the foreseeable future once P4-1 lands.

---

## Out of scope (recorded for future)

- Thinking / tool-call inline visibility in chat UI
- Per-message Model / Reasoning override popovers (P5+)
- Pipeline streaming UI
- Tool calling for pipeline agents (P4-6 ships the Tools settings + permissions UI; actual tool calls from agents stay out)
- Cross-provider handoff
- Multi-window OAuth concurrency
- Composer streaming abort button
- Per-provider quota / rate-limit display
- Image / file attachments on chat
- ~~Custom prompts settings page (reference: fanfande_studio)~~ — moved INTO P4 as P4-6 (Settings 6-page rewrite includes the Prompts library)
- Verbose-prompt-logger reader UI
- Cost budget alerts / soft caps
- Per-agent override of provider/model from Settings (today this is done via route config files only)
- Full sidebar redesign per design package (footer "设置" button + drop 系统 section + peek portal) — slated for a post-P4 "UI overhaul" phase
- Editor auto-merge on save conflict (P4-7 ships a "you choose" prompt only)
- Custom skill body live execution (P4-6 ships the editor surface + persistence; runtime depends on later substrate)
- MCP server start/stop from UI (P4-6 surfaces status but doesn't manage server lifecycles in v1)

---

## Known debt entering P4

- `mock-data/index.ts` may still export a few unused fields that survived P2 trimming; clean them if encountered, do not chase separately.
- `omo-adapter` may have its own duplicated bus event emission that overlaps with pi-runner's emission. P4-1 inspection task: confirm no double-emit on llm.call.
- `verbose-prompt-logger` schema docs (if any exist outside the codebase) need update notes; track in P4-1 plan.
- ProviderProfile validation may currently rely on the implicit "has apiKey" check; P4-2 must replace with explicit schema discrimination on `authMethod`.
- Pi-ai's `Context.tools` field is intentionally left empty across all agents in P4-1. If tests pass an empty array, document that this is by design, not an oversight.
