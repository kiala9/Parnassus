/**
 * ReconcilerAgent — produces StatePatchProposal (not applied state).
 *
 * Reads the Extractor candidate pool + current RuntimeState. Returns
 * a delta + rationale wrapped in StatePatchProposal. The Pipeline does
 * NOT apply this automatically — user must `approve()`.
 */

import {
  type AgentName,
  type RuntimeState,
  type RuntimeStateDelta,
  type StatePatchProposal,
  RuntimeStateDeltaSchema,
} from "@muses/writing-contracts";
import { generateDiffView, genId, nowIso } from "@muses/writing-core";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";
import type { ExtractorOutput } from "./extractor.js";

export interface ReconcilerInput {
  readonly chapterNumber: number;
  readonly candidates: ExtractorOutput;
  readonly currentTruth: RuntimeState;
}

export class ReconcilerAgent extends BaseAgent<
  ReconcilerInput,
  StatePatchProposal
> {
  override readonly name: AgentName = "reconciler";

  protected override buildUserMessage(input: ReconcilerInput): string {
    return [
      `请对账第 ${input.chapterNumber} 章的事实候选与当前 truth files，产出一份 StatePatchProposal。`,
      ``,
      `严格按 prompt 指定的 JSON 格式输出。**你不读章节正文，只读下面的候选池 + 当前 truth。**`,
      ``,
      `## 候选池（Extractor 产出）`,
      "```json",
      JSON.stringify(input.candidates, null, 2),
      "```",
      ``,
      `## 当前 truth 摘要`,
      `- 当前章号：${input.currentTruth.worldClock.currentChapter}`,
      `- 角色数：${input.currentTruth.characters.length}`,
      `- 活跃伏笔：${input.currentTruth.hooks.filter((h) => h.status !== "resolved" && h.status !== "deferred").length}`,
      `- 已有摘要数：${input.currentTruth.summaries.length}`,
      ``,
      `## 当前 truth 完整内容`,
      "```json",
      JSON.stringify(input.currentTruth, null, 2),
      "```",
    ].join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ReconcilerInput,
    ctx: AgentContext,
  ): StatePatchProposal {
    const parsed = extractJsonObject(raw) as {
      chapter?: unknown;
      delta?: unknown;
      rationale?: unknown;
    };
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("ReconcilerAgent: response is not a JSON object");
    }
    const deltaResult = RuntimeStateDeltaSchema.safeParse(parsed.delta);
    if (!deltaResult.success) {
      throw new Error(
        `ReconcilerAgent: delta failed schema validation — ${deltaResult.error.message}`,
      );
    }
    const delta: RuntimeStateDelta = deltaResult.data;
    const rationale = typeof parsed.rationale === "string"
      ? parsed.rationale
      : "(no rationale supplied)";

    const diffView = generateDiffView(input.currentTruth, delta);

    return {
      proposalId: genId("prop"),
      generatedAt: nowIso(),
      generatedBy: {
        agent: this.name,
        agentVersion: "0.0.1",
        promptVersion: this.promptVersion,
        model: ctx.route.model,
        provider: ctx.route.provider,
      },
      chapter: input.chapterNumber,
      jsonDelta: delta,
      diffView,
      rationale,
      // Empty by default; Pipeline.reconcile() rewrites this after computing
      // the cross-version drift against the current state.
      crossVersionWarnings: [],
      decision: "pending",
    };
  }
}
