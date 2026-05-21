/**
 * AuditorAgent — three-tier severity audit, read-only.
 *
 * Output is AuditReport. Block-severity issues require Writer re-emit
 * (per plan §3.3). Auditor never patches or applies — it only reports.
 */

import {
  AuditIssueSchema,
  type AgentName,
  type AuditReport,
  type RuntimeState,
} from "@muses/writing-contracts";
import { genId, nowIso } from "@muses/writing-core";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";

export interface AuditorInput {
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly chapterText: string;
  readonly memo: string;
  readonly currentTruth: RuntimeState;
}

export class AuditorAgent extends BaseAgent<AuditorInput, AuditReport> {
  override readonly name: AgentName = "auditor";

  protected override buildUserMessage(input: AuditorInput): string {
    return [
      `请审查第 ${input.chapterNumber} 章「${input.chapterTitle}」。`,
      ``,
      `严格按 prompt 指定的 JSON 格式输出。**你只产 issue 列表，不动正文。**`,
      ``,
      `## 章节备忘（用于 memo 偏离检测）`,
      input.memo,
      ``,
      `## 当前 truth 概览`,
      `- 角色：${input.currentTruth.characters.map((c) => c.name).join("、") || "(无)"}`,
      `- 活跃伏笔 ID：${input.currentTruth.hooks
        .filter((h) => h.status !== "resolved" && h.status !== "deferred")
        .map((h) => h.id)
        .join(", ") || "(无)"}`,
      ``,
      `## 待审章节正文`,
      input.chapterText,
    ].join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: AuditorInput,
    ctx: AgentContext,
  ): AuditReport {
    const parsed = extractJsonObject(raw) as {
      passed?: unknown;
      overall_score?: unknown;
      issues?: unknown;
      summary?: unknown;
    };
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("AuditorAgent: response is not a JSON object");
    }

    const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
    const issues = rawIssues
      .map((i) => AuditIssueSchema.safeParse(i))
      .filter((r) => r.success)
      .map((r) => r.data);

    const blockingExists = issues.some((i) => i.severity === "block");
    const passed = typeof parsed.passed === "boolean"
      ? parsed.passed
      : !blockingExists;
    const summary = typeof parsed.summary === "string"
      ? parsed.summary
      : passed ? "audit passed" : "issues found";

    const scoreRaw = parsed.overall_score;
    const overallScore = typeof scoreRaw === "number" && Number.isFinite(scoreRaw)
      ? Math.round(Math.max(0, Math.min(100, scoreRaw)))
      : undefined;

    const report: AuditReport = {
      reportId: genId("rep"),
      generatedAt: nowIso(),
      chapter: input.chapterNumber,
      passed,
      issues,
      summary,
      generatedBy: {
        agent: { name: this.name, version: "0.0.1" },
        promptRef: {
          agent: this.name,
          version: this.promptVersion,
          language: this.language,
          domain: this.domain,
        },
        model: ctx.route.model,
        provider: ctx.route.provider,
      },
      ...(overallScore !== undefined ? { overallScore } : {}),
    };

    return report;
  }
}
