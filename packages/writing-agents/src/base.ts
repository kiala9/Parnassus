/**
 * BaseAgent — shared scaffolding for the 6 LLM-calling agents.
 *
 * Concrete agents implement:
 *   - buildUserMessage(input): how to phrase the user prompt
 *   - parseResponse(raw, input, ctx): how to turn the LLM response into
 *     a typed output
 *
 * Everything else (prompt loading, LLM dispatch, error path) lives here.
 * The Composer agent does not use this base — it has no LLM call.
 */

import {
  type Domain,
  type Language,
  type AgentName,
  agentOutputContract,
} from "@muses/writing-contracts";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";
import type {
  AgentContext,
  AgentHandler,
  AgentMessage,
  AgentToolResult,
  AgentRuntimeResult,
  AgentStreamEvent,
  Tool,
  ToolCall,
} from "@muses/writing-core";

export interface BaseAgentOptions {
  /** Specific prompt version, or "latest" (default). */
  readonly promptVersion?: string;
  /** Language of the prompt to load (default "zh"). */
  readonly language?: Language;
  /** Domain segment for the prompt registry (default "webnovel"). */
  readonly domain?: Domain;
}

type RuntimeResultMetadata = {
  readonly status?: string;
  readonly stopReason?: string;
};

type AgentDeltaSink = (delta: {
  readonly agent: AgentName;
  readonly stage: AgentContext["stage"];
  readonly kind: "text" | "thinking";
  readonly delta: string;
}) => void;

export abstract class BaseAgent<TIn, TOut>
  implements AgentHandler<TIn, TOut>
{
  abstract readonly name: AgentName;
  protected readonly promptVersion: string;
  protected readonly language: Language;
  protected readonly domain: Domain;

  constructor(options: BaseAgentOptions = {}) {
    this.promptVersion = options.promptVersion ?? "latest";
    this.language = options.language ?? "zh";
    this.domain = options.domain ?? "webnovel";
  }

  protected abstract buildUserMessage(input: TIn, ctx: AgentContext): string;

  protected abstract parseResponse(
    raw: string,
    input: TIn,
    ctx: AgentContext,
  ): TOut;

  /**
   * P6-3a: when ctx.onAgentDelta is present, dispatch through runtime.stream()
   * and forward deltas. thinking deltas always forward (all agents); text
   * deltas forward only for prose agents (streamsText). The resolved result
   * shape is identical to execute(), so parseResponse is unchanged.
   */
  protected get streamsText(): boolean {
    return false;
  }

  /** Max corrective LLM replies after a contract failure (0 disables). */
  protected get maxSelfRepairs(): number {
    return 2;
  }

  /**
   * Max append-mode continuation rounds when a provider cuts prose output
   * (hard output cap / stream drop) before the terminal sentinel. 0 (the
   * default) keeps today's reject-immediately behavior; only prose agents
   * whose single-shot output can exceed provider caps should opt in
   * (currently the writer).
   */
  protected get maxLengthContinuations(): number {
    return 0;
  }

  /** Append-mode continuation instruction — must NOT ask for a re-emission
   *  (a capped provider would hit the same wall again). */
  protected buildLengthContinuationMessage(_input: TIn): string {
    const endTag = proseEndTagForAgent(this.name);
    return (
      "你的上一段输出因长度限制被截断。不要重复任何已写内容，不要重新开头，"
      + "从截断处的下一个字直接继续输出正文"
      + (endTag !== undefined
        ? `；全部写完后另起一行输出 === ${endTag} === 哨兵。`
        : "。")
    );
  }

  /** Optional tool definitions for agents that use native tool calls. */
  protected buildTools(_input: TIn, _ctx: AgentContext): readonly Tool[] | undefined {
    return undefined;
  }

  /** Native read-tool rounds, counted separately from prose continuations. */
  protected maxToolRounds(_input: TIn, _ctx: AgentContext): number {
    return 0;
  }

  /** Build the corrective user instruction for a failed parse. Override per agent. */
  protected buildCorrectiveMessage(error: unknown, _raw: string, _input: TIn): string {
    const reason = error instanceof Error ? error.message : String(error);
    return (
      `你上一次的输出未通过本阶段的格式/内容校验：${reason}。`
      + `请仅重新输出本阶段要求的完整结果（保持原有的分节标记 / JSON 结构），不要解释。`
    );
  }

  /** Build the one-shot continuation instruction for resumed prose stages.
   *  Ship 2 (resume-draft-continuity): the old wording ("可以重述已经写好的部分")
   *  licensed full regeneration — the model kept discarding the interrupted
   *  draft and starting over. The instruction now pins the written prose. */
  protected buildContinuationMessage(_input: TIn): string {
    return (
      "上面是你上一次被中断/未完成的输出。请以它为准继续写作，并输出本阶段【完整】的最终结果："
      + "必须包含本阶段要求的所有分节标记（如 === CHAPTER_TITLE === / === CHAPTER_CONTENT === / 结束标记）"
      + "或完整的 JSON 结构。已经写好的部分必须逐字原样保留——不得改写、缩写、润色或另起新稿；"
      + "从中断处自然衔接，把未完成的部分续写补全到结束。"
    );
  }

  async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
    const prompt = this.loadOwnPrompt();
    const userMessage = this.buildUserMessage(input, ctx);
    const continuationFrom = (
      ctx as AgentContext & { readonly continuationFrom?: string }
    ).continuationFrom;
    const baseMessages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: userMessage },
    ];
    const messages: AgentMessage[] =
      continuationFrom !== undefined
        ? [
            ...baseMessages,
            { role: "assistant", content: continuationFrom },
            {
              role: "user",
              content: this.buildContinuationMessage(input),
            },
          ]
        : baseMessages;
    return this.executeAndParseMessages(input, ctx, messages);
  }

  protected async executeAndParseMessages(
    input: TIn,
    ctx: AgentContext,
    messages: AgentMessage[],
  ): Promise<TOut> {
    const tools = this.buildTools(input, ctx);
    const eventSink = (ctx as AgentContext & {
      readonly onAgentEvent?: (event: AgentStreamEvent) => void;
    }).onAgentEvent;
    const attemptId = (ctx as AgentContext & {
      readonly toolHost?: { readonly attemptId: string };
    }).toolHost?.attemptId;
    const req = {
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      messages,
      route: ctx.route,
      ...(ctx.alternateRoutes !== undefined && ctx.alternateRoutes.length > 0
        ? { alternateRoutes: ctx.alternateRoutes }
        : {}),
      ...(tools !== undefined && tools.length > 0 ? { tools: [...tools] } : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    };

    const maxToolRounds = this.maxToolRounds(input, ctx);
    const toolHost = ctx.toolHost;
    const hasNativeToolLoop = maxToolRounds > 0 && toolHost !== undefined;
    const sink = (ctx as AgentContext & { readonly onAgentDelta?: AgentDeltaSink })
      .onAgentDelta;
    const emittedToolCallIds = new Set<string>();
    const { tools: removedTools, ...textOnlyReq } = req;
    void removedTools;
    const dispatch = async (
      dispatchMessages: AgentMessage[],
      options: {
        readonly includeTools?: boolean;
        readonly suppressText?: boolean;
      } = {},
    ): Promise<AgentRuntimeResult> => {
      const dispatchReq = {
        ...(options.includeTools === false ? textOnlyReq : req),
        messages: dispatchMessages,
      };
      if (!sink) return ctx.runtime.execute(dispatchReq);

      const emitText = (delta: string): void => {
        sink({ agent: this.name, stage: ctx.stage, kind: "text", delta });
      };
      return ctx.runtime.stream(dispatchReq, {
        onThinkingDelta: (delta) =>
          sink({ agent: this.name, stage: ctx.stage, kind: "thinking", delta }),
        onToolCall: (call) => {
          emittedToolCallIds.add(call.id);
          if (eventSink && attemptId) {
            eventSink({
              type: "tool-call",
              agent: this.name,
              stage: ctx.stage,
              attemptId,
              call,
            });
          }
        },
        ...(this.streamsText
          ? {
              onTextDelta: (delta: string) => {
                if (!options.suppressText) emitText(delta);
              },
            }
          : {}),
      });
    };

    // Native read tools run in a distinct discovery phase. This is the only
    // way to guarantee both properties at once: exploratory text can never
    // pollute the chapter stream, while the subsequent tool-free prose call
    // remains truly incremental and abort-safe.
    let activeMessages = hasNativeToolLoop
      ? withToolDiscoveryInstruction(messages)
      : messages;
    let result = await dispatch(activeMessages, {
      suppressText: hasNativeToolLoop,
    });

    if (maxToolRounds > 0 && toolHost) {
      let toolRounds = 0;
      while ((result.toolCalls?.length ?? 0) > 0) {
        if (toolRounds >= maxToolRounds) {
          throw new Error(
            `${this.name}: max Codex tool rounds exceeded (${maxToolRounds})`,
          );
        }
        toolRounds += 1;
        const calls = result.toolCalls ?? [];
        activeMessages = [
          ...activeMessages,
          {
            role: "assistant",
            content: renderAssistantToolTurn(result.content, calls),
          },
        ];

        for (const call of calls) {
          if (!emittedToolCallIds.has(call.id) && eventSink && attemptId) {
            eventSink({
              type: "tool-call",
              agent: this.name,
              stage: ctx.stage,
              attemptId,
              call,
            });
          }
          const toolResult = await executeAgentToolSafely(toolHost, call);
          if (eventSink && attemptId) {
            eventSink({
              type: "tool-result",
              agent: this.name,
              stage: ctx.stage,
              attemptId,
              toolCallId: call.id,
              result: toolResult,
            });
          }
          activeMessages = [
            ...activeMessages,
            {
              role: "user",
              content: `[tool ${call.name} result]\n${toolResult.content}`,
            },
          ];
        }
        result = await dispatch(activeMessages, {
          suppressText: true,
        });
      }
    }

    if (hasNativeToolLoop) {
      activeMessages = [
        ...activeMessages,
        { role: "assistant", content: "READY_TO_WRITE" },
        {
          role: "user",
          content:
            "Codex 查询阶段已经结束。现在禁止再调用工具，立即按最初要求输出完整章节正文。",
        },
      ];
      result = await dispatch(activeMessages, { includeTools: false });
    }

    // Length-continuation stitching (spec 2026-07-04, writer only via the
    // maxLengthContinuations knob): providers with a hard output cap (e.g.
    // 4096 tokens) or intermittent stream drops stop mid-prose with a
    // continuable stopReason and no terminal sentinel. Instead of rejecting,
    // append the accumulated text as an assistant turn and ask the model to
    // CONTINUE from the cut (never a full re-emission — that re-hits the
    // cap), stitching chunks with overlap trimming. The stitched whole then
    // flows through the normal assert/parse path: a landed sentinel
    // satisfies the salvage check; a sentinel-less budget exhaustion throws
    // exactly today's rejected-result error (staging + materialization keep
    // the stitched partial).
    const maxContinuations = this.maxLengthContinuations;
    if (maxContinuations > 0) {
      const endTag = proseEndTagForAgent(this.name);
      let accumulated = result.content;
      let rounds = 0;
      while (
        rounds < maxContinuations
        && isContinuableStop(result)
        && !(endTag !== undefined && hasStandaloneSectionTag(accumulated, endTag))
      ) {
        rounds += 1;
        const continuationMessages: AgentMessage[] = [
          ...activeMessages,
          { role: "assistant", content: accumulated },
          { role: "user", content: this.buildLengthContinuationMessage(input) },
        ];
        // Once the model has begun final prose, continuation calls are
        // text-only. Leaving tools attached here would permit an ignored tool
        // call outside the bounded Codex loop.
        result = await dispatch(continuationMessages, { includeTools: false });
        if (result.content.length === 0) {
          // Empty round: the model emitted no text at all (e.g. a
          // reasoning-mode route burning its whole output budget on hidden
          // thinking — run 29430a74: 4×4096 tokens, zero prose). Further
          // rounds would just re-burn the cap; bail and let the normal
          // rejected-result path stage the run. (A non-empty duplicate
          // chunk still gets its next round — the model may recover.)
          break;
        }
        accumulated = stitchContinuation(accumulated, result.content);
      }
      if (rounds > 0) {
        result = { ...result, content: accumulated };
      }
    }

    this.assertRuntimeResultUsable(result);
    let raw = result.content;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return this.parseResponse(raw, input, ctx);
      } catch (parseError) {
        const message = parseError instanceof Error
          ? parseError.message
          : String(parseError);
        if (parseError instanceof SyntaxError || /json/i.test(message)) {
          const repairedJson = tryRepairJson(raw);
          if (repairedJson !== null) {
            try {
              return this.parseResponse(repairedJson, input, ctx);
            } catch {
              // Fall through to a corrective LLM reply if the cheap repair
              // fixed syntax but still did not satisfy the agent contract.
            }
          }
        }
        if (attempt >= this.maxSelfRepairs) throw parseError;
        const corrective = this.buildCorrectiveMessage(parseError, raw, input);
        const repairReq = {
          ...textOnlyReq,
          messages: [
            ...activeMessages,
            { role: "assistant" as const, content: raw },
            { role: "user" as const, content: corrective },
          ],
        };
        const repaired = await ctx.runtime.execute(repairReq);
        this.assertRuntimeResultUsable(repaired);
        raw = repaired.content;
      }
    }
  }

  private assertRuntimeResultUsable(result: AgentRuntimeResult): void {
    const metadata = result as AgentRuntimeResult & RuntimeResultMetadata;
    const stopReason = metadata.stopReason?.toLowerCase();
    if (stopReason === "length") {
      if (this.hasRecoverableProseTerminalSentinel(result.content, stopReason)) {
        return;
      }
      throw new Error(
        `${this.name}: runtime result rejected (stopReason=${metadata.stopReason})`,
      );
    }

    const status = metadata.status?.toLowerCase();
    if (
      (this.name === "writer" || this.name === "reviser")
      && status === "degraded"
    ) {
      if (this.hasRecoverableProseTerminalSentinel(result.content, stopReason)) {
        return;
      }
      throw new Error(
        `${this.name}: runtime result rejected (status=${metadata.status})`,
      );
    }
  }

  private hasRecoverableProseTerminalSentinel(
    raw: string,
    stopReason: string | undefined,
  ): boolean {
    if (!isRecoverableProseStopReason(stopReason)) return false;
    const endTag = proseEndTagForAgent(this.name);
    return endTag !== undefined && hasStandaloneSectionTag(raw, endTag);
  }

  protected loadOwnPrompt(): LoadedPrompt {
    return loadPrompt({
      agent: this.name,
      version: this.promptVersion,
      language: this.language,
      domain: this.domain,
    });
  }
}

function renderAssistantToolTurn(
  content: string,
  calls: readonly ToolCall[],
): string {
  const renderedCalls = calls
    .map((call) => `[tool ${call.name} call] ${JSON.stringify(call.arguments)}`)
    .join("\n");
  return content.trim().length > 0
    ? `${content}\n\n${renderedCalls}`
    : renderedCalls;
}

async function executeAgentToolSafely(
  toolHost: NonNullable<AgentContext["toolHost"]>,
  call: ToolCall,
): Promise<AgentToolResult> {
  try {
    return await toolHost.executeTool(call);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      content: `ERROR: ${message}`,
      error: {
        code: "tool_execution_error",
        message,
        retryable: false,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Shared parsing helpers used by multiple agents.
// ---------------------------------------------------------------------------

/**
 * Cheap, conservative JSON repair. Only removes trailing commas before } or ]
 * and returns the repaired raw string when it parses successfully.
 */
export function tryRepairJson(raw: string): string | null {
  let out = "";
  let inString = false;
  let escaped = false;
  let changed = false;

  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (inString) {
      out += c;
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }

    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }

    if (c === ",") {
      let j = i + 1;
      while (j < raw.length && /\s/.test(raw[j] as string)) j += 1;
      const next = raw[j];
      if (next === "}" || next === "]") {
        changed = true;
        continue;
      }
    }

    out += c;
  }

  if (!changed) return null;
  try {
    extractJsonObject(out);
    return out;
  } catch {
    return null;
  }
}

/**
 * Extract a `=== TAG ===` block from an LLM response. Returns the content
 * between the opening tag and either the next `=== ANOTHER_TAG ===` or the
 * end of input.
 */
export function extractSection(raw: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `===\\s*${escaped}\\s*===\\s*\\n?([\\s\\S]*?)(?=\\n===\\s*[A-Z0-9_ :]+\\s*===|$)`,
    "i",
  );
  const match = raw.match(pattern);
  return match?.[1]?.trim() ?? "";
}

/**
 * Extract a section whose content must be directly terminated by a specific
 * standalone end sentinel. The next standalone `=== TAG ===` line after
 * sectionTag must be endTag, and malformed end sentinel lookalikes inside
 * the content are rejected instead of being folded into prose.
 */
export function extractSectionUntilRequiredEnd(
  raw: string,
  sectionTag: string,
  endTag: string,
  agentName: string,
): string {
  const section = findStandaloneSectionTag(raw, sectionTag);
  if (!section) {
    throw new Error(`${agentName}: missing ${sectionTag} block`);
  }

  let contentStart = section.index + section.text.length;
  const lineBreak = raw.slice(contentStart).match(/^\r?\n/);
  if (lineBreak) {
    contentStart += lineBreak[0].length;
  }

  const next = findNextStandaloneSectionTag(raw, contentStart);
  if (!next) {
    throw new Error(`${agentName}: missing ${endTag} after ${sectionTag}`);
  }
  if (next.tag !== endTag) {
    throw new Error(
      `${agentName}: ${sectionTag} must be directly terminated by ${endTag}; found ${next.tag}`,
    );
  }

  const content = raw.slice(contentStart, next.index);
  assertNoMalformedEndSentinel(content, endTag, agentName, sectionTag);
  return content.trim();
}

function assertNoMalformedEndSentinel(
  content: string,
  endTag: string,
  agentName: string,
  sectionTag: string,
): void {
  const escaped = endTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startsLikeEnd = new RegExp(`^===\\s*${escaped}\\s*===`, "im");
  const legalEnd = new RegExp(`^===\\s*${escaped}\\s*===\\s*$`, "im");
  if (startsLikeEnd.test(content) && !legalEnd.test(content)) {
    throw new Error(
      `${agentName}: malformed ${endTag} sentinel inside ${sectionTag}`,
    );
  }
}

function findStandaloneSectionTag(
  raw: string,
  tag: string,
): { index: number; text: string } | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^===\\s*${escaped}\\s*===\\s*$`, "im");
  const match = raw.match(pattern);
  if (match?.index === undefined) return null;
  return { index: match.index, text: match[0] };
}

function hasStandaloneSectionTag(raw: string, tag: string): boolean {
  return findStandaloneSectionTag(raw, tag) !== null;
}

function proseEndTagForAgent(agent: AgentName): string | undefined {
  return agentOutputContract(agent).sentinel;
}

function withToolDiscoveryInstruction(messages: AgentMessage[]): AgentMessage[] {
  const instruction =
    "写正文前先判断是否需要查询 Codex：需要时只调用 search_codex/read_codex_entry；"
    + "无需查询或查询完成时只回复 READY_TO_WRITE。此阶段严禁输出章节标题或正文。";
  const out = [...messages];
  const last = out.at(-1);
  if (last?.role === "user") {
    out[out.length - 1] = {
      ...last,
      content: `${last.content}\n\n${instruction}`,
    };
  } else {
    out.push({ role: "user", content: instruction });
  }
  return out;
}

/** Stops worth an append-mode continuation: the provider cut the output
 *  (hard cap) or the stream died — the text so far is good prose that just
 *  isn't finished. Deliberately narrower than isRecoverableProseStopReason:
 *  a settled-after-sentinel stop is complete, not continuable. */
function isContinuableStop(result: {
  readonly content: string;
  readonly status?: string;
  readonly stopReason?: string;
}): boolean {
  const stopReason = result.stopReason?.toLowerCase();
  return stopReason === "length"
    || stopReason === "missing_finish_reason"
    || stopReason === "stream_closed_without_done";
}

/** Overlap-trimming concatenation: providers often re-emit a short tail of
 *  the already-written text despite the no-repeat instruction. Finds the
 *  longest suffix of `accumulated` (window 500 chars) that prefixes `chunk`
 *  and drops it. A full-duplicate chunk trims to nothing. */
function stitchContinuation(accumulated: string, chunk: string): string {
  const window = Math.min(500, accumulated.length, chunk.length);
  for (let len = window; len > 0; len -= 1) {
    if (accumulated.endsWith(chunk.slice(0, len))) {
      return accumulated + chunk.slice(len);
    }
  }
  return accumulated + chunk;
}

function isRecoverableProseStopReason(stopReason: string | undefined): boolean {
  return stopReason === "length"
    || stopReason === "missing_finish_reason"
    || stopReason === "stream_closed_without_done"
    || stopReason === "stream_settled_after_terminal_sentinel";
}

function findNextStandaloneSectionTag(
  raw: string,
  startIndex: number,
): { index: number; tag: string } | null {
  const pattern = /^===\s*([A-Z0-9_ :]+?)\s*===\s*$/gim;
  pattern.lastIndex = startIndex;
  const match = pattern.exec(raw);
  if (!match || match.index < startIndex) return null;
  return { index: match.index, tag: (match[1] ?? "").trim().toUpperCase() };
}

/**
 * Extract the JSON object embedded in an LLM response. Handles
 * - raw JSON
 * - ```json fenced
 * - text with a single JSON object embedded
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();

  // 1. ```json fenced
  const fenced = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (fenced && fenced[1]) {
    return JSON.parse(fenced[1].trim());
  }

  // 2. Pure JSON
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed);
  }

  // 3. Find balanced first object
  const start = trimmed.indexOf("{");
  if (start < 0) {
    throw new Error("extractJsonObject: no JSON object found in input");
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === "\\") {
        escaped = true;
        continue;
      }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}") {
      depth--;
      if (depth === 0) {
        return JSON.parse(trimmed.slice(start, i + 1));
      }
    }
  }
  throw new Error("extractJsonObject: unbalanced JSON object");
}

/**
 * If the whole text is wrapped in a single markdown code fence, return its
 * inner content; otherwise return the trimmed text unchanged.
 *
 * Some models (observed: dsv4) emit the chapter memo inside a ``` fence, so
 * the first line is ``` and the `---` frontmatter no longer sits at offset 0.
 * A memo never legitimately starts with a fence (it starts with `---`), so
 * unwrapping only ever triggers on the erroneous-wrap case. Mirrors the fence
 * tolerance extractJsonObject already has for JSON payloads.
 */
function unwrapOuterCodeFence(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  const firstNewline = trimmed.indexOf("\n");
  if (firstNewline === -1) return trimmed;
  // Drop the opening fence line (``` or ```lang) and a trailing closing fence
  // if the model bothered to emit one (it is sometimes left unterminated).
  const inner = trimmed.slice(firstNewline + 1).replace(/\r?\n?```\s*$/, "");
  return inner.trim();
}

/**
 * Parse YAML frontmatter + markdown body. Lightweight (does not handle
 * complex YAML — just key:value at top level and `array: [a, b]` or
 * `- item` bullets). Matches what our planner prompt produces.
 */
export function extractFrontmatterAndBody(raw: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const trimmed = unwrapOuterCodeFence(raw);
  const match = trimmed.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: trimmed };
  }
  const fmRaw = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const fm: Record<string, unknown> = {};
  for (const line of fmRaw.split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1] ?? "";
    const valueRaw = (kv[2] ?? "").trim();
    if (valueRaw === "") {
      // Possibly a list-typed key with `- item` lines following.
      fm[key] = [];
      continue;
    }
    if (valueRaw === "true") fm[key] = true;
    else if (valueRaw === "false") fm[key] = false;
    else if (/^-?\d+$/.test(valueRaw)) fm[key] = Number(valueRaw);
    else if (valueRaw.startsWith("[") && valueRaw.endsWith("]")) {
      fm[key] = valueRaw
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      fm[key] = valueRaw.replace(/^"(.*)"$/, "$1");
    }
  }
  // Post-process bullet lists (rough, only handles top-level list keys)
  const lines = fmRaw.split("\n");
  let currentListKey: string | null = null;
  for (const line of lines) {
    const listStart = line.match(/^([A-Za-z_][\w-]*)\s*:\s*$/);
    if (listStart) {
      currentListKey = listStart[1] ?? null;
      continue;
    }
    const bullet = line.match(/^\s+-\s+(.+)$/);
    if (bullet && currentListKey) {
      const arr = (fm[currentListKey] as unknown[]) ?? [];
      arr.push((bullet[1] ?? "").trim());
      fm[currentListKey] = arr;
    } else if (!bullet) {
      currentListKey = null;
    }
  }
  return { frontmatter: fm, body };
}
