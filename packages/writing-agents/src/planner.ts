/**
 * PlannerAgent — produces chapter_memo (YAML frontmatter + 7 markdown
 * sections). Output mirrors InkOS planner's PLANNER_MEMO_SYSTEM_PROMPT.
 */

import type { AgentName } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractFrontmatterAndBody } from "./base.js";

export interface PlannerInput {
  readonly chapterNumber: number;
  readonly previousChapterExcerpt?: string;
  readonly recentSummaries?: string;
  readonly arcFocus?: string;
  readonly protagonistState?: string;
  readonly relevantThreads?: string;
  readonly recyclableHooks?: string;
  readonly isGoldenOpening?: boolean;
  readonly userContext?: string;
}

export interface PlannerOutput {
  readonly frontmatter: {
    readonly chapter: number;
    readonly goal: string;
    readonly isGoldenOpening: boolean;
    readonly chapterTag?: string;
    readonly threadRefs: ReadonlyArray<string>;
  };
  readonly body: string;
  readonly rawResponse: string;
}

export class PlannerAgent extends BaseAgent<PlannerInput, PlannerOutput> {
  override readonly name: AgentName = "planner";

  protected override get streamsText(): boolean {
    return true;
  }

  protected override buildUserMessage(input: PlannerInput): string {
    const lines = [
      `# 第 ${input.chapterNumber} 章 memo 请求`,
      ``,
    ];
    if (input.userContext) {
      lines.push(`## 本章用户指令（最高优先级）`, input.userContext, ``);
    }
    if (input.previousChapterExcerpt) {
      lines.push(
        `## 上一章最后一屏（原文节选）`,
        input.previousChapterExcerpt,
        ``,
      );
    }
    if (input.recentSummaries) {
      lines.push(`## 最近 3 章摘要`, input.recentSummaries, ``);
    }
    if (input.arcFocus) {
      lines.push(`## 当前 arc 正在推进什么`, input.arcFocus, ``);
    }
    if (input.protagonistState) {
      lines.push(`## 主角当前状态`, input.protagonistState, ``);
    }
    if (input.relevantThreads) {
      lines.push(`## 可能被牵动的 thread`, input.relevantThreads, ``);
    }
    if (input.recyclableHooks) {
      lines.push(
        `## 必须回收的陈旧 hook`,
        input.recyclableHooks,
        ``,
      );
    }
    lines.push(
      `## 本章卷外约束`,
      `- 是否黄金三章：${input.isGoldenOpening ? "是" : "否"}`,
      ``,
      `请为第 ${input.chapterNumber} 章产生 memo。严格按 YAML frontmatter + markdown 格式输出。`,
    );
    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: PlannerInput,
    _ctx: AgentContext,
  ): PlannerOutput {
    const { frontmatter, body } = extractFrontmatterAndBody(raw);
    if (!body) {
      throw new Error("PlannerAgent: empty memo body");
    }
    const goal = String(frontmatter["goal"] ?? "").trim();
    if (!goal) {
      throw new Error(
        "PlannerAgent: memo frontmatter missing required 'goal' field",
      );
    }
    const chapter = Number(frontmatter["chapter"] ?? input.chapterNumber);
    const isGoldenOpening = Boolean(
      frontmatter["isGoldenOpening"] ?? input.isGoldenOpening ?? false,
    );
    const threadRefsRaw = frontmatter["threadRefs"];
    const threadRefs = Array.isArray(threadRefsRaw)
      ? (threadRefsRaw as unknown[]).map((s) => String(s))
      : [];
    const chapterTagRaw = frontmatter["chapterTag"];
    const chapterTag =
      typeof chapterTagRaw === "string" ? chapterTagRaw : undefined;

    return {
      frontmatter: {
        chapter,
        goal,
        isGoldenOpening,
        ...(chapterTag !== undefined ? { chapterTag } : {}),
        threadRefs,
      },
      body,
      rawResponse: raw,
    };
  }
}
