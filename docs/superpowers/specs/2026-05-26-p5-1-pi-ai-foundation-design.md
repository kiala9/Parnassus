# P5-1 · Pi-AI Foundation + Agent Runtime Rewrite — Design Spec

> **Status**: brainstormed 2026-05-26. First sub-project of the P5 phase.
> **Branch target**: starts a new worktree off `feat/gui-rewrite` (tip `a46372a`, post P5 master spec). Single sub-project boundary, internally decomposed into 8-9 sequential commits (see §9).
> **Parent phase spec**: [docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md](2026-05-26-p5-pi-ai-phase-design.md)
> **Predecessors**: P4-4 polish-2 (tip `ce609fc`) — no code dependency, just the natural starting point on `feat/gui-rewrite`.
> **Refines master spec**: this sub-project's findings adjust two master-spec points (see § Adjustments to master spec below): pi-ai pinned to `0.74.2` (legacy-node20 track) instead of `0.75.5`, and pi-ai's actual provider-module split (no single `openai-compat` entry; uses `/openai-completions` subpath).

---

## Adjustments to master spec

Findings during P5-1 brainstorming that amend the 2026-05-26 P5 phase master spec (commit `a46372a`):

1. **pi-ai pin: `0.74.2` (legacy-node20 track)**, not `0.75.5`.
   - Reason: pi-ai 0.75.0 (released 2026-05-17) bumped minimum Node from 20 to 22.19. Project hard constraint is Node 20 LTS. The `legacy-node20` dist-tag pins `0.74.2`. Release notes between 0.74.x and 0.75.5 contain no pi-ai library behavioral changes relevant to P5 (all CLI / undici / Windows polish — verified via GitHub release-notes scan).
   - Consequence: future pi-ai 0.76+ with new features will need an "infra bump" sub-project (Node 22 + Electron 35+ + pi-ai latest), decoupled from P5/P6.
2. **pi-ai actual exports**: no unified `openai-compat` entry. Distinct subpaths: `/openai-completions` (Chat Completions API — used for OpenAI-compat preset providers), `/openai-responses` (Responses API w/ API key), `/openai-codex-responses` (OAuth ChatGPT — P5-5), `/anthropic`, `/google`, `/google-vertex`, `/mistral`, `/azure-openai-responses`, `/bedrock-provider`, `/oauth`.
   - Consequence: master spec §4's `piAi.getModel('openai-compat', ...)` is illustrative shorthand; real code dispatches via `import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions'`.

These two adjustments are not redesigns — just narrowed truth from the actual pi-ai 0.74.2 API surface. The master spec's sub-project boundaries, schema evolution direction, and ship order all stand unchanged.

---

## §1 Context

P5-1 is the atomic foundation sub-project of the P5 phase. After P5-1 ships, the underlying LLM transport is pi-ai (not OpenAI-like) end-to-end for both pipeline agents and composer chat, with **zero user-visible behavior change** — same prompts, same responses, same routing, same instrumentation events. P5-3 (streaming) / P5-4 (cost) / P5-6 (popovers) all extend this foundation.

### What's being replaced

`packages/writing-core/src/llm/`:
- `client.ts` — `LLMClient` interface + `ChatMessage` / `ChatOptions` / `LLMResponse` types
- `openai-like-client.ts` — `OpenAILikeClient` impl (raw fetch → OpenAI Chat Completions API)
- `instrumented-client.ts` — `InstrumentedLLMClient` (instrumentation wrapper; emits `llm.call` / `degradation`, silent-failure detection, verbose hook fan-out)
- `standalone-subagent-client.ts` — `StandaloneSubagentClient` (synthesizes sessionId, wraps InstrumentedLLMClient)
- `mock-subagent-client.ts` — `MockSubagentClient` (test fixture with `onAgent` + `setDefault`)
- `mock-provider.ts` — secondary mock used by `mock-subagent-client.test.ts`

`packages/writing-contracts/src/subagent.ts`:
- Entire file: `SubagentClient` / `SubagentSpawnRequest` / `SubagentSpawnResult` interfaces

### What's being introduced

`packages/writing-core/src/llm/`:
- `pi-runner.ts` — `executeWithInstrumentation()` module function preserving all current InstrumentedLLMClient instrumentation behavior (see §4)
- `model-handle.ts` — `getModelHandle()` function dispatching `ProviderProfile + modelSlug → pi-ai module getModel` (see §3)
- `agent-runtime.ts` — `AgentRuntime` interface + `PiAiAgentRuntime` concrete class (see §3)
- `pi-mock.ts` — `MockAgentRuntime` test helper mirroring `MockSubagentClient`'s `onAgent` + `setDefault` API (see §3)

`packages/writing-contracts/src/events.ts`:
- `LlmCallEvent` gains optional `cost?: number` field (populated by pi-runner; surfaced in UI by P5-4)

### What stays untouched

- `packages/writing-core/src/routing/router.ts` + `model-classes.ts` — Router + ProseClassMixing guard 1:1 preserved. T2 adds known pi-ai model ids to `model-classes.ts` registry.
- `packages/writing-contracts/src/{routing,events,pipeline,agent,state,style,proposal,audit}.ts` — except `events.ts` cost-field addition, all unchanged.
- 11 writing-agents source files (architect / auditor / composer / consolidator / extractor / foundation-reviewer / planner / reconciler / reviser / revision-relevance-reviewer / writer) — zero changes. They only override `buildUserMessage` + `parseResponse`; the LLM dispatch line lives in BaseAgent and is the only place that changes.
- `packages/omo-adapter/` — entire package zero changes. Verified during brainstorming: it imports `RouterConfig` / `emptyRuntimeState` / `partitionIssues` / types from `@muses/writing-contracts`, but no `SubagentClient` / `SubagentSpawnRequest` / `SubagentSpawnResult` references.
- `packages/writing-core/src/audit-trail/verbose-prompt-logger.ts` — `VerbosePromptLogger` class preserved; the verbose record schema gets a field rename (`ChatMessage[]` → `AgentMessage[]`, structurally identical).

---

## §2 Architecture — before/after layered diagram

### Before (current `feat/gui-rewrite` tip)

```
┌────────────────────────────────────────┐
│ pipeline agents (11 × .ts)             │
│   BaseAgent.invoke()                   │
│     ctx.subagent.spawn(req)            │
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ StandaloneSubagentClient.spawn         │
│   (writing-core)                       │
│   synth sessionId + chat()             │
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ InstrumentedLLMClient.chat             │
│   - pre-call degradation if !matched   │
│   - silent-failure detect              │
│   - llm.call emit                      │
│   - verbose hook fan-out               │
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ OpenAILikeClient.chat                  │
│   fetch → OpenAI-compat HTTP           │
└────────────────────────────────────────┘

session-handlers (composer chat):
  pipelineHost.buildLLMClient()
  llm.chat(messages, options)
  → InstrumentedLLMClient → OpenAILikeClient → fetch
  (bypasses SubagentClient — TWO entry paths exist)
```

### After (P5-1 complete)

```
┌────────────────────────────────────────┐
│ pipeline agents (11 × .ts, UNCHANGED)  │
│   BaseAgent.invoke()                   │
│     ctx.runtime.execute(req)           │  ← ONE dispatch line changed
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ PiAiAgentRuntime.execute               │
│   (writing-core/agent-runtime.ts)      │
│   delegates to executeWithInstrumentation
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ executeWithInstrumentation             │  ← module function, NOT a class
│   (writing-core/pi-runner.ts)          │
│   12-step contract (see §4):           │
│     - pre-call degradation if !matched │
│     - silent-failure detect            │
│     - llm.call emit (+ cost)           │
│     - verbose hook fan-out             │
│     - abort signal forwarding          │
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ getModelHandle(profile, slug)          │
│   (writing-core/model-handle.ts)       │
│   API-key path:                        │
│     openaiCompletions.getModel(...)    │
│   (preset & custom both use this)      │
│   OAuth path stub: throw OAuthNotYet   │
└──────────────┬─────────────────────────┘
               ↓
┌────────────────────────────────────────┐
│ pi-ai 0.74.2                           │
│   @earendil-works/pi-ai                │
│   /openai-completions                  │
└────────────────────────────────────────┘

session-handlers (composer chat):
  pipelineHost.buildAgentRuntime(bus)
  runtime.execute({agent:'chat', stage:'chat', messages, route})
  → SAME PiAiAgentRuntime → pi-runner → pi-ai chain
  (UNIFIED entry path with pipeline agents)
```

### Key shifts

- Two LLM paths (pipeline + chat) **merge into one entry**: `runtime.execute()`.
- Instrumentation logic moves from `InstrumentedLLMClient` class to `executeWithInstrumentation` module function. Same behavior, less ceremony.
- `SubagentClient` interface disappears. Agent dispatch happens via `AgentContext.runtime` field.
- pi-ai module paths are exact (`/openai-completions` subpath, not pseudo-`openai-compat`).
- `cost` field threads through `AgentRuntimeResult` + `LlmCallEvent` (populated P5-1, surfaced in UI by P5-4).

---

## §3 Public surfaces

### `writing-core/src/llm/agent-runtime.ts` (new)

```ts
import type {
  AgentName,
  PipelinePhase,
  ResolvedRoute,
} from "@muses/writing-contracts"
import type { EventBus } from "../events/event-bus.js"
import type { ProviderStoreReadable } from "./model-handle.js"

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  // P5-3 will add: stream(req, onDelta): Promise<AgentRuntimeResult>
}

export interface AgentRuntimeRequest {
  readonly agent: AgentName | 'chat'         // 'chat' for composer
  readonly stage: PipelinePhase | 'chat'
  readonly bookId: string
  readonly chapter?: number
  readonly messages: ReadonlyArray<AgentMessage>
  readonly route: ResolvedRoute
  readonly signal?: AbortSignal              // P3-2-1.5 hard-abort plumbing
  readonly sessionId?: string                // runtime generates synthetic if absent
  readonly parentSessionId?: string          // reserved for P6+ nested spawns
}

export interface AgentMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface AgentRuntimeResult {
  readonly content: string
  readonly sessionId: string
  readonly tokens?: { readonly prompt: number; readonly completion: number }
  readonly cost?: number                     // pi-ai usage.cost.total when present
}

export type VerboseCallHandler = (record: VerbosePromptRecord) => void

export interface PiAiAgentRuntimeOptions {
  readonly verboseHandler?: VerboseCallHandler
}

export class PiAiAgentRuntime implements AgentRuntime {
  constructor(
    private readonly providerStore: ProviderStoreReadable,
    private readonly bus: EventBus,
    private readonly options: PiAiAgentRuntimeOptions = {},
  ) {}

  async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    return executeWithInstrumentation(
      this.providerStore, this.bus, this.options.verboseHandler, req,
    )
  }
}
```

### `writing-core/src/llm/pi-runner.ts` (new)

```ts
export async function executeWithInstrumentation(
  providerStore: ProviderStoreReadable,
  bus: EventBus,
  verboseHandler: VerboseCallHandler | undefined,
  req: AgentRuntimeRequest,
): Promise<AgentRuntimeResult>
```

Internally 1:1 replicates the 12-step contract (§4) of the current `InstrumentedLLMClient.chat()`, with the inner `OpenAILikeClient.chat()` call replaced by `pi-ai`'s provider-module complete function (e.g. `openaiCompletions.complete(modelHandle, context, {signal})`).

### `writing-core/src/llm/model-handle.ts` (new)

**Package boundary note**: writing-core must NOT import from `packages/desktop/`. `ProviderProfile` and `PresetProvider` currently live in `packages/desktop/shared/ipc-contract.ts` and are unknown to writing-core. P5-1 defines a writing-core-local `ProviderConfig` interface (narrow subset of desktop's full ProviderProfile, exposing only the fields model-handle needs); desktop's pipeline-host adapts its full `ProviderProfile` to this narrower shape at construction time.

```ts
import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions'
// P5-5 will add: import * as openaiCodexResponses from '@earendil-works/pi-ai/openai-codex-responses'

/** Narrow view of a provider profile, as much as model-handle needs to dispatch.
 *  Defined here (not imported from desktop) to keep writing-core package-boundary
 *  clean. Desktop's pipeline-host maps the full ProviderProfile to this shape. */
export interface ProviderConfig {
  readonly id: string
  readonly kind: 'preset' | 'custom'
  readonly presetId?: string
  readonly baseURL: string
  readonly apiKeySource: 'env' | 'manual'
  readonly apiKeyEnv?: string
  readonly apiKey: string
  // P5-2 schema additions (writing-core sees them via ProviderConfig too):
  readonly useOauth?: boolean
  readonly oauthTokenRef?: string
}

/** Likewise narrow view of a preset entry, for OAuth capability lookup. */
export interface PresetConfig {
  readonly id: string
  readonly oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined
  getActive(): ProviderConfig | undefined
  // Preset lookup is also through this interface so writing-core never
  // hardcodes a catalog. Desktop adapter provides PRESET_CATALOG entries.
  getPreset(id: string): PresetConfig | undefined
}

// Optional in P5-1 (stub); P5-5 supplies real impl
export interface OauthStore {
  get(tokenRef: string): string  // synchronous returning current access token
}

export interface ModelHandle {
  readonly modelSlug: string
  readonly providerSubpath: 'openai-completions'  // only one in P5-1
  readonly handle: ReturnType<typeof openaiCompletions.getModel>
}

export function getModelHandle(
  profile: ProviderConfig,
  modelSlug: string,
  presetLookup: (id: string) => PresetConfig | undefined,
  oauthStore?: OauthStore,
): ModelHandle {
  const preset = profile.kind === 'preset' && profile.presetId
    ? presetLookup(profile.presetId)
    : undefined

  // OAuth branch — stub in P5-1, real in P5-5
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    throw new Error(
      'OAuthNotYetSupported: model-handle OAuth dispatch lands in P5-5',
    )
  }

  // API-key path: all presets + custom are OpenAI-compat
  const apiKey = profile.apiKeySource === 'env'
    ? process.env[profile.apiKeyEnv!] ?? ''
    : profile.apiKey
  return {
    modelSlug,
    providerSubpath: 'openai-completions',
    handle: openaiCompletions.getModel(modelSlug, {
      baseURL: profile.baseURL,
      apiKey,
    }),
  }
}
```

**Desktop adapter** (`packages/desktop/main/pipeline-host.ts`, T7 commit):

```ts
import type { ProviderConfig, PresetConfig, ProviderStoreReadable } from '@muses/writing-core'
import type { ProviderProfile, PresetProvider } from '../shared/ipc-contract.js'
import { PRESET_CATALOG } from './providers/preset-catalog.js'

function toProviderConfig(p: ProviderProfile): ProviderConfig {
  return {
    id: p.id, kind: p.kind, presetId: p.presetId,
    baseURL: p.baseURL, apiKeySource: p.apiKeySource,
    apiKeyEnv: p.apiKeyEnv, apiKey: p.apiKey,
    // P5-2 fields land here when schema migrates:
    useOauth: p.useOauth, oauthTokenRef: p.oauthTokenRef,
  }
}

function toPresetConfig(p: PresetProvider): PresetConfig {
  return {
    id: p.id,
    // P5-2 field:
    oauthProviderKey: p.oauthProviderKey,
  }
}

class ProviderStoreAdapter implements ProviderStoreReadable {
  constructor(private readonly inner: ProviderStore) {}
  get(id: string): ProviderConfig | undefined {
    const p = this.inner.get(id)
    return p ? toProviderConfig(p) : undefined
  }
  getActive(): ProviderConfig | undefined {
    const p = this.inner.getActive()
    return p ? toProviderConfig(p) : undefined
  }
  getPreset(id: string): PresetConfig | undefined {
    const p = PRESET_CATALOG.find(c => c.id === id)
    return p ? toPresetConfig(p) : undefined
  }
}
```

> **Note**: the exact pi-ai 0.74.2 API surface for `openaiCompletions.getModel(...)` will be verified in T1 (install + scaffold) before T2 (model-handle implementation) writes against it. The signature shown here is the expected shape; if pi-ai differs, T2 implementation conforms to actual.

### `writing-core/src/llm/pi-mock.ts` (new)

```ts
import type { AgentName } from '@muses/writing-contracts'
import type {
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from './agent-runtime.js'

export type AgentResponder = (
  req: AgentRuntimeRequest,
) => Promise<AgentRuntimeResult> | AgentRuntimeResult

export class MockAgentRuntime implements AgentRuntime {
  private readonly perAgent = new Map<string, AgentResponder>()
  private defaultResponder?: AgentResponder

  onAgent(name: AgentName | 'chat', responder: AgentResponder): this {
    this.perAgent.set(name, responder)
    return this
  }

  setDefault(responder: AgentResponder): this {
    this.defaultResponder = responder
    return this
  }

  async execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    const responder = this.perAgent.get(req.agent) ?? this.defaultResponder
    if (!responder) {
      throw new Error(
        `MockAgentRuntime: no responder registered for agent='${req.agent}' and no default set`,
      )
    }
    return Promise.resolve(responder(req))
  }
}
```

API mirrors current `MockSubagentClient.onAgent` + `setDefault` — 11 agent tests migrate by changing import paths + type names only.

### `writing-contracts/src/events.ts` (amend)

```ts
export interface LlmCallEvent {
  // ... existing fields ...
  readonly cost?: number   // P5-1 NEW: pi-ai usage.cost.total when available
}
```

### `writing-contracts/src/index.ts` (amend)

- Remove `export * from './subagent.js'` (or named re-exports if used)

---

## §4 `executeWithInstrumentation` contract (12-step)

`pi-runner.ts` must 1:1 replicate the current `InstrumentedLLMClient.chat()` behavior. Each row maps to an existing line range to verify against during implementation.

| # | Step | Current source line | pi-runner implementation |
|---|---|---|---|
| 1 | Resolve provider profile from `req.route.provider` | (session-handlers / pipeline pass it down) | `providerStore.get(req.route.provider)` — throw `ProviderNotFound` if undefined |
| 2 | `getModelHandle(profile, req.route.model, providerStore.getPreset)` | n/a (pi-runner introduces) | model-handle.ts dispatch via `presetLookup` function |
| 3 | `start = Date.now()` + `promptHash = hashMessages(req.messages)` | instrumented-client.ts:121-122 | identical |
| 4 | **Pre-call degradation**: if `!req.route.matched` emit `degradation` event with `source: 'router'`, `reason: 'no route matched the query; fell back to defaults'`, `attemptedAction: 'route for agent=${req.agent}'`, `fallbackAction: 'using defaults model=${req.route.model}'` | instrumented-client.ts:105-119 | identical |
| 5 | Build pi-ai Context: `{ system: messages where role='system' joined, messages: rest mapped to pi-ai turn shape }` | replaces `inner.chat(messages, options)` | per pi-ai 0.74.2 actual API (verified T1) |
| 6 | `await complete(modelHandle.handle, context, { signal: req.signal, temperature: req.route.temperature, maxTokens: req.route.maxTokens })` | OpenAILikeClient.chat internal fetch | pi-ai `openaiCompletions.complete(...)` |
| 7 | **Silent-failure detection**: `promptTokens === 0 && completionTokens === 0 && content.trim() === ''` → emit `degradation` with `source: 'pi-runner.silentFailureDetection'`, same reason text as current | instrumented-client.ts:132-156 | identical |
| 8 | Decide `status`: silent-failure → `'degraded'`; `!route.matched` → `'degraded'`; else `'success'` | instrumented-client.ts:157-161 | identical |
| 9 | Emit `llm.call` event with: `eventId`, `timestamp`, `bookId`, `chapter?`, `agent`, `stage`, `route`, `promptHash`, `durationMs`, `status`, `tokens?`, `cost?` (NEW), `childSessionId?` | instrumented-client.ts:163-178 | identical + cost field |
| 10 | **Verbose hook fan-out**: try `verboseHandler({event, messages: req.messages.map(...), response: content})`; on handler throw emit `degradation` with `source: 'pi-runner.verbosePromptLogger'` (best-effort, must not bubble) | instrumented-client.ts:183-214 | identical |
| 11 | **Catch path**: any throw (including `AbortError`) → emit `llm.call` with `status: 'failed'` + `errorMessage` + same fields as step 9; re-throw | instrumented-client.ts:217-235 | identical |
| 12 | Return `AgentRuntimeResult`: `{ content, sessionId: req.sessionId ?? genId('session'), tokens, cost }` | StandaloneSubagentClient.spawn:55-60 | merged here |

### Invariants asserted in `pi-runner.test.ts`

1. `!route.matched` triggers pre-call `degradation` event with correct shape
2. Silent-failure (empty content + 0 tokens) triggers post-call `degradation` event + `status: 'degraded'`
3. Normal call emits one `llm.call` with `status: 'success'` and `cost` field populated from mocked pi-ai response (`usage.cost.total: 0.0042` → event.cost === 0.0042)
4. `AbortController.abort()` mid-call → `await complete()` throws `AbortError` → emit `llm.call` with `status: 'failed'` + `errorMessage` contains 'abort' → re-throw
5. `verboseHandler` throwing → emit `degradation` (best-effort), LLM result still returned to caller
6. `req.sessionId === undefined` → runtime generates `session-xxx`; result.sessionId starts with `session-`
7. `req.sessionId === 'mySession'` → llm.call event includes `childSessionId: 'mySession'`; result.sessionId === 'mySession'
8. `providerStore.get(req.route.provider) === undefined` → throws `ProviderNotFound: ${id}` before any pi-ai call
9. Verbose record's `messages` field structurally matches `req.messages.map(m => ({role: m.role, content: m.content}))`
10. `cost` field absent from pi-ai response → AgentRuntimeResult.cost undefined; llm.call event has no `cost` key

---

## §5 BaseAgent rewrite + AgentContext change

### `packages/writing-agents/src/base.ts` — BaseAgent.invoke()

**Before** (line 55-74):

```ts
async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
  const prompt = this.loadOwnPrompt();
  const userMessage = this.buildUserMessage(input, ctx);
  const result = await ctx.subagent.spawn({               // ← 1
    agent: this.name,
    stage: ctx.stage,
    bookId: ctx.bookId,
    ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
    systemMessage: prompt.systemPrompt,                   // ← 2
    userMessage,                                          // ← 3
    route: ctx.route,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  return this.parseResponse(result.content, input, ctx);
}
```

**After**:

```ts
async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
  const prompt = this.loadOwnPrompt();
  const userMessage = this.buildUserMessage(input, ctx);
  const result = await ctx.runtime.execute({              // ← 1 rename
    agent: this.name,
    stage: ctx.stage,
    bookId: ctx.bookId,
    ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
    messages: [                                           // ← 2+3 merged
      { role: 'system', content: prompt.systemPrompt },
      { role: 'user', content: userMessage },
    ],
    route: ctx.route,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  return this.parseResponse(result.content, input, ctx);
}
```

Diff: `ctx.subagent.spawn(...)` → `ctx.runtime.execute(...)`; `systemMessage + userMessage` two strings → `messages: [...]` array. **No other changes anywhere in writing-agents.**

### AgentContext type change

`packages/writing-core/src/agent-context.ts` (or wherever `AgentContext` is exported):

```ts
// Before
export interface AgentContext {
  readonly subagent: SubagentClient   // ← removed in T8
  // ... bookId / chapter / stage / route / signal ...
}

// After
export interface AgentContext {
  readonly runtime: AgentRuntime      // ← added in T5
  // ... bookId / chapter / stage / route / signal ... (unchanged)
}
```

**T5 commit transition**: AgentContext temporarily has BOTH `subagent` + `runtime` fields. T6 migrates test mocks. T7 changes pipeline-host construction. T8 removes the temporary `subagent` field. This bisect-friendly intermediate state lasts at most 3 commits.

### Per-agent files — zero changes

The 11 LLM-calling agent source files (`architect.ts`, `auditor.ts`, `composer.ts`, `consolidator.ts`, `extractor.ts`, `foundation-reviewer.ts`, `planner.ts`, `reconciler.ts`, `reviser.ts`, `revision-relevance-reviewer.ts`, `writer.ts`) only override `buildUserMessage` + `parseResponse`. They don't touch the dispatch line. Zero diffs.

### Test mock migration (T6)

`packages/writing-agents/src/foundation-reviewer.test.ts:2,137` (and 10 sibling test files following the same pattern):

```ts
// Before
import type { SubagentSpawnRequest } from '@muses/writing-contracts'
// ...
const subagent = {
  spawn: vi.fn(async (req: SubagentSpawnRequest) => {
    return { content: '...', sessionId: 'mock-session' }
  }),
}

// After
import type { AgentRuntimeRequest } from '@muses/writing-core'
// ...
const runtime = {
  execute: vi.fn(async (req: AgentRuntimeRequest) => {
    return { content: '...', sessionId: 'mock-session' }
  }),
}
```

Mechanical change: import path + interface name + method name + (if applicable) destructuring of `req.systemMessage / req.userMessage` becomes `req.messages[0].content / req.messages[1].content`.

---

## §6 `buildAgentRuntime` factory location

### Package boundary table

| Layer | Owner | Contents |
|---|---|---|
| Interface + base class | `writing-core/src/llm/agent-runtime.ts` | `AgentRuntime` interface, `PiAiAgentRuntime` impl, `MockAgentRuntime` (for tests) |
| Factory (Electron-aware) | `packages/desktop/main/pipeline-host.ts` | `buildAgentRuntime(bus): AgentRuntime` — wires real Electron-side `providerStore` + `verboseLogger` into `PiAiAgentRuntime` constructor |
| Old factory deletions | `packages/desktop/main/pipeline-host.ts` | `buildSubagentClient(bus)` + `buildLLMClient()` removed in T7 |

### `PipelineHost` interface evolution

```ts
// Before (T7 input)
export interface PipelineHost {
  buildSubagentClient(bus?: unknown): SubagentClient     // ← removed
  buildLLMClient(): InstrumentedLLMClient                // ← removed
  // ... existing other methods unchanged ...
}

// After (T7 output)
export interface PipelineHost {
  buildAgentRuntime(bus?: unknown): AgentRuntime         // ← added
  // ... existing other methods unchanged ...
}
```

### Factory implementation sketch

```ts
// packages/desktop/main/pipeline-host.ts
import { PiAiAgentRuntime, type AgentRuntime } from '@muses/writing-core'

export class PipelineHostImpl implements PipelineHost {
  constructor(
    private readonly providerStore: ProviderStore,
    private readonly verboseLogger?: VerbosePromptLogger,
  ) {}

  buildAgentRuntime(bus: EventBus): AgentRuntime {
    return new PiAiAgentRuntime(
      this.providerStore,
      bus,
      this.verboseLogger
        ? { verboseHandler: (r) => this.verboseLogger!.log(r) }
        : {},
    )
  }
}
```

### Why factory lives in `desktop`, not `writing-core`

- `ProviderStore` impl lives in `desktop/main/providers/provider-store.ts` (Electron app-data dir + safeStorage API-key encryption). writing-core cannot import Electron.
- `VerbosePromptLogger` writes via Node `fs` (OK in writing-core), but target path resolution depends on `BookManager` (in desktop).
- P5-5 will add `oauthStore` constructor param to model-handle — strong Electron dependency (safeStorage). Placing the factory in desktop from day one avoids future relocation churn.
- `writing-core` exports stay pure (classes + interfaces + types); all construction sites are in desktop. This keeps writing-core consumable by future hosts (CLI / web / mobile) without Electron coupling.

---

## §7 session-handlers chat path migration

### Current (`packages/desktop/main/ipc/session-handlers.ts:116-167`)

```ts
async appendMessage(input) {
  // ...
  const llm = this.deps.pipelineHost.buildLLMClient()     // ← replace
  const llmMessages: LlmChatMessage[] = [
    { role: 'system', content: systemMsg },
    ...history.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: input.text },
  ]
  const response = await llm.chat({                       // ← replace
    agent: pickAgentName(session) as 'reviser' | 'planner',
    stage: 'chat' as ...,
    bookId: session.bookId ?? 'scratch',
    messages: llmMessages,
    route: {
      matched: false,
      provider: 'openai-like',                            // ← literal
      model: provider.defaultModel,
      temperature: provider.temperature,
    },
  })
  // ...
}
```

### After P5-1

```ts
async appendMessage(input) {
  // ...
  const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
  const messages: AgentMessage[] = [
    { role: 'system', content: systemMsg },
    ...history.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: input.text },
  ]
  const result = await runtime.execute({
    agent: 'chat',                                        // ← 'chat' literal (new agent name)
    stage: 'chat',
    bookId: session.bookId ?? 'scratch',
    messages,
    route: {
      matched: false,                                     // unchanged (synthetic)
      provider: provider.id,                              // ← real profile id
      model: provider.defaultModel,
      temperature: provider.temperature,
    },
  })
  // result.content → store as assistantText
  // result.tokens  → store as assistantTokens
  // result.cost    → store in llmCallDetail.cost (P5-1 writes; P5-4 UI surfaces)
  // ...
}
```

### Methods affected

`session-handlers.ts` has three call sites for the composer chat LLM:

1. `appendMessage` (line 116)
2. `regenerateLast` (line 185) — via private `chatForSession()`
3. `editAndResend` (line 256) — via private `chatForSession()`

Migrating `chatForSession()` once covers `regenerateLast` + `editAndResend`. `appendMessage` has its own inline call (line 124-147) that also migrates.

### `SessionHandlersDeps` gains `bus`

If `SessionHandlersDeps` does not already include `bus: EventBus`, T7 adds it (and updates `wireSessionHandlers` construction site to pass it from main/index.ts). Verify at T7 implementation.

### Composer chat Router semantics preserved

`route.matched: false` continues to trigger pre-call `degradation` event per the standard contract. P5-1 does NOT add composer-chat to the Router resolution path — that's part of G Routing back-half (P6+). Composer chat remains "use active provider's defaultModel + synthetic route" in P5-1.

---

## §8 Test strategy

| File | Action | Content |
|---|---|---|
| `writing-core/src/llm/pi-runner.test.ts` | **new** | 10 invariants from §4. `vi.mock('@earendil-works/pi-ai/openai-completions', ...)` hoisted mock; assertions on bus.emit calls, error paths, sessionId generation, cost threading |
| `writing-core/src/llm/model-handle.test.ts` | **new** | Cases: preset kind / custom kind / env-key vs manual / missing apiKey edge / OAuth stub throw `OAuthNotYetSupported` |
| `writing-core/src/llm/agent-runtime.test.ts` | **new** | `PiAiAgentRuntime.execute()` delegates to `executeWithInstrumentation` with correct args (spy verification) |
| `writing-core/src/llm/pi-mock.test.ts` | **new** | `MockAgentRuntime`: `onAgent` resolves per-agent responder; `setDefault` fallback; unregistered + no default throws clear error |
| `writing-agents/src/foundation-reviewer.test.ts` | **edit** | Migration shown in §5 |
| `writing-agents/src/{architect,auditor,composer,consolidator,extractor,planner,reconciler,reviser,writer,revision-relevance-reviewer}.test.ts` | **edit** | Same mechanical migration (1-5 line diffs each) |
| `writing-agents/src/smoke.test.ts` | **edit** | Same as agent tests |
| `packages/desktop/main/pipeline-host.test-utils.ts` | **edit** | `make...Result(req: SubagentSpawnRequest)` → `(req: AgentRuntimeRequest)`; mock factory returns `MockAgentRuntime` instance instead of `SubagentClient` instance |
| `packages/desktop/main/pipeline-host.test.ts` (if exists) | **edit** | Assertions on `buildAgentRuntime` instead of `buildSubagentClient`/`buildLLMClient` |
| `packages/desktop/main/ipc/session-handlers.test.ts` (if exists) | **edit** | Chat path mock receives `runtime` not `llm` |
| `packages/desktop/main/integration/p5-pipeline-live.test.ts` | **new, gated** | `it.skipIf(!process.env.PI_AI_LIVE_KEY)`: configures a cheap profile (gpt-4o-mini via uiuiapi or deepseek-v3), runs `begin-chapter` full pipeline once, asserts chapter file landed + total `cost` field > 0 and < $0.10 |
| `writing-core/src/llm/{client,openai-like-client,instrumented-client,standalone-subagent-client,mock-subagent-client,mock-provider}.test.ts` | **delete** | 6 test files deleted alongside their source files in T8 |

### vitest mock strategy for `pi-runner.test.ts`

```ts
vi.mock('@earendil-works/pi-ai/openai-completions', () => ({
  getModel: vi.fn((slug, opts) => ({ __mockHandle: true, slug, opts })),
  complete: vi.fn(async (handle, ctx, opts) => ({
    content: 'mock response',
    usage: { input: 100, output: 50, cost: { total: 0.0042 } },
  })),
}))
```

The exact mock surface depends on pi-ai 0.74.2 actual API (verified in T1 before T3 mocks land).

### Build / typecheck / test gate

Every internal commit (T1-T8, +T9) must pass:
```
pnpm install
pnpm typecheck
pnpm test
```
T7 additionally requires manual smoke: `pnpm dev` → send a chat message → see assistant response in canvas. T9 requires `PI_AI_LIVE_KEY` env set.

---

## §9 Internal commit decomposition

8 sequential commits inside the P5-1 worktree. Each independently passes `pnpm test`. After T8 the P5-1 sub-project boundary is the merge / fast-forward into `feat/gui-rewrite`.

| # | Commit subject | Content | Gate |
|---|---|---|---|
| **T1** | `P5-1 T1: install pi-ai 0.74.2 + scaffold types` | `writing-core/package.json` adds `'@earendil-works/pi-ai': '0.74.2'` (exact pin). Empty skeletons of `pi-runner.ts` / `model-handle.ts` / `agent-runtime.ts` / `pi-mock.ts` (types + functions throwing `'not implemented'`). Write 5-minute `verify-pi-ai.ts` script (not committed) to confirm actual pi-ai 0.74.2 API shape; adjust §3 / §4 spec if drifted. | `pnpm install && pnpm typecheck` pass |
| **T2** | `P5-1 T2: model-handle.ts dispatch + tests` | `getModelHandle()` complete (API-key path only; OAuth stub throws). `model-handle.test.ts` 6+ cases. `model-classes.ts` adds pi-ai-recommended model ids (one-shot import per Risk #8). | `pnpm test model-handle` green; full test still green |
| **T3** | `P5-1 T3: pi-runner.ts executeWithInstrumentation + 12-step contract tests` | Complete pi-runner.ts. `pi-runner.test.ts` 10 invariants from §4. verboseHandler / silent-failure / abort / cost / sessionId / route degradation all asserted. | `pnpm test pi-runner` green; full test green |
| **T4** | `P5-1 T4: agent-runtime.ts + pi-mock.ts + tests` | `PiAiAgentRuntime` + `MockAgentRuntime`. `agent-runtime.test.ts` + `pi-mock.test.ts`. | `pnpm test agent-runtime pi-mock` green; full test green |
| **T5** | `P5-1 T5: AgentContext.runtime + BaseAgent.invoke rewrite` | `AgentContext` gains `runtime` (keeps `subagent` as deprecated parallel field for transition). `BaseAgent.invoke` switches to `ctx.runtime.execute`. pipeline-host construction populates BOTH fields during this window. **Zero agent source file changes.** | `pnpm test writing-agents` green (agents now run on new path; old path exists but unused inside BaseAgent) |
| **T6** | `P5-1 T6: migrate 11 agent test mocks + smoke` | Mechanical migration: foundation-reviewer + auditor + composer + consolidator + extractor + planner + reconciler + reviser + writer + revision-relevance-reviewer + smoke. Each test's mock changes `SubagentSpawnRequest → AgentRuntimeRequest`, `spawn → execute`, two-string-args → messages-array. | `pnpm test writing-agents` green |
| **T7** | `P5-1 T7: pipeline-host buildAgentRuntime + session-handlers chat path` | pipeline-host: adds `buildAgentRuntime`, removes `buildSubagentClient` + `buildLLMClient` from interface; `PipelineHostImpl` instantiates `PiAiAgentRuntime`. session-handlers: 3 chat call sites (`appendMessage` / `regenerateLast` via `chatForSession` / `editAndResend` via `chatForSession`) migrate to `runtime.execute`; `route.provider` uses real profile id. pipeline-host.test-utils mocks migrate to `MockAgentRuntime`. | `pnpm test packages/desktop` green; manual `pnpm dev` smoke: send chat message + see response |
| **T8** | `P5-1 T8: delete old llm files + writing-contracts/subagent.ts` | Delete `writing-core/src/llm/{client,openai-like-client,instrumented-client,standalone-subagent-client,mock-subagent-client,mock-provider}.ts` + their `.test.ts` (12 files). Delete `writing-contracts/src/subagent.ts` + index re-export. Remove `AgentContext.subagent` field (the temporary parallel left by T5). | `pnpm typecheck && pnpm test && pnpm build` all green; full repo grep for `SubagentClient \| SubagentSpawnRequest \| SubagentSpawnResult` returns zero hits |
| **T9 (optional, gated)** | `P5-1 T9: live integration test` | `packages/desktop/main/integration/p5-pipeline-live.test.ts` new. `it.skipIf(!process.env.PI_AI_LIVE_KEY)`. End-to-end: configure cheap profile (gpt-4o-mini or deepseek-v3) → run `begin-chapter` once on small fixture → assert chapter file written, audit reports written, total cost > 0, total cost < $0.10. CI without env: skip silently. | `PI_AI_LIVE_KEY=xxx pnpm test p5-pipeline-live` passes locally |

### Why T5 keeps `subagent` field temporarily

T5 (BaseAgent rewrite) requires AgentContext to expose `runtime`. T6 (test mocks) requires the mocks to provide a `runtime` instance. T7 (pipeline-host) is where the real construction switches from `StandaloneSubagentClient` to `PiAiAgentRuntime`. If T5 deletes `subagent` immediately, T5 commit cannot pass `pnpm test` because pipeline-host still constructs the old subagent and test mocks still expose `spawn`. Keeping `subagent` as a parallel field for T5+T6+T7 commits lets each commit pass tests independently; T8 then deletes the deprecated field as the final cleanup.

### Estimated LOC churn

- T1: ~50 lines (package.json + 4 empty skeletons)
- T2: ~200 lines (model-handle + tests)
- T3: ~400 lines (pi-runner + tests)
- T4: ~200 lines (agent-runtime + pi-mock + tests)
- T5: ~30 lines (BaseAgent invoke + AgentContext type)
- T6: ~150 lines across 11 test files (1-5 lines each)
- T7: ~100 lines (pipeline-host + session-handlers + test-utils)
- T8: -800 lines (mass delete of 12 source/test files + subagent.ts)

Net: ~1300 lines added, ~800 deleted. **~500 net new LOC; ~2100 lines touched** — substantially smaller than master spec's earlier "~2000 LOC churn" rough estimate.

---

## §10 Deletes — complete list

Executed in T8 commit:

**`packages/writing-core/src/llm/` — 6 source files**:
- `client.ts`
- `openai-like-client.ts`
- `instrumented-client.ts`
- `standalone-subagent-client.ts`
- `mock-subagent-client.ts`
- `mock-provider.ts`

**`packages/writing-core/src/llm/` — 6 test files**:
- `openai-like-client.test.ts`
- `instrumented-client.test.ts`
- `standalone-subagent-client.test.ts`
- `mock-subagent-client.test.ts`
- `mock-provider.test.ts`
- (`client.test.ts` if it exists — verify at T8)

**`packages/writing-contracts/src/`**:
- `subagent.ts` (entire file)

**Edits at T8**:
- `packages/writing-contracts/src/index.ts` — remove `export * from './subagent.js'` (or named re-exports)
- `packages/writing-core/src/agent-context.ts` (or wherever) — remove `AgentContext.subagent` field (the temporary parallel from T5)
- `packages/desktop/main/pipeline-host.ts` — interface declaration removes `buildSubagentClient` + `buildLLMClient` (their implementations already removed in T7)
- `packages/desktop/main/pipeline-host.test-utils.ts` — remove any residual `SubagentSpawnRequest/Result` types (T6 already migrated functional bits)

**Preserved (verify untouched)**:
- `packages/writing-core/src/routing/router.ts` + `model-classes.ts`
- `packages/writing-contracts/src/{routing,events,pipeline,agent,state,style,proposal,audit}.ts` (events.ts adds cost field but doesn't get deleted)
- All 11 agent source files in `packages/writing-agents/src/`
- `packages/omo-adapter/` entire package
- `packages/writing-core/src/audit-trail/verbose-prompt-logger.ts`

**Final grep gate**:
```
rg "SubagentClient\|SubagentSpawnRequest\|SubagentSpawnResult\|InstrumentedLLMClient\|OpenAILikeClient" packages/
```
Must return zero hits across `packages/` (matches in `docs/` are historical plan/spec references, acceptable).

---

## §11 Risks + cross-sub-project contracts

### Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | **pi-ai 0.74.2 actual API shape may differ from §3 / §4 sketches** (getModel / complete signature, options shape, usage field path) | High | T1 commit's first action: write 5-minute `verify-pi-ai.ts` script (not committed) reading pi-ai's dist exports + running a smoke call. Reconcile §3 / §4 spec values with reality before T2 starts. If significantly different → amend spec inline then continue. |
| 2 | **pi-ai 0.74.2 AbortSignal support** — whether each provider module's `complete()` accepts `signal` in options | Medium | T1 verify-pi-ai.ts script tests `AbortController.abort()` mid-call; expects `AbortError`. If unsupported → P3-2-1.5 hard-abort chain breaks. Fallback: pi-runner wraps with race + AbortSignal listener, throwing AbortError manually on abort. |
| 3 | **pi-ai `usage.cost` field path / unit** — spec assumes `usage.cost.total` USD float; reality may be `usage.totalCost` or absent | Low | T1 verify-pi-ai.ts records actual usage object shape. T3 implementation uses actual path. If absent → `cost` stays undefined; P5-4 UI handles undefined gracefully (no cost row). |
| 4 | **legacy-node20 track long-term lock** — pi-ai 0.76+ improvements won't backport to 0.74.x | Medium | Accepted trade-off. Future forced bump (e.g. when OAuth/streaming event-shape changes land in pi-ai 0.76+) becomes an independent "infra bump" sub-project: Node 22 + Electron 35+ + pi-ai latest. Decoupled from P5/P6 sub-project sequencing. |
| 5 | **T5 transition window has both `subagent` + `runtime` fields on AgentContext** — breaks "single source of truth" briefly | Low | Accepted. Documented as bisect-friendly transition; collapses to clean state at T8. git bisect granularity remains sub-project boundary. |
| 6 | **session-handlers cancel/abort interactions** after P3-2-1 cancel-unification + P3-2-1.5 hard-abort — `route.provider` literal `'openai-like'` changes to real profile id; pi-runner's `providerStore.get(provider.id)` must always find an active profile | Medium | T7 implementation gate: read current `session-handlers.ts` cancel path; verify `providerStore.get(provider.id)` returns non-null for the active profile in normal flow. If not found, pi-runner throws `ProviderNotFound` rather than silent fail. |
| 7 | **Pipeline behavioral regression** — pi-ai vs OpenAILikeClient may serialize system messages / handle JSON mode / clamp temperature differently | Medium | T9 live integration test is the only practical coverage. T9 MUST pass (real chapter ≥300 chars + audit reports written + total cost > 0) before P5-1 declares done. |
| 8 | **ProseClassMixing guard `model-classes.ts` stale vs pi-ai model registry** — user configures `gpt-5-mini` but `model-classes` doesn't know it → guard silently no-ops | Low | T2 commit: while writing model-handle, populate `model-classes.ts` with PRESET_CATALOG's known model slugs (GPT-5, GPT-5-mini, DeepSeek-V3, DeepSeek-Reasoner, opencode-go/deepseek-flash, etc). Unknown models continue current fallback (skip check). |
| 9 | **VerbosePromptLogger schema change** — old verbose JSON dumps used `ChatMessage[]` field name; new logs use `AgentMessage[]` (structurally identical) | Low | T3: verboseHandler signature stays `({event, messages, response})`. The `messages` field is a structurally-equivalent type alias change. Old log files are historical archives; new logs use new type names (still inspectable). |
| 10 | **session JSON `cost` field written but UI doesn't show** (P5-1 → P5-4 gap) | Low | Accepted. Sessions saved after T7 will already contain cost in `llmCallDetail.cost`. P5-4 LogsDivision / TranscriptDivision implementation reads existing data — no migration. |
| 11 | **ProviderConfig duplication in writing-core vs ProviderProfile in desktop** — both describe a provider's connection settings; if desktop's ProviderProfile schema evolves, writing-core's ProviderConfig must keep matching subset | Medium | Adapter in pipeline-host (`toProviderConfig`) is the single conversion point; one place to update on schema drift. typecheck catches structural mismatches because ProviderConfig fields are required (kind/baseURL/apiKey/apiKeySource) — adding a NEW field to ProviderProfile won't break the adapter, but renaming/removing one breaks compile loudly. Future option (P6+): lift `ProviderProfile` to `writing-contracts` as the source of truth, drop the duplication. Not in P5-1 scope. |

### Cross-sub-project delivery contracts

P5-1's outputs that downstream sub-projects consume:

| Downstream sub | What P5-1 delivers | Commit point |
|---|---|---|
| **P5-3** (streaming) | `AgentRuntime` interface reserves `stream(req, onDelta)` slot (P5-1 stubs as commented-out method signature in agent-runtime.ts). `pi-runner.ts` later adds `streamWithInstrumentation()` paralleling `executeWithInstrumentation`. | T4 commit — agent-runtime.ts signature placeholder |
| **P5-4** (cost) | `LlmCallEvent.cost?: number` schema field already in events.ts; pi-runner already emits it when pi-ai provides usage.cost.total; `AgentRuntimeResult.cost?: number` already in result. P5-4 only adds UI consumption. | T3 commit — cost end-to-end via pi-runner |
| **P5-6** (popovers + per-message override) | `AgentRuntime.execute` already accepts arbitrary `messages` array; `metadata.modelOverride` (P5-6 will set in ChatMessage) is consumed by session-handlers when constructing the route; `metadata.reasoningLevel` passed via pi-ai Context's `thinking` field (P5-1 ignores; P5-6 wires). | T7 commit — session-handlers is the integration point |
| **P5-2** (schema) | `getModelHandle` already has `oauthStore?` parameter slot + OAuth branch with stub throw. P5-2 lands `useOauth` + `oauthTokenRef` + `oauthProviderKey` schema. P5-5 removes the stub throw and connects oauthStore. | T2 commit — model-handle signature reserves OAuth branch |
| **P5-5** (OAuth) | model-handle's commented `import * as openaiCodexResponses from '@earendil-works/pi-ai/openai-codex-responses'` reservation. P5-5 uncomments + writes the OAuth dispatch branch + provides real `OauthStore` impl. | T2 commit — type signatures pre-reserved |

---

## §12 Next step

After P5-1 spec is committed and user-reviewed:

1. Invoke `superpowers:writing-plans` skill on this spec. Output: implementation plan with T1-T8 (+T9) as discrete tasks, each containing verbatim code, test commands, and commit message templates.
2. Per CLAUDE.md routing:
   - **T1 (install + scaffold), T2 (model-handle), T4 (agent-runtime + pi-mock)** → **agy** + Opus verify. Heavy boilerplate, low semantic risk.
   - **T3 (pi-runner 12-step contract), T7 (pipeline-host + session-handlers integration), T9 (live integration)** → **Codex**. Filesystem CRUD + real integration tests + production behavior parity.
   - **T5 (BaseAgent rewrite), T6 (11 test migrations), T8 (mass delete)** → **agy** + Opus verify. Mechanical, predictable diff shapes.
3. Final P5-1 ship gate: T8 typecheck/test/build green + T9 live integration pass + cross-commit Opus dual review across T1-T8.

This sub-project boundary is the foundation for the rest of P5. P5-3 / P5-4 / P5-6 / P5-2 / P5-5 brainstorms each open a separate worktree off `feat/gui-rewrite` (post-P5-1 tip) and reference this spec as their predecessor.
