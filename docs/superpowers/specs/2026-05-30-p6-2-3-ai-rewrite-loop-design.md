# P6-2-③ — AI 改写闭环（Editor Prompt 执行 / 呈现）设计 spec

**Status**: draft（brainstorm 2026-05-30，待用户 review）
**Sub-project of**: P6-2 = Editor V2 + prompts 改版
**Branch target**: `feat/gui-rewrite`
**硬前置**: **①（编辑器可写）+ ②（编辑器 prompt 上下文吸入）**。③ 在 ①② ship 后做（原地"删+流式写回"靠 ① 写入；prompt 组装靠 ② 的 `editor-prompt:assemble`/run + attach menu）。

---

## 0. P6-2 全景（本 spec 在哪）

| | sub-project | 一句话 | 状态 |
|---|---|---|---|
| ① | 编辑器可写 | 只读 editor → 真能写章节 | spec 待 review |
| ② | 编辑器 prompt 上下文吸入 | prompt 吸设定/角色/正文（命名占位 + 组装引擎）| spec v2 待 review |
| **③（本 spec）** | AI 改写闭环 | 选区→挑 prompt→发送→流式→落地（两条 dispatch） | 本 spec |
| ④ | 逐 beat 大纲编辑 | planner 备忘结构化成可编辑节拍 | 待 |

③ = "怎么跑"：把 ② 组装好的 prompt 真正发给 LLM，流式拿回结果，并按 prompt 类型**两种方式呈现/落地**。

---

## 1. Overview

点亮编辑器里那个一直 disabled 的"发送"。用户在编辑器选一段、挑一条 prompt（可经回形针挂上下文 + 选模型）、点发送后：

- **改写类**（扩写/精简/改写）→ **编辑器内原地重写**：删掉原选区 → 逐字流式吐出新文本 → 完成弹 `accept / retry / reject`。
- **评点 / 续写 / 对话类**（诚实评点/续写一段/自定义）→ 送到**左边 canvas composer**（当前会话线）+ **editor attach**（载选区 + ② 挂的上下文，帮 agent 定位）。

一句话：**让选区 prompt 真能跑起来，改写当场原地呈现、评点续写转到对话里继续。**

---

## 2. 现状 & 底座（feat/gui-rewrite tip）

### 2.1 现有 UI（已 ship，③ 接通它）

- 选区工具条 `B I U S | ✦ Prompt ▾`；Prompt 面板 = 引用 + textarea + `✦ Presets ▾` +（②加的）回形针 attach + 取消 + **发送（当前 disabled）**。③ 把发送接通 + 加呈现层。

### 2.2 可复用底座（Explore 实读）

- **流式 + abort 现成**：chat 有 `event:chat-streaming`（逐字 delta `{ sessionId, messageId, kind, delta }`）+ `event:chat-streaming-done`；`runStreamingChatTurn`（`main/ipc/session-handlers.ts`）建 `AbortController` 存 `activeStreams`，`runtime.stream()` 的 `onTextDelta` 广播 delta；`stopChat(sessionId)` → `controller.abort()`，捕 abort 广播 `done{ ok:false, error:'aborted' }`。renderer `use-session.ts` 累积 `streamingSegmentsByMsgId`。
- **composer 附件机制现成但未串发送**：`QuoteAttach.tsx`（`{id,text}` chip）+ `AddToDialoguePopup.tsx`（`parnassus:open-side-chat` 事件）。`Composer.tsx` 有 `attached` 本地态，但 `session.appendMessage(sessionId, text, metadata)` 的 metadata 只有 `{modelOverride?, reasoningLevel?}`——**附件不随消息发出**。
- **无 ad-hoc LLM helper**：LLM 全走 `appendMessage → runStreamingChatTurn → runtime.stream`。
- **模型 override 格式**：`providerId::modelSlug`，`resolveModelOverride()` 解析、stale 静默回退。

### 2.3 ② / ① 提供

- ②：`editor-prompt:assemble`（组装预览）+ 组装器（解析占位/自动相关）+ **回形针 attach menu**（挂上下文 + 模型二级入口）。③ 加 `editor-prompt:run`（组装 + 流式）。
- ①：编辑器写入能力（删/插/原子写）+ 撤销。原地重写靠它落地。

---

## 3. Goals & Non-goals

**Goals**
1. **接通发送**：编辑器 Prompt 面板发送 → `editor-prompt:run`（组装(②) + 流式）。
2. **两条 dispatch**（按 prompt 的 dispatch 模式）：A 编辑器原地重写 / B 送 composer + editor attach。
3. **Path A 原地重写呈现**：删原选区 → 逐字流式 → 完成弹 `accept/retry/reject`。
4. **in-flight 态**：发送后 Prompt 面板收起；选区工具条 Prompt 按钮变暗，主体位→spinner，chevron 位→停止键。
5. **停止**：停止键 abort 流式（复用 `activeStreams` 模式）。
6. **retry = tweak 后重跑**（重开面板可改指令/挂载/模型再 generate）。
7. **Path B editor attach**：扩消息发送加 attachments，载选区 + ② 上下文；送当前 canvas 线。
8. **模型**：attach menu 二级入口选，传 `modelOverride`。
9. **并发**：尊重 ① 生成锁 + 一次一个原地改写。
10. **可复用流式 helper**：从 `runStreamingChatTurn` 抽出，供 chat + editor 共用。

**Non-goals**
- ② 的组装/自动相关/attach menu 本体（②做）；① 的写入本体（①做）。
- 编辑器路由角色（② §11 可选）；模型在 attach menu 选即可。
- diff 式 accept（只做整段 replace + 撤销还原，不做逐句 diff 审）。
- 多个并发原地改写、批量改写。
- Path B 在 composer 里的"把结果回插编辑器"自动化（用户在 composer 自行处理/复用既有 AddToDialogue）。

---

## 4. Locked decisions（brainstorm 拍板）

| # | 决策 | 来源 |
|---|---|---|
| D1 | 两条 dispatch：改写类→原地重写 / 评点·续写·对话→composer+editor attach | 用户 |
| D2 | dispatch 模式 = 每条 prompt 的属性 | 用户 |
| D3 | Path A 呈现 = 删原选区→逐字流式→`accept/retry/reject` | 用户（对齐 NC） |
| D4 | in-flight：面板收起 + Prompt 按钮暗 + 主体 spinner + chevron 停止键 | 用户 |
| D5 | retry = tweak 后重跑（重开面板可改再 generate） | 用户 |
| D6 | to-composer = 当前 canvas 线 + editor attach（不新开会话） | 用户 |
| D7 | 模型 = attach menu 回形针的二级入口选（per-invocation） | 用户 |
| D8 | 并发 = 尊重 ① 生成锁 + 一次一个原地改写 | 用户 |
| D9 | 流式 + abort 复用 chat 现成机制（抽可复用 helper） | grounding |

---

## 5. dispatch 模式（每条 prompt 一个属性）

```
prompt.dispatch: 'rewrite' | 'compose'
  rewrite → Path A 编辑器原地重写（扩写/精简/改写…）
  compose → Path B 送 composer + editor attach（诚实评点/续写一段/自定义对话）
```

- 存在 editor-preset 的 meta（frontmatter，见 §10）。内置预设固定（扩写/精简/改写=rewrite；诚实评点/续写=compose）；自定义 prompt 由用户选。
- 面板"发送"按 active prompt 的 dispatch 走 A 或 B。

---

## 6. Path A — 编辑器原地重写

### 6.1 流程

```
[发送] active prompt.dispatch == 'rewrite'
  │  前置：该章未被 ① 生成锁锁住（否则发送禁用 + 提示"本章正在生成")
  ▼
Prompt 面板收起；选区工具条 Prompt 按钮变暗（主体→spinner，chevron→停止键）
  ▼
editor-prompt:run{ bookId, chapter, promptId, 选区, 范围, 指令?, 挂载[], modelOverride? }
  ├─ main：组装(②) → runtime.stream(reuse helper) → 逐 delta 广播 event:editor-stream
  ▼
renderer 收到首个 delta → 删掉原选区文本 → 后续 delta 逐字插入（流式吐字）
  ▼
event:editor-stream-done(ok)
  ▼
弹 accept / retry / reject toolbar（在改写段附近）
  ├─ accept → 留下新文本（结束）
  ├─ retry  → 重开 Prompt 面板，预填原指令/挂载/模型，可改后再 generate（D5）
  └─ reject → 撤销还原原选区文本（① 撤销一步）
  │
停止键（in-flight 任意时刻）→ abort 流式 → 已吐出的部分：弹 [保留部分] / [还原]
```

### 6.2 关键点

- **删 + 流式写回靠 ①**：renderer 用 ① 的编辑器写入 API 删选区、逐字插入。整个改写作为**一个撤销单元**（reject / Ctrl-Z 一步还原）。
- **首 delta 才删**：避免发了空响应却已删原文（失败保护）；首 delta 到达再删原选区。
- **abort 半截**：停止后保留已吐出的部分文本 + 弹保留/还原，不强行回滚。

---

## 7. Path B — 送 composer + editor attach

### 7.1 流程

```
[发送] active prompt.dispatch == 'compose'
  ▼
组装 editor attach = { 选区文本, 组装上下文(②：相关角色/世界观/前情…), 源(bookId/chapter/range), promptLabel }
  ▼
session.appendMessage(当前会话, 用户文本=prompt+指令, metadata{ modelOverride?, attachments:[editorAttach] })
  ├─ 扩 session:append-message 契约带 attachments
  ▼
composer 正常流式回合（runStreamingChatTurn）：把 editor attach 折进 LLM 上下文
  ▼
回答在 canvas 当前线流式呈现（现成）。用户在对话里继续（评点讨论 / 把续写结果用既有 AddToDialogue 处理）
```

### 7.2 关键点

- **当前 canvas 线**（D6），不新开会话——评点/续写接着现有对话上下文聊。
- **editor attach 显示**：composer 里渲染一个 editor-attach chip（复用 `QuoteAttach` 风格，标"来自编辑器 · 第N章选段"）。
- **契约扩展**：`session:append-message` + `ChatMessage` 加 `attachments`（最小：editor attach kind）。`event:composer-context`（现 unused）可顺势接上，但非必须。
- Path B 不做"结果自动回插编辑器"（out of scope）；用户在对话侧自理。

---

## 8. 模型选择（attach menu 二级入口）

- 回形针 attach menu（② 元素）加一个**"模型"二级项**：点开列可用模型（复用 routing/provider 目录），选中即本次 invocation 的 `modelOverride`（`providerId::modelSlug`）。
- 缺省（未选）→ 回退 canvas 当前会话模型（`resolveModelOverride` 既有回退）。
- Path A 经 `editor-prompt:run` 的 `modelOverride` 字段；Path B 经 `appendMessage` metadata 的 `modelOverride`（现成）。

---

## 9. 架构

### 9.1 改动 / 新增

```
packages/desktop/
  shared/ipc-contract.ts   — +editor-prompt:run（流式触发）; +event:editor-stream / -done;
                              扩 session:append-message metadata.attachments; ChatMessage.attachments
  main/
    ipc/editor-prompt-handlers.ts — NEW：editor-prompt:run = 组装(②) + 复用流式 helper + activeEditorStreams + abort
    ipc/session-handlers.ts       — 抽出可复用 runStreamingTurn helper（chat + editor 共用）；appendMessage 读 attachments 折进上下文
    ipc/editor-prompt-handlers.ts — editor-prompt:stop（abort 编辑器流）
  preload/index.ts         — +editorPrompt.run / .stop / events.onEditorStream(-Done)
  renderer/src/
    components/right-sidebar/
      EditorPromptPanel.tsx       — 发送接通（按 dispatch 走 A/B）；in-flight 态（面板收起）
      EditorSelToolbar.tsx        — in-flight：Prompt 按钮暗 + spinner + 停止键
      EditorRewriteOverlay.tsx    — NEW：原地流式写回 + accept/retry/reject toolbar（用 ① 写入 API）
    components/canvas/
      Composer.tsx / QuoteAttach.tsx — editor-attach chip 渲染 + 随消息发送
    hooks/
      use-editor-rewrite.ts       — NEW：Path A 状态机（send/stream/accept/retry/reject/stop）
```

### 9.2 复用流式 helper

从 `runStreamingChatTurn` 抽 `runStreamingTurn(request, { onTextDelta, signal })`：chat 与 editor 共用；editor 版 delta 广播 `event:editor-stream`（scoped 到编辑器，不写 session 消息），abort 用独立 `activeEditorStreams`（一次一个，D8）。

---

## 10. 数据模型 & IPC

### 10.1 prompt meta（+dispatch）

editor-preset frontmatter 加：
```ts
dispatch?: 'rewrite' | 'compose'   // 缺省按 group 推断或 'rewrite'
```

### 10.2 IPC

```ts
'editor-prompt:run': {
  bookId: string; chapter: number; promptId: string
  selection: string; range?: { from: number; to: number }
  instruction?: string; attach?: string[]; modelOverride?: string
} → { streamId: string }            // 流式，结果走 event
'editor-prompt:stop': { streamId: string } → void

// 事件
'event:editor-stream':      { streamId: string; delta: string }
'event:editor-stream-done': { streamId: string; ok: boolean; error?: string }

// 扩展（Path B）
'session:append-message' metadata += { attachments?: EditorAttach[] }
interface EditorAttach {
  kind: 'editor'; selection: string; context: string   // ② 组装的上下文
  bookId: string; chapter: number; range?: { from: number; to: number }; promptLabel?: string
}
```

---

## 11. 并发 & 与 ① 生成锁

- pipeline 正写第 N 章 → ① 锁该章只读 → 该章**发送禁用**（Prompt 按钮提示"本章正在生成"）。其余章/无 run 时正常。
- **一次一个原地改写**（`activeEditorStreams` 单条）：改写进行中，再次发送禁用或排队（取禁用，简单）。
- Path B（送 composer）不受章锁影响（不动正文），可随时。

---

## 12. 错误处理

| 场景 | UX | 状态 |
|---|---|---|
| 空响应 / 首 delta 前出错 | 不删原文，提示"生成失败" | 原文完好 |
| 流中途出错 | `done{ok:false}` → 弹 [保留部分]/[还原] | 半截可裁 |
| 用户停止 | abort → 同上 [保留部分]/[还原] | 半截可裁 |
| 改写中切走 tab / 关 app | 中止流 + 按"还原"处理（不留半截脏数据） | 原文完好 |
| 该章被 ① 锁 | 发送禁用 + 提示 | — |
| Path B 附件契约旧版 | 优雅降级（attachments 缺省空） | 兼容 |
| modelOverride stale | `resolveModelOverride` 回退会话模型 | 可用 |

---

## 13. 测试策略

| 层 | 工具 | 覆盖 |
|---|---|---|
| 复用流式 helper | vitest | chat/editor 共用；onTextDelta；abort via signal |
| `editor-prompt:run` handler | vitest + mock runtime/组装 | 组装→stream→广播 delta→done；activeEditorStreams 单条；stop→abort |
| use-editor-rewrite 状态机 | vitest | send→首delta删原文→逐字插入→done弹toolbar；accept/retry/reject；stop半截 |
| dispatch 路由 | vitest | rewrite→Path A；compose→Path B |
| Path B 附件 | vitest | appendMessage 带 editorAttach；契约 round-trip；折进上下文 |
| in-flight UI | RTL | 面板收起；Prompt 按钮 spinner+停止键；停止触发 stop |
| 与 ① 锁 | vitest | 锁住章发送禁用 |
| 手动 smoke | Electron | 选段→扩写→原地删+流式吐字→accept 留 / reject 还原 / retry 改后重跑；停止半截；诚实评点→composer 出现 editor attach + 流式回答；attach menu 选模型生效 |

---

## 14. Task 拆分（供 writing-plans）

| | 标题 | 主力 |
|---|---|---|
| T1 | 抽可复用流式 helper（chat 不回归）+ tests | Codex |
| T2 | `editor-prompt:run`/`stop` + `event:editor-stream(-done)` + activeEditorStreams + preload + tests | Codex |
| T3 | Path B：`session:append-message` 加 attachments（EditorAttach）+ 折进上下文 + composer chip + tests | Codex/我 |
| T4 | use-editor-rewrite 状态机 + EditorRewriteOverlay（原地流式写回，用 ① 写入 API）+ accept/retry/reject | 我 + frontend-design |
| T5 | EditorPromptPanel 发送接通(按 dispatch) + in-flight 态(面板收起 + 按钮 spinner+停止键) | 我（agy 接线 + Opus 验） |
| DRB | 跨 commit dual review | review |

依赖：T1→T2→(T4,T5)；T3 半独立。**硬依赖 ①（写入 API）+ ②（组装/attach menu）已 ship。**

---

## 15. Risks & open items

| # | 项 | 缓解 |
|---|---|---|
| R1 | 原地流式写回与 ① autosave/光标/撤销交互 | T4 用 ① 写入 API + 单撤销单元；smoke 重点测撤销/还原；半截 abort 不留脏 |
| R2 | 抽流式 helper 不能回归 chat | T1 先保 chat 测试全绿再抽；helper 行为对齐 |
| R3 | editor attach 折进 LLM 上下文的格式（系统块 vs 用户块） | 与 ② 组装格式一致；attach 作为引用块附在用户消息 |
| R4 | compose 续写结果回编辑器 | out of scope；用户用既有 AddToDialogue 处理；未来增强 |
| O1 | retry 是否保留上次结果对比 | 默认不留（reject 还原后 retry 重跑）；对比留增强 |
| O2 | dispatch 缺省推断（旧 prompt 无 dispatch 字段） | 按 group/label 推断（改写组→rewrite，评点/续写→compose），缺省 rewrite |

---

## 16. Out of scope（forward links）

- ① 写入本体、② 组装/attach menu 本体。
- 编辑器路由角色（② §11）。
- diff 式逐句 accept、批量/并发改写。
- compose 结果自动回插编辑器。
- 逐 beat 编辑（④）。

---

## 17. 实施启动

**必须 ①② 先 ship。** spec 批准 → `writing-plans` 产 T1–T5（+DRB）→ `executing-plans` 在 isolated worktree。Worker routing 见 §14。注意 T1 动 `session-handlers` 共享路径——抽 helper 前后 chat 测试必须全绿。
