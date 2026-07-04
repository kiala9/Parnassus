import { describe, expect, it } from "vitest";
import {
  DraftEditValidationError,
  applyDraftEditTool,
  createDraftEditScratch,
  executeDraftToolCall,
  parseDraftToolCall,
} from "./edit-tool.js";
import { draftRevision } from "./draft-store.js";

describe("draft edit tools", () => {
  it("applies replace_range with baseline and oldText preconditions", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "第一句。\n第二句。\n第三句。",
    });
    const call = parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 3,
        charEnd: 7,
        oldText: "。\n第二",
        newText: "，改过。\n第二",
        issueIds: ["issue-1"],
        summary: "补动作",
      },
    });

    const applied = applyDraftEditTool(scratch, call);

    expect(scratch.text).toBe("第一句，改过。\n第二句。\n第三句。");
    expect(applied.operation).toMatchObject({
      opId: "op-000001",
      toolCallId: "call-1",
      attemptId: "attempt-000002",
      baselineRevision: call.arguments.baselineRevision,
      tool: "replace_range",
      issueIds: ["issue-1"],
      summary: "补动作",
      oldText: "。\n第二",
      newText: "，改过。\n第二",
    });
    expect(applied.range).toMatchObject({
      baselineRevision: call.arguments.baselineRevision,
      charStart: 3,
      charEnd: 7,
      lineStart: 1,
      lineEnd: 2,
    });
    expect(applied.stats).toEqual({ added: 7, removed: 4 });
    expect(applied.beforeRevision).toBe(call.arguments.baselineRevision);
    expect(applied.afterRevision).toBe(draftRevision(scratch.text));
  });

  it("applies insert and delete aliases", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "甲乙丙",
    });

    const inserted = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "甲",
        position: "after",
        text: "一",
        issueIds: ["issue-1"],
        summary: "插入",
      },
    }));

    expect(scratch.text).toBe("甲一乙丙");
    expect(inserted.operation.range).toEqual({ charStart: 1, charEnd: 1 });
    expect(inserted.operation.newText).toBe("一");

    const deleted = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "delete",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 1,
        charEnd: 2,
        oldText: "一",
        issueIds: ["issue-1"],
        summary: "删除",
      },
    }));

    expect(scratch.text).toBe("甲乙丙");
    expect(deleted.operation.oldText).toBe("一");
    expect(deleted.operation.newText).toBe("");
  });

  it("applies an op with a stale baselineRevision when oldText resolves (re-anchoring)", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    const applied = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: "sha256:stale",
        oldText: "正文",
        newText: "新文",
        issueIds: ["issue-1"],
        summary: "旧基线但锚文本可定位",
      },
    }));

    expect(scratch.text).toBe("新文");
    // The chain is host-stamped from the actual scratch revision, not the echo.
    expect(applied.beforeRevision).not.toBe("sha256:stale");
  });

  it("applies a whole batch sharing the pre-batch baselineRevision (E13 regression)", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "他瞬间抬手。灯光刺目。她眼底闪过一丝慌乱。",
    });
    const preBatchRevision = scratch.revision;
    const batch = [
      { oldText: "瞬间", newText: "刹那", summary: "去套路词1" },
      { oldText: "刺目", newText: "炽烈", summary: "去套路词2" },
      { oldText: "眼底闪过一丝", newText: "指尖收紧，掩不住", summary: "去套路神态" },
    ];

    const applied = batch.map((args, i) =>
      applyDraftEditTool(scratch, parseDraftToolCall({
        id: `call-${i + 1}`,
        name: "replace_range",
        arguments: {
          baselineRevision: preBatchRevision,
          ...args,
          issueIds: ["issue-ps-002"],
        },
      })),
    );

    expect(scratch.text).toBe("他刹那抬手。灯光炽烈。她指尖收紧，掩不住慌乱。");
    expect(scratch.applied).toHaveLength(3);
    // Internal revision chain intact despite the shared echoed baseline.
    expect(applied[1]?.beforeRevision).toBe(applied[0]?.afterRevision);
    expect(applied[2]?.beforeRevision).toBe(applied[1]?.afterRevision);
  });

  it("applies a batched delete sharing the pre-batch revision", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "甲多余乙" });
    const preBatchRevision = scratch.revision;

    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: preBatchRevision,
        oldText: "甲",
        newText: "开头",
        issueIds: [],
        summary: "先改头",
      },
    }));
    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "delete",
      arguments: {
        baselineRevision: preBatchRevision,
        oldText: "多余",
        issueIds: [],
        summary: "批量删除",
      },
    }));

    expect(scratch.text).toBe("开头乙");
  });

  it("re-locates a batched insert anchor shifted by a prior op", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "第一句。第二句。" });
    const preBatchRevision = scratch.revision;

    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: preBatchRevision,
        oldText: "第一句",
        newText: "很长很长的第一句",
        issueIds: [],
        summary: "扩写第一句",
      },
    }));
    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "insert",
      arguments: {
        baselineRevision: preBatchRevision,
        anchorText: "第二句。",
        position: "after",
        text: "补一句。",
        issueIds: [],
        summary: "锚点已被前一编辑移位",
      },
    }));

    expect(scratch.text).toBe("很长很长的第一句。第二句。补一句。");
  });

  it("fails old_text_mismatch when a prior batch op destroyed the anchor (budget-worthy conflict)", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "他瞬间抬手。" });
    const preBatchRevision = scratch.revision;

    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: preBatchRevision,
        oldText: "瞬间抬手",
        newText: "抬手",
        issueIds: [],
        summary: "先删掉瞬间",
      },
    }));
    const textAfterA = scratch.text;

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "replace_range",
      arguments: {
        baselineRevision: preBatchRevision,
        oldText: "瞬间",
        newText: "刹那",
        issueIds: [],
        summary: "锚文本已被毁",
      },
    }))).toThrow(/找不到 oldText/);
    expect(scratch.text).toBe(textAfterA);
  });

  it("rejects insert without anchorText (charStart is a hint, not an anchor)", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    expect(() => parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 1,
        text: "一",
        issueIds: [],
        summary: "无锚插入",
      },
    })).toThrow(DraftEditValidationError);
  });

  it("rejects oldText that does not appear in the scratch text", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        oldText: "错",
        newText: "新",
        issueIds: ["issue-1"],
        summary: "错 oldText",
      },
    }))).toThrow(DraftEditValidationError);
  });

  it("locates edits by oldText alone — offsets are not required (model-locates-by-text)", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "第一句。\n第二句拖沓。\n第三句。",
    });

    const applied = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        oldText: "第二句拖沓。",
        newText: "第二句利落。",
        issueIds: ["issue-1"],
        summary: "收紧",
      },
    }));

    expect(scratch.text).toBe("第一句。\n第二句利落。\n第三句。");
    expect(applied.range.charStart).toBe("第一句。\n".length);
    expect(applied.range.lineStart).toBe(2);
  });

  it("rejects ambiguous oldText without a hint, resolves nearest occurrence with one", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "他说。中间一些话。他说。",
    });

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "delete",
      arguments: {
        baselineRevision: scratch.revision,
        oldText: "他说。",
        issueIds: [],
        summary: "删重复",
      },
    }))).toThrow(/出现 2 次/);

    const applied = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "delete",
      arguments: {
        baselineRevision: scratch.revision,
        oldText: "他说。",
        charStart: 10,
        issueIds: [],
        summary: "删后一处",
      },
    }));
    expect(applied.range.charStart).toBe("他说。中间一些话。".length);
    expect(scratch.text).toBe("他说。中间一些话。");
  });

  it("inserts by anchorText before/after without offsets", () => {
    const scratch = createDraftEditScratch({
      attemptId: "attempt-000002",
      text: "第一段。\n\n第三段。",
    });

    const after = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "第一段。",
        position: "after",
        text: "\n\n第二段。",
        issueIds: ["issue-1"],
        summary: "补第二段",
      },
    }));
    expect(scratch.text).toBe("第一段。\n\n第二段。\n\n第三段。");
    expect(after.range.charStart).toBe("第一段。".length);

    applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "第一段。",
        position: "before",
        text: "楔子。",
        issueIds: [],
        summary: "补楔子",
      },
    }));
    expect(scratch.text.startsWith("楔子。第一段。")).toBe(true);
  });

  it("rejects no-op edit calls as retryable validation errors", () => {
    const emptyInsert = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });
    expect(() => applyDraftEditTool(emptyInsert, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: emptyInsert.revision,
        anchorText: "正",
        position: "after",
        text: "",
        issueIds: ["issue-1"],
        summary: "空插入",
      },
    }))).toThrow(/did not change scratch text/);

    const sameReplace = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });
    expect(() => applyDraftEditTool(sameReplace, parseDraftToolCall({
      id: "call-2",
      name: "replace_range",
      arguments: {
        baselineRevision: sameReplace.revision,
        charStart: 0,
        charEnd: 1,
        oldText: "正",
        newText: "正",
        issueIds: ["issue-1"],
        summary: "同文替换",
      },
    }))).toThrow(/did not change scratch text/);
  });

  it("parses finish_revision as a non-mutating tool contract", () => {
    const call = parseDraftToolCall({
      id: "call-finish",
      name: "finish_revision",
      arguments: {
        fixedIssueIds: ["issue-1"],
        summary: "完成",
      },
    });

    expect(call.name).toBe("finish_revision");
    expect(call.arguments).toEqual({ fixedIssueIds: ["issue-1"], summary: "完成" });
  });
});

describe("executeDraftToolCall", () => {
  it("returns structured retryable errors for invalid edit calls", async () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    const result = await executeDraftToolCall(scratch, {
      type: "toolCall",
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        oldText: "不存在的原文",
        newText: "新文",
        issueIds: ["issue-1"],
        summary: "锚文本不在草稿里",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("old_text_mismatch");
    expect(result.error?.retryable).toBe(true);
    expect(result.content).toContain("old_text_mismatch");
  });

  it("returns structured retryable errors for no-op edit calls", async () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    const result = await executeDraftToolCall(scratch, {
      type: "toolCall",
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "正文",
        position: "before",
        text: "",
        issueIds: ["issue-1"],
        summary: "空操作",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("no_op_edit");
    // message must not duplicate the code prefix (renderer shows `code: message`)
    expect(result.error?.message).not.toContain("no_op_edit");
    expect(result.error?.retryable).toBe(true);
    expect(scratch.applied).toEqual([]);
  });

  it("returns applied edit metadata for valid edit calls", async () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    const result = await executeDraftToolCall(scratch, {
      type: "toolCall",
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "正文",
        position: "after",
        text: "补句。",
        issueIds: ["issue-1"],
        summary: "补句",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.content).toContain("applied");
    expect(result.data).toEqual(expect.objectContaining({
      kind: "edit-applied",
      edit: expect.objectContaining({
        operation: expect.objectContaining({ tool: "insert" }),
      }),
      revision: scratch.revision,
    }));
  });

  it("returns finish metadata without mutating scratch text", async () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });
    const before = scratch.text;

    const result = await executeDraftToolCall(scratch, {
      type: "toolCall",
      id: "call-finish",
      name: "finish_revision",
      arguments: {
        fixedIssueIds: ["issue-1"],
        summary: "完成",
      },
    });

    expect(result.ok).toBe(true);
    expect(scratch.text).toBe(before);
    expect(result.data).toEqual({
      kind: "finish-revision",
      fixedIssueIds: ["issue-1"],
      summary: "完成",
    });
  });
});
