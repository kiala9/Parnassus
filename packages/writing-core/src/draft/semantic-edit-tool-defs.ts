/**
 * Semantic BookBible Reviser tools for Hook / volume_map sections (Task 6).
 * Whole Hook/volume create/delete/move remain UI-only — not exposed here.
 */

import type { Tool } from "@earendil-works/pi-ai";

const issueIdsProperty = {
  type: "array",
  items: { type: "string" },
  description: "本次修改服务的 issue id 列表（可为空数组）",
} as const;

const baselineRevisionProperty = {
  type: "string",
  description:
    "当前 section 草稿 scratch 的 revision（CAS：必须与现 scratch.revision 一致，否则 stale/conflict）",
} as const;

const summaryProperty = {
  type: "string",
  description: "一句话概括这次修改做了什么（中文，≤40 字）",
} as const;

const contentHashProperty = {
  type: "string",
  description:
    "应用前 section 全文的 content hash（与任务给出的 currentContentHash 一致）。不匹配则 conflict，勿重试乱改。",
} as const;

const semanticTargetProperty = {
  type: "object",
  description:
    "语义目标（来自 issue.semanticTarget）。Hook: {section:'pending_hooks', recordId, field}；卷字段: {section:'volume_map', volumeId, field}；KR: {section:'volume_map', volumeId, list:'keyResults', index}；节奏: {section:'volume_map', list:'pacingPrinciples', index}；V2 角色词条: {section:'codex_entries', entryId, kind:'character', field}（field 含 name|description|notes|data.role|data.currentLocation|…）。",
  additionalProperties: true,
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

export const SEMANTIC_BOOK_BIBLE_TOOLS: Tool[] = [
  {
    name: "write_field",
    description:
      "写入 Hook/卷纲/StoryFrame 字段、V2 角色词条标量字段，或原地改写已有列表项（keyResults[index] / pacingPrinciples[index]）。target 必须精确等于 issue.semanticTarget。列表项原地改写不是结构变更；增删列表项请用 insert_list_item / delete_list_item。禁止创建/删除整条 Hook、整卷或整条 codex 词条。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        contentHash: contentHashProperty,
        target: semanticTargetProperty,
        value: { type: "string", description: "字段或列表项新值（纯文本，不要包 sentinel；列表项须单行）" },
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "contentHash", "target", "value", "summary"],
    ),
  },
  {
    name: "insert_list_item",
    description:
      "结构变更：在 keyResults 或 pacingPrinciples 列表中插入一项。list 是容器定位（keyResults 必须带 volumeId；pacingPrinciples 全局）。index 为插入位置（0-based，默认 append）。已有项改写请用 write_field。禁止增删整卷/整条 Hook。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        contentHash: contentHashProperty,
        list: {
          type: "object",
          description:
            "列表容器：{section:'volume_map', list:'keyResults', volumeId} 或 {section:'volume_map', list:'pacingPrinciples'}",
          additionalProperties: true,
        },
        value: { type: "string", description: "列表项文本（单行）" },
        index: {
          type: "integer",
          minimum: 0,
          description: "插入下标；省略则追加到末尾",
        },
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "contentHash", "list", "value", "summary"],
    ),
  },
  {
    name: "delete_list_item",
    description:
      "结构变更：删除 keyResults 或 pacingPrinciples 中已有的一项。target 必须是列表项 semanticTarget（含 index）；index 以 target.index 为准。已有项改写请用 write_field。禁止删除整卷/整条 Hook。",
    parameters: objectSchema(
      {
        baselineRevision: baselineRevisionProperty,
        contentHash: contentHashProperty,
        target: semanticTargetProperty,
        issueIds: issueIdsProperty,
        summary: summaryProperty,
      },
      ["baselineRevision", "contentHash", "target", "summary"],
    ),
  },
  {
    name: "finish_revision",
    description:
      "结束本轮改稿。所有编辑完成后必须调用一次；fixedIssueIds 列出已修复的 issue id。",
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
