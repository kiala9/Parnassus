# P5-4 · Cost Tracking Adoption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface pi-ai `usage.cost.total` end-to-end across the Parnassus UI so every assistant message, transcript row, log line, and pipeline phase shows its dollar cost. Drop the legacy `costUsd` alias and route everything through the unified `cost` field already declared in the `LlmCallEvent` schema.

**Architecture:** P5-1 already plumbed cost data through writing-core (`pi-runner.resolveCost`) and the schema layer (`ChatMessage.cost`, `SessionEvent.detail.cost`, `LlmCallEvent.cost`). P5-3 wired chat-side persistence atomically through `finalizePendingAssistant`. P5-4 closes the seven UI / hook / cleanup gaps: drop the `costUsd` alias and its 3 downstream consumers, rename renderer state, add per-phase attribution via the LlmCallEvent's intrinsic `stage` field (race-free by construction — no contract change needed), restructure `useLogs` into a `kind: 'text' | 'llm-call'` discriminated union, surface cost in `Message`, `TranscriptDivision`, `LogsDivision`, and `PipelineRunDrawer`/`ProgressSection`, plus a master-spec errata.

**Tech Stack:** TypeScript 5.6+ · Electron 33+ · Vite · React 18.3.1 · Zod (writing-contracts) · vitest + @testing-library/react · pnpm workspace monorepo · pi-ai@0.74.2.

**Spec:** `docs/superpowers/specs/2026-05-28-p5-4-cost-tracking-design.md` (commit `e20f4bc`, includes finding 1+2+3 revisions).

**Worktree:** `.claude/worktrees/p5-4-cost-tracking` — branched off `feat/gui-rewrite` @ `e20f4bc` after P5-3 merge landed. Created in Task 0.

**Worker routing reminder (per CLAUDE.md):**
- Heavy (filesystem CRUD + tests, IPC handlers, integration) → Codex (`codex-collab run --sandbox danger-full-access`)
- Light (schema add, boilerplate, mechanical rename) → agy (`--prompt-file .tmp-archive/.tmp-agy-prompt-<task>.txt`), Opus DRB verify after
- UI/TSX → main session (me) — invoke `frontend-design:frontend-design` skill BEFORE any new layout (T6 especially)

---

## File Structure

P5-4 changes are spread across 4 layers. Each task touches one layer at a time so commits are coherent.

### Layer A — Contracts & ledger (T1)

| File | Responsibility | T |
|---|---|---|
| `packages/writing-contracts/src/events.ts` | Drop `costUsd: z.number()...optional()` from `LlmCallEventSchema` (line 49) | T1 |
| `packages/writing-core/src/audit-trail/token-cumulator.ts` | Drop `?? llm.costUsd` fallback at line 150 | T1 |
| `packages/writing-core/src/audit-trail/token-cumulator.test.ts` | Fixture update + assertion that missing-cost events contribute 0 | T1 |
| `packages/desktop/main/ipc/pipeline-handlers.ts` | Drop `?? event.costUsd` at line 823 | T1 |

> Skipped: `packages/writing-contracts/src/subagent.ts` — file does **not** exist in `src/` (only the generated `dist/` `.d.ts`). Spec §4.3 was inaccurate; plan skips this step.

### Layer B — Chat-side audit + tests (T2)

| File | Responsibility | T |
|---|---|---|
| `packages/desktop/shared/session.ts` | Update inline comment on `cost?` (line 58) | T2 |
| `packages/desktop/main/sessions/session-store.test.ts` | New backward-compat test asserting legacy session loads with `cost === undefined` | T2 |
| `packages/desktop/main/ipc/session-handlers.test.ts` | New consistency assertion: when stream done with `cost = X`, both `ChatMessage.cost` and `SessionEvent.detail.cost` end up `=== X` | T2 |
| `packages/desktop/main/ipc/session-handlers.streaming-cost.test.ts` | New integration test: simulate `runtime.stream()` emitting `done` with `usage.cost.total` and assert E2E persistence | T2 |

> `session-store.ts: finalizePendingAssistant` already writes `cost` atomically — **audit only**, no code change.
> `session-handlers.ts: runStreamingChatTurn` already threads `result.cost` into `finalizePendingAssistant` — **audit only**.

### Layer C — Renderer state (T3) + UI consumers (T4)

| File | Responsibility | T |
|---|---|---|
| `packages/desktop/renderer/src/hooks/use-begin-chapter.ts` | Rename `RunState.costUsd → cost`, INITIAL.cost; add `costByPhase: Partial<Record<PipelinePhase, number>>`; rewrite `onMusesEvent` accumulator to read `event.cost` + `event.stage` (race-free by construction per spec §10#6) | T3 |
| `packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx` | Add fixtures asserting cost + costByPhase accumulation; verify `event.stage` keying | T3 |
| `packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx` | Rename prop `costUsd → cost` | T4 |
| `packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx` | Rename fixture; assert 4-decimal display | T4 |
| `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx` | Pass `state.cost` (not `state.costUsd`) to PipelineCounters; pass `state.costByPhase` to ProgressSection | T4 |
| `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx` | Update fixtures | T4 |
| `packages/desktop/renderer/src/components/canvas/ProgressSection.tsx` | Accept `costByPhase?: Partial<Record<string, number>>` prop; render per-row cost cell with `$0.0xxx` / `—` rules | T4 |
| `packages/desktop/renderer/src/components/canvas/ProgressSection.test.tsx` | Add cost-cell cases | T4 |
| `packages/desktop/renderer/src/styles/globals.css` | Add `.prs-phase-cost` styling for ProgressSection cost cell | T4 |

### Layer D — Logs/Transcript/Message UI (T5 → T6 → T7)

| File | Responsibility | T |
|---|---|---|
| `packages/desktop/shared/ipc-contract.ts` | Restructure `LogLine` into discriminated union (`kind: 'text' \| 'llm-call'`) | T5 |
| `packages/desktop/renderer/src/contexts/LogsContext.tsx` | Subscribe to `onMusesEvent` for `llm.call` and push `kind: 'llm-call'` rows; preserve existing `kind: 'text'` emission path through `onLog` | T5 |
| `packages/desktop/renderer/src/contexts/LogsContext.test.tsx` | Test both kinds present in `lines` | T5 |
| `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.tsx` | Render llm-call rows as 5-column grid (`time \| agent \| model \| tokens \| cost`); text rows full-width fallback; footer aggregate cost | T6 |
| `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.test.tsx` | Test mixed-row rendering + footer total | T6 |
| `packages/desktop/renderer/src/styles/globals.css` | Add `.rs-log-llm-row` grid + `.rs-log-footer` styles | T6 |
| `packages/desktop/renderer/src/components/canvas/Message.tsx` | Add cost chip after token chip on assistant bubbles (skip for user/system; hide when undefined) | T7 |
| `packages/desktop/renderer/src/components/canvas/Message.test.tsx` | Test undefined/0/positive cost cases | T7 |
| `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx` | Add cost to `eventDetail()` for llm-call events; add cost chip to chat row | T7 |
| `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.test.tsx` | Test cost render in both views | T7 |
| `packages/desktop/renderer/src/styles/globals.css` | Add `.msg-cost-chip`, `.rs-chat-cost`, `.tx-detail-cost` token classes (tabular-nums, var(--text-4), 11px) | T7 |

### Layer E — Integration + sweep (T8, T9)

| File | Responsibility | T |
|---|---|---|
| `packages/desktop/main/ipc/p5-4-cost-live.test.ts` | New env-gated live test (default skip) — calls real `gpt-4o-mini`, asserts `usage.cost.total > 0` round-trips to ChatMessage.cost | T8 |
| `docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md` | Master spec P5-4 row errata: clarify token-cumulator is a ledger not an approximation table | T9 |
| `packages/omo-adapter/**` | If grep finds residual `costUsd` references, replace with `cost`; else no-op | T9 |
| Repo-wide | CI grep gate at end of T9: `! grep -rn "costUsd" packages/ --include='*.ts' --include='*.tsx'` returns zero | T9 |

---

## Hard dependencies

```
T1 ─┬─► T2 (uses unified cost field assumption)
    ├─► T3 (reads event.cost in accumulator)
    └─► T5 (reads event.cost when materializing log row)

T3 ──► T4 (UI consumes renamed state field)

T2 ──► T7 (Message reads msg.cost which only carries through if persistence works)

T5 ──► T6 (UI consumes discriminated union)

T8 ──► requires T2 + T7 done (covers chat E2E)

T9 ──► last (full grep sweep)
```

## Risk mitigations from spec §10 + Opus-noticed (carried through plan)

| # | Risk | Mitigation in plan |
|---|---|---|
| 1 | `costUsd` drop leaves a consumer compiling silently | T1 covers all 4 consumer files at once (events.ts, token-cumulator.ts, pipeline-handlers.ts, token-cumulator.test.ts); T9 final grep gate is repo-wide. T1 narrow grep verifies `packages/writing-contracts/` clean. |
| 3 | Custom OpenAI-compat backends return no cost | All accumulators use `event.cost ?? 0` for state sum; UI checks `cost !== undefined` to render chips. Tested in T2 backward-compat test. |
| 6 | Per-phase race condition | **Eliminated by reading `event.stage`** (LlmCallEvent already declares `stage: PipelinePhaseSchema` as required, writing-contracts/events.ts:44). T3 uses `event.stage` as `costByPhase` key, NOT `s.phase`. Test in T3 covers stage-keying. |
| 9 | TranscriptDivision source (events vs messages) | T7 uses **events** for timeline view (already reads `SessionEvent.detail`) + **messages** for chat view (reads `m.cost`). Both populated by P5-3 atomic write. |
| Opus #1 | `stage` is schema required, not optional | Plan T3 accumulator does NOT defensively `?? 'unknown'` — relies on schema contract. Test asserts stage is always set. |
| Opus #2 | `costByPhase` typing | Plan T3 types `costByPhase` as `Partial<Record<PipelinePhase, number>>` (strong) instead of `Record<string, number>`, requires `PipelinePhase` type import. |
| Opus #3 | `SessionEvent.type: 'llm-call'` (hyphen) vs `LlmCallEvent.type: 'llm.call'` (dot) | **These are two different event taxonomies.** Plan T7 wiring: TranscriptDivision timeline reads `SessionEvent` (persisted log, type hyphen). LogsContext / use-begin-chapter read `LlmCallEvent` (live MusesEvent bus, type dot, carries `stage`). Plan comments at each consumer name which taxonomy is in play to prevent confusion. |

---

## Task 0: Worktree setup

**Files:** Worktree creation only — no source code edits.

- [ ] **Step 1: Confirm `feat/gui-rewrite` tip is `e20f4bc`**

Run from main repo root:
```bash
git log --oneline -1 feat/gui-rewrite
```
Expected: `e20f4bc docs(p5-4): tighten grep gate scope, name reconcile fn, switch to event.stage`

If anything else, stop and report — plan assumes P5-3 merge + spec revision already landed.

- [ ] **Step 2: Create P5-4 worktree branched off feat/gui-rewrite tip**

```bash
git worktree add .claude/worktrees/p5-4-cost-tracking -b p5-4-cost-tracking feat/gui-rewrite
```

Expected output ends with: `Preparing worktree (new branch 'p5-4-cost-tracking')`

- [ ] **Step 3: Verify worktree clean + on right branch**

```bash
git -C .claude/worktrees/p5-4-cost-tracking status --short
git -C .claude/worktrees/p5-4-cost-tracking log --oneline -1
```

Expected:
- `status --short` returns empty
- `log -1` shows `e20f4bc docs(p5-4): tighten grep gate scope, name reconcile fn, switch to event.stage`

- [ ] **Step 4: Pre-flight smoke test (typecheck + tests pass at base)**

```bash
cd .claude/worktrees/p5-4-cost-tracking
pnpm install --frozen-lockfile
pnpm -F desktop typecheck
pnpm test --run
```

Expected:
- typecheck: zero errors
- `pnpm test --run` may show 1 pre-existing failure in `prompts/prompt-store.test.ts` (P4-3 follow-up, unrelated; see handoff `20260528T014000+0800`). All other suites pass.

If any P5-3 test fails or typecheck reports unexpected errors → stop and root-cause before proceeding.

---

## Task 1: Drop `costUsd` alias + 3 downstream consumers

**Worker recommendation:** agy (mechanical search-replace + minor test fixture update) — long prompt via `--prompt-file .tmp-archive/.tmp-agy-prompt-p5-4-T1.txt`. Opus DRB verify after.

**Files:**
- Modify: `packages/writing-contracts/src/events.ts:49`
- Modify: `packages/writing-core/src/audit-trail/token-cumulator.ts:150`
- Modify: `packages/desktop/main/ipc/pipeline-handlers.ts:823`
- Modify: `packages/writing-core/src/audit-trail/token-cumulator.test.ts` (fixture)

- [ ] **Step 1: Write failing test capturing `costUsd` removal contract**

In `packages/writing-core/src/audit-trail/token-cumulator.test.ts`, add this test case INSIDE the existing `describe` block (do not replace others):

```ts
it('ignores costUsd field — only consumes cost', () => {
  // After T1, costUsd is no longer on LlmCallEvent. This test asserts that
  // even if a stale event object literal includes costUsd, the cumulator
  // does NOT fall back to it. This prevents a future regression where
  // someone re-adds the alias.
  const event = {
    type: 'llm.call' as const,
    eventId: 'evt-1',
    timestamp: new Date().toISOString(),
    bookId: 'book-1',
    agent: 'writer',
    stage: 'writing' as const,
    route: { providerId: 'p', modelSlug: 'm' },
    promptHash: 'h',
    tokens: { prompt: 100, completion: 50 },
    // intentionally NO `cost` field
    durationMs: 500,
    status: 'success' as const,
  }
  // Cast to unknown then LlmCallEvent because the typed shape doesn't
  // allow extra unknown keys; we're simulating what a stale runtime
  // emitter might do.
  const cumulator = new TokenCumulator(testFilePath)
  // Use the same path token-cumulator.ts subscribes via .attach() — call
  // private `update` if not exposed, or attach + bus.emit. Use whichever
  // mode existing tests use (read the existing test file first to pick
  // the same idiom — keep style consistent).
  cumulator.attach(testBus)
  testBus.emit({ ...event, costUsd: 0.99 } as unknown as LlmCallEvent)
  const totals = cumulator.read()
  expect(totals.totalCostUsd).toBe(0)  // costUsd ignored, no fallback
})
```

> Worker: before adding, **Read** the existing `token-cumulator.test.ts` and use whichever bus / file / setup idiom the other tests use. Match the style — do not invent a new pattern.

- [ ] **Step 2: Run test, verify it fails**

```bash
cd .claude/worktrees/p5-4-cost-tracking
pnpm -F writing-core test --run token-cumulator
```

Expected: FAIL on `ignores costUsd field` — `totalCostUsd` is `0.99` not `0`, because line 150's fallback consumes the stale field.

- [ ] **Step 3: Drop the `costUsd` field from `LlmCallEventSchema`**

Edit `packages/writing-contracts/src/events.ts`:

Before (lines 40-55):
```ts
export const LlmCallEventSchema = z.object({
  type: z.literal("llm.call"),
  ...BaseEventFields,
  agent: z.string(),
  stage: PipelinePhaseSchema,
  route: ResolvedRouteSchema,
  promptHash: z.string(),
  tokens: TokenUsageSchema.optional(),
  cost: z.number().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  durationMs: z.number().nonnegative(),
  status: LlmCallStatusSchema,
  errorMessage: z.string().optional(),
  /** Optional model-session id associated with this call. */
  childSessionId: z.string().optional(),
});
```

After:
```ts
export const LlmCallEventSchema = z.object({
  type: z.literal("llm.call"),
  ...BaseEventFields,
  agent: z.string(),
  stage: PipelinePhaseSchema,
  route: ResolvedRouteSchema,
  promptHash: z.string(),
  tokens: TokenUsageSchema.optional(),
  cost: z.number().nonnegative().optional(),
  durationMs: z.number().nonnegative(),
  status: LlmCallStatusSchema,
  errorMessage: z.string().optional(),
  /** Optional model-session id associated with this call. */
  childSessionId: z.string().optional(),
});
```

(Removed line 49: `costUsd: z.number().nonnegative().optional(),`)

- [ ] **Step 4: Drop the `?? llm.costUsd` fallback in token-cumulator**

Edit `packages/writing-core/src/audit-trail/token-cumulator.ts`:

Before (line 150):
```ts
const cost = llm.cost ?? llm.costUsd ?? 0;
```

After:
```ts
const cost = llm.cost ?? 0;
```

- [ ] **Step 5: Drop the `?? event.costUsd` fallback in pipeline-handlers**

Edit `packages/desktop/main/ipc/pipeline-handlers.ts`:

Before (line 823, inside the `internals.bus.on('llm.call', ...)` block):
```ts
totalCostUsd += event.cost ?? event.costUsd ?? 0
```

After:
```ts
totalCostUsd += event.cost ?? 0
```

> The local variable name `totalCostUsd` stays — this is internal accumulator state, not part of the public schema. Renaming the variable is OOS for T1 (and possibly never needed; main-process internal).

- [ ] **Step 6: Run test, verify it passes**

```bash
pnpm -F writing-core test --run token-cumulator
```

Expected: PASS — `ignores costUsd field` now asserts `totalCostUsd === 0` because the fallback was removed.

- [ ] **Step 7: Run full typecheck across affected packages**

```bash
pnpm -F desktop typecheck
pnpm -F writing-core typecheck
pnpm -F writing-contracts typecheck
```

Expected: zero errors. If `dist/` has stale `.d.ts` referencing `costUsd`, `pnpm -F writing-contracts build` first to regenerate.

- [ ] **Step 8: Verify narrow grep gate (T1 scope)**

```bash
grep -rn "costUsd" packages/writing-contracts/ --include='*.ts'
```

Expected: zero output (writing-contracts src is fully clean of `costUsd`).

> The wider repo will still have `costUsd` references in renderer / hook code — those are removed in T3 / T4. T9 does the full sweep.

- [ ] **Step 9: Commit**

```bash
git add packages/writing-contracts/src/events.ts \
        packages/writing-core/src/audit-trail/token-cumulator.ts \
        packages/writing-core/src/audit-trail/token-cumulator.test.ts \
        packages/desktop/main/ipc/pipeline-handlers.ts
git commit -m "$(cat <<'EOF'
P5-4 T1: drop costUsd alias from LlmCallEvent + 3 consumers

- writing-contracts/events.ts: remove `costUsd?` from LlmCallEventSchema.
  Unified `cost?` field is the only cost source going forward.
- writing-core/audit-trail/token-cumulator.ts:150: drop `?? llm.costUsd`
  fallback. Stale events with costUsd-only no longer leak into ledger.
- desktop/main/ipc/pipeline-handlers.ts:823: drop `?? event.costUsd`
  fallback in pipeline run cost aggregator. Local `totalCostUsd` variable
  name retained (internal accumulator only, not public schema).
- token-cumulator.test.ts: regression test asserts stale costUsd-only
  events contribute 0 to ledger (no silent fallback).

T1 narrow grep gate: `grep -rn "costUsd" packages/writing-contracts/
--include='*.ts'` returns zero. Full-repo sweep happens in T9.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 10: Opus DRB verify (when worker is agy)**

If T1 was executed by agy, immediately dispatch an Opus subagent to verify the diff:

```
Agent({
  description: "Opus DRB verify P5-4 T1",
  subagent_type: "general-purpose",
  model: "opus",
  prompt: `Read GEMINI.md at project root first — design conventions + 反例 cheatsheet 都在里面.

  Review T1 diff at HEAD against P5-4 spec docs/superpowers/specs/2026-05-28-p5-4-cost-tracking-design.md.

  Verify:
  1. costUsd field truly removed from LlmCallEventSchema (line 49 area)
  2. token-cumulator.ts:150 no longer references llm.costUsd
  3. pipeline-handlers.ts:823 no longer references event.costUsd
  4. token-cumulator.test.ts has a regression test asserting stale events ignore costUsd
  5. No typecheck breakage
  6. Commit message ASCII-clean (no Chinese mojibake risk)

  Report PASS / FAIL with specific findings.`
})
```

---

## Task 2: Chat-side cost audit + 3 tests

**Worker recommendation:** Codex — test-heavy task, no production code change.

**Files:**
- Modify: `packages/desktop/shared/session.ts:58` (comment only)
- New: assertion in `packages/desktop/main/ipc/session-handlers.test.ts` (existing file)
- New: `packages/desktop/main/ipc/session-handlers.streaming-cost.test.ts`
- New: assertion in `packages/desktop/main/sessions/session-store.test.ts` (existing file)

> **No production code changes.** P5-3 already wired the atomic write — see `session-store.ts` lines 283-339 (`finalizePendingAssistant` accepts `cost?: number`, writes `ChatMessage.cost` at line 309, writes `SessionEvent.detail.cost` via `llmCallDetail` at line 318-326). T2 verifies this contract via tests.

- [ ] **Step 1: Update comment on `ChatMessage.cost` in shared/session.ts**

Edit `packages/desktop/shared/session.ts` line 58:

Before:
```ts
/** Per-message cost (USD). Populated when the underlying provider reports it (P5-4 will surface in UI). */
cost?: number
```

After:
```ts
/**
 * Per-message cost (USD float). Populated by `finalizePendingAssistant`
 * when the underlying provider reports `usage.cost.total`. Undefined when
 * legacy sessions persisted before P5-1 are loaded, or when a custom
 * OpenAI-compat backend omits the cost block. NEVER `0` as a sentinel
 * for missing — `0` means mock or zero-priced model and renders as
 * `$0.0000`. Surfaced in Message chip, TranscriptDivision per-row, and
 * (indirectly via LlmCallEvent fan-out) LogsDivision rows (P5-4).
 */
cost?: number
```

- [ ] **Step 2: Write the consistency assertion in session-handlers.test.ts**

> Worker: first **Read** `packages/desktop/main/ipc/session-handlers.test.ts` to identify the existing test for the streaming chat happy path (probably named like `runStreamingChatTurn writes assistant message with text segments` or similar). Add a new sibling test case named `runStreamingChatTurn writes cost atomically to ChatMessage and SessionEvent`.

Add to that file (use the same setup helpers, mock runtime, and event bus already in the file):

```ts
it('runStreamingChatTurn writes cost atomically to ChatMessage and SessionEvent', async () => {
  // Setup: mock runtime that emits a done event with usage.cost.total = 0.0042.
  // Reuse whatever stub-runtime helper exists in this file (likely
  // stubStreamFor or similar — match existing style).
  const fakeStream = stubStreamFor({
    textDeltas: ['Hello'],
    done: { tokens: { prompt: 10, completion: 1 }, cost: 0.0042 },
  })
  setupRuntime({ stream: fakeStream })

  const result = await invokeAppendMessageStreaming({
    sessionId: testSessionId,
    userText: 'Hi',
  })

  // Single source of truth: read the persisted session and verify cost
  // landed in both places with the exact same value.
  const persisted = await sessionStore.read(testSessionId, 'scratch')
  const assistantMsg = persisted.messages.find((m) => m.role === 'assistant')
  const llmCallEvent = persisted.events.find((e) => e.type === 'llm-call')

  expect(assistantMsg).toBeDefined()
  expect(llmCallEvent).toBeDefined()
  expect(assistantMsg!.cost).toBe(0.0042)
  expect(llmCallEvent!.detail?.cost).toBe(0.0042)
  // Critical: both must equal each other (consistent atomic write).
  expect(assistantMsg!.cost).toBe(llmCallEvent!.detail?.cost)
})
```

> Worker note: the actual helper names (`stubStreamFor`, `setupRuntime`, `invokeAppendMessageStreaming`, `testSessionId`) may differ. **Adopt whatever names this file already uses for the existing streaming tests** — don't fight the file's idiom. The test logic stays the same.

- [ ] **Step 3: Write the integration test file**

Create new file `packages/desktop/main/ipc/session-handlers.streaming-cost.test.ts`:

```ts
/**
 * P5-4 T2 integration test: end-to-end cost persistence through the
 * streaming chat path.
 *
 * Hits:
 *   pi-runner stream (mocked) → AgentRuntime.stream → session-handlers
 *   runStreamingChatTurn → session-store.finalizePendingAssistant →
 *   ChatMessage.cost + SessionEvent.detail.cost
 *
 * Why a separate file: keeps the cost concern's regression surface
 * focused. session-handlers.test.ts already exists and is large; adding
 * one more case there is fine, but a focused file makes future
 * triage easier when cost-related changes break.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
// ... import whatever helpers session-handlers.test.ts uses for setup
// (likely a shared fixtures module or inline helpers — match existing
// style).

describe('chat streaming cost persistence (P5-4 T2)', () => {
  // Reuse the same per-test setup other streaming tests use (temp dir,
  // mock pi-ai client, IPC harness, session-store instance). DO NOT
  // invent a new harness — match session-handlers.test.ts conventions.

  it('persists cost from pi.stream() done frame to ChatMessage.cost', async () => {
    const fakeStream = stubStreamFor({
      textDeltas: ['Hi', ' there'],
      done: { tokens: { prompt: 5, completion: 2 }, cost: 0.0011 },
    })
    setupRuntime({ stream: fakeStream })

    await invokeAppendMessageStreaming({
      sessionId: testSessionId,
      userText: 'hello',
    })

    const persisted = await sessionStore.read(testSessionId, 'scratch')
    const assistant = persisted.messages.find((m) => m.role === 'assistant')!
    expect(assistant.cost).toBe(0.0011)
  })

  it('does NOT carry cost in mid-stream text_delta events', async () => {
    // Listen on the IPC event:chat-streaming events emitted to renderer.
    // None of them should expose a cost field (cost is only attached at
    // stream-done's final reconcile).
    const observed = capturedStreamingEvents()
    const fakeStream = stubStreamFor({
      textDeltas: ['Hi'],
      done: { cost: 0.0011 },
    })
    setupRuntime({ stream: fakeStream })
    await invokeAppendMessageStreaming({
      sessionId: testSessionId,
      userText: 'hello',
    })

    // None of the streaming-delta payloads should contain `cost`.
    for (const ev of observed.deltas) {
      expect(ev).not.toHaveProperty('cost')
    }
  })

  it('leaves cost undefined when user aborts mid-stream (no done frame)', async () => {
    const fakeStream = stubStreamFor({
      textDeltas: ['Hi', ' th'],
      error: { stopReason: 'aborted' as const },
    })
    setupRuntime({ stream: fakeStream })
    await invokeAppendMessageStreaming({
      sessionId: testSessionId,
      userText: 'hello',
    })
    const persisted = await sessionStore.read(testSessionId, 'scratch')
    const assistant = persisted.messages.find((m) => m.role === 'assistant')!
    expect(assistant.cost).toBeUndefined()
    expect(assistant.aborted).toBe(true)
  })

  it('omits cost when provider returns no usage.cost block (custom OpenAI-compat)', async () => {
    const fakeStream = stubStreamFor({
      textDeltas: ['Hi'],
      done: { tokens: { prompt: 1, completion: 1 } }, // no cost field
    })
    setupRuntime({ stream: fakeStream })
    await invokeAppendMessageStreaming({
      sessionId: testSessionId,
      userText: 'hello',
    })
    const persisted = await sessionStore.read(testSessionId, 'scratch')
    const assistant = persisted.messages.find((m) => m.role === 'assistant')!
    expect(assistant.cost).toBeUndefined()
  })
})
```

> Worker: adapt all `stubStreamFor`, `setupRuntime`, `invokeAppendMessageStreaming`, `capturedStreamingEvents`, `testSessionId`, `sessionStore` references to whatever the actual session-handlers.test.ts uses. The test names + assertions stay verbatim.

- [ ] **Step 4: Write the legacy-load backward-compat test**

Add to `packages/desktop/main/sessions/session-store.test.ts` (existing file):

```ts
it('loads legacy session JSON with assistant messages missing cost field', () => {
  // Simulate a session JSON written before P5-1 added the cost field.
  // The loader must produce ChatMessage objects where cost === undefined
  // (NOT 0, NOT NaN, NOT thrown).
  const legacyJson = {
    id: 'sess-legacy',
    title: 'legacy',
    bookId: null,
    scope: 'scratch' as const,
    systemPromptKey: 'scratch-brainstorm' as const,
    createdAt: '2025-12-01T00:00:00.000Z',
    updatedAt: '2025-12-01T00:00:00.000Z',
    messages: [
      {
        id: 'msg-1',
        role: 'assistant',
        content: 'Hello from the past.',
        createdAt: '2025-12-01T00:00:00.000Z',
        tokens: { prompt: 5, completion: 3 },
        // No `cost` field.
      },
    ],
    events: [],
  }
  // Write the legacy JSON to disk using whichever fs / temp-dir helper
  // session-store.test.ts already uses.
  writeLegacyJsonToTempDir('sess-legacy', legacyJson)

  const session = sessionStore.read('sess-legacy', 'scratch')
  expect(session.messages[0]!.cost).toBeUndefined()
  expect(session.messages[0]!.tokens).toEqual({ prompt: 5, completion: 3 })
})
```

- [ ] **Step 5: Run all new + modified tests**

```bash
cd .claude/worktrees/p5-4-cost-tracking
pnpm -F desktop test --run session-handlers
pnpm -F desktop test --run session-store
pnpm -F desktop test --run streaming-cost
```

Expected: all PASS.

If any FAIL because of misnamed helpers (e.g. `stubStreamFor` doesn't exist with that exact name), worker should adapt to the actual helper names — these tests must pass on first run.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/shared/session.ts \
        packages/desktop/main/sessions/session-store.test.ts \
        packages/desktop/main/ipc/session-handlers.test.ts \
        packages/desktop/main/ipc/session-handlers.streaming-cost.test.ts
git commit -m "$(cat <<'EOF'
P5-4 T2: cost persistence audit + 3 regression tests

P5-3 already wires the atomic chat-side cost write through
finalizePendingAssistant (session-store.ts:283-339). T2 codifies the
contract via tests; no runtime restructure.

- session.ts:58: clarify `cost?` JSDoc — populator (finalizePending-
  Assistant), undefined semantics, never-zero-as-sentinel rule, and
  surface list.
- session-handlers.test.ts: assert that on stream-done with cost=X,
  both ChatMessage.cost and SessionEvent.detail.cost equal X (single-
  spread atomic invariant).
- session-handlers.streaming-cost.test.ts (new): E2E coverage for
  (1) cost lands from pi.stream() done frame, (2) no cost in
  mid-stream delta events, (3) user-abort yields undefined cost on
  truncated message, (4) custom backend with no usage.cost block
  yields undefined cost gracefully.
- session-store.test.ts: legacy session JSON missing `cost` field
  loads with `cost === undefined` (never 0, never thrown).

No code change in finalizePendingAssistant / runStreamingChatTurn —
P5-3 wired the runtime; T2 is the test contract.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Renderer state — rename + per-phase via event.stage

**Worker recommendation:** agy (state-shape rename + accumulator rewrite is mechanical) — `--prompt-file .tmp-archive/.tmp-agy-prompt-p5-4-T3.txt`. Opus DRB after.

**Files:**
- Modify: `packages/desktop/renderer/src/hooks/use-begin-chapter.ts`
- Modify: `packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx` (likely needs creation/expansion)

- [ ] **Step 1: Verify test file location**

```bash
find packages/desktop/renderer/src/hooks -name "use-begin-chapter*"
```

Expected paths:
- `packages/desktop/renderer/src/hooks/use-begin-chapter.ts` (exists)
- `packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx` (may not exist yet — Glob first to confirm)

If test file is missing, worker creates it; otherwise extends.

- [ ] **Step 2: Write failing test for renamed state shape + per-phase accumulation**

In `packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx` (create or append):

```tsx
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useBeginChapter } from './use-begin-chapter'
import type { LlmCallEvent } from '@earendil-works/writing-contracts'

// Mock window.muses.events.onMusesEvent so test can manually trigger events.
function makeEmitter() {
  let cb: ((e: any) => void) | null = null
  return {
    onMusesEvent: (fn: (e: any) => void) => {
      cb = fn
      return () => { cb = null }
    },
    emit: (e: any) => { if (cb) cb(e) },
  }
}

beforeEach(() => {
  const emitter = makeEmitter()
  ;(window as any).muses = {
    events: {
      onMusesEvent: emitter.onMusesEvent,
      // Other event subscriptions used by the hook need at least an
      // empty unsubscribe-returning shim so the hook's useEffect cleanup
      // path doesn't crash on `off?.()` calls.
      onPipelinePhase: () => () => {},
      onComposerContext: () => () => {},
      onGateAutoApproved: () => () => {},
      onReviseGatePending: () => () => {},
      onRunError: () => () => {},
      onRunCompleted: () => () => {},
      onRunEnded: () => () => {},
      onChapterSaved: () => () => {},
    },
    pipeline: { beginChapterFullRun: vi.fn(), resolveReviseGate: vi.fn(), abort: vi.fn() },
  }
  ;(window as any).__testEmit = emitter.emit
})

describe('useBeginChapter cost accumulation', () => {
  it('renames cost field (was costUsd in INITIAL)', () => {
    const { result } = renderHook(() => useBeginChapter())
    expect(result.current.state.cost).toBe(0)
    expect((result.current.state as any).costUsd).toBeUndefined()
  })

  it('accumulates cost by event.stage (race-free; not s.phase)', () => {
    const { result } = renderHook(() => useBeginChapter())
    const baseEvent = {
      type: 'llm.call' as const,
      eventId: 'evt-1',
      timestamp: new Date().toISOString(),
      bookId: 'book-1',
      agent: 'writer',
      route: { providerId: 'p', modelSlug: 'm' },
      promptHash: 'h',
      durationMs: 500,
      status: 'success' as const,
    }
    act(() => {
      ;(window as any).__testEmit({ ...baseEvent, stage: 'planning', cost: 0.001 })
      ;(window as any).__testEmit({ ...baseEvent, stage: 'planning', cost: 0.002 })
      ;(window as any).__testEmit({ ...baseEvent, stage: 'writing', cost: 0.005 })
    })
    expect(result.current.state.cost).toBeCloseTo(0.008, 6)
    expect(result.current.state.costByPhase['planning']).toBeCloseTo(0.003, 6)
    expect(result.current.state.costByPhase['writing']).toBeCloseTo(0.005, 6)
  })

  it('event.cost === undefined contributes 0 (no throw, no NaN)', () => {
    const { result } = renderHook(() => useBeginChapter())
    act(() => {
      ;(window as any).__testEmit({
        type: 'llm.call',
        eventId: 'evt-2',
        timestamp: new Date().toISOString(),
        bookId: 'book-1',
        agent: 'a',
        stage: 'writing',
        route: { providerId: 'p', modelSlug: 'm' },
        promptHash: 'h',
        durationMs: 500,
        status: 'success',
        // cost intentionally absent
      })
    })
    expect(result.current.state.cost).toBe(0)
    expect(result.current.state.costByPhase['writing']).toBe(0)
    expect(result.current.state.llmCallCount).toBe(1)
  })
})
```

- [ ] **Step 3: Run test, verify it fails**

```bash
pnpm -F desktop test --run use-begin-chapter
```

Expected: FAIL — `state.cost` does not exist (only `state.costUsd`), `state.costByPhase` does not exist.

- [ ] **Step 4: Update `RunState` interface + INITIAL**

Edit `packages/desktop/renderer/src/hooks/use-begin-chapter.ts`:

Before (lines 16-31):
```ts
export interface RunState {
  runId: string | null
  status: RunStatus
  phase: string
  chapter: number | null
  tokensPrompt: number
  tokensCompletion: number
  llmCallCount: number
  costUsd: number
  durationMs: number
  logTail: string[]
  sources: RendererEvents['event:composer-context']['sources']
  reviseGate: RendererEvents['event:revise-gate-pending'] | null
  error: { phase: string; message: string; retriable: boolean } | null
  chapterPath: string | null
}
```

After:
```ts
import type { PipelinePhase } from '@earendil-works/writing-contracts'

export interface RunState {
  runId: string | null
  status: RunStatus
  phase: string
  chapter: number | null
  tokensPrompt: number
  tokensCompletion: number
  llmCallCount: number
  /**
   * P5-4 rename costUsd → cost. Cumulative USD cost across all LLM calls
   * in this run. Sums event.cost values; events without cost contribute 0.
   */
  cost: number
  /**
   * P5-4: per-phase cost attribution. Keyed by `LlmCallEvent.stage` at
   * emit time (NOT the renderer's `s.phase` reducer state — reading the
   * event-intrinsic stage is race-free by construction; see spec §10#6).
   * Partial because phases with zero LLM calls have no entry — UI renders
   * "—" for missing keys.
   */
  costByPhase: Partial<Record<PipelinePhase, number>>
  durationMs: number
  logTail: string[]
  sources: RendererEvents['event:composer-context']['sources']
  reviseGate: RendererEvents['event:revise-gate-pending'] | null
  error: { phase: string; message: string; retriable: boolean } | null
  chapterPath: string | null
}
```

And update `INITIAL` (lines 33-48):

Before:
```ts
const INITIAL: RunState = {
  runId: null,
  status: 'idle',
  phase: 'idle',
  chapter: null,
  tokensPrompt: 0,
  tokensCompletion: 0,
  llmCallCount: 0,
  costUsd: 0,
  durationMs: 0,
  logTail: [],
  sources: [],
  reviseGate: null,
  error: null,
  chapterPath: null,
}
```

After:
```ts
const INITIAL: RunState = {
  runId: null,
  status: 'idle',
  phase: 'idle',
  chapter: null,
  tokensPrompt: 0,
  tokensCompletion: 0,
  llmCallCount: 0,
  cost: 0,
  costByPhase: {},
  durationMs: 0,
  logTail: [],
  sources: [],
  reviseGate: null,
  error: null,
  chapterPath: null,
}
```

- [ ] **Step 5: Update `onRunCompleted` handler**

Edit lines 120-137 (the `onRunCompleted` subscription). The IPC payload `c.totalCostUsd` is **NOT renamed** by this task (that's an IPC contract change, out of P5-4 scope). Only the local state field rename.

Before:
```ts
const offCompleted = window.muses?.events.onRunCompleted((c) => {
  setState((s) =>
    s.runId === c.runId
      ? {
          ...s,
          status: 'completed',
          phase: 'completed',
          chapterPath: c.chapterPath,
          durationMs: c.durationMs,
          tokensPrompt: c.totalTokens.prompt,
          tokensCompletion: c.totalTokens.completion,
          costUsd: c.totalCostUsd,
        }
      : s,
  )
  pushTail(`completed · ${c.chapterPath}`)
})
```

After:
```ts
const offCompleted = window.muses?.events.onRunCompleted((c) => {
  setState((s) =>
    s.runId === c.runId
      ? {
          ...s,
          status: 'completed',
          phase: 'completed',
          chapterPath: c.chapterPath,
          durationMs: c.durationMs,
          tokensPrompt: c.totalTokens.prompt,
          tokensCompletion: c.totalTokens.completion,
          // IPC payload field `totalCostUsd` is unchanged by P5-4 (main
          // process IPC contract). We map it to local state field `cost`
          // here (renderer-only rename). costByPhase is built up
          // incrementally via onMusesEvent below and stays as-is on
          // completion.
          cost: c.totalCostUsd,
        }
      : s,
  )
  pushTail(`completed · ${c.chapterPath}`)
})
```

- [ ] **Step 6: Update `onMusesEvent` accumulator to use event.stage + event.cost**

Edit lines 178-189:

Before:
```ts
// Aggregate token/cost from raw muses LLM events.
const offMuses = window.muses?.events.onMusesEvent((event) => {
  if (event.type === 'llm.call') {
    setState((s) => ({
      ...s,
      llmCallCount: s.llmCallCount + 1,
      tokensPrompt: s.tokensPrompt + (event.tokens?.prompt ?? 0),
      tokensCompletion: s.tokensCompletion + (event.tokens?.completion ?? 0),
      costUsd: s.costUsd + (event.costUsd ?? 0),
    }))
  }
})
```

After:
```ts
// Aggregate token/cost from raw muses LLM events.
//
// CRITICAL: phase attribution reads `event.stage` (the LlmCallEvent's
// intrinsic stage field, declared as required at
// writing-contracts/events.ts:44). It does NOT read `s.phase` from
// reducer state — that would be a race (s.phase only catches up to a
// new phase after the phase-transition event lands, but an LLM event
// for the new phase can arrive before that transition flushes through
// React's batched updates). Reading event.stage is race-free by
// construction: the stage is stamped at emit time in writing-core,
// atomic with the cost value.
const offMuses = window.muses?.events.onMusesEvent((event) => {
  if (event.type === 'llm.call') {
    const stage = event.stage  // required per LlmCallEventSchema
    const delta = event.cost ?? 0
    setState((s) => ({
      ...s,
      llmCallCount: s.llmCallCount + 1,
      tokensPrompt: s.tokensPrompt + (event.tokens?.prompt ?? 0),
      tokensCompletion: s.tokensCompletion + (event.tokens?.completion ?? 0),
      cost: s.cost + delta,
      costByPhase: {
        ...s.costByPhase,
        [stage]: (s.costByPhase[stage] ?? 0) + delta,
      },
    }))
  }
})
```

- [ ] **Step 7: Run test, verify it passes**

```bash
pnpm -F desktop test --run use-begin-chapter
```

Expected: all 3 tests PASS.

- [ ] **Step 8: Run typecheck — must remain clean even though T4 still references state.costUsd**

```bash
pnpm -F desktop typecheck
```

Expected: errors in `PipelineCounters.tsx` / `PipelineRunDrawer.tsx` referencing `state.costUsd` (those are T4). **DO NOT fix them in T3** — record them and proceed. T4 fixes them.

> Worker note: if typecheck-on-commit hook is configured, this means T3 commit needs a `--no-verify`-free path. Verify no commit hook blocks; if one does, that's a CLAUDE.md violation to escalate (don't skip hooks). T3 must commit with broken typecheck staged — the broken refs are temporary across T3→T4.
> Recovery option: if hook is strict, fold T3 + T4 into one super-commit. Worker decides at commit time and notes the choice.

- [ ] **Step 9: Commit (or fold into T4 if hook strictness requires)**

```bash
git add packages/desktop/renderer/src/hooks/use-begin-chapter.ts \
        packages/desktop/renderer/src/hooks/use-begin-chapter.test.tsx
git commit -m "$(cat <<'EOF'
P5-4 T3: rename RunState.costUsd → cost; add per-phase via event.stage

- RunState.cost (was costUsd): cumulative USD. Renamed because the
  unified field on LlmCallEvent is `cost` (T1 dropped costUsd alias).
- RunState.costByPhase: Partial<Record<PipelinePhase, number>> — per-
  phase attribution. Keys are LlmCallEvent.stage at emit time.
- Accumulator rewritten to read event.stage (race-free by construction;
  see spec §10#6) and event.cost (no costUsd fallback). Local IPC
  mapping in onRunCompleted: c.totalCostUsd → state.cost. The IPC
  payload field name itself is unchanged.
- Tests: 3 new cases — renamed field present + costUsd absent;
  per-stage accumulation; missing-cost contributes 0.

Typecheck DELIBERATELY red in PipelineCounters / PipelineRunDrawer
references to state.costUsd — T4 fixes those.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

If a commit hook blocks, fold this commit into T4 (see T4 step 7 alternate).

- [ ] **Step 10: Opus DRB verify (when worker is agy)**

Same pattern as T1 step 10 — Opus subagent reads GEMINI.md, checks T3 diff, asserts (a) RunState.cost field present with strong type, (b) accumulator uses event.stage not s.phase, (c) typecheck reds are ONLY in T4-owned files.

---

## Task 4: Pipeline UI — PipelineCounters rename + ProgressSection cost cell

**Worker recommendation:** main session (me) — UI/TSX. **Invoke `frontend-design:frontend-design` skill BEFORE adding the ProgressSection cost cell** to confirm right-aligned cost-cell pattern matches the design system.

**Files:**
- Modify: `packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/ProgressSection.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/ProgressSection.test.tsx` (may need creation)
- Modify: `packages/desktop/renderer/src/styles/globals.css`

- [ ] **Step 1: Invoke frontend-design skill**

Use `Skill` tool with `skill: "frontend-design:frontend-design"`, args describing: "P5-4 ProgressSection cost cell — render per-phase USD cost ($0.0xxx, 4-decimal) right-aligned within each phase row. Existing styling uses chevron + label + 'in progress' pill. Need cost cell that integrates with the dark-themed Parnassus design system (tokens: --text-3 for cell, --text-4 for em-dash placeholder, tabular-nums)."

Apply guidance to step 4 CSS / JSX. Don't proceed to step 2 before reading the skill output.

- [ ] **Step 2: Write failing tests**

In `packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { PipelineCounters } from './PipelineCounters'

afterEach(cleanup)

describe('PipelineCounters (P5-4 renamed prop)', () => {
  it('renders cost via renamed prop "cost" (was "costUsd")', () => {
    render(<PipelineCounters llmCallCount={3} cost={0.0234} />)
    expect(screen.getByText('$0.0234')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('renders zero cost as $0.0000', () => {
    render(<PipelineCounters llmCallCount={0} cost={0} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('rounds to 4 decimals', () => {
    render(<PipelineCounters llmCallCount={1} cost={0.000045} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })
})
```

In `packages/desktop/renderer/src/components/canvas/ProgressSection.test.tsx` (create if not exists):

```tsx
// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ProgressSection } from './ProgressSection'

afterEach(cleanup)

const phases = ['planning', 'composing', 'writing'] as const
const labels = { planning: '规划', composing: '组装', writing: '写作' }

describe('ProgressSection cost cell (P5-4)', () => {
  it('renders cost for phases present in costByPhase ($0.0xxx 4-decimal)', () => {
    const { container } = render(
      <ProgressSection
        phases={phases}
        currentPhaseIndex={1}
        phaseLabels={labels}
        costByPhase={{ planning: 0.0089, composing: 0.0212 }}
      />,
    )
    expect(screen.getByText('$0.0089')).toBeInTheDocument()
    expect(screen.getByText('$0.0212')).toBeInTheDocument()
  })

  it('renders em-dash for phases missing in costByPhase', () => {
    render(
      <ProgressSection
        phases={phases}
        currentPhaseIndex={0}
        phaseLabels={labels}
        costByPhase={{ planning: 0.001 }}
      />,
    )
    // writing has no entry → em-dash
    const dashes = screen.getAllByText('—')
    expect(dashes.length).toBeGreaterThanOrEqual(1)
  })

  it('renders $0.0000 for explicit zero cost (not em-dash)', () => {
    render(
      <ProgressSection
        phases={phases}
        currentPhaseIndex={2}
        phaseLabels={labels}
        costByPhase={{ writing: 0 }}
      />,
    )
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('omits cost column entirely when costByPhase prop absent', () => {
    const { container } = render(
      <ProgressSection
        phases={phases}
        currentPhaseIndex={0}
        phaseLabels={labels}
      />,
    )
    // No cost text — backward-compat with old call sites that pass no costByPhase.
    expect(container.querySelector('.prs-phase-cost')).toBeNull()
  })
})
```

- [ ] **Step 3: Run tests, verify failure**

```bash
pnpm -F desktop test --run PipelineCounters ProgressSection
```

Expected: FAIL — prop `cost` doesn't exist on PipelineCounters, ProgressSection has no `costByPhase` support.

- [ ] **Step 4: Rename PipelineCounters prop**

Edit `packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx`:

Before:
```tsx
export interface PipelineCountersProps {
  llmCallCount: number
  costUsd: number
}

export function PipelineCounters({ llmCallCount, costUsd }: PipelineCountersProps) {
  return (
    <dl className="pcnt">
      <div>
        <dt>LLM calls</dt>
        <dd>{llmCallCount}</dd>
      </div>
      <div>
        <dt>Cost</dt>
        <dd>${costUsd.toFixed(4)}</dd>
      </div>
    </dl>
  )
}
```

After:
```tsx
export interface PipelineCountersProps {
  llmCallCount: number
  /** Cumulative USD cost across all LLM calls in this run. 4-decimal display. */
  cost: number
}

export function PipelineCounters({ llmCallCount, cost }: PipelineCountersProps) {
  return (
    <dl className="pcnt">
      <div>
        <dt>LLM calls</dt>
        <dd>{llmCallCount}</dd>
      </div>
      <div>
        <dt>Cost</dt>
        <dd>${cost.toFixed(4)}</dd>
      </div>
    </dl>
  )
}
```

- [ ] **Step 5: Add `costByPhase` prop to ProgressSection + render cost cell**

Edit `packages/desktop/renderer/src/components/canvas/ProgressSection.tsx`:

Replace the whole file with:

```tsx
import { useState } from 'react'
import { IconCheck, IconChevron } from '../icons'

export interface ProgressSectionProps {
  phases: readonly string[]
  currentPhaseIndex: number
  phaseLabels: Record<string, string>
  /**
   * P5-4: per-phase cost attribution. Keys are PipelinePhase enum values
   * (but typed loosely as Record<string, number> here because the phase
   * list passed in is already string-typed). Missing entry → em-dash.
   * 0 → $0.0000 (mock or zero-priced LLM). Positive → $0.0xxx 4-decimal.
   * Omit prop entirely → no cost column at all (back-compat).
   */
  costByPhase?: Partial<Record<string, number>>
}

function formatPhaseCost(value: number | undefined): string {
  if (value === undefined) return '—'
  return '$' + value.toFixed(4)
}

export function ProgressSection({
  phases,
  currentPhaseIndex,
  phaseLabels,
  costByPhase,
}: ProgressSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  const ratio = `${Math.max(0, currentPhaseIndex + 1)}/${phases.length}`
  const showCost = costByPhase !== undefined

  return (
    <section className={`prs-section${collapsed ? ' prs-collapsed' : ''}`}>
      <button
        type="button"
        className="prs-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <span className={`prs-chevron${collapsed ? '' : ' prs-chevron-open'}`}>
          <IconChevron size={14} />
        </span>
        <span className="prs-title">进度</span>
        <span className="prs-ratio">{ratio}</span>
      </button>
      {!collapsed && (
        <ul className="prs-body">
          {phases.map((p, i) => {
            const isPast = i < currentPhaseIndex
            const isCurrent = i === currentPhaseIndex
            const cls = isPast
              ? 'prs-phase prs-phase-done'
              : isCurrent
                ? 'prs-phase prs-phase-current'
                : 'prs-phase prs-phase-pending'
            return (
              <li key={p} className={cls}>
                <span className="prs-phase-icon">
                  {isPast ? (
                    <IconCheck size={11} />
                  ) : isCurrent ? (
                    <span className="prs-phase-dot" />
                  ) : (
                    <span className="prs-phase-pending-dot" />
                  )}
                </span>
                <span className="prs-phase-label">{phaseLabels[p] ?? p}</span>
                {isCurrent && <span className="prs-phase-pill">进行中</span>}
                {showCost && (
                  <span className="prs-phase-cost">{formatPhaseCost(costByPhase![p])}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
```

- [ ] **Step 6: Update PipelineRunDrawer to pass new props**

Edit `packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx`:

Find line ~259-262 (PipelineCounters call) and update:

Before:
```tsx
<PipelineCounters
  llmCallCount={state.llmCallCount}
  costUsd={state.costUsd}
/>
```

After:
```tsx
<PipelineCounters
  llmCallCount={state.llmCallCount}
  cost={state.cost}
/>
```

Find line ~249-253 (ProgressSection call) and update:

Before:
```tsx
<ProgressSection
  phases={PHASES_ORDER}
  currentPhaseIndex={currentIdx}
  phaseLabels={PHASE_LABELS}
/>
```

After:
```tsx
<ProgressSection
  phases={PHASES_ORDER}
  currentPhaseIndex={currentIdx}
  phaseLabels={PHASE_LABELS}
  costByPhase={state.costByPhase}
/>
```

- [ ] **Step 7: Add CSS for `.prs-phase-cost`**

Edit `packages/desktop/renderer/src/styles/globals.css` — append near other `.prs-phase-*` rules:

```css
/* P5-4 — per-phase cost cell on ProgressSection row */
.prs-phase-cost {
  margin-left: auto;
  padding-left: 12px;
  font-size: 11px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

.prs-phase-pending .prs-phase-cost {
  /* Slightly dimmer for upcoming phases */
  color: var(--text-4);
}
```

- [ ] **Step 8: Update PipelineRunDrawer.test.tsx**

Worker: `grep -n "costUsd" packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx` — replace each match with `cost`. If existing test fixtures need a `state.costByPhase` field, add `costByPhase: {}` (empty object).

- [ ] **Step 9: Run tests + typecheck**

```bash
pnpm -F desktop test --run PipelineCounters ProgressSection PipelineRunDrawer
pnpm -F desktop typecheck
```

Expected: PASS, typecheck clean. The T3 stale references in this file are now resolved.

- [ ] **Step 10: Visual self-check via windows-computer-use MCP** (per memory `feedback_windows_computer_use_electron.md`)

Worker (if me): re-run dev `pnpm -F desktop dev`, trigger a chapter run, screenshot ProgressSection via `mcp__windows-computer-use__windows_computer_use_snapshot` targeting Parnassus PID. Confirm cost cells render right-aligned, 4-decimal, em-dash for pending phases. If not aligned with design system → iterate before commit.

- [ ] **Step 11: Commit**

```bash
git add packages/desktop/renderer/src/components/canvas/PipelineCounters.tsx \
        packages/desktop/renderer/src/components/canvas/PipelineCounters.test.tsx \
        packages/desktop/renderer/src/components/canvas/ProgressSection.tsx \
        packages/desktop/renderer/src/components/canvas/ProgressSection.test.tsx \
        packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.tsx \
        packages/desktop/renderer/src/components/canvas/PipelineRunDrawer.test.tsx \
        packages/desktop/renderer/src/styles/globals.css
git commit -m "$(cat <<'EOF'
P5-4 T4: pipeline UI — rename cost prop + ProgressSection per-phase cost cell

- PipelineCounters: prop costUsd → cost. Display 4-decimal $0.xxxx.
- ProgressSection: new optional costByPhase prop. Renders right-aligned
  cost cell per row. Missing key → em-dash; 0 → $0.0000; positive →
  $0.0xxx. Prop absent → no column (back-compat for other callers).
- PipelineRunDrawer: pass state.cost (was state.costUsd) + state.cost-
  ByPhase.
- globals.css: .prs-phase-cost — tabular-nums, var(--text-3), 11px,
  ml-auto for right-alignment. Pending phases dim to var(--text-4).

Resolves typecheck reds left by T3.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: `LogLine` discriminated union + LogsContext llm-call emission

**Worker recommendation:** Codex — IPC contract change + context refactor + tests.

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts` (LogLine type)
- Modify: `packages/desktop/renderer/src/contexts/LogsContext.tsx`
- Modify: `packages/desktop/renderer/src/contexts/LogsContext.test.tsx`

- [ ] **Step 1: Read current LogLine + LogsContext**

```bash
grep -n "LogLine" packages/desktop/shared/ipc-contract.ts
```

Expected: a single export, probably `{ time: string; level: 'info' | 'warn' | 'error'; src?: string; text: string }`.

Worker reads ipc-contract.ts to find exact current definition before editing.

- [ ] **Step 2: Write failing test asserting discriminated union shape**

Edit `packages/desktop/renderer/src/contexts/LogsContext.test.tsx`:

> Worker: read existing test file first. Append (do not replace) these new cases:

```tsx
describe('LogsContext discriminated union (P5-4)', () => {
  it('accepts kind: text rows via onLog (legacy)', async () => {
    let logCb: any
    let museCb: any
    ;(window as any).muses = {
      events: {
        onLog: (cb: any) => { logCb = cb; return () => {} },
        onMusesEvent: (cb: any) => { museCb = cb; return () => {} },
      },
    }
    const { result } = renderHook(() => useContext(LogsContext), { wrapper: LogsProvider })
    act(() => {
      logCb({ kind: 'text', time: '14:32:21', level: 'info', text: 'hello' })
    })
    expect(result.current.lines).toHaveLength(1)
    expect(result.current.lines[0]).toMatchObject({ kind: 'text', text: 'hello' })
  })

  it('accepts kind: llm-call rows via onMusesEvent', async () => {
    let museCb: any
    ;(window as any).muses = {
      events: {
        onLog: () => () => {},
        onMusesEvent: (cb: any) => { museCb = cb; return () => {} },
      },
    }
    const { result } = renderHook(() => useContext(LogsContext), { wrapper: LogsProvider })
    act(() => {
      museCb({
        type: 'llm.call',
        eventId: 'e',
        timestamp: '2026-05-28T14:32:21.000Z',
        bookId: 'b',
        agent: 'writer',
        stage: 'writing',
        route: { providerId: 'p', modelSlug: 'gpt-5-mini' },
        promptHash: 'h',
        tokens: { prompt: 138, completion: 421 },
        cost: 0.0023,
        durationMs: 1234,
        status: 'success',
      })
    })
    expect(result.current.lines).toHaveLength(1)
    expect(result.current.lines[0]).toMatchObject({
      kind: 'llm-call',
      agent: 'writer',
      model: 'p::gpt-5-mini',
      tokens: { prompt: 138, completion: 421 },
      cost: 0.0023,
    })
  })
})
```

- [ ] **Step 3: Run test, verify failure**

```bash
pnpm -F desktop test --run LogsContext
```

Expected: FAIL — kind field doesn't exist.

- [ ] **Step 4: Restructure `LogLine` in ipc-contract.ts**

Edit `packages/desktop/shared/ipc-contract.ts`:

Before (find existing `LogLine` definition):
```ts
export interface LogLine {
  time: string
  level: 'info' | 'warn' | 'error'
  src?: string
  text: string
}
```

After:
```ts
/**
 * Right-sidebar Logs Division row.
 *
 * P5-4 restructured this into a discriminated union to carry structured
 * LLM-call metadata (agent / model / tokens / cost) alongside the
 * existing free-form text rows. Renderers branch on `kind`:
 *   - `text`: legacy single-line message (info/warn/error level)
 *   - `llm-call`: structured row showing per-call audit columns
 */
export type LogLine =
  | {
      kind: 'text'
      time: string
      level: 'info' | 'warn' | 'error'
      src?: string
      text: string
    }
  | {
      kind: 'llm-call'
      time: string
      agent: string
      /** Composite identifier 'providerId::modelSlug' for icon lookup. */
      model: string
      tokens?: { prompt: number; completion: number }
      cost?: number
      durationMs?: number
    }
```

> Any existing main-process emitter call site that produces a LogLine without a `kind` field now fails typecheck. Worker should `grep` for emit sites — likely a single `IpcLogEmit` helper that already takes `{ time, level, text, src? }`. Update that helper to add `kind: 'text'` by default. **Do not** scatter the discriminator across every call site.

- [ ] **Step 5: Find + update main-process log emitter**

```bash
grep -rn "type:.*'log'" packages/desktop/main/ 2>&1 | head -10
grep -rn "broadcast.*'event:log'" packages/desktop/main/ 2>&1 | head -10
```

Identify the helper (likely in `packages/desktop/main/util/logging.ts` or similar). Add `kind: 'text'` to the emitted shape so the discriminator is present at the IPC boundary.

If no such central helper exists and emissions are scattered, accept the scatter — add `kind: 'text'` at each emit site. Worker uses `grep` results to enumerate.

- [ ] **Step 6: Update LogsContext to add `kind: 'llm-call'` rows**

Edit `packages/desktop/renderer/src/contexts/LogsContext.tsx`:

Before (lines 52-63):
```tsx
export function LogsProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<LogLine[]>([])

  useEffect(() => {
    const off = window.muses?.events.onLog((line) => {
      setLines((prev) => {
        const next = [...prev, line]
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
      })
    })
    return () => off?.()
  }, [])
```

After:
```tsx
export function LogsProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<LogLine[]>([])

  useEffect(() => {
    const offText = window.muses?.events.onLog((line) => {
      setLines((prev) => {
        // Main-process emitters add `kind: 'text'` for back-compat; this
        // guard handles any legacy call site that hasn't been updated.
        const withKind: LogLine =
          'kind' in line ? line : { ...line, kind: 'text' as const }
        const next = [...prev, withKind]
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
      })
    })

    // P5-4: subscribe to MusesEvent bus for `llm.call` events and
    // materialize them as `kind: 'llm-call'` rows in this same store.
    const offMuses = window.muses?.events.onMusesEvent((event) => {
      if (event.type !== 'llm.call') return
      const time = new Date(event.timestamp).toLocaleTimeString('en-US', {
        hour12: false,
      })
      const row: LogLine = {
        kind: 'llm-call',
        time,
        agent: event.agent,
        model: `${event.route.providerId}::${event.route.modelSlug}`,
        ...(event.tokens ? { tokens: event.tokens } : {}),
        ...(event.cost !== undefined ? { cost: event.cost } : {}),
        durationMs: event.durationMs,
      }
      setLines((prev) => {
        const next = [...prev, row]
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
      })
    })

    return () => {
      offText?.()
      offMuses?.()
    }
  }, [])
```

- [ ] **Step 7: Update `formatLogsForExport` to handle both kinds**

Edit the same file, lines 31-44:

Before:
```ts
export function formatLogsForExport(lines: LogLine[]): string {
  const now = new Date()
  const exportTs = now.toISOString().replace('T', ' ').slice(0, 19)
  const header = `# Muses logs — exported ${exportTs}\n# ${lines.length} lines total\n\n`
  const body = lines
    .map((l) => {
      const time = l.time
      const level = padOrTrunc(l.level.toUpperCase(), LEVEL_WIDTH)
      const src = padOrTrunc(l.src ?? '', SRC_WIDTH)
      return `${time} ${level} ${src} ${l.text}`
    })
    .join('\n')
  return header + body
}
```

After:
```ts
export function formatLogsForExport(lines: LogLine[]): string {
  const now = new Date()
  const exportTs = now.toISOString().replace('T', ' ').slice(0, 19)
  const header = `# Muses logs — exported ${exportTs}\n# ${lines.length} lines total\n\n`
  const body = lines
    .map((l) => {
      const time = l.time
      if (l.kind === 'text') {
        const level = padOrTrunc(l.level.toUpperCase(), LEVEL_WIDTH)
        const src = padOrTrunc(l.src ?? '', SRC_WIDTH)
        return `${time} ${level} ${src} ${l.text}`
      }
      // llm-call row
      const cost = l.cost !== undefined ? `$${l.cost.toFixed(4)}` : '—'
      const tokens = l.tokens
        ? `${l.tokens.prompt}↑/${l.tokens.completion}↓`
        : ''
      return `${time} LLM    ${padOrTrunc(l.agent, SRC_WIDTH)} ${l.model} ${tokens} ${cost}`
    })
    .join('\n')
  return header + body
}
```

- [ ] **Step 8: Run tests + typecheck**

```bash
pnpm -F desktop test --run LogsContext
pnpm -F desktop typecheck
```

Expected: PASS, typecheck clean (after step 5 updates main emitters).

- [ ] **Step 9: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts \
        packages/desktop/renderer/src/contexts/LogsContext.tsx \
        packages/desktop/renderer/src/contexts/LogsContext.test.tsx \
        packages/desktop/main/  # files updated in step 5
git commit -m "$(cat <<'EOF'
P5-4 T5: LogLine discriminated union + LogsContext llm-call subscription

- ipc-contract.ts: LogLine restructured as discriminated union
  | { kind: 'text'; time; level; src?; text }
  | { kind: 'llm-call'; time; agent; model; tokens?; cost?; durationMs? }
- LogsContext: new onMusesEvent subscription materializes 'llm.call'
  events into 'llm-call' rows in the same lines store. Existing 'text'
  rows continue to flow through onLog. Defensive 'kind' fallback for
  any legacy main emitter not yet migrated.
- formatLogsForExport: branches on kind to format llm-call rows with
  agent / model / tokens / cost columns.
- Main-process log emitter call sites updated to include kind:'text'
  literal in the IPC payload.

LogsDivision still renders flat — T6 adds the 5-column grid render.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: LogsDivision — 5-column llm-call rendering + footer total

**Worker recommendation:** main session (me) — UI/TSX. **Invoke `frontend-design:frontend-design` skill BEFORE writing the grid layout** (this is a new structural component, not a polish).

**Files:**
- Modify: `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.tsx`
- Modify: `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.test.tsx`
- Modify: `packages/desktop/renderer/src/styles/globals.css`

- [ ] **Step 1: Invoke frontend-design skill**

Use `Skill` tool with `skill: "frontend-design:frontend-design"`, args: "P5-4 LogsDivision: render a mixed list of free-form text log lines and structured LLM call rows in a right-sidebar pane. LLM call rows should display 5 columns (time | agent | model | tokens | cost) in a CSS grid. Text rows render full-width across the same container. Footer aggregate cost spans across the bottom. Dark Parnassus design system, narrow ~280px pane width."

Apply guidance. Spec §2.3 ASCII mockup gives a baseline; design system review may tighten visual specifics.

- [ ] **Step 2: Write failing test**

Edit `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { LogsDivision } from './LogsDivision'
import { LogsContext, type LogsContextValue } from '../../contexts/LogsContext'
import type { LogLine } from '../../../../shared/ipc-contract'

afterEach(cleanup)

function renderWith(lines: LogLine[]) {
  const value: LogsContextValue = {
    lines,
    clear: () => {},
    exportText: () => '',
    copyToClipboard: async () => 0,
    saveToFile: async () => null,
  }
  return render(
    <LogsContext.Provider value={value}>
      <LogsDivision />
    </LogsContext.Provider>,
  )
}

describe('LogsDivision (P5-4 structured rendering)', () => {
  it('renders llm-call rows with agent / model / cost columns', () => {
    renderWith([
      {
        kind: 'llm-call',
        time: '14:32:21',
        agent: 'writer',
        model: 'openai::gpt-5-mini',
        tokens: { prompt: 138, completion: 421 },
        cost: 0.0023,
        durationMs: 1234,
      },
    ])
    expect(screen.getByText('writer')).toBeInTheDocument()
    expect(screen.getByText(/gpt-5-mini/)).toBeInTheDocument()
    expect(screen.getByText('$0.0023')).toBeInTheDocument()
    expect(screen.getByText(/421/)).toBeInTheDocument()
  })

  it('renders text rows as legacy single-line entries', () => {
    renderWith([
      { kind: 'text', time: '14:33:02', level: 'warn', text: 'legacy text log' },
    ])
    expect(screen.getByText('legacy text log')).toBeInTheDocument()
    expect(screen.getByText('warn')).toBeInTheDocument()
  })

  it('renders footer total = sum of visible llm-call costs', () => {
    renderWith([
      {
        kind: 'llm-call',
        time: '14:32:21', agent: 'a', model: 'p::m',
        cost: 0.0023, durationMs: 1, tokens: { prompt: 1, completion: 1 },
      },
      { kind: 'text', time: '14:33:00', level: 'info', text: 'meta' }, // text rows excluded from footer
      {
        kind: 'llm-call',
        time: '14:34:00', agent: 'b', model: 'p::m',
        cost: 0.0145, durationMs: 1,
      },
    ])
    // 0.0023 + 0.0145 = 0.0168
    expect(screen.getByText('$0.0168')).toBeInTheDocument()
    expect(screen.getByText('总计')).toBeInTheDocument()
  })

  it('cost === undefined cell renders em-dash; cost === 0 renders $0.0000', () => {
    renderWith([
      {
        kind: 'llm-call', time: '14:32:00', agent: 'x', model: 'p::m',
        durationMs: 1, // cost absent
      },
      {
        kind: 'llm-call', time: '14:33:00', agent: 'y', model: 'p::m',
        cost: 0, durationMs: 1,
      },
    ])
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('empty state preserved when no lines', () => {
    renderWith([])
    expect(screen.getByText(/活动开始后/)).toBeInTheDocument()
  })
})
```

- [ ] **Step 3: Run test, verify failure**

```bash
pnpm -F desktop test --run LogsDivision
```

Expected: FAIL.

- [ ] **Step 4: Implement LogsDivision with discriminated rendering**

Replace `packages/desktop/renderer/src/components/right-sidebar/LogsDivision.tsx`:

```tsx
import { useLogs } from '../../hooks/use-logs'
import type { LogLine } from '../../../../shared/ipc-contract'

function formatCost(cost: number | undefined): string {
  if (cost === undefined) return '—'
  return '$' + cost.toFixed(4)
}

function LlmCallRow({ line }: { line: Extract<LogLine, { kind: 'llm-call' }> }) {
  const tokens = line.tokens
    ? `${line.tokens.prompt}↑/${line.tokens.completion}↓`
    : '—'
  // Display model as "modelSlug" only (drop providerId prefix for compactness).
  const modelDisplay = line.model.split('::')[1] ?? line.model
  return (
    <div className="rs-log-line rs-log-llm-row" role="row">
      <span className="rs-log-time" role="cell">{line.time}</span>
      <span className="rs-log-agent" role="cell">{line.agent}</span>
      <span className="rs-log-model" role="cell" title={line.model}>{modelDisplay}</span>
      <span className="rs-log-tokens" role="cell">{tokens}</span>
      <span className="rs-log-cost" role="cell">{formatCost(line.cost)}</span>
    </div>
  )
}

function TextRow({ line }: { line: Extract<LogLine, { kind: 'text' }> }) {
  return (
    <div className={`rs-log-line rs-log-text-row rs-log-${line.level}`}>
      <span className="rs-log-time">{line.time}</span>
      <span className="rs-log-level">{line.level}</span>
      <span className="rs-log-text">{line.text}</span>
    </div>
  )
}

export function LogsDivision() {
  const { lines } = useLogs()
  if (lines.length === 0) {
    return (
      <div className="rs-logs rs-logs-empty">
        <p>活动开始后日志会在这里出现</p>
      </div>
    )
  }
  // Footer aggregate: only sum llm-call rows that have a numeric cost.
  const totalCost = lines.reduce((sum, l) => {
    if (l.kind === 'llm-call' && l.cost !== undefined) return sum + l.cost
    return sum
  }, 0)
  // Show footer only when at least one llm-call row is present (otherwise it would always read $0.0000 for pure-text streams).
  const showFooter = lines.some((l) => l.kind === 'llm-call' && l.cost !== undefined)

  return (
    <div className="rs-logs">
      {lines.map((l, i) =>
        l.kind === 'llm-call' ? (
          <LlmCallRow key={i} line={l} />
        ) : (
          <TextRow key={i} line={l} />
        ),
      )}
      {showFooter && (
        <div className="rs-log-footer">
          <span className="rs-log-footer-label">总计</span>
          <span className="rs-log-footer-cost">${totalCost.toFixed(4)}</span>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 5: Add CSS**

Append to `packages/desktop/renderer/src/styles/globals.css`:

```css
/* P5-4 — LogsDivision structured rows */

.rs-log-llm-row {
  display: grid;
  grid-template-columns:
    minmax(58px, max-content)   /* time */
    minmax(56px, max-content)   /* agent */
    minmax(80px, 1fr)           /* model (flex) */
    minmax(72px, max-content)   /* tokens */
    minmax(58px, max-content);  /* cost */
  column-gap: 6px;
  align-items: baseline;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 2px 8px;
  color: var(--text-3);
}

.rs-log-llm-row .rs-log-agent { color: var(--text-2); }
.rs-log-llm-row .rs-log-model { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rs-log-llm-row .rs-log-tokens { color: var(--text-4); }
.rs-log-llm-row .rs-log-cost { color: var(--text-2); text-align: right; }

.rs-log-text-row {
  /* Existing single-line text row layout retained (back-compat). The
   * inherited .rs-log-line styles in the surrounding file handle the
   * basics; only kind-specific overrides go here. */
  padding: 2px 8px;
}

.rs-log-footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 6px 8px;
  border-top: 1px solid var(--border-subtle);
  margin-top: 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
}

.rs-log-footer-cost {
  color: var(--text-1);
}
```

- [ ] **Step 6: Run tests + visual self-check**

```bash
pnpm -F desktop test --run LogsDivision
```

Expected: PASS.

Then self-check via windows-computer-use MCP: launch Parnassus, trigger a chapter run, screenshot the right-sidebar Logs Division. Compare against spec §2.3 ASCII mockup and frontend-design skill guidance. Iterate before commit if mis-aligned.

- [ ] **Step 7: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/LogsDivision.tsx \
        packages/desktop/renderer/src/components/right-sidebar/LogsDivision.test.tsx \
        packages/desktop/renderer/src/styles/globals.css
git commit -m "$(cat <<'EOF'
P5-4 T6: LogsDivision — 5-column llm-call render + footer total

- LogsDivision branches on row.kind. 'llm-call' rows use a 5-column
  CSS grid (time | agent | model | tokens | cost). 'text' rows retain
  legacy single-line layout for back-compat.
- Footer renders aggregate cost over visible llm-call rows (text rows
  excluded). Hidden when no priced llm-call rows present to avoid a
  permanent $0.0000.
- globals.css: .rs-log-llm-row grid + per-cell color tokens + .rs-log-
  footer separator + tabular-nums.
- Tests cover llm-call cell rendering, text-row fallback, footer math
  consistency, undefined/zero cost rules, and empty state.

Visual self-check via windows-computer-use MCP — alignment + dim/bright
hierarchy match Parnassus dark theme tokens.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Message cost chip + TranscriptDivision per-row cost

**Worker recommendation:** main session (me) — UI/TSX. **Invoke `frontend-design:frontend-design` skill BEFORE adding the cost chip** to confirm chip placement / sizing matches token chip rhythm.

**Files:**
- Modify: `packages/desktop/renderer/src/components/canvas/Message.tsx`
- Modify: `packages/desktop/renderer/src/components/canvas/Message.test.tsx`
- Modify: `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx`
- Modify: `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.test.tsx` (may need creation)
- Modify: `packages/desktop/renderer/src/styles/globals.css`

- [ ] **Step 1: Invoke frontend-design skill**

Use `Skill` with `skill: "frontend-design:frontend-design"`, args: "P5-4 cost chip on assistant message bubble + cost chip on right-sidebar transcript row. Position next to existing token chip / time label. 11px tabular-nums, --text-4 muted color. Hover title shows '本次响应费用'. Hidden when undefined; visible $0.0000 when zero."

Apply guidance to CSS in step 7.

- [ ] **Step 2: Write failing test (Message.tsx)**

Add to `packages/desktop/renderer/src/components/canvas/Message.test.tsx`:

```tsx
describe('Message cost chip (P5-4)', () => {
  const baseMsg: ChatMessage = {
    id: 'msg-1',
    role: 'assistant',
    content: 'hello',
    createdAt: '2026-05-28T14:32:21.000Z',
  }

  it('hides chip when cost undefined', () => {
    const { container } = render(<Message msg={baseMsg} />)
    expect(container.querySelector('.msg-cost-chip')).toBeNull()
  })

  it('renders $0.0000 when cost is 0', () => {
    const msg: ChatMessage = { ...baseMsg, cost: 0 }
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('renders 4-decimal display for positive cost', () => {
    const msg: ChatMessage = { ...baseMsg, cost: 0.00234 }
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0023')).toBeInTheDocument()
  })

  it('rounds tiny costs to $0.0000', () => {
    const msg: ChatMessage = { ...baseMsg, cost: 0.000045 }
    render(<Message msg={msg} />)
    expect(screen.getByText('$0.0000')).toBeInTheDocument()
  })

  it('does NOT render cost chip on user messages', () => {
    const msg: ChatMessage = { ...baseMsg, role: 'user', cost: 0.001 }
    const { container } = render(<Message msg={msg} />)
    expect(container.querySelector('.msg-cost-chip')).toBeNull()
  })
})
```

- [ ] **Step 3: Run, verify failure**

```bash
pnpm -F desktop test --run Message
```

Expected: FAIL.

- [ ] **Step 4: Add cost chip to Message.tsx**

Edit `packages/desktop/renderer/src/components/canvas/Message.tsx`. In the assistant render branch (around line 309-313), insert the chip between `msg.error` chip and `time` span:

Before (line 309-311):
```tsx
{msg.aborted && <span className="msg-status msg-status-aborted">⏸ 已中止</span>}
{msg.error && <span className="msg-status msg-status-error">✗ 流式中断: {msg.error}</span>}
{time && <span className="msg-time">{time}</span>}
```

After:
```tsx
{msg.aborted && <span className="msg-status msg-status-aborted">⏸ 已中止</span>}
{msg.error && <span className="msg-status msg-status-error">✗ 流式中断: {msg.error}</span>}
{msg.cost !== undefined && (
  <span
    className="msg-cost-chip"
    title="本次响应费用"
    aria-label={`本次响应费用 ${'$' + msg.cost.toFixed(4)}`}
  >
    ${msg.cost.toFixed(4)}
  </span>
)}
{time && <span className="msg-time">{time}</span>}
```

- [ ] **Step 5: Write failing test for TranscriptDivision cost rendering**

Create or extend `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { TranscriptDivision } from './TranscriptDivision'

afterEach(cleanup)

// Mock useSession to return controlled fixtures
vi.mock('../../hooks/use-session', () => ({
  useSession: vi.fn(),
}))
import { useSession } from '../../hooks/use-session'

describe('TranscriptDivision cost render (P5-4)', () => {
  it('chat view: shows cost chip next to time for assistant messages', () => {
    ;(useSession as any).mockReturnValue({
      session: {
        id: 's', title: 't', bookId: null, scope: 'scratch',
        systemPromptKey: 'scratch-brainstorm',
        createdAt: '', updatedAt: '',
        messages: [
          { id: 'm', role: 'assistant', content: 'hi', createdAt: '2026-05-28T14:32:21.000Z', cost: 0.0023 },
        ],
        events: [],
      },
    })
    render(<TranscriptDivision activeSessionId="s" />)
    expect(screen.getByText('$0.0023')).toBeInTheDocument()
  })

  it('timeline view: shows cost in llm-call event detail', () => {
    ;(useSession as any).mockReturnValue({
      session: {
        id: 's', title: 't', bookId: null, scope: 'scratch',
        systemPromptKey: 'scratch-brainstorm',
        createdAt: '', updatedAt: '',
        messages: [],
        events: [
          {
            id: 'evt', type: 'llm-call', at: '2026-05-28T14:32:21.000Z',
            detail: {
              model: 'openai::gpt-5-mini',
              latencyMs: 1234,
              tokens: { prompt: 138, completion: 421 },
              cost: 0.0023,
            },
          },
        ],
      },
    })
    render(<TranscriptDivision activeSessionId="s" />)
    // Switch to timeline tab
    screen.getByText('时间线').click()
    expect(screen.getByText(/\$0\.0023/)).toBeInTheDocument()
  })

  it('omits cost when undefined (chat view stays clean)', () => {
    ;(useSession as any).mockReturnValue({
      session: {
        messages: [
          { id: 'm', role: 'assistant', content: 'hi', createdAt: '2026-05-28T14:32:21.000Z' /* no cost */ },
        ],
        events: [],
      },
    })
    const { container } = render(<TranscriptDivision activeSessionId="s" />)
    expect(container.querySelector('.rs-chat-cost')).toBeNull()
  })
})
```

- [ ] **Step 6: Implement TranscriptDivision changes**

Edit `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx`:

Update `TranscriptChat` (lines 18-32):

Before:
```tsx
function TranscriptChat({ messages }: { messages: ChatMessage[] }) {
  if (messages.length === 0) {
    return <div className="rs-empty">暂无消息</div>
  }
  return (
    <div className="rs-chat">
      {messages.map((m) => (
        <div key={m.id} className={`rs-chat-msg rs-chat-${m.role}`}>
          <div className="rs-chat-bubble">{m.content}</div>
          <span className="rs-chat-time">{formatTime(m.createdAt)}</span>
        </div>
      ))}
    </div>
  )
}
```

After:
```tsx
function TranscriptChat({ messages }: { messages: ChatMessage[] }) {
  if (messages.length === 0) {
    return <div className="rs-empty">暂无消息</div>
  }
  return (
    <div className="rs-chat">
      {messages.map((m) => (
        <div key={m.id} className={`rs-chat-msg rs-chat-${m.role}`}>
          <div className="rs-chat-bubble">{m.content}</div>
          <span className="rs-chat-meta">
            <span className="rs-chat-time">{formatTime(m.createdAt)}</span>
            {m.role === 'assistant' && m.cost !== undefined && (
              <span className="rs-chat-cost" title="本次响应费用">
                ${m.cost.toFixed(4)}
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  )
}
```

Update `eventDetail` (lines 53-64):

Before:
```ts
function eventDetail(e: SessionEvent): string | undefined {
  if (e.type === 'llm-call' && e.detail) {
    const { model, latencyMs, tokens } = e.detail
    const parts: string[] = []
    if (model) parts.push(model)
    if (latencyMs != null) parts.push(`${(latencyMs / 1000).toFixed(1)}s`)
    if (tokens) parts.push(`${tokens.prompt + tokens.completion} tok`)
    return parts.join(' · ') || undefined
  }
  if (e.type === 'error' && e.detail?.errorMessage) return e.detail.errorMessage
  return undefined
}
```

After:
```ts
function eventDetail(e: SessionEvent): string | undefined {
  if (e.type === 'llm-call' && e.detail) {
    const { model, latencyMs, tokens, cost } = e.detail
    const parts: string[] = []
    if (model) parts.push(model)
    if (latencyMs != null) parts.push(`${(latencyMs / 1000).toFixed(1)}s`)
    if (tokens) parts.push(`${tokens.prompt + tokens.completion} tok`)
    if (cost !== undefined) parts.push(`$${cost.toFixed(4)}`)
    return parts.join(' · ') || undefined
  }
  if (e.type === 'error' && e.detail?.errorMessage) return e.detail.errorMessage
  return undefined
}
```

> Note: TranscriptDivision timeline view consumes `SessionEvent.type === 'llm-call'` (hyphen, persisted log) — NOT `LlmCallEvent.type === 'llm.call'` (dot, MusesEvent bus). They are different event taxonomies (see Opus-noticed #3, spec §10 risk discussion). This consumer reads the persisted form, so cost lands here via `finalizePendingAssistant`'s `llmCallDetail.cost` write — atomic with the ChatMessage.cost write per §3.

- [ ] **Step 7: Add CSS**

Append to `packages/desktop/renderer/src/styles/globals.css`:

```css
/* P5-4 — cost chips on Message + TranscriptChat */

.msg-cost-chip {
  font-size: 11px;
  color: var(--text-4);
  font-variant-numeric: tabular-nums;
  margin-left: 6px;
}

.rs-chat-meta {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
}

.rs-chat-cost {
  font-size: 11px;
  color: var(--text-4);
  font-variant-numeric: tabular-nums;
}
```

- [ ] **Step 8: Run all new tests + visual self-check**

```bash
pnpm -F desktop test --run Message TranscriptDivision
```

Expected: PASS.

Self-check via windows-computer-use MCP — launch Parnassus, send a message to a real model (or use existing session with cost-bearing messages), screenshot Message bubble + TranscriptDivision chat tab + timeline tab. Verify chip placement matches spec §2.1 mockup.

- [ ] **Step 9: Commit**

```bash
git add packages/desktop/renderer/src/components/canvas/Message.tsx \
        packages/desktop/renderer/src/components/canvas/Message.test.tsx \
        packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx \
        packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.test.tsx \
        packages/desktop/renderer/src/styles/globals.css
git commit -m "$(cat <<'EOF'
P5-4 T7: Message cost chip + TranscriptDivision per-row cost

- Message.tsx (assistant role only): cost chip rendered after error
  status chips, before time label. Hidden when cost === undefined.
  0 renders $0.0000. 4-decimal format, var(--text-4), 11px, tabular-
  nums. Hover title "本次响应费用".
- TranscriptDivision.tsx:
  - Chat view: wraps time in rs-chat-meta and appends cost chip for
    assistant messages with defined cost.
  - Timeline view: eventDetail() includes cost in the joined detail
    string for 'llm-call' SessionEvents.
- globals.css: .msg-cost-chip + .rs-chat-cost + .rs-chat-meta tokens.

Note: TranscriptDivision timeline reads SessionEvent (persisted log,
type='llm-call') NOT LlmCallEvent (bus, type='llm.call'). Different
taxonomies; cost lands in both atomically via finalizePending-
Assistant.

Visual self-check via windows-computer-use MCP — chip alignment
matches token chip rhythm.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Integration + gated live test

**Worker recommendation:** Codex — gated live test scaffolding + env-var gating.

**Files:**
- New: `packages/desktop/main/ipc/p5-4-cost-live.test.ts`

- [ ] **Step 1: Discover env-gate convention used by P5-1 / P5-6 live tests**

```bash
grep -rn "skipUnless\|process.env.PI_AI\|process.env.RUN_LIVE" packages/ | head -20
```

Identify the convention. Probable patterns:
- `it.skipIf(!process.env.PI_AI_KEY)(...)` — vitest `skipIf` modifier
- `const RUN_LIVE = !!process.env.RUN_LIVE_TESTS`
- `process.env.PI_AI_OPENAI_KEY` etc.

Adopt whichever convention pre-existing live tests in this repo use. If no convention exists, default to `process.env.RUN_LIVE_TESTS === '1' && process.env.PI_AI_OPENAI_KEY`.

- [ ] **Step 2: Create the live test file**

Create `packages/desktop/main/ipc/p5-4-cost-live.test.ts`:

```ts
/**
 * P5-4 T8 — gated live test
 *
 * Calls a REAL pi-ai backend to confirm that usage.cost.total round-
 * trips through pi-runner → AgentRuntime.stream → session-handlers
 * runStreamingChatTurn → finalizePendingAssistant → ChatMessage.cost.
 *
 * Skipped by default. Requires env gates:
 *   - RUN_LIVE_TESTS=1
 *   - PI_AI_OPENAI_KEY=<sk-...>
 *
 * Budget: target gpt-4o-mini @ low max_tokens. Cap budget ≤ $0.001/run.
 */
import { describe, it, expect } from 'vitest'

const RUN_LIVE =
  process.env.RUN_LIVE_TESTS === '1' && !!process.env.PI_AI_OPENAI_KEY

describe('P5-4 live cost round-trip', () => {
  it.skipIf(!RUN_LIVE)('persists real usage.cost.total to ChatMessage.cost', async () => {
    // Setup: real session-store with temp dir; real pi-runner; real
    // AgentRuntime.stream. Use whichever setup helpers other live tests
    // in this repo expose. If none, manually wire as below.
    const tempDir = await makeTempBookDir()
    const store = makeRealSessionStore(tempDir)
    const sessionId = await store.create({
      scope: 'scratch',
      systemPromptKey: 'scratch-brainstorm',
    })

    // Create a runtime against real OpenAI through pi-ai.
    const runtime = makePiAiRuntime({
      providerId: 'openai',
      modelSlug: 'gpt-4o-mini',
      maxTokens: 16,
    })

    // Drive the streaming chat turn end-to-end.
    await runStreamingChatTurn({
      runtime,
      store,
      sessionId,
      userText: 'Reply with one short word.',
    })

    const persisted = store.read(sessionId, 'scratch')
    const assistant = persisted.messages.find((m) => m.role === 'assistant')!

    expect(assistant.cost).toBeDefined()
    expect(assistant.cost!).toBeGreaterThan(0)
    expect(assistant.cost!).toBeLessThan(0.001)  // budget cap

    // Cross-write consistency.
    const llmEvent = persisted.events.find((e) => e.type === 'llm-call')!
    expect(llmEvent.detail?.cost).toBe(assistant.cost)
  }, { timeout: 30_000 })
})
```

> Worker: helpers (`makeTempBookDir`, `makeRealSessionStore`, `makePiAiRuntime`, `runStreamingChatTurn`) likely exist as named exports from other test files / utilities. **Reuse** them; **do not** invent new ones. If none exist, create minimal stubs in this same test file (not exported elsewhere) and note the deviation in the commit message.

- [ ] **Step 3: Run test with gates OFF**

```bash
pnpm -F desktop test --run p5-4-cost-live
```

Expected: 1 test, 1 skipped. No errors. (Confirms gate logic works in CI without env.)

- [ ] **Step 4: Run test with gates ON (locally, optional)**

If user wants to verify live: set env and run:
```bash
RUN_LIVE_TESTS=1 PI_AI_OPENAI_KEY=sk-xxx pnpm -F desktop test --run p5-4-cost-live
```

Expected: PASS with real cost in (0, 0.001). If FAIL, surface for user; do NOT modify the test to mask a real issue.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/p5-4-cost-live.test.ts
git commit -m "$(cat <<'EOF'
P5-4 T8: gated live test — usage.cost.total round-trip

New env-gated integration test (skipped by default; requires
RUN_LIVE_TESTS=1 + PI_AI_OPENAI_KEY). Confirms real pi-ai cost flows
through pi-runner → AgentRuntime.stream → session-handlers →
finalizePendingAssistant → ChatMessage.cost AND
SessionEvent.detail.cost atomically.

Budget cap: < $0.001 per run (gpt-4o-mini, max_tokens: 16).

Worker reused existing real-runtime helpers if available; otherwise
inline-stubbed (see test file comments).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: Master spec errata + omo-adapter sweep + full grep gate

**Worker recommendation:** agy (mechanical sweep) + Opus DRB.

**Files:**
- Modify: `docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md`
- Modify: `packages/omo-adapter/**` (only if grep finds `costUsd` references)

- [ ] **Step 1: Patch master spec P5-4 row errata**

Read `docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md`. Find the P5-4 row (it'll have a description starting with "Cost tracking adoption" and likely the phrase "Drop writing-core's manual cost approximation table").

Apply diff:

Before (representative line):
```
| **P5-4** | Cost tracking adoption | … Drop writing-core's manual cost approximation table. | …
```

After:
```
| **P5-4** | Cost tracking adoption | … writing-core's `token-cumulator` ledger (`.swarm/cost.json`) is retained — it already consumes `LlmCallEvent.cost`; no `token × price` approximation table existed to drop. | …
```

If the master spec has a "§1 errata" footnote section, append:

```
> **Errata (P5-4 land, 2026-05-28)**: an earlier phrasing of the P5-4
> row implied writing-core held a "manual cost approximation table"
> that needed dropping. There was no such table; `token-cumulator.ts`
> is a passive ledger consuming `LlmCallEvent.cost` upstream. Retained
> as the disk visibility artifact (`<root>/.swarm/cost.json`).
```

- [ ] **Step 2: Sweep omo-adapter for costUsd references**

```bash
grep -rn "costUsd" packages/omo-adapter/ --include='*.ts' --include='*.tsx'
```

If zero output: skip step 3.

If hits found: replace each `costUsd` with `cost` in non-test code; verify test fixtures align with the LlmCallEvent / ChatMessage shape (no `costUsd` field).

- [ ] **Step 3: Run full repo grep gate**

```bash
grep -rn "costUsd" packages/ --include='*.ts' --include='*.tsx'
```

Expected: **zero output**. If anything matches, hunt it down before commit.

If a comment / docblock legitimately references "the dropped `costUsd` field" for historical clarity, that's also a hit — replace with prose like "the unified cost field" so the grep gate stays zero.

- [ ] **Step 4: Run full test suite + typecheck repo-wide**

```bash
pnpm -r typecheck
pnpm test --run
```

Expected: typecheck zero errors. Tests all PASS (except the known pre-existing P4-3 `prompt-store.test.ts` failure, which is unrelated; see handoff `20260528T014000+0800`).

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md \
        packages/omo-adapter/  # only if step 2 had hits
git commit -m "$(cat <<'EOF'
P5-4 T9: master spec errata + omo-adapter sweep + repo-wide grep gate

- Master spec P5-4 row clarified: token-cumulator was always a ledger,
  not an approximation. Errata footnote added.
- omo-adapter swept for costUsd; replaced as needed (see git diff for
  hit list).
- Full-repo grep gate at completion:
    grep -rn "costUsd" packages/ --include='*.ts' --include='*.tsx'
  returns zero. Unified cost field is the only cost source.

P5-4 sub-project complete. Sub-project ships:
  T1: drop costUsd alias + 3 consumers
  T2: chat-side cost persistence audit + 4 regression tests
  T3: renderer state rename + costByPhase via event.stage
  T4: pipeline UI prop rename + ProgressSection per-phase cost
  T5: LogLine discriminated union + LogsContext llm-call subscription
  T6: LogsDivision 5-column grid + footer total
  T7: Message cost chip + TranscriptDivision per-row cost
  T8: gated live test
  T9: master spec errata + omo-adapter sweep + zero-output grep gate

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 6: Final ship verification**

```bash
git log --oneline feat/gui-rewrite..p5-4-cost-tracking
git status --short
```

Expected: 9 commits (T1-T9) ahead of `feat/gui-rewrite`, working tree clean.

- [ ] **Step 7: Cross-commit dual DRB**

After all 9 task commits land, dispatch two parallel review agents (per CLAUDE.md "review 偏好 dual-source"):

```
[parallel]
Agent({
  description: "Codex DRB review P5-4 cross-commit",
  subagent_type: "general-purpose",
  prompt: "Use codex-collab review to audit the 9 commits T1-T9 on branch p5-4-cost-tracking against spec docs/superpowers/specs/2026-05-28-p5-4-cost-tracking-design.md (commit e20f4bc). Focus: (1) cost data atomicity at finalizePendingAssistant, (2) event.stage usage not s.phase, (3) zero costUsd remnants, (4) discriminated union completeness, (5) UI a11y."
})

Agent({
  description: "Opus DRB review P5-4 cross-commit",
  subagent_type: "general-purpose",
  model: "opus",
  prompt: "Read GEMINI.md first. Review the 9 commits T1-T9 on p5-4-cost-tracking branch vs spec docs/superpowers/specs/2026-05-28-p5-4-cost-tracking-design.md (e20f4bc). Look for: schema regressions, race conditions, UI inconsistencies, missed costUsd refs, test coverage gaps."
})
```

Reconcile findings; fix any high-severity issue; cycle DRB if needed until both reviewers PASS.

---

## Self-Review

### Spec coverage check

Each spec section mapped to plan tasks:

| Spec § | Topic | Plan Task |
|---|---|---|
| §1 Context (7 gaps) | Gap 1 (ChatMessage.cost) | T2 (already done by P5-1 — audit) |
| | Gap 2 (session-handlers spread) | T2 (already done by P5-3 — audit) |
| | Gap 3 (LogsDivision text-only) | T5 + T6 |
| | Gap 4 (TranscriptDivision no cost) | T7 |
| | Gap 5 (Message no cost chip) | T7 |
| | Gap 6 (RunState.costByPhase) | T3 |
| | Gap 7 (LlmCallEvent.costUsd alias) | T1 |
| §2.1 Message cost chip | UI mockup | T7 |
| §2.2 Transcript per-msg | UI mockup | T7 |
| §2.3 LogsDivision grid | UI mockup | T6 |
| §2.4 PipelineRunDrawer | UI mockup | T4 |
| §2.5 OOS list | n/a | observed |
| §2.6 Token consistency | CSS tokens | T4 + T6 + T7 CSS |
| §3 Architecture | Single source of truth | T1 + T2 contracts |
| §4.1 ChatMessage.cost | schema | T2 (no-op, audit) |
| §4.2 SessionEvent unchanged | schema | T2 (audit) |
| §4.3 LlmCallEvent costUsd drop | schema | T1 (subagent.ts skip noted) |
| §4.4 RunState | hook | T3 (uses event.stage) |
| §4.5 LogLine union | type | T5 |
| §5.1 finalizePendingAssistant | runtime | T2 audit |
| §6.1 Master spec errata | docs | T9 |
| §6.2 costUsd full removal | sweep | T1 (4 files) + T3 + T4 + T9 (gate) |
| §6.3 Backward-compat | tests | T2 legacy load test |
| §6.4 token-cumulator retained | docs | T1 codified |
| §7 File list | scope | distributed |
| §8.1 Unit tests | tests | per-task |
| §8.2 Backward-compat | tests | T2 |
| §8.3 Gated live | tests | T8 |
| §8.4 CI grep gate split | gate | T1 narrow + T9 full |
| §8.5 User smoke | manual | self-check + dual DRB |
| §9 Commit sequence | structure | mirrored T1-T9 |
| §10 Risks | mitigations | embedded per-task |
| §11 OOS | scope | preserved |

**Gap**: spec §4.3 mentions `subagent.ts` schema file that doesn't exist in src/ — plan T1 skips this and notes the reason. Acceptable per Opus DRB on spec review.

**Gap**: spec §7 missed `packages/desktop/main/ipc/pipeline-handlers.ts:823` — plan T1 includes it. Acceptable mitigation (real-world spec drift; plan catches it).

### Placeholder scan

No TBD / TODO / "similar to" / "appropriate error handling" — all steps have concrete code and verifiable expected outputs.

### Type consistency check

- `RunState.cost` (T3) ↔ `PipelineCounters cost` prop (T4) ✓
- `RunState.costByPhase: Partial<Record<PipelinePhase, number>>` (T3) ↔ `ProgressSection costByPhase: Partial<Record<string, number>>` (T4) — relaxed-string on UI side because phases passed in are already string-typed by drawer. ✓ acceptable widening at component boundary.
- `LogLine.kind: 'text' | 'llm-call'` (T5) consumed identically in `LogsDivision` (T6) + `formatLogsForExport` (T5) ✓
- `ChatMessage.cost?: number` (T2 comment update) ↔ `Message msg.cost` (T7) ↔ `TranscriptChat m.cost` (T7) ↔ `SessionEvent.detail.cost` (T2 audit) ✓

### Race / atomicity check

- Phase race elimination: T3 reads `event.stage` (required field per LlmCallEventSchema at events.ts:44). Race-free by construction. ✓
- Chat cost atomic write: P5-3 `finalizePendingAssistant` does a single `mutateSession` transaction that writes both `ChatMessage.cost` AND pushes the `SessionEvent` with `detail.cost`. T2 adds the consistency assertion test that codifies this invariant. ✓
- Streaming-delta cost leak: T2 integration test asserts no cost in mid-stream events; only the done frame carries it. ✓

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-05-28-p5-4-cost-tracking.md`.**

Two execution options:

1. **Subagent-Driven (recommended)** — main session dispatches a fresh subagent per task (matching worker routing notes per task), reviews diff between tasks, fast iteration. Dual DRB at T9.

2. **Inline Execution** — execute tasks in the current session using `superpowers:executing-plans`, batched with checkpoints for review.

**Which approach?**
