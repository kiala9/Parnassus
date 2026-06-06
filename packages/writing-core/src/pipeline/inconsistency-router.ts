import type { AuditIssue, RepairLevel } from "@muses/writing-contracts";

export function classifyRepairLevel(issue: AuditIssue): RepairLevel {
  // Trust existing classification if provided
  if (issue.repairLevel) return issue.repairLevel;

  if (issue.replanTrigger) return "replan_required";

  if (
    issue.module === "structural"
    || issue.dimension === "structural"
    || issue.majorCategory === "structural"
  ) {
    return "replan_required";
  }

  // block + continuity or structural → replan_required
  if (
    issue.severity === "block" &&
    (issue.module === "continuity"
      || issue.dimension === "continuity"
      || issue.majorCategory === "continuity")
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
