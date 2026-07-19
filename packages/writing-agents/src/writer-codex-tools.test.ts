import { describe, expect, it } from "vitest";
import type {
  AgentContext,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
  AgentStreamEvent,
  AgentToolHost,
  Tool,
  ToolCall,
} from "@muses/writing-core";
import { EventBus } from "@muses/writing-core";
import { WriterAgent, type WriterInput } from "./writer.js";

const TOOLS: readonly Tool[] = [
  {
    name: "search_codex",
    description: "Search visible Codex entries.",
    parameters: { type: "object", properties: {} } as never,
  },
  {
    name: "read_codex_entry",
    description: "Read one visible Codex entry.",
    parameters: { type: "object", properties: {} } as never,
  },
];

const COMPLETE = [
  "=== CHAPTER_TITLE ===",
  "夜行",
  "=== CHAPTER_CONTENT ===",
  "夜色压住长街，沈砚循着雨水里的脚印走进旧巷。",
  "=== CHAPTER_END ===",
].join("\n");

function result(
  content: string,
  options: { toolCalls?: ToolCall[]; stopReason?: string } = {},
): AgentRuntimeResult {
  return {
    content,
    sessionId: "writer-codex-tools",
    tokens: { prompt: 10, completion: 20 },
    ...(options.toolCalls ? { toolCalls: options.toolCalls } : {}),
    ...(options.stopReason ? { stopReason: options.stopReason } : {}),
  } as AgentRuntimeResult;
}

function call(index: number): ToolCall {
  return {
    type: "toolCall",
    id: `call-${index}`,
    name: index % 2 === 0 ? "read_codex_entry" : "search_codex",
    arguments: index % 2 === 0
      ? { id: "codex:character:shen" }
      : { query: "沈砚" },
  } as ToolCall;
}

function input(): WriterInput {
  return {
    context: {
      contextPackage: {
        plan: { frontmatter: { chapter: 1 } },
        recentSummaries: [],
        relevantHooks: [],
        relevantCharacters: [],
        relevantRoles: [],
        relevantFacts: [],
        relevantWorldRules: [],
        relevantCheats: [],
      },
      ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [] },
      styleAnchors: [],
    } as never,
    memo: "沈砚进入旧巷",
    targetWords: 10,
  };
}

function harness(replies: AgentRuntimeResult[]): {
  ctx: AgentContext;
  requests: AgentRuntimeRequest[];
  executed: ToolCall[];
  events: AgentStreamEvent[];
} {
  const requests: AgentRuntimeRequest[] = [];
  const executed: ToolCall[] = [];
  const events: AgentStreamEvent[] = [];
  const runtime = {
    async execute(request: AgentRuntimeRequest) {
      requests.push(request);
      return replies[Math.min(requests.length - 1, replies.length - 1)]!;
    },
    async stream() {
      throw new Error("unexpected stream call");
    },
  } as AgentRuntime;
  const toolHost: AgentToolHost = {
    attemptId: "writer-codex-read-1",
    draft: {
      chapter: 1,
      attemptId: "writer-codex-read-1",
      revision: "readonly",
      text: "",
      path: "",
    },
    tools: TOOLS,
    async executeTool(toolCall) {
      executed.push(toolCall);
      return {
        ok: true,
        content: JSON.stringify({ id: "codex:character:shen", name: "沈砚" }),
      };
    },
  };
  return {
    ctx: {
      runtime,
      bus: new EventBus(),
      bookId: "book-1",
      chapter: 1,
      stage: "writing",
      route: {
        matched: true,
        provider: "mock",
        model: "mock-model",
        temperature: 0.5,
      },
      toolHost,
      onAgentEvent: (event) => events.push(event),
    },
    requests,
    executed,
    events,
  };
}

describe("Writer Codex read-tool loop", () => {
  it("executes read tools and carries results into the final prose request", async () => {
    const h = harness([
      result("", { toolCalls: [call(1)] }),
      result("READY_TO_WRITE"),
      result(COMPLETE),
    ]);

    const output = await new WriterAgent().invoke(input(), h.ctx);

    expect(output.chapterTitle).toBe("夜行");
    expect(h.executed.map((item) => item.name)).toEqual(["search_codex"]);
    expect(h.requests).toHaveLength(3);
    expect(h.requests[0]?.tools?.map((tool) => tool.name)).toEqual([
      "search_codex",
      "read_codex_entry",
    ]);
    expect(h.requests[1]?.messages.at(-1)?.content).toContain(
      "codex:character:shen",
    );
    expect(h.requests[2]?.tools).toBeUndefined();
    expect(h.events.map((event) => event.type)).toEqual([
      "tool-call",
      "tool-result",
    ]);
  });

  it("keeps eight Codex tool rounds independent from prose continuation rounds", async () => {
    const toolReplies = Array.from({ length: 8 }, (_, index) =>
      result("", { toolCalls: [call(index + 1)] }),
    );
    const partial = [
      "=== CHAPTER_TITLE ===",
      "夜行",
      "=== CHAPTER_CONTENT ===",
      "夜色压住长街，沈砚",
    ].join("\n");
    const h = harness([
      ...toolReplies,
      result("READY_TO_WRITE"),
      result(partial, { stopReason: "length" }),
      result("循着雨水里的脚印走进旧巷。\n=== CHAPTER_END ==="),
    ]);

    const output = await new WriterAgent().invoke(input(), h.ctx);

    expect(h.executed).toHaveLength(8);
    expect(h.requests).toHaveLength(11);
    expect(output.chapterText).toContain("走进旧巷");
    expect(h.requests.at(-1)?.messages.at(-1)?.content).toContain("CHAPTER_END");
    expect(h.requests.at(-1)?.tools).toBeUndefined();
  });

  it("rejects a ninth Codex tool round", async () => {
    const h = harness(
      Array.from({ length: 9 }, (_, index) =>
        result("", { toolCalls: [call(index + 1)] }),
      ),
    );

    await expect(new WriterAgent().invoke(input(), h.ctx)).rejects.toThrow(
      /max Codex tool rounds exceeded \(8\)/,
    );
    expect(h.executed).toHaveLength(8);
    expect(h.requests).toHaveLength(9);
  });

  it("does not stream exploratory text from a tool-call round", async () => {
    const replies = [
      result(
        "=== CHAPTER_TITLE ===\nEXPLORATORY_SENTINEL_TEXT",
        { toolCalls: [call(1)] },
      ),
      result("READY_TO_WRITE"),
      result(COMPLETE),
    ];
    const requests: AgentRuntimeRequest[] = [];
    const streamed: string[] = [];
    const h = harness([]);
    let replyIndex = 0;
    const runtime: AgentRuntime = {
      async execute() {
        throw new Error("unexpected buffered execute");
      },
      async stream(
        request: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ) {
        requests.push(request);
        const reply = replies[Math.min(replyIndex, replies.length - 1)]!;
        replyIndex += 1;
        callbacks.onTextDelta?.(reply.content);
        for (const toolCall of reply.toolCalls ?? []) {
          callbacks.onToolCall?.(toolCall);
        }
        return reply;
      },
    };
    const ctx: AgentContext = {
      ...h.ctx,
      runtime,
      onAgentDelta: (delta) => {
        if (delta.kind === "text") streamed.push(delta.delta);
      },
    };

    await new WriterAgent().invoke(input(), ctx);

    expect(requests).toHaveLength(3);
    expect(streamed.join("\n")).toContain("夜色压住长街");
    expect(streamed.join("\n")).not.toContain("EXPLORATORY_SENTINEL_TEXT");
  });

  it("streams final prose incrementally once the opening sentinel is known", async () => {
    const h = harness([]);
    const streamed: string[] = [];
    let observedBeforeResolve = false;
    let round = 0;
    const runtime: AgentRuntime = {
      async execute() {
        throw new Error("unexpected execute");
      },
      async stream(
        _request: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ) {
        round += 1;
        if (round === 1) {
          callbacks.onTextDelta?.("READY_TO_WRITE");
          return result("READY_TO_WRITE");
        }
        callbacks.onTextDelta?.("=== CHAPTER_");
        callbacks.onTextDelta?.("TITLE ===\n夜行\n");
        observedBeforeResolve = streamed.join("").includes("夜行");
        callbacks.onTextDelta?.(
          "=== CHAPTER_CONTENT ===\n夜色压住长街，沈砚循着雨水里的脚印走进旧巷。\n=== CHAPTER_END ===",
        );
        return result(COMPLETE);
      },
    };

    await new WriterAgent().invoke(input(), {
      ...h.ctx,
      runtime,
      onAgentDelta: (delta) => {
        if (delta.kind === "text") streamed.push(delta.delta);
      },
    });

    expect(observedBeforeResolve).toBe(true);
    expect(streamed.join("")).toContain("=== CHAPTER_TITLE ===\n夜行");
  });

  it("preserves a recognisable partial chapter prefix when streaming aborts", async () => {
    const h = harness([]);
    const streamed: string[] = [];
    const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
    let round = 0;
    const runtime: AgentRuntime = {
      async execute() {
        throw new Error("unexpected execute");
      },
      async stream(
        _request: AgentRuntimeRequest,
        callbacks: AgentRuntimeStreamCallbacks,
      ) {
        round += 1;
        if (round === 1) {
          callbacks.onTextDelta?.("READY_TO_WRITE");
          return result("READY_TO_WRITE");
        }
        callbacks.onTextDelta?.("好的，继续。\n=== CHAPTER_");
        throw abortError;
      },
    };

    await expect(new WriterAgent().invoke(input(), {
      ...h.ctx,
      runtime,
      onAgentDelta: (delta) => {
        if (delta.kind === "text") streamed.push(delta.delta);
      },
    })).rejects.toMatchObject({ name: "AbortError" });

    expect(streamed.join("")).toBe("好的，继续。\n=== CHAPTER_");
  });

  it("strips Codex tools from corrective prose requests", async () => {
    const short = [
      "=== CHAPTER_TITLE ===",
      "短章",
      "=== CHAPTER_CONTENT ===",
      "太短。",
      "=== CHAPTER_END ===",
    ].join("\n");
    const repaired = [
      "=== CHAPTER_TITLE ===",
      "修复章",
      "=== CHAPTER_CONTENT ===",
      "足".repeat(70),
      "=== CHAPTER_END ===",
    ].join("\n");
    const h = harness([
      result("READY_TO_WRITE"),
      result(short),
      result(repaired),
    ]);

    const output = await new WriterAgent().invoke(
      { ...input(), targetWords: 100 },
      h.ctx,
    );

    expect(output.chapterTitle).toBe("修复章");
    expect(h.requests).toHaveLength(3);
    expect(h.requests[0]?.tools).toHaveLength(2);
    expect(h.requests[1]?.tools).toBeUndefined();
    expect(h.requests[2]?.tools).toBeUndefined();
  });
});
