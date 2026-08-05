/**
 * SynopsisAgent — reader-facing book copy, intentionally independent from the
 * structural Architect agent.
 *
 * It receives only public, opening-facing material from one selected Bible
 * revision and owns its own model route, prompt, health stream, and cost
 * attribution under agent name `synopsis`.
 */

import type {
  AgentName,
  ArchitectOpeningContract,
  SynopsisCandidateSet,
  SynopsisCandidateSetRead,
  SynopsisCandidateSetV3,
  SynopsisWorkset,
  SynopsisWorksetItem,
} from "@muses/writing-contracts";
import { synopsisWorksetBinding } from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
  AgentRuntimeRequest,
  AgentRuntimeResult,
} from "@muses/writing-core";
import { runToolLoop } from "@muses/writing-core";
import { loadPrompt } from "@muses/writing-prompts";
import {
  createSubmitSynopsisCandidatesV3Tool,
  renderToolOutcome,
  runTool,
  submitSynopsisCandidatesTool,
  toPiAiTool,
  type ToolError,
} from "@muses/writing-tools";
import { apiSupportsTools } from "./architect-tool-capability.js";
import { BaseAgent, extractJsonObject } from "./base.js";

export interface SynopsisInput {
  readonly bookTitle: string;
  readonly genre: string;
  readonly platform: string;
  /**
   * Old Foundation V2 revisions predate Architect-owned opening contracts.
   * They may still request synopsis candidates for review, but the Synopsis
   * agent must not invent N or a delivery schedule on Architect's behalf.
   */
  readonly openingContract?: ArchitectOpeningContract;
  /** Frozen, host-owned public material for this one provider invocation. */
  readonly workset: SynopsisWorkset;
  /**
   * Staged activation gate. Production hosts stay on V2 until their persistence
   * and renderer paths accept V3; direct V3 callers must opt in explicitly.
   */
  readonly outputSchemaVersion?: 2 | 3;
}

function worksetItems(
  workset: SynopsisWorkset,
  source: SynopsisWorksetItem["source"],
): readonly SynopsisWorksetItem[] {
  return workset.items.filter((item) => item.source === source);
}

export class SynopsisAgent extends BaseAgent<SynopsisInput, SynopsisCandidateSetRead> {
  override readonly name: AgentName = "synopsis";

  protected override buildUserMessage(input: SynopsisInput): string {
    const openingStoryFrame = worksetItems(input.workset, "story-frame");
    const openingVolume = worksetItems(input.workset, "opening-volume");
    const publicCodex = worksetItems(input.workset, "codex");
    const currentSynopsis = worksetItems(input.workset, "synopsis").at(-1)?.text;
    const instruction = worksetItems(input.workset, "instruction").at(-1)?.text;
    const openingPromises = worksetItems(input.workset, "opening-contract");
    const openingContractSection = input.openingContract
      ? [
          `## 当前 Architect revision 的开篇契约（第 1-${input.openingContract.endChapter} 章）`,
          "所有公开承诺必须来自这里；presentation 可以不同，但不得更改事实、强度或兑现期限。",
          JSON.stringify(openingPromises, null, 2),
        ]
      : [
          "## 旧版 Architect revision（尚无显式 openingContract）",
          "这是历史稿兼容预览。只能使用下方 Story Frame、第一卷和可公开 Codex 中已经成立的事实；不得自行设定 N、兑现章数或新增承诺。正式定稿前必须由 Architect 回修补齐开篇契约。",
        ];
    return [
      `请为《${input.bookTitle}》${currentSynopsis ? "修订" : "生成"} A/B/C 三个可直接上架的中文网文简介候选。`,
      "",
      "## 书籍元信息",
      `- 书名：${input.bookTitle}`,
      `- 题材：${input.genre}`,
      `- 平台：${input.platform}`,
      "",
      ...openingContractSection,
      "",
      "## 当前选中 Bible revision 的开篇 Story Frame",
      "以下只含前三张公开卡；不要补写终局答案。",
      JSON.stringify(openingStoryFrame, null, 2),
      "",
      "## 第一卷开篇材料",
      "只把它当作简介的开篇事实来源；不要逐条复述卷纲。",
      JSON.stringify(openingVolume, null, 2),
      "",
      "## 可公开 Codex 摘要",
      "secret 条目、隐藏动机与未知信息已被系统剔除。不要推测或补写被剔除内容。",
      publicCodex.length > 0 ? JSON.stringify(publicCodex, null, 2) : "(无可公开条目)",
      ...(currentSynopsis
        ? [
            "",
            "## 当前简介（本次修订基线）",
            currentSynopsis,
          ]
        : []),
      ...(instruction
        ? [
            "",
            "## 作者本次要求",
            instruction,
          ]
        : []),
      "",
      "只调用 submit_synopsis_candidates。A/B/C 必须使用不同 presentation 和不同文案结构；每版 coverage 四项逐字复制该版 text 中的连续片段。",
    ].join("\n");
  }

  protected override parseResponse(raw: string): SynopsisCandidateSet {
    return this.parseSubmission(raw);
  }

  private parseSubmission(raw: string): SynopsisCandidateSet {
    const outcome = runTool(
      submitSynopsisCandidatesTool,
      extractJsonObject(raw),
    );
    if (!outcome.ok) {
      throw new Error(`Synopsis validation failed:\n${renderToolOutcome(outcome)}`);
    }
    return outcome.value;
  }

  override async invoke(
    input: SynopsisInput,
    ctx: AgentContext,
  ): Promise<SynopsisCandidateSetRead> {
    if (input.outputSchemaVersion === 3) {
      return this.invokeV3(input, ctx);
    }
    return this.invokeV2(input, ctx);
  }

  private async invokeV2(
    input: SynopsisInput,
    ctx: AgentContext,
  ): Promise<SynopsisCandidateSet> {
    const prompt = loadPrompt(
      {
        agent: this.name,
        language: this.language,
        domain: this.domain,
        version: "0.2.1",
      },
      { fileName: "synopsis-v2" },
    );
    const messages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: this.buildUserMessage(input) },
    ];
    const api = ctx.runtime.cachePricing?.(ctx.route)?.api;
    if (api !== undefined && !apiSupportsTools(api)) {
      return this.invokeTextFallback(messages, ctx);
    }

    let lastFailureDetail = "";
    const validateSubmission = (rawArgs: unknown) => {
      const outcome = runTool(submitSynopsisCandidatesTool, rawArgs);
      if (!outcome.ok) {
        lastFailureDetail = renderToolOutcome(outcome);
      }
      return outcome;
    };

    const result = await runToolLoop({
      runtime: ctx.runtime,
      request: {
        agent: this.name,
        stage: ctx.stage,
        bookId: ctx.bookId,
        ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
        messages,
        route: ctx.route,
        tools: [toPiAiTool(submitSynopsisCandidatesTool)],
        ...(ctx.alternateRoutes !== undefined && ctx.alternateRoutes.length > 0
          ? { alternateRoutes: ctx.alternateRoutes }
          : {}),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      },
      executeTool: (call) => {
        if (call.name !== submitSynopsisCandidatesTool.name) {
          return {
            ok: false,
            content: `ERROR: only ${submitSynopsisCandidatesTool.name} is available`,
          };
        }
        const outcome = validateSubmission(call.arguments);
        return {
          ok: outcome.ok,
          content: renderToolOutcome(outcome),
        };
      },
      termination: "finish-tool",
      finishToolName: submitSynopsisCandidatesTool.name,
      maxRounds: 6,
      maxToolErrors: 2,
      maxValidationNudges: 2,
      textOnlyTolerance: 2,
      validateFinal: (_content, trace) => {
        const call = trace.rounds
          .at(-1)
          ?.toolCalls.find(
            (candidate) => candidate.name === submitSynopsisCandidatesTool.name,
          );
        if (!call) {
          return {
            status: "nudge" as const,
            message: `必须调用 ${submitSynopsisCandidatesTool.name}，不要只输出文字。`,
          };
        }
        const outcome = validateSubmission(call.args);
        if (outcome.ok) return { status: "pass" as const };
        return {
          status: "nudge" as const,
          message: [
            "这组三候选还不能收下。按下面的工具校验逐项修正后，重新调用 submit_synopsis_candidates：",
            renderToolOutcome(outcome),
          ].join("\n"),
        };
      },
      onThinkingDelta: (delta) => {
        ctx.onAgentDelta?.({
          agent: this.name,
          stage: ctx.stage,
          kind: "thinking",
          delta,
        });
      },
      onToolCallDelta: (event) => {
        if (event.rawDelta.length === 0) return;
        ctx.onAgentDelta?.({
          agent: this.name,
          stage: ctx.stage,
          kind: "text",
          delta: event.rawDelta,
        });
      },
    }).catch((error: unknown) => {
      if (lastFailureDetail.length === 0 || !(error instanceof Error)) throw error;
      throw new Error(`${error.message} — 最后一次简介校验失败：\n${lastFailureDetail}`);
    });

    const outcome = validateSubmission(result.finishToolResult);
    if (!outcome.ok) {
      throw new Error(`Synopsis validation failed:\n${renderToolOutcome(outcome)}`);
    }
    return outcome.value;
  }

  private buildV3UserMessage(input: SynopsisInput): string {
    const currentSynopsis = worksetItems(input.workset, "synopsis").at(-1)?.text;
    return [
      `请为《${input.bookTitle}》${currentSynopsis ? "润色" : "生成"} A/B/C 三个可直接上架的中文网文简介候选。`,
      "",
      "## 书籍元信息",
      `- 书名：${input.bookTitle}`,
      `- 题材：${input.genre}`,
      `- 平台：${input.platform}`,
      "",
      "## 本次不可变 Workset binding",
      JSON.stringify(synopsisWorksetBinding(input.workset), null, 2),
      "",
      "## 本次冻结的公开 Workset items",
      "只能取用下列 item 的公开事实；coverage 与 focusOrder 只复制其中的 ref。",
      JSON.stringify(input.workset.items, null, 2),
      ...(currentSynopsis
        ? [
            "",
            "## 本轮润色基准",
            "Workset 中的 current-synopsis 是作者当前稿。先理解它已经选择的故事中心、情绪方向、信息保留与追读承诺，再挑最相符的三个润色方向；不要把润色做成另起炉灶。",
          ]
        : []),
      "",
      "directionTitle 必须按每版真实改法动态命名，不得使用旧的固定方向标签。",
      "在同一次正常调用内静默完成起草、共享 Writer 自检、Synopsis 自检、重写和最终 metadata 重建，然后只调用一次 submit_synopsis_candidates。",
    ].join("\n");
  }

  private async invokeV3(
    input: SynopsisInput,
    ctx: AgentContext,
  ): Promise<SynopsisCandidateSetV3> {
    const api = ctx.runtime.cachePricing?.(ctx.route)?.api;
    if (api !== undefined && !apiSupportsTools(api)) {
      throw new Error(
        "Synopsis V3 requires a tool-capable API; natural-language fallback is disabled",
      );
    }

    const prompt = this.loadOwnPrompt();
    const tool = createSubmitSynopsisCandidatesV3Tool(input.workset);
    const messages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: this.buildV3UserMessage(input) },
    ];
    const request: AgentRuntimeRequest = {
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages,
      route: ctx.route,
      tools: [toPiAiTool(tool)],
      toolChoice: "required",
      ...(ctx.alternateRoutes !== undefined && ctx.alternateRoutes.length > 0
        ? { alternateRoutes: ctx.alternateRoutes }
        : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    };

    // Deliberately pass no streaming callbacks. Invalid draft/repair metadata
    // never reaches renderer surfaces, and provider thinking is never exposed.
    const firstResult = await ctx.runtime.stream(request, {});
    const firstOutcome = validateV3Result(firstResult, tool);
    if (firstOutcome.ok) return firstOutcome.value;

    const repairPayload = {
      immutableBinding: synopsisWorksetBinding(input.workset),
      validationErrors: firstOutcome.errors,
    } as const;
    const repairMessages: AgentMessage[] = [
      ...messages,
      {
        role: "assistant",
        content: JSON.stringify(
          { toolCalls: firstResult.toolCalls ?? [] },
          null,
          2,
        ),
      },
      {
        role: "user",
        content: JSON.stringify(repairPayload, null, 2),
      },
    ];
    const repairResult = await ctx.runtime.stream(
      { ...request, messages: repairMessages },
      {},
    );
    const repairOutcome = validateV3Result(repairResult, tool);
    if (repairOutcome.ok) return repairOutcome.value;

    throw new SynopsisV3ValidationError(repairOutcome.errors);
  }

  private async invokeTextFallback(
    initialMessages: readonly AgentMessage[],
    ctx: AgentContext,
  ): Promise<SynopsisCandidateSet> {
    const messages: AgentMessage[] = [...initialMessages];
    let lastFailureDetail = "";
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const textDeltas: string[] = [];
      const result = await ctx.runtime.stream(
        {
          agent: this.name,
          stage: ctx.stage,
          bookId: ctx.bookId,
          ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
          messages,
          route: ctx.route,
          ...(ctx.alternateRoutes !== undefined && ctx.alternateRoutes.length > 0
            ? { alternateRoutes: ctx.alternateRoutes }
            : {}),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        },
        {
          onTextDelta: (delta) => {
            textDeltas.push(delta);
            ctx.onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "text",
              delta,
            });
          },
          onThinkingDelta: (delta) => {
            ctx.onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "thinking",
              delta,
            });
          },
        },
      );
      const raw = result.content.length > 0 ? result.content : textDeltas.join("");
      try {
        return this.parseSubmission(raw);
      } catch (error) {
        lastFailureDetail = error instanceof Error ? error.message : String(error);
        messages.push(
          { role: "assistant", content: raw },
          {
            role: "user",
            content: [
              "这组三候选还不能收下。按下面的校验修正后，只输出新的 submit_synopsis_candidates 参数 JSON 对象，不加 Markdown 或说明文字：",
              lastFailureDetail,
            ].join("\n"),
          },
        );
      }
    }
    throw new Error(
      `Synopsis text fallback exhausted after 3 attempts: ${lastFailureDetail}`,
    );
  }
}

type SynopsisV3Tool = ReturnType<typeof createSubmitSynopsisCandidatesV3Tool>;

type SynopsisV3ResultValidation =
  | { readonly ok: true; readonly value: SynopsisCandidateSetV3 }
  | { readonly ok: false; readonly errors: readonly ToolError[] };

function validateV3Result(
  result: AgentRuntimeResult,
  tool: SynopsisV3Tool,
): SynopsisV3ResultValidation {
  const calls = result.toolCalls ?? [];
  if (calls.length !== 1) {
    return {
      ok: false,
      errors: [{
        path: "toolCalls",
        expected: `exactly one ${tool.name} tool call`,
        got: calls.length === 0
          ? "no tool call"
          : `${calls.length} tool calls: ${calls.map((call) => call.name).join(", ")}`,
        fix: `提交完整的最终参数，并且只调用一次 ${tool.name}`,
      }],
    };
  }
  const call = calls[0]!;
  if (call.name !== tool.name) {
    return {
      ok: false,
      errors: [{
        path: "toolCalls[0].name",
        expected: tool.name,
        got: call.name,
        fix: `只调用 ${tool.name}`,
      }],
    };
  }
  const outcome = runTool(tool, call.arguments);
  return outcome.ok
    ? { ok: true, value: outcome.value }
    : { ok: false, errors: outcome.errors };
}

export class SynopsisV3ValidationError extends Error {
  readonly code = "SYNOPSIS_V3_VALIDATION_FAILED";

  constructor(readonly validationErrors: readonly ToolError[]) {
    super(
      `Synopsis V3 validation failed after one structured repair: ${JSON.stringify(validationErrors)}`,
    );
    this.name = "SynopsisV3ValidationError";
  }
}
