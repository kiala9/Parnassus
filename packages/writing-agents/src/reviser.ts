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
import {
  BaseAgent,
  extractSection,
  extractSectionUntilRequiredEnd,
} from "./base.js";

/**
 * Seven revision modes.
 * - `auto` exists but is NOT the default — caller must opt in.
 * - `instruct` (Subproject D) is the instruction-only mode: no audit needed,
 *   caller hands the Reviser a free-form instruction string (plus optional
 *   scope) and the agent applies it directly. Distinct from the other six,
 *   which all consume an AuditIssue subset.
 */
export const REVISE_MODES = [
  "polish",
  "rewrite",
  "rework",
  "anti-detect",
  "spot-fix",
  "auto",
  "instruct",
] as const;

export type ReviseMode = (typeof REVISE_MODES)[number];

export function isReviseMode(value: unknown): value is ReviseMode {
  return typeof value === "string"
    && (REVISE_MODES as readonly string[]).includes(value);
}

/**
 * Subproject D — optional scope used by `instruct` mode. If supplied, the
 * Reviser must only modify text within `[startIndex, endIndex)` of the
 * input chapter; everything outside MUST be preserved verbatim. Indices
 * are 0-based character offsets into `chapterText`.
 */
export interface ReviserInstructScope {
  readonly startIndex: number;
  readonly endIndex: number;
}

/**
 * ReviserInput — discriminated by `mode`.
 *
 * - For the 6 audit-driven modes (polish / rewrite / rework / anti-detect /
 *   spot-fix / auto), `issues` is required and non-empty.
 * - For `instruct` (Subproject D), `instruction` is required and `issues`
 *   defaults to an empty list (caller may pass `[]` or omit entirely).
 *   `scope` is optional — when omitted, the agent edits holistically.
 */
export type ReviserInput =
  | {
      readonly mode: Exclude<ReviseMode, "instruct">;
      readonly issues: ReadonlyArray<AuditIssue>;
      readonly chapterText: string;
      readonly chapterNumber: number;
      readonly chapterTitle: string;
      readonly chapterMemo?: string;
      readonly instruction?: never;
      readonly scope?: never;
    }
  | {
      readonly mode: "instruct";
      /** The user's free-form instruction (e.g. "把这句话改冷一点"). Required. */
      readonly instruction: string;
      /** Optional character-offset scope. If absent, edit holistically. */
      readonly scope?: ReviserInstructScope;
      /** Caller may still pass an issue set for context, but it's not
       *  required and is not contract-enforced for `instruct`. */
      readonly issues?: ReadonlyArray<AuditIssue>;
      readonly chapterText: string;
      readonly chapterNumber: number;
      readonly chapterTitle: string;
      readonly chapterMemo?: string;
    };

export interface ReviserOutput {
  readonly mode: ReviseMode;
  /** Issue IDs covered by this revise pass. In the minimal output contract
   *  these are inferred from the caller-selected issue set; legacy LLM replies
   *  with FIXED_ISSUES are still parsed for compatibility. */
  readonly fixedIssueIds: ReadonlyArray<string>;
  /** Revised full chapter text. */
  readonly revisedText: string;
  /** Legacy side notes only. The current prompt tells the model not to emit them. */
  readonly notes: ReadonlyArray<string>;
  readonly rawResponse: string;
}

export class ReviserAgent extends BaseAgent<ReviserInput, ReviserOutput> {
  override readonly name: AgentName = "reviser";

  protected override get streamsText(): boolean {
    return true;
  }

  protected override buildUserMessage(input: ReviserInput): string {
    if (!isReviseMode(input.mode)) {
      throw new Error(
        `ReviserAgent: invalid or missing mode. Got ${JSON.stringify(input.mode)}; expected one of ${REVISE_MODES.join(", ")}.`,
      );
    }
    // Subproject D: `instruct` mode skips the issue-list precondition and
    // routes to a different prompt section. We keep the call shape minimal
    // here — heavy lifting (scope rendering, instruction quoting) is in
    // buildInstructUserMessage.
    if (input.mode === "instruct") {
      return this.buildInstructUserMessage(input);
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
      `只输出 === REVISED_CONTENT === 区块和最终 === REVISION_END === 哨兵。不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要或解释。`,
    );
    return lines.join("\n");
  }

  protected override buildContinuationMessage(input: ReviserInput): string {
    return [
      "上面是你上一次被中断/未完成的 Reviser 输出。请在其基础上恢复，并重新输出本阶段【完整】最终结果。",
      "",
      `mode 仍然是 caller 指定的 ${input.mode}；不要回显 mode，不要复述 issue。`,
      "",
      "必须只输出以下区块，区块名必须逐字一致：",
      "=== REVISED_CONTENT ===",
      "（完整修订后的章节正文；可以重述已经写好的部分，必须补全到结尾）",
      "",
      "=== REVISION_END ===",
      "",
      "不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要、diff、modified_content、modified text、解释、Markdown 围栏或任何额外标题。",
    ].join("\n");
  }

  private buildInstructUserMessage(
    input: Extract<ReviserInput, { mode: "instruct" }>,
  ): string {
    if (!input.instruction || input.instruction.trim().length === 0) {
      throw new Error(
        "ReviserAgent: `instruct` mode requires a non-empty `instruction` field.",
      );
    }
    const textLen = input.chapterText.length;
    if (input.scope) {
      const { startIndex, endIndex } = input.scope;
      if (
        !Number.isInteger(startIndex)
        || !Number.isInteger(endIndex)
        || startIndex < 0
        || endIndex <= startIndex
        || endIndex > textLen
      ) {
        throw new Error(
          `ReviserAgent: invalid instruct scope [${startIndex}, ${endIndex}) for chapterText length ${textLen}.`,
        );
      }
    }

    const lines: string[] = [
      `请按用户的明确指令对第 ${input.chapterNumber} 章「${input.chapterTitle}」进行定点修改。`,
      ``,
      `## 模式（caller 显式指定）`,
      `mode: instruct`,
      ``,
      `## 用户指令（原文照抄，不要改写其语义）`,
      input.instruction.trim(),
      ``,
    ];

    if (input.scope) {
      const { startIndex, endIndex } = input.scope;
      const scoped = input.chapterText.slice(startIndex, endIndex);
      lines.push(
        `## 修改范围（character offsets，仅可修改这段内）`,
        `startIndex: ${startIndex}`,
        `endIndex: ${endIndex}`,
        ``,
        `### 范围内原文（必须只改这一段，范围外字符必须逐字保留）`,
        scoped,
        ``,
      );
    } else {
      lines.push(
        `## 修改范围`,
        `（caller 未指定 scope — 允许在保持剧情/事实不变的前提下对全章做最小化修改）`,
        ``,
      );
    }

    if (input.chapterMemo) {
      lines.push(`## 章节备忘（参考，不得改写它）`, input.chapterMemo, ``);
    }

    lines.push(
      `## 原文（完整章节）`,
      input.chapterText,
      ``,
      `只输出 === REVISED_CONTENT === 区块和最终 === REVISION_END === 哨兵。不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要或解释。`,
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
    if (modeConfirmed && modeConfirmed !== input.mode) {
      // Legacy response compatibility: old prompts required MODE_CONFIRMED.
      // New prompts do not ask the model to repeat information the caller
      // already controls, but if a legacy response does repeat it, validate it.
      throw new Error(
        `ReviserAgent: mode mismatch — caller requested ${input.mode}, agent returned ${modeConfirmed || "(empty)"}`,
      );
    }

    const revisedText = extractSectionUntilRequiredEnd(
      raw,
      "REVISED_CONTENT",
      "REVISION_END",
      "ReviserAgent",
    );
    if (!revisedText) {
      throw new Error("ReviserAgent: missing REVISED_CONTENT block");
    }

    const fixed = extractSection(raw, "FIXED_ISSUES");
    const legacyFixedIssueIds = parseFixedIssues(fixed);

    // Legacy contract check: every claimed fixed-issue id must be in the input
    // set. The minimal output contract does not ask the model to claim fixes;
    // for that path, fixedIssueIds are inferred from caller selection.
    if (input.mode !== "instruct" && legacyFixedIssueIds.length > 0) {
      const allowed = new Set(input.issues.map((i) => i.id));
      for (const id of legacyFixedIssueIds) {
        if (!allowed.has(id)) {
          throw new Error(
            `ReviserAgent: agent claims to have fixed issue "${id}" which was not in the requested set`,
          );
        }
      }
    }

    const fixedIssueIds = legacyFixedIssueIds.length > 0
      ? legacyFixedIssueIds
      : inferFixedIssueIds(input);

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

function inferFixedIssueIds(input: ReviserInput): string[] {
  if (input.mode === "instruct") return [];
  return input.issues.map((issue) => issue.id);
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
    // The id may itself contain colons (continuity patches are
    // `ca-revise:<reviewId>:<issueId>`), so include ':' in the id class. The
    // greedy match backtracks to leave the final ':' as the id/description
    // separator, recovering the full colon-bearing id rather than its prefix.
    const m = line.match(/^[-*]\s*([A-Za-z0-9_:-]+)\s*:/);
    if (m && m[1]) ids.push(m[1]);
  }
  return ids;
}
