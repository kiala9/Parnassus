import type {
  AuditIssue,
  ContinuityAuditEvidence,
  ContinuityAuditIssue,
  IssueMajorCategory,
} from "@muses/writing-contracts";
import { genId } from "../util/id.js";

export function defaultIssueSelection(
  issues: ReadonlyArray<AuditIssue>,
): AuditIssue[] {
  return issues.filter(
    (issue) => issue.severity === "block" || issue.severity === "warn",
  );
}

export function addUserIssue(
  text: string,
  category?: IssueMajorCategory,
): AuditIssue {
  return {
    id: genId("ui"),
    severity: "warn",
    dimension: text,
    description: text,
    userAdded: true,
    ...(category !== undefined ? { majorCategory: category } : {}),
  } as AuditIssue;
}

export function continuityIssueToAuditIssue(
  reviewId: string,
  issue: ContinuityAuditIssue,
): AuditIssue {
  const evidence = formatContinuityEvidence(issue.evidence);
  return {
    id: `ca-revise:${reviewId}:${issue.id}`,
    severity: issue.severity,
    dimension: "连续性",
    description: `${issue.title}\n${issue.description}`,
    suggestion: issue.suggestedAction,
    module: "continuity",
    majorCategory: "continuity",
    repairLevel: "continuity_patch",
    userAdded: true,
    ...(evidence !== undefined ? { evidence } : {}),
  };
}

function formatContinuityEvidence(
  evidence: ReadonlyArray<ContinuityAuditEvidence>,
): string | undefined {
  if (evidence.length === 0) return undefined;
  return evidence.map((item) => {
    const prefix = `${item.source} 第 ${item.chapter} 章`;
    return item.quote ? `${prefix}: ${item.quote}` : prefix;
  }).join("\n");
}
