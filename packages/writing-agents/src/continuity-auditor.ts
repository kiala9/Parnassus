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
  type ContinuityAuditFailureClass,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type ContinuityPreflightSignal,
} from "@muses/writing-contracts";
import { genId, nowIso, type AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";

/** Stamped into every review's modelTrace; matches auditor-consistency.md. */
export const CONTINUITY_AUDITOR_PROMPT_VERSION = "0.1.0";

/**
 * Bounded long-range packet (spec §9). Ship 3 assembles this from RuntimeState
 * + attention recall + deterministic preflight; Ship 2 only renders + parses.
 */
export interface ContinuityAuditorInput {
  readonly chapterRange: { readonly from: number; readonly to: number };
  readonly summaries: ReadonlyArray<{ readonly chapter: number; readonly text: string }>;
  /** Pre-rendered bounded truth slice (current + recent). */
  readonly truthExcerpt: string;
  /** Attention-recalled long-range facts relevant to active characters/hooks. */
  readonly recalledFacts: ReadonlyArray<{ readonly chapter: number; readonly text: string }>;
  readonly bookRules: string;
  readonly priorUnresolvedIssues: ReadonlyArray<ContinuityAuditIssue>;
  /** Deterministic preflight signals — AUXILIARY evidence only, not authority. */
  readonly preflightSignals: ReadonlyArray<ContinuityPreflightSignal>;
}

/** Thrown by parseResponse so the Ship 3 gate can record a fail-closed entry. */
export class ContinuityAuditError extends Error {
  readonly failureClass: ContinuityAuditFailureClass;
  constructor(failureClass: ContinuityAuditFailureClass, message: string) {
    super(message);
    this.name = "ContinuityAuditError";
    this.failureClass = failureClass;
  }
}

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
      `只输出 JSON：{ "status": "passed"|"blocked", "issues": [...], "summary": "..." }。issue.kind 必须取自既定 8 类；不要 Markdown、不要解释。`,
    );
    lines.push("");

    lines.push(`## 区间章节梗概`);
    if (input.summaries.length === 0) lines.push("(无)");
    for (const s of input.summaries) lines.push(`- 第 ${s.chapter} 章：${s.text}`);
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

    lines.push(`## 确定性预检信号（仅作参考的辅助证据，无判定权）`);
    if (input.preflightSignals.length === 0) {
      lines.push("(无)");
    } else {
      for (const s of input.preflightSignals) {
        lines.push(
          `- [${s.severity}/${s.kind}] 主体「${s.subject}」谓词族 ${s.predicateFamily}，章节 ${s.chapters.join("/")}${s.explanation ? `：${s.explanation}` : ""}`,
        );
      }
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
      // dropped (unlike the loose ordinary auditor).
      const parsed = ContinuityAuditIssueSchema.safeParse(item);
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

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
