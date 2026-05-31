# P6-3a — Pipeline Streaming Backbone (Transcript V2 数据层)

> Status: **design approved, ready for plan**
> Date: 2026-05-31
> Sub-project: P6-3a (first of three serial sub-projects under P6-3 Transcript V2)
> Siblings (later, own spec/plan/ship): **3b** Transcript V2 正文流式剧场 + replay；**3c** PipelineRunDrawer 思考 page
> Discussion: `cadence/streaming/2026-05-31-p6-3-transcript-v2-kickoff.md` (entry-1..17)

## 1. Why

The current Transcript Division (`TranscriptDivision.tsx`) is a throwaway placeholder: it renders only
final chat messages + a `SessionEvent` timeline. The writing pipeline today emits **no token-level
streaming** — each agent runs to completion and emits one whole `llm.call` event. Pipeline runs are
**not persisted** (the EventBus is an in-memory ring buffer, lost on restart).

P6-3 ("Transcript V2", the most ambitious part of P6) is a **full rewrite** that makes the pipeline a
**live theatre + persistent archive**: you watch the muses write in real time, every run is auto-saved,
and you can scroll back / reopen any past run to replay exactly how it unfolded.

This first sub-project, **P6-3a**, builds the **data backbone only** — no UI. It:
1. Makes the prose-producing agents stream their output token-by-token (text + thinking channels).
2. Records every run to disk as a replayable event stream.
3. Computes line anchors for auditor issues so downstream UI can inline-place comment cards.
4. Exposes read APIs (`runs:list` / `runs:read`) for the 3b/3c UIs to consume.

**3a deliberately ships zero renderer changes.** All visual work (Transcript theatre, replay UI, drawer
thinking page, inline audit cards) belongs to 3b/3c.

## 2. Scope decisions (locked during brainstorm)

| # | Decision | Source |
|---|---|---|
| D1 | Transcript V2 = full rewrite, not a patch on the placeholder | entry-4 |
| D2 | Core positioning = **both** live theatre **and** persistent archive (replay) | entry-6 |
| D3 | Split into 3 serial sub-projects (3a data → 3b Transcript UI → 3c drawer page) | entry-10 |
| D4 | Content split by **text vs thinking channel** | entry-8 |
| D5 | text channel streams **planner outline + writer prose + reviser prose** (3 clean-prose sources) | entry-11, entry-12, entry-13 |
| D6 | thinking channel streams **all agents'** reasoning | entry-11 |
| D7 | **auditor does NOT stream its report text** — buffer → parse → whole-event (as today) | entry-14 |
| D8 | auditor comments render as **cards inlined into the prose at the offending line**, with 2 pills (hazard level = severity, comment body) — this lives in **3b's Transcript**, not 3c | entry-14b |
| D9 | To support D8, **3a adds `AuditIssue.anchor`** and computes line anchors deterministically at audit time | entry-14d |
| D10 | Persistence granularity = **full event stream jsonl including deltas** | entry-15 |
| D11 | On-disk delta granularity = **throttled segments with relative `tMs`** (NOT raw per-token) | entry-15 (落盘粒度拍板) |
| D12 | run identity = **one run per launch**, reusing the existing `runId`; same-chapter re-runs are separate runs; in-run re-write/re-plan/revise append stages to the **same** run | entry-16 |

## 3. Architecture

Three layers + a read port. **3a does layers ①②③ + read port; no UI.**

```
① writing-core / writing-agents  ——「让 agent 边写边说」
   planner / writer / reviser  → switch to runtime.stream()  (emit text + thinking deltas)
   other agents (auditor, …)   → also stream(), forward thinking only; their structured
                                  JSON result is parsed whole exactly as today
   ⤷ Parsing is UNCHANGED: stream()'s resolved result has the same shape as execute().
     Deltas are a side-channel; the buffered-parse path is untouched (regression red line).

② main process — one RunRecorder per run  ——「录音师」
   on delta → (a) throttle ~30fps merge → broadcast event:pipeline-stream  (live)
            → (b) append the same merged segment to events.jsonl           (archive)
   One piece of data, two sinks, one code path → live and replay are byte-identical.

③ persistence — RunArchiveStore  ——「录像带库」
   .swarm/runs/<runId>/events.jsonl   (full event stream incl. throttled deltas)
   .swarm/runs/<runId>/meta.json      (runId / chapter / bookId / startedAt / endedAt /
                                        totals{tokens,cost,durationMs} / terminated)
   Mirrors the existing ArchiveStore pattern exactly:
     interface in writing-core + Fs impl in main + Noop default + book-manager injection.

read port (built in 3a, consumed by 3b/3c):
   runs:list  → ordered run list (replay list data source)
   runs:read  → one run's full event stream (replay data source)
```

### 3.1 Reuse points (why 3a is low-risk wiring, not greenfield)

- **runId already exists**: `pipeline-handlers.ts` mints a `runId` per chapter cycle and already emits
  `event:run-started/completed/error/ended` consumed by `use-begin-chapter`. 3a reuses it verbatim.
  (Note: current impl uses `randomUUID()`; the `ActiveRunInfo.startedAt` timestamp covers the
  "runId + timestamp" requirement — runId is the unique key, startedAt the sort/group key.)
- **`activeRun` context** (`ActiveRunInfo`, keyed implicitly as the single active run) already
  accumulates tokens/cost — the natural mount point for the RunRecorder.
- **ArchiveStore is the template**: `ArchiveStore` interface (writing-core) + `FileSystemArchiveStore`
  (writes `<bookRoot>/.swarm/archive/`) + `NoopArchiveStore` default + book-manager injection.
  RunArchiveStore copies this structure 1:1.
- **chat streaming bridge is validated**: `session-handlers.ts` `append()` batches consecutive
  same-kind deltas + broadcasts; `broadcast()` sends to all windows; renderer filters by id; final
  flush guarantees the tail. RunRecorder copies this throttle/flush/broadcast pattern.

## 4. Data flow (one chapter run)

```
user clicks "begin chapter N"
  └→ pipeline-handlers mints runId (existing) + creates RunRecorder(runId, chapter, bookId)
       ├→ write meta.json (status: running)
       └→ per stage:

   planner stage  → runtime.stream()
        onTextDelta(outline)  ┐
        onThinkingDelta(think)┘→ RunRecorder.record(stage='planning', agent, kind, delta)
                                   ├→ throttle-merge → broadcast event:pipeline-stream  (live)
                                   └→ append events.jsonl                               (archive)
        stream resolves → parse planner memo as today → emit whole-event as today

   writer stage   → same (kind='text' = prose, kind='thinking' = reasoning)
   reviser stage  → same
   auditor stage  → runtime.stream() forwarding thinking ONLY; report JSON buffered → parsed →
                    anchors computed → AuditReport (with anchored issues) emitted as whole-event
   (composer / extractor / reconciler / consolidator: structured; stream used for thinking only)

   each stage end → RunRecorder writes a stage-exited event (model / durationMs / tokens / cost)
   run end (completed | aborted | errored)
        └→ RunRecorder.finalize() → force-flush tail → write run-ended + meta.json totals
                                   → broadcast event:pipeline-stream-done
```

### 4.1 New IPC events (shapes mirror chat streaming)

```ts
'event:pipeline-stream': {
  runId: string
  stage: PipelinePhase          // 'planning' | 'writing' | 'revising' | ...
  agent: AgentName              // planner | writer | reviser | ...
  kind: 'text' | 'thinking'
  delta: string                 // throttled-merged segment (not a single token)
  seq: number                   // monotonic per run, for renderer ordering/dedupe
}
'event:pipeline-stream-done': {
  runId: string
  ok: boolean
  error?: string                // 'aborted' | LLM error message
}
```

`event:run-error` is **reused** for stage failures (not re-invented).

### 4.2 Recording envelope — `events.jsonl` (one event per line)

Delta lines store **throttled-merged segments** (D11) with a relative `t` (ms from run start), so replay
reproduces the original cadence with a typewriter effect at ~1-2 orders of magnitude fewer writes than
raw per-token.

```jsonl
{"t":0,    "type":"run-started",   "runId":"…","chapter":12,"bookId":"…"}
{"t":1203, "type":"stage-entered", "stage":"planning","agent":"planner"}
{"t":1410, "type":"delta","stage":"planning","kind":"thinking","text":"先理清这章要推进的主线…"}
{"t":2350, "type":"delta","stage":"planning","kind":"text","text":"## 当前任务\n本章承接…"}
{"t":5800, "type":"stage-exited", "stage":"planning","model":"…","tokens":{"prompt":…,"completion":…},"cost":0.012}
{"t":6010, "type":"stage-entered","stage":"writing","agent":"writer"}
{"t":...,  "type":"delta","stage":"writing","kind":"text","text":"夜色压下来，…"}
{"t":...,  "type":"audit-report","stage":"auditing","report":{…full AuditReport JSON, issues carry anchor…}}
{"t":...,  "type":"run-ended","terminated":"completed","totals":{"tokens":…,"cost":…,"durationMs":…}}
```

- `delta` rows and the live `event:pipeline-stream` payloads come from the **same** throttle merge →
  watching live and replaying are identical.
- `stage-entered/exited` carry per-stage metadata → power replay progress / stage boundaries.
- `audit-report` (and other structured outputs) are embedded whole.

### 4.3 Audit anchor (D9 / D8)

`AuditIssue` gains an optional `anchor`:

```ts
anchor?: {
  line?: number          // 1-based line in the chapter prose
  charStart?: number     // optional char offsets for finer placement
  charEnd?: number
  matchQuality: 'exact' | 'fuzzy' | 'none'
}
```

Computed at audit time by a **deterministic pure function** `anchor-matcher.ts`: it takes the issue's
`evidence` quote + the chapter prose and returns the anchor. Match strategy: exact substring first, then
fuzzy (whitespace-insensitive / minor-paraphrase tolerant); ties resolve to the first occurrence; no
match → `matchQuality:'none'`. The anchor is stamped onto the issue **once** at the backend, so live
broadcast, jsonl persistence, replay, and 3b rendering all use the same anchor — no fragile re-matching
in the render layer. Issues with `matchQuality:'none'` are not lost: 3b will surface them as an
end-of-chapter "unplaced comments" list (3b's concern; 3a only guarantees the field is populated).

The field is **optional** for back-compat: legacy reports / existing tests parse fine without it; the new
auditor merge always stamps it.

## 5. Error handling & edge cases

1. **User abort (hard)** — existing `AbortController` (`ActiveRunInfo.controller`) drives it. `stream()`
   throws `AbortError` exactly like `execute()`. RunRecorder writes `run-ended {terminated:'aborted'}` +
   `meta.status=aborted`, broadcasts `pipeline-stream-done {ok:false, error:'aborted'}`. **Already-flushed
   deltas are kept** → replay shows the half-written state.
2. **LLM error mid-stage** — `stream()` throws → same path as `execute()`: write
   `run-ended {terminated:'errored'}`, keep flushed deltas, `meta.status=errored`, reuse existing
   `event:run-error`.
3. **Disk-write failure (full / perms / .swarm locked)** — **recording failure must never break the
   pipeline** (hard rule). RunRecorder's append wraps try/catch: a write failure only `console.warn`s and
   marks the run "incomplete recording"; **live broadcast and the main pipeline continue**. The chapter
   still completes; only that run's replay is partial.
4. **Flush race at run end** — `finalize()` must force one final flush before writing `run-ended` so the
   last segment isn't dropped (chat has the same final-flush; copy it).
5. **stream() unavailable / model doesn't support streaming** — fall back to `execute()` (buffered); the
   completed text is recorded as a single delta segment + broadcast once. Functionality intact, just no
   typewriter effect for that stage. The downgrade is logged via the existing `degradation` event.
6. **Multiple windows** — broadcast already sends to all windows (chat-identical); renderer filters by
   runId. No special handling.
7. **NoopRunArchiveStore** (scratch / no-book) — swallows all writes; `runs:list` returns `[]`. Live
   streaming still works without a book; there's just no archive.

## 6. Testing strategy (TDD; pure-data/backend → highly testable)

| Unit | What | Layer |
|---|---|---|
| `anchor-matcher` | exact hit / fuzzy hit (whitespace, minor paraphrase) / duplicate→first / no-match→`none` | writing-core pure fn, vitest |
| `RunRecorder` | delta throttle-merge correctness / stage boundary events present / abort writes aborted+keeps partial / error writes errored / finalize force-flushes tail / write-failure does NOT throw | writing-core or main, injected fake store |
| `FsRunArchiveStore` | events.jsonl append format / meta.json finalize / `runs:list` ordering (by startedAt) / `runs:read` round-trips full stream / runId dir isolation | main, temp dir |
| `NoopRunArchiveStore` | swallow-all, list returns [], no-book no-crash | writing-core |
| stream wiring (planner/writer/reviser) | `stream()` resolved result === original `execute()` parsed result (regression) / delta side-channel doesn't affect parse / fallback to execute() | writing-agents, mock runtime |
| `AuditIssue.anchor` schema | zod parses with AND without anchor (back-compat) / auditor merge stamps anchor | writing-contracts + agents |
| IPC contract | `event:pipeline-stream` / `-done` / `runs:list` / `runs:read` shapes | desktop shared |

**Regression red line:** the entire existing pipeline test suite must stay green. `stream()`'s result
shape being identical to `execute()` is a hard invariant; existing parse/gate/abort tests must not change.

## 7. File manifest (follows existing patterns; invents no new structure)

**writing-contracts**
- `audit.ts` — add `anchor` to `AuditIssueSchema` + type
- `events.ts` (or new `run-archive.ts`) — recording envelope schema (run-started / stage-entered /
  stage-exited / delta / audit-report / run-ended)

**writing-core**
- `run-archive/run-archive-store.ts` — `RunArchiveStore` interface + `NoopRunArchiveStore` (mirrors
  `archive/archive-store.ts`)
- `run-archive/anchor-matcher.ts` — `evidence → anchor` pure function
- auditor merge — compute + stamp anchors (or in main; finalized in plan)

**writing-agents**
- `planner.ts` / `writer.ts` / `reviser.ts` — switch to `runtime.stream()` + forward delta callbacks
  (keep `execute()` fallback)
- auditor merge — stamp anchors onto issues

**desktop/main**
- `run-archive/fs-run-archive-store.ts` — `FsRunArchiveStore`, writes `.swarm/runs/<runId>/` (mirrors
  `fs-archive-store.ts`)
- `ipc/run-recorder.ts` — `RunRecorder`: throttle-broadcast + append (mirrors chat append/flush bridge)
- `ipc/pipeline-handlers.ts` — wire RunRecorder into the run lifecycle (use existing runId / activeRun)
- `ipc/runs-handlers.ts` — `runs:list` / `runs:read` IPC handlers
- `book/book-manager.ts` — inject `FsRunArchiveStore` (mirrors archiveStore injection)
- `shared/ipc-contract.ts` — new events + new IPC channels
- `preload/index.ts` — expose `window.muses.runs.*` + `onPipelineStream` / `onPipelineStreamDone`

**3a explicitly does NOT touch**: any renderer component / `TranscriptDivision` / drawer page / replay
UI / inline audit-card rendering — all reserved for 3b/3c.

## 8. Out of scope (→ 3b / 3c)

- Transcript V2 rendering (live prose theatre, marker stripping, typewriter playback) → **3b**
- Replay list + replay player UI → **3b**
- Inline auditor comment cards (the 2-pill cards at anchored lines) → **3b**
- PipelineRunDrawer "thinking page" (thinking-channel rendering + stage detail) → **3c**
- Retiring the chat/timeline placeholder from the Transcript division → **3b**
```
