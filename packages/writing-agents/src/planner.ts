/**
 * PlannerAgent — produces chapter_memo (YAML frontmatter + 7 markdown
 * sections). Output mirrors InkOS planner's PLANNER_MEMO_SYSTEM_PROMPT.
 */

import {
  isPlanningCatalogForbiddenCodePointV0,
  type AgentName,
  type ChapterSpecCandidateV0,
  type OpeningContractTask,
  type PlanningCatalogEntityV0,
  type PlannerMemoArtifactV0,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  type AgentContext,
  type JsonValue,
} from "@muses/writing-core";
import { BaseAgent, extractFrontmatterAndBody } from "./base.js";
import {
  CHAPTER_SPEC_CANDIDATE_BEGIN,
  CHAPTER_SPEC_CANDIDATE_END,
  parsePlannerOutputV2,
} from "./planner-chapter-spec-v2.js";

function planningCatalogPromptJson(value: JsonValue): string {
  let escaped = "";
  for (const item of canonicalJsonStringify(value)) {
    if (!isPlanningCatalogForbiddenCodePointV0(item.codePointAt(0)!)) {
      escaped += item;
      continue;
    }
    for (let index = 0; index < item.length; index += 1) {
      escaped += `\\u${item.charCodeAt(index).toString(16).padStart(4, "0")}`;
    }
  }
  return escaped;
}

export interface PlannerInput {
  readonly chapterNumber: number;
  readonly previousChapterExcerpt?: string;
  readonly recentSummaries?: string;
  readonly arcFocus?: string;
  readonly protagonistState?: string;
  readonly relevantThreads?: string;
  readonly recyclableHooks?: string;
  readonly codexConstraints?: string;
  readonly planningCatalogSnapshotId?: string;
  readonly planningCatalogView?: {
    readonly planningCatalogSnapshotId: string;
    readonly normalizationPolicyVersion: string;
    readonly entities: readonly PlanningCatalogEntityV0[];
    readonly openingContractIds: readonly string[];
  };
  readonly isGoldenOpening?: boolean;
  readonly wordBudget?: number;
  readonly userContext?: string;
  /**
   * Architect-owned opening promises for this chapter. Due/overdue promises
   * are non-optional memo tasks; future promises remain planning context.
   */
  readonly openingContractTasks?: readonly OpeningContractTask[];
}

export interface PlannerOutput {
  readonly frontmatter: {
    readonly chapter: number;
    readonly goal: string;
    readonly isGoldenOpening: boolean;
    readonly chapterTag?: string;
    readonly threadRefs: ReadonlyArray<string>;
    readonly wordBudget: number;
  };
  readonly body: string;
  readonly rawResponse: string;
  /** Present only for strict V2 Planner output; legacy memo parsing stays read-compatible. */
  readonly chapterSpecCandidate?: ChapterSpecCandidateV0;
  readonly plannerMemoArtifact?: PlannerMemoArtifactV0;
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
    if (input.openingContractTasks && input.openingContractTasks.length > 0) {
      lines.push(
        `## Architect 开篇契约（不得被本章指令取消）`,
        `以下条目绑定当前 Architect revision。到期或逾期项必须成为本章可定位、可审计的正文任务；不能只在 memo 中复述。`,
      );
      for (const task of input.openingContractTasks) {
        const timing = task.overdue
          ? `逾期（原定第 ${task.dueByChapter} 章）`
          : task.due
            ? `本章到期`
            : `最迟第 ${task.dueByChapter} 章`;
        lines.push(
          `- [${task.promiseId}] ${timing}；当前 ${task.currentStatus} → 目标 ${task.targetStatus}`,
          `  - 契约：${task.claim}`,
          `  - 正文证据：${task.proofCriteria.join("；")}`,
          `  - Architect 引用：${task.architectureRefs.join(", ")}`,
        );
      }
      lines.push(
        `在 memo 的任务/场景安排中保留 promiseId。对“本章到期”与“逾期”项明确落在哪个场景、用什么正文事件完成；不得改期、删项或把解释责任推给后续章。`,
        ``,
      );
    }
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
    if (input.codexConstraints) {
      lines.push(`## Codex 规划约束`, input.codexConstraints, ``);
    }
    if (input.planningCatalogView) {
      lines.push(
        `## Runtime 固定的 ChapterSpec 实体目录`,
        `候选块的 planningCatalogSnapshotId 必须逐字回显下列 JSON 字符串：`,
        `CATALOG_SNAPSHOT_ID_JSON ${planningCatalogPromptJson(input.planningCatalogView.planningCatalogSnapshotId as JsonValue)}`,
        `CATALOG_NORMALIZATION_POLICY_JSON ${planningCatalogPromptJson(input.planningCatalogView.normalizationPolicyVersion as JsonValue)}`,
        `只能用下列固定目录把正文名称解析为 entityId；不得自行编造 ID：`,
      );
      for (const entity of input.planningCatalogView.entities) {
        lines.push(
          `CATALOG_ENTITY_JSON ${planningCatalogPromptJson(entity as unknown as JsonValue)}`,
        );
      }
      for (const openingContractId of input.planningCatalogView.openingContractIds) {
        lines.push(
          `CATALOG_OPENING_CONTRACT_JSON ${planningCatalogPromptJson({ openingContractId } as JsonValue)}`,
        );
      }
      lines.push(``);
    }
    lines.push(
      `## 本章卷外约束`,
      `- 是否黄金三章：${input.isGoldenOpening ? "是" : "否"}`,
      `- 字数预算：${input.wordBudget ?? "未指定（默认 3000，建议 2300-4000 范围）"}`,
      ``,
    );
    if (input.isGoldenOpening) {
      lines.push(
        `## 黄金三章特殊约束`,
        `本章是黄金三章之一，**前 200 字必须有悬念/冲突/情绪冲击之一作为开场**。`,
        `- 悬念：抛出未解之谜、信息差、未来威胁`,
        `- 冲突：人物对峙、目标受阻、关系破裂`,
        `- 情绪冲击：震惊消息、意外揭露、强烈情绪转折`,
        `禁止：背景介绍/世界观陈述/时间过渡作为开场。`,
        ``,
      );
    }
    lines.push(
      `请为第 ${input.chapterNumber} 章产生 memo。严格按 YAML frontmatter + markdown 格式输出。`,
      `memo 完整输出后，必须追加且只追加一个严格 JSON 候选块：先单独一行写 ${CHAPTER_SPEC_CANDIDATE_BEGIN}，`
        + `下一行写 {"kind":"CHAPTER_SPEC_CANDIDATE_V0","payload":{...}}，再单独一行写 ${CHAPTER_SPEC_CANDIDATE_END}。`,
      `候选块后单独一行写出 === PLAN_END === 哨兵，哨兵之后不要再输出任何内容。`,
    );
    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: PlannerInput,
    _ctx: AgentContext,
  ): PlannerOutput {
    if (
      raw.includes(CHAPTER_SPEC_CANDIDATE_BEGIN) ||
      raw.includes(CHAPTER_SPEC_CANDIDATE_END)
    ) {
      return parsePlannerOutputV2(raw, input);
    }
    // Tolerant sentinel: cut at a standalone === PLAN_END === line when the
    // model emits one (it terminates the settle window upstream); absence is
    // fully legal — old plans and sentinel-ignoring models parse unchanged.
    const { frontmatter, body } = extractFrontmatterAndBody(
      stripFromPlanEndSentinel(raw),
    );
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
    const rawWordBudget = frontmatter["wordBudget"];
    const wordBudget =
      typeof rawWordBudget === "number" && rawWordBudget > 0
        ? rawWordBudget
        : typeof input.wordBudget === "number" && input.wordBudget > 0
          ? input.wordBudget
          : 3000;

    return {
      frontmatter: {
        chapter,
        goal,
        isGoldenOpening,
        ...(chapterTag !== undefined ? { chapterTag } : {}),
        threadRefs,
        wordBudget,
      },
      body,
      rawResponse: raw,
    };
  }
}

function stripFromPlanEndSentinel(raw: string): string {
  const match = raw.match(/^===\s*PLAN_END\s*===\s*$/im);
  if (match?.index === undefined) return raw;
  return raw.slice(0, match.index).trimEnd();
}
