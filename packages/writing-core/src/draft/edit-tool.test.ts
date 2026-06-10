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
        charStart: 1,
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

  it("rejects stale baseline revision", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: "sha256:stale",
        charStart: 0,
        charEnd: 2,
        oldText: "正文",
        newText: "新文",
        issueIds: ["issue-1"],
        summary: "错基线",
      },
    }))).toThrow(DraftEditValidationError);
  });

  it("rejects out-of-bounds ranges and wrong oldText", () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "delete",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 0,
        charEnd: 9,
        oldText: "正文",
        issueIds: ["issue-1"],
        summary: "越界",
      },
    }))).toThrow(/range_out_of_bounds/);

    expect(() => applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 0,
        charEnd: 1,
        oldText: "错",
        newText: "新",
        issueIds: ["issue-1"],
        summary: "错 oldText",
      },
    }))).toThrow(/old_text_mismatch/);
  });

  it("rejects no-op edit calls as retryable validation errors", () => {
    const emptyInsert = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });
    expect(() => applyDraftEditTool(emptyInsert, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: emptyInsert.revision,
        charStart: 1,
        text: "",
        issueIds: ["issue-1"],
        summary: "空插入",
      },
    }))).toThrow(/no_op_edit/);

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
    }))).toThrow(/no_op_edit/);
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
        baselineRevision: "sha256:stale",
        charStart: 0,
        charEnd: 2,
        oldText: "正文",
        newText: "新文",
        issueIds: ["issue-1"],
        summary: "错基线",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toEqual({
      code: "stale_baseline",
      message: "baselineRevision does not match the current scratch revision",
      retryable: true,
    });
    expect(result.content).toContain("stale_baseline");
  });

  it("returns structured retryable errors for no-op edit calls", async () => {
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: "正文" });

    const result = await executeDraftToolCall(scratch, {
      type: "toolCall",
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 0,
        text: "",
        issueIds: ["issue-1"],
        summary: "空操作",
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toEqual({
      code: "no_op_edit",
      message: "no_op_edit: edit did not change scratch text",
      retryable: true,
    });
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
        charStart: 2,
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
