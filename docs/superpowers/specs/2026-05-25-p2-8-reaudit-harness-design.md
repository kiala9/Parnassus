# P2-8: ArchitectWorkshop "申请重审" Harness — Design Spec

> 2026-05-25 · 衔接 P2-7 (ArchitectWorkshop ship)

---

## 0. Provenance

P2-7 ship 后续。User 反馈：当前 ArchitectWorkshop 的 `reauditBookBibleDraft` IPC 可以对任意 draft（包括没改过的原稿）反复调用，没有 harness。User 提议给 **manual-edit child draft** 加 "申请重审" 入口 + 4 条 harness：

1. 必须存在原稿的 duplicate
2. duplicate 跟原稿必须有 diff
3. diff 必须达标（实质改动）
4. 把 diff + 原稿提交给 audit 请求重审

User 同时点出关键 anti-bias 担忧："输入 parent audit 反馈可能会让得高分的概率上升，这点需要考虑一下"。

---

## 1. Goal

在 ArchitectWorkshop 给 manual-edit child draft 加 "申请重审" 按钮，配套：

- **Harness**：防止无意义重审（duplicate-check / diff-check / 阈值-check）
- **双 reviewer call**：主分 fresh 盲审 + 独立"修订针对性"维度，避免 reviewer 看到上次反馈给情面分
- **Hold-to-confirm force-finalize**：unaudited child 上"选为最终稿"默认 disabled，长按 1.5s 强制 finalize（留逃生口）

---

## 2. Decisions (brainstorm 锁定)

| # | 问题 | 决定 |
|---|---|---|
| Q1 | 重审按钮范围 | **仅 manual-edit child 显示**；原稿 `审核此版本` 按钮一并撤掉 |
| Q2 | diff 达标判定 | **字段级 + 字段内字符阈值**：至少 1 字段被改 + 该字段 diff (added + removed) ≥ 50 字符 |
| Q3 | reviewer input 形式 | child 全文 + parent audit 反馈 + diff stats |
| Q3.1 | anti-bias | **主分盲审 (Call A) + 独立"修订针对性"维度 (Call B)**；Call B 不计入总分，UI 单独可视化 |
| Q4 | harness UX | **按钮 disabled + inline diff stats card**；实时显示 stats + 达标提示 |
| Approach | architecture | **两次 LLM call**（真盲审）；Promise.allSettled 让 Call B 失败不影响主分 |
| Force final | hold-to-confirm | **1.5s 长按 + 按钮内填充条 + 实时百分比文字 + 立即触发 finalize** |

---

## 3. Architecture Overview

```
                ┌──────────────────────────────────────────┐
                │  ArchitectWorkshop.tsx (renderer)         │
                │                                            │
                │  child draft selected:                     │
                │  ┌──────────────────────────────────────┐ │
                │  │ Diff stats card (top of content)     │ │
                │  │ - fields changed / max field diff    │ │
                │  │ - harness pass/fail verdict          │ │
                │  └──────────────────────────────────────┘ │
                │  ┌──────────────────────────────────────┐ │
                │  │ Audit panel (existing)               │ │
                │  │ + revisionRelevance card (new)       │ │
                │  └──────────────────────────────────────┘ │
                │                                            │
                │  Footer: [编辑此稿] [申请重审]            │
                │          [选为最终稿 / hold-to-force]     │
                └────────────────────┬─────────────────────┘
                                     │ IPC
                                     ▼
        ┌────────────────────────────────────────────┐
        │ main/ipc/pipeline-handlers.ts              │
        │                                             │
        │ pipeline:request-revision-reaudit handler:  │
        │   1. read child + read parent (parentIndex) │
        │   2. computeDiffStats() (shared)            │
        │   3. checkHarness() (shared) → throw if fail│
        │   4. Promise.allSettled([                   │
        │        Call A: invokeFoundationReviewer     │
        │              (child only, blind),           │
        │        Call B: invokeRevisionRelevance      │
        │              Reviewer(parent + diff + child)│
        │      ])                                     │
        │   5. merge + write store + broadcast        │
        └────────────────────────────────────────────┘
                                     │
                                     ▼
                  ┌────────────────────────────────┐
                  │ shared/bookbible-diff.ts (NEW) │
                  │ - computeDiffStats (char-level)│
                  │ - checkHarness (≥1 field, ≥50) │
                  └────────────────────────────────┘
```

---

## 4. Data Model

### 4.1 `BookBibleReviewResult` augment (向后兼容)

文件：`packages/writing-agents/src/foundation-reviewer.ts` (export) + `packages/desktop/shared/ipc-contract.ts` (duplicate)

```ts
interface BookBibleReviewResult {
  passed: boolean
  totalScore: number
  dimensions: ReadonlyArray<{ name: string; score: number; feedback: string }>
  overallFeedback: string

  /**
   * NEW (P2-8): 仅修订重审存在；fresh audited / pending 不含此字段。
   * Call B (RevisionRelevanceReviewerAgent) 产出 + main 进程算的 diffStats。
   * 不计入 totalScore；UI 单独可视化。
   */
  revisionRelevance?: {
    passed: boolean         // reviewer 判断"修订是否切中反馈"
    rationale: string       // 中文短句 ≤ 30 字
    diffStats: ReadonlyArray<FieldDiffStats>  // main 算好的，跟随存储便于 UI 复用
  }
}

interface FieldDiffStats {
  field: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
  added: number      // diff 增字符数
  removed: number    // diff 删字符数
}
```

### 4.2 `DraftStatus` 不变

`'pending' | 'audited' | 'manual-edit' | 'final' | 'superseded'`

重审通过的 manual-edit child 状态变 `'audited'`（跟 fresh audited 一致）。通过 `parentIndex !== undefined` 识别"这是个 reaudited child"。

---

## 5. IPC Contract Changes

| Channel | 改动 | 说明 |
|---|---|---|
| `pipeline:reaudit-bookbible-draft` | **删除** | 原稿无 harness 重审入口撤掉（Q1 决定） |
| `pipeline:request-revision-reaudit` | **新增** | `{ bookId; childDraftIndex }` → `void`；main 校验 child.parentIndex 存在 + 算 diffStats + harness check + 调 2 reviewer + 写回 |
| `pipeline:read-bookbible-draft` | **augment response** | 若 draft 是 unaudited manual-edit child，response 附 `diffAgainstParent: ReadonlyArray<FieldDiffStats>` 让 UI 实时显示 |
| `event:bookbible-draft-audited` | **augment payload** | 加 `revisionRelevancePassed?: boolean` |

### 5.1 `request-revision-reaudit` 错误模式

- child 不存在 / parentIndex 是 undefined → throw `Error('Not a manual-edit child draft')`
- parent 不存在 → throw `Error('Parent draft not found')`
- **parent.auditReport 为 null**（parent 自己也没 audit 过，例如 grandchild 链）→ throw `Error('Parent draft is unaudited; cannot evaluate revision relevance')`。建议 UI 先引导 user 把 parent 也走一遍 audit。这条 case 实际罕见：只有当 user 在一个 unaudited manual-edit 上再次编辑 fork 才会触发；P2-8 ship 时通过 UI gate 防止（"编辑此稿"按钮仅在 audited draft 上 enabled）
- harness violation（main 重算）→ throw `HarnessViolationError('单字段最大改动 12 < 50 字符 (需 ≥ 50)')`，renderer catch 显示 toast（server-side guard；UI 已经 disabled 按钮）
- Call A 失败 → throw（无主分没法存）
- Call B 失败 → 不 abort；revisionRelevance 写 `{ passed: false, rationale: '审核失败，未生成针对性评估', diffStats }`

---

## 6. Harness Algorithm

### 6.1 模块位置 + 依赖

- 文件：`packages/desktop/shared/bookbible-diff.ts` (shared 让 main + renderer 同源)
- 新 dep：`pnpm --filter @muses/desktop add diff @types/diff` (Myers char-level diff, MIT, ~50KB)
- Lockfile 改动单独 commit (#2)

### 6.2 完整源码

```ts
// packages/desktop/shared/bookbible-diff.ts
import { diffChars } from 'diff'
import type { BookBibleDraftContent, BookBibleDraftEditableContent } from './ipc-contract'

const FIELDS = ['storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks'] as const
type Field = typeof FIELDS[number]

export interface FieldDiffStats {
  field: Field
  added: number
  removed: number
}

export interface HarnessResult {
  passed: boolean
  reason?: string  // 中文短句，UI 直接渲染
}

const FIELD_MIN_DIFF_CHARS = 50  // P2-8 起点；跑过觉得严/松可调

/** Char-level diff per field; 对中文友好（不依赖空格分词）。 */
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

/** 至少 1 字段被改 + 单字段最大改动 (added + removed) ≥ FIELD_MIN_DIFF_CHARS。 */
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

### 6.3 测试矩阵

`packages/desktop/shared/bookbible-diff.test.ts` (vitest)

- **computeDiffStats**：
  - 同稿 → 所有字段 `{added: 0, removed: 0}`
  - parent 空 / child 有内容 → all added
  - 单字段改 → 仅该字段非零
  - 多字段改 → 多字段非零
  - 纯中文 char-level → 改"角色立 flag 不强"为"角色立 flag 充足"→ added=4 removed=4
- **checkHarness**：
  - 0 字段被改 → pass=false reason="未修改任何字段"
  - 1 字段 added=49 → fail
  - 1 字段 added=50 → pass
  - 1 字段 added=247 removed=123 → pass (max=370)
  - 多字段都 <50 (5 字段各 added=10) → fail (max=10)
  - 多字段任一 ≥50 (roles +247, bookRules +5) → pass

---

## 7. Reviewer Dual-Call

### 7.1 Call A (主分) — 复用现有

`invokeFoundationReviewer(pipeline, child.architectOutput)` —— 零改动，input 仅 child 全文，prompt 不知道这是修订，真盲审。

### 7.2 Call B (修订针对性) — 新 Agent

文件：`packages/writing-agents/src/revision-relevance-reviewer.ts`

```ts
import type { BookBibleDraftContent } from '@muses/desktop/shared/ipc-contract'
import type { FieldDiffStats } from '@muses/desktop/shared/bookbible-diff'
import type { BookBibleReviewResult } from './foundation-reviewer'

export interface RevisionRelevanceInput {
  parentReport: BookBibleReviewResult
  diffStats: ReadonlyArray<FieldDiffStats>
  child: BookBibleDraftContent
}

export interface RevisionRelevanceResult {
  passed: boolean
  rationale: string  // 中文短句 ≤ 30 字
}

export class RevisionRelevanceReviewerAgent extends BaseAgent<
  RevisionRelevanceInput,
  RevisionRelevanceResult
> {
  protected async invoke(
    input: RevisionRelevanceInput,
    ctx: AgentContext,
  ): Promise<RevisionRelevanceResult> {
    const prompt = buildRelevancePrompt(input)
    const raw = await ctx.subagent.spawn({
      prompt,
      // Reuse same model class as FoundationReviewer (whatever 'reviewer' resolves to in muses pipeline)
      model: 'reviewer',
    })
    return parseRelevanceResult(raw)
  }
}

/** Convenience wrapper used by main pipeline handler. */
export async function invokeRevisionRelevanceReviewer(
  pipeline: Pipeline,
  input: RevisionRelevanceInput,
): Promise<RevisionRelevanceResult> {
  const agent = new RevisionRelevanceReviewerAgent()
  return agent.invoke(input, pipeline.agentContext())
}

export function parseRelevanceResult(raw: string): RevisionRelevanceResult {
  // 1. Strip ```json ... ``` fences if present (LLM common artifact)
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim()
  // 2. Parse JSON; throw with raw on failure (caller catches → falls into Promise.allSettled rejection path)
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch (e) {
    throw new Error(`RevisionRelevance parse failed: ${e instanceof Error ? e.message : e}; raw=${raw.slice(0, 200)}`)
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
  return { passed, rationale: rationale.length > 30 ? `${rationale.slice(0, 30)}…` : rationale }
}
```

### 7.3 Prompt (Call B)

```
你是中文网络小说设定稿修订评审。一份原始 bookBible 设定稿收到了 reviewer 反馈，
用户基于反馈做了修订。请独立判断：用户的修订是否真的针对了反馈中提到的核心问题？

## 上一轮 reviewer 反馈（按维度）
{dimensions.map(d => `- ${d.name} (${d.score}/10): ${d.feedback}`).join('\n')}

总体反馈：{overallFeedback}

## 用户做了哪些字段改动（main 进程统计）
{diffStats.filter(s => s.added + s.removed > 0).map(s => `- ${s.field}: +${s.added} / -${s.removed} 字符`).join('\n')}

## 修订后的 bookBible 全文
storyFrame:
{child.storyFrame}

volumeMap:
{child.volumeMap}

roles:
{child.roles}

bookRules:
{child.bookRules}

pendingHooks:
{child.pendingHooks}

## 你的任务
独立判断：修订是否切中上次反馈的主要问题？

⚠️ 重要：**不要因为"用户做了修订"就给情面 pass**。
- 切中 = 修订内容回应了反馈中具体提到的问题（不是表面字数堆砌）
- 未切中 = 改动散乱 / 改的字段跟反馈不相关 / 仅微调表面

输出 JSON: { "passed": boolean, "rationale": "≤ 30 字中文" }
```

### 7.4 Main 进程 handler 流程

```ts
ipcMain.handle('pipeline:request-revision-reaudit', async (_e, input) => {
  const current = requireActiveBook(input.bookId)
  const child = bookBibleDraftStore.read(current.summary.path, input.childDraftIndex)
  if (!child || child.parentIndex === undefined) {
    throw new Error('Not a manual-edit child draft')
  }
  const parent = bookBibleDraftStore.read(current.summary.path, child.parentIndex)
  if (!parent) throw new Error('Parent draft not found')
  if (parent.auditReport === null) {
    throw new Error('Parent draft is unaudited; cannot evaluate revision relevance')
  }

  // 1. 算 diff + harness gate
  const diffStats = computeDiffStats(parent.architectOutput, child.architectOutput)
  const harness = checkHarness(diffStats)
  if (!harness.passed) throw new HarnessViolationError(harness.reason ?? 'harness failed')

  // 2. 并发跑两个 reviewer（彼此独立 / 真盲）
  const [mainSettled, relevanceSettled] = await Promise.allSettled([
    invokeFoundationReviewer(current.pipeline, child.architectOutput),
    invokeRevisionRelevanceReviewer(current.pipeline, {
      parentReport: parent.auditReport,  // narrowed non-null by guard above
      diffStats,
      child: child.architectOutput,
    }),
  ])

  if (mainSettled.status === 'rejected') throw mainSettled.reason
  const mainResult = mainSettled.value

  const relevance = relevanceSettled.status === 'fulfilled'
    ? { ...relevanceSettled.value, diffStats }
    : { passed: false, rationale: '审核失败，未生成针对性评估', diffStats }

  // 3. 合并 + 写回
  const merged: BookBibleReviewResult = { ...mainResult, revisionRelevance: relevance }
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
})
```

---

## 8. UI States

文件：`packages/desktop/renderer/src/components/canvas/ArchitectWorkshop.tsx` + `styles/p1-additions.css`

### 8.1 Footer 按钮逻辑

| 当前 | 改后 |
|---|---|
| 编辑模式：`保存为新稿` `取消` | 不变 |
| 非编辑：`编辑此稿` `审核此版本` `选为最终稿` | `编辑此稿` ~~`审核此版本`~~ **`申请重审`** `选为最终稿 / hold-to-force` |

`申请重审` 按钮显示条件：`status === 'manual-edit' && parentIndex !== undefined`

- audited 后 status 变 `'audited'` → 按钮自动消失（要再审请编辑 fork 新 child）
- enabled / disabled 由 renderer 端 `checkHarness(diffAgainstParent)` 算

### 8.2 Diff Stats Card (audit panel 上方)

显示条件：`activeDraft.parentIndex !== undefined`（child 才显示）

**State 1：unaudited manual-edit + harness 不达标**
```
┌──────────────────────────────────────────────┐
│ 📏 相对原稿 (#1) 的修改                       │
│                                              │
│ 修改字段：roles (+12 / -0)                   │
│ 单字段最大改动: 12 字符 < 50                 │
│                                              │
│ ⚠ 继续修改 ≥ 50 字符才能申请重审             │
└──────────────────────────────────────────────┘
```

**State 2：unaudited manual-edit + harness 达标**
```
┌──────────────────────────────────────────────┐
│ 📏 相对原稿 (#1) 的修改                       │
│                                              │
│ 修改字段：roles (+247 / -123)  bookRules (+12 / -0) │
│ 单字段最大改动: 370 字符 ≥ 50 ✓              │
│                                              │
│ ✓ 可申请重审                                 │
└──────────────────────────────────────────────┘
```

**State 3：audited child（带 revisionRelevance）**
```
┌──────────────────────────────────────────────┐
│ 📏 相对原稿 (#1) 的修改                       │
│ roles (+247 / -123)  bookRules (+12 / -0)    │
└──────────────────────────────────────────────┘

   (主 audit panel — 总分 / 维度，独立卡，不变)

┌──────────────────────────────────────────────┐
│ 🎯 修订针对性                                 │
│                                              │
│ ✓ 切中 — "用户在 roles 字段补强了角色立      │
│ flag 的具体场景，回应了上次反馈中的'角色      │
│ 动机不足'问题"                                │
└──────────────────────────────────────────────┘
```

State 3 的"修订针对性"卡放主 audit panel **下方**，跟主分视觉分离，强调"主分独立 / 针对性 supplementary"。passed=true 用绿 (`--accent-green` ≈ `#10b981`)，passed=false 用橙 (`--brand-hover` ≈ `--accent-orange`)。

### 8.3 Hold-to-Confirm Force Finalize

"选为最终稿" 按钮在 unaudited child 上 disabled (visually) 但 pointer-events: auto，可触发 hold。

**视觉状态机**：

| 状态 | 按钮显示 | 进度条 |
|---|---|---|
| 默认（unaudited） | `选为最终稿` (灰文字 + cursor:pointer + tooltip "请先申请重审；或长按 1.5s 强制 finalize") | 无 |
| 按住中 | `强制 finalize 中... {progress}%` (实时百分比) | `::after` 伪元素从左到右填充 brand 色 0.6 opacity |
| 松开（未填满） | 恢复 `选为最终稿` | 进度清零 |
| 填满 (1.5s) | 立即触发 `setBookBibleFinal()` | 触发后按钮消失（component unmounts） |
| audited / final | `选为最终稿` (enabled) / `当前最终稿` | 无（正常单击触发） |

**实现**：

```ts
const HOLD_DURATION_MS = 1500
const [holdProgress, setHoldProgress] = useState(0)
const holdStartRef = useRef<number | null>(null)
const rafRef = useRef<number | null>(null)

const requiresHold = !auditPassed && parentIndex !== undefined && status === 'manual-edit'

const tick = () => {
  if (holdStartRef.current === null) return
  const elapsed = Date.now() - holdStartRef.current
  const progress = Math.min(1, elapsed / HOLD_DURATION_MS)
  setHoldProgress(progress)
  if (progress >= 1) {
    cancelHold()
    void handleSetFinal()  // 立即触发，无 modal
  } else {
    rafRef.current = requestAnimationFrame(tick)
  }
}

const startHold = () => {
  if (!requiresHold) return  // 正常 enabled 按钮走 onClick
  holdStartRef.current = Date.now()
  rafRef.current = requestAnimationFrame(tick)
}

const cancelHold = () => {
  if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
  rafRef.current = null
  holdStartRef.current = null
  setHoldProgress(0)
}

// JSX
<button
  className={`aw-btn aw-btn-primary ${requiresHold ? 'aw-btn-final-hold' : ''}`}
  onClick={requiresHold ? undefined : () => void handleSetFinal()}
  onMouseDown={requiresHold ? startHold : undefined}
  onMouseUp={cancelHold}
  onMouseLeave={cancelHold}
  onTouchStart={requiresHold ? startHold : undefined}
  onTouchEnd={cancelHold}
  onTouchCancel={cancelHold}
  style={{ '--hold-progress': `${holdProgress * 100}%` } as React.CSSProperties}
  title={requiresHold ? '请先申请重审；或长按 1.5s 强制 finalize' : (isFinal ? '已经是最终稿' : '将此稿作为正式 bookBible')}
>
  <IconCheck size={13} />
  {holdProgress > 0
    ? `强制 finalize 中... ${Math.floor(holdProgress * 100)}%`
    : isFinal ? '当前最终稿' : '选为最终稿'}
</button>
```

**CSS**：

```css
.aw-btn-final-hold {
  position: relative;
  background: var(--color-panel-muted);
  color: var(--text-3);
  cursor: pointer;
  overflow: hidden;
  user-select: none;  /* 防长按选中文字 */
}
.aw-btn-final-hold::after {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--brand);
  width: var(--hold-progress, 0%);
  opacity: 0.6;
  pointer-events: none;
}
.aw-btn-final-hold > * {
  position: relative;  /* 文字浮在填充条上 */
  z-index: 1;
}
```

### 8.4 Renderer-side `useBookBibleDrafts` 新方法

`requestRevisionReaudit(bookId, childDraftIndex): Promise<void>` —— 包装新 IPC，throw 时 UI catch 显示 toast（service-side guard 触发场景）。

---

## 9. Testing Matrix

| 模块 | 测试矩阵 |
|---|---|
| `shared/bookbible-diff.test.ts` | computeDiffStats: 同稿 / parent 空 / 单字段 / 多字段 / 纯中文；checkHarness: 0 字段 fail / 1 字段 49 fail / 1 字段 50 pass / 多字段都 <50 fail / 多字段任一 ≥50 pass |
| `writing-agents/revision-relevance-reviewer.test.ts` | parseRelevanceResult: 干净 JSON / 含 markdown fence / 中文 / passed 缺失 → throw / rationale 超长 → 截断 30 字 |
| `main/ipc/pipeline-handlers.test.ts` | `request-revision-reaudit`: child 非 manual-edit → throw / parentIndex 指向不存在 → throw / harness fail → throw HarnessViolationError / 双 call 都 pass → 写回 status=audited + revisionRelevance / Call B fail (mock reject) → 写回 audited + revisionRelevance.passed=false rationale='审核失败' / broadcast event 含 revisionRelevancePassed |
| `renderer/components/canvas/ArchitectWorkshop.test.tsx` | footer 按钮：manual-edit child → 显「申请重审」/ audited → 不显 / 原稿 → 不显；hold-to-confirm: mousedown → progress > 0 / mouseup before 1.5s → reset / 1.5s → setBookBibleFinal 调一次；diff stats card State 1/2/3 文案；revisionRelevance card passed=true 绿 / =false 橙 |

`renderer/hooks/use-bookbible-drafts.ts` 不需新测试 — 加 stub 即可，旧测不动。

---

## 10. Implementation Order + Routing

| # | Commit | 责任人 | 验证 |
|---|---|---|---|
| 1 | `shared/bookbible-diff.ts` + `bookbible-diff.test.ts` | **我自己** | self (vitest) |
| 2 | `pnpm add diff @types/diff -F @muses/desktop` (lockfile + package.json) | 我自己 | self |
| 3 | `writing-agents/revision-relevance-reviewer.ts` + test + export from index.ts | **Codex** (LLM agent + parser 重活) | TDD self + Opus verify diff |
| 4 | `shared/ipc-contract.ts` augment (新 channel + augment event + augment read-bookbible-draft response) + `preload/index.ts` 加 `requestRevisionReaudit` + `renderer/types/global.d.ts` | **agy** (boilerplate, IPC 表条目) | Opus verify diff |
| 5 | `main/ipc/pipeline-handlers.ts` 删旧 `reaudit-bookbible-draft` handler + 加 `request-revision-reaudit` handler + augment `read-bookbible-draft` 算 diffAgainstParent + handler tests | **Codex** (filesystem + IPC 重活) | TDD self + Opus verify diff |
| 6 | `renderer/ArchitectWorkshop.tsx`: 删 `handleReaudit` (旧 reaudit) + 加 `申请重审` 按钮 + diff stats card + revisionRelevance card + hold-to-confirm + state 1/2/3 渲染；`renderer/hooks/use-bookbible-drafts.ts` 加 `requestRevisionReaudit` method | **我自己** (前端 UX 重活，user 上次说 Codex 前端一言难尽) | self + smoke + jsdom test (8.4 矩阵) |
| 7 | `renderer/styles/p1-additions.css` 新 `.aw-diff-stats-card` `.aw-relevance-card` `.aw-btn-final-hold` + RAF-friendly inline-style progress | 我自己（合并到 #6 或单独 commit） | smoke |

总 6-7 commits（spec + plan + 6-7 ship commits）。

---

## 11. Out of Scope (YAGNI)

- ❌ Word-level / line-level diff（中文不友好，char-level 已 cover）
- ❌ 编辑模式期间实时显示 diff stats（UI 复杂度高，仅在 child 选中时显示已够）
- ❌ `revisionRelevance.passed` 计入 `totalScore`（破坏主分独立性，违反 anti-bias 决策）
- ❌ Reaudit 历史时间线（每个 child 只有当前一次 audit，重审是覆盖）
- ❌ Hold-to-confirm 二次 modal 确认（长按本身就是 deliberate，多此一举）
- ❌ Audited child 上的"再次申请重审"按钮（要再审请编辑 fork，对应"audited child 申请重审按钮消失"）
- ❌ `pipeline:reaudit-bookbible-draft` 旧 channel 的向后兼容（直接删，无第三方依赖）

---

## 12. Risks + Mitigations

| Risk | Mitigation |
|---|---|
| LLM Call B 不稳定（JSON 解析失败 / 超时） | Promise.allSettled 兜底；Call B 失败 → revisionRelevance.passed=false rationale='审核失败，未生成针对性评估'；不阻塞主分写回 |
| Char-level diff 50 字符阈值对中文太严 / 太松 | `FIELD_MIN_DIFF_CHARS = 50` 是 P2-8 起点常量；跑过几次实际编辑后 user 可手调（无需 IPC） |
| Hold-to-confirm 误触（笔记本 trackpad 长按） | 1.5s 是标准长按阈值（macOS Force Click 起步），加文字 + 进度条双视觉反馈足够；user 任何时候 mouseup/leave 即取消 |
| Audited child 后 user 又想编辑 → fork 新 child 流程 | 已有逻辑：`保存为新稿` 永远 fork 新 index；audited child 跟 fresh audited 等价，编辑会产生 grandchild (parentIndex 是 child.index) |
| Reviewer Call B 仍然偏（prompt anti-bias 措辞不足） | 监控指标：跑过几次 audit 后看 `revisionRelevance.passed` 跟实际质量的相关性；偏太多再加 prompt 强化或降级到 Approach 3 (确定性算法) |
| Shared bookbible-diff.ts 在 main + renderer 双端 require diff lib | `diff` 是 pure JS，ESM/CJS 双兼容，main (CJS) 和 renderer (ESM) 都能 import；electron-vite 编译时自动处理 |

---

## 13. Acceptance Criteria

**Happy path**：

1. 原稿 #1 audited 80 分 pass（P2-7 已 ship 流程）
2. user 在 #1 上点「编辑此稿」→ 进入编辑模式
3. user 大幅修订 roles 字段（300 字符改动）→ 点「保存为新稿」→ child #2 创建，status=manual-edit, parentIndex=1
4. UI 自动切到 #2：
   - Diff stats card 渲染 State 2：「修改字段: roles (+247 / -53)，单字段最大 300 ≥ 50 ✓ 可申请重审」
   - Footer：`编辑此稿` / `申请重审` (enabled) / `选为最终稿` (visually-disabled, hold-to-confirm 模式)
5. user 点「申请重审」→ main 校验 + Call A (主分 fresh 85 pass) + Call B (修订针对性 passed=true rationale="补强了角色立 flag 的具体场景") + 写回 + broadcast
6. UI 收 event refresh → #2 切 State 3：
   - Diff stats card 只显示字段统计
   - 主 audit panel：85 分 + 5 维度
   - revisionRelevance card 绿 ✓ 显示 rationale
   - Footer：`申请重审` 消失 / `选为最终稿` enabled 单击触发 / 「编辑此稿」仍在（user 想再 fork 也可以）
7. user 点 `选为最终稿` → 单击触发 → `pipeline:set-bookbible-final` → bookBible 写入 → workshop unmount

**Negative paths**：

- user 在 #2 上轻微改动（如 5 字符 → 实际不可能直接改 #2，需经 `编辑此稿` 创建 #3 of parent=#2；这里指 #3 跟 #2 diff 仅 5 字符）：State 1，「申请重审」disabled，tooltip "单字段最大 5 < 50 字符 (需 ≥ 50)"
- user 不想 audit，直接强制 finalize：在 #2 上长按「选为最终稿」按钮 1.5s → 触发 `setBookBibleFinal` 跳过 audit
- Call B LLM 失败（mock reject）：UI #2 切 State 3，主分正常显示，revisionRelevance card 橙 ✗ 显示 "审核失败，未生成针对性评估"
- harness 在 main 端 race-fail（renderer 状态过期）：UI catch HarnessViolationError → toast "重审失败：单字段最大 X < 50"
- Parent unaudited (grandchild 链)：throw "Parent draft is unaudited"；UI catch → toast 引导 user 先 audit parent。罕见 case，P2-8 UI 通过 "编辑此稿" 按钮仅在 audited draft 上 enabled 防止
