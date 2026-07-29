import type * as z from "zod";

export interface ToolError {
  readonly path: string;
  readonly expected: string;
  readonly got: string;
  readonly fix: string;
}

export type ToolFailure = {
  readonly ok: false;
  readonly errors: readonly ToolError[];
  readonly totalErrors?: number;
};

export type ToolOutcome<T> =
  | { readonly ok: true; readonly value: T; readonly accepted: string; readonly next?: string }
  | ToolFailure;

export interface MusesToolDefinition<TParams> {
  readonly name: string;
  readonly description: string;
  readonly params: z.ZodType<TParams>;
}

export interface MusesTool<TParams, TResult> extends MusesToolDefinition<TParams> {
  readonly handler: (params: TParams) => ToolOutcome<TResult>;
}

export function defineToolDefinition<TParams>(
  tool: MusesToolDefinition<TParams>,
): MusesToolDefinition<TParams> {
  return tool;
}

export function defineTool<TParams, TResult>(
  tool: MusesTool<TParams, TResult>,
): MusesTool<TParams, TResult> {
  return tool;
}

/** 最多回给模型 5 条 error；再多会挤爆上下文且没有额外信息量。 */
export const MAX_TOOL_ERRORS = 5;
const MAX_TOOL_ERROR_GOT_LENGTH = 200;

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.length <= MAX_TOOL_ERROR_GOT_LENGTH) return message;
  return `${message.slice(0, MAX_TOOL_ERROR_GOT_LENGTH - 1)}…`;
}

/** Serializer/runtime 异常也必须回到 ToolOutcome 通道，不能逃逸到 tool loop。 */
export function serializerErrorOutcome(
  section: string,
  error: unknown,
): ToolFailure {
  return {
    ok: false,
    errors: [{
      path: section,
      expected: "可序列化的文档",
      got: errorMessage(error),
      fix: "检查字段内容（如换行）后重新提交",
    }],
  };
}

function zodIssueToToolError(issue: z.core.$ZodIssue): ToolError {
  const path = issue.path.map(String).join(".") || "<root>";
  return {
    path,
    expected: issue.message,
    got: "code" in issue ? String(issue.code) : "invalid",
    fix: `修正 ${path}：${issue.message}`,
  };
}

export function runTool<TParams, TResult>(
  tool: MusesTool<TParams, TResult>,
  rawArgs: unknown,
): ToolOutcome<TResult> {
  const parsed = tool.params.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(zodIssueToToolError).slice(0, MAX_TOOL_ERRORS),
      totalErrors: parsed.error.issues.length,
    };
  }
  return tool.handler(parsed.data);
}

/** tool result 的 wire 格式：模型只看这段文本。 */
export function renderToolOutcome(outcome: ToolOutcome<unknown>): string {
  if (outcome.ok) {
    return JSON.stringify(
      { ok: true, accepted: outcome.accepted, ...(outcome.next ? { next: outcome.next } : {}) },
      null,
      2,
    );
  }
  const hidden = (outcome.totalErrors ?? outcome.errors.length) - outcome.errors.length;
  const body = JSON.stringify({ ok: false, errors: outcome.errors }, null, 2);
  return hidden > 0 ? `${body}\n(还有 ${hidden} 处同类问题，先修上面这些)` : body;
}
