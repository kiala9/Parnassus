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
    expect(classifyRepairLevel(issue)).toBe("continuity_patch");
  });

  it("classifies replan_required for block-severity structural issue", () => {
    const level = classifyRepairLevel(makeIssue({
      severity: "block",
      dimension: "structural",
      description: "章节结构冲突",
    }));
    expect(level).toBe("replan_required");
  });

  it("classifies replan_required for non-block chapter goal conflicts", () => {
    const issue = makeIssue({
      severity: "warn",
      dimension: "continuity",
      replanTrigger: "chapter_goal_conflict",
      description: "本章目标和已知事实冲突",
    });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });

  it("classifies replan_required for transition invalidating the chapter action", () => {
    const issue = makeIssue({
      severity: "warn",
      module: "continuity",
      replanTrigger: "transition_invalidates_action",
      description: "缺失转场导致本章行动无法成立",
    });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });

  it("classifies replan_required for plan-vs-facts conflicts", () => {
    const issue = makeIssue({
      severity: "warn",
      module: "structural",
      replanTrigger: "plan_fact_conflict",
      description: "章纲动作和事实账本冲突",
    });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });

  it("classifies replan_required for warn-severity structural major category", () => {
    const issue = makeIssue({
      severity: "warn",
      majorCategory: "structural",
      description: "结构性章纲冲突",
    });
    expect(classifyRepairLevel(issue)).toBe("replan_required");
  });
});
