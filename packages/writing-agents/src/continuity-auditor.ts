/**
 * ContinuityAuditorAgent (p7-2-ad Ship 2) — the LLM-driven Continuity Audit
 * Gate model (`auditor-consistency`). Separate from the ordinary auditor
 * bundle: it reviews long-range continuity over a bounded packet and owns the
 * periodic blocking safety gate.
 *
 * Fail-closed (spec §8): no corrective LLM retry (maxSelfRepairs = 0); invalid
 * JSON / schema-violating issues / empty review all throw a ContinuityAuditError
 * carrying the failureClass the Ship 3 gate records. The model returns only
 * `{ status, issues, summary }`; the agent stamps reviewId / chapterRange /
 * modelTrace and DERIVES status from the issue set (never trusts the label).
 */

import {
  ContinuityAuditIssueSchema,
  ContinuityAuditReviewSchema,
  type AgentName,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type ContinuityAuditorInput,
} from "@muses/writing-contracts";
import {
  ContinuityAuditError,
  genId,
  nowIso,
  type AgentContext,
} from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";

/** Stamped into every review's modelTrace; matches auditor-consistency.md. */
export const CONTINUITY_AUDITOR_PROMPT_VERSION = "0.1.0";

// ContinuityAuditError lives in writing-core (the gate catches it); re-export
// so existing importers of this module keep working.
export { ContinuityAuditError };
export type { ContinuityAuditorInput };

export class ContinuityAuditorAgent
  extends BaseAgent<ContinuityAuditorInput, ContinuityAuditReview>
{
  override readonly name: AgentName = "auditor-consistency";

  /** Fail-closed: never make a corrective LLM reply on a bad parse (spec §8). */
  protected override get maxSelfRepairs(): number {
    return 0;
  }

  protected override buildUserMessage(input: ContinuityAuditorInput): string {
    const lines: string[] = [];
    lines.push(
      `请对第 ${input.chapterRange.from}–${input.chapterRange.to} 章区间做长程连续性审查（连续性审计门 / continuity audit gate）。`,
    );
    lines.push(
      `只输出 JSON：{ "status": "passed"|"blocked", "issues": [...], "summary": "..." }。issue.kind 必须取自既定 7 类；不要 Markdown、不要解释。`,
    );
    lines.push("");

    lines.push(`## 区间章节梗概`);
    if (input.summaries.length === 0) lines.push("(无)");
    for (const s of input.summaries) {
      if (s.kind === "consolidated" && s.coversRange) {
        // Volume-consolidated summary: label the covered RANGE, not one chapter,
        // so the model doesn't read a multi-chapter digest as a single chapter's
        // synopsis and (correctly) flag a false single-chapter timeline drift.
        lines.push(
          `- 第 ${s.coversRange.start}-${s.coversRange.end} 章（卷合并摘要）：${s.text}`,
        );
      } else {
        lines.push(`- 第 ${s.chapter} 章：${s.text}`);
      }
    }
    if (input.summaries.some((s) => s.kind === "consolidated" && s.coversRange)) {
      lines.push(
        `注：「卷合并摘要」覆盖一段章节区间、不定位单章事件，不得据其判定单章时间线漂移。`,
      );
    }
    lines.push("");

    lines.push(`## 当前真相切片（current + recent）`);
    lines.push(input.truthExcerpt || "(无)");
    lines.push("");

    lines.push(`## 注意力召回的长程事实`);
    if (input.recalledFacts.length === 0) lines.push("(无)");
    for (const f of input.recalledFacts) lines.push(`- 第 ${f.chapter} 章：${f.text}`);
    lines.push("");

    lines.push(`## book_rules（节选）`);
    lines.push(input.bookRules || "(无)");
    lines.push("");

    if (input.priorUnresolvedIssues.length > 0) {
      lines.push(`## 历史未结连续性问题`);
      for (const i of input.priorUnresolvedIssues) {
        lines.push(`- [${i.severity}/${i.kind}] ${i.title}：${i.description}`);
      }
      lines.push("");
    }

    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ContinuityAuditorInput,
    ctx: AgentContext,
  ): ContinuityAuditReview {
    let obj: unknown;
    try {
      obj = extractJsonObject(raw);
    } catch (e) {
      throw new ContinuityAuditError(
        "invalid_json",
        `auditor-consistency: response is not valid JSON: ${msg(e)}`,
      );
    }
    if (typeof obj !== "object" || obj === null) {
      throw new ContinuityAuditError(
        "invalid_json",
        "auditor-consistency: response is not a JSON object",
      );
    }
    const o = obj as Record<string, unknown>;

    if (o.issues !== undefined && !Array.isArray(o.issues)) {
      throw new ContinuityAuditError(
        "parse_error",
        "auditor-consistency: `issues` must be an array",
      );
    }
    const rawIssues = Array.isArray(o.issues) ? o.issues : [];
    const issues: ContinuityAuditIssue[] = [];
    for (const item of rawIssues) {
      // Strict: a malformed issue is a fail-closed parse_error, NOT silently
      // dropped (unlike the loose ordinary auditor). Evidence rows are the
      // exception: models sometimes emit `chapter: null`; drop only those
      // rows so a valid blocking issue is not lost to display-only metadata.
      const parsed = ContinuityAuditIssueSchema.safeParse(
        sanitizeContinuityIssueRaw(item, input.chapterRange),
      );
      if (!parsed.success) {
        throw new ContinuityAuditError(
          "parse_error",
          `auditor-consistency: invalid issue — ${parsed.error.message}`,
        );
      }
      issues.push(parsed.data);
    }

    const summary = typeof o.summary === "string" ? o.summary : "";
    if (issues.length === 0 && summary.trim() === "") {
      throw new ContinuityAuditError(
        "empty_review",
        "auditor-consistency: empty/non-actionable review (no issues, no summary)",
      );
    }

    // Derive status from the issue set — never trust the model's label.
    const status: ContinuityAuditReview["status"] = issues.some(
      (i) => i.severity === "block" || i.severity === "warn",
    )
      ? "blocked"
      : "passed";

    const review = {
      reviewId: genId("car"),
      chapterRange: input.chapterRange,
      status,
      issues,
      summary,
      modelTrace: {
        provider: ctx.route.provider,
        model: ctx.route.model,
        promptVersion: CONTINUITY_AUDITOR_PROMPT_VERSION,
        generatedAt: nowIso(),
      },
      acceptances: [],
    };

    const validated = ContinuityAuditReviewSchema.safeParse(review);
    if (!validated.success) {
      throw new ContinuityAuditError(
        "parse_error",
        `auditor-consistency: assembled review failed validation — ${validated.error.message}`,
      );
    }
    return validated.data;
  }
}

function sanitizeContinuityIssueRaw(
  item: unknown,
  _chapterRange: ContinuityAuditorInput["chapterRange"],
): unknown {
  if (typeof item !== "object" || item === null) return item;
  const issue = item as Record<string, unknown>;
  if (!Array.isArray(issue.evidence)) return item;
  const evidence = issue.evidence
    .map(sanitizeContinuityEvidenceRaw)
    .filter((value): value is Record<string, unknown> => value !== undefined);
  return { ...issue, evidence };
}

function sanitizeContinuityEvidenceRaw(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const evidence = value as Record<string, unknown>;
  const chapter = evidence.chapter;
  if (typeof chapter === "number" && Number.isInteger(chapter) && chapter >= 0) {
    return evidence;
  }
  if (typeof chapter === "string" && /^\d+$/u.test(chapter.trim())) {
    return { ...evidence, chapter: Number(chapter) };
  }
  return undefined;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
