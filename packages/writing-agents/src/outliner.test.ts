import { describe, expect, it } from "vitest";
import { DraftProposalSchema } from "@muses/writing-contracts";
import type { RouteSpec } from "@muses/writing-contracts";
import type { DraftProposal } from "@muses/writing-contracts";
import { AgentRegistry, EventBus, createEmptyOutlineDocument } from "@muses/writing-core";
import type { AgentContext } from "@muses/writing-core";

import { OutlinerAgent } from "./outliner.js";
import type { OutlinerInput } from "./outliner.js";
import { ScriptedRuntime } from "./test-runtime.js";

type ParserHarness = {
  parseDraftProposal(raw: string): DraftProposal;
};

type MessageHarness = {
  buildUserMessage(input: OutlinerInput, ctx: AgentContext): string;
};

const agent = new OutlinerAgent();
const parser = agent as unknown as ParserHarness;
const messageBuilder = agent as unknown as MessageHarness;
const stubCtx = {} as unknown as AgentContext;

function wrapResponse(json: unknown): string {
  return `
分析完成，以下是建议的大纲结构：

\`\`\`json
${JSON.stringify(json, null, 2)}
\`\`\`

以上方案基于您提供的前提和风格要求。
`;
}

function buildHarness(): { ctx: AgentContext; provider: ScriptedRuntime } {
  const bus = new EventBus();
  const provider = new ScriptedRuntime(bus);
  const route: RouteSpec = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.3,
    matched: true,
  };
  const ctx: AgentContext = {
    runtime: provider.runtime,
    bus,
    bookId: "book-test",
    chapter: 5,
    stage: "planning",
    route,
  };
  return { ctx, provider };
}

describe("OutlinerAgent.parseDraftProposal", () => {
  it("extracts valid DraftProposal from LLM JSON block", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "v1", tempId: "temp:vol1", kind: "create", patch: { type: "volume", title: "第一卷" }, reason: "基于前提的卷结构", destructive: false, dependsOn: [] },
        { agentItemId: "v2", tempId: "temp:vol2", kind: "create", patch: { type: "volume", title: "第二卷" }, reason: "剧情发展", destructive: false, dependsOn: [] },
      ],
      rationale: "根据前提拆分为两卷",
    });

    const parsed = parser.parseDraftProposal(raw);
    const validated = DraftProposalSchema.safeParse(parsed);

    expect(validated.success).toBe(true);
    if (!validated.success) {
      throw new Error(validated.error.message);
    }
    expect(validated.data.items).toHaveLength(2);
    expect(validated.data.items[0]?.tempId).toBe("temp:vol1");
    expect(validated.data.rationale).toBe("根据前提拆分为两卷");
  });

  it("throws on missing JSON block", () => {
    const raw = "这是一段没有JSON的回复。";
    expect(() => parser.parseDraftProposal(raw)).toThrow();
  });

  it("throws on invalid DraftProposal shape", () => {
    const raw = wrapResponse({ notItems: [] });
    expect(() => parser.parseDraftProposal(raw)).toThrow();
  });

  it("handles single-chapter mode with update item", () => {
    const raw = wrapResponse({
      items: [{
        agentItemId: "ch1-update",
        kind: "update",
        targetNodeId: "node-123",
        patch: {
          synopsis: {
            beats: [
              { kind: "premise", text: "主角发现线索" },
              { kind: "conflict", text: "敌人出现" },
              { kind: "turn", text: "意外转折" },
            ],
          },
        },
        reason: "为第三章生成 beats",
        destructive: false,
        dependsOn: [],
      }],
    });

    const parsed = parser.parseDraftProposal(raw);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.kind).toBe("update");
    expect(parsed.items[0]?.targetNodeId).toBe("node-123");
  });

  it("rejects duplicate agentItemId", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "dup", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "dup", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("duplicate agentItemId");
  });

  it("rejects duplicate tempId", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", tempId: "temp:x", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
        { agentItemId: "a2", tempId: "temp:x", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: [] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("duplicate tempId");
  });

  it("rejects unknown dependsOn ref", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: ["nonexistent"] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("unknown dependsOn");
  });

  it("rejects self-dependency", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "a1", kind: "create", patch: {}, reason: "r", destructive: false, dependsOn: ["a1"] },
      ],
    });
    expect(() => parser.parseDraftProposal(raw)).toThrow("self-dependency");
  });

  it("handles restructure mode with mixed items", () => {
    const raw = wrapResponse({
      items: [
        { agentItemId: "r1", kind: "move", targetNodeId: "ch-5", patch: { newParentId: "vol-2", position: 0 }, reason: "移到第二卷", destructive: false, dependsOn: [] },
        { agentItemId: "r2", kind: "delete", targetNodeId: "ch-3", patch: {}, reason: "合并入第二章", destructive: true, dependsOn: [] },
        { agentItemId: "r3", kind: "update", targetNodeId: "ch-2", patch: { title: "第二章（合并）" }, reason: "合并后更新标题", destructive: false, dependsOn: ["r2"] },
      ],
    });

    const parsed = parser.parseDraftProposal(raw);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[1]?.destructive).toBe(true);
    expect(parsed.items[2]?.dependsOn).toEqual(["r2"]);
  });
});

describe("OutlinerAgent.buildUserMessage", () => {
  it("cold-start message includes premise, tone, genre, targetWords, rootId", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const input: OutlinerInput = {
      mode: "cold-start",
      context: { premise: "修仙世界", tone: "热血", genre: "玄幻", targetWords: 200000 },
      outlineSnapshot: doc,
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("修仙世界");
    expect(msg).toContain("热血");
    expect(msg).toContain("玄幻");
    expect(msg).toContain("200000");
    expect(msg).toContain(doc.rootId);
  });

  it("cold-start message includes opening constraints (C2)", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const input: OutlinerInput = {
      mode: "cold-start",
      context: { premise: "修仙世界", tone: "热血", genre: "玄幻", targetWords: 200000 },
      outlineSnapshot: doc,
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("开篇硬约束");
    expect(msg).toContain("折射切点");
    expect(msg).toContain("有名字角色 ≤ 3");
    expect(msg).toContain("主角首次出场即具象");
    expect(msg).toContain("禁全景大场景");
  });

  it("volume-expand message includes volumeId, siblings, bookBible", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第一卷",
        existingSiblingTitles: ["第二卷"],
        existingChapters: [],
        bookBibleSummary: "一个少年的成长",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("vol-1");
    expect(msg).toContain("第一卷");
    expect(msg).toContain("第二卷");
    expect(msg).toContain("一个少年的成长");
    expect(msg).toContain("卷内四要素");
    expect(msg).toContain("叙事诉求");
    expect(msg).toContain("核心阻碍");
    expect(msg).toContain("破局方法");
    expect(msg).toContain("情感锚点");
  });

  it("volume-expand message lists existing chapters and forbids recreating them", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第一卷",
        existingSiblingTitles: [],
        existingChapters: [
          { title: "第1章", summary: "主角绑定疑点系统，锁定首个嫌疑人", written: true },
        ],
        bookBibleSummary: "悬疑",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    // The volume's existing chapters must be surfaced so the LLM continues
    // after them instead of regenerating the 卷首章 (which the user already
    // wrote a full pipeline for).
    expect(msg).toContain("本卷已有章节");
    expect(msg).toContain("第1章");
    expect(msg).toContain("主角绑定疑点系统");
    expect(msg).toContain("已写正文");
    expect(msg).toContain("承接");
    expect(msg).toMatch(/不得重复|不要重复|绝不重新生成|禁止重复|不得重新生成/);
  });

  it("volume-expand message asks for a volumeComplete boolean", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第一卷",
        existingSiblingTitles: [],
        existingChapters: [{ title: "第1章", summary: "开端", written: true }],
        bookBibleSummary: "悬疑",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("volumeComplete");
    expect(msg).toContain("布尔");
    expect(msg).toContain("本卷是否已展开完整");
  });

  it("volume-expand parse preserves volumeComplete from the model response", () => {
    const raw = wrapResponse({
      items: [{
        agentItemId: "ch1",
        tempId: "temp:ch1",
        kind: "create",
        patch: { type: "chapter", title: "第2章" },
        reason: "补足卷内推进",
        destructive: false,
        dependsOn: [],
      }],
      volumeComplete: false,
      rationale: "本卷仍需继续展开",
    });

    const parsed = parser.parseDraftProposal(raw);

    expect(parsed.volumeComplete).toBe(false);
  });

  it("volume-expand injects chapter budget when target + expected provided", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第三卷",
        existingSiblingTitles: [],
        existingChapters: [{ title: "第12章", summary: "卷初", written: false }],
        bookBibleSummary: "玄幻",
        targetChapterCount: 60,
        expectedChapterCount: 12,
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toMatch(/目标章数[：:]\s*60/);
    expect(msg).toMatch(/本次.{0,10}12\s*章|约\s*12\s*章/);
    expect(msg).toMatch(/未达.{0,6}目标.{0,12}不.{0,6}(提前)?收|不.{0,4}提前.{0,4}收束/);
    expect(msg).toMatch(/(且|并|，).{0,6}(累计|已).{0,4}达.{0,6}目标|未达目标.{0,12}(必须|仍).{0,6}补|优先.{0,16}留空/);
  });

  it("volume-expand volumeComplete instruction is target-aware when target provided", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第三卷",
        existingSiblingTitles: [],
        existingChapters: [{ title: "第12章", summary: "卷初", written: false }],
        bookBibleSummary: "玄幻",
        targetChapterCount: 60,
        expectedChapterCount: 12,
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("volumeComplete");
    expect(msg).toMatch(/(≥|大于等于|达到|不少于).{0,10}目标|目标章数.{0,8}(才|时).{0,4}true/);
  });

  it("volume-expand falls back to AI self-judgement when target absent (degradation)", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第三卷",
        existingSiblingTitles: [],
        existingChapters: [{ title: "第1章", summary: "开端", written: true }],
        bookBibleSummary: "玄幻",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).not.toContain("本卷章数预算");
    expect(msg).not.toContain("目标章数");
    expect(msg).not.toMatch(/未达.{0,6}目标.{0,12}不(提前)?收/);
    expect(msg).toContain("10-30 章");
    expect(msg).toContain("volumeComplete");
    expect(msg).toContain("卷内四要素");
  });

  it("volume-expand message handles an empty volume (no existing chapters)", () => {
    const input: OutlinerInput = {
      mode: "volume-expand",
      context: {
        volumeId: "vol-1",
        volumeTitle: "第一卷",
        existingSiblingTitles: [],
        existingChapters: [],
        bookBibleSummary: "悬疑",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);
    expect(msg).toContain("本卷已有章节");
    expect(msg).toContain("本卷暂无章节");
  });

  it("single-chapter message includes nodeId, neighbors, bookBible", () => {
    const input: OutlinerInput = {
      mode: "single-chapter",
      context: {
        nodeId: "ch-5",
        chapterNumber: 5,
        chapterTitle: "夜探",
        neighborSummaries: [{ chapter: 4, title: "伏笔", summary: "发现线索" }],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("ch-5");
    expect(msg).toContain("夜探");
    expect(msg).toContain("发现线索");
    expect(msg).toContain("章纲自检");
    expect(msg).toContain("极简概括");
    expect(msg).toContain("有效信息点");
    expect(msg).toContain("伏笔管理");
    expect(msg).toContain("不得凭空编造");
  });

  it("single-chapter message for chapter 1 includes opening constraints (C2)", () => {
    const input: OutlinerInput = {
      mode: "single-chapter",
      context: {
        nodeId: "ch-1",
        chapterNumber: 1,
        chapterTitle: "开端",
        neighborSummaries: [],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("开篇硬约束");
    expect(msg).toContain("折射切点");
    expect(msg).toContain("有名字角色 ≤ 3");
    expect(msg).toContain("主角首次出场即具象");
  });

  it("single-chapter message for chapter > 1 does NOT include opening constraints (C2)", () => {
    const input: OutlinerInput = {
      mode: "single-chapter",
      context: {
        nodeId: "ch-5",
        chapterNumber: 5,
        chapterTitle: "夜探",
        neighborSummaries: [{ chapter: 4, title: "伏笔", summary: "发现线索" }],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).not.toContain("开篇硬约束");
    expect(msg).not.toContain("折射切点");
  });

  it("single-chapter message does not prescribe fixed chapter-role tag wording", () => {
    const input: OutlinerInput = {
      mode: "single-chapter",
      context: {
        nodeId: "ch-2",
        chapterNumber: 2,
        chapterTitle: "第一次选择",
        neighborSummaries: [],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).not.toContain("铺垫章 / 高潮章 / 过渡章 / 收束章");
    expect(msg).toContain("不要把本章固定标记为");
    expect(msg).toContain("建议标签");
  });

  it("restructure message includes selectedNodeIds and tree snapshot", () => {
    const input: OutlinerInput = {
      mode: "restructure",
      context: {
        selectedNodeIds: ["ch-1", "ch-2", "ch-3"],
        treeSnapshot: "Vol1 > Ch1, Ch2, Ch3",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("ch-1");
    expect(msg).toContain("ch-2");
    expect(msg).toContain("Vol1 > Ch1, Ch2, Ch3");
    expect(msg).toContain("patch.newParentId");
    expect(msg).not.toContain("move.patch.parentId");
  });

  it("chapter-create message instructs ONE create chapter under parentId with synopsis+beats", () => {
    const input: OutlinerInput = {
      mode: "chapter-create",
      context: {
        parentId: "vol-1",
        chapterNumber: 6,
        neighborSummaries: [{ chapter: 5, title: "夜探", summary: "线索浮现" }],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    // Emits a CREATE chapter (not an update of an existing node).
    expect(msg).toContain("create");
    expect(msg).toContain("vol-1"); // new chapter's parentId
    expect(msg).toContain("第 6 章");
    expect(msg).toContain("线索浮现"); // neighbor continuity for the new chapter
    expect(msg).toContain("synopsis");
    expect(msg).toContain("章纲自检");
    // Must NOT instruct an update targeting an existing node (the old bug
    // routed "AI 起本节" through single-chapter update of the last chapter).
    expect(msg).not.toContain("targetNodeId");
    expect(msg).not.toContain("kind: update");
  });

  it("chapter-create message for chapter 1 includes opening constraints (C2)", () => {
    const input: OutlinerInput = {
      mode: "chapter-create",
      context: {
        parentId: "book-1",
        chapterNumber: 1,
        neighborSummaries: [],
        bookBibleSummary: "悬疑推理",
      },
      outlineSnapshot: createEmptyOutlineDocument("book-1", "Test"),
    };

    const msg = messageBuilder.buildUserMessage(input, stubCtx);

    expect(msg).toContain("开篇硬约束");
    expect(msg).toContain("折射切点");
  });
});

describe("OutlinerAgent system prompt (v0.3)", () => {
  const agent = new OutlinerAgent();
  const loader = agent as unknown as { loadOwnPrompt(): { systemPrompt: string } };

  it("includes 刚性穹顶 section with 4回证 points", () => {
    const prompt = loader.loadOwnPrompt();
    expect(prompt.systemPrompt).toContain("刚性穹顶");
    expect(prompt.systemPrompt).toContain("题材/类型/流派");
    expect(prompt.systemPrompt).toContain("核心情绪底色");
    expect(prompt.systemPrompt).toContain("主角初始匮乏");
    expect(prompt.systemPrompt).toContain("终极目标");
    expect(prompt.systemPrompt).toContain("cold-start 例外");
  });

  it("self-check includes 3-layer-outline skill's 5 dimensions", () => {
    const prompt = loader.loadOwnPrompt();
    expect(prompt.systemPrompt).toContain("刚性穹顶");
    expect(prompt.systemPrompt).toContain("机械降神");
    expect(prompt.systemPrompt).toContain("阶段性推动");
    expect(prompt.systemPrompt).toContain("水章");
    expect(prompt.systemPrompt).toContain("情感连接");
  });

  it("self-check retains v0.2 tempId/dependsOn/rationale guards", () => {
    const prompt = loader.loadOwnPrompt();
    expect(prompt.systemPrompt).toContain("tempId");
    expect(prompt.systemPrompt).toContain("dependsOn");
    expect(prompt.systemPrompt).toContain("rationale");
  });

  it("self-check includes beat anti-AI wording constraint (C4)", () => {
    const prompt = loader.loadOwnPrompt();
    expect(prompt.systemPrompt).toContain("去 AI 味");
    expect(prompt.systemPrompt).toContain("明白/领悟/释然/升华");
    expect(prompt.systemPrompt).toContain("心里一沉");
    expect(prompt.systemPrompt).toContain("触发事件");
  });
});

describe("OutlinerAgent integration", () => {
  it("cold-start invoke returns valid DraftProposal", async () => {
    const cannedResponse = wrapResponse({
      items: [
        { agentItemId: "v1", tempId: "temp:vol1", kind: "create", patch: { type: "volume", title: "第一卷·起源" }, reason: "开篇", destructive: false, dependsOn: [] },
        { agentItemId: "v2", tempId: "temp:vol2", kind: "create", patch: { type: "volume", title: "第二卷·崛起" }, reason: "发展", destructive: false, dependsOn: [] },
        { agentItemId: "v3", tempId: "temp:vol3", kind: "create", patch: { type: "volume", title: "第三卷·风暴" }, reason: "高潮", destructive: false, dependsOn: [] },
      ],
      rationale: "三卷结构：起承转合",
    });

    const { ctx, provider } = buildHarness();
    provider.when((req) => req.agent === "outliner", cannedResponse);

    const registry = new AgentRegistry();
    const invokeAgent = new OutlinerAgent();
    registry.register(invokeAgent);
    expect(registry.has("outliner")).toBe(true);

    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const input: OutlinerInput = {
      mode: "cold-start",
      context: { premise: "修仙", tone: "热血", genre: "玄幻", targetWords: 200000 },
      outlineSnapshot: doc,
    };

    const result = await invokeAgent.invoke(input, ctx);

    expect(result.items).toHaveLength(3);
    expect(result.items[0]?.tempId).toBe("temp:vol1");
    expect(result.items[0]?.kind).toBe("create");
    expect(DraftProposalSchema.safeParse(result).success).toBe(true);
  });

  it("single-chapter invoke returns update item with beats", async () => {
    const cannedResponse = wrapResponse({
      items: [{
        agentItemId: "ch5-update",
        kind: "update",
        targetNodeId: "node-ch5",
        patch: {
          synopsis: {
            summary: "主角潜入敌营",
            beats: [
              { kind: "premise", text: "接到潜入任务" },
              { kind: "hook", text: "发现内鬼线索" },
              { kind: "conflict", text: "身份暴露" },
              { kind: "turn", text: "意外获得盟友" },
            ],
          },
        },
        reason: "为第五章生成完整 beats",
        destructive: false,
        dependsOn: [],
      }],
    });

    const { ctx, provider } = buildHarness();
    provider.when((req) => req.agent === "outliner", cannedResponse);

    const doc = createEmptyOutlineDocument("book-1", "Test");
    const input: OutlinerInput = {
      mode: "single-chapter",
      context: {
        nodeId: "node-ch5",
        chapterNumber: 5,
        chapterTitle: "夜探",
        neighborSummaries: [{ chapter: 4, title: "前章", summary: "铺垫" }],
        bookBibleSummary: "悬疑武侠",
      },
      outlineSnapshot: doc,
    };

    const result = await new OutlinerAgent().invoke(input, ctx);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind).toBe("update");
    expect(result.items[0]?.targetNodeId).toBe("node-ch5");
  });

  it("chapter-create invoke stamps the system chapter number onto create patches", async () => {
    const cannedResponse = wrapResponse({
      items: [{
        agentItemId: "ch3-create",
        tempId: "temp:ch3",
        kind: "create",
        patch: {
          type: "chapter",
          pipelineChapter: 99,
          title: "暗潮回响",
          synopsis: {
            summary: "主角追查新线索。",
            beats: [
              { kind: "premise", text: "线索指向旧案" },
              { kind: "conflict", text: "证人突然失踪" },
              { kind: "turn", text: "留下反向诱饵" },
              { kind: "payoff", text: "主角锁定下一处地点" },
            ],
          },
        },
        reason: "承接前章线索",
        destructive: false,
        dependsOn: [],
      }],
    });

    const { ctx, provider } = buildHarness();
    provider.when((req) => req.agent === "outliner", cannedResponse);

    const doc = createEmptyOutlineDocument("book-1", "Test");
    const input: OutlinerInput = {
      mode: "chapter-create",
      context: {
        parentId: "vol-1",
        chapterNumber: 3,
        neighborSummaries: [{ chapter: 2, title: "前章", summary: "旧案浮出水面" }],
        bookBibleSummary: "悬疑武侠",
      },
      outlineSnapshot: doc,
    };

    const result = await new OutlinerAgent().invoke(input, ctx);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.kind).toBe("create");
    expect(result.items[0]?.patch).toMatchObject({
      type: "chapter",
      pipelineChapter: 3,
    });
  });
});
