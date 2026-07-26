import { StoryFrameDocumentV2Schema } from "@muses/writing-contracts";
import { parseStoryFrameDocumentV2 } from "@muses/writing-formats";
import {
  renderToolOutcome,
  type MusesTool,
  type ToolError,
  type ToolOutcome,
} from "../define-tool.js";
import { submitCodexEntriesTool } from "./codex-entries-tool.js";
import { submitPendingHooksTool } from "./pending-hooks-tool.js";
import { submitStoryFrameTool } from "./story-frame-tool.js";
import { submitVolumeMapTool } from "./volume-map-tool.js";

export interface FoundationDraftParts {
  readonly story_frame?: string;
  readonly volume_map?: string;
  readonly codex_entries?: readonly unknown[];
  readonly pending_hooks?: string;
}

export type ArchitectSectionName =
  | "story_frame"
  | "volume_map"
  | "codex_entries"
  | "pending_hooks";

export const ARCHITECT_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "codex_entries",
  "pending_hooks",
] as const;

export const TOOL_NAME_BY_SECTION = {
  story_frame: submitStoryFrameTool.name,
  volume_map: submitVolumeMapTool.name,
  codex_entries: submitCodexEntriesTool.name,
  pending_hooks: submitPendingHooksTool.name,
} as const satisfies Record<ArchitectSectionName, string>;

export const SECTION_BY_TOOL_NAME: Readonly<Record<string, ArchitectSectionName>> =
  Object.fromEntries(
    Object.entries(TOOL_NAME_BY_SECTION).map(([section, name]) => [name, section]),
  ) as Readonly<Record<string, ArchitectSectionName>>;

export const architectTools: readonly MusesTool<any, any>[] = [
  submitStoryFrameTool,
  submitVolumeMapTool,
  submitCodexEntriesTool,
  submitPendingHooksTool,
];

export function validateFoundationAssembly(
  parts: FoundationDraftParts,
): ToolOutcome<null> {
  const errors: ToolError[] = [];

  for (const section of ARCHITECT_SECTION_ORDER) {
    const value = parts[section];
    const missing = value === undefined
      || (typeof value === "string" && value.trim().length === 0)
      || (Array.isArray(value) && value.length === 0);
    if (missing) {
      errors.push({
        path: section,
        expected: "已提交",
        got: "缺失",
        fix: `调用 ${TOOL_NAME_BY_SECTION[section]} 提交这一段`,
      });
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors, totalErrors: errors.length };
  }

  const ids = new Set(
    (parts.codex_entries ?? []).map((entry) => (entry as { id?: string }).id),
  );
  const frame = StoryFrameDocumentV2Schema.parse(
    parseStoryFrameDocumentV2(parts.story_frame!).document,
  );
  const conflict = frame.cards[1];

  if (!ids.has(conflict.protagonistEntryId)) {
    errors.push({
      path: "story_frame.protagonistEntryId",
      expected: "codex_entries 里存在的 character id",
      got: conflict.protagonistEntryId,
      fix: `在 codex_entries 里补一条 id=${conflict.protagonistEntryId} 的 character，或把主角 id 改成已有的`,
    });
  }
  conflict.opponentEntryIds.forEach((id, index) => {
    if (!ids.has(id)) {
      errors.push({
        path: `story_frame.opponentEntryIds[${index}]`,
        expected: "codex_entries 里存在的 character id",
        got: id,
        fix: `在 codex_entries 里补一条 id=${id} 的 character，或改掉这个对手 id`,
      });
    }
  });

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
  }
  return { ok: true, value: null, accepted: "foundation" };
}

/** 桥到 runToolLoop.validateFinal，避免 writing-tools 反向依赖 writing-core。 */
export type ToolLoopValidationResult =
  | { readonly status: "pass" }
  | { readonly status: "nudge"; readonly message: string }
  | { readonly status: "fail"; readonly reason: string };

export function foundationAssemblyToValidationResult(
  parts: FoundationDraftParts,
): ToolLoopValidationResult {
  const outcome = validateFoundationAssembly(parts);
  if (outcome.ok) return { status: "pass" };
  return { status: "nudge", message: renderToolOutcome(outcome) };
}
