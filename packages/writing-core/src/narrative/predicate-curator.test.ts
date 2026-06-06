import { describe, it, expect } from "vitest";
import {
  runCuratorDiagnostic,
  type CuratorDiagnosticInput,
} from "./predicate-curator.js";
import type {
  ContinuityAuditIssue,
  ContinuityAuditReview,
  ContinuityPreflightSignal,
} from "@muses/writing-contracts";

const trace = {
  provider: "mock",
  model: "mock",
  promptVersion: "0.1.0",
  generatedAt: "2026-06-06T00:00:00Z",
};

const passReview: ContinuityAuditReview = {
  reviewId: "cr-1",
  chapterRange: { from: 1, to: 10 },
  status: "passed",
  issues: [],
  summary: "all good",
  modelTrace: trace,
  acceptances: [],
};

const someSignal: ContinuityPreflightSignal = {
  id: "sig-1",
  kind: "missing_transition",
  severity: "warn",
  subject: "张三",
  predicateFamily: "location",
  chapters: [5, 6],
};

function infoIssue(
  id: string,
  chapter: number,
  subject: string,
): ContinuityAuditIssue {
  return {
    id,
    severity: "info",
    kind: "missing_transition",
    title: `${subject} 地点切换`,
    description: `第${chapter}章 ${subject} 的转场信息`,
    evidence: [{ chapter, source: "chapter", quote: `第${chapter}章` }],
    suggestedAction: "Review transition.",
  };
}

function reviewWithIssues(
  issues: ContinuityAuditIssue[],
  status: "passed" | "blocked" = "passed",
): ContinuityAuditReview {
  return {
    ...passReview,
    issues,
    status,
    summary: status === "passed" ? "passed with notes" : "blocked",
  };
}

describe("runCuratorDiagnostic", () => {
  it("produces diagnostics from CA review + CPF signals", () => {
    const result = runCuratorDiagnostic({
      caReview: passReview,
      cpfSignals: [someSignal],
      predicateTable: [{ family: "location", keywords: ["在", "到"] }],
    });
    expect(result.diagnostics).toBeDefined();
    expect(Array.isArray(result.diagnostics)).toBe(true);
  });

  it("detects predicate_table_gap when family missing from table", () => {
    const result = runCuratorDiagnostic({
      caReview: passReview,
      cpfSignals: [someSignal],
      predicateTable: [],
    });
    expect(result.diagnostics.some((d) => d.type === "predicate_table_gap")).toBe(true);
  });

  it("does not treat CA pass with no findings as deterministic_false_positive", () => {
    const result = runCuratorDiagnostic({
      caReview: passReview,
      cpfSignals: [someSignal],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    expect(
      result.diagnostics.some((d) => d.type === "deterministic_false_positive"),
    ).toBe(false);
  });

  it("skips false_positive when a related CA info finding covers subject/family/scope", () => {
    const result = runCuratorDiagnostic({
      caReview: reviewWithIssues([infoIssue("ci-related", 5, "张三")]),
      cpfSignals: [someSignal],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    expect(
      result.diagnostics.some((d) => d.type === "deterministic_false_positive"),
    ).toBe(false);
  });

  it("emits qualified false_positive when CA passed with unrelated info findings in scope", () => {
    const result = runCuratorDiagnostic({
      caReview: reviewWithIssues([infoIssue("ci-other", 7, "李四")]),
      cpfSignals: [someSignal],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    const diagnosis = result.diagnostics.find(
      (d) => d.type === "deterministic_false_positive",
    );
    expect(diagnosis).toMatchObject({
      signalId: "sig-1",
      confidence: 0.35,
    });
  });

  it("does not diagnose false_positive when signal chapters fall outside CA review range", () => {
    const result = runCuratorDiagnostic({
      caReview: reviewWithIssues([infoIssue("ci-other", 7, "李四")]),
      cpfSignals: [{ ...someSignal, chapters: [20, 21] }],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    expect(
      result.diagnostics.some((d) => d.type === "deterministic_false_positive"),
    ).toBe(false);
  });

  it("produces no diagnostics when no CPF signals", () => {
    const result = runCuratorDiagnostic({
      caReview: passReview,
      cpfSignals: [],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    expect(result.diagnostics).toHaveLength(0);
  });

  it("prefers predicate_table_gap over false_positive for uncovered families", () => {
    const result = runCuratorDiagnostic({
      caReview: reviewWithIssues([infoIssue("ci-other", 7, "李四")]),
      cpfSignals: [someSignal],
      predicateTable: [],
    });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]!.type).toBe("predicate_table_gap");
  });
});
