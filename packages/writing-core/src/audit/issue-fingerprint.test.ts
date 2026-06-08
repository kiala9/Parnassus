import { describe, expect, it } from "vitest";
import type { AuditIssue } from "@muses/writing-contracts";
import { auditIssueFingerprint } from "./issue-fingerprint.js";

function issue(overrides: Partial<AuditIssue>): AuditIssue {
  return {
    id: "issue-1",
    severity: "warn",
    dimension: "continuity",
    description: "描述问题",
    module: "continuity",
    evidence: "角色在上一章已经离开。",
    ...overrides,
  } as AuditIssue;
}

describe("auditIssueFingerprint", () => {
  it("keeps the same fingerprint for the same finding even if the issue id changes", () => {
    const first = issue({ id: "issue-old" });
    const second = issue({ id: "issue-new" });

    expect(auditIssueFingerprint(first, 22)).toBe(auditIssueFingerprint(second, 22));
  });

  it("changes fingerprint when chapter, dimension, or evidence changes", () => {
    const base = issue({});
    const baseFp = auditIssueFingerprint(base, 22);

    expect(auditIssueFingerprint(base, 23)).not.toBe(baseFp);
    expect(auditIssueFingerprint(issue({ dimension: "pacing" }), 22)).not.toBe(baseFp);
    expect(auditIssueFingerprint(issue({ evidence: "角色仍然在现场。" }), 22)).not.toBe(baseFp);
  });

  it("falls back to description without evidence and normalizes surrounding whitespace", () => {
    const withoutEvidence = issue({
      evidence: undefined,
      description: "  角色   动机  不够清晰。  ",
      spanHash: undefined,
    });
    const normalized = issue({
      evidence: undefined,
      description: "角色 动机 不够清晰。",
      spanHash: undefined,
    });

    expect(auditIssueFingerprint(withoutEvidence, 22)).toBe(auditIssueFingerprint(normalized, 22));
  });

  it("uses spanHash when present and returns a stable hex string", () => {
    const first = issue({
      spanHash: " span-abc ",
      evidence: "evidence A",
      description: "description A",
    });
    const second = issue({
      id: "issue-other",
      spanHash: "span-abc",
      evidence: "evidence B",
      description: "description B",
    });

    const fp = auditIssueFingerprint(first, 22);
    expect(fp).toMatch(/^[0-9a-f]+$/);
    expect(fp).toHaveLength(40);
    expect(auditIssueFingerprint(first, 22)).toBe(fp);
    expect(auditIssueFingerprint(second, 22)).toBe(fp);
  });
});
