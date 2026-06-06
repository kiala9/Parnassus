import type { AuditIssue, RepairLevel } from "@muses/writing-contracts";

export function classifyRepairLevel(issue: AuditIssue): RepairLevel {
  // Trust existing classification if provided
  if (issue.repairLevel) return issue.repairLevel;

  // block + continuity → replan_required
  if (
    issue.severity === "block" &&
    (issue.module === "continuity" || issue.dimension === "continuity")
  ) {
    return "replan_required";
  }

  // continuity module with transition/bridge gap → continuity_patch
  if (issue.module === "continuity" || issue.dimension === "continuity") {
    return "continuity_patch";
  }

  // Default: textual_patch
  return "textual_patch";
}
