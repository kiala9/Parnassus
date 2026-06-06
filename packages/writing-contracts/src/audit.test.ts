import { describe, it, expect } from "vitest";
import { AgentNameSchema } from "./agent.js";
import {
  AuditIssueSchema,
  AuditModuleSchema,
  IssueMajorCategorySchema,
  RepairLevelSchema,
} from "./audit.js";

describe("AuditIssue.anchor", () => {
  it("parses an issue WITHOUT anchor (back-compat)", () => {
    const issue = AuditIssueSchema.parse({
      id: "i1",
      severity: "warn",
      dimension: "Pacing",
      description: "slow open",
    });
    expect(issue.anchor).toBeUndefined();
  });

  it("parses an issue WITH a full anchor", () => {
    const issue = AuditIssueSchema.parse({
      id: "i2",
      severity: "block",
      dimension: "OOC",
      description: "voice off",
      anchor: { line: 4, charStart: 10, charEnd: 22, matchQuality: "exact" },
    });
    expect(issue.anchor).toEqual({
      line: 4,
      charStart: 10,
      charEnd: 22,
      matchQuality: "exact",
    });
  });

  it("accepts anchor with only matchQuality (none case)", () => {
    const issue = AuditIssueSchema.parse({
      id: "i3",
      severity: "info",
      dimension: "X",
      description: "y",
      anchor: { matchQuality: "none" },
    });
    expect(issue.anchor?.matchQuality).toBe("none");
  });
});

describe("ReviseIssueRouting types", () => {
  it("accepts RepairLevel values", () => {
    expect(RepairLevelSchema.parse("textual_patch")).toBe("textual_patch");
    expect(RepairLevelSchema.parse("continuity_patch")).toBe("continuity_patch");
    expect(RepairLevelSchema.parse("replan_required")).toBe("replan_required");
  });

  it("rejects unknown RepairLevel", () => {
    expect(RepairLevelSchema.safeParse("auto_fix").success).toBe(false);
  });

  it("IssueMajorCategory accepts all 6 categories", () => {
    const categories = [
      "prose_surface",
      "continuity",
      "structural",
      "memo_compliance",
      "fair_play",
      "word_count_or_format",
    ];
    for (const c of categories) {
      expect(IssueMajorCategorySchema.parse(c)).toBe(c);
    }
  });

  it("AuditIssue accepts optional routing fields", () => {
    const withRouting = AuditIssueSchema.parse({
      id: "r1",
      severity: "warn",
      dimension: "Continuity",
      description: "character age mismatch",
      repairLevel: "continuity_patch",
      majorCategory: "continuity",
      replanTrigger: "plan_fact_conflict",
      spanHash: "span-abc",
      userAdded: false,
    });
    expect(withRouting.repairLevel).toBe("continuity_patch");
    expect(withRouting.majorCategory).toBe("continuity");
    expect(withRouting.replanTrigger).toBe("plan_fact_conflict");
    expect(withRouting.spanHash).toBe("span-abc");
    expect(withRouting.userAdded).toBe(false);
  });

  it("AuditIssue still parses without routing fields (back-compat)", () => {
    const plain = AuditIssueSchema.parse({
      id: "r2",
      severity: "info",
      dimension: "Pacing",
      description: "slow scene",
    });
    expect(plain.repairLevel).toBeUndefined();
    expect(plain.majorCategory).toBeUndefined();
    expect(plain.replanTrigger).toBeUndefined();
    expect(plain.spanHash).toBeUndefined();
    expect(plain.userAdded).toBeUndefined();
  });

  it("userAdded true marks a freeform user issue", () => {
    const userIssue = AuditIssueSchema.parse({
      id: "r3",
      severity: "warn",
      dimension: "Custom",
      description: "user note",
      userAdded: true,
    });
    expect(userIssue.userAdded).toBe(true);
  });
});

describe("PM-6 fair-play audit contracts", () => {
  it("accepts fair-play as an audit module", () => {
    expect(AuditModuleSchema.parse("fair-play")).toBe("fair-play");
  });

  it("accepts auditor-fair-play as an agent name", () => {
    expect(AgentNameSchema.parse("auditor-fair-play")).toBe("auditor-fair-play");
  });
});
