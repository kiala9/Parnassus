# P6-3a — Pipeline Streaming Backbone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make planner/writer/reviser stream their prose token-by-token (text + thinking) and record every pipeline run to a replayable on-disk event stream, plus give `AuditIssue` a line anchor — all with zero renderer changes.

**Architecture:** Deltas flow via an injected sink (`Pipeline.setStreamSink`, mirroring the existing `setRouter` hot-swap), NOT the shared EventBus (per-token bus events would flood the 1000-entry ring buffer). `BaseAgent.invoke` branches to `runtime.stream()` when a sink is present and falls back to `runtime.execute()` otherwise (fully back-compatible). A per-run `RunRecorder` in the main process throttles deltas (~30fps), broadcasts `event:pipeline-stream`, and appends the same merged segments to `.swarm/runs/<runId>/events.jsonl` via a new `RunArchiveStore` (cloned from the existing `ArchiveStore` pattern). Auditor issues get a deterministic `evidence→line` anchor stamped at audit time.

**Tech Stack:** TypeScript, pnpm monorepo (`writing-contracts` / `writing-core` / `writing-agents` / `desktop`), zod, vitest, Electron IPC.

**Spec:** `docs/superpowers/specs/2026-05-31-p6-3a-streaming-backbone-design.md`

---

## Worktree

Execute in an isolated worktree (matches routing-v2 / editor practice). Before Task 1:

```bash
# via superpowers:using-git-worktrees — branch p6-3a-streaming-backbone off feat/gui-rewrite
```

Build order for the monorepo (run after contracts/core/agents changes so dist is fresh — the
stale-dist trap from CLAUDE.md): `pnpm --filter @muses/writing-contracts build && pnpm --filter @muses/writing-core build && pnpm --filter @muses/writing-agents build`.

---

## File Structure

**writing-contracts** (types only)
- `src/audit.ts` — MODIFY: add `AuditAnchorSchema` + `AuditIssueSchema.anchor`
- `src/run-archive.ts` — CREATE: `RunArchiveEvent` union + `RunMeta` + `RunIndexEntry` schemas
- `src/index.ts` — MODIFY: re-export run-archive

**writing-core**
- `src/run-archive/anchor-matcher.ts` — CREATE: `computeAnchor(evidence, prose)` pure fn
- `src/run-archive/run-archive-store.ts` — CREATE: `RunArchiveStore` interface + `Noop` + `InMemory`
- `src/run-archive/fs-run-archive-store.ts` — CREATE: `FsRunArchiveStore`
- `src/pipeline/agent-registry.ts` — MODIFY: add `AgentContext.onAgentDelta`
- `src/pipeline/pipeline.ts` — MODIFY: `streamSink` field + `setStreamSink()` + set ctx in `invokeAgent`
- `src/index.ts` — MODIFY: export new run-archive symbols + `AgentDelta` type

**writing-agents**
- `src/base.ts` — MODIFY: `invoke()` branches execute/stream; add `streamsText` getter
- `src/planner.ts` / `src/writer.ts` / `src/reviser.ts` — MODIFY: override `streamsText = true`
- `src/auditor.ts` — MODIFY: stamp `anchor` onto issues after parse

**desktop/main**
- `src/ipc/run-recorder.ts` — CREATE: `RunRecorder` (throttle + broadcast + persist)
- `src/book/pipeline-host.ts` — MODIFY: construct `FsRunArchiveStore`, expose on handle
- `src/ipc/pipeline-handlers.ts` — MODIFY: create recorder, `setStreamSink`, finalize on end
- `src/ipc/runs-handlers.ts` — CREATE: `runs:list` / `runs:read` handlers
- `packages/desktop/shared/ipc-contract.ts` — MODIFY: new events + requests
- `packages/desktop/preload/index.ts` — MODIFY: expose `onPipelineStream` / `runs.*`

**Out of scope (3b/3c):** any renderer component, `TranscriptDivision`, drawer page, replay UI, inline audit cards.

---

## Task 1: `AuditIssue.anchor` field (contracts)

**Files:**
- Modify: `packages/writing-contracts/src/audit.ts:42-58`
- Test: `packages/writing-contracts/src/audit.test.ts` (create if absent)

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-contracts/src/audit.test.ts
import { describe, it, expect } from 'vitest'
import { AuditIssueSchema } from './audit.js'

describe('AuditIssue.anchor', () => {
  it('parses an issue WITHOUT anchor (back-compat)', () => {
    const issue = AuditIssueSchema.parse({
      id: 'i1', severity: 'warn', dimension: 'Pacing', description: 'slow open',
    })
    expect(issue.anchor).toBeUndefined()
  })

  it('parses an issue WITH a full anchor', () => {
    const issue = AuditIssueSchema.parse({
      id: 'i2', severity: 'block', dimension: 'OOC', description: 'voice off',
      anchor: { line: 4, charStart: 10, charEnd: 22, matchQuality: 'exact' },
    })
    expect(issue.anchor).toEqual({ line: 4, charStart: 10, charEnd: 22, matchQuality: 'exact' })
  })

  it('accepts anchor with only matchQuality (none case)', () => {
    const issue = AuditIssueSchema.parse({
      id: 'i3', severity: 'info', dimension: 'X', description: 'y',
      anchor: { matchQuality: 'none' },
    })
    expect(issue.anchor?.matchQuality).toBe('none')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-contracts test -- audit.test`
Expected: FAIL — `anchor` stripped / unknown (schema has no anchor yet).

- [ ] **Step 3: Add the schema**

In `packages/writing-contracts/src/audit.ts`, after `AuditModuleSchema` (line 38) add:

```ts
export const AuditAnchorSchema = z.object({
  /** 1-based line number in the chapter prose where the issue applies. */
  line: z.number().int().positive().optional(),
  /** Optional char offsets (into the full prose) for finer placement. */
  charStart: z.number().int().nonnegative().optional(),
  charEnd: z.number().int().nonnegative().optional(),
  /** How confidently the evidence quote was located in the prose. */
  matchQuality: z.enum(["exact", "fuzzy", "none"]),
});
export type AuditAnchor = z.infer<typeof AuditAnchorSchema>;
```

Then add to `AuditIssueSchema` (inside the `z.object({...})`, after `module:` at line 57):

```ts
  // P6-3a: where in the chapter prose this issue applies, so 3b can inline
  // the comment card at the offending line. Optional for back-compat.
  anchor: AuditAnchorSchema.optional(),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-contracts test -- audit.test`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-contracts/src/audit.ts packages/writing-contracts/src/audit.test.ts
git commit -m "feat(p6-3a): add AuditIssue.anchor for inline comment placement"
```

---

## Task 2: Run-archive event envelope schema (contracts)

**Files:**
- Create: `packages/writing-contracts/src/run-archive.ts`
- Modify: `packages/writing-contracts/src/index.ts`
- Test: `packages/writing-contracts/src/run-archive.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-contracts/src/run-archive.test.ts
import { describe, it, expect } from 'vitest'
import { RunArchiveEventSchema, RunMetaSchema } from './run-archive.js'

describe('RunArchiveEvent', () => {
  it('parses each event variant by discriminator', () => {
    const variants = [
      { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' },
      { type: 'stage-entered', t: 100, stage: 'planning', agent: 'planner' },
      { type: 'delta', t: 110, stage: 'planning', agent: 'planner', kind: 'thinking', text: '想…' },
      { type: 'delta', t: 220, stage: 'writing', agent: 'writer', kind: 'text', text: '夜色…' },
      { type: 'stage-exited', t: 500, stage: 'writing', model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
      { type: 'run-ended', t: 900, terminated: 'completed', totals: { tokens: { prompt: 3, completion: 4 }, cost: 0.02, durationMs: 900 } },
    ]
    for (const v of variants) expect(RunArchiveEventSchema.parse(v).type).toBe(v.type)
  })

  it('rejects an unknown event type', () => {
    expect(() => RunArchiveEventSchema.parse({ type: 'bogus', t: 0 })).toThrow()
  })

  it('parses RunMeta', () => {
    const meta = RunMetaSchema.parse({
      runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
      status: 'running', recordingComplete: true,
    })
    expect(meta.status).toBe('running')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-contracts test -- run-archive.test`
Expected: FAIL — module `./run-archive.js` not found.

- [ ] **Step 3: Create the schema file**

```ts
// packages/writing-contracts/src/run-archive.ts
/**
 * Run archive — the on-disk recording of one pipeline run, replayable as a
 * live "theatre" (P6-3a). One run = one chapter launch; same-chapter re-runs
 * are separate runs. Stored as <bookRoot>/.swarm/runs/<runId>/events.jsonl
 * (one event per line) + meta.json.
 *
 * `t` is milliseconds since run start, so replay can reproduce the original
 * cadence. `delta` rows carry THROTTLE-MERGED segments (not raw tokens).
 */
import { z } from "zod";
import { AuditReportSchema } from "./audit.js";

export const StreamChannelSchema = z.enum(["text", "thinking"]);
export type StreamChannel = z.infer<typeof StreamChannelSchema>;

const TokensSchema = z.object({
  prompt: z.number().int().nonnegative(),
  completion: z.number().int().nonnegative(),
});

export const RunArchiveEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run-started"),
    t: z.number().int().nonnegative(),
    runId: z.string(),
    chapter: z.number().int().nonnegative(),
    bookId: z.string(),
  }),
  z.object({
    type: z.literal("stage-entered"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
  }),
  z.object({
    type: z.literal("delta"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    agent: z.string(),
    kind: StreamChannelSchema,
    text: z.string(),
  }),
  z.object({
    type: z.literal("stage-exited"),
    t: z.number().int().nonnegative(),
    stage: z.string(),
    model: z.string().optional(),
    tokens: TokensSchema.optional(),
    cost: z.number().optional(),
  }),
  z.object({
    type: z.literal("audit-report"),
    t: z.number().int().nonnegative(),
    report: AuditReportSchema,
  }),
  z.object({
    type: z.literal("run-ended"),
    t: z.number().int().nonnegative(),
    terminated: z.enum(["completed", "aborted", "errored"]),
    totals: z.object({
      tokens: TokensSchema,
      cost: z.number(),
      durationMs: z.number().int().nonnegative(),
    }),
  }),
]);
export type RunArchiveEvent = z.infer<typeof RunArchiveEventSchema>;

export const RunMetaSchema = z.object({
  runId: z.string(),
  chapter: z.number().int().nonnegative(),
  bookId: z.string(),
  startedAt: z.number().int().nonnegative(), // epoch ms
  endedAt: z.number().int().nonnegative().optional(),
  status: z.enum(["running", "completed", "aborted", "errored"]),
  totals: z
    .object({ tokens: TokensSchema, cost: z.number(), durationMs: z.number().int().nonnegative() })
    .optional(),
  /** False when a disk write failed mid-run (replay will be partial). */
  recordingComplete: z.boolean(),
});
export type RunMeta = z.infer<typeof RunMetaSchema>;

export const RunIndexEntrySchema = z.object({
  runId: z.string(),
  chapter: z.number().int().nonnegative(),
  startedAt: z.number().int().nonnegative(),
  status: RunMetaSchema.shape.status,
});
export type RunIndexEntry = z.infer<typeof RunIndexEntrySchema>;
```

- [ ] **Step 4: Re-export + run test**

Append to `packages/writing-contracts/src/index.ts`:

```ts
export * from "./run-archive.js";
```

Run: `pnpm --filter @muses/writing-contracts test -- run-archive.test`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-contracts/src/run-archive.ts packages/writing-contracts/src/run-archive.test.ts packages/writing-contracts/src/index.ts
git commit -m "feat(p6-3a): run-archive event envelope + RunMeta schemas"
```

---

## Task 3: `computeAnchor` evidence→line matcher (writing-core, pure fn)

**Files:**
- Create: `packages/writing-core/src/run-archive/anchor-matcher.ts`
- Test: `packages/writing-core/src/run-archive/anchor-matcher.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-core/src/run-archive/anchor-matcher.test.ts
import { describe, it, expect } from 'vitest'
import { computeAnchor } from './anchor-matcher.js'

const prose = [
  '第一行没问题。',          // line 1
  '第二行也还好。',          // line 2
  '第三行平淡。',            // line 3
  '他笑着说：“走吧。”',      // line 4
  '第五行收尾。',            // line 5
].join('\n')

describe('computeAnchor', () => {
  it('exact substring → exact, correct 1-based line', () => {
    const a = computeAnchor('他笑着说：“走吧。”', prose)
    expect(a.matchQuality).toBe('exact')
    expect(a.line).toBe(4)
    expect(a.charStart).toBeGreaterThanOrEqual(0)
  })

  it('whitespace-insensitive paraphrase → fuzzy', () => {
    const a = computeAnchor('他笑着说： “走吧。”', prose) // extra space
    expect(a.matchQuality).toBe('fuzzy')
    expect(a.line).toBe(4)
  })

  it('duplicate evidence → first occurrence', () => {
    const dup = '重复句。\n重复句。'
    const a = computeAnchor('重复句。', dup)
    expect(a.line).toBe(1)
  })

  it('no match → none, no line', () => {
    const a = computeAnchor('完全不存在的句子', prose)
    expect(a.matchQuality).toBe('none')
    expect(a.line).toBeUndefined()
  })

  it('empty/undefined evidence → none', () => {
    expect(computeAnchor(undefined, prose).matchQuality).toBe('none')
    expect(computeAnchor('', prose).matchQuality).toBe('none')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- anchor-matcher`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the pure function**

```ts
// packages/writing-core/src/run-archive/anchor-matcher.ts
/**
 * computeAnchor — locate an auditor's `evidence` quote inside the chapter
 * prose so 3b can inline the comment card at the offending line.
 *
 * Strategy (deterministic):
 *   1. exact substring → matchQuality 'exact'
 *   2. whitespace-normalized substring → matchQuality 'fuzzy'
 *   3. neither → matchQuality 'none' (issue still surfaces, unplaced)
 * Ties resolve to the FIRST occurrence. Pure: same inputs → same output.
 */
import type { AuditAnchor } from "@muses/writing-contracts";

/** 1-based line number containing the char offset `idx` in `text`. */
function lineOfOffset(text: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

export function computeAnchor(
  evidence: string | undefined,
  prose: string,
): AuditAnchor {
  const quote = (evidence ?? "").trim();
  if (quote.length === 0) return { matchQuality: "none" };

  // 1. exact
  const exactIdx = prose.indexOf(quote);
  if (exactIdx >= 0) {
    return {
      matchQuality: "exact",
      line: lineOfOffset(prose, exactIdx),
      charStart: exactIdx,
      charEnd: exactIdx + quote.length,
    };
  }

  // 2. fuzzy — strip all whitespace from both, map the hit back to an offset
  //    in the original prose by walking non-whitespace chars.
  const stripWs = (s: string): string => s.replace(/\s+/g, "");
  const needle = stripWs(quote);
  if (needle.length === 0) return { matchQuality: "none" };

  // Build prose-without-ws and a parallel map: compactIndex → originalIndex.
  const map: number[] = [];
  let compact = "";
  for (let i = 0; i < prose.length; i++) {
    const ch = prose[i]!;
    if (!/\s/.test(ch)) {
      compact += ch;
      map.push(i);
    }
  }
  const hit = compact.indexOf(needle);
  if (hit >= 0) {
    const originalStart = map[hit]!;
    const originalEnd = map[Math.min(hit + needle.length - 1, map.length - 1)]! + 1;
    return {
      matchQuality: "fuzzy",
      line: lineOfOffset(prose, originalStart),
      charStart: originalStart,
      charEnd: originalEnd,
    };
  }

  return { matchQuality: "none" };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- anchor-matcher`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/run-archive/anchor-matcher.ts packages/writing-core/src/run-archive/anchor-matcher.test.ts
git commit -m "feat(p6-3a): computeAnchor evidence->line matcher (pure)"
```

---

## Task 4: `RunArchiveStore` interface + Noop + InMemory (writing-core)

**Files:**
- Create: `packages/writing-core/src/run-archive/run-archive-store.ts`
- Test: `packages/writing-core/src/run-archive/run-archive-store.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-core/src/run-archive/run-archive-store.test.ts
import { describe, it, expect } from 'vitest'
import { NoopRunArchiveStore, InMemoryRunArchiveStore } from './run-archive-store.js'
import type { RunMeta } from '@muses/writing-contracts'

const meta = (over: Partial<RunMeta> = {}): RunMeta => ({
  runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
  status: 'running', recordingComplete: true, ...over,
})

describe('NoopRunArchiveStore', () => {
  it('swallows writes, lists nothing, no crash', () => {
    const s = new NoopRunArchiveStore()
    s.beginRun(meta())
    s.appendEvent('r1', { type: 'stage-entered', t: 1, stage: 'planning', agent: 'planner' })
    s.finalizeRun(meta({ status: 'completed' }))
    expect(s.list()).toEqual([])
  })
})

describe('InMemoryRunArchiveStore', () => {
  it('round-trips events + meta and lists by startedAt desc', () => {
    const s = new InMemoryRunArchiveStore()
    s.beginRun(meta({ runId: 'rA', startedAt: 1000 }))
    s.beginRun(meta({ runId: 'rB', startedAt: 2000 }))
    s.appendEvent('rA', { type: 'delta', t: 5, stage: 'writing', agent: 'writer', kind: 'text', text: '夜' })
    s.finalizeRun(meta({ runId: 'rA', status: 'completed' }))

    const list = s.list()
    expect(list.map((e) => e.runId)).toEqual(['rB', 'rA']) // newest first
    expect(s.readEvents('rA')).toHaveLength(1)
    expect(s.readMeta('rA').status).toBe('completed')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- run-archive-store`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement interface + two impls**

```ts
// packages/writing-core/src/run-archive/run-archive-store.ts
/**
 * RunArchiveStore — durable record of pipeline runs (P6-3a). Mirrors the
 * ArchiveStore pattern: interface here, Fs impl alongside, Noop default.
 *
 * Failure policy DIFFERS from ArchiveStore: recording must NEVER break the
 * pipeline (spec §5.3). The Fs impl swallows write errors (warns + marks
 * recordingComplete=false). The store methods themselves do not throw on
 * write failure.
 */
import type {
  RunArchiveEvent,
  RunIndexEntry,
  RunMeta,
} from "@muses/writing-contracts";

export interface RunArchiveStore {
  /** Create the run dir + write meta.json (status: running). */
  beginRun(meta: RunMeta): void;
  /** Append one event line to the run's events.jsonl. */
  appendEvent(runId: string, event: RunArchiveEvent): void;
  /** Rewrite meta.json with terminal status + totals. */
  finalizeRun(meta: RunMeta): void;
  /** Newest-first list of recorded runs. */
  list(): readonly RunIndexEntry[];
  /** Full event stream for a run (for replay). */
  readEvents(runId: string): readonly RunArchiveEvent[];
  /** Meta for a run. */
  readMeta(runId: string): RunMeta;
}

/** Default when no book is active (scratch). Swallows everything. */
export class NoopRunArchiveStore implements RunArchiveStore {
  beginRun(_meta: RunMeta): void {}
  appendEvent(_runId: string, _event: RunArchiveEvent): void {}
  finalizeRun(_meta: RunMeta): void {}
  list(): readonly RunIndexEntry[] {
    return [];
  }
  readEvents(_runId: string): readonly RunArchiveEvent[] {
    return [];
  }
  readMeta(_runId: string): RunMeta {
    throw new Error("NoopRunArchiveStore: nothing to read");
  }
}

/** Test fixture. */
export class InMemoryRunArchiveStore implements RunArchiveStore {
  private readonly metas = new Map<string, RunMeta>();
  private readonly events = new Map<string, RunArchiveEvent[]>();

  beginRun(meta: RunMeta): void {
    this.metas.set(meta.runId, meta);
    if (!this.events.has(meta.runId)) this.events.set(meta.runId, []);
  }
  appendEvent(runId: string, event: RunArchiveEvent): void {
    const arr = this.events.get(runId) ?? [];
    arr.push(event);
    this.events.set(runId, arr);
  }
  finalizeRun(meta: RunMeta): void {
    this.metas.set(meta.runId, meta);
  }
  list(): readonly RunIndexEntry[] {
    return [...this.metas.values()]
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((m) => ({
        runId: m.runId,
        chapter: m.chapter,
        startedAt: m.startedAt,
        status: m.status,
      }));
  }
  readEvents(runId: string): readonly RunArchiveEvent[] {
    return this.events.get(runId) ?? [];
  }
  readMeta(runId: string): RunMeta {
    const m = this.metas.get(runId);
    if (!m) throw new Error(`InMemoryRunArchiveStore: no run ${runId}`);
    return m;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/writing-core test -- run-archive-store`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/run-archive/run-archive-store.ts packages/writing-core/src/run-archive/run-archive-store.test.ts
git commit -m "feat(p6-3a): RunArchiveStore interface + Noop + InMemory"
```

---

## Task 5: `FsRunArchiveStore` (writing-core)

**Files:**
- Create: `packages/writing-core/src/run-archive/fs-run-archive-store.ts`
- Test: `packages/writing-core/src/run-archive/fs-run-archive-store.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-core/src/run-archive/fs-run-archive-store.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { FsRunArchiveStore } from './fs-run-archive-store.js'
import type { RunMeta } from '@muses/writing-contracts'

let root: string
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'runs-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const meta = (over: Partial<RunMeta> = {}): RunMeta => ({
  runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
  status: 'running', recordingComplete: true, ...over,
})

describe('FsRunArchiveStore', () => {
  it('writes events.jsonl + meta.json and round-trips', () => {
    const s = new FsRunArchiveStore({ rootDir: root })
    s.beginRun(meta())
    s.appendEvent('r1', { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' })
    s.appendEvent('r1', { type: 'delta', t: 5, stage: 'writing', agent: 'writer', kind: 'text', text: '夜色' })
    s.finalizeRun(meta({ status: 'completed', endedAt: 2000, totals: { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 1000 } }))

    expect(existsSync(path.join(root, '.swarm', 'runs', 'r1', 'events.jsonl'))).toBe(true)
    const lines = readFileSync(path.join(root, '.swarm', 'runs', 'r1', 'events.jsonl'), 'utf-8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(s.readEvents('r1')).toHaveLength(2)
    expect(s.readMeta('r1').status).toBe('completed')
  })

  it('lists runs newest-first', () => {
    const s = new FsRunArchiveStore({ rootDir: root })
    s.beginRun(meta({ runId: 'rA', startedAt: 1000 }))
    s.finalizeRun(meta({ runId: 'rA', status: 'completed' }))
    s.beginRun(meta({ runId: 'rB', startedAt: 2000 }))
    s.finalizeRun(meta({ runId: 'rB', status: 'completed' }))
    expect(s.list().map((e) => e.runId)).toEqual(['rB', 'rA'])
  })

  it('appendEvent does NOT throw when the run dir is missing (resilience)', () => {
    const s = new FsRunArchiveStore({ rootDir: root })
    // no beginRun → dir absent; must not throw
    expect(() => s.appendEvent('ghost', { type: 'stage-entered', t: 1, stage: 'planning', agent: 'planner' })).not.toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- fs-run-archive-store`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement (mirror fs-archive-store.ts patterns)**

```ts
// packages/writing-core/src/run-archive/fs-run-archive-store.ts
/**
 * FsRunArchiveStore — production impl. Layout:
 *   <rootDir>/.swarm/runs/<runId>/events.jsonl   (append-only, one event/line)
 *   <rootDir>/.swarm/runs/<runId>/meta.json      (rewritten on begin + finalize)
 *
 * Resilience (spec §5.3): write methods NEVER throw. A failure is logged and
 * the run is left with recordingComplete=false. Read methods DO throw (a
 * missing/corrupt run is a real error for the caller).
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  RunArchiveEventSchema,
  RunMetaSchema,
  type RunArchiveEvent,
  type RunIndexEntry,
  type RunMeta,
} from "@muses/writing-contracts";
import type { RunArchiveStore } from "./run-archive-store.js";

export interface FsRunArchiveStoreOptions {
  readonly rootDir: string;
}

function assertSafeRunId(id: string): void {
  if (id.length === 0 || id.includes("/") || id.includes("\\") || id.includes("..") || id.includes(":")) {
    throw new Error(`FsRunArchiveStore: unsafe runId "${id}"`);
  }
}

export class FsRunArchiveStore implements RunArchiveStore {
  private readonly runsDir: string;

  constructor(options: FsRunArchiveStoreOptions) {
    this.runsDir = path.join(path.resolve(options.rootDir), ".swarm", "runs");
  }

  private dirOf(runId: string): string {
    assertSafeRunId(runId);
    return path.join(this.runsDir, runId);
  }

  beginRun(meta: RunMeta): void {
    try {
      const dir = this.dirOf(meta.runId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf-8");
    } catch (e) {
      console.warn(`FsRunArchiveStore.beginRun failed for ${meta.runId}:`, e);
    }
  }

  appendEvent(runId: string, event: RunArchiveEvent): void {
    try {
      const dir = this.dirOf(runId);
      if (!existsSync(dir)) return; // run not begun / disk gone — drop silently
      appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(event) + "\n", "utf-8");
    } catch (e) {
      console.warn(`FsRunArchiveStore.appendEvent failed for ${runId}:`, e);
    }
  }

  finalizeRun(meta: RunMeta): void {
    try {
      const dir = this.dirOf(meta.runId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf-8");
    } catch (e) {
      console.warn(`FsRunArchiveStore.finalizeRun failed for ${meta.runId}:`, e);
    }
  }

  list(): readonly RunIndexEntry[] {
    if (!existsSync(this.runsDir)) return [];
    const entries: RunIndexEntry[] = [];
    for (const d of readdirSync(this.runsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const metaPath = path.join(this.runsDir, d.name, "meta.json");
      if (!existsSync(metaPath)) continue;
      try {
        const meta = RunMetaSchema.parse(JSON.parse(readFileSync(metaPath, "utf-8")));
        entries.push({ runId: meta.runId, chapter: meta.chapter, startedAt: meta.startedAt, status: meta.status });
      } catch {
        // allow-silent-fallback: corrupt meta.json — skip from index
      }
    }
    return entries.sort((a, b) => b.startedAt - a.startedAt);
  }

  readEvents(runId: string): readonly RunArchiveEvent[] {
    const file = path.join(this.dirOf(runId), "events.jsonl");
    if (!existsSync(file)) throw new Error(`FsRunArchiveStore: no events for ${runId}`);
    return readFileSync(file, "utf-8")
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .map((l) => RunArchiveEventSchema.parse(JSON.parse(l)));
  }

  readMeta(runId: string): RunMeta {
    const file = path.join(this.dirOf(runId), "meta.json");
    if (!existsSync(file)) throw new Error(`FsRunArchiveStore: no meta for ${runId}`);
    return RunMetaSchema.parse(JSON.parse(readFileSync(file, "utf-8")));
  }
}
```

- [ ] **Step 4: Export from writing-core index + run test**

Add to `packages/writing-core/src/index.ts` (near the archive exports):

```ts
export * from "./run-archive/anchor-matcher.js";
export * from "./run-archive/run-archive-store.js";
export * from "./run-archive/fs-run-archive-store.js";
```

Run: `pnpm --filter @muses/writing-core test -- fs-run-archive-store`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/run-archive/fs-run-archive-store.ts packages/writing-core/src/run-archive/fs-run-archive-store.test.ts packages/writing-core/src/index.ts
git commit -m "feat(p6-3a): FsRunArchiveStore (.swarm/runs/<runId>/) + core exports"
```

---

## Task 6: `AgentContext.onAgentDelta` + `Pipeline.setStreamSink` (writing-core)

**Files:**
- Modify: `packages/writing-core/src/pipeline/agent-registry.ts:18-29`
- Modify: `packages/writing-core/src/pipeline/pipeline.ts` (field + setter + invokeAgent ctx)
- Modify: `packages/writing-core/src/index.ts` (export `AgentDelta`)
- Test: `packages/writing-core/src/pipeline/pipeline-stream-sink.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-core/src/pipeline/pipeline-stream-sink.test.ts
import { describe, it, expect } from 'vitest'
import type { AgentDelta } from '../index.js'
import type { AgentContext, AgentHandler } from './agent-registry.js'

// A fake handler that echoes whether ctx.onAgentDelta was provided.
describe('Pipeline stream sink threading', () => {
  it('AgentContext carries an optional onAgentDelta', () => {
    const seen: AgentDelta[] = []
    const ctx = {
      onAgentDelta: (d: AgentDelta) => seen.push(d),
    } as unknown as AgentContext
    ctx.onAgentDelta?.({ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜' })
    expect(seen).toEqual([{ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜' }])
  })
})
```

> Note: a full Pipeline integration test for `setStreamSink` requires the
> Pipeline's heavy constructor; the sink-threading behavior is covered
> end-to-end in Task 7 (BaseAgent) with a mock runtime. This task's test
> only locks the `AgentDelta` type + `onAgentDelta` slot.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-core test -- pipeline-stream-sink`
Expected: FAIL — `AgentDelta` not exported.

- [ ] **Step 3a: Add `AgentDelta` + `onAgentDelta` to AgentContext**

In `packages/writing-core/src/pipeline/agent-registry.ts`, add the type above `AgentContext` and a field inside it:

```ts
/** P6-3a: a single streamed delta from an agent's LLM call. */
export interface AgentDelta {
  readonly agent: string;
  readonly stage: string;
  readonly kind: "text" | "thinking";
  readonly delta: string;
}
```

Add inside `AgentContext` (after `route` at line 28):

```ts
  /**
   * P6-3a: optional streaming sink. When present, stream-capable agents
   * (planner/writer/reviser for text; all for thinking) forward token
   * deltas here. Absent → agents use the buffered execute() path.
   */
  readonly onAgentDelta?: (d: AgentDelta) => void;
```

- [ ] **Step 3b: Add `streamSink` + `setStreamSink` to Pipeline, wire into `invokeAgent`**

In `packages/writing-core/src/pipeline/pipeline.ts`:

Add a private field near `private routeOverride` (search for `routeOverride`):

```ts
  private streamSink: ((d: AgentDelta) => void) | null = null;
```

Add `AgentDelta` to the `agent-registry.js` import at line 36:

```ts
import { AgentRegistry, type AgentContext, type AgentDelta } from "./agent-registry.js";
```

Add a public setter (near `setRouter` — search for `setRouter`):

```ts
  /**
   * P6-3a: hot-swap the streaming sink (mirrors setRouter). Main process
   * sets this per-run so agent deltas reach the RunRecorder; clears (null)
   * at run end.
   */
  setStreamSink(sink: ((d: AgentDelta) => void) | null): void {
    this.streamSink = sink;
  }
```

In `invokeAgent` (line 1571), add `onAgentDelta` to the `ctx` object:

```ts
    const ctx: AgentContext = {
      runtime: this.runtime,
      bus: this.bus,
      bookId: this.bookId,
      chapter: this.chapter(),
      stage,
      route,
      ...(signal ? { signal } : {}),
      ...(this.streamSink ? { onAgentDelta: this.streamSink } : {}),
    };
```

- [ ] **Step 3c: Export `AgentDelta`**

Ensure `packages/writing-core/src/index.ts` re-exports it (the registry is already exported; confirm `AgentDelta` is included — if the index uses an explicit list, add `AgentDelta`).

- [ ] **Step 4: Run test + typecheck**

Run: `pnpm --filter @muses/writing-core test -- pipeline-stream-sink && pnpm --filter @muses/writing-core typecheck`
Expected: PASS + typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-core/src/pipeline/agent-registry.ts packages/writing-core/src/pipeline/pipeline.ts packages/writing-core/src/pipeline/pipeline-stream-sink.test.ts packages/writing-core/src/index.ts
git commit -m "feat(p6-3a): AgentContext.onAgentDelta + Pipeline.setStreamSink"
```

---

## Task 7: `BaseAgent` stream path + `streamsText` flag (writing-agents)

**This is the highest-risk task — the regression red line lives here.** `stream()`'s parsed result MUST equal `execute()`'s.

**Files:**
- Modify: `packages/writing-agents/src/base.ts:61-78`
- Modify: `packages/writing-agents/src/planner.ts`, `writer.ts`, `reviser.ts` (add `streamsText`)
- Test: `packages/writing-agents/src/base-stream.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-agents/src/base-stream.test.ts
import { describe, it, expect, vi } from 'vitest'
import type { AgentContext, AgentRuntime, AgentDelta } from '@muses/writing-core'
import { WriterAgent } from './writer.js'
import { AuditorAgent } from './auditor.js'

// Minimal fake runtime: stream() fires deltas then resolves like execute().
function fakeRuntime(content: string): { runtime: AgentRuntime; streamCalls: number; executeCalls: number } {
  const state = { streamCalls: 0, executeCalls: 0 }
  const result = { content, sessionId: 's', tokens: { prompt: 1, completion: 1 } }
  const runtime = {
    async execute() { state.executeCalls++; return result },
    async stream(_req, cb) {
      state.streamCalls++
      cb.onTextDelta?.('夜色')
      cb.onTextDelta?.('压下来')
      return result
    },
  } as unknown as AgentRuntime
  return { runtime, ...state, get streamCalls() { return state.streamCalls }, get executeCalls() { return state.executeCalls } } as never
}

const writerRaw = '=== CHAPTER_TITLE ===\n夜\n=== CHAPTER_CONTENT ===\n夜色压下来，街灯一盏盏亮起，照着空荡的长街，没有人说话。\n=== CHAPTER_END ===\n'

function ctxWith(runtime: AgentRuntime, sink?: (d: AgentDelta) => void): AgentContext {
  return {
    runtime, bus: { emit() {} } as never, bookId: 'b', chapter: 1,
    stage: 'writing', route: { matched: true, provider: 'p', model: 'm', temperature: 0.7 } as never,
    ...(sink ? { onAgentDelta: sink } : {}),
  } as unknown as AgentContext
}

describe('BaseAgent streaming', () => {
  it('writer with sink → uses stream() and forwards text deltas', async () => {
    const fr = fakeRuntime(writerRaw)
    const deltas: AgentDelta[] = []
    const out = await new WriterAgent().invoke(
      { context: { ruleStack: {}, styleAnchors: [], contextPackage: { recentSummaries: [], relevantHooks: [], relevantCharacters: [], plan: { frontmatter: { chapter: 1 } } } } as never, memo: 'm', targetWords: 10 },
      ctxWith(fr.runtime, (d) => deltas.push(d)),
    )
    expect((fr as never as { streamCalls: number }).streamCalls).toBe(1)
    expect(deltas.filter((d) => d.kind === 'text').length).toBeGreaterThan(0)
    expect(out.chapterText).toContain('夜色压下来')   // parse identical to execute()
  })

  it('writer WITHOUT sink → uses execute()', async () => {
    const fr = fakeRuntime(writerRaw)
    await new WriterAgent().invoke(
      { context: { ruleStack: {}, styleAnchors: [], contextPackage: { recentSummaries: [], relevantHooks: [], relevantCharacters: [], plan: { frontmatter: { chapter: 1 } } } } as never, memo: 'm', targetWords: 10 },
      ctxWith(fr.runtime),
    )
    expect((fr as never as { executeCalls: number }).executeCalls).toBe(1)
    expect((fr as never as { streamCalls: number }).streamCalls).toBe(0)
  })
})
```

> The exact WriterInput shape may need light adjustment to satisfy the real
> parser (it enforces a soft-min word count — the sample prose above clears
> a targetWords of 10). Keep the prose long enough to pass `countChineseLikeWords ≥ softMin`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-agents test -- base-stream`
Expected: FAIL — writer still always calls execute(); `streamCalls` is 0.

- [ ] **Step 3a: Branch `BaseAgent.invoke`**

Replace `BaseAgent.invoke` (lines 61-78) in `packages/writing-agents/src/base.ts`:

```ts
  /**
   * P6-3a: when ctx.onAgentDelta is present, dispatch through runtime.stream()
   * and forward deltas. thinking deltas always forward (all agents); text
   * deltas forward only for prose agents (streamsText). The resolved result
   * shape is identical to execute(), so parseResponse is unchanged.
   */
  protected get streamsText(): boolean {
    return false;
  }

  async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
    const prompt = this.loadOwnPrompt();
    const userMessage = this.buildUserMessage(input, ctx);
    const req = {
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        { role: "system" as const, content: prompt.systemPrompt },
        { role: "user" as const, content: userMessage },
      ],
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    };

    const sink = ctx.onAgentDelta;
    const result = sink
      ? await ctx.runtime.stream(req, {
          onThinkingDelta: (delta) =>
            sink({ agent: this.name, stage: ctx.stage, kind: "thinking", delta }),
          ...(this.streamsText
            ? {
                onTextDelta: (delta) =>
                  sink({ agent: this.name, stage: ctx.stage, kind: "text", delta }),
              }
            : {}),
        })
      : await ctx.runtime.execute(req);

    this.assertRuntimeResultUsable(result);
    return this.parseResponse(result.content, input, ctx);
  }
```

> `assertRuntimeResultUsable` is `private`; keep it private and called as before.
> `AgentContext` already imports from writing-core; no new import needed beyond
> what `ctx.onAgentDelta` provides (typed via AgentContext).

- [ ] **Step 3b: Override `streamsText` in the three prose agents**

In `packages/writing-agents/src/writer.ts`, inside `WriterAgent` (after `override readonly name`):

```ts
  protected override get streamsText(): boolean {
    return true;
  }
```

Do the same in `packages/writing-agents/src/planner.ts` (`PlannerAgent`) and
`packages/writing-agents/src/reviser.ts` (`ReviserAgent`).

- [ ] **Step 4: Run test + full agents suite (regression red line)**

Run: `pnpm --filter @muses/writing-agents test`
Expected: PASS — `base-stream` green AND every pre-existing agent test still green (parse paths unchanged).

- [ ] **Step 5: Commit**

```bash
git add packages/writing-agents/src/base.ts packages/writing-agents/src/writer.ts packages/writing-agents/src/planner.ts packages/writing-agents/src/reviser.ts packages/writing-agents/src/base-stream.test.ts
git commit -m "feat(p6-3a): BaseAgent stream path; planner/writer/reviser stream text"
```

---

## Task 8: Auditor stamps `anchor` onto issues (writing-agents)

**Files:**
- Modify: `packages/writing-agents/src/auditor.ts` (in `mergeReports` / where issues are finalized — search `mergeReports` and the chapter text it has access to)
- Test: `packages/writing-agents/src/auditor-anchor.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/writing-agents/src/auditor-anchor.test.ts
import { describe, it, expect } from 'vitest'
import { stampAnchors } from './auditor.js'
import type { AuditIssue } from '@muses/writing-contracts'

const prose = ['平静的一行。', '他冷笑一声，转身离去。', '尾声。'].join('\n')

describe('stampAnchors', () => {
  it('attaches an exact anchor when evidence is found', () => {
    const issues: AuditIssue[] = [
      { id: 'i1', severity: 'warn', dimension: 'OOC', description: 'x', evidence: '他冷笑一声，转身离去。' },
    ]
    const out = stampAnchors(issues, prose)
    expect(out[0]!.anchor?.line).toBe(2)
    expect(out[0]!.anchor?.matchQuality).toBe('exact')
  })

  it('stamps none when evidence missing/absent', () => {
    const issues: AuditIssue[] = [{ id: 'i2', severity: 'info', dimension: 'X', description: 'y' }]
    expect(stampAnchors(issues, prose)[0]!.anchor?.matchQuality).toBe('none')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/writing-agents test -- auditor-anchor`
Expected: FAIL — `stampAnchors` not exported.

- [ ] **Step 3: Add + use `stampAnchors`**

In `packages/writing-agents/src/auditor.ts`, import the matcher and add an exported helper:

```ts
import { computeAnchor } from "@muses/writing-core";
import type { AuditIssue } from "@muses/writing-contracts";

/**
 * P6-3a: stamp a line anchor onto every issue by locating its `evidence`
 * quote in the chapter prose. Pure; called once after merge so live + replay
 * + 3b all share one anchor.
 */
export function stampAnchors(
  issues: readonly AuditIssue[],
  chapterText: string,
): AuditIssue[] {
  return issues.map((issue) => ({
    ...issue,
    anchor: computeAnchor(issue.evidence, chapterText),
  }));
}
```

Then thread the chapter prose into the merge. **Confirmed shapes:** the auditor's
input field is `input.chapterText` (`AuditorInput.chapterText`), and the merge fn is
`mergeReports(chapter: number, moduleResults: ModulePartial[], meta: {...})` at
`auditor.ts:304`. Add a `chapterText` param:

```ts
// auditor.ts — change signature (line ~304):
function mergeReports(
  chapter: number,
  chapterText: string,                 // ADD
  moduleResults: ModulePartial[],
  meta: { agent: AgentRef; promptRef: PromptRef; model: string; provider: string },
): AuditReport {
  // ...where the merged issues array is assembled, wrap it:
  //   issues: stampAnchors(mergedIssues, chapterText),
}
```

And update the single call site in `invoke()` (line ~234) to pass `input.chapterText`:

```ts
  const report = mergeReports(input.chapter, input.chapterText, moduleResults, { /* meta */ });
```

- [ ] **Step 4: Run test + full agents suite**

Run: `pnpm --filter @muses/writing-agents test`
Expected: PASS — `auditor-anchor` green + existing auditor tests green.

- [ ] **Step 5: Commit**

```bash
git add packages/writing-agents/src/auditor.ts packages/writing-agents/src/auditor-anchor.test.ts
git commit -m "feat(p6-3a): auditor stamps evidence->line anchors onto issues"
```

---

## Task 9: `RunRecorder` — throttle + broadcast + persist (desktop/main)

**Files:**
- Create: `packages/desktop/main/ipc/run-recorder.ts`
- Test: `packages/desktop/main/ipc/run-recorder.test.ts`

The recorder owns: a per-(stage,kind) merge buffer, a ~33ms flush timer, `seq`
counter, and the relative-`t` clock. `now`, the flush scheduler, broadcast, and
store are all injected so the test can drive time deterministically.

- [ ] **Step 1: Write the failing test**

```ts
// packages/desktop/main/ipc/run-recorder.test.ts
import { describe, it, expect, vi } from 'vitest'
import { RunRecorder } from './run-recorder.js'
import { InMemoryRunArchiveStore } from '@muses/writing-core'
import type { RunArchiveEvent } from '@muses/writing-contracts'

function setup() {
  const store = new InMemoryRunArchiveStore()
  const broadcasts: Array<{ channel: string; payload: unknown }> = []
  let clock = 1000
  const rec = new RunRecorder({
    runId: 'r1', chapter: 12, bookId: 'b1',
    store,
    broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
    now: () => clock,
    // synchronous flush: invoke immediately instead of setTimeout
    scheduleFlush: (fn) => { fn(); return 0 as unknown as NodeJS.Timeout },
    clearFlush: () => {},
  })
  return { store, broadcasts, rec, tick: (ms: number) => { clock += ms } }
}

describe('RunRecorder', () => {
  it('begin writes meta + run-started, with relative t starting at 0', () => {
    const { store, rec } = setup()
    rec.begin()
    const ev = store.readEvents('r1')
    expect(ev[0]).toMatchObject({ type: 'run-started', t: 0, runId: 'r1', chapter: 12 })
    expect(store.readMeta('r1').status).toBe('running')
  })

  it('record merges same-kind deltas and broadcasts event:pipeline-stream with seq', () => {
    const { broadcasts, rec } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜色' })
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '压下来' })
    const streams = broadcasts.filter((b) => b.channel === 'event:pipeline-stream')
    expect(streams.length).toBeGreaterThan(0)
    expect((streams[0]!.payload as { seq: number }).seq).toBe(0)
    expect((streams[1]!.payload as { seq: number }).seq).toBe(1)
  })

  it('finalize force-flushes, writes run-ended + meta totals + done broadcast', () => {
    const { store, broadcasts, rec, tick } = setup()
    rec.begin()
    rec.stageEntered('writing', 'writer')
    rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: '夜' })
    tick(500)
    rec.finalize('completed', { tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: 500 })
    const ev = store.readEvents('r1')
    expect(ev.some((e: RunArchiveEvent) => e.type === 'run-ended')).toBe(true)
    expect(store.readMeta('r1').status).toBe('completed')
    expect(store.readMeta('r1').recordingComplete).toBe(true)
    expect(broadcasts.some((b) => b.channel === 'event:pipeline-stream-done')).toBe(true)
  })

  it('store write failure does NOT throw out of record()', () => {
    const { rec } = setup()
    rec.begin()
    // monkey-patch append to throw — recorder must swallow
    ;(rec as unknown as { store: { appendEvent: () => void } }).store.appendEvent = () => { throw new Error('disk full') }
    expect(() => rec.record({ agent: 'writer', stage: 'writing', kind: 'text', delta: 'x' })).not.toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- run-recorder`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement RunRecorder**

```ts
// packages/desktop/main/ipc/run-recorder.ts
/**
 * RunRecorder — one per pipeline run (P6-3a). Bridges agent deltas to both
 * the live UI (throttled event:pipeline-stream) and disk (events.jsonl via
 * RunArchiveStore). Same merged segment goes to both sinks, so live and
 * replay are byte-identical.
 *
 * Throttle: deltas of the same (stage,kind) accumulate; a scheduled flush
 * (~33ms ≈ 30fps) emits the merged segment. finalize() force-flushes.
 *
 * Resilience: every disk touch is inside the store (which swallows), and
 * record() never throws (spec §5.3).
 */
import type { BrowserWindow } from "electron";
import type {
  RunArchiveEvent,
  RunArchiveStore,
  RunMeta,
} from "@muses/writing-core";
import type { AgentDelta } from "@muses/writing-core";
import type { RendererEventName, RendererEvents } from "../../shared/ipc-contract.js";

type Broadcast = <T extends RendererEventName>(channel: T, payload: RendererEvents[T]) => void;

export interface RunRecorderOptions {
  readonly runId: string;
  readonly chapter: number;
  readonly bookId: string;
  readonly store: RunArchiveStore;
  readonly broadcast: Broadcast;
  /** epoch ms; injectable for tests. Default Date.now. */
  readonly now?: () => number;
  /** schedule a flush; default setTimeout(fn, 33). Injectable for tests. */
  readonly scheduleFlush?: (fn: () => void) => NodeJS.Timeout;
  readonly clearFlush?: (h: NodeJS.Timeout) => void;
}

interface PendingSeg {
  stage: string;
  agent: string;
  kind: "text" | "thinking";
  text: string;
}

export class RunRecorder {
  private readonly o: Required<Pick<RunRecorderOptions, "now" | "scheduleFlush" | "clearFlush">> &
    RunRecorderOptions;
  private readonly startedAt: number;
  private seq = 0;
  private pending: PendingSeg | null = null;
  private flushHandle: NodeJS.Timeout | null = null;
  private recordingComplete = true;
  private store: RunArchiveStore;

  constructor(options: RunRecorderOptions) {
    this.o = {
      now: options.now ?? (() => Date.now()),
      scheduleFlush: options.scheduleFlush ?? ((fn) => setTimeout(fn, 33)),
      clearFlush: options.clearFlush ?? ((h) => clearTimeout(h)),
      ...options,
    };
    this.store = options.store;
    this.startedAt = this.o.now();
  }

  private rel(): number {
    return Math.max(0, this.o.now() - this.startedAt);
  }

  private append(event: RunArchiveEvent): void {
    try {
      this.store.appendEvent(this.o.runId, event);
    } catch {
      this.recordingComplete = false;
    }
  }

  begin(): void {
    const meta: RunMeta = {
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
      startedAt: this.startedAt,
      status: "running",
      recordingComplete: true,
    };
    try {
      this.store.beginRun(meta);
    } catch {
      this.recordingComplete = false;
    }
    this.append({
      type: "run-started",
      t: 0,
      runId: this.o.runId,
      chapter: this.o.chapter,
      bookId: this.o.bookId,
    });
  }

  stageEntered(stage: string, agent: string): void {
    this.flush();
    this.append({ type: "stage-entered", t: this.rel(), stage, agent });
  }

  stageExited(
    stage: string,
    meta: { model?: string; tokens?: { prompt: number; completion: number }; cost?: number },
  ): void {
    this.flush();
    this.append({
      type: "stage-exited",
      t: this.rel(),
      stage,
      ...(meta.model ? { model: meta.model } : {}),
      ...(meta.tokens ? { tokens: meta.tokens } : {}),
      ...(meta.cost !== undefined ? { cost: meta.cost } : {}),
    });
  }

  auditReport(report: RunArchiveEvent extends { type: "audit-report" } ? never : unknown): void {
    // typed loosely to avoid importing AuditReport here; caller passes a valid report
    this.flush();
    this.append({ type: "audit-report", t: this.rel(), report } as RunArchiveEvent);
  }

  record(d: AgentDelta): void {
    if (this.pending && (this.pending.stage !== d.stage || this.pending.kind !== d.kind)) {
      this.flush();
    }
    if (!this.pending) {
      this.pending = { stage: d.stage, agent: d.agent, kind: d.kind, text: "" };
    }
    this.pending.text += d.delta;
    if (this.flushHandle === null) {
      this.flushHandle = this.o.scheduleFlush(() => this.flush());
    }
  }

  private flush(): void {
    if (this.flushHandle !== null) {
      this.o.clearFlush(this.flushHandle);
      this.flushHandle = null;
    }
    const seg = this.pending;
    if (!seg || seg.text.length === 0) {
      this.pending = null;
      return;
    }
    this.pending = null;
    const t = this.rel();
    this.append({ type: "delta", t, stage: seg.stage, agent: seg.agent, kind: seg.kind, text: seg.text });
    const seq = this.seq++;
    this.o.broadcast("event:pipeline-stream", {
      runId: this.o.runId,
      stage: seg.stage,
      agent: seg.agent,
      kind: seg.kind,
      delta: seg.text,
      seq,
    });
  }

  finalize(
    terminated: "completed" | "aborted" | "errored",
    totals: { tokens: { prompt: number; completion: number }; cost: number; durationMs: number },
  ): void {
    this.flush();
    this.append({ type: "run-ended", t: this.rel(), terminated, totals });
    const endedAt = this.o.now();
    try {
      this.store.finalizeRun({
        runId: this.o.runId,
        chapter: this.o.chapter,
        bookId: this.o.bookId,
        startedAt: this.startedAt,
        endedAt,
        status: terminated,
        totals,
        recordingComplete: this.recordingComplete,
      });
    } catch {
      /* swallow — recording is best-effort */
    }
    this.o.broadcast("event:pipeline-stream-done", {
      runId: this.o.runId,
      ok: terminated === "completed",
      ...(terminated !== "completed" ? { error: terminated } : {}),
    });
  }
}
```

> The `auditReport` param typing above is awkward; simplify during execution to
> `auditReport(report: AuditReport)` importing `AuditReport` from
> `@muses/writing-contracts`. The test for audit-report wiring is exercised in
> Task 10's integration; Task 9's tests cover begin/record/finalize/resilience.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- run-recorder`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/run-recorder.ts packages/desktop/main/ipc/run-recorder.test.ts
git commit -m "feat(p6-3a): RunRecorder — throttle deltas, broadcast + persist"
```

---

## Task 10: New IPC events + contract + preload (desktop/shared + preload)

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts` (RendererEvents + IpcRequest/IpcResponse)
- Modify: `packages/desktop/preload/index.ts` (onPipelineStream/Done + runs.list/read)
- Test: `packages/desktop/shared/ipc-contract.test.ts` (or the existing contract test — add cases)

- [ ] **Step 1: Write the failing test**

```ts
// add to packages/desktop/shared/ipc-contract.test.ts (or create)
import { describe, it, expectTypeOf } from 'vitest'
import type { RendererEvents, IpcRequest, IpcResponse } from './ipc-contract.js'
import type { RunIndexEntry, RunArchiveEvent, RunMeta } from '@muses/writing-contracts'

describe('P6-3a IPC contract', () => {
  it('declares pipeline stream events + runs channels', () => {
    expectTypeOf<RendererEvents['event:pipeline-stream']>().toMatchTypeOf<{
      runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number
    }>()
    expectTypeOf<RendererEvents['event:pipeline-stream-done']>().toMatchTypeOf<{
      runId: string; ok: boolean; error?: string
    }>()
    expectTypeOf<IpcResponse['runs:list']>().toMatchTypeOf<RunIndexEntry[]>()
    expectTypeOf<IpcRequest['runs:read']>().toMatchTypeOf<{ runId: string }>()
    expectTypeOf<IpcResponse['runs:read']>().toMatchTypeOf<{ meta: RunMeta; events: RunArchiveEvent[] }>()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- ipc-contract`
Expected: FAIL (type errors — channels undefined).

- [ ] **Step 3a: Add to `RendererEvents`** (after `event:editor-stream-done`, mirroring chat streaming block):

```ts
  // ── Pipeline streaming (P6-3a) ───────────────────────────────
  'event:pipeline-stream': {
    runId: string
    stage: string
    agent: string
    kind: 'text' | 'thinking'
    delta: string
    seq: number
  }
  'event:pipeline-stream-done': {
    runId: string
    ok: boolean
    error?: string
  }
```

Add the contracts import at the top of `ipc-contract.ts` (where other
`@muses/writing-contracts` types are imported):

```ts
import type { RunArchiveEvent, RunIndexEntry, RunMeta } from '@muses/writing-contracts'
```

- [ ] **Step 3b: Add to `IpcRequest` + `IpcResponse`** (find these maps in the same file):

```ts
  // IpcRequest:
  'runs:list': void
  'runs:read': { runId: string }

  // IpcResponse:
  'runs:list': RunIndexEntry[]
  'runs:read': { meta: RunMeta; events: RunArchiveEvent[] }
```

- [ ] **Step 3c: Expose in preload** (`packages/desktop/preload/index.ts`):

In the `events` object (after `onEditorStreamDone`), add:

```ts
    onPipelineStream: (cb: (payload: RendererEvents['event:pipeline-stream']) => void) => {
      const handler = (_e: unknown, payload: RendererEvents['event:pipeline-stream']): void => cb(payload)
      ipcRenderer.on('event:pipeline-stream', handler)
      return () => ipcRenderer.off('event:pipeline-stream', handler)
    },
    onPipelineStreamDone: (cb: (payload: RendererEvents['event:pipeline-stream-done']) => void) => {
      const handler = (_e: unknown, payload: RendererEvents['event:pipeline-stream-done']): void => cb(payload)
      ipcRenderer.on('event:pipeline-stream-done', handler)
      return () => ipcRenderer.off('event:pipeline-stream-done', handler)
    },
```

Add a `runs` namespace on `window.muses` (mirror an existing `invoke`-based
namespace such as `routing`):

```ts
  runs: {
    list: (): Promise<IpcResponse['runs:list']> => ipcRenderer.invoke('runs:list'),
    read: (runId: string): Promise<IpcResponse['runs:read']> => ipcRenderer.invoke('runs:read', { runId }),
  },
```

Mirror these additions in the renderer's `types/global.d.ts` `window.muses`
type (search for `routing:` / `onEditorStream` and add the parallel members).

- [ ] **Step 4: Run test + desktop typecheck**

Run: `pnpm --filter @muses/desktop test -- ipc-contract && pnpm --filter @muses/desktop typecheck`
Expected: PASS + typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts packages/desktop/preload/index.ts packages/desktop/renderer/src/types/global.d.ts packages/desktop/shared/ipc-contract.test.ts
git commit -m "feat(p6-3a): IPC contract + preload for pipeline-stream + runs:list/read"
```

---

## Task 11: Wire RunRecorder + RunArchiveStore into the run lifecycle (desktop/main)

**Files:**
- Modify: `packages/desktop/main/book/pipeline-host.ts` (construct `FsRunArchiveStore`, expose on handle)
- Modify: `packages/desktop/main/ipc/pipeline-handlers.ts` (create recorder, setStreamSink, stage hooks, finalize)
- Create: `packages/desktop/main/ipc/runs-handlers.ts` (`runs:list` / `runs:read`)
- Test: `packages/desktop/main/ipc/runs-handlers.test.ts`

- [ ] **Step 1: Write the failing test (runs handlers)**

```ts
// packages/desktop/main/ipc/runs-handlers.test.ts
import { describe, it, expect } from 'vitest'
import { InMemoryRunArchiveStore } from '@muses/writing-core'
import { handleRunsList, handleRunsRead } from './runs-handlers.js'

function seeded() {
  const store = new InMemoryRunArchiveStore()
  store.beginRun({ runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'running', recordingComplete: true })
  store.appendEvent('r1', { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' })
  store.finalizeRun({ runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000, status: 'completed', recordingComplete: true })
  return store
}

describe('runs handlers', () => {
  it('runs:list returns index entries', () => {
    expect(handleRunsList(seeded()).map((e) => e.runId)).toEqual(['r1'])
  })
  it('runs:read returns meta + events', () => {
    const out = handleRunsRead(seeded(), { runId: 'r1' })
    expect(out.meta.status).toBe('completed')
    expect(out.events).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- runs-handlers`
Expected: FAIL — module not found.

- [ ] **Step 3a: Create runs-handlers.ts**

```ts
// packages/desktop/main/ipc/runs-handlers.ts
/**
 * runs:list / runs:read — read ports over the RunArchiveStore for 3b/3c.
 */
import type { RunArchiveStore } from "@muses/writing-core";
import type { IpcRequest, IpcResponse } from "../../shared/ipc-contract.js";

export function handleRunsList(store: RunArchiveStore): IpcResponse["runs:list"] {
  return [...store.list()];
}

export function handleRunsRead(
  store: RunArchiveStore,
  input: IpcRequest["runs:read"],
): IpcResponse["runs:read"] {
  return {
    meta: store.readMeta(input.runId),
    events: [...store.readEvents(input.runId)],
  };
}
```

- [ ] **Step 3b: Expose the store on the pipeline host** (confirmed approach)

`PipelineHostHandle` is defined in **writing-core** and already carries
`archiveStore` / `snapshotStore`. Add `runArchiveStore` the same way (3 edits):

1. **writing-core** `src/pipeline/pipeline-host.ts` — add to the `PipelineHostHandle`
   interface and to the builder's accepted args + returned handle:

```ts
   // interface PipelineHostHandle:
   readonly runArchiveStore: RunArchiveStore;
   // builder args: accept `runArchiveStore: RunArchiveStore` and include it in
   // the returned object (mirror exactly how archiveStore is threaded).
```

   Import `RunArchiveStore` from the run-archive module. Rebuild writing-core dist.

2. **desktop/main** `src/book/pipeline-host.ts` — add `FsRunArchiveStore` to the
   `@muses/writing-core` import block and construct it next to the archive store
   (line ~54):

```ts
   runArchiveStore: new FsRunArchiveStore({ rootDir: bookRoot }),
```

3. It now reaches pipeline-handlers via `bookManager.getCurrent().host.runArchiveStore`
   (confirmed: `ActiveBook = { bookId, summary, pipeline, host: PipelineHostHandle }`).

- [ ] **Step 3c: Wire RunRecorder into pipeline-handlers**

In `packages/desktop/main/ipc/pipeline-handlers.ts`:

Confirmed accessors: `bookManager.getCurrent()` → `{ bookId, summary, pipeline, host }`;
`host.runArchiveStore` (after Step 3b); `current.pipeline.setStreamSink(...)` mirrors
the `setRouter` call already in `routing-handlers.ts`.

1. Import: `import { RunRecorder } from './run-recorder.js'` and `{ handleRunsList, handleRunsRead } from './runs-handlers.js'`. Add a module-level `let activeRecorder: RunRecorder | null = null` next to `activeRun`.
2. In the `pipeline:begin-chapter-full-run` handler (after `activeRun = {...}`, line ~180), create and start the recorder, install the sink:

```ts
      const recorder = new RunRecorder({
        runId,
        chapter: input.chapter,
        bookId: current.summary.bookId,
        store: current.host.runArchiveStore,
        broadcast: (channel, payload) => broadcast(focusedWindow, channel, payload),
      })
      recorder.begin()
      current.pipeline.setStreamSink((d) => recorder.record(d))
      activeRecorder = recorder
```

3. Hook stage-enter: in the `bus.on('pipeline.transition', ...)` listener that emits
   `event:pipeline-phase` (line ~828), add
   `activeRecorder?.stageEntered(e.to, agentForPhase(e.to))`. Add a small local
   `agentForPhase` lookup (`planning→planner`, `writing→writer`, `revising→reviser`,
   `auditing→auditor`, `extracting→extractor`, `reconciling→reconciler`).
4. Hook stage-exit: in the `bus.on('llm.call', ...)` listener that aggregates
   per-phase tokens/cost (line ~225), add
   `activeRecorder?.stageExited(e.stage, { model: e.model, tokens: e.tokens, cost: e.cost })`.
5. Hook audit-report: right after `const auditReport = await pipeline.audit()` in
   `runFullChapter` (line ~960), add `activeRecorder?.auditReport(auditReport)`.
6. Finalize: in `runFullChapter(...).finally(...)` (line ~192) and the error/abort
   paths, reusing the `terminated` + `totals` already computed for
   `event:run-ended` / `event:run-completed` (lines ~1050, ~1085) — do not recompute:

```ts
        current.pipeline.setStreamSink(null) // guard: current may be re-fetched; null-safe
        activeRecorder?.finalize(terminated, totals)
        activeRecorder = null
```

7. Register IPC near the other `handlerIpcMain.handle(...)` calls:

```ts
  handlerIpcMain.handle('runs:list', async () => {
    const current = bookManager.getCurrent()
    return current ? handleRunsList(current.host.runArchiveStore) : []
  })
  handlerIpcMain.handle('runs:read', async (_e, input: IpcRequest['runs:read']) => {
    const current = bookManager.getCurrent()
    if (!current) throw new Error('no active book')
    return handleRunsRead(current.host.runArchiveStore, input)
  })
```

- [ ] **Step 4: Run tests + full desktop suite + typecheck (regression red line)**

Run: `pnpm --filter @muses/desktop test && pnpm --filter @muses/desktop typecheck`
Expected: PASS — runs-handlers green, full desktop suite green (no pipeline regressions), typecheck exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/main/ipc/runs-handlers.ts packages/desktop/main/ipc/runs-handlers.test.ts packages/desktop/main/book/pipeline-host.ts packages/desktop/main/ipc/pipeline-handlers.ts
git commit -m "feat(p6-3a): wire RunRecorder + runs:list/read into run lifecycle"
```

---

## Task 12: Full-suite verification + rebuild dist

- [ ] **Step 1: Rebuild writing-* dist (stale-dist trap)**

Run: `pnpm --filter @muses/writing-contracts build && pnpm --filter @muses/writing-core build && pnpm --filter @muses/writing-agents build`
Expected: all exit 0.

- [ ] **Step 2: Full test + typecheck across all touched packages**

Run: `pnpm -r typecheck && pnpm --filter @muses/writing-contracts test && pnpm --filter @muses/writing-core test && pnpm --filter @muses/writing-agents test && pnpm --filter @muses/desktop test`
Expected: all green. Note the desktop baseline (e.g. "NNN passed + 1 skipped") and confirm no regressions vs the pre-3a count plus the new 3a tests.

- [ ] **Step 3: Build the desktop bundle**

Run: `pnpm --filter @muses/desktop build`
Expected: electron-vite build clean (main + preload `index.mjs` + renderer).

- [ ] **Step 4: Commit any dist/lockfile updates if the repo tracks them** (it likely does not — `.gitignore` covers dist). Skip if nothing to stage.

---

## Self-Review (completed during planning)

**1. Spec coverage:**
- D4/D5/D6 (text+thinking channels, prose agents) → Tasks 6, 7 ✓
- D7 (auditor not streaming text) → Task 7 (`streamsText=false` default; auditor not overridden) ✓
- D8/D9 (anchor field + inline placement data) → Tasks 1, 3, 8 ✓
- D10/D11 (jsonl event stream, throttled segments) → Tasks 2, 5, 9 ✓
- D12 (one run per launch, reuse runId, in-run re-stages append) → Task 11 (recorder spans the full-run lifecycle; re-write/revise stay within the same runId) ✓
- Read ports (runs:list/read) → Tasks 10, 11 ✓
- Error/edge cases §5: abort/error (Task 11 finalize paths), disk-failure-never-breaks (Tasks 5, 9), final flush (Task 9), multi-window (Task 9 broadcast), Noop/no-book (Tasks 4, 11) ✓
- stream() fallback (§5.5): NOT implemented — pi-ai providers already stream for chat against the same models, so fallback is YAGNI for 3a. Documented deviation; revisit only if a non-streaming provider appears.

**2. Placeholder scan:** No TBD/TODO. Two `>`-noted execution adjustments (WriterInput shape in Task 7; host accessor names in Task 11) point at exact files to match rather than leaving logic unspecified.

**3. Type consistency:** `AgentDelta` (core) ↔ `RunRecorder.record` ↔ `onAgentDelta` consistent. `RunArchiveStore` method names (`beginRun`/`appendEvent`/`finalizeRun`/`list`/`readEvents`/`readMeta`) consistent across Tasks 4/5/9/11. `event:pipeline-stream` payload identical in Tasks 9/10. `RunMeta`/`RunArchiveEvent` shapes from Task 2 used unchanged downstream.

---

## Dispatch guidance (per user routing rules)

- **Tasks 1, 2, 6, 10** (contracts/types/IPC boilerplate, verbatim code) → **agy** candidates; MUST follow with an **Opus subagent diff verification** (prompt opens with: `Read GEMINI.md at project root first`).
- **Tasks 3, 4, 5, 7, 8, 9, 11** (filesystem CRUD + tests, the BaseAgent streaming rework, RunRecorder, lifecycle wiring) → **Codex** (TDD self-verify), with final cross-commit **dual review (Codex + Opus)**.
- **Task 7 + Task 11 are the regression-critical ones** — never skip dual review there; the `stream()===execute()` invariant and the run-lifecycle finalize paths are where breakage hides.
- I (Claude) orchestrate, verify diffs, and handle any cross-package merge/dist-rebuild friction.
```
