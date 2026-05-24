# Parnassus P1 — Foundation + Single-Shot Full Pipeline · Design Spec

> **Status**: brainstormed 2026-05-24, awaiting user review.
> **Branch target**: `feat/gui-rewrite` (continues from Parnassus v1 shell).
> **Successor sub-projects** (out of scope, deferred): P2 = brainstorm→commit + chat-context flows into planner; P3 = approval-gate UIs + Auditor report + revise mode UI.

## Context

Parnassus v1 shipped a complete UI shell ([packages/desktop/](packages/desktop/)) wired to mock data and a `MockSubagentClient`. The shell is faithful to the Claude-Design handoff but currently does no real work — no LLM is called, no book is opened, no chapter is written or saved.

P1 turns that shell into a **first usable end-to-end flow**: a writer can configure a provider, open or create a book, click a single button, and watch Pipeline run from `idle` through to a completed chapter saved on disk — with every gate auto-approved. Approval-gate UIs are intentionally absent in P1 (P3 territory); the goal here is verifying the seam between renderer ⇄ main ⇄ writing-core works end-to-end with a real LLM.

The cost-benefit case for this scope: P1 is mechanical wiring work with no design unknowns — Pipeline, SubagentClient, EventBus, SnapshotStore, ArchiveStore, RouterConfig already exist and are tested. We're stitching them behind IPC and dressing them in the existing UI shell. P2/P3 require new design work (brainstorm-context schema, approval-gate UX) — better to ship P1 first to validate the seam, then design P2/P3 with real usage feedback.

---

## Goals & non-goals

**Goals**
1. Configure one or more LLM provider profiles (OpenAI-compatible); pick the active one.
2. Open an existing book (a directory containing `.swarm/`) or create a new book (init `.swarm/` in a chosen folder, capturing title + genre + premise to feed Architect).
3. From the canvas util-bar, trigger a full pipeline run for a chapter — auto-approve every gate **except `revise`**, save resulting chapter text to disk.
4. **One interactive gate**: after `audit` completes, the run pauses and the drawer presents the audit issues + a `[跳过] / [运行 Revise]` choice. Skip = approve as-is. Run = revise once with a default mode then approve.
5. Watch the run live: a drawer shows current phase, cumulative token/cost, and a tail of the gate events.
6. Files and Editor right-sidebar divisions reflect the new chapter once it lands.
7. Window restore-on-relaunch: theme, window bounds, active book, active provider all persist.
8. **A11y polish pass** (zero visual impact): add accessible names to all icon-only buttons that currently fail Lighthouse `aria-command-name`, label the composer textarea, give every form input a `name`.

**Non-goals (deferred)**
- Approval / reject UI for any pipeline gate (P3).
- Chat → planner context flow (P2).
- Slash commands mapping to Pipeline operations (P3).
- Editor save / autosave / inline editing (P3, requires diff persistence).
- Auditor report viewer / revise mode chooser (P3).
- Real diff division (P3).
- Per-agent / per-chapter routing UI (P3 — Muses Router already supports it; just no UI yet).
- Color-contrast token rework (separate design effort).
- Multi-book switching in one session (one book at a time in P1; tabs already exist but represent sessions within the book).
- Skills / MCP / Permissions menus' actual behaviour (still display-only).

---

## Architecture

### Package layout

P1 adds files inside two existing packages — `@muses/writing-core` and `@muses/desktop` — and does not introduce new workspace packages.

```
packages/writing-core/src/llm/
  openai-like-client.ts            NEW — HTTP LLMClient impl for OpenAI Chat Completions
  openai-like-client.test.ts       NEW — fetch-mocked unit tests

packages/desktop/
  shared/
    ipc-contract.ts                AMEND — add provider:* / book:* / pipeline:begin-* channels + event types
  main/
    pipeline-host.ts               AMEND — own per-book Pipeline instance; swap MockSubagentClient → StandaloneSubagentClient(OpenAILikeClient)
    pipeline-host.test.ts          NEW — integration test the full-run orchestrator with MockSubagentClient
    providers/
      provider-store.ts            NEW — electron-store backed CRUD over ProviderProfile[]
      openai-like-provider-factory.ts  NEW — converts a ProviderProfile into a configured OpenAILikeClient
    book/
      book-manager.ts              NEW — open/create/switch book; instantiates per-book Pipeline + Stores
      book-store.ts                NEW — electron-store backed CRUD over BookSummary[] (recent books)
    ipc/
      provider-handlers.ts         NEW — wires provider:* channels
      book-handlers.ts             NEW — wires book:* channels
      pipeline-handlers.ts         AMEND — implement pipeline:status (real) + pipeline:begin-chapter-full-run + pipeline:abort
    stores/
      settings-store.ts            AMEND — encrypt API keys at rest via electron's safeStorage
  preload/
    index.ts                       AMEND — expose new channels (provider/book/pipeline)
  renderer/src/
    types/global.d.ts              AMEND — match preload surface
    hooks/
      use-providers.ts             NEW
      use-book.ts                  NEW
      use-begin-chapter.ts         NEW
      use-pipeline-status.ts       NEW (replaces use-pipeline.ts; richer data)
      use-theme.ts                 (unchanged)
      use-tabs.ts                  (unchanged)
    components/
      empty-state/
        NoBookEmptyState.tsx       NEW — rendered by CanvasView when no book is open
      titlebar/
        AppTitleBar.tsx            AMEND — insert <ProviderBadge />
        ProviderBadge.tsx          NEW — opens SettingsModal; shows "未配置" or active label
      settings/
        SettingsModal.tsx          NEW — modal wrapper; Tabs: Providers / About
        ProviderList.tsx           NEW
        ProviderForm.tsx           NEW
      book/
        BookPickerModal.tsx        NEW — recent + open folder + new book
        NewBookWizard.tsx          NEW — location + title → init .swarm/
      canvas/
        CanvasView.tsx             AMEND — no-book branch → <NoBookEmptyState />
        CanvasUtilityBar.tsx       AMEND — real phase chip; insert <BeginChapterButton />
        BeginChapterButton.tsx     NEW — chapter# + tag picker → invoke begin-chapter-full-run
        PipelineRunDrawer.tsx      NEW — overlay during a run; phase / tokens / cost / abort
      status/
        PipelinePhaseChip.tsx      NEW — used inside CanvasUtilityBar
```

### Core data flow

> Verified against state machine [packages/writing-contracts/src/pipeline.ts:83-148](packages/writing-contracts/src/pipeline.ts) and Pipeline method bodies [packages/writing-core/src/pipeline/pipeline.ts:512-788](packages/writing-core/src/pipeline/pipeline.ts). Earlier draft of this spec misread the state machine (Codex review 2026-05-24 caught it); the corrected order below is `extract → reconcile → audit → approve`, with `approve()` requiring both `pendingProposal` (from reconcile) and `pendingAudit` (from audit). All agent input shapes cited inline are verified against the corresponding `*Input` interfaces.

```
USER CLICK "开始本章 N, <tag>"
  │
  ▼
Renderer · BeginChapterButton ──ipc:invoke──▶ Main · pipeline:begin-chapter-full-run
                                                │
                                                ▼
                                       BookManager.currentPipeline
                                                │
                            ┌──── runtimeState.bookBible empty? ────────┐
                            │ YES (new book, never architected)         │ NO
                            ▼                                           │
              pipeline.createBook({                                     │
                bookTitle:        bookSummary.bookTitle,                │
                genre:            bookSummary.genre,                    │
                platform:         bookSummary.platform,                 │
                targetChapters:   bookSummary.targetChapters,           │
                chapterWordCount: bookSummary.chapterWordCount,         │
                brief:            bookSummary.brief,  ← ArchitectInput  │
              })                                                        │
              → emits proposal.lifecycle (book-bible created)           │
              → DOES NOT transition state machine (stays at 'idle')     │
              pipeline.approveBookBible() [AUTO]                        │
              → applies architect output to runtimeState                │
              → still no state transition                               │
                            │                                           │
                            └────────────┬───────────────────────────────┘
                                         ▼
            pipeline.beginChapter(N, tag)              ← sets chapter+cache only; NO state transition
                                                          (pipeline.ts:165-184). plan() does the transition.
            pipeline.plan({                            [idle → awaiting_plan → planning → awaiting_plan_review (auto)]
              chapterNumber: N,                             ← StandaloneSubagentClient
              previousChapterExcerpt?: …                       wraps OpenAILikeClient
              recentSummaries?: …                              wraps fetch(provider)
              userContext?: …
            })  → plannerOutput: PlannerOutput = { frontmatter, body, rawResponse }
            pipeline.approvePlanMemo() [AUTO]          [→ awaiting_compose]
            pipeline.compose({                         [→ composing → awaiting_write (auto)]
              plan: plannerOutput,                          ← whole PlannerOutput; ComposerInput.plan is PlannerOutput
              runtimeState: pipeline.runtimeState()
              // styleBaseline / styleAnchors are wired by Pipeline.compose itself
            })  → composerOutput
            pipeline.write({                           [→ writing → awaiting_review (auto)]
              context: composerOutput,                      ↑
              memo: plannerOutput.body,                ════════════════════════════
              targetWords: chapterWordCount            THE BIG GATE 'awaiting_review'.
            })  → writerOutput: { chapterTitle,       From here orchestrator must
                                  chapterText, … }    explicitly invoke each next
                                                       stage; pipeline never auto-
                                                       chains past write.
                                                       ════════════════════════════
            pipeline.extract({                         [→ extracting → awaiting_reconcile (auto)]
              chapterNumber: N,
              chapterTitle:  writerOutput.chapterTitle,
              chapterText:   writerOutput.chapterText
            })  → extractorOutput
            pipeline.reconcile({                       [→ reconciling → awaiting_audit (auto)]
              chapterNumber: N,
              candidates:    extractorOutput,
              currentTruth:  pipeline.runtimeState()
            })                                          ← reconcile() stores pendingProposal
            pipeline.audit({                           [→ auditing → awaiting_decisions (auto)]
              chapterNumber: N,
              chapterTitle:  writerOutput.chapterTitle,
              chapterText:   writerOutput.chapterText,
              memo:          plannerOutput.body,         ← .body is the memo (no .memo field)
              currentTruth:  pipeline.runtimeState(),
              profile:       'full',
              chapterTag:    tag
            })                                          ← audit() stores pendingAudit
                                          │
              emit 'event:revise-gate-pending' ──▶ drawer shows audit summary + [跳过] / [运行 Revise]
                                          │
              ┌───────────────────────────┴──────────────────────────────────────┐
              │ user clicks [跳过]                          │ user clicks [运行 Revise]
              ▼                                              ▼
   pipeline.approve() [AUTO]                pipeline.revise({                  [awaiting_decisions
   [awaiting_decisions → applying →           mode: 'instruct',                  → awaiting_revise
    completed (auto)]                          instruction: 'address audit       → revising
   ← requires pendingProposal +                 issues',                         → awaiting_review (auto)]
     pendingAudit, both present from           chapterText:   writerOutput.chapterText,
     reconcile() + audit() above               chapterNumber: N,
                                              chapterTitle:  writerOutput.chapterTitle
                                            })
                                            ← revise() CLEARS pendingProposal + pendingAudit AND
                                              replaces internal latestChapterText. So orchestrator
                                              MUST re-run extract → reconcile → audit before
                                              approve() can fire again. Cost: ~3 additional LLM calls.
                                            //
                                            // Re-derive proposal + audit for the revised text:
                                            const revisedText = reviserOutput.revisedText;
                                            pipeline.extract({
                                              chapterNumber: N,
                                              chapterTitle:  writerOutput.chapterTitle,
                                              chapterText:   revisedText
                                            })
                                            pipeline.reconcile({
                                              chapterNumber: N,
                                              candidates:    newExtractorOutput,
                                              currentTruth:  pipeline.runtimeState()
                                            })
                                            pipeline.audit({…same shape; chapterText=revisedText,
                                                            memo=plannerOutput.body})
                                            ← second audit is auto-approved in P1 (no second gate;
                                              one revise round per run only — recursive revise
                                              postponed to P3)
                                            pipeline.approve() [AUTO]
              └───────────────────────────┬──────────────────────────────────────┘
                                          ▼
                                pipeline.phase() === 'completed'
                                          │
                                  Q1 consolidation check
                                          │
       ── runtimeState.summaries.filter(s => s.kind === 'chapter').length ≥ 10 ? ──┐
       │ NO                                                                        │ YES
       ▼                                                                           ▼
   (skip consolidate)            const unconsolidated = pipeline.runtimeState()
                                   .summaries
                                   .filter(s => s.kind === 'chapter')         ← discriminator from
                                   .sort((a,b) => a.chapter - b.chapter);       state.ts:80,93
                                 // Sliding-window scan for FIRST contiguous 10-window
                                 const window = findFirstContiguousWindow(unconsolidated, 10);
                                 if (window) {
                                   pipeline.consolidate({
                                     rangeStart:   window[0].chapter,
                                     rangeEnd:     window[9].chapter,
                                     summaries:    window,
                                     currentTruth: pipeline.runtimeState()
                                   });
                                   pipeline.approveConsolidation() [AUTO]
                                 } else {
                                   // No contiguous 10-window. Emit log; later
                                   // chapters may fill the gap.
                                 }
                                          │
       └──────────────────────────────────┴───────────────────────────────────────┘
                                          ▼
                                 emit 'event:run-completed'
                                          │
                  EventBus emits per stage ──▶ event-bridge ──▶ webContents.send
                                          │
                                          ▼
                                 Renderer · PipelineRunDrawer
                                 (live phase chip + token/cost + log tail + revise gate panel)
                                          │
                                          ▼
                                 emit 'run-completed' → drawer auto-dismisses,
                                 Editor jumps to the new chapter,
                                 Files division refreshes
```

> **Q1 RESOLVED**: `Pipeline.consolidate()` is gated to phase `idle` / `completed` ([packages/writing-core/src/pipeline/pipeline.ts:120, 847-854](packages/writing-core/src/pipeline/pipeline.ts)), so it CAN'T fire mid-chapter. P1 attaches it to the **end** of each chapter run — phase has just transitioned to `completed`, so it's legal — with a **buffer-10 policy**:
>
> - After every successful chapter run, count `runtimeState.summaries` entries with `kind === 'chapter'` (i.e., individual chapter summaries that have not yet been folded into a consolidated block — discriminator at [packages/writing-contracts/src/state.ts:80,93](packages/writing-contracts/src/state.ts)). Critical: consolidated entries also carry a `chapter` field (= range end), so `'chapter' in s` is NOT a valid discriminator — must use the `kind` field.
> - If count ≥ 10 → **sliding-window scan for the FIRST contiguous 10-chapter window** (not `slice(0,10)`). Sort unconsolidated by `chapter`; for `i = 0..count-10`, accept the window when `chapter[i+9] - chapter[i] === 9`. The consolidator's coverage check ([packages/writing-agents/src/consolidator.ts:48-57](packages/writing-agents/src/consolidator.ts)) throws if any chapter in `[rangeStart..rangeEnd]` is missing — the sliding-window scan guarantees no missing chapters.
>   - **Window found** → call `pipeline.consolidate({ rangeStart: window[0].chapter, rangeEnd: window[9].chapter, summaries: window, currentTruth })` → auto-approve via `approveConsolidation()`.
>   - **No contiguous 10-window anywhere** (rare; only with sparse history from heavy `muses_import_chapter`/`muses_skip_planning` use) → skip, emit a Logs line "consolidate skipped: no contiguous 10-window in unconsolidated summaries". Not permanent — later contiguous chapters extend a run until a window appears.
> - If count < 10 → skip; consolidate fires next time the threshold is crossed.
>
> Effect: the rolling memory keeps at most ~10 individual chapter summaries plus N consolidated blocks. Power-user manual `Consolidate` UI (custom range, custom volume title) is P3 territory; P1 always picks the first contiguous 10-window from the sliding scan and never passes an explicit `volumeTitle`.
>
> **Q2 RESOLVED**: Revise is the one interactive gate in P1. After `audit()` lands the state machine at `awaiting_decisions` ([pipeline.ts:601](packages/writing-core/src/pipeline/pipeline.ts)), the orchestrator emits `event:revise-gate-pending` and pauses. Then:
> - **`[跳过]`**: orchestrator calls `pipeline.approve()` directly. `approve()` requires both `pendingProposal` and `pendingAudit` ([pipeline.ts:681-685](packages/writing-core/src/pipeline/pipeline.ts)) — both are present (reconcile + audit set them above). Transitions `awaiting_decisions → applying → completed`. Legal per ALLOWED_TRANSITIONS at [pipeline.ts:116,122](packages/writing-contracts/src/pipeline.ts).
> - **`[运行 Revise]`**: orchestrator calls `pipeline.revise({mode:'instruct', instruction, chapterText, chapterNumber, chapterTitle})`. `revise()` clears `pendingProposal` + `pendingAudit` + `latestExtractorCandidates` ([pipeline.ts:668-671](packages/writing-core/src/pipeline/pipeline.ts)) and transitions back to `awaiting_review`. Because `approve()` needs both pending fields, the orchestrator **must** re-run `extract → reconcile → audit` to regenerate them before calling `approve()`. This is ~3 extra LLM calls per revise. The "no-op revise to satisfy transition" approach in earlier drafts was wrong: `awaiting_revise → revising → awaiting_review` is the only path out, and `approve()` from `awaiting_review` is not in ALLOWED_TRANSITIONS.
>
> The second audit (after re-extract/re-reconcile) is auto-approved in P1 — no recursive revise gate, the user gets one round of revise per run. Recursive revise UI is P3.

### Key design choices

1. **One Pipeline instance per book.** Switching books destroys the old `Pipeline` and constructs a new one with that book's `SnapshotStore` / `ArchiveStore` / `Bus`. No multi-book Pipeline juggling in P1 (simplifies state). The renderer's session tabs are per-book chats, not per-book pipelines — opening a different book in the same session swaps the active Pipeline.

2. **Single OpenAI-compatible protocol.** `OpenAILikeClient` speaks the OpenAI `/v1/chat/completions` shape with `Authorization: Bearer <apiKey>`. Coverage by URL swap: OpenAI direct, Anthropic via Anthropic's own OpenAI-compatible endpoint (Beta) or via a local LiteLLM proxy, DeepSeek, OpenRouter, Together, Groq, OmO-hosted backends. **No native Anthropic / Gemini client in P1.** Users wanting those plug via a proxy.

3. **`begin-chapter-full-run` is a main-process orchestrator, not 19 RPC round-trips.** Renderer fires one IPC and observes events. Reasons: (a) the failure model is the pipeline's, not the UI's; (b) atomicity — partial-failure cleanup happens in one place; (c) avoids 8+ IPC round-trips per chapter for state that's local to main.

4. **Auto-approve gates emit explicit events** (`event:gate-auto-approved`) so users can see "planner memo auto-approved" in Logs division — this matters because in P2/P3 these become real human approvals; we want the user to mentally rehearse "this is where I'd intervene later."

5. **Provider API keys encrypted at rest.** Use Electron's `safeStorage` API (OS keychain on macOS, libsecret on Linux, DPAPI on Windows). `electron-store` holds only the encrypted blob.

6. **No per-agent routing UI in P1.** Underlying `RouterConfig` is fully wired and respected by `StandaloneSubagentClient`. The active provider's `defaultModel` is used for every agent. Power users can hand-edit a future config file; UI for routing is P3.

7. **Orchestrator owns agent-input plumbing.** Pipeline methods take `unknown` input and forward to the underlying agent. The agent input shapes are not generic — each is a strict interface. The full-run orchestrator must carry intermediate outputs forward and not reach for fields that don't exist:
   - `plan()` returns `PlannerOutput = { frontmatter: {chapter, goal, isGoldenOpening, chapterTag?, threadRefs}, body, rawResponse }` ([packages/writing-agents/src/planner.ts:22-31](packages/writing-agents/src/planner.ts)). There is no `plannerOutput.memo` and no `plannerOutput.plan` — those names appeared in earlier drafts and were wrong. The memo text IS `plannerOutput.body`. Feed the **whole `plannerOutput`** into `compose()`'s `plan` field (ComposerInput.plan is typed as `PlannerOutput`). Feed `plannerOutput.body` into `write().memo` and `audit().memo`.
   - `compose()` returns `composerOutput` → feed `.context` into `write()`.
   - `write()` returns `WriterOutput = { chapterTitle, chapterText, rawResponse }` → keep `.chapterTitle` / `.chapterText` for `extract()`, `audit()`, `revise()`.
   - `extract()` returns `extractorOutput` → feed `.candidates` into `reconcile()`.
   - **Every** `extract()` and `reconcile()` call requires `chapterNumber` ([ExtractorInput](packages/writing-agents/src/extractor.ts:12-16), [ReconcilerInput](packages/writing-agents/src/reconciler.ts:21-25)). Pipeline does not auto-inject the current chapter; orchestrator passes it explicitly.
   - Re-read `pipeline.runtimeState()` between stages — earlier reconciles mutate it.
   - The orchestrator is the single place that knows the cross-agent data shape — agents are independent and Pipeline does not synthesize this for the caller.

8. **BookManager must instantiate `FileSystemSnapshotStore`** ([packages/writing-core/src/snapshot/fs-snapshot-store.ts](packages/writing-core/src/snapshot/fs-snapshot-store.ts)) and `FileSystemArchiveStore` ([packages/writing-core/src/archive/fs-archive-store.ts:104](packages/writing-core/src/archive/fs-archive-store.ts)), not the generic in-memory interfaces. Only the FS implementations write `<bookRoot>/.swarm/chapters/NNNN/text.md` (fs-snapshot-store.ts:38-40,62-66,140-142) and the archive trees. The Pipeline's `snapshotStore` / `archiveStore` constructor args are typed as interfaces, so this is a wiring choice in BookManager, not a type-system enforcement.

---

## IPC contract

The blocks below describe **additions to** the existing [packages/desktop/shared/ipc-contract.ts](packages/desktop/shared/ipc-contract.ts) (which currently only declares `chat:send` / `fs:list-files` / `fs:read-chapter` / `pipeline:status` / `settings:get-theme` / `settings:set-theme` on the request side, and `event:muses` / `event:log` on the events side). Each new channel must be added to both `IpcRequest` and `IpcResponse`; each new event must be added to `RendererEvents`. The existing channels are NOT changed — `pipeline:status` keeps its current stub-friendly shape, the new full-run channel is additive.

```ts
// ── Requests (renderer → main, await for reply) ─────────────────
interface IpcRequest {
  // existing channels (kept as-is)
  'chat:send': { sessionId: string; text: string }
  'fs:list-files': { dir: string }
  'fs:read-chapter': { chapter: number }
  'pipeline:status': void
  'settings:get-theme': void
  'settings:set-theme': { theme: Theme }

  // NEW in P1
  'provider:list':         void
  'provider:add':          ProviderProfile
  'provider:remove':       { id: string }
  'provider:set-active':   { id: string }
  'provider:test':         { id: string }                  // sends a 'ping' chat completion
  'book:list-recent':      void
  'book:open':             { path: string }
  'book:create':           {
    path: string                   // target folder
    bookTitle: string              // → ArchitectInput.bookTitle
    genre: string                  // → ArchitectInput.genre
    platform: string               // → ArchitectInput.platform (起点 / 番茄 / 七猫 / 晋江 / 纵横 / 其他)
    targetChapters: number         // → ArchitectInput.targetChapters (default 300)
    chapterWordCount: number       // → ArchitectInput.chapterWordCount (default 2000)
    brief?: string                 // → ArchitectInput.brief (optional)
  }
  'book:get-current':      void
  'book:close':            void
  'pipeline:begin-chapter-full-run': {
    chapter: number
    tag?: ChapterTag                                       // 'opening' | 'buildup' | 'climax' | 'aftermath' | 'transit' | 'filler'
  }
  'pipeline:resolve-revise-gate': {                        // NEW — answer the one interactive gate in P1
    runId: string
    action: 'skip' | 'run'
  }
  'pipeline:abort':        void                            // cancels an in-flight run
}

interface IpcResponse {
  // existing channels' responses unchanged...

  'provider:list':         ProviderProfile[]               // apiKey field redacted
  'provider:add':          ProviderProfile
  'provider:remove':       void
  'provider:set-active':   void
  'provider:test':         { ok: boolean; latencyMs: number; modelEcho?: string; error?: string }
  'book:list-recent':      BookSummary[]
  'book:open':             BookSummary
  'book:create':           BookSummary
  'book:get-current':      BookSummary | null
  'book:close':            void
  'pipeline:begin-chapter-full-run': { runId: string }     // returned immediately; progress via events
  'pipeline:resolve-revise-gate': void
  'pipeline:abort':        void
}

// ── Events (main → renderer, fire-and-forget) ───────────────────
// Current state: only 'event:muses' is forwarded from EventBus.onAny via
// [packages/desktop/main/ipc/event-bridge.ts:4-9] and 'event:log' is sent
// from logs-tail.ts. The bridge needs to be extended in P1 to also send
// the new event types below. Bridge changes go in event-bridge.ts +
// pipeline-handlers.ts (the orchestrator emits these directly per stage).
interface RendererEvents {
  // existing (kept as-is)
  'event:muses':      MusesEvent
  'event:log':        LogLine

  // NEW in P1
  'event:pipeline-phase': {
    runId: string
    phase: PipelinePhase
    chapter: number | null
  }
  'event:gate-auto-approved': {
    runId: string
    gate: 'plan' | 'consolidation' | 'chapter-proposal' | 'book-bible'
    chapter: number
  }
  'event:revise-gate-pending': {                           // NEW — pauses the run for user decision
    runId: string
    chapter: number
    auditReport: {                                         // serialized AuditReport (truncated for the drawer)
      moduleResults: Array<{
        module: 'prose-surface' | 'memo-compliance' | 'continuity' | 'structural'
        passed: boolean
        issueCount: number
        topIssues: string[]                                // up to 5 short bullet summaries for the drawer
      }>
      totalIssues: number
    }
    suggestedReviseMode: 'spot-fix' | 'tighten' | 'rewrite' | 'instruct'   // default 'instruct' in P1
  }
  'event:run-error': {
    runId: string
    phase: PipelinePhase
    message: string
    retriable: boolean
  }
  'event:run-completed': {
    runId: string
    chapter: number
    chapterPath: string
    durationMs: number
    totalTokens: { prompt: number; completion: number }
    totalCostUsd: number
  }
  'event:chapter-saved': {                                 // distinct from run-completed: any chapter persist
    chapter: number
    path: string
  }
}

// ── Shared payload types ────────────────────────────────────────
interface ProviderProfile {
  id: string                  // uuid v4
  label: string               // user-given name, e.g. "DeepSeek main"
  baseURL: string             // e.g. "https://api.deepseek.com/v1"
  apiKey: string              // plaintext over IPC; encrypted at rest via safeStorage
  defaultModel: string        // e.g. "deepseek-chat", "claude-sonnet-4-20250514"
  temperature: number         // default 0.7
  maxTokens?: number
  isActive: boolean
}

interface BookSummary {
  path: string                                 // absolute path to book root (the dir containing .swarm/)
  bookId: string                               // generated at create, persisted in book.json
  bookTitle: string                            // from book.json
  genre: string                                // from book.json — feeds Architect
  platform: string                             // from book.json — feeds Architect
  targetChapters: number                       // from book.json — feeds Architect
  chapterWordCount: number                     // from book.json — feeds Architect + Writer.targetWords
  brief?: string                               // from book.json — feeds Architect (optional)
  lastOpenedAt: string                         // ISO
  currentChapter: number | null                // from Pipeline.chapter()
  currentPhase: PipelinePhase                  // from Pipeline.phase()
  totalChapters: number                        // count of .swarm/chapters/NNNN/text.md
  hasBookBible: boolean                        // whether runtimeState.bookBible is populated
}
```

### Pipeline lifecycle invariants

- At most one Pipeline instance per main-process lifetime is active.
- `book:open` / `book:create` blow away the previous instance and instantiate fresh.
- `pipeline:begin-chapter-full-run` is rejected (sync error response) if (a) no active book, or (b) no active provider, or (c) another run is already in flight (`runId` collision).
- `pipeline:abort` sets a cancel flag the orchestrator checks between phases; current LLM call is allowed to finish (no mid-request cancellation in v1).

---

## Components — detail

### `<NoBookEmptyState />` (canvas content when no book is open)

Replaces thread + composer entirely. Big centered IconBook + heading "尚未打开书籍". Two CTAs:
- 「打开已有书籍」→ opens `BookPickerModal` in "open" tab.
- 「新建书籍」→ opens `BookPickerModal` in "new" tab.

Below: a small helper "or drag a `.swarm/` folder here" (drag-drop wiring is P3 scope; render the hint anyway as it costs nothing).

### `<ProviderBadge />` (in titlebar trailing)

A small chip between the search button and window controls:
- No provider configured / no active → "⚠ 未配置 Provider", red-tinged.
- Active provider → "● <label>", green dot.
- Click → opens `SettingsModal` with Providers tab.

### `<SettingsModal />` + `<ProviderList />` + `<ProviderForm />`

Full-screen modal (existing `modal-backdrop` styling), Tabs `Providers / About`. Providers tab:

```
┌─ Providers ───────────────────────────────┐
│ ● DeepSeek main    deepseek-chat   [edit] │   ← active row, brand-tinted
│ ○ OpenAI fallback  gpt-4o-mini     [edit] │
│ ○ Local LiteLLM    claude-sonnet   [edit] │
│ [+ 添加 Provider]                          │
└────────────────────────────────────────────┘
```

`<ProviderForm />` fields: label · baseURL (default `https://api.openai.com/v1`) · apiKey (masked) · defaultModel · temperature (number slider 0–2) · "Test connection" button (calls `provider:test`).

### `<BookPickerModal />` + `<NewBookWizard />`

Modal, two tabs: 最近 / 新建. Recent tab lists `BookSummary[]` with title + current chapter + last-opened relative time + "打开" button. New tab is `<NewBookWizard />` — its fields map 1:1 to `ArchitectInput` ([packages/writing-agents/src/architect.ts:16-24](packages/writing-agents/src/architect.ts)):

- **location** — native folder picker
- **bookTitle** — string input (→ ArchitectInput.bookTitle)
- **genre** — select (网文常见标签：玄幻 / 都市 / 科幻 / 言情 / 悬疑 / 仙侠 / 历史 / 游戏) (→ ArchitectInput.genre)
- **platform** — select (起点 / 番茄 / 七猫 / 晋江 / 纵横 / 其他) (→ ArchitectInput.platform)
- **targetChapters** — number input, default 300 (→ ArchitectInput.targetChapters)
- **chapterWordCount** — number input, default 2000 (→ ArchitectInput.chapterWordCount)
- **brief** — multi-line textarea, optional, 1-3 段 describing core conflict / protagonist / world (→ ArchitectInput.brief)

On "创建" → `book:create` IPC → BookManager:
1. Creates the target folder if missing.
2. Writes `book.json` with all six fields above plus `createdAt` and a generated `bookId`.
3. Initializes empty `.swarm/` substructure (`chapters/`, `archive/`, `truth/`).
4. Returns `BookSummary` with `hasBookBible: false`.

Architect does NOT run at create time — it runs lazily on the first "开始本章" click, with the stored `book.json` fields forming the `ArchitectInput`.

### `<BeginChapterButton />` (in `CanvasUtilityBar`, replaces the static `CH·03 · 3/4` mock)

Visible only when a book is open. Inline picker for `chapter` (number) + `tag` (chapter-tag select). Defaults chapter to `Pipeline.chapter() + 1` (or 1 if no chapter yet) and tag to `'buildup'`. Primary button "开始本章 <N>" → calls `pipeline:begin-chapter-full-run`.

Disabled state: no provider configured (tooltip "先配置 Provider"), or a run is in flight.

### `<PipelineRunDrawer />` (overlay during a run)

Slides up from the bottom-right (does not block left sidebar / canvas read access). Anchored over right sidebar's top portion. Sections:
- **Header**: chapter number + run duration ticker + abort button.
- **Phase tracker**: vertical list of phases with check / dot / pending state — same visual language as the existing `WorkflowSection` in the Pipeline popover. Live updates per `event:pipeline-phase` and `event:gate-auto-approved`.
- **Counters**: total prompt tokens · completion tokens · cumulative USD cost · count of LLM calls (from `event:muses` of type `llm.call`).
- **Tail**: last 6 lines of `event:log` plus auto-approve events, mono font.
- **Revise gate panel** (only when `event:revise-gate-pending` is received and not yet resolved): inline block above the tail, brand-tinted border. Contents:
  - Heading "Audit 完成 · 共 N 个 issue"
  - Per-module summary line: `prose-surface ✓ / memo-compliance ⚠ 3 / continuity ✓ / structural ⚠ 1`
  - Top up to 5 issue bullets (truncated to ~80 chars each)
  - Two buttons: `[跳过 — approve as-is]` (secondary) and `[运行 Revise]` (brand-primary)
  - Tertiary "查看完整 audit 报告" link → opens read-only `audit.json` from `.swarm/chapters/NNNN/audit/` in a side panel (cheap to implement; reuses existing `FilesDivision` viewer pattern)

On `event:run-completed`: drawer keeps showing for 4s then auto-dismisses; toasts "第 N 章已完成". On `event:run-error`: drawer stays open, shows retry/abort buttons. On `event:revise-gate-pending`: drawer stays open with the gate panel visible until user resolves via `pipeline:resolve-revise-gate`.

### `<PipelinePhaseChip />` (replaces the static label in `CanvasUtilityBar`)

Renders from `usePipelineStatus()`:
- `idle` / no book → "未打开书"
- `idle` / book open → "就绪"
- mid-run → "<phase>" with brand-soft bg + pulsing dot

### Composer changes

Composer continues to be chat (unchanged behaviour). One adjustment: when a run is in flight, the composer's "发送" button is disabled with tooltip "Pipeline 正在跑". Chat input itself stays editable (the user can compose follow-ups for after).

---

## A11y polish pass (P1 must-fix)

Zero visual impact. Concrete touches:

1. **RightSidebar `RsTabs` close span** — currently `<span className="rs-tab-close">` with only an X icon. Add `role="button" aria-label="Close tab"`. Same fix for `SessionTab.tsx`'s `tab-close` span (already has `role="button"`; just needs the label).
2. **Composer textarea** — add `name="composer-input"` (kills the Chrome `[issue] A form field element should have an id or name attribute` warning).
3. **Icon-only buttons audit** — review every `<button>` in `components/` whose visible content is only `<IconX>`. Currently OK ones include `wctl-*`, `composer-attach`, `composer-send`, `composer-chip-mini` — all have `aria-label`. Verify and patch any miss.
4. **Lighthouse smoke test** — add to verification (run `lighthouse_audit` on `http://localhost:5173/` and assert `accessibility >= 95`).

**Not touched in P1** (separate effort): color-contrast tokens. Captured as known debt in spec footer.

---

## Error handling

| Scenario                                        | UX                                                                              | Pipeline state                              |
|-------------------------------------------------|---------------------------------------------------------------------------------|---------------------------------------------|
| Provider missing on begin click                 | BeginChapterButton disabled with tooltip; click PROVIDER BADGE opens settings.  | Unchanged.                                  |
| Provider key invalid (401 on first call)        | `event:run-error` → drawer shows banner + "打开 Settings" link.                  | Phase stays at whatever it was when failing |
| Provider unreachable (network / 5xx)            | Same as 401; `retriable: true`. Drawer shows "重试本阶段" button.                  | Same.                                       |
| Provider returns empty response                 | `StandaloneSubagentClient` emits `degradation` (existing path); drawer warns.   | Pipeline aborts current phase (existing).   |
| LLM rate limit (429)                            | Drawer shows "节流：等候 X 秒后重试" with backoff handled in OpenAILikeClient.        | Same.                                       |
| User clicks abort                               | Drawer closes after current LLM call finishes; toast "已中止".                    | Phase stays where it was; partial chapter NOT saved. |
| Book becomes invalid (disk move / permissions) | Toast + auto-fall-back to `<NoBookEmptyState />`; `book:get-current` returns null.| Pipeline instance destroyed.                |

---

## Testing strategy

### Unit
- **`openai-like-client.test.ts`** — fetch-mocked: nominal response → typed return; 401 / 429 / 5xx → throw with shape; tokens / usage parsed correctly; respects `temperature` / `maxTokens` / `model` from request.
- **`provider-store.test.ts`** — CRUD + safeStorage encrypt/decrypt round-trip (mock safeStorage).
- **`book-manager.test.ts`** — open existing dir initializes Pipeline; create initializes empty `.swarm/`; close destroys pipeline; switch books emits event.

### Integration
- **`pipeline-host.test.ts`** — MockSubagentClient + real Pipeline + tmpdir `FileSystemSnapshotStore` + tmpdir `FileSystemArchiveStore`. Run `begin-chapter-full-run` for chapter 1 of a fresh book; assert the legal event sequence:
  - **New-book preamble**: `createBook` → `approveBookBible` (no state transitions; both at `idle`)
  - **Chapter cycle**: `beginChapter` (no transition) → `plan` (idle → awaiting_plan → planning → awaiting_plan_review auto) → `approvePlanMemo` (→ awaiting_compose) → `compose` (→ composing → awaiting_write auto) → `write` (→ writing → awaiting_review auto) → `extract` (→ extracting → awaiting_reconcile auto) → `reconcile` (→ reconciling → awaiting_audit auto) → `audit` (→ auditing → awaiting_decisions auto) → `approve` (→ applying → completed auto, the [跳过] branch)
  - **Q1 consolidate** must NOT fire on chapter 1 (only 1 unconsolidated chapter < 10 threshold)
  - Assert `event:chapter-saved` fires with a real `<tmpdir>/.swarm/chapters/0001/text.md` written
- **`pipeline-host.revise-branch.test.ts`** — same setup; user picks `[运行 Revise]`. Assert sequence after audit: `revise` (→ awaiting_revise → revising → awaiting_review auto) → re-`extract` → re-`reconcile` → re-`audit` → `approve`. Assert no second revise gate event is emitted.
- **`pipeline-host.consolidate.test.ts`** — pre-seed `runtimeState.summaries` with 10 contiguous chapter summaries via direct snapshot history, complete chapter 11, assert `consolidate` + `approveConsolidation` fire with `rangeStart=1, rangeEnd=10`. Then a second variant: seed with a gap (chapters 1-5, 7-11) → run chapter 12 → assert `consolidate` is skipped and the Logs line is emitted.

### Smoke (manual via `pnpm dev`)
1. First launch: titlebar shows "⚠ 未配置 Provider".
2. Click badge → SettingsModal opens → add a profile (LiteLLM mock URL or OpenAI key) → Test connection passes.
3. Canvas shows `<NoBookEmptyState />`; click 「新建书籍」 → wizard → pick folder → enter title → enter book.
4. Sidebar workspaces shows the new book; canvas shows thread/composer + util-bar with "开始本章 1" button.
5. Click "开始本章 1" → drawer slides up → phases tick through → drawer closes on completion → Editor division loads `第1章.md` automatically.
6. Quit app, relaunch: window bounds restored, theme restored, last book auto-opened, provider still configured.
7. Run Lighthouse audit on the dev URL: accessibility ≥ 95; no `aria-command-name` failures.

### CI gate
- `pnpm check` (existing) must pass — typecheck + lint + tests across all packages.

---

## Open known debt (not P1 scope, recorded for transparency)

- **Color contrast**: `--text-3` / `--text-4` muted text on `--color-sidebar` fails WCAG AA. Design choice; needs a separate token-tuning effort to satisfy AA without losing visual hierarchy.
- **Approval gate UIs**: every gate is auto-approved in P1. Real human-in-loop comes in P3.
- **Brainstorm → planner-context**: chat history isn't fed to planner. P2.
- **Slash commands**: existing menu has 16 commands; none actually execute pipeline actions yet. P3.
- **Per-agent routing UI**: RouterConfig fully wired but only `defaultModel` is exposed. P3.
- **Audit-report viewer**: AuditReports are computed but not rendered. P3 (new right-sidebar division).
- **Editor save**: Editor division is read-only. P3 (requires snapshot diff persistence).
- **Multi-book switching**: P3.

---

## Out-of-scope clarifier

P1 is **single-shot, auto-everything except revise**. The value it delivers is "I can sit down, hit one button, watch Muses write a real chapter, see the audit findings, decide whether to revise once, and have the final chapter end up in my book directory." Anything more interactive than that — multi-mode revise picker, approval UIs for plan-memo / chapter-proposal / book-bible, per-issue accept/dismiss, audit-report division — belongs to P3. The explicit goal of P1 is to validate the seam between Parnassus shell and writing-core under a real LLM and exercise the gate infrastructure once with the cheapest possible binary choice.
