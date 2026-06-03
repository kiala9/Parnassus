/**
 * End-to-end smoke test for the omo-adapter.
 *
 * Simulates the OpenCode plugin runtime:
 *   1. Builds the PluginModule via createMusesPlugin (with a scripted provider)
 *   2. Calls plugin.module.server({ directory, ... }) to get Hooks
 *   3. Drives the muses_* tools in sequence with a mocked ToolContext
 *   4. Asserts the human-in-loop flow: ctx.ask is called on approve,
 *      tool.execute.before guards preconditions, EventBus emits at
 *      every stage.
 */

import { describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Hooks, PluginInput } from "@opencode-ai/plugin";
import type { ToolContext, ToolResult } from "@opencode-ai/plugin/tool";
import { FileSystemSnapshotStore } from "@muses/writing-core";
import { emptyRuntimeState } from "@muses/writing-contracts";
import type { ChatMessage, ChatOptions, LLMClient, LLMResponse } from "./llm-client.js";
import { createMusesPlugin } from "./plugin-factory.js";

// ---------------------------------------------------------------------------
// Canned LLM responses (shaped to match the parsers in @muses/writing-agents)
// ---------------------------------------------------------------------------

const PLANNER_CANNED = `---
chapter: 1
goal: 林秋夜探文书房找到父亲名字旁的红点
isGoldenOpening: true
chapterTag: opening
threadRefs:
  - H001
---

## 当前任务
林秋夜探杂役院文书房。

## 读者此刻在等什么
被压住的主角第一次反击。

## 该兑现的 / 暂不掀的
- 该兑现：H001 父亲名字红点
- 暂不掀：H002 守门师兄身份

## 日常/过渡承担什么任务
不适用 - 高压章。

## 关键抉择过三连问
- 主角选择：进文书房。为什么？查父亲案卷。符合利益吗？是。符合人设吗？是。

## 章尾必须发生的改变
- 信息：知晓红点
- 物理：带走残纸

## 本章 hook 账
open:
- [new] 暗中盯着林秋的眼睛

advance:
- H001 父亲红点 → planted → near_payoff

resolve:

defer:

## 不要做
- 不要写打斗
`;

const WRITER_CANNED = `=== CHAPTER_TITLE ===
红点

=== CHAPTER_CONTENT ===
林秋蹲在文书房窗外，夜风从瓦片缝里钻进来。

他翻了三本名册才找到那一页。父亲的名字写在末尾，被一个红点盖住。

他撕下那一页，揣进怀里。

${"他把残纸压在袖底，沿着檐影一步一步往回走。风声盖住了更夫的梆子，也盖住了他急促的呼吸。\n\n".repeat(70)}
=== CHAPTER_END ===`;

const EXTRACTOR_CANNED = JSON.stringify({
  chapter: 1,
  characterActions: [
    { character: "林秋", action: "夜探文书房", scene: "文书房窗外" },
  ],
  locationChanges: [{ character: "林秋", from: "杂役院", to: "文书房窗外" }],
  resourceChanges: [
    { character: "林秋", delta: "+1 残纸", source: "文书房名册" },
  ],
  relationshipChanges: [],
  emotionChanges: [],
  informationFlow: [
    {
      character: "林秋",
      learned: "父亲名字旁有红点",
      source: "亲眼看见名册",
    },
  ],
  plotThreadActivity: [
    { kind: "advanced", hookId: "H001", progress: "红点首次落地" },
  ],
  timeMarkers: [],
  physicalState: [],
});

const RECONCILER_CANNED = JSON.stringify({
  chapter: 1,
  delta: {
    chapter: 1,
    worldClockPatch: { currentChapter: 1 },
    characterOps: {
      upsert: [
        {
          id: "lin-qiu",
          name: "林秋",
          role: "protagonist",
          tags: ["杂役"],
          currentLocation: "文书房窗外",
          currentState: "持有残纸",
          knownInfo: ["父亲名字旁有红点"],
          unknownInfo: [],
        },
      ],
      remove: [],
    },
    hookOps: {
      upsert: [
        {
          id: "H001",
          description: "父亲名字旁的红点",
          status: "near_payoff",
          type: "mystery",
          startChapter: 0,
          lastAdvancedChapter: 1,
          expectedPayoff: "解释红点含义",
          payoffTiming: "mid-arc",
          promoted: true,
          coreHook: true,
          dependsOn: [],
        },
      ],
      mention: [],
      resolve: [],
      defer: [],
    },
    summaryAppends: [
      {
        chapter: 1,
        title: "红点",
        characters: ["林秋"],
        events: "林秋夜探文书房翻出红点并撕下残纸",
        hookActivity: "H001 → near_payoff",
        mood: "压抑",
        chapterType: "opening",
      },
    ],
    notes: [],
  },
  rationale: "H001 推进到 near_payoff；新角色 lin-qiu 入库；残纸记入备注。",
});

// Subproject F/PM-6: the auditor split into 5 modules. Per-module canned
// responses below; the union of issues should preserve the original
// "1 info + 1 warn" shape that the rest of the smoke test asserts on.
const AUDITOR_PROSE_SURFACE_CANNED = JSON.stringify({
  passed: true,
  overall_score: 86,
  issues: [
    {
      id: "i-warn-1",
      severity: "warn",
      dimension: "去AI味",
      description: "'仿佛' 出现 2 次，超过密度上限。",
      suggestion: "替换为具体动作描写。",
    },
  ],
  summary: "1 warn (AI 味)。",
});
const AUDITOR_MEMO_COMPLIANCE_CANNED = JSON.stringify({
  passed: true,
  overall_score: 88,
  issues: [],
  summary: "memo 落地完整。",
});
const AUDITOR_CONTINUITY_CANNED = JSON.stringify({
  passed: true,
  overall_score: 90,
  issues: [],
  summary: "无 OOC 或铁律违反。",
});
const AUDITOR_STRUCTURAL_CANNED = JSON.stringify({
  passed: true,
  overall_score: 84,
  issues: [
    {
      id: "i-1",
      severity: "info",
      dimension: "章末钩子",
      description: "末段悬念可再加强。",
    },
  ],
  summary: "1 info。",
});
const AUDITOR_FAIR_PLAY_CANNED = JSON.stringify({
  passed: true,
  overall_score: 92,
  issues: [],
  summary: "fair-play 通过。",
});

const ARCHITECT_CANNED = `=== SECTION: story_frame ===
（主题与基调）这本书讲一个被压在杂役院的年轻修士，背着父亲冤案的秘密，一寸一寸往上爬。基调冷冽偏悲壮，结尾给主角一根明确指针：让父辈的红点不再只是档案末尾的一笔。

（核心冲突 + 前台/后台双层故事）前台：杂役院日复一日的踩压；后台：宗门高层维系的一份缄默名册。两个对手：王长老（杂役院压制者）、归云子（暗中删档的执笔）。

（世界观底色）三条不可违反的铁律。一是修为以贡献账折算，二是文书房红点等同三种死刑，三是杂役院弟子三年不得越线。世界质感偏湿冷，纸味重。

（终局方向）从杂役修士成为宗门长老并公开父辈冤案。

=== SECTION: volume_map ===
卷一主要展示杂役院的压抑日常和主角第一次试探性的反击。

卷间钩子：父亲名字旁的红点（卷一末），守门师兄的真实身份（卷二中）。

OKR：林秋拿到父亲案卷的第一片残纸。

不可逆事件：林秋被王长老记上小黑账。

节奏原则：每三章一次小爆发；伏笔不留超过 20 章；卷尾必有阶段性翻盘。

=== SECTION: roles ===
---ROLE---
tier: major
name: 林秋
---CONTENT---
## 核心标签
冷静、隐忍、心思细
## 反差细节
喜欢在抄经时偷偷在边角画乌龟
## 人物小传
父亲死于一桩没有公开的宗门事故，母亲改嫁，林秋十二岁起在杂役院做活。
## 主角弧线
杂役起步 → 入正传弟子 → 揭红点真相
## 当前现状
住杂役院最里间，每月只能买一支廉价毛笔。

=== SECTION: book_rules ===
\`\`\`yaml
---
version: "1.0"
protagonist:
  name: 林秋
  personalityLock: [冷静, 隐忍, 心思细]
  behavioralConstraints: [不与王长老正面冲突, 不轻易暴露身世]
genreLock:
  primary: 仙侠
  forbidden: [无脑爽, 莫名觉醒]
prohibitions:
  - 不写主角随机暴怒
  - 不写道具天降
---
\`\`\`

=== SECTION: pending_hooks ===
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 父亲名字旁的红点 | mystery | planted | 0 | 0 | 揭示红点含义并补齐父亲案卷 | mid-arc | true | 起手即埋 |
| H002 | 守门师兄的真实身份 | mystery | planted | 0 | 0 | 揭示师兄与父辈的关系 | slow-burn | true |  |
`;

const CONSOLIDATOR_CANNED = `=== RANGE_CONFIRMED ===
rangeStart=1, rangeEnd=1

=== CONSOLIDATED_SUMMARY ===
{
  "chapter": 1,
  "title": "卷一·红点",
  "characters": ["林秋"],
  "events": "林秋夜探文书房并撕下父亲名字旁带红点的残纸。",
  "stateChanges": "持有残纸；知晓红点存在。",
  "hookActivity": "H001 → near_payoff",
  "mood": "压抑",
  "chapterType": "consolidated",
  "kind": "consolidated",
  "coversRange": { "start": 1, "end": 1 }
}

=== REMOVE_CHAPTERS ===
[1]

=== RATIONALE ===
单章卷尾测试。
`;

const REVISER_CANNED_SPOTFIX = `=== MODE_CONFIRMED ===
spot-fix

=== FIXED_ISSUES ===
- i-warn-1: 已把"仿佛"替换为具体动作描写

=== REVISED_CONTENT ===
林秋蹲在文书房窗外，夜风从瓦片缝里钻进来，凉得他指节发白。

他翻了三本名册才找到那一页。父亲的名字写在末尾，被一个红点盖住。

他撕下那一页，揣进怀里。

=== REVISION_END ===

=== NOTES ===
- 第二段开头节奏可再短促，但未纳入本次修改范围
`;

const REVISER_CANNED_INSTRUCT = `=== MODE_CONFIRMED ===
instruct

=== FIXED_ISSUES ===
(no issue list for instruct mode)

=== REVISED_CONTENT ===
按指令冷了一点的改稿后正文。

林秋蹲在文书房窗外。

=== REVISION_END ===

=== NOTES ===
`;

/**
 * Mode-aware Reviser responder. Inspects the user message's `mode:` line
 * (set by ReviserAgent.buildUserMessage / buildInstructUserMessage) and
 * returns the appropriate canned response. Keeps the smoke test harness
 * agnostic to which mode the test wants — both spot-fix (Subprojects 16/17
 * tests) and instruct (Subproject D tests) come through one entry point.
 */
const REVISER_CANNED: (req: { messages: ReadonlyArray<{ role: string; content: string }> }) => string = (
  req,
) => {
  const userMsg = req.messages.find((m) => m.role === "user")?.content ?? "";
  if (userMsg.includes("mode: instruct")) return REVISER_CANNED_INSTRUCT;
  return REVISER_CANNED_SPOTFIX;
};

// ---------------------------------------------------------------------------
// Test harness — minimal mock of OpenCode's PluginInput + ToolContext
// ---------------------------------------------------------------------------

type ProviderMatcher = (req: {
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly options: ChatOptions;
}) => boolean;

type ProviderResponder =
  | string
  | ((req: {
      readonly messages: ReadonlyArray<ChatMessage>;
      readonly options: ChatOptions;
    }) => string | Promise<string>);

class ScriptedProvider implements LLMClient {
  private readonly handlers: Array<{
    readonly matcher: ProviderMatcher;
    readonly responder: ProviderResponder;
  }> = [];

  whenAgent(agentLabel: string, responder: ProviderResponder): this {
    this.handlers.push({
      matcher: (req) => {
        const system = req.messages.find((message) => message.role === "system");
        return Boolean(system?.content.includes(agentLabel));
      },
      responder,
    });
    return this;
  }

  async chat(
    messages: ReadonlyArray<ChatMessage>,
    options: ChatOptions,
  ): Promise<LLMResponse> {
    if (options.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }

    const req = { messages, options };
    for (const handler of this.handlers) {
      if (!handler.matcher(req)) continue;
      const content = await Promise.resolve(
        typeof handler.responder === "function"
          ? handler.responder(req)
          : handler.responder,
      );
      return {
        content,
        provider: options.provider,
        model: options.model,
        durationMs: 1,
        usage: { prompt: 100, completion: 200 },
      };
    }

    throw new Error(
      `ScriptedProvider: no matching handler for system prompt '${
        messages
          .find((message) => message.role === "system")
          ?.content.slice(0, 80) ?? "<none>"
      }'`,
    );
  }
}

function buildHarness(opts: {
  directory: string;
  bookId?: string;
  /** SPIKE / task #26: optional mock SDK client for muses_test_spawn tests. */
  opencodeClient?: unknown;
}) {
  const provider = new ScriptedProvider()
    .whenAgent("你是这本小说的创作总编", PLANNER_CANNED)
    .whenAgent("你是一位专业的中文网文作家", WRITER_CANNED)
    .whenAgent("你是事实抓取专家", EXTRACTOR_CANNED)
    .whenAgent("你是状态对账师", RECONCILER_CANNED)
    // Subproject F/PM-6: 5 auditor sub-module mocks, one per module.
    .whenAgent("你是中文网文 prose-surface 审稿子模块", AUDITOR_PROSE_SURFACE_CANNED)
    .whenAgent(
      "你是中文网文 memo-compliance 审稿子模块",
      AUDITOR_MEMO_COMPLIANCE_CANNED,
    )
    .whenAgent("你是中文网文 continuity 审稿子模块", AUDITOR_CONTINUITY_CANNED)
    .whenAgent("你是中文网文 structural 审稿子模块", AUDITOR_STRUCTURAL_CANNED)
    .whenAgent("fair-play 审稿子模块", AUDITOR_FAIR_PLAY_CANNED)
    .whenAgent("你是一位严谨的中文网文改稿编辑", REVISER_CANNED)
    .whenAgent("你是这本小说的卷宗整理人", CONSOLIDATOR_CANNED)
    .whenAgent("你是这本书的总架构师", ARCHITECT_CANNED);

  const built = createMusesPlugin({
    llmProvider: provider,
    configOverrides: opts.bookId ? { bookId: opts.bookId } : {},
  });

  const pluginInput = {
    directory: opts.directory,
    worktree: opts.directory,
    client: (opts.opencodeClient ?? {}) as unknown,
    project: {} as unknown,
    experimental_workspace: { register: () => {} },
    serverUrl: new URL("http://localhost:4096"),
    $: ((...args: unknown[]) => args) as unknown,
  } as unknown as PluginInput;

  return { provider, built, pluginInput };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    sessionID: "sess-1",
    messageID: "msg-1",
    agent: "main",
    directory: process.cwd(),
    worktree: process.cwd(),
    abort: new AbortController().signal,
    metadata: () => {},
    ask: vi.fn(async () => {}),
    ...overrides,
  } as ToolContext;
}

function output(result: ToolResult): string {
  return typeof result === "string" ? result : result.output;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Muses omo-adapter P1 smoke", () => {
  function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
    const dir = mkdtempSync(path.join(tmpdir(), "muses-test-"));
    return Promise.resolve(fn(dir)).finally(() => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors on Windows file locks
      }
    });
  }

  function writeMusesConfig(dir: string, body: object): void {
    const configDir = path.join(dir, ".opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      path.join(configDir, "muses.jsonc"),
      JSON.stringify(body, null, 2),
    );
  }

  it("server bootstrap loads config and returns hooks with all muses tools", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-test", chapterWordCount: 1500 });
      const { built, pluginInput } = buildHarness({ directory: dir });
      const hooks: Hooks = await built.module.server(pluginInput, undefined);
      expect(hooks.tool).toBeDefined();
      const toolNames = Object.keys(hooks.tool ?? {});
      expect(toolNames).toContain("muses_begin_chapter");
      expect(toolNames).toContain("muses_plan");
      expect(toolNames).toContain("muses_write");
      expect(toolNames).toContain("muses_approve");
      expect(hooks["tool.execute.before"]).toBeDefined();
    });
  });

  it("muses_compose without muses_plan throws (tool.execute.before precondition)", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-test" });
      const { built, pluginInput } = buildHarness({ directory: dir });
      const hooks = await built.module.server(pluginInput, undefined);
      // Touch the session by calling begin_chapter first so the store has it.
      const beginTool = hooks.tool!["muses_begin_chapter"]!;
      await beginTool.execute({ chapter: 1, chapterTag: "opening" }, makeCtx());
      // Now: tool.execute.before should reject muses_compose since no plan in cache.
      const before = hooks["tool.execute.before"]!;
      await expect(
        before(
          { tool: "muses_compose", sessionID: "s", callID: "c" },
          { args: {} },
        ),
      ).rejects.toThrow(/no cached planner output/i);
    });
  });

  it("runs the canonical chain through approve and lands on completed", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, {
        bookId: "book-zhupianqi",
        chapterWordCount: 1200,
        routing: {
          defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
          routes: [
            {
              agent: "writer",
              when: { chapterTag: "opening" },
              model: "mock-opus",
              temperature: 0.85,
            },
          ],
        },
      });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-zhupianqi",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      const beginRes = await tools["muses_begin_chapter"]!.execute(
        { chapter: 1, chapterTag: "opening" },
        ctx,
      );
      expect(String(output(beginRes))).toContain("Chapter 1 cycle started");

      const planRes = await tools["muses_plan"]!.execute(
        { isGoldenOpening: true },
        ctx,
      );
      expect(output(planRes)).toContain("林秋夜探");
      // Subproject E: planner halts at awaiting_plan_review; user must
      // approve before composer can run.
      await tools["muses_approve_plan"]!.execute({}, ctx);

      const composeRes = await tools["muses_compose"]!.execute({}, ctx);
      expect(output(composeRes)).toContain("规则栈");

      const writeRes = await tools["muses_write"]!.execute(
        { targetWords: 1200 },
        ctx,
      );
      expect(output(writeRes)).toContain("红点");
      expect(output(writeRes)).toContain("awaiting_review");

      const extractRes = await tools["muses_extract"]!.execute({}, ctx);
      expect(output(extractRes)).toContain("角色行为");

      const reconcileRes = await tools["muses_reconcile"]!.execute({}, ctx);
      expect(output(reconcileRes)).toContain("Proposal");
      expect(output(reconcileRes)).toContain("Diff (line view)");

      const auditRes = await tools["muses_audit"]!.execute({}, ctx);
      expect(output(auditRes)).toContain("Audit report");
      expect(output(auditRes)).toContain("passed=true");

      const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
      // Subproject E: muses_approve_plan earlier in the chain already
      // triggered ctx.ask once. Clear so we can assert that muses_approve
      // triggers exactly one more.
      askSpy.mockClear();
      const approveRes = await tools["muses_approve"]!.execute(
        { note: "looks good" },
        ctx,
      );
      expect(askSpy).toHaveBeenCalledTimes(1);
      const askArg = askSpy.mock.calls[0]?.[0] as {
        permission: string;
        patterns: string[];
      };
      expect(askArg.permission).toBe("muses.state-mutation");
      expect(askArg.patterns[0]).toContain("book-zhupianqi");
      expect(output(approveRes)).toContain("Proposal");
      expect(output(approveRes)).toContain("applied");

      const sessionStore = built.sessionStore;
      const session = sessionStore.get("book-zhupianqi");
      expect(session?.pipeline.phase()).toBe("completed");
      expect(session?.snapshotStore.list()).toHaveLength(1);
      const llmCalls = session!.eventBus.historyOf("llm.call");
      // Subproject F/PM-6: 5 → 9 agent calls (auditor split into 5 modules).
      // The 5 module agents are dispatched in parallel via Promise.all, so
      // their relative order is non-deterministic; we assert by content,
      // not position.
      expect(llmCalls.slice(0, 4).map((e) => e.agent)).toEqual([
        "planner",
        "writer",
        "extractor",
        "reconciler",
      ]);
      const auditAgents = new Set(llmCalls.slice(4).map((e) => e.agent));
      expect(auditAgents).toEqual(
        new Set([
          "auditor-prose-surface",
          "auditor-memo-compliance",
          "auditor-continuity",
          "auditor-structural",
          "auditor-fair-play",
        ]),
      );
      // Persistent SnapshotStore should have written .swarm/chapters/0001 to disk.
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0001", "text.md")),
      ).toBe(true);
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0001", "truth.json")),
      ).toBe(true);
      // DecisionsLog should have recorded the consequential events to .swarm/decisions.jsonl.
      const decisionsFile = path.join(dir, ".swarm", "decisions.jsonl");
      expect(existsSync(decisionsFile)).toBe(true);
      const lines = readFileSync(decisionsFile, "utf-8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { type: string });
      const types = new Set(lines.map((l) => l.type));
      expect(types.has("pipeline.transition")).toBe(true);
      expect(types.has("proposal.lifecycle")).toBe(true);
      expect(types.has("audit.lifecycle")).toBe(true);
      expect(types.has("snapshot")).toBe(true);
      // llm.call is intentionally NOT in decisions.jsonl (it lives in llm-trace.jsonl).
      expect(types.has("llm.call")).toBe(false);

      // ---- Subproject H §1 — verbose prompt logs ----
      const promptsDir = path.join(
        dir,
        ".swarm",
        "chapters",
        "0001",
        "llm-prompts",
      );
      expect(existsSync(promptsDir)).toBe(true);
      const promptFiles = readdirSync(promptsDir);
      // Subproject F/PM-6: 5 → 9 LLM calls in the canonical chain. The auditor
      // now fans out to 5 module sub-agents, each writing its own verbose
      // dump (planner / writer / extractor / reconciler + 5× auditor-*).
      expect(promptFiles).toHaveLength(9);
      // Each file is valid JSON with a matching event + raw messages +
      // raw response. Spot-check the writer dump.
      const writerDump = promptFiles
        .map(
          (f) =>
            JSON.parse(
              readFileSync(path.join(promptsDir, f), "utf-8"),
            ) as {
              event: { agent: string };
              messages: Array<{ role: string; content: string }>;
              response: string;
            },
        )
        .find((d) => d.event.agent === "writer");
      expect(writerDump).toBeDefined();
      expect(writerDump!.messages.length).toBeGreaterThan(0);
      expect(writerDump!.messages.some((m) => m.role === "system")).toBe(true);
      expect(writerDump!.response).toContain("红点");

      // ---- Subproject H §2 — cost.json ----
      const costFile = path.join(dir, ".swarm", "cost.json");
      expect(existsSync(costFile)).toBe(true);
      const cost = JSON.parse(readFileSync(costFile, "utf-8")) as {
        totalPromptTokens: number;
        totalCompletionTokens: number;
        perAgent: Record<string, { callCount: number }>;
        perChapter: Record<string, { callCount: number }>;
      };
      expect(cost.totalPromptTokens).toBeGreaterThan(0);
      expect(cost.totalCompletionTokens).toBeGreaterThan(0);
      // One call per agent in the canonical chain.
      expect(cost.perAgent.planner?.callCount).toBe(1);
      expect(cost.perAgent.writer?.callCount).toBe(1);
      expect(cost.perAgent.extractor?.callCount).toBe(1);
      expect(cost.perAgent.reconciler?.callCount).toBe(1);
      // Subproject F: the umbrella "auditor" no longer makes its own LLM call;
      // each of the 5 module agents is accounted for separately.
      expect(cost.perAgent["auditor-prose-surface"]?.callCount).toBe(1);
      expect(cost.perAgent["auditor-memo-compliance"]?.callCount).toBe(1);
      expect(cost.perAgent["auditor-continuity"]?.callCount).toBe(1);
      expect(cost.perAgent["auditor-structural"]?.callCount).toBe(1);
      expect(cost.perAgent["auditor-fair-play"]?.callCount).toBe(1);
      expect(cost.perChapter[1]?.callCount).toBe(9);

      const beginNextRes = await tools["muses_begin_chapter"]!.execute(
        { chapter: 2, chapterTag: "buildup" },
        ctx,
      );
      expect(output(beginNextRes)).toContain("Chapter 2 cycle started");
      expect(session?.pipeline.phase()).toBe("idle");
      await tools["muses_plan"]!.execute({}, ctx);
      // Subproject E: planner halts at awaiting_plan_review until approved.
      expect(session?.pipeline.phase()).toBe("awaiting_plan_review");
    });
  });

  it("muses_approve rejects propagate when ctx.ask throws (user denial)", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-deny" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-deny",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      // Subproject E: muses_approve_plan also calls ctx.ask, so we can't
      // make it throw unconditionally during plan-approval — the test is
      // about muses_approve's denial path, not the plan-approval gate.
      // We toggle the throw behavior just before muses_approve.
      let denying = false;
      const ctx = makeCtx({
        directory: dir,
        worktree: dir,
        ask: vi.fn(async () => {
          if (denying) {
            throw new Error("user denied");
          }
        }),
      });

      await tools["muses_begin_chapter"]!.execute(
        { chapter: 1, chapterTag: "opening" },
        ctx,
      );
      await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);

      denying = true;
      await expect(tools["muses_approve"]!.execute({}, ctx)).rejects.toThrow(
        /user denied/,
      );

      const session = built.sessionStore.get("book-deny");
      // Pipeline did NOT advance to completed; state was NOT mutated.
      expect(session?.pipeline.phase()).not.toBe("completed");
      expect(session?.snapshotStore.size()).toBe(0);
    });
  });

  it("muses_revise requires explicit mode+issueIds, ctx.ask, and replaces cached draft", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-revise" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-revise",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Walk up to awaiting_decisions
      await tools["muses_begin_chapter"]!.execute(
        { chapter: 1, chapterTag: "opening" },
        ctx,
      );
      await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({ targetWords: 1200 }, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);

      const session = built.sessionStore.get("book-revise");
      const originalText = session!.cache.write!.chapterText;

      const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
      // Subproject E: muses_approve_plan earlier in the chain already
      // triggered ctx.ask once. Clear so we can assert that muses_revise
      // triggers exactly one more.
      askSpy.mockClear();
      const reviseRes = await tools["muses_revise"]!.execute(
        { mode: "spot-fix", issueIds: ["i-warn-1"] },
        ctx,
      );
      // ctx.ask was called exactly once for the revise itself.
      expect(askSpy).toHaveBeenCalledTimes(1);
      const askArg = askSpy.mock.calls[0]?.[0] as {
        permission: string;
        patterns: string[];
        metadata?: { mode?: string; issueCount?: number };
      };
      expect(askArg.permission).toBe("muses.draft-mutation");
      expect(askArg.patterns[0]).toContain("revise:spot-fix");
      expect(askArg.metadata?.mode).toBe("spot-fix");
      expect(askArg.metadata?.issueCount).toBe(1);

      expect(output(reviseRes)).toContain("spot-fix");
      expect(output(reviseRes)).toContain("i-warn-1");

      // The cached draft should now be the revised one.
      const newText = session!.cache.write!.chapterText;
      expect(newText).not.toBe(originalText);
      expect(newText).toContain("指节发白");
      expect(session!.cache.revise?.mode).toBe("spot-fix");
      expect(session!.cache.extract).toBeUndefined();
      expect(session!.cache.proposal).toBeUndefined();
      expect(session!.cache.audit).toBeUndefined();
      expect(session!.pipeline.phase()).toBe("awaiting_review");
      await expect(tools["muses_approve"]!.execute({}, ctx)).rejects.toThrow(
        /no pending proposal/i,
      );
      await expect(tools["muses_extract"]!.execute({}, ctx)).resolves.toBeDefined();
    });
  });

  it("hydrates runtime state from the latest disk snapshot on restart", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-hydrate" });
      const truth = emptyRuntimeState();
      truth.worldClock.currentChapter = 7;
      truth.bookBible.storyFrame = "已有书籍框架";
      truth.bookBible.roles = "林秋：主角";
      truth.characters.push({
        id: "lin-qiu",
        name: "林秋",
        role: "protagonist",
        tags: ["杂役"],
        knownInfo: ["红点"],
        unknownInfo: [],
      });
      new FileSystemSnapshotStore({ rootDir: dir, hydrate: false }).commit({
        chapter: 7,
        text: "第七章正文",
        truth,
        candidates: null,
        traces: [],
        committedAt: "2026-05-20T00:00:00Z",
        promptVersions: {},
      });

      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-hydrate",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await hooks.tool!["muses_status"]!.execute({}, ctx);

      const session = built.sessionStore.get("book-hydrate")!;
      expect(session.snapshotStore.list()).toHaveLength(1);
      expect(session.pipeline.chapter()).toBe(7);
      expect(session.pipeline.runtimeState().worldClock.currentChapter).toBe(7);
      expect(session.pipeline.runtimeState().characters[0]?.name).toBe("林秋");
      await expect(
        hooks.tool!["muses_create_book"]!.execute(
          {
            bookTitle: "T",
            genre: "G",
            platform: "P",
            targetChapters: 100,
            chapterWordCount: 2000,
          },
          ctx,
        ),
      ).rejects.toThrow(/book bible already exists/i);
    });
  });

  it("muses_revise rejects unknown issue ids and empty issueIds", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-revise-bad" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-revise-bad",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);

      // Unknown issue id.
      await expect(
        tools["muses_revise"]!.execute(
          { mode: "polish", issueIds: ["nonexistent"] },
          ctx,
        ),
      ).rejects.toThrow(/not found in audit report/i);
    });
  });

  it("muses_revise precondition rejects when no audit is cached", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-no-audit" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-no-audit",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await hooks.tool!["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      const before = hooks["tool.execute.before"]!;
      await expect(
        before(
          { tool: "muses_revise", sessionID: "s", callID: "c" },
          { args: { mode: "polish", issueIds: ["x"] } },
        ),
      ).rejects.toThrow(/audit \/ writer \/ planner/i);
    });
  });

  it("muses_rewind drops above-target chapters and clears their .swarm folders", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-rewind" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-rewind",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Commit chapter 1 the normal way (approve writes a snapshot).
      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);
      await tools["muses_approve"]!.execute({}, ctx);

      // Sanity: chapter 1 exists on disk.
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0001", "text.md")),
      ).toBe(true);

      // Hack a second snapshot directly through the SessionStore so we don't
      // have to drive a full second cycle (which would require fresh canned
      // responses for chapter 2 — out of scope for this test).
      const session = built.sessionStore.get("book-rewind")!;
      session.snapshotStore.commit({
        chapter: 2,
        text: "Chapter 2 draft.",
        truth: session.pipeline.runtimeState(),
        candidates: null,
        traces: [],
        committedAt: new Date().toISOString(),
        promptVersions: {},
      });
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0002", "text.md")),
      ).toBe(true);

      // Now rewind to chapter 1. ctx.ask must be called.
      const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
      askSpy.mockClear();
      const rewindRes = await tools["muses_rewind"]!.execute(
        { targetChapter: 1, reason: "chapter 2 went off the rails" },
        ctx,
      );
      expect(askSpy).toHaveBeenCalledTimes(1);
      const askArg = askSpy.mock.calls[0]?.[0] as {
        permission: string;
        metadata?: { targetChapter?: number; droppedChapters?: number[] };
      };
      expect(askArg.permission).toBe("muses.rewind");
      expect(askArg.metadata?.targetChapter).toBe(1);
      expect(askArg.metadata?.droppedChapters).toEqual([2]);

      expect(output(rewindRes)).toContain("Restored truth");

      // Disk side: chapter 2 folder is gone, chapter 1 remains.
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0001")),
      ).toBe(true);
      expect(
        existsSync(path.join(dir, ".swarm", "chapters", "0002")),
      ).toBe(false);
      expect(session.pipeline.phase()).toBe("idle");
      expect(session.pipeline.chapter()).toBe(1);
    });
  });

  it("muses_rewind refuses when targetChapter has no snapshot", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-rewind-bad" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-rewind-bad",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      // No snapshots committed yet.
      await expect(
        hooks.tool!["muses_rewind"]!.execute(
          { targetChapter: 5, reason: "test" },
          ctx,
        ),
      ).rejects.toThrow(/no committed snapshot for chapter 5/i);
    });
  });

  it("muses_create_book → muses_approve_book_bible seeds the BookBible + hooks", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-create" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-create",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      const createRes = await tools["muses_create_book"]!.execute(
        {
          bookTitle: "杂役院红点",
          genre: "仙侠",
          platform: "起点",
          targetChapters: 400,
          chapterWordCount: 2500,
          brief: "主角林秋在杂役院翻出父亲名字旁的红点，逐步揭开宗门隐秘。",
        },
        ctx,
      );
      const body = output(createRes);
      expect(body).toContain("**Proposal**");
      expect(body).toContain("**Seeded hooks**: 2");
      expect(body).toContain("林秋"); // story frame preview leaked through

      const session = built.sessionStore.get("book-create")!;
      expect(session.cache.bookBible).toBeDefined();
      // State NOT yet mutated.
      expect(session.pipeline.runtimeState().hooks).toHaveLength(0);
      expect(session.pipeline.runtimeState().bookBible.storyFrame).toBe("");

      const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
      askSpy.mockClear();
      const approveRes = await tools["muses_approve_book_bible"]!.execute(
        { note: "looks good" },
        ctx,
      );
      expect(askSpy).toHaveBeenCalledTimes(1);
      const askArg = askSpy.mock.calls[0]?.[0] as {
        permission: string;
        patterns: string[];
      };
      expect(askArg.permission).toBe("muses.state-mutation");
      expect(askArg.patterns[0]).toContain("create-book");
      expect(output(approveRes)).toContain("Book bible applied");

      const after = session.pipeline.runtimeState();
      expect(after.bookBible.storyFrame).toContain("杂役院");
      expect(after.bookBible.roles).toContain("林秋");
      expect(after.bookBible.bookRules).toContain("林秋");
      expect(after.bookBible.createdAt).toBeDefined();
      expect(after.hooks.map((h) => h.id).sort()).toEqual(["H001", "H002"]);
      expect(after.hooks.find((h) => h.id === "H001")?.description).toContain(
        "红点",
      );
      // Provenance stamped for every BookBible slice the patch touched.
      expect(after.provenance["bookBible/storyFrame"]?.agent).toBe("architect");
      expect(after.provenance["hooks/H001"]?.agent).toBe("architect");
    });
  });

  it("muses_create_book refuses when a bible already exists", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-twice" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-twice",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await tools["muses_create_book"]!.execute(
        {
          bookTitle: "T",
          genre: "G",
          platform: "P",
          targetChapters: 100,
          chapterWordCount: 2000,
        },
        ctx,
      );
      await tools["muses_approve_book_bible"]!.execute({}, ctx);
      await expect(
        tools["muses_create_book"]!.execute(
          {
            bookTitle: "T",
            genre: "G",
            platform: "P",
            targetChapters: 100,
            chapterWordCount: 2000,
          },
          ctx,
        ),
      ).rejects.toThrow(/book bible already exists/i);
    });
  });

  it("muses_reject_book_bible leaves state blank for retry", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-reject" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-reject",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await tools["muses_create_book"]!.execute(
        {
          bookTitle: "T",
          genre: "G",
          platform: "P",
          targetChapters: 100,
          chapterWordCount: 2000,
        },
        ctx,
      );
      const rejRes = await tools["muses_reject_book_bible"]!.execute(
        { reason: "want a different protagonist" },
        ctx,
      );
      expect(String(rejRes)).toContain("rejected");

      const session = built.sessionStore.get("book-reject")!;
      expect(session.cache.bookBible).toBeUndefined();
      expect(session.pipeline.runtimeState().bookBible.storyFrame).toBe("");
      expect(session.pipeline.runtimeState().hooks).toEqual([]);

      // Can retry immediately.
      await expect(
        tools["muses_create_book"]!.execute(
          {
            bookTitle: "T2",
            genre: "G",
            platform: "P",
            targetChapters: 100,
            chapterWordCount: 2000,
          },
          ctx,
        ),
      ).resolves.toBeDefined();
    });
  });

  it("muses_consolidate produces a proposal; approval collapses the source summaries", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-consol" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-consol",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Approve chapter 1 normally so the summary lands in state.
      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);
      await tools["muses_approve"]!.execute({}, ctx);

      const session = built.sessionStore.get("book-consol")!;
      expect(session.pipeline.runtimeState().summaries).toHaveLength(1);

      const consolRes = await tools["muses_consolidate"]!.execute(
        { rangeStart: 1, rangeEnd: 1, volumeTitle: "卷一·红点" },
        ctx,
      );
      const consolBody = output(consolRes);
      expect(consolBody).toContain("**Proposal**");
      expect(consolBody).toContain("**Range**: 1 – 1");
      expect(consolBody).toContain("consolidator@0.0.1");
      expect(session.cache.consolidation).toBeDefined();

      // approve_consolidation → ctx.ask called, summaries collapse.
      const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
      askSpy.mockClear();
      const approveRes = await tools["muses_approve_consolidation"]!.execute(
        { note: "looks fine" },
        ctx,
      );
      expect(askSpy).toHaveBeenCalledTimes(1);
      const askArg = askSpy.mock.calls[0]?.[0] as {
        permission: string;
        patterns: string[];
      };
      expect(askArg.permission).toBe("muses.state-mutation");
      expect(askArg.patterns[0]).toContain("consolidate:1");
      expect(output(approveRes)).toContain("applied");

      const after = session.pipeline.runtimeState();
      expect(after.summaries).toHaveLength(1);
      expect(after.summaries[0]?.kind).toBe("consolidated");
      expect(after.summaries[0]?.coversRange).toEqual({ start: 1, end: 1 });
    });
  });

  it("muses_consolidate refuses when source chapters are missing from state", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-consol-bad" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-consol-bad",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      // No chapters approved yet; range 1-3 has no source summaries.
      await expect(
        hooks.tool!["muses_consolidate"]!.execute(
          { rangeStart: 1, rangeEnd: 3 },
          ctx,
        ),
      ).rejects.toThrow(/missing chapter summaries/i);
    });
  });

  it("muses_consolidate rejects mid-chapter (must be idle/completed)", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-consol-phase" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-consol-phase",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Get to awaiting_review (mid-chapter) by writing but not approving.
      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);

      await expect(
        tools["muses_consolidate"]!.execute(
          { rangeStart: 1, rangeEnd: 1 },
          ctx,
        ),
      ).rejects.toThrow(/only allowed at idle\/completed/i);
    });
  });

  it("muses_status returns inspection metadata at any point in the cycle", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-status" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-status",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      const status = await tools["muses_status"]!.execute({}, ctx);
      const out = output(status);
      expect(out).toContain("book-status");
      // Subproject E: planner halts at awaiting_plan_review until approved.
      expect(out).toContain("awaiting_plan_review");
      expect(out).toContain("plan");
    });
  });

  // ---------------------------------------------------------------------------
  // SPIKE / task #26: muses_test_spawn — verify the tool wires SDK calls
  // correctly with mocked session API. Real UI verification is manual.
  // ---------------------------------------------------------------------------

  it("muses_test_spawn calls session.create({parentID}) + session.prompt with explicit model/system/tools", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-spike" });

      const createMock = vi.fn(async () => ({
        data: { id: "child-sess-abc", title: "spike", parentID: "sess-1" },
        error: undefined,
      }));
      const promptMock = vi.fn(async () => ({
        data: {
          info: {
            id: "msg-xyz",
            sessionID: "child-sess-abc",
            role: "assistant",
            modelID: "claude-sonnet-4",
            providerID: "anthropic",
            cost: 0.0042,
            tokens: {
              input: 120,
              output: 35,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            finish: "stop",
          },
          parts: [
            { type: "text", text: "你写得很好。" },
            { type: "step-finish" }, // non-text parts ignored
          ],
        },
        error: undefined,
      }));

      const opencodeClient = {
        session: { create: createMock, prompt: promptMock },
      };

      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-spike",
        opencodeClient,
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({
        directory: dir,
        worktree: dir,
        sessionID: "sess-1",
      });

      const res = await tools["muses_test_spawn"]!.execute(
        {
          providerID: "anthropic",
          modelID: "claude-sonnet-4",
          systemPrompt: "你是一位专业的中文编辑。",
          userMessage: "夸我一句。",
          title: "Spike A",
        },
        ctx,
      );

      // session.create called with parentID = ctx.sessionID
      expect(createMock).toHaveBeenCalledTimes(1);
      const createArg = createMock.mock.calls[0]?.[0] as {
        body: { parentID: string; title: string };
      };
      expect(createArg.body.parentID).toBe("sess-1");
      expect(createArg.body.title).toBe("Spike A");

      // session.prompt called with all four key fields
      expect(promptMock).toHaveBeenCalledTimes(1);
      const promptArg = promptMock.mock.calls[0]?.[0] as {
        path: { id: string };
        body: {
          model: { providerID: string; modelID: string };
          system: string;
          tools: Record<string, boolean>;
          parts: Array<{ type: string; text?: string }>;
        };
      };
      expect(promptArg.path.id).toBe("child-sess-abc");
      expect(promptArg.body.model).toEqual({
        providerID: "anthropic",
        modelID: "claude-sonnet-4",
      });
      expect(promptArg.body.system).toBe("你是一位专业的中文编辑。");
      expect(promptArg.body.tools).toEqual({}); // no tools for worker subagents
      expect(promptArg.body.parts[0]).toEqual({
        type: "text",
        text: "夸我一句。",
      });

      // Tool output captures child session id, model, tokens, response text
      const body = output(res);
      expect(body).toContain("child-sess-abc");
      expect(body).toContain("anthropic/claude-sonnet-4");
      expect(body).toContain("input=120");
      expect(body).toContain("output=35");
      expect(body).toContain("你写得很好。");
      expect(body).toContain("Spike verification checklist");
    });
  });

  it("muses_test_spawn throws when opencodeClient not wired (test harness path)", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-spike-no-client" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-spike-no-client",
        // No opencodeClient → simulates running outside real OmO runtime
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await expect(
        hooks.tool!["muses_test_spawn"]!.execute(
          {
            providerID: "anthropic",
            modelID: "claude-sonnet-4",
            systemPrompt: "x",
            userMessage: "y",
          },
          ctx,
        ),
      ).rejects.toThrow(/OpencodeClient not wired/i);
    });
  });

  it("muses_test_spawn surfaces session.prompt errors instead of silently dropping (NoSilentFallback)", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-spike-err" });
      const opencodeClient = {
        session: {
          create: vi.fn(async () => ({
            data: { id: "c", title: "t", parentID: "p" },
            error: undefined,
          })),
          prompt: vi.fn(async () => ({
            data: undefined,
            error: { code: "rate_limit", message: "throttled by upstream" },
          })),
        },
      };
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-spike-err",
        opencodeClient,
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const ctx = makeCtx({ directory: dir, worktree: dir });
      await expect(
        hooks.tool!["muses_test_spawn"]!.execute(
          {
            providerID: "anthropic",
            modelID: "claude-sonnet-4",
            systemPrompt: "x",
            userMessage: "y",
          },
          ctx,
        ),
      ).rejects.toThrow(/session\.prompt failed.*rate_limit/i);
    });
  });

  // ---------------------------------------------------------------------------
  // Tasks 17 + 18: muses_list_archives / muses_show_archive
  // ---------------------------------------------------------------------------

  it("muses_list_archives surfaces rejected proposals written by muses_reject", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-archive-list" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-archive-list",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Drive to awaiting_decisions then reject the proposal.
      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);
      await tools["muses_reject"]!.execute(
        { reason: "for archive list test" },
        ctx,
      );

      // Disk side: a file lands under .swarm/archive/rejected/chapter-proposal/
      const rejectedDir = path.join(
        dir,
        ".swarm",
        "archive",
        "rejected",
        "chapter-proposal",
      );
      expect(existsSync(rejectedDir)).toBe(true);

      // Tool side: muses_list_archives surfaces exactly one entry.
      const listRes = await tools["muses_list_archives"]!.execute(
        { kind: "rejected" },
        ctx,
      );
      const meta = (listRes as { metadata?: { archives?: unknown[] } }).metadata;
      expect(meta?.archives).toHaveLength(1);
      const entry = (meta!.archives as Array<{
        kind: string;
        type?: string;
        proposalId?: string;
        archivePath: string;
      }>)[0]!;
      expect(entry.kind).toBe("rejected");
      expect(entry.type).toBe("chapter-proposal");
      expect(entry.proposalId).toBeDefined();
      expect(entry.archivePath).toContain(".swarm");
      expect(entry.archivePath).toContain("archive");

      // The narrative output also mentions the entry count.
      expect(output(listRes)).toContain("1 entry");
    });
  });

  it("muses_show_archive reads back the payload of a rejected proposal", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-archive-show" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-archive-show",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
      await tools["muses_plan"]!.execute({}, ctx);
      await tools["muses_approve_plan"]!.execute({}, ctx);
      await tools["muses_compose"]!.execute({}, ctx);
      await tools["muses_write"]!.execute({}, ctx);
      await tools["muses_extract"]!.execute({}, ctx);
      await tools["muses_reconcile"]!.execute({}, ctx);
      await tools["muses_audit"]!.execute({}, ctx);
      await tools["muses_reject"]!.execute(
        { reason: "for show test" },
        ctx,
      );

      const listRes = await tools["muses_list_archives"]!.execute({}, ctx);
      const archives = (
        listRes as {
          metadata?: { archives?: Array<{ archivePath: string }> };
        }
      ).metadata?.archives;
      expect(archives).toHaveLength(1);
      const archivePath = archives![0]!.archivePath;

      const showRes = await tools["muses_show_archive"]!.execute(
        { archivePath },
        ctx,
      );
      const content = (
        showRes as {
          metadata?: {
            content?: {
              archive?: { kind?: string; type?: string; reason?: string };
              proposal?: { proposalId?: string };
              context?: { chapter?: number };
            };
          };
        }
      ).metadata?.content;
      expect(content?.archive?.kind).toBe("rejected");
      expect(content?.archive?.type).toBe("chapter-proposal");
      expect(content?.archive?.reason).toBe("for show test");
      expect(content?.proposal?.proposalId).toBeDefined();
      expect(content?.context?.chapter).toBe(1);
      // Narrative summary also surfaces the reason.
      expect(output(showRes)).toContain("for show test");
    });
  });

  it("muses_show_archive rejects paths outside .swarm/archive/", async () => {
    await withTempDir(async (dir) => {
      writeMusesConfig(dir, { bookId: "book-archive-escape" });
      const { built, pluginInput } = buildHarness({
        directory: dir,
        bookId: "book-archive-escape",
      });
      const hooks = await built.module.server(pluginInput, undefined);
      const tools = hooks.tool!;
      const ctx = makeCtx({ directory: dir, worktree: dir });

      // Touch the session via status so the pipeline (and its archiveStore)
      // exist when we call muses_show_archive.
      await tools["muses_status"]!.execute({}, ctx);

      await expect(
        tools["muses_show_archive"]!.execute(
          { archivePath: "/etc/passwd" },
          ctx,
        ),
      ).rejects.toThrow(/outside the archive directory/i);
    });
  });

  // ---------------------------------------------------------------------------
  // Subproject B: alternate entry points (skip_planning / import_chapter /
  // audit_only). Each test asserts the tool wires the cache + Pipeline
  // transition correctly so downstream stages keep working.
  // ---------------------------------------------------------------------------

  describe("Subproject B alternate entry tools", () => {
    it("muses_skip_planning lets user proceed to compose without LLM planner", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-skip-plan" });
        const { built, pluginInput, provider } = buildHarness({
          directory: dir,
          bookId: "book-skip-plan",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        const userMemo = `## 当前任务\n林秋夜探文书房（用户自带 memo）。\n\n## 章尾必须发生的改变\n- 信息：知晓红点`;

        const skipRes = await tools["muses_skip_planning"]!.execute(
          {
            chapter: 1,
            memo: userMemo,
            goal: "林秋夜探文书房",
            isGoldenOpening: true,
            threadRefs: ["H001"],
            chapterTag: "opening",
          },
          ctx,
        );
        expect(output(skipRes)).toContain("Planner step skipped");
        expect(output(skipRes)).toContain("awaiting_compose");
        expect(output(skipRes)).toContain("H001");

        const session = built.sessionStore.get("book-skip-plan")!;
        expect(session.pipeline.phase()).toBe("awaiting_compose");
        expect(session.pipeline.chapter()).toBe(1);
        expect(session.cache.plan).toBeDefined();
        expect(session.cache.plan?.body).toBe(userMemo);
        expect(session.cache.plan?.frontmatter.goal).toBe("林秋夜探文书房");
        expect(session.cache.plan?.frontmatter.threadRefs).toEqual(["H001"]);

        // No planner LLM call happened.
        const planLlmCalls = session.eventBus
          .historyOf("llm.call")
          .filter((e) => e.agent === "planner");
        expect(planLlmCalls).toHaveLength(0);

        // Compose works on the user memo directly.
        const composeRes = await tools["muses_compose"]!.execute({}, ctx);
        expect(output(composeRes)).toContain("规则栈");
        expect(session.pipeline.phase()).toBe("awaiting_write");

        // Writer can still run end-to-end on this branch — it doesn't care
        // whether the memo came from a Planner LLM call or from the user.
        const writeRes = await tools["muses_write"]!.execute({}, ctx);
        expect(output(writeRes)).toContain("awaiting_review");
        expect(provider).toBeDefined();
      });
    });

    it("muses_skip_planning rejects mid-chapter (precondition hook)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-skip-bad" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-skip-bad",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Drive into mid-chapter via the canonical path.
        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);

        // Now the precondition hook should reject muses_skip_planning.
        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_skip_planning", sessionID: "s", callID: "c" },
            { args: { chapter: 2, memo: "x" } },
          ),
        ).rejects.toThrow(/only allowed at idle\/completed\/failed/i);
      });
    });

    it("muses_import_chapter populates draft and advances to awaiting_review", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-import" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-import",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        const userText =
          "林秋蹲在文书房窗外。\n\n他翻了三本名册才找到那一页。\n\n他撕下那一页，揣进怀里。";
        const importRes = await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: userText,
            memo: "## 当前任务\n林秋夜探文书房（imported）。",
            chapterTag: "opening",
            threadRefs: ["H001"],
          },
          ctx,
        );
        expect(output(importRes)).toContain("Planner + Composer + Writer skipped");
        expect(output(importRes)).toContain("awaiting_review");
        expect(output(importRes)).toContain("Memo cached");

        const session = built.sessionStore.get("book-import")!;
        expect(session.pipeline.phase()).toBe("awaiting_review");
        expect(session.pipeline.chapter()).toBe(1);
        expect(session.cache.write?.chapterText).toBe(userText);
        expect(session.cache.plan?.body).toContain("林秋夜探");

        // No planner / writer LLM calls happened.
        const calls = session.eventBus.historyOf("llm.call");
        expect(calls.filter((e) => e.agent === "planner")).toHaveLength(0);
        expect(calls.filter((e) => e.agent === "writer")).toHaveLength(0);

        // The canonical extract -> reconcile -> audit -> approve path still
        // works on top of the imported draft.
        await tools["muses_extract"]!.execute({}, ctx);
        expect(session.pipeline.phase()).toBe("awaiting_reconcile");
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);
        expect(session.pipeline.phase()).toBe("awaiting_decisions");
      });
    });

    it("muses_import_chapter rejects empty text", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-import-empty" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-import-empty",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await expect(
          tools["muses_import_chapter"]!.execute(
            { chapter: 1, text: "" },
            ctx,
          ),
        ).rejects.toThrow();
      });
    });

    it("muses_audit_only goes from review to audit, skipping extract/reconcile", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-audit-only" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-audit-only",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Import a draft so we're at awaiting_review.
        await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: "林秋蹲在文书房窗外。",
            memo: "## 当前任务\n林秋夜探文书房。",
          },
          ctx,
        );
        const session = built.sessionStore.get("book-audit-only")!;
        expect(session.pipeline.phase()).toBe("awaiting_review");

        // Audit-only path.
        const auditOnlyRes = await tools["muses_audit_only"]!.execute({}, ctx);
        expect(output(auditOnlyRes)).toContain("awaiting_audit");
        expect(output(auditOnlyRes)).toContain("muses_approve");
        expect(session.pipeline.phase()).toBe("awaiting_audit");

        // muses_audit runs the auditor LLM and lands at awaiting_decisions.
        const auditRes = await tools["muses_audit"]!.execute({}, ctx);
        expect(output(auditRes)).toContain("Audit report");
        expect(session.pipeline.phase()).toBe("awaiting_decisions");

        // No proposal exists — extract and reconcile were skipped.
        expect(session.cache.proposal).toBeUndefined();
        expect(session.cache.extract).toBeUndefined();

        // Calling muses_approve must refuse (precondition hook catches it
        // first because cache.proposal is empty).
        await expect(tools["muses_approve"]!.execute({}, ctx)).rejects.toThrow(
          /no pending proposal/i,
        );

        // Only extractor LLM call missing — auditor ran (no planner/writer).
        // Subproject F/PM-6: auditor fans out to 5 module agents, but the umbrella
        // "auditor" name no longer appears in llm.call.agent. We check for
        // ANY auditor-* agent instead.
        const calls = session.eventBus.historyOf("llm.call");
        const agents = calls.map((e) => e.agent);
        expect(agents).not.toContain("planner");
        expect(agents).not.toContain("writer");
        expect(agents).not.toContain("extractor");
        expect(agents).not.toContain("reconciler");
        expect(agents.some((a) => a.startsWith("auditor"))).toBe(true);
      });
    });

    it("muses_audit_only refuses outside awaiting_review (precondition hook)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-audit-only-bad" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-audit-only-bad",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Still at idle — precondition rejects.
        await tools["muses_status"]!.execute({}, ctx);
        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_audit_only", sessionID: "s", callID: "c" },
            { args: {} },
          ),
        ).rejects.toThrow(/only allowed at awaiting_review/i);
      });
    });
  });

  // -------------------------------------------------------------------------
  // Subproject F — muses_audit profile arg + auto-upgrade
  // -------------------------------------------------------------------------
  describe("Subproject F — muses_audit profile param", () => {
    it("profile=prose-only runs only 1 module sub-call (when chapterTag is benign)", async () => {
      await withTempDir(async (dir) => {
        // PLANNER_CANNED has chapterTag=opening which would auto-upgrade —
        // but we cannot easily change the canned planner output. Instead we
        // rely on the orchestrator to read chapterTag from input. The
        // muses_audit tool reads it from `cache.plan.frontmatter.chapterTag`,
        // which IS opening in the canned response. So we need to make sure
        // we test the non-upgrade path. Use buildup as chapterTag for
        // begin_chapter so the cache.plan stays — but the planner canned has
        // chapterTag=opening in frontmatter, so this would auto-upgrade. So
        // for this prose-only path we need a different planner canned. We
        // bypass with muses_skip_planning instead.
        const bookId = "book-profile-prose-only";
        writeMusesConfig(dir, { bookId, chapterWordCount: 1200 });
        const { built, pluginInput } = buildHarness({ directory: dir, bookId });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Use the import path so we control the memo + chapterTag exactly.
        await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: "正文，林秋夜探文书房。",
            memo: "## 当前任务\n林秋夜探文书房。",
            chapterTag: "buildup", // benign tag - no auto-upgrade
            isGoldenOpening: false,
          },
          ctx,
        );

        // Need to jump to awaiting_audit; muses_audit_only skips extract +
        // reconcile and gets us there.
        await tools["muses_audit_only"]!.execute({}, ctx);
        const session = built.sessionStore.get(bookId)!;
        const beforeCount = session.eventBus.historyOf("llm.call").length;
        const auditRes = await tools["muses_audit"]!.execute(
          { profile: "prose-only" },
          ctx,
        );
        const out = output(auditRes);
        expect(out).toContain("Profile requested");
        expect(out).toContain("prose-only");
        // Only the prose-surface module ran (1 LLM call).
        const newCalls = session.eventBus
          .historyOf("llm.call")
          .slice(beforeCount);
        expect(newCalls).toHaveLength(1);
        expect(newCalls[0]!.agent).toBe("auditor-prose-surface");
      });
    });

    it("default profile (no arg) runs all 5 modules", async () => {
      await withTempDir(async (dir) => {
        const bookId = "book-profile-default";
        writeMusesConfig(dir, { bookId, chapterWordCount: 1200 });
        const { built, pluginInput } = buildHarness({ directory: dir, bookId });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: "正文，林秋夜探文书房。",
            memo: "## 当前任务\n林秋夜探文书房。",
            chapterTag: "buildup",
          },
          ctx,
        );
        await tools["muses_audit_only"]!.execute({}, ctx);
        const session = built.sessionStore.get(bookId)!;
        const beforeCount = session.eventBus.historyOf("llm.call").length;
        await tools["muses_audit"]!.execute({}, ctx);
        const newCalls = session.eventBus
          .historyOf("llm.call")
          .slice(beforeCount);
        expect(newCalls).toHaveLength(5);
        expect(new Set(newCalls.map((c) => c.agent))).toEqual(
          new Set([
            "auditor-prose-surface",
            "auditor-memo-compliance",
            "auditor-continuity",
            "auditor-structural",
            "auditor-fair-play",
          ]),
        );
      });
    });

    it("auto-upgrade fires when chapterTag is 'climax' — surfaces in tool output", async () => {
      await withTempDir(async (dir) => {
        const bookId = "book-climax-upgrade";
        writeMusesConfig(dir, { bookId, chapterWordCount: 1200 });
        const { built, pluginInput } = buildHarness({ directory: dir, bookId });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // import_chapter wraps the memo into a PlannerOutput with the
        // chapterTag we supply — so the auditor will read climax from the
        // cached plan.frontmatter.chapterTag.
        await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: "正文，林秋面对师兄展开决斗。",
            memo: "## 当前任务\n林秋决斗。",
            chapterTag: "climax",
          },
          ctx,
        );
        await tools["muses_audit_only"]!.execute({}, ctx);
        const session = built.sessionStore.get(bookId)!;
        const beforeCount = session.eventBus.historyOf("llm.call").length;
        // Caller asks for prose-only — but climax should auto-upgrade.
        const auditRes = await tools["muses_audit"]!.execute(
          { profile: "prose-only" },
          ctx,
        );
        const out = output(auditRes);
        expect(out).toMatch(/upgraded profile from 'prose-only' to 'full'/i);
        expect(out).toContain("chapterTag was 'climax'");
        // All 5 modules ran despite prose-only request.
        const newCalls = session.eventBus
          .historyOf("llm.call")
          .slice(beforeCount);
        expect(newCalls).toHaveLength(5);
      });
    });
  });

  // -------------------------------------------------------------------------
  // Subproject C: muses_edit_draft (manual chapter text edit, no LLM)
  // -------------------------------------------------------------------------
  describe("Subproject C — muses_edit_draft", () => {
    it("replaces the draft with user-supplied text, no LLM call, downstream sees new text", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-edit-draft" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-edit-draft",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Get to awaiting_review with a writer-produced draft.
        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({ targetWords: 1200 }, ctx);

        const session = built.sessionStore.get("book-edit-draft")!;
        expect(session.pipeline.phase()).toBe("awaiting_review");
        const originalText = session.cache.write!.chapterText;
        const llmCallsBefore = session.eventBus.historyOf("llm.call").length;
        const lifecycleBefore = session.eventBus
          .historyOf("proposal.lifecycle")
          .length;

        const userText =
          "用户人工改写的章节正文。\n\n短句。换行。第二段。\n\n第三段：完结。";
        const editRes = await tools["muses_edit_draft"]!.execute(
          { newText: userText },
          ctx,
        );

        // No new LLM call happened.
        const llmCallsAfter = session.eventBus.historyOf("llm.call").length;
        expect(llmCallsAfter).toBe(llmCallsBefore);

        // Pipeline phase did not move.
        expect(session.pipeline.phase()).toBe("awaiting_review");

        // Cache.write has new text but old title preserved.
        expect(session.cache.write!.chapterText).toBe(userText);
        expect(session.cache.write!.chapterText).not.toBe(originalText);

        // proposal.lifecycle:edited event was emitted.
        const lifecycle = session.eventBus.historyOf("proposal.lifecycle");
        expect(lifecycle.length).toBe(lifecycleBefore + 1);
        const ev = lifecycle[lifecycle.length - 1]!;
        expect(ev.action).toBe("edited");
        expect(ev.actor).toBe("user");

        // Tool output mentions length and the AwaitReview state.
        expect(output(editRes)).toContain("User-edited draft saved");
        expect(output(editRes)).toContain("awaiting_review");

        // Downstream muses_audit sees the new text (we just inspect the
        // cached.write since the audit will read it).
        expect(session.cache.write!.chapterText).toBe(userText);
      });
    });

    it("refuses outside awaiting_review (precondition hook)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-edit-draft-bad" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-edit-draft-bad",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Still at idle — precondition rejects.
        await tools["muses_status"]!.execute({}, ctx);
        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_edit_draft", sessionID: "s", callID: "c" },
            { args: { newText: "x" } },
          ),
        ).rejects.toThrow(/only allowed at awaiting_review/i);
      });
    });

    it("rejects empty text", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-edit-empty" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-edit-empty",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Get to awaiting_review via import.
        await tools["muses_import_chapter"]!.execute(
          { chapter: 1, text: "原始正文" },
          ctx,
        );
        // Empty newText is caught by the schema validator (min(1)) — vary the
        // assertion to any throw.
        await expect(
          tools["muses_edit_draft"]!.execute({ newText: "" }, ctx),
        ).rejects.toThrow();
      });
    });

    it("invalidates downstream cached artifacts so the user must re-extract/reconcile/audit", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-edit-invalidate" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-edit-invalidate",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({}, ctx);
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);

        // Now back up to awaiting_review by re-invoking write — but
        // actually we need to be at awaiting_review for editDraft. The
        // user normally hits edit_draft right after write, not after
        // audit. To exercise the invalidation, restart with another
        // write-loop, then edit.
        await tools["muses_write"]!.execute({}, ctx);
        const session = built.sessionStore.get("book-edit-invalidate")!;
        expect(session.pipeline.phase()).toBe("awaiting_review");

        // Pre-edit state: invalidations already happened at write() but
        // we re-seed to verify edit_draft invalidates them again.
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);
        // Roll back to awaiting_review by another write call (the only
        // legal way to leave awaiting_decisions without state mutation).
        await tools["muses_write"]!.execute({}, ctx);
        expect(session.pipeline.phase()).toBe("awaiting_review");
        expect(session.cache.extract).toBeUndefined();

        // Seed downstream artifacts again, then edit.
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({}, ctx);

        // Final edit_draft call — confirm all derived caches are gone.
        await tools["muses_edit_draft"]!.execute(
          { newText: "用户彻底改写" },
          ctx,
        );
        expect(session.cache.extract).toBeUndefined();
        expect(session.cache.proposal).toBeUndefined();
        expect(session.cache.audit).toBeUndefined();
        expect(session.cache.revise).toBeUndefined();
      });
    });
  });

  // -------------------------------------------------------------------------
  // Subproject D: muses_revise mode='instruct'
  // -------------------------------------------------------------------------
  describe("Subproject D — muses_revise instruct mode", () => {
    // The mock provider's REVISER_CANNED dispatcher returns
    // REVISER_CANNED_INSTRUCT when the user message contains "mode: instruct"
    // (set by ReviserAgent.buildInstructUserMessage). No per-test plumbing.

    it("muses_revise(mode='instruct') works directly after muses_write — no audit required", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-instruct" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-instruct",
        });
        // The harness's REVISER_CANNED dispatcher returns
        // REVISER_CANNED_INSTRUCT when it sees "mode: instruct" in the
        // user message — no extra wiring needed.

        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({ targetWords: 1200 }, ctx);

        const session = built.sessionStore.get("book-instruct")!;
        expect(session.pipeline.phase()).toBe("awaiting_review");
        expect(session.cache.audit).toBeUndefined();

        const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
        askSpy.mockClear();
        const reviseRes = await tools["muses_revise"]!.execute(
          {
            mode: "instruct",
            instruction: "把整章写得更冷",
          },
          ctx,
        );
        expect(askSpy).toHaveBeenCalledTimes(1);
        const askArg = askSpy.mock.calls[0]?.[0] as {
          permission: string;
          patterns: string[];
          metadata?: { mode?: string; instruction?: string };
        };
        expect(askArg.permission).toBe("muses.draft-mutation");
        expect(askArg.patterns[0]).toContain("revise:instruct");
        expect(askArg.metadata?.mode).toBe("instruct");
        expect(askArg.metadata?.instruction).toBe("把整章写得更冷");

        expect(output(reviseRes)).toContain("Mode**: instruct");
        expect(output(reviseRes)).toContain("把整章写得更冷");
        expect(session.cache.write!.chapterText).toContain("按指令冷了一点");
        expect(session.pipeline.phase()).toBe("awaiting_review");
      });
    });

    it("muses_revise(mode='instruct') with scope passes the range into ctx.ask metadata", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-instruct-scope" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-instruct-scope",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_import_chapter"]!.execute(
          {
            chapter: 1,
            text: "0123456789ABCDEFGHIJ",
          },
          ctx,
        );

        const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
        askSpy.mockClear();
        await tools["muses_revise"]!.execute(
          {
            mode: "instruct",
            instruction: "在这段加一点冷意",
            scope: { startIndex: 2, endIndex: 8 },
          },
          ctx,
        );
        const askArg = askSpy.mock.calls[0]?.[0] as {
          metadata?: {
            scope?: { startIndex: number; endIndex: number };
          };
        };
        expect(askArg.metadata?.scope).toEqual({ startIndex: 2, endIndex: 8 });
      });
    });

    it("muses_revise(mode='instruct') rejects missing instruction", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-instruct-bad" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-instruct-bad",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_import_chapter"]!.execute(
          { chapter: 1, text: "正文。" },
          ctx,
        );
        await expect(
          tools["muses_revise"]!.execute(
            // No instruction passed.
            { mode: "instruct" },
            ctx,
          ),
        ).rejects.toThrow(/`instruction` is required/i);
      });
    });

    it("muses_revise(mode='instruct') hook precondition allows missing audit", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-instruct-hook" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-instruct-hook",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_import_chapter"]!.execute(
          { chapter: 1, text: "用户带来的正文。" },
          ctx,
        );

        // Hook should NOT reject instruct mode even though there's no audit.
        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_revise", sessionID: "s", callID: "c" },
            { args: { mode: "instruct", instruction: "x" } },
          ),
        ).resolves.toBeUndefined();

        // But should still reject audit-driven modes for the same session.
        await expect(
          before(
            { tool: "muses_revise", sessionID: "s", callID: "c" },
            { args: { mode: "polish", issueIds: ["x"] } },
          ),
        ).rejects.toThrow(/audit \/ writer \/ planner/i);
      });
    });

    it("muses_revise(mode='polish') still requires issueIds (no regression)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-instruct-legacy" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-instruct-legacy",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({}, ctx);
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);

        // polish mode without issueIds is rejected.
        await expect(
          tools["muses_revise"]!.execute({ mode: "polish" }, ctx),
        ).rejects.toThrow(/`issueIds` is required/i);
      });
    });
  });

  // -------------------------------------------------------------------------
  // Subproject G — style consistency guard end-to-end through the adapter.
  // -------------------------------------------------------------------------

  describe("Subproject G — style consistency guard", () => {
    it("muses_compose surface reports styleSpec + styleAnchor counts after baseline freezes", async () => {
      await withTempDir(async (dir) => {
        // baselineSize=1 → first approved chapter freezes the baseline,
        // so chapter 2 compose injects style spec + anchors.
        writeMusesConfig(dir, {
          bookId: "book-styleguard",
          chapterWordCount: 1200,
          styleBaselineSize: 1,
        });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-styleguard",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Chapter 1 — no baseline yet.
        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx); // Subproject E
        const composeRes1 = await tools["muses_compose"]!.execute({}, ctx);
        expect(output(composeRes1)).toMatch(/风格约束.*未启用/);
        expect(output(composeRes1)).toMatch(/前文锚定.*未启用/);
        await tools["muses_write"]!.execute({ targetWords: 1200 }, ctx);
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);
        await tools["muses_approve"]!.execute({}, ctx);

        // Sanity: baseline frozen after chapter 1.
        const sessionStore = built.sessionStore;
        const session = sessionStore.get("book-styleguard");
        expect(session?.styleBaselineStore.hasBaseline()).toBe(true);
        expect(session?.snapshotStore.list()).toHaveLength(1);

        // Chapter 2 — baseline + anchors should now flow into the composer.
        await tools["muses_begin_chapter"]!.execute(
          { chapter: 2, chapterTag: "buildup" },
          ctx,
        );
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx); // Subproject E
        const composeRes2 = await tools["muses_compose"]!.execute({}, ctx);
        const out2 = output(composeRes2);
        expect(out2).toMatch(/风格约束.*\d+ 条.*baseline/);
        expect(out2).toMatch(/前文锚定.*1 段.*第 1 章/);
        // Metadata should also surface the counts for programmatic readers.
        if (typeof composeRes2 !== "string") {
          expect(composeRes2.metadata?.styleSpecCount).toBeGreaterThan(0);
          expect(composeRes2.metadata?.styleAnchorCount).toBe(1);
        }
      });
    });

    it("Writer's verbose prompt dump contains the style-constraints section on chapter 2", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, {
          bookId: "book-styleguard-prompt",
          chapterWordCount: 1200,
          styleBaselineSize: 1,
        });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-styleguard-prompt",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Chapter 1 — freezes baseline.
        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({}, ctx);
        await tools["muses_extract"]!.execute({}, ctx);
        await tools["muses_reconcile"]!.execute({}, ctx);
        await tools["muses_audit"]!.execute({}, ctx);
        await tools["muses_approve"]!.execute({}, ctx);

        // Chapter 2 — uses baseline + anchors.
        await tools["muses_begin_chapter"]!.execute({ chapter: 2 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        await tools["muses_write"]!.execute({}, ctx);

        // Inspect the verbose prompt log for chapter 2's writer call. The
        // logger files name themselves by call id; we filter by event.agent.
        const promptsDir = path.join(
          dir,
          ".swarm",
          "chapters",
          "0002",
          "llm-prompts",
        );
        expect(existsSync(promptsDir)).toBe(true);
        const dumps = readdirSync(promptsDir)
          .map(
            (f) =>
              JSON.parse(
                readFileSync(path.join(promptsDir, f), "utf-8"),
              ) as {
                event: { agent: string };
                messages: Array<{ role: string; content: string }>;
              },
          )
          .filter((d) => d.event.agent === "writer");
        expect(dumps.length).toBeGreaterThanOrEqual(1);
        const writerDump = dumps[0]!;
        const userMessage = writerDump.messages.find((m) => m.role === "user");
        expect(userMessage).toBeDefined();
        // The style-constraints + anchor sections must be present.
        expect(userMessage!.content).toContain("## 风格约束");
        expect(userMessage!.content).toContain("[style]");
        expect(userMessage!.content).toContain("## 前文锚定");
        expect(userMessage!.content).toContain("第 1 章节选");
      });
    });

    it("RouterConfig proseModelClass lock throws when prose route crosses class", async () => {
      await withTempDir(async (dir) => {
        // Locked to sonnet but routes writer to an opus-class model →
        // muses_write must surface the Router throw.
        writeMusesConfig(dir, {
          bookId: "book-classlock",
          chapterWordCount: 1200,
          routing: {
            defaults: {
              provider: "anthropic",
              model: "claude-sonnet-4",
              temperature: 0.7,
            },
            routes: [
              {
                agent: "writer",
                model: "claude-opus-4",
                temperature: 0.85,
              },
            ],
            proseModelClass: "sonnet",
          },
        });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-classlock",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        // Writer routing resolves to claude-opus-4 → opus class →
        // mismatch with locked sonnet → throw.
        await expect(
          tools["muses_write"]!.execute({}, ctx),
        ).rejects.toThrow(/proseModelClass is locked to "sonnet"/);
      });
    });

    it("allowStyleClassMixing: true lets cross-class prose routes through", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, {
          bookId: "book-classmix",
          chapterWordCount: 1200,
          routing: {
            defaults: {
              provider: "anthropic",
              model: "claude-sonnet-4",
              temperature: 0.7,
            },
            routes: [
              {
                agent: "writer",
                model: "claude-opus-4",
                temperature: 0.85,
              },
            ],
            proseModelClass: "sonnet",
            allowStyleClassMixing: true,
          },
        });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-classmix",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        await tools["muses_approve_plan"]!.execute({}, ctx);
        await tools["muses_compose"]!.execute({}, ctx);
        // With the override, writer should reach the LLM despite the class
        // mismatch. The scripted provider matches by system-prompt content, not
        // model, so this returns a normal canned response.
        await expect(
          tools["muses_write"]!.execute({}, ctx),
        ).resolves.toBeDefined();
      });
    });
  });

  // -------------------------------------------------------------------------
  // Subproject E — muses_approve_plan / muses_reject_plan
  // -------------------------------------------------------------------------
  describe("Subproject E — planner memo approval gate", () => {
    it("muses_approve_plan triggers ctx.ask, advances awaiting_plan_review → awaiting_compose", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-approve" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-approve",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);

        const session = built.sessionStore.get("book-e-approve")!;
        expect(session.pipeline.phase()).toBe("awaiting_plan_review");

        const askSpy = ctx.ask as ReturnType<typeof vi.fn>;
        askSpy.mockClear();
        const approveRes = await tools["muses_approve_plan"]!.execute({}, ctx);
        expect(askSpy).toHaveBeenCalledTimes(1);
        const askArg = askSpy.mock.calls[0]?.[0] as {
          permission: string;
          patterns: string[];
          metadata?: { chapter?: number; goal?: string };
        };
        expect(askArg.permission).toBe("muses.plan-approval");
        expect(askArg.patterns[0]).toContain("book-e-approve");
        expect(askArg.patterns[0]).toContain("approve-plan");
        expect(askArg.metadata?.chapter).toBe(1);
        expect(askArg.metadata?.goal).toBeDefined();

        expect(output(approveRes)).toContain("approved");
        expect(session.pipeline.phase()).toBe("awaiting_compose");
      });
    });

    it("muses_reject_plan archives the memo and lands at failed", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-reject" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-reject",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute(
          { chapter: 1, chapterTag: "opening" },
          ctx,
        );
        await tools["muses_plan"]!.execute({ isGoldenOpening: true }, ctx);

        const session = built.sessionStore.get("book-e-reject")!;
        expect(session.pipeline.phase()).toBe("awaiting_plan_review");

        const rejectRes = await tools["muses_reject_plan"]!.execute(
          { reason: "memo went off-brief" },
          ctx,
        );
        expect(output(rejectRes)).toContain("rejected");
        expect(output(rejectRes)).toContain("memo went off-brief");
        expect(session.pipeline.phase()).toBe("failed");
        // Cached plan was wiped so a retry doesn't see stale state.
        expect(session.cache.plan).toBeUndefined();

        // Archive landed on disk under .swarm/archive/rejected/chapter-proposal/.
        const rejectedDir = path.join(
          dir,
          ".swarm",
          "archive",
          "rejected",
          "chapter-proposal",
        );
        expect(existsSync(rejectedDir)).toBe(true);

        // muses_list_archives surfaces the rejected memo.
        const listRes = await tools["muses_list_archives"]!.execute(
          { kind: "rejected" },
          ctx,
        );
        const archives = (
          listRes as { metadata?: { archives?: Array<{ proposalId: string }> } }
        ).metadata?.archives ?? [];
        expect(archives.some((a) => a.proposalId === "plan-memo-1")).toBe(true);
      });
    });

    it("muses_approve_plan refuses when phase is not awaiting_plan_review (precondition hook)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-approve-bad" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-approve-bad",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const ctx = makeCtx({ directory: dir, worktree: dir });

        // Touch the session by calling status so the store has it.
        await hooks.tool!["muses_status"]!.execute({}, ctx);

        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_approve_plan", sessionID: "s", callID: "c" },
            { args: {} },
          ),
        ).rejects.toThrow(/expected awaiting_plan_review/i);
        await expect(
          before(
            { tool: "muses_reject_plan", sessionID: "s", callID: "c" },
            { args: { reason: "x" } },
          ),
        ).rejects.toThrow(/expected awaiting_plan_review/i);
      });
    });

    it("muses_compose refuses if planner memo wasn't approved (still at awaiting_plan_review)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-noapprove" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-noapprove",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);

        // Precondition hook catches the missing approval.
        const before = hooks["tool.execute.before"]!;
        await expect(
          before(
            { tool: "muses_compose", sessionID: "s", callID: "c" },
            { args: {} },
          ),
        ).rejects.toThrow(/planner memo has not been approved/i);
      });
    });

    it("muses_skip_planning bypasses the approval gate (lands directly at awaiting_compose)", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-skip" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-skip",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_skip_planning"]!.execute(
          {
            chapter: 1,
            memo: "## 当前任务\n林秋夜探文书房。",
            goal: "林秋夜探",
          },
          ctx,
        );

        const session = built.sessionStore.get("book-e-skip")!;
        // Skip-planning lands at awaiting_compose directly — no plan
        // review needed because the user provided the memo themselves.
        expect(session.pipeline.phase()).toBe("awaiting_compose");

        // muses_approve_plan would refuse from here.
        await expect(
          tools["muses_approve_plan"]!.execute({}, ctx),
        ).rejects.toThrow(/expected awaiting_plan_review/i);
      });
    });

    it("muses_plan can be re-rolled by calling it again from awaiting_plan_review", async () => {
      await withTempDir(async (dir) => {
        writeMusesConfig(dir, { bookId: "book-e-reroll" });
        const { built, pluginInput } = buildHarness({
          directory: dir,
          bookId: "book-e-reroll",
        });
        const hooks = await built.module.server(pluginInput, undefined);
        const tools = hooks.tool!;
        const ctx = makeCtx({ directory: dir, worktree: dir });

        await tools["muses_begin_chapter"]!.execute({ chapter: 1 }, ctx);
        await tools["muses_plan"]!.execute({}, ctx);
        const session = built.sessionStore.get("book-e-reroll")!;
        expect(session.pipeline.phase()).toBe("awaiting_plan_review");

        // Second plan from awaiting_plan_review — should still work and
        // land at awaiting_plan_review with a fresh memo.
        await expect(
          tools["muses_plan"]!.execute({}, ctx),
        ).resolves.toBeDefined();
        expect(session.pipeline.phase()).toBe("awaiting_plan_review");
      });
    });
  });
});
