# P2-8 Reaudit Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 ArchitectWorkshop 的 manual-edit child draft 加 "申请重审" 入口 + 4-条 harness (duplicate / diff / 阈值 / 修订针对性盲审)，同时给 unaudited child 上的"选为最终稿"按钮加 hold-to-confirm 1.5s 强制 finalize 逃生口。

**Architecture:** 字段级 char-level diff 在 `shared/bookbible-diff.ts` (main + renderer 同源)；reviewer 双 call (主分 fresh 盲审 + 独立"修订针对性"维度) 在 `pipeline:request-revision-reaudit` IPC handler 内并发 Promise.allSettled；UI 在 ArchitectWorkshop child draft 选中时显示 diff stats card + 重塑 footer 按钮组。

**Tech Stack:** TypeScript 5.6 · Electron 33 + electron-vite · React 18 · vitest 2 + jsdom · @testing-library/react v16 · npm `diff` (Myers char-level) · pnpm workspace · 现有 `BaseAgent` + `Pipeline.invokeAgent` 模式

**Spec:** `docs/superpowers/specs/2026-05-25-p2-8-reaudit-harness-design.md` (brainstorm 锁定 7 个决策；self-review 已修 3 处 placeholder/corner case)

---

## File Map

**Create:**
- `packages/desktop/shared/bookbible-diff.ts` — char-level diff + harness check (shared by main + renderer)
- `packages/desktop/shared/bookbible-diff.test.ts` — vitest 单测
- `packages/writing-agents/src/revision-relevance-reviewer.ts` — Call B agent (BaseAgent override invoke 模式，跟 FoundationReviewerAgent 平行)
- `packages/writing-agents/src/revision-relevance-reviewer.test.ts` — parseRelevanceResult unit tests

**Modify:**
- `packages/desktop/package.json` + `pnpm-lock.yaml` — add `diff` + `@types/diff` deps
- `packages/writing-contracts/src/agent.ts` — `AgentNameSchema` 加 `'revision-relevance-reviewer'` 枚举值
- `packages/writing-agents/src/index.ts` — 加 `export * from './revision-relevance-reviewer.js'`
- `packages/writing-core/src/pipeline/pipeline.ts` — 新 `invokeRevisionRelevanceReviewer()` 方法 (wrapper around `this.invokeAgent`)
- `packages/desktop/shared/ipc-contract.ts` — augment `BookBibleReviewResult` + 新 `pipeline:request-revision-reaudit` channel + augment `pipeline:read-bookbible-draft` response + augment `event:bookbible-draft-audited` payload + 删旧 `pipeline:reaudit-bookbible-draft` 条目
- `packages/desktop/preload/index.ts` — 加 `requestRevisionReaudit` method + 删 `reauditBookBibleDraft` method
- `packages/desktop/renderer/src/types/global.d.ts` — mirror preload 改动
- `packages/desktop/main/ipc/pipeline-handlers.ts` — 删 `pipeline:reaudit-bookbible-draft` handler + 加 `pipeline:request-revision-reaudit` handler + augment `pipeline:read-bookbible-draft` handler 算 `diffAgainstParent` + helper `invokeRevisionRelevanceReviewer()`
- `packages/desktop/renderer/src/hooks/use-bookbible-drafts.ts` — 加 `requestRevisionReaudit` 方法 + remove 旧 reauditBookBibleDraft 调用
- `packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.tsx` — 重塑 footer 按钮组 + 加 diff stats card + revisionRelevance card + hold-to-confirm RAF state machine
- `packages/desktop/renderer/src/styles/p1-additions.css` — 新 `.aw-diff-stats-card` `.aw-relevance-card` `.aw-btn-final-hold` 类

**Test (existing files extended):**
- `packages/desktop/main/ipc/pipeline-handlers.test.ts` (or new `pipeline-handlers.reaudit.test.ts`) — request-revision-reaudit happy/sad paths
- `packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.test.tsx` (创建 if absent) — UI states + hold-to-confirm

---

## Task Routing (按 spec Section 10)

| Task | 责任人 | 验证 |
|---|---|---|
| 1 — shared/bookbible-diff.ts + test | 我自己 | self (vitest) |
| 2 — dep add (diff lib) | 我自己 | self (`pnpm install` 验 lockfile) |
| 3 — revision-relevance-reviewer + AgentName + index export + Pipeline wrapper + tests | Codex (`codex-collab run --sandbox danger-full-access`) | TDD self + Opus subagent diff verify |
| 4 — IPC contract + preload + global.d.ts | agy (`delegate_to_agy.py --write`) | Opus subagent diff verify |
| 5 — pipeline-handlers (delete reaudit + add request-revision-reaudit + augment read-bookbible-draft) + handler tests | Codex (`codex-collab run --sandbox danger-full-access`) | TDD self + Opus subagent diff verify |
| 6 — ArchitectWorkshop.tsx UI 重塑 + use-bookbible-drafts.ts 加方法 | 我自己 (前端 UX 重活) | self + jsdom test + smoke |
| 7 — p1-additions.css 新类 | 我自己 (合并到 #6 或单独 commit) | smoke |

---

## Task 1: shared char-level diff + harness check

**Files:**
- Create: `packages/desktop/shared/bookbible-diff.ts`
- Create: `packages/desktop/shared/bookbible-diff.test.ts`

Depends on Task 2 (diff dep installed) for the implementation to typecheck — but tests can be written first; install happens in Task 2.

- [ ] **Step 1: Write the failing tests**

`packages/desktop/shared/bookbible-diff.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { computeDiffStats, checkHarness } from './bookbible-diff'
import type { BookBibleDraftContent } from './ipc-contract'

function makeContent(overrides: Partial<BookBibleDraftContent> = {}): BookBibleDraftContent {
  return {
    storyFrame: '',
    volumeMap: '',
    roles: '',
    bookRules: '',
    pendingHooks: '',
    ...overrides,
  }
}

describe('computeDiffStats', () => {
  it('all zero for identical content', () => {
    const a = makeContent({ roles: '甲乙丙' })
    const b = makeContent({ roles: '甲乙丙' })
    const stats = computeDiffStats(a, b)
    expect(stats).toEqual([
      { field: 'storyFrame', added: 0, removed: 0 },
      { field: 'volumeMap', added: 0, removed: 0 },
      { field: 'roles', added: 0, removed: 0 },
      { field: 'bookRules', added: 0, removed: 0 },
      { field: 'pendingHooks', added: 0, removed: 0 },
    ])
  })

  it('parent empty / child has content → all added', () => {
    const parent = makeContent()
    const child = makeContent({ roles: 'abc', bookRules: 'xy' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({ field: 'roles', added: 3, removed: 0 })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({ field: 'bookRules', added: 2, removed: 0 })
    expect(stats.find((s) => s.field === 'storyFrame')).toEqual({ field: 'storyFrame', added: 0, removed: 0 })
  })

  it('single field changed, others zero', () => {
    const parent = makeContent({ roles: 'abc', bookRules: 'fixed' })
    const child = makeContent({ roles: 'abcdef', bookRules: 'fixed' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({ field: 'roles', added: 3, removed: 0 })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({ field: 'bookRules', added: 0, removed: 0 })
  })

  it('multi-field changes accumulate per field', () => {
    const parent = makeContent({ roles: 'aaa', bookRules: 'bbb' })
    const child = makeContent({ roles: 'aaab', bookRules: 'b' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({ field: 'roles', added: 1, removed: 0 })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({ field: 'bookRules', added: 0, removed: 2 })
  })

  it('pure-Chinese char-level diff', () => {
    const parent = makeContent({ roles: '角色立 flag 不强' })
    const child = makeContent({ roles: '角色立 flag 充足' })
    const stats = computeDiffStats(parent, child)
    const r = stats.find((s) => s.field === 'roles')!
    expect(r.added).toBe(2)
    expect(r.removed).toBe(2)
  })
})

describe('checkHarness', () => {
  it('0 fields changed → fail with reason "未修改任何字段"', () => {
    const stats = computeDiffStats(makeContent(), makeContent())
    expect(checkHarness(stats)).toEqual({ passed: false, reason: '未修改任何字段' })
  })

  it('1 field added=49 → fail (threshold 50)', () => {
    const stats = [{ field: 'roles' as const, added: 49, removed: 0 },
                   { field: 'storyFrame' as const, added: 0, removed: 0 },
                   { field: 'volumeMap' as const, added: 0, removed: 0 },
                   { field: 'bookRules' as const, added: 0, removed: 0 },
                   { field: 'pendingHooks' as const, added: 0, removed: 0 }]
    const r = checkHarness(stats)
    expect(r.passed).toBe(false)
    expect(r.reason).toMatch(/49 < 50/)
  })

  it('1 field added=50 → pass', () => {
    const stats = [{ field: 'roles' as const, added: 50, removed: 0 },
                   { field: 'storyFrame' as const, added: 0, removed: 0 },
                   { field: 'volumeMap' as const, added: 0, removed: 0 },
                   { field: 'bookRules' as const, added: 0, removed: 0 },
                   { field: 'pendingHooks' as const, added: 0, removed: 0 }]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })

  it('1 field added=247 removed=123 → pass (max=370)', () => {
    const stats = [{ field: 'roles' as const, added: 247, removed: 123 },
                   { field: 'storyFrame' as const, added: 0, removed: 0 },
                   { field: 'volumeMap' as const, added: 0, removed: 0 },
                   { field: 'bookRules' as const, added: 0, removed: 0 },
                   { field: 'pendingHooks' as const, added: 0, removed: 0 }]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })

  it('multiple fields all <50 (each added=10) → fail', () => {
    const stats = [{ field: 'storyFrame' as const, added: 10, removed: 0 },
                   { field: 'volumeMap' as const, added: 10, removed: 0 },
                   { field: 'roles' as const, added: 10, removed: 0 },
                   { field: 'bookRules' as const, added: 10, removed: 0 },
                   { field: 'pendingHooks' as const, added: 10, removed: 0 }]
    const r = checkHarness(stats)
    expect(r.passed).toBe(false)
    expect(r.reason).toMatch(/10 < 50/)
  })

  it('multiple fields with at least one ≥50 → pass', () => {
    const stats = [{ field: 'roles' as const, added: 247, removed: 0 },
                   { field: 'bookRules' as const, added: 5, removed: 0 },
                   { field: 'storyFrame' as const, added: 0, removed: 0 },
                   { field: 'volumeMap' as const, added: 0, removed: 0 },
                   { field: 'pendingHooks' as const, added: 0, removed: 0 }]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })
})
```

- [ ] **Step 2: Run tests, expect FAIL**

Run: `pnpm --filter @muses/desktop test -- shared/bookbible-diff.test.ts`
Expected: FAIL — `Cannot find module './bookbible-diff'`

- [ ] **Step 3: Write the implementation**

`packages/desktop/shared/bookbible-diff.ts`:

```ts
import { diffChars } from 'diff'
import type {
  BookBibleDraftContent,
  BookBibleDraftEditableContent,
} from './ipc-contract'

const FIELDS = ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks'] as const
type Field = (typeof FIELDS)[number]

export interface FieldDiffStats {
  field: Field
  added: number
  removed: number
}

export interface HarnessResult {
  passed: boolean
  /** 中文短句，UI 直接渲染；passed=true 时省略。 */
  reason?: string
}

/** P2-8 起点；跑过觉得严/松可手调，无 IPC。 */
export const FIELD_MIN_DIFF_CHARS = 50

/**
 * Compute per-field char-level diff stats between two BookBible drafts.
 * Char-level (vs word/line) chosen because Chinese has no whitespace tokenization.
 */
export function computeDiffStats(
  parent: BookBibleDraftContent | BookBibleDraftEditableContent,
  child: BookBibleDraftContent | BookBibleDraftEditableContent,
): FieldDiffStats[] {
  return FIELDS.map((field) => {
    const p = (parent[field] ?? '').toString()
    const c = (child[field] ?? '').toString()
    if (p === c) return { field, added: 0, removed: 0 }
    return diffOneField(p, c, field)
  })
}

/**
 * Harness gate: at least 1 field changed AND single largest field diff
 * (added + removed) ≥ FIELD_MIN_DIFF_CHARS. Prevents "改两个字就重审" gaming
 * while still allowing focused single-field revisions.
 */
export function checkHarness(stats: ReadonlyArray<FieldDiffStats>): HarnessResult {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  if (changed.length === 0) {
    return { passed: false, reason: '未修改任何字段' }
  }
  const maxFieldDiff = Math.max(...changed.map((s) => s.added + s.removed))
  if (maxFieldDiff < FIELD_MIN_DIFF_CHARS) {
    return {
      passed: false,
      reason: `单字段最大改动 ${maxFieldDiff} < ${FIELD_MIN_DIFF_CHARS} 字符 (需 ≥ ${FIELD_MIN_DIFF_CHARS})`,
    }
  }
  return { passed: true }
}

function diffOneField(a: string, b: string, field: Field): FieldDiffStats {
  const parts = diffChars(a, b)
  let added = 0
  let removed = 0
  for (const p of parts) {
    if (p.added) added += p.value.length
    else if (p.removed) removed += p.value.length
  }
  return { field, added, removed }
}
```

- [ ] **Step 4: Run tests, expect PASS**

Run: `pnpm --filter @muses/desktop test -- shared/bookbible-diff.test.ts`
Expected: All 11 tests PASS

> If `diff` lib not yet installed (Task 2 not done), tests fail at import. Run Task 2 first, then return.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/shared/bookbible-diff.ts packages/desktop/shared/bookbible-diff.test.ts
git commit -m "feat(desktop): char-level diff + harness check for bookBible reaudit (P2-8 T1)"
```

---

## Task 2: Add `diff` lib dependency

**Files:**
- Modify: `packages/desktop/package.json`
- Modify: `pnpm-lock.yaml`

- [ ] **Step 1: Install dep**

Run:
```bash
pnpm --filter @muses/desktop add diff @types/diff
```

Expected output includes:
```
+ diff 5.x.x
+ @types/diff 5.x.x
Done in Xs
```

- [ ] **Step 2: Verify deps land in package.json**

Read `packages/desktop/package.json`; confirm `dependencies.diff` and `devDependencies.@types/diff` (or `dependencies.@types/diff` per project convention) entries exist with semver.

- [ ] **Step 3: Verify lockfile updated**

Run: `git status pnpm-lock.yaml`
Expected: `pnpm-lock.yaml` shows modified.

- [ ] **Step 4: Re-run Task 1 tests to confirm import resolves**

Run: `pnpm --filter @muses/desktop test -- shared/bookbible-diff.test.ts`
Expected: All 11 tests PASS (if Task 1 was committed pre-dep, tests now pass)

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/package.json pnpm-lock.yaml
git commit -m "build(desktop): add diff + @types/diff for char-level harness (P2-8 T2)"
```

---

## Task 3: RevisionRelevanceReviewerAgent + AgentName + Pipeline wrapper

> **Routing: Codex** (`codex-collab run --sandbox danger-full-access`)
> Codex prompt 必须包含：
> 1. spec 路径: `docs/superpowers/specs/2026-05-25-p2-8-reaudit-harness-design.md`
> 2. 现有 `FoundationReviewerAgent` 模式参考: `packages/writing-agents/src/foundation-reviewer.ts`
> 3. 现有 `Pipeline.invokeFoundationReviewer` 参考: `packages/writing-core/src/pipeline/pipeline.ts:1107-1139`
> 4. **重要：BaseAgent.invoke 的 `ctx.subagent.spawn` 真签名是 `{ agent, stage, bookId, chapter?, systemMessage, userMessage, route }`，spec section 7.2 用了占位伪签名 `{prompt, model}` — 必须用真签名，参考 FoundationReviewer 第 89-97 行的 spawn call**
> 5. AgentNameSchema 在 `packages/writing-contracts/src/agent.ts`，加新枚举值 `'revision-relevance-reviewer'`
> 6. 自带 TDD，跑 `pnpm --filter @muses/writing-agents test` 验证

**Files:**
- Modify: `packages/writing-contracts/src/agent.ts` — `AgentNameSchema` z.enum 加 `'revision-relevance-reviewer'`
- Create: `packages/writing-agents/src/revision-relevance-reviewer.ts`
- Create: `packages/writing-agents/src/revision-relevance-reviewer.test.ts`
- Modify: `packages/writing-agents/src/index.ts` — 加 `export * from './revision-relevance-reviewer.js'`
- Modify: `packages/writing-core/src/pipeline/pipeline.ts` — 加 `invokeRevisionRelevanceReviewer` wrapper method

- [ ] **Step 1: Add AgentName enum value**

Edit `packages/writing-contracts/src/agent.ts` — locate `AgentNameSchema` z.enum and add `'revision-relevance-reviewer'`. Exact line to find:

```ts
// look for the existing enum, e.g.:
export const AgentNameSchema = z.enum([
  'architect',
  'planner',
  'composer',
  'writer',
  'extractor',
  'reconciler',
  'auditor',
  'reviser',
  'consolidator',
  'foundation-reviewer',
])
```

Change to:

```ts
export const AgentNameSchema = z.enum([
  'architect',
  'planner',
  'composer',
  'writer',
  'extractor',
  'reconciler',
  'auditor',
  'reviser',
  'consolidator',
  'foundation-reviewer',
  'revision-relevance-reviewer',  // P2-8
])
```

> If actual existing enum differs in order or membership, preserve all existing values, just add the new one.

- [ ] **Step 2: Write failing test for parseRelevanceResult**

`packages/writing-agents/src/revision-relevance-reviewer.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { parseRelevanceResult } from './revision-relevance-reviewer'

describe('parseRelevanceResult', () => {
  it('parses clean JSON', () => {
    const raw = '{"passed": true, "rationale": "补强了角色 flag"}'
    expect(parseRelevanceResult(raw)).toEqual({
      passed: true,
      rationale: '补强了角色 flag',
    })
  })

  it('strips ```json fences', () => {
    const raw = '```json\n{"passed": false, "rationale": "改动散乱"}\n```'
    expect(parseRelevanceResult(raw)).toEqual({
      passed: false,
      rationale: '改动散乱',
    })
  })

  it('strips bare ``` fences', () => {
    const raw = '```\n{"passed": true, "rationale": "OK"}\n```'
    expect(parseRelevanceResult(raw)).toEqual({ passed: true, rationale: 'OK' })
  })

  it('throws on missing passed field', () => {
    expect(() =>
      parseRelevanceResult('{"rationale": "no passed"}'),
    ).toThrow(/shape invalid/)
  })

  it('throws on non-boolean passed', () => {
    expect(() =>
      parseRelevanceResult('{"passed": "yes", "rationale": "x"}'),
    ).toThrow(/shape invalid/)
  })

  it('throws on malformed JSON with raw excerpt', () => {
    expect(() => parseRelevanceResult('not json at all {{{')).toThrow(/parse failed/)
  })

  it('truncates rationale > 30 chars with ellipsis', () => {
    const longRationale = '一'.repeat(45)
    const raw = `{"passed": true, "rationale": "${longRationale}"}`
    const result = parseRelevanceResult(raw)
    expect(result.rationale.length).toBe(31)  // 30 chars + …
    expect(result.rationale).toBe('一'.repeat(30) + '…')
  })

  it('keeps rationale ≤ 30 chars untouched', () => {
    const raw = '{"passed": true, "rationale": "短理由"}'
    expect(parseRelevanceResult(raw).rationale).toBe('短理由')
  })
})
```

- [ ] **Step 3: Run test, expect FAIL**

Run: `pnpm --filter @muses/writing-agents test -- revision-relevance-reviewer.test.ts`
Expected: FAIL — `Cannot find module './revision-relevance-reviewer'`

- [ ] **Step 4: Implement the agent + parser**

`packages/writing-agents/src/revision-relevance-reviewer.ts`:

```ts
/**
 * RevisionRelevanceReviewerAgent — P2-8 Call B for reaudit harness.
 *
 * Independently judges whether a user's revision actually addresses the
 * previous reviewer's feedback. Output is pass/fail + ≤30-char Chinese
 * rationale; NOT included in the main score (anti-bias decision).
 *
 * The main score (Call A) comes from FoundationReviewerAgent invoked
 * blind — only on the child content, no parent context. This Agent (Call
 * B) gets parent feedback + diff stats + child content as supplementary
 * signal, used purely for UI's "modification on-target?" visualization.
 *
 * Spec: docs/superpowers/specs/2026-05-25-p2-8-reaudit-harness-design.md
 */

import type { AgentName } from '@muses/writing-contracts'
import type { AgentContext } from '@muses/writing-core'
import { BaseAgent, type BaseAgentOptions } from './base.js'

// Local definitions — writing-agents cannot import from @muses/desktop.
// These mirror the shapes in desktop/shared/{ipc-contract,bookbible-diff}.ts
// and stay in sync via spec review.

export interface FieldDiffStats {
  field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
  added: number
  removed: number
}

export interface BookBibleContent {
  storyFrame: string
  volumeMap: string
  roles: string
  bookRules: string
  pendingHooks: string
}

export interface ParentReviewSummary {
  /** All 5 dimensions from parent's audit; reviewer reads name + score + feedback. */
  dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>
  overallFeedback: string
}

export interface RevisionRelevanceInput {
  parent: ParentReviewSummary
  diffStats: ReadonlyArray<FieldDiffStats>
  child: BookBibleContent
}

export interface RevisionRelevanceResult {
  passed: boolean
  /** Truncated to 30 chars by parser. */
  rationale: string
}

const RATIONALE_MAX_CHARS = 30

export class RevisionRelevanceReviewerAgent extends BaseAgent<
  RevisionRelevanceInput,
  RevisionRelevanceResult
> {
  override readonly name: AgentName = 'revision-relevance-reviewer'

  constructor(options: BaseAgentOptions = {}) {
    super(options)
  }

  /**
   * Override invoke directly — system prompt is dynamic (includes parent
   * feedback + diff stats), so the registry-based loadPrompt() path
   * doesn't fit. Same pattern as FoundationReviewerAgent.
   */
  override async invoke(
    input: RevisionRelevanceInput,
    ctx: AgentContext,
  ): Promise<RevisionRelevanceResult> {
    const systemPrompt = buildRelevanceSystemPrompt()
    const userMessage = buildRelevanceUserMessage(input)

    const result = await ctx.subagent.spawn({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      systemMessage: systemPrompt,
      userMessage,
      route: ctx.route,
    })

    return parseRelevanceResult(result.content)
  }

  // BaseAgent abstract method satisfactions (unused — invoke is overridden).
  protected override buildUserMessage(
    input: RevisionRelevanceInput,
    _ctx: AgentContext,
  ): string {
    return buildRelevanceUserMessage(input)
  }

  protected override parseResponse(
    raw: string,
    _input: RevisionRelevanceInput,
    _ctx: AgentContext,
  ): RevisionRelevanceResult {
    return parseRelevanceResult(raw)
  }
}

// ─── Helpers (exported for testability) ───────────────────────────────────

export function buildRelevanceSystemPrompt(): string {
  return `你是中文网络小说设定稿修订评审。一份原始 bookBible 设定稿收到了 reviewer 反馈，用户基于反馈做了修订。请独立判断：用户的修订是否真的针对了反馈中提到的核心问题？

## 你的任务
独立判断：修订是否切中上次反馈的主要问题？

⚠️ 重要：**不要因为"用户做了修订"就给情面 pass**。
- 切中 = 修订内容回应了反馈中具体提到的问题（不是表面字数堆砌）
- 未切中 = 改动散乱 / 改的字段跟反馈不相关 / 仅微调表面

## 输出格式（严格 JSON，无额外说明文字）
{ "passed": true | false, "rationale": "≤ 30 字中文" }`
}

export function buildRelevanceUserMessage(input: RevisionRelevanceInput): string {
  const dimLines = input.parent.dimensions
    .map((d) => `- ${d.name} (${d.score}/100): ${d.feedback}`)
    .join('\n')

  const changedFields = input.diffStats.filter((s) => s.added + s.removed > 0)
  const diffLines = changedFields.length > 0
    ? changedFields.map((s) => `- ${s.field}: +${s.added} / -${s.removed} 字符`).join('\n')
    : '- (无字段改动 — 异常，理论上 harness 应拦截)'

  return `## 上一轮 reviewer 反馈（按维度）
${dimLines}

总体反馈：${input.parent.overallFeedback}

## 用户做了哪些字段改动（main 进程统计）
${diffLines}

## 修订后的 bookBible 全文
storyFrame:
${input.child.storyFrame}

volumeMap:
${input.child.volumeMap}

roles:
${input.child.roles}

bookRules:
${input.child.bookRules}

pendingHooks:
${input.child.pendingHooks}`
}

export function parseRelevanceResult(raw: string): RevisionRelevanceResult {
  // 1. Strip ```json ... ``` or bare ``` fences if present (LLM common artifact)
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim()

  // 2. Parse JSON; throw on failure (caller catches → Promise.allSettled rejection path)
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch (e) {
    throw new Error(
      `RevisionRelevance parse failed: ${
        e instanceof Error ? e.message : String(e)
      }; raw=${raw.slice(0, 200)}`,
    )
  }

  // 3. Validate shape
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { passed?: unknown }).passed !== 'boolean' ||
    typeof (parsed as { rationale?: unknown }).rationale !== 'string'
  ) {
    throw new Error(`RevisionRelevance shape invalid: ${cleaned.slice(0, 200)}`)
  }

  const { passed, rationale } = parsed as { passed: boolean; rationale: string }
  // 4. Truncate rationale to 30 chars (UI guarantee)
  return {
    passed,
    rationale:
      rationale.length > RATIONALE_MAX_CHARS
        ? `${rationale.slice(0, RATIONALE_MAX_CHARS)}…`
        : rationale,
  }
}
```

- [ ] **Step 5: Add export to index.ts**

Edit `packages/writing-agents/src/index.ts`, add line after the existing `foundation-reviewer.js` export:

```ts
export * from "./revision-relevance-reviewer.js";
```

- [ ] **Step 6: Add Pipeline wrapper method**

Edit `packages/writing-core/src/pipeline/pipeline.ts` — locate `invokeFoundationReviewer` method (around line 1113) and add a sibling method right after its closing brace:

```ts
  /**
   * Run the RevisionRelevanceReviewerAgent against a manual-edit child
   * draft. Independent of the main score reviewer; used by the Workshop's
   * reaudit harness to evaluate whether the user's revision addresses
   * the previous audit's feedback. Standalone — does not mutate pipeline
   * state. Same phase guard as invokeFoundationReviewer.
   */
  async invokeRevisionRelevanceReviewer(
    input: {
      parent: {
        dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>
        overallFeedback: string
      }
      diffStats: ReadonlyArray<{
        field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
        added: number
        removed: number
      }>
      child: {
        storyFrame: string
        volumeMap: string
        roles: string
        bookRules: string
        pendingHooks: string
      }
    },
  ): Promise<unknown> {
    const phase = this.sm.phase();
    if (phase !== "idle" && phase !== "completed") {
      throw new Error(
        `Pipeline.invokeRevisionRelevanceReviewer: only allowed at idle/completed, current phase is ${phase}`,
      );
    }
    // Return type intentionally `unknown` — typed at handler boundary.
    return this.invokeAgent("revision-relevance-reviewer", phase, input);
  }
```

- [ ] **Step 7: Register agent in pipeline construction site**

Find where agents are registered (look for `new FoundationReviewerAgent()` usage; likely in `packages/desktop/main/book/book-manager.ts` or `packages/writing-core/src/pipeline/build-pipeline.ts`). The site does something like:

```ts
registry.register(new FoundationReviewerAgent())
```

Add directly after:

```ts
registry.register(new RevisionRelevanceReviewerAgent())
```

Import: add to the relevant import statement from `@muses/writing-agents`:

```ts
import { ..., FoundationReviewerAgent, RevisionRelevanceReviewerAgent } from '@muses/writing-agents'
```

> **Hand-off note for Codex:** if the agent constructor list uses a defensive shim like `'FoundationReviewerAgent' in writingAgents`, mirror the pattern for `RevisionRelevanceReviewerAgent` to preserve test compat.

- [ ] **Step 8: Build writing-agents + writing-core**

Run:
```bash
pnpm --filter @muses/writing-contracts build
pnpm --filter @muses/writing-agents build
pnpm --filter @muses/writing-core build
```

Expected: all 3 build OK (dist updated).

- [ ] **Step 9: Run revision-relevance tests**

Run: `pnpm --filter @muses/writing-agents test -- revision-relevance-reviewer.test.ts`
Expected: All 8 tests PASS

- [ ] **Step 10: Run full writing-* test suites to check for regressions**

Run:
```bash
pnpm --filter @muses/writing-contracts test
pnpm --filter @muses/writing-agents test
pnpm --filter @muses/writing-core test
```

Expected: All existing tests still pass (we only added; nothing existing changed shape).

- [ ] **Step 11: Commit**

```bash
git add packages/writing-contracts/src/agent.ts packages/writing-agents/src/revision-relevance-reviewer.ts packages/writing-agents/src/revision-relevance-reviewer.test.ts packages/writing-agents/src/index.ts packages/writing-core/src/pipeline/pipeline.ts packages/desktop/main/book/book-manager.ts
git commit -m "feat(writing-agents): RevisionRelevanceReviewerAgent for P2-8 reaudit harness (Call B)"
```

> If Step 7 modified a different file than `book-manager.ts` (e.g. `build-pipeline.ts`), substitute the actual path in the `git add` line.

- [ ] **Step 12: Hand to Opus subagent for diff verify**

Dispatch a fresh Opus subagent (model: opus) with this prompt:

```
Read GEMINI.md at project root first — design conventions + 反例 cheatsheet 都在里面.

Review the diff of the last commit (HEAD vs HEAD~1) for P2-8 Task 3 (RevisionRelevanceReviewerAgent).

Check specifically:
1. AgentName enum addition uses correct existing pattern (preserves all old values; adds 'revision-relevance-reviewer')
2. New agent's invoke override uses real ctx.subagent.spawn signature: { agent, stage, bookId, chapter?, systemMessage, userMessage, route } — NOT the placeholder { prompt, model } from the spec
3. No `any` types introduced; no backward-compat shims unless justified
4. Pipeline.invokeRevisionRelevanceReviewer follows the same pattern as Pipeline.invokeFoundationReviewer (phase guard + return unknown + invokeAgent)
5. AgentRegistry registration site mirrors existing FoundationReviewerAgent pattern
6. All tests pass

Report: PASS / PASS_WITH_CONCERNS / FAIL with specific findings.
```

---

## Task 4: IPC contract + preload + global.d.ts

> **Routing: agy** (`delegate_to_agy.py --write`)
> agy prompt 必须包含：
> 1. spec 路径
> 2. 现有 IPC contract file 路径: `packages/desktop/shared/ipc-contract.ts` (P3-1 BookBible 部分在 line 193-204)
> 3. 现有 preload pattern 例子（reauditBookBibleDraft 现有写法）
> 4. **重要：不要加 backward-compat shim 或 `any` 类型 — agy 历史上有 P2-3 教训 (CLAUDE.md memory)**
> 5. 完成后 Opus subagent verify diff

**Files:**
- Modify: `packages/desktop/shared/ipc-contract.ts`
- Modify: `packages/desktop/preload/index.ts`
- Modify: `packages/desktop/renderer/src/types/global.d.ts`

- [ ] **Step 1: Update `BookBibleReviewResult` interface in ipc-contract.ts**

Locate the interface (around line 96-105) and add the optional `revisionRelevance` field:

```ts
// P3-1 BookBible workshop wire types. These intentionally duplicate the
// main-process BookBibleDraftStore shapes so shared code does not import main.
export interface BookBibleReviewResult {
  passed: boolean
  totalScore: number
  dimensions: ReadonlyArray<{
    name: string
    score: number
    feedback: string
  }>
  overallFeedback: string
  /**
   * P2-8: 仅修订重审存在；fresh audited / pending 不含此字段。
   * 不计入 totalScore；UI 单独可视化。
   */
  revisionRelevance?: {
    passed: boolean
    rationale: string  // 中文短句 ≤ 30 字
    diffStats: ReadonlyArray<{
      field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
      added: number
      removed: number
    }>
  }
}
```

- [ ] **Step 2: Augment `pipeline:read-bookbible-draft` response shape**

Locate `pipeline:read-bookbible-draft` in `IpcResponse` interface. Current response is `BookBibleDraft | null`. Augment with optional `diffAgainstParent` field — wrap in a new type:

```ts
// Add near the BookBibleDraft definitions:
export interface BookBibleDraftWithDiff extends BookBibleDraft {
  /**
   * P2-8: present only when this draft is a manual-edit child
   * (parentIndex !== undefined). Computed by main on-demand each read.
   */
  diffAgainstParent?: ReadonlyArray<{
    field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
    added: number
    removed: number
  }>
}
```

Then in `IpcResponse`, change the line:
```ts
'pipeline:read-bookbible-draft': BookBibleDraft | null
```
to:
```ts
'pipeline:read-bookbible-draft': BookBibleDraftWithDiff | null
```

- [ ] **Step 3: Delete old reaudit channel + add new one**

In `IpcRequest`:
- DELETE line: `'pipeline:reaudit-bookbible-draft': { bookId: string; draftIndex: number }`
- ADD: `'pipeline:request-revision-reaudit': { bookId: string; childDraftIndex: number }`

In `IpcResponse`:
- DELETE line: `'pipeline:reaudit-bookbible-draft': void`
- ADD: `'pipeline:request-revision-reaudit': void`

- [ ] **Step 4: Augment `event:bookbible-draft-audited` payload**

Locate `event:bookbible-draft-audited` in the `RendererEvents` interface (or whatever the event-payload type is called in this codebase). Augment the payload:

```ts
// Before:
'event:bookbible-draft-audited': {
  bookId: string
  index: number
  passed: boolean
  totalScore: number
}

// After:
'event:bookbible-draft-audited': {
  bookId: string
  index: number
  passed: boolean
  totalScore: number
  /** P2-8: present only for request-revision-reaudit; fresh audits omit. */
  revisionRelevancePassed?: boolean
}
```

- [ ] **Step 5: Update preload/index.ts**

In `packages/desktop/preload/index.ts`, locate the pipeline namespace, then:

DELETE the entire `reauditBookBibleDraft` method (lines ~64-71):
```ts
// REMOVE:
reauditBookBibleDraft: (
  bookId: string,
  draftIndex: number,
): Promise<IpcResponse['pipeline:reaudit-bookbible-draft']> =>
  ipcRenderer.invoke('pipeline:reaudit-bookbible-draft', {
    bookId,
    draftIndex,
  } satisfies IpcRequest['pipeline:reaudit-bookbible-draft']),
```

ADD in the same position (between `saveManualBookBibleEdit` and `setBookBibleFinal`):
```ts
requestRevisionReaudit: (
  bookId: string,
  childDraftIndex: number,
): Promise<IpcResponse['pipeline:request-revision-reaudit']> =>
  ipcRenderer.invoke('pipeline:request-revision-reaudit', {
    bookId,
    childDraftIndex,
  } satisfies IpcRequest['pipeline:request-revision-reaudit']),
```

- [ ] **Step 6: Mirror changes in renderer/types/global.d.ts**

The pipeline namespace type in `packages/desktop/renderer/src/types/global.d.ts` must match preload. Find the type for `window.muses.pipeline`, then:

DELETE the line for `reauditBookBibleDraft: (...) => Promise<...>`.

ADD in the same relative position:
```ts
requestRevisionReaudit: (bookId: string, childDraftIndex: number) => Promise<void>
```

- [ ] **Step 7: Typecheck the whole desktop package**

Run: `pnpm --filter @muses/desktop typecheck`
Expected: PASS — no missing channels, no shape mismatches.

> If typecheck fails citing `reauditBookBibleDraft` callers, that's Task 5/6 territory (main handler + renderer usage). Cycle back here after those tasks if needed; for now any remaining errors should ONLY be in main/renderer src files we'll fix next.

- [ ] **Step 8: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts packages/desktop/preload/index.ts packages/desktop/renderer/src/types/global.d.ts
git commit -m "feat(desktop): IPC contract for pipeline:request-revision-reaudit (P2-8 T4)"
```

- [ ] **Step 9: Hand to Opus subagent for diff verify**

Dispatch fresh Opus subagent (model: opus):

```
Read GEMINI.md at project root first.

Review HEAD vs HEAD~1 diff for P2-8 Task 4 (IPC contract for reaudit harness).

Check specifically:
1. Old reaudit-bookbible-draft channel fully removed from IpcRequest, IpcResponse, preload, global.d.ts (no orphan references)
2. New request-revision-reaudit channel added consistently to all 4 places
3. BookBibleReviewResult.revisionRelevance is optional + nested shape exactly matches spec section 4.1
4. BookBibleDraftWithDiff extends (not replaces) BookBibleDraft
5. read-bookbible-draft response type updated to BookBibleDraftWithDiff | null
6. event:bookbible-draft-audited payload adds revisionRelevancePassed?: boolean (optional)
7. preload pattern matches existing methods (satisfies IpcRequest['...'] cast preserved)
8. No `any` types; no backward-compat shims

Report: PASS / PASS_WITH_CONCERNS / FAIL.
```

---

## Task 5: pipeline-handlers (delete old reaudit + add request-revision-reaudit + augment read-bookbible-draft)

> **Routing: Codex** (`codex-collab run --sandbox danger-full-access`)
> Codex prompt 必须包含：
> 1. spec 路径
> 2. 现有 handler file 路径: `packages/desktop/main/ipc/pipeline-handlers.ts`
> 3. Pipeline.invokeRevisionRelevanceReviewer 已加（Task 3 完成），handler 调用：`pipeline.invokeRevisionRelevanceReviewer(input)` → `Promise<unknown>`，handler 端 cast 成 `RevisionRelevanceResult`
> 4. 新 helper `invokeRevisionRelevanceReviewer(pipeline, input)` 跟 既有 `invokeFoundationReviewer(pipeline, architectOutput)` 平行（line 382-389）
> 5. `HarnessViolationError` 是新 class，handler 同文件 export
> 6. TDD: 加 handler test 跑 `pnpm --filter @muses/desktop test -- pipeline-handlers`
> 7. parent.auditReport 可能为 null，必须显式 throw "Parent draft is unaudited"

**Files:**
- Modify: `packages/desktop/main/ipc/pipeline-handlers.ts`
- Create or modify: `packages/desktop/main/ipc/pipeline-handlers.reaudit.test.ts` (new test file scoped to this feature)

- [ ] **Step 1: Write failing handler tests**

`packages/desktop/main/ipc/pipeline-handlers.reaudit.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type { BookBibleDraft, BookBibleReviewResult } from '@muses/desktop/shared/ipc-contract'

// Subject under test: the handler module. We'll exercise it via the registered
// IpcMain handler registration. Hook into ipcMain.handle calls.
import { registerPipelineHandlers } from './pipeline-handlers'

// Minimal IpcMain test double:
const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
const fakeIpcMain = {
  handle: (channel: string, fn: (event: unknown, input: unknown) => Promise<unknown>) => {
    handlers.set(channel, fn)
  },
} as unknown as Electron.IpcMain

const fakeBroadcast = vi.fn()

// Fake pipeline that returns predetermined audit results.
function makeFakePipeline(opts: {
  mainResult?: BookBibleReviewResult | Error
  relevanceResult?: { passed: boolean; rationale: string } | Error
}) {
  return {
    invokeFoundationReviewer: vi.fn(async () => {
      if (opts.mainResult instanceof Error) throw opts.mainResult
      return opts.mainResult ?? mockMainResult()
    }),
    invokeRevisionRelevanceReviewer: vi.fn(async () => {
      if (opts.relevanceResult instanceof Error) throw opts.relevanceResult
      return opts.relevanceResult ?? { passed: true, rationale: '切中要害' }
    }),
  }
}

function mockMainResult(): BookBibleReviewResult {
  return {
    passed: true,
    totalScore: 85,
    dimensions: [
      { name: '核心冲突', score: 85, feedback: 'OK' },
      { name: '开篇节奏', score: 90, feedback: 'OK' },
      { name: '世界一致性', score: 80, feedback: 'OK' },
      { name: '角色区分度', score: 85, feedback: 'OK' },
      { name: '节奏可行性', score: 85, feedback: 'OK' },
    ],
    overallFeedback: 'fresh audit OK',
  }
}

function makeDraft(overrides: Partial<BookBibleDraft>): BookBibleDraft {
  return {
    index: 1,
    architectOutput: {
      storyFrame: '原稿',
      volumeMap: '原稿',
      roles: '原稿',
      bookRules: '原稿',
      pendingHooks: '原稿',
    },
    auditReport: null,
    status: 'pending',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('pipeline:request-revision-reaudit handler', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-1'
    handlers.clear()
    fakeBroadcast.mockClear()
    // Tests should register handlers with a mock activeBook resolver pointing
    // to tmpRoot. Production resolver is in pipeline-handlers; for unit tests
    // it's monkey-patched via test setup — see handler module for hook.
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('throws Not-a-manual-edit-child if child has no parentIndex', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({ index: 2, status: 'pending' })  // no parentIndex
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Not a manual-edit child/)
  })

  it('throws Parent-not-found if parentIndex points to missing draft', async () => {
    const child = makeDraft({ index: 2, status: 'manual-edit', parentIndex: 999 })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft not found/)
  })

  it('throws Parent-unaudited if parent.auditReport is null', async () => {
    const parent = makeDraft({ index: 1, status: 'pending', auditReport: null })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { storyFrame: '原稿', volumeMap: '原稿', roles: '修订后大幅改动'.repeat(20), bookRules: '原稿', pendingHooks: '原稿' },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Parent draft is unaudited/)
  })

  it('throws HarnessViolationError when diff too small', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '原稿改' },  // tiny diff
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/单字段最大改动/)
  })

  it('happy path: both calls succeed → writes audited + revisionRelevance + broadcasts', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '大幅修订角色'.repeat(50) },  // > 50 chars diff
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    expect(updated.auditReport).toBeTruthy()
    expect(updated.auditReport!.revisionRelevance).toBeTruthy()
    expect(updated.auditReport!.revisionRelevance!.passed).toBe(true)
    expect(updated.auditReport!.revisionRelevance!.rationale).toBe('切中要害')
    expect(updated.auditReport!.revisionRelevance!.diffStats.length).toBe(5)

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({
        bookId, index: 2, passed: true, totalScore: 85, revisionRelevancePassed: true,
      }),
    )
  })

  it('Call B fails → main score still written + relevance marked failed', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '大幅修订角色'.repeat(50) },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      relevanceResult: new Error('LLM JSON parse failed'),
    })
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await handler({}, { bookId, childDraftIndex: 2 })  // does NOT throw

    const updated = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(updated.status).toBe('audited')
    expect(updated.auditReport!.revisionRelevance!.passed).toBe(false)
    expect(updated.auditReport!.revisionRelevance!.rationale).toBe('审核失败，未生成针对性评估')

    expect(fakeBroadcast).toHaveBeenCalledWith(
      null,
      'event:bookbible-draft-audited',
      expect.objectContaining({ revisionRelevancePassed: false }),
    )
  })

  it('Call A fails → throws, nothing written', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '大幅修订角色'.repeat(50) },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({
      mainResult: new Error('Foundation reviewer crashed'),
    })
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:request-revision-reaudit')!
    await expect(
      handler({}, { bookId, childDraftIndex: 2 }),
    ).rejects.toThrow(/Foundation reviewer crashed/)

    const unchanged = bookBibleDraftStore.read(tmpRoot, 2)!
    expect(unchanged.status).toBe('manual-edit')
    expect(unchanged.auditReport).toBeNull()
  })
})

describe('pipeline:read-bookbible-draft response augmentation', () => {
  let tmpRoot: string
  let bookId: string

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'p2-8-test-'))
    bookId = 'test-book-2'
    handlers.clear()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('child draft response includes diffAgainstParent', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)
    const child = makeDraft({
      index: 2, status: 'manual-edit', parentIndex: 1,
      architectOutput: { ...parent.architectOutput, roles: '修订'.repeat(40) },
    })
    bookBibleDraftStore.write(tmpRoot, child)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 2 }) as { diffAgainstParent?: unknown[] }
    expect(result.diffAgainstParent).toBeTruthy()
    expect(Array.isArray(result.diffAgainstParent)).toBe(true)
    expect(result.diffAgainstParent!.length).toBe(5)
  })

  it('original (non-child) draft response has no diffAgainstParent', async () => {
    const parent = makeDraft({ index: 1, status: 'audited', auditReport: mockMainResult() })
    bookBibleDraftStore.write(tmpRoot, parent)

    const pipeline = makeFakePipeline({})
    registerPipelineHandlers(fakeIpcMain, {
      requireActiveBook: () => ({ pipeline, summary: { path: tmpRoot } }) as never,
      broadcast: fakeBroadcast,
    })

    const handler = handlers.get('pipeline:read-bookbible-draft')!
    const result = await handler({}, { bookId, draftIndex: 1 }) as { diffAgainstParent?: unknown }
    expect(result.diffAgainstParent).toBeUndefined()
  })
})
```

> **Note for Codex:** the existing `registerPipelineHandlers` signature may not accept injected `requireActiveBook` and `broadcast`. If so, refactor to do so OR use a different injection seam (export the handler function directly + test it in isolation). Pick the cleaner path for THIS codebase — don't blindly follow the test stubs above. Goal: handler logic is exercised end-to-end with a mock pipeline.

- [ ] **Step 2: Run tests, expect FAIL**

Run: `pnpm --filter @muses/desktop test -- pipeline-handlers.reaudit`
Expected: FAIL (handler `pipeline:request-revision-reaudit` not registered)

- [ ] **Step 3: Update pipeline-handlers.ts — delete old reaudit handler**

In `packages/desktop/main/ipc/pipeline-handlers.ts`, locate and DELETE the entire `pipeline:reaudit-bookbible-draft` handler block (around line 220-248):

```ts
// REMOVE:
ipcMain.handle(
  'pipeline:reaudit-bookbible-draft',
  async (
    _event,
    input: IpcRequest['pipeline:reaudit-bookbible-draft'],
  ): Promise<void> => {
    const current = requireActiveBook(input.bookId)
    const draft = bookBibleDraftStore.read(
      current.summary.path,
      input.draftIndex,
    )
    if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)

    const auditReport = await invokeFoundationReviewer(
      current.pipeline,
      draft.architectOutput,
    )
    bookBibleDraftStore.update(current.summary.path, input.draftIndex, {
      auditReport,
      status: 'audited',
    })
    broadcast(null, 'event:bookbible-draft-audited', {
      bookId: input.bookId,
      index: input.draftIndex,
      passed: auditReport.passed,
      totalScore: auditReport.totalScore,
    })
  },
)
```

- [ ] **Step 4: Add HarnessViolationError class + new handler + helper**

In `packages/desktop/main/ipc/pipeline-handlers.ts`, at top-level (above `registerPipelineHandlers` function):

```ts
import { computeDiffStats, checkHarness } from '../../shared/bookbible-diff'

export class HarnessViolationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HarnessViolationError'
  }
}
```

Then in the same `registerPipelineHandlers` body where you just deleted the old handler, add the new one (insert at the same location for git diff clarity):

```ts
ipcMain.handle(
  'pipeline:request-revision-reaudit',
  async (
    _event,
    input: IpcRequest['pipeline:request-revision-reaudit'],
  ): Promise<void> => {
    const current = requireActiveBook(input.bookId)
    const child = bookBibleDraftStore.read(
      current.summary.path,
      input.childDraftIndex,
    )
    if (!child || child.parentIndex === undefined) {
      throw new Error('Not a manual-edit child draft')
    }
    const parent = bookBibleDraftStore.read(current.summary.path, child.parentIndex)
    if (!parent) throw new Error('Parent draft not found')
    if (parent.auditReport === null) {
      throw new Error('Parent draft is unaudited; cannot evaluate revision relevance')
    }

    // 1. Compute diff + harness gate (server-side guard; UI also gates client-side)
    const diffStats = computeDiffStats(parent.architectOutput, child.architectOutput)
    const harness = checkHarness(diffStats)
    if (!harness.passed) {
      throw new HarnessViolationError(harness.reason ?? 'harness failed')
    }

    // 2. Concurrent dual-call: main score blind + revision-relevance with context
    const [mainSettled, relevanceSettled] = await Promise.allSettled([
      invokeFoundationReviewer(current.pipeline, child.architectOutput),
      invokeRevisionRelevanceReviewer(current.pipeline, {
        parent: {
          dimensions: parent.auditReport.dimensions,
          overallFeedback: parent.auditReport.overallFeedback,
        },
        diffStats,
        child: child.architectOutput,
      }),
    ])

    if (mainSettled.status === 'rejected') throw mainSettled.reason
    const mainResult = mainSettled.value

    const relevance = relevanceSettled.status === 'fulfilled'
      ? {
          passed: relevanceSettled.value.passed,
          rationale: relevanceSettled.value.rationale,
          diffStats,
        }
      : {
          passed: false,
          rationale: '审核失败，未生成针对性评估',
          diffStats,
        }

    // 3. Merge + persist + broadcast
    const merged: BookBibleReviewResult = {
      ...mainResult,
      revisionRelevance: relevance,
    }
    bookBibleDraftStore.update(current.summary.path, input.childDraftIndex, {
      auditReport: merged,
      status: 'audited',
    })
    broadcast(null, 'event:bookbible-draft-audited', {
      bookId: input.bookId,
      index: input.childDraftIndex,
      passed: merged.passed,
      totalScore: merged.totalScore,
      revisionRelevancePassed: merged.revisionRelevance?.passed,
    })
  },
)
```

Add new helper function alongside existing `invokeFoundationReviewer` helper (around line 382):

```ts
async function invokeRevisionRelevanceReviewer(
  pipeline: Pipeline,
  input: {
    parent: {
      dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>
      overallFeedback: string
    }
    diffStats: ReadonlyArray<{
      field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
      added: number
      removed: number
    }>
    child: BookBibleDraftContent
  },
): Promise<{ passed: boolean; rationale: string }> {
  const result = await pipeline.invokeRevisionRelevanceReviewer(input)
  // Pipeline returns unknown — cast at handler boundary, matching the
  // existing invokeFoundationReviewer pattern.
  return result as { passed: boolean; rationale: string }
}
```

- [ ] **Step 5: Augment pipeline:read-bookbible-draft handler**

Locate the existing handler (likely around line 273-300):

```ts
// BEFORE (approx):
ipcMain.handle(
  'pipeline:read-bookbible-draft',
  async (_event, input: IpcRequest['pipeline:read-bookbible-draft']) => {
    const current = requireActiveBook(input.bookId)
    return bookBibleDraftStore.read(current.summary.path, input.draftIndex)
  },
)
```

Replace with:

```ts
ipcMain.handle(
  'pipeline:read-bookbible-draft',
  async (
    _event,
    input: IpcRequest['pipeline:read-bookbible-draft'],
  ): Promise<IpcResponse['pipeline:read-bookbible-draft']> => {
    const current = requireActiveBook(input.bookId)
    const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
    if (!draft) return null
    // P2-8: for manual-edit children, compute live diffStats against parent
    // so the UI can render the diff-stats card without an extra IPC call.
    if (draft.parentIndex !== undefined) {
      const parent = bookBibleDraftStore.read(current.summary.path, draft.parentIndex)
      if (parent) {
        const diffStats = computeDiffStats(parent.architectOutput, draft.architectOutput)
        return { ...draft, diffAgainstParent: diffStats }
      }
    }
    return draft
  },
)
```

- [ ] **Step 6: Run handler tests, expect PASS**

Run: `pnpm --filter @muses/desktop test -- pipeline-handlers.reaudit`
Expected: all 9 tests PASS

- [ ] **Step 7: Run full desktop test suite (regression)**

Run: `pnpm --filter @muses/desktop test`
Expected: all existing tests still pass; old `reaudit-bookbible-draft` tests (if any) need to be either removed or rewritten to use the new channel. Codex should clean these up in the same commit.

- [ ] **Step 8: Commit**

```bash
git add packages/desktop/main/ipc/pipeline-handlers.ts packages/desktop/main/ipc/pipeline-handlers.reaudit.test.ts
git commit -m "feat(desktop): pipeline:request-revision-reaudit handler + harness gate (P2-8 T5)"
```

> If Step 7 required modifying / removing old tests, include those paths in `git add`.

- [ ] **Step 9: Hand to Opus subagent for diff verify**

Dispatch fresh Opus subagent (model: opus):

```
Read GEMINI.md at project root first.

Review HEAD vs HEAD~1 diff for P2-8 Task 5 (pipeline-handlers reaudit harness).

Check specifically:
1. Old pipeline:reaudit-bookbible-draft handler fully removed (no zombie code)
2. New pipeline:request-revision-reaudit handler matches spec section 7.4:
   - 4 error paths (not-child / parent-missing / parent-unaudited / harness-fail)
   - Promise.allSettled (NOT Promise.all) so Call B failure doesn't kill main score
   - Call A failure throws (no main score → can't write)
   - Call B failure → revisionRelevance.passed=false rationale='审核失败...'
3. read-bookbible-draft response includes diffAgainstParent ONLY for parentIndex !== undefined drafts
4. HarnessViolationError exported (renderer needs to catch by name)
5. invokeRevisionRelevanceReviewer helper mirrors invokeFoundationReviewer style
6. No `any` types; no swallowed errors
7. All tests pass (including old desktop tests — regression-free)

Report: PASS / PASS_WITH_CONCERNS / FAIL.
```

---

## Task 6: ArchitectWorkshop.tsx UI 重塑 + useBookBibleDrafts 加方法

> **Routing: 我自己** (前端 UX 重活，需要在 muses 现有 .aw-* 设计 token 体系内)
> 不外包，因为：
> 1. 已有大量 ArchitectWorkshop.tsx 自定义逻辑（cleanSectionContent / parseRolesSection / parseBookRulesContent / RolesView / BookRulesView），任何外包都需大量上下文
> 2. user 明确说过 "Codex 的前端一言难尽"
> 3. agy 不擅长 stateful React + RAF state machine

**Files:**
- Modify: `packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.tsx`
- Modify: `packages/desktop/renderer/src/hooks/use-bookbible-drafts.ts`

- [ ] **Step 1: Add new IPC stub to useBookBibleDrafts**

Locate `useBookBibleDrafts` hook in `packages/desktop/renderer/src/hooks/use-bookbible-drafts.ts`. Currently exposes `openDraft` and `refresh`; add `requestRevisionReaudit`:

```ts
// Inside useBookBibleDrafts function body, after openDraft callback:

const requestRevisionReaudit = useCallback(
  async (childDraftIndex: number): Promise<void> => {
    if (bookId === null) throw new Error('No active book')
    await window.muses?.pipeline.requestRevisionReaudit(bookId, childDraftIndex)
    // No local cache bust needed — the audited event handler in useEffect
    // already busts cacheRef and refreshes drafts.
  },
  [bookId],
)
```

Add `requestRevisionReaudit` to the return value:

```ts
return { drafts, finalIndex, loading, draftCache: cacheRef.current, openDraft, refresh, requestRevisionReaudit }
```

Update the `UseBookBibleDraftsResult` interface to include:

```ts
requestRevisionReaudit: (childDraftIndex: number) => Promise<void>
```

- [ ] **Step 2: In ArchitectWorkshop.tsx, remove old reaudit button handler**

Locate `handleReaudit` (around lines 443-447) and DELETE the entire function:

```ts
// REMOVE:
const handleReaudit = () =>
  guardedRun('审核中', async () => {
    if (activeIndex === null) return
    await window.muses?.pipeline.reauditBookBibleDraft(bookId, activeIndex)
  })
```

Also DELETE the `审核此版本` button from footer JSX (around lines 645-655).

- [ ] **Step 3: Add hold-to-confirm state + handlers**

Near the top of ArchitectWorkshop component body, alongside other useState/useRef:

```ts
const HOLD_DURATION_MS = 1500
const [holdProgress, setHoldProgress] = useState(0)
const holdStartRef = useRef<number | null>(null)
const rafRef = useRef<number | null>(null)

// Cleanup on unmount
useEffect(() => {
  return () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
  }
}, [])
```

Add hold handlers (inside component body):

```ts
const tick = useCallback(() => {
  if (holdStartRef.current === null) return
  const elapsed = Date.now() - holdStartRef.current
  const progress = Math.min(1, elapsed / HOLD_DURATION_MS)
  setHoldProgress(progress)
  if (progress >= 1) {
    // Cancel before triggering — handleSetFinal may unmount us
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    holdStartRef.current = null
    setHoldProgress(0)
    void handleSetFinal()  // immediately fire, no modal
  } else {
    rafRef.current = requestAnimationFrame(tick)
  }
  // handleSetFinal is defined later; declare it before tick if hoisting fails.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [])

const startHold = useCallback(() => {
  holdStartRef.current = Date.now()
  rafRef.current = requestAnimationFrame(tick)
}, [tick])

const cancelHold = useCallback(() => {
  if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
  rafRef.current = null
  holdStartRef.current = null
  setHoldProgress(0)
}, [])
```

- [ ] **Step 4: Add request-revision-reaudit handler**

Inside component, alongside existing `handleSaveEdit` / `handleSetFinal`:

```ts
const handleRequestReaudit = () =>
  guardedRun('审核中', async () => {
    if (activeIndex === null) return
    try {
      await requestRevisionReaudit(activeIndex)
    } catch (e) {
      // HarnessViolationError or other server-side reject → surface to user
      const msg = e instanceof Error ? e.message : '重审失败'
      // Reuse existing error toast pattern. If no toast utility, fall back to alert.
      // (Existing component uses guardedRun to capture errors into local errorMessage state.)
      throw new Error(`重审失败：${msg}`)
    }
  })
```

`requestRevisionReaudit` is the hook method just added; destructure it from `useBookBibleDrafts`:

```ts
const { drafts, finalIndex, openDraft, refresh, requestRevisionReaudit } = useBookBibleDrafts(bookId)
```

- [ ] **Step 5: Compute derived state for child-aware rendering**

Inside the component, after `activeDraft` is computed:

```ts
const isChild = activeDraft?.parentIndex !== undefined
const diffStats = activeDraft?.diffAgainstParent
const harnessResult = diffStats ? checkHarness(diffStats) : null
const isUnauditedManualEdit = activeDraft?.status === 'manual-edit'
const requiresHold = isUnauditedManualEdit && !isFinal
const auditPassed = activeDraft?.auditReport?.passed ?? false
const revisionRelevance = activeDraft?.auditReport?.revisionRelevance
```

Import `checkHarness`:

```ts
import { checkHarness, type FieldDiffStats } from '../../../../shared/bookbible-diff'
```

- [ ] **Step 6: Render diff stats card above audit panel**

In JSX, locate the section above existing audit panel (the existing `aw-audit-overall` block). Insert the diff stats card conditionally:

```tsx
{isChild && diffStats && (
  <section className="aw-diff-stats-card" aria-label="相对原稿的修改统计">
    <header className="aw-diff-stats-header">
      <span aria-hidden>📏</span>
      <span>相对原稿 (#{activeDraft!.parentIndex}) 的修改</span>
    </header>
    <DiffStatsBody
      stats={diffStats}
      harness={harnessResult}
      showVerdict={isUnauditedManualEdit}
    />
  </section>
)}
```

Define the subcomponent inside the same file (above ArchitectWorkshop or in a sibling block):

```tsx
function DiffStatsBody({
  stats,
  harness,
  showVerdict,
}: {
  stats: ReadonlyArray<FieldDiffStats>
  harness: { passed: boolean; reason?: string } | null
  showVerdict: boolean
}) {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  const maxFieldDiff = changed.length > 0
    ? Math.max(...changed.map((s) => s.added + s.removed))
    : 0
  return (
    <div className="aw-diff-stats-body">
      <div className="aw-diff-stats-fields">
        {changed.length === 0 ? (
          <span className="aw-diff-stats-empty">(无字段改动)</span>
        ) : (
          changed.map((s) => (
            <span key={s.field} className="aw-diff-stats-field-chip">
              {s.field}{' '}
              <span className="aw-diff-stats-added">+{s.added}</span>
              {' / '}
              <span className="aw-diff-stats-removed">-{s.removed}</span>
            </span>
          ))
        )}
      </div>
      {showVerdict && harness && (
        <div
          className={
            harness.passed
              ? 'aw-diff-stats-verdict-pass'
              : 'aw-diff-stats-verdict-fail'
          }
        >
          {harness.passed
            ? `✓ 单字段最大改动 ${maxFieldDiff} ≥ 50 — 可申请重审`
            : `⚠ ${harness.reason ?? 'harness failed'}`}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 7: Render revisionRelevance card below main audit panel**

Locate the existing audit dimensions render. Right after it (within the same conditional block where `activeDraft.auditReport` is rendered), add:

```tsx
{revisionRelevance && (
  <section
    className={
      revisionRelevance.passed
        ? 'aw-relevance-card aw-relevance-pass'
        : 'aw-relevance-card aw-relevance-fail'
    }
    aria-label="修订针对性"
  >
    <header className="aw-relevance-header">
      <span aria-hidden>🎯</span>
      <span>修订针对性</span>
    </header>
    <div className="aw-relevance-body">
      <span className="aw-relevance-verdict">
        {revisionRelevance.passed ? '✓ 切中' : '✗ 未对症'}
      </span>
      <span className="aw-relevance-rationale">
        — {revisionRelevance.rationale}
      </span>
    </div>
  </section>
)}
```

- [ ] **Step 8: Rebuild footer button group**

Locate the existing footer (around lines 605-667). Replace its non-editing branch:

```tsx
{drafts.length > 0 && (
  <footer className="aw-actions">
    {editing ? (
      // ... existing edit-mode buttons unchanged
      <>
        <button className="aw-btn" onClick={() => setEditing(false)}>取消</button>
        <button className="aw-btn aw-btn-primary" onClick={() => void handleSaveEdit()}>
          保存为新稿
        </button>
      </>
    ) : (
      <>
        <button
          className="aw-btn"
          onClick={() => setEditing(true)}
          disabled={!auditPassed}
          title={auditPassed ? '基于此稿编辑出新版本' : '请先申请重审或选为最终稿'}
        >
          <IconEdit size={13} />编辑此稿
        </button>

        {/* P2-8: 申请重审 — only for manual-edit children */}
        {isUnauditedManualEdit && (
          <button
            className="aw-btn"
            onClick={() => void handleRequestReaudit()}
            disabled={!(harnessResult?.passed ?? false)}
            title={
              harnessResult?.passed
                ? '把修订内容 + 上次反馈送 reviewer 重审（双 call）'
                : harnessResult?.reason ?? 'harness check pending'
            }
          >
            <IconSparkle size={13} />申请重审
          </button>
        )}

        <span className="aw-actions-spacer" />

        <button
          className={`aw-btn aw-btn-primary ${requiresHold ? 'aw-btn-final-hold' : ''}`}
          onClick={requiresHold ? undefined : () => void handleSetFinal()}
          onMouseDown={requiresHold ? startHold : undefined}
          onMouseUp={cancelHold}
          onMouseLeave={cancelHold}
          onTouchStart={requiresHold ? startHold : undefined}
          onTouchEnd={cancelHold}
          onTouchCancel={cancelHold}
          style={
            requiresHold
              ? ({ '--hold-progress': `${holdProgress * 100}%` } as React.CSSProperties)
              : undefined
          }
          title={
            requiresHold
              ? '请先申请重审通过；或长按 1.5s 强制 finalize 跳过 audit'
              : isFinal
              ? '已经是最终稿'
              : '将此稿作为正式 bookBible（写入磁盘 + 关闭工作室）'
          }
        >
          <IconCheck size={13} />
          {holdProgress > 0
            ? `强制 finalize 中... ${Math.floor(holdProgress * 100)}%`
            : isFinal
            ? '当前最终稿'
            : '选为最终稿'}
        </button>
      </>
    )}
  </footer>
)}
```

- [ ] **Step 9: Write jsdom tests for new UI behavior**

Create `packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.reaudit.test.tsx` (separate file to keep diff focused):

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ArchitectWorkshop } from './ArchitectWorkshop'

// Mock window.muses (minimal surface for this test)
const mockRequestReaudit = vi.fn()
const mockSetFinal = vi.fn()
const mockReadDraft = vi.fn()
const mockListDrafts = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  globalThis.window = globalThis.window ?? ({} as Window)
  ;(globalThis.window as any).muses = {
    pipeline: {
      requestRevisionReaudit: mockRequestReaudit,
      setBookBibleFinal: mockSetFinal,
      readBookBibleDraft: mockReadDraft,
      listBookBibleDrafts: mockListDrafts,
      // ... stubs for other methods referenced by useBookBibleDrafts
    },
    events: {
      onBookBibleDraftCreated: () => () => {},
      onBookBibleDraftAudited: () => () => {},
      onBookBibleFinalSet: () => () => {},
    },
  }
})

describe('ArchitectWorkshop reaudit harness UI', () => {
  it('shows 申请重审 button only on manual-edit child drafts', async () => {
    mockListDrafts.mockResolvedValue({
      drafts: [
        { index: 1, status: 'audited', createdAt: '2026-05-25T00:00:00Z', auditPassed: true, auditTotalScore: 85 },
        { index: 2, status: 'manual-edit', createdAt: '2026-05-25T01:00:00Z' },
      ],
      finalIndex: null,
      nextIndex: 3,
    })
    mockReadDraft.mockResolvedValue({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { storyFrame: '', volumeMap: '', roles: 'x'.repeat(60), bookRules: '', pendingHooks: '' },
      auditReport: null,
      createdAt: '2026-05-25T01:00:00Z',
      diffAgainstParent: [
        { field: 'storyFrame', added: 0, removed: 0 },
        { field: 'volumeMap', added: 0, removed: 0 },
        { field: 'roles', added: 60, removed: 0 },
        { field: 'bookRules', added: 0, removed: 0 },
        { field: 'pendingHooks', added: 0, removed: 0 },
      ],
    })

    render(<ArchitectWorkshop bookId="book-1" bookTitle="Test" />)

    // Wait for child draft to be active (test setup may need to click into draft #2)
    const btn = await screen.findByRole('button', { name: /申请重审/ })
    expect(btn).toBeEnabled()  // harness passes (60 ≥ 50)
  })

  it('disables 申请重审 button when harness fails', async () => {
    // Setup similar to above but with roles diff < 50:
    mockReadDraft.mockResolvedValue({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { storyFrame: '', volumeMap: '', roles: 'x'.repeat(10), bookRules: '', pendingHooks: '' },
      auditReport: null,
      createdAt: '2026-05-25T01:00:00Z',
      diffAgainstParent: [
        { field: 'storyFrame', added: 0, removed: 0 },
        { field: 'volumeMap', added: 0, removed: 0 },
        { field: 'roles', added: 10, removed: 0 },
        { field: 'bookRules', added: 0, removed: 0 },
        { field: 'pendingHooks', added: 0, removed: 0 },
      ],
    })
    // ... render + assert button disabled + tooltip mentions "< 50"
    render(<ArchitectWorkshop bookId="book-1" bookTitle="Test" />)
    const btn = await screen.findByRole('button', { name: /申请重审/ })
    expect(btn).toBeDisabled()
    expect(btn.getAttribute('title')).toMatch(/10 < 50/)
  })

  it('hold-to-confirm: 1.5s mousedown triggers setBookBibleFinal', async () => {
    vi.useFakeTimers()
    // Setup unaudited child draft with harness passing:
    mockReadDraft.mockResolvedValue({
      index: 2,
      status: 'manual-edit',
      parentIndex: 1,
      architectOutput: { storyFrame: '', volumeMap: '', roles: 'x'.repeat(60), bookRules: '', pendingHooks: '' },
      auditReport: null,
      createdAt: '2026-05-25T01:00:00Z',
      diffAgainstParent: [{ field: 'roles', added: 60, removed: 0 } /* + 4 zeros */],
    })

    render(<ArchitectWorkshop bookId="book-1" bookTitle="Test" />)

    const finalBtn = await screen.findByRole('button', { name: /选为最终稿/ })
    expect(finalBtn).toHaveClass('aw-btn-final-hold')

    fireEvent.mouseDown(finalBtn)
    // Tick RAF 1500ms forward in 16ms chunks. requestAnimationFrame in jsdom
    // typically uses setTimeout(16); advance fake timers accordingly:
    for (let elapsed = 0; elapsed < 1600; elapsed += 16) {
      vi.advanceTimersByTime(16)
    }
    expect(mockSetFinal).toHaveBeenCalledWith('book-1', 2)
    vi.useRealTimers()
  })

  it('hold-to-confirm: mouseup before 1.5s cancels', async () => {
    vi.useFakeTimers()
    // ... setup as above
    render(<ArchitectWorkshop bookId="book-1" bookTitle="Test" />)
    const finalBtn = await screen.findByRole('button', { name: /选为最终稿/ })

    fireEvent.mouseDown(finalBtn)
    vi.advanceTimersByTime(500)
    fireEvent.mouseUp(finalBtn)
    vi.advanceTimersByTime(2000)
    expect(mockSetFinal).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('shows revisionRelevance card with pass color when audited child has it', async () => {
    mockReadDraft.mockResolvedValue({
      index: 2,
      status: 'audited',
      parentIndex: 1,
      architectOutput: { storyFrame: '', volumeMap: '', roles: 'revised', bookRules: '', pendingHooks: '' },
      auditReport: {
        passed: true,
        totalScore: 85,
        dimensions: [],
        overallFeedback: 'OK',
        revisionRelevance: {
          passed: true,
          rationale: '切中要害',
          diffStats: [{ field: 'roles', added: 60, removed: 0 }],
        },
      },
      createdAt: '2026-05-25T01:00:00Z',
    })
    render(<ArchitectWorkshop bookId="book-1" bookTitle="Test" />)
    const card = await screen.findByLabelText('修订针对性')
    expect(card).toHaveClass('aw-relevance-pass')
    expect(card.textContent).toContain('切中要害')
  })
})
```

> Note: tests above are sketches. The actual `useBookBibleDrafts` hook requires more `window.muses` stub surface than shown (e.g. all `pipeline.*` methods used elsewhere). I'll pad those stubs in actual implementation. The test goals (harness gating + hold-to-confirm + revisionRelevance render) are the contract.

- [ ] **Step 10: Run renderer tests**

Run: `pnpm --filter @muses/desktop test -- ArchitectWorkshop`
Expected: all new tests pass + no regressions in existing ArchitectWorkshop tests.

- [ ] **Step 11: Smoke test in dev**

Run: `pnpm --filter @muses/desktop dev` (or whatever runs Electron dev mode in this repo).

Manual checks:
1. Create a fresh book → bootstrap-architect-cycle → wait for #1 audited
2. Click 编辑此稿 → edit roles field with 100+ chars → 保存为新稿 → switches to child #2
3. Verify diff stats card appears with State 2 layout, harness verdict "可申请重审"
4. Verify 申请重审 button enabled
5. Click 申请重审 → wait for double LLM call → verify audit panel + revisionRelevance card render
6. Try hold-to-confirm on 选为最终稿 BEFORE申请重审: press + hold for 1.5s → finalize fires
7. Try hold-to-confirm + release at ~50%: nothing happens

- [ ] **Step 12: Commit**

```bash
git add packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.tsx packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.reaudit.test.tsx packages/desktop/renderer/src/hooks/use-bookbible-drafts.ts
git commit -m "feat(desktop): ArchitectWorkshop 申请重审 button + hold-to-confirm + diff stats card (P2-8 T6)"
```

---

## Task 7: CSS for new UI elements

**Files:**
- Modify: `packages/desktop/renderer/src/styles/p1-additions.css`

- [ ] **Step 1: Append new classes to p1-additions.css**

Append at end of file (preserve all existing rules):

```css
/* ─── P2-8: Reaudit harness UI ──────────────────────────────────────── */

.aw-diff-stats-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 14px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-md);
  background: var(--color-panel-muted);
}

.aw-diff-stats-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
}

.aw-diff-stats-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aw-diff-stats-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.aw-diff-stats-empty {
  color: var(--text-4);
  font-size: 12px;
  font-style: italic;
}

.aw-diff-stats-field-chip {
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-xs);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
  background: var(--color-panel);
}

.aw-diff-stats-added {
  color: #10b981;  /* green */
}

.aw-diff-stats-removed {
  color: #f97316;  /* orange */
}

.aw-diff-stats-verdict-pass {
  padding: 6px 10px;
  border-radius: var(--r-xs);
  background: rgba(16, 185, 129, 0.1);  /* green tint */
  color: #10b981;
  font-size: 12px;
  font-weight: 500;
}

.aw-diff-stats-verdict-fail {
  padding: 6px 10px;
  border-radius: var(--r-xs);
  background: rgba(249, 115, 22, 0.1);  /* orange tint */
  color: #f97316;
  font-size: 12px;
  font-weight: 500;
}

/* Revision relevance card — below main audit panel */
.aw-relevance-card {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--r-md);
  background: var(--color-panel-muted);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aw-relevance-pass {
  border-left: 3px solid #10b981;
}

.aw-relevance-fail {
  border-left: 3px solid #f97316;
}

.aw-relevance-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
}

.aw-relevance-body {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
  font-size: 13px;
}

.aw-relevance-pass .aw-relevance-verdict {
  color: #10b981;
  font-weight: 600;
}

.aw-relevance-fail .aw-relevance-verdict {
  color: #f97316;
  font-weight: 600;
}

.aw-relevance-rationale {
  color: var(--text-2);
}

/* Hold-to-confirm force finalize — visually disabled but pointer-events: auto */
.aw-btn-final-hold {
  position: relative;
  background: var(--color-panel-muted) !important;  /* override .aw-btn-primary */
  color: var(--text-3) !important;
  cursor: pointer;
  overflow: hidden;
  user-select: none;
  transition: color var(--t-fast) var(--ease);
}

.aw-btn-final-hold::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: var(--hold-progress, 0%);
  background: var(--brand);
  opacity: 0.6;
  pointer-events: none;
  transition: none;  /* RAF controls width; no CSS transition */
}

.aw-btn-final-hold > * {
  position: relative;
  z-index: 1;
}
```

- [ ] **Step 2: Smoke test visual**

Reload Electron dev. Visually verify:
- Diff stats card has glass-panel look, fields shown as bordered chips with +N (green) / -N (orange)
- Verdict row: green tint for pass, orange tint for fail
- Revision relevance card has left border accent (green/orange)
- Hold-to-confirm button: visually grey at rest; press → fill bar slides left-to-right in brand color; release before 100% → bar instantly resets to 0; reaches 100% → finalize fires (button unmounts as component re-renders)

- [ ] **Step 3: Commit**

```bash
git add packages/desktop/renderer/src/styles/p1-additions.css
git commit -m "style(desktop): CSS for P2-8 diff stats + revisionRelevance + hold-to-confirm (P2-8 T7)"
```

> If Step 7 in Task 6 already committed the CSS alongside the .tsx (combined commit per spec section 10 footnote), skip this task entirely.

---

## Self-Review Checklist

**Spec coverage** (skim spec sections 1–13, point to task implementing each):

- [x] §1 Goal — covered by combined Tasks 1-7
- [x] §2 Decisions Q1 (only-child reaudit button) — Task 6 step 8 (footer JSX condition `isUnauditedManualEdit`)
- [x] §2 Decisions Q2 (字段级 + 50 字符阈值) — Task 1 (checkHarness)
- [x] §2 Decisions Q3 (input form) — Task 5 (handler passes parent.dimensions + diffStats + child to Call B)
- [x] §2 Decisions Q3.1 (主分盲审 + 修订针对性独立) — Task 3 (separate Agent class) + Task 5 (Promise.allSettled with separate calls)
- [x] §2 Decisions Q4 (按钮 disabled + inline stats) — Task 6 step 8 (`disabled={!(harnessResult?.passed ?? false)}`) + step 6 (diff stats card with verdict row)
- [x] §2 Approach (two LLM calls) — Task 5 step 4 (Promise.allSettled with 2 awaits)
- [x] §2 Force final (hold-to-confirm 1.5s) — Task 6 step 3 (state) + step 8 (button JSX) + Task 7 (CSS)
- [x] §3 Architecture — covered (shared diff → handler → reviewers)
- [x] §4.1 BookBibleReviewResult augment — Task 4 step 1
- [x] §4.2 DraftStatus unchanged — confirmed; nothing touches it
- [x] §5 IPC changes — Task 4 (all 4 channels) + Task 5 (handler delete/add/augment)
- [x] §5.1 error modes — Task 5 step 4 (all 5 paths) + Task 1 (HarnessViolationError)
- [x] §6 Harness algo — Task 1
- [x] §7 Reviewer dual-call — Task 3 (agent) + Task 5 (handler invocation)
- [x] §7.3 Prompt — Task 3 step 4 (buildRelevanceSystemPrompt + buildRelevanceUserMessage)
- [x] §7.4 Handler flow — Task 5 step 4
- [x] §8.1 Footer buttons — Task 6 step 2 (remove old) + step 8 (rebuild)
- [x] §8.2 Diff stats card states 1/2/3 — Task 6 step 6 (DiffStatsBody renders all 3 implicit via `showVerdict` flag + revisionRelevance separately)
- [x] §8.3 Hold-to-confirm — Task 6 step 3 + step 8
- [x] §8.4 useBookBibleDrafts new method — Task 6 step 1
- [x] §9 Testing matrix — Task 1 (diff/harness tests), Task 3 (parser tests), Task 5 (handler tests), Task 6 (UI tests)
- [x] §10 Implementation order — followed as Task 1-7 in this plan
- [x] §11 OOS — respected (no word-level diff, no live edit-mode stats, no relevance in totalScore, no reaudit history, no modal, no audited-child reaudit, no backward-compat)
- [x] §12 Risks — addressed via Promise.allSettled (Task 5), const threshold (Task 1), HOLD_DURATION_MS const (Task 6), spec lists more
- [x] §13 Acceptance criteria — happy path matches Task 6 smoke test (step 11); negative paths matched by handler tests (Task 5)

**Placeholder scan**: 
- No "TBD" / "TODO" / "implement later" anywhere.
- All code steps have verbatim code blocks.
- Step 5 Task 3 "If actual existing enum differs" — soft instruction is acceptable because actual file shape may have evolved; engineer can adapt without losing intent.
- Task 5 Step 1 test mock seam ("if `registerPipelineHandlers` doesn't accept injected `requireActiveBook`...") — explicit note for Codex to pick the cleaner refactor path; not a placeholder, it's a context-sensitive decision delegation.

**Type consistency**:
- `FieldDiffStats.field` literal union identical in:
  - `shared/bookbible-diff.ts` (Task 1)
  - `shared/ipc-contract.ts` BookBibleReviewResult.revisionRelevance.diffStats[].field (Task 4)
  - `shared/ipc-contract.ts` BookBibleDraftWithDiff.diffAgainstParent[].field (Task 4)
  - `writing-agents/revision-relevance-reviewer.ts` FieldDiffStats (Task 3) — duplicated to avoid cross-package import
  - `desktop/main/ipc/pipeline-handlers.ts` invokeRevisionRelevanceReviewer helper input (Task 5) — inline literal
- `RevisionRelevanceResult` (parser output) has `{ passed: boolean; rationale: string }`; handler augments with diffStats before merge — verified.
- `HarnessViolationError` exported from pipeline-handlers, no other module references by name (renderer catches generic Error.message).
- `pipeline:request-revision-reaudit` channel name consistent: contract (Task 4), preload (Task 4), global.d.ts (Task 4), handler (Task 5), hook (Task 6).
- `requestRevisionReaudit` method name consistent: preload (Task 4), global.d.ts (Task 4), hook (Task 6).

No issues found. Plan is internally consistent.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-25-p2-8-reaudit-harness.md`. Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration. Fits this plan: Task 3 → Codex, Task 4 → agy, Task 5 → Codex, all with Opus verify in between; Tasks 1/2/6/7 I execute inline.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch with checkpoints for review.

Given the multi-agent routing (我 / Codex / agy interleaved per spec section 10), **Subagent-Driven** is the natural fit. I'll act as orchestrator: do Tasks 1+2 myself, dispatch Task 3 to Codex (TDD + Opus verify), dispatch Task 4 to agy (boilerplate + Opus verify), dispatch Task 5 to Codex (TDD + Opus verify), do Tasks 6+7 myself.

Which approach?
