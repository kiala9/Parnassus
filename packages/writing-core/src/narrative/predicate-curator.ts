import type {
  ContinuityAuditReview,
  ContinuityPreflightSignal,
} from "@muses/writing-contracts";

export const CURATOR_DIAGNOSTIC_TYPES = [
  "predicate_table_gap",
  "deterministic_false_positive",
  "story_issue_not_table_gap",
  "intentional_retcon",
  "auditor_prompt_weakness",
] as const;
export type CuratorDiagnosticType = (typeof CURATOR_DIAGNOSTIC_TYPES)[number];

export interface CuratorDiagnostic {
  readonly type: CuratorDiagnosticType;
  readonly description: string;
  readonly signalId?: string;
  readonly issueId?: string;
  readonly confidence: number;
}

export interface CuratorDiagnosticInput {
  readonly caReview: ContinuityAuditReview;
  readonly cpfSignals: ReadonlyArray<ContinuityPreflightSignal>;
  readonly predicateTable: ReadonlyArray<{
    readonly family: string;
    readonly keywords: ReadonlyArray<string>;
  }>;
}

export interface CuratorDiagnosticResult {
  readonly diagnostics: ReadonlyArray<CuratorDiagnostic>;
}

/**
 * Deterministic Predicate Curator diagnostic stub (P7-3 Task 3.4).
 *
 * NOT a gate — never blocks chapter progression. Diagnoses predicate table
 * gaps and deterministic false positives by comparing CPF signals against the
 * predicate table and CA review. Full LLM-driven implementation is future work.
 *
 * Diagnostic priority: predicate_table_gap takes precedence over
 * deterministic_false_positive for uncovered families (via early continue).
 */
export function runCuratorDiagnostic(
  input: CuratorDiagnosticInput,
): CuratorDiagnosticResult {
  const diagnostics: CuratorDiagnostic[] = [];

  const tableFamilies = new Set(input.predicateTable.map((t) => t.family));

  for (const signal of input.cpfSignals) {
    // predicate_table_gap: signal's predicateFamily not in the predicate table
    if (!tableFamilies.has(signal.predicateFamily)) {
      diagnostics.push({
        type: "predicate_table_gap",
        description: `Predicate family "${signal.predicateFamily}" is not covered by the predicate table`,
        signalId: signal.id,
        confidence: 0.8,
      });
      continue;
    }

    // deterministic_false_positive: CPF flagged but CA passed and found no related issue
    if (input.caReview.status === "passed") {
      diagnostics.push({
        type: "deterministic_false_positive",
        description: `CPF signal "${signal.kind}" for "${signal.subject}" was not confirmed by CA (passed)`,
        signalId: signal.id,
        confidence: 0.6,
      });
    }
  }

  return { diagnostics };
}
