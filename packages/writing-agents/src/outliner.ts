import type {
  AgentName,
  DraftProposal,
  DraftProposalItem,
  OutlineDocument,
  ProposalMode,
} from "@muses/writing-contracts";
import { DraftProposalSchema } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";

import { BaseAgent, extractJsonObject } from "./base.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
  /**
   * Chapters that already exist under this volume. The expand run must
   * continue AFTER these (and never regenerate them — e.g. a 卷首章 the
   * author already wrote a full pipeline for).
   */
  readonly existingChapters: ReadonlyArray<{
    readonly title: string;
    readonly summary: string;
    readonly written: boolean;
  }>;
  readonly bookBibleSummary: string;
  readonly targetChapterCount?: number;
  readonly expectedChapterCount?: number;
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

export interface ChapterCreateContext {
  readonly parentId: string;
  readonly chapterNumber: number;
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
      readonly mode: "chapter-create";
      readonly context: ChapterCreateContext;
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
      case "chapter-create":
        return this.buildChapterCreateMessage(input.context, input.outlineSnapshot);
      case "restructure":
        return this.buildRestructureMessage(input.context, input.outlineSnapshot);
    }
  }

  protected override parseResponse(
    raw: string,
    input: OutlinerInput,
    ctx: AgentContext,
  ): DraftProposal {
    void ctx;
    const proposal = this.parseDraftProposal(raw);
    if (input.mode !== "chapter-create") {
      return proposal;
    }
    return {
      ...proposal,
      items: proposal.items.map((item) => this.stampChapterCreateItem(item, input.context.chapterNumber)),
    };
  }

  private stampChapterCreateItem(item: DraftProposalItem, chapterNumber: number): DraftProposalItem {
    if (item.kind !== "create" || !isRecord(item.patch) || item.patch.type !== "chapter") {
      return item;
    }
    return {
      ...item,
      patch: {
        ...item.patch,
        pipelineChapter: chapterNumber,
      },
    };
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
      "### 卷数与结构",
      `基于目标字数推算卷数（按每章 3000 字、每卷 20-40 章）：建议 3-5 卷。`,
      `所有卷的 parentId 应设为：\`${doc.rootId}\``,
      "",
      "### 卷设计要求",
      "- 卷顺序对应叙事递进：第一卷定调世界观 → 中卷升级冲突 → 末卷收束结局",
      "- 每卷含 3-5 个引导章节（后续可由 volume-expand 模式扩展）",
      "- 每章必须含 4-6 个 beats，至少包含 premise + conflict",
      "- 卷与卷之间的首尾章需有情节衔接",
      "",
      "### 开篇硬约束（冷启动 = 开篇场景）",
      "冷启动的第一卷引导章即是全书开篇，必须遵守以下开篇纪律：",
      "- **禁全景大场景 / 设定介绍开局**：不要用「话说天下」「大陆分三国」式上帝视角铺陈世界设定",
      "- **指定折射切点**：开篇必须从一个具象的「折射切点」切入 —— 一道具、一动作、一对话，以小见大引出世界",
      "- **有名字角色 ≤ 3**：开篇场景中同时出场的具名角色不超过 3 个，避免角色洪流",
      "- **主角首次出场即具象**：主角不能延迟出场或以「一个少年」式模糊代称登场 —— 首次出现即给名字 + 一个可见的动作或状态",
      "",
      "### 输出要求",
      "请输出一组 create 类型的卷 item，patch.type 设为 \"volume\"。",
      "每卷 patch 包含：title、parentId（= 上述 rootId）、synopsis.summary（1-2 句）、synopsis.beats（4-6 个）。",
      "卷下引导章以同模式 create 类型章 item 给出，patch.type 设为 \"chapter\"，parentId 设为对应卷的 tempId。",
      "在 rationale 中说明：卷间递进逻辑、为什么选这个卷数、开篇折射切点的设计。",
    ];
    return lines.join("\n");
  }

  private buildVolumeExpandMessage(ctx: VolumeExpandContext, doc: OutlineDocument): string {
    void doc;
    const hasTarget = ctx.targetChapterCount !== undefined;
    const lines: string[] = [
      `## 卷展开：为「${ctx.volumeTitle}」生成章节`,
      "",
      "### 目标卷",
      `- 卷 ID：\`${ctx.volumeId}\``,
      `- 卷标题：${ctx.volumeTitle}`,
      "",
      "### 同级卷（叙事上下文）",
      ctx.existingSiblingTitles.length > 0
        ? ctx.existingSiblingTitles.map((title) => `- ${title}`).join("\n")
        : "- （无其他卷）",
      "",
      "### 本卷已有章节（务必承接，禁止重复生成）",
      ctx.existingChapters.length > 0
        ? ctx.existingChapters
            .map((c) => `- 「${c.title}」${c.written ? "（已写正文）" : ""}：${c.summary || "（无摘要）"}`)
            .join("\n")
        : "- （本卷暂无章节）",
      "",
      "### 书籍设定摘要",
      ctx.bookBibleSummary,
      ...(hasTarget
        ? [
            "",
            "### 本卷章数预算",
            `- 本卷目标章数：${ctx.targetChapterCount} 章`,
            `- 已有章数：${ctx.existingChapters.length} 章`,
            ...(ctx.expectedChapterCount !== undefined
              ? [`- 本次预计新增：约 ${ctx.expectedChapterCount} 章`]
              : []),
            "- **未达目标不提前收束卷尾**：只要「已有 + 本次新增 < 本卷目标」，本批只产出卷中推进章（建立 / 升级 / 转折），**不得写卷尾收束章**；未达目标的收束留到后续展开批次。",
            "- **本条优先于上方「叙事弧完整即 items 留空」判定**：未达目标时即使本卷叙事弧看似已完整，也必须继续补章、不得 items 留空。",
            ...(ctx.expectedChapterCount !== undefined
              ? [`- 本次只需产出约 ${ctx.expectedChapterCount} 章，不必一次写满整卷。`]
              : []),
          ]
        : []),
      "",
      "### 章节设计要求",
      `所有章节的 parentId 应设为：\`${ctx.volumeId}\``,
      "",
      "- **只生成本卷尚缺的后续章节**：新章必须承接上面「本卷已有章节」的最后一章之后，**绝不重新生成卷首章或任何已存在的章节**",
      ...(hasTarget
        ? ["- 若本卷已有章节已构成完整叙事弧 **且累计已达本卷目标章数**，items 留空；未达目标时即使弧线看似完整也必须继续补章"]
        : ["- 若本卷已有章节已构成完整叙事弧，items 数组留空，并在 rationale 说明判断依据"]),
      "- 本章节序列应与已有章节合起来构成卷内完整叙事弧（建立 → 升级 → 转折 → 高潮 → 回落），不是随机章节列表",
      ...(hasTarget
        ? [`- 数量：按上面「本卷章数预算」，本次约 ${ctx.expectedChapterCount ?? "若干"} 章`]
        : ["- 数量：补足到本卷建议 10-30 章（已写章计入；首尾卷可偏短，中卷可偏长）"]),
      "- 首章（若本卷尚无章节）须承接上一卷尾章的情节线；尾章必须埋入下一卷的钩子",
      "- 每章 synopsis.summary 1-2 句，synopsis.beats 4-6 个（必须含 conflict）",
      "- 最后 3 章保留弹性：可只给 premise，无详细 beats（标注为占位章）",
      "",
      "### 卷内四要素（每章 beat 设计需体现）",
      "- **叙事诉求**：本卷主角必须达到的阶段性成果",
      "- **核心阻碍**：阻止主角完成目标的障碍（人/事/环境），映射到 conflict beat",
      "- **破局方法**：主角利用金手指或智慧翻越障碍，映射到 turn / climax beat",
      "- **情感锚点**：本卷核心反派或配角作为读者情感投射点；设计「遗憾」或「情感遗物」作为情绪加速器，映射到 hook / escalation beat 用于跨卷回收",
      "",
      "### 输出要求",
      "请输出一组 create 类型的章 item，patch.type 设为 \"chapter\"。",
      "每章 patch 包含：title、parentId（= 上述 volumeId）、synopsis.summary、synopsis.beats。",
      ...(hasTarget
        ? [`请在 JSON 根级附加 volumeComplete 布尔值：仅当「已有章数（${ctx.existingChapters.length}）+ 本次实际提议章数（= 你本次 items 数组长度）≥ 本卷目标章数（${ctx.targetChapterCount}）」时置 true；未达目标一律 false（即便本批叙事看似已收束）。`]
        : ["请在 JSON 根级附加 volumeComplete 布尔值：对照卷规划，加上本次提议章节后本卷是否已展开完整；若还应继续补章则 false。"]),
      "在 rationale 中说明：本卷的叙事诉求 + 核心阻碍设计 + 四要素在哪些章体现。",
    ];
    return lines.join("\n");
  }

  private buildSingleChapterMessage(ctx: SingleChapterContext, doc: OutlineDocument): string {
    void doc;
    const neighborLines = ctx.neighborSummaries.length > 0
      ? ctx.neighborSummaries.map((neighbor) => `- 第 ${neighbor.chapter} 章「${neighbor.title}」：${neighbor.summary}`)
      : ["- （无邻章摘要 —— 本章可能是独立章节）"];
    // 开篇章节判定：第 1 章 = 全书开篇。cold-start 产出的引导章
    // 可能是第 1-5 章，但只有第 1 章是读者真正读到的第一个场景，
    // 适用开篇硬约束。后续章节即使在前 5 章内也按常规章纲处理。
    const isOpeningChapter = ctx.chapterNumber === 1;
    const lines: string[] = [
      `## 单章 Synopsis：为第 ${ctx.chapterNumber} 章「${ctx.chapterTitle || "无标题"}」生成 beats`,
      "",
      "### 目标章节",
      `- 节点 ID：\`${ctx.nodeId}\``,
      `- 章节号：${ctx.chapterNumber}`,
      `- 标题：${ctx.chapterTitle || "（无标题）"}`,
      "",
      "### 邻章上下文（参考前后章衔接）",
      ...neighborLines,
      "",
      "### 书籍设定摘要",
      ctx.bookBibleSummary,
      "",
    ];
    if (isOpeningChapter) {
      lines.push(
        "### 开篇硬约束（本章是全书第 1 章）",
        "作为读者最先读到的场景，本章必须遵守开篇纪律：",
        "- **禁全景大场景 / 设定介绍开局**：不要用上帝视角铺陈世界设定",
        "- **指定折射切点**：从一个具象的「折射切点」切入 —— 一道具、一动作、一对话，以小见大",
        "- **有名字角色 ≤ 3**：同时出场的具名角色不超过 3 个",
        "- **主角首次出场即具象**：首次出现即给名字 + 一个可见的动作或状态，不以模糊代称延迟出场",
        "",
      );
    }
    lines.push(
      "### 章纲自检（生成前先在心里过一遍）",
      "1. **极简概括**：本章能用 1-3 句话说清楚要写什么吗？如果做不到，说明这章「水」了 —— 收紧 scope 或合并到邻章",
      "2. **有效信息点**：读者读完后必须 get 到的 2-3 个信息点是什么？（如：暴露角色缺陷、埋下悬念、为战斗做情绪铺垫）",
      "3. **伏笔管理**：",
      "   - 本章埋了哪些伏笔？→ 映射到 hook / escalation beat",
      "   - 本章回收了哪些前期伏笔？→ 映射到 payoff / reveal beat",
      "   - 新埋的伏笔预计在几章内揭开？（推荐：上一章埋，下一章揭）",
      "",
      "### 输出要求",
      "请生成 1 个 update 类型的 item：",
      `- targetNodeId: \`${ctx.nodeId}\``,
      "- kind: update",
      "- patch 包含：",
      "  - synopsis.summary（1-2 句章节概要）",
      "  - synopsis.beats（4-6 个，**必须**包含 premise + conflict；推荐 premise → conflict → turn → payoff 四拍结构）",
      "  - 若章节需调整标题：patch 中同时更新 title（**不得凭空编造标题** —— 只能根据邻章摘要和书籍设定中的已有元素推断；实在推断不出的，patch 中不设 title）",
      "- reason：简述为什么这样补全本章，必须引用邻章、书籍设定或本章已有标题/概要作为依据；不要把本章固定标记为某个章节标签。",
      "- 若你认为正文启动栏的章节标签需要调整，只能在 rationale 中写「建议标签：...」供作者选择；不要把标签选择当作本章建议的先验。",
      "- destructive: false（update 默认不破坏现有结构）",
    );
    return lines.join("\n");
  }

  private buildChapterCreateMessage(ctx: ChapterCreateContext, doc: OutlineDocument): string {
    void doc;
    const neighborLines = ctx.neighborSummaries.length > 0
      ? ctx.neighborSummaries.map((neighbor) => `- 第 ${neighbor.chapter} 章「${neighbor.title}」：${neighbor.summary}`)
      : ["- （无前序章摘要 —— 本章可能是开篇章节）"];
    // 起新章 = 在 parentId 下追加一个全新章节并补全 beats。与 single-chapter
    // 不同：single-chapter 是 update 已有节点的 beats；这里是 create 一个尚不
    // 存在的下一章，因此绝不引用 targetNodeId，只给 parentId。
    const isOpeningChapter = ctx.chapterNumber === 1;
    const lines: string[] = [
      `## 起新章：新建第 ${ctx.chapterNumber} 章并生成 beats`,
      "",
      "### 目标",
      `- 新章章节号：${ctx.chapterNumber}`,
      `- 新章父节点 parentId：\`${ctx.parentId}\``,
      "",
      "### 前序章上下文（新章承接其后，参考衔接）",
      ...neighborLines,
      "",
      "### 书籍设定摘要",
      ctx.bookBibleSummary,
      "",
    ];
    if (isOpeningChapter) {
      lines.push(
        "### 开篇硬约束（本章是全书第 1 章）",
        "作为读者最先读到的场景，本章必须遵守开篇纪律：",
        "- **禁全景大场景 / 设定介绍开局**：不要用上帝视角铺陈世界设定",
        "- **指定折射切点**：从一个具象的「折射切点」切入 —— 一道具、一动作、一对话，以小见大",
        "- **有名字角色 ≤ 3**：同时出场的具名角色不超过 3 个",
        "- **主角首次出场即具象**：首次出现即给名字 + 一个可见的动作或状态，不以模糊代称延迟出场",
        "",
      );
    }
    lines.push(
      "### 章纲自检（生成前先在心里过一遍）",
      "1. **极简概括**：本章能用 1-3 句话说清楚要写什么吗？做不到说明这章「水」了 —— 收紧 scope",
      "2. **有效信息点**：读者读完后必须 get 到的 2-3 个信息点是什么？",
      "3. **伏笔管理**：本章埋了哪些伏笔 / 回收了哪些前期伏笔？（推荐：上一章埋，下一章揭）",
      "",
      "### 输出要求",
      "请生成 1 个 create 类型的 item（新建一章，**不要 update 任何已有节点**）：",
      "- kind: create",
      "- tempId: 任取一个 `temp:` 前缀的临时 id",
      "- patch 包含：",
      "  - type: \"chapter\"",
      `  - parentId: \`${ctx.parentId}\`（新章挂在此父节点下，自动追加到末尾）`,
      "  - title：根据前序章摘要与书籍设定推断一个贴切标题（**不得凭空编造** —— 实在推断不出就省略 title）",
      "  - synopsis.summary（1-2 句章节概要）",
      "  - synopsis.beats（4-6 个，**必须**包含 premise + conflict；推荐 premise → conflict → turn → payoff 四拍结构）",
      "- reason：简述新章如何承接前序章并推进主线，必须引用前序章摘要或书籍设定作为依据。",
      "- destructive: false",
    );
    return lines.join("\n");
  }

  private buildRestructureMessage(ctx: RestructureContext, doc: OutlineDocument): string {
    void doc;
    const lines: string[] = [
      "## 重构建议：分析并优化章节结构",
      "",
      "**约束：每次最多提出 5-8 个操作 item。** 超过此量应拆成多次重构调用。",
      "",
      "### 选中的节点（优化范围）",
      ...ctx.selectedNodeIds.map((id) => `- \`${id}\``),
      "",
      "### 当前大纲结构",
      ctx.treeSnapshot,
      "",
      "### 操作要求",
      "请分析以上结构，提出重组建议（move / delete / update / create）。",
      "",
      "**必须遵守：**",
      "- 每个 `delete` 必须标记 `destructive: true`（硬性安全门）",
      "- 每个 `move` 的 patch 必须使用 `patch.newParentId` 表示新父节点（不要使用 parentId）",
      "- 声明操作间的 `dependsOn` 依赖关系（如：先 move 腾位再 create、先 create 父再 create 子）",
      "- 依赖项应放在 items 数组中**位置更靠前**的 item",
      "- **绝对禁止**删除卷的最后一个章节",
      "- 合并章节：标记旧章 delete（destructive: true）+ 新建合并后章 create，旧→新用 dependsOn",
      "- 拆分章节：标记旧章 update（缩小 scope）+ 新建拆分章 create",
      "",
      "### 示例：合并第 3、4 章",
      "```",
      "1. delete(ch3)            agentItemId=op1, destructive: true,  dependsOn: []",
      "2. delete(ch4)            agentItemId=op2, destructive: true,  dependsOn: []",
      "3. create(merged_ch3_4)   agentItemId=op3,                       dependsOn: [op1, op2]",
      "```",
      "",
      "### 输出要求",
      "在 rationale 中说明：每项操作的原因 + 对叙事结构的影响。",
      "如果选中节点无需调整，items 数组留空，但 rationale 必须说明判断依据。",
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
