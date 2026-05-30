# P6-2-① Editor Write Mode — Implementation Plan

> **Spec**: `docs/superpowers/specs/2026-05-30-p6-2-1-editor-write-mode-design.md`
> **Branch target**: `feat/gui-rewrite`（worktree: `p6-2-1-editor-write`）
> **Grounded against**: feat/gui-rewrite tip (2026-05-30 workflow grounding)

## Overview

把 P3-2 落地的**只读**章节编辑器变成一个能写、不丢字、与 pipeline 安全互斥的章节写作台。引入 CodeMirror 6 做行内编辑，新增 `fs:write-file` IPC（原子写 + 路径白名单），autosave + dirty 指示 + 自写不回弹，生成时锁定 + 外部改动重载，章节覆盖前自动快照。

## Current State（grounding 实证）

- 编辑器 = `right-sidebar/EditorDivision.tsx` 渲染只读 `MarkdownBody.tsx`（自写 tokenizer，行号 gutter）。**无 textarea / 无 onChange**。
- 选区 = `EditorSelectionOverlay.tsx` 的 `useSelectionTracker`，基于 **DOM `window.getSelection()`** + `Range.getClientRects()`，portal 到 body 画高亮 + 工具条（`EditorSelToolbar`：B/I/U/S 全 `disabled` + Prompt active）。
- tab = `hooks/use-editor-tabs.tsx`，存 `{id, relPath, title}`（无 content/dirty），debounce 200ms 持久化到 `uiState`（per-book `ui-state.json` 的 `editorTabs` slice）。
- 文件 IO = `hooks/use-files.ts` 的 `useFileContent` → `fs:read-file`。**无 `fs:write-file`。**
- IPC 四层：`shared/ipc-contract.ts`(types) → `main/ipc/*-handlers.ts`(`ipcMain.handle`) → `preload/index.ts`(`contextBridge`, 产物 **`.mjs`**) → `renderer/src/types/global.d.ts`。
- 路径安全：`fs-handlers.ts:15 safeJoin(bookRoot, relPath)` —— 拒绝绝对路径 + 词法越界 + realpath 符号链接越界；**ENOENT 容忍**（新文件 OK，写入直接复用）。`MAX_FILE_BYTES = 2 MiB`。
- 原子写现成范式：`main/sessions/bookbible-draft-store.ts:214 atomicWriteJson`（mkdir → 写 `${path}.tmp` → `renameSync`，Windows overwrite 安全）；`role-bindings-store.ts:42` 同款。**无共享 util**，各处内联。
- 章节磁盘布局：`.swarm/chapters/NNNN/text.md`（4 位补零），章节身份 = 数字章号（从 relPath 解析）。快照 store：`writing-core/src/snapshot/fs-snapshot-store.ts`。
- pipeline 信号（已存在，复用）：`pipeline:status {bookId, phase, chapter, hasPipeline, kind?}`、`event:pipeline-phase {runId, phase, chapter}`、`event:run-ended {runId, kind, terminated}`、`event:run-completed {runId, chapter, chapterPath}`、`event:chapter-saved {chapter, path}`、`event:book-files-changed`（chokidar）。
- CodeMirror 6 **未安装**。
- 全局快捷键在 `App.tsx`（Cmd/Ctrl+B/K/,/O），无 `useHotkey` hook；Ctrl-S 未占用。

## Desired End State

打开 `.swarm/chapters/NNNN/text.md` → CM6 行内编辑（粗体当场变粗、标题变大、软换行、强撤销、无行号、实时中文字数）；停笔 1.5s 或 Ctrl-S 原子写盘，dirty/保存态可见，自写不触发重载抖动；pipeline 跑该章 → 只读 + 「正在生成」条，跑完自动载新版解锁；外部改 text.md → 无未存静默重载、有未存弹保留/丢弃；pipeline 覆盖章节前 `history/` 留底一份。设定段 / `truth.json` / JSON / JSONL 仍只读。

## What We're NOT Doing

设定段/truth.json 可写；AI 改写（③）；逐 beat 编辑（④）；diff 裁决 UI；章节全版本化 + 版本浏览器；专注模式/打字机滚动；纯渲染预览切换。**真·Obsidian marker-hiding live-preview**（隐藏 `**` 标记本身）—— ① 只做 HighlightStyle 视觉加权（粗体加粗、标题放大），marker 仍可见；marker-hiding 留后续 refinement。

## Implementation Approach

5 个 commit（= 5 phase）+ 跨 commit dual review。依赖：**T1 →(T4,T5)；T3 → T4；T2 独立**。后端 FS/快照（T1/T2）→ Codex TDD；CM6 编辑台（T3）+ 编辑态接入/选区迁移（T4）+ 锁定/重载（T5）→ 我 + frontend-design，机械接线碎活可派 agy（Opus verify）。

---

## Phase T1 — `fs:write-file` IPC（原子写 + 路径/章节白名单）

**主力**: Codex（后端 FS + TDD）
**依赖**: 无

### Changes Required

#### 1. Contract types
**File**: `packages/desktop/shared/ipc-contract.ts`
新增 channel（镜像 `fs:read-file` 的 request/response 风格）：
```ts
// IpcRequest
'fs:write-file': {
  bookId: string
  relPath: string   // 必须解析进 bookRoot 内；且匹配章节正文白名单
  content: string   // 完整正文 UTF-8
}
// IpcResponse
'fs:write-file': {
  relPath: string
  bytesWritten: number
  savedAt: string   // ISO
}
```

#### 2. Handler
**File**: `packages/desktop/main/ipc/fs-handlers.ts`
- 新增 `ipcMain.handle('fs:write-file', ...)`：
  - `book = bookManager.get(req.bookId)`；缺则 throw。
  - **章节白名单**：`relPath` 必须匹配 `^\.swarm[\\/]+chapters[\\/]+\d{4}[\\/]+text\.md$`（normalize 分隔符后判定）。不匹配 → `throw new Error('NotWritable: only chapter text.md is writable')`。
  - `absPath = await safeJoin(bookRoot, relPath)`（复用现成，含 PathEscape + symlink 校验）。
  - **原子写**：抽一个 `atomicWriteText(absPath, content)`（mkdir recursive → 写 `${absPath}.tmp` UTF-8 → `renameSync`），与 `bookbible-draft-store.atomicWriteJson` 同构但写纯文本。
  - 返回 `{ relPath, bytesWritten: Buffer.byteLength(content,'utf-8'), savedAt: new Date().toISOString() }`。
- **可选清理**：若值得，把 `atomicWriteText`/`atomicWriteJson` 提到 `main/lib/atomic-write.ts` 共享 util（low-risk 重构，Codex 判断；不强制）。

#### 3. Preload
**File**: `packages/desktop/preload/index.ts`
`api.fs` 加：`writeFile: (bookId, relPath, content) => ipcRenderer.invoke('fs:write-file', { bookId, relPath, content })`。

#### 4. Renderer types
**File**: `packages/desktop/renderer/src/types/global.d.ts`
`muses.fs` 加：`writeFile(bookId: string, relPath: string, content: string): Promise<{ relPath: string; bytesWritten: number; savedAt: string }>`。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test`（新增 fs:write-file handler 测试全绿）
- [ ] `pnpm --filter @muses/desktop typecheck`
- [ ] handler 测试矩阵（vitest + tmp dir）：① 原子写成功（内容正确、无 `.tmp` 残留）；② 越界 `..` 拒写（PathEscape）；③ 符号链接越界拒写；④ 非章节路径（如 `truth.json` / `bookbible/*.md`）拒写（NotWritable）；⑤ 绝对路径拒写；⑥ 写盘失败（mock rename throw）冒泡错误且不留半截。
**Manual**
- [ ] 无

---

## Phase T2 — 章节覆盖快照（pipeline 写 text.md 前 history 留底）

**主力**: Codex
**依赖**: 无（与 T1 并行）

### Changes Required
#### 1. 定位章节写盘点
**File**: `packages/writing-core/src/snapshot/fs-snapshot-store.ts`（+ 调用方）
- Codex 先定位 pipeline 写 `chapters/NNNN/text.md` 的确切落盘函数（snapshot store 的 chapter persist 路径）。
#### 2. 覆盖前快照 hook
- 写 `text.md` 前：若目标已存在 → 复制现有内容到 `.swarm/chapters/NNNN/history/text-<timestamp>.md`（timestamp 用可注入的 clock，避免测试不确定；无 runId 时用 ISO 紧凑时间）。
- 目标不存在（首次生成）→ 不留底。
- 快照失败**不阻断**正常写（best-effort + 记日志），避免快照问题拖垮 pipeline。
- **总是留底**（不判断是否手改，主进程难可靠判断；spec §8.3 取舍）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/writing-core test`
- [ ] 测试矩阵：① 既有 text.md → 覆盖前 `history/` 有一份内容一致的快照；② 无既有文件 → 不留底；③ 快照路径格式正确（`history/text-<ts>.md`）；④ 注入 clock 使时间戳可断言；⑤ 快照写失败不抛断 pipeline 写。
**Manual**
- [ ] 跑一次该章生成，确认 `history/` 出现快照且 text.md 正常更新。

---

## Phase T3 — `CodeEditor.tsx`（CodeMirror 6 包装）

**主力**: 我 + `frontend-design`
**依赖**: 无（但 T4 依赖它）

### Changes Required
#### 1. 依赖
**File**: `packages/desktop/package.json`
新增：`codemirror`、`@codemirror/state`、`@codemirror/view`、`@codemirror/commands`、`@codemirror/language`、`@codemirror/lang-markdown`、`@codemirror/language-data`、`@lezer/highlight`。`pnpm install`。
#### 2. CodeEditor 组件
**File**: `packages/desktop/renderer/src/components/right-sidebar/CodeEditor.tsx`（NEW）
- React 包装 CM6 `EditorView`：
  - props: `{ value: string; onChange(next: string): void; readOnly?: boolean; onReady?(api: CodeEditorApi): void; onSelectionChange?(sel: { from: number; to: number; text: string } | null): void }`。
  - extensions：`markdown({ codeLanguages })`、`EditorView.lineWrapping`（软换行）、history（强撤销）、`syntaxHighlighting(HighlightStyle…)`（粗体加粗 / 斜体 / 标题按 level 放大 — warm-stone tokens 配色）、**无 lineNumbers gutter**、Ctrl-S keymap（`Mod-s` → 调 `onSave` prop，preventDefault）、B/I/U/S 命令 keymap（可选）。
  - 受控同步：外部 `value` 变化（重载）时 `dispatch` 替换 doc 但**不在用户输入回路里反向覆盖**（用 “是否来自本地输入” 守卫，防光标跳）。
  - 暴露命令式 `CodeEditorApi`（经 `onReady`）：`getSelection()`、`replaceSelection(text)`、`replaceRange(from,to,text)`、`wrapSelection(prefix,suffix)`（给 B/I/U/S 与 ③ 原地重写复用）、`focus()`、`getValue()`。
  - 中文计数：`onChange` 时算 `value.length`（按字符）上抛，由 EditorDivision meta 行显示。
- **CN IME**：CM6 原生支持 composition；smoke 重点测连续中文输入 + 撤销。
- **ErrorBoundary**：CM6 渲染异常 → 退回只读 `<pre>{value}</pre>`（T4 包 boundary）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop typecheck` + `build`
- [ ] `CodeEditor` 测试（vitest + RTL/jsdom）：渲染 value；输入触发 onChange；`wrapSelection('**','**')` 给选区加粗；无行号 gutter；readOnly 时不可编辑；命令式 API 暴露。
**Manual**（Electron smoke，我用 windows-computer-use 自检）
- [ ] `**粗**` 当场加粗、`#` 标题变大；软换行；连续中文输入 + 撤销正常；Ctrl-S 触发保存回调。

---

## Phase T4 — 编辑态接入 + autosave/dirty/自写不回弹 + 选区迁移 CM6 + B/I/U/S

**主力**: 我（机械接线碎活 → agy + Opus verify）
**依赖**: T1（写盘）、T3（CodeEditor）

### Changes Required
#### 1. `use-file-write` hook
**File**: `packages/desktop/renderer/src/hooks/use-file-write.ts`（NEW）
- `useFileWrite(bookId, relPath)` → `{ save(content): Promise<void>; saving: boolean; savedAt: string | null; error: string | null; scheduleAutosave(content): void; flush(): Promise<void> }`。
- autosave：debounce ~1500ms（沿用 use-editor-tabs 的 setTimeout/clearTimeout 风格）。
- Ctrl-S / flush：立即写。
- **自写不回弹**：写盘前记 `{ relPath, fingerprint(content) }` 入一个本编辑器自写集合；`use-chapter-lock`/外部改动监听收到 `event:book-files-changed` 命中该 relPath 且指纹一致 → 忽略该次重载（短时窗口）。
- flush on unmount / tab 切走 / app 关闭前。
#### 2. EditorDivision 编辑态
**File**: `packages/desktop/renderer/src/components/right-sidebar/EditorDivision.tsx`
- 判定：`activeTab.relPath` 匹配章节白名单（同 T1 正则）→ 编辑态用 `<CodeEditor>`；否则仍走只读 `<MarkdownBody>`。
- meta 行：实时中文字数（`content.length`）+ dirty 点（`●未保存`）+ 保存态（`保存中…`/`已保存`）。
- 接 `use-file-write`：onChange → setDirty + scheduleAutosave；Ctrl-S → flush。
- 包 CM6 ErrorBoundary。
#### 3. 选区 overlay 迁移到 CM6（②③ 地基）
**File**: `EditorSelectionOverlay.tsx`（改）
- 编辑态下，选区来源从 DOM `window.getSelection()` 切到 **CM6 选区**：用 CodeEditor `onSelectionChange` 上抛的 `{from,to,text}` + `view.coordsAtPos(from/to)` 算工具条锚点 rect。
- 只读态（非章节文件）保留现有 DOM 选区逻辑。
- 工具条 `EditorSelToolbar`：B/I/U/S 从 `disabled` 接上 → 调 CodeEditorApi.`wrapSelection`：**B=`**` / I=`*` / S=`~~` / U=`<u></u>`**（O2 决议：CN 网文 U 用 HTML `<u>` wrap）。✨Prompt 仍 `disabled`（等 ③）。
- 暴露 `{from,to,text}` 给将来的 ②③（本 commit 仅 B/I/U/S 消费，但选区数据结构按 ③ 需要的 offset 形态定型）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] `use-file-write` 测试：debounce 触发写；Ctrl-S/flush 立即；自写指纹抑制 book-files-changed；保存态流转；flush on unmount。
- [ ] EditorDivision 测试：text.md 进编辑态、设定/JSON 仍只读；dirty 指示；字数实时。
- [ ] EditorSelectionOverlay 测试：CM6 选区驱动工具条；B/I/U/S 调 wrap 命令；✨Prompt 仍禁用。
**Manual**（我截图自检）
- [ ] 编辑→停笔自动存→重开仍在；Ctrl-S；选中加粗/斜体/删除线生效；自写后无抖动重载。

---

## Phase T5 — 生成时锁定 + 外部改动重载 + 章节覆盖条

**主力**: 我 / Codex
**依赖**: T1、T4

### Changes Required
#### 1. `use-chapter-lock` hook
**File**: `packages/desktop/renderer/src/hooks/use-chapter-lock.ts`（NEW）
- 入参当前 tab 章号（从 relPath 解析）；订阅 `pipeline:status` + `event:pipeline-phase` + `event:run-ended` + `event:run-completed` + `event:chapter-saved`。
- 锁：`pipeline:status.activeRun.chapter === N` 或 `event:pipeline-phase.chapter === N` → `locked=true`。
- 解锁 + 重载：`event:run-ended` + `event:chapter-saved{chapter:N}` → 重新 `fs:read-file` 载新版 → `locked=false`。
- 锁前若该 tab 有未存手改 → 先 flush 一份（autosave 已落盘即可）。
#### 2. EditorDivision 锁定/外部改动 UI
- 锁定态：CodeEditor `readOnly` + 顶部条「正在生成第 N 章…」。
- run 异常结束（`run-ended.terminated`）→ 解锁 + 提示「生成未完成，已解锁」。
- 外部改动（`event:book-files-changed` 命中 text.md 且**非本编辑器自写**）：无未存 → 静默重载；有未存 → 顶部条「本文件被外部改动：[重载（丢弃我的）] / [保留我的]」。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] `use-chapter-lock` 测试：activeRun==该章→锁；pipeline-phase 章号匹配→锁；run-ended+chapter-saved→解锁+重载；他章不锁；terminated→解锁提示。
**Manual**（我截图自检）
- [ ] 跑该章 → 锁 + 「正在生成」→ 完成自动载新版解锁；外部改 text.md → 无未存静默重载 / 有未存弹保留-丢弃。

---

## Phase DRB — 跨 commit dual review

**主力**: review（Codex + Opus）
- Codex review 全 diff（`--sandbox workspace-write` 深度模式）+ Opus subagent review（读 GEMINI.md 设定）。
- 重点：原子写 + 路径白名单不可绕过；自写不回弹无竞态丢字；锁定信号覆盖所有写 text.md 的 run kind（兜底 `event:chapter-saved` 重载）；CM6 受控同步不光标跳；选区迁移不破坏只读态。
- 修订 → re-review → 全绿。

## Testing Strategy
后端（T1/T2）vitest + tmp dir TDD；hook（use-file-write / use-chapter-lock）vitest + jsdom + mock `window.muses`；组件（CodeEditor / EditorDivision / EditorSelectionOverlay）vitest + RTL；最后 Electron 手动 smoke（我用 windows-computer-use 自检，覆盖 CN IME / autosave / 锁定 / 外部改动 / 快照）。全程现有测试不回归。

## Risks
- **R1 CM6 真·live-preview 体量**：① 收敛到 HighlightStyle 视觉加权（不隐藏 marker），达成 mock 意图；marker-hiding 留后续。
- **R2 选区迁移波及面**：EditorSelectionOverlay 双模式（编辑态 CM6 / 只读态 DOM），测试两路。
- **R3 自写不回弹竞态**：指纹 + 短时窗口；最坏多一次无害静默重载。
- **R4 章节写盘点定位**（T2）：Codex 实现时定位，spec 不锁死。
- **R5 锁定信号粒度**：兜底用 `event:chapter-saved` 触发重载（即便没锁住也不丢，autosave + 覆盖快照兜底）。

## Out of scope（forward links）
设定编辑（park）；③ AI 改写；④ beat 编辑；diff 裁决；版本浏览器；专注模式；marker-hiding live-preview。
