import { describe, it, expect } from "vitest";
import { classifyRepairLevel } from "./inconsistency-router.js";
import type { AuditIssue } from "@muses/writing-contracts";

function makeIssue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: "ai-1",
    severity: "warn",
    dimension: "continuity",
    description: "test issue",
    ...overrides,
  } as AuditIssue;
}

describe("classifyRepairLevel", () => {
  it("uses existing repairLevel if present (trusted)", () => {
    const issue = makeIssue({ repairLevel: "replan_required" });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });

  it("classifies textual_patch for simple wording error", () => {
    const issue = makeIssue({
      module: undefined,
      dimension: "style",
      severity: "warn",
      description: "第5章用词不准确",
    });
    expect(classifyRepairLevel(issue)).toBe("textual_patch");
  });

  it("classifies replan_required for block-severity continuity issue", () => {
    const issue = makeIssue({
      module: "continuity",
      severity: "block",
      description: "章纲让主角杀死已死角色",
    });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });

  it("classifies continuity_patch for warn-severity continuity with transition gap", () => {
    const issue = makeIssue({
      module: "continuity",
      severity: "warn",
      description: "第5章说张三在北京，但第6章开头未交代他离开",
    });
    expect(classifyRepairLevel(issue)).toBe("continuity_patch");
  });

  it("defaults to textual_patch for non-continuity issues", () => {
    const issue = makeIssue({
      module: undefined,
      dimension: "style",
      severity: "warn",
      description: "一般性文字问题",
    });
    expect(classifyRepairLevel(issue)).toBe("textual_patch");
  });

  it("handles user_added issues", () => {
    const issue = makeIssue({
      userAdded: true,
      description: "这段需要改写",
    });
    const level = classifyRepairLevel(issue);
    expect(["textual_patch", "continuity_patch", "replan_required"]).toContain(level);
  });

  it("classifies replan_required for block-severity structural issue", () => {
    const level = classifyRepairLevel(makeIssue({
      severity: "block",
      dimension: "structural",
      description: "章节结构冲突",
    }));
    expect(level).toBe("replan_required");
  });
});
