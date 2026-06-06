import { describe, it, expect } from "vitest";
import {
  runCuratorDiagnostic,
  type CuratorDiagnosticInput,
} from "./predicate-curator.js";
import type {
  ContinuityAuditReview,
  ContinuityPreflightSignal,
} from "@muses/writing-contracts";

const passReview: ContinuityAuditReview = {
  reviewId: "cr-1",
  chapterRange: { from: 1, to: 10 },
  status: "passed",
  issues: [],
  summary: "all good",
  modelTrace: {
    provider: "mock",
    model: "mock",
    promptVersion: "0.1.0",
    generatedAt: "2026-06-06T00:00:00Z",
  },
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
      predicateTable: [], // empty table — location family is not covered
    });
    expect(result.diagnostics.some((d) => d.type === "predicate_table_gap")).toBe(true);
  });

  it("detects deterministic_false_positive when CA passed but CPF flagged", () => {
    const result = runCuratorDiagnostic({
      caReview: passReview,
      cpfSignals: [someSignal],
      predicateTable: [{ family: "location", keywords: ["在"] }],
    });
    expect(
      result.diagnostics.some((d) => d.type === "deterministic_false_positive"),
    ).toBe(true);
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
      caReview: passReview,
      cpfSignals: [someSignal],
      predicateTable: [], // not covered
    });
    // Should be gap, not false positive (gap takes priority via continue)
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]!.type).toBe("predicate_table_gap");
  });
});
