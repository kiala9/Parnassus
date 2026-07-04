import { describe, expect, it } from "vitest";
import type { AuditIssue } from "@muses/writing-contracts";
import {
  applyDraftEditTool,
  createDraftEditScratch,
  type DraftAppliedEdit,
  parseDraftToolCall,
} from "./edit-tool.js";
import { draftRevision, type PinnedDraft } from "./draft-store.js";
import { evaluateDraftRevisionGuard } from "./revision-guard.js";

function pinned(text: string): PinnedDraft {
  return {
    chapter: 12,
    attemptId: "attempt-000001",
    revision: draftRevision(text),
    text,
    path: ".swarm/drafts/0012/draft.md",
  };
}

function issue(id: string, majorCategory = "prose"): AuditIssue {
  return {
    id,
    severity: "warn",
    dimension: "节奏",
    description: "需要改",
    majorCategory,
  } as AuditIssue;
}

describe("evaluateDraftRevisionGuard", () => {
  it("passes when fixed issues are backed by applied ops and replay matches final text", () => {
    const parent = pinned("第一句。\n\n第二句。");
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 0,
        charEnd: 3,
        oldText: "第一句",
        newText: "第一句改",
        issueIds: ["issue-1"],
        summary: "具体化",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("passed");
    expect(result.acceptedIssueIds).toEqual(["issue-1"]);
  });

  it("fails finish claims with selected issues but no applied edits", () => {
    const parent = pinned("第一句。\n\n第二句。");

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: parent.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "fixed_issue_without_edit", issueId: "issue-1" }),
      ]),
    );
  });

  it("fails fixed issue ids outside caller selection", () => {
    const parent = pinned("第一句。\n\n第二句。");
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "第一句",
        position: "before",
        text: "补一句。",
        issueIds: ["issue-2"],
        summary: "错 issue",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-2"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "fixed_issue_not_selected", issueId: "issue-2" }),
      ]),
    );
  });

  it("fails when final text is not the replayed result of applied edits", () => {
    const parent = pinned("第一句。\n\n第二句。");
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "第一句",
        position: "before",
        text: "补一句。",
        issueIds: ["issue-1"],
        summary: "补写",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: `${scratch.text}\n\n模型偷偷加了一段。`,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "final_text_not_replayable" }),
      ]),
    );
  });

  it("fails broad out-of-scope damage in issue-bundle mode", () => {
    const parent = pinned([
      "第一段。",
      "第二段。",
      "第三段。",
      "第四段。",
      "第五段。",
      "第六段。",
    ].join("\n\n"));
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "replace_range",
      arguments: {
        baselineRevision: scratch.revision,
        charStart: 0,
        charEnd: parent.text.length,
        oldText: parent.text,
        newText: "只剩一句。",
        issueIds: ["issue-1"],
        summary: "过宽改写",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "broad_out_of_scope_change" }),
      ]),
    );
  });

  it("does not accept no-op edits as fixed issue evidence", () => {
    const parent = pinned("abcdef");
    const noop: DraftAppliedEdit = {
      beforeRevision: parent.revision,
      afterRevision: parent.revision,
      operation: {
        opId: "op-000001",
        toolCallId: "call-noop",
        attemptId: "attempt-000002",
        baselineRevision: parent.revision,
        issueIds: ["issue-1"],
        summary: "空插入",
        tool: "insert",
        range: { charStart: 0, charEnd: 0 },
        newText: "",
      },
      range: {
        baselineRevision: parent.revision,
        charStart: 0,
        charEnd: 0,
        lineStart: 1,
        lineEnd: 1,
      },
      stats: { added: 0, removed: 0 },
    };
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const unrelated = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-2",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "abcdef",
        position: "after",
        text: "!",
        issueIds: ["other-issue"],
        summary: "无关真改动",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1"), issue("other-issue")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [noop, unrelated],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.acceptedIssueIds).toEqual([]);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "fixed_issue_without_edit", issueId: "issue-1" }),
      ]),
    );
  });

  it("fails issue-bundle revisions with excessive added text", () => {
    const parent = pinned("a".repeat(100));
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "a".repeat(100),
        position: "before",
        text: "b".repeat(200),
        issueIds: ["issue-1"],
        summary: "灌水",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("failed");
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "broad_out_of_scope_change" }),
      ]),
    );
  });

  it("allows small additive issue-bundle patches", () => {
    const parent = pinned("a".repeat(100));
    const scratch = createDraftEditScratch({ attemptId: "attempt-000002", text: parent.text });
    const edit = applyDraftEditTool(scratch, parseDraftToolCall({
      id: "call-1",
      name: "insert",
      arguments: {
        baselineRevision: scratch.revision,
        anchorText: "a".repeat(100),
        position: "after",
        text: "b".repeat(15),
        issueIds: ["issue-1"],
        summary: "小桥段",
      },
    }));

    const result = evaluateDraftRevisionGuard({
      parent,
      finalText: scratch.text,
      selectedIssues: [issue("issue-1")],
      fixedIssueIds: ["issue-1"],
      appliedEdits: [edit],
      mode: "issue-bundle",
    });

    expect(result.status).toBe("passed");
  });
});
