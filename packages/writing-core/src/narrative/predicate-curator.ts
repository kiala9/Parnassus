import type {
  ContinuityAuditIssue,
  ContinuityAuditReview,
  ContinuityPreflightSignal,
} from "@muses/writing-contracts";

/** CA pass alone is non-authoritative for disproving CPF (spec §4/§5). */
const FALSE_POSITIVE_CONFIDENCE = 0.35;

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

    // deterministic_false_positive: only when CA produced findings we can compare,
    // none relate to this signal on subject/family/scope, and the signal sits in
    // the reviewed chapter range. CA pass alone must not imply CPF was wrong.
    if (
      input.caReview.status === "passed" &&
      input.caReview.issues.length > 0 &&
      signalOverlapsReviewScope(signal, input.caReview) &&
      !input.caReview.issues.some((issue) => isCaIssueRelatedToSignal(issue, signal))
    ) {
      diagnostics.push({
        type: "deterministic_false_positive",
        description: `CPF signal "${signal.kind}" for "${signal.subject}" had no related CA finding in scope (CA passed; non-authoritative)`,
        signalId: signal.id,
        confidence: FALSE_POSITIVE_CONFIDENCE,
      });
    }
  }

  return { diagnostics };
}

function signalOverlapsReviewScope(
  signal: ContinuityPreflightSignal,
  review: ContinuityAuditReview,
): boolean {
  const { from, to } = review.chapterRange;
  return signal.chapters.some((chapter) => chapter >= from && chapter <= to);
}

function isCaIssueRelatedToSignal(
  issue: ContinuityAuditIssue,
  signal: ContinuityPreflightSignal,
): boolean {
  if (!signalOverlapsIssueScope(signal, issue)) return false;
  if (!subjectsAlign(issue, signal.subject)) return false;
  return familiesAlign(issue, signal);
}

function signalOverlapsIssueScope(
  signal: ContinuityPreflightSignal,
  issue: ContinuityAuditIssue,
): boolean {
  if (issue.evidence.length === 0) {
    return signal.chapters.length === 0;
  }
  const issueChapters = issue.evidence.map((e) => e.chapter);
  return signal.chapters.some((ch) => issueChapters.includes(ch));
}

function subjectsAlign(issue: ContinuityAuditIssue, subject: string): boolean {
  if (subject.length === 0) return false;
  const haystack = `${issue.title}\n${issue.description}`;
  return haystack.includes(subject);
}

function familiesAlign(
  issue: ContinuityAuditIssue,
  signal: ContinuityPreflightSignal,
): boolean {
  if (issue.kind === signal.kind) return true;
  return predicateFamiliesForIssueKind(issue.kind).includes(signal.predicateFamily);
}

function predicateFamiliesForIssueKind(kind: ContinuityAuditIssue["kind"]): string[] {
  switch (kind) {
    case "missing_transition":
    case "hook_debt":
      return ["location", "transition"];
    case "timeline_drift":
      return ["transition", "location"];
    case "knowledge_boundary":
      return ["knowledge_state"];
    default:
      return [];
  }
}
