# P5-4 · Cost Tracking Adoption — Sub-project Design

> **Status**: brainstormed 2026-05-28. Sub-project of the P5 phase.
> **Parent spec**: [docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md](2026-05-26-p5-pi-ai-phase-design.md)
> **Predecessor (in flight)**: P5-3 streaming + thinking + stop button — strict-block; P5-4 worktree branches from P5-3 merge tip.
> **Worktree target**: branched off `feat/gui-rewrite` after P5-3 merges.

---

## §1 Context

The P5 master spec scopes P5-4 as "Cost tracking adoption" — surface pi-ai `usage.cost.total` end-to-end so users can see per-message and aggregate spend.

Master spec wording is partly stale. Status of cost plumbing at brainstorm time (2026-05-28):

- **pi-runner** already extracts `usage.cost.total` via `resolveCost(modelHandle, usage)` and threads it as `ExecuteResult.cost` (writing-core/llm/pi-runner.ts:274 / 282-296). Done in P5-1.
- **`SessionEvent.detail.cost`** schema field already exists (shared/session.ts:77). Done in P5-1.
- **`LlmCallEvent.cost`** already in the writing-contracts schema (`writing-contracts/src/events.ts:48`), alongside a legacy `costUsd` alias on the same shape (line 49).
- **PipelineRunDrawer footer** already renders `state.costUsd` via PipelineCounters (`PipelineCounters.tsx:15` → `$0.0123`). Done before P5.
- **token-cumulator** writes `<rootDir>/.swarm/cost.json` consuming `LlmCallEvent.cost ?? llm.costUsd` (writing-core/audit-trail/token-cumulator.ts:150). It is a **ledger** — consumes upstream cost. It does **not** compute cost from `token × price` (no hardcoded pricing table exists anywhere in `packages/`). Master spec's phrase "drop writing-core's manual cost approximation table" is therefore a misnomer and gets a one-line errata patch (see §4.1).

What is **not yet done** at P5-4 entry:

1. `ChatMessage.cost` field does not exist — assistant messages lose cost on persistence.
2. session-handlers chat path does not spread `ExecuteResult.cost` into ChatMessage (it does spread it into SessionEvent.detail.cost in some places — needs unified write).
3. Right-sidebar `LogsDivision.tsx` renders text-only log lines (no cost / tokens columns). `useLogs` returns a flat `{ time, level, text }[]`.
4. Right-sidebar `TranscriptDivision.tsx` does not display per-message cost.
5. `Message.tsx` does not render a per-message cost chip.
6. `RunState.costByPhase` does not exist — pipeline knows only total cost, not per-phase.
7. `LlmCallEvent.costUsd` legacy alias is still consumed downstream (use-begin-chapter, PipelineCounters props, token-cumulator fallback).

P5-4 closes those seven gaps as one atomic sub-project.

Cost-benefit: scope is plumb-existing-field-through-three-layers; no new schema concepts, no new IPC channels, no new services. Mid-size churn (~24 files M, ~5-8 grep replaces). Ships in one sub-project worktree.

---

## §2 UX / UI specification

### §2.1 Per-message cost chip (Message.tsx)

Bottom-right of every **assistant** message bubble, in-line with existing tokens / model chip:

```
┌────────────────────────────────────────────────────────┐
│ 🤖 [model-icon]  好的，那么我的建议是：故事核心...     │
│                  ...token 流式展开 ▎                    │
│                                                        │
│                              ⌜ 138 ↑ · 421 ↓  $0.0023 │
└────────────────────────────────────────────────────────┘
```

- Tokens chip (prompt ↑ + completion ↓) + cost chip side-by-side.
- `cost === undefined` → chip hidden (legacy session / custom backend that did not return cost).
- `cost === 0` → renders `$0.0000` (e.g. mock or zero-priced model).
- `cost > 0` → 4 decimal places, `$0.0xxx` format. Values < $0.0001 round to `$0.0000`.
- Style: `font-size: 11px`, `color: var(--text-4)`, `font-variant-numeric: tabular-nums`.
- Hover title: "本次响应费用".
- User messages do **not** render cost chip.

### §2.2 Transcript per-message cost (TranscriptDivision)

Right-sidebar transcript stream — each assistant-message row appends cost at the line tail:

```
14:32:21 · assistant · gpt-5-mini · 421 tokens · $0.0023
```

- Reads `SessionEvent.detail.cost` (existing field; T7 confirms whether component reads events or messages; if reads messages, adjust to read either with same fallback rule).
- Undefined → omitted entirely (no `—` here — keep line short).
- 0 → `$0.0000`.

### §2.3 LogsDivision (right-sidebar) — structured log rows + cost column

Current `useLogs` returns `{ time, level, text }[]`. P5-4 refactors it into a discriminated union:

```ts
export type LogLine =
  | { kind: 'text'; time: string; level: 'info' | 'warn' | 'error'; text: string }
  | {
      kind: 'llm-call'
      time: string
      agent: string                        // e.g. 'writer' | 'auditor' | …
      model: string                        // 'providerId::modelSlug'
      tokens?: { prompt: number; completion: number }
      cost?: number
      durationMs?: number
    }
```

Renders:

```
┌──────────────────────────────────────────────────────────────┐
│ 14:32:21  writer        gpt-5-mini   421↑/138↓   $0.0023    │
│ 14:32:24  auditor       gpt-5        980↑/612↓   $0.0145    │
│ 14:32:31  reconciler    gpt-5-mini   211↑/  42↓  $0.0006    │
│ 14:33:02  [warn]  legacy text log — keeps `kind:'text'` row │
│ ─────────────────────────────────────────────────────────── │
│                                       总计 · $0.0421         │
└──────────────────────────────────────────────────────────────┘
```

- `kind === 'llm-call'` rows: 6-column grid (`time | agent | model | tokens | cost | [reserved]`).
- `kind === 'text'` rows: full-width, current layout preserved (backward-compat).
- Footer: aggregate cost over visible `kind === 'llm-call'` rows; `text` rows don't contribute. 4-decimal format.
- `cost === undefined` cell → `—`; `cost === 0` → `$0.0000`.

### §2.4 PipelineRunDrawer — per-phase + footer cost

ProgressSection rows (already exist for pipeline phases) gain a cost cell at the right:

```
┌──────────────────────────────────────────────────────┐
│ ▣ 设定          完成                          $0.0089 │
│ ▣ 大纲          完成                          $0.0212 │
│ ▶ 撰写中…       进行中                        $0.0143 │
│ ◌ 自审           待入                           ─    │
│ ◌ 整合           待入                           ─    │
└──────────────────────────────────────────────────────┘
```

- ProgressSection gains a `costByPhase?: Partial<Record<PhaseKey, number>>` prop.
- Cell rule: undefined (phase not yet entered or no LLM call) → `—`; 0 → `$0.0000`; > 0 → `$0.0xxx` (4 decimal).
- PipelineCounters footer (already shows total) unchanged in layout — only `costUsd` prop renames to `cost`.

### §2.5 Surfaces explicitly out of scope

| Surface | Reason |
|---|---|
| Status bar / composer footer session-cumulative | User declined in brainstorm |
| Cost budget threshold alerting | Future polish, not P5 |
| Per-provider cost breakdown view | LogsDivision row-level audit is sufficient |
| Currency switching (USD ↔ CNY) | USD only; FX is P6+ polish |
| Cost reconstruction for legacy sessions (token × price) | No pricing table exists; legacy renders as undefined → hidden / `—` |

### §2.6 Token consistency

All cost displays use:

- `font-size: 11px` (chip) / `12px` (table row).
- `color: var(--text-4)` (chip / `—` placeholder) or `var(--text-3)` (table cell).
- `font-variant-numeric: tabular-nums` so columns align.

---

## §3 Architecture + data flow

```
                    ┌─────────────────────────────────┐
                    │  pi-ai upstream (per-model)     │
                    │  usage.cost.total (USD float)   │
                    └──────────────┬──────────────────┘
                                   │
                                   ▼
              ┌────────────────────────────────────────┐
              │  pi-runner.resolveCost(modelHandle,    │  (already P5-1)
              │  usage) → ExecuteResult.cost           │
              └─────┬──────────────────────┬───────────┘
                    │                      │
       chat path    │                      │   pipeline path
                    ▼                      ▼
        ┌───────────────────────┐ ┌────────────────────────┐
        │ session-handlers      │ │ AgentRuntime.execute   │
        │ on stream done:       │ │ emits LlmCallEvent:    │
        │  • ChatMessage.cost   │ │  • cost (unified)      │
        │  • SessionEvent       │ │  • drop costUsd alias  │
        │    .detail.cost       │ │                        │
        │ (both written same    │ │                        │
        │  spread; must equal)  │ │                        │
        └──────────┬────────────┘ └────────────┬───────────┘
                   │                           │
                   │                           ├────► token-cumulator
                   │                           │      (writes cost.json,
                   │                           │       fallback removed,
                   │                           │       reads `cost` only)
                   │                           │
                   │                           └────► use-begin-chapter
                   │                                  state.cost += event.cost
                   │                                  state.costByPhase[p] += ev.cost
                   ▼                                  │
        ┌───────────────────────┐                     ▼
        │ Renderer reads via    │      ┌──────────────────────────────┐
        │ useSession            │      │ PipelineCounters footer      │
        │  → Message.cost       │      │  total: $0.0421              │
        │  → Transcript per-row │      │ ProgressSection per row:     │
        │ Renderer reads via    │      │  ▣ Writer · $0.0123          │
        │ useLogs (structured)  │      └──────────────────────────────┘
        │  → LogsDivision col   │
        │  → LogsDivision footer│
        └───────────────────────┘
```

Invariants:

- **Single source of truth**: `pi-runner.resolveCost` is the only cost-extraction point. Downstream layers do not invent or estimate cost.
- **Chat double-write must be consistent**: in session-handlers, when an assistant message lands, the same `ExecuteResult.cost` value is spread to **both** `ChatMessage.cost` and the matching `SessionEvent.detail.cost`. T2 commits enforce this with an assertion test.
- **No streaming-delta carries cost**: cost only lands on the final message at stream-done (see §5).
- **`undefined` propagates as missing**: pi-runner returns `undefined` when `usage.cost?.total` is absent → ChatMessage.cost is never written (field absent) → UI hides chip. No `0` fallback ever happens at this layer.

---

## §4 Schema deltas (verbatim)

### §4.1 `packages/desktop/shared/session.ts` — ChatMessage gains `cost`

```ts
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string
  tokens?: { prompt: number; completion: number }
  /**
   * USD float from pi-ai `usage.cost.total`. Undefined when upstream did not
   * report cost (legacy sessions persisted before P5-4, custom OpenAI-compat
   * backends with no `usage.cost` block). Never `0` as a sentinel — `0` means
   * mock / zero-priced model and renders as `$0.0000`.
   */
  cost?: number
  metadata?: ChatMessageMetadata
  versionGroupId?: string
  versionIndex?: number
}
```

### §4.2 `packages/desktop/shared/session.ts` — SessionEvent.detail.cost unchanged

```ts
// session.ts:73 — already present, P5-4 ensures consistent write
detail?: {
  model?: string
  latencyMs?: number
  tokens?: { prompt: number; completion: number }
  cost?: number             // existing, no change
  errorMessage?: string
}
```

### §4.3 `packages/writing-contracts/src/events.ts` — drop `costUsd`

```ts
// BEFORE
export const LlmCallEvent = z.object({
  // ...
  cost: z.number().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),   // ← removed in T1
  // ...
})

// AFTER
export const LlmCallEvent = z.object({
  // ...
  cost: z.number().nonnegative().optional(),
  // ...
})
```

Same drop in `packages/writing-contracts/src/subagent.ts` (`readonly costUsd?: number` removed). Built `dist/` outputs are regenerated by `pnpm build`; not hand-edited.

### §4.4 `RunState` (use-begin-chapter.ts) — rename + per-phase

```ts
interface RunState {
  // existing fields preserved (full union not enumerated here — phase is free-form string)
  phase: string
  llmCallCount: number
  // ===
  // P5-4 rename costUsd → cost
  cost: number
  // P5-4 add — phase keyed by LlmCallEvent.stage (NOT state.phase — see note below)
  costByPhase: Record<string, number>
  // (other existing fields unchanged)
}

// Accumulator update in the onMusesEvent handler.
//
// CRITICAL: phase is read from `event.stage` (the LlmCallEvent's intrinsic
// stage field — already declared in writing-contracts/src/events.ts:44 as
// `stage: PipelinePhaseSchema`). It is NOT read from `s.phase` (renderer
// reducer state). Reading `s.phase` would be racy: an LlmCallEvent emitted by
// pipeline-host could arrive on the renderer BEFORE the corresponding
// `event:pipeline-phase` event (different IPC subscriptions, no inter-event
// ordering guarantee), so `s.phase` would still hold the old phase and the
// cost would be misattributed.
//
// Using `event.stage` is race-free by construction: the phase is stamped at
// emit time inside writing-core's AgentRuntime, atomic with the cost value.
setState((s) => ({
  ...s,
  llmCallCount: s.llmCallCount + 1,
  cost: s.cost + (event.cost ?? 0),
  costByPhase: {
    ...s.costByPhase,
    [event.stage]: (s.costByPhase[event.stage] ?? 0) + (event.cost ?? 0),
  },
}))
```

`PhaseKey` is `PipelinePhaseSchema` (already exported from `writing-contracts/src/pipeline.ts`). `LlmCallEvent.stage` is already a required field in the existing schema — **no contract change is needed for per-phase attribution**. T3 imports `PipelinePhaseSchema` (or its TS type) to type `RunState.costByPhase` keys; no edit to `writing-contracts/src/events.ts` for this purpose.

### §4.5 `useLogs` LogLine — structured union

```ts
// packages/desktop/renderer/src/hooks/use-logs.ts

export type LogLine =
  | {
      kind: 'text'
      time: string
      level: 'info' | 'warn' | 'error'
      text: string
    }
  | {
      kind: 'llm-call'
      time: string
      agent: string
      model: string                   // 'providerId::modelSlug'
      tokens?: { prompt: number; completion: number }
      cost?: number
      durationMs?: number
    }
```

`LogsContext` source emits both kinds; existing text-emit call sites are not modified (they remain `kind: 'text'` by default). LLM-call emit happens at the same boundary that produces `LlmCallEvent` — a single new emit call wired through context provider.

---

## §5 Streaming timing (interaction with P5-3)

P5-3 (streaming + thinking + stop button) lands the chat stream pipeline. P5-4 attaches cost at one specific point:

```
pi-ai stream() lifecycle (from P5-3):
  text_delta × N         → event:chat-streaming  (no cost)
  thinking_delta × M     → event:chat-streaming  (no cost)
  done frame with usage  → P5-3 final reconcile:
    └─→ session-handlers reads ExecuteResult.cost
        └─→ writes:
              • message.cost                (P5-4: new — both fields)
              • SessionEvent.detail.cost    (P5-4: ensure consistent)
        └─→ emits event:session-updated
```

- Cost never appears in mid-stream delta events.
- Cost lands in the same atomic spread that produces the final non-pending assistant message.
- User aborts mid-stream (P5-3 stop button) → no done frame → cost not written → ChatMessage.cost remains undefined → UI hides chip. Truncated messages don't get cost; this is correct (we genuinely don't know what fraction of the request was billed).

### §5.1 Concrete insertion point — `finalizePendingAssistant`

At HEAD (post-P5-3-merge), the chat-side stream-done flow is:

- `packages/desktop/main/ipc/session-handlers.ts` :: `runStreamingChatTurn` orchestrates the stream and calls the final reconcile.
- `packages/desktop/main/sessions/session-store.ts` :: `finalizePendingAssistant(input)` is that reconcile. It already accepts `cost?: number` and writes BOTH `ChatMessage.cost` (via spread) AND a `SessionEvent.detail.cost` (via `llmCallDetail.cost`) in a single `mutateSession` transaction — i.e. the double-write is already atomic in P5-3.

What P5-4 T2 actually does at this insertion point:

1. **Verify** `runStreamingChatTurn` (session-handlers.ts) is already threading `result.cost` from the stream return value into both `cost` and `llmCallDetail.cost` parameters of `finalizePendingAssistant`. P5-3 wired this in; T2 only adds tests + the corresponding `ChatMessage.cost` schema field declaration.
2. **Add** a unit test in `session-handlers.test.ts` that asserts: when `runtime.stream()` returns `{ cost: 0.0042 }`, the resulting `ChatMessage.cost === 0.0042` AND the appended `SessionEvent` of type `'llm-call'` has `detail.cost === 0.0042` — i.e. both writes use the same value (consistency assertion).
3. **Add** a unit test asserting that when `runtime.stream()` returns `{ cost: undefined }`, both `ChatMessage.cost` and `SessionEvent.detail.cost` are absent (no `0` sentinel).

Because the write is already a single atomic mutation in `finalizePendingAssistant`, there is no risk of `ChatMessage.cost` and `SessionEvent.detail.cost` diverging — they are always set together from the same `input.cost` value. T2 does **not** restructure this; it adds the `ChatMessage.cost` schema field declaration and the consistency assertion tests.

T2 commit (this sub-project) modifies `packages/desktop/shared/session.ts` (schema add) and `session-handlers.test.ts` (new assertions). The runtime code in `runStreamingChatTurn` and `finalizePendingAssistant` is already wired by P5-3 and only audited for correctness during T2.

---

## §6 Cleanup + backward-compat

### §6.1 Master spec errata

`docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md` § P5-4 row currently reads:

> Drop writing-core's manual cost approximation table.

P5-4 ship includes a one-commit patch:

```diff
-| **P5-4** | Cost tracking adoption | … Drop writing-core's manual cost approximation table. | …
+| **P5-4** | Cost tracking adoption | … writing-core's `token-cumulator` ledger (.swarm/cost.json) is retained — it already consumes `LlmCallEvent.cost`; no `token × price` approximation table existed to drop. | …
```

Plus a one-line errata footnote at end of phase doc § 1 noting the wording correction.

### §6.2 `costUsd` legacy alias — full grep removal

Expected hit set (verified by `grep -rn "costUsd" packages/`):

```
packages/writing-contracts/src/events.ts                  drop schema field
packages/writing-contracts/src/subagent.ts                drop interface field
packages/writing-core/src/audit-trail/token-cumulator.ts  drop `?? llm.costUsd` fallback at line 150
packages/writing-core/src/audit-trail/token-cumulator.test.ts  test fixture update
packages/desktop/renderer/src/hooks/use-begin-chapter.ts        3 references (state field + accumulator + initial-state)
packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx        prop name
packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx   2 fixtures
packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx       state.costUsd → state.cost
packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx  fixture
packages/omo-adapter/**                                                     check + replace if any (T9)
```

No deprecated alias preserved. T1 ends with a **narrow** CI grep gate scoped to `packages/writing-contracts/` only (where T1 actually drops the schema field). The full-repo zero-output gate is the responsibility of **T9** (final sweep), because intermediate commits T2–T8 will legitimately still carry `costUsd` in renderer + writing-core code that is migrated incrementally — that's expected and not a failure. See §8.4 for the two grep gates.

### §6.3 Session JSON backward-compat

`ChatMessage.cost` is an **optional new field** added to the existing message shape:

- Loading a pre-P5-4 session JSON: messages have no `cost` key → `cost === undefined` in TypeScript → UI hides chip ✓
- No `schemaVersion` bump needed.
- No migration script needed.
- Sessions persisted after P5-4 lands carry the field for new messages; pre-existing messages within those sessions stay without `cost` (correctly, we don't have historical cost data).
- No retrofitting from `token × price` — we have no pricing table.

### §6.4 token-cumulator retained, semantics unchanged

`writing-core/audit-trail/token-cumulator.ts` continues to:

- Subscribe to `LlmCallEvent` on the bus.
- Read `llm.cost` (only — fallback to `costUsd` removed in T1).
- Update `<rootDir>/.swarm/cost.json` with per-agent / per-chapter / total cost.
- Serve as a CLI / external-script visibility artifact.

The renderer's `LogsDivision` is **not** a consumer of `cost.json`. It consumes the in-memory `useLogs` state populated by the same event stream. The two consume the same event stream independently.

---

## §7 File-level change list

P5-4 worktree expected `git diff --stat` shape:

```
M  packages/desktop/shared/session.ts                                            +1 field
M  packages/writing-contracts/src/events.ts                                      -1 line
M  packages/writing-contracts/src/subagent.ts                                    -1 line
M  packages/writing-core/src/audit-trail/token-cumulator.ts                      -1 line
M  packages/writing-core/src/audit-trail/token-cumulator.test.ts                 fixture
M  packages/desktop/main/ipc/session-handlers.ts                                 (audit only — already threads result.cost → finalizePendingAssistant)
M  packages/desktop/main/ipc/session-handlers.test.ts                            ChatMessage.cost == SessionEvent.detail.cost consistency assertions
M  packages/desktop/main/sessions/session-store.ts                               (audit only — finalizePendingAssistant already accepts cost?, writes both fields atomically in one mutateSession)
M  packages/desktop/main/sessions/session-store.test.ts                          backward-compat fixture (legacy session w/o cost loads with cost === undefined)
M  packages/desktop/renderer/src/hooks/use-begin-chapter.ts                      rename + costByPhase
M  packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx                idem
M  packages/desktop/renderer/src/hooks/use-logs.ts                               structured union
M  packages/desktop/renderer/src/hooks/use-logs.test.tsx                         llm-call kind cases
M  packages/desktop/renderer/src/contexts/LogsContext.tsx                        structured emit
M  packages/desktop/renderer/src/contexts/LogsContext.test.tsx                   idem
M  packages/desktop/renderer/src/components/canvas/Message.tsx                   cost chip
M  packages/desktop/renderer/src/components/canvas/Message.test.tsx              chip cases
M  packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx          prop rename
M  packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx     idem
M  packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx         state.cost
M  packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx    idem
M  packages/desktop/renderer/src/components/canvas/ProgressSection.tsx           costByPhase prop
M  packages/desktop/renderer/src/components/canvas/ProgressSection.test.tsx      idem
M  packages/desktop/renderer/src/components/right-sidebar/LogsDivision.tsx       structured render
M  packages/desktop/renderer/src/components/right-sidebar/LogsDivision.test.tsx  idem
M  packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx per-message cost
M  packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.test.tsx idem
M  packages/desktop/renderer/src/styles/globals.css                              cost chip / cell tokens
?  packages/omo-adapter/**                                                       if costUsd references found
M  docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md                    P5-4 errata + footnote
A  packages/desktop/main/ipc/session-handlers.streaming-cost.test.ts             new integration test
A  packages/desktop/main/ipc/p5-4-cost-live.test.ts                              new gated live test
```

Total: ~24 M + 2 A + 1 ?. Mid-size sub-project.

---

## §8 Testing strategy

### §8.1 Unit tests

| File | Key assertions |
|---|---|
| `token-cumulator.test.ts` | (1) Event with only `cost` field → ledger accumulates correctly. (2) `cost === undefined` → that event contributes 0, no throw. (3) `costUsd` field removed from test fixtures. |
| `session-handlers.test.ts` | append-message → assistant message returned with `cost` field equal to mocked `ExecuteResult.cost`. SessionEvent.detail.cost equals the same value. Both written in same spread. |
| `session-handlers.streaming-cost.test.ts` (new) | Simulate `pi.stream()` emitting done frame with `usage.cost.total = 0.0042`. Final assistant message has `cost === 0.0042`. SessionEvent.detail.cost matches. Mid-stream delta events carry no cost. |
| `use-begin-chapter.test.tsx` | LlmCallEvent emit → `state.cost` and `state.costByPhase[phase]` both accumulate. `event.cost === undefined` → only `llmCallCount++`. |
| `use-logs.test.tsx` | Returns discriminated union. Asserting on `kind: 'llm-call'` row content (cost / tokens / agent / model). Text rows preserved. |
| `Message.test.tsx` | `cost === undefined` → no chip rendered. `cost === 0` → renders `$0.0000`. `cost === 0.00234` → renders `$0.0023` (4-decimal round). User messages never render chip. |
| `PipelineCounters.test.tsx` | Prop rename to `cost`. 4-decimal display. `cost === 0` → `$0.0000`. |
| `ProgressSection.test.tsx` | `costByPhase` missing a key → row renders `—`. Present → `$0.0xxx`. |
| `LogsDivision.test.tsx` | Mixed text + llm-call rows render correctly. llm-call cost column. Footer aggregate = sum of visible llm-call costs (4 decimals). Text rows excluded from footer. |
| `PipelineRunDrawer.test.tsx` | Threads `state.cost` to PipelineCounters and `state.costByPhase` to ProgressSection. |
| `TranscriptDivision.test.tsx` | Assistant event row tail shows cost when defined; omitted when undefined. |

### §8.2 Backward-compat test

`session-store.cost-backcompat.test.ts` (new):

- Fixture: legacy session JSON file with assistant messages lacking `cost` field.
- Load via session-store → all messages load successfully.
- Each message has `cost === undefined` (not 0, not NaN).
- Render Message component with such a message → no cost chip.

### §8.3 Gated live test

`p5-4-cost-live.test.ts` (new, env-gated by `PI_AI_LIVE_KEY`):

- Default skip when env var absent.
- When run: real call to `gpt-4o-mini` (cheapest available preset, budget ≤ $0.001 / run).
- Assert `usage.cost.total > 0`.
- Assert `ExecuteResult.cost === usage.cost.total`.
- End-to-end through session-handlers → assert ChatMessage.cost matches ExecuteResult.cost.

Worker is not blocked by this test in CI. Failures gate the user smoke (§8.5).

### §8.4 CI grep gates (two-phase)

#### §8.4.1 T1 narrow gate (writing-contracts only)

End-of-T1 sanity — verifies the schema drop is clean **inside writing-contracts** without false-failing on consumer code that gets migrated later:

```bash
! grep -rn "costUsd" packages/writing-contracts/ --include='*.ts'
```

Should produce zero output. Plan task T1 includes this check as part of the commit acceptance.

Intermediate commits T2–T8 will legitimately still contain `costUsd` references in `packages/writing-core/` (token-cumulator fallback) and `packages/desktop/renderer/` (RunState field, PipelineCounters prop, drawer wiring) — those are migrated incrementally per the task plan. Running a full-repo grep mid-ship would false-fail.

#### §8.4.2 T9 full sweep gate

End-of-T9 (final commit before ship) — verifies the entire repo is clean:

```bash
! grep -rn "costUsd" packages/ --include='*.ts' --include='*.tsx'
```

Should produce zero output across all packages (writing-contracts, writing-core, desktop, omo-adapter). T9 is the **single completion checkpoint** for the full alias removal.

### §8.5 User smoke (manual, post-merge)

- Start dev server.
- Scratch session, send one message to `gpt-4o-mini`.
- Verify: assistant bubble bottom-right has cost chip; TranscriptDivision row tail shows cost; LogsDivision has llm-call row with cost column.
- Trigger a full BeginChapterButton pipeline run.
- Verify: PipelineRunDrawer ProgressSection each phase shows per-phase cost; footer total ≈ sum of per-phase costs (rounding tolerance ±$0.0001).

### §8.6 Not tested

- pi-ai upstream `usage.cost.total` correctness — pi-ai library responsibility.
- Currency precision / FX rates — out of scope.
- token-cumulator disk IO performance — not a P5-4 concern.
- Custom OpenAI-compat providers' `usage.cost` presence — provider-dependent; missing cost handled gracefully by undefined-fallback.

---

## §9 Internal commit sequence

P5-4 worktree internal commits, each independently passing `pnpm test`:

| # | Title | Δ | Hard-block by |
|---|---|---|---|
| **T1** | drop `costUsd` schema field + token-cumulator fallback | events.ts / subagent.ts schema drop · token-cumulator.ts:150 fallback removed · token-cumulator.test.ts fixture · CI grep gate | — |
| **T2** | `ChatMessage.cost` + chat path audit | shared/session.ts +1 `cost?: number` field on ChatMessage · audit `finalizePendingAssistant` (session-store.ts) and `runStreamingChatTurn` (session-handlers.ts) — confirm P5-3 already threads `result.cost` through and writes `ChatMessage.cost` + `SessionEvent.detail.cost` atomically in one `mutateSession` · session-handlers.test.ts adds consistency assertion (both fields equal, both absent when cost === undefined) · session-store.cost-backcompat.test.ts asserts legacy fixture loads with `cost === undefined` | T1 |
| **T3** | pipeline state rename + per-phase | use-begin-chapter.ts: `cost` rename + `costByPhase` accumulator · hook test fixture | T1 |
| **T4** | pipeline UI prop rename + per-phase row | PipelineCounters / PipelineRunDrawer / ProgressSection prop rename · ProgressSection adds `costByPhase` rendering with `—` / `$0.0xxx` rules · 3 component tests | T3 |
| **T5** | `useLogs` structured union | use-logs.ts discriminated union · LogsContext source emit `llm-call` kind · 2 hook/context tests with `kind` cases | T1 |
| **T6** | LogsDivision structured render + footer | 6-column grid for llm-call kind · text kind preserves current layout · footer aggregate · 1 component test | T5 |
| **T7** | Message cost chip + Transcript per-message | Message.tsx adds chip with 11px / `--text-4` / tabular-nums · TranscriptDivision per-message cost · 2 component tests | T2 |
| **T8** | integration + (gated) live test | streaming-cost.test.ts · p5-4-cost-live.test.ts | T2, T7 |
| **T9** | master spec errata + omo-adapter sweep | phase doc P5-4 row patch + footnote · grep omo-adapter & replace if any costUsd hits | T1 |

### Hard dependencies

- T2 / T3 / T5 strict-block on T1 (schema must drop alias before consumers rename).
- T4 strict-block on T3 (state field renamed before UI consumes).
- T6 strict-block on T5 (union shape must exist before rendering branches).
- T7 strict-block on T2 (`ChatMessage.cost` field must exist before chip reads).
- T8 strict-block on T2 + T7 (integration covers both layers).

### Soft dependencies

- T2 / T3 / T5 independent after T1; could parallelize but ship sequentially per repo convention.
- T9 last (grep verifies clean state).

### Cross-phase dependency

P5-4 worktree is **strict-block by P5-3 merging into `feat/gui-rewrite`**. The session-handlers stream-done reconcile function (T2 modifies it) is owned by P5-3. P5-4 branches from P5-3 tip.

### Ship completion criteria

- All T1-T9 commits land.
- `pnpm test` green across all packages (including typecheck).
- T9 full-sweep CI grep gate (`! grep -rn "costUsd" packages/ --include='*.ts' --include='*.tsx'`) zero output. See §8.4.2.
- User smoke (§8.5) passes.
- Master spec errata commit landed.
- `git status` shows no residual changes.

---

## §10 Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | `costUsd` drop leaves a consumer that compiles (optional field absence does not break call sites) | Medium | T1 ends with CI grep gate `! grep -r "costUsd" packages/`. Worker must achieve zero hits. T9 second pass after all other commits ensures sweep stuck. |
| 2 | pi-ai `usage.cost.total` precision finer than 4 decimals (e.g. `0.00003745`) → 4-decimal round shows `$0.0000` | Low | Accepted. UI consistency over precision. < $0.0001 displays as `$0.0000`; raw value still persisted in JSON for future fine-grained UI. |
| 3 | Custom OpenAI-compat backends (DeepSeek / 智谱 / OpenCode) do not return `usage.cost` | Medium | pi-runner's `resolveCost` returns `undefined`; downstream propagates `undefined`; UI hides chip / shows `—`. No throw, no zero-fallback. |
| 4 | User aborts mid-stream (P5-3 stop button) → no done frame → no cost | Low | Truncated message marked by P5-3; `cost` stays undefined; UI naturally hides chip. Correct behavior (we genuinely don't know billed amount). |
| 5 | `useLogs` structured union refactor is invasive (global context) | Medium | T5 / T6 commits independent; `kind: 'text'` preserves current emit paths and rendering; only new `kind: 'llm-call'` adds a code branch. |
| 6 | Per-phase attribution race — LLM event arrives before / after phase transition event | Eliminated | **Race-free by construction.** The renderer accumulator reads `event.stage` directly from each `LlmCallEvent` (intrinsic field, already declared as `stage: PipelinePhaseSchema` in `writing-contracts/src/events.ts:44`), NOT `s.phase` (reducer state populated by a separate `event:pipeline-phase` IPC stream). Phase is stamped on the event at emit time in writing-core, atomic with the cost value, so inter-event arrival order on the renderer is irrelevant. No schema change required — the field already exists. T3 tests still cover both orderings as regression guard. |
| 7 | New optional `ChatMessage.cost` not understood by an older Parnassus build reading the same session JSON | Low | Field is optional; older code ignores unknown JSON keys (TypeScript structural typing). No migration risk. |
| 8 | omo-adapter implicit dependency on `costUsd` (it transitively imports writing-contracts) | Medium | T9 grep sweeps; if omo-adapter has costUsd consumers, replace in same commit. omo-adapter test suite gates. |
| 9 | TranscriptDivision currently reads `messages` vs `events` — exact source ambiguous at brainstorm | Low | T7 confirms during implementation; reads whichever has cost. Both will have it after T2. |
| 10 | Worker confuses "USD float" with "cents int" (some libraries use cents) | Low | Spec is explicit (§4.1 comment + §3 invariants): USD float. pi-ai docs confirm. Test fixtures use float values like `0.0042`. |

---

## §11 Out of scope (final)

- Status bar / composer footer session-cumulative
- Cost budget threshold / alerting / spending limit UI
- Currency selection (USD ↔ CNY / FX rate handling)
- Per-provider cost breakdown view (LogsDivision row-level is sufficient)
- Cost reconstruction for legacy sessions (no pricing table exists, would be approximation)
- Pipeline streaming (pipeline still uses `complete()`; cost lands at completion)
- Per-message cost on user messages (only assistant)
- Cost-based routing decisions in Router (P6+)

---

## §12 Next steps

After this spec is approved + committed:

1. Wait for P5-3 to merge into `feat/gui-rewrite`.
2. Open P5-4 worktree branching from P5-3 merge tip.
3. Invoke writing-plans skill to produce the implementation plan: 9 tasks (T1–T9) with verbatim diffs per task.
4. Worker executes plan with TDD per task; each commit independently passes `pnpm test`.
5. After ship: dual review (Codex + Opus) per CLAUDE.md routing rule.
6. Merge back to `feat/gui-rewrite`.
7. P5-2 sub-project (OAuth-ready schema) becomes next candidate per master ship order.
