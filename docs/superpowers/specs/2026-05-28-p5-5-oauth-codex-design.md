# P5-5 · OAuth for OpenAI-Codex (incl. P5-2 schema landing) — Sub-project Design

> **Status**: brainstormed 2026-05-28. Sub-project of the P5 phase.
> **Parent spec**: [docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md](2026-05-26-p5-pi-ai-phase-design.md)
> **Bundles**: P5-2 (OAuth-ready schema) is folded in as §3 here — the master spec already noted "P5-2 + P5-5 mergeable into one sub-project". Lighter-than-merger seam: schema gets landed first inside this sub-project, then OAuth flow consumes it.
> **Predecessor**: P5-1 pi-ai foundation (delivered, tip `e5ad209`); P5-3 / P5-4 land independently. P5-5 has **no hard order dependency** on P5-3 or P5-4 — they touch disjoint paths.
> **Worktree target**: branched off `feat/gui-rewrite` tip when P5-3 merges (chosen to minimize merge surface; not strictly required).
> **Scope decision**: P5-5 ships OAuth for **openai-codex only**. GitHub Copilot and Vertex AI deferred to P6+ when their respective preset entries are added.

---

## §1 Context

Master spec P5-5 scope: ship OAuth for openai-codex / github-copilot / vertex-ai with oauth-flow + safeStorage + 3 IPC + ProviderForm tri-state UI + pi-runner 401 refresh hook + model-handle OAuth dispatch branch.

Status at brainstorm time (2026-05-28):

- **pi-ai 0.74.2 already ships an `./oauth` submodule** (`@earendil-works/pi-ai/oauth`) exporting `loginOpenAICodex`, `refreshOpenAICodexToken`, `openaiCodexOAuthProvider`, `getOAuthApiKey`, `OAuthCredentials`. The local HTTP callback server + PKCE state machine + browser interaction protocol are pi-ai's responsibility. **Parnassus does not implement OAuth crypto / flow itself.**
- **`./openai-codex-responses` provider** also already exists in pi-ai (separate from `./openai-completions`) — model-handle's OAuth dispatch branch instantiates it.
- **pipeline-host.ts** already dynamically reads `useOauth`, `oauthTokenRef`, `oauthProviderKey` from ProviderProfile / PresetProvider via `optionalBooleanField` / `optionalStringField` helpers (lines 70-104). This is a **placeholder shim** — the fields are not yet declared in `shared/ipc-contract.ts` types, so the helpers exist to avoid type errors while P5-2 schema is unlanded.
- **P5-2 OAuth-ready schema** (the original sub-project): never landed as type-level changes. `ProviderProfile.useOauth?` / `oauthTokenRef?` and `PresetProvider.oauthProviderKey?` are not in the IPC contract.
- **P5-5 OAuth flow proper**: completely empty. No `oauth-flow.ts`, no `oauth-store.ts`, no `oauth-handlers.ts`. ProviderForm has no 身份验证 section. model-handle's OAuth dispatch branch does not exist.
- **Scope narrowing**: master spec discusses 3 OAuth providers (openai-codex / github-copilot / vertex-ai). P5-5 ships only openai-codex. github-copilot and vertex-ai are deferred — each will get its own sub-project later (the pi-ai `oauth/github-copilot.js` exists but adding it to ProviderForm requires UX work for additional credentials like domain selection).

What P5-5 closes:

1. P5-2 schema fields land as explicit type definitions in `shared/ipc-contract.ts`.
2. PRESET_CATALOG `openai` preset entry gains `oauthProviderKey: 'openai-codex'`.
3. `provider-store.ts` adds v1→v2 migration (idempotent default `useOauth: false`).
4. `oauth-store.ts`: persists `OAuthCredentials` via `safeStorage` at `~/.parnassus/oauth-credentials.json`.
5. `oauth-flow.ts`: wraps pi-ai's `loginOpenAICodex` with event-based progress reporting.
6. `oauth-handlers.ts`: 3 IPC channels (`oauth:start` / `oauth:status` / `oauth:cancel`) + 1 broadcast event (`event:oauth-progress`).
7. ProviderForm 身份验证 section: tri-state UI (not authorized / authorized-disabled / authorized-active).
8. `model-handle.ts` (writing-core/llm): OAuth dispatch branch — `useOauth && oauthTokenRef && preset.oauthProviderKey` resolves to `openai-codex-responses` provider via `getOAuthApiKey`.
9. `pi-runner.ts`: 401 response → refresh-once → retry hook (calls oauth-store's refresh path).

Total file churn estimate: ~18 M + 5 A. Mid-size sub-project.

---

## §2 UX / UI specification

### §2.1 ProviderForm 身份验证 section

**Visibility**: section renders only when the form's current preset has `oauthProviderKey !== undefined`. For P5-5 this is only the `openai` preset. Custom providers and other 12 presets do not render the section.

**Tri-state UX** (matches master spec §4):

```
┌─ State 1 · 未授权 ──────────────────────────────────────┐
│ 身份验证                                                 │
│   [📥 通过 OAuth 登录]                                  │
│   (灰描述: "授权后可使用 ChatGPT Plus / Team / Enterprise │
│    订阅的 Codex 配额，无需 API Key")                     │
└──────────────────────────────────────────────────────────┘

┌─ State 2 · 已授权但禁用 ────────────────────────────────┐
│ 身份验证                                                 │
│   [✓ OAuth 已授权 (点击启用)]   [↻ 重新授权]            │
│   (灰描述: "当前仍使用 API Key 请求；点击启用切换")      │
└──────────────────────────────────────────────────────────┘

┌─ State 3 · 已授权且启用 ────────────────────────────────┐
│ 身份验证                                                 │
│   [✓ OAuth 已启用]  [⊘ 切回 API Key]                    │
│   [↻ 重新授权]                                          │
│   (灰提示: "启用 OAuth 后, 请求将使用 Responses 传输,    │
│            而非 Chat Completions")                       │
└──────────────────────────────────────────────────────────┘
```

API Key + API Host inputs remain visible regardless of OAuth state — both credentials coexist on a single ProviderProfile; user can toggle.

### §2.2 OAuth login flow UX (inline within the section)

Click "[📥 通过 OAuth 登录]" → button replaced by inline progress strip:

```
┌─ Progress (within 身份验证 section) ──────────────────────┐
│ [⏳] 正在打开浏览器登录页…                              │
│                                                          │
│ 如未自动打开,请手动访问:                                 │
│   https://chatgpt.com/auth/...?code=xxxxx               │
│   [📋 复制链接]   [✖ 取消]                              │
│                                                          │
│ 完成登录后, 浏览器会自动重定向并完成绑定。               │
└──────────────────────────────────────────────────────────┘
```

Progress messages from `event:oauth-progress` update the inline strip in real time:

- `开启本地回调监听...` (port bind)
- `正在打开浏览器登录页...` (shell.openExternal)
- `等待用户授权...` (idle while user logs in)
- `授权码已收到, 正在交换 token...` (callback hit)
- `授权完成, 绑定中...` (writing credentials to safeStorage)
- `授权成功` (terminal success — strip dismisses, state advances to 3)

On error:

- `授权失败: <message>` — strip persists with retry button.
- `授权超时 (5 分钟未完成)` — strip persists with retry.

### §2.3 Retry UX

Re-authorize button (State 2 / 3): identical flow to first login. Successful re-auth overwrites the stored `OAuthCredentials`.

Cancel mid-flow: closes local callback server, sends abort signal to pi-ai's `loginOpenAICodex` via `AbortController`, returns ProviderForm to State 1 (or stays at prior state if mid-reauth).

### §2.4 Concurrency policy

Only one OAuth flow at a time **across the entire app**. While a flow is active:

- `oauth:start` returns `{ error: 'oauth-in-progress', activeProviderId: '<id>' }`.
- ProviderForm OAuth button disables in any other ProviderForm instance, tooltip: "另一个授权流程进行中".

### §2.5 Out of scope (UX)

- GitHub Copilot / Vertex AI buttons (no preset has `oauthProviderKey` set for them yet)
- Multi-account picker (no "use which ChatGPT account" UX — pi-ai handles within its flow)
- Periodic background token refresh (refresh happens lazily on next request, see §5)
- OAuth credential export / import (manual file management not exposed)
- "Sign out everywhere" affordance — single re-auth overwrites; deleting requires manual JSON edit (acceptable v1)

---

## §3 Schema landing (P5-2 work, inline)

### §3.1 `ProviderProfile` (shared/ipc-contract.ts) explicit fields

```ts
export interface ProviderProfile {
  // === existing fields preserved unchanged ===
  id: string
  label: string
  kind: 'preset' | 'custom'
  presetId?: string
  baseURL: string
  apiKeySource: 'env' | 'manual'
  apiKeyEnv?: string
  apiKey: string
  models: ModelEntry[]
  temperature: number
  maxTokens?: number
  isEnabled: boolean
  lastTest?: { at: string; ok: boolean; /* ... */ }

  // === P5-5 additions (lifts P5-2 schema) ===
  /** Opaque key into the OAuth credentials store (`oauth-store.ts`).
   *  Set by oauth-flow on successful login; cleared on un-bind. */
  oauthTokenRef?: string
  /** User toggle: true && oauthTokenRef set ⇒ OAuth dispatch.
   *  false || undefined ⇒ API key dispatch (current behavior). */
  useOauth?: boolean
}
```

### §3.2 `PresetProvider` (shared/ipc-contract.ts) explicit field

```ts
export interface PresetProvider {
  // === existing fields preserved unchanged ===
  id: string
  label: string
  baseURL: string
  envVar: string
  letter: string
  tone: string
  defaultModels: Array<{ slug: string; name: string; capabilities?: string[] }>
  requiresApiKey?: boolean

  // === P5-5 addition ===
  /** Presence ⇒ this preset offers OAuth as alternative auth.
   *  Value identifies pi-ai's OAuth provider id (matches
   *  `@earendil-works/pi-ai/oauth` registered providers). */
  oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
}
```

### §3.3 PRESET_CATALOG update

Only the `'openai'` entry gains the OAuth marker:

```ts
{
  id: 'openai',
  label: 'OpenAI',
  baseURL: 'https://api.openai.com/v1',
  // ... existing fields preserved
  oauthProviderKey: 'openai-codex',
}
```

12 other presets unchanged. github-copilot and vertex-ai do **not** get oauthProviderKey in P5-5 (deferred per scope decision).

### §3.4 `provider-store.ts` v1→v2 migration

```ts
// schemaVersion bump 1 → 2

function migrateV1ToV2(profile: ProviderProfileV1): ProviderProfile {
  return {
    ...profile,
    useOauth: false,        // default off for legacy
    // oauthTokenRef stays undefined (optional)
  }
}
```

Idempotent (running on v2 input is a no-op — `useOauth: false` written if absent, otherwise preserved).

### §3.5 Remove pipeline-host shim

`pipeline-host.ts` currently uses `optionalBooleanField(profile, 'useOauth')` / `optionalStringField(profile, 'oauthTokenRef')` (lines 70-104). With schema fields now declared, switch to direct property access:

```ts
// before
const useOauth = optionalBooleanField(profile, 'useOauth')

// after
const useOauth = profile.useOauth
```

And drop the `optionalBooleanField` / `optionalStringField` helpers if they have no other callers (grep + remove).

---

## §4 Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Renderer (ProviderForm 身份验证 section)                        │
│   ┌── Click "通过 OAuth 登录" ──────────────────────┐           │
│   │  ipc.invoke('oauth:start', { providerId })      │           │
│   └─────────────────────────────────────────────────┘           │
│   ┌── on event:oauth-progress ──────────────────────┐           │
│   │  update inline progress strip                    │           │
│   └─────────────────────────────────────────────────┘           │
│   ┌── on event:session-updated (provider) ──────────┐           │
│   │  ProviderForm re-renders with new state          │           │
│   └─────────────────────────────────────────────────┘           │
└──────────────────────────────┬──────────────────────────────────┘
                               │ IPC
                               ▼
┌─────────────────────────────────────────────────────────────────┐
│  Main process                                                    │
│                                                                  │
│  oauth-handlers.ts                                               │
│   ├── handle('oauth:start')   ─→ oauth-flow.startLogin()         │
│   ├── handle('oauth:status')  ─→ oauth-flow.currentStatus()      │
│   └── handle('oauth:cancel')  ─→ oauth-flow.cancelLogin()        │
│                                                                  │
│  oauth-flow.ts                                                   │
│   ├── startLogin(providerId, abortSignal) →                      │
│   │     pi-ai.loginOpenAICodex({                                 │
│   │       onAuth({url}) → shell.openExternal(url) +              │
│   │                       broadcast('event:oauth-progress',      │
│   │                                 { message: 正在打开浏览器… })│
│   │       onProgress(msg) → broadcast('event:oauth-progress')   │
│   │       onPrompt(_) → reject (UI never prompts manually v1)   │
│   │       signal: abortSignal                                    │
│   │     })                                                       │
│   │   → returns OAuthCredentials                                 │
│   │   → oauth-store.save(providerId, credentials)                │
│   │   → providerStore.update(providerId, {                       │
│   │       oauthTokenRef: <ref>, useOauth: true })                │
│   │   → broadcast('event:session-updated')                       │
│   └── cancelLogin() → AbortController.abort()                    │
│                                                                  │
│  oauth-store.ts                                                  │
│   ├── safeStorage.encryptString(JSON.stringify(creds))           │
│   ├── persists to ~/.parnassus/oauth-credentials.json            │
│   ├── get(ref): OAuthCredentials | undefined                     │
│   ├── refresh(ref): Promise<OAuthCredentials>                    │
│   │    └─ uses pi-ai's getOAuthApiKey() which auto-refreshes     │
│   │       expired tokens internally and returns updated creds    │
│   └── save(providerId, creds): string (returns ref)              │
│                                                                  │
│  model-handle.ts (writing-core/llm)                              │
│   ├── if (useOauth && oauthTokenRef && preset.oauthProviderKey){ │
│   │     credentials = oauthStore.get(oauthTokenRef)              │
│   │     return piAi['openai-codex-responses'].getModel(slug, {   │
│   │       auth: { kind: 'oauth', credentials, providerId:        │
│   │             preset.oauthProviderKey }                        │
│   │     })                                                       │
│   │   }                                                          │
│   └── else { existing api-key dispatch }                         │
│                                                                  │
│  pi-runner.ts                                                    │
│   └── on 401 + useOauth path:                                    │
│        → oauthStore.refresh(oauthTokenRef)                       │
│        → retry once                                              │
│        → if still 401: throw OAuthExpired (UI flips useOauth=    │
│          false + banner "OAuth 已失效, 请重新授权")              │
└─────────────────────────────────────────────────────────────────┘
```

### §4.1 Module surface

| Module | Responsibility |
|---|---|
| `oauth-store.ts` | safeStorage CRUD on `~/.parnassus/oauth-credentials.json`. Pure persistence. |
| `oauth-flow.ts` | Wraps pi-ai's `loginOpenAICodex`. Translates pi-ai callbacks into Electron events. Holds the single-active-flow lock + AbortController. |
| `oauth-handlers.ts` | IPC channel registration + dispatch. Thin layer. |
| `wireup.ts` (existing) | Adds `wireOauthHandlers(ipcMain, providerStore, oauthStore, broadcast)` factory. |

### §4.2 Single-active-flow lock

`oauth-flow.ts` holds a module-scope `Map<providerId, { abortController, startedAt }>` — only one entry allowed at a time. Second `start` call when the map is non-empty returns rejected `oauth-in-progress`. `oauth:status` reads from this map.

---

## §5 IPC contract

### §5.1 Request / response shapes

```ts
// shared/ipc-contract.ts additions
'oauth:start':   { providerId: string }
'oauth:status':  { }
'oauth:cancel':  { }

// responses
'oauth:start':   { ok: true } | { ok: false; error: 'oauth-in-progress' | 'unsupported-preset' | 'cancelled' | 'timeout' | 'pi-ai-error'; message?: string }
'oauth:status':  { active: false } | { active: true; providerId: string; startedAt: string; currentMessage: string }
'oauth:cancel':  { ok: true }
```

### §5.2 Event payload

```ts
// shared/ipc-contract.ts events additions
'event:oauth-progress': {
  providerId: string
  message: string                      // localized — backend assembles
  kind?: 'info' | 'warn' | 'error' | 'done'
}
```

Renderer subscribes via `window.muses.events.onOauthProgress(callback)`.

### §5.3 Existing event reuse

`event:session-updated` already broadcasts when provider state changes via `provider:save` paths. P5-5 emits the same event on successful OAuth bind so ProviderForm re-renders without extra plumbing.

---

## §6 Error handling

| Class | Trigger | Handling |
|---|---|---|
| `OAuthMissingToken` | `useOauth: true && oauthTokenRef === undefined` at dispatch time | model-handle throws; pi-runner does not retry; chat-side UI shows error banner "OAuth 凭据缺失, 请重新授权"; pipeline-side errors out the agent. |
| `OAuthUnsupportedPreset` | `useOauth: true && preset.oauthProviderKey === undefined` (e.g. profile bound to a custom preset) | Same handling as above, message "此 Provider 不支持 OAuth". |
| `OAuthExpired` | pi-ai's `getOAuthApiKey` refresh fails (refresh token invalid / revoked) | Auto-flips `useOauth: false` in providerStore; broadcasts session-updated; UI surfaces banner "OAuth 已失效, 请重新授权". Subsequent requests fall back to API key path. |
| `oauth-in-progress` | `oauth:start` while another flow active | Renderer toast: "另一个授权流程进行中, 请等待或取消". |
| `cancelled` | User clicked Cancel mid-flow | Inline strip dismisses, returns to prior state. No banner. |
| `timeout` | 5-minute timeout on flow | Inline strip persists with retry button + message "5 分钟未完成, 已自动取消". |
| `pi-ai-error` (generic) | pi-ai's `loginOpenAICodex` throws non-cancellation error | Inline strip persists with retry + raw pi-ai error message (English passthrough acceptable v1). |

### §6.1 Custom provider invariant

`profile.kind === 'custom'` MUST never enter the OAuth dispatch branch (custom has no `presetId`, therefore no preset, therefore no `oauthProviderKey`). model-handle asserts this in TypeScript via narrowing (preset exists in narrowed branch); runtime check throws `OAuthUnsupportedPreset` defensively.

---

## §7 Schema migration + safeStorage availability

### §7.1 provider-store schema bump (1 → 2)

Idempotent default writer — see §3.4. Mirrors P4-1 BC2 pattern.

### §7.2 safeStorage availability

`safeStorage.isEncryptionAvailable()` may return false on Linux without a keyring backend (WSL is the canonical example for this project — `OS Version: Linux 6.6.114.1-microsoft-standard-WSL2`).

Handling:

- **Encryption available**: use `safeStorage.encryptString` / `decryptString`. Persist encrypted base64 in `~/.parnassus/oauth-credentials.json` under per-providerId keys.
- **Encryption unavailable** (Linux / WSL fallback): persist **plaintext JSON** with a top-level marker `{ "_warning": "credentials stored in plaintext — encryption unavailable", ... }`. Show a one-time toast on first OAuth login: "当前系统无法加密 OAuth 凭据 (缺少 keyring); 凭据将以明文存储在 ~/.parnassus/oauth-credentials.json". Acceptable for dev; production deployment outside WSL gets encryption automatically.

### §7.3 Credential file path

`~/.parnassus/oauth-credentials.json` (single global file across all sessions / books). Not inside `<bookRoot>/.swarm/` because OAuth is a user-level credential, not a per-book artifact.

File shape:

```json
{
  "_meta": { "version": 1, "encrypted": true },
  "credentials": {
    "<ref-uuid-1>": {
      "providerId": "openai-codex",
      "encrypted": "<base64 of safeStorage.encryptString(JSON.stringify(OAuthCredentials))>"
    }
  }
}
```

When encryption unavailable, `_meta.encrypted: false` and `credentials.<ref>.plaintext: { ... raw OAuthCredentials ... }`.

`oauthTokenRef` (in ProviderProfile) is the `<ref-uuid>` string. Generated via `genId('oauth')` on first save.

### §7.4 Credential lifetime

- `OAuthCredentials.expires` is a UNIX timestamp from pi-ai. pi-ai's `getOAuthApiKey(...)` reads it and auto-refreshes on expiry — Parnassus does not implement timer-based refresh.
- On each LLM request that uses OAuth, model-handle calls oauth-store.refresh(ref) which delegates to `getOAuthApiKey` → pi-ai handles expired-token detection + refresh in one call. Returns updated credentials; oauth-store overwrites the persisted file with the new tokens.

---

## §8 File-level change list

```
A  packages/desktop/main/oauth/oauth-store.ts                                  new (safeStorage CRUD)
A  packages/desktop/main/oauth/oauth-store.test.ts                             new (4 cases: save/get/refresh/encryption-fallback)
A  packages/desktop/main/oauth/oauth-flow.ts                                   new (login wrapper + concurrency lock + abort)
A  packages/desktop/main/oauth/oauth-flow.test.ts                              new (4 cases: success / cancel / second-start rejection / timeout)
A  packages/desktop/main/ipc/oauth-handlers.ts                                 new (3 IPC channels + wireOauthHandlers)
A  packages/desktop/main/ipc/oauth-handlers.test.ts                            new (3 cases: start / status / cancel)
M  packages/desktop/main/wireup.ts                                             register oauth handlers
M  packages/desktop/main/index.ts                                              init oauth-store at app boot
M  packages/desktop/shared/ipc-contract.ts                                     ProviderProfile +2 fields, PresetProvider +1, oauth:* channels, event:oauth-progress
M  packages/desktop/main/providers/preset-catalog.ts                           openai entry +oauthProviderKey
M  packages/desktop/main/providers/preset-catalog.test.ts                      assert openai oauthProviderKey
M  packages/desktop/main/providers/provider-store.ts                           v1→v2 migration + bump schemaVersion
M  packages/desktop/main/providers/provider-store.test.ts                      migration test
M  packages/desktop/main/pipeline-host.ts                                      drop optionalBooleanField shim; direct profile.useOauth access
M  packages/desktop/preload/index.ts                                           oauth.start / oauth.status / oauth.cancel bindings + onOauthProgress
M  packages/desktop/renderer/src/types/global.d.ts                             typedefs for the above
M  packages/desktop/renderer/src/components/settings/ProviderForm.tsx          身份验证 section (tri-state) + inline progress strip
M  packages/desktop/renderer/src/components/settings/ProviderForm.test.tsx     +tri-state render tests + login button dispatch
M  packages/desktop/renderer/src/hooks/use-oauth.ts                            new (or merge into use-providers if small)
M  packages/desktop/renderer/src/hooks/use-oauth.test.tsx                      idem
M  packages/writing-core/src/llm/model-handle.ts                               OauthStore constructor param + OAuth dispatch branch
M  packages/writing-core/src/llm/model-handle.test.ts                          +OAuth dispatch test (mocked OauthStore)
M  packages/writing-core/src/llm/pi-runner.ts                                  401 → refresh-once → retry hook
M  packages/writing-core/src/llm/pi-runner.test.ts                             +401 refresh test (mocked oauth store)
M  packages/desktop/main/pipeline-host.ts                                      wire real OauthStore into model-handle construction
M  docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md                  errata: P5-5 scope narrowed to openai-codex; P5-2 folded into P5-5
```

Total: 5 A + 18 M. Mid-size sub-project.

---

## §9 Testing strategy

### §9.1 Unit — main process

| File | Cases |
|---|---|
| `oauth-store.test.ts` | (a) `save → get` round-trips with encryption available (mocked `safeStorage.isEncryptionAvailable() = true`). (b) Encryption unavailable falls back to plaintext + sets `_meta.encrypted: false` + first-call writes warning marker. (c) `refresh` calls pi-ai's `getOAuthApiKey` and persists updated credentials. (d) Concurrent reads return consistent state (mutex-style behavior verified via fast successive calls). |
| `oauth-flow.test.ts` | (a) `startLogin` end-to-end with mocked `loginOpenAICodex` succeeding → returns credentials → oauth-store.save called → providerStore.update called with `oauthTokenRef + useOauth: true`. (b) Cancel mid-flow via `oauth:cancel` → AbortController fires → no credentials saved. (c) Second `start` while first active → returns `oauth-in-progress`. (d) Timeout: mock `loginOpenAICodex` hanging > 5 min (use fake timers) → start rejects with `timeout` after wall-clock 5min. |
| `oauth-handlers.test.ts` | (a) `oauth:start` invokes flow.startLogin with providerId. (b) `oauth:status` reads flow's current state. (c) `oauth:cancel` invokes flow.cancelLogin. |
| `provider-store.test.ts` | v1→v2 migration sets `useOauth: false` on legacy profiles. v2-on-v2 input is no-op. |
| `preset-catalog.test.ts` | `openai` preset has `oauthProviderKey: 'openai-codex'`. 12 other presets do not. |

### §9.2 Unit — writing-core

| File | Cases |
|---|---|
| `model-handle.test.ts` | (a) `useOauth: false` → API key path (existing). (b) `useOauth: true && oauthTokenRef set && preset.oauthProviderKey set` → OAuth path: instantiates `openai-codex-responses` provider with creds from mocked OauthStore. (c) `useOauth: true && oauthTokenRef === undefined` → throws `OAuthMissingToken`. (d) `useOauth: true && preset.oauthProviderKey === undefined` → throws `OAuthUnsupportedPreset`. (e) `kind: 'custom'` defensive — even if `useOauth: true`, no preset means no OAuth dispatch — throws `OAuthUnsupportedPreset`. |
| `pi-runner.test.ts` | (a) 401 response → calls oauthStore.refresh → retries once → succeeds. (b) 401 then second 401 → throws `OAuthExpired`. (c) `useOauth: false` path never invokes refresh on 401 (existing API-key 401 surfaces as error). |

### §9.3 Unit — renderer

| File | Cases |
|---|---|
| `ProviderForm.test.tsx` | Tri-state rendering: (a) State 1 with mock preset missing oauthTokenRef. (b) State 2 with token + useOauth: false. (c) State 3 with token + useOauth: true. (d) Login button click invokes `window.muses.oauth.start`. (e) Cancel button click during progress invokes `oauth.cancel`. |
| `use-oauth.test.tsx` | `progress$` observable emits messages from `event:oauth-progress`. Subscription cleanup on unmount. |

### §9.4 Integration (mocked pi-ai)

`oauth-integration.test.ts` (new, mocks `loginOpenAICodex` at module boundary):

- Renderer clicks login → IPC start → oauth-flow opens "browser" (mock shell.openExternal) → mock callback fires → credentials saved → providerStore updated → renderer receives session-updated → ProviderForm renders State 3.

### §9.5 Live test (manually gated)

**Not automated.** OAuth requires real browser interaction. Manual test plan:

1. Open Parnassus on a Mac/Windows (encryption available).
2. ProviderForm for `openai` preset: click "通过 OAuth 登录".
3. Browser opens to OpenAI auth URL; sign in with a ChatGPT Plus account.
4. Browser redirects to localhost; flow completes; ProviderForm advances to State 3.
5. Send a chat message; assistant response comes back through `openai-codex-responses` (verify via verbose log: `provider: 'openai-codex-responses'`).
6. Wait 1 hour (or manually expire access token in storage); send another message; verify 401 → refresh → retry → success.

Live test outcome documented in PR description; not blocking automated CI.

### §9.6 Not tested

- pi-ai's PKCE state machine / browser flow correctness (pi-ai library responsibility)
- Browser launch on hardened sandbox (Snap / Flatpak Electron) — known Electron limitation
- Token revocation by OpenAI server-side (out of test scope; refresh failure handled by `OAuthExpired`)
- Multiple Parnassus instances racing on the same oauth-credentials.json (single-user assumption)

---

## §10 Internal commit sequence

| # | Title | Δ | Hard-block by |
|---|---|---|---|
| **T1** | Schema landing | ipc-contract.ts ProviderProfile +2, PresetProvider +1, preset-catalog openai +oauthProviderKey, provider-store v1→v2, pipeline-host shim removed, test updates | — |
| **T2** | oauth-store module | oauth-store.ts + safeStorage wrapper + encryption-fallback + 4 tests | T1 |
| **T3** | oauth-flow module | oauth-flow.ts wrapping pi-ai loginOpenAICodex + concurrency lock + 4 tests | T2 |
| **T4** | oauth-handlers + IPC contract + preload | oauth-handlers.ts + ipc-contract.ts oauth:* channels + event:oauth-progress + preload bindings + global.d.ts + wireup registration + 3 tests | T3 |
| **T5** | ProviderForm 身份验证 section + use-oauth hook | ProviderForm tri-state render + inline progress strip + onClick dispatch + use-oauth hook + tests | T4 |
| **T6** | model-handle OAuth dispatch | OauthStore constructor injection + OAuth branch in getModelHandle + 5 tests including invariants | T2 |
| **T7** | pi-runner 401 refresh hook | 401 detection in run loop + refresh-once + 3 tests | T6 |
| **T8** | pipeline-host wires real OauthStore | construct OauthStore singleton + pass to model-handle construction site | T6, T7 |
| **T9** | master spec errata + manual live-test note | phase doc P5-5 row narrowed scope; P5-2 marked folded; live-test instructions documented | T8 |

Hard dependencies:

- T2-T6 strict-block on T1 (consumers need schema)
- T3 strict-block on T2 (flow uses store)
- T4 strict-block on T3 (handlers call flow)
- T5 strict-block on T4 (UI calls IPC)
- T6 independent of T3/T4/T5 (model-handle only needs OauthStore from T2)
- T7 strict-block on T6 (refresh hook delegates to model-handle's OauthStore)
- T8 strict-block on T6 + T7 (wires real store at construction)
- T9 last

Soft sequencing: T5 and T6 are independent and could parallelize across two workers; this repo runs sequential.

### Ship completion

- 5 new files exist with passing tests
- `pnpm test` green across all packages
- Manual live OAuth flow (§9.5) succeeds on at least one platform
- ProviderProfile.useOauth toggles cleanly between states
- 401 refresh hook verified live or in mock
- Master spec errata commit landed

---

## §11 Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | pi-ai's `loginOpenAICodex` API surface changes in 0.74.x → 0.76+ | Medium | We pin `@earendil-works/pi-ai@0.74.2`. Future bump is a separate "infra bump" sub-project (Node 22+ + Electron 35+) per master spec risk #2. P5-5 worker locks the version. |
| 2 | OpenAI's OAuth endpoint rate-limits / rejects an originator string | Low | pi-ai accepts `originator` option; default `"pi"`. P5-5 uses `originator: "parnassus"` — verify via live test §9.5 that OpenAI accepts. If rejected, fall back to "pi". |
| 3 | safeStorage not available on WSL → plaintext credential file | Medium | Warning toast on first save (§7.2). Acceptable for dev environment. Production users on macOS / Windows / Linux-with-keyring get encryption automatically. |
| 4 | Local callback port collision (8080 / 80 etc claimed) | Low | pi-ai's `loginOpenAICodex` handles port binding; reads pi-ai source if needed. Likely uses random port. Verify in live test. If pi-ai has a fixed port and conflict occurs: error message surfaces to user; v1 acceptable. |
| 5 | Browser does not auto-redirect to localhost (firewall / strict browser security) | Low | Inline strip shows the URL with copy button for manual paste (§2.2). pi-ai also supports `onManualCodeInput` callback — v1 does not expose this path (UX simpler with browser-only); if persistent issue arises, add manual paste input in v2. |
| 6 | OauthStore concurrency: chat path + pipeline path both hit refresh simultaneously | Medium | oauth-store wraps reads/writes in a per-providerId mutex (Node `async-mutex` or simple promise chain). Tests cover concurrent refresh racing. |
| 7 | `oauthTokenRef` orphaned (profile deleted but oauth-credentials.json entry remains) | Low | Acceptable — file accumulates dead refs but bounded by number of providers ever auth'd. P6+ polish: GC pass on app start removes refs with no matching profile. |
| 8 | User toggles useOauth: false → true rapidly while no oauthTokenRef set | Low | UI disables the toggle (greyed) when oauthTokenRef is undefined. Backend defensively throws `OAuthMissingToken` if it somehow lands. |
| 9 | `event:oauth-progress` flood (pi-ai emits many progress messages) | Low | Each progress event is a single string; no rate-limiting needed. UI strip just shows the latest message (replaces previous). |
| 10 | `OAuthExpired` auto-flip races a request in flight | Low | The flip writes via providerStore.update which broadcasts session-updated; in-flight request that already passed model-handle dispatch keeps its (now stale) credentials and fails its next call. Next user retry uses API key path. Acceptable. |
| 11 | Live test §9.5 requires real ChatGPT Plus account; CI cannot run | Accepted | Documented as manual gate. PR description includes screenshot of successful flow. |
| 12 | OAuth scope expansion in P5-5 ship rollout would dilute the openai-codex-only commitment | Low | P5-5 ship checklist gates: PRESET_CATALOG diff must show exactly one entry (`openai`) modified. github-copilot + vertex-ai prevented by lack of oauthProviderKey on their preset entries (they don't exist in PRESET_CATALOG anyway). |

---

## §12 Out of scope (final)

- GitHub Copilot OAuth (defer to P6+ when GitHub Copilot preset is added; pi-ai already supports it)
- Vertex AI OAuth (defer to P6+; needs GCP project / region picker UX)
- Multi-account picker within a single OAuth provider
- Manual code-paste UX fallback (pi-ai's `onManualCodeInput` not exposed v1)
- OAuth credential export / import for backup
- "Sign out from all devices" affordance
- Background timer-based token refresh (refresh is lazy on next request)
- Per-provider token scope customization (scopes are pi-ai's responsibility)
- Encrypted DB instead of JSON file (acceptable v1; JSON + safeStorage is simpler)

---

## §13 Next steps

After this spec is reviewed (held in working tree per user request until P5-3 lands):

1. Wait for P5-3 + P5-4 to ship and merge (no hard dependency, but minimizes worktree merge surface).
2. Open P5-5 worktree branching from `feat/gui-rewrite` tip.
3. Invoke writing-plans skill to produce the implementation plan: 9 tasks (T1–T9) with verbatim diffs.
4. Worker executes sequentially per the dependency chain.
5. Manual live test on macOS or Windows (encryption-available platform) before merge.
6. Dual review (Codex + Opus) per CLAUDE.md routing rule.
7. Merge back to `feat/gui-rewrite`.
8. Subsequent: P5-6-residual (`/clear` slash) — see [P5-6 residual spec](2026-05-28-p5-6-slash-clear-design.md). Ordering with P5-5 is interchangeable; they touch disjoint files.
9. GitHub Copilot OAuth + Vertex AI OAuth: separate sub-projects in P6 phase.
