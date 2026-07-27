/**
 * Reviser edit-tool loop tests (Ship 4).
 *
 * Fake runtime returns scripted AgentRuntimeResults (with toolCalls);
 * the tool host is a real DraftEditScratch + executeDraftToolCall so the
 * loop is exercised against real validation semantics.
 */

import { describe, expect, it } from "vitest";
import type { ToolCall } from "@muses/writing-core";
import type {
  AgentContext,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentStreamEvent,
  AgentToolHost,
} from "@muses/writing-core";
import {
  DRAFT_EDIT_TOOLS,
  EventBus,
  SEMANTIC_BOOK_BIBLE_TOOLS,
  createDraftEditScratch,
  draftRevision,
  executeDraftToolCall,
} from "@muses/writing-core";
import type { AuditIssue, RouteSpec } from "@muses/writing-contracts";
import {
  defaultReviserBoundsForToolMode,
  runReviserToolLoop,
  type ReviserToolLoopInput,
} from "./reviser-tool-loop.js";
import type { Tool } from "@earendil-works/pi-ai";

const DRAFT_TEXT = "第一段。\n\n第二段有问题。\n\n第三段。";

type ScriptedReply =
  | { readonly content?: string; readonly toolCalls?: ToolCall[] }
  | ((req: AgentRuntimeRequest) => { readonly content?: string; readonly toolCalls?: ToolCall[] });

function buildHarness(replies: ScriptedReply[], opts: {
  readonly signal?: AbortSignal;
  readonly continuationFrom?: string;
  readonly hangUntilAbort?: boolean;
  readonly tools?: readonly Tool[];
  readonly draftText?: string;
} = {}): {
  ctx: AgentContext;
  requests: AgentRuntimeRequest[];
  scratch: ReturnType<typeof createDraftEditScratch>;
  events: AgentStreamEvent[];
} {
  const bus = new EventBus();
  const requests: AgentRuntimeRequest[] = [];
  const events: AgentStreamEvent[] = [];
  const queue = [...replies];
  const execute = async (req: AgentRuntimeRequest): Promise<AgentRuntimeResult> => {
    requests.push(req);
    if (req.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }
    if (opts.hangUntilAbort) {
      await new Promise<never>((_, reject) => {
        req.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        }, { once: true });
      });
    }
    const next = queue.shift();
    if (next === undefined) throw new Error("fake runtime: no scripted reply left");
    const reply = typeof next === "function" ? next(req) : next;
    return {
      content: reply.content ?? "",
      ...(reply.toolCalls !== undefined ? { toolCalls: reply.toolCalls } : {}),
      sessionId: "session-mock",
    };
  };
  const draftText = opts.draftText ?? DRAFT_TEXT;
  const scratch = createDraftEditScratch({ attemptId: "attempt-rev-1", text: draftText });
  const toolHost: AgentToolHost = {
    attemptId: "attempt-rev-1",
    draft: {
      chapter: 7,
      attemptId: "attempt-base-1",
      revision: draftRevision(draftText),
      text: draftText,
      path: ".swarm/drafts/0007/draft.md",
    },
    tools: opts.tools ?? DRAFT_EDIT_TOOLS,
    executeTool: (call) => executeDraftToolCall(scratch, call),
  };
  const route: RouteSpec = { provider: "mock", model: "mock-model", temperature: 0.5, matched: true };
  const ctx: AgentContext = {
    runtime: { execute, stream: async (req) => execute(req) },
    bus,
    bookId: "book-test",
    chapter: 7,
    stage: "revising",
    route,
    toolHost,
    onAgentEvent: (event) => events.push(event),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.continuationFrom !== undefined
      ? ({ continuationFrom: opts.continuationFrom } as Partial<AgentContext>)
      : {}),
  } as AgentContext;
  return { ctx, requests, scratch, events };
}

function buildInput(): ReviserToolLoopInput {
  const issues: AuditIssue[] = [{
    id: "issue-1",
    severity: "warn",
    dimension: "Pacing",
    description: "第二段拖沓",
    suggestion: "收紧第二段",
  }];
  return {
    mode: "polish",
    issues,
    chapterNumber: 7,
    chapterTitle: "第七章",
  };
}

function replaceCall(id: string, baselineRevision: string): ToolCall {
  return {
    id,
    name: "replace_range",
    arguments: {
      baselineRevision,
      charStart: DRAFT_TEXT.indexOf("第二段有问题。"),
      charEnd: DRAFT_TEXT.indexOf("第二段有问题。") + "第二段有问题。".length,
      oldText: "第二段有问题。",
      newText: "第二段已收紧。",
      issueIds: ["issue-1"],
      summary: "收紧第二段",
    },
  } as ToolCall;
}

function finishCall(id: string): ToolCall {
  return {
    id,
    name: "finish_revision",
    arguments: { fixedIssueIds: ["issue-1"], summary: "完成第二段修复" },
  } as ToolCall;
}

describe("runReviserToolLoop", () => {

  it("semantic prompts demand point-by-point substantive follow-through", async () => {
    // gpt-5.5 (2026-07-27, three reviser.terminal rows): mutations=1,
    // netChanged=true, summary "已补强XX" — a real but minimal edit against a
    // suggestion asking for several distinct changes. Near-original回传.
    const { ctx, requests } = buildHarness(
      [{ toolCalls: [finishCall("f1")] }],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS },
    );
    await runReviserToolLoop(
      { ...buildInput(), documentLabel: "设定稿 · 伏笔" },
      ctx,
    );
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";

    expect(system).toMatch(/逐点回应/);
    expect(system).toMatch(/列了几个要求就落实几个|不接受只挑最容易/);
    expect(system).toMatch(/重写到位|不是在原文上贴一句/);
    expect(system).toMatch(/多次 write_field/);
    // The finish summary has to account for each point, including refusals.
    expect(system).toMatch(/summary[\s\S]*每一点|每一点[\s\S]*落在/);
    expect(system).toMatch(/不落实.*理由|理由/);
  });

  it("carries the same follow-through clauses into codex_entries mode", async () => {
    // Codex mode is detected from the draft shape, not a separate tool set.
    const codexDraft = JSON.stringify(
      [{
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        data: { role: "protagonist" },
      }],
      null,
      2,
    );
    const { ctx, requests } = buildHarness(
      [{ toolCalls: [finishCall("f1")] }],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS, draftText: codexDraft },
    );
    await runReviserToolLoop(
      { ...buildInput(), documentLabel: "设定稿 · 角色" },
      ctx,
    );
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";

    expect(system).toMatch(/逐点回应/);
    expect(system).toMatch(/重写到位|不是在原文上贴一句/);
  });

  it("leaves the range-edit prompt free of the semantic follow-through clauses", async () => {
    // Range mode edits prose by anchor text; the semantic wording would be
    // misleading there and is a different contract.
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, requests } = buildHarness([
      { toolCalls: [replaceCall("call-1", baseline)] },
      { toolCalls: [finishCall("call-2")] },
    ]);
    await runReviserToolLoop(buildInput(), ctx);
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";

    expect(system).toContain("replace_range");
    expect(system).not.toMatch(/逐点回应/);
    expect(system).not.toMatch(/多次 write_field/);
  });


  it("finish with zero mutations → declined, not finished", async () => {
    // gpt-5.5 (2026-07-27, draft-14 storyframe) ended two sessions this way.
    // Rendering it as a successful revision is what made an empty result
    // acceptable in the toolbar.
    const { ctx, scratch } = buildHarness([
      {
        toolCalls: [{
          id: "call-1",
          name: "finish_revision",
          arguments: { fixedIssueIds: [], summary: "原文已满足该 issue，无需修改" },
        } as ToolCall],
      },
    ]);

    const result = await runReviserToolLoop(buildInput(), ctx);

    expect(result.status).toBe("declined");
    if (result.status !== "declined") return;
    // The model's reason is the whole point of the state — it must survive.
    expect(result.finish.summary).toBe("原文已满足该 issue，无需修改");
    expect(result.finish.fixedIssueIds).toEqual([]);
    expect(scratch.text).toBe(DRAFT_TEXT);
  });

  it("declines even when the model claims it fixed something without editing", async () => {
    const { ctx } = buildHarness([
      { toolCalls: [finishCall("call-1")] },
    ]);

    const result = await runReviserToolLoop(buildInput(), ctx);

    // finishCall claims issue-1 is fixed, but nothing was applied.
    expect(result.status).toBe("declined");
  });

  it("keeps finished when at least one edit landed", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx } = buildHarness([
      { toolCalls: [replaceCall("call-1", baseline)] },
      { toolCalls: [finishCall("call-2")] },
    ]);

    const result = await runReviserToolLoop(buildInput(), ctx);

    expect(result.status).toBe("finished");
  });

  it("declines a zero-mutation finish in semantic mode too", async () => {
    const { ctx } = buildHarness(
      [{
        toolCalls: [{
          id: "call-1",
          name: "finish_revision",
          arguments: { fixedIssueIds: [], summary: "语义目标本就正确" },
        } as ToolCall],
      }],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS },
    );

    const result = await runReviserToolLoop(
      { ...buildInput(), documentLabel: "设定稿 · 伏笔" },
      ctx,
    );

    expect(result.status).toBe("declined");
    if (result.status !== "declined") return;
    expect(result.finish.summary).toBe("语义目标本就正确");
  });

  it("applies edits then finish_revision → finished with claims", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, scratch, events } = buildHarness([
      { toolCalls: [replaceCall("call-1", baseline)] },
      { toolCalls: [finishCall("call-2")] },
    ]);

    const outcome = await runReviserToolLoop(buildInput(), ctx);

    expect(outcome.status).toBe("finished");
    if (outcome.status === "finished") {
      expect(outcome.finish.fixedIssueIds).toEqual(["issue-1"]);
      expect(outcome.rounds).toBe(2);
    }
    expect(scratch.text).toContain("第二段已收紧。");
    expect(scratch.applied).toHaveLength(1);
    expect(events.filter((e) => e.type === "tool-call")).toHaveLength(2);
    expect(events.filter((e) => e.type === "tool-result")).toHaveLength(2);
  });

  // 2026-06-12 ch27 field bug: opus-4.1 occasionally replies with plain text
  // mid-loop; instant fail-closed threw away whole rounds of applied edits
  // (two of three revise rounds died). A bounded nudge recovers the loop.
  it("text-only turn → nudged back to tools, loop recovers and finishes", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, requests } = buildHarness([
      { content: "我先说明一下修改思路……" },
      { toolCalls: [replaceCall("call-1", baseline)] },
      { toolCalls: [finishCall("call-2")] },
    ]);

    const outcome = await runReviserToolLoop(buildInput(), ctx);

    expect(outcome.status).toBe("finished");
    // The nudge turn keeps conversation fidelity: assistant text + a user
    // reminder are appended before the next dispatch.
    const secondMessages = requests[1]!.messages;
    expect(secondMessages.at(-2)?.role).toBe("assistant");
    expect(secondMessages.at(-2)?.content).toContain("修改思路");
    expect(secondMessages.at(-1)?.role).toBe("user");
    expect(secondMessages.at(-1)?.content).toContain("finish_revision");
  });

  it("tool turn resets the nudge budget (non-consecutive text-only turns)", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx } = buildHarness([
      { content: "说明一……" },
      { content: "说明二……" },
      { toolCalls: [replaceCall("call-1", baseline)] },
      { content: "再说明一……" },
      { content: "再说明二……" },
      { toolCalls: [finishCall("call-2")] },
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx);
    expect(outcome.status).toBe("finished");
  });

  it("persistent prose-only replies exhaust the nudges → failed/no_tool_calls", async () => {
    const { ctx } = buildHarness([
      { content: "我改好了，正文如下……" },
      { content: "好的，以下是修改说明……" },
      { content: "正文已经没有问题了。" },
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx);
    expect(outcome).toMatchObject({ status: "failed", code: "no_tool_calls" });
  });

  it("validation errors beyond maxToolErrors → failed/max_tool_errors", async () => {
    // re-anchoring: a bogus revision no longer fails — an unresolvable
    // oldText anchor is the canonical validation error now.
    const bad = (id: string): ToolCall => ({
      id,
      name: "replace_range",
      arguments: {
        baselineRevision: draftRevision(DRAFT_TEXT),
        oldText: "草稿里不存在的原文",
        newText: "任意",
        issueIds: ["issue-1"],
        summary: "锚不上",
      },
    } as ToolCall);
    const { ctx } = buildHarness([
      { toolCalls: [bad("c1")] },
      { toolCalls: [bad("c2")] },
      { toolCalls: [bad("c3")] },
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx, { maxToolErrors: 2 });
    expect(outcome).toMatchObject({ status: "failed", code: "max_tool_errors" });
  });

  it("max_tool_errors failure emits a degradation event carrying the rejected tool params (forensics)", async () => {
    // Live-run-triage E3/E4 (2026-07-04): 稿6/7 died on repeated tool
    // validation failures but the rejected params were unrecoverable (the
    // resumed run's recorder was detached). The failure path must persist
    // WHAT was rejected onto the bus so the next field occurrence is
    // diagnosable from the logs pane alone.
    const bad = (id: string): ToolCall => ({
      id,
      name: "replace_range",
      arguments: {
        baselineRevision: draftRevision(DRAFT_TEXT),
        oldText: "草稿里不存在的原文",
        newText: "任意",
        issueIds: ["issue-1"],
        summary: "锚不上",
      },
    } as ToolCall);
    const { ctx } = buildHarness([
      { toolCalls: [bad("c1")] },
      { toolCalls: [bad("c2")] },
      { toolCalls: [bad("c3")] },
    ]);
    const degradations: unknown[] = [];
    ctx.bus.onAny((event) => {
      if (event.type === "degradation") degradations.push(event);
    });
    const outcome = await runReviserToolLoop(buildInput(), ctx, { maxToolErrors: 2 });
    expect(outcome.status).toBe("failed");
    expect(degradations).toHaveLength(1);
    const deg = degradations[0] as { source: string; reason: string };
    expect(deg.source).toBe("reviser-tool-loop.max_tool_errors");
    expect(deg.reason).toContain("replace_range");
    // rejected oldText / error detail must be present (truncated is fine)
    expect(deg.reason).toContain("不存在的原文");
  });

  it("exceeding maxEditOps → failed/max_edit_ops", async () => {
    const { ctx } = buildHarness([
      ((req) => {
        void req;
        return { toolCalls: [replaceCall("c1", draftRevision(DRAFT_TEXT))] };
      }),
      ((req) => {
        void req;
        // second edit against the updated scratch revision
        return {
          toolCalls: [{
            id: "c2",
            name: "insert",
            arguments: {
              baselineRevision: draftRevision(DRAFT_TEXT.replace("第二段有问题。", "第二段已收紧。")),
              anchorText: "第一段。",
              position: "before",
              text: "新开头。",
              issueIds: ["issue-1"],
              summary: "补开头",
            },
          } as ToolCall],
        };
      }),
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx, { maxEditOps: 1 });
    expect(outcome).toMatchObject({ status: "failed", code: "max_edit_ops" });
  });

  it("never finishes within maxRounds → failed/max_rounds", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx } = buildHarness([
      { toolCalls: [replaceCall("c1", baseline)] },
      ((req) => {
        void req;
        return {
          toolCalls: [{
            id: "c2",
            name: "insert",
            arguments: {
              baselineRevision: draftRevision(DRAFT_TEXT.replace("第二段有问题。", "第二段已收紧。")),
              anchorText: "第一段。",
              position: "before",
              text: "再补一句。",
              issueIds: [],
              summary: "补一句",
            },
          } as ToolCall],
        };
      }),
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx, { maxRounds: 2 });
    expect(outcome).toMatchObject({ status: "failed", code: "max_rounds" });
  });

  it("user abort rethrows AbortError", async () => {
    const controller = new AbortController();
    controller.abort();
    const { ctx } = buildHarness([{ content: "unused" }], { signal: controller.signal });
    await expect(runReviserToolLoop(buildInput(), ctx)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("wall clock timeout → failed/timeout when ctx.signal not aborted", async () => {
    const { ctx } = buildHarness([{ content: "unused" }], { hangUntilAbort: true });
    const outcome = await runReviserToolLoop(buildInput(), ctx, { wallClockMs: 25 });
    expect(outcome).toMatchObject({ status: "failed", code: "timeout" });
  });

  it("feeds tool validation error text back to the model as user message", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const badAnchor: ToolCall = {
      id: "c1",
      name: "replace_range",
      arguments: {
        baselineRevision: baseline,
        oldText: "草稿里不存在的原文",
        newText: "任意",
        issueIds: ["issue-1"],
        summary: "锚不上",
      },
    } as ToolCall;
    const { ctx, requests } = buildHarness([
      { toolCalls: [badAnchor] },
      { toolCalls: [replaceCall("c2", baseline)] },
      { toolCalls: [finishCall("c3")] },
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx);
    expect(outcome.status).toBe("finished");
    const secondRequest = requests[1]!;
    const feedback = secondRequest.messages.filter((m) => m.role === "user").at(-1);
    expect(feedback?.content).toContain("old_text_mismatch");
  });

  it("a batch sharing one pre-batch baselineRevision all lands (E13 regression, loop level)", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const batch: ToolCall[] = [
      replaceCall("c1", baseline),
      {
        id: "c2",
        name: "insert",
        arguments: {
          baselineRevision: baseline, // NOT updated — same pre-batch echo
          anchorText: "第三段。",
          position: "after",
          text: "第四段补写。",
          issueIds: ["issue-1"],
          summary: "批量第二刀",
        },
      } as ToolCall,
    ];
    const { ctx, scratch } = buildHarness([
      { toolCalls: batch },
      { toolCalls: [finishCall("c3")] },
    ]);
    const outcome = await runReviserToolLoop(buildInput(), ctx);
    expect(outcome.status).toBe("finished");
    expect(scratch.applied).toHaveLength(2);
    expect(scratch.text).toContain("第二段已收紧。");
    expect(scratch.text).toContain("第四段补写。");
  });

  it("does not include continuationFrom messages", async () => {
    const { ctx, requests } = buildHarness(
      [{ toolCalls: [finishCall("c1")] }],
      { continuationFrom: "上次中断的整章输出……" },
    );
    await runReviserToolLoop(buildInput(), ctx);
    expect(requests[0]!.messages).toHaveLength(2);
    expect(requests[0]!.messages.some((m) => m.content.includes("上次中断"))).toBe(false);
  });

  it("renders tasteSpec into the tool-loop user message without changing the system prompt", async () => {
    const { ctx, requests } = buildHarness([{ toolCalls: [finishCall("c1")] }]);
    const tasteSpec = "[taste·必须] 禁用塑料热血词（禁用：燃爆、炸裂）";

    await runReviserToolLoop({ ...buildInput(), tasteSpec }, ctx);

    expect(requests[0]!.messages[0]!.content).not.toContain(tasteSpec);
    expect(requests[0]!.messages[1]!.content).toContain("## 用户口味规则（去AI味，改稿时必须遵守）");
    expect(requests[0]!.messages[1]!.content).toContain(tasteSpec);
  });

  it("keeps the tool-loop user message unchanged when tasteSpec is omitted", async () => {
    const { ctx, requests } = buildHarness([{ toolCalls: [finishCall("c1")] }]);

    await runReviserToolLoop(buildInput(), ctx);

    expect(requests[0]!.messages[1]!.content).not.toContain("用户口味规则");
    expect(requests[0]!.messages[1]!.content).not.toContain("taste·必须");
  });

  it("uses host-neutral system wording when documentLabel is set (§4.5.2)", async () => {
    const { ctx, requests } = buildHarness([{ toolCalls: [finishCall("c1")] }]);

    await runReviserToolLoop({
      ...buildInput(),
      documentLabel: "设定稿 · 角色",
    }, ctx);

    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("对文稿做定点修改");
    expect(system).toContain("且在全文唯一");
    expect(system).toContain("不要重写整份文稿");
    expect(system).toContain("全文正文");
    expect(system).not.toContain("章节草稿");
    expect(system).not.toContain("全章");
    expect(system).not.toContain("整章");
    expect(requests[0]!.messages[1]!.content).toContain("请修订设定稿 · 角色。");
    expect(requests[0]!.messages[1]!.content).not.toContain("第 7 章");
  });

  it("keeps chapter system wording when documentLabel is omitted", async () => {
    const { ctx, requests } = buildHarness([{ toolCalls: [finishCall("c1")] }]);

    await runReviserToolLoop(buildInput(), ctx);

    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("对章节草稿做定点修改");
    expect(system).toContain("且在全章唯一");
    expect(system).toContain("不要重写整章");
    expect(system).toContain("整章正文");
    expect(system).not.toContain("整份文稿");
    expect(system).not.toContain("全文正文");
    expect(requests[0]!.messages[1]!.content).toContain('请修订第 7 章「第七章」。');
  });
});

describe("runReviserToolLoop — conversation fidelity (anti duplicate-insert)", () => {
  it("assistant history carries prior tool call arguments so the model sees its own edits", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, requests } = buildHarness([
      // reasoning model: empty content, tool calls only
      { content: "", toolCalls: [replaceCall("c1", baseline)] },
      { toolCalls: [finishCall("c2")] },
    ]);

    await runReviserToolLoop(buildInput(), ctx);

    const assistant = requests[1]!.messages.filter((m) => m.role === "assistant").at(-1);
    // must contain the actual edit payload, not a bare "(tool call: …)" placeholder
    expect(assistant?.content).toContain("replace_range");
    expect(assistant?.content).toContain("第二段已收紧。");
  });

  it("appends tool-call details even when the model also emitted text", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, requests } = buildHarness([
      { content: "我来修第二段。", toolCalls: [replaceCall("c1", baseline)] },
      { toolCalls: [finishCall("c2")] },
    ]);

    await runReviserToolLoop(buildInput(), ctx);

    const assistant = requests[1]!.messages.filter((m) => m.role === "assistant").at(-1);
    expect(assistant?.content).toContain("我来修第二段。");
    expect(assistant?.content).toContain("第二段已收紧。");
  });

  it("edit-applied tool results recap all applied ops so far", async () => {
    const baseline = draftRevision(DRAFT_TEXT);
    const { ctx, requests } = buildHarness([
      { toolCalls: [replaceCall("c1", baseline)] },
      { toolCalls: [finishCall("c2")] },
    ]);

    await runReviserToolLoop(buildInput(), ctx);

    const feedback = requests[1]!.messages.filter((m) => m.role === "user").at(-1);
    expect(feedback?.content).toContain("applied");
    expect(feedback?.content).toContain("收紧第二段"); // op summary recap
  });

  it("semantic toolHost gets semantic system prompt (no permitted range edits) and one-mutation rule", async () => {
    const { ctx, requests } = buildHarness(
      [{ toolCalls: [finishCall("f1")] }],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS },
    );
    // Zero-mutation finish now lands on `declined`; this case only asserts prompts.
    const result = await runReviserToolLoop(
      {
        ...buildInput(),
        documentLabel: "设定稿 · 伏笔",
      },
      ctx,
    );
    expect(result.status).toBe("declined");
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(system).toContain("write_field");
    expect(system).toContain("contentHash");
    expect(system).toContain("baselineRevision");
    expect(system).toMatch(/两段 CAS|revision.*baselineRevision|contentHash.*contentHash/);
    expect(system).toContain("每轮助手消息只允许一次语义 mutation");
    expect(system).not.toContain("replace_range（替换）");
    expect(system).not.toContain("oldText / anchorText");
  });

  it("range toolHost keeps classic replace_range system prompt wording", async () => {
    const { ctx, requests } = buildHarness([
      { toolCalls: [replaceCall("c1", draftRevision(DRAFT_TEXT))] },
      { toolCalls: [finishCall("f1")] },
    ]);
    await runReviserToolLoop(buildInput(), ctx);
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(system).toContain("replace_range（替换）");
    expect(system).toContain("oldText / anchorText");
    expect(system).not.toContain("write_field");
  });

  it("semantic text-only nudge mentions semantic tools not range tools", async () => {
    const { ctx, requests } = buildHarness(
      [
        { content: "我先想想" },
        { toolCalls: [finishCall("f1")] },
      ],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS },
    );
    await runReviserToolLoop(
      { ...buildInput(), documentLabel: "设定稿 · 卷纲" },
      ctx,
    );
    const nudge = requests[1]?.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
    // After first text-only turn, second request includes the nudge user message from prior turn
    // Inspect messages accumulated: find nudge in any request
    const allUser = requests.flatMap((r) => r.messages.filter((m) => m.role === "user").map((m) => m.content));
    expect(allUser.some((c) =>
      c.includes("write_field")
      && c.includes("contentHash")
      && c.includes("baselineRevision")
    )).toBe(true);
    expect(allUser.some((c) => c.includes("replace_range / insert / delete"))).toBe(false);
    expect(nudge.length).toBeGreaterThanOrEqual(0);
  });

  it("codexEntries character draft session gets draft-only exact-target constraints", async () => {
    const codexDraft = JSON.stringify(
      [
        {
          id: "codex:character:shen",
          kind: "character",
          name: "沈砚",
          data: {
            role: "protagonist",
            behavioralConstraints: [],
            knownInfo: [],
            unknownInfo: [],
          },
        },
        {
          id: "codex:world_rule:qi",
          kind: "world_rule",
          name: "气息上限",
          data: { ruleType: "general", scope: "universal", constraints: [] },
        },
      ],
      null,
      2,
    );
    const { ctx, requests } = buildHarness(
      [
        { content: "想一下" },
        { toolCalls: [finishCall("f-codex")] },
      ],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS, draftText: codexDraft },
    );
    await runReviserToolLoop(
      {
        ...buildInput(),
        documentLabel: "设定稿 · 秘典词条",
        issues: [{
          id: "mk-char-name",
          severity: "warn",
          dimension: "character",
          description: "角色名含糊",
          suggestion: "写清本名",
        }],
      },
      ctx,
    );

    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    const firstUser = requests[0]?.messages.find((m) => m.role === "user")?.content ?? "";
    expect(system).toContain("codex_entries");
    expect(system).toContain("只改 draft");
    expect(system).toContain("CodexStore");
    expect(system).toContain("issue.semanticTarget");
    expect(system).toContain('kind":"character"');
    expect(system).toContain("data.role");
    expect(system).toContain("data.currentLocation");
    expect(system).toContain("insert_list_item");
    expect(system).toContain("delete_list_item");
    expect(system).toMatch(/\*\*禁止\*\* insert_list_item|\*\*禁止\*\*.*insert_list_item/);
    expect(system).toMatch(/禁止.*创建|创建\/删除整条词条/);
    expect(system).toMatch(/world_rule|非 character|kind≠character/);
    // Must not use the generic Hook/volume list mutation framing as the primary path
    expect(system).not.toContain("keyResults[index] / pacingPrinciples[index]");

    expect(firstUser).toContain("toolMode: semantic_codex_entries");
    expect(firstUser).toContain("codex_entries 约束");
    expect(firstUser).toContain("draft only");
    expect(firstUser).toContain("data.role");
    expect(firstUser).toContain(codexDraft);

    const allUser = requests.flatMap((r) =>
      r.messages.filter((m) => m.role === "user").map((m) => m.content),
    );
    // Text-only nudge for codex: write_field + exact target; forbids list tools
    expect(allUser.some((c) =>
      c.includes("write_field")
      && c.includes("issue.semanticTarget")
      && c.includes("insert_list_item")
      && c.includes("禁止"),
    )).toBe(true);
  });

  it("Hook/volume semantic sessions keep list-mutation prompt (not codex character rules)", async () => {
    const { ctx, requests } = buildHarness(
      [{ toolCalls: [finishCall("f-vol")] }],
      { tools: SEMANTIC_BOOK_BIBLE_TOOLS },
    );
    await runReviserToolLoop(
      { ...buildInput(), documentLabel: "设定稿 · 卷纲" },
      ctx,
    );
    const system = requests[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(system).toContain("insert_list_item");
    expect(system).toContain("keyResults");
    expect(system).not.toContain("semantic_codex_entries");
    expect(system).not.toContain("data.currentLocation");
  });
});

describe("reviser tool-loop bounds by mode", () => {
  it("gives semantic mode room for point-by-point rewriting", () => {
    // Semantic edits are one-per-round by CAS, not by convention: a second
    // mutation in the same round carries a stale baselineRevision and is
    // rejected. So rounds — not maxEditOps — cap how many fields can be
    // rewritten, and the follow-through clauses need more than 7.
    const bounds = defaultReviserBoundsForToolMode("semantic");
    expect(bounds.maxRounds).toBe(15);
    expect(defaultReviserBoundsForToolMode("semantic_codex_entries").maxRounds).toBe(15);
  });

  it("leaves range mode at its original ceiling", () => {
    // Range mode can batch several edits per round, so rounds were never the
    // binding constraint there.
    expect(defaultReviserBoundsForToolMode("range").maxRounds).toBe(8);
  });

  it("scales the semantic wall clock with the round budget", () => {
    // e11: rounds x thinking time hits the total wall clock. Reasoning effort
    // turns semantic rounds from seconds into tens of seconds, so a doubled
    // round budget must not run into the old ceiling.
    const range = defaultReviserBoundsForToolMode("range");
    const semantic = defaultReviserBoundsForToolMode("semantic");
    expect(semantic.wallClockMs).toBeGreaterThanOrEqual(range.wallClockMs * 2);
    expect(semantic.wallClockMs / semantic.maxRounds)
      .toBeGreaterThanOrEqual(range.wallClockMs / range.maxRounds);
  });
});
