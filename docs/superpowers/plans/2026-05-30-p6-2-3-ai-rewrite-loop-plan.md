# P6-2-③ AI 改写闭环 — Implementation Plan

> **Spec**: `docs/superpowers/specs/2026-05-30-p6-2-3-ai-rewrite-loop-design.md`
> **Branch target**: `feat/gui-rewrite`（worktree: `p6-2-3-rewrite-loop`）
> **硬前置**: ①（写入 API + CM6 选区 {from,to}）+ ②（`editor-prompt:assemble` 组装器）**已 ship+merge**。
> **Grounded against**: feat/gui-rewrite tip (2026-05-30 workflow grounding)
> **边界调整**: 回形针 **attach menu 从 ② 移入本 plan**（T5，与发送接通同属 EditorPromptPanel 通电）。

## Overview

点亮编辑器里一直 disabled 的"发送"。选区 + 挑 prompt（经回形针 attach menu 挂上下文 + 选模型）+ 发送 → 按 prompt 的 `dispatch` 两条路：**rewrite** → 编辑器内原地重写（删选区→逐字流式→accept/retry/reject）；**compose** → 送当前 canvas composer + editor attach。复用 chat 流式/abort（抽可复用 helper）。

## Current State（grounding 实证）

- 发送底座：`session.appendMessage(sessionId, text, metadata)` → `session-handlers.ts:125 runStreamingChatTurn`（建 pending user+assistant msg → `runtime.stream(req, {onTextDelta})` → 广播 `event:chat-streaming {sessionId,messageId,kind,delta}` + `event:chat-streaming-done {sessionId,messageId,ok,error}`）。
- abort：`activeStreams: Map<sessionId, AbortController>`；`stopChat(sessionId)` → `controller.abort()`；`pi-runner` `throwIfAborted(signal)` 多点检查；catch AbortError 广播 `done{ok:false,error:'aborted'}`；finally `activeStreams.delete`。
- 可复用原语：`runtime.stream({ agent, stage, bookId, messages, route:{matched,provider,model,temperature}, signal, reasoningEffort }, { onTextDelta, onThinkingDelta })`（`writing-core/agent-runtime.ts` → `pi-runner.ts`）。**不耦合 session**；耦合（pending msg + broadcast）在 `runStreamingChatTurn`。
- 模型 override：`metadata.modelOverride = 'providerId::modelSlug'`，`resolveModelOverride()`（session-handlers.ts:311）解析、stale 静默回退 active provider defaultModel。
- `ChatMessageMetadata = { modelOverride?, reasoningLevel? }`（`shared/session.ts`）—— **附件不随消息发**（Composer `attached: {id,text}[]` 本地态 + `QuoteAttach` chip，未串进 appendMessage）。
- UI：`EditorPromptPanel.tsx`（props `{selectedText, anchorRect, paneRect, onClose, onOpenSettings}`，PresetsMenu 子菜单，**发送 disabled**）；`EditorSelToolbar`（① 后选区来自 CM6 `{from,to,text}`）；可复用菜单原语 `composer-menus/ChipMenu + CmItem + CmSection`、`ModelMenu {models,selectedKey,defaultKey,onSelect}`；图标全齐（IconPaperclip/ArrowUp/Square/Sparkle/Check/Retry/X）；`QuoteAttach {text,onRemove}`。
- ① 提供：`CodeEditorApi`（`replaceRange/replaceSelection/wrapSelection`，单撤销单元）+ CM6 选区 `{from,to}`。② 提供：`editor-prompt:assemble`。
- 真实 tokens：`--color-panel`/`--text-1..4`/`--border-default`/`--shadow-lg`/`--r-md`/`--t-base`；overlay z-index 1000-1002 范式。

## Desired End State

选段→挑 rewrite 类预设→发送：面板收起、Prompt 按钮变 spinner+停止键，main 组装(②)+流式，renderer 收首 delta 删原选区、逐字插入（用 ① 写入 API，整体单撤销单元），done 弹 `accept/retry/reject`；停止→保留部分/还原。选 compose 类→送当前 canvas 线带 editor attach（chip 显示"来自编辑器·第N章选段"），composer 正常流式回答。回形针 attach menu 挂上下文占位 + 二级选模型（per-invocation）。pipeline 锁该章时发送禁用；一次一个原地改写。

## What We're NOT Doing

② 组装/① 写入本体；编辑器路由角色（② §11）；diff 式逐句 accept（只整段 replace + 撤销还原）；多并发/批量改写；compose 结果自动回插编辑器（用户用既有 AddToDialogue 自理）；④ beat 编辑。

## Implementation Approach

5 个 commit + DRB。依赖：**T1 → T2 →(T4,T5)；T3 半独立**。流式 helper/IPC/附件（T1/T2/T3）→ Codex TDD（T1 动共享 `session-handlers`，抽前后 chat 测试必须全绿）；原地重写 overlay（T4）+ attach menu/发送接通/in-flight（T5）→ 我 + frontend-design（机械接线 → agy + Opus verify）。

---

## Phase T1 — 抽可复用流式 helper（chat 不回归）

**主力**: Codex
**依赖**: 无

### Changes Required
**File**: `packages/desktop/main/ipc/session-handlers.ts`（+ 可能新 `main/ipc/streaming-turn.ts`）
- 从 `runStreamingChatTurn` 抽 `runStreamingTurn(request, { onTextDelta, onThinkingDelta?, signal }): Promise<{ ok: boolean; error?: string; text: string }>`：建/管 AbortController（由调用方传 signal 或内部建）、调 `runtime.stream`、聚合文本、统一 abort/error 语义。**不碰 session 持久化、不广播**。
- `runStreamingChatTurn` 重构为薄包装：建 pending msg → 调 `runStreamingTurn`（onTextDelta 里广播 `event:chat-streaming` + 累积进 assistant msg）→ done 广播。**行为对齐，chat 测试零回归**。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test`：**全部既有 chat/session 测试绿（零回归，硬门）**。
- [ ] `runStreamingTurn` 单测：onTextDelta 逐 delta；signal abort 抛/返回 aborted；error 传播；text 聚合。
**Manual**: 无

---

## Phase T2 — `editor-prompt:run`/`stop` + `event:editor-stream(-done)`

**主力**: Codex
**依赖**: T1、②（assemble）

### Changes Required
#### 1. Contract
**File**: `packages/desktop/shared/ipc-contract.ts`
```ts
'editor-prompt:run': {
  bookId: string; chapter: number; promptId: string
  selection: string; range?: { from: number; to: number }
  instruction?: string; attach?: string[]; modelOverride?: string
} → { streamId: string }
'editor-prompt:stop': { streamId: string } → void
// RendererEvents
'event:editor-stream':      { streamId: string; delta: string }
'event:editor-stream-done': { streamId: string; ok: boolean; error?: string }
```
#### 2. Handler / preload / global.d.ts
- **File**: `main/ipc/editor-prompt-handlers.ts`（接 ② T2 同文件）：`editor-prompt:run` = 调 ② 组装器 → `runStreamingTurn`（T1）→ 逐 delta 广播 `event:editor-stream{streamId,delta}` → done 广播 `event:editor-stream-done`。`activeEditorStreams: Map<streamId, AbortController>`（**一次一个**，D8：已有进行中则拒新 run）。`editor-prompt:stop` → abort 对应 streamId。`modelOverride` 经 `resolveModelOverride`。streamId 生成（注入 counter/clock 便于测试）。
- **File**: `preload/index.ts`：`api.editorPrompt.run / .stop`；`api.events.onEditorStream / onEditorStreamDone`。
- **File**: `global.d.ts`：镜像。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] handler 测试（mock runtime/组装）：run = 组装→stream→广播 delta→done；activeEditorStreams 单条（第二 run 被拒）；stop→abort 广播 aborted；modelOverride 解析。
**Manual**: 无

---

## Phase T3 — Path B 附件（`session:append-message` 带 EditorAttach）

**主力**: Codex / 我
**依赖**: 无（半独立）

### Changes Required
#### 1. Contract / 类型
**File**: `packages/desktop/shared/session.ts` + `shared/ipc-contract.ts`
```ts
interface EditorAttach {
  kind: 'editor'; selection: string; context: string   // ② 组装的上下文
  bookId: string; chapter: number; range?: { from: number; to: number }; promptLabel?: string
}
// ChatMessageMetadata += attachments?: EditorAttach[]
// session:append-message metadata 透传 attachments
```
#### 2. 折进上下文 + chip
- **File**: `session-handlers.ts`：`appendMessage` 读 `metadata.attachments` → 折进 LLM 上下文（作为引用块附在 user 消息；格式与 ② 组装一致）。旧版无 attachments → 优雅降级空。
- **File**: `renderer/.../canvas/Composer.tsx` + `QuoteAttach.tsx`：渲染 editor-attach chip（复用 QuoteAttach 风格，标"来自编辑器·第N章选段"）；随消息发送（接上现有 `attached` 本地态 → 进 metadata.attachments）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] 测试：appendMessage 带 editorAttach round-trip；折进上下文；旧契约降级；chip 渲染。
**Manual**: 无

---

## Phase T4 — `use-editor-rewrite` 状态机 + `EditorRewriteOverlay`（原地流式写回）

**主力**: 我 + `frontend-design`
**依赖**: T2、①（CodeEditorApi）

### Changes Required
#### 1. 状态机 hook
**File**: `renderer/src/hooks/use-editor-rewrite.ts`（NEW）
- `useEditorRewrite({ editorApi, bookId, chapter })` → `{ state, start(params), accept(), retry(), reject(), stop() }`，`state ∈ idle|streaming|done|error`。
- `start`：调 `editor-prompt:run` 拿 streamId；订阅 `event:editor-stream` —— **首 delta 才删原选区**（`editorApi.replaceRange(from,to,'')`，失败保护），后续 delta 逐字 `editorApi.replaceRange(cursor,cursor,delta)`（整段作**单撤销单元**）。
- `done(ok)` → state=done 弹 toolbar；`accept` 留下；`reject` → `editorApi` 撤销一步还原；`retry` → 重开面板预填原指令/挂载/模型再 generate（D5）。
- `stop` → `editor-prompt:stop` → 已吐部分弹 [保留部分]/[还原]。
#### 2. Overlay 组件
**File**: `renderer/.../right-sidebar/EditorRewriteOverlay.tsx`（NEW）
- 改写段附近浮 `accept/retry/reject` toolbar（IconCheck/IconRetry/IconX），warm-stone tokens（`--color-panel`/`--shadow-lg`/`--r-md`），portal + 跟随选区 rect（复用 EditorSelectionOverlay 定位范式）。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck`
- [ ] `use-editor-rewrite` 测试：send→首delta删原文→逐字插入→done弹toolbar；accept/retry/reject；stop 半截保留/还原；首delta前出错不删原文。
**Manual**（我截图自检）
- [ ] 扩写→原地删+流式吐字→accept 留 / reject 还原（Ctrl-Z 一步）/ retry 改后重跑；停止半截保留/还原。

---

## Phase T5 — attach menu + 发送接通（按 dispatch）+ in-flight 态

**主力**: 我（机械接线 → agy + Opus verify）
**依赖**: T2/T3/T4、②（assemble）

### Changes Required
#### 1. dispatch meta
**File**: editor-preset frontmatter + 读取处
- `dispatch?: 'rewrite' | 'compose'`（缺省按 group/label 推断：改写组→rewrite，评点/续写→compose，兜底 rewrite）。
#### 2. 回形针 attach menu
**File**: `renderer/.../right-sidebar/EditorPromptPanel.tsx` + 新 `EditorAttachMenu.tsx`
- Prompt 面板动作行（Presets 与 取消 之间）加**裸回形针图标**（IconPaperclip，无 tint/frame）。
- 点开 attach menu（复用 `ChipMenu`/`CmItem` 范式）：挂 `{前情}/{相关角色}/{相关钩子}/{世界观}` 开关（`{前文}/{后文}` 默认带；preset 可带默认挂载）+ **模型二级入口**（点开嵌 `ModelMenu`，选 per-invocation `modelOverride='providerId::modelSlug'`）。
#### 3. 发送接通 + in-flight
- 发送按 active prompt.dispatch 走 A（`use-editor-rewrite.start`）或 B（组装 editor attach → `appendMessage(当前会话, text, {modelOverride, attachments:[editorAttach]})`，送当前 canvas 线，**不新开会话**）。
- in-flight：发送后 Prompt 面板收起；选区工具条 Prompt 按钮变暗（主体→spinner，chevron→停止键 IconSquare）；停止键 abort。
- **并发/锁**：该章被 ① 生成锁锁住 → 发送禁用 + 提示"本章正在生成"；原地改写进行中 → 再次发送禁用。

### Success Criteria
**Automated**
- [ ] `pnpm --filter @muses/desktop test` + `typecheck` + `build`
- [ ] 测试：dispatch 路由（rewrite→A / compose→B）；in-flight 面板收起 + 按钮 spinner+停止键；停止触发 stop；attach menu 挂载 + 模型选择进 run/append 参数；锁住章发送禁用。
**Manual**（我截图自检，Electron）
- [ ] 选段→扩写→原地改写全程；诚实评点→composer 出现 editor attach + 流式回答；attach menu 选模型生效；本章生成时发送禁用。

---

## Phase DRB — 跨 commit dual review
Codex + Opus（读 GEMINI.md）。重点：T1 抽 helper chat 零回归；原地写回与 ① autosave/光标/撤销不打架（单撤销单元、半截 abort 不留脏）；attachments 折进上下文格式与 ② 一致；activeEditorStreams 单条不泄漏；锁/并发禁用正确。

## Testing Strategy
helper/handler/状态机/dispatch/附件 vitest TDD（mock runtime/组装/editorApi）；in-flight + attach menu RTL；Electron smoke 全链路（我截图自检）。**T1 硬门：chat 测试零回归。**

## Risks
- R1 原地写回 × ① autosave/光标/撤销 → 单撤销单元；smoke 重点测撤销/还原；半截 abort 不留脏。
- R2 抽 helper 回归 chat → T1 先保 chat 测试全绿再抽，行为对齐。
- R3 editor attach 折进格式（系统块 vs 用户块）→ 与 ② 组装一致，作引用块附 user 消息。
- O1 retry 是否留上次对比 → 默认不留（reject 还原后 retry 重跑）。
- O2 旧 prompt 无 dispatch → 按 group/label 推断，兜底 rewrite。

## Out of scope（forward links）
① 写入本体、② 组装本体；编辑器路由角色；diff 逐句 accept；批量/并发改写；compose 结果自动回插；④ beat 编辑。
