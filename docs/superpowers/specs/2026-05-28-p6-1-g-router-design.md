# P6-1 G v2 — Router decision UI design

> **Phase**: P6 (Parnassus polish + routing 第一公民).
> **Sub-project**: G v2 (router decision UI exposure). G v1 (style consistency guard, 2026-05-22) ships; G v2 升级 routing 为可见 + 可改 + 可追的第一公民层。
> **Parent decision**: `cadence/streaming/2026-05-28-p6-phase-scoping.md` (P6 三 sub-project 串行: G v2 → Editor V2 → Transcript V2).
> **Worktree target**: `.claude/worktrees/p6-1-g-router`, branched off `feat/gui-rewrite`.

---

## §1 Overview

把 router 从隐式黑盒升级为 Parnassus 第一公民 UI 层。覆盖三个场景：

- **Transparency**: 写作时知道 writer / reviser / planner / extractor / reconciler / auditor 各自当前走哪个 model。
- **Override**: 一份 routing config，per-agent 显式指 model；prose-producing agents (writer / reviser) 不再硬性 lock 同 class，改为 UI nudge。Simple view 限定 **main 6 agent**（writer / reviser / planner / extractor / reconciler / auditor）；其余 7 个 agent（`architect` / `composer` / `consolidator` / `foundation-reviewer` / `revision-relevance-reviewer` + 4 个 auditor sub-modules `auditor-prose-surface` / `auditor-memo-compliance` / `auditor-continuity` / `auditor-structural`）走 defaults，per-instance override 进 Advanced view。
- **Trace**: 每次 `Router.resolve()` 决策落盘 + 可在 Logs 页过滤查看（为何选了这个 model）。

**不在 scope 内**：并排实验对比（剥到 G v3，可能跟 debate empirical harness 结果合并再规划）；per-call retry-with-model（P5 已 ship，沿用）。

---

## §2 Locked decisions

| # | 决策 | 当前会话依据 |
|---|---|---|
| 1 | Scope = transparency + override + trace 三件套，不含并排实验 | 用户 4 选 4 后 reframe，scope 拆分选 (1)(2)(4) 进 v2 |
| 2 | Routing granularity = per-agent，**一份** RouterConfig（不要 multi-profile / per-book / per-chapter 分层）。Simple view 限 main 6 agent，sub-modules / 辅助 agent 走 defaults 或进 advanced | 用户原话 "只允许建立一个 routing 不就行了" + self-review 实读 `agent.ts:12-32` 发现实际 13 个 agent |
| 3 | 决策 #4 (prose model class lock) **软化为 UI nudge**——user 显式接管，writer / reviser 可不同 class；Comparator drift event 机制不动 | 用户 "writer 和 reviser 也要指定模型啊" |
| 4 | Schema 表达力 = **后端保留 condition routing 不动 + UI 双 view (simple per-agent + advanced route list)** | 用户选 "同时暴露 simple + advanced 两个 view" |
| 5 | UI 入口 = **多入口**: Settings.Routing tab + Composer chip + Logs router-decision filter | 用户选多入口方案 |
| 6 | 后端 schema **零改动**（既有 RouteSpec 支持 unconditional route，是 simple view 写出去的形态） | 实读 `routing.ts:46-56` |
| 7 | 新增 `router.decision` MusesEvent 类，Router.resolve() emit，DecisionsLog 默认录制 | 实读 router.ts 无 emit + DecisionsLog DEFAULT_TYPES 6 类无 router |
| 8 | Routing config 持久化走 ProviderStore (electron-store key `routing-config`)，IPC `routing:get` / `routing:set` | 与 P5 既有 ProviderStore / IPC 模式一致 |

---

## §3 Backend changes

### §3.1 RouterConfig schema —— 不动

`packages/writing-contracts/src/routing.ts` 现状完整满足需求：

- `RouterConfigSchema.routes: RouteSpec[]` 已支持 `RouteSpec = {agent, when?, provider?, model, ...}`。Simple view 写出 `when` 为空的 routes（每个 agent 一条）。Advanced view 编辑全字段。
- `proseModelClass` + `allowStyleClassMixing` 字段保留。Simple view save 时根据 writer / reviser 是否同 class **自动维护**这两个字段（user 不直接面对）：
  - writer 和 reviser 同 class → `proseModelClass = <that class>`, `allowStyleClassMixing = false`
  - writer 和 reviser 不同 class → `proseModelClass = undefined`（或 keep 不 set）, `allowStyleClassMixing = true`
  - 这样 G v1 既有 lock 行为兼容：未触碰 simple view 的项目保持原配置；touch 后由 UI 接管 lock 语义。

**唯一新增 type**：见 §3.2 event。

### §3.2 `router.decision` event

加入 `packages/writing-contracts/src/events.ts` 的 `MusesEvent` union：

```ts
export const RouterDecisionEventSchema = z.object({
  type: z.literal('router.decision'),
  at: IsoTimestampSchema,
  query: RouteQuerySchema,
  resolved: ResolvedRouteSchema,
  reason: z.enum(['matched-route', 'defaults-fallback']),
  // matchedIndex 已在 ResolvedRoute 中，不重复
});
export type RouterDecisionEvent = z.infer<typeof RouterDecisionEventSchema>;
```

`MusesEvent` discriminated union 追加 `RouterDecisionEventSchema`；`MusesEventType` 自动多一个 `'router.decision'` literal。

### §3.3 Router.resolve emit

`packages/writing-core/src/routing/router.ts` 改造：

- 构造器接受可选 `bus: EventBus`。
- `resolve(query)` 在返回 ResolvedRoute 前 emit 一次 `router.decision`，含 query / resolved / reason。
- caller（pipeline）持有 EventBus 时构造 Router 传 bus；测试 / 离线路径可不传（行为不变，仅不 emit）。

Router.resolve 现有 fallback 分支（无 match → 用 defaults + emit DegradationEvent route-fallback warning）保留，但同时 emit `router.decision` reason='defaults-fallback' —— degradation 是"未配置"的提示，router.decision 是"实际选择"，两者职责分离。

### §3.4 DecisionsLog 录制 router.decision

`packages/writing-core/src/audit-trail/decisions-log.ts:27-34` DEFAULT_TYPES 加 `'router.decision'`：

```ts
const DEFAULT_TYPES: ReadonlySet<MusesEventType> = new Set<MusesEventType>([
  'proposal.lifecycle', 'audit.lifecycle', 'pipeline.transition',
  'degradation', 'snapshot', 'style.drift',
  'router.decision',  // ← 新增
]);
```

无其他改动 —— `attach(bus).onAny` 已经自动覆盖新类。

### §3.5 ProviderStore.routing + IPC + Pipeline 热载

**ProviderStore (electron-store)** 加：

```ts
// packages/desktop/main/providers/provider-store.ts
getRoutingConfig(): RouterConfig
setRoutingConfig(config: RouterConfig): void
// electron-store key: 'routing-config'
// 首次读时若 store 无值，返回 minimal default (defaults provider/model 取 ProviderStore 第一个 preset)
```

**IPC handlers** (`packages/desktop/main/ipc/`)：

```ts
'routing:get'      → ProviderStore.getRoutingConfig()
'routing:set'      → ProviderStore.setRoutingConfig(config) + emit IPC event
                     'routing:updated' so renderer 多入口同步
```

**Pipeline 热载**：BookManager 当前用 RouterConfig 构造 Pipeline。改为订阅 ProviderStore 的 `routing-config` 变更，新 config 到来 → 重建该 book 的 Router（不重建 Pipeline，避免吹掉运行中的 state）。Pipeline.router 改为可替换字段（或 Pipeline 暴露 `setRouter(r)` setter）。

---

## §4 Frontend

### §4.1 SettingsRoutingPage（新建 5th tab）

文件：`packages/desktop/renderer/src/components/settings/SettingsRoutingPage.tsx`。

注册到 `SettingsModal.tsx` 的 `PAGES` 数组，`Page` union 加 `'routing'`。

顶部 ToggleGroup：`[Simple] [Advanced]`，默认 Simple。

#### Simple view —— per-agent 表

布局：

```
┌──────────────────────────────────────────────────────────────────┐
│  Routing — per-agent model                                       │
├──────────────────────────────────────────────────────────────────┤
│  Agent        Model                                       Class  │
│  ────────────────────────────────────────────────────────────── │
│  writer       [Claude Opus 4 (anthropic-oauth)   ▼]      opus    │
│  reviser      [Claude Opus 4 (anthropic-oauth)   ▼]      opus    │
│  ↳ writer 和 reviser 不同 class 时这里出 nudge text             │
│  planner      [Claude Sonnet 4.6 (anthropic)      ▼]      sonnet │
│  extractor    [Haiku 4.5 (anthropic)              ▼]      mini   │
│  reconciler   [Claude Sonnet 4.6 (anthropic)      ▼]      sonnet │
│  auditor      [Haiku 4.5 (anthropic)              ▼]      mini   │
│                                                                  │
│  Defaults (fallback when no per-agent route matches)             │
│  Provider [anthropic ▼]  Model [Sonnet 4.6 ▼]  Temp [0.7]       │
│                                                                  │
│  ℹ 其余 7 agent (architect, composer, consolidator,              │
│    foundation-reviewer, revision-relevance-reviewer,             │
│    auditor-prose-surface, auditor-memo-compliance,               │
│    auditor-continuity, auditor-structural) 走 defaults。         │
│    per-instance override 请到 Advanced view。                    │
│                                                                  │
│  [Save]   [Reset to last saved]                                  │
└──────────────────────────────────────────────────────────────────┘
```

**Main 6 定义**：固定常量 `MAIN_AGENTS = ['writer', 'reviser', 'planner', 'extractor', 'reconciler', 'auditor']`（写在 renderer 模块，与 `AgentNameSchema` enum 保持显式映射）。新增 agent 不自动入 simple view（要显式扩 MAIN_AGENTS）。

- **Model picker** 复用 P5 的 `ProviderForm` 风格 dropdown（按 ProviderStore 的 preset list 渲染；每项显示 `{model display name} ({preset slug})`）。
- **Class column**：右侧只读 chip，从 model id 映射出 class（已有逻辑：opus / sonnet / mini）。映射函数：`classOfModel(modelId, presetCatalog)`，复用 G v1 的 model-class 检测代码。
- **Nudge text** 文案 (出现在 writer / reviser 行间，当两者 class 不同时)：

  > ⚠ writer 与 reviser 选择了不同的 model class。文风可能漂移，G v1 Comparator 仍会触发 `style.drift` event。点击「Save」即接受此风险。

- **Save**：构造 `RouterConfig`：
  - `routes`: 6 个 `{agent, model, provider, temperature}`（无 `when`）
  - `defaults`: 取底部 defaults 区
  - `proseModelClass` / `allowStyleClassMixing`: 按 §3.1 规则自动维护
  - 调 IPC `routing:set`
- **Reset to last saved**：从 `routing:get` 重载丢弃未存改动。

#### Advanced view —— route list 编辑器

布局：list of route rows，每行可编辑全字段，支持 add / delete / reorder（drag handle 或上下箭头）。

```
┌────────────────────────────────────────────────────────────────────┐
│  Routing — advanced (route list, top-down resolution)              │
├────────────────────────────────────────────────────────────────────┤
│  ⋮⋮ 0  agent [writer ▼]                                            │
│        when: tag [climax ▼]  range [from][to]  mode [    ]         │
│              intentTag [           ]                               │
│        model [Claude Opus 4 ▼]  provider [anthropic ▼]             │
│        temp [0.7]  maxTokens [   ]  [delete]                       │
│                                                                    │
│  ⋮⋮ 1  agent [auditor ▼]  (no when conditions)                     │
│        model [Haiku 4.5 ▼]  provider [anthropic ▼]                 │
│        temp [0.3]  [delete]                                        │
│  ─────────────────────────────────────────                         │
│  [+ Add route]                                                     │
│                                                                    │
│  Defaults                                                          │
│  Provider [anthropic ▼]  Model [Sonnet 4.6 ▼]  Temp [0.7]         │
│                                                                    │
│  Style class lock (G v1 compat)                                    │
│  proseModelClass [opus ▼ / sonnet / mini / —]                      │
│  allowStyleClassMixing [☐]                                         │
│                                                                    │
│  [Save]  [Reset]                                                   │
└────────────────────────────────────────────────────────────────────┘
```

- Advanced 暴露 `proseModelClass` / `allowStyleClassMixing` 原生 fields（user 主动接管）。
- Advanced 改完 save 后回 Simple view 时若 `routes` 含 `when` 不为空的 entry，Simple view 顶部出提示："这份 routing 包含高级 condition routing，simple view 仅展示 unconditional 部分。完整编辑请到 Advanced view。" Simple view 仍允许编辑 unconditional 部分（保留 conditional 行不动）。

#### State

- `useRoutingConfig()` hook (新)：调 `routing:get`，订阅 `routing:updated` event。返回 `{config, refresh, save(next)}`。
- SettingsRoutingPage 内本地 dirty state（user 编辑中），save 后清。

### §4.2 ComposerRoutingChip

文件：`packages/desktop/renderer/src/components/canvas/ComposerRoutingChip.tsx`（或 composer 模块下）。

挂在 Composer 顶部薄条 (~24px)。形态：

```
[🛣  routing: writer→opus · auditor→mini · 4 more]
```

- 文案动态计算：迭代 `MAIN_AGENTS` 6 个（固定顺序，与 §4.1 的常量一致），各 resolve 出 class。前 2 个非默认 agent 按 MAIN_AGENTS 顺序取并显示，其余折叠为 `N more`。"非默认" = resolve 出的 class 与 defaults class 不同；全默认时显示 `routing: all defaults (sonnet)`。Sub-modules / 辅助 agent 不入 chip。
- Hover / 点击 → popover 列 6 agent 当前生效 model 全名 + provider，每行 mini，底部 `Manage in Settings →`（link 到 SettingsModal initialPage='routing'）。
- 订阅 `routing:updated` event 自动 re-render。

### §4.3 LogsPage router-decision filter

`packages/desktop/renderer/src/components/settings/SettingsLogsPage.tsx` 现有 source filter，加 `'router.decision'` source：

- Filter chip 标签 `Router decisions`。
- 渲染单元（每条 event）：

  ```
  14:23:05  writer  · chapterTag=climax · chapter=12
            → anthropic/claude-opus-4  (route #0 matched)
  14:23:18  auditor                    
            → openai/gpt-5.4-mini       (defaults fallback)
  ```

- Click 行展开 raw JSON（与现有 event 展开行为一致）。

---

## §5 Data flow

```
┌──────────────────────────┐     IPC routing:get/set      ┌──────────────────────┐
│ SettingsRoutingPage      │ <───────────────────────────>│ main: ProviderStore  │
│ ComposerRoutingChip      │                              │   .routing-config    │
│ useRoutingConfig() hook  │ <──── routing:updated ────── │ (electron-store)     │
└──────────────────────────┘                              └─────────┬────────────┘
                                                                    │
                                                                    │ subscribe
                                                                    ▼
                                                          ┌──────────────────────┐
                                                          │ BookManager          │
                                                          │   pipeline.setRouter │
                                                          │     (new Router(cfg))│
                                                          └──────────┬───────────┘
                                                                     │
                                                                     │ each LLM call
                                                                     ▼
                                                          ┌──────────────────────┐
                                                          │ Router.resolve(q)    │
                                                          │  → emit 'router.     │
                                                          │     decision' event  │
                                                          └──┬────────────────┬──┘
                                                             │                │
                                       ┌─────────────────────┘                └────────────────────┐
                                       ▼                                                            ▼
                          ┌────────────────────────┐                              ┌────────────────────────┐
                          │ DecisionsLog           │                              │ EventBus → SessionEvent │
                          │  .swarm/decisions.jsonl│                              │ stream to renderer      │
                          └────────────────────────┘                              └──┬─────────────────────┘
                                                                                     │
                                                                  ┌──────────────────┴─────────────────┐
                                                                  ▼                                    ▼
                                                       ┌──────────────────────┐         ┌─────────────────────┐
                                                       │ LogsPage             │         │ ComposerRoutingChip │
                                                       │  router-decision filt│         │  (chip auto-refresh)│
                                                       └──────────────────────┘         └─────────────────────┘
```

---

## §6 Testing

| 层 | 测试 | 数量 |
|---|---|---|
| writing-contracts | `RouterDecisionEventSchema` parse OK / reject malformed; `MusesEvent` union 包含 router.decision; `MusesEventType` derive 含 `'router.decision'` | 3 |
| writing-core | `Router.resolve()` 命中 route 时 emit router.decision (reason=matched-route); fallback 时 emit reason=defaults-fallback; 无 bus 时不 emit (无 throw) | 3 |
| writing-core | `DecisionsLog` 录制 router.decision (append to jsonl); 关掉 DEFAULT_TYPES 时不录 | 2 |
| desktop main | `ProviderStore.getRoutingConfig` 首次返回 default; `setRoutingConfig` persist + 二次 get 一致; bad payload throws | 3 |
| desktop main | `routing:get` / `routing:set` IPC; `routing:updated` event broadcast on set | 2 |
| desktop main | BookManager pipeline 在 routing:updated 后用新 router resolve | 1 |
| desktop renderer | `SettingsRoutingPage` simple view render + dropdown change + save → IPC.set called | 3 |
| desktop renderer | `SettingsRoutingPage` writer/reviser 不同 class 时 nudge 出现; 同 class 时无 nudge | 2 |
| desktop renderer | `SettingsRoutingPage` advanced view add / delete / reorder route; save 保留 conditional fields | 2 |
| desktop renderer | `SettingsRoutingPage` simple↔advanced 切换; advanced 有 conditional 时 simple 出提示 | 2 |
| desktop renderer | `SettingsRoutingPage` simple view 仅展示 MAIN_AGENTS 6 项; advanced view 列全 13 agent option | 1 |
| desktop renderer | `ComposerRoutingChip` 渲染 summary + click popover + 链跳 Settings | 2 |
| desktop renderer | `LogsPage` router-decision source filter chip; event 渲染 + 展开 | 2 |

**总计**: ~28 tests。typecheck 干净。

---

## §7 Acceptance criteria

A1. Settings → 新 "Routing" tab 出现；切到该 tab 默认 Simple view，列 6 agent。
A2. Simple view 改 writer 为 Opus 4 / 改 auditor 为 Haiku 4.5 / Save → 关 Parnassus 重开，配置仍在。
A3. Simple view writer = opus / reviser = sonnet → nudge 文案出现；改回同 class → nudge 消失。
A4. Advanced view 加一条 `{agent: writer, when: chapterTag=climax, model: claude-opus-4}` → Save → 跑一章 climax → Logs 看到 `router.decision route #0 matched`，非 climax 章看到 `defaults-fallback`。
A5. Composer 上方出现 routing chip；改完 Settings 后 chip 立即更新（无需 reload）。
A6. Logs 页 source filter 多 "Router decisions" 选项；勾选只显示 router.decision 事件；可展开看完整 query + resolved。
A7. `.swarm/decisions.jsonl` 每次 LLM call 多一行 `"type": "router.decision"`。
A8. writing-core / writing-contracts / desktop 三包 typecheck 0 错，vitest 全绿。

---

## §8 Commit plan

按 §9 routing 由 worker 落地，每个 commit subject 按既有 conventional-commit 风格：

| # | Commit | Worker |
|---|---|---|
| 1 | `feat(routing): add router.decision event schema to MusesEvent union` | Codex |
| 2 | `feat(routing): Router.resolve emits decision event via optional EventBus` | Codex |
| 3 | `feat(routing): DecisionsLog records router.decision in DEFAULT_TYPES` | Codex |
| 4 | `feat(routing): ProviderStore.routing + IPC routing:get/set + BookManager hot-reload` | Codex |
| 5 | `feat(routing): SettingsRoutingPage simple + advanced view + class nudge` | 我 + frontend-design |
| 6 | `feat(routing): ComposerRoutingChip + useRoutingConfig hook` | 我 + frontend-design |
| 7 | `feat(routing): LogsPage router-decision source filter` | 我 + frontend-design |

每 commit 必含相关 test，TDD 顺序（test → impl → green → commit）。

---

## §9 Routing (worker assignment)

| Task | Worker | Verify |
|---|---|---|
| T1: schema + Router.emit + DecisionsLog 默认 (commits 1-3) | **Codex** (TDD)  | self-tests + Opus dual-review on diff |
| T2: ProviderStore + IPC + BookManager hot-reload (commit 4) | **Codex** (TDD) | self-tests + Opus review |
| T3: SettingsRoutingPage (commit 5) | **我 + frontend-design skill** | typecheck + vitest + Parnassus 手测 (Settings 5th tab) |
| T4: ComposerRoutingChip + hook (commit 6) | **我 + frontend-design skill** | typecheck + vitest + Parnassus 手测 (chip + popover) |
| T5: LogsPage filter (commit 7) | **我 + frontend-design skill** | typecheck + vitest + Parnassus 手测 (filter + 展开) |

Worktree: `.claude/worktrees/p6-1-g-router`（手动 `git worktree add` from `feat/gui-rewrite` HEAD，按 CLAUDE.md 注记防 Anthropic-provider session 那种 origin/main 拉漏装）。

---

## §10 Out of scope

- **并排实验对比 (G v3)**：跑同 prompt 多 model 对比 view。延后；可能与 debate empirical harness 结果一起再规划。
- **per-call retry-with-model**：P5 已 ship (`2026-05-27-chat-retry-model-avatars-design.md`)，沿用不动。
- **Routing per-book / per-chapter**：用户明确拒绝 ("只允许建立一个 routing")。Pipeline 维度的 routing 唯一。
- **MCP / Tools 设置页**：与 G v2 无关，沿用 P6+ deferred 状态（MCP 缓 / Tools 永久砍）。

---

## §11 Risks & mitigations

| # | Risk | Mitigation |
|---|---|---|
| R1 | Router.resolve 新加 emit 让既有 264 测试不绿（很多 Router 测试不传 bus） | bus 设 optional，不传时不 emit 不 throw —— 既有 test 行为不变 |
| R2 | BookManager 热载 router 时 race condition (resolve 在 swap 中间) | swap 是 atomic field assign；resolve 是同步函数，无 await；不存在 mid-resolve swap 风险。但仍加 test 覆盖 hot-reload 后下一 call 用新 config |
| R3 | Simple view auto-managed `proseModelClass` / `allowStyleClassMixing` 跟 advanced view 手编时冲突 | advanced view save 时保留 user 显式设置的 prose lock；simple view save 时仅在 user 改了 writer/reviser 行时才覆写这俩 field（"touch" 检测）|
| R4 | 6 个 agent dropdown 全列 preset 后选项太长 | preset list 按 provider 分组；显示前 6 个最近用过的置顶 (后续 enhancement, v2 内不必做) |
| R5 | `router.decision` event 量太大占 decisions.jsonl 体积（每 LLM call 一条） | 现状 LLM call 已写 prompts 文件夹大头，router.decision 是 ~200 byte / 行，可接受；后续若膨胀，加 DecisionsLog 配置可关 |
| R6 | Pipeline.setRouter setter 改动可能波及当前 P5 测试 | T2 worker (Codex) 跑 writing-core 全量回归；任何破坏既有 test 必须先修而非 ignore |

---

## §12 Implementation prerequisites

1. 当前 `feat/gui-rewrite` HEAD 干净（无未 commit 改动会污染 worktree） —— **当前状态**: 多个 modified files 未 commit, 实施前用户拍是否先 commit / stash。
2. Anthropic Provider sub-project 已 merge 入 `feat/gui-rewrite` (✅，commit `ee8cef1`).
3. 用户接受按 CLAUDE.md routing 分派 worker (Codex 后端 / 我 + frontend-design UI), agy 不参与本 sub-project (无明显轻活 boilerplate scope).

---
