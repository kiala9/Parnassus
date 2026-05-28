# Anthropic Provider — OAuth (Claude Pro/Max) + API-key (native Messages) — Design

> **Status**: brainstormed 2026-05-28, pending user review.
> **Branch target**: continues `feat/gui-rewrite` (tip `aa29c08`). Implementation in an isolated worktree per the existing workflow.
> **Predecessor**: builds directly on P5-5 OAuth Codex (`docs/superpowers/specs/2026-05-28-p5-5-oauth-codex-design.md`). Reuses the OAuth flow / store / IPC / ProviderForm tri-state scaffolding shipped there.
> **Roadmap note**: first of the two OAuth-extension sub-projects locked post-P5 (Anthropic first, Vertex next). `github-copilot` OAuth permanently dropped. pi-ai bump confirmed **not** a prerequisite (see §2).

---

## §1 Context & goal

Add **Anthropic as a first-class provider** in Parnassus, supporting **both** authentication modes:

1. **OAuth — Claude Pro/Max subscription login** (mirrors P5-5 Codex: browser auth, token in safeStorage, 401 refresh).
2. **API key** — `ANTHROPIC_API_KEY` / manually-entered key, dispatched through pi-ai's **native Anthropic Messages transport** (NOT the OpenAI-compat shim).

This is effectively the "transport-adapter sub-project" that `preset-catalog.ts` explicitly deferred ("All entries are OpenAI-compatible … Anthropic / Bedrock deferred to a separate transport-adapter sub-project"), now executed for Anthropic with OAuth bundled in.

**Why now / why cheap**: P5-5 already built the entire generic OAuth machinery (browser launch, callback + manual-paste fallback, concurrency lock, abort, timeout, safeStorage store, tri-state ProviderForm UI, 401-refresh hook). pi-ai 0.74.2 ships a complete Anthropic OAuth provider whose `login`/`refresh` signatures are byte-for-byte compatible with that machinery. The remaining work is (a) de-hardcoding three Codex-specific points, (b) teaching `model-handle` the Anthropic Messages transport, and (c) adding the preset + catalog.

---

## §2 Key technical facts (verified against pi-ai@0.74.2 source — not assumptions)

All confirmed by reading the installed package
(`node_modules/.pnpm/@earendil-works+pi-ai@0.74.2_…/dist/`). **No probe required**;
the source is unambiguous.

| # | Fact | Source |
|---|---|---|
| F1 | Anthropic transport `api` name is **`'anthropic-messages'`**. Two stream fns: `streamAnthropic` (native `AnthropicOptions`), `streamSimpleAnthropic` (unified `SimpleStreamOptions`). | `dist/providers/anthropic.d.ts:52-53` |
| F2 | OAuth vs API-key is **auto-detected by token prefix**: `isOAuthToken(apiKey) => apiKey.includes("sk-ant-oat")`. The credential (OAuth access token OR API key) is passed uniformly via `options.apiKey`. | `dist/providers/anthropic.js:589`, `:309` |
| F3 | For an OAuth token, pi-ai builds the client with `authToken` (Bearer) + `anthropic-beta: claude-code-20250219,oauth-2025-04-20` + `user-agent: claude-cli/<ver>` + `x-app: cli`. For an API key it uses standard `x-api-key`. **We set zero headers ourselves.** | `dist/providers/anthropic.js:636-664` |
| F4 | **OAuth forces a Claude Code identity system block.** pi-ai prepends `{type:'text', text:"You are Claude Code, Anthropic's official CLI for Claude."}` then **appends the caller's `context.systemPrompt` after it** (caller prompt preserved, not replaced). API-key mode has no such injection. | `dist/providers/anthropic.js:674-690` |
| F5 | Anthropic **uses `max_tokens`** (`options.maxTokens || model.maxTokens/3`). `temperature` is sent only when extended thinking is OFF (pi-ai drops it internally when thinking). So Anthropic differs from Codex, which *rejects* both. | `dist/providers/anthropic.js:671`, `:701-704` |
| F5b | If `maxTokens` is omitted, Anthropic falls back to `model.maxTokens/3` — not an error, just a default. | `dist/providers/anthropic.js:671` |
| F6 | Reasoning is unified: `SimpleStreamOptions.reasoning?: ThinkingLevel` where `ThinkingLevel = "minimal"|"low"|"medium"|"high"|"xhigh"`. pi-ai's simple Anthropic wrapper maps `reasoning` to Anthropic's `thinkingEnabled`/`effort` internally. The P5-6 reasoning menu emits `minimal|low|medium|high`, all valid `ThinkingLevel` values. | `dist/types.d.ts:12`, `:131-134` |
| F7 | `./oauth` (barrel `export * from "./utils/oauth/index.js"`) re-exports `anthropicOAuthProvider` (`OAuthProviderInterface`, id `"anthropic"`, name `"Anthropic (Claude Pro/Max)"`), `loginAnthropic`, `refreshAnthropicToken`. | `dist/utils/oauth/index.d.ts:9`, `dist/utils/oauth/anthropic.d.ts:11,23,24` |
| F8 | `loginAnthropic` callbacks (`onAuth`/`onPrompt`/`onProgress`/`onManualCodeInput`) **exactly match** the callback shape `OauthFlow` already passes to `openaiCodexOAuthProvider.login`. | `dist/utils/oauth/anthropic.d.ts:11-19` |
| F9 | pi-ai registry provider key for Anthropic is **`"anthropic"`**; `getModel('anthropic', slug)` / `getModels('anthropic')` are valid. | agy reconnaissance + `dist/providers/register-builtins.js` |

**Consequence of F4 (must surface to user, design-relevant):** when generating prose
via OAuth, every request is prefixed with the "You are Claude Code" identity. The
real writing system prompt follows and still steers behaviour, but the framing is
present. **Recommendation documented in UI/spec: prefer API-key mode for serious
long-form generation (clean system prompt); OAuth is ideal for casual/cost-saving
use.** This is an Anthropic risk-control requirement, not avoidable.

---

## §3 Architecture — Approach A (provider-keyed dispatch table)

The P5-5 stack is **provider-agnostic except three hardcoded Codex points**. Approach A
removes them with a tiny 2-entry registry rather than `if/else` accretion (Approach B)
or a full adapter abstraction (Approach C, rejected as over-engineering for 2 providers
— and Vertex is custom GCP, won't fit this mold).

### 3.1 New: OAuth provider registry (desktop main)

`packages/desktop/main/oauth/oauth-providers.ts` (new):

```ts
import {
  openaiCodexOAuthProvider,
  loginOpenAICodex,
  refreshOpenAICodexToken,
  anthropicOAuthProvider,
  loginAnthropic,
  refreshAnthropicToken,
  type OAuthCredentials,
} from '@earendil-works/pi-ai/oauth'
import type { OAuthProviderKey } from '../../shared/ipc-contract'

type LoginCallbacks = Parameters<typeof loginOpenAICodex>[0]

export interface OAuthProviderEntry {
  login: (cb: LoginCallbacks) => Promise<OAuthCredentials>
  refresh: (refreshToken: string) => Promise<OAuthCredentials>
}

export const OAUTH_PROVIDERS: Record<OAuthProviderKey, OAuthProviderEntry> = {
  'openai-codex': {
    login: (cb) => openaiCodexOAuthProvider.login(cb),
    refresh: refreshOpenAICodexToken,
  },
  anthropic: {
    login: (cb) => anthropicOAuthProvider.login(cb),
    refresh: refreshAnthropicToken,
  },
}
```

(`github-copilot` and `vertex-ai` remain in the `OAuthProviderKey` union for schema
stability but are absent from this map — calling them would be a typed gap caught at
the lookup site, which throws a clear "unsupported OAuth provider" error.)

### 3.2 Components / files touched (~8)

| File | Change |
|---|---|
| `packages/desktop/shared/ipc-contract.ts` | Add `'anthropic'` to `OAuthProviderKey` union. |
| `packages/desktop/main/providers/preset-catalog.ts` | New `anthropic` preset (`oauthProviderKey: 'anthropic'`, Claude model seeds). |
| `packages/desktop/main/oauth/oauth-providers.ts` | **New** — the registry above. |
| `packages/desktop/main/oauth/oauth-flow.ts` | `startLogin` resolves provider key → `OAUTH_PROVIDERS[key].login` instead of hardcoded `openaiCodexOAuthProvider.login`. |
| `packages/desktop/main/oauth/oauth-store.ts` | Store `oauthProviderKey` per entry; `refresh()` dispatches via `OAUTH_PROVIDERS[key].refresh`. Back-compat default for legacy entries. |
| `packages/writing-core/src/llm/model-handle.ts` | Generalize OAuth branch (accept resolved native `api`, widen unions); add Anthropic API-key route. |
| `packages/writing-core/src/llm/pi-runner.ts` | Make the OAuth param-omit Codex-specific (Anthropic keeps `maxTokens`). |
| `packages/desktop/main/index.ts` | `onLoginSuccess` upsert + `getModels(oauthProviderKey)` catalog promotion already generic-ish; verify it works for `anthropic`. |

UI (`OauthAuthSection.tsx` / ProviderForm): **reuse** the existing tri-state. Audit
the labels — if any hardcodes "ChatGPT"/"OpenAI" copy, parameterize by preset label /
provider name. The "身份验证" section already renders for any preset with
`oauthProviderKey`, so the new Anthropic preset surfaces it automatically.

### 3.3 Data flow

```
ProviderForm (anthropic preset)
  ├─ "通过 OAuth 登录"  ─→ oauth:start { providerId }
  │     → OauthFlow.startLogin → resolve preset.oauthProviderKey = 'anthropic'
  │     → OAUTH_PROVIDERS['anthropic'].login(callbacks)   (browser, sk-ant-oat token)
  │     → oauth-store.save(providerId, creds, key='anthropic')  → oauthTokenRef
  │     → onLoginSuccess upsert: useOauth=true, oauthTokenRef set,
  │        getModels('anthropic') populates model catalog
  └─ API key field  ─→ profile.apiKey = sk-ant-api...   (useOauth stays false)

chat send (model = a Claude slug)
  → session-handlers → getModelHandle(profile, slug, presetLookup, oauthStore)
      OAuth path:  getModel('anthropic', slug) → api 'anthropic-messages',
                   apiKey = credentials.access (sk-ant-oat...)
      API-key path: getModel('anthropic', slug) → api 'anthropic-messages',
                   apiKey = profile.apiKey (sk-ant-api...)
  → pi-runner: pi.stream({ api:'anthropic-messages', apiKey, reasoning, maxTokens, ... })
  → pi-ai anthropic provider auto-detects sk-ant-oat → OAuth headers + Claude Code
     identity; else x-api-key. Streams text_delta + thinking_delta as today.
```

---

## §4 Schema changes

### 4.1 `OAuthProviderKey` (ipc-contract.ts)

```ts
export type OAuthProviderKey = 'openai-codex' | 'anthropic' | 'github-copilot' | 'vertex-ai'
```

### 4.2 `ModelHandle` (model-handle.ts)

```ts
export interface ModelHandle {
  readonly modelSlug: string
  readonly api:
    | 'openai-completions'
    | 'openai-responses'
    | 'openai-codex-responses'
    | 'anthropic-messages'        // ← added
  readonly model: OpenAiCompatModel | Model<'anthropic-messages'>   // widened
  readonly apiKey: string
  readonly oauth?: {
    readonly providerKey: OAuthProviderKey   // widen to include 'anthropic'
    readonly tokenRef: string
  }
}
```

`PresetConfig.oauthProviderKey` / the OAuth-branch local types widen to the full
`OAuthProviderKey` union too.

### 4.3 `oauth-store.ts` entry shape (additive + back-compat)

```ts
interface EncryptedEntry { providerId: string; oauthProviderKey?: OAuthProviderKey; encrypted: string }
interface PlaintextEntry { providerId: string; oauthProviderKey?: OAuthProviderKey; plaintext: OAuthCredentials }
```

`save(providerId, creds, key, existingRef?)` records `oauthProviderKey`.
`refresh(ref)` reads `entry.oauthProviderKey ?? 'openai-codex'` (legacy entries written
by P5-5 lack the field → default to codex, the only provider that existed then) and
dispatches `OAUTH_PROVIDERS[key].refresh`. No store `_meta.version` bump — the field is
optional and the default is lossless.

### 4.4 PRESET_CATALOG — new `anthropic` entry

```ts
{
  id: 'anthropic',
  label: 'Anthropic',
  baseURL: 'https://api.anthropic.com',
  envVar: 'ANTHROPIC_API_KEY',
  letter: 'A',
  tone: 'oklch(0.62 0.14 35)',   // Anthropic clay/terracotta hue
  oauthProviderKey: 'anthropic',
  defaultModels: [ /* seeded from getModels('anthropic') at impl — Opus / Sonnet / Haiku families */ ],
}
```

**Model slugs**: do NOT hardcode guessed slugs. At implementation time, seed
`defaultModels` from `getModels('anthropic')` (authoritative pi-ai registry — includes
Opus 4.7 / Sonnet 4.6 / etc. per `anthropic.d.ts` comments). The P5-7 fetch-models
button + `getModels` short-circuit (the OAuth catalog path) keep the live list current,
so `defaultModels` is only an initial seed.

---

## §5 model-handle dispatch detail

### 5.1 OAuth branch generalization

Current branch hardcodes `openai-codex-responses` (throws `OAuthUnsupportedApi`
otherwise, casts `as Model<'openai-codex-responses'>`). Generalize:

```ts
const piHit = looseGetModel(preset.oauthProviderKey, modelSlug)
if (!piHit) throw new Error(`OAuthUnknownModel: ${preset.oauthProviderKey} has no model ${modelSlug}`)

// Accept the provider's native OAuth-capable transport.
const OAUTH_APIS = ['openai-codex-responses', 'anthropic-messages'] as const
if (!OAUTH_APIS.includes(piHit.api as typeof OAUTH_APIS[number])) {
  throw new Error(`OAuthUnsupportedApi: ${preset.oauthProviderKey}/${modelSlug} resolved to ${piHit.api}`)
}
return {
  modelSlug,
  api: piHit.api as ModelHandle['api'],
  model: piHit as ModelHandle['model'],
  apiKey: credentials.access,    // sk-ant-oat… for anthropic; pi-ai auto-detects
  oauth: { providerKey: preset.oauthProviderKey, tokenRef: profile.oauthTokenRef },
}
```

### 5.2 API-key branch — Anthropic native routing

Current API-key branch forces `api:'openai-completions'`. Add a native route when the
resolved model's transport is Anthropic:

```ts
const piHit = profile.kind === 'preset' && profile.presetId
  ? looseGetModel(profile.presetId, modelSlug)
  : undefined

// Native Anthropic Messages transport (NOT openai-completions).
if (piHit?.api === 'anthropic-messages') {
  return {
    modelSlug,
    api: 'anthropic-messages',
    model: { ...piHit, baseUrl: profile.baseURL || piHit.baseUrl },
    apiKey,   // sk-ant-api… ; pi-ai uses x-api-key (no sk-ant-oat prefix)
  }
}

// …existing openai-completions path unchanged…
```

`profile.baseURL` defaults to the preset's `https://api.anthropic.com` but stays
user-overridable (proxy support), paralleling the OpenAI-compat path.

---

## §6 pi-runner param provider-awareness

P5-5 added a Codex-safe option subset (omit `temperature` + `maxTokens` for any
`modelHandle.oauth`). Anthropic keeps `maxTokens` (F5). Scope the omission to the Codex
transport specifically:

```ts
// before: if (modelHandle.oauth) → omit temperature + maxTokens
// after:
const isCodexOauth = modelHandle.api === 'openai-codex-responses'
// Codex Responses rejects temperature + maxTokens; Anthropic accepts maxTokens
// (and pi-ai drops temperature internally when thinking is on).
```

`reasoning` is already forwarded on the OAuth path (P5-5 kept it in the Codex-safe
subset), so Anthropic reasoning rides through unchanged (§7).

---

## §7 Reasoning (no custom mapping)

The P5-6 reasoning popover (`minimal|low|medium|high`) writes
`metadata.reasoningLevel`; session-handlers thread it as `req.reasoningEffort`;
pi-runner forwards it as pi-ai's unified `reasoning: ThinkingLevel` (F6). pi-ai's simple
Anthropic wrapper maps `reasoning` → `thinkingEnabled`/`effort` internally. **No
Anthropic-specific mapping in our code.**

- `low/medium/high` → Anthropic adaptive thinking effort of the same name.
- `minimal` → pi-ai-internal (likely low or thinking-off). **Smoke-verify** the minimal
  case behaves sanely; if pi-ai treats `minimal` as an error for Anthropic, clamp
  `minimal→low` in pi-runner as a one-line guard (noted as contingency, not baseline).
- `xhigh` / `max` not exposed (menu is 4-level; that's a future P6 reasoning-UI change).

---

## §8 Error handling

Reuses P5-5 paths unchanged:
- 401 on a chat call → pi-runner refresh-once hook → `oauthStore.refresh(ref)` → now
  dispatches `refreshAnthropicToken` for anthropic entries → retry. On refresh failure →
  `OAuthExpired` → UI flips `useOauth:false` + banner.
- `OAUTH_PROVIDERS[key]` miss (e.g. a future copilot/vertex key with no entry) → clear
  "unsupported OAuth provider" throw at the flow / refresh lookup.
- API-key path: standard pi-ai error surfacing (existing `PiAiProviderError`).

---

## §9 Tests

| Unit | Assertion |
|---|---|
| `oauth-providers.test` | registry has `openai-codex` + `anthropic`; each exposes callable `login`/`refresh`. |
| `oauth-store.test` (extend) | `save` records `oauthProviderKey`; `refresh` dispatches per stored key (mock both pi-ai refresh fns, assert the right one called); legacy entry (no key) defaults to codex. |
| `model-handle.test` (extend) | anthropic OAuth profile → `api:'anthropic-messages'`, `apiKey:access`, `oauth.providerKey:'anthropic'`; anthropic API-key profile → `api:'anthropic-messages'` (NOT openai-completions); codex profile unchanged (regression). |
| `pi-runner.test` (extend) | Codex OAuth omits maxTokens; Anthropic OAuth retains maxTokens; both retain `reasoning`. |
| `preset-catalog.test` (extend) | anthropic preset present with `oauthProviderKey:'anthropic'` + non-empty `baseURL`/`envVar`. |
| `ipc-contract` type-level | `OAuthProviderKey` includes `'anthropic'` (compile-time). |

### Manual smoke (gated — needs real Claude Pro/Max + API key)

1. ProviderForm → enable Anthropic preset → "通过 OAuth 登录" → browser auth → tri-state advances to "OAuth 已启用".
2. Composer pick a Claude model → send → verify streaming text + thinking block + cost chip; right-rail + main byline show the Claude slug.
3. Switch Anthropic profile to API-key (`ANTHROPIC_API_KEY`) → send → verify works via native Messages (`api=anthropic-messages` in 日志 view).
4. Reasoning menu high / medium / low / **minimal** → verify thinking behaviour each (esp. minimal).
5. Force-expire / re-authorize → verify refresh-once + re-auth path.

---

## §10 Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | Claude Code identity injection (F4) colours writing tone in OAuth mode. | Medium | Document in UI note + spec; recommend API-key for serious generation; both modes shipped so user chooses. Unavoidable (Anthropic risk-control). |
| 2 | `minimal` reasoning level undefined for Anthropic. | Low | Smoke-verify; one-line `minimal→low` clamp in pi-runner if needed. |
| 3 | `getModels('anthropic')` slug drift vs hardcoded seeds. | Low | Seed from `getModels` at impl; P5-7 fetch-models keeps live. |
| 4 | OAuth live flow not automatable (real subscription). | Medium | Manual smoke plan §9; unit tests mock pi-ai login/refresh. |
| 5 | oauth-store legacy entries (codex) lack `oauthProviderKey`. | Low | Default-to-codex on read; lossless, no migration. |
| 6 | Anthropic API-key via native Messages needs correct baseURL; proxies differ. | Low | `profile.baseURL` override preserved; defaults to api.anthropic.com. |
| 7 | UI copy hardcoded to OpenAI/ChatGPT in OauthAuthSection. | Low | Audit + parameterize by preset label during impl. |
| 8 | pi-ai bump tension. | None | Confirmed not a prerequisite — `anthropic` provider + OAuth both exist in pinned 0.74.2. |
| 9 | `loginAnthropic`'s typed signature omits `signal` (codex's accepts it), so an `AbortSignal` passed in the callbacks object is ignored by pi-ai's internal Anthropic callback server. | Low | Cancel/timeout still work at the flow level (manual-paste resolver rejects on abort + the 5-min timeout + flow teardown). Worst case a pi-ai-internal callback server lingers until GC. Pass `signal` anyway (width-subtyping safe); document the non-propagation. |

---

## §11 Out of scope

- `xhigh` / `max` reasoning levels (4-level menu; future reasoning-UI work).
- Tool calls / tool-result rendering (pipeline-wide, not adopted in P5).
- Image input for Claude (vision) — defer.
- `AnthropicVertex` client injection (Claude-on-Vertex) — belongs to the separate Vertex sub-project.
- Bedrock-hosted Claude — separate.
- pi-ai version bump.
- `github-copilot` OAuth — permanently dropped.

---

## §12 Next steps

1. User reviews this spec (HTML render via `parnassus-spec` / agy for readability).
2. On approval → `superpowers:writing-plans` → task-by-task implementation plan with verbatim diffs + TDD steps.
3. Worker routing per CLAUDE.md: backend (oauth-providers / store / model-handle / pi-runner) → Codex; schema/preset → agy + Opus DRB; ProviderForm UI audit → me + frontend-design.
4. Isolated worktree; ship; manual smoke (§9) with real Claude Pro/Max.
