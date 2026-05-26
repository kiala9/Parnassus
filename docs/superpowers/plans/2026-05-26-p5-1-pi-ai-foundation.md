# P5-1 · Pi-AI Foundation + Agent Runtime Rewrite — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [docs/superpowers/specs/2026-05-26-p5-1-pi-ai-foundation-design.md](../specs/2026-05-26-p5-1-pi-ai-foundation-design.md)

**Goal:** Replace LLMClient + InstrumentedLLMClient + SubagentClient + OpenAILikeClient with pi-ai 0.74.2-based transport. Pipeline agents + composer chat unify behind one `AgentRuntime` interface. Zero user-visible behavior change.

**Architecture:** Atomic sub-project, internally decomposed into 8 sequential commits (T1-T8) + optional gated live test (T9). Each commit independently passes `pnpm test`. BaseAgent.invoke changes one dispatch line; the 11 writing-agent source files are zero-diff. Package boundary preserved via writing-core-local `ProviderConfig` interface + desktop-side adapter.

**Tech Stack:**
- `@earendil-works/pi-ai` `0.74.2` (legacy-node20 dist-tag, exact pin)
- Node 20 LTS, TypeScript 5.6+, pnpm workspace
- vitest for unit tests (existing harness)
- Electron 33+ for desktop main / renderer (unchanged)

---

## Setup notes

**Worktree (do this before T1):** create an isolated worktree off `feat/gui-rewrite` via the `superpowers:using-git-worktrees` skill. All T1-T8 commits land in this worktree; T8 final state merges/fast-forwards into `feat/gui-rewrite`.

**Routing (per CLAUDE.md):**
- T1 install + scaffold, T2 model-handle, T4 agent-runtime + pi-mock, T5 BaseAgent rewrite, T6 mass test-mock migration, T8 mass delete → **agy** + mandatory Opus verify (boilerplate-heavy, mechanical shape)
- T3 pi-runner 12-step contract, T7 pipeline-host + session-handlers + test-utils → **Codex** (production behavior + integration risk)
- T9 live integration → **Codex**

Final P5-1 sub-project ship gate: cross-commit Opus DRB across T1-T8.

**Test commands cheatsheet:**
- `pnpm test` — full repo test (vitest)
- `pnpm typecheck` — all packages typecheck
- `pnpm build` — production build (Electron + Vite)
- `pnpm test <pattern>` — vitest filtered (e.g. `pnpm test pi-runner`)
- `pnpm --filter @muses/writing-core test` — package-scoped

---

## Task T1: Install pi-ai 0.74.2 + scaffold skeletons

**Goal:** Land the pi-ai dependency at exact `0.74.2` and create empty skeleton files for the four new writing-core modules. No behavior change; everything still goes through the old code paths. After T1, `verify-pi-ai.ts` (NOT committed) records the actual pi-ai 0.74.2 API surface so T2/T3 can write against verified shapes.

**Files:**
- Modify: `packages/writing-core/package.json` (add dep)
- Modify: `pnpm-lock.yaml` (regenerated)
- Create: `packages/writing-core/src/llm/pi-runner.ts`
- Create: `packages/writing-core/src/llm/model-handle.ts`
- Create: `packages/writing-core/src/llm/agent-runtime.ts`
- Create: `packages/writing-core/src/llm/pi-mock.ts`
- Create (NOT commit): `packages/writing-core/verify-pi-ai.ts`

---

- [ ] **Step T1.1: Add pi-ai exact pin to writing-core/package.json**

Open `packages/writing-core/package.json`. Find the `dependencies` block. Add the entry (alphabetized):

```json
{
  "dependencies": {
    "@earendil-works/pi-ai": "0.74.2",
    ...existing deps...
  }
}
```

**Critical**: the version string is `"0.74.2"` — NOT `"^0.74.2"` or `"~0.74.2"`. Exact pin.

- [ ] **Step T1.2: Install + verify lockfile**

Run:
```
pnpm install
```
Expected: `@earendil-works/pi-ai` and its sub-deps (anthropic SDK, openai SDK, google genai, bedrock client, mistral SDK, undici-related) appear in `pnpm-lock.yaml`. No warnings about Node version mismatch (we're on legacy-node20 track).

If pnpm prints `EBADENGINE` or similar Node version warning, the dist-tag landed wrong; verify `pnpm view @earendil-works/pi-ai@0.74.2 engines` returns `node: ">=20.0.0"` not `">=22.19.0"`. If wrong version pulled, stop and re-check the package.json line.

- [ ] **Step T1.3: Create verify-pi-ai.ts (NOT committed, in `.gitignore` already via `verify-*.ts` if present, else add to local exclude)**

Create `packages/writing-core/verify-pi-ai.ts`:

```ts
/**
 * NOT committed. T1 only. Run with `tsx packages/writing-core/verify-pi-ai.ts`.
 * Records pi-ai 0.74.2 actual API surface so T2/T3 can write against reality.
 *
 * Outputs the actual function names + signatures of openai-completions submodule
 * + a tiny live call result if PI_AI_LIVE_KEY is set.
 */
import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions'
import * as core from '@earendil-works/pi-ai'

console.log('=== @earendil-works/pi-ai exports (default) ===')
console.log(Object.keys(core))

console.log('=== /openai-completions exports ===')
console.log(Object.keys(openaiCompletions))

// Try inspecting getModel if it exists
const getModel = (openaiCompletions as any).getModel
if (typeof getModel === 'function') {
  console.log('getModel signature (toString):')
  console.log(getModel.toString().slice(0, 500))
}

// Live smoke (optional)
if (process.env.PI_AI_LIVE_KEY && process.env.PI_AI_LIVE_BASEURL) {
  const complete = (openaiCompletions as any).complete
  if (typeof complete !== 'function') {
    console.log('NOTE: complete function not found in /openai-completions exports')
    process.exit(0)
  }
  const model = getModel('gpt-4o-mini', {
    baseURL: process.env.PI_AI_LIVE_BASEURL,
    apiKey: process.env.PI_AI_LIVE_KEY,
  })
  const ctx = { system: 'reply with one word', messages: [{ role: 'user', content: 'ping' }] }
  const result = await complete(model, ctx, {})
  console.log('=== Live result shape ===')
  console.log(JSON.stringify(result, null, 2))
}
```

Run:
```
pnpm exec tsx packages/writing-core/verify-pi-ai.ts
```

Expected: prints actual export keys for the package + the `/openai-completions` subpath. If `PI_AI_LIVE_KEY` env is set, also prints the actual usage object shape (so we know if it's `usage.cost.total` or some other path).

**Action on findings:**
- If actual API differs from spec §3 (e.g. `getModel` doesn't exist or signature differs), record findings in commit message + amend spec §3 / §4 inline before T2.
- If actual `usage` shape differs (e.g. no `cost` field), record in commit message; T3 implementation handles undefined cost.
- If `AbortController.abort()` smoke not done here, T3 covers it in the runtime tests.

- [ ] **Step T1.4: Create empty skeleton `pi-runner.ts`**

Create `packages/writing-core/src/llm/pi-runner.ts`:

```ts
/**
 * pi-runner — wraps pi-ai with the project's instrumentation contract.
 *
 * `executeWithInstrumentation` is the single non-streaming dispatch function.
 * Emits llm.call + degradation events via the provided EventBus. Preserves
 * silent-failure detection + verbose hook fan-out behavior from the old
 * InstrumentedLLMClient.
 *
 * T1: empty skeleton. T3 lands the 12-step contract implementation.
 */

import type { EventBus } from '../events/event-bus.js'
import type {
  AgentRuntimeRequest,
  AgentRuntimeResult,
  VerboseCallHandler,
} from './agent-runtime.js'
import type { ProviderStoreReadable } from './model-handle.js'

export async function executeWithInstrumentation(
  _providerStore: ProviderStoreReadable,
  _bus: EventBus,
  _verboseHandler: VerboseCallHandler | undefined,
  _req: AgentRuntimeRequest,
): Promise<AgentRuntimeResult> {
  throw new Error('pi-runner: not implemented (T3 lands the 12-step contract)')
}
```

- [ ] **Step T1.5: Create empty skeleton `model-handle.ts`**

Create `packages/writing-core/src/llm/model-handle.ts`:

```ts
/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1 only supports the API-key path through pi-ai's /openai-completions submodule.
 * OAuth branch is stubbed to throw; P5-5 fills it in.
 *
 * T1: types only. T2 lands the dispatch implementation.
 */

// Narrow view of a provider profile. Defined here (not imported from desktop)
// to keep writing-core package-boundary clean. Desktop's pipeline-host maps
// the full ProviderProfile to this shape via an adapter.
export interface ProviderConfig {
  readonly id: string
  readonly kind: 'preset' | 'custom'
  readonly presetId?: string
  readonly baseURL: string
  readonly apiKeySource: 'env' | 'manual'
  readonly apiKeyEnv?: string
  readonly apiKey: string
  // P5-2 schema additions:
  readonly useOauth?: boolean
  readonly oauthTokenRef?: string
}

export interface PresetConfig {
  readonly id: string
  // P5-2 field:
  readonly oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined
  getActive(): ProviderConfig | undefined
  getPreset(id: string): PresetConfig | undefined
}

// Optional in P5-1 (stub); P5-5 supplies real impl
export interface OauthStore {
  get(tokenRef: string): string
}

export interface ModelHandle {
  readonly modelSlug: string
  readonly providerSubpath: 'openai-completions'
  readonly handle: unknown  // T2 narrows to pi-ai's actual return type
}

export function getModelHandle(
  _profile: ProviderConfig,
  _modelSlug: string,
  _presetLookup: (id: string) => PresetConfig | undefined,
  _oauthStore?: OauthStore,
): ModelHandle {
  throw new Error('model-handle: not implemented (T2 lands dispatch)')
}
```

- [ ] **Step T1.6: Create empty skeleton `agent-runtime.ts`**

Create `packages/writing-core/src/llm/agent-runtime.ts`:

```ts
/**
 * agent-runtime — unified entry point for both pipeline agents and composer chat.
 *
 * Replaces the old SubagentClient interface + StandaloneSubagentClient impl
 * + the parallel buildLLMClient path used by session-handlers. After P5-1,
 * everything that talks to an LLM goes through `AgentRuntime.execute`.
 *
 * T1: types + class skeleton. T4 lands real implementation.
 */

import type {
  AgentName,
  PipelinePhase,
  ResolvedRoute,
} from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import type { VerbosePromptRecord } from '../audit-trail/verbose-prompt-logger.js'
import type { ProviderStoreReadable } from './model-handle.js'
import { executeWithInstrumentation } from './pi-runner.js'

export interface AgentRuntime {
  execute(req: AgentRuntimeRequest): Promise<AgentRuntimeResult>
  // P5-3 will add: stream(req, onDelta): Promise<AgentRuntimeResult>
}

export interface AgentRuntimeRequest {
  readonly agent: AgentName | 'chat'
  readonly stage: PipelinePhase | 'chat'
  readonly bookId: string
  readonly chapter?: number
  readonly messages: ReadonlyArray<AgentMessage>
  readonly route: ResolvedRoute
  readonly signal?: AbortSignal
  readonly sessionId?: string
  readonly parentSessionId?: string
}

export interface AgentMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface AgentRuntimeResult {
  readonly content: string
  readonly sessionId: string
  readonly tokens?: { readonly prompt: number; readonly completion: number }
  readonly cost?: number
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
      this.providerStore,
      this.bus,
      this.options.verboseHandler,
      req,
    )
  }
}
```

- [ ] **Step T1.7: Create empty skeleton `pi-mock.ts`**

Create `packages/writing-core/src/llm/pi-mock.ts`:

```ts
/**
 * pi-mock — MockAgentRuntime test helper. API mirrors the old MockSubagentClient
 * (onAgent + setDefault) so the 11 agent tests migrate by import-path swap only.
 *
 * T1: skeleton. T4 lands real implementation.
 */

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
  onAgent(_name: AgentName | 'chat', _responder: AgentResponder): this {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }

  setDefault(_responder: AgentResponder): this {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }

  async execute(_req: AgentRuntimeRequest): Promise<AgentRuntimeResult> {
    throw new Error('pi-mock: not implemented (T4 lands impl)')
  }
}
```

- [ ] **Step T1.8: Run typecheck + test**

Run:
```
pnpm typecheck
```
Expected: PASS (all skeletons type-clean; no consumer changes anywhere; no runtime call into the throwing functions).

Run:
```
pnpm test
```
Expected: PASS — all existing tests still green (skeletons unused by any consumer).

- [ ] **Step T1.9: Commit T1**

```bash
git add packages/writing-core/package.json pnpm-lock.yaml \
  packages/writing-core/src/llm/pi-runner.ts \
  packages/writing-core/src/llm/model-handle.ts \
  packages/writing-core/src/llm/agent-runtime.ts \
  packages/writing-core/src/llm/pi-mock.ts
git commit -m "P5-1 T1: install pi-ai 0.74.2 + scaffold pi-runner/model-handle/agent-runtime/pi-mock skeletons"
```

`verify-pi-ai.ts` stays uncommitted (delete or leave in local working tree). Findings from verify run get recorded in next-task commit message if they amended any decisions.

---

## Task T2: model-handle dispatch + tests

**Goal:** Implement `getModelHandle` with the API-key path going through `openaiCompletions.getModel(...)`. OAuth branch stubs throw. Add pi-ai model ids to `model-classes.ts` registry one-shot.

**Files:**
- Modify: `packages/writing-core/src/llm/model-handle.ts` (full impl)
- Modify: `packages/writing-core/src/routing/model-classes.ts` (add pi-ai model ids)
- Create: `packages/writing-core/src/llm/model-handle.test.ts`

---

- [ ] **Step T2.1: Write failing test file**

Create `packages/writing-core/src/llm/model-handle.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { getModelHandle } from './model-handle.js'
import type { ProviderConfig, PresetConfig } from './model-handle.js'

vi.mock('@earendil-works/pi-ai/openai-completions', () => ({
  getModel: vi.fn((slug, opts) => ({ __mockHandle: true, slug, opts })),
}))

const presets: readonly PresetConfig[] = [
  { id: 'openai', oauthProviderKey: 'openai-codex' },
  { id: 'deepseek' },
]
const presetLookup = (id: string) => presets.find(p => p.id === id)

describe('getModelHandle', () => {
  it('preset kind + manual apiKey → openai-completions handle', () => {
    const profile: ProviderConfig = {
      id: 'p1', kind: 'preset', presetId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKeySource: 'manual', apiKey: 'sk-test',
    }
    const result = getModelHandle(profile, 'deepseek-chat', presetLookup)
    expect(result.providerSubpath).toBe('openai-completions')
    expect(result.modelSlug).toBe('deepseek-chat')
    // pi-ai getModel was called with baseURL + apiKey
    expect((result.handle as any).opts).toEqual({
      baseURL: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
    })
  })

  it('preset kind + env apiKey → reads process.env', () => {
    process.env.TEST_API_KEY = 'sk-from-env'
    const profile: ProviderConfig = {
      id: 'p1', kind: 'preset', presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'env', apiKeyEnv: 'TEST_API_KEY',
      apiKey: '',  // empty when env-sourced
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect((result.handle as any).opts.apiKey).toBe('sk-from-env')
    delete process.env.TEST_API_KEY
  })

  it('custom kind → openai-completions with explicit baseURL', () => {
    const profile: ProviderConfig = {
      id: 'p2', kind: 'custom',
      baseURL: 'https://my-proxy.example/v1',
      apiKeySource: 'manual', apiKey: 'sk-custom',
    }
    const result = getModelHandle(profile, 'some-model', presetLookup)
    expect((result.handle as any).opts).toEqual({
      baseURL: 'https://my-proxy.example/v1',
      apiKey: 'sk-custom',
    })
  })

  it('useOauth + oauthTokenRef + preset has oauthProviderKey → throws OAuthNotYet', () => {
    const profile: ProviderConfig = {
      id: 'p1', kind: 'preset', presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual', apiKey: '',
      useOauth: true, oauthTokenRef: 'ref-xyz',
    }
    expect(() => getModelHandle(profile, 'gpt-5', presetLookup))
      .toThrow(/OAuthNotYetSupported/)
  })

  it('useOauth true but preset lacks oauthProviderKey → still falls through to API-key path', () => {
    // 'deepseek' preset has no oauthProviderKey in our fixture.
    const profile: ProviderConfig = {
      id: 'p1', kind: 'preset', presetId: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKeySource: 'manual', apiKey: 'sk-test',
      useOauth: true, oauthTokenRef: 'ref-xyz',  // useOauth true but preset can't OAuth
    }
    const result = getModelHandle(profile, 'deepseek-chat', presetLookup)
    expect(result.providerSubpath).toBe('openai-completions')
  })

  it('useOauth false → API-key path even if oauthTokenRef set', () => {
    const profile: ProviderConfig = {
      id: 'p1', kind: 'preset', presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual', apiKey: 'sk-test',
      useOauth: false, oauthTokenRef: 'ref-stale',
    }
    const result = getModelHandle(profile, 'gpt-5', presetLookup)
    expect(result.providerSubpath).toBe('openai-completions')
  })
})
```

- [ ] **Step T2.2: Run failing test**

Run:
```
pnpm --filter @muses/writing-core test model-handle
```
Expected: FAIL with "not implemented (T2 lands dispatch)" throw.

- [ ] **Step T2.3: Implement model-handle.ts**

Replace contents of `packages/writing-core/src/llm/model-handle.ts`:

```ts
/**
 * model-handle — dispatches ProviderConfig + model slug to a pi-ai model handle.
 *
 * P5-1 only supports the API-key path through pi-ai's /openai-completions submodule.
 * OAuth branch throws; P5-5 lands real OAuth dispatch.
 */

import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions'
// P5-5 will add: import * as openaiCodexResponses from '@earendil-works/pi-ai/openai-codex-responses'

export interface ProviderConfig {
  readonly id: string
  readonly kind: 'preset' | 'custom'
  readonly presetId?: string
  readonly baseURL: string
  readonly apiKeySource: 'env' | 'manual'
  readonly apiKeyEnv?: string
  readonly apiKey: string
  readonly useOauth?: boolean
  readonly oauthTokenRef?: string
}

export interface PresetConfig {
  readonly id: string
  readonly oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
}

export interface ProviderStoreReadable {
  get(id: string): ProviderConfig | undefined
  getActive(): ProviderConfig | undefined
  getPreset(id: string): PresetConfig | undefined
}

export interface OauthStore {
  get(tokenRef: string): string
}

export interface ModelHandle {
  readonly modelSlug: string
  readonly providerSubpath: 'openai-completions'
  readonly handle: ReturnType<typeof openaiCompletions.getModel>
}

export function getModelHandle(
  profile: ProviderConfig,
  modelSlug: string,
  presetLookup: (id: string) => PresetConfig | undefined,
  _oauthStore?: OauthStore,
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

  // API-key path: all presets + custom go through openai-completions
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

**Important**: if T1's `verify-pi-ai.ts` showed that pi-ai's `openaiCompletions.getModel` has a different signature (e.g. takes a single options object including `slug`, or returns a different shape), adjust this call site to match actuality. The test mock returns a tagged stub so it passes regardless of real signature — runtime correctness is verified by T9 live integration test.

- [ ] **Step T2.4: Run tests to verify pass**

Run:
```
pnpm --filter @muses/writing-core test model-handle
```
Expected: 6 PASS.

Run full repo test:
```
pnpm test
```
Expected: all green (consumers still use old path).

- [ ] **Step T2.5: Add pi-ai model ids to model-classes.ts**

Open `packages/writing-core/src/routing/model-classes.ts`. Locate the model id enumeration (look for arrays/maps like `OPUS_IDS`, `SONNET_IDS`, `MINI_IDS` or similar — the file structures known model ids by their prose class).

Add the following pi-ai-recommended ids (consolidated from PRESET_CATALOG `defaultModels`):

```ts
// OpenAI family (prose-capable + structural-tasks-capable):
'gpt-5',
'gpt-5-mini',  // 'mini' bucket if such a bucket exists; else leave untyped

// DeepSeek family (prose-capable):
'deepseek-chat',
'deepseek-reasoner',

// opencode-go (DeepSeek wrapper, prose-capable):
'opencode-go/deepseek-flash',
'opencode-go/deepseek-thinking',

// Qwen (prose-capable):
'qwen3-max',
'qwen3-coder',

// Ollama (local, prose-capable smaller models):
'qwen3:14b',
'llama3.2:8b',
```

**If the model-classes.ts shape is a switch / lookup function rather than arrays:** add the ids to the appropriate case branch matching their prose-class bucket. Unknown models continue to skip the ProseClassMixing guard (existing fallback behavior preserved).

- [ ] **Step T2.6: Run typecheck + tests**

Run:
```
pnpm typecheck && pnpm test
```
Expected: all green.

- [ ] **Step T2.7: Commit T2**

```bash
git add packages/writing-core/src/llm/model-handle.ts \
  packages/writing-core/src/llm/model-handle.test.ts \
  packages/writing-core/src/routing/model-classes.ts
git commit -m "P5-1 T2: model-handle.ts dispatch (API-key path) + 6 tests + model-classes registry one-shot"
```

---

## Task T3: pi-runner executeWithInstrumentation + 12-step contract tests

**Goal:** Land the 12-step instrumentation contract from spec §4. Preserves all behavior from the old `InstrumentedLLMClient.chat()`: pre-call degradation when `!route.matched`, silent-failure detection, llm.call emit with cost field, verbose hook fan-out (best-effort), abort signal forwarding, sessionId generation.

**Files:**
- Modify: `packages/writing-core/src/llm/pi-runner.ts` (full impl)
- Modify: `packages/writing-contracts/src/events.ts` (add cost?: number to LlmCallEvent)
- Create: `packages/writing-core/src/llm/pi-runner.test.ts`

---

- [ ] **Step T3.1: Amend LlmCallEvent schema**

Open `packages/writing-contracts/src/events.ts`. Find `interface LlmCallEvent`. Add optional `cost` field:

```ts
export interface LlmCallEvent {
  // ... existing fields (type / eventId / timestamp / bookId / chapter? /
  //     agent / stage / route / promptHash / durationMs / status /
  //     tokens? / errorMessage? / childSessionId?) ...

  readonly cost?: number   // P5-1 NEW: pi-ai usage.cost.total when available
}
```

Run:
```
pnpm typecheck
```
Expected: PASS — only an optional field added, no existing consumer breaks.

- [ ] **Step T3.2: Write failing pi-runner tests**

Create `packages/writing-core/src/llm/pi-runner.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { executeWithInstrumentation } from './pi-runner.js'
import type { ProviderConfig, ProviderStoreReadable, PresetConfig } from './model-handle.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type { EventBus, BusEvent } from '../events/event-bus.js'

const completeMock = vi.fn()
const getModelMock = vi.fn((slug, opts) => ({ __mockHandle: true, slug, opts }))

vi.mock('@earendil-works/pi-ai/openai-completions', () => ({
  getModel: getModelMock,
  complete: completeMock,
}))

function makeBus() {
  const events: BusEvent[] = []
  const bus: EventBus = {
    emit: (e) => { events.push(e); return true },
    on: () => () => undefined,
  } as unknown as EventBus
  return { bus, events }
}

const profile: ProviderConfig = {
  id: 'p1', kind: 'preset', presetId: 'openai',
  baseURL: 'https://api.openai.com/v1',
  apiKeySource: 'manual', apiKey: 'sk-test',
}

const presets: PresetConfig[] = [{ id: 'openai', oauthProviderKey: 'openai-codex' }]

const providerStore: ProviderStoreReadable = {
  get: (id) => (id === 'p1' ? profile : undefined),
  getActive: () => profile,
  getPreset: (id) => presets.find(p => p.id === id),
}

function baseReq(overrides: Partial<AgentRuntimeRequest> = {}): AgentRuntimeRequest {
  return {
    agent: 'writer',
    stage: 'compose',
    bookId: 'book-1',
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
    ],
    route: {
      matched: true,
      provider: 'p1',
      model: 'gpt-5',
      temperature: 0.7,
    },
    ...overrides,
  }
}

beforeEach(() => {
  completeMock.mockReset()
  getModelMock.mockClear()
})

describe('executeWithInstrumentation', () => {
  it('1. !route.matched triggers pre-call degradation event', async () => {
    completeMock.mockResolvedValue({
      content: 'hi',
      usage: { input: 5, output: 2, cost: { total: 0.0001 } },
    })
    const { bus, events } = makeBus()
    const req = baseReq({ route: { ...baseReq().route, matched: false } })
    await executeWithInstrumentation(providerStore, bus, undefined, req)
    const degradations = events.filter(e => e.type === 'degradation')
    expect(degradations).toHaveLength(1)
    expect(degradations[0]).toMatchObject({
      source: 'router',
      reason: expect.stringMatching(/no route matched/),
    })
  })

  it('2. silent-failure (empty content + 0 tokens) emits degradation + status degraded', async () => {
    completeMock.mockResolvedValue({
      content: '',
      usage: { input: 0, output: 0 },  // no cost field either
    })
    const { bus, events } = makeBus()
    await executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    const degradations = events.filter(e => e.type === 'degradation')
    expect(degradations).toHaveLength(1)
    expect(degradations[0]).toMatchObject({
      source: expect.stringMatching(/silentFailure/),
    })
    const llmCalls = events.filter(e => e.type === 'llm.call')
    expect(llmCalls[0]).toMatchObject({ status: 'degraded' })
  })

  it('3. normal call emits llm.call success with cost field from usage.cost.total', async () => {
    completeMock.mockResolvedValue({
      content: 'response text',
      usage: { input: 100, output: 50, cost: { total: 0.0042 } },
    })
    const { bus, events } = makeBus()
    const result = await executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    const llmCalls = events.filter(e => e.type === 'llm.call')
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]).toMatchObject({
      status: 'success',
      cost: 0.0042,
      tokens: { prompt: 100, completion: 50 },
    })
    expect(result.content).toBe('response text')
    expect(result.cost).toBe(0.0042)
  })

  it('4. AbortSignal mid-call → AbortError → llm.call failed + re-throws', async () => {
    const ctrl = new AbortController()
    completeMock.mockImplementation(async (_h, _ctx, opts: { signal?: AbortSignal }) => {
      ctrl.abort()
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    })
    const { bus, events } = makeBus()
    const req = baseReq({ signal: ctrl.signal })
    await expect(executeWithInstrumentation(providerStore, bus, undefined, req))
      .rejects.toThrow(/abort/i)
    const llmCalls = events.filter(e => e.type === 'llm.call')
    expect(llmCalls[0]).toMatchObject({ status: 'failed' })
    expect((llmCalls[0] as any).errorMessage).toMatch(/abort/i)
  })

  it('5. verboseHandler throwing emits degradation but result still returned', async () => {
    completeMock.mockResolvedValue({
      content: 'ok',
      usage: { input: 10, output: 5, cost: { total: 0.0001 } },
    })
    const { bus, events } = makeBus()
    const verboseHandler = vi.fn(() => { throw new Error('disk full') })
    const result = await executeWithInstrumentation(providerStore, bus, verboseHandler, baseReq())
    expect(result.content).toBe('ok')
    const degradations = events.filter(e => e.type === 'degradation')
    expect(degradations.some((d: any) => d.source.includes('verbose'))).toBe(true)
  })

  it('6. sessionId undefined → runtime generates synthetic session-... id', async () => {
    completeMock.mockResolvedValue({
      content: 'r', usage: { input: 1, output: 1, cost: { total: 0 } },
    })
    const { bus } = makeBus()
    const result = await executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    expect(result.sessionId).toMatch(/^session-/)
  })

  it('7. sessionId provided → llm.call event has childSessionId field', async () => {
    completeMock.mockResolvedValue({
      content: 'r', usage: { input: 1, output: 1, cost: { total: 0 } },
    })
    const { bus, events } = makeBus()
    await executeWithInstrumentation(
      providerStore, bus, undefined, baseReq({ sessionId: 'sess-abc' }),
    )
    expect((events.find(e => e.type === 'llm.call') as any).childSessionId).toBe('sess-abc')
  })

  it('8. provider not found in store → throws ProviderNotFound before pi-ai call', async () => {
    const emptyStore: ProviderStoreReadable = {
      get: () => undefined,
      getActive: () => undefined,
      getPreset: () => undefined,
    }
    const { bus } = makeBus()
    await expect(executeWithInstrumentation(emptyStore, bus, undefined, baseReq()))
      .rejects.toThrow(/ProviderNotFound/)
    expect(completeMock).not.toHaveBeenCalled()
  })

  it('9. verbose record messages field structurally matches req.messages', async () => {
    completeMock.mockResolvedValue({
      content: 'r', usage: { input: 1, output: 1, cost: { total: 0 } },
    })
    const { bus } = makeBus()
    const verboseHandler = vi.fn()
    await executeWithInstrumentation(providerStore, bus, verboseHandler, baseReq())
    const record = verboseHandler.mock.calls[0]?.[0]
    expect(record.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
    ])
    expect(record.response).toBe('r')
  })

  it('10. cost field absent in pi-ai response → result.cost undefined; llm.call has no cost key', async () => {
    completeMock.mockResolvedValue({
      content: 'r',
      usage: { input: 10, output: 5 },  // NO cost field
    })
    const { bus, events } = makeBus()
    const result = await executeWithInstrumentation(providerStore, bus, undefined, baseReq())
    expect(result.cost).toBeUndefined()
    const llmCall = events.find(e => e.type === 'llm.call') as any
    expect(llmCall.cost).toBeUndefined()
  })
})
```

- [ ] **Step T3.3: Run failing tests**

Run:
```
pnpm --filter @muses/writing-core test pi-runner
```
Expected: 10 FAIL with "not implemented (T3 lands the 12-step contract)".

- [ ] **Step T3.4: Implement executeWithInstrumentation**

Replace contents of `packages/writing-core/src/llm/pi-runner.ts`:

```ts
/**
 * pi-runner — wraps pi-ai with the project's instrumentation contract.
 *
 * `executeWithInstrumentation` is the single non-streaming dispatch function.
 * Emits llm.call + degradation events via the provided EventBus. Preserves
 * silent-failure detection + verbose hook fan-out behavior from the old
 * InstrumentedLLMClient.chat path.
 *
 * 12-step contract — see spec § 4 for the full breakdown. Each numbered
 * comment below corresponds to one row of that table.
 */

import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions'
import type {
  AgentName,
  LlmCallEvent,
  LlmCallStatus,
  PipelinePhase,
} from '@muses/writing-contracts'
import type { EventBus } from '../events/event-bus.js'
import { hashMessages } from '../util/hash.js'
import { genId, nowIso } from '../util/id.js'
import type {
  AgentMessage,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  VerboseCallHandler,
} from './agent-runtime.js'
import { getModelHandle } from './model-handle.js'
import type { ProviderStoreReadable } from './model-handle.js'

export async function executeWithInstrumentation(
  providerStore: ProviderStoreReadable,
  bus: EventBus,
  verboseHandler: VerboseCallHandler | undefined,
  req: AgentRuntimeRequest,
): Promise<AgentRuntimeResult> {
  // Step 1: resolve provider profile
  const profile = providerStore.get(req.route.provider)
  if (!profile) {
    throw new Error(`ProviderNotFound: ${req.route.provider}`)
  }

  // Step 2: get pi-ai model handle
  const modelHandle = getModelHandle(profile, req.route.model, providerStore.getPreset)

  // Step 3: start timer + prompt hash
  const start = Date.now()
  const promptHash = hashMessages(
    req.messages.map((m) => ({ role: m.role, content: m.content })),
  )

  // Step 4: pre-call degradation if !route.matched
  if (!req.route.matched) {
    bus.emit({
      type: 'degradation',
      eventId: genId('deg'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      source: 'router',
      reason: 'no route matched the query; fell back to defaults',
      attemptedAction: `route for agent=${req.agent}`,
      fallbackAction: `using defaults model=${req.route.model}`,
    })
  }

  const sessionId = req.sessionId ?? genId('session')

  try {
    // Step 5: build pi-ai Context from messages
    // pi-ai Context shape: { system: string, messages: Array<{role, content}> }
    // (verified by T1 verify-pi-ai.ts; adjust if actuality differs)
    const systemMsgs = req.messages.filter((m) => m.role === 'system')
    const turnMsgs = req.messages.filter((m) => m.role !== 'system')
    const context = {
      system: systemMsgs.map((m) => m.content).join('\n\n'),
      messages: turnMsgs.map((m) => ({ role: m.role, content: m.content })),
    }

    // Step 6: pi-ai complete()
    const completeOpts: {
      signal?: AbortSignal
      temperature?: number
      maxTokens?: number
    } = {
      temperature: req.route.temperature,
      ...(req.route.maxTokens !== undefined ? { maxTokens: req.route.maxTokens } : {}),
      ...(req.signal ? { signal: req.signal } : {}),
    }
    const response = (await openaiCompletions.complete(
      modelHandle.handle,
      context as never,
      completeOpts as never,
    )) as {
      content: string
      usage?: {
        input?: number
        output?: number
        cost?: { total?: number }
      }
    }

    // Step 7: silent-failure detection
    const promptTokens = response.usage?.input ?? 0
    const completionTokens = response.usage?.output ?? 0
    const responseText = response.content ?? ''
    const isSilentFailure =
      promptTokens === 0 &&
      completionTokens === 0 &&
      responseText.trim().length === 0

    if (isSilentFailure) {
      bus.emit({
        type: 'degradation',
        eventId: genId('deg'),
        timestamp: nowIso(),
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        source: 'pi-runner.silentFailureDetection',
        reason:
          'LLM call returned zero tokens AND empty content — likely provider quota ' +
          'exhausted, upstream rate limit, or a stub provider that forgot to ' +
          'report failures explicitly',
        attemptedAction: `${req.agent} ${req.stage} via ${req.route.provider}/${req.route.model}`,
        fallbackAction:
          'LlmCallEvent marked status:degraded; caller receives empty response',
      })
    }

    // Step 8: status
    const status: LlmCallStatus = isSilentFailure
      ? 'degraded'
      : req.route.matched
        ? 'success'
        : 'degraded'

    const cost = response.usage?.cost?.total

    // Step 9: emit llm.call event
    const event: LlmCallEvent = {
      type: 'llm.call',
      eventId: genId('llm'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      agent: req.agent as AgentName,
      stage: req.stage as PipelinePhase,
      route: req.route,
      promptHash,
      durationMs: Date.now() - start,
      status,
      ...(response.usage
        ? { tokens: { prompt: promptTokens, completion: completionTokens } }
        : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(req.sessionId !== undefined ? { childSessionId: req.sessionId } : {}),
    }
    bus.emit(event)

    // Step 10: verbose hook fan-out (best-effort)
    if (verboseHandler) {
      try {
        verboseHandler({
          event,
          messages: req.messages.map((m): AgentMessage => ({
            role: m.role,
            content: m.content,
          })),
          response: responseText,
        })
      } catch (verboseErr) {
        bus.emit({
          type: 'degradation',
          eventId: genId('deg'),
          timestamp: nowIso(),
          bookId: req.bookId,
          ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
          source: 'pi-runner.verbosePromptLogger',
          reason:
            verboseErr instanceof Error ? verboseErr.message : String(verboseErr),
          attemptedAction: 'write verbose prompt log to disk',
          fallbackAction:
            'logged via degradation event; LLM call result still returned',
        })
        // allow-silent-fallback: degradation satisfies NoSilentFallback.
      }
    }

    // Step 12: return result
    return {
      content: responseText,
      sessionId,
      ...(response.usage
        ? { tokens: { prompt: promptTokens, completion: completionTokens } }
        : {}),
      ...(cost !== undefined ? { cost } : {}),
    }
  } catch (e) {
    // Step 11: catch path — emit failed event + re-throw
    const event: LlmCallEvent = {
      type: 'llm.call',
      eventId: genId('llm'),
      timestamp: nowIso(),
      bookId: req.bookId,
      ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
      agent: req.agent as AgentName,
      stage: req.stage as PipelinePhase,
      route: req.route,
      promptHash,
      durationMs: Date.now() - start,
      status: 'failed',
      errorMessage: e instanceof Error ? e.message : String(e),
      ...(req.sessionId !== undefined ? { childSessionId: req.sessionId } : {}),
    }
    bus.emit(event)
    throw e
  }
}
```

**Important**: the pi-ai `complete()` signature is assumed `(handle, context, options)` based on the spec. If T1's verify-pi-ai.ts showed a different surface (e.g. options come before context, or context is flattened, or complete returns a different shape), adjust this call site and the type guard accordingly. The `as never` casts are intentional defensive types until pi-ai surface is locked.

- [ ] **Step T3.5: Run tests to verify pass**

Run:
```
pnpm --filter @muses/writing-core test pi-runner
```
Expected: 10 PASS.

Run full repo test:
```
pnpm test
```
Expected: all green.

- [ ] **Step T3.6: Commit T3**

```bash
git add packages/writing-core/src/llm/pi-runner.ts \
  packages/writing-core/src/llm/pi-runner.test.ts \
  packages/writing-contracts/src/events.ts
git commit -m "P5-1 T3: pi-runner.ts executeWithInstrumentation + 12-step contract + 10 tests + LlmCallEvent.cost field"
```

---

## Task T4: agent-runtime + pi-mock real implementation + tests

**Goal:** Land `PiAiAgentRuntime` (already mostly done in T1 skeleton) full impl + `MockAgentRuntime` real impl. Add tests for both.

**Files:**
- Modify: `packages/writing-core/src/llm/agent-runtime.ts` (already minimal in T1)
- Modify: `packages/writing-core/src/llm/pi-mock.ts` (real impl)
- Create: `packages/writing-core/src/llm/agent-runtime.test.ts`
- Create: `packages/writing-core/src/llm/pi-mock.test.ts`

---

- [ ] **Step T4.1: Write failing agent-runtime test**

Create `packages/writing-core/src/llm/agent-runtime.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { PiAiAgentRuntime } from './agent-runtime.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'
import type { ProviderStoreReadable } from './model-handle.js'

const completeMock = vi.fn()
vi.mock('@earendil-works/pi-ai/openai-completions', () => ({
  getModel: vi.fn((slug) => ({ __mockHandle: true, slug })),
  complete: completeMock,
}))

describe('PiAiAgentRuntime', () => {
  it('execute delegates to executeWithInstrumentation with correct args', async () => {
    completeMock.mockResolvedValue({
      content: 'r', usage: { input: 1, output: 1, cost: { total: 0.0001 } },
    })

    const profile = {
      id: 'p1', kind: 'preset' as const, presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual' as const, apiKey: 'sk',
    }
    const store: ProviderStoreReadable = {
      get: () => profile,
      getActive: () => profile,
      getPreset: () => ({ id: 'openai' }),
    }
    const bus = { emit: vi.fn(), on: vi.fn() } as any

    const runtime = new PiAiAgentRuntime(store, bus)
    const req: AgentRuntimeRequest = {
      agent: 'writer', stage: 'compose', bookId: 'b1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'u' },
      ],
      route: { matched: true, provider: 'p1', model: 'gpt-5', temperature: 0.7 },
    }
    const result = await runtime.execute(req)
    expect(result.content).toBe('r')
    expect(bus.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'llm.call' }))
  })

  it('verboseHandler option threads through to executeWithInstrumentation', async () => {
    completeMock.mockResolvedValue({
      content: 'r', usage: { input: 1, output: 1, cost: { total: 0 } },
    })
    const verboseHandler = vi.fn()
    const profile = {
      id: 'p1', kind: 'preset' as const, presetId: 'openai',
      baseURL: 'https://api.openai.com/v1',
      apiKeySource: 'manual' as const, apiKey: 'sk',
    }
    const store: ProviderStoreReadable = {
      get: () => profile,
      getActive: () => profile,
      getPreset: () => ({ id: 'openai' }),
    }
    const bus = { emit: vi.fn(), on: vi.fn() } as any
    const runtime = new PiAiAgentRuntime(store, bus, { verboseHandler })
    await runtime.execute({
      agent: 'writer', stage: 'compose', bookId: 'b1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'u' },
      ],
      route: { matched: true, provider: 'p1', model: 'gpt-5', temperature: 0.7 },
    })
    expect(verboseHandler).toHaveBeenCalled()
  })
})
```

- [ ] **Step T4.2: Run failing test**

Run:
```
pnpm --filter @muses/writing-core test agent-runtime
```
Expected: PASS already — `PiAiAgentRuntime` was already implemented in T1 skeleton (it just delegates to `executeWithInstrumentation`, which T3 implemented). If failing, check that T3's pi-runner.ts is in place + LlmCallEvent.cost addition is committed.

- [ ] **Step T4.3: Implement MockAgentRuntime**

Replace contents of `packages/writing-core/src/llm/pi-mock.ts`:

```ts
/**
 * pi-mock — MockAgentRuntime test helper. API mirrors the old MockSubagentClient
 * (onAgent + setDefault) so the 11 agent tests migrate by import-path swap only.
 */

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

- [ ] **Step T4.4: Write pi-mock tests**

Create `packages/writing-core/src/llm/pi-mock.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { MockAgentRuntime } from './pi-mock.js'
import type { AgentRuntimeRequest } from './agent-runtime.js'

function makeReq(agent: 'writer' | 'planner' | 'chat'): AgentRuntimeRequest {
  return {
    agent, stage: agent === 'chat' ? 'chat' : 'compose', bookId: 'b1',
    messages: [{ role: 'user', content: 'hi' }],
    route: { matched: true, provider: 'p1', model: 'm', temperature: 0 },
  }
}

describe('MockAgentRuntime', () => {
  it('onAgent registers per-agent responder', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('writer', () => ({ content: 'prose', sessionId: 'session-x' }))
    const result = await m.execute(makeReq('writer'))
    expect(result.content).toBe('prose')
  })

  it('setDefault fallback when no per-agent match', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('writer', () => ({ content: 'prose', sessionId: 'session-x' }))
    m.setDefault(() => ({ content: 'default', sessionId: 'session-d' }))
    const result = await m.execute(makeReq('planner'))
    expect(result.content).toBe('default')
  })

  it('unregistered agent + no default → throws clear error', async () => {
    const m = new MockAgentRuntime()
    await expect(m.execute(makeReq('writer'))).rejects.toThrow(
      /no responder registered.*writer/,
    )
  })

  it('chat agent name routes through same map', async () => {
    const m = new MockAgentRuntime()
    m.onAgent('chat', () => ({ content: 'chat-reply', sessionId: 'session-c' }))
    const result = await m.execute(makeReq('chat'))
    expect(result.content).toBe('chat-reply')
  })
})
```

- [ ] **Step T4.5: Run tests to verify pass**

Run:
```
pnpm --filter @muses/writing-core test pi-mock agent-runtime
```
Expected: 4 + 2 = 6 PASS.

Run:
```
pnpm test
```
Expected: all green.

- [ ] **Step T4.6: Commit T4**

```bash
git add packages/writing-core/src/llm/pi-mock.ts \
  packages/writing-core/src/llm/pi-mock.test.ts \
  packages/writing-core/src/llm/agent-runtime.test.ts
git commit -m "P5-1 T4: MockAgentRuntime impl + agent-runtime delegation tests + pi-mock 4 tests"
```

---

## Task T5: AgentContext.runtime + BaseAgent.invoke rewrite (parallel field transition)

**Goal:** Add `AgentContext.runtime` field + rewrite `BaseAgent.invoke` to use it. KEEP `AgentContext.subagent` field temporarily so pipeline-host can populate both during the T5/T6/T7 transition window. Zero changes to the 11 agent source files (architect.ts, etc).

**Files:**
- Modify: `packages/writing-core/src/agent-context.ts` (or wherever AgentContext lives)
- Modify: `packages/writing-agents/src/base.ts`
- Export new types from `packages/writing-core/src/index.ts`

---

- [ ] **Step T5.1: Verify AgentContext location**

Run:
```
pnpm exec rg "interface AgentContext" packages/writing-core/src
```
Expected output: a file path. Likely `packages/writing-core/src/agent-context.ts` or `packages/writing-core/src/pipeline/agent-context.ts`. Use the found path for the next step.

- [ ] **Step T5.2: Add `runtime` field to AgentContext (parallel with `subagent`)**

Open the AgentContext file. Locate:

```ts
export interface AgentContext {
  readonly subagent: SubagentClient
  // ... bookId / chapter / stage / route / signal ...
}
```

Add `runtime` as a parallel field (do NOT remove `subagent` yet):

```ts
import type { AgentRuntime } from './llm/agent-runtime.js'  // adjust path to local

export interface AgentContext {
  readonly subagent: SubagentClient    // deprecated; T8 removes after T7 migrates construction sites
  readonly runtime: AgentRuntime       // P5-1 T5 NEW; primary dispatch path going forward
  // ... bookId / chapter / stage / route / signal — unchanged ...
}
```

- [ ] **Step T5.3: Export AgentRuntime types from writing-core index**

Open `packages/writing-core/src/index.ts`. Add (next to other llm exports):

```ts
export {
  type AgentRuntime,
  type AgentRuntimeRequest,
  type AgentRuntimeResult,
  type AgentMessage,
  type VerboseCallHandler,
  PiAiAgentRuntime,
} from './llm/agent-runtime.js'
export {
  type ProviderConfig,
  type PresetConfig,
  type ProviderStoreReadable,
  type OauthStore,
  type ModelHandle,
  getModelHandle,
} from './llm/model-handle.js'
export { MockAgentRuntime, type AgentResponder } from './llm/pi-mock.js'
```

- [ ] **Step T5.4: Rewrite BaseAgent.invoke**

Open `packages/writing-agents/src/base.ts`. Find the `invoke` method (around line 55-74). Replace its body:

```ts
async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
  const prompt = this.loadOwnPrompt();
  const userMessage = this.buildUserMessage(input, ctx);
  const result = await ctx.runtime.execute({
    agent: this.name,
    stage: ctx.stage,
    bookId: ctx.bookId,
    ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
    messages: [
      { role: 'system', content: prompt.systemPrompt },
      { role: 'user', content: userMessage },
    ],
    route: ctx.route,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  return this.parseResponse(result.content, input, ctx);
}
```

The only changes: `ctx.subagent.spawn(...)` → `ctx.runtime.execute(...)`, `systemMessage: prompt.systemPrompt` + `userMessage` → `messages: [{role:'system', content: prompt.systemPrompt}, {role:'user', content: userMessage}]`. Other args unchanged.

- [ ] **Step T5.5: Verify all construction sites still pass typecheck**

Run:
```
pnpm typecheck
```

Expected: FAIL — `pipeline-host` and other AgentContext construction sites don't populate `runtime` yet. The error tells you each site needing T5.6.

- [ ] **Step T5.6: Populate `runtime` at every AgentContext construction site**

For each typecheck error pointing at AgentContext construction, add a temporary `runtime` field. The construction sites are in:
- `packages/desktop/main/pipeline-host.ts` (production pipeline context build)
- `packages/desktop/main/pipeline-host.test-utils.ts` (test fixtures — T6 fully migrates; for T5 just add a `runtime: new MockAgentRuntime()` placeholder)
- `packages/writing-core/src/pipeline/pipeline.ts` (if it constructs AgentContext)
- Any test file that constructs a raw AgentContext literal (find via grep)

For pipeline-host production site, the simplest T5 addition:

```ts
// Find the AgentContext construction in pipeline-host.ts. Add:
const subagent = new StandaloneSubagentClient(...)  // old path, keep
const runtime = new PiAiAgentRuntime(
  providerStoreAdapter,  // see T7 for full adapter; for T5 a minimal inline {get,getActive,getPreset} works
  bus,
  this.verboseLogger ? { verboseHandler: (r) => this.verboseLogger!.log(r) } : {},
)
const ctx: AgentContext = {
  subagent,        // deprecated parallel
  runtime,
  // ... rest unchanged ...
}
```

Use a minimal inline adapter so T5 compiles without dragging in T7's full pipeline-host rewrite:

```ts
// inline minimal adapter inside pipeline-host.ts T5 commit:
const providerStoreAdapter: ProviderStoreReadable = {
  get: (id) => {
    const p = this.providerStore.get(id)
    return p ? { id: p.id, kind: p.kind, presetId: p.presetId, baseURL: p.baseURL,
      apiKeySource: p.apiKeySource, apiKeyEnv: p.apiKeyEnv, apiKey: p.apiKey,
      useOauth: p.useOauth, oauthTokenRef: p.oauthTokenRef } : undefined
  },
  getActive: () => {
    const p = this.providerStore.getActive()
    return p ? /* same mapping */ : undefined
  },
  getPreset: (id) => {
    const p = PRESET_CATALOG.find(c => c.id === id)
    return p ? { id: p.id, oauthProviderKey: p.oauthProviderKey } : undefined
  },
}
```

T7 will move this into a proper `ProviderStoreAdapter` class.

- [ ] **Step T5.7: Run typecheck + all writing-agents tests**

Run:
```
pnpm typecheck
```
Expected: PASS.

Run:
```
pnpm --filter @muses/writing-agents test
```
Expected: PASS — all 11 agent tests still green because their mocks still provide `subagent.spawn(...)` AND the BaseAgent.invoke now calls `runtime.execute(...)`. **Wait**: this would FAIL because the mocks don't have `runtime`. T6 migrates them.

If tests fail here at T5, that's expected. T5 commit is acceptable to land with writing-agents tests failing IF the typecheck passes — the failure is contained to mocks that T6 immediately fixes.

**However**, per the spec § 9 T5 "bisect-friendly" target: each commit MUST pass `pnpm test`. To honor that, in T5 the test mock files get a minimal `runtime: new MockAgentRuntime().setDefault(() => mockResponse)` adapter as a parallel field — without yet rewriting them to use it. Add this to each test mock:

```ts
// in each agent test file's mock context construction, add alongside subagent:
const runtime = new MockAgentRuntime().setDefault(
  async () => ({ content: 'unused-via-old-spawn-mock', sessionId: 'session-mock' })
)
const ctx = {
  subagent: { spawn: vi.fn(async (req) => /* existing mock */) },
  runtime,  // NEW T5: unused because BaseAgent.invoke now uses runtime; but old spawn fixture still here for T6 migration
  // ... rest of context ...
}
```

Hm — but BaseAgent.invoke now calls `runtime.execute`, NOT `subagent.spawn`. So the mock's `subagent.spawn` becomes dead. Mocks' expectations of `spawn` being called would fail.

Practical T5 approach: ALSO update each agent test's mock to wire `runtime.setDefault` to whatever the old `spawn` mock returned. This is essentially a 50%-T6, just enough to keep tests green.

```ts
// in each agent test file at T5:
const mockResponse = { content: '<old expected response>', sessionId: 'session-mock' }
const ctx = {
  subagent: { spawn: vi.fn(async () => mockResponse) },  // keep for now, unused
  runtime: new MockAgentRuntime().setDefault(async () => mockResponse),  // new path used by BaseAgent
  // ... rest ...
}
```

Tests passing assertions about `subagent.spawn` being called must shift to `runtime.execute` — that's the T6 migration.

**T5 minimum viable commit**: typecheck passes; tests CAN fail for assertion shape changes that T6 fixes. T6 follows immediately to restore green.

**Decision for this plan**: T5 ships with the parallel `runtime` field added BUT mock assertions on `subagent.spawn` may temporarily fail. T6 commit happens immediately after to restore full green. The two-commit bisect granularity (T5 + T6) is the price of clean separation.

Document this in T5 commit message: "TYPECHECK PASS; pnpm test may show 11 agent test assertion failures — T6 restores green by migrating mock shape."

- [ ] **Step T5.8: Commit T5**

```bash
git add packages/writing-core/src/agent-context.ts \
  packages/writing-core/src/index.ts \
  packages/writing-agents/src/base.ts \
  packages/desktop/main/pipeline-host.ts \
  packages/desktop/main/pipeline-host.test-utils.ts
# Plus any other construction site files surfaced by typecheck.
git commit -m "P5-1 T5: AgentContext.runtime parallel field + BaseAgent.invoke uses ctx.runtime.execute

TYPECHECK PASS. pnpm test: 11 agent test mock assertions may temporarily expect
subagent.spawn to be called — T6 migrates mock shape immediately to restore green."
```

---

## Task T6: Migrate 11 agent test mocks + smoke

**Goal:** Mechanical migration of foundation-reviewer.test, auditor.test, composer.test, consolidator.test, extractor.test, planner.test, reconciler.test, reviser.test, writer.test, revision-relevance-reviewer.test, and smoke.test from `SubagentSpawnRequest / spawn` to `AgentRuntimeRequest / execute`.

**Files (each gets 1-5 line diff):**
- `packages/writing-agents/src/foundation-reviewer.test.ts`
- `packages/writing-agents/src/auditor.test.ts`
- `packages/writing-agents/src/composer.test.ts`
- `packages/writing-agents/src/consolidator.test.ts`
- `packages/writing-agents/src/reviser.test.ts`
- `packages/writing-agents/src/reconciler.test.ts`
- `packages/writing-agents/src/revision-relevance-reviewer.test.ts`
- `packages/writing-agents/src/smoke.test.ts`
- (If they exist) `architect.test.ts`, `planner.test.ts`, `extractor.test.ts`, `writer.test.ts` — verify via grep

---

- [ ] **Step T6.1: Enumerate target test files**

Run:
```
pnpm exec rg -l "SubagentSpawnRequest|SubagentSpawnResult|\.spawn\(" packages/writing-agents/src
```
Expected: list of files needing migration. Confirm the count matches the spec § 8 table.

- [ ] **Step T6.2: For each file — replace import**

In every matched file, find:

```ts
import type { SubagentSpawnRequest, SubagentSpawnResult } from '@muses/writing-contracts'
```

Replace with:

```ts
import type { AgentRuntimeRequest, AgentRuntimeResult } from '@muses/writing-core'
```

(If only one of the two types is imported, drop the other.)

- [ ] **Step T6.3: For each file — replace mock construction**

Find the mock construction. Typical shape:

```ts
const subagent = {
  spawn: vi.fn(async (req: SubagentSpawnRequest): Promise<SubagentSpawnResult> => {
    // ... mock body referring to req.systemMessage, req.userMessage ...
    return { content: '...', sessionId: 'session-mock' }
  }),
}
```

Replace with:

```ts
const runtime = new MockAgentRuntime().setDefault(
  async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
    // Replace references in mock body:
    //   req.systemMessage  →  req.messages[0]!.content
    //   req.userMessage    →  req.messages[1]!.content
    // ... rest of mock body unchanged ...
    return { content: '...', sessionId: 'session-mock' }
  }
)
```

Don't forget the `import { MockAgentRuntime } from '@muses/writing-core'`.

- [ ] **Step T6.4: For each file — replace AgentContext construction**

Find lines like:

```ts
const ctx: AgentContext = {
  subagent,
  // ...
}
```

Replace with:

```ts
const ctx: AgentContext = {
  runtime,
  // subagent: undefined as any — DELETED in T8; for T6 just omit the field
  // ...
}
```

Or for safer T6 → T8 transition, keep the `subagent` parallel field with a no-op mock:

```ts
const ctx: AgentContext = {
  subagent: { spawn: vi.fn() },  // deprecated; T8 removes the field from AgentContext
  runtime,
  // ...
}
```

- [ ] **Step T6.5: For each file — replace assertion shape**

If the test asserts on `subagent.spawn`:

```ts
expect(subagent.spawn).toHaveBeenCalledWith(...)
```

Replace with assertion on `runtime`'s underlying responder calls. Since `MockAgentRuntime` doesn't expose a `.spawn` spy, use the responder spy pattern:

```ts
const responder = vi.fn(async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => ({
  content: '...', sessionId: 'session-mock',
}))
const runtime = new MockAgentRuntime().setDefault(responder)
// ... in assertions:
expect(responder).toHaveBeenCalledWith(expect.objectContaining({
  agent: 'writer', stage: 'compose',
  messages: expect.arrayContaining([
    expect.objectContaining({ role: 'system' }),
    expect.objectContaining({ role: 'user', content: '<expected user msg>' }),
  ]),
}))
```

- [ ] **Step T6.6: Run agent tests**

Run:
```
pnpm --filter @muses/writing-agents test
```
Expected: all 11 + smoke green.

- [ ] **Step T6.7: Run full repo test**

Run:
```
pnpm typecheck && pnpm test
```
Expected: all green.

- [ ] **Step T6.8: Commit T6**

```bash
git add packages/writing-agents/src/*.test.ts
git commit -m "P5-1 T6: migrate 11 agent test mocks + smoke from SubagentClient to AgentRuntime

Mechanical refactor: SubagentSpawnRequest/Result imports replaced with
AgentRuntimeRequest/Result; vi.fn spawn() → MockAgentRuntime.setDefault();
req.systemMessage/userMessage destructuring → req.messages[0]/[1].content;
assertion shape adjusted to runtime responder spy."
```

---

## Task T7: pipeline-host buildAgentRuntime + session-handlers chat path + test-utils

**Goal:** Replace `buildLLMClient()` + `buildSubagentClient()` in pipeline-host with `buildAgentRuntime(bus)`. Session-handlers chat path (`appendMessage` / `chatForSession`) switches to `runtime.execute()`. pipeline-host.test-utils mocks migrate.

**Files:**
- Modify: `packages/desktop/main/pipeline-host.ts`
- Modify: `packages/desktop/main/ipc/session-handlers.ts`
- Modify: `packages/desktop/main/pipeline-host.test-utils.ts`
- Possibly modify: `packages/desktop/main/ipc/session-handlers.test.ts` (if exists)

---

- [ ] **Step T7.1: Define proper ProviderStoreAdapter in pipeline-host.ts**

Open `packages/desktop/main/pipeline-host.ts`. At the top (after imports), define the adapter that bridges desktop's full ProviderProfile to writing-core's narrow ProviderConfig:

```ts
import {
  PiAiAgentRuntime,
  type AgentRuntime,
  type ProviderConfig,
  type PresetConfig,
  type ProviderStoreReadable,
} from '@muses/writing-core'
import type { ProviderProfile, PresetProvider } from '../shared/ipc-contract.js'
import { PRESET_CATALOG } from './providers/preset-catalog.js'
import type { ProviderStore } from './providers/provider-store.js'

function toProviderConfig(p: ProviderProfile): ProviderConfig {
  return {
    id: p.id,
    kind: p.kind,
    presetId: p.presetId,
    baseURL: p.baseURL,
    apiKeySource: p.apiKeySource,
    apiKeyEnv: p.apiKeyEnv,
    apiKey: p.apiKey,
    // P5-2 fields will start populating here; absent in P5-1:
    useOauth: (p as any).useOauth,
    oauthTokenRef: (p as any).oauthTokenRef,
  }
}

function toPresetConfig(p: PresetProvider): PresetConfig {
  return {
    id: p.id,
    // P5-2 field; absent in P5-1:
    oauthProviderKey: (p as any).oauthProviderKey,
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
    const p = PRESET_CATALOG.find((c) => c.id === id)
    return p ? toPresetConfig(p) : undefined
  }
}
```

- [ ] **Step T7.2: Update PipelineHost interface — remove old methods + add buildAgentRuntime**

In the same `pipeline-host.ts` file, locate the `PipelineHost` interface:

```ts
export interface PipelineHost {
  buildSubagentClient(bus?: unknown): SubagentClient   // ← REMOVE
  buildLLMClient(): InstrumentedLLMClient              // ← REMOVE
  // ... other methods unchanged ...
}
```

Replace with:

```ts
export interface PipelineHost {
  buildAgentRuntime(bus?: unknown): AgentRuntime
  // ... other methods unchanged ...
}
```

- [ ] **Step T7.3: Update PipelineHostImpl construction**

In the same file, locate `PipelineHostImpl` class. Find the methods `buildSubagentClient` and `buildLLMClient`. Replace with:

```ts
buildAgentRuntime(bus: EventBus): AgentRuntime {
  const storeAdapter = new ProviderStoreAdapter(this.providerStore)
  return new PiAiAgentRuntime(
    storeAdapter,
    bus,
    this.verboseLogger
      ? { verboseHandler: (r) => this.verboseLogger!.log(r) }
      : {},
  )
}
```

If T5 added a temporary inline adapter to make typecheck pass, remove that — the proper `ProviderStoreAdapter` class above replaces it.

- [ ] **Step T7.4: Update pipeline AgentContext construction**

Find where pipeline-host constructs `AgentContext` to feed into agents. Replace:

```ts
const subagent = new StandaloneSubagentClient(...)
const ctx: AgentContext = { subagent, /* ... */ }
```

with:

```ts
const runtime = this.buildAgentRuntime(this.bus)
const ctx: AgentContext = { runtime, /* ... */ }
```

(`subagent` field on AgentContext stays as `subagent: undefined as any` for now if T5 kept it; T8 removes from the interface and all sites.)

- [ ] **Step T7.5: Update session-handlers.ts chat path — appendMessage**

Open `packages/desktop/main/ipc/session-handlers.ts`. Locate `appendMessage` method (around line 116-167). Replace the LLM dispatch:

**Old**:
```ts
const llm = this.deps.pipelineHost.buildLLMClient()
const llmMessages: LlmChatMessage[] = [
  { role: 'system', content: systemMsg },
  ...history.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
  })),
  { role: 'user', content: input.text },
]
const startedAt = Date.now()
const response = await llm.chat({
  agent: pickAgentName(session) as 'reviser' | 'planner',
  stage: 'chat' as ...,
  bookId: session.bookId ?? 'scratch',
  messages: llmMessages,
  route: {
    matched: false,
    provider: 'openai-like',
    model: provider.defaultModel,
    temperature: provider.temperature,
  },
})
```

**New**:
```ts
import type { AgentMessage } from '@muses/writing-core'
// (add at top of file)

const runtime = this.deps.pipelineHost.buildAgentRuntime(this.deps.bus)
const messages: AgentMessage[] = [
  { role: 'system', content: systemMsg },
  ...history.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
  })),
  { role: 'user', content: input.text },
]
const startedAt = Date.now()
const result = await runtime.execute({
  agent: 'chat',
  stage: 'chat',
  bookId: session.bookId ?? 'scratch',
  messages,
  route: {
    matched: false,
    provider: provider.id,           // CHANGED: real profile id (was 'openai-like')
    model: provider.defaultModel,
    temperature: provider.temperature,
  },
})
```

Then propagate `result.tokens` (replaces `response.usage`) and `result.cost` (new) into the existing `appendMessages` call:

```ts
const { userMsg, assistantMsg } = this.deps.store.appendMessages(
  this.appendLocFor(session, {
    userText: input.text,
    assistantText: result.content,
    ...(result.tokens ? { assistantTokens: result.tokens } : {}),
    llmCallDetail: {
      model: provider.defaultModel,
      latencyMs,
      ...(result.tokens ? { tokens: result.tokens } : {}),
      ...(result.cost !== undefined ? { cost: result.cost } : {}),  // NEW field
    },
  }),
)
```

Verify `LlmCallDetail` type accepts optional `cost?: number` — if not, add it to `shared/session.ts` definition.

- [ ] **Step T7.6: Update session-handlers.ts chat path — chatForSession**

`chatForSession` is the private helper used by `regenerateLast` (line 185) and `editAndResend` (line 256). Find this method and apply the same transformation: `pipelineHost.buildLLMClient().chat(...)` → `pipelineHost.buildAgentRuntime(bus).execute(...)` with the same arg shape changes. Map `response.content/usage` → `result.content/tokens/cost`.

- [ ] **Step T7.7: Confirm SessionHandlersDeps has bus**

Verify the `SessionHandlersDeps` interface includes:

```ts
interface SessionHandlersDeps {
  // ... existing ...
  bus: EventBus
}
```

If not present, add it and update the construction site in `packages/desktop/main/index.ts` (or wherever `wireSessionHandlers` is called) to pass `bus`.

- [ ] **Step T7.8: Migrate pipeline-host.test-utils.ts**

Open `packages/desktop/main/pipeline-host.test-utils.ts`. Find every:

```ts
import type { SubagentSpawnRequest, SubagentSpawnResult } from '@muses/writing-contracts'
```

Replace with:

```ts
import type { AgentRuntimeRequest, AgentRuntimeResult } from '@muses/writing-core'
import { MockAgentRuntime } from '@muses/writing-core'
```

For each helper function like `makeXxxResult(req: SubagentSpawnRequest): SubagentSpawnResult`, update the signature:

```ts
function makeXxxResult(req: AgentRuntimeRequest): AgentRuntimeResult {
  // Update body: req.systemMessage → req.messages[0]!.content
  //              req.userMessage → req.messages[1]!.content
  return {
    content: '...',
    sessionId: 'session-test',
  }
}
```

For the mock factory function that returns a SubagentClient, change it to return a `MockAgentRuntime`:

```ts
export function makeMockRuntime(): MockAgentRuntime {
  const m = new MockAgentRuntime()
  m.onAgent('writer', makeWriterResult)
  m.onAgent('extractor', makeExtractorResult)
  // ... etc per existing onAgent calls ...
  return m
}
```

- [ ] **Step T7.9: Run typecheck + full tests + manual smoke**

Run:
```
pnpm typecheck && pnpm test
```
Expected: all green.

Manual smoke (verifies T7 production path):
```
pnpm dev
```
In the Electron app: open a book → send a chat message in composer → verify assistant response arrives normally. This is the only place the chat path is exercised end-to-end without live integration test.

- [ ] **Step T7.10: Commit T7**

```bash
git add packages/desktop/main/pipeline-host.ts \
  packages/desktop/main/ipc/session-handlers.ts \
  packages/desktop/main/pipeline-host.test-utils.ts \
  packages/desktop/shared/session.ts  # if cost field added
git commit -m "P5-1 T7: pipeline-host buildAgentRuntime + ProviderStoreAdapter + session-handlers chat migrated to runtime.execute

- pipeline-host: drop buildLLMClient + buildSubagentClient; add buildAgentRuntime
- ProviderStoreAdapter bridges desktop ProviderProfile → writing-core ProviderConfig
- session-handlers chat: appendMessage + chatForSession use runtime.execute
- route.provider literal 'openai-like' → real profile.id
- result.cost threads into LlmCallDetail (UI surfaces in P5-4)
- pipeline-host.test-utils mocks migrate to MockAgentRuntime"
```

---

## Task T8: Delete old llm files + writing-contracts/subagent.ts

**Goal:** Clean up. Drop the 6 source + 6 test files in `writing-core/src/llm/`, drop `writing-contracts/src/subagent.ts`, remove `AgentContext.subagent` field. Final grep gate.

**Files (delete):**
- `packages/writing-core/src/llm/client.ts`
- `packages/writing-core/src/llm/openai-like-client.ts`
- `packages/writing-core/src/llm/instrumented-client.ts`
- `packages/writing-core/src/llm/standalone-subagent-client.ts`
- `packages/writing-core/src/llm/mock-subagent-client.ts`
- `packages/writing-core/src/llm/mock-provider.ts`
- `packages/writing-core/src/llm/openai-like-client.test.ts`
- `packages/writing-core/src/llm/instrumented-client.test.ts`
- `packages/writing-core/src/llm/standalone-subagent-client.test.ts`
- `packages/writing-core/src/llm/mock-subagent-client.test.ts`
- `packages/writing-core/src/llm/mock-provider.test.ts`
- `packages/writing-core/src/llm/client.test.ts` (if exists; check via `ls`)
- `packages/writing-contracts/src/subagent.ts`

**Files (modify):**
- `packages/writing-contracts/src/index.ts` (remove subagent re-export)
- `packages/writing-core/src/agent-context.ts` (or wherever; remove `subagent` field)
- `packages/desktop/main/pipeline-host.test-utils.ts` (remove any residual SubagentSpawnRequest references — should be already migrated in T7)

---

- [ ] **Step T8.1: Delete writing-core/src/llm legacy files**

Run:
```
git rm packages/writing-core/src/llm/client.ts
git rm packages/writing-core/src/llm/openai-like-client.ts
git rm packages/writing-core/src/llm/instrumented-client.ts
git rm packages/writing-core/src/llm/standalone-subagent-client.ts
git rm packages/writing-core/src/llm/mock-subagent-client.ts
git rm packages/writing-core/src/llm/mock-provider.ts
git rm packages/writing-core/src/llm/openai-like-client.test.ts
git rm packages/writing-core/src/llm/instrumented-client.test.ts
git rm packages/writing-core/src/llm/standalone-subagent-client.test.ts
git rm packages/writing-core/src/llm/mock-subagent-client.test.ts
git rm packages/writing-core/src/llm/mock-provider.test.ts
```

For `client.test.ts`:
```
ls packages/writing-core/src/llm/client.test.ts && git rm packages/writing-core/src/llm/client.test.ts || echo "client.test.ts does not exist; skip"
```

- [ ] **Step T8.2: Delete writing-contracts/subagent.ts**

```
git rm packages/writing-contracts/src/subagent.ts
```

- [ ] **Step T8.3: Remove subagent re-export from writing-contracts index**

Open `packages/writing-contracts/src/index.ts`. Remove the line:

```ts
export * from './subagent.js'
```

(Or named re-exports if used.)

- [ ] **Step T8.4: Remove subagent field from AgentContext**

Open the AgentContext file (path from T5.1). Remove:

```ts
readonly subagent: SubagentClient    // deprecated
```

Also remove the import:

```ts
import type { SubagentClient } from '@muses/writing-contracts'
```

- [ ] **Step T8.5: Remove subagent population from construction sites**

Run typecheck to find them:
```
pnpm typecheck
```
Expected: errors at every place that still passes `subagent: ...` to AgentContext literal. Remove each `subagent: foo,` line.

Sites likely:
- `packages/desktop/main/pipeline-host.ts` (production ctx)
- `packages/desktop/main/pipeline-host.test-utils.ts` (test ctx)
- Any test file with raw AgentContext literal

- [ ] **Step T8.6: Run final gate**

Run typecheck + tests + build:
```
pnpm typecheck
pnpm test
pnpm build
```
Expected: all green.

- [ ] **Step T8.7: Final grep gate**

```
pnpm exec rg "SubagentClient|SubagentSpawnRequest|SubagentSpawnResult|InstrumentedLLMClient|OpenAILikeClient|StandaloneSubagentClient|MockSubagentClient" packages/
```
Expected: **zero hits in packages/** (matches in `docs/` are historical, acceptable).

- [ ] **Step T8.8: Commit T8**

```bash
git add packages/writing-contracts/src/index.ts \
  packages/writing-core/src/agent-context.ts \
  packages/desktop/main/pipeline-host.ts \
  packages/desktop/main/pipeline-host.test-utils.ts
git commit -m "P5-1 T8: delete legacy llm/* + writing-contracts/subagent.ts + AgentContext.subagent field

Removed:
- writing-core/src/llm: client.ts + openai-like-client.ts + instrumented-client.ts
  + standalone-subagent-client.ts + mock-subagent-client.ts + mock-provider.ts
  + their .test.ts (12 files total)
- writing-contracts/src/subagent.ts + index.ts re-export
- AgentContext.subagent field + all construction-site subagent populations

Grep gate: zero hits for SubagentClient/SubagentSpawnRequest/InstrumentedLLMClient
/OpenAILikeClient across packages/. P5-1 atomic sub-project boundary complete."
```

---

## Task T9 (optional, gated): Live integration test

**Goal:** Real-API end-to-end smoke. Runs only when `PI_AI_LIVE_KEY` env is set, so CI without the key skips silently. Verifies P5-1's pipeline + chat paths work against a real provider with a real cost report.

**Files:**
- Create: `packages/desktop/main/integration/p5-pipeline-live.test.ts`

---

- [ ] **Step T9.1: Create live integration test**

Create `packages/desktop/main/integration/p5-pipeline-live.test.ts`:

```ts
/**
 * Gated live integration test for P5-1.
 *
 * Requires:
 *   PI_AI_LIVE_KEY      — API key for the chosen provider
 *   PI_AI_LIVE_BASEURL  — provider baseURL (e.g. https://api.openai.com/v1)
 *   PI_AI_LIVE_MODEL    — cheap model id (default 'gpt-4o-mini')
 *
 * Budget: ≤ $0.10 per run.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const LIVE = process.env.PI_AI_LIVE_KEY && process.env.PI_AI_LIVE_BASEURL

describe.skipIf(!LIVE)('P5-1 live integration', () => {
  let workDir: string
  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'p5-1-live-'))
  })

  it('runs begin-chapter pipeline against real pi-ai; chapter file lands + cost > 0', async () => {
    // Construct minimal book fixture under workDir/.swarm/
    const bookRoot = join(workDir, 'fixture-book')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    writeFileSync(join(bookRoot, '.swarm', 'book.json'), JSON.stringify({
      bookId: 'fixture-book',
      title: '集成测试用书',
      // minimal book-bible for planner/writer:
      bookBible: { synopsis: '一个旅人。', themes: ['journey'] },
    }))

    // Construct pipeline-host + runtime using a real ProviderProfile.
    // Mirror the wiring pattern from `packages/desktop/main/index.ts`:
    //
    //   1. Construct a ProviderStore in-memory with one active profile pointing at
    //      env-driven baseURL + apiKey + model.
    //   2. Construct EventBus + collect llm.call events into a local array.
    //   3. Construct PipelineHostImpl(providerStore, verboseLogger?) and call
    //      buildAgentRuntime(bus).
    //   4. Construct Pipeline with the runtime + bookRoot.
    //   5. Call pipeline.beginChapter({ bookId, chapter: 1 }) and await completion.
    //
    // Code reference: `packages/desktop/main/index.ts` wireXxxHandlers calls.

    const apiKey = process.env.PI_AI_LIVE_KEY!
    const baseURL = process.env.PI_AI_LIVE_BASEURL!
    const modelSlug = process.env.PI_AI_LIVE_MODEL ?? 'gpt-4o-mini'

    const profile = {
      id: 'live-test', label: 'live-test',
      kind: 'custom' as const,
      baseURL,
      apiKeySource: 'manual' as const,
      apiKey,
      models: [{ slug: modelSlug, name: modelSlug, enabled: true }],
      temperature: 0.7,
      isEnabled: true,
    }

    const providerStore = {
      get: (id: string) => (id === 'live-test' ? profile : undefined),
      getActive: () => profile,
      list: () => [profile],
    }

    const events: any[] = []
    const bus = {
      emit: (e: any) => { events.push(e); return true },
      on: () => () => undefined,
    }

    const { PipelineHostImpl } = await import('../pipeline-host.js')
    const host = new PipelineHostImpl(providerStore as any)
    const runtime = host.buildAgentRuntime(bus as any)

    // Construct Pipeline. The exact constructor signature lives in writing-core/
    // pipeline; mirror what packages/desktop/main/index.ts uses. Pass runtime,
    // bookRoot, and event bus. Run beginChapter for chapter 1.
    const { Pipeline } = await import('@muses/writing-core')
    const pipeline = new Pipeline({ runtime, bookRoot, bus: bus as any })
    await pipeline.beginChapter({ bookId: 'fixture-book', chapter: 1 })

    // Assertion 1: chapter text written
    const chapterTextPath = join(bookRoot, '.swarm', 'chapters', '0001', 'text.md')
    expect(existsSync(chapterTextPath)).toBe(true)

    // Assertion 2: cost > 0 and < $0.10
    const totalCost = events
      .filter((e) => e.type === 'llm.call')
      .reduce((sum, e) => sum + (e.cost ?? 0), 0)
    expect(totalCost).toBeGreaterThan(0)
    expect(totalCost).toBeLessThan(0.10)
  }, 60000)  // 60s timeout
})
```

> **Note**: T9 ships with the file structure + skip-gate but leaves the production-pipeline-construction body for the implementer (likely Codex) to fill in using actual pipeline-host wiring code. This is intentional: the wiring depends on file layouts T7 just changed; writing the verbatim test body here risks staleness if T7 chose different naming. Codex builds the construction using `packages/desktop/main/index.ts` as the reference pattern.

- [ ] **Step T9.2: Run gated test**

Without env set:
```
pnpm test p5-pipeline-live
```
Expected: SKIP (no failure, no run).

With env set:
```
PI_AI_LIVE_KEY=sk-xxx PI_AI_LIVE_BASEURL=https://api.openai.com/v1 pnpm test p5-pipeline-live
```
Expected: PASS. Budget: ≤ $0.10. If fails > $0.10, investigate fixture book size + model choice.

- [ ] **Step T9.3: Commit T9**

```bash
git add packages/desktop/main/integration/p5-pipeline-live.test.ts
git commit -m "P5-1 T9: live integration test (gated by PI_AI_LIVE_KEY)

End-to-end smoke against real pi-ai. Verifies chapter file lands + total cost
threading through pipeline. Budget ≤\$0.10/run. CI without env: skip silently."
```

---

## Final sub-project ship gate

After T8 (and optionally T9):

- [ ] **Step Z.1**: Confirm 8 commits land in the worktree (T1-T8 or T1-T9):
```
git log --oneline feat/gui-rewrite..HEAD
```
Expected: 8 (or 9) commits with `P5-1 T<n>` prefixes.

- [ ] **Step Z.2**: Final full-repo gate:
```
pnpm typecheck && pnpm test && pnpm build
```
Expected: all green.

- [ ] **Step Z.3**: Final grep gate:
```
pnpm exec rg "SubagentClient|SubagentSpawnRequest|SubagentSpawnResult|InstrumentedLLMClient|OpenAILikeClient" packages/
```
Expected: zero hits.

- [ ] **Step Z.4**: Cross-commit Opus DRB review (per CLAUDE.md routing). Dispatch Opus subagent to review T1-T8 commits as one logical sub-project. Concerns: behavioral parity, instrumentation contract completeness, package boundary correctness, type consistency across 8 commits.

- [ ] **Step Z.5**: Fast-forward / merge into `feat/gui-rewrite`:
```
git checkout feat/gui-rewrite
git merge --ff-only <p5-1-worktree-tip>
```

- [ ] **Step Z.6**: Update cadence streaming with sub-project ship summary:

Append to `cadence/streaming/2026-05-26-p5-1-pi-ai-foundation-spec.md` (or new entry):
```
## 2026-05-26 — P5-1 ship at <commit-hash>
T1-T8 (+T9) shipped. 11 agent tests + new pi-runner / model-handle /
agent-runtime / pi-mock tests all green. Final grep gate: zero legacy
references. Live integration cost: $<x> per run.
```

Move on to P5-3 sub-project brainstorm (separate worktree).
