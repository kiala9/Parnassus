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
  ArchitectCodexEntries,
  SynopsisCandidateSet,
  StoryFrameDocumentV2,
  VolumeMapVolumeV1,
} from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
} from "@muses/writing-core";
import { runToolLoop } from "@muses/writing-core";
import {
  renderToolOutcome,
  runTool,
  submitSynopsisCandidatesTool,
  toPiAiTool,
} from "@muses/writing-tools";
import { apiSupportsTools } from "./architect-tool-capability.js";
import { BaseAgent, extractJsonObject } from "./base.js";

export interface SynopsisInput {
  readonly bookTitle: string;
  readonly genre: string;
  readonly platform: string;
  readonly currentSynopsis?: string;
  readonly instruction?: string;
  readonly storyFrameDocument: StoryFrameDocumentV2;
  /**
   * Old Foundation V2 revisions predate Architect-owned opening contracts.
   * They may still request synopsis candidates for review, but the Synopsis
   * agent must not invent N or a delivery schedule on Architect's behalf.
   */
  readonly openingContract?: ArchitectOpeningContract;
  readonly openingVolume: VolumeMapVolumeV1;
  readonly codexEntries: ArchitectCodexEntries;
}

type PublicSynopsisCodexEntry = Readonly<Record<string, unknown>>;

function compactPublicSynopsisCodex(
  entries: ArchitectCodexEntries,
  contract?: ArchitectOpeningContract,
): readonly PublicSynopsisCodexEntry[] {
  const referencedIds = new Set(
    entries
      .filter((entry) =>
        contract?.promises.some((promise) =>
          promise.architectureRefs.some((reference) => reference.includes(entry.id)),
        ) ?? false,
      )
      .map((entry) => entry.id),
  );
  return entries.flatMap((entry): PublicSynopsisCodexEntry[] => {
    if (
      !referencedIds.has(entry.id)
      && entry.kind !== "cheat"
      && !(entry.kind === "character" && entry.data.role === "protagonist")
    ) {
      return [];
    }
    const base = {
      kind: entry.kind,
      name: entry.name,
      ...(entry.description?.trim()
        ? { description: entry.description.trim() }
        : {}),
    };
    switch (entry.kind) {
      case "character":
        return [{
          ...base,
          role: entry.data.role,
          ...(entry.data.motivation?.surface.trim()
            ? { surfaceMotivation: entry.data.motivation.surface.trim() }
            : {}),
          ...(entry.data.weaknesses && entry.data.weaknesses.length > 0
            ? { weaknesses: entry.data.weaknesses }
            : {}),
        }];
      case "world_rule":
        return [{
          ...base,
          ruleType: entry.data.ruleType,
          scope: entry.data.scope,
          constraints: entry.data.constraints,
          ...(entry.data.raw?.trim() ? { raw: entry.data.raw.trim() } : {}),
        }];
      case "cheat":
        return [{
          ...base,
          cheatType: entry.data.cheatType,
          abilities: entry.data.abilities,
          usageConstraints: entry.data.usageConstraints,
          ...(entry.data.sideEffects && entry.data.sideEffects.length > 0
            ? { sideEffects: entry.data.sideEffects }
            : {}),
        }];
      case "glossary":
        return [{ ...base, fields: entry.data.fields }];
      case "secret":
        return [];
    }
  });
}

export class SynopsisAgent extends BaseAgent<SynopsisInput, SynopsisCandidateSet> {
  override readonly name: AgentName = "synopsis";

  protected override buildUserMessage(input: SynopsisInput): string {
    const openingStoryFrame = input.storyFrameDocument.cards.filter(
      (card) => card.id !== "ending_objective",
    );
    const openingVolume = {
      id: input.openingVolume.id,
      title: input.openingVolume.title,
      theme: input.openingVolume.theme,
      emotionalArc: input.openingVolume.emotionalArc,
      objective: input.openingVolume.objective,
      keyResults: input.openingVolume.keyResults,
    };
    const publicCodex = compactPublicSynopsisCodex(
      input.codexEntries,
      input.openingContract,
    );
    const openingContractSection = input.openingContract
      ? [
          `## 当前 Architect revision 的开篇契约（第 1-${input.openingContract.endChapter} 章）`,
          "所有公开承诺必须来自这里；presentation 可以不同，但不得更改事实、强度或兑现期限。",
          JSON.stringify(input.openingContract, null, 2),
        ]
      : [
          "## 旧版 Architect revision（尚无显式 openingContract）",
          "这是历史稿兼容预览。只能使用下方 Story Frame、第一卷和可公开 Codex 中已经成立的事实；不得自行设定 N、兑现章数或新增承诺。正式定稿前必须由 Architect 回修补齐开篇契约。",
        ];
    return [
      `请为《${input.bookTitle}》${input.currentSynopsis?.trim() ? "修订" : "生成"} A/B/C 三个可直接上架的中文网文简介候选。`,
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
      ...(input.currentSynopsis?.trim()
        ? [
            "",
            "## 当前简介（本次修订基线）",
            input.currentSynopsis.trim(),
          ]
        : []),
      ...(input.instruction?.trim()
        ? [
            "",
            "## 作者本次要求",
            input.instruction.trim(),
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
  ): Promise<SynopsisCandidateSet> {
    const prompt = this.loadOwnPrompt();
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
