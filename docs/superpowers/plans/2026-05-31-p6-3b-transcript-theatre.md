# P6-3b — Transcript V2 Theatre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite the throwaway TranscriptDivision into a pipeline-run theatre — live bare-prose streaming + history (final result, no replay animation) + inline auditor cards — consuming the P6-3a backbone, renderer-only.

**Architecture:** One unified `events[]` is the single source of truth: live `event:pipeline-stream` is mapped to the same `RunArchiveEvent` shape that `runs.read()` returns, and a pure `reduceRunEvents(events, meta) → RunView` folds it into a render model. A two-column theatre (left bare line-by-line prose + right clickable stage rail) renders `RunView` identically for live and history. Run tabs (one per run) reuse the editor-tabs sibling-reselect logic (fixing the tab-close bug); the run list lives in the History division.

**Tech Stack:** TypeScript, React 18, Vite, vitest + @testing-library/react, Electron preload IPC. Project tokens only (warm-stone): `--text-1..4`, `--brand`, `--brand-soft`, `--brand-border`, `--border`, `--border-subtle`, `--surface-hover`, `--panel`, `--panel-muted`, `--color-app`, `--r-sm/md`, `--t-fast`, `--ease`, `--font-sans`. Icons from `components/icons.tsx` (no emoji).

**Spec:** `docs/superpowers/specs/2026-05-31-p6-3b-transcript-theatre-design.md`

---

## Worktree

Execute in an isolated worktree off `feat/gui-rewrite` (matches 3a). Use the git fallback to base
explicitly (the native EnterWorktree defaults to origin/main — wrong base; learned in 3a):

```bash
git worktree add .claude/worktrees/p6-3b-transcript-theatre -b p6-3b-transcript-theatre feat/gui-rewrite
cd .claude/worktrees/p6-3b-transcript-theatre
pnpm install
# build the writing-* dist so desktop typecheck resolves @muses/* (stale-dist trap):
pnpm --filter @muses/writing-contracts build && pnpm --filter @muses/writing-core build && pnpm --filter @muses/writing-prompts build && pnpm --filter @muses/writing-agents build
```

Baseline check before Task 1: `pnpm --filter @muses/desktop test` should be green except the 2
pre-existing `RoutingOverlayPanel.test.tsx` failures (P6-1 dirty leftovers on main tree — NOT in the
worktree, which branches from committed HEAD, so the worktree should be fully green). Confirm the
worktree baseline is 100% green.

---

## File Structure

**New (all under `packages/desktop/renderer/src/`):**
- `components/right-sidebar/transcript/run-view.ts` — pure types + `reduceRunEvents` (TDD core)
- `components/right-sidebar/transcript/TranscriptDivision.tsx` — host: run tabs + current-run routing + empty state
- `components/right-sidebar/transcript/RunTheatre.tsx` — two-column container
- `components/right-sidebar/transcript/RunProseFlow.tsx` — left: stage marks + bare lines + chips + cards + unplaced section
- `components/right-sidebar/transcript/RunStageRail.tsx` — right: clickable timeline + metadata
- `components/right-sidebar/transcript/AuditCard.tsx` — 2-pill inline card
- `hooks/use-run-events.ts` — live subscribe / history read → RunView (wraps reduceRunEvents)
- `hooks/use-run-tabs.tsx` — RunTabsContext (clone of use-editor-tabs close logic)
- `hooks/use-runs.ts` — runs.list() + onRunEnded refresh

**Modified:**
- `App.tsx` — mount `RunTabsProvider`; pass run-open wiring
- `components/right-sidebar/RightSidebar.tsx` — `handleSelectRun`; new TranscriptDivision mount
- `components/right-sidebar/SessionHistoryDivision.tsx` — add runs section + `onSelectRun`
- `styles/globals.css` — `.tx-*` theatre classes

**Removed:** the old `TranscriptDivision.tsx` body (TranscriptChat / TranscriptTimeline / view toggle / demo agent tabs). The file path is reused by the new host (or replaced by `transcript/TranscriptDivision.tsx` + a re-export — Task 9 decides).

**Not touched:** main / preload / shared / contracts (3a shipped the IPC + preload + global.d.ts types).

---

## Task 1: RunView types + empty reducer skeleton

**Files:**
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// run-view.test.ts
import { describe, it, expect } from 'vitest'
import { reduceRunEvents, type RunView } from './run-view.js'
import type { RunMeta } from '@muses/writing-contracts'

const meta: RunMeta = {
  runId: 'r1', chapter: 12, bookId: 'b1', startedAt: 1000,
  status: 'completed', recordingComplete: true,
}

describe('reduceRunEvents — skeleton', () => {
  it('returns a RunView with runId/chapter/status from meta on empty events', () => {
    const v: RunView = reduceRunEvents([], meta)
    expect(v.runId).toBe('r1')
    expect(v.chapter).toBe(12)
    expect(v.status).toBe('completed')
    expect(v.recordingComplete).toBe(true)
    expect(v.stages).toEqual([])
    expect(v.unplacedIssues).toEqual([])
    expect(v.totals.issues).toEqual({ block: 0, warn: 0, info: 0 })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: FAIL — module not found.

- [ ] **Step 3: Create types + skeleton**

```ts
// run-view.ts
import type { AuditReport, AuditIssue, RunArchiveEvent, RunMeta } from '@muses/writing-contracts'

export interface AnchoredIssue {
  issue: AuditIssue
  line?: number // 1-based into the bound stage's textLines
}

export interface StageView {
  stage: string
  agent: string
  anchorId: string
  textLines: string[]
  hasThinking: boolean
  thinkingTokens: number
  audit?: AuditReport
  inlineIssues: AnchoredIssue[]
  meta: { model?: string; tokens?: { prompt: number; completion: number }; cost?: number; durationMs?: number }
  running: boolean
}

export interface RunView {
  runId: string
  chapter: number
  status: 'running' | 'completed' | 'aborted' | 'errored'
  recordingComplete: boolean
  stages: StageView[]
  totals: {
    model?: string
    tokens?: { prompt: number; completion: number }
    cost?: number
    issues: { block: number; warn: number; info: number }
  }
  unplacedIssues: AnchoredIssue[]
}

export function reduceRunEvents(events: readonly RunArchiveEvent[], meta: RunMeta): RunView {
  const view: RunView = {
    runId: meta.runId,
    chapter: meta.chapter,
    status: meta.status,
    recordingComplete: meta.recordingComplete,
    stages: [],
    totals: { issues: { block: 0, warn: 0, info: 0 } },
    unplacedIssues: [],
  }
  return view
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts
git commit -m "feat(p6-3b): RunView types + reduceRunEvents skeleton"
```

---

## Task 2: reduceRunEvents — stage + text-delta folding

**Files:**
- Modify: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// append to run-view.test.ts
describe('reduceRunEvents — stages + text', () => {
  it('builds a stage per stage-entered and concatenates text deltas into lines', () => {
    const v = reduceRunEvents([
      { type: 'run-started', t: 0, runId: 'r1', chapter: 12, bookId: 'b1' },
      { type: 'stage-entered', t: 10, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 20, stage: 'writing', agent: 'writer', kind: 'text', text: '夜色压下来，\n' },
      { type: 'delta', t: 30, stage: 'writing', agent: 'writer', kind: 'text', text: '街灯一盏盏亮起。' },
      { type: 'stage-exited', t: 40, stage: 'writing', model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01 },
    ], meta)
    expect(v.stages).toHaveLength(1)
    const s = v.stages[0]!
    expect(s.stage).toBe('writing')
    expect(s.agent).toBe('writer')
    expect(s.textLines).toEqual(['夜色压下来，', '街灯一盏盏亮起。'])
    expect(s.running).toBe(false)
    expect(s.meta).toEqual({ model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01, durationMs: undefined })
    expect(s.anchorId).toBe('stage-writing-0')
  })

  it('thinking deltas only increment count, never enter textLines', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'thinking', text: '我在想……' },
      { type: 'delta', t: 2, stage: 'writing', agent: 'writer', kind: 'text', text: '正文' },
    ], meta)
    const s = v.stages[0]!
    expect(s.textLines).toEqual(['正文'])
    expect(s.hasThinking).toBe(true)
    expect(s.thinkingTokens).toBeGreaterThan(0)
  })

  it('a delta with no prior stage-entered lazily opens its stage', () => {
    const v = reduceRunEvents([
      { type: 'delta', t: 0, stage: 'planning', agent: 'planner', kind: 'text', text: '纲要一' },
    ], meta)
    expect(v.stages[0]!.stage).toBe('planning')
    expect(v.stages[0]!.textLines).toEqual(['纲要一'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: FAIL — stages empty / undefined.

- [ ] **Step 3: Implement folding**

Replace `reduceRunEvents` body in `run-view.ts`:

```ts
export function reduceRunEvents(events: readonly RunArchiveEvent[], meta: RunMeta): RunView {
  const view: RunView = {
    runId: meta.runId,
    chapter: meta.chapter,
    status: meta.status,
    recordingComplete: meta.recordingComplete,
    stages: [],
    totals: { issues: { block: 0, warn: 0, info: 0 } },
    unplacedIssues: [],
  }
  // text buffer per stage index (joined, split to lines at the end)
  const textBuf = new Map<number, string>()

  const ensureStage = (stage: string, agent: string): number => {
    // Reuse the last open stage with the same name if it's still the tail;
    // otherwise open a new StageView. Each stage-entered always opens a fresh one.
    const idx = view.stages.length
    view.stages.push({
      stage,
      agent,
      anchorId: `stage-${stage}-${idx}`,
      textLines: [],
      hasThinking: false,
      thinkingTokens: 0,
      inlineIssues: [],
      meta: {},
      running: true,
    })
    return idx
  }

  let curIdx = -1
  for (const ev of events) {
    switch (ev.type) {
      case 'stage-entered': {
        curIdx = ensureStage(ev.stage, ev.agent)
        break
      }
      case 'delta': {
        // bind to the current stage; lazily open one if none / stage changed
        if (curIdx < 0 || view.stages[curIdx]!.stage !== ev.stage) {
          curIdx = ensureStage(ev.stage, ev.agent)
        }
        if (ev.kind === 'text') {
          textBuf.set(curIdx, (textBuf.get(curIdx) ?? '') + ev.text)
        } else {
          const s = view.stages[curIdx]!
          s.hasThinking = true
          s.thinkingTokens += ev.text.length
        }
        break
      }
      case 'stage-exited': {
        // attach meta to the most recent stage matching this name that is running
        const s = [...view.stages].reverse().find((x) => x.stage === ev.stage && x.running)
        if (s) {
          s.running = false
          s.meta = {
            model: ev.model,
            tokens: ev.tokens,
            cost: ev.cost,
            durationMs: undefined,
          }
        }
        break
      }
      default:
        break
    }
  }

  // finalize text buffers → lines
  for (const [idx, buf] of textBuf) {
    view.stages[idx]!.textLines = buf.replace(/\n$/, '').split('\n')
  }
  return view
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts
git commit -m "feat(p6-3b): reduceRunEvents folds stages + text deltas into lines"
```

---

## Task 3: reduceRunEvents — audit-report binding + run-ended totals

**Files:**
- Modify: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// append to run-view.test.ts
import type { AuditReport } from '@muses/writing-contracts'

function report(issues: AuditReport['issues']): AuditReport {
  return {
    reportId: 'a1', generatedAt: '2026-01-01T00:00:00Z', chapter: 12,
    passed: false, issues, summary: 's',
    generatedBy: { agent: { name: 'auditor', version: '1' },
      promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
      model: 'm', provider: 'p' },
  }
}

describe('reduceRunEvents — audit + totals', () => {
  it('binds an exact-anchored issue to the audited (preceding writer) stage at its line', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: 'L1\nL2\nL3' },
      { type: 'stage-exited', t: 2, stage: 'writing' },
      { type: 'stage-entered', t: 3, stage: 'auditing', agent: 'auditor' },
      { type: 'audit-report', t: 4, report: report([
        { id: 'i1', severity: 'block', dimension: 'X', description: 'd', anchor: { line: 2, matchQuality: 'exact' } },
      ]) },
    ], meta)
    const writer = v.stages.find((s) => s.stage === 'writing')!
    expect(writer.inlineIssues).toHaveLength(1)
    expect(writer.inlineIssues[0]!.line).toBe(2)
    expect(v.totals.issues.block).toBe(1)
    expect(v.unplacedIssues).toHaveLength(0)
  })

  it('routes none / out-of-range anchors to unplacedIssues', () => {
    const v = reduceRunEvents([
      { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
      { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: 'only-one-line' },
      { type: 'stage-entered', t: 2, stage: 'auditing', agent: 'auditor' },
      { type: 'audit-report', t: 3, report: report([
        { id: 'n1', severity: 'warn', dimension: 'X', description: 'd', anchor: { matchQuality: 'none' } },
        { id: 'n2', severity: 'info', dimension: 'Y', description: 'e', anchor: { line: 99, matchQuality: 'exact' } },
      ]) },
    ], meta)
    expect(v.unplacedIssues).toHaveLength(2)
    expect(v.totals.issues.warn).toBe(1)
    expect(v.totals.issues.info).toBe(1)
  })

  it('run-ended sets status + totals', () => {
    const v = reduceRunEvents([
      { type: 'run-ended', t: 9, terminated: 'completed',
        totals: { tokens: { prompt: 3, completion: 4 }, cost: 0.05, durationMs: 900 } },
    ], { ...meta, status: 'running' })
    expect(v.status).toBe('completed')
    expect(v.totals.tokens).toEqual({ prompt: 3, completion: 4 })
    expect(v.totals.cost).toBe(0.05)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: FAIL — inlineIssues empty / totals zero.

- [ ] **Step 3: Implement audit binding + run-ended**

In `reduceRunEvents`, add cases inside the `switch` (before `default`):

```ts
      case 'audit-report': {
        // attach report to the current/last auditing stage
        const auditStage = [...view.stages].reverse().find((s) => s.stage === ev.stage)
        if (auditStage) auditStage.audit = ev.report
        // bind issues to the most recent preceding writer/reviser stage (D12).
        // Resolve text lines NOW so out-of-range checks work even before the
        // final textBuf flush (the audited stage's text is already complete).
        const audited = [...view.stages].reverse().find(
          (s) => s.stage === 'writing' || s.stage === 'revising',
        )
        const auditedLineCount = audited
          ? (textBuf.get(view.stages.indexOf(audited)) ?? '').replace(/\n$/, '').split('\n').length
          : 0
        for (const issue of ev.report.issues) {
          // tally severity
          view.totals.issues[issue.severity] += 1
          const line = issue.anchor?.line
          const placeable =
            audited != null &&
            issue.anchor != null &&
            issue.anchor.matchQuality !== 'none' &&
            line != null &&
            line >= 1 &&
            line <= auditedLineCount
          if (placeable) {
            audited!.inlineIssues.push({ issue, line })
          } else {
            view.unplacedIssues.push({ issue, ...(line != null ? { line } : {}) })
          }
        }
        break
      }
      case 'run-ended': {
        view.status = ev.terminated
        view.totals.tokens = ev.totals.tokens
        view.totals.cost = ev.totals.cost
        break
      }
```

> Note: severity tally lives here (per audit-report) so re-audit after revise accumulates both
> passes. If a stage's `audit` is needed for model/provider, it's on the auditing StageView.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- run-view`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.ts packages/desktop/renderer/src/components/right-sidebar/transcript/run-view.test.ts
git commit -m "feat(p6-3b): reduceRunEvents binds audit issues to audited stage + totals"
```

---

## Task 4: `use-runs` hook (run list for History)

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-runs.ts`
- Test: `packages/desktop/renderer/src/hooks/use-runs.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// use-runs.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useRuns } from './use-runs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

const runs: RunIndexEntry[] = [
  { runId: 'rA', chapter: 11, startedAt: 1000, status: 'completed' },
  { runId: 'rB', chapter: 12, startedAt: 2000, status: 'completed' },
]
let endedCb: ((p: { runId: string; kind: string; terminated: string }) => void) | null = null

beforeEach(() => {
  endedCb = null
  ;(globalThis as unknown as { window: { muses: unknown } }).window = {
    muses: {
      runs: { list: vi.fn().mockResolvedValue(runs) },
      events: {
        onRunEnded: (cb: typeof endedCb) => { endedCb = cb; return () => {} },
      },
    },
  } as never
})

describe('useRuns', () => {
  it('loads runs on mount, newest-first', async () => {
    const { result } = renderHook(() => useRuns())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.runs.map((r) => r.runId)).toEqual(['rB', 'rA'])
  })

  it('refreshes when onRunEnded fires', async () => {
    const { result } = renderHook(() => useRuns())
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { endedCb?.({ runId: 'rC', kind: 'chapter', terminated: 'completed' }) })
    await waitFor(() => expect(
      (window.muses!.runs.list as unknown as { mock: { calls: unknown[] } }).mock.calls.length,
    ).toBeGreaterThanOrEqual(2))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- use-runs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement (mirror use-scratch-sessions)**

```ts
// use-runs.ts
import { useCallback, useEffect, useState } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'

export interface UseRunsResult {
  runs: RunIndexEntry[]
  loading: boolean
  refresh: () => Promise<void>
}

function sortByStartedDesc(list: RunIndexEntry[]): RunIndexEntry[] {
  return [...list].sort((a, b) => b.startedAt - a.startedAt)
}

export function useRuns(): UseRunsResult {
  const [runs, setRuns] = useState<RunIndexEntry[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = (await window.muses?.runs.list()) ?? []
      setRuns(sortByStartedDesc(list))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.events.onRunEnded(() => {
      void refresh()
    })
    return () => { off?.() }
  }, [refresh])

  return { runs, loading, refresh }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- use-runs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-runs.ts packages/desktop/renderer/src/hooks/use-runs.test.ts
git commit -m "feat(p6-3b): useRuns hook (runs.list + onRunEnded refresh)"
```

---

## Task 5: `use-run-tabs` context (clone editor-tabs close logic)

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-run-tabs.tsx`
- Test: `packages/desktop/renderer/src/hooks/use-run-tabs.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// use-run-tabs.test.tsx
import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useRunTabs } from './use-run-tabs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

const rA: RunIndexEntry = { runId: 'rA', chapter: 11, startedAt: 1000, status: 'completed' }
const rB: RunIndexEntry = { runId: 'rB', chapter: 12, startedAt: 2000, status: 'running' }

describe('useRunTabs', () => {
  it('opens a tab and makes it active; no duplicate by runId', () => {
    const { result } = renderHook(() => useRunTabs())
    act(() => { result.current.openRun(rA) })
    act(() => { result.current.openRun(rA) })
    expect(result.current.runTabs).toHaveLength(1)
    expect(result.current.activeRunId).toBe('rA')
  })

  it('close active reselects sibling; close last → null', () => {
    const { result } = renderHook(() => useRunTabs())
    act(() => { result.current.openRun(rA) })
    act(() => { result.current.openRun(rB) })       // active = rB
    act(() => { result.current.closeRun('rB') })    // → fall back to rA
    expect(result.current.activeRunId).toBe('rA')
    act(() => { result.current.closeRun('rA') })
    expect(result.current.runTabs).toHaveLength(0)
    expect(result.current.activeRunId).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- use-run-tabs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement (mirror use-editor-tabs close logic, no persistence)**

```tsx
// use-run-tabs.tsx
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { RunIndexEntry } from '@muses/writing-contracts'

export interface RunTab {
  runId: string
  chapter: number
  startedAt: number
  status: RunIndexEntry['status']
}

export interface UseRunTabsReturn {
  runTabs: RunTab[]
  activeRunId: string | null
  openRun: (entry: RunIndexEntry) => void
  closeRun: (runId: string) => void
  setActiveRun: (runId: string) => void
  /** Update a tab's status in place (e.g. live run completes). */
  patchRun: (runId: string, patch: Partial<RunTab>) => void
}

export function useRunTabs(): UseRunTabsReturn {
  const [runTabs, setRunTabs] = useState<RunTab[]>([])
  const [activeRunId, setActiveRunId] = useState<string | null>(null)

  const openRun = useCallback((entry: RunIndexEntry) => {
    setRunTabs((prev) => {
      const existing = prev.find((t) => t.runId === entry.runId)
      if (existing) {
        setActiveRunId(existing.runId)
        return prev
      }
      setActiveRunId(entry.runId)
      return [...prev, {
        runId: entry.runId, chapter: entry.chapter,
        startedAt: entry.startedAt, status: entry.status,
      }]
    })
  }, [])

  const closeRun = useCallback((runId: string) => {
    setRunTabs((prev) => {
      const idx = prev.findIndex((t) => t.runId === runId)
      if (idx === -1) return prev
      const next = prev.filter((t) => t.runId !== runId)
      setActiveRunId((cur) => {
        if (cur !== runId) return cur
        if (next.length === 0) return null
        const fallback = next[Math.min(idx, next.length - 1)]
        return fallback?.runId ?? null
      })
      return next
    })
  }, [])

  const setActiveRun = useCallback((runId: string) => { setActiveRunId(runId) }, [])

  const patchRun = useCallback((runId: string, patch: Partial<RunTab>) => {
    setRunTabs((prev) => prev.map((t) => (t.runId === runId ? { ...t, ...patch } : t)))
  }, [])

  return { runTabs, activeRunId, openRun, closeRun, setActiveRun, patchRun }
}

const RunTabsContext = createContext<UseRunTabsReturn | null>(null)

export function RunTabsProvider({ children }: { children: ReactNode }) {
  const value = useRunTabs()
  const stable = useMemo(() => value, [
    value.runTabs, value.activeRunId, value.openRun,
    value.closeRun, value.setActiveRun, value.patchRun,
  ])
  return <RunTabsContext.Provider value={stable}>{children}</RunTabsContext.Provider>
}

export function useRunTabsContext(): UseRunTabsReturn {
  const ctx = useContext(RunTabsContext)
  if (!ctx) throw new Error('useRunTabsContext must be used inside RunTabsProvider')
  return ctx
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- use-run-tabs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-run-tabs.tsx packages/desktop/renderer/src/hooks/use-run-tabs.test.tsx
git commit -m "feat(p6-3b): useRunTabs context with sibling-reselect close (fixes tab-close bug)"
```

---

## Task 6: `use-run-events` hook (live subscribe + history read → RunView)

**Files:**
- Create: `packages/desktop/renderer/src/hooks/use-run-events.ts`
- Test: `packages/desktop/renderer/src/hooks/use-run-events.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// use-run-events.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useRunEvents } from './use-run-events.js'
import type { RunMeta } from '@muses/writing-contracts'

const histMeta: RunMeta = { runId: 'rH', chapter: 9, bookId: 'b1', startedAt: 100, status: 'completed', recordingComplete: true }
let streamCb: ((p: { runId: string; stage: string; agent: string; kind: 'text' | 'thinking'; delta: string; seq: number }) => void) | null = null
let doneCb: ((p: { runId: string; ok: boolean; error?: string }) => void) | null = null

beforeEach(() => {
  streamCb = null; doneCb = null
  ;(globalThis as unknown as { window: { muses: unknown } }).window = {
    muses: {
      runs: {
        read: vi.fn().mockResolvedValue({
          meta: histMeta,
          events: [
            { type: 'stage-entered', t: 0, stage: 'writing', agent: 'writer' },
            { type: 'delta', t: 1, stage: 'writing', agent: 'writer', kind: 'text', text: '历史正文' },
          ],
        }),
      },
      events: {
        onPipelineStream: (cb: typeof streamCb) => { streamCb = cb; return () => {} },
        onPipelineStreamDone: (cb: typeof doneCb) => { doneCb = cb; return () => {} },
        onPipelinePhase: () => () => {},
      },
    },
  } as never
})

describe('useRunEvents', () => {
  it('history mode reads runs.read and reduces to a RunView', async () => {
    const { result } = renderHook(() => useRunEvents('rH', { live: false }))
    await waitFor(() => expect(result.current?.stages.length).toBe(1))
    expect(result.current!.stages[0]!.textLines).toEqual(['历史正文'])
  })

  it('live mode accumulates filtered pipeline-stream deltas', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '夜', seq: 0 })
      streamCb?.({ runId: 'OTHER', stage: 'writing', agent: 'writer', kind: 'text', delta: 'X', seq: 0 })
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '色', seq: 1 })
    })
    await waitFor(() => expect(result.current?.stages[0]?.textLines.join('')).toBe('夜色'))
  })

  it('live done marks status', async () => {
    const { result } = renderHook(() => useRunEvents('rL', { live: true }))
    act(() => {
      streamCb?.({ runId: 'rL', stage: 'writing', agent: 'writer', kind: 'text', delta: '夜', seq: 0 })
      doneCb?.({ runId: 'rL', ok: false, error: 'aborted' })
    })
    await waitFor(() => expect(result.current?.status).toBe('aborted'))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- use-run-events`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```ts
// use-run-events.ts
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceRunEvents, type RunView } from '../components/right-sidebar/transcript/run-view.js'

const LIVE_META = (runId: string): RunMeta => ({
  runId, chapter: 0, bookId: '', startedAt: 0, status: 'running', recordingComplete: true,
})

export function useRunEvents(
  runId: string | null,
  opts: { live: boolean },
): RunView | null {
  const [events, setEvents] = useState<RunArchiveEvent[]>([])
  const [meta, setMeta] = useState<RunMeta | null>(null)
  const [status, setStatus] = useState<RunView['status'] | null>(null)
  const seqRef = useRef(0)

  // history: one-shot read
  useEffect(() => {
    if (!runId || opts.live) return
    let cancelled = false
    void (async () => {
      const res = await window.muses?.runs.read(runId)
      if (cancelled || !res) return
      setEvents([...res.events])
      setMeta(res.meta)
      setStatus(null)
    })()
    return () => { cancelled = true }
  }, [runId, opts.live])

  // live: subscribe
  useEffect(() => {
    if (!runId || !opts.live) return
    setEvents([])
    setMeta(LIVE_META(runId))
    setStatus('running')
    seqRef.current = 0
    const offStream = window.muses?.events.onPipelineStream((p) => {
      if (p.runId !== runId) return
      setEvents((prev) => [...prev, {
        type: 'delta', t: seqRef.current++, stage: p.stage, agent: p.agent,
        kind: p.kind, text: p.delta,
      }])
    })
    const offPhase = window.muses?.events.onPipelinePhase((p) => {
      if (p.runId !== runId) return
      setEvents((prev) => [...prev, { type: 'stage-entered', t: seqRef.current++, stage: p.phase, agent: agentForPhase(p.phase) }])
    })
    const offDone = window.muses?.events.onPipelineStreamDone((p) => {
      if (p.runId !== runId) return
      setStatus(p.ok ? 'completed' : (p.error === 'aborted' ? 'aborted' : 'errored'))
    })
    return () => { offStream?.(); offPhase?.(); offDone?.() }
  }, [runId, opts.live])

  return useMemo(() => {
    if (!runId || !meta) return null
    const view = reduceRunEvents(events, meta)
    if (status) view.status = status
    return view
  }, [runId, events, meta, status])
}

function agentForPhase(phase: string): string {
  const map: Record<string, string> = {
    planning: 'planner', writing: 'writer', revising: 'reviser',
    auditing: 'auditor', composing: 'composer', extracting: 'extractor', reconciling: 'reconciler',
  }
  return map[phase] ?? phase
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- use-run-events`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-run-events.ts packages/desktop/renderer/src/hooks/use-run-events.test.ts
git commit -m "feat(p6-3b): useRunEvents — live subscribe + history read → RunView"
```

---

## Task 7: AuditCard + StageMark + ProseLines presentational components

**Files:**
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/AuditCard.tsx`
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/StageMark.tsx`
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/ProseLines.tsx`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/transcript-presentational.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// transcript-presentational.test.tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AuditCard } from './AuditCard.js'
import { StageMark } from './StageMark.js'
import { ProseLines } from './ProseLines.js'
import type { AuditIssue } from '@muses/writing-contracts'

const issue: AuditIssue = { id: 'i', severity: 'block', dimension: 'OOC', description: '断剑来历冲突' }

describe('transcript presentational', () => {
  it('AuditCard shows a hazard pill + comment', () => {
    render(<AuditCard issue={issue} />)
    expect(screen.getByText('block')).toBeInTheDocument()
    expect(screen.getByText('断剑来历冲突')).toBeInTheDocument()
  })

  it('StageMark renders agent label + anchor id', () => {
    const { container } = render(<StageMark stage="writing" agent="writer" anchorId="stage-writing-0" />)
    expect(container.querySelector('#stage-writing-0')).toBeTruthy()
    expect(screen.getByText(/writer/)).toBeInTheDocument()
  })

  it('ProseLines renders bare lines with data-line and no bubble class', () => {
    const { container } = render(<ProseLines lines={['第一行', '第二行']} />)
    const rows = container.querySelectorAll('.tx-line')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.getAttribute('data-line')).toBe('1')
    expect(container.querySelector('.rs-chat-bubble')).toBeNull()
  })

  it('ProseLines marks a flagged line', () => {
    const { container } = render(<ProseLines lines={['a', 'b']} flaggedLines={[2]} />)
    expect(container.querySelectorAll('.tx-line')[1]!.className).toContain('tx-line-flag')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- transcript-presentational`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement the three components**

```tsx
// AuditCard.tsx
import type { AuditIssue, Severity } from '@muses/writing-contracts'

const HAZARD_CLASS: Record<Severity, string> = {
  block: 'tx-pill-block',
  warn: 'tx-pill-warn',
  info: 'tx-pill-info',
}

export function AuditCard({ issue }: { issue: AuditIssue }) {
  return (
    <div className="tx-audit-card">
      <div className="tx-audit-pills">
        <span className={`tx-pill ${HAZARD_CLASS[issue.severity]}`}>{issue.severity}</span>
        {issue.dimension && <span className="tx-pill tx-pill-dim">{issue.dimension}</span>}
      </div>
      <div className="tx-audit-comment">{issue.description}</div>
      {issue.suggestion && <div className="tx-audit-suggestion">{issue.suggestion}</div>}
    </div>
  )
}
```

```tsx
// StageMark.tsx
const TONE_CLASS: Record<string, string> = {
  planner: 'tx-tone-planner', writer: 'tx-tone-writer', reviser: 'tx-tone-writer',
  auditor: 'tx-tone-auditor',
}

export function StageMark({ stage, agent, anchorId }: { stage: string; agent: string; anchorId: string }) {
  return (
    <div className="tx-stage-mark" id={anchorId}>
      <span className={`tx-tone-dot ${TONE_CLASS[agent] ?? 'tx-tone-other'}`} />
      <span className="tx-stage-label">{agent} · {stage}</span>
    </div>
  )
}
```

```tsx
// ProseLines.tsx
export interface ProseLinesProps {
  lines: string[]
  flaggedLines?: number[]   // 1-based
  cursorOnLast?: boolean    // live: blinking cursor on the final line
}

export function ProseLines({ lines, flaggedLines = [], cursorOnLast = false }: ProseLinesProps) {
  const flagged = new Set(flaggedLines)
  return (
    <div className="tx-prose">
      {lines.map((text, i) => {
        const ln = i + 1
        const isLast = i === lines.length - 1
        const cls = `tx-line${flagged.has(ln) ? ' tx-line-flag' : ''}${cursorOnLast && isLast ? ' tx-line-cursor' : ''}`
        return (
          <div key={i} className={cls} data-line={ln}>
            <span className="tx-line-text">{text}</span>
          </div>
        )
      })}
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- transcript-presentational`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/AuditCard.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/StageMark.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/ProseLines.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/transcript-presentational.test.tsx
git commit -m "feat(p6-3b): AuditCard + StageMark + ProseLines presentational components"
```

---

## Task 8: RunProseFlow + RunStageRail + RunTheatre

**Files:**
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/RunProseFlow.tsx`
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/RunStageRail.tsx`
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/RunTheatre.tsx`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/RunTheatre.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// RunTheatre.test.tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { RunTheatre } from './RunTheatre.js'
import type { RunView } from './run-view.js'

const view: RunView = {
  runId: 'r1', chapter: 12, status: 'running', recordingComplete: true,
  stages: [
    { stage: 'planning', agent: 'planner', anchorId: 'stage-planning-0', textLines: ['纲要'], hasThinking: true, thinkingTokens: 100, inlineIssues: [], meta: {}, running: false },
    { stage: 'writing', agent: 'writer', anchorId: 'stage-writing-1', textLines: ['L1', 'L2'], hasThinking: false, thinkingTokens: 0,
      inlineIssues: [{ issue: { id: 'i', severity: 'block', dimension: 'X', description: '冲突' }, line: 2 }], meta: { model: 'm' }, running: true },
  ],
  totals: { model: 'm', tokens: { prompt: 1, completion: 2 }, cost: 0.01, issues: { block: 1, warn: 0, info: 0 } },
  unplacedIssues: [],
}

describe('RunTheatre', () => {
  it('renders stages, prose lines, thinking chip, inline audit card', () => {
    render(<RunTheatre view={view} live />)
    expect(screen.getByText(/planner · planning/)).toBeInTheDocument()
    expect(screen.getByText('L1')).toBeInTheDocument()
    expect(screen.getByText('冲突')).toBeInTheDocument()           // inline audit card
    expect(screen.getByText(/思考/)).toBeInTheDocument()           // thinking chip
  })

  it('rail node click scrolls to the stage anchor', () => {
    const scrollSpy = vi.fn()
    // jsdom: stub scrollIntoView
    Element.prototype.scrollIntoView = scrollSpy
    render(<RunTheatre view={view} live />)
    fireEvent.click(screen.getByRole('button', { name: /writer/ }))
    expect(scrollSpy).toHaveBeenCalled()
  })

  it('shows run metadata in the rail', () => {
    render(<RunTheatre view={view} live />)
    expect(screen.getByText('m')).toBeInTheDocument()              // model
    expect(screen.getByText(/\$0\.01/)).toBeInTheDocument()        // cost
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- RunTheatre`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

```tsx
// RunProseFlow.tsx
import { StageMark } from './StageMark.js'
import { ProseLines } from './ProseLines.js'
import { AuditCard } from './AuditCard.js'
import { IconActivity } from '../../icons.js'
import type { RunView, StageView } from './run-view.js'

function StageBlock({ stage, live, isLastStage }: { stage: StageView; live: boolean; isLastStage: boolean }) {
  const flagged = stage.inlineIssues.map((ai) => ai.line).filter((l): l is number => l != null)
  return (
    <div className="tx-stage-block">
      <StageMark stage={stage.stage} agent={stage.agent} anchorId={stage.anchorId} />
      {stage.hasThinking && (
        <button className="tx-think-chip" type="button" title="思考详情（后续版本在抽屉展开）">
          <IconActivity size={11} /> 思考 · {stage.thinkingTokens} tok
        </button>
      )}
      <ProseLines
        lines={stage.textLines}
        flaggedLines={flagged}
        cursorOnLast={live && stage.running && isLastStage}
      />
      {stage.inlineIssues.map((ai) => (
        <AuditCard key={ai.issue.id} issue={ai.issue} />
      ))}
    </div>
  )
}

export function RunProseFlow({ view, live }: { view: RunView; live: boolean }) {
  return (
    <div className="tx-prose-flow">
      {view.stages.map((s, i) => (
        <StageBlock key={s.anchorId} stage={s} live={live} isLastStage={i === view.stages.length - 1} />
      ))}
      {view.unplacedIssues.length > 0 && (
        <div className="tx-unplaced">
          <div className="tx-unplaced-head">未定位评论 · {view.unplacedIssues.length}</div>
          {view.unplacedIssues.map((ai) => <AuditCard key={ai.issue.id} issue={ai.issue} />)}
        </div>
      )}
    </div>
  )
}
```

```tsx
// RunStageRail.tsx
import type { RunView } from './run-view.js'

function scrollToAnchor(anchorId: string): void {
  document.getElementById(anchorId)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

export function RunStageRail({ view }: { view: RunView }) {
  const { totals } = view
  return (
    <div className="tx-rail">
      <div className="tx-rail-head">阶段 · 点击跳转</div>
      <div className="tx-rail-nodes">
        {view.stages.map((s) => (
          <button
            key={s.anchorId}
            type="button"
            className={`tx-rail-node${s.running ? ' tx-rail-running' : ' tx-rail-done'}`}
            onClick={() => scrollToAnchor(s.anchorId)}
          >
            <span className="tx-rail-dot" />
            <span className="tx-rail-name">{s.agent}</span>
            <span className="tx-rail-state">{s.running ? 'running' : 'done'}</span>
          </button>
        ))}
      </div>
      <div className="tx-rail-meta">
        {totals.model && <div className="tx-meta-row"><span>model</span><b>{totals.model}</b></div>}
        {totals.tokens && <div className="tx-meta-row"><span>tokens</span><b>{totals.tokens.prompt + totals.tokens.completion}</b></div>}
        {totals.cost !== undefined && <div className="tx-meta-row"><span>cost</span><b>${totals.cost.toFixed(2)}</b></div>}
        <div className="tx-meta-row"><span>issues</span><b>{totals.issues.block}B · {totals.issues.warn}W</b></div>
      </div>
    </div>
  )
}
```

```tsx
// RunTheatre.tsx
import { RunProseFlow } from './RunProseFlow.js'
import { RunStageRail } from './RunStageRail.js'
import type { RunView } from './run-view.js'

export function RunTheatre({ view, live }: { view: RunView; live: boolean }) {
  return (
    <div className="tx-theatre">
      <RunProseFlow view={view} live={live} />
      <RunStageRail view={view} />
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- RunTheatre`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/RunProseFlow.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/RunStageRail.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/RunTheatre.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/RunTheatre.test.tsx
git commit -m "feat(p6-3b): RunProseFlow + RunStageRail + RunTheatre"
```

---

## Task 9: TranscriptDivision host (run tabs + empty state + banners)

**Files:**
- Create: `packages/desktop/renderer/src/components/right-sidebar/transcript/TranscriptDivision.tsx`
- Test: `packages/desktop/renderer/src/components/right-sidebar/transcript/TranscriptDivision.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// TranscriptDivision.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TranscriptDivision } from './TranscriptDivision.js'
import { RunTabsProvider } from '../../../hooks/use-run-tabs.js'

beforeEach(() => {
  ;(globalThis as unknown as { window: { muses: unknown } }).window = {
    muses: {
      runs: { read: vi.fn().mockResolvedValue({ meta: { runId: 'rH', chapter: 9, bookId: 'b', startedAt: 1, status: 'completed', recordingComplete: true }, events: [] }) },
      events: {
        onPipelineStream: () => () => {}, onPipelineStreamDone: () => () => {}, onPipelinePhase: () => () => {},
      },
    },
  } as never
})

describe('TranscriptDivision', () => {
  it('shows empty state when no run tab is open', () => {
    render(<RunTabsProvider><TranscriptDivision /></RunTabsProvider>)
    expect(screen.getByText(/尚无运行/)).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- TranscriptDivision`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement host**

```tsx
// TranscriptDivision.tsx
import { RsTabs, type RsTab } from '../RsTabs.js'
import { RunTheatre } from './RunTheatre.js'
import { useRunTabsContext } from '../../../hooks/use-run-tabs.js'
import { useRunEvents } from '../../../hooks/use-run-events.js'

function pad4(n: number): string { return String(n).padStart(4, '0') }
function hhmm(epochMs: number): string {
  const d = new Date(epochMs)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function TranscriptDivision() {
  const { runTabs, activeRunId, setActiveRun, closeRun } = useRunTabsContext()

  if (runTabs.length === 0 || !activeRunId) {
    return <div className="rs-empty">尚无运行 · 在 Composer 开始写章，或从 Session History 选择历史运行</div>
  }

  const tabs: RsTab[] = runTabs.map((t) => ({
    id: t.runId,
    title: `第 ${pad4(t.chapter)} 章 · ${hhmm(t.startedAt)}`,
  }))
  const active = runTabs.find((t) => t.runId === activeRunId)!
  const live = active.status === 'running'

  return (
    <>
      <RsTabs
        tabs={tabs}
        activeId={activeRunId}
        onSelect={setActiveRun}
        onClose={closeRun}
        onAdd={() => { /* runs are opened from History / live start, not a + button */ }}
        allowEmpty
      />
      <ActiveRun runId={activeRunId} live={live} />
    </>
  )
}

function ActiveRun({ runId, live }: { runId: string; live: boolean }) {
  const view = useRunEvents(runId, { live })
  if (!view) return <div className="rs-empty">加载中…</div>
  return (
    <>
      {!view.recordingComplete && <div className="tx-banner tx-banner-warn">此运行录像不完整</div>}
      {view.status === 'aborted' && <div className="tx-banner tx-banner-warn">已中止</div>}
      {view.status === 'errored' && <div className="tx-banner tx-banner-err">运行出错</div>}
      <RunTheatre view={view} live={live} />
    </>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- TranscriptDivision`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/transcript/TranscriptDivision.tsx packages/desktop/renderer/src/components/right-sidebar/transcript/TranscriptDivision.test.tsx
git commit -m "feat(p6-3b): TranscriptDivision host — run tabs + empty state + banners"
```

---

## Task 10: SessionHistoryDivision — add runs section + onSelectRun

**Files:**
- Modify: `packages/desktop/renderer/src/components/right-sidebar/SessionHistoryDivision.tsx`
- Test: `packages/desktop/renderer/src/components/right-sidebar/SessionHistoryDivision.test.tsx` (create)

- [ ] **Step 1: Write the failing test**

```tsx
// SessionHistoryDivision.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SessionHistoryDivision } from './SessionHistoryDivision.js'

beforeEach(() => {
  ;(globalThis as unknown as { window: { muses: unknown } }).window = {
    muses: {
      runs: { list: vi.fn().mockResolvedValue([
        { runId: 'rA', chapter: 12, startedAt: 2000, status: 'completed' },
      ]) },
      events: { onRunEnded: () => () => {} },
      session: { /* useSession path tolerates missing */ },
    },
  } as never
})

describe('SessionHistoryDivision runs section', () => {
  it('lists runs and fires onSelectRun on click', async () => {
    const onSelectRun = vi.fn()
    render(<SessionHistoryDivision activeSessionId={null} onSelectRun={onSelectRun} />)
    await waitFor(() => expect(screen.getByText(/第 0012 章/)).toBeInTheDocument())
    fireEvent.click(screen.getByText(/第 0012 章/))
    expect(onSelectRun).toHaveBeenCalledWith(expect.objectContaining({ runId: 'rA' }))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- SessionHistoryDivision`
Expected: FAIL — `onSelectRun` prop doesn't exist; no runs section.

- [ ] **Step 3: Modify SessionHistoryDivision**

Add the runs section above the existing messages section. New imports + prop + section:

```tsx
// at top, add:
import { useRuns } from '../../hooks/use-runs.js'
import type { RunIndexEntry } from '@muses/writing-contracts'

// extend props:
export interface SessionHistoryDivisionProps {
  activeSessionId: string | null
  onSelectRun?: (entry: RunIndexEntry) => void
}

// pad/format helpers near formatTime:
function pad4(n: number): string { return String(n).padStart(4, '0') }
function hhmm(epochMs: number): string {
  const d = new Date(epochMs)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
```

Change the component signature to `({ activeSessionId, onSelectRun }: SessionHistoryDivisionProps)`.
Insert a runs section at the very top of the returned tree (before the messages pane). When
`activeSessionId` is null the old code returned `无会话` early — change that so the runs section
still shows even with no active chat session:

```tsx
export function SessionHistoryDivision({ activeSessionId, onSelectRun }: SessionHistoryDivisionProps) {
  const { session } = useSession(activeSessionId)
  const { runs } = useRuns()
  const [filter, setFilter] = useState('')

  const runsSection = (
    <div className="rs-history-pane">
      <div className="rs-history-header">
        <span className="rs-history-title">运行</span>
        <span className="rs-history-count">{runs.length}</span>
      </div>
      {runs.length === 0 ? (
        <div className="rs-empty">暂无运行</div>
      ) : (
        <ol className="rs-history-list">
          {runs.map((r) => (
            <li key={r.runId} className="rs-history-item">
              <button type="button" className="rs-history-btn" onClick={() => onSelectRun?.(r)} title={r.runId}>
                <span className="rs-history-dot" />
                <span className="rs-history-snippet">第 {pad4(r.chapter)} 章 · {hhmm(r.startedAt)} · {r.status}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )

  if (!activeSessionId) {
    return <div className="rs-history-stack">{runsSection}<div className="rs-empty">无会话</div></div>
  }

  const messages = session?.messages ?? []
  const needle = filter.trim().toLowerCase()
  const filtered = needle ? messages.filter((m) => m.content.toLowerCase().includes(needle)) : messages

  return (
    <div className="rs-history-stack">
      {runsSection}
      <div className="rs-history-pane">
        <div className="rs-history-header">
          <span className="rs-history-title">消息</span>
          <span className="rs-history-count">{messages.length}</span>
        </div>
        <input className="rs-history-filter" placeholder="筛选消息..." value={filter} onChange={(e) => setFilter(e.target.value)} />
        {filtered.length === 0 ? (
          <div className="rs-empty">{messages.length === 0 ? '暂无消息' : '无匹配'}</div>
        ) : (
          <ol className="rs-history-list">
            {filtered.map((m) => {
              const idx = messages.indexOf(m)
              return (
                <li key={m.id} className={`rs-history-item rs-history-${m.role}`}>
                  <button type="button" className="rs-history-btn" onClick={() => jumpToMessage(m.id)} title={m.content}>
                    <span className="rs-history-dot" />
                    <span className="rs-history-index">#{idx + 1}</span>
                    <span className="rs-history-time">{formatTime(m.createdAt)}</span>
                    <span className="rs-history-snippet">{m.content}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @muses/desktop test -- SessionHistoryDivision`
Expected: PASS. Also run any pre-existing SessionHistoryDivision tests to confirm no regression.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/right-sidebar/SessionHistoryDivision.tsx packages/desktop/renderer/src/components/right-sidebar/SessionHistoryDivision.test.tsx
git commit -m "feat(p6-3b): History division lists runs + onSelectRun"
```

---

## Task 11: Wire into App.tsx + RightSidebar + remove old TranscriptDivision

**Files:**
- Modify: `packages/desktop/renderer/src/App.tsx`
- Modify: `packages/desktop/renderer/src/components/right-sidebar/RightSidebar.tsx`
- Delete body of / replace: `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx`
- Test: `packages/desktop/renderer/src/components/right-sidebar/RightSidebar.test.tsx` (extend if exists, else create)

- [ ] **Step 1: Write the failing test**

```tsx
// RightSidebar.test.tsx (add/extend)
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { RightSidebar } from './RightSidebar.js'
import { RunTabsProvider } from '../../hooks/use-run-tabs.js'
import { EditorTabsProvider } from '../../hooks/use-editor-tabs.js'

beforeEach(() => {
  ;(globalThis as unknown as { window: { muses: unknown } }).window = {
    muses: {
      runs: { list: vi.fn().mockResolvedValue([{ runId: 'rA', chapter: 12, startedAt: 2000, status: 'completed' }]),
              read: vi.fn().mockResolvedValue({ meta: { runId: 'rA', chapter: 12, bookId: 'b', startedAt: 2000, status: 'completed', recordingComplete: true }, events: [] }) },
      events: { onRunEnded: () => () => {}, onPipelineStream: () => () => {}, onPipelineStreamDone: () => () => {}, onPipelinePhase: () => () => {} },
      uiState: { read: vi.fn().mockResolvedValue(null), write: vi.fn() },
    },
  } as never
})

describe('RightSidebar History→Transcript run open', () => {
  it('clicking a run in History opens it in Transcript', async () => {
    render(
      <EditorTabsProvider scope={{ kind: 'scratch' }}>
        <RunTabsProvider>
          <RightSidebar activeSessionId={null} />
        </RunTabsProvider>
      </EditorTabsProvider>,
    )
    // switch to history division, click the run, assert transcript shows its tab
    fireEvent.click(screen.getByRole('button', { name: /Session History/i }))
    await screen.findByText(/第 0012 章/)
    fireEvent.click(screen.getByText(/第 0012 章/))
    // transcript division now active with a run tab
    await screen.findByText(/第 0012 章/)   // tab label
    expect(screen.queryByText(/尚无运行/)).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @muses/desktop test -- RightSidebar`
Expected: FAIL — RightSidebar doesn't wire run open yet.

- [ ] **Step 3a: Replace old TranscriptDivision file with a re-export**

Replace the entire contents of
`packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx` with:

```tsx
// Re-export the rewritten theatre host. The old chat/timeline placeholder is removed (P6-3b).
export { TranscriptDivision } from './transcript/TranscriptDivision.js'
```

- [ ] **Step 3b: RightSidebar — handleSelectRun + new mounts**

In `RightSidebar.tsx`: import the run-tabs context + RunIndexEntry, add `handleSelectRun`, switch
the TranscriptDivision mount to the new prop-less host, pass `onSelectRun` to History.

```tsx
// add imports
import { useRunTabsContext } from '../../hooks/use-run-tabs'
import type { RunIndexEntry } from '@muses/writing-contracts'

// inside RightSidebar(), after existing hooks:
const { openRun } = useRunTabsContext()
const handleSelectRun = (entry: RunIndexEntry): void => {
  openRun(entry)
  setActive('transcript')
}

// in the JSX, replace the transcript + history mounts:
{active === 'transcript' && <TranscriptDivision />}
{active === 'history' && (
  <SessionHistoryDivision activeSessionId={activeSessionId} onSelectRun={handleSelectRun} />
)}
```

(`TranscriptDivision` no longer takes `activeSessionId` — drop that prop.)

- [ ] **Step 3c: App.tsx — mount RunTabsProvider + auto-open live runs**

In `App.tsx`, wrap the right-sidebar subtree with `RunTabsProvider` (alongside the existing
`EditorTabsProvider`). Import it:

```tsx
import { RunTabsProvider } from './hooks/use-run-tabs'
```

Wrap where `EditorTabsProvider` wraps (same subtree that contains `<RightSidebar />`):

```tsx
<EditorTabsProvider scope={scope}>
  <RunTabsProvider>
    {/* ...existing tree including <RightSidebar activeSessionId={activeTabId} /> ... */}
  </RunTabsProvider>
</EditorTabsProvider>
```

Auto-open a live run as a tab: add a small effect in App (or a dedicated `useLiveRunAutoOpen`
hook) that subscribes to `onPipelineStream` and, on a first-seen runId, calls `openRun` with a
synthesized entry (chapter from the event is not present; use `use-begin-chapter`'s RunState which
already has runId+chapter — read it there). Minimal version:

```tsx
// useLiveRunAutoOpen.ts (new small hook, mounted inside RunTabsProvider subtree)
import { useEffect } from 'react'
import { useRunTabsContext } from './use-run-tabs'
export function useLiveRunAutoOpen(current: { runId: string | null; chapter: number | null; status: string }) {
  const { openRun, patchRun } = useRunTabsContext()
  useEffect(() => {
    if (!current.runId || current.chapter == null) return
    openRun({ runId: current.runId, chapter: current.chapter, startedAt: Date.now(), status: 'running' })
  }, [current.runId])
  useEffect(() => {
    if (current.runId && (current.status === 'completed' || current.status === 'errored' || current.status === 'aborted')) {
      patchRun(current.runId, { status: current.status as never })
    }
  }, [current.runId, current.status])
}
```

> Wire `useLiveRunAutoOpen(useBeginChapterState())` where the begin-chapter run state is available
> (App already renders the PipelineRunDrawer from that state — reuse the same source; the exact
> selector is whatever `use-begin-chapter` exposes as `{runId, chapter, status}`). `Date.now()` is
> acceptable here (renderer, not a workflow script).

- [ ] **Step 4: Run test + full desktop suite**

Run: `pnpm --filter @muses/desktop test`
Expected: PASS — RightSidebar wiring green; the whole desktop suite green; any old test asserting
the removed chat/timeline transcript view updated.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/App.tsx packages/desktop/renderer/src/components/right-sidebar/RightSidebar.tsx packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx packages/desktop/renderer/src/hooks/use-live-run-auto-open.ts packages/desktop/renderer/src/components/right-sidebar/RightSidebar.test.tsx
git commit -m "feat(p6-3b): wire RunTabsProvider + History→Transcript run open; retire chat transcript"
```

---

## Task 12: `.tx-*` theatre styles (globals.css) + frontend-design pass

**Files:**
- Modify: `packages/desktop/renderer/src/styles/globals.css`

> This is the visual layer. Before writing CSS, invoke `frontend-design:frontend-design` (project
> rule). All values use project tokens (warm-stone). No new color literals beyond what tokens give.

- [ ] **Step 1: Add the `.tx-*` class block**

Append to `globals.css` (illustrative — frontend-design refines spacing/hierarchy):

```css
/* ── P6-3b Transcript theatre ─────────────────────────────── */
.tx-theatre { display: flex; height: 100%; overflow: hidden; }
.tx-prose-flow { flex: 1; overflow-y: auto; padding: 14px 16px; }
.tx-rail { width: 176px; border-left: 1px solid var(--border-subtle); background: rgba(0,0,0,.12);
  padding: 14px 12px; display: flex; flex-direction: column; gap: 16px; overflow-y: auto; }

.tx-stage-block { margin-bottom: 18px; }
.tx-stage-mark { display: flex; align-items: center; gap: 8px; margin: 12px 0 8px;
  font-family: var(--font-mono, ui-monospace); font-size: 10px; letter-spacing: .14em;
  text-transform: uppercase; color: var(--text-4); }
.tx-stage-mark::after { content: ''; flex: 1; height: 1px; background: var(--border-subtle); }
.tx-tone-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.tx-tone-planner { background: #b083e3; } .tx-tone-writer { background: var(--brand); }
.tx-tone-auditor { background: #d4a73a; } .tx-tone-other { background: var(--text-4); }

.tx-think-chip { align-self: flex-start; font-family: var(--font-mono, ui-monospace); font-size: 10px;
  letter-spacing: .08em; color: var(--text-4); border: 1px dashed var(--border); border-radius: var(--r-pill, 999px);
  padding: 3px 10px; margin: 2px 0 6px; background: transparent; cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
.tx-think-chip:hover { color: var(--text-2); border-color: var(--border-default); }

.tx-prose { display: flex; flex-direction: column; }
.tx-line { font-family: var(--font-sans); font-size: 13px; line-height: 1.85; color: var(--text-1);
  padding: 1px 0 1px 28px; position: relative; border-left: 2px solid transparent; }
.tx-line::before { content: attr(data-line); position: absolute; left: 0; top: 1px; width: 20px;
  text-align: right; font-family: var(--font-mono, ui-monospace); font-size: 9px; color: var(--text-4); opacity: .5; }
.tx-line-flag { background: rgba(225,112,104,.07); border-left-color: var(--brand); border-radius: var(--r-sm); }
.tx-line-cursor .tx-line-text::after { content: ''; display: inline-block; width: 6px; height: 14px;
  background: var(--brand); vertical-align: text-bottom; margin-left: 2px; animation: tx-blink 1s steps(2) infinite; }
@keyframes tx-blink { 50% { opacity: 0; } }

.tx-audit-card { margin: 5px 0 8px 28px; border: 1px solid var(--border); background: var(--panel);
  border-radius: var(--r-md); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
.tx-audit-pills { display: flex; gap: 6px; align-items: center; }
.tx-pill { font-family: var(--font-mono, ui-monospace); font-size: 8px; letter-spacing: .1em;
  text-transform: uppercase; padding: 2px 7px; border-radius: var(--r-pill, 999px); }
.tx-pill-block { background: rgba(199,95,95,.16); color: #e09a9a; border: 1px solid rgba(199,95,95,.32); }
.tx-pill-warn { background: rgba(232,154,60,.16); color: #e89a3c; border: 1px solid rgba(232,154,60,.32); }
.tx-pill-info { background: var(--surface-hover); color: var(--text-3); border: 1px solid var(--border-subtle); }
.tx-pill-dim { background: var(--surface-hover); color: var(--text-3); border: 1px solid var(--border-subtle); }
.tx-audit-comment { font-family: var(--font-sans); font-size: 12px; line-height: 1.55; color: var(--text-2); }
.tx-audit-suggestion { font-family: var(--font-sans); font-size: 11px; line-height: 1.5; color: var(--text-3); }

.tx-unplaced { margin-top: 22px; border-top: 1px solid var(--border-subtle); padding-top: 12px; }
.tx-unplaced-head { font-family: var(--font-mono, ui-monospace); font-size: 10px; letter-spacing: .14em;
  text-transform: uppercase; color: var(--text-4); margin-bottom: 8px; }

.tx-rail-head { font-family: var(--font-mono, ui-monospace); font-size: 9px; letter-spacing: .16em;
  text-transform: uppercase; color: var(--text-4); margin-bottom: 8px; }
.tx-rail-nodes { display: flex; flex-direction: column; gap: 3px; }
.tx-rail-node { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--r-sm);
  cursor: pointer; border: 1px solid transparent; background: transparent; width: 100%; text-align: left;
  transition: background var(--t-fast) var(--ease), border-color var(--t-fast) var(--ease); }
.tx-rail-node:hover { background: var(--surface-hover); border-color: var(--border-subtle); }
.tx-rail-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--text-4); }
.tx-rail-running .tx-rail-dot { background: var(--brand); box-shadow: 0 0 7px var(--brand); }
.tx-rail-name { font-family: var(--font-sans); font-size: 12px; color: var(--text-1); }
.tx-rail-state { margin-left: auto; font-family: var(--font-mono, ui-monospace); font-size: 8px;
  letter-spacing: .08em; text-transform: uppercase; color: var(--text-4); }
.tx-rail-meta { margin-top: auto; border-top: 1px solid var(--border-subtle); padding-top: 11px;
  display: flex; flex-direction: column; gap: 5px; }
.tx-meta-row { display: flex; justify-content: space-between; font-family: var(--font-mono, ui-monospace);
  font-size: 9px; letter-spacing: .04em; color: var(--text-3); }
.tx-meta-row b { color: var(--text-2); font-weight: 500; }

.tx-banner { padding: 6px 12px; font-size: 11px; font-family: var(--font-sans); }
.tx-banner-warn { background: rgba(232,154,60,.12); color: #e89a3c; }
.tx-banner-err { background: rgba(199,95,95,.14); color: #e09a9a; }

.rs-history-stack { display: flex; flex-direction: column; height: 100%; overflow-y: auto; }
```

> If `--font-mono` / `--r-pill` aren't defined in tokens.css, replace with the literal already used
> elsewhere (`ui-monospace, monospace` / `999px`) — confirm against tokens.css during the pass.

- [ ] **Step 2: typecheck + full suite + build**

Run: `pnpm --filter @muses/desktop typecheck && pnpm --filter @muses/desktop test && pnpm --filter @muses/desktop build`
Expected: typecheck 0, suite green, build clean.

- [ ] **Step 3: Self-screenshot acceptance** (windows-computer-use)

Launch the worktree Electron app, drive a chapter run, screenshot: live theatre (bare prose + cursor),
stage rail jump, auditor inline card, History runs section, open a history run (final result fill),
tab close (sibling reselect + empty state). Fix visual issues, re-commit.

- [ ] **Step 4: Commit**

```bash
git add packages/desktop/renderer/src/styles/globals.css
git commit -m "feat(p6-3b): .tx-* theatre styles (project tokens, frontend-design pass)"
```

---

## Self-Review (completed during planning)

**1. Spec coverage:**
- D1 two-column → Task 8 (RunTheatre) ✓ · D2 bare lines no bubble → Task 7 (ProseLines, test asserts no `.rs-chat-bubble`) ✓ · D3 clickable rail jump → Task 8 (RunStageRail scrollToAnchor) ✓ · D4 metadata → Task 8 ✓ · D5 thinking chip only → Task 8 (StageBlock chip, no full text) ✓ · D6 inline cards + unplaced → Tasks 3/7/8 ✓ · D7 no replay → useRunEvents history is one-shot fill, no timer (Task 6) ✓ · D8 tab per run → Tasks 5/9 ✓ · D9 History run list → Task 10 ✓ · D10 chat removed → Task 11 (re-export, old body deleted) ✓ · D11 unified events[] → Tasks 1-3/6 ✓ · D12 anchor to audited stage → Task 3 ✓ · D13 tab-close fix → Task 5 (sibling reselect) ✓
- Error cases §5: empty (Task 9), abort/error banner (Task 9), incomplete recording banner (Task 9), anchor none/out-of-range (Task 3), tab close (Task 5), runId filter (Task 6), thinking chip no-op (Task 8 title placeholder), perf (no pre-opt) ✓

**2. Placeholder scan:** No TBD/TODO. Two `>` execution notes (App.tsx begin-chapter state selector in Task 11; tokens.css var fallback in Task 12) name the exact file to confirm against, not unspecified logic.

**3. Type consistency:** `RunView`/`StageView`/`AnchoredIssue` defined Task 1, used unchanged 3/6/7/8/9. `reduceRunEvents(events, meta)` signature stable. `useRunTabs` returns `{runTabs, activeRunId, openRun, closeRun, setActiveRun, patchRun}` — consumed identically in 9/11. `useRunEvents(runId, {live})` consistent 6/9. `onSelectRun(entry: RunIndexEntry)` consistent 10/11. `.tx-*` class names in Task 7/8 components match Task 12 CSS.

---

## Dispatch guidance (per user routing)

- **Tasks 1-3 (reduceRunEvents pure core), 4-6 (hooks)** → **Codex** (TDD self-verify; pure-function + hook logic is where correctness lives). Final dual review (Codex + Opus) on the reducer + use-run-events especially.
- **Tasks 7-9, 11 (UI components + wiring)** → **me** (UI/TSX is my lane), invoke `frontend-design` for visual decisions; Opus subagent verify on the wiring (Task 11 touches App/RightSidebar — regression-sensitive).
- **Task 10 (History division mod)** → me or agy (boilerplate-ish) + Opus verify (don't regress existing session section).
- **Task 12 (CSS)** → me, frontend-design pass + self-screenshot via windows-computer-use.
- Worktree isolation; final ff-merge to feat/gui-rewrite after full green + dual review + visual acceptance.
