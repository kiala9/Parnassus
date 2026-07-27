/**
 * Reviser edit-tool loop (Ship 4).
 *
 * Bounded ReAct-style loop: the model edits the draft through the
 * AgentToolHost (replace_range / insert / delete) and must terminate
 * with finish_revision. No prose sentinels, no continuationFrom — a
 * staged/interrupted revision restarts as a NEW attempt from the
 * current pinned draft (spec §10.3).
 *
 * The loop owns only the LLM conversation. The pipeline owns the
 * transaction around it (pin head → workspace/scratch → deterministic
 * guard → CAS publish or fail-closed).
 *
 * Prompts are code-built here rather than in writing-prompts: the prompt
 * registry is keyed by AgentName and the reviser.md entry mandates the
 * legacy `=== REVISED_CONTENT ===` contract. Migrating tool-mode prompts
 * into writing-prompts is a follow-up once the legacy path is removed.
 *
 * Red line: the only timeout here is the scoped per-invocation wall
 * clock. Never add a generic streaming idle timeout (pi-runner rule).
 */

import type { ToolCall } from "@muses/writing-core";
import type { AuditIssue } from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentToolHost,
} from "@muses/writing-core";

export interface ReviserToolLoopInput {
  readonly mode: string;
  readonly issues: ReadonlyArray<AuditIssue>;
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  /** Host-neutral document name. Existing chapter callers omit this field. */
  readonly documentLabel?: string;
  /** Optional user-authored instruction, kept separate from issue semantics. */
  readonly userInstruction?: string;
  readonly chapterMemo?: string;
  readonly tasteSpec?: string;
}

export interface ReviserToolLoopBounds {
  readonly maxRounds: number;
  readonly maxEditOps: number;
  readonly maxToolErrors: number;
  readonly wallClockMs: number;
  /** Consecutive text-only turns tolerated (nudged back to tools) before
   *  the round fails with no_tool_calls. A tool turn resets the budget. */
  readonly maxTextOnlyNudges: number;
}

export const DEFAULT_REVISER_TOOL_LOOP_BOUNDS: ReviserToolLoopBounds = {
  maxRounds: 8,
  maxEditOps: 16,
  maxToolErrors: 4,
  // Spec default was 240s, but a live CH21 run (2026-06-10) showed a
  // reasoning model spending ~2min thinking per round — 240s bought only
  // 2 edits before fail-closed timeout. Still a scoped per-invocation
  // bound, never a transport/stream idle timeout.
  wallClockMs: 600_000,
  // 2026-06-12 ch27 field bug: opus-4.1 replied with plain text mid-loop
  // twice in one chapter; the old zero-tolerance fail-closed threw away the
  // round's applied edits and burned a re-audit on an unchanged draft.
  maxTextOnlyNudges: 2,
};

/**
 * Semantic modes get a bigger round budget than range mode, and the two knobs
 * below move together.
 *
 * Why rounds and not maxEditOps: a semantic mutation is one-per-round by
 * construction, not by convention — the two-phase CAS rejects a second call in
 * the same round because its baselineRevision is already stale
 * (semantic-edit-tool.ts). So `maxRounds - 1` (finish takes one) is the real
 * ceiling on how many fields a session can rewrite, and maxEditOps: 16 is
 * unreachable there. At 8 rounds that was 7 edits — under it as soon as the
 * prompt asks for point-by-point rewriting of a multi-part suggestion.
 *
 * Why the wall clock moves with it: rounds x thinking time is what hits the
 * total budget (e11). Reasoning effort turns a semantic round from seconds into
 * tens of seconds, so doubling the round budget under the old 600s ceiling
 * would just trade `max_rounds` for `timeout`. **Raise both or neither** — the
 * per-round budget (wallClockMs / maxRounds) must never shrink.
 */
export const SEMANTIC_REVISER_TOOL_LOOP_BOUNDS: ReviserToolLoopBounds = {
  ...DEFAULT_REVISER_TOOL_LOOP_BOUNDS,
  maxRounds: 15,
  wallClockMs: 1_200_000,
};

export function defaultReviserBoundsForToolMode(
  mode: ReviserToolMode,
): ReviserToolLoopBounds {
  return mode === "range"
    ? DEFAULT_REVISER_TOOL_LOOP_BOUNDS
    : SEMANTIC_REVISER_TOOL_LOOP_BOUNDS;
}

export type ReviserToolLoopFailureCode =
  | "no_tool_calls"
  | "max_rounds"
  | "max_edit_ops"
  | "max_tool_errors"
  | "timeout";

/** finish_revision payload, shared by the finished and declined terminals. */
export interface ReviserToolLoopFinish {
  readonly fixedIssueIds: readonly string[];
  readonly summary: string;
}

export type ReviserToolLoopOutcome =
  | {
      readonly status: "finished";
      readonly finish: ReviserToolLoopFinish;
      readonly rounds: number;
      /** Successful non-finish tool calls. Zero is what makes a run declined. */
      readonly mutations: number;
      readonly rawResponse: string;
    }
  /**
   * The model ended the session without applying a single edit — either an
   * explicit "nothing to fix" (the contract allows it) or a claimed fix it
   * never made. It is a legitimate terminal state, NOT a success: callers must
   * not offer the result for acceptance, and `finish.summary` carries the
   * model's stated reason, which is the only artifact the run leaves behind.
   */
  | {
      readonly status: "declined";
      readonly finish: ReviserToolLoopFinish;
      readonly rounds: number;
      readonly mutations: number;
      readonly rawResponse: string;
    }
  | {
      readonly status: "failed";
      readonly code: ReviserToolLoopFailureCode;
      readonly reason: string;
      readonly rounds: number;
      readonly mutations: number;
      readonly rawResponse: string;
    };

export async function runReviserToolLoop(
  input: ReviserToolLoopInput,
  ctx: AgentContext,
  boundsOverride?: Partial<ReviserToolLoopBounds>,
): Promise<ReviserToolLoopOutcome> {
  const toolHost = ctx.toolHost;
  if (!toolHost) {
    throw new Error("runReviserToolLoop: ctx.toolHost is required");
  }
  const toolMode = detectReviserToolMode(toolHost);
  const bounds: ReviserToolLoopBounds = {
    ...defaultReviserBoundsForToolMode(toolMode),
    ...boundsOverride,
  };

  // Scoped wall clock for THIS invocation only (never a transport timeout).
  const wallClock = new AbortController();
  const timer = setTimeout(() => wallClock.abort(), bounds.wallClockMs);
  const signal = combineAbortSignals(ctx.signal, wallClock.signal);

  // Deliberately ignores ctx.continuationFrom: tool-loop revisions never
  // continue a partial assistant text stream (spec review checklist).
  const messages: AgentMessage[] = [
    {
      role: "system",
      content: buildToolLoopSystemPrompt(input.documentLabel !== undefined, toolMode),
    },
    { role: "user", content: buildToolLoopUserMessage(input, toolHost, toolMode) },
  ];

  let rounds = 0;
  let editOps = 0;
  let toolErrors = 0;
  let textOnlyNudges = 0;
  let raw = "";
  // Forensics (live-run-triage E4, 2026-07-04): keep every rejected tool
  // call so a max_tool_errors failure can say WHAT was rejected. The 稿6/7
  // field failures were undiagnosable because the rejected params lived
  // only in the (detached) run recorder.
  const rejectedCalls: string[] = [];
  const failed = (
    code: ReviserToolLoopFailureCode,
    reason: string,
  ): ReviserToolLoopOutcome => ({
    status: "failed",
    code,
    reason,
    rounds,
    mutations: editOps,
    rawResponse: raw,
  });

  try {
    for (; rounds < bounds.maxRounds; ) {
      let result: AgentRuntimeResult;
      try {
        result = await dispatchRound(ctx, toolHost, messages, signal);
      } catch (error) {
        if (ctx.signal?.aborted) throw error; // user abort passes through untouched
        if (wallClock.signal.aborted && isAbortLikeError(error)) {
          return failed(
            "timeout",
            `改稿超出本次调用的局部时间预算（${Math.round(bounds.wallClockMs / 1000)}s，已应用 ${editOps} 个编辑）`,
          );
        }
        // Provider/transport failures propagate so the surrounding pipeline
        // policy (retry / staging machinery) decides; the pipeline marks the
        // attempt failed before rethrowing.
        throw error;
      }
      rounds += 1;
      raw = result.content;
      const calls = result.toolCalls ?? [];
      if (calls.length === 0) {
        // Bounded nudge instead of instant fail-closed: a stray text-only
        // turn mid-loop is recoverable model noise; killing the round here
        // discards every already-applied edit (ch27 field bug 2026-06-12).
        textOnlyNudges += 1;
        if (textOnlyNudges > bounds.maxTextOnlyNudges) {
          return failed(
            "no_tool_calls",
            `模型连续 ${textOnlyNudges} 次纯文本回复未调用任何工具（按畸形输出处理）`,
          );
        }
        if (raw.length > 0) {
          messages.push({ role: "assistant", content: raw });
        }
        messages.push({
          role: "user",
          content: textOnlyNudgeMessage(toolMode),
        });
        continue;
      }
      textOnlyNudges = 0;
      // Conversation fidelity: ALWAYS record the full tool calls (name +
      // arguments) in the assistant turn. Reasoning models often emit no
      // text on tool turns; a bare "(tool call)" placeholder makes the
      // model blind to its own prior edits, and it then re-inserts
      // near-duplicate content for the same issue every round (live bug
      // observed 2026-06-10: three semantically identical L1 inserts).
      messages.push({
        role: "assistant",
        content: raw.length > 0
          ? `${raw}\n\n${describeToolCalls(calls)}`
          : describeToolCalls(calls),
      });

      for (const call of calls) {
        emitToolEvent(ctx, toolHost, { type: "call", call });
        const result = await toolHost.executeTool(call);
        emitToolEvent(ctx, toolHost, { type: "result", call, result });
        messages.push({
          role: "user",
          content: `[tool ${call.name} result]\n${result.content}`,
        });
        if (!result.ok) {
          toolErrors += 1;
          rejectedCalls.push(describeRejectedCall(call, result.content));
          if (toolErrors > bounds.maxToolErrors) {
            emitToolErrorForensics(ctx, rejectedCalls);
            return failed("max_tool_errors", `工具参数校验连续失败超过 ${bounds.maxToolErrors} 次`);
          }
          continue;
        }
        const data = result.data as { kind?: unknown } | undefined;
        if (data?.kind === "finish-revision") {
          const finish = data as { fixedIssueIds?: unknown; summary?: unknown };
          const claimed = Array.isArray(finish.fixedIssueIds)
            ? finish.fixedIssueIds.filter((id): id is string => typeof id === "string")
            : [];
          const summary = typeof finish.summary === "string" ? finish.summary : "";
          // Zero applied edits is a decline however the model dresses it up:
          // an empty fixedIssueIds with a reason, or a claimed fix it never
          // performed. Both must stay out of the success path.
          if (editOps === 0) {
            return {
              status: "declined",
              finish: { fixedIssueIds: claimed, summary },
              rounds,
              mutations: editOps,
              rawResponse: raw,
            };
          }
          return {
            status: "finished",
            finish: { fixedIssueIds: claimed, summary },
            rounds,
            mutations: editOps,
            rawResponse: raw,
          };
        }
        editOps += 1;
        if (editOps > bounds.maxEditOps) {
          return failed("max_edit_ops", `编辑操作数超过上限 ${bounds.maxEditOps}`);
        }
      }
    }
    return failed("max_rounds", `模型在 ${bounds.maxRounds} 轮内未调用 finish_revision`);
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchRound(
  ctx: AgentContext,
  toolHost: AgentToolHost,
  messages: readonly AgentMessage[],
  signal: AbortSignal,
): Promise<AgentRuntimeResult> {
  const req: AgentRuntimeRequest = {
    agent: "reviser",
    stage: ctx.stage,
    bookId: ctx.bookId,
    ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
    messages: [...messages],
    route: ctx.route,
    tools: [...toolHost.tools],
    signal,
  };
  const sink = ctx.onAgentDelta;
  if (sink) {
    return ctx.runtime.stream(req, {
      onThinkingDelta: (delta) =>
        sink({ agent: "reviser", stage: ctx.stage, kind: "thinking", delta }),
      // §8.4: prose output is ignored by the product contract — do not
      // forward text deltas for the tool path.
    });
  }
  return ctx.runtime.execute(req);
}

const REJECTED_ARGS_MAX_CHARS = 200;
const REJECTED_ERROR_MAX_CHARS = 160;
const REJECTED_CALLS_MAX = 6;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function describeRejectedCall(call: ToolCall, errorContent: string): string {
  const args = truncate(JSON.stringify(call.arguments ?? {}), REJECTED_ARGS_MAX_CHARS);
  const error = truncate(errorContent.replace(/\s+/g, " ").trim(), REJECTED_ERROR_MAX_CHARS);
  return `${call.name}(${args}) → ${error}`;
}

/**
 * Persist the rejected tool params onto the book bus when the loop dies of
 * max_tool_errors — the ONE piece of evidence needed to tell "model copied a
 * stale/paraphrased quote" from "transport mangled the arguments" from
 * "revision echo protocol broke". Rendered by the logs pane (degradation
 * row), independent of the run recorder's lifecycle.
 */
function emitToolErrorForensics(ctx: AgentContext, rejectedCalls: readonly string[]): void {
  try {
    const shown = rejectedCalls.slice(-REJECTED_CALLS_MAX);
    ctx.bus.emit({
      type: "degradation",
      eventId: `deg_rtl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      source: "reviser-tool-loop.max_tool_errors",
      reason: `被拒的工具调用（近 ${shown.length} 条）：${shown.join(" ； ")}`,
      attemptedAction: `reviser edit-tool loop via ${ctx.route.provider}/${ctx.route.model}`,
      fallbackAction: "attempt marked failed; draft text unchanged (parent kept as head)",
    });
  } catch {
    // allow-silent-fallback: forensics must never mask the original failure.
  }
}

function emitToolEvent(
  ctx: AgentContext,
  toolHost: AgentToolHost,
  event:
    | { readonly type: "call"; readonly call: ToolCall }
    | {
        readonly type: "result";
        readonly call: ToolCall;
        readonly result: Awaited<ReturnType<AgentToolHost["executeTool"]>>;
      },
): void {
  const sink = ctx.onAgentEvent;
  if (!sink) return;
  if (event.type === "call") {
    sink({
      type: "tool-call",
      agent: "reviser",
      stage: ctx.stage,
      attemptId: toolHost.attemptId,
      call: event.call,
    });
    return;
  }
  sink({
    type: "tool-result",
    agent: "reviser",
    stage: ctx.stage,
    attemptId: toolHost.attemptId,
    toolCallId: event.call.id,
    result: event.result,
  });
}

function describeToolCalls(calls: readonly ToolCall[]): string {
  return calls
    .map((call) => {
      let args: string;
      try {
        args = JSON.stringify(call.arguments);
      } catch {
        args = String(call.arguments);
      }
      return `[tool call ${call.name} (${call.id})]\n${args}`;
    })
    .join("\n\n");
}

export type ReviserToolMode = "range" | "semantic" | "semantic_codex_entries";

/** Scalar character fields writable via write_field (mirrors contracts whitelist). */
const CODEX_CHARACTER_FIELD_LIST =
  "name | description | notes | data.role | data.currentLocation | data.currentState | data.contrastDetail | data.legacyRoleContent";

function detectReviserToolMode(
  toolHost: AgentToolHost,
): ReviserToolMode {
  const names = new Set((toolHost.tools ?? []).map((tool) => tool.name));
  if (names.has("write_field") || names.has("insert_list_item") || names.has("delete_list_item")) {
    // Draft text is the native codex_entries JSON section when the host
    // opened a character-card semantic session (Phase 1 foundation).
    if (isCodexEntriesDraftText(toolHost.draft.text)) {
      return "semantic_codex_entries";
    }
    return "semantic";
  }
  return "range";
}

/**
 * True when draft is a JSON array of {id, kind, …} Architect codex entries
 * (including empty []). Hook/volume/story sentinel docs are never JSON arrays
 * of entry objects, so V1 structured semantic sessions stay on "semantic".
 */
export function isCodexEntriesDraftText(text: string): boolean {
  try {
    const raw: unknown = JSON.parse(text);
    if (!Array.isArray(raw)) return false;
    return raw.every(
      (entry) =>
        entry !== null
        && typeof entry === "object"
        && typeof (entry as { id?: unknown }).id === "string"
        && typeof (entry as { kind?: unknown }).kind === "string",
    );
  } catch {
    return false;
  }
}

function textOnlyNudgeMessage(mode: ReviserToolMode): string {
  if (mode === "semantic_codex_entries") {
    return "你刚才的回复没有调用任何工具，纯文本会被丢弃。请继续用 write_field 修改 draft 内角色词条字段（target 必须精确等于 issue.semanticTarget）；每次调用必须同时回传最新 baselineRevision 与 contentHash；禁止 insert_list_item / delete_list_item / 创建删除词条；如果修改已全部完成，调用 finish_revision 收尾。不要输出说明文字。";
  }
  if (mode === "semantic") {
    return "你刚才的回复没有调用任何工具，纯文本会被丢弃。请继续用语义编辑工具（write_field / insert_list_item / delete_list_item）修改草稿；每次调用必须同时回传最新 baselineRevision（= 上一次成功结果的 revision）与 contentHash（= 上一次成功结果的 contentHash）；如果修改已全部完成，调用 finish_revision 收尾。不要输出说明文字。";
  }
  return "你刚才的回复没有调用任何工具，纯文本会被丢弃。请继续用编辑工具（replace_range / insert / delete）修改草稿；如果修改已全部完成，调用 finish_revision 收尾。不要输出说明文字。";
}

function buildToolLoopSystemPrompt(hostNeutral: boolean, mode: ReviserToolMode): string {
  // §4.5.2: documentLabel present → host-neutral 文稿/全文 wording; chapter
  // callers omit documentLabel and keep the original 章节/整章 phrasing.
  const documentNoun = hostNeutral ? "文稿" : "章节草稿";
  const wholeDocument = hostNeutral ? "全文" : "全章";
  const rewriteScope = hostNeutral ? "整份文稿" : "整章";
  const bodyNoun = hostNeutral ? "全文正文" : "整章正文";
  if (mode === "semantic_codex_entries") {
    return [
      "你是一名中文网文改稿编辑，通过语义编辑工具对设定稿 draft 内的 V2 codex_entries（角色词条 JSON）做定点修改。",
      "",
      "规则：",
      "1. **只改 draft**：write_field 只更新当前会话草稿中的词条字段；不得假设已写入 runtime CodexStore / 正典秘典。",
      "2. 只允许工具：write_field + finish_revision。**禁止** insert_list_item / delete_list_item；**禁止** 创建/删除整条词条；**禁止** 修改 kind≠character 的词条（world_rule / cheat / glossary / secret 一律拒绝）；禁止 replace_range / insert / delete 范围工具。",
      "3. **两段 CAS**：每次 mutation 必须同时携带 baselineRevision 与 contentHash。首次用任务给出的 currentBaselineRevision / currentContentHash；之后必须用上一次成功工具结果返回的 revision / contentHash。任一过期 → stale_content/conflict。",
      "4. write_field 的 target 必须**精确等于** issue.semanticTarget，形状：",
      "   {\"section\":\"codex_entries\",\"entryId\":\"…\",\"kind\":\"character\",\"field\":…}",
      `   field 仅允许：${CODEX_CHARACTER_FIELD_LIST}。`,
      "   禁止编造 entryId、禁止改 field 白名单外字段、禁止把 target 改到其他词条。",
      "5. **每轮助手消息只允许一次** write_field。finish_revision 仅在全部修改完成、且已消费最后一次 mutation 结果后单独调用。",
      "6. 每个编辑操作在 issueIds 里标注它服务的 issue id（来自给定子集，不得扩展）。",
      "7. 只处理给定的 issue 子集；做最小必要修改，不要重写整份 codex_entries 数组。",
      "8. 全部修改完成后必须调用 finish_revision 收尾，列出已修复的 issue id。",
      "9. 不要输出修改说明、issue 清单、词条 JSON 全文或任何解释性文字——一切信息通过工具参数表达。",
      "10. 工具结果的 applied 字段列出你已应用的全部修改。每个 issue 修复一次就够了。",
      "11. 如果判断无需修改，调用 finish_revision，fixedIssueIds 留空，并在 summary 中给出非空原因。",
      "",
      "## 实质落实（不是最小满足）",
      "- **逐点回应 issue 的「建议」**：建议里列了几个要求就落实几个，不接受只挑最容易的一条改完就收尾。",
      "- 单个字段该重写到位就重写到位，不是在原文后面贴一句话了事；需要多轮多次 write_field 就多写几轮（每轮只允许一次 mutation 的节奏约束不变）。",
      "- finish_revision 的 summary 必须说明**建议的每一点分别落在哪次修改**；确实不适合落实的点，要写明不落实的理由。",
    ].join("\n");
  }
  if (mode === "semantic") {
    return [
      `你是一名中文网文改稿编辑，通过语义编辑工具对结构化${documentNoun}做定点修改。`,
      "",
      "规则：",
      "1. 只能通过工具修改草稿：write_field（写字段）、insert_list_item（插入列表项）、delete_list_item（删除列表项）。禁止创建/删除整条 Hook 或整卷；禁止使用 replace_range / insert / delete 范围工具。",
      "2. **两段 CAS**：每次 mutation 必须同时携带 baselineRevision 与 contentHash。首次用任务给出的 currentBaselineRevision / currentContentHash；之后必须用上一次成功工具结果返回的 revision 作为下一次 baselineRevision，以及返回的 contentHash 作为下一次 contentHash。任一过期 → stale_content/conflict。",
      "3. write_field 的 target 必须精确等于 issue.semanticTarget：既可以是字段型（theme/objective/…），也可以是已有列表项（keyResults[index] / pacingPrinciples[index]）——列表项用 write_field 原地改写 value，不算结构变更。delete_list_item 的 target 必须是列表项 semanticTarget（含 index）；insert_list_item 使用 list 容器定位（仅当 issue 本身是该 list 目标时：keyResults 需同 volumeId；pacingPrinciples 全局）+ 可选插入 index（默认 append）。字段型 issue 无列表增删权限。目标不存在会 conflict。",
      "4. **每轮助手消息只允许一次语义 mutation 工具调用**（write_field / insert_list_item / delete_list_item 三选一恰好一个）。同 session 列表结构 mutation（insert/delete list）只允许一次（防 index 漂移）；write_field 原地改写列表项不计入结构 mutation，刷新两段 CAS 后可多次。finish_revision 仅在全部修改完成、且已消费最后一次 mutation 结果后单独调用。",
      "5. 每个编辑操作在 issueIds 里标注它服务的 issue id（来自给定子集，不得扩展）。",
      `6. 只处理给定的 issue 子集；做最小必要修改，不要重写${rewriteScope}。`,
      "7. 全部修改完成后必须调用 finish_revision 收尾，列出已修复的 issue id。",
      `8. 不要输出修改说明、issue 清单、${bodyNoun}或任何解释性文字——一切信息通过工具参数表达。`,
      "9. 工具结果的 applied 字段列出你已应用的全部修改。每个 issue 修复一次就够了。",
      "10. 如果判断无需修改，调用 finish_revision，fixedIssueIds 留空，并在 summary 中给出非空原因。",
      "",
      "## 实质落实（不是最小满足）",
      "- **逐点回应 issue 的「建议」**：建议里列了几个要求就落实几个，不接受只挑最容易的一条改完就收尾。",
      "- 单个字段该重写到位就重写到位，不是在原文后面贴一句话了事；需要多轮多次 write_field 就多写几轮（每轮只允许一次 mutation 的节奏约束不变）。",
      "- finish_revision 的 summary 必须说明**建议的每一点分别落在哪次修改**；确实不适合落实的点，要写明不落实的理由。",
    ].join("\n");
  }
  return [
    `你是一名中文网文改稿编辑，通过编辑工具对${documentNoun}做定点修改。`,
    "",
    "规则：",
    "1. 只能通过工具修改草稿：replace_range（替换）、insert（插入）、delete（删除）。",
    `2. 用文字定位，不用偏移：oldText / anchorText 必须从草稿逐字复制（含标点和换行）且在${wholeDocument}唯一；不唯一就扩大上下文。不要提供字符偏移。`,
    "3. 可以在一条消息里同时发出多个互不依赖的编辑调用：宿主会按顺序逐个应用到最新草稿上，并按 oldText / anchorText 原文定位（同批调用可共用同一个 baselineRevision）。每次工具结果会返回最新 revision；若某次调用因原文已被前一编辑改动而失败（old_text_mismatch），先读工具结果再重发。",
    "4. 每个编辑操作在 issueIds 里标注它服务的 issue id（来自给定子集，不得扩展）。",
    `5. 只处理给定的 issue 子集；做最小必要修改，不要重写${rewriteScope}。`,
    "6. 全部修改完成后必须调用 finish_revision 收尾，列出已修复的 issue id。",
    `7. 不要输出修改说明、issue 清单、${bodyNoun}或任何解释性文字——一切信息通过工具参数表达。`,
    "8. 工具结果的 applied 字段列出你已应用的全部修改。每个 issue 修复一次就够了：禁止再插入与已应用修改语义重复的内容，禁止在同一位置反复补写。",
    "9. 调用 finish_revision 前自查 applied 清单：所列的每个 issue 都应有至少一个对应编辑（issueIds 标注了它）；还有 issue 没处理就继续编辑，不要提前收尾。确实无法修复的 issue 不要硬改，也不要把它列进 fixedIssueIds。",
    "10. 如果判断无需修改，调用 finish_revision，fixedIssueIds 留空，并在 summary 中给出非空原因。",
  ].join("\n");
}

function buildToolLoopUserMessage(
  input: ReviserToolLoopInput,
  toolHost: AgentToolHost,
  mode: ReviserToolMode,
): string {
  const lines: string[] = [
    input.documentLabel
      ? `请修订${input.documentLabel}。`
      : `请修订第 ${input.chapterNumber} 章「${input.chapterTitle}」。`,
    "",
    "## 模式（caller 显式指定）",
    `mode: ${input.mode}`,
    `toolMode: ${mode}`,
    "",
    "## 待处理 issue 子集（只处理这些，不许扩展）",
    formatIssues(input.issues),
  ];
  if (mode === "semantic_codex_entries") {
    lines.push(
      "",
      "## codex_entries 约束（本 session）",
      "- 草稿是 V2 codex_entries JSON（draft only，非 runtime CodexStore）",
      "- target 必须精确等于 issue.semanticTarget（section=codex_entries, kind=character）",
      `- 可写 field：${CODEX_CHARACTER_FIELD_LIST}`,
      "- 禁止创建/删除词条；禁止改非 character 词条；禁止 insert_list_item / delete_list_item",
    );
  }
  if (input.chapterMemo) {
    lines.push("", "## 章节备忘（参考，不得改写它）", input.chapterMemo);
  }
  if (input.userInstruction?.trim()) {
    lines.push("", "## 用户补充指令", input.userInstruction.trim());
  }
  appendTasteSpec(lines, input.tasteSpec);
  lines.push(
    "",
    "## 草稿初始 revision（第一次编辑的 baselineRevision）",
    toolHost.draft.revision,
    "",
    "## 草稿正文",
    toolHost.draft.text,
    "",
    mode === "semantic" || mode === "semantic_codex_entries"
      ? "通过语义工具完成修改（每次回传 contentHash），最后调用 finish_revision。不要输出任何正文或解释。"
      : "通过工具完成修改，最后调用 finish_revision。不要输出任何正文或解释。",
  );
  return lines.join("\n");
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

function formatIssues(issues: ReadonlyArray<AuditIssue>): string {
  if (issues.length === 0) return "(无 — 调用 finish_revision 时 fixedIssueIds 留空)";
  return issues
    .map((issue) => {
      const suggestion = issue.suggestion ? `\n  建议: ${issue.suggestion}` : "";
      const evidence = issue.evidence ? `\n  证据: ${issue.evidence}` : "";
      return `- [${issue.id}] [${issue.severity}] ${issue.dimension}: ${issue.description}${suggestion}${evidence}`;
    })
    .join("\n");
}

function combineAbortSignals(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal {
  const live = signals.filter((s): s is AbortSignal => s !== undefined);
  const withAny = AbortSignal as typeof AbortSignal & {
    any?: (signals: AbortSignal[]) => AbortSignal;
  };
  if (withAny.any) return withAny.any(live);
  const controller = new AbortController();
  for (const signal of live) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}

function isAbortLikeError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { readonly name?: unknown }).name === "AbortError"
  );
}
