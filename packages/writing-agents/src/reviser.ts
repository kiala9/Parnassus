/**
 * ReviserAgent — 6-mode chapter revision, explicit-invoke only.
 *
 * Plan §3.5: "Reviser 6 mode 全部显式化，独立可调". Each call MUST carry
 * an explicit mode and an explicit issue list. The agent refuses to run
 * if either is missing. The agent also never touches state/hooks/summaries —
 * those are re-derived by Extractor/Reconciler on the revised draft.
 */

import type { AgentName, AuditIssue, Severity } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractSection } from "./base.js";

/** Six revision modes. `auto` exists but is NOT the default — caller must opt in. */
export const REVISE_MODES = [
  "polish",
  "rewrite",
  "rework",
  "anti-detect",
  "spot-fix",
  "auto",
] as const;

export type ReviseMode = (typeof REVISE_MODES)[number];

export function isReviseMode(value: unknown): value is ReviseMode {
  return typeof value === "string"
    && (REVISE_MODES as readonly string[]).includes(value);
}

export interface ReviserInput {
  /** Required. No default. Caller must pick one of the 6 modes. */
  readonly mode: ReviseMode;
  /** Issues the caller wants the agent to address. May be a strict subset
   *  of the full AuditReport — Reviser MUST NOT touch anything else. */
  readonly issues: ReadonlyArray<AuditIssue>;
  /** The current chapter draft to revise. */
  readonly chapterText: string;
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  /** Optional. If passed, included verbatim into the user message. */
  readonly chapterMemo?: string;
}

export interface ReviserOutput {
  readonly mode: ReviseMode;
  /** Issue IDs the agent claims it fixed. Caller should cross-check against
   *  the input issue set; anything outside is a contract violation. */
  readonly fixedIssueIds: ReadonlyArray<string>;
  /** Revised full chapter text. */
  readonly revisedText: string;
  /** Side notes the agent surfaced WITHOUT modifying prose. */
  readonly notes: ReadonlyArray<string>;
  readonly rawResponse: string;
}

export class ReviserAgent extends BaseAgent<ReviserInput, ReviserOutput> {
  override readonly name: AgentName = "reviser";

  protected override buildUserMessage(input: ReviserInput): string {
    if (!isReviseMode(input.mode)) {
      throw new Error(
        `ReviserAgent: invalid or missing mode. Got ${JSON.stringify(input.mode)}; expected one of ${REVISE_MODES.join(", ")}.`,
      );
    }
    if (input.issues.length === 0) {
      throw new Error(
        "ReviserAgent: empty issues list. Reviser must not run without an explicit issue selection.",
      );
    }

    const lines: string[] = [
      `请改写第 ${input.chapterNumber} 章「${input.chapterTitle}」。`,
      ``,
      `## 模式（caller 显式指定）`,
      `mode: ${input.mode}`,
      ``,
      `## 待处理 issue 子集（**只处理这些，不许扩展**）`,
      formatIssues(input.issues),
    ];

    if (input.chapterMemo) {
      lines.push(``, `## 章节备忘（参考，不得改写它）`, input.chapterMemo);
    }

    lines.push(
      ``,
      `## 原文`,
      input.chapterText,
      ``,
      `按 prompt 指定的四个 === 区块输出。**只输出指定区块**。`,
    );
    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ReviserInput,
    _ctx: AgentContext,
  ): ReviserOutput {
    const modeConfirmed = extractSection(raw, "MODE_CONFIRMED").trim();
    if (modeConfirmed.startsWith("REFUSED")) {
      throw new Error(`ReviserAgent refused: ${modeConfirmed}`);
    }
    if (modeConfirmed !== input.mode) {
      // No silent fallback — the model is changing modes on us.
      throw new Error(
        `ReviserAgent: mode mismatch — caller requested ${input.mode}, agent returned ${modeConfirmed || "(empty)"}`,
      );
    }

    const revisedText = extractSection(raw, "REVISED_CONTENT");
    if (!revisedText) {
      throw new Error("ReviserAgent: missing REVISED_CONTENT block");
    }

    const fixed = extractSection(raw, "FIXED_ISSUES");
    const fixedIssueIds = parseFixedIssues(fixed);

    // Contract check: every claimed fixed-issue id must be in the input set.
    const allowed = new Set(input.issues.map((i) => i.id));
    for (const id of fixedIssueIds) {
      if (!allowed.has(id)) {
        throw new Error(
          `ReviserAgent: agent claims to have fixed issue "${id}" which was not in the requested set`,
        );
      }
    }

    const notesRaw = extractSection(raw, "NOTES");
    const notes = notesRaw
      .split("\n")
      .map((line) => line.replace(/^[-*]\s+/, "").trim())
      .filter(Boolean);

    return {
      mode: input.mode,
      fixedIssueIds,
      revisedText,
      notes,
      rawResponse: raw,
    };
  }
}

function formatIssues(issues: ReadonlyArray<AuditIssue>): string {
  return issues
    .map((i) => {
      const suggestion = i.suggestion ? `\n  建议: ${i.suggestion}` : "";
      const evidence = i.evidence ? `\n  证据: ${i.evidence}` : "";
      return `- [${i.id}] [${severityLabel(i.severity)}] ${i.dimension}: ${i.description}${suggestion}${evidence}`;
    })
    .join("\n");
}

function severityLabel(s: Severity): string {
  return s; // already block/warn/info
}

function parseFixedIssues(block: string): string[] {
  if (!block) return [];
  const ids: string[] = [];
  for (const line of block.split("\n")) {
    const m = line.match(/^[-*]\s*([A-Za-z0-9_-]+)\s*:/);
    if (m && m[1]) ids.push(m[1]);
  }
  return ids;
}
