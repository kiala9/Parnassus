# P6-2-② — Editor Prompt System（编辑器 prompt 上下文吸入）设计 spec

**Status**: draft v2（brainstorm 2026-05-30；**v2 按现有设计 mock 重新校准**——砍掉 greenfield UI 重画 + over-build，核心收敛到后端"上下文吸入"）
**Sub-project of**: P6-2 = Editor V2 + prompts 改版
**Branch target**: `feat/gui-rewrite`
**前置**: 无硬前置（P4-3 prompts 页 + editor.jsx Presets 面板已 ship）。消费方 ③（AI 改写闭环）依赖本 spec 的组装引擎。

---

## 0. 校准说明（v2 为何重写）

v1 把编辑器 prompt 的 UI 当 greenfield 重画（占位插入器 / 设定注入配置面板 / 预览），还加了 `Character.aliases`(改 pipeline) + 编辑器路由角色。**相对"NC 的形、但更简" + Parnassus 现成的 Presets mock，over-build 了。**

**v2 锚定现有设计**：
- 编辑器 prompt 的**前端早有 mock 且 ship**：`design_handoff_parnassus/design_files/editor.jsx` + README §4.4——选区工具条(B/I/U/S + Prompt) + Prompt 面板(引用 + textarea + Presets 下拉 + 发送) + Presets 分组(改长改短/改写/自定义)。提示词页 README §8.3 也现成。
- **现状真正缺的是后端**：Presets 里的 prompt 是死的（dormant），不吸任何上下文。
- → **② 的核心 = 给现有 prompt 补一层"上下文吸入"后端**（自动相关 + 组装引擎），UI 只做**最小改动**复用现有面板。其余（alias / 路由角色 / 占位插入器 / 多消息 / 参数下拉 / 富预览）一律降为**可选增强**（§11），不在 ② 核心。

---

## 1. Overview

让编辑器的 prompt **真正吸上下文**：每条 prompt 的正文里可以写命名占位（`{选区}` `{相关角色}` `{世界观}`…），调用时由 desktop main 的**组装引擎**把占位换成真实内容（选区、周边正文、相关角色档案、世界观），拼成发给 LLM 的 prompt。

取 Novelcrafter 的"形"（prompt + 上下文注入），弃其 DSL（`{#if}`/函数/`{include}`）与复杂配置。**UI 沿用现成的 Presets 面板 + 提示词页**——核心改动在后端那条看不见的"吸入"管线。

一句话：**让现有的 Presets prompt 从"死模板"变成"带着正确上下文去改这段"，且不重画 UI、不过度工程。**

---

## 2. 现状（feat/gui-rewrite tip）

### 2.1 现成的前端（v2 锚定，不重画）

- **editor.jsx / README §4.4**：选区工具条 `B I U S | ✦ Prompt`；Prompt 面板 = 引用条 + textarea(`描述你想对这段做什么…`) + `✦ Presets ▾` + 取消/发送；Presets 下拉 = 分组(改长改短: Expand/Shorten；改写: 保留原意/更书面/更口语/更紧凑/更抒情；自定义: 诚实评点/续写一段) + `Prompt Settings…`。发送按钮当前 **disabled**（等 ③）。
- **提示词页 README §8.3 / P4-3**：master-detail（Bundled/Custom 分组 + Editor Presets）+ 角色绑定 3-col + body textarea + Edit/预览 + 重置/保存 + 路径显示。
- 存盘：`<userData>/prompts/{bundled,editor-presets,custom}/*.md`（YAML frontmatter + body）。

### 2.2 缺口

- 这些 editor-preset 的 body **不吸任何上下文**——纯静态文本，发出去 LLM 看不到设定/角色/周边正文。
- 设计系统：warm-stone 暖石色，品牌珊瑚红 `#e17068`，IBM Plex Sans/Mono，项目 tokens（`--brand`/`--text-1..4`/`--color-app`…）。

### 2.3 上下文数据底座（自动相关靠它，已有）

`writing-contracts/src/state.ts` 的 `RuntimeState`（=`truth.json`，pipeline 逐章维护）已是实体级：
- `characters: Character[]` —— `{ id, name, role(protagonist/antagonist/ally/minor/mentioned), tags[], contrastDetail?, currentLocation?, currentState?, knownInfo[], unknownInfo[] }`。
- `hooks: Hook[]`、`summaries: ChapterSummary[]`（每条带 `characters[]`）、`bookBible`（storyFrame/volumeMap/roles/bookRules/rawPendingHooks 散文）。
- desktop main 已能读：`book-manager` 持 `pipeline.runtimeState()`。

---

## 3. Goals & Non-goals

**Goals（② 核心）**
1. **命名占位**：prompt body 里可写 `{选区}` `{前文}` `{后文}` `{指令}` `{前情}` `{相关角色}` `{相关钩子}` `{世界观}`，无函数/条件 DSL。
2. **组装引擎**（desktop main）：解析占位 → 拼最终 prompt。新 IPC `editor-prompt:assemble`。
3. **自动相关**（实体层）：main 名字匹配 `RuntimeState.characters`/`hooks`（默认 **name-only**），role 优先 top-K，紧凑渲染。无 embedding/LLM。
4. **两层设定**：`{相关角色}{相关钩子}` 自动相关 + `{世界观}` 全局散文（storyFrame/volumeMap/bookRules）。
5. **最小 UI 改动**：复用现成 Presets 面板 + 提示词页。body 里写占位即生效（无需额外配置面板）。
6. **内置 9 预设用占位重写**，让它们真的吸上下文。
7. **默认 system 消息**：编辑器 AI 一条 shippable 的 system（"You are an expert prose editor… 只回结果"）+ 每条 prompt body = user 消息。

**Non-goals（明确不做 / 降为可选）**
- **UI 重画**：不做占位插入器面板、不做设定注入配置面板（占位写在 body 里即可）。
- **`Character.aliases` + Reconciler 改造** → 可选增强（§11.1）。默认 name-only 匹配。
- **编辑器路由角色（RouterConfig 改）** → 可选增强（§11.2）。默认走一个固定/复用的编辑器模型。
- **`{input(...)}` 参数下拉 / 多消息 per-prompt system / 占位插入器 / 富预览(token 估算)** → 可选增强（§11.3-11.6）。
- ③ 的编辑器执行（发送/流式/落地）。② 只产组装引擎 + `:assemble`。
- 聊天角色/Provider 档案消费、pipeline agent prompt 覆盖、NC 式 DSL/embedding。

---

## 4. Locked decisions

| # | 决策 | 理由 |
|---|---|---|
| D1 | **v2 锚定现有 mock**，UI 最小改动；核心在后端吸入 | 用户："我们本来就有做类似的 mock 了"；避免 over-build |
| D2 | 命名占位（无 DSL），写在 prompt body 里即生效 | 取 NC 形、弃复杂；零额外配置 UI |
| D3 | `{设定}` 两层：实体层自动相关 + 全局散文层 | 实体离散可匹配，世界观是全局 |
| D4 | 自动相关 = main 名字匹配 `RuntimeState.characters`，**默认 name-only** | 便宜，复用已追踪实体；alias 留可选 |
| D5 | 组装在 desktop main | 重数据(RuntimeState/bookBible) 都在 main |
| D6 | 默认 system 消息（shippable）+ body=user | 质量更好，用户只编 body，不增复杂 |
| D7 | alias / 路由角色 / 占位插入器 / 参数下拉 / 富预览 = **可选增强**，不在核心 | 收敛 ②；按需再加 |

---

## 5. ②/③ 边界

```
②（本 spec）造                          ③（后续）造
─────────────────────────             ─────────────────────
prompt body 占位约定                   现成 Presets 面板的"发送"接通
组装引擎（main，解析占位）              editor-prompt:run（用②的组装器）
editor-prompt:assemble                 LLM 流式 + 结果落地(插入/替换/另开)
默认 system 消息
内置 9 预设占位重写
```

组装引擎是 ②③ 共享基建：② 用它（可选预览）；③ 用它真发送。**现成 Presets 面板/下拉/选区交互 = 已 ship，②③ 都不重画。**

---

## 6. 命名占位（写在 prompt body）

| 占位 | 解析为 | 来源 |
|---|---|---|
| `{选区}` | 选中的正文 | ③ 传入 |
| `{前文}` `{后文}` | 选区前/后周边正文（默认各 ~500 字） | main 读章节文件 |
| `{指令}` | 面板 textarea 临时输入 | ③ 传入 |
| `{前情}` | 本章前的章节摘要（storySoFar） | `RuntimeState.summaries` |
| `{相关角色}` | 自动相关角色档案 | `RuntimeState.characters` |
| `{相关钩子}` | 相关/活跃钩子 | `RuntimeState.hooks` |
| `{世界观}` | 全局世界观散文 | `bookBible` storyFrame+volumeMap+bookRules |

- 占位是否注入 = **body 里写没写它**。写了 `{相关角色}` → 跑自动相关；没写 → 不跑。**零配置 UI。**
- 未识别 `{xxx}` 原样保留。
- `{世界观}` 默认带 3 段；想细分可写 `{世界观.框架}` / `{世界观.规则}`（轻量命名子块，仍无 UI）。

---

## 7. 自动相关（实体层）

```
扫描文本 = {选区} + {前文}
对每个 character：name（默认）作子串出现在扫描文本 → 命中
按 role 优先级排序 protagonist>antagonist>ally>minor>mentioned，取前 K(默认6) + token 上限
零命中 → {相关角色} 空
```

- **默认 name-only 精确子串**（不模糊）。CN 一角多名的别名匹配 = **可选增强**（§11.1）。
- `{相关钩子}`：默认带 active status（planted..near_payoff）的钩子，top-K。
- 每条紧凑渲染（省 token）：`name · role · currentState · currentLocation` + 关键 `knownInfo`，不整条 dump。

---

## 8. 组装引擎（desktop main）

```
renderer（③/预览）发：{ promptId, bookId, chapter, 选区, 范围, 临时指令? }
   │  IPC: editor-prompt:assemble（预览/③用）
   ▼
main 组装器：
   ├─ 读 prompt（prompt-store）→ 默认 system + body(user)
   ├─ 读 RuntimeState（book-manager.pipeline.runtimeState()）
   ├─ 读周边正文（fs，章节 text.md）
   ├─ body 里每个占位 → 解析（{相关角色}→名字匹配 top-K 紧凑渲染；{世界观}→bookBible 段；{前文}→周边正文…）
   ▼
返回：{ system, user(占位已填), matchedCharacters[] }
```

- 组装器在 `desktop/main/`（如 `main/prompts/assembler.ts`），只 import `writing-contracts` 类型 + 读活 RuntimeState。**writing-core 逻辑不动**（核心不碰 alias）。
- 读章节正文复用 `fs:read-file` 的 PathEscape 校验。
- 默认模型：编辑器 AI 走一个固定/复用的模型（如复用 composer 的或 provider 默认）；接 routing 角色 = 可选（§11.2）。

---

## 9. 最小 UI 改动

**几乎不改 UI。** 现有提示词页（README §8.3）的 body textarea 里，prompt 正文直接写占位（`{选区}` 等）。Edit/预览/重置/保存 等沿用。Presets 面板（editor.jsx）沿用。

可选的小增益（**非必须**，按需取）：
- body 编辑区下方一行灰字列出可用占位（纯提示文本，非插入器）。
- 提示词页详情底部一个"预览"按钮调 `editor-prompt:assemble`（需开着书 + 样本选区）。

**不做**：占位插入菜单、设定注入勾选面板、模型槽——这些是 v1 的 over-build，砍掉。

---

## 10. 内置 9 预设占位重写

把 editor-presets 的 9 条 body 用占位重写，使其吸上下文。例（Expand）：

```
你是资深中文小说编辑。扩写下面这段，保留原意、风格、人称与时态。
{世界观}
{相关角色}
前文：{前文}
要扩写的段落：{选区}
{指令}
只输出扩写后的段落，不要解释。
```

（其余 8 条同理；"诚实评点"不带 `{世界观}` 等，按需精简。）

---

## 11. 可选增强（**不在 ② 核心，按需单独排**）

| # | 增强 | 触发条件 / 价值 | 代价 |
|---|---|---|---|
| 11.1 | `Character.aliases` + Reconciler 产别名 | CN 一角多名、name-only 漏太多时 | 改 writing-contracts schema + pipeline，跨包 |
| 11.2 | 编辑器路由角色（RouterConfig + routing 页） | 想 per-prompt 选模型、统一进 routing | 改 RouterConfig + routing 页 |
| 11.3 | `{input(...)}` 参数下拉（NC Rephrase 式） | 一条 prompt + 指令下拉顶多条预设 | prompt schema + 调用时 UI |
| 11.4 | per-prompt system 消息覆盖 | 个别 prompt 要自定义 system | prompt schema + UI |
| 11.5 | 占位插入器菜单 | 不想手敲占位 | UI |
| 11.6 | 富预览（token/成本估算 + 命中清单） | 大设定本下自觉控量 | 组装器返回估算 + UI |

→ 这些都不阻塞 ② 核心；用户验证核心价值后再按需取。

---

## 12. 数据模型 & IPC

### 12.1 prompt meta（最小扩展）

现有 `Prompt`（P4-3）：`{ id, label, kind, role?, desc?, group?, filePath, body }`。**v2 核心几乎不扩 schema**——占位写在 `body` 里即可。可选：

```ts
contextRange?: { wordsBefore?: number; wordsAfter?: number }  // {前文}/{后文} 字数；缺省 ~500
// system?: string        // 可选增强 11.4，否则用默认 system
```

### 12.2 IPC

```ts
'editor-prompt:assemble': {
  bookId: string; promptId: string; chapter: number
  selection: string; range?: { from: number; to: number }; instruction?: string
} → {
  system: string                    // 默认或 prompt 自带
  user: string                      // body，占位已填
  matchedCharacters: Array<{ id: string; name: string; role: string }>
}
// 'editor-prompt:run'（流式）归 ③
```

默认 system 文本 ship 在 main（常量），占位解析在组装器。

---

## 13. 跨包 / 触点（v2 已大幅收窄）

| 区 | ② 核心改动 |
|---|---|
| `desktop/main`（新组装器） | 解析占位 + 名字匹配 + 默认 system；读 RuntimeState/bookBible/章节正文 |
| `desktop/main` IPC + preload | `editor-prompt:assemble` + global.d.ts |
| `desktop/main` prompt-store | 9 内置预设 body 占位重写（+ 可选 `contextRange` frontmatter） |
| `desktop/renderer` 提示词页 | 极小：占位提示文本 +（可选）预览按钮 |

**核心不碰** writing-contracts / writing-agents / RouterConfig（那些是 §11 可选项）。

---

## 14. 错误处理

| 场景 | UX | 状态 |
|---|---|---|
| 预览无开着的书 | 灰显"打开书 + 选段后可预览" | idle |
| 自动相关零命中 | `{相关角色}` 空，不报错 | 正常 |
| 命中过多/超 token | role top-K 截断 | 截断 |
| body 含未知占位 | 原样保留 | 容忍 |
| RuntimeState 空（空书） | characters 空 → 相关占位空；`{世界观}` 走 bookBible | 正常退化 |

---

## 15. 测试策略

| 层 | 工具 | 覆盖 |
|---|---|---|
| 名字匹配器 | vitest | name 子串命中；role top-K；零命中；超 token 截断 |
| 组装器 | vitest + mock RuntimeState/prompt | 各占位解析；`{世界观}` 段拼接；紧凑角色渲染；未知占位保留；默认 system 注入 |
| `editor-prompt:assemble` handler | vitest + mock | happy path 返回 system/user/matched；无书→灰；路径安全 |
| 内置预设 body | vitest | 9 条含合法占位；frontmatter round-trip |
| 提示词页（最小改动） | vitest + RTL | body 占位编辑保存；（可选）预览调 IPC |
| 手动 smoke | Electron | 开书→提示词页→编辑某预设 body 含 `{相关角色}{世界观}`→（可选）预览看到组装结果含相关角色 |

---

## 16. Task 拆分（供 writing-plans）

| | 标题 | 主力 |
|---|---|---|
| T1 | 名字匹配器 + 组装器（main：占位解析/匹配/紧凑渲染/世界观拼接/默认 system）+ tests | Codex（后端 + TDD） |
| T2 | `editor-prompt:assemble` IPC + preload + global.d.ts + tests | Codex |
| T3 | 9 内置预设 body 占位重写（+ 可选 contextRange）+ tests | 我 / agy（+Opus 验） |
| T4 | 提示词页最小改动（占位提示 +（可选）预览按钮）| 我 + frontend-design |
| DRB | 跨 commit dual review | review |

依赖：T1→T2。T3/T4 轻、可并。**比 v1 少 2 个 task（无 alias 跨包、无路由角色）。**

---

## 17. Risks & open items

| # | 项 | 缓解 |
|---|---|---|
| R1 | name-only 漏别名（CN 一角多名） | 接受为 v2 限制；§11.1 alias 作增强；用户验证后再决定加不加 |
| R2 | 名字误命中（短名/常用字） | 精确子串 + role top-K；真吵再加最短长度阈值 |
| R3 | 大设定本 `{世界观}` 整段偏大 | 文档化提示；`{世界观.X}` 子块按需选；富预览(§11.6)留增强 |
| R4 | 预览需样本选区 | 用当前编辑器选区（① 开着章时）或灰显 |
| O1 | `{相关钩子}` 相关性（按角色 vs 按 status） | 默认 active status；按角色关联留增强 |

---

## 18. Out of scope（forward links）

- ③ 编辑器执行（`editor-prompt:run` 流式 + 落地）。
- §11 全部可选增强（alias / 路由角色 / 参数下拉 / per-prompt system / 占位插入器 / 富预览）。
- 聊天角色/Provider 消费、pipeline agent prompt 覆盖、NC DSL/embedding。
- 设定编辑（① 已 park 的独立后续）。

---

## 19. 实施启动

spec 批准 → `writing-plans` 产 T1–T4（+DRB）逐 commit 任务 → `executing-plans` 在 isolated worktree。Worker routing 见 §16。**v2 核心不跨 writing-* 包**（除非取 §11.1 alias 增强），实施面比 v1 窄很多。
