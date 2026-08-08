/**
 * Word-count governance (chapter-end/self-repair overhaul spec §B/§C).
 *
 * The writer accepts merely-short drafts (>= hardMin, < softMin) instead of
 * burning a blocking full-chapter rewrite; the shortfall is handled inside
 * the audit→revise loop as a deterministic, pipeline-injected first-priority
 * issue. This module is the single authority for that issue: the pipeline
 * re-applies it to every fresh audit report (first audit, targeted 核销
 * synthesis, scoped/full re-audit), so helpers like synthesizeTargetedAudit
 * (which drops evidence-less issues "on trust") and mergeScopedReaudit
 * (which carries module-less issues conservatively) need no special cases —
 * whatever they did to wc-001 is overwritten from the actual count here.
 *
 * Validity and actionability share the exact pinned minimum: wc-001 remains
 * present until the draft reaches minAcceptable. UI hysteresis must never
 * erase the only deterministic repair task while LENGTH_FAIL is current.
 */
import type { AuditIssue, AuditReport } from "@muses/writing-contracts";
import { countLength, createDefaultLengthContract } from "./length-contract.js";

export const WORD_COUNT_ISSUE_ID = "wc-001";

export function applyWordCountIssue(
  report: AuditReport,
  chapterText: string,
  targetWords: number,
): AuditReport {
  if (!(typeof targetWords === "number" && targetWords > 0)) return report;

  const contract = createDefaultLengthContract(targetWords);
  const softMin = contract.minAcceptable;
  const wordCount = countLength(chapterText, contract);
  const hadIssue = report.issues.some((i) => i.id === WORD_COUNT_ISSUE_ID);

  if (!hadIssue && wordCount >= softMin) return report;

  const rest = report.issues.filter((i) => i.id !== WORD_COUNT_ISSUE_ID);
  const issues =
    wordCount >= softMin
      ? rest
      : [wordCountIssue(wordCount, targetWords, softMin), ...rest];

  return {
    ...report,
    issues,
    passed: !issues.some((i) => i.severity === "block"),
  };
}

function wordCountIssue(
  wordCount: number,
  targetWords: number,
  softMin: number,
): AuditIssue {
  return {
    id: WORD_COUNT_ISSUE_ID,
    severity: "block",
    dimension: "字数治理",
    description:
      `本章正文 ${wordCount} 字，目标 ${targetWords} 字（下限 ${softMin}），` +
      `还差 ${softMin - wordCount} 字。请以增量补写的方式在情节自然处扩写——` +
      `自行选择插入点或扩写既有场景，不要重写整章，不要在章尾钩子之后追加内容。`,
    suggestion: "优先扩写画面/对话/心理层次薄的段落；一处或多处均可。",
  };
}
