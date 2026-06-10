import type { ToolCall } from "@earendil-works/pi-ai";
import { z } from "zod";
import type { AgentToolResult } from "../pipeline/agent-registry.js";
import {
  draftRevision,
  type DraftEditOperation,
} from "./draft-store.js";

export const DraftReplaceRangeArgsSchema = z.object({
  baselineRevision: z.string(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
  oldText: z.string(),
  newText: z.string(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

export const DraftInsertArgsSchema = z.object({
  baselineRevision: z.string(),
  charStart: z.number().int().nonnegative(),
  text: z.string(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

export const DraftDeleteArgsSchema = z.object({
  baselineRevision: z.string(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
  oldText: z.string(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

export const DraftFinishRevisionArgsSchema = z.object({
  fixedIssueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

export type DraftToolCall =
  | {
      readonly id: string;
      readonly name: "replace_range";
      readonly arguments: z.infer<typeof DraftReplaceRangeArgsSchema>;
    }
  | {
      readonly id: string;
      readonly name: "insert";
      readonly arguments: z.infer<typeof DraftInsertArgsSchema>;
    }
  | {
      readonly id: string;
      readonly name: "delete";
      readonly arguments: z.infer<typeof DraftDeleteArgsSchema>;
    }
  | {
      readonly id: string;
      readonly name: "finish_revision";
      readonly arguments: z.infer<typeof DraftFinishRevisionArgsSchema>;
    };

export interface DraftEditScratch {
  readonly attemptId: string;
  text: string;
  revision: string;
  nextOpIndex: number;
  readonly applied: DraftAppliedEdit[];
}

export interface DraftAppliedEdit {
  readonly operation: DraftEditOperation;
  readonly beforeRevision: string;
  readonly afterRevision: string;
  readonly range: {
    readonly baselineRevision: string;
    readonly charStart: number;
    readonly charEnd: number;
    readonly lineStart: number;
    readonly lineEnd: number;
  };
  readonly stats: {
    readonly added: number;
    readonly removed: number;
  };
}

export type DraftEditValidationErrorCode =
  | "invalid_arguments"
  | "invalid_tool"
  | "not_an_edit_tool"
  | "stale_baseline"
  | "range_out_of_bounds"
  | "old_text_mismatch"
  | "no_op_edit";

export class DraftEditValidationError extends Error {
  readonly code: DraftEditValidationErrorCode;
  readonly retryable: boolean;

  constructor(code: DraftEditValidationErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "DraftEditValidationError";
    this.code = code;
    this.retryable = retryable;
    Object.setPrototypeOf(this, DraftEditValidationError.prototype);
  }
}

export function createDraftEditScratch(input: {
  readonly attemptId: string;
  readonly text: string;
}): DraftEditScratch {
  return {
    attemptId: input.attemptId,
    text: input.text,
    revision: draftRevision(input.text),
    nextOpIndex: 1,
    applied: [],
  };
}

export function parseDraftToolCall(raw: {
  readonly id: unknown;
  readonly name: unknown;
  readonly arguments: unknown;
}): DraftToolCall {
  const parsed = z.object({
    id: z.string(),
    name: z.string(),
    arguments: z.unknown(),
  }).safeParse(raw);
  if (!parsed.success) {
    throw new DraftEditValidationError("invalid_arguments", "invalid tool arguments", true);
  }

  switch (parsed.data.name) {
    case "replace_range":
      return {
        id: parsed.data.id,
        name: "replace_range",
        arguments: parseArgs(DraftReplaceRangeArgsSchema, parsed.data.arguments),
      };
    case "insert":
      return {
        id: parsed.data.id,
        name: "insert",
        arguments: parseArgs(DraftInsertArgsSchema, parsed.data.arguments),
      };
    case "delete":
      return {
        id: parsed.data.id,
        name: "delete",
        arguments: parseArgs(DraftDeleteArgsSchema, parsed.data.arguments),
      };
    case "finish_revision":
      return {
        id: parsed.data.id,
        name: "finish_revision",
        arguments: parseArgs(DraftFinishRevisionArgsSchema, parsed.data.arguments),
      };
    default:
      throw new DraftEditValidationError("invalid_tool", `unsupported draft tool ${parsed.data.name}`, false);
  }
}

export function applyDraftEditTool(
  scratch: DraftEditScratch,
  call: DraftToolCall,
): DraftAppliedEdit {
  if (call.name === "finish_revision") {
    throw new DraftEditValidationError(
      "not_an_edit_tool",
      "finish_revision does not mutate draft text",
      false,
    );
  }
  const normalized = normalizeEditCall(call);
  if (normalized.baselineRevision !== scratch.revision) {
    throw new DraftEditValidationError(
      "stale_baseline",
      "baselineRevision does not match the current scratch revision",
      true,
    );
  }
  if (
    normalized.charStart > normalized.charEnd ||
    normalized.charEnd > scratch.text.length
  ) {
    throw new DraftEditValidationError(
      "range_out_of_bounds",
      "range_out_of_bounds: range is outside scratch text",
      true,
    );
  }

  const actualOldText = scratch.text.slice(normalized.charStart, normalized.charEnd);
  if (normalized.oldText !== undefined && actualOldText !== normalized.oldText) {
    throw new DraftEditValidationError(
      "old_text_mismatch",
      "old_text_mismatch: oldText does not match scratch text",
      true,
    );
  }

  const beforeText = scratch.text;
  const beforeRevision = scratch.revision;
  const newText = normalized.newText ?? "";
  const nextText =
    beforeText.slice(0, normalized.charStart) +
    newText +
    beforeText.slice(normalized.charEnd);
  const afterRevision = draftRevision(nextText);
  if (afterRevision === beforeRevision) {
    throw new DraftEditValidationError(
      "no_op_edit",
      "no_op_edit: edit did not change scratch text",
      true,
    );
  }
  const lineStart = lineForOffset(beforeText, normalized.charStart);
  const lineEnd = normalized.charStart === normalized.charEnd
    ? lineStart
    : lineForOffset(beforeText, Math.max(normalized.charStart, normalized.charEnd - 1));
  const operation: DraftEditOperation = {
    opId: `op-${String(scratch.nextOpIndex).padStart(6, "0")}`,
    toolCallId: call.id,
    attemptId: scratch.attemptId,
    baselineRevision: beforeRevision,
    issueIds: [...normalized.issueIds],
    summary: normalized.summary,
    tool: normalized.tool,
    range: {
      charStart: normalized.charStart,
      charEnd: normalized.charEnd,
    },
    ...(normalized.oldText !== undefined ? { oldText: normalized.oldText } : {}),
    ...(normalized.newText !== undefined ? { newText: normalized.newText } : {}),
  };
  const applied: DraftAppliedEdit = {
    operation,
    beforeRevision,
    afterRevision,
    range: {
      baselineRevision: beforeRevision,
      charStart: normalized.charStart,
      charEnd: normalized.charEnd,
      lineStart,
      lineEnd,
    },
    stats: {
      added: newText.length,
      removed: actualOldText.length,
    },
  };

  scratch.text = nextText;
  scratch.revision = afterRevision;
  scratch.nextOpIndex += 1;
  scratch.applied.push(applied);
  return applied;
}

export async function executeDraftToolCall(
  scratch: DraftEditScratch,
  call: ToolCall,
): Promise<AgentToolResult> {
  try {
    const parsed = parseDraftToolCall({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    });
    if (parsed.name === "finish_revision") {
      const data = {
        kind: "finish-revision",
        fixedIssueIds: parsed.arguments.fixedIssueIds,
        summary: parsed.arguments.summary,
      };
      return {
        ok: true,
        content: JSON.stringify({ ok: true, ...data }),
        data,
      };
    }

    const edit = applyDraftEditTool(scratch, parsed);
    const data = { kind: "edit-applied", edit, revision: scratch.revision };
    return {
      ok: true,
      // Recap every applied op so far: tool-loop models (especially
      // reasoning models with empty text turns) need the running list to
      // avoid re-fixing the same issue with near-duplicate edits.
      content: JSON.stringify({
        ok: true,
        kind: "edit-applied",
        opId: edit.operation.opId,
        revision: scratch.revision,
        applied: scratch.applied.map((entry) =>
          `${entry.operation.opId} ${entry.operation.tool} L${entry.range.lineStart}` +
          `${entry.operation.issueIds.length > 0 ? ` [${entry.operation.issueIds.join(",")}]` : ""}: ${entry.operation.summary}`
        ),
      }),
      data,
    };
  } catch (error) {
    if (error instanceof DraftEditValidationError) {
      return {
        ok: false,
        content: JSON.stringify({
          ok: false,
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        }),
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      };
    }
    throw error;
  }
}

function parseArgs<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new DraftEditValidationError("invalid_arguments", "invalid tool arguments", true);
  }
  return parsed.data;
}

type NormalizedEditCall = {
  readonly tool: DraftEditOperation["tool"];
  readonly baselineRevision: string;
  readonly charStart: number;
  readonly charEnd: number;
  readonly oldText?: string;
  readonly newText?: string;
  readonly issueIds: readonly string[];
  readonly summary: string;
};

function normalizeEditCall(call: Exclude<DraftToolCall, { readonly name: "finish_revision" }>): NormalizedEditCall {
  switch (call.name) {
    case "replace_range":
      return {
        tool: "replace_range",
        baselineRevision: call.arguments.baselineRevision,
        charStart: call.arguments.charStart,
        charEnd: call.arguments.charEnd,
        oldText: call.arguments.oldText,
        newText: call.arguments.newText,
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
    case "insert":
      return {
        tool: "insert",
        baselineRevision: call.arguments.baselineRevision,
        charStart: call.arguments.charStart,
        charEnd: call.arguments.charStart,
        newText: call.arguments.text,
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
    case "delete":
      return {
        tool: "delete",
        baselineRevision: call.arguments.baselineRevision,
        charStart: call.arguments.charStart,
        charEnd: call.arguments.charEnd,
        oldText: call.arguments.oldText,
        newText: "",
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
  }
}

function lineForOffset(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let index = 0; index < end; index += 1) {
    if (text[index] === "\n") line += 1;
  }
  return line;
}
