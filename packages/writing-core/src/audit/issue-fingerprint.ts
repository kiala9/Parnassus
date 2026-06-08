import { createHash } from "node:crypto";
import type { AuditIssue } from "@muses/writing-contracts";

/**
 * Deterministic content fingerprint for persisted audit resolution state.
 * Stable across re-audits where LLM-generated issue ids change.
 */
export function auditIssueFingerprint(
  issue: Pick<AuditIssue, "module" | "dimension" | "evidence" | "description" | "spanHash">,
  chapter: number,
): string {
  const norm = (value: string | undefined): string =>
    (value ?? "").trim().replace(/\s+/g, " ");

  const anchorText = issue.spanHash?.trim() || norm(issue.evidence) || norm(issue.description);
  const key = [chapter, issue.module ?? "", norm(issue.dimension), anchorText].join("\0");
  return createHash("sha1").update(key, "utf8").digest("hex");
}
