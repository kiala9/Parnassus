# Anthropic Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Anthropic as a first-class Parnassus provider supporting both OAuth (Claude Pro/Max) and API-key (native Messages transport) auth, reusing the P5-5 OAuth scaffolding via a provider-keyed dispatch table.

**Architecture:** A 2-entry `OAUTH_PROVIDERS` registry (`openai-codex` + `anthropic`) de-hardcodes the three Codex-specific points in the P5-5 stack (oauth-flow login, oauth-store refresh, model-handle transport). `model-handle` accepts pi-ai's native resolved `api` instead of asserting `openai-codex-responses`, and routes the Anthropic API-key path through pi-ai's native `anthropic-messages` transport rather than forcing `openai-completions`. pi-ai auto-detects OAuth-vs-API-key by the `sk-ant-oat` token prefix and sets all headers internally.

**Tech Stack:** Electron 33 / React 18 / TypeScript 5.6 / `@earendil-works/pi-ai@0.74.2` (pinned, no bump) / vitest / pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-05-28-anthropic-provider-design.md` (committed `19aa029`). Read §2 (F1–F9 verified pi-ai facts) before starting.

**Worker routing (per CLAUDE.md):** Tasks 2–6 (backend CRUD + tests + dispatch) → Codex (TDD self-verify). Task 1 (schema + preset) → agy + Opus DRB. Task 7 (UI) → primary session + frontend-design.

**Test commands:**
- writing-core: `pnpm --filter @muses/writing-core test <pattern>`
- desktop: `pnpm --filter @muses/desktop test <pattern>` (wraps `node ./scripts/run-vitest.mjs`)
- typecheck desktop: `pnpm --filter @muses/desktop typecheck`

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `packages/desktop/shared/ipc-contract.ts` | `OAuthProviderKey` union gains `'anthropic'`. | T1 |
| `packages/desktop/main/providers/preset-catalog.ts` | New `anthropic` preset (`oauthProviderKey:'anthropic'`). | T1 |
| `packages/desktop/main/oauth/oauth-providers.ts` (NEW) | `OAUTH_PROVIDERS` registry: key → `{login, refresh}`. | T2 |
| `packages/desktop/main/oauth/oauth-store.ts` | Per-entry `oauthProviderKey`; refresh dispatches via registry. | T3 |
| `packages/desktop/main/oauth/oauth-flow.ts` | `resolveOauthProviderKey` dep; registry login; pass key to `save`. | T4 |
| `packages/desktop/main/ipc/oauth-handlers.ts` | Thread `resolveOauthProviderKey` dep into `OauthFlow`. | T4 |
| `packages/desktop/main/index.ts` | Provide `resolveOauthProviderKey`. | T4 |
| `packages/writing-core/src/llm/model-handle.ts` | OAuth branch accepts native api; anthropic API-key route; widen unions. | T5 |
| `packages/writing-core/src/llm/pi-runner.ts` | Param-omit scoped to Codex transport only. | T6 |
| `packages/desktop/renderer/src/components/settings/OauthAuthSection.tsx` | Provider-aware copy; widen prop type. | T7 |

---

### Task 1: OAuthProviderKey union + Anthropic preset

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts:133`
- Modify: `packages/desktop/main/providers/preset-catalog.ts`
- Test: `packages/desktop/main/providers/preset-catalog.test.ts`

- [ ] **Step 1: Resolve authoritative Claude model slugs**

Run a one-off to read pi-ai's registry (do NOT guess slugs):
```bash
node --input-type=module -e "import('@earendil-works/pi-ai').then(m => console.log(m.getModels('anthropic').map(x => x.id)))"
```
Pick 2–3 current families for the seed (an Opus, a Sonnet, optionally a Haiku). Record the exact slugs printed; use them verbatim in Step 4.

- [ ] **Step 2: Write the failing test**

Append to `packages/desktop/main/providers/preset-catalog.test.ts`:
```ts
it('includes an Anthropic preset wired for OAuth (Claude Pro/Max)', () => {
  const anthropic = PRESET_CATALOG.find((p) => p.id === 'anthropic')
  expect(anthropic).toBeDefined()
  expect(anthropic!.oauthProviderKey).toBe('anthropic')
  expect(anthropic!.baseURL).toBe('https://api.anthropic.com')
  expect(anthropic!.envVar).toBe('ANTHROPIC_API_KEY')
  // Seeded with at least one Claude model (full list arrives via getModels).
  expect(anthropic!.defaultModels.length).toBeGreaterThan(0)
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test preset-catalog`
Expected: FAIL — `anthropic` is `undefined`.

- [ ] **Step 4: Add `'anthropic'` to the union**

In `packages/desktop/shared/ipc-contract.ts`, change line 133:
```ts
export type OAuthProviderKey = 'openai-codex' | 'anthropic' | 'github-copilot' | 'vertex-ai'
```

- [ ] **Step 5: Add the Anthropic preset**

In `packages/desktop/main/providers/preset-catalog.ts`, add this entry to the `PRESET_CATALOG` array (after the `openai` entry). Replace the `slug`/`name` values with the exact slugs printed in Step 1:
```ts
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseURL: 'https://api.anthropic.com',
    envVar: 'ANTHROPIC_API_KEY',
    letter: 'A',
    tone: 'oklch(0.62 0.14 35)',
    // Anthropic OAuth (Claude Pro/Max) via pi-ai's anthropic provider.
    // API-key path dispatches through the native anthropic-messages
    // transport (NOT openai-completions) — see model-handle T5.
    oauthProviderKey: 'anthropic',
    defaultModels: [
      // Slugs verified via getModels('anthropic') at impl (Step 1).
      { slug: 'claude-opus-4-...',   name: 'Claude Opus',   capabilities: ['CTX:200K','推理','视觉'], profile: {
        contextTokens: 200000,
        reasoningEfforts: ['low', 'medium', 'high'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
      { slug: 'claude-sonnet-4-...', name: 'Claude Sonnet', capabilities: ['CTX:200K','推理','视觉'], profile: {
        contextTokens: 200000,
        reasoningEfforts: ['low', 'medium', 'high'],
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      } },
    ],
  },
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test preset-catalog`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts packages/desktop/main/providers/preset-catalog.ts packages/desktop/main/providers/preset-catalog.test.ts
git commit -m "feat(anthropic): add anthropic preset + OAuthProviderKey union member"
```

---

### Task 2: OAuth provider registry

**Files:**
- Create: `packages/desktop/main/oauth/oauth-providers.ts`
- Test: `packages/desktop/main/oauth/oauth-providers.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/desktop/main/oauth/oauth-providers.test.ts`:
```ts
import { describe, it, expect, vi } from 'vitest'

vi.mock('@earendil-works/pi-ai/oauth', () => ({
  openaiCodexOAuthProvider: { login: vi.fn() },
  loginOpenAICodex: vi.fn(),
  refreshOpenAICodexToken: vi.fn(),
  anthropicOAuthProvider: { login: vi.fn() },
  loginAnthropic: vi.fn(),
  refreshAnthropicToken: vi.fn(),
}))

import { OAUTH_PROVIDERS } from './oauth-providers'

describe('OAUTH_PROVIDERS registry', () => {
  it('registers openai-codex and anthropic with login + refresh', () => {
    expect(typeof OAUTH_PROVIDERS['openai-codex'].login).toBe('function')
    expect(typeof OAUTH_PROVIDERS['openai-codex'].refresh).toBe('function')
    expect(typeof OAUTH_PROVIDERS['anthropic'].login).toBe('function')
    expect(typeof OAUTH_PROVIDERS['anthropic'].refresh).toBe('function')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test oauth-providers`
Expected: FAIL — cannot find module `./oauth-providers`.

- [ ] **Step 3: Create the registry**

Create `packages/desktop/main/oauth/oauth-providers.ts`:
```ts
/**
 * OAuth provider registry — maps an OAuthProviderKey to its pi-ai
 * login + refresh functions. De-hardcodes the Codex-specific calls in
 * oauth-flow.ts (login) and oauth-store.ts (refresh) so additional
 * pi-ai-native OAuth providers (anthropic) plug in declaratively.
 */
import {
  openaiCodexOAuthProvider,
  refreshOpenAICodexToken,
  anthropicOAuthProvider,
  refreshAnthropicToken,
  type OAuthCredentials,
} from '@earendil-works/pi-ai/oauth'
import type { OAuthProviderKey } from '../../shared/ipc-contract'

/** Callback shape pi-ai's OAuth providers accept (onAuth / onPrompt / etc). */
export type OAuthLoginCallbacks = Parameters<typeof openaiCodexOAuthProvider.login>[0]

export interface OAuthProviderEntry {
  login: (cb: OAuthLoginCallbacks) => Promise<OAuthCredentials>
  refresh: (refreshToken: string) => Promise<OAuthCredentials>
}

// Only providers with a real pi-ai OAuth implementation are present.
// github-copilot / vertex-ai stay in the OAuthProviderKey union for
// schema stability but are intentionally absent here.
export const OAUTH_PROVIDERS: Partial<Record<OAuthProviderKey, OAuthProviderEntry>> = {
  'openai-codex': {
    login: (cb) => openaiCodexOAuthProvider.login(cb),
    refresh: refreshOpenAICodexToken,
  },
  anthropic: {
    login: (cb) => anthropicOAuthProvider.login(cb),
    refresh: refreshAnthropicToken,
  },
}

/** Resolve an entry or throw a clear error for unsupported keys. */
export function getOAuthProvider(key: OAuthProviderKey): OAuthProviderEntry {
  const entry = OAUTH_PROVIDERS[key]
  if (!entry) throw new Error(`OAuthUnsupportedProvider: no pi-ai OAuth implementation for '${key}'`)
  return entry
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test oauth-providers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/oauth/oauth-providers.ts packages/desktop/main/oauth/oauth-providers.test.ts
git commit -m "feat(anthropic): OAuth provider registry (openai-codex + anthropic)"
```

---

### Task 3: oauth-store provider-keyed refresh

**Files:**
- Modify: `packages/desktop/main/oauth/oauth-store.ts`
- Test: `packages/desktop/main/oauth/oauth-store.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/desktop/main/oauth/oauth-store.test.ts` (mock the registry so both refresh fns are spies):
```ts
import { OAUTH_PROVIDERS } from './oauth-providers'

vi.mock('./oauth-providers', () => ({
  OAUTH_PROVIDERS: {
    'openai-codex': { login: vi.fn(), refresh: vi.fn(async () => ({ refresh: 'cx-r2', access: 'cx-a2', expires: Date.now() + 3600_000 })) },
    anthropic: { login: vi.fn(), refresh: vi.fn(async () => ({ refresh: 'an-r2', access: 'an-a2', expires: Date.now() + 3600_000 })) },
  },
  getOAuthProvider: (k: string) => (OAUTH_PROVIDERS as Record<string, unknown>)[k],
}))

it('refresh dispatches to the provider stored on the entry', async () => {
  const store = new OauthStore({ file: tmpFile(), encryptionAvailable: false })
  const ref = store.save('anthropic', { refresh: 'an-r1', access: 'an-a1', expires: 1 }, 'anthropic')
  const access = await store.refresh(ref)
  expect(access).toBe('an-a2')
  expect(OAUTH_PROVIDERS['anthropic']!.refresh).toHaveBeenCalledWith('an-r1')
  expect(OAUTH_PROVIDERS['openai-codex']!.refresh).not.toHaveBeenCalled()
})

it('refresh defaults legacy entries (no key) to openai-codex', async () => {
  const store = new OauthStore({ file: tmpFile(), encryptionAvailable: false })
  const ref = store.save('openai', { refresh: 'cx-r1', access: 'cx-a1', expires: 1 }) // no key arg
  const access = await store.refresh(ref)
  expect(access).toBe('cx-a2')
  expect(OAUTH_PROVIDERS['openai-codex']!.refresh).toHaveBeenCalledWith('cx-r1')
})
```
(`tmpFile()` = the existing test helper that returns a unique temp path; reuse whatever the current file uses — e.g. `join(os.tmpdir(), \`oauth-${Math.random()}.json\`)`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test oauth-store`
Expected: FAIL — `save` ignores the 3rd arg / `refresh` still calls `refreshOpenAICodexToken` directly.

- [ ] **Step 3: Implement provider-keyed entries + refresh**

In `packages/desktop/main/oauth/oauth-store.ts`:

(a) Replace the direct refresh import with the registry:
```ts
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { getOAuthProvider } from './oauth-providers'
import type { OAuthProviderKey } from '../../shared/ipc-contract'
```
(remove `refreshOpenAICodexToken` from the pi-ai import.)

(b) Add `oauthProviderKey` to both entry interfaces:
```ts
interface EncryptedEntry { providerId: string; oauthProviderKey?: OAuthProviderKey; encrypted: string }
interface PlaintextEntry { providerId: string; oauthProviderKey?: OAuthProviderKey; plaintext: OAuthCredentials }
```

(c) Extend `save` to record the key:
```ts
save(
  providerId: string,
  credentials: OAuthCredentials,
  oauthProviderKey?: OAuthProviderKey,
  existingRef?: string,
): string {
  const store = this.readOrInit()
  const ref = existingRef ?? genRefId()
  if (this.encryptionAvailable) {
    const encrypted = safeStorage.encryptString(JSON.stringify(credentials)).toString('base64')
    store.credentials[ref] = { providerId, oauthProviderKey, encrypted }
  } else {
    store.credentials[ref] = { providerId, oauthProviderKey, plaintext: credentials }
  }
  this.writeBack(store)
  return ref
}
```
(`update()` preserves `entry.oauthProviderKey` the same way — carry it through both branches.)

(d) Rewrite `refresh` to dispatch via the registry:
```ts
async refresh(ref: string): Promise<string> {
  const store = this.readOrInit()
  const entry = store.credentials[ref]
  if (!entry) throw new Error(`OauthStore.refresh: ref not found: ${ref}`)
  const current = this.get(ref)
  if (!current) throw new Error(`OauthStore.refresh: cannot decrypt ref: ${ref}`)
  // Legacy entries (P5-5, codex-only) lack oauthProviderKey → default codex.
  const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
  const fresh = await getOAuthProvider(key).refresh(current.refresh)
  this.update(ref, fresh)
  return fresh.access
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test oauth-store`
Expected: PASS (new + existing oauth-store tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/oauth/oauth-store.ts packages/desktop/main/oauth/oauth-store.test.ts
git commit -m "feat(anthropic): oauth-store records provider key + refreshes via registry"
```

---

### Task 4: oauth-flow provider-keyed login + resolver wiring

**Files:**
- Modify: `packages/desktop/main/oauth/oauth-flow.ts`
- Modify: `packages/desktop/main/ipc/oauth-handlers.ts`
- Modify: `packages/desktop/main/index.ts:281` (wireOauthHandlers call) + add `resolveOauthProviderKey`
- Test: `packages/desktop/main/oauth/oauth-flow.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/desktop/main/oauth/oauth-flow.test.ts`:
```ts
import { OAUTH_PROVIDERS } from './oauth-providers'

vi.mock('./oauth-providers', () => {
  const anthropicLogin = vi.fn(async () => ({ refresh: 'an-r', access: 'an-a', expires: Date.now() + 3600_000 }))
  return {
    OAUTH_PROVIDERS: { 'openai-codex': { login: vi.fn(), refresh: vi.fn() }, anthropic: { login: anthropicLogin, refresh: vi.fn() } },
    getOAuthProvider: (k: string) => (
      { 'openai-codex': { login: vi.fn(), refresh: vi.fn() }, anthropic: { login: anthropicLogin, refresh: vi.fn() } } as Record<string, unknown>
    )[k],
  }
})

it('dispatches login by resolved provider key and saves the key', async () => {
  const save = vi.fn(() => 'ref-1')
  const flow = new OauthFlow({
    store: { save } as unknown as OauthStore,
    emit: vi.fn(),
    onLoginSuccess: vi.fn(),
    resolveOauthProviderKey: () => 'anthropic',
  })
  const res = await flow.startLogin({ providerId: 'anthropic' })
  expect(res.ok).toBe(true)
  expect(OAUTH_PROVIDERS['anthropic']!.login).toHaveBeenCalled()
  expect(save).toHaveBeenCalledWith('anthropic', expect.objectContaining({ access: 'an-a' }), 'anthropic')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test oauth-flow`
Expected: FAIL — `resolveOauthProviderKey` not a known dep / login still hardcoded to codex / `save` not called with key.

- [ ] **Step 3: Implement the resolver dep + registry login**

In `packages/desktop/main/oauth/oauth-flow.ts`:

(a) Replace the pi-ai import with the registry + add the dep + key type:
```ts
import { getOAuthProvider } from './oauth-providers'
import type { OAuthProviderKey } from '../../shared/ipc-contract'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
```
(remove the `openaiCodexOAuthProvider` import.)

(b) Add to `OauthFlowDeps`:
```ts
  /** Resolve the pi-ai OAuth provider key for a given providerId
   *  (ProviderProfile.presetId → PRESET_CATALOG.oauthProviderKey, or a
   *  bare preset id for preset-drafts). Injected so the flow stays
   *  provider-agnostic. */
  resolveOauthProviderKey: (providerId: string) => OAuthProviderKey
```

(c) In `startLogin`, resolve the key and use the registry. Replace the hardcoded login line:
```ts
      const oauthProviderKey = this.deps.resolveOauthProviderKey(input.providerId)
      const credentials = this.deps.loginOverride
        ? await this.deps.loginOverride(callbacks)
        : await getOAuthProvider(oauthProviderKey).login(callbacks)

      emit('授权码已收到，正在交换 token…')
      const ref = this.deps.store.save(input.providerId, credentials, oauthProviderKey)
```

- [ ] **Step 4: Thread the dep through oauth-handlers**

In `packages/desktop/main/ipc/oauth-handlers.ts`:

(a) Add to `OauthHandlersDeps`:
```ts
  resolveOauthProviderKey: (providerId: string) => import('../../shared/ipc-contract').OAuthProviderKey
```

(b) Pass it into the `OauthFlow` construction:
```ts
  const flow = new OauthFlow({
    store: deps.store,
    onLoginSuccess: deps.onLoginSuccess,
    resolveOauthProviderKey: deps.resolveOauthProviderKey,
    emit: (payload) => { deps.broadcast('event:oauth-progress', payload) },
  })
```

- [ ] **Step 5: Provide the resolver in index.ts**

In `packages/desktop/main/index.ts`, inside the `wireOauthHandlers({ ... })` call (around line 281), add the `resolveOauthProviderKey` dep:
```ts
  wireOauthHandlers({
    store: oauthStore,
    broadcast: makeBroadcast(),
    resolveOauthProviderKey: (providerId) => {
      // Configured profile → its preset's key; else treat providerId as a
      // preset id (preset-draft OAuth). Throw if neither carries a key.
      const profile = providerStore.listWithKeys().find((p) => p.id === providerId)
      const presetId = profile?.presetId ?? providerId
      const preset = PRESET_CATALOG.find((p) => p.id === presetId)
      if (!preset?.oauthProviderKey) {
        throw new Error(`resolveOauthProviderKey: no OAuth provider key for '${providerId}'`)
      }
      return preset.oauthProviderKey
    },
    onLoginSuccess: ({ providerId, oauthTokenRef }) => {
      // ...unchanged P5-5 upsert body...
    },
  })
```

- [ ] **Step 6: Run tests + typecheck**

Run: `pnpm --filter @muses/desktop test oauth-flow`
Expected: PASS.
Run: `pnpm --filter @muses/desktop typecheck`
Expected: clean (verifies the handler + index wiring compiles).

- [ ] **Step 7: Commit**

```bash
git add packages/desktop/main/oauth/oauth-flow.ts packages/desktop/main/ipc/oauth-handlers.ts packages/desktop/main/index.ts packages/desktop/main/oauth/oauth-flow.test.ts
git commit -m "feat(anthropic): oauth-flow dispatches login by resolved provider key"
```

---

### Task 5: model-handle OAuth generalization + Anthropic API-key route

**Files:**
- Modify: `packages/writing-core/src/llm/model-handle.ts`
- Test: `packages/writing-core/src/llm/model-handle.test.ts`

- [ ] **Step 1: Write the failing tests**

Extend the `vi.mock('@earendil-works/pi-ai', ...)` in `model-handle.test.ts` to return an anthropic model:
```ts
    if (provider === 'anthropic' && slug === 'claude-sonnet') {
      return {
        id: 'claude-sonnet', name: 'Claude Sonnet', api: 'anthropic-messages',
        provider: 'anthropic', baseUrl: 'https://api.anthropic.com',
        cost: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 200000, maxTokens: 8192, reasoning: true, input: ['text', 'image'],
      }
    }
```
Add `{ id: 'anthropic', oauthProviderKey: 'anthropic' }` to the `presets` array, then add:
```ts
it('10. anthropic OAuth profile -> anthropic-messages api + access token + oauth meta', () => {
  const profile: ProviderConfig = {
    id: 'anthropic', kind: 'preset', presetId: 'anthropic',
    baseURL: 'https://api.anthropic.com', apiKeySource: 'manual', apiKey: '',
    useOauth: true, oauthTokenRef: 'ref-an',
  }
  const store = { get: vi.fn(() => ({ refresh: 'r', access: 'sk-ant-oat-XXX', expires: Date.now() + 3600_000 })) }
  const result = getModelHandle(profile, 'claude-sonnet', presetLookup, store)
  expect(result.api).toBe('anthropic-messages')
  expect(result.apiKey).toBe('sk-ant-oat-XXX')
  expect(result.oauth).toEqual({ providerKey: 'anthropic', tokenRef: 'ref-an' })
})

it('11. anthropic API-key profile -> anthropic-messages api (NOT openai-completions)', () => {
  const profile: ProviderConfig = {
    id: 'anthropic', kind: 'preset', presetId: 'anthropic',
    baseURL: 'https://api.anthropic.com', apiKeySource: 'manual', apiKey: 'sk-ant-api-YYY',
  }
  const result = getModelHandle(profile, 'claude-sonnet', presetLookup)
  expect(result.api).toBe('anthropic-messages')
  expect(result.apiKey).toBe('sk-ant-api-YYY')
  expect(result.oauth).toBeUndefined()
  expect(result.model).toMatchObject({ api: 'anthropic-messages', provider: 'anthropic' })
})
```
(Test 5 — the codex regression — must still pass unchanged.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @muses/writing-core test model-handle`
Expected: FAIL — anthropic OAuth throws `OAuthUnsupportedApi`; anthropic API-key returns `openai-completions`.

- [ ] **Step 3: Widen the type unions**

In `packages/writing-core/src/llm/model-handle.ts`:
```ts
import type { Model } from '@earendil-works/pi-ai';

type OpenAiCompatModel =
  | Model<'openai-completions'>
  | Model<'openai-responses'>
  | Model<'openai-codex-responses'>;
type AnyModelHandleModel = OpenAiCompatModel | Model<'anthropic-messages'>;
```
Widen `PresetConfig.oauthProviderKey`, `ModelHandle.oauth.providerKey` to `'openai-codex' | 'anthropic' | 'github-copilot' | 'vertex-ai'`; widen `ModelHandle.api` to include `'anthropic-messages'`; change `ModelHandle.model` type to `AnyModelHandleModel`.

- [ ] **Step 4: Generalize the OAuth branch**

Replace the hardcoded `openai-codex-responses` assertion + cast (model-handle.ts ~129-152) with:
```ts
    const piHit = looseGetModel(preset.oauthProviderKey, modelSlug);
    if (!piHit) {
      throw new Error(`OAuthUnknownModel: ${preset.oauthProviderKey} has no model ${modelSlug}`);
    }
    const OAUTH_APIS = ['openai-codex-responses', 'anthropic-messages'] as const;
    if (!OAUTH_APIS.includes(piHit.api as (typeof OAUTH_APIS)[number])) {
      throw new Error(`OAuthUnsupportedApi: ${preset.oauthProviderKey}/${modelSlug} resolved to ${piHit.api}`);
    }
    return {
      modelSlug,
      api: piHit.api as ModelHandle['api'],
      model: piHit as AnyModelHandleModel,
      apiKey: credentials.access,  // sk-ant-oat… for anthropic — pi-ai auto-detects
      oauth: { providerKey: preset.oauthProviderKey, tokenRef: profile.oauthTokenRef },
    };
```

- [ ] **Step 5: Add the Anthropic API-key route**

In the API-key path, right after `const piHit = ...looseGetModel(profile.presetId, modelSlug)...`, add the native branch BEFORE the `openai-completions` construction:
```ts
  // Native Anthropic Messages transport (NOT openai-completions). pi-ai
  // uses x-api-key for sk-ant-api… keys; sk-ant-oat… would be OAuth (handled above).
  if (piHit?.api === 'anthropic-messages') {
    return {
      modelSlug,
      api: 'anthropic-messages',
      model: { ...piHit, baseUrl: profile.baseURL || piHit.baseUrl } as Model<'anthropic-messages'>,
      apiKey,
    };
  }
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @muses/writing-core test model-handle`
Expected: PASS (tests 1–11, including codex regression).

- [ ] **Step 7: Commit**

```bash
git add packages/writing-core/src/llm/model-handle.ts packages/writing-core/src/llm/model-handle.test.ts
git commit -m "feat(anthropic): model-handle dispatches anthropic-messages (OAuth + API-key)"
```

---

### Task 6: pi-runner param-omit scoped to Codex transport

**Files:**
- Modify: `packages/writing-core/src/llm/pi-runner.ts:68-85`
- Test: `packages/writing-core/src/llm/pi-runner.test.ts`

- [ ] **Step 1: Export buildLlmCallOptions for unit testing**

In `pi-runner.ts`, change `function buildLlmCallOptions(` to `export function buildLlmCallOptions(`.

- [ ] **Step 2: Write the failing test**

Append to `packages/writing-core/src/llm/pi-runner.test.ts`:
```ts
import { buildLlmCallOptions } from './pi-runner.js'

const baseReq = (over: Partial<AgentRuntimeRequest> = {}) => ({
  route: { provider: 'p', model: 'm', temperature: 0.7, maxTokens: 4096 },
  reasoningEffort: 'high', messages: [], agent: 'writer', stage: 'draft',
  ...over,
}) as unknown as AgentRuntimeRequest

it('Codex OAuth handle omits temperature + maxTokens, keeps reasoning', () => {
  const h = { api: 'openai-codex-responses', oauth: { providerKey: 'openai-codex', tokenRef: 'r' } } as unknown as ModelHandle
  const opts = buildLlmCallOptions(h, baseReq(), 'tok')
  expect(opts.temperature).toBeUndefined()
  expect(opts.maxTokens).toBeUndefined()
  expect(opts.reasoning).toBe('high')
})

it('Anthropic handle keeps maxTokens (and temperature)', () => {
  const h = { api: 'anthropic-messages', oauth: { providerKey: 'anthropic', tokenRef: 'r' } } as unknown as ModelHandle
  const opts = buildLlmCallOptions(h, baseReq(), 'tok')
  expect(opts.maxTokens).toBe(4096)
  expect(opts.reasoning).toBe('high')
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test pi-runner`
Expected: FAIL — anthropic handle currently omits maxTokens (because `modelHandle.oauth` is set).

- [ ] **Step 4: Scope the omission to the Codex transport**

In `buildLlmCallOptions`, replace the `isOauthCodex` line + the two spreads:
```ts
  // Codex Responses (openai-codex-responses) rejects temperature + maxTokens.
  // Anthropic (anthropic-messages) accepts maxTokens and drops temperature
  // internally when thinking is on — so only gate on the Codex transport.
  const isCodexResponses = modelHandle.api === 'openai-codex-responses'
  return {
    apiKey,
    ...(isCodexResponses ? {} : { temperature: req.route.temperature }),
    ...(!isCodexResponses && req.route.maxTokens !== undefined
      ? { maxTokens: req.route.maxTokens }
      : {}),
    ...(req.reasoningEffort !== undefined ? { reasoning: req.reasoningEffort } : {}),
    ...(req.signal ? { signal: req.signal } : {}),
  }
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test pi-runner`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/writing-core/src/llm/pi-runner.ts packages/writing-core/src/llm/pi-runner.test.ts
git commit -m "feat(anthropic): pi-runner param-omit gated to codex transport only"
```

---

### Task 7: OauthAuthSection provider-aware copy

**Files:**
- Modify: `packages/desktop/renderer/src/components/settings/OauthAuthSection.tsx`
- Test: `packages/desktop/renderer/src/components/settings/OauthAuthSection.test.tsx` (create if absent)

**Note:** This is a UI task — invoke `frontend-design:frontend-design` before editing. Only the two provider-specific hint strings change; the tri-state structure + buttons stay.

- [ ] **Step 1: Write the failing test**

Create/append `OauthAuthSection.test.tsx`:
```tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { OauthAuthSection } from './OauthAuthSection'
afterEach(cleanup)

const baseProfile = { id: 'anthropic', oauthTokenRef: undefined, useOauth: false } as any

it('anthropic preset shows Claude Pro/Max copy, not ChatGPT', () => {
  render(<OauthAuthSection profile={baseProfile} oauthProviderKey="anthropic" onUseOauthChange={vi.fn()} />)
  expect(screen.getByText(/Claude Pro\/Max/)).toBeInTheDocument()
  expect(screen.queryByText(/ChatGPT/)).toBeNull()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test OauthAuthSection`
Expected: FAIL — copy is hardcoded to "ChatGPT Plus … Codex".

- [ ] **Step 3: Widen the prop type + add provider copy map**

In `OauthAuthSection.tsx`:

(a) Replace the inline prop union (line 19) with the shared type:
```ts
import type { ProviderProfile, RendererEvents, OAuthProviderKey } from '../../../../shared/ipc-contract'
// ...
  oauthProviderKey?: OAuthProviderKey
```

(b) Add a copy map above the component:
```ts
const OAUTH_COPY: Partial<Record<OAuthProviderKey, { loginHint: string; enabledHint: string }>> = {
  'openai-codex': {
    loginHint: '授权后可使用 ChatGPT Plus / Team / Enterprise 订阅的 Codex 配额，无需 API Key。',
    enabledHint: '启用 OAuth 后, 请求将使用 Responses 传输, 而非 Chat Completions。',
  },
  anthropic: {
    loginHint: '授权后可使用 Claude Pro / Max 订阅配额，无需 API Key。',
    enabledHint: '启用 OAuth 后, 请求将使用 Anthropic Messages 传输并附带 Claude Code 身份头。严肃长文生成建议改用 API Key（更干净的系统提示）。',
  },
}
const copy = (oauthProviderKey && OAUTH_COPY[oauthProviderKey]) || OAUTH_COPY['openai-codex']!
```

(c) Replace the two hardcoded hint strings (lines 130, 179) with `{copy.loginHint}` and `{copy.enabledHint}`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test OauthAuthSection`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/settings/OauthAuthSection.tsx packages/desktop/renderer/src/components/settings/OauthAuthSection.test.tsx
git commit -m "feat(anthropic): OauthAuthSection provider-aware copy (Claude Pro/Max)"
```

---

## Final verification (after all tasks)

- [ ] `pnpm --filter @muses/writing-core test` — all green.
- [ ] `pnpm --filter @muses/desktop test` — all green.
- [ ] `pnpm --filter @muses/desktop typecheck` — clean.
- [ ] Manual smoke (per spec §9, needs real Claude Pro/Max + API key): OAuth login tri-state → send a Claude model (verify streaming + thinking + cost + byline slug) → switch to API-key (verify native Messages via 日志 `api=anthropic-messages`) → reasoning menu high/medium/low/**minimal** → re-authorize/refresh path.

---

## Self-Review

**Spec coverage:** §3.1 registry → T2. §3.2 files → T1-T7 (all 10 listed files covered; index.ts onLoginSuccess body is unchanged-by-construction, only the resolver dep is added in T4). §4 schema → T1 (union), T3 (store entry), T5 (ModelHandle). §5 model-handle → T5. §6 pi-runner → T6. §7 reasoning → no code (verified free; smoke in Final). §3.3 UI / OauthAuthSection → T7. Gaps: none functional. (onLoginSuccess "verify generic" is covered by T1 giving the preset its `oauthProviderKey` + the existing generic `codexCatalogFor`.)

**Placeholder scan:** The only deliberate "fill at impl" is the Anthropic model slugs in T1 Step 5 — guarded by T1 Step 1 (read authoritative slugs from `getModels('anthropic')`), which is a concrete command, not a vague TODO. All code steps show verbatim code.

**Type consistency:** `OAuthProviderKey` (4 members) is consistent across ipc-contract (T1), oauth-providers (T2), oauth-store (T3), oauth-flow (T4), model-handle (T5). `'anthropic-messages'` api is consistent across model-handle `ModelHandle.api`/`AnyModelHandleModel` (T5) and pi-runner's `isCodexResponses` check (T6). `OAUTH_PROVIDERS` / `getOAuthProvider` signatures match between definition (T2) and consumers (T3 store, T4 flow). `save(providerId, credentials, oauthProviderKey?, existingRef?)` arg order is consistent between definition (T3) and the flow call (T4 Step 3c).
