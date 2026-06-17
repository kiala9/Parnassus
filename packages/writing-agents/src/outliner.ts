import type {
  AgentName,
  DraftProposal,
  OutlineDocument,
  ProposalMode,
} from "@muses/writing-contracts";
import { DraftProposalSchema } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";

import { BaseAgent, extractJsonObject } from "./base.js";

export type OutlinerMode = ProposalMode;

export interface ColdStartContext {
  readonly premise: string;
  readonly tone: string;
  readonly genre: string;
  readonly targetWords: number;
}

export interface VolumeExpandContext {
  readonly volumeId: string;
  readonly volumeTitle: string;
  readonly existingSiblingTitles: readonly string[];
  readonly bookBibleSummary: string;
}

export interface SingleChapterContext {
  readonly nodeId: string;
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly neighborSummaries: ReadonlyArray<{
    readonly chapter: number;
    readonly title: string;
    readonly summary: string;
  }>;
  readonly bookBibleSummary: string;
}

export interface RestructureContext {
  readonly selectedNodeIds: readonly string[];
  readonly treeSnapshot: string;
}

export type OutlinerInput =
  | {
      readonly mode: "cold-start";
      readonly context: ColdStartContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "volume-expand";
      readonly context: VolumeExpandContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "single-chapter";
      readonly context: SingleChapterContext;
      readonly outlineSnapshot: OutlineDocument;
    }
  | {
      readonly mode: "restructure";
      readonly context: RestructureContext;
      readonly outlineSnapshot: OutlineDocument;
    };

export class OutlinerAgent extends BaseAgent<OutlinerInput, DraftProposal> {
  override readonly name: AgentName = "outliner";

  protected override get streamsText(): boolean {
    return false;
  }

  protected override buildUserMessage(input: OutlinerInput, ctx: AgentContext): string {
    void ctx;
    switch (input.mode) {
      case "cold-start":
        return this.buildColdStartMessage(input.context, input.outlineSnapshot);
      case "volume-expand":
        return this.buildVolumeExpandMessage(input.context, input.outlineSnapshot);
      case "single-chapter":
        return this.buildSingleChapterMessage(input.context, input.outlineSnapshot);
      case "restructure":
        return this.buildRestructureMessage(input.context, input.outlineSnapshot);
    }
  }

  protected override parseResponse(
    raw: string,
    input: OutlinerInput,
    ctx: AgentContext,
  ): DraftProposal {
    void input;
    void ctx;
    return this.parseDraftProposal(raw);
  }

  private buildColdStartMessage(ctx: ColdStartContext, doc: OutlineDocument): string {
    const lines: string[] = [
      "## 冷启动：从种子生成卷骨架",
      "",
      "### 种子信息",
      `- 前提：${ctx.premise}`,
      `- 基调：${ctx.tone}`,
      `- 类型：${ctx.genre}`,
      `- 目标字数：${ctx.targetWords}`,
      "",
      "### 根节点 ID",
      `所有卷的 parentId 应设为：\`${doc.rootId}\``,
      "",
      "请生成 3-5 个卷的骨架（create 类型），每卷包含 title + synopsis.summary + synopsis.beats。",
    ];
    return lines.join("\n");
  }

  private buildVolumeExpandMessage(ctx: VolumeExpandContext, doc: OutlineDocument): string {
    void doc;
    const lines: string[] = [
      `## 卷展开：为「${ctx.volumeTitle}」生成章节`,
      "",
      "### 目标卷",
      `- 卷 ID：\`${ctx.volumeId}\``,
      `- 卷标题：${ctx.volumeTitle}`,
      "",
      "### 同级卷（上下文）",
      ctx.existingSiblingTitles.length > 0
        ? ctx.existingSiblingTitles.map((title) => `- ${title}`).join("\n")
        : "- （无其他卷）",
      "",
      "### 书籍设定摘要",
      ctx.bookBibleSummary,
      "",
      `所有章节的 parentId 应设为：\`${ctx.volumeId}\``,
      "请生成合理数量的章节节点（create 类型），每章包含 title + synopsis + beats。",
    ];
    return lines.join("\n");
  }

  private buildSingleChapterMessage(ctx: SingleChapterContext, doc: OutlineDocument): string {
    void doc;
    const neighborLines = ctx.neighborSummaries.length > 0
      ? ctx.neighborSummaries.map((neighbor) => `- 第 ${neighbor.chapter} 章「${neighbor.title}」：${neighbor.summary}`)
      : ["- （无邻章摘要）"];
    const lines: string[] = [
      `## 单章 Synopsis：为第 ${ctx.chapterNumber} 章生成 beats`,
      "",
      "### 目标章节",
      `- 节点 ID：\`${ctx.nodeId}\``,
      `- 章节号：${ctx.chapterNumber}`,
      `- 标题：${ctx.chapterTitle || "（无标题）"}`,
      "",
      "### 邻章摘要",
      ...neighborLines,
      "",
      "### 书籍设定摘要",
      ctx.bookBibleSummary,
      "",
      `请生成 1 个 update 类型的 item，targetNodeId 为 \`${ctx.nodeId}\`，`,
      "patch 中包含 synopsis.beats（4-6 个）和 synopsis.summary。",
    ];
    return lines.join("\n");
  }

  private buildRestructureMessage(ctx: RestructureContext, doc: OutlineDocument): string {
    void doc;
    const lines: string[] = [
      "## 重构建议：分析并优化章节结构",
      "",
      "### 选中的节点",
      ...ctx.selectedNodeIds.map((id) => `- \`${id}\``),
      "",
      "### 当前大纲结构",
      ctx.treeSnapshot,
      "",
      "请分析以上结构，提出重组建议（move/delete/update/create）。",
      "每个 delete 必须标记 destructive: true。",
      "声明操作间的 dependsOn 依赖关系。",
    ];
    return lines.join("\n");
  }

  private parseDraftProposal(raw: string): DraftProposal {
    const parsed = extractJsonObject(raw);
    const result = DraftProposalSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `OutlinerAgent: invalid json - DraftProposal validation failed: ${result.error.message}`,
      );
    }

    const draft = result.data;
    const agentIds = new Set<string>();
    const tempIds = new Set<string>();

    for (const item of draft.items) {
      if (agentIds.has(item.agentItemId)) {
        throw new Error(`OutlinerAgent: duplicate agentItemId: ${item.agentItemId}`);
      }
      agentIds.add(item.agentItemId);

      if (item.tempId !== undefined) {
        if (tempIds.has(item.tempId)) {
          throw new Error(`OutlinerAgent: duplicate tempId: ${item.tempId}`);
        }
        tempIds.add(item.tempId);
      }
    }

    for (const item of draft.items) {
      for (const dep of item.dependsOn) {
        if (dep === item.agentItemId) {
          throw new Error(`OutlinerAgent: self-dependency in item ${item.agentItemId}`);
        }
        if (!agentIds.has(dep)) {
          throw new Error(`OutlinerAgent: unknown dependsOn ref ${dep} in item ${item.agentItemId}`);
        }
      }
    }

    return draft;
  }
}
