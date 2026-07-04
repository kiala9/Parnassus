/**
 * pi-ai Tool definitions for the Reviser edit-tool loop (Ship 4).
 *
 * Locate-by-text contract: the model never supplies character offsets —
 * it cannot count characters (tokens ≠ chars, CJK especially). Edits are
 * located by verbatim `oldText` / `anchorText`; the harness computes all
 * offsets, line anchors, and stats. `charStart` survives only as an
 * optional disambiguation hint when the text occurs more than once.
 */

import type { Tool } from "@earendil-works/pi-ai";

const issueIdsProperty = {
  type: "array",
  items: { type: "string" },
  description: "本次修改服务的 issue id 列表（来自给定的 issue 子集；可为空数组）",
} as const;

const baselineRevisionProperty = {
  type: "string",
  description:
    "当前草稿 scratch 的 revision（信息字段：用于留痕，不再作为拒绝依据）。尽量回显最近一次工具结果返回的 revision；第一次编辑用任务给出的初始 revision",
} as const;

const summaryProperty = {
  type: "string",
  description: "一句话概括这次修改做了什么（中文，≤40 字）",
} as const;

const charStartHintProperty = {
  type: "integer",
  minimum: 0,
  description: "可选提示：目标文字出现多次时，给一个大致位置以选取最近的一处。通常不需要",
} as const;

const entityImpactProperty = {
  type: "object",
  description:
    "【事实层自检申报】本次编辑若创建/破坏/修改了实体或实体关系（人物登场退场、位置移动/到场/离场、补写过渡桥段、物证归属、地点状态、时间线事实、伏笔兑现等），必须在此申报，事实账本据此增量更新。注意：补一段「某人从A处移到B处」的过渡属于创建位置事实，必须申报 kind=created，不算文字润色。纯文字润色（措辞、节奏、AI味）才不带这个字段。",
  properties: {
    kind: {
      type: "string",
      enum: ["created", "destroyed", "modified"],
      description: "created=新建了实体/关系；destroyed=移除了；modified=改变了既有事实",
    },
    entities: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      description: "涉及的实体/关系名（人物、物证、地点等，按正文用名）",
    },
    note: { type: "string", description: "一句话：事实层具体发生了什么变化（中文）" },
  },
  required: ["kind", "entities"],
  additionalProperties: false,
} as const;

function objectSchema(
  properties: Record<string, unknown>,
  required: readonly string[],
): Tool["parameters"] {
  return {
    type: "object",
    properties,
    required: [...required],
    additionalProperties: false,
  } as unknown as Tool["parameters"];
}

export const DRAFT_EDIT_TOOLS: Tool[] = [
  {
    name: "replace_range",
    description:
      "把草稿中的 oldText 替换为 newText。oldText 必须从草稿逐字复制（含标点和换行）且在全章唯一——不唯一就扩大上下文。不需要任何字符偏移。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        oldText: { type: "string", description: "要替换的原文，逐字复制，全章唯一" },
        newText: { type: "string", description: "替换后的新文字" },
        charStart: charStartHintProperty,
        issueIds: issueIdsProperty,
        summary: summaryProperty,
        entityImpact: entityImpactProperty,
      },
      ["baselineRevision", "oldText", "newText", "summary"],
    ),
  },
  {
    name: "insert",
    description:
      "在锚点文字（anchorText）的前面或后面插入 text。anchorText 必须从草稿逐字复制且全章唯一；position 取 before/after（默认 after）。不需要任何字符偏移。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        anchorText: { type: "string", description: "定位锚点，逐字复制，全章唯一" },
        position: {
          type: "string",
          enum: ["before", "after"],
          description: "插入到锚点之前还是之后，默认 after",
        },
        text: { type: "string", description: "要插入的文字（需要换行/空行请自带 \\n）" },
        charStart: charStartHintProperty,
        issueIds: issueIdsProperty,
        summary: summaryProperty,
        entityImpact: entityImpactProperty,
      },
      ["baselineRevision", "anchorText", "text", "summary"],
    ),
  },
  {
    name: "delete",
    description:
      "删除草稿中的 oldText。oldText 必须从草稿逐字复制且全章唯一——不唯一就扩大上下文。不需要任何字符偏移。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        oldText: { type: "string", description: "要删除的原文，逐字复制，全章唯一" },
        charStart: charStartHintProperty,
        issueIds: issueIdsProperty,
        summary: summaryProperty,
        entityImpact: entityImpactProperty,
      },
      ["baselineRevision", "oldText", "summary"],
    ),
  },
  {
    name: "finish_revision",
    description:
      "结束本轮改稿。所有编辑完成后必须调用一次；fixedIssueIds 列出你认为已修复的 issue id（只能来自给定子集）。调用后不要再输出任何正文或解释。",
    parameters: objectSchema(
      {
        fixedIssueIds: {
          type: "array",
          items: { type: "string" },
          description: "已修复的 issue id 列表",
        },
        summary: summaryProperty,
      },
      ["summary"],
    ),
  },
];
