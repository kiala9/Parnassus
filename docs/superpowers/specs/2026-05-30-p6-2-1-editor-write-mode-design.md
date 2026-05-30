# P6-2-① — Editor Write Mode（章节写作台）设计 spec

**Status**: draft（brainstorm 2026-05-30，待用户 review）
**Sub-project of**: P6-2 = Editor V2 + prompts 改版
**Branch target**: `feat/gui-rewrite`
**前置**: 无（P3-2 只读编辑器 + chokidar 文件监听已 ship；本 spec 在其上加写）

---

## 0. P6-2 全景（本 spec 在哪）

P6-2「Editor V2 + prompts 改版」拆 4 个独立 sub-project，推荐顺序 ①→②（可穿插）→③→④：

| | sub-project | 一句话 | 依赖 |
|---|---|---|---|
| **①（本 spec）** | 编辑器可写（章节写作台） | 把只读编辑器变成真能写章节的写作台 | — 地基 |
| ② | prompts 接入 + 改版 | 让 pipeline 各 agent 读用户配的 prompt（不再写死） | 独立 |
| ③ | AI 改写闭环 | 选段→预设/指令→LLM→插入/替换/另开 | ① + 新 LLM 通道 |
| ④ | 逐 beat 大纲编辑 | planner 备忘结构化成可编辑节拍 | ①+② |

**① 的范围在 brainstorm 里收缩过两次**，最终锁定为**纯章节写作台**：
- 章节正文 `text.md` 可写；设定段 / `truth.json` / JSON / JSONL **保持只读**（不变）。
- **设定编辑 park 为后续**：后端（`pipeline:save-manual-bookbible-edit` 等）已就绪，但 Architect Workshop 当前 UI 只做初始生成、还不能编辑设定；做一个能用的设定编辑 UI 是独立后续项，不在 ①。
- AI 改写（③）、beat 编辑（④）、专注模式 均不在 ①。

---

## 1. Overview

P3-2 落地了一个**只读**的右栏编辑器：点 FilesDivision 里的章节，渲染 `text.md` 给你看；选中文字浮出工具条（B/I/U/S + ✨Prompt），但**全是禁用空壳**（"P4 启用" tooltip）。

① 把章节正文变成**正经写作台**：Obsidian 式行内实时渲染编辑、自动保存、与 pipeline 抢同一章时安全互斥。让用户能在 Parnassus 内直接大段手写/重写章节，不必切到 Cursor / 外部编辑器。

一句话：**章节正文从"只能看"变成"能舒服地写"，且永不丢字。**

---

## 2. 现状（feat/gui-rewrite tip）

- **EditorDivision.tsx** = 只读视图。`useFileContent()` 经 `fs:read-file` 读内容，`MarkdownBody` 用自写 tokenizer（行号 gutter + h1/h2/quote/p/blank + 行内粗斜体）渲染。
- **use-editor-tabs.tsx** = tab 生命周期（开/关/切），持久化到 per-book `ui-state.json` 的 `editorTabs` slice（debounce write）。tab close 逻辑 P3-2 已修。
- **选区交互**（EditorSelectionOverlay + EditorPromptPanel）= 视觉完整但功能禁用：B/I/U/S `disabled`（"行内编辑将在 P4 启用"），✨Prompt 面板能开但发送 `disabled`（"Prompt 发送将在 P4 启用·当前仅 UI 预览"）。
- **文件 IO**：只有 `fs:scan-book` + `fs:read-file`（含 `extract` 读 bookbible 段）。**无 `fs:write-file`。**
- **文件监听**：chokidar 监 `.swarm/**`，debounce 250ms 发 `event:book-files-changed`（renderer 据此重扫/刷新）。
- **pipeline 运行信号**（已存在，① 复用）：
  - `pipeline:status` → `{ bookId, phase, chapter, ... }`，`activeRun` 是"是否在跑"的权威信号。
  - `event:pipeline-phase` `{ runId, phase, chapter }` — 跑动中实时发，带正在处理的章号。
  - `event:run-ended` `{ runId, kind, terminated }` / `event:run-completed` `{ runId, chapter, chapterPath, ... }` — 跑结束。
  - `event:chapter-saved` `{ chapter, path }` — 章节写盘后发（精确的"该重载了"信号）。

---

## 3. Goals & Non-goals

**Goals**
1. 章节 `text.md` 可编辑，CodeMirror 6 行内实时渲染（Obsidian 式），软换行、强撤销、长章不卡、编辑态无行号。
2. 自动保存（停笔 debounce）+ Ctrl-S，dirty/保存态指示，原子写盘，自写不回弹。
3. 实时中文字数。
4. 选区工具条 B/I/U/S 接成 CM6 的 markdown 标记加/去；✨Prompt 入口保留但 ① 中禁用（等 ③）。
5. **生成时锁定**：pipeline 跑某章时该章编辑器只读 + "正在生成"条，跑完自动载新版解锁。
6. **外部改动重载**：外部（Cursor/Obsidian）改了同一文件 → 无未存改动静默重载，有未存改动弹保留/丢弃。
7. **章节覆盖保护**：pipeline 覆盖某章前，自动存一份当前 `text.md` 快照（可找回）。

**Non-goals（明确不做）**
- 设定段 / truth.json / JSON / JSONL 编辑 —— 保持只读（设定编辑能力 park 为后续，后端已就绪）。
- ✨Prompt → AI 改写（③）。
- 逐 beat 大纲编辑（④）。
- 全套冲突裁决 / diff 对比 UI（选了"生成时锁定"，不做 diff）。
- 章节全版本化（只做"覆盖前存一份"，不做每次写都留版本 + 版本浏览器 UI）。
- 专注模式 / 全屏 / 打字机滚动。
- "纯渲染预览"切换（CM6 行内渲染已兼任阅读）。

---

## 4. Locked decisions（brainstorm 拍板）

| # | 决策 | 理由 |
|---|---|---|
| D1 | ① = 纯章节写作台；设定/truth/JSON 只读 | 设定编辑后端已就绪但 AW UI 不能编辑 → park 为后续；① 聚焦章节、干净可 ship |
| D2 | 定位 = 正经写作台（非轻量润色） | 用户会大段手写/重写，AI 生成只是起点 |
| D3 | 编辑手感 = CodeMirror 6 行内实时渲染（Obsidian 式） | 否决纯 textarea（手感裸）、contenteditable WYSIWYG（中文 IME + markdown 往返 + 长文易 bug） |
| D4 | 编辑态去行号；实时中文字数；dirty/保存态指示 | 写小说不需要行号；写作台基本盘 |
| D5 | B/I/U/S 接上（CM6 markdown 命令）；✨Prompt ① 中禁用 | 选区工具条立刻有用；Prompt 等 ③ |
| D6 | 存盘 = debounce autosave + Ctrl-S + 原子写 + 自写不回弹 | 像 Obsidian；断电不写半截；防光标乱跳/无限重载 |
| D7 | 冲突策略 = 生成时锁定（不做 diff） | 绝不丢字、可预期、不用 diff 引擎 |
| D8 | 外部改动：无未存→静默重载；有未存→弹保留/丢弃 | 复用已有 chokidar 监听 |
| D9 | 章节覆盖保护 = 覆盖前自动存一份快照 | 章节单文件无版本历史 → 孪生"面目全非"风险；轻量兜底 |
| D10 | 引入 CodeMirror 6 依赖 | 项目当前无；read view 用 react-markdown + 自写 tokenizer |

---

## 5. 可编辑范围

| 文件类型 | ① 行为 |
|---|---|
| 章节 `text.md` | **可写**（CM6 编辑台） |
| 设定段（bookbible draft 虚拟段） | 只读（不变）；至多加"在 Architect Workshop 查看"入口 |
| `truth.json` | 只读（机器状态，手改易让连贯性追踪错乱） |
| `.json` / `.jsonl` | 只读语法高亮（不变） |

判定：tab 的 `relPath` 指向 `.swarm/chapters/<NNNN>/text.md` → 可编辑；其余走现有只读渲染。

---

## 6. 编辑手感（CodeMirror 6）

**长相（编辑态）**

```
┌─ tab: 第0005章·text.md ──────────────────────────┐
│ 第0005章 · 3,214 字 · ● 未保存        [⤓ 已保存] │  ← meta 行：字数(实时) + dirty 点 + 保存态
├──────────────────────────────────────────────────┤
│                                                  │
│  林远站在崖边，风把他的衣袖灌得鼓胀。            │  ← CM6 行内渲染：
│                                                  │     **粗** 当场变粗、# 标题变大
│  他知道，再往前一步就是万丈深渊。                │     软换行、强撤销、长章不卡、无行号
│                                                  │
│  ……                                              │
├──────────────────────────────────────────────────┤
│ [选中文字时浮出]  B  I  U  S  │  ✨ Prompt        │  ← B/I/U/S 接上；✨Prompt 禁用(等③)
└──────────────────────────────────────────────────┘
```

- **CM6 行内实时渲染**：编辑 markdown 源，但行内即时样式化（Obsidian live-preview 风）。软换行、撤销/重做、长文档性能、中文输入法（CM6 在 Obsidian 等成熟产品中 CJK 可用）。
- **无行号**：编辑态不显示行号 gutter（只读 MarkdownBody 仍可保留其行号样式，但 ① 不动只读视图）。
- **实时中文字数**：meta 行字数随输入实时更新（按字符计，复用/增强现有 meta）。
- **B/I/U/S**：选中文字时，按钮调 CM6 命令对选区加/去 markdown 标记（`**` / `*` / 下划线约定 / `~~`）。
- **✨Prompt**：入口保留可见，① 中 `disabled` + tooltip（沿用"将在后续启用"），③ 点亮。

---

## 7. 存盘模型

- **自动保存**：停止输入约 1–2s（debounce）→ 写盘。另绑 **Ctrl-S** 立即存。
- **dirty/保存态**：有未存改动 → meta 行亮 `●未保存`；写盘中 → `保存中…`；完成 → `已保存`（短暂）。
- **原子写**：走项目既有 tmp+rename 模式（同 snapshot-store / bookbible-draft-store），断电/崩溃不留半截文件。
- **自写不回弹**：我们自己写盘会触发 chokidar → `event:book-files-changed`。需标记"这次变更是本编辑器写的"并抑制该次重载，否则光标跳动 / 无限重载循环。
  - 机制候选：写盘前记下 `{relPath, 内容指纹/mtime}`；收到 `event:book-files-changed` 命中该 relPath 且指纹一致 → 忽略。

---

## 8. 冲突与安全

### 8.1 生成时锁定（D7）

```
pipeline 开始跑第 N 章
  │  (pipeline:status.activeRun.chapter == N  ∨  event:pipeline-phase{chapter:N})
  ▼
编辑器若开着第 N 章 tab：
  ├─ 若该 tab 有未存手改 → 先存一份快照（见 8.3）
  ├─ 切只读 + 顶部条「正在生成第 N 章…」
  ▼
pipeline 写完
  │  (event:chapter-saved{chapter:N}  +  event:run-ended)
  ▼
自动载入新版正文 → 解锁恢复可编辑
```

- 锁定**只针对正在被生成的那一章**；其余章/其余时间自由编辑。
- 锁定信号 = `pipeline:status`（权威 activeRun + chapter）+ `event:pipeline-phase`（实时章号）。解锁+重载 = `event:run-ended` + `event:chapter-saved`。

### 8.2 外部改动重载（D8）

```
chokidar 发 event:book-files-changed（含 text.md，且非本编辑器自写）
  ├─ 该 tab 无未存改动 → 静默重载新内容
  └─ 该 tab 有未存改动 → 弹条：
        「本文件被外部改动：[重载（丢弃我的）] / [保留我的]」
```

### 8.3 章节覆盖保护（D9）

```
pipeline 即将写第 N 章 text.md（覆盖既有内容）前
  ▼ 主进程在章节写盘路径上：
     若已存在 text.md → 复制一份到历史快照
        .swarm/chapters/<NNNN>/history/text-<时间戳或runId>.md
  ▼ 再让 pipeline 正常写 text.md
```

- 落点 + "找回" UX 为实现细节：倾向 `history/` 文件夹 + 最简恢复入口（或先靠文件系统找回）；**版本浏览器 UI 不在 ①**。
- 简化取舍：覆盖前**总是**存一份（不判断"是否手改"——主进程难可靠判断），代价是多占一点磁盘，换"绝不丢"。

---

## 9. 架构

### 9.1 数据流

**写一章**
```
你在 CM6 打字 → 停笔1-2s / Ctrl-S
  → fs:write-file{bookId, relPath, content}（原子 tmp+rename，路径安全校验）
  → 记"本次自写"指纹 → 收到 book-files-changed 命中即忽略（不回弹）
  → dirty 熄灭，显示「已保存」
```

**锁定 + 重载**：见 §8.1

**章节覆盖快照**：见 §8.3

### 9.2 组件 / 模块改动

```
packages/desktop/
  shared/ipc-contract.ts        — +fs:write-file 请求/响应类型
  main/
    ipc/fs-handlers.ts          — +fs:write-file handler（原子写 + safePath 复用 fs:read-file 的校验）
    book/（章节写盘路径）        — 覆盖前 history 快照 hook（§8.3）
  preload/index.ts              — +fs.writeFile(bookId, relPath, content)
  renderer/src/types/global.d.ts — 镜像
  renderer/src/
    components/right-sidebar/
      CodeEditor.tsx            — NEW：CodeMirror 6 React 包装（行内渲染/软换行/无行号/CN字数/B-I-U-S 命令/Ctrl-S）
      EditorDivision.tsx        — 改：编辑态接入 CodeEditor + dirty/保存态 + 锁定条 + 外部改动条；
                                   非 text.md 仍走只读 MarkdownBody
      EditorSelectionOverlay.tsx — 改：B/I/U/S 接 CM6 命令；✨Prompt 仍禁用
    hooks/
      use-file-write.ts(或扩 use-files) — NEW：保存（debounce + Ctrl-S）+ 自写指纹 + 保存态
      use-chapter-lock.ts       — NEW：订阅 pipeline:status / pipeline-phase / run-ended / chapter-saved → 锁/解锁/重载
  package.json                  — +codemirror 6 系列依赖
```

只读 `MarkdownBody` 留给 JSON/JSONL/设定段等非 markdown 只读视图；markdown 章节的"读"由 CM6 行内渲染兼任。

---

## 10. 数据模型 & IPC

```ts
// shared/ipc-contract.ts — 新增
'fs:write-file': {
  bookId: string
  relPath: string        // 必须解析进 bookRoot 内（复用 fs:read-file 的 PathEscape 校验）
  content: string        // 完整正文（UTF-8）
}
// 响应
'fs:write-file': {
  relPath: string
  bytesWritten: number
  savedAt: string        // ISO；renderer 显示「已保存」
}
```

复用的事件（无需新增）：`event:book-files-changed` / `pipeline:status` / `event:pipeline-phase` / `event:run-ended` / `event:chapter-saved`。

约束：
- `fs:write-file` 只允许写当前 open book 内、`.swarm/chapters/<NNNN>/text.md` 形态的路径（white-list 章节正文；防止把设定/truth 误写）。
- 原子写：tmp + rename。
- 写前若目标已存在且本次为 pipeline 触发（非编辑器）→ 由章节写盘路径负责快照（§8.3）；编辑器自存不触发快照（用户自己的连续编辑无需每次留底）。

---

## 11. 错误处理

| 场景 | UX | 状态 |
|---|---|---|
| `fs:write-file` 路径越界（`..`/符号链接） | 抛 PathEscape → toast「该文件不可写」 | 不写 |
| `fs:write-file` 写盘失败（磁盘满/权限） | toast「保存失败：…」+ 保留 dirty（不丢内存内容） | 未保存 |
| 编辑中 pipeline 抢同章 | 先快照 → 切只读 + 「正在生成」条 | 锁定 |
| 锁定中 run 异常结束（errored/aborted） | 收 `event:run-ended{terminated}` → 解锁，提示「生成未完成，已解锁」 | 可编辑 |
| 外部改动 + 有未存改动 | 弹「重载丢弃我的 / 保留我的」 | 待用户选 |
| tab 指向的章被删除 | 现有逻辑：内容空 → 灰显 tab | tab 保留 |
| CM6 加载/渲染异常 | ErrorBoundary → 退回只读 `<pre>` + 原文 | tab 保留 |
| autosave debounce 期间切走 tab / 关 app | 切走/关闭前 flush 一次未存写盘 | 尽量不丢 |

---

## 12. 测试策略

| 层 | 工具 | 覆盖 |
|---|---|---|
| `fs:write-file` handler | vitest + tmp dir | 原子写成功；PathEscape 拒写；非章节路径拒写；越界拒写；写盘失败传错 |
| 章节覆盖快照 | vitest + tmp dir | 覆盖前 history 留底；无既有文件时不留底；快照路径正确 |
| use-file-write hook | vitest + jsdom + mock muses | debounce 触发；Ctrl-S 立即；自写指纹抑制 book-files-changed；保存态流转；flush on unmount |
| use-chapter-lock hook | vitest | activeRun==该章→锁；pipeline-phase 章号匹配→锁；run-ended+chapter-saved→解锁+重载；他章不锁 |
| CodeEditor | vitest + RTL | 渲染内容；输入触发 onChange；B/I/U/S 命令加标记；无行号；CN 字数 |
| EditorDivision | vitest + RTL | text.md 进编辑态；设定/JSON 仍只读；dirty 指示；锁定条；外部改动条；冲突弹窗按钮 |
| EditorSelectionOverlay | vitest + RTL | B/I/U/S 接命令；✨Prompt 仍禁用 |
| 手动 smoke（Electron） | — | 开章→编辑→停笔自动存→重开仍在；Ctrl-S；跑该章时锁定+完成自动载；外部改 text.md 提示重载；覆盖前 history 有底；中文输入法连续输入正常 |

---

## 13. Task 拆分（供 writing-plans 细化）

| | 标题 | 主力（按 CLAUDE.md routing） |
|---|---|---|
| T1 | `fs:write-file` IPC（原子写 + 路径/章节白名单校验）+ preload + contract + global.d.ts + tests | Codex（后端 FS + 测试，TDD） |
| T2 | 章节覆盖快照（主进程章节写盘路径 history hook）+ tests | Codex |
| T3 | `CodeEditor.tsx`（CodeMirror 6 包装：行内渲染/软换行/无行号/CN字数/Ctrl-S/B-I-U-S 命令） | 我 + frontend-design |
| T4 | EditorDivision 编辑态接入 + use-file-write（autosave/dirty/自写不回弹）+ EditorSelectionOverlay B/I/U/S 接线 | 我（+ agy 接线类碎活，Opus verify） |
| T5 | use-chapter-lock（锁定/解锁/自动重载）+ 锁定条 + 外部改动重载条/弹窗 | 我 / Codex |
| DRB | 跨 commit dual review（Codex + Opus） | review |

依赖：T1→(T4,T5)；T3→T4；T2 独立。

---

## 14. Risks & open items

| # | 项 | 缓解 |
|---|---|---|
| R1 | CodeMirror 6 中文输入法（IME composition）边缘 case | CM6 在 Obsidian 等 CJK 重度产品验证过；smoke 重点测连续中文输入 + 撤销；如遇怪问题，退路是 textarea 源码模式（D3 备选） |
| R2 | 自写不回弹的指纹/时序竞态（写盘与 watcher 事件先后） | 指纹比对 + 短时窗口忽略；最坏情况多一次静默重载（无未存改动时无害） |
| R3 | 章节写盘路径在何处 hook 快照（pipeline 写 text.md 的确切位置） | T2 实现时定位章节 writer 落盘点；spec 不锁死位置 |
| R4 | CodeMirror 依赖体积 | desktop app 可接受；如在意可 React.lazy 懒加载 EditorDivision 重渲染部分 |
| R5 | 锁定信号粒度：`event:pipeline-phase.chapter` 是否覆盖所有会写 text.md 的 run 类型 | T5 核对 run kind 与 chapter 字段；兜底用 `event:chapter-saved` 触发重载（即便没锁住也不丢，因为 autosave 已落盘 + 覆盖前快照兜底） |
| O1 | 快照"找回"UX 深度（纯文件系统 vs 最简列表 vs 版本浏览器） | ① 倾向最简（文件系统/最简入口）；版本浏览器 UI 后续 |
| O2 | B/I/U/S 的下划线 markdown 约定（标准 markdown 无下划线语法） | T3 定：U 用 HTML `<u>` 或省略 U；与 CN 网文实际需求对齐 |

---

## 15. Out of scope（forward links）

- **设定编辑**（park；后端 `pipeline:save-manual-bookbible-edit` 等已就绪，缺可用 UI；未来独立小项）
- **AI 改写闭环**（③：✨Prompt → LLM → 插入/替换/另开 + 新 LLM 通道）
- **逐 beat 大纲编辑**（④）
- **全套冲突 diff 裁决**（保留/用新版/对比）
- **章节全版本化 + 版本浏览器 UI**（① 只做覆盖前存一份）
- **专注模式 / 打字机滚动 / 纯渲染预览切换**
- **设定段 / truth.json 可写**

---

## 16. 实施启动

spec 批准后 → `superpowers:writing-plans` 产出 T1–T5（+DRB）逐 commit 任务清单（含 verbatim 代码）→ `superpowers:executing-plans` 在 isolated worktree（`using-git-worktrees`）驱动 Codex / agy / me。Worker routing 见 §13，对齐 CLAUDE.md。
