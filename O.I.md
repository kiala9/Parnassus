# Muses Spike #26 — Operating Instructions

**目标**：在真实 OpenCode 环境里跑通 `muses_test_spawn` 工具一次，验证
plugin 内 `client.session.create + session.prompt` 调用是否能拉起一个**子
session（child session）**，并且 UI 能展示完整的 system prompt /
user message / streamed response / token & cost。

跑通之后你**不需要写代码**——把 6 项检查清单的结果回报给我，我再继续
SubagentClient（J 子项目）的完整设计。

---

## 一句话背景：OpenCode plugin 是什么

OpenCode（OmO 的底座）通过加载 plugin 来扩展能力。一个 plugin 就是一个
导出 `PluginModule` 的 JS 模块，里面定义：

- 一组 **tools**（orchestrator Claude/GPT 能调用的函数）
- 可选的 **hooks**（`tool.execute.before` 之类，能在工具执行前后插逻辑）

`@muses/omo-adapter` 就是这种 plugin，它已经注册了 19 个 `muses_*` 工具，
其中一个就是这次要测的 `muses_test_spawn`。

---

## 0. 前置准备

确认这些已经就绪：

- [ ] **OpenCode CLI** 已安装且能在终端跑通（`opencode --version`）。
      如果没装，参考官方安装指引；OmO 用户应该已经装好。
- [ ] **Node.js 20+** 与 **pnpm**（项目用了 corepack pnpm）
- [ ] **API key**：本次 spike 至少需要一个能用的 LLM provider 凭据
      （Anthropic / OpenAI / 或你 OmO 里已经配好的任何一个）。spike 会
      让 child session 调一次模型，没 key 跑不通。
- [ ] **能进 OmO 的项目目录**：随便一个你日常用 OpenCode 的项目都行
      （不用是 Muses 的 worktree）

---

## 1. 构建 Muses

```bash
cd C:/Users/KIALA/Documents/GitMiscellaneous/inkos/.claude/worktrees/muses
corepack pnpm install
corepack pnpm build
```

构建产物落在每个包的 `dist/` 下。omo-adapter 的入口是：

```
packages/omo-adapter/dist/index.js   # 默认导出 PluginModule
```

OpenCode 加载的就是这个。

---

## 2. 选一个 OpenCode 项目作为测试场地

随便一个有 `opencode.json`（或 `opencode.jsonc`）的项目都行。如果你想新建
一个干净的：

```bash
mkdir C:/temp/muses-spike-host
cd C:/temp/muses-spike-host
# 把这个目录在 OpenCode 里打开（具体命令取决于你的 OmO/OpenCode 版本）
```

下面所有路径都基于这个**宿主项目**，不是 Muses 本身。

---

## 3. 在 `opencode.json` 里引用 Muses plugin

OpenCode 的 `plugin` 字段接受**包名**或**本地路径**。因为 Muses 还没发
npm，用本地路径最简单。

在宿主项目根目录的 `opencode.json` 里加（如果文件不存在就创建）：

```jsonc
{
  "plugin": [
    "file:///C:/Users/KIALA/Documents/GitMiscellaneous/inkos/.claude/worktrees/muses/packages/omo-adapter"
  ]
}
```

> **路径格式注意**：Windows 下用正斜杠 `/`，前面三个斜杠 `file:///`。
> 如果你的 OpenCode 版本不识别 `file://`，可以试纯路径或相对路径：
> ```jsonc
> "plugin": ["C:/Users/KIALA/Documents/GitMiscellaneous/inkos/.claude/worktrees/muses/packages/omo-adapter"]
> ```

如果 `opencode.json` 里已经有其他 plugin（比如 oh-my-openagent 本体），
直接追加到数组里：

```jsonc
{
  "plugin": [
    "@oh-my-openagent/some-existing-plugin",
    "file:///C:/Users/KIALA/Documents/GitMiscellaneous/inkos/.claude/worktrees/muses/packages/omo-adapter"
  ]
}
```

---

## 4. 给 Muses 一份最小 book 配置

Muses plugin 加载时会读 `<project>/.opencode/muses.jsonc`。spike 只用
`muses_test_spawn`，**不会真的进 chapter 流程**，所以配置可以非常简陋：

在宿主项目根创建 `.opencode/muses.jsonc`：

```jsonc
{
  // 任意字符串，本次 spike 不会真的写书状态
  "bookId": "spike-test",
  "chapterWordCount": 2000
}
```

> 不需要 `routing` 段——spike 工具用 args 里直接传入的 provider/model。

---

## 5. 启动 OpenCode session，确认 plugin 加载

打开宿主项目的 OpenCode session（具体怎么打开看你 OmO/OpenCode 的入口
习惯——TUI / IDE 扩展 / CLI 都行）。

**确认 plugin 加载成功的方式**（任选一个就够）：

- **方式 A**：让 orchestrator 列工具。在 OpenCode session 里问 Claude：
  > "List all tools whose name starts with `muses_`"
  期望看到 19 个工具，里面包含 `muses_test_spawn` 和 `muses_status`。

- **方式 B**：直接调最无副作用的 `muses_status` 看响应：
  > "Call muses_status"
  期望返回 markdown 包含 `**Book**: spike-test` 之类的字样。

如果两种方式都让 Claude 说"没这个工具"，说明 plugin 没加载——跳到末尾
**Troubleshooting** 看排错路径。

---

## 6. 调用 `muses_test_spawn`

让 orchestrator Claude 调它。你可以这样说：

> Call `muses_test_spawn` with:
> - providerID: `"anthropic"`
> - modelID: `"claude-sonnet-4"`
> - systemPrompt: `"你是一位简短回应的中文助手，回答控制在 50 字以内。"`
> - userMessage: `"用一句话夸夸我。"`
> - title: `"Muses spike #1"`

> 把 `providerID` 和 `modelID` 换成**你已经配好凭据**的那一对。常见组合：
> - `anthropic` + `claude-sonnet-4` / `claude-opus-4`
> - `openai` + `gpt-4o-mini` / `gpt-5`
> - `kkaiapi` + 任意你那边映射好的模型名
>
> 如果不确定能用什么，可以问 Claude：
> > "What providerID / modelID combinations do I have configured?"

正常的话 Claude 会调工具，工具会：
1. 在你当前 session 下**建一个 child session**（标题是 "Muses spike #1"）
2. 给那个 child 发一条消息（带显式 model + system prompt）
3. 等响应
4. 把响应解析后回填给 orchestrator，附一份 markdown 报告

返回的报告里包含：
- `**Child session**: <session id>`
- `**Model**: <provider>/<model>`
- `**Tokens**: input=N output=N reasoning=N cache.read/write=N`
- `**Cost**: $X.XXXX`
- `**Duration**: <ms>`
- `**Response**: <child 模型实际写的话>`
- 一份 6 项 checklist（就是下面 §7）

---

## 7. 验证清单（**最重要的一步**）

工具回来之后，**回 OpenCode UI 看 child session 的真实展示**。逐项核对：

### ⬜ 1. Child session 是否在 UI 里以子 panel / 树节点形式渲染？

- 期望：你能**看到** "Muses spike #1" 这个新 session 出现在某个面板里
  （subagent 列表 / session tree / 侧栏，具体看你的 OpenCode UI 版本）。
- 如果**完全看不到**——说明 child session 虽然创建成功了，但 UI 没暴露
  它。后续 SubagentClient 设计就拿不到"自动可见性"红利。

### ⬜ 2. System prompt 全文是否能展开看到？

- 期望：点开 child session 能看到 `你是一位简短回应的中文助手……` 这段。
- 如果只能看到 "system prompt: (hidden)" 或类似遮蔽——可见性需要额外
  接事件来源。

### ⬜ 3. User message 是否可见？

- 期望：能看到 `用一句话夸夸我。`
- 这一项失败的可能性很低，但要确认。

### ⬜ 4. Assistant 响应是流式还是一次性贴出？

- 期望：**逐字 / 分段出现**（流式）。
- 如果是 "等了 N 秒后整段一次性出现" —— streaming 没启用，后续 Writer 写
  长章节时用户体验会受影响。这一项决定 critique #3（写作阶段 HIL）和 H
  （可见性）能不能直接复用 host streaming。

### ⬜ 5. per-call model 是否被 host 真的尊重？

- 期望：child session info / footer 显示的是你传入的那个 `providerID/modelID`，
  **不是**你 OpenCode 主 session 用的模型。
- 检查方法：报告里 `**Model**: anthropic/claude-sonnet-4`，去 UI 里点
  开 child session 看它自己的 model footer 是否一致。
- 如果发现 UI 显示的 model **跟你传入的不一样**——说明 host 偷偷做了
  二次 resolution / override，per-call routing 走不通，G/J 设计要重做。

### ⬜ 6. `tools: {}` 是否真把 child 的工具集清空？

- 期望：child session 里 assistant 的响应**不包含任何工具调用**——只是
  纯文本 "你的逻辑真清晰" 之类。
- 检查方法：UI 里看 child session 的消息列表，没有 tool-call / tool-use
  之类的 part。
- 如果 child 偷偷调了 Read / Write / Bash 之类工具——说明 `tools: {}` 不
  是严格白名单（也许是"启用列表"而非"唯一列表"）。我们需要换一种 tool
  restriction 方式。

---

## 8. 报告回来

最简单的格式：复制下面的清单填空发我：

```
Spike #26 结果：

1. Child session 在 UI 渲染？ [是/否] —— [说明：在哪个面板看到的 / 没看到]
2. System prompt 全文可见？  [是/否] —— [说明]
3. User message 可见？        [是/否]
4. 响应是流式？               [是/否] —— [说明：逐字 / 整段贴出 / 中间有停顿]
5. per-call model 被尊重？    [是/否] —— [UI 显示的实际 model 名]
6. tools: {} 真清空了？       [是/否] —— [child 里有没有 tool-call]

报告 markdown 末尾的 token/cost/duration：
- tokens: input=__ output=__
- cost: $__
- duration: __ms

意外报错（如有）：
[贴 error 文本]
```

如果方便，**截一张 child session 在 UI 里展开的图**，胜过千言。

---

## Troubleshooting

### plugin 没加载（Claude 说找不到 muses_* 工具）

1. 确认 `corepack pnpm build` 在 muses worktree 跑通了，
   `packages/omo-adapter/dist/index.js` **存在**
2. 检查 `opencode.json` 里路径是否完全正确（Windows 反斜杠经常被吞）
3. 重启 OpenCode session（plugin 加载发生在 session 启动时）
4. 看 OpenCode 启动日志/控制台，搜 "muses-omo-adapter"。如果完全没出现，
   plugin 路径没生效；如果出现但报错，看具体错误

### plugin 加载了但 `muses_test_spawn` 不在工具列表

1. 检查 `packages/omo-adapter/dist/tools/muses-tools.js` 是否包含
   `muses_test_spawn` 字符串：
   ```bash
   grep "muses_test_spawn" packages/omo-adapter/dist/tools/muses-tools.js
   ```
2. 没有就说明 build 用了旧产物——重跑 `corepack pnpm --filter @muses/omo-adapter build`

### `muses_test_spawn` 抛 "OpencodeClient not wired"

- 说明 `PluginInput.client` 在你这个 OpenCode 版本里不是预期形状。把抛出
  的完整 stack trace 发我，需要查 SDK 版本兼容性。

### `session.create failed` / `session.prompt failed`

- 你 OpenCode session 还没准备好（少凭据 / provider 没配 / network）。
  先试着让主 session 调一次模型成功，再回来跑 spike。
- 如果普通调用能工作，spike 还失败——把 error 信息原文发我，需要看
  SDK 报错细节。

### 你传的 modelID 不被识别

- 让 Claude 列出当前可用模型：
  > "List all available providers and models in this session"
- 把可用的某个 model 名替换到 spike args 里再试

---

## spike 完成后的下一步（我这边）

拿到你 6 项的实测结果后：

- 第 1-3 项都成功 → 可见性靠 host UI 落地，不用 Muses 自建 verbose
  prompt log（H 子项目大幅缩水）
- 第 4 项流式成功 → critique #3 写作 HIL 可以直接复用 host streaming
- 第 5 项 model 被尊重 → SubagentClient 设计稳，可以放心做 J
- 第 6 项工具集清空 → worker subagent 隔离方案成立，否则要换 sandboxing

任何一项失败我们就调整设计，比 brainstorm 阶段拍脑袋准多了。
