import { describe, it, expect } from "vitest";
import { AuditIssueSchema } from "./audit.js";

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
