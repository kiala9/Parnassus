import { describe, expect, it } from "vitest";
import type { AuditReport } from "@muses/writing-contracts";
import {
  WORD_COUNT_ISSUE_ID,
  applyWordCountIssue,
} from "./word-count-governance.js";

const TARGET = 3000; // softMin 2550, resolve threshold ceil(2550*0.95)=2423

function report(issues: AuditReport["issues"], passed = true): AuditReport {
  return {
    reportId: "audit-x",
    generatedAt: "2026-07-04T00:00:00.000Z",
    chapter: 29,
    passed,
    issues,
    summary: "测试报告",
    generatedBy: {
      agent: { name: "auditor", version: "1" },
      promptRef: { id: "auditor", version: "1" },
      model: "mock",
      provider: "mock",
    },
  } as AuditReport;
}

const otherIssue = {
  id: "ooc-001",
  severity: "warn",
  dimension: "OOC Check",
  description: "人物口吻漂移",
} as AuditReport["issues"][number];

function textOfWords(n: number): string {
  return "夜".repeat(n);
}

describe("applyWordCountIssue", () => {
  it("short draft with no prior wc-001: prepends a block issue with exact counts", () => {
    const out = applyWordCountIssue(report([otherIssue]), textOfWords(2195), TARGET);
    expect(out.issues[0]).toMatchObject({
      id: WORD_COUNT_ISSUE_ID,
      severity: "block",
      dimension: "字数治理",
    });
    expect(out.issues[0]?.description).toContain("2195");
    expect(out.issues[0]?.description).toContain("3000");
    expect(out.issues[0]?.description).toContain("2550");
    expect(out.issues[0]?.description).toContain("不要重写整章");
    expect(out.passed).toBe(false);
    expect(out.issues[1]).toEqual(otherIssue);
  });

  it("prior wc-001 + revised text at/above the 95% tolerance: issue resolved", () => {
    const prior = applyWordCountIssue(report([otherIssue]), textOfWords(2195), TARGET);
    const out = applyWordCountIssue(prior, textOfWords(2423), TARGET);
    expect(out.issues.some((i) => i.id === WORD_COUNT_ISSUE_ID)).toBe(false);
    // passed recomputed from the remaining set (warn only → passes)
    expect(out.passed).toBe(true);
  });

  it("prior wc-001 + still below tolerance: re-injected with updated counts at index 0", () => {
    const prior = applyWordCountIssue(report([otherIssue]), textOfWords(2195), TARGET);
    const out = applyWordCountIssue(prior, textOfWords(2300), TARGET);
    expect(out.issues[0]?.id).toBe(WORD_COUNT_ISSUE_ID);
    expect(out.issues[0]?.description).toContain("2300");
    expect(out.issues.filter((i) => i.id === WORD_COUNT_ISSUE_ID)).toHaveLength(1);
    expect(out.passed).toBe(false);
  });

  it("no prior wc-001, text in the tolerance band (2423-2549): still injected (hysteresis)", () => {
    const out = applyWordCountIssue(report([otherIssue]), textOfWords(2500), TARGET);
    expect(out.issues[0]?.id).toBe(WORD_COUNT_ISSUE_ID);
  });

  it("at/above softMin with no prior wc-001: report untouched", () => {
    const original = report([otherIssue], true);
    const out = applyWordCountIssue(original, textOfWords(2550), TARGET);
    expect(out.issues).toEqual([otherIssue]);
    expect(out.passed).toBe(true);
  });

  it("block issue elsewhere keeps passed=false after wc-001 resolves", () => {
    const blockIssue = { ...otherIssue, id: "hk-001", severity: "block" as const };
    const prior = applyWordCountIssue(report([blockIssue], false), textOfWords(2195), TARGET);
    const out = applyWordCountIssue(prior, textOfWords(2600), TARGET);
    expect(out.issues.some((i) => i.id === WORD_COUNT_ISSUE_ID)).toBe(false);
    expect(out.passed).toBe(false);
  });

  it("non-positive target: identity (governance disabled)", () => {
    const original = report([otherIssue]);
    expect(applyWordCountIssue(original, textOfWords(10), 0)).toBe(original);
  });
});
