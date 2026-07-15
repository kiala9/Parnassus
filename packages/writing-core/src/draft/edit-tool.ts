import type { ToolCall } from "@earendil-works/pi-ai";
import { z } from "zod";
import type { AgentToolResult } from "../pipeline/agent-registry.js";
import {
  draftRevision,
  type DraftEditOperation,
} from "./draft-store.js";

/**
 * Locate-by-text contract (2026-06-10): models cannot count character
 * offsets (they see tokens, not chars — CJK especially), so absolute
 * charStart/charEnd arguments produced constant old_text_mismatch
 * failures in live runs. The harness now locates edits by verbatim
 * oldText / anchorText; numeric offsets are accepted only as an optional
 * disambiguation hint when the text occurs more than once.
 */
/**
 * Component 5 v4: per-edit entity-impact self-report. The reviser declares
 * it on edits that create/destroy/modify entities or relations at the fact
 * layer; the tool host turns it into a feed-dog memo for the watchdog.
 * Trust asymmetry (ratified): a declaration dirties, absence never proves
 * cleanliness — 小CA re-validation stays the backstop.
 */
export const DraftEntityImpactSchema = z.object({
  kind: z.enum(["created", "destroyed", "modified"]),
  entities: z.array(z.string()).min(1),
  note: z.string().optional(),
});
export type DraftEntityImpact = z.infer<typeof DraftEntityImpactSchema>;

export const DraftReplaceRangeArgsSchema = z.object({
  baselineRevision: z.string(),
  oldText: z.string().min(1),
  newText: z.string(),
  charStart: z.number().int().nonnegative().optional(),
  charEnd: z.number().int().nonnegative().optional(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
  entityImpact: DraftEntityImpactSchema.optional(),
});

// anchorText is REQUIRED (edit-op re-anchoring, niza review F1): a
// charStart-only insert has no text anchor to re-locate against the evolving
// scratch, so inside a batched message a pre-batch offset would land
// silently shifted — the old stale_baseline gate was the only thing catching
// that, and it is gone. charStart stays as a disambiguation hint only.
export const DraftInsertArgsSchema = z.object({
  baselineRevision: z.string(),
  anchorText: z.string().min(1),
  position: z.enum(["before", "after"]).optional(),
  charStart: z.number().int().nonnegative().optional(),
  text: z.string(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
  entityImpact: DraftEntityImpactSchema.optional(),
});

export const DraftDeleteArgsSchema = z.object({
  baselineRevision: z.string(),
  oldText: z.string().min(1),
  charStart: z.number().int().nonnegative().optional(),
  charEnd: z.number().int().nonnegative().optional(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
  entityImpact: DraftEntityImpactSchema.optional(),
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
  /**
   * Semantic BookBible sessions only: set after a successful
   * insert_list_item / delete_list_item so later index-sensitive list
   * mutations fail closed (index drift after structure change).
   */
  semanticListMutated?: boolean;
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
  | "old_text_mismatch"
  | "ambiguous_old_text"
  | "no_op_edit"
  | "stale_content"
  | "target_deleted"
  | "invalid_semantic_target"
  | "unauthorized_target"
  | "list_structure_locked"
  | "round_trip_failed"
  | "semantic_target_unavailable";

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
  // No revision-equality gate (edit-op re-anchoring, cadence E13/E14): a
  // batched message shares one pre-batch baselineRevision across its calls,
  // and rejecting the later ones burned real attempts for correct edits.
  // Every op locates by verbatim text against the EVOLVING scratch below;
  // old_text_mismatch / ambiguous_old_text are the real guards. The echoed
  // baselineRevision is informational only — the applied-op chain is stamped
  // from scratch.revision at apply time, never from the model's value.
  const normalized = normalizeEditCall(call, scratch.text);
  const actualOldText = scratch.text.slice(normalized.charStart, normalized.charEnd);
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
      "edit did not change scratch text",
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

/**
 * Locate `needle` in `haystack` by verbatim text. Unique → that occurrence.
 * Multiple → pick the occurrence closest to `hint` when provided, else
 * reject as ambiguous (the model should extend the context). None → reject.
 */
function locateByText(
  haystack: string,
  needle: string,
  hint: number | undefined,
  label: string,
): number {
  const occurrences: number[] = [];
  let from = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    occurrences.push(idx);
    from = idx + 1;
    if (occurrences.length > 50) break; // degenerate needle guard
  }
  if (occurrences.length === 0) {
    throw new DraftEditValidationError(
      "old_text_mismatch",
      `在当前草稿中找不到 ${label}，请逐字复制草稿原文（包括标点和换行）`,
      true,
    );
  }
  if (occurrences.length === 1) return occurrences[0]!;
  if (hint !== undefined) {
    return occurrences.reduce((best, idx) =>
      Math.abs(idx - hint) < Math.abs(best - hint) ? idx : best
    );
  }
  throw new DraftEditValidationError(
    "ambiguous_old_text",
    `${label} 在草稿中出现 ${occurrences.length} 次，请扩大上下文使其唯一（或附 charStart 提示）`,
    true,
  );
}

function normalizeEditCall(
  call: Exclude<DraftToolCall, { readonly name: "finish_revision" }>,
  scratchText: string,
): NormalizedEditCall {
  switch (call.name) {
    case "replace_range": {
      const start = locateByText(scratchText, call.arguments.oldText, call.arguments.charStart, "oldText");
      return {
        tool: "replace_range",
        baselineRevision: call.arguments.baselineRevision,
        charStart: start,
        charEnd: start + call.arguments.oldText.length,
        oldText: call.arguments.oldText,
        newText: call.arguments.newText,
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
    }
    case "insert": {
      const idx = locateByText(scratchText, call.arguments.anchorText, call.arguments.charStart, "anchorText");
      const offset = (call.arguments.position ?? "after") === "after"
        ? idx + call.arguments.anchorText.length
        : idx;
      return {
        tool: "insert",
        baselineRevision: call.arguments.baselineRevision,
        charStart: offset,
        charEnd: offset,
        newText: call.arguments.text,
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
    }
    case "delete": {
      const start = locateByText(scratchText, call.arguments.oldText, call.arguments.charStart, "oldText");
      return {
        tool: "delete",
        baselineRevision: call.arguments.baselineRevision,
        charStart: start,
        charEnd: start + call.arguments.oldText.length,
        oldText: call.arguments.oldText,
        newText: "",
        issueIds: call.arguments.issueIds,
        summary: call.arguments.summary,
      };
    }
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
