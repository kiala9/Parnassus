# P6-3b — Transcript V2 剧场 (Live Theatre + History) Design

> Status: **design approved, ready for plan**
> Date: 2026-05-31
> Sub-project: P6-3b (second of three serial sub-projects under P6-3 Transcript V2)
> Depends on: **P6-3a** (shipped @ed5e02c) — consumes its `event:pipeline-stream` / `runs:list` / `runs:read` / `AuditIssue.anchor`.
> Sibling (later, own spec/plan/ship): **3c** PipelineRunDrawer 思考 page (thinking 全文 + stage 幕后)
> Discussion: `cadence/streaming/2026-05-31-p6-3b-transcript-theatre.md` (entry-1..9)
> Design system for any companion artifact: `docs/superpowers/design/songti-dossier.md` (chrome only; the real UI uses project tokens)

## 1. Why

The current `TranscriptDivision` is a throwaway: chat messages + a SessionEvent timeline + demo agent tabs ("半成品中的半成品" — user). P6-3a shipped the data backbone (token streaming + run persistence + audit anchors) but added **zero** renderer consumers. P6-3b is the UI that consumes it: a full rewrite of the Transcript division into a **pipeline-run theatre** — watch the muses write a chapter live, line by line, with auditor comments inlined at the offending line; reopen any past run to read the finished result.

**3b is renderer-only.** No main / preload / contracts changes (3a already shipped the IPC surface). The one cross-division touch is extending `SessionHistoryDivision` to also list runs, and an App-level run-tab context.

## 2. Scope decisions (locked during brainstorm)

| # | Decision | Source |
|---|---|---|
| D1 | Main view = **two-column** (B skeleton): left prose flow + right narrow stage rail | entry-1 |
| D2 | Prose renders **bare, line-by-line (C style), NO bubbles** — planner outline / writer / reviser all bare lines with line numbers | entry-1, entry-2 |
| D3 | Right rail = stage timeline; **each node is clickable → scroll/jump to that stage's output** in the left column | entry-1, entry-2 |
| D4 | Right rail also shows run metadata (model / tokens / cost / issues) at the bottom | entry-2 |
| D5 | **thinking channel: 3b shows only a collapsed chip per stage; the full thinking opens in 3c drawer** (chip deep-links to 3c). 3b prose area = text channel only. | entry-3 |
| D6 | auditor comments = inline cards at the anchored line (2 pills: hazard=severity, comment body); `matchQuality:'none'` → end-of-chapter "unplaced comments" section | entry-1, entry-3, p6-3a D8 |
| D7 | **History replay = present the final result only. NO playback animation.** tMs used for ordering, not animation. | entry-4 |
| D8 | Transcript keeps a **tab bar; one tab per run** (chapter + timestamp). Reuse `RsTabs`. | entry-5 |
| D9 | **Run history list lives in the existing `SessionHistoryDivision`** (History division), extended to list runs; clicking a run opens it as a Transcript tab. | entry-6 |
| D10 | **chat 对话/时间线 view is removed from Transcript** (it lives in canvas/composer already). Transcript is pipeline-run only. | entry-6 |
| D11 | **Unified `events[]` single source of truth**: live `event:pipeline-stream` is converted to the same `RunArchiveEvent` shape as `runs.read()`, appended to one `events[]`. One reducer + one render path for both live and history. | entry-7 |
| D12 | auditor card anchors to **the audited stage's prose** (the stage auditor reviewed — usually writer); reviser's rewrite is a separate stage block, each carries its own cards. | entry-9 |
| D13 | **tab-close bug fixed by reusing the editor-tabs sibling-reselect logic** (close active → select next, last → prev; close last → empty state). The standalone hotfix TODO is absorbed here. | entry-5, entry-8 |

## 3. Architecture

### 3.1 Unified `events[]` data principle (D11)

```
live run:    window.muses.events.onPipelineStream  ──map──▶ RunArchiveEvent ──append──▶ events[]
             window.muses.events.onPipelineStreamDone ─────────────────────────────────▶ terminal flag
history run: window.muses.runs.read(runId) ─────────────────returns──────────────────▶ { meta, events[] }
                                                                                            │
                                              reduceRunEvents(events, meta) ── pure fn ──▶ RunView
                                                                                            │
                                              one bare-prose render path (live & history) ─▶ left column
```

The render layer **does not distinguish live from history**. Live = a growing `events[]`; history = an `events[]` filled in one shot. No replay timer, no playback controls (D7). `t`(ms) is used only to keep ordering stable.

Live `event:pipeline-stream {runId, stage, agent, kind, delta, seq}` maps to
`{ type:'delta', stage, agent, kind, text: delta, t: <seq-derived/0> }` — the same `delta`
variant 3a persists. Stage boundaries come from the existing `event:pipeline-phase`
(`onPipelinePhase`) for live; from `stage-entered`/`stage-exited` events for history.

### 3.2 Component tree (all new, inside the transcript division)

```
TranscriptDivision (rewrite)
├─ RsTabs                          run tabs (one per run), reused; allowEmpty=true
├─ empty state                     when no run open
└─ RunTheatre (current run)
   ├─ RunProseFlow (left, main)
   │  ├─ StageMark × N             stage separator (tone dot + anchor id) — planner/writer/auditor
   │  ├─ thinking chip (per stage, if hasThinking) → deep-link to 3c
   │  ├─ ProseLines                bare lines: data-line gutter, flag-highlight, live last-line cursor
   │  ├─ AuditCard (inline)        at anchored line; 2 pills (hazard severity + comment)
   │  └─ UnplacedComments          end-of-chapter section for matchQuality:'none'
   └─ RunStageRail (right, narrow)
      ├─ stage timeline            clickable nodes → scrollIntoView(stage.anchorId)
      └─ run metadata              model / tokens / cost / issue counts
```

### 3.3 Hooks

- `use-run-events.ts` — the core. `useRunEvents(runId, { live })`: when the run is live,
  subscribes to `onPipelineStream`/`onPipelineStreamDone` (filtered by runId) + `onPipelinePhase`;
  when history, calls `runs.read(runId)` once. Both feed `reduceRunEvents(events, meta) → RunView`.
  `reduceRunEvents` is a **pure function** (the TDD core).
- `use-run-tabs.tsx` — `RunTabsContext` (cloned from `use-editor-tabs.tsx`): `runTabs`,
  `activeRunId`, `openRun(entry)`, `closeRun(runId)`, `setActiveRun(runId)`. **Inherits the
  editor-tabs sibling-reselect-on-close logic → fixes the tab-close bug (D13).**
- `use-runs.ts` — `useRuns()` (cloned from `use-scratch-sessions.ts` pattern): `runs.list()` on
  mount + refresh on `onRunEnded`. Returns `{ runs: RunIndexEntry[], loading, refresh }`. Used by
  the History division.

### 3.4 Reducer output shape

```ts
interface RunView {
  runId: string
  chapter: number
  status: 'running' | 'completed' | 'aborted' | 'errored'
  recordingComplete: boolean        // history: from meta; live: true until proven otherwise
  stages: StageView[]               // in first-appearance order
  totals: { model?: string; tokens?: { prompt: number; completion: number }; cost?: number;
            issues: { block: number; warn: number; info: number } }
  unplacedIssues: AnchoredIssue[]   // matchQuality:'none' or line out of range
}
interface StageView {
  stage: string                     // 'planning' | 'writing' | 'revising' | 'auditing' | ...
  agent: string                     // planner | writer | reviser | auditor | ...
  anchorId: string                  // DOM id for rail → prose jump (e.g. `stage-writing-0`)
  textLines: string[]               // text-channel deltas concatenated, split on '\n'
  hasThinking: boolean              // → render a thinking chip (full text opens in 3c)
  thinkingTokens?: number
  audit?: AuditReport               // present on the auditing stage (from audit-report event)
  inlineIssues: AnchoredIssue[]     // issues with a valid line, bound to THIS stage's prose
  meta: { model?: string; tokens?: {...}; cost?: number; durationMs?: number }
  running: boolean
}
interface AnchoredIssue { issue: AuditIssue; line?: number }  // line is 1-based into the bound stage's textLines
```

### 3.5 Reducer rules (`reduceRunEvents`)

- `delta` bucketed by `(stage, kind)`. **kind:'text'** → append to that stage's text buffer
  (later `split('\n')` into `textLines`). **kind:'thinking'** → only increment `thinkingTokens`
  + set `hasThinking=true` (full thinking text is NOT rendered in 3b — D5).
- `stage-entered` → push a `StageView` (running=true, fresh `anchorId`). `stage-exited` → fill
  `meta`, running=false.
- `audit-report` → attach the `AuditReport` to its auditing stage; then **bind each issue to the
  audited stage** (D12): the nearest preceding `writer`/`reviser` stage. For each issue, if
  `anchor.matchQuality !== 'none'` and `anchor.line` is within that stage's `textLines` length →
  push to that stage's `inlineIssues`; else → `RunView.unplacedIssues`.
- `run-ended` → set `status` + `totals`.
- Tolerant of missing/disordered events (history may be partial): missing `stage-exited` → stage
  stays running=false with empty meta; missing `run-ended` → `status` from `meta.status`.

> **Audited-stage identification (D12):** 3a's `audit-report` event does not currently carry the
> id of the stage it reviewed. 3b infers it as "the most recent preceding writer/reviser stage"
> at reduce time — a renderer-side inference, **no 3a change**. (If this proves fragile in
> practice, a future 3a field is the fallback; not in 3b scope.)

## 4. Cross-division wiring (History → Transcript)

Mirrors the existing `FilesDivision → EditorDivision` pattern (`RightSidebar.handleSelectFile` +
`useEditorTabsContext` + `setActive('editor')`):

1. `App.tsx` mounts `RunTabsProvider` alongside `EditorTabsProvider`.
2. `SessionHistoryDivision` gains an `onSelectRun(entry: RunIndexEntry)` prop and a **runs section**
   (it currently lists chat sessions via `useSession`/`useSessionList`; add a runs section via
   `useRuns()` — the division shows "会话 / 运行" as two sections; existing session section
   unchanged).
3. `RightSidebar.handleSelectRun(entry)` → `openRun(entry)` (RunTabsContext) + `setActive('transcript')`.
4. `TranscriptDivision` reads `RunTabsContext` for its tabs + active run; live runs auto-open a tab
   (subscribed via a top-level listener on `onPipelineStream` first-seen runId, or via
   `use-begin-chapter`'s run start — spec'd in plan).

## 5. Error handling & edge cases

1. **Empty state** — no run tab → "尚无运行 · 在 Composer 开始写章" placeholder, not blank.
2. **Live abort/error** — `onPipelineStreamDone {ok:false}` → status aborted/errored; **already-flushed
   lines kept** (half-written prose stays), no trailing cursor, a status banner ("已中止" / "出错：…").
3. **Incomplete history recording** (`recordingComplete=false` / truncated jsonl) — reducer tolerates;
   light banner "此运行录像不完整". No crash.
4. **Anchor `none` / line out of range** — never force-insert; falls to `unplacedIssues` (end section).
5. **Tab close** (D13) — close active → reselect sibling (next, else prev); close last → empty state.
6. **Live↔history / runId drift** — switching tab re-subscribes/re-reads by runId; live subscription
   strictly filters by runId (multi-window / concurrent safe); an ended run's tab keeps its complete
   `events[]` and stops subscribing.
7. **thinking chip click while 3c absent** — no-op / "思考详情见后续版本" placeholder; wired to 3c on its ship.
8. **High-frequency delta render** — 3a already throttles ~30fps (segments, not tokens); React batching
   suffices. Stable line keys; only the last stage re-renders heavily. No pre-optimization (YAGNI),
   verify on real hardware.

## 6. Testing strategy

| Unit | What | Tool |
|---|---|---|
| `reduceRunEvents` (pure) | events[]→RunView: text concat+split / thinking count-only / stage meta / audit-report→auditing stage / issue bind to audited stage / run-ended totals / disordered+missing tolerance | vitest pure |
| anchor→line mapping | exact/fuzzy with line → inlineIssues / none/out-of-range → unplacedIssues / multi-issue same line / bound to audited stage | vitest |
| `use-run-tabs` | open builds tab / close active reselects sibling (next, last→prev) / close last→empty / no dup by runId | RTL renderHook |
| `use-run-events` | live: onPipelineStream filtered by runId, done→terminal / history: runs.read fill / switch runId re-subscribe | RTL renderHook + mock window.muses |
| `use-runs` | runs.list() load + onRunEnded refresh | RTL renderHook |
| RunProseFlow | bare lines (no bubble class) / stage-mark anchor id / AuditCard at line + row highlight / thinking chip when hasThinking / live last-line cursor / unplaced section | RTL |
| RunStageRail | nodes done/running/pending / click → jump (scrollIntoView) / metadata model/tokens/cost/issues | RTL |
| TranscriptDivision | run tabs / empty / abort banner / incomplete-recording banner / switch tab | RTL |
| SessionHistoryDivision (mod) | new runs section + onSelectRun callback / existing session section not regressed | RTL |

**Regression red line:** full desktop suite green; update any test asserting the old TranscriptDivision
chat/timeline view. **Acceptance:** typecheck 0 + desktop suite green + self-screenshot via
windows-computer-use (live theatre + history fill + auditor card + tab close) — not the user's job.

## 7. File manifest

**New (renderer/src/):**
- `components/right-sidebar/transcript/TranscriptDivision.tsx` (rewrite host)
- `components/right-sidebar/transcript/RunTheatre.tsx`
- `components/right-sidebar/transcript/RunProseFlow.tsx`
- `components/right-sidebar/transcript/RunStageRail.tsx`
- `components/right-sidebar/transcript/AuditCard.tsx`
- `components/right-sidebar/transcript/StageMark.tsx`
- `components/right-sidebar/transcript/ProseLines.tsx`
- `hooks/use-run-events.ts` (+ pure `reduceRunEvents` — possibly its own `run-view.ts` module for testability)
- `hooks/use-run-tabs.tsx`
- `hooks/use-runs.ts`

**Modified:**
- `App.tsx` — mount `RunTabsProvider`; thread run-tab context
- `components/right-sidebar/RightSidebar.tsx` — `handleSelectRun`; new TranscriptDivision signature
- `components/right-sidebar/SessionHistoryDivision.tsx` — runs section + `onSelectRun`
- `styles/globals.css` — `.tx-*` theatre classes (bare lines / stage-mark / audit-card / stage-rail / run-tab), project tokens only

**Removed:** old TranscriptDivision chat/timeline (`TranscriptChat`, `TranscriptTimeline`, view toggle, demo agent tabs).

**Not touched:** main / preload / contracts (3a shipped them); 3c drawer thinking page (chip is a deep-link placeholder until 3c).

## 8. Out of scope (→ 3c / later)

- PipelineRunDrawer "thinking page" — full thinking text + stage detail (3b only emits the chip + deep-link).
- Replay playback animation (explicitly cut — D7).
- Any pipeline gate/approve UI (lives in PipelineRunDrawer/ReviseGate already).
- SKU class map extension (P6-1 leftover, unrelated).
