/**
 * ReviserAgent — 6-mode chapter revision, explicit-invoke only.
 *
 * Plan §3.5: "Reviser 6 mode 全部显式化，独立可调". Each call MUST carry
 * an explicit mode and an explicit issue list. The agent refuses to run
 * if either is missing. The agent also never touches state/hooks/summaries —
 * those are re-derived by Extractor/Reconciler on the revised draft.
 */

import type {
  AgentName,
  AuditIssue,
  ContinuityPatchGuardResult,
  FeedDogMemo,
  Severity,
} from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
  FormalReviserInvocationHandleV0,
  RuntimeOwnedReviserVerifierCapabilityV0,
} from "@muses/writing-core";
import {
  canonicalJsonStringify,
  resolvedRouteFromFrozenTokenV0,
  verifyRuntimeOwnedReviserContextV0,
} from "@muses/writing-core";
import {
  BaseAgent,
  extractSection,
  extractSectionUntilRequiredEnd,
} from "./base.js";
import {
  evaluateContinuityPatchGuard,
  locateContinuityPatchWindows,
} from "./continuity-patch-guard.js";
import {
  runReviserToolLoop,
  type ReviserToolLoopOutcome,
} from "./reviser-tool-loop.js";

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
      readonly tasteSpec?: string;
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
      readonly tasteSpec?: string;
    };

export interface FormalReviserInputV0 {
  readonly formalReviserContext: FormalReviserInvocationHandleV0;
}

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
  readonly continuityPatchGuard?: ContinuityPatchGuardResult;
  /** Ship 4: present only on the edit-tool loop path. The pipeline reads
   *  this (plus its own scratch) to decide guard/publish/fail; legacy
   *  sentinel responses never set it. */
  readonly toolLoop?: ReviserToolLoopOutcome;
  /**
   * Component 5 v4: whole-round entity-impact self-report — the fallback
   * feed-dog source for the store-less/instruct paths. On the edit-tool
   * loop path memos stream per edit through the tool host instead, and
   * this stays unset. Trust asymmetry (ratified): a report dirties; the
   * absence of one never proves cleanliness.
   */
  readonly entityImpacts?: ReadonlyArray<FeedDogMemo>;
}

const CONTINUITY_PATCH_REVISER_TIMEOUT_MS = 240_000;
const CONTINUITY_PATCH_FIRST_ATTEMPT_BUDGET_MS = 160_000;

export class ReviserAgent extends BaseAgent<ReviserInput, ReviserOutput> {
  override readonly name: AgentName = "reviser";
  private readonly formalVerifierCapability: RuntimeOwnedReviserVerifierCapabilityV0 | undefined;

  constructor(options?: RuntimeOwnedReviserVerifierCapabilityV0 | Record<string, never>) {
    super();
    this.formalVerifierCapability = options !== undefined && "kind" in options
      ? options as RuntimeOwnedReviserVerifierCapabilityV0
      : undefined;
  }

  protected override get streamsText(): boolean {
    return true;
  }

  override async invoke(input: ReviserInput | FormalReviserInputV0, ctx: AgentContext): Promise<ReviserOutput> {
    if ("formalReviserContext" in input) {
      return this.invokeFormal(input.formalReviserContext, ctx);
    }
    if (input.mode === "instruct") return super.invoke(input, ctx);

    // Ship 4: when the pipeline provides a tool host, ALL audit-driven
    // modes (continuity issues included) go through the bounded edit-tool
    // loop. The legacy sentinel path + continuity micro-loop remain only
    // for store-less callers and instruct mode.
    if (ctx.toolHost) return this.invokeToolLoop(input, ctx);

    const continuityIssues = input.issues.filter(isContinuityPatchIssue);
    if (continuityIssues.length === 0) return super.invoke(input, ctx);

    const ordinaryIssues = input.issues.filter((issue) => !isContinuityPatchIssue(issue));
    const scopedCtx = stripContinuationFromContext(ctx);
    let baselineText = input.chapterText;
    let fixedIssueIds: string[] = [];
    let rawResponse = "";
    let notes: string[] = [];

    if (ordinaryIssues.length > 0) {
      const ordinaryOutput = await super.invoke({ ...input, issues: ordinaryIssues }, scopedCtx);
      baselineText = ordinaryOutput.revisedText;
      fixedIssueIds = [...ordinaryOutput.fixedIssueIds];
      rawResponse = ordinaryOutput.rawResponse;
      notes = [...ordinaryOutput.notes];
    }

    const continuityOutput = await this.runContinuityPatchLoop(
      { ...input, issues: continuityIssues, chapterText: baselineText },
      scopedCtx,
    );

    return {
      mode: input.mode,
      fixedIssueIds: [...fixedIssueIds, ...continuityOutput.fixedIssueIds],
      revisedText: continuityOutput.revisedText,
      notes,
      rawResponse: rawResponse && continuityOutput.rawResponse
        ? `${rawResponse}\n\n${continuityOutput.rawResponse}`
        : rawResponse || continuityOutput.rawResponse,
      ...(continuityOutput.continuityPatchGuard
        ? { continuityPatchGuard: continuityOutput.continuityPatchGuard }
        : {}),
    };
  }

  private async invokeFormal(
    candidate: FormalReviserInvocationHandleV0,
    ctx: AgentContext,
  ): Promise<ReviserOutput> {
    if (this.formalVerifierCapability === undefined) {
      throw new Error("CONTEXT_HASH_MISMATCH: formal Reviser is not bound to a runtime-owned verifier");
    }
    if (ctx.toolHost !== undefined) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Reviser tool host must be absent");
    }
    const verified = await verifyRuntimeOwnedReviserContextV0(this.formalVerifierCapability, candidate);
    const invocation = verified.invocation;
    const frozenRoute = resolvedRouteFromFrozenTokenV0(invocation.payload.payload.modelRoute);
    if (
      invocation.payload.targetAgent !== "REVISER" ||
      invocation.payload.payload.frozenToolCatalog.length !== 0 ||
      invocation.bundleHash !== verified.bundleEnvelope.bundleHash ||
      invocation.agentContextId !== verified.bundleEnvelope.agentContextId ||
      invocation.executionContextId !== candidate.root.executionContextId ||
      canonicalJsonStringify(ctx.route as unknown as import("@muses/writing-core").JsonValue) !==
        canonicalJsonStringify(frozenRoute as unknown as import("@muses/writing-core").JsonValue)
    ) {
      throw new Error("CONTRACT_EDGE_MISMATCH: formal Reviser invocation route/authority mismatch");
    }
    const result = await ctx.runtime.execute({
      agent: "reviser",
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages: [
        {
          role: "system",
          content: "你是冻结上下文修订器。不得检索或调用工具；只能依据所给 PROSE_GENERATOR bundle 修订全文。",
        },
        {
          role: "user",
          content: [
            canonicalJsonStringify(invocation.payload.payload.bundlePayload as unknown as import("@muses/writing-core").JsonValue),
            "只输出 === REVISED_CONTENT === 区块和最终 === REVISION_END === 哨兵。",
          ].join("\n\n"),
        },
      ],
      route: frozenRoute,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    const revisedText = extractSectionUntilRequiredEnd(
      result.content,
      "REVISED_CONTENT",
      "REVISION_END",
      "Formal ReviserAgent",
    ).trim();
    if (revisedText.length === 0) {
      throw new Error("INCOMPLETE_CONTEXT_CONTRACT: formal Reviser returned an empty revised draft");
    }
    return Object.freeze({
      mode: "auto",
      fixedIssueIds: verified.taskSet.payload.tasks.map((task) => task.sourceIssueId),
      revisedText,
      notes: [],
      rawResponse: result.content,
    });
  }

  private async invokeToolLoop(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    ctx: AgentContext,
  ): Promise<ReviserOutput> {
    if (input.issues.length === 0) {
      throw new Error(
        "ReviserAgent: empty issues list. Reviser must not run without an explicit issue selection.",
      );
    }
    const toolHost = ctx.toolHost;
    if (!toolHost) {
      throw new Error("ReviserAgent.invokeToolLoop: ctx.toolHost is required");
    }
    const outcome = await runReviserToolLoop(
      {
        mode: input.mode,
        issues: input.issues,
        chapterNumber: input.chapterNumber,
        chapterTitle: input.chapterTitle,
        ...(input.chapterMemo !== undefined ? { chapterMemo: input.chapterMemo } : {}),
        ...(input.tasteSpec !== undefined ? { tasteSpec: input.tasteSpec } : {}),
      },
      stripContinuationFromContext(ctx),
    );
    return {
      mode: input.mode,
      fixedIssueIds: outcome.status === "finished" ? [...outcome.finish.fixedIssueIds] : [],
      // Placeholder only: the pipeline replaces this with the published
      // scratch text (success) or the parent text (failure). The agent
      // must not act as a second whole-chapter truth source (spec §3).
      revisedText: toolHost.draft.text,
      notes: [],
      rawResponse: outcome.rawResponse,
      toolLoop: outcome,
    };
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

    appendTasteSpec(lines, input.tasteSpec);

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

    appendTasteSpec(lines, input.tasteSpec);

    lines.push(
      `## 原文（完整章节）`,
      input.chapterText,
      ``,
      `只输出 === REVISED_CONTENT === 区块和最终 === REVISION_END === 哨兵。不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要或解释。`,
    );
    return lines.join("\n");
  }

  private async runContinuityPatchLoop(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    ctx: AgentContext,
  ): Promise<ReviserOutput> {
    const startedAt = Date.now();
    const located = locateContinuityPatchWindows(input.chapterText, input.issues);
    if (located.unresolved.length > 0) {
      return this.unresolvedContinuityOutput(input, {
        status: "unresolved",
        attempts: 0,
        passedIssueIds: [],
        unresolved: located.unresolved,
      });
    }

    let lastGuard: ContinuityPatchGuardResult | undefined;
    let rawResponse = "";
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const elapsedMs = Date.now() - startedAt;
      const remainingTotalMs = CONTINUITY_PATCH_REVISER_TIMEOUT_MS - elapsedMs;
      if (remainingTotalMs <= 0) {
        return this.unresolvedContinuityOutput(input, timeoutGuard(input, attempt));
      }

      const attemptBudgetMs = attempt === 1
        ? Math.min(CONTINUITY_PATCH_FIRST_ATTEMPT_BUDGET_MS, remainingTotalMs)
        : remainingTotalMs;
      const prompt = attempt === 1
        ? this.buildContinuityPatchMessage(input, located)
        : this.buildContinuityPatchRetryMessage(input, located, lastGuard);

      let output: ReviserOutput;
      try {
        output = await this.executeContinuityPatchAttempt(
          input,
          ctx,
          prompt,
          attemptBudgetMs,
        );
      } catch (error) {
        if (ctx.signal?.aborted) {
          throw error;
        }
        if (!isAbortLikeError(error)) {
          throw error;
        }
        lastGuard = timeoutGuard(input, attempt);
        if (attempt >= 2) {
          return this.unresolvedContinuityOutput(input, lastGuard, rawResponse);
        }
        continue;
      }

      rawResponse = output.rawResponse;
      const guard = evaluateContinuityPatchGuard({
        beforeText: input.chapterText,
        afterText: output.revisedText,
        issues: input.issues,
        located,
        allowAnchorReplacement: attempt > 1,
      });
      lastGuard = { ...guard, attempts: attempt };
      if (guard.status === "passed") {
        return {
          ...output,
          fixedIssueIds: input.issues.map((issue) => issue.id),
          continuityPatchGuard: { ...guard, attempts: attempt },
        };
      }
    }

    return this.unresolvedContinuityOutput(
      input,
      {
        ...(lastGuard ?? timeoutGuard(input, 2)),
        attempts: 2,
      },
      rawResponse,
    );
  }

  private async executeContinuityPatchAttempt(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    ctx: AgentContext,
    userPrompt: string,
    timeoutMs: number,
  ): Promise<ReviserOutput> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const messages: AgentMessage[] = [
      { role: "system", content: this.loadOwnPrompt().systemPrompt },
      { role: "user", content: userPrompt },
    ];
    try {
      return await this.executeAndParseMessages(
        input,
        { ...ctx, signal: combineAbortSignals(ctx.signal, timeout.signal) },
        messages,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private unresolvedContinuityOutput(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    guard: ContinuityPatchGuardResult,
    rawResponse = "",
  ): ReviserOutput {
    return {
      mode: input.mode,
      fixedIssueIds: [],
      revisedText: input.chapterText,
      notes: [],
      rawResponse,
      continuityPatchGuard: guard,
    };
  }

  private buildContinuityPatchMessage(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    located: ReturnType<typeof locateContinuityPatchWindows>,
  ): string {
    const lines = [
      "## continuity_patch bundle",
      "只处理这些 continuity_patch issue。",
      "你要补桥接事实 / 信息流 / 状态变化。",
      "只允许修改定位窗口内的文字；窗口外段落必须逐字保持不变。",
      "",
      "## located windows",
      formatPatchWindows(located.windows),
      "",
      "## frozen continuity context",
      formatContinuityPatchIssues(input.issues),
    ];
    appendTasteSpec(lines, input.tasteSpec);
    lines.push(
      "",
      "## baseline chapter",
      input.chapterText,
      "",
      "## output contract",
      "只输出下面两个区块；不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要或解释。",
      "=== REVISED_CONTENT ===",
      "<完整改后正文；必须包含全章，不是 diff>",
      "=== REVISION_END ===",
    );
    return lines.join("\n");
  }

  private buildContinuityPatchRetryMessage(
    input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
    located: ReturnType<typeof locateContinuityPatchWindows>,
    previousGuard: ContinuityPatchGuardResult | undefined,
  ): string {
    const failures = previousGuard?.unresolved.map((entry) =>
      `- ${entry.issueId} / ${entry.reason}: ${entry.detail}`
    ) ?? ["- unknown: guard failed without detail"];
    const lines = [
      "上一次 continuity_patch 未通过确定性 guard。",
      "失败原因：",
      ...failures,
      "",
      "请只在同一定位窗口内做更窄修复；窗口外段落必须逐字保持不变。",
      "只针对上面列出的具体失败原因缩窄修复，不要换路线或重写整章。",
      "这次允许在同一定位窗口内替换锚点段，但必须保留窗口外段落。",
      "",
      "## located windows",
      formatPatchWindows(located.windows),
      "",
      "## frozen continuity context",
      formatContinuityPatchIssues(input.issues),
    ];
    appendTasteSpec(lines, input.tasteSpec);
    lines.push(
      "",
      "## baseline chapter",
      input.chapterText,
      "",
      "## output contract",
      "只输出下面两个区块；不要输出 MODE_CONFIRMED、FIXED_ISSUES、NOTES、修改摘要或解释。",
      "=== REVISED_CONTENT ===",
      "<完整改后正文；必须包含全章，不是 diff>",
      "=== REVISION_END ===",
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

function appendTasteSpec(lines: string[], tasteSpec: string | undefined): void {
  const spec = tasteSpec?.trim();
  if (!spec) return;
  lines.push(
    "",
    "## 用户口味规则（去AI味，改稿时必须遵守）",
    spec,
  );
}

function isContinuityPatchIssue(issue: AuditIssue): boolean {
  return issue.repairLevel === "continuity_patch";
}

function formatPatchWindows(
  windows: ReturnType<typeof locateContinuityPatchWindows>["windows"],
): string {
  if (windows.length === 0) return "(none)";
  return windows
    .map((window) =>
      `- ${window.issueId}: 段落 ${window.startParagraph}-${window.endParagraph}`
    )
    .join("\n");
}

function formatContinuityPatchIssues(issues: ReadonlyArray<AuditIssue>): string {
  return JSON.stringify(
    issues.map((issue) => ({
      id: issue.id,
      description: issue.description,
      suggestion: issue.suggestion,
      continuityPatchContext: issue.continuityPatchContext,
    })),
    null,
    2,
  );
}

function timeoutGuard(
  input: Extract<ReviserInput, { mode: Exclude<ReviseMode, "instruct"> }>,
  attempts: number,
): ContinuityPatchGuardResult {
  return {
    status: "unresolved",
    attempts,
    passedIssueIds: [],
    unresolved: input.issues.map((issue) => ({
      issueId: issue.id,
      ...(issue.continuityPatchContext?.sourceIssueId
        ? { sourceIssueId: issue.continuityPatchContext.sourceIssueId }
        : {}),
      reason: "timeout",
      detail: "改稿超时：continuity_patch micro-loop 超过局部时间预算",
    })),
  };
}

function stripContinuationFromContext(ctx: AgentContext): AgentContext {
  if (!("continuationFrom" in ctx)) return ctx;
  const {
    continuationFrom: _continuationFrom,
    ...rest
  } = ctx as AgentContext & { readonly continuationFrom?: string };
  return rest;
}

function combineAbortSignals(...signals: Array<AbortSignal | undefined>): AbortSignal {
  const liveSignals = signals.filter((signal): signal is AbortSignal => signal !== undefined);
  const abortSignal = AbortSignal as typeof AbortSignal & {
    any?: (signals: AbortSignal[]) => AbortSignal;
  };
  if (abortSignal.any) {
    return abortSignal.any(liveSignals);
  }

  const controller = new AbortController();
  for (const signal of liveSignals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}

function isAbortLikeError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return (
    typeof error === "object"
    && error !== null
    && "name" in error
    && (error as { readonly name?: unknown }).name === "AbortError"
  );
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
