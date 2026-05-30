# P6-2-② Editor Prompt System（上下文吸入）— Implementation Plan

> **Spec**: `docs/superpowers/specs/2026-05-30-p6-2-2-editor-prompt-system-design.md`（v2）
> **Branch target**: `feat/gui-rewrite`（worktree: `p6-2-2-prompt-system`）
> **Grounded against**: feat/gui-rewrite tip (2026-05-30 workflow grounding)
> **边界调整**: 回形针 **attach menu 移到 ③**（在 ② 里无 send 可接、是死 UI；模型二级入口唯一消费者是 ③）。② = 纯后端组装引擎 + 预设 + 提示词页最小改动 + preview。

## Overview

给现有 editor-preset prompt 补一层"上下文吸入"后端：prompt body 写命名占位（`{选区}{前文}{后文}{指令}{前情}{相关角色}{相关钩子}{世界观}`），desktop main 的组装引擎解析占位 → 拼最终 prompt（system + user）。自动相关靠 `RuntimeState.characters/hooks` 名字匹配（name-only），世界观取 `bookBible`。UI 几乎不改（占位写 body 里即生效）。

## Current State（grounding 实证）

- prompt-store：`main/prompts/prompt-store.ts` 读写 `.md`（YAML frontmatter + body），存 `<userData>/prompts/{bundled,editor-presets,custom}/`。IPC：`prompts:list/get/update/add-custom/delete`（`prompts-handlers.ts`）。`Prompt = { id, label, kind, role?, desc?, group?, filePath, body }`。**editor-presets 分组已支持**。
- `RuntimeState`（`writing-contracts/src/state.ts`，=truth.json，pipeline 逐章维护）：`characters[] { id, name, role(protagonist/antagonist/ally/minor/mentioned), tags[], contrastDetail?, currentLocation?, currentState?, knownInfo[], unknownInfo[] }`；`hooks[]`；`summaries[]`（ChapterSummary：events/stateChanges/mood，**无 outline 字段**）；`bookBible { storyFrame, volumeMap, roles, bookRules, rawPendingHooks }`。
- main 读活 RuntimeState：`book-manager` 持 `pipeline.runtimeState()`。
- 章节正文读：`fs:read-file` + `safeJoin`（路径安全）。章节身份 = 数字章号，路径 `.swarm/chapters/NNNN/text.md`。
- editor-preset 现有 9 条 body 是**死文本**（不吸上下文）。设计系统：warm-stone，brand `#e17068`，tokens `--text-1..4`/`--brand`/`--color-panel`…。
- 提示词页（P4-3）：master-detail（Bundled/Custom + Editor Presets）+ body textarea + Edit/预览 + 重置/保存 + 路径显示。

## Desired End State

editor-preset body 写 `{相关角色}{世界观}` 等占位 → 调 `editor-prompt:assemble{bookId, promptId, chapter, selection, range?, instruction?}` → main 返回 `{ system, user(占位已填), matchedCharacters[] }`：`{相关角色}` 填进当前选区/前文出现的角色紧凑档案、`{世界观}` 填 bookBible 散文、`{前文}{后文}` 填章节周边正文、`{前情}` 填 storySoFar。提示词页能看到占位提示文本 +（可选）preview 按钮看组装结果。9 内置预设全部用占位重写。

## What We're NOT Doing（降为 §11 可选增强）

`Character.aliases` + Reconciler（默认 name-only）；编辑器路由角色（RouterConfig）；`{input(...)}` 参数下拉；per-prompt system 覆盖；占位插入器菜单；富预览 token 估算。**核心不碰** writing-contracts/writing-agents/RouterConfig。③ 的执行（run/流式/落地）。回形针 attach menu（移到 ③）。

## Implementation Approach

4 个 commit + DRB。依赖：**T1 → T2；T3/T4 轻、可并**。后端组装器/匹配器/IPC（T1/T2）→ Codex TDD；预设 body 重写（T3）→ 我/agy + Opus verify；提示词页最小改动（T4）→ 我 + frontend-design。

---

## Phase T1 — 名字匹配器 + 组装引擎（main）

**主力**: Codex（后端 + TDD）
**依赖**: 无

### Changes Required
#### 1. 匹配器
**File**: `packages/desktop/main/prompts/character-matcher.ts`（NEW）
- `matchCharacters(scanText: string, characters: Character[], opts?: { topK?: number; tokenBudget?: number }): Character[]`：
  - 对每个 character：`name` 作子串出现在 `scanText`（= 选区 + 前文）→ 命中（默认 name-only 精确子串）。
  - 按 role 优先级排序 `protagonist>antagonist>ally>minor>mentioned`，取前 K（默认 6）+ token 上限截断。
  - 零命中 → `[]`。
#### 2. 组装器
**File**: `packages/desktop/main/prompts/assembler.ts`（NEW）
- `assembleEditorPrompt(input, deps): { system, user, matchedCharacters }`，`deps = { promptStore, runtimeState, readChapterText }`（依赖注入便于测试）。
- 流程：读 prompt（body）→ 默认 system 常量（除非 prompt 自带，§11.4 可选）→ 读 RuntimeState + bookBible → 读周边正文（章节 text.md，`{前文}/{后文}` 各默认 ~500 字，按 range 切）→ body 逐占位替换：
  - `{选区}`/`{指令}` ← input 传入；`{前文}/{后文}` ← 周边正文；`{前情}` ← `summaries` 拼 storySoFar；`{相关角色}` ← `matchCharacters` 紧凑渲染（`name · role · currentState · currentLocation` + 关键 knownInfo，不整条 dump）；`{相关钩子}` ← active status 钩子 top-K；`{世界观}` ← bookBible `storyFrame + volumeMap + bookRules` 拼接（`{世界观.框架}`/`{世界观.规则}` 子块按需）。
  - **未识别 `{xxx}` 原样保留**。
- **默认 system 常量**：ship 在 main（如 `DEFAULT_EDITOR_SYSTEM`，"你是资深中文小说编辑…只回结果"）。
- 只 import `writing-contracts` 类型 + 读活 RuntimeState；**不碰 writing-core 逻辑**。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] 匹配器测试：name 子串命中；role top-K 排序；零命中；超 token 截断。
- [ ] 组装器测试（mock RuntimeState/prompt）：各占位解析正确；`{世界观}` 段拼接；角色紧凑渲染；未知占位保留；默认 system 注入；空 RuntimeState 退化（角色空、世界观走 bookBible）。
**Manual**: 无

---

## Phase T2 — `editor-prompt:assemble` IPC

**主力**: Codex
**依赖**: T1

### Changes Required
#### 1. Contract
**File**: `packages/desktop/shared/ipc-contract.ts`
```ts
'editor-prompt:assemble': {
  bookId: string; promptId: string; chapter: number
  selection: string; range?: { from: number; to: number }; instruction?: string
} → {
  system: string
  user: string
  matchedCharacters: Array<{ id: string; name: string; role: string }>
}
```
#### 2. Handler / preload / global.d.ts
- **File**: `packages/desktop/main/ipc/editor-prompt-handlers.ts`（NEW）：`ipcMain.handle('editor-prompt:assemble', …)` 调 T1 组装器，注入 `book-manager` 的 RuntimeState + `readChapterText`（复用 safeJoin）。无开着的书 → 明确错误（renderer 灰显）。在 `main/index.ts` wire。
- **File**: `preload/index.ts`：`api.editorPrompt = { assemble: (req) => ipcRenderer.invoke('editor-prompt:assemble', req) }`。
- **File**: `renderer/src/types/global.d.ts`：`muses.editorPrompt.assemble(req): Promise<{system,user,matchedCharacters}>`。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] handler 测试（mock）：happy path 返回 system/user/matched；无书 → 错误；路径安全。
**Manual**: 无

---

## Phase T3 — 9 内置预设 body 占位重写

**主力**: 我 / agy（+ Opus verify，prompt 第一行 `Read GEMINI.md at project root first`）
**依赖**: 无（与 T1/T2 并；但要 T1 的占位约定定稿）

### Changes Required
**File**: editor-presets 的 9 个 `.md`（bundled，随包分发的初始 prompt 源 + `prompt-store` reset 落点）
- 把 9 条 body 用占位重写吸上下文。例（Expand）：
  ```
  你是资深中文小说编辑。扩写下面这段，保留原意、风格、人称与时态。
  {世界观}
  {相关角色}
  前文：{前文}
  要扩写的段落：{选区}
  {指令}
  只输出扩写后的段落，不要解释。
  ```
- 改长改短(Expand/Shorten)、改写(保留原意/更书面/更口语/更紧凑/更抒情)、自定义(诚实评点/续写一段)。"诚实评点"按需精简（不带 `{世界观}`）。
- 可选 frontmatter `contextRange?: { wordsBefore?, wordsAfter? }`。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test`：9 条含合法占位；frontmatter round-trip（reset 后能读回）。
**Manual**: 预设文案通顺、占位用对（Opus verify diff）。

---

## Phase T4 — 提示词页最小改动（占位提示 + 可选 preview）

**主力**: 我 + `frontend-design`
**依赖**: T2（preview 调 assemble）

### Changes Required
**File**: 提示词页组件（settings prompts page，P4-3 落点）
- body 编辑区下方一行灰字列出可用占位（纯提示文本，**非插入器**）。
- 详情底部一个"预览"按钮：开着书 + 有样本选区时调 `editor-prompt:assemble`，弹出/内联展示 `system + user`（占位已填）+ matched 角色清单。无书/无选区 → 灰显"打开书 + 选段后可预览"。
- 用真实 tokens（`--text-3` 灰字、`--color-panel`、`--border-default`、`--r-md`）。**禁 emoji 作功能图标**（用 IconSparkle/IconFileText 等）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck` + `build`
- [ ] 测试：body 占位编辑保存；preview 调 IPC（mock）渲染结果；无书灰显。
**Manual**（我截图自检）
- [ ] 开书→提示词页→编辑某预设 body 含 `{相关角色}{世界观}`→预览看到组装结果含相关角色。

---

## Phase DRB — 跨 commit dual review
Codex + Opus（读 GEMINI.md）。重点：占位解析不越权读文件（safeJoin）；name 匹配不误命中（role top-K）；空书/空 RuntimeState 优雅退化；默认 system 文案质量；提示词页不破坏 P4-3 既有功能。

## Testing Strategy
匹配器/组装器/handler 纯 vitest（mock RuntimeState/prompt）TDD；内置预设 round-trip；提示词页 RTL；Electron smoke 预览。现有 prompts 测试不回归。

## Risks
- R1 name-only 漏别名（CN 一角多名）→ 接受为 v2 限制，§11.1 alias 留增强。
- R2 短名误命中 → 精确子串 + role top-K；真吵加最短长度阈值。
- R3 大设定本 `{世界观}` 偏大 → 文档化提示 + `{世界观.X}` 子块；富预览留增强。

## Out of scope（forward links）
③ 执行（`editor-prompt:run` 流式 + 落地 + attach menu）；§11 全部可选增强；pipeline agent prompt 覆盖；设定编辑。
