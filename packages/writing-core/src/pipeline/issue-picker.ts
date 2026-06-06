import type { AuditIssue, IssueMajorCategory } from "@muses/writing-contracts";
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
