/**
 * pi-ai Tool definitions for the Reviser edit-tool loop (Ship 4).
 *
 * JSON-schema mirrors of the zod argument schemas in edit-tool.ts. The
 * descriptions are written for the model: offsets are 0-based character
 * offsets into the CURRENT scratch text, and baselineRevision must echo
 * the revision returned by the previous tool result (or the initial
 * pinned revision for the first edit).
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
    "当前草稿 scratch 的 revision。第一次编辑用任务给出的初始 revision；之后必须原样回显上一次工具结果返回的 revision",
} as const;

const summaryProperty = {
  type: "string",
  description: "一句话概括这次修改做了什么（中文，≤40 字）",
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
      "把草稿中 [charStart, charEnd) 的文字替换为 newText。charStart/charEnd 是对当前 scratch 正文的 0-based 字符偏移；oldText 必须与该区间现有文字逐字一致（前置校验，不一致会被拒绝）。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        charStart: { type: "integer", minimum: 0, description: "替换区间起点（含）" },
        charEnd: { type: "integer", minimum: 0, description: "替换区间终点（不含）" },
        oldText: { type: "string", description: "区间内现有文字，逐字一致" },
        newText: { type: "string", description: "替换后的新文字" },
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "charStart", "charEnd", "oldText", "newText", "summary"],
    ),
  },
  {
    name: "insert",
    description:
      "在草稿的 charStart 处插入 text（0-based 字符偏移，原有文字整体后移，不删除任何内容）。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        charStart: { type: "integer", minimum: 0, description: "插入位置" },
        text: { type: "string", description: "要插入的文字" },
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "charStart", "text", "summary"],
    ),
  },
  {
    name: "delete",
    description:
      "删除草稿中 [charStart, charEnd) 的文字。oldText 必须与该区间现有文字逐字一致（前置校验）。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        charStart: { type: "integer", minimum: 0, description: "删除区间起点（含）" },
        charEnd: { type: "integer", minimum: 0, description: "删除区间终点（不含）" },
        oldText: { type: "string", description: "区间内现有文字，逐字一致" },
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "charStart", "charEnd", "oldText", "summary"],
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
