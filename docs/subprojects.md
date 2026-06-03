# Muses Subprojects — Brainstorming State

> **目的**：记录 brainstorming 阶段对子项目的设计讨论与已锁的决策。会话被
> compact 后从这里恢复全貌。
>
> **完成的 P0-P3 工作**（已落地代码 + 测试）：见根目录 README
> 与 `TaskList` 任务 #1-26。
>
> **本文档跟踪的是**：在与用户多轮 brainstorming 中暴露出来的、**尚未实施
> 的设计议题**（A-L），以及为什么这么拆。
>
> **2026-06-03 更新**：`omo-adapter`（OpenCode/OmO 插件适配）已删除 —— Parnassus 为单一产品目标。下文凡涉 OmO / OpenCode / `.opencode` / SubagentClient 的内容，保留作**历史设计 rationale**（含 router 范式对比、Spike#26 发现等通用教训），不代表当前代码结构。决策见 `cadence/streaming/2026-06-03-drop-omo-adapter.md`。

---

## 触发本轮 brainstorming 的 6 条核心批评

用户在 P3 收尾后逐条提出，全部成立：

| # | 批评 | 当前代码现状（事实核查） |
|---|---|---|
| 1 | reject 的 book bible 是否留档 | `Pipeline.reject* 系列` 只 emit `proposal.lifecycle:rejected` 事件，pending proposal 对象本身丢失，磁盘无 artifact |
| 2 | rewind 直接物理删除？没有 buffer 归档机制 | `FileSystemSnapshotStore.rewind` 用 `rmSync` 物理删 `.swarm/chapters/NNNN+1.../`，不可逆 |
| 3 | writing 阶段的 human-in-loop | `muses_write` 一次返回完整 draft，没有中途暂停 / 多 pass / 逐场景 review |
| 4 | 没有在 InkOS 基础上考虑人工修改的 flow | 用户改 cache.write.chapterText 唯一路径是 `muses_revise`（必走 LLM），InkOS 至少允许直接编辑文件 |
| 5 | 通过指令让模型微调的 subflow | `muses_revise` 必须传 `{mode, issueIds}`，issueIds 必须先跑 audit 才有。"给我把这句改冷一点" 没有路径 |
| 6 | 全部走 planner→writer 是 InkOS 的错 | 状态机 enforce `idle → awaiting_plan → ... → awaiting_write → writing`，无中途进入或跳过 |

**关键洞察**：#6 是骨架性问题，#1-5 是它的具体症状。**P2 改了"proposal 改 truth"的 sin，没改"pipeline 必须从头走"的 sin**。

---

## 后续暴露的额外议题

### Auditor 拆分（→ 子项目 F）

- 当前 `AuditorAgent` 是单次 LLM 调用同时管 prose 质量、memo 偏离、伏笔欠债、OOC、连续性、字数、AI 味……37 维一起跑——**和我自己拆 Extractor/Reconciler 的理由矛盾**（当时我说"一个 agent 同时管对抗目标会人格崩塌"）
- 用户提议按 Claude skill 模式拆——orchestrator 加载 skill 决定走哪个 audit module
- 我反提议：**按 data dependency 切 4 个 module + 用户层 profile + breakthrough 自动升级 full**

### 多模型路由 vs 文风一致性（→ 子项目 G）

- 用户问 climax/transit 走不同模型怎么保证文风一致
- 我答：当前 Style Fingerprint Baseline（P2）只做事后检测，**不做事前预防**
- 设计分层防御：模型类锁定 + Composer 注入 style spec + Few-shot 锚定 + 既有 Comparator 兜底
- 默认锁 prose-producing agents（Writer + Reviser）到一个 model class，非 prose agents 自由路由

### 作业过程可见性（→ 子项目 H + L）

- 用户挑战："我一直强调的'作业过程可见性'你怎么保证？"
- 诚实盘点：LLM prompt/response 全文用户**看不到**——只有 promptHash + parsed output
- 用户提议把 traceability 通过 OC/CC/CX 的 subagent 机制体现（agent = 会话）
- 我赞同，分析双层架构：semantic resolver（Muses）+ availability resolver（host/用户 LLMClient）

### Router 来源澄清

- 用户问 Muses router 是参考 OmO 还是 InkOS
- 答：**都不是**——InkOS 是 per-process effective config，OmO 是 per-session model resolution，Muses 是 per-call semantic resolver。三个都是 stateless function 但绑定粒度不同
- 用户后续观察：per-session 也可以是 per-call（写作场景下绑定粒度是策略不是结构）
- 结论：保留 Muses Router 当 semantic 层，认可它和 host availability resolution 是两层关注点

### Muses ↔ OmO 关系澄清

- 用户问 Muses 是否必须依赖 OmO
- 答：**不依赖**。omo-adapter 唯一 host 依赖是 `@opencode-ai/plugin`（不是 oh-my-openagent 包）。包名取错了，建议改名 `@muses/opencode-adapter`
- 4 个核心包（contracts / prompts / core / agents）零 host 依赖，可独立嵌入

---

## J-pre Spike 实测结果（任务 #26 已完成）

加了一个临时 `muses_test_spawn` tool，调 `client.session.create({parentID}) + session.prompt({model, system, parts})`。实测：

| 验证项 | 结果 |
|---|---|
| `session.create({parentID})` 跑通 | ✅ |
| `session.prompt({model})` 返回内容 | ✅ |
| per-call model 被尊重（用 `opencode-go/deepseek-v4-flash` 不被覆盖） | ✅ |
| system prompt 被尊重（"Reply in one sentence" → 模型真只回一句） | ✅ |
| Token / cost / 延迟报告 | ✅（2.5s / $0.0024） |
| **Child session 在 OmO UI 渲染** | ❌ **完全不显示** |

**决定性发现**：`session.create + prompt` 是**纯 API-level**机制，OpenCode Go 1.15.3 的 UI 不渲染父子关系。

**意外发现**：provider quota 用尽时 OpenCode SDK 返回 `{data:{empty}, error:undefined}`——**silent failure**，不抛错。这是 host 的 NoSilentFallback 反例，Muses 内部要兜。

**影响**：

- 之前我推荐 β 架构（plugin spawn child session）最大卖点是"host UI 自动可见性"——**这点不成立**
- 但 β 仍保留价值：per-call model routing / 隔离 / cost 归集 / child session id 可追溯
- δ 架构（把 Muses agent 改成 OmO subagent contribution）能拿到 host UI 渲染，但**代价是拆 stateful pipeline**——回到 InkOS 黑箱
- **结论**：β + γ 合并——spawn 拿 routing 红利，visibility 自己做（落盘 + tool output trace + tmux watch pane）

---

## 子项目清单（待 brainstorm + 实施）

每个子项目都需要单独 brainstorm 通过后才 spec → plan → 实施。

### A. Archive infra ✅ 已实施 (2026-05-22)

**问题**：reject 路径无 artifact 留档；rewind 物理删除磁盘。

**范围**：
- `Pipeline.reject* / rejectConsolidation / rejectBookBible` 在 emit 事件前写 proposal 全文到 `.swarm/archive/rejected/<type>/<timestamp>-<proposalId>.json` ✅
- `FileSystemSnapshotStore.rewind` 把 chapter 文件夹**移动**到 `.swarm/archive/rewound/<timestamp>/chapters/NNNN/` 而非 `rmSync` ✅
- 新增 `muses_list_archives` / `muses_show_archive` 工具 ✅（`muses_restore_chapter` 留待 v2）
- decisions.jsonl 不归档（append-only forever，rewind 不删）✅
- ProposalLifecycle / Snapshot 事件加 `archivePath` 字段；decisions.jsonl 自动捕获 ✅

**依赖**：无。**纯落盘改动，零设计风险，是开荒的好起点。**

**预估**：~200 行代码 + ~10 测试。**实际**：~860 LOC（含失败模式 / 路径安全 / FS↔in-memory 跨实现一致性测试），208 测试 0 失败，typecheck / no-silent-fallback 干净。

**实施细节**：spec 在 `docs/superpowers/specs/2026-05-21-archive-infra-design.md`，plan + 20 task breakdown 在 `docs/superpowers/plans/2026-05-21-archive-infra.md`。所有 7 条 §13 acceptance criteria 通过自动化测试 + 临时 smoke 脚本端到端验证。

### B. 状态机解锁 alternate entry points ✅ 已实施 (2026-05-22)

**问题**：用户不能跳过 planner / 不能 import 已写好的 chapter / 不能只跑 audit。

**范围**：
- `ALLOWED_TRANSITIONS` 加新边：
  - `awaiting_review → awaiting_audit`（audit-only 路径，跳过 extract+reconcile）✅
  - `idle → awaiting_write`（用户已有 memo，跳过 planner）✅
  - `idle → awaiting_review`（用户已写好 prose，跳过 planner+compose+write）✅
- 新工具：
  - `muses_import_chapter { text, memo? }`：跳进 awaiting_review ✅
  - `muses_skip_planning { memo }`：跳进 awaiting_compose ✅
  - `muses_audit_only`：从 awaiting_review 直接到 awaiting_audit ✅
- ChapterTag / 当前 chapter / 状态 cache 都要正确初始化 ✅

**依赖**：无。是 C/D/F 的前置。

**预估**：~300 行代码 + ~15 测试。

**实施细节**：landing commits `580be99` + `4119cf8`。三条 alternate entry transitions + 三个工具实装；状态初始化覆盖 ChapterTag/cache 一致性测试。

### C. 人工直改 cache.write.chapterText ✅ 已实施 (2026-05-22)

**问题**：用户要改一段 prose，必须走 LLM（Reviser）；想直接 paste 改好的版本进去没路径。

**范围**：
- `muses_edit_draft { newText: string }`（替换整段）或 `muses_edit_draft { paragraphIndex, newText }`（替换某段）✅
- 不调 LLM，直接 patch `session.cache.write.chapterText` ✅
- provenance 标 `agent: "user"` / `model: "human"` 避免污染 Comparator 基线 ✅
- 后续 audit / approve 流程对修改后的 text 工作 ✅

**依赖**：B（要支持"刚 import 进来的草稿直接编辑"）。

**预估**：~150 行代码 + ~8 测试。

**实施细节**：landing commits `4be2521` + `570f055` + `32a7619`（与 D 同批落地）。无 LLM 路径直接打 cache + provenance 标注 user/human，Comparator 基线不污染。

### D. Instruction-only 微调 ✅ 已实施 (2026-05-22)

**问题**：用户想"把这句改冷一点"，目前只能走 Reviser 6 mode 之一 + 必须先跑 audit。

**范围**：两个选项二选一：
- **(D1)** 给 Reviser 加第 7 个 mode `instruct`，args 变 `{mode: "instruct", instruction: string, scope: {start, end}}`，不依赖 audit ✅
- **(D2)** 新 agent `Tweaker`（其实是 Muse Euterpe？），独立 prompt，更轻量

**讨论中倾向 D1**——Reviser 抽象已就位，加 mode 比新 agent 简单。

**依赖**：可独立做，但应在 F（Auditor 拆分）后做，否则 audit issue 流和 instruction 流可能冲突。

**预估**：~120 行代码 + ~6 测试。

**实施细节**：landing commits `4be2521` + `570f055` + `32a7619`（与 C 同批落地）。采用 D1 方案——Reviser 新增 `instruct` mode + scope 字段，不依赖 audit issues。

### E. Writing 阶段 HIL ✅ 已实施 (2026-05-22)

**问题**：Writer 一次返回完整 draft，没有中途暂停 / 多 pass / 逐场景 review。**更深层**：planner memo 也是被动 review（不调下一个工具）而非主动 approve/reject。

**范式（决策 #17 已锁 A 方案 2026-05-22）**：

- **新增 planner memo approval gate**——在现有 plan → compose 之间加显式 approve/reject 关。memo 不再被自动喂给 composer，必须 user approve 后才推进
- **保留现有 chapter-proposal approval**——extract+reconcile 后的 writer-prose 审批继续走现有 proposal pattern
- **不引入** Writer 内部两 pass（压缩稿 → 全文展开）——网文 3000 字章 user 直接读全文 1-2 分钟，多一个压缩版收益小、Writer prompt 改动代价大

**实施前置**（与 Parnassus 编辑器 UI brainstorm 合并）：
1. Audit planner memo 当前 schema（`packages/writing-contracts/src/state.ts` + `packages/writing-prompts/prompts/zh/planner.md`），确认是 markdown 还是 structured
2. 若 markdown：需先 structured 化（章尾改变 / hook 账 / beat list / 关键 dialogue 拆 fields）才能在 Parnassus UI 里逐 beat 编辑
3. Pipeline 加 `pendingPlanMemo` + `approvePlanMemo` / `rejectPlanMemo`（mirror book bible flow）
4. OmO 工具 + Parnassus tool 注册
5. Reject 流程沿用 archive infra（Subproject A 已提供能力）

**依赖**：B（状态机加 `awaiting_plan_review` 新状态？或复用现有 review-style state）；Parnassus 编辑器 UI 形态

**预估**：~400-600 行代码 + ~15 测试。比原 500-1000 估算低，因为不做 Writer 两 pass。

**实施细节**：landing commits `8e174d9` + `eaed072`。v1 落地 planner memo approval gate + reject 走 archive infra；planner memo schema 结构化（拆 beat/hook/章尾改变 fields）deferred 到后续 Parnassus UI 启动时再做。

### F. Auditor module 拆分 + skill ✅ 已实施 (2026-05-22)

**问题**：当前 Auditor 一次 LLM 调用同时管 37 维，人格混乱。

**范围**：
- 拆 4 个 module（按 data dependency）：
  - `prose-surface`（仅正文）：AI 味 / 转折词密度 / 段落呼吸 / 字数 / show-vs-tell ✅
  - `memo-compliance`（正文+memo）：章尾改变是否落地 / hook 账兑现 / chapterType 匹配 ✅
  - `continuity`（正文+truth+memo）：OOC / 性格锁 / 世界设定不矛盾 / 数值前后对账 ✅
  - `structural`（正文+chapter position+style baseline）：Golden Opening 合规 / 高潮密度 ✅
- 每个 module 一份 prompt（`prompts/zh/audit-<module>.md`）✅
- `muses_audit` 加 `profile` 参数：`"prose-only" | "state-only" | "full" | "quick"` 等 ✅
- Profile 自动升级规则（`chapterTag === "climax"/"opening"` → 强制 full）✅
- 命名按 Claude skill：包里 ship `skills/audit-<module>/SKILL.md`，orchestrator 自己 load 决定走哪条

**依赖**：B（audit-only 路径是 alternate entry point）。

**预估**：~600 行代码 + ~25 测试。

**实施细节**：landing commits `0331f35` + `ce96379` + `7ae3fbf`。4 个 module + profile 参数 + 自动升级规则齐全；module ↔ profile 映射采用直接 enum（capability tag 方案 deferred）。Claude skill 包装层 deferred 到后续。

### G. 文风一致性守护层 ✅ 已实施 (2026-05-22)

**问题**：多模型路由 + Style Fingerprint Baseline 只检测、不预防文风漂移。

**范围**：分层防御
- **模型类锁定**：`RouterConfig` 加 `proseModelClass: "opus" | "sonnet" | "mini"`。Writer/Reviser 必须在同 class 路由；跨 class 切换需 `--allow-style-class-mixing` 显式 override ✅
- **Composer 注入 style spec**：把 baseline 指标渲染成 prompt 段塞 Writer system message ✅
- **Few-shot 锚定**：Composer 从最近 3 章 prose 抽 2-3 段作为 in-context anchor ✅
- **既有 Comparator 兜底**：保留，drift event 仍 emit，阈值按 class 调整 ✅

**依赖**：J（capability tag 通过 SubagentClient 流转）；与 E 强相关。

**预估**：~400 行代码 + ~12 测试。

**实施细节**：landing commits `e44a9d9` + `bebe30f` + `969faa5`。三层防御齐全（class lock + style spec 注入 + few-shot 锚定）；既有 Comparator 阈值按 class 调整保留。

### H. 可见性补强 ✅ 已实施 (2026-05-22)

**问题**：LLM prompt/response 用户看不到，只有 promptHash + parsed output。spike 证明 host UI 不渲染 child session，必须自己兜。

**范围**：
- **Verbose prompt logging**：每次 LLM call 把 `{ messages, response, route, generatedBy, eventId }` 写到 `.swarm/chapters/NNNN/llm-prompts/<eventId>.json`（默认开，config 可关）✅
- **per-tool trace summary**：每个 muses_* 工具的 output 末尾附 "本次 LLM 调用：agent=X model=Y tokens=Z duration=Wms id=<eventId>" ✅
- **muses_status 加强**：返回里加 "last LLM call" + "book cumulative tokens/cost" ✅
- **Router decision trace**：路由决策写 decisions.jsonl 单独事件类 ✅
- **Token cumulator**：per-book + per-chapter 累计，写 `.swarm/cost.json` ✅
- **Silent-failure detection**：tokens.input === 0 && tokens.output === 0 && empty parts → 自动 emit DegradationEvent ✅

**依赖**：与 L 强配对（H 落盘，L 渲染）→ L 已取消，H 落盘保持 host-agnostic（决策 #11）。

**预估**：~500 行代码 + ~20 测试。

**实施细节**：landing commits `c515557` + `0cf95ab` + `7425629`。落盘 + cumulator + silent-failure detect 齐全；UI 渲染由 Parnassus 接管，`.swarm/*.json` 保持纯文件，任何 UI / `tail -f` 都能消费。

### J. SubagentClient 抽象（**scope 调整后**） ✅ 已实施 (2026-05-22)

**问题**：当前 LLMClient 抽象不区分 semantic vs availability resolver。

**spike 后调整**：J 不再承担 visibility（spike 证明 host UI 不渲染）。J 的价值缩窄到 routing/isolation/cost-tracking。

**范围**：
- `interface SubagentClient { spawn(req: SubagentSpawnRequest): Promise<SubagentSpawnResult> }` ✅
- 三个实现：
  - `OmoSubagentClient`（OmO/OpenCode plugin runtime 内用 `client.session.create + prompt`）— deferred 到 v2，omo-adapter 暂用 StandaloneSubagentClient
  - `MockSubagentClient`（测试）✅
  - `StandaloneSubagentClient`（脱 host：直接调 LLMClient.chat，wrap 成 spawn 形状）✅
- BaseAgent 从 `LLMClient.chat` 切到 `SubagentClient.spawn` ✅
- 老 LLMClient 接口暂时保留（StandaloneSubagentClient 内部用），后续可删 ✅
- 把 child session id 写进 LlmCallEvent（H 子项目能查证）✅

**依赖**：spike 已完成。

**预估**：~400 行代码 + ~15 测试。

**实施细节**：landing commits `4b9e130` + `77f4eea` + `aa3c34c`（task #38/#39/#40 三步落地）。Interface + Standalone + Mock 实装，BaseAgent + AuditorAgent 已切走；OmoSubagentClient 延后到 Parnassus / OpenCode runtime 实测后再做。

### L. ~~muses-watch TUI~~ (CANCELLED — superseded by Parnassus GUI)

> **2026-05-21 决定**：用户判断目标群体（中文网文作者）不使用终端，TUI 透明
> 性承诺等于交付给一个不会用它的人群。L 设计稿（v1 + v2 + v3）完整保留在
> 下方仅作未来"terminal-only 用户死磕"的复活路径，**不再推进**。Parnassus
> （desktop GUI，集成进 fanfande_studio 或独立桌面应用）取代它作为 primary
> visibility layer。L 的核心技术发现（psmux 在 Windows 设 `$TMUX` 并 ship
> `tmux.exe` alias，因此 TmuxSpawner 自动覆盖 Windows）保留在文档作技术
> reference。

**问题**：H 落盘的事件流 + prompts 需要一个 user-friendly 渲染层。tmux 是首选载体。

**范围**：
- 独立小程序（Bun / Node CLI），read-only 消费 `.swarm/decisions.jsonl` 和 `.swarm/chapters/NNNN/llm-prompts/*.json`
- TUI 渲染：事件流时间线 + 折叠的 LLM call summary + 按 enter 展开看完整 prompt/response
- 自动跟踪当前正在跑的 spawn（poll `decisions.jsonl` 末尾）
- 跨 host：fanfande / 纯 CLI / web 都能跑同一个 watch（数据源是文件，不依赖 host）

**包形态决策**：**独立 npm 包 `@muses/watch`**，不塞进 omo-adapter。理由：watch
本质 read-only 消费 `.swarm/` 文件，零 OpenCode 依赖。这样 fanfande / 纯
CLI 用户也能 `pnpm add @muses/watch` 单独装。

#### Auto-spawn 设计（anti-"user 自己开" 的 elegant 修正）

**核心原则**：user 不需要知道 `muses-watch` 这个程序存在；它就出现。

**触发时机**：plugin 的 `tool.execute.before` hook 在第一次发现 `muses_*`
工具被调用时，**fire-and-forget** 一次 spawn。后续调用不重复 spawn（plugin
内 module 级 `watchSpawned` flag）。

**TMUX 检测**：`process.env.TMUX` 是否真值。tmux pane 内总是被 set（socket
path），child process 默认继承，OpenCode server 起的 plugin 看得到。

**spawn 命令**（伪代码）：

```ts
async function maybeSpawnWatcher({ bookDir, watcherConfig, shell }) {
  if (watcherConfig.auto === false || watcherConfig.layout === "none") return;
  if (!process.env.TMUX) {
    queueOneTimeHint(bookDir);  // 见下
    return;
  }
  const percent = watcherConfig.split?.percent ?? 30;
  // -d = detached（不偷焦点，user 还在 orchestrator pane 打字）
  // -h = horizontal split（右边新 pane）
  // -p = 百分比宽度
  await shell`tmux split-window -d -h -p ${percent} muses-watch ${bookDir}/.swarm`;
}
```

**`-d` 是 elegance 的关键**——user 焦点不被偷走。

**非 tmux fallback**：不报错。把一次性 hint 塞到下一次 muses_ 工具的
output 末尾（用 ctx.metadata 或在工具内拼接），格式：

```
---
💡 Muses 现在没在 tmux 里。要看实时事件流，在另一个终端跑：
   muses-watch "<bookDir>/.swarm"
   （或者用 tmux 启动 OpenCode，watch pane 会自动出现。）
   配置 muses.jsonc `watcher: { auto: false }` 可关掉此提示。
```

只印一次，session 内不重复。

**Config 形态**：

```jsonc
{
  "watcher": {
    "auto": true,                  // 默认 true
    "layout": "split-right",       // "split-right" | "split-bottom" | "none"
    "split": { "percent": 30 },
    "filter": ["llm.call", "proposal.lifecycle", "audit.lifecycle"]
    // 默认 all；filter 可减少高频事件如 pipeline.transition
  }
}
```

`auto: false` 和 `layout: "none"` 都禁用 auto-spawn——两种写法是为
declarativeness（"我要 watch 但用别 layout" vs "我不要 watch"）。

**进程监督：不做**。watch 进程死掉 → tmux pane 显示退出，user 自己重启
或忽略。User 手动关 pane → 不 re-spawn。不写 watchdog。

**npm bin 注册**：`@muses/watch` 包的 `package.json`：

```json
{
  "bin": { "muses-watch": "./dist/cli/watch.js" }
}
```

`pnpm install` 后 `muses-watch` 自动在 PATH，tmux split-window 能找到。

**多项目 / 多 session 边角**：

| 场景 | v1 行为 | v2 改进 |
|---|---|---|
| 同 tmux 跑 2 个项目 | 各 spawn 各的 pane | 保持不变 |
| 同项目 2 个 OpenCode session | 各 spawn，两个 pane 重复显示 | 加 lockfile `~/.cache/muses/active-watchers/<project-hash>.pid` 去重 |
| 重启 OpenCode 但 tmux 在 | 旧 pane 还在 + 新 spawn 一个 | 同上 |
| 退出 OpenCode | watch 进程继续跑（无害） | 保持不变 |

**v1 接受重复 pane，v2 加 lockfile**——避免 over-engineering。

**依赖**：H（数据源）；与 H 一起做。

**预估**：~700 行代码（TUI 是大头，渲染 + 滚动 + 展开/折叠 + filter）+
~80 行 auto-spawn 逻辑在 omo-adapter + ~10 测试。

---

## 已退役的子项目编号

| # | 标题 | 退役原因 |
|---|---|---|
| I | Router 双层化 | 概念已并入 J（SubagentClient 内部分 semantic+availability 两层） |
| K | `muses_inspect_session` 工具 | 被 L（muses-watch）通用化覆盖 |

---

## 锁定的方向决策

1. **Per-call routing 架构保留**——semantic resolver 是 Muses 写作场景独有需求，不退化成 per-session
2. **不走 δ 架构**（Muses agent 改成 OmO subagent contribution）——代价是拆 stateful pipeline + 失去 mid-cycle 介入点，违反核心承诺
3. **β（spawn child session）+ γ（自建 verbose log + tmux watch）合并方案**——spawn 拿 routing/isolation/cost；visibility 自己做
4. **prose-producing agents（Writer + Reviser）默认锁 model class**——非 prose agents 路由自由
5. **Auditor 按 data dependency 拆 4 个 module**——不按 user intent 切（profile 是 user intent 层叠加在 module 之上）
6. **archive infra 走 move 不 delete**——decisions.jsonl 永远 append-only，chapter 文件夹 rewind 走 `.swarm/archive/rewound/<timestamp>/`
7. **包名 `@muses/omo-adapter` 建议改 `@muses/opencode-adapter`**——尚未实施
8. **muses-watch auto-spawn 是 elegance 核心**——plugin 第一次有 muses_ 工具调用时 fire-and-forget `tmux split-window -d -h`，user **不需要知道 muses-watch 存在**。非 tmux 环境一次性提示，不报错。watch 作为独立包 `@muses/watch` 发布（read-only 消费 `.swarm/`，零 OpenCode 依赖，跨 host 复用）
9. **进程监督不做**——watch 死了 user 自己重启或忽略；不写 watchdog/auto-restart
10. **Parnassus 是 primary visibility layer**——terminal TUI（子项目 L）永久放弃。`fanfande_studio` 集成路线图被提前到当前优先级。中文网文作者的工具栈是 Word / Scrivener / 起点编辑器，不是 tmux；透明承诺必须交付在 user 真用的环境里。**决策 #8 / #9 因此 superseded**（保留在文档中作为 L 复活路径的存档）
11. **H（可见性落盘）保留 host-agnostic 设计**——Parnassus 是它的主渲染层，但 `.swarm/*.json` 文件本身不绑定任何 UI；`tail -f` / `Get-Content -Wait` / 未来其他 UI 都能读
12. **Muses 9 agent → fanfande tool 映射（B 方案）**——不走 persona 映射也不走 orchestrator persona，9 个 agent 各成一个 fanfande tool。理由：omo-adapter 已经验证 "Muses agent as tool" pattern（18 tool，19/19 测试 pass），搬到 fanfande 形态 90% 是机械翻译；approval 走 fanfande 现成链路；不引入额外 LLM 决策层
13. **Pipeline 挂 `Instance.state`（跨 session 共享）**——Pipeline 状态机是 per-book 长生命周期，不绑 Session（per-conversation）。`BookId → Pipeline` map 放 Instance.state，和 omo-adapter SessionStore 同构，迁移直接
14. **Parnassus monorepo 关系：Option X 起步**——Muses 保留独立 pnpm workspace，fanfande 通过 file: 依赖或 npm 包引入。**不**在 Parnassus 启动期合并仓库；等 Parnassus 稳定后再评估 Option Y（仓库合并）
15. **OmO 适配器保留作 headless backend**——`@muses/opencode-adapter`（原 omo-adapter）Parnassus 上线后不废弃，作为 CLI / 其他 IDE 嵌入路径保留。Muses 核心包的 host-agnostic 设计本来就支持多 host
16. **Parnassus 落点 = `fanfande_studio/packages/parnassus/`**——新建 monorepo 包，不重做 fanfande 已有的 approval / EventBus / IPC / dockview 基础设施。包内子目录：`runtime/`（Pipeline ↔ Session 适配）、`agents/`（Muses agent → fanfande wrapper）、`tools/`（fanfande tool 注册）、`proposals/`（StatePatchProposal ↔ PermissionRequest.resource.body 序列化）、`events/`（Muses EventBus ↔ bus-event.ts 桥）
17. **E（Writing HIL）= A 方案：planner memo approval gate**——在现有 plan→compose→write 之间新增 planner memo 显式 approve/reject 关，保留现有 chapter-proposal approval（writer prose 后审）。**不引入** Writer 内部两 pass（压缩版→展开）——理由：planner memo 已经是"写什么"层最高 leverage 介入点;Writer 内部两 pass 在 3000 字章场景代价高收益小（user 直接读全文也才 1-2 分钟）。E 实施前 prerequisite：audit planner memo 当前 schema，若仍是 markdown 一团需先 structured 化才能在 UI 里逐 beat 编辑
18. **Bun 1.3+ 兼容性 ✅ VERIFIED**——Muses 4 个核心包（writing-contracts / writing-core / writing-agents / writing-prompts）零修改可在 Bun runtime 跑：仅用 `node:fs / path / crypto / url / os`（全部 Bun 原生支持），零 native dep，无 worker/cluster/vm/fs.watch。结论锁定 Parnassus 决策 #14 / #16 的可行性

---

## 推荐的实施顺序

按"风险低 → 解锁后续 → 复杂"排序：

1. **A**（Archive infra）——纯落盘改动，开荒最稳 ✅ **已实施 (2026-05-22)**
2. **B**（状态机解锁）——解锁 C / D / F 的前置 ✅ **已实施 (2026-05-22)**
3. **H**（可见性落盘）——核心承诺补强，host-agnostic，被 Parnassus 等 UI 复用 ✅ **已实施 (2026-05-22)**
4. **J**（SubagentClient 抽象）——routing 基建，G 的前置 ✅ **已实施 (2026-05-22)**
5. **F**（Auditor 拆分）——module 化的最大收益项 ✅ **已实施 (2026-05-22)**
6. **C + D**（人工直改 + 指令微调）——短小收益 ✅ **已实施 (2026-05-22)**
7. **G**（文风守护）——依赖 J，依赖 H 的 drift event ✅ **已实施 (2026-05-22)**
8. **E**（Writing HIL）——最深的设计问题，单独一轮 brainstorm；与 Parnassus 编辑器 UI 强配对 ✅ **已实施 (2026-05-22)**
9. **Parnassus**（GUI form factor + 集成）——平行轨道，A/H 完成后启动；form factor brainstorm 进行中（TaskList #37）

---

## 恢复 brainstorming 的入口

如果会话已 compact，新会话从这里继续时：

1. 读本文档全文，理解 A-L 范围 + 已锁决策
2. 读根目录 README（如果有）或 `O.I.md`（spike 操作手册，反映了 SubagentClient 思路演进）
3. 看 TaskList——任务 #1-26 已完成；A-L 应该作为新任务 #27+ 创建（一个子项目一个任务），状态 pending
4. 询问用户哪个子项目先 brainstorm，按推荐顺序提议
5. brainstorming-skill flow：clarify → 2-3 approaches → present design → user approves → spec doc → writing-plans

---

## 未解决的 brainstorming 议题

A-J 9 个子项目已全部落地（2026-05-22）。剩余议题集中在 Parnassus 轨道与少量延后的实施细化。

**Tier 1 — Parnassus form factor brainstorm（in_progress, TaskList #37）**：

- **Parnassus GUI v1 shell ✅ 已落地（2026-05-24，branch `feat/gui-rewrite`）**——Electron + Vite + React + TS 桌面壳子在 `packages/desktop/` 落地，UI 1:1 port 自 claude.ai/design 的 Parnassus 原型（`.parnassus-design/`）。已 wire 的 surface：composer → MockSubagentClient.spawn、EventBus → renderer 事件流、`.swarm/chapters/*` 文件列表与正文读取、`.swarm/decisions.jsonl` chokidar tail 进 Logs division、theme + window bounds 通过 electron-store 持久化。**与决策 #16（落点 `fanfande_studio/packages/parnassus/`）暂时分歧**——v1 先在 muses repo 验证 form factor，后续合并仓库时再迁移；不阻塞 fanfande 集成线
- **Parnassus P1（Foundation + single-shot full pipeline）✅ 已落地（2026-05-24，同 branch）**——把 v1 shell 从 demo 变成真正可用。新增：`OpenAILikeClient` (writing-core, OpenAI Chat Completions HTTP), `ProviderStore` (electron-store + safeStorage 加密 API key), `BookManager` (per-book Pipeline + FileSystemSnapshotStore + FileSystemArchiveStore lifecycle), 完整的 begin-chapter-full-run orchestrator (8 步状态机走完 plan→write→audit→approve, 唯一 interactive gate 是 audit 后 revise 选择), Q1 consolidation buffer-10 sliding-window, 一票 UI 组件 (SettingsModal / ProviderForm / BookPickerModal / NewBookWizard / BeginChapterButton / PipelineRunDrawer / ProviderBadge / PipelinePhaseChip / NoBookEmptyState), a11y polish 零视觉影响 (Lighthouse ≥95)。Spec: `docs/superpowers/specs/2026-05-24-parnassus-p1-design.md`; plan: `docs/superpowers/plans/2026-05-24-parnassus-p1-implementation.md`. 故意延后到 P2/P3 的：approval-gate UI、chat→planner context、slash 实操、editor save、audit report viewer、real diff division、per-agent routing UI、color-contrast token rework、multi-book switching
- **Parnassus GUI 形态**——desktop GUI / fanfande_studio 集成路线 / 编辑器 UI 形态。primary visibility layer 已锁 Parnassus（决策 #10），落点 `fanfande_studio/packages/parnassus/`（决策 #16）；form factor 细化进行中
- **E 的 planner memo 结构化形态**——v1 已上线 approval gate；memo 当前仍为 markdown，要在 Parnassus UI 里逐 beat 编辑需先 structured 化（章尾改变 / hook 账 / beat list / 关键 dialogue）。**与 Parnassus 编辑器 UI brainstorm 合并**
- **Muses agent → fanfande tool wrapper layer 形态**——每个 agent 一个 tool 文件还是 factory 模式？deferred until Parnassus Step 5
- **fanfande `register(info)` helper 时机**——做小重构还是先 spread 进 `state()`？deferred until Parnassus Step 4

**Tier 2 — 已实施子项目的 follow-up polish**：

- **J 的 OmoSubagentClient 实装**——v1 仅 Standalone + Mock 落地，OmO/OpenCode plugin runtime 实现延后到 Parnassus 实测后；当前 omo-adapter 用 StandaloneSubagentClient 代偿
- **F 的 Claude skill 包装层**——module 化已完成，profile 用直接 enum；按 Claude skill 模式 ship `skills/audit-<module>/SKILL.md` 让 orchestrator 自加载这一层 deferred

**Tier 3 — 决策已锁，等时机执行**：

- **包名 rename** `@muses/omo-adapter` → `@muses/opencode-adapter`（决策 #7 已锁）——**deferred until Parnassus 启动前**（避免单独 commit 砸 dependency 树，与 Parnassus 包结构改动一并做）
