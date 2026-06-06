import { describe, it, expect } from "vitest";
import { defaultIssueSelection, addUserIssue } from "./issue-picker.js";
import type { AuditIssue } from "@muses/writing-contracts";

function makeIssue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: "ai-1",
    severity: "warn",
    dimension: "test dimension",
    description: "test description",
    ...overrides,
  } as AuditIssue;
}

describe("defaultIssueSelection", () => {
  it("selects block and warn by default, not info", () => {
    const issues = [
      makeIssue({ id: "a1", severity: "block" }),
      makeIssue({ id: "a2", severity: "warn" }),
      makeIssue({ id: "a3", severity: "info" }),
    ];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(2);
    expect(selected.every((i) => i.severity !== "info")).toBe(true);
  });

  it("returns empty array when no block/warn issues", () => {
    const issues = [makeIssue({ id: "a1", severity: "info" })];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(0);
  });

  it("includes all block and warn issues", () => {
    const issues = [
      makeIssue({ id: "a1", severity: "block" }),
      makeIssue({ id: "a2", severity: "block" }),
      makeIssue({ id: "a3", severity: "warn" }),
    ];
    const selected = defaultIssueSelection(issues);
    expect(selected).toHaveLength(3);
  });
});

describe("addUserIssue", () => {
  it("creates a user_added issue with userAdded flag", () => {
    const issue = addUserIssue("Something looks off", "prose_surface");
    expect(issue.userAdded).toBe(true);
    expect(issue.dimension).toBe("Something looks off");
    expect(issue.majorCategory).toBe("prose_surface");
  });

  it("creates issue without majorCategory when not provided", () => {
    const issue = addUserIssue("Fix this");
    expect(issue.userAdded).toBe(true);
    expect(issue.majorCategory).toBeUndefined();
  });

  it("generates unique ids", () => {
    const a = addUserIssue("A");
    const b = addUserIssue("B");
    expect(a.id).not.toBe(b.id);
  });
});
