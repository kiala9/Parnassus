# P5 · Pi-AI Native Transport + Streaming + Cost + Composer Popovers + OAuth — Phase Spec

> **Status**: brainstormed 2026-05-26. Master scope spec for the P5 phase. Each sub-project (P5-1 through P5-6) gets its own design spec + plan when work begins.
> **Branch target**: continues `feat/gui-rewrite` after P4-4 polish-2 (tip `ce609fc`). Each sub-project picks its own implementation worktree per existing workflow.
> **Parent roadmap**: [docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md](2026-05-24-gui-wireup-roadmap.md)
> **Supersedes** (in part): [docs/superpowers/specs/2026-05-24-p4-pi-ai-streaming-design.md](2026-05-24-p4-pi-ai-streaming-design.md) — the 2026-05-24 P4 pi-ai spec, of which only the Settings 6-page sub (originally P4-6) actually landed under P4. The transport / streaming / cost / OAuth / popover sub-projects move here as P5 with rebased ProviderProfile shape and the new G Routing front half folded in.

---

## §0.1 Errata (post-P5-4 ship, 2026-05-28)

P5-4 row (§2 table) originally said "Drop writing-core's manual cost
approximation table." There was no such table — `token-cumulator.ts`
is a passive ledger consuming `LlmCallEvent.cost` upstream, not a
`token × price` approximation. Retained as the disk visibility
artifact at `<root>/.swarm/cost.json`. What P5-4 actually dropped
was the `costUsd` legacy alias from `LlmCallEvent` (now unified to
`cost`). Status-bar session-cumulative also deferred per brainstorm;
cost surfaces in 4 UIs instead (Message chip / TranscriptDivision
per-message / LogsDivision 5-col + footer / PipelineRunDrawer
per-phase via ProgressSection).

## §0.2 Errata (post-P5-5 ship, 2026-05-28)

P5-2 (OAuth-ready schema) folded into P5-5 ship as T1 per master
spec note "mergeable into one sub-project". `ProviderProfile.useOauth?`
+ `oauthTokenRef?` and `PresetProvider.oauthProviderKey?` landed as
explicit type fields (not P5-2 standalone sub-project ship).

**P5-5 scope narrowed**: ships OAuth for **openai-codex only**.
`github-copilot` and `vertex-ai` deferred to P6+ when their preset
entries are added — each requires UX work for additional credentials
(domain selection / GCP project picker). `OAuthProviderKey` union
retains all three for future-proofing the schema.

**Provider-store v1→v2 migration intentionally skipped**: the new
fields are optional, so legacy profiles load as `useOauth: undefined`
which is semantically equivalent to `false`. Explicit schema bump
deferred until a future change forces it.

**Manual live-test gating**: OAuth flow requires real ChatGPT Plus
account + browser interaction; not automated. Manual test plan:
(1) macOS / Windows (safeStorage available); (2) ProviderForm openai
preset → "通过 OAuth 登录" → browser auth → confirm tri-state
advances to "OAuth 已启用"; (3) send chat message and verify
`openai-codex-responses` is the actual provider on the wire (via
verbose log).

---

## §1 Context

P4 in practice landed only the Settings shell + 4 pages (Providers / Logs / Prompts / Skills) — what the 2026-05-24 P4 pi-ai spec called "P4-6". Everything else from that spec — pi-ai transport replacement, composer streaming, cost tracking, OAuth, Editor v2 prompt-panel — never started.

P5 picks the still-pending pi-ai work back up and ships it as one phase, plus a new sixth sub-project: the front half of the long-delayed "G Routing" piece, i.e. per-message Model / Reasoning override popovers + Slash command true-up.

Why this can't be a straight resume of the 2026-05-24 P4 spec:

- **ProviderProfile shape diverged.** P4-1 Providers page shipped a richer schema (`kind: 'preset' | 'custom'` + `presetId` + `apiKeySource: 'env' | 'manual'` + `apiKeyEnv` + `models[]` + `lastTest`). The 2026-05-24 spec's proposed `provider: PiAiProviderKey` / `authMethod` discriminator fields don't fit on top of that. P5 layers OAuth as a per-preset auth toggle instead.
- **PRESET_CATALOG exists** with 13 OpenAI-compatible entries and explicit "Anthropic / Bedrock deferred to a separate transport-adapter sub-project". Model-handle dispatch uses pi-ai's `/openai-completions` subpath for all API-key paths (preset + custom both go through `openaiCompletions.getModel`); only OAuth uses a different pi-ai native provider module (`/openai-codex-responses` etc).
- **session-handlers chat path** has been through P3-2-1 pipeline-cancel-unification + P3-2-1.5 hard-abort since 2026-05-24. Streaming changes must contract clearly with those.
- **Reasoning level** in the 2026-05-24 spec was a 3-enum (`low | medium | high`); pi-ai's native `thinking.level` is 4 (`minimal | low | medium | high`), and the user's Reasoning popover reference shows 4 options. P5 ships the 4-enum.

Cost-benefit: bundling 6 sub-projects under P5 is large but the alternative — splitting into 2-3 mini-phases — produces awkward transitional states (pi-ai swapped but no streaming surface; streaming but no cost; etc.). Atomic phase, decomposed cleanly into 6 ship-able sub-projects, captures the natural seams.

---

## §2 Sub-project decomposition

| Sub | Title | Atomic scope | UI Δ | IPC / event Δ | Tests |
|---|---|---|---|---|---|
| **P5-1** | pi-ai foundation + agent rewrite | Drop `LLMClient` + `InstrumentedLLMClient` + `StandaloneSubagentClient` + `MockSubagentClient` + `@muses/writing-contracts/subagent`. Pin `@earendil-works/pi-ai@0.74.2` (legacy-node20 track; see [P5-1 spec](2026-05-26-p5-1-pi-ai-foundation-design.md) § Adjustments for rationale). Add `writing-core/llm/{pi-runner,model-handle,pi-mock}.ts`. Rewrite all 11 writing-agents (architect / auditor / composer / consolidator / extractor / foundation-reviewer / planner / reconciler / reviser / revision-relevance-reviewer / writer) to consume pi-ai `Context` directly via the new `executeWithInstrumentation` helper. `pipeline-host.ts` exposes `buildAgentRuntime(bus)`. session-handlers + pipeline-handlers consume the new runtime. **Behaviorally backwards-compatible from user POV** (sync `await`, no streaming yet). `omo-adapter` updated in the same atomic commit. | none | none (event schema unchanged) | `pi-runner.test` (stream/complete/degradation/silent-failure); `model-handle.test` (preset→pi-ai key mapping); `pi-mock.test`; rewrite all agent tests; gated live `p5-pipeline-real.test` |
| **P5-3** | Composer text-delta streaming UX | session-handlers chat path uses `pi.stream()`, forwards each `text_delta` as `event:chat-streaming`. `useSession` accumulates delta onto the pending assistant message. `Message.tsx` renders pending bubble with blinking cursor. `Composer.tsx` drops "思考中..." footer. Streaming completion reconciles via final `event:session-updated`. | Thread / Message / Composer | `event:chat-streaming` begins emitting; `session:append-message` response timing shifts to after `done` | `session-handlers.streaming.test`; `use-session.streaming.test`; gated live `p5-chat-real.test` |
| **P5-4** | Cost tracking adoption | pi-ai `usage.cost.total` lands on `ChatMessage.cost` / `SessionEvent.detail.cost` / `LlmCallEvent.cost`. `LogsDivision` adds cost column; `TranscriptDivision` per-message cost; status bar session-cumulative. Drop writing-core's manual cost approximation table. | Logs / Transcript / status bar | event payload + Session JSON gain optional `cost`; older sessions render gracefully (no cost line) | per-UI unit; `session-handlers.cost.test` |
| **P5-6** | Composer popovers + per-message override + Slash 3 | Model popover: flat list of enabled `(provider × model)` from `useProviderCatalog`; pick writes `ChatMessage.metadata.modelOverride`; sticky until changed; bottom bar shows current. Reasoning popover: 4 levels (`minimal / low / medium / high`); writes `metadata.reasoningLevel`; sticky. session-handlers consumes metadata to override Router-resolved route + pi-ai `Context.thinking.level`. Slash menu wires `/clear` / `/retry` / `/rewind` to session ops; other 13 entries show "Coming soon". | Composer bottom bar + Model/Reasoning popover + SlashMenu | `session:clear-messages` + `session:rewind` new IPC; `ChatMessage.metadata` begins consumption; `reasoningLevel` enum migrates 3→4 | popover render/click; metadata write-through; session-handlers override read; slash 3 command session actions |
| **P5-2** | ProviderProfile OAuth-ready schema | `ProviderProfile` gains `oauthTokenRef?: string` + `useOauth?: boolean`. `PresetProvider` gains `oauthProviderKey?: 'openai-codex' \| 'github-copilot' \| 'vertex-ai'`. PRESET_CATALOG `openai` entry gets `oauthProviderKey: 'openai-codex'`; others unchanged. provider-store one-shot v1→v2 migration (idempotent). ProviderForm gains "身份验证" section with OAuth button placeholder (disabled in P5-2, enabled in P5-5). | ProviderForm "身份验证" section (button disabled) | `provider:*` payload shape +2 optional fields | provider-store migration test; ProviderForm test asserts OAuth button disabled w/ tooltip |
| **P5-5** | OAuth Codex/Copilot/Vertex-AI | `oauth-flow.ts` (local random-port callback HTTP server + browser launch via `shell.openExternal`) + `oauth-store.ts` (safeStorage token + refresh) + `oauth-handlers.ts` (3 channels). ProviderForm OAuth button enabled; click triggers flow inline (no separate wizard modal); on success writes `oauthTokenRef` + `useOauth: true` to current profile. pi-runner gains 401 → refresh-once → retry hook. model-handle dispatches OAuth path when `useOauth && oauthTokenRef && preset.oauthProviderKey`. | ProviderForm OAuth button enabled + inline auth-progress UI | `oauth:start` / `oauth:status` / `oauth:cancel` + `event:oauth-progress` | oauth-flow.test (port conflict / timeout / concurrency reject); oauth-store.test; oauth-handlers.test; wiring.test adds `wireOauthHandlers` |

### Rebase notes vs 2026-05-24 P4 pi-ai spec

1. **OAuth UI embeds in ProviderForm, no separate wizard.** Per user reference UI: OAuth is a per-preset alternative auth, not a new provider kind. The original spec's `AddOauthProviderModal.tsx` is dropped.
2. **ProviderProfile schema is additive, not replacement.** Only 2 optional fields. P4-1 preset/custom/apiKeySource/models semantics fully preserved. The original spec's `provider: PiAiProviderKey + authMethod` proposal is abandoned.
3. **PresetProvider gains 1 optional marker** (`oauthProviderKey`). Its presence implies oauthCapable + identifies which pi-ai native provider to instantiate.
4. **reasoningLevel enum 3→4** (adds `minimal`) — aligns with pi-ai's native `thinking.level` enum and the popover reference.
5. **G Routing front half** (per-message Model/Reasoning override + Slash 3) folds into P5-6. The back half (Settings page 7 "Routing", RouterConfig per-agent UI, condition-based routing editor) stays deferred to P6+ — see §6 Out-of-scope.
6. **P5-2 lands schema without wiring**; UI shows disabled button placeholder. Avoids "field added but unused" debt; signals roadmap visibly to user.

---

## §3 Ship order + dependency

Ship order: **P5-1 → P5-3 → P5-4 → P5-6 → P5-2 → P5-5**.

```
P5-1 (pi-ai foundation, atomic, ~30-50 files)
  │ transport replaced; user-visible behavior unchanged
  ├──→ P5-3 (composer streaming)
  │      │ event:chat-streaming emits; pending bubble + blinking cursor
  │      ├──→ P5-4 (cost tracking)
  │      │      │ usage.cost.total → ChatMessage/Event/status bar
  │      │      └──→ P5-6 (popovers + per-message override + slash 3)
  │      │             │ ChatMessage.metadata consumed; thinking.level threaded
  │      │             │ /clear /retry /rewind operate on session
  │      │             └──→ P5-2 (OAuth-ready schema, no wiring)
  │      │                    │ oauthTokenRef + useOauth + oauthProviderKey land
  │      │                    │ ProviderForm OAuth button placeholder (disabled)
  │      │                    └──→ P5-5 (OAuth real)
  │      │                           OAuth flow + safeStorage + refresh + dispatch
```

### Why this order

- **P5-1 blocks everything.** Foundation atomic; nothing downstream has output without it.
- **P5-3 before P5-4** — streaming is cost's carrier. Cost lands at stream completion; no streaming pipeline = nowhere to thread cost into `ChatMessage.cost`.
- **P5-4 before P5-6** — cost lock-down freezes `LlmCallEvent.cost` / `ChatMessage.cost` schema; popovers also write to `ChatMessage.metadata`. Bundling schema changes pays the migration cost once.
- **P5-6 before P5-2** — popovers are completely OAuth-orthogonal. Ships user-perceivable chat polish first; OAuth schema fields arrive later with zero behavior change.
- **P5-2 adjacent to P5-5** — schema lands → next sub-project consumes immediately. If P5-5 gets user-delayed, P5-2's two fields are dormant UI placeholders, no functional debt.

### Hard dependencies (cannot reorder)

- P5-3 reads pi-runner `stream()` (P5-1 output) · P5-4 reads `pi.usage.cost.total` (P5-1) · P5-6 reads pi-ai thinking parameter (P5-1) → **all three strict-block by P5-1**
- P5-5 reads `oauthTokenRef` schema (P5-2) → **strict-block by P5-2**
- P5-6 is independent of P5-2 and P5-5 — could ship parallel, but this repo runs sub-projects sequentially

### Soft dependencies (could swap)

- P5-4 ↔ P5-6 ordering interchangeable (both depend only on P5-1). Current choice: P5-4 first because schema lock-down is more stable to layer popovers on.
- P5-2 + P5-5 mergeable into one sub-project (the schema lives one sub-project before being consumed). Kept separate so the schema migration gets its own review boundary.

---

## §4 ProviderProfile + PRESET_CATALOG schema evolution

### ProviderProfile additions (`shared/ipc-contract.ts`)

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

  // === P5-2 additions ===
  oauthTokenRef?: string   // safeStorage handle; written by P5-5 OAuth flow
  useOauth?: boolean       // user toggle: true && oauthTokenRef set ⇒ OAuth path
                           // false || undefined ⇒ apiKey path (current behavior)
}
```

### PresetProvider additions (`shared/ipc-contract.ts`)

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

  // === P5-2 addition ===
  oauthProviderKey?: 'openai-codex' | 'github-copilot' | 'vertex-ai'
  // Presence ⇒ this preset offers OAuth as alternative auth.
  // Value identifies which pi-ai native provider to instantiate.
}
```

### PRESET_CATALOG actual change

Only the `'openai'` entry gains `oauthProviderKey: 'openai-codex'` in P5-2. The other 12 presets stay untouched. Future GitHub Copilot / Vertex AI presets get their keys when those presets are added (out of P5 scope).

### Migration (`provider-store.ts` load path)

```ts
// schemaVersion bump 1 → 2 in P5-2
function migrateV1ToV2(profile: ProviderProfileV1): ProviderProfile {
  return {
    ...profile,
    useOauth: false,     // default off for legacy profiles
    // oauthTokenRef stays undefined (optional field)
  }
}
```

One-shot and idempotent — re-running migration on already-v2 input is a no-op. Mirrors the P4-1 BC2 re-migration safety pattern.

### model-handle.ts dispatch (P5-1 core)

```ts
import * as piAi from '@earendil-works/pi-ai'

export function getModelHandle(
  profile: ProviderProfile,
  modelSlug: string,
  presetCatalog: readonly PresetProvider[],
  oauthStore: OauthStore,   // injected; P5-1 mocks it; P5-5 ships real
): PiAiModelHandle {
  const preset = profile.kind === 'preset'
    ? presetCatalog.find(p => p.id === profile.presetId)
    : undefined

  // OAuth path takes precedence
  if (profile.useOauth && profile.oauthTokenRef && preset?.oauthProviderKey) {
    const token = oauthStore.get(profile.oauthTokenRef)
    return piAi.getModel(preset.oauthProviderKey, modelSlug, {
      auth: { kind: 'oauth', token },
    })
  }

  // All API-key paths (preset & custom alike) → openaiCompletions
  // (pi-ai 0.74.2 actual: import * as openaiCompletions from '@earendil-works/pi-ai/openai-completions')
  const apiKey = profile.apiKeySource === 'env'
    ? process.env[profile.apiKeyEnv!] ?? ''
    : profile.apiKey
  return openaiCompletions.getModel(modelSlug, {
    baseURL: profile.baseURL,
    apiKey,
  })
}
```

### Incremental landing of `model-handle.ts`

The code block above shows the **final** dispatch state after P5-5 ships. Actual sub-project decomposition:

- **P5-1** ships `model-handle.ts` with **only the API-key path** (the second branch). The `OauthStore` constructor parameter and the entire OAuth `if` block do not exist yet. Signature is `getModelHandle(profile, modelSlug, presetCatalog)`.
- **P5-2** amends `ProviderProfile` + `PresetProvider` schema. `model-handle.ts` unchanged.
- **P5-5** amends `model-handle.ts` to add the `OauthStore` constructor param + the OAuth dispatch branch. session-handlers and pipeline-host update construction sites to pass the real `oauthStore`.

This avoids dead-code references to schema fields (`profile.useOauth`) before the schema sub-project lands.

### Schema invariants (asserted in test — P5-5 onward)

- `useOauth === true` && `oauthTokenRef === undefined` → throw `OAuthMissingToken`
- `useOauth === true` && `preset.oauthProviderKey === undefined` → throw `OAuthUnsupportedPreset`
- `kind === 'custom'` never enters OAuth branch (custom has no preset, no `oauthProviderKey` lookup possible)

### ProviderForm "身份验证" section render

**P5-2 state (placeholder)** — only for presets with `oauthProviderKey`:

```
身份验证
  [disabled] 通过 OAuth 登录
  tooltip: "P5-5 启用"
API 密钥
  [●●●●●●●●●●●●]  [👁]  [检查]
API 主机
  https://api.openai.com/v1   (preset: readonly · custom: editable)
```

**P5-5 state (live, tri-state)** — same section, button enabled:

```
身份验证                          (one of three states)
  State 1 (no token yet):
    [📥 通过 OAuth 登录]
  State 2 (token saved, OAuth disabled):
    [✓ OAuth 已授权 (点击启用)]
    [↻ 重新授权]
  State 3 (token saved, OAuth active):
    [✓ OAuth 已启用]  [⊘ 切回 API Key]
    [↻ 重新授权]
  Note: "启用 OAuth 后,请求将使用 Responses
        传输,而非 Chat Completions"
```

API key + API host sections remain visible regardless of OAuth state — both credentials coexist on one ProviderProfile; user can toggle between them anytime.

---

## §5 Popovers + per-message override + G Routing split

### ChatMessage.metadata field consumption

P2 reserved `ChatMessage.metadata.{modelOverride, reasoningLevel}` but no code wrote or read it. P5-6 lights it up.

```ts
// shared/session.ts — consumed in P5-6, no shape redefine
interface ChatMessage {
  // ... id / role / content / createdAt / tokens / pending ...
  metadata?: {
    modelOverride?: string
      // Format: `${providerId}:${modelSlug}` (composite key)
      // Decoded server-side in session-handlers chat path.
    reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high'
      // P5-6 enum migration: 3-archive → 4-archive (adds 'minimal')
  }
}
```

### Composer sticky state (React-only, not persisted)

```ts
const [pendingModel, setPendingModel] = useState<{
  providerId: string
  modelSlug: string
} | null>(null)
// null ⇒ "use session default" (lets Router resolve)

const [pendingReasoning, setPendingReasoning] = useState<
  'minimal' | 'low' | 'medium' | 'high' | null
>(null)
// null ⇒ "use session default" (Router or pi-ai built-in default)
```

Popover close updates sticky only — does **not** send IPC. Bottom bar shows current sticky value as a chip with tone-colored dot. Next `onSend` encodes both into ChatMessage.metadata.

```ts
ipc.invoke('session:append-message', {
  sessionId,
  text,
  metadata: {
    modelOverride: pendingModel
      ? `${pendingModel.providerId}:${pendingModel.modelSlug}`
      : undefined,
    reasoningLevel: pendingReasoning ?? undefined,
  },
})
```

Session restart / app reload resets sticky to null (no persistence).

### session-handlers chat path consumes override (P5-6 patch over P5-1 + P5-3)

```ts
let route = router.resolve({ agent, chapterTag, mode, chapterNumber })

// P5-6: override route from userMsg.metadata
if (userMsg.metadata?.modelOverride) {
  const [providerId, modelSlug] = userMsg.metadata.modelOverride.split(':')
  const overrideProfile = providerStore.get(providerId)
  if (overrideProfile?.isEnabled) {
    route = { ...route, provider: providerId, model: modelSlug }
  }
  // else silent fallback: Router-resolved route still applies; no throw.
  // UI already filters disabled providers from the popover, this is back-end belt-and-braces.
}

const model = getModelHandle(overrideProfile ?? activeProfile, route.model, ...)

const context = buildPiContext({
  systemPrompt: ...,
  messages: ...,
  thinking: userMsg.metadata?.reasoningLevel
    ? { level: userMsg.metadata.reasoningLevel }
    : undefined,
  // omitted ⇒ pi-ai uses model-default thinking behavior
  // Setting on a model without thinking support: pi-ai silently ignores. Safe no-op.
})
```

### Model popover data source (`useProviderCatalog` hook, P5-6 new)

```ts
function useProviderCatalog(): ProviderModelOption[] {
  const profiles = useProviders()
  return profiles
    .filter(p => p.isEnabled)
    .flatMap(p =>
      p.models
        .filter(m => m.enabled)
        .map(m => ({
          providerId: p.id,
          providerLabel: p.label,
          providerTone: p.kind === 'preset'
            ? PRESET_CATALOG.find(c => c.id === p.presetId)?.tone
            : '#888',
          modelSlug: m.slug,
          modelName: m.name,
          capabilities: m.capabilities,
        }))
    )
}
```

Popover render: flat list, each row `[●tone] {providerLabel} · {modelName}` + small caps chips (`CTX:400K` · `推理` · etc). Current sticky row highlighted + ✓. Click → close popover + update sticky.

### Reasoning popover (matches user reference 1:1)

4 rows:

| Slug | Label | Subtitle |
|---|---|---|
| `minimal` | Minimal | 直觉响应，几乎不思考 |
| `low` | Low | 简短推理 |
| `medium` | 默认 | 平衡速度与质量 |
| `high` | High | 深度推理，较慢 |

Bottom bar shows current sticky as `{label} ⌄`. `null` sticky renders as "默认" (display only) and writes nothing into metadata.

### SlashMenu — 3 commands wired

| Cmd | Action | Implementation |
|---|---|---|
| `/clear` | `session.messages = []` | New IPC `session:clear-messages`; session-handlers add handler, write store + broadcast `event:session-updated` |
| `/retry` | Re-send last user message | Locate last user message, reuse content + metadata, call `session:append-message` |
| `/rewind` | Delete last (user, assistant) pair | New IPC `session:rewind`; session-handlers pop trailing ≤2 messages |
| 13 others | Show "Coming soon" inline gray | UI-only; no IPC |

New IPC channels: `session:clear-messages` + `session:rewind` (both with `wiring.test` `it` block).

### G Routing split — explicit boundary

| Capability | Owner | P5 status |
|---|---|---|
| Composer per-message Model popover | P5-6 | **In scope** |
| Composer per-message Reasoning popover | P5-6 | **In scope** |
| ChatMessage.metadata actual consumption | P5-6 | **In scope** |
| Slash `/clear` `/retry` `/rewind` | P5-6 | **In scope** |
| Settings page 7 "Routing" — agent→provider/model mapping UI | P6+ | Deferred |
| RouterConfig.json edit + condition-based routing visualization | P6+ | Deferred |
| Per-agent default model override (non-popover, persistent) | P6+ | Deferred |

The P6+ piece is the pipeline-side routing tool — orthogonal to composer popovers. A separate sub-project, possibly named "G Routing Settings" or similar.

---

## §6 Out of scope + cross-phase risks

### Out of scope — original 2026-05-24 P4 pi-ai spec items NOT in P5

- **P4-7 Editor v2 prompt panel + body editable** — separate phase. Depends on P5-3 streaming output but the chat path is entirely separate. Slated for P6.
- **P4-6 remaining Settings pages**: MCP page + Tools page — orthogonal to pi-ai; can ship parallel any time (P6+).

### Out of scope — original gui-wireup roadmap P4 list items NOT in P5

- AddToDialoguePopup real (quote inject into composer)
- GlobalSearchModal real (cross-session + chapter full-text search)
- ChipMenu real
- Permissions popover real

### Out of scope — G Routing back half

- Settings page 7 "Routing" agent→provider/model mapping UI
- RouterConfig.json condition-based editor
- Per-agent default model override (persistent)

### Out of scope — pi-ai features deliberately not adopted

- Thinking blocks rendering (chat UI showing reasoning trace) — `thinking_delta` accumulated for token accounting but not painted
- Tool calls / tool result rendering — pi-ai tool API unused across P5
- Cross-provider handoff — pi-ai native support exists, P5 does not expose
- Pipeline streaming — pipeline agents use `complete()`, not `stream()`
- Mid-stream user abort (no stop button on composer)
- Image / file attachments
- Per-provider rate limit / quota UI
- Verbose-prompt-logger reader UI

### Out of scope — full roadmap P5+ deferred list (preserved)

- 题材 / 市场雷达 / 环境诊断 / 文风 / 导入 sidebar nav items
- Right-sidebar Muses / 文风审校 sub-tabs (Inkos migration)
- DiffDivision real · Auditor report viewer · Approval-gate UIs · Recursive revise
- MusesPipelinePopover real data
- Multi-book parallel open

### Cross-phase risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | **P5-1 atomic commit size** (~30-50 files / ~2000 LOC churn). `git bisect` over a single squash is useless. | High | Internal sequence of 5-8 commits inside the P5-1 worktree (add pi-runner → add model-handle → add pi-mock → rewrite architect → ... → delete old llm/* → omo-adapter patch). Each commit passes `pnpm test` independently. Sub-project boundary stays one logical unit. |
| 2 | **pi-ai 0.74.2 on legacy-node20 track; upstream won't backport fixes.** Future pi-ai 0.76+ improvements stay on Node 22+ track. | Medium | Accepted trade-off — Node 20 LTS constraint stays. Strict pin exact version at P5-1. Future forced bump (e.g. when OAuth/event-shape changes land in pi-ai 0.76+) is an independent "infra bump" sub-project (Node 22 + Electron 35+ + pi-ai latest), decoupled from P5/P6 sequencing. Live integration test serves as smoke gate when that bump happens. |
| 3 | **Pipeline behavioral regression.** pi-ai may serialize system messages or tool defs differently from `OpenAILikeClient`. Unit tests use mocked LLM and won't catch this. | Medium | P5-1 must run gated live `p5-pipeline-real.test` (PI_AI_LIVE_KEY env, cheap model like `gpt-4o-mini`, budget ≤$0.10 per run) — full chapter generation end-to-end, file written to disk. |
| 4 | **ProseClassMixing guard ↔ new pi-ai model ids.** `model-classes.ts` enumeration may miss new ids; guard silently degrades. | Low | P5-1 plan: one-shot import pi-ai's model registry into `model-classes.ts`; unknown ids continue current fallback (skip check). Document loudly. |
| 5 | **verbose-prompt logger schema break.** Old flat-messages JSON dumps vs new pi-ai Context (content blocks). | Low | Historical logs archived as-is; new logs use new shape. No backward shim. Update dev docs. |
| 6 | **Streaming + concurrent send race.** User sends second message while first still streaming. | Low | P2-1 per-session write-lock queue applies; second `session:append-message` queues. `sending=true` during stream disables composer. Acceptable v1. |
| 7 | **`useOauth: true` but token expired / revoked.** | Medium | pi-runner 401 → oauthStore.refresh() → retry once. If refresh fails → throw `OAuthExpired`; UI flips `useOauth: false` automatically + banner "OAuth 已失效请重新授权". Session messages never lost. |
| 8 | **OAuth callback port blocked by firewall / antivirus.** | Low | oauth-flow.ts retries 3 random ports; on triple fail, clear error: "could not bind local port for OAuth callback — check firewall settings". |
| 9 | **Per-message Model override points at deleted / disabled provider.** | Low | session-handlers silently falls back to Router-resolved route (no throw). UI's popover already pre-filters disabled providers — backend is belt-and-braces. |
| 10 | **`ChatMessage.cost` missing on pre-P5 sessions.** | Low | Optional field; UI skips cost-line render when undefined. No data migration. |
| 11 | **omo-adapter coupling.** Currently imports `SubagentClient` from `@muses/writing-contracts`; P5-1 deletes that interface. | Medium | P5-1 atomic commit must include omo-adapter update. No deprecated re-export. |
| 12 | **reasoningLevel 3→4 enum migration.** Pre-existing sessions never wrote the field (P2 reserved, P5 first consumer), so no actual data migration needed — pure enum expansion. | Low | Type system catches all consumers automatically. |
| 13 | **pi-ai cost unit / currency assumption.** Spec assumes `usage.cost.total` is USD float. | Low | P5-1 verifies against pi-ai docs when writing model-handle; status bar displays `$0.0xxx` USD default. Currency UI is P6+ polish. |
| 14 | **session-handlers chat path already mutated by P3-2-1 cancel-unification + P3-2-1.5 hard-abort.** P5 streaming changes must coexist. | Medium | P5-1 brainstorm gate: read current `session-handlers.ts` cancel/abort contract first. P5-3 spec must explicitly state how chat-streaming interacts with cancel/abort signaling. |

### Upstream/downstream contracts at a glance

| Sub | Reads (depends on) | Provides (to downstream) |
|---|---|---|
| P5-1 | — | `pi-runner.executeWithInstrumentation` · `model-handle.getModelHandle` · `pi-mock` · `buildAgentRuntime(bus)` |
| P5-3 | P5-1 `pi-runner` + `model-handle` | `event:chat-streaming`; pending bubble contract; `ChatMessage.{pending, truncated}` filled |
| P5-4 | P5-1 pi-ai usage + P5-3 final reconciliation | `LlmCallEvent.cost` / `ChatMessage.cost` / `SessionEvent.detail.cost` end-to-end |
| P5-6 | P5-1 model-handle + P5-3 stream path + P5-4 cost (incidental test coverage) | `ChatMessage.metadata.{modelOverride, reasoningLevel}` consumed; `session:clear-messages` + `session:rewind` IPC |
| P5-2 | — (independent schema sub-project) | `ProviderProfile.{useOauth, oauthTokenRef}` + `PresetProvider.oauthProviderKey` + provider-store v1→v2 migration |
| P5-5 | P5-2 schema | oauth-flow + oauth-store + 3 oauth IPC + ProviderForm OAuth button enabled + pi-runner 401 refresh hook |

---

## §7 Next steps

After this master spec is committed:

1. Open P5-1 sub-project brainstorming session (separate worktree, new design spec at `docs/superpowers/specs/2026-05-26-p5-1-pi-ai-foundation-design.md`).
2. P5-1 spec covers: pi-runner internal API surface · model-handle dispatch detail · pi-mock test helper shape · agent rewrite patterns (one example per family: Writer for prose-class, Architect for structural, Extractor for parser-driven) · executeWithInstrumentation contract (bus emit / degradation / silent-failure / verbose hook fan-out) · pipeline-host buildAgentRuntime factory · omo-adapter update plan.
3. P5-1 implementation plan (writing-plans skill) decomposes into 5-8 sequential internal commits with verbatim code per task.
4. Subsequent sub-projects (P5-3, P5-4, P5-6, P5-2, P5-5) each get their own brainstorm-light + spec + plan + ship cycle when their predecessor lands.

This master spec is the boundary contract — sub-project specs may refine internal detail but cannot change ship order, sub-project scope, or the schema-evolution direction without amending this master.
