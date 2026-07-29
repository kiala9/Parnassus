import {
  ArchitectOpeningContractSchema,
  ArchitectCodexEntriesSchema,
  StoryFrameDocumentV2Schema,
  type ArchitectOpeningContract,
  type StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import {
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
} from "@muses/writing-formats";
import {
  renderToolOutcome,
  type MusesTool,
  type ToolError,
  type ToolOutcome,
} from "../define-tool.js";
import { submitCodexEntriesTool } from "./codex-entries-tool.js";
import { submitOpeningContractTool } from "./opening-contract-tool.js";
import { submitPendingHooksTool } from "./pending-hooks-tool.js";
import { submitStoryFrameTool } from "./story-frame-tool.js";
import { submitVolumeMapTool } from "./volume-map-tool.js";

export interface FoundationDraftParts {
  readonly story_frame?: string;
  readonly volume_map?: string;
  readonly codex_entries?: readonly unknown[];
  readonly pending_hooks?: string;
  readonly opening_contract?: ArchitectOpeningContract;
}

export type ArchitectSectionName =
  | "story_frame"
  | "volume_map"
  | "codex_entries"
  | "pending_hooks"
  | "opening_contract";

export const ARCHITECT_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "codex_entries",
  "pending_hooks",
  "opening_contract",
] as const;

export const TOOL_NAME_BY_SECTION = {
  story_frame: submitStoryFrameTool.name,
  volume_map: submitVolumeMapTool.name,
  codex_entries: submitCodexEntriesTool.name,
  pending_hooks: submitPendingHooksTool.name,
  opening_contract: submitOpeningContractTool.name,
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
  submitOpeningContractTool,
];

function parseFailure(
  section: ArchitectSectionName,
  toolName: string,
  error: unknown,
): ToolError {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const got = rawMessage.length <= 200
    ? rawMessage
    : `${rawMessage.slice(0, 199)}…`;
  return {
    path: section,
    expected: `可解析的 canonical ${section}`,
    got,
    fix: `重新调用 ${toolName} 提交这一段`,
  };
}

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

  let frame: StoryFrameDocumentV2 | undefined;
  try {
    frame = StoryFrameDocumentV2Schema.parse(
      parseStoryFrameDocumentV2(parts.story_frame!).document,
    );
  } catch (error) {
    errors.push(parseFailure("story_frame", submitStoryFrameTool.name, error));
  }

  try {
    parseVolumeMapDocument(parts.volume_map!);
  } catch (error) {
    errors.push(parseFailure("volume_map", submitVolumeMapTool.name, error));
  }

  try {
    parseHookDocument(parts.pending_hooks!);
  } catch (error) {
    errors.push(parseFailure("pending_hooks", submitPendingHooksTool.name, error));
  }

  const parsedEntries = ArchitectCodexEntriesSchema.safeParse(parts.codex_entries);
  if (!parsedEntries.success) {
    errors.push(
      parseFailure("codex_entries", submitCodexEntriesTool.name, parsedEntries.error),
    );
  }

  const parsedOpeningContract = ArchitectOpeningContractSchema.safeParse(
    parts.opening_contract,
  );
  if (!parsedOpeningContract.success) {
    errors.push(
      parseFailure(
        "opening_contract",
        submitOpeningContractTool.name,
        parsedOpeningContract.error,
      ),
    );
  }

  if (
    frame === undefined
    || !parsedEntries.success
    || !parsedOpeningContract.success
  ) {
    return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
  }

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
  }

  const ids = new Set(parsedEntries.data.map((entry) => entry.id));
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

  const knownRefRoots = new Set([
    "story_frame",
    "volume_map",
    "codex_entries",
    "pending_hooks",
  ]);
  parsedOpeningContract.data.promises.forEach((promise, promiseIndex) => {
    promise.architectureRefs.forEach((reference, referenceIndex) => {
      const root = reference.split(/[.[\]]/, 1)[0];
      if (!root || !knownRefRoots.has(root)) {
        errors.push({
          path:
            `opening_contract.promises[${promiseIndex}].architectureRefs[${referenceIndex}]`,
          expected: "指向本 foundation revision 的结构引用",
          got: reference,
          fix: "引用 story_frame / volume_map / codex_entries / pending_hooks 中的真实字段",
        });
      }
    });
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
