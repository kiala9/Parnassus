/**
 * Semantic apply path for BookBible Hook / volume_map / story_frame /
 * codex_entries (character field) section revisers. Draft-only — never
 * mutates the runtime CodexStore.
 */

import type { ToolCall } from "@earendil-works/pi-ai";
import { z } from "zod";
import {
  ArchitectCodexEntriesSchema,
  CODEX_CHARACTER_SEMANTIC_FIELDS,
  type ArchitectCodexEntries,
  type BookBibleSemanticTarget,
  type CodexCharacterSemanticTarget,
  type HookDocumentField,
  type HookDocumentStatus,
  type HookDocumentV1,
  type HookPayoffTiming,
  type StoryFrameDocumentV2,
  type StoryFrameSemanticTarget,
  type VolumeMapDocumentV1,
} from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from "@muses/writing-formats";
import type { AgentToolResult } from "../pipeline/agent-registry.js";
import { draftRevision } from "./draft-store.js";
import {
  DraftEditValidationError,
  type DraftAppliedEdit,
  type DraftEditScratch,
  DraftFinishRevisionArgsSchema,
} from "./edit-tool.js";

const SemanticTargetSchema: z.ZodType<BookBibleSemanticTarget> = z.union([
  z.object({
    section: z.literal("pending_hooks"),
    recordId: z.string().min(1),
    field: z.enum([
      "description",
      "type",
      "status",
      "startChapter",
      "lastAdvancedChapter",
      "expectedPayoff",
      "payoffTiming",
      "coreHook",
      "notes",
    ]),
  }).strict(),
  z.object({
    section: z.literal("volume_map"),
    volumeId: z.string().min(1),
    field: z.enum([
      "title",
      "theme",
      "emotionalArc",
      "objective",
      "bridgePromise",
      "irreversibleEvent",
    ]),
  }).strict(),
  z.object({
    section: z.literal("volume_map"),
    volumeId: z.string().min(1),
    list: z.literal("keyResults"),
    index: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    section: z.literal("volume_map"),
    list: z.literal("pacingPrinciples"),
    index: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    section: z.literal("story_frame"),
    cardId: z.literal("theme_tone"),
    field: z.enum(["theme", "tone", "emotionalPromise", "protagonistDirection"]),
  }).strict(),
  z.object({
    section: z.literal("story_frame"),
    cardId: z.literal("conflict_stakes"),
    field: z.enum(["coreConflict", "stakes", "protagonistEntryId", "opponentEntryIds"]),
  }).strict(),
  z.object({
    section: z.literal("story_frame"),
    cardId: z.literal("stage_layers"),
    field: z.enum(["frontstage", "backstage"]),
  }).strict(),
  z.object({
    section: z.literal("story_frame"),
    cardId: z.literal("ending_objective"),
    field: z.enum(["finalImage", "objective"]),
  }).strict(),
  z.object({
    section: z.literal("codex_entries"),
    entryId: z.string().min(1),
    kind: z.literal("character"),
    field: z.enum(CODEX_CHARACTER_SEMANTIC_FIELDS),
  }).strict(),
]);

const WriteFieldArgsSchema = z.object({
  baselineRevision: z.string(),
  contentHash: z.string().min(1),
  target: SemanticTargetSchema,
  value: z.string(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

const ListContainerSchema = z.union([
  z.object({
    section: z.literal("volume_map"),
    list: z.literal("keyResults"),
    volumeId: z.string().min(1),
  }),
  z.object({
    section: z.literal("volume_map"),
    list: z.literal("pacingPrinciples"),
  }),
]);

const InsertListItemArgsSchema = z.object({
  baselineRevision: z.string(),
  contentHash: z.string().min(1),
  list: ListContainerSchema,
  value: z.string().min(1),
  index: z.number().int().nonnegative().optional(),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

const DeleteListItemArgsSchema = z.object({
  baselineRevision: z.string(),
  contentHash: z.string().min(1),
  /** Must be a list-item semantic target that already carries the index. */
  target: z.union([
    z.object({
      section: z.literal("volume_map"),
      volumeId: z.string().min(1),
      list: z.literal("keyResults"),
      index: z.number().int().nonnegative(),
    }),
    z.object({
      section: z.literal("volume_map"),
      list: z.literal("pacingPrinciples"),
      index: z.number().int().nonnegative(),
    }),
  ]),
  issueIds: z.array(z.string()).default([]),
  summary: z.string(),
});

export type SemanticBookBibleSection =
  | "pendingHooks"
  | "volumeMap"
  | "storyFrame"
  | "codexEntries";

function parseArgs<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new DraftEditValidationError("invalid_arguments", "invalid tool arguments", true);
  }
  return parsed.data;
}

function assertContentHash(sectionText: string, expected: string): void {
  const actual = stableContentHash(sectionText);
  if (actual !== expected) {
    throw new DraftEditValidationError(
      "stale_content",
      `content hash mismatch: expected ${expected}, got ${actual}`,
      false,
    );
  }
}

function assertBaselineRevision(scratch: DraftEditScratch, baselineRevision: string): void {
  if (baselineRevision !== scratch.revision) {
    throw new DraftEditValidationError(
      "stale_content",
      `revision mismatch: expected ${baselineRevision}, got ${scratch.revision}`,
      false,
    );
  }
}

/**
 * Host-side authorization for a single targeted semantic revision session.
 * When provided, every mutation is checked against the session issue target —
 * models cannot freely edit unrelated Hook/volume/list targets.
 */
export interface SemanticEditAuthorization {
  readonly issueId: string;
  readonly authorizedTarget: BookBibleSemanticTarget;
}

function targetsEqual(
  a: BookBibleSemanticTarget,
  b: BookBibleSemanticTarget,
): boolean {
  const parsedA = SemanticTargetSchema.safeParse(a);
  const parsedB = SemanticTargetSchema.safeParse(b);
  if (!parsedA.success || !parsedB.success) return false;
  const left = parsedA.data;
  const right = parsedB.data;
  if (left.section !== right.section) return false;
  if (left.section === "pending_hooks" && right.section === "pending_hooks") {
    return left.recordId === right.recordId && left.field === right.field;
  }
  if (left.section === "story_frame" && right.section === "story_frame") {
    return left.cardId === right.cardId && left.field === right.field;
  }
  if (left.section === "codex_entries" && right.section === "codex_entries") {
    return (
      left.kind === right.kind
      && left.entryId === right.entryId
      && left.field === right.field
    );
  }
  if (left.section !== "volume_map" || right.section !== "volume_map") return false;
  // volume_map: field | keyResults | pacingPrinciples
  if ("field" in left && "field" in right) {
    return left.volumeId === right.volumeId && left.field === right.field;
  }
  if (
    "list" in left
    && "list" in right
    && left.list === "keyResults"
    && right.list === "keyResults"
  ) {
    return left.volumeId === right.volumeId && left.index === right.index;
  }
  if (
    "list" in left
    && "list" in right
    && left.list === "pacingPrinciples"
    && right.list === "pacingPrinciples"
  ) {
    return left.index === right.index;
  }
  return false;
}

function listContainerCompatibleWith(
  container: z.infer<typeof ListContainerSchema>,
  authorized: BookBibleSemanticTarget,
): boolean {
  const parsedAuthorized = SemanticTargetSchema.safeParse(authorized);
  if (!parsedAuthorized.success) return false;
  const target = parsedAuthorized.data;
  // Field targets (theme/objective/…) have no list authority — only an
  // authorized list-item target may insert into that same list/container.
  if (target.section !== "volume_map" || !("list" in target)) return false;
  if (container.list === "pacingPrinciples") {
    return target.list === "pacingPrinciples";
  }
  if (target.list !== "keyResults") return false;
  if (!("volumeId" in target) || !target.volumeId) return false;
  return container.volumeId === target.volumeId;
}

function assertAuthorizedMutation(
  name: string,
  args: Record<string, unknown>,
  authz: SemanticEditAuthorization,
): readonly string[] {
  const issueIds = [authz.issueId];

  if (name === "write_field") {
    const parsed = parseArgs(WriteFieldArgsSchema, args);
    // Field-shaped OR existing list-item targets are both writable in place;
    // the call target must equal the session issue semanticTarget exactly.
    if (!targetsEqual(parsed.target, authz.authorizedTarget)) {
      throw new DraftEditValidationError(
        "unauthorized_target",
        "write_field target does not match authorized issue semanticTarget",
        true,
      );
    }
    return issueIds;
  }

  if (name === "delete_list_item") {
    const parsed = parseArgs(DeleteListItemArgsSchema, args);
    if (!("list" in authz.authorizedTarget)) {
      throw new DraftEditValidationError(
        "unauthorized_target",
        "delete_list_item requires a list-item authorized issue target",
        true,
      );
    }
    if (!targetsEqual(parsed.target, authz.authorizedTarget)) {
      throw new DraftEditValidationError(
        "unauthorized_target",
        "delete_list_item target does not match authorized issue semanticTarget",
        true,
      );
    }
    return issueIds;
  }

  if (name === "insert_list_item") {
    if (authz.authorizedTarget.section === "pending_hooks") {
      throw new DraftEditValidationError(
        "unauthorized_target",
        "Hook issues cannot use insert_list_item",
        true,
      );
    }
    const parsed = parseArgs(InsertListItemArgsSchema, args);
    if (!listContainerCompatibleWith(parsed.list, authz.authorizedTarget)) {
      throw new DraftEditValidationError(
        "unauthorized_target",
        "insert_list_item container is not compatible with authorized issue target",
        true,
      );
    }
    return issueIds;
  }

  return issueIds;
}

function roundTripHooks(document: readonly HookDocumentV1[]): string {
  const canonical = serializeHookDocument(document);
  const reparsed = parseHookDocument(canonical);
  if (serializeHookDocument(reparsed.document) !== canonical) {
    throw new DraftEditValidationError(
      "round_trip_failed",
      "Hook serialize/parse round-trip failed",
      false,
    );
  }
  return canonical;
}

function roundTripStoryFrame(document: StoryFrameDocumentV2): string {
  const canonical = encodeStoryFrameDocumentV2(document);
  const reparsed = parseStoryFrameDocumentV2(canonical);
  if ("incomplete" in reparsed.document && reparsed.document.incomplete) {
    throw new DraftEditValidationError(
      "round_trip_failed",
      "Story Frame serialize/parse produced incomplete document",
      false,
    );
  }
  if (encodeStoryFrameDocumentV2(reparsed.document as StoryFrameDocumentV2) !== canonical) {
    throw new DraftEditValidationError(
      "round_trip_failed",
      "Story Frame serialize/parse round-trip failed",
      false,
    );
  }
  return canonical;
}

function roundTripCodexEntries(document: ArchitectCodexEntries): string {
  const canonical = serializeArchitectCodexEntries(document);
  const reparsed = parseArchitectCodexEntries(canonical);
  if (serializeArchitectCodexEntries(reparsed.document) !== canonical) {
    throw new DraftEditValidationError(
      "round_trip_failed",
      "codex_entries serialize/parse round-trip failed",
      false,
    );
  }
  return canonical;
}

function mutateCodexCharacterField(
  document: ArchitectCodexEntries,
  target: CodexCharacterSemanticTarget,
  value: string,
): ArchitectCodexEntries {
  const matches = document.filter((entry) => entry.id === target.entryId);
  if (matches.length === 0) {
    throw new DraftEditValidationError(
      "target_deleted",
      `codex entry ${target.entryId} not found`,
      false,
    );
  }
  if (matches.length > 1) {
    throw new DraftEditValidationError(
      "invalid_semantic_target",
      `codex entry id ${target.entryId} is ambiguous (duplicate)`,
      false,
    );
  }
  const entry = matches[0]!;
  if (entry.kind !== "character" || target.kind !== "character") {
    throw new DraftEditValidationError(
      "invalid_semantic_target",
      "only character codex entries are writable in this slice",
      false,
    );
  }

  let nextEntry: unknown = entry;
  if (target.field === "name") {
    if (value.trim().length === 0) {
      throw new DraftEditValidationError("invalid_arguments", "name must not be blank", true);
    }
    nextEntry = { ...entry, name: value };
  } else if (target.field === "description") {
    nextEntry = { ...entry, description: value };
  } else if (target.field === "notes") {
    nextEntry = { ...entry, notes: value };
  } else if (target.field === "data.role") {
    nextEntry = {
      ...entry,
      data: { ...entry.data, role: value },
    };
  } else if (target.field === "data.currentLocation") {
    nextEntry = {
      ...entry,
      data: { ...entry.data, currentLocation: value },
    };
  } else if (target.field === "data.currentState") {
    nextEntry = {
      ...entry,
      data: { ...entry.data, currentState: value },
    };
  } else if (target.field === "data.contrastDetail") {
    nextEntry = {
      ...entry,
      data: { ...entry.data, contrastDetail: value },
    };
  } else if (target.field === "data.legacyRoleContent") {
    nextEntry = {
      ...entry,
      data: { ...entry.data, legacyRoleContent: value },
    };
  } else {
    throw new DraftEditValidationError(
      "invalid_semantic_target",
      `unsupported character field ${target.field}`,
      false,
    );
  }

  const validated = ArchitectCodexEntriesSchema.safeParse(
    document.map((item) => (item.id === target.entryId ? nextEntry : item)),
  );
  if (!validated.success) {
    throw new DraftEditValidationError(
      "invalid_arguments",
      `character field write failed schema validation: ${validated.error.issues[0]?.message ?? "invalid"}`,
      true,
    );
  }
  return validated.data;
}

function mutateStoryFrame(
  document: StoryFrameDocumentV2,
  name: string,
  args: Record<string, unknown>,
): StoryFrameDocumentV2 {
  if (name !== "write_field") {
    throw new DraftEditValidationError(
      "invalid_tool",
      `list tools are not valid for Story Frame section (${name})`,
      false,
    );
  }
  const { target, value } = parseArgs(WriteFieldArgsSchema, args);
  if (target.section !== "story_frame") {
    throw new DraftEditValidationError(
      "invalid_semantic_target",
      "target is not a Story Frame field",
      false,
    );
  }
  const storyTarget = target as StoryFrameSemanticTarget;
  if (value.trim().length === 0) {
    throw new DraftEditValidationError(
      "invalid_arguments",
      `${storyTarget.field} must not be blank`,
      true,
    );
  }
  const cardIndex = document.cards.findIndex((card) => card.id === storyTarget.cardId);
  if (cardIndex < 0) {
    throw new DraftEditValidationError(
      "target_deleted",
      `Story Frame card ${storyTarget.cardId} not found`,
      false,
    );
  }
  const cards = document.cards.map((card, index) => {
    if (index !== cardIndex) return card;
    if (card.id !== storyTarget.cardId) return card;
    // opponentEntryIds is multi-line list field; others are plain strings.
    if (storyTarget.cardId === "conflict_stakes" && storyTarget.field === "opponentEntryIds") {
      const ids = value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      return { ...card, opponentEntryIds: ids };
    }
    return { ...card, [storyTarget.field]: value };
  }) as StoryFrameDocumentV2["cards"];
  return { schemaVersion: 2, cards };
}

function roundTripVolume(document: VolumeMapDocumentV1): string {
  const canonical = serializeVolumeMapDocument(document);
  const reparsed = parseVolumeMapDocument(canonical);
  if (serializeVolumeMapDocument(reparsed.document) !== canonical) {
    throw new DraftEditValidationError(
      "round_trip_failed",
      "VolumeMap serialize/parse round-trip failed",
      false,
    );
  }
  return canonical;
}

const HOOK_DOCUMENT_STATUSES: ReadonlySet<string> = new Set<HookDocumentStatus>([
  "planted",
  "progressing",
  "pressured",
  "near_payoff",
  "resolved",
  "deferred",
]);

const HOOK_PAYOFF_TIMINGS: ReadonlySet<string> = new Set<HookPayoffTiming>([
  "immediate",
  "near-term",
  "mid-arc",
  "slow-burn",
  "endgame",
]);

function parseHookFieldValue(
  field: HookDocumentField,
  value: string,
): string | number | boolean {
  if (field === "description" || field === "type" || field === "expectedPayoff") {
    if (value.trim().length === 0) {
      throw new DraftEditValidationError(
        "invalid_arguments",
        `${field} must not be blank`,
        true,
      );
    }
    return value;
  }

  if (field === "status") {
    if (!HOOK_DOCUMENT_STATUSES.has(value)) {
      throw new DraftEditValidationError(
        "invalid_arguments",
        "status is not a valid Hook status",
        true,
      );
    }
    return value;
  }

  if (field === "payoffTiming") {
    if (!HOOK_PAYOFF_TIMINGS.has(value)) {
      throw new DraftEditValidationError(
        "invalid_arguments",
        "payoffTiming is not a valid Hook timing",
        true,
      );
    }
    return value;
  }

  if (field === "startChapter" || field === "lastAdvancedChapter") {
    const normalized = value.trim();
    if (!/^\d+$/.test(normalized)) {
      throw new DraftEditValidationError(
        "invalid_arguments",
        `${field} must be a non-negative integer`,
        true,
      );
    }
    const parsed = Number(normalized);
    if (!Number.isSafeInteger(parsed)) {
      throw new DraftEditValidationError(
        "invalid_arguments",
        `${field} must be a safe non-negative integer`,
        true,
      );
    }
    return parsed;
  }

  if (field === "coreHook") {
    const normalized = value.trim().toLowerCase();
    if (normalized !== "true" && normalized !== "false") {
      throw new DraftEditValidationError(
        "invalid_arguments",
        "coreHook must be true or false",
        true,
      );
    }
    return normalized === "true";
  }

  return value;
}

function mutateHooks(
  document: readonly HookDocumentV1[],
  name: string,
  args: Record<string, unknown>,
): readonly HookDocumentV1[] {
  if (name === "write_field") {
    const { target, value } = parseArgs(WriteFieldArgsSchema, args);
    if (target.section !== "pending_hooks") {
      throw new DraftEditValidationError("invalid_semantic_target", "target is not a Hook field", false);
    }
    const index = document.findIndex((hook) => hook.id === target.recordId);
    if (index < 0) {
      throw new DraftEditValidationError("target_deleted", `Hook ${target.recordId} not found`, false);
    }
    const next = [...document];
    const current = next[index]!;
    const fieldValue = parseHookFieldValue(target.field, value);
    next[index] = { ...current, [target.field]: fieldValue };
    return next;
  }
  throw new DraftEditValidationError(
    "invalid_tool",
    `list tools are not valid for Hook section (${name})`,
    false,
  );
}

function mutateVolume(
  document: VolumeMapDocumentV1,
  name: string,
  args: Record<string, unknown>,
): VolumeMapDocumentV1 {
  if (name === "write_field") {
    const { target, value } = parseArgs(WriteFieldArgsSchema, args);
    if (target.section !== "volume_map") {
      throw new DraftEditValidationError("invalid_semantic_target", "target is not a volume target", false);
    }
    if ("field" in target) {
      const volumeIndex = document.volumes.findIndex((volume) => volume.id === target.volumeId);
      if (volumeIndex < 0) {
        throw new DraftEditValidationError("target_deleted", `Volume ${target.volumeId} not found`, false);
      }
      const volumes = document.volumes.map((volume, index) =>
        index === volumeIndex ? { ...volume, [target.field]: value } : volume,
      );
      return { ...document, volumes };
    }
    if ("list" in target && target.list === "keyResults") {
      const volumeIndex = document.volumes.findIndex((volume) => volume.id === target.volumeId);
      if (volumeIndex < 0) {
        throw new DraftEditValidationError("target_deleted", `Volume ${target.volumeId} not found`, false);
      }
      const volume = document.volumes[volumeIndex]!;
      if (target.index >= volume.keyResults.length) {
        throw new DraftEditValidationError("target_deleted", "keyResult item not found", false);
      }
      const volumes = document.volumes.map((candidate, index) => {
        if (index !== volumeIndex) return candidate;
        const keyResults = [...candidate.keyResults];
        keyResults[target.index] = value;
        return { ...candidate, keyResults };
      });
      return { ...document, volumes };
    }
    if ("list" in target && target.list === "pacingPrinciples") {
      if (target.index >= document.pacingPrinciples.length) {
        throw new DraftEditValidationError("target_deleted", "pacing item not found", false);
      }
      const pacingPrinciples = [...document.pacingPrinciples];
      pacingPrinciples[target.index] = value;
      return { ...document, pacingPrinciples };
    }
    throw new DraftEditValidationError("invalid_semantic_target", "target is not a volume field or list item", false);
  }

  if (name === "insert_list_item") {
    const { list: container, value, index } = parseArgs(InsertListItemArgsSchema, args);
    if (container.list === "pacingPrinciples") {
      const list = [...document.pacingPrinciples];
      const at = index ?? list.length;
      if (at > list.length) {
        throw new DraftEditValidationError("invalid_arguments", "list insert index out of range", true);
      }
      list.splice(at, 0, value);
      return { ...document, pacingPrinciples: list };
    }
    const volumeIndex = document.volumes.findIndex((volume) => volume.id === container.volumeId);
    if (volumeIndex < 0) {
      throw new DraftEditValidationError("target_deleted", `Volume ${container.volumeId} not found`, false);
    }
    const volumes = document.volumes.map((volume, vIndex) => {
      if (vIndex !== volumeIndex) return volume;
      const list = [...volume.keyResults];
      const at = index ?? list.length;
      if (at > list.length) {
        throw new DraftEditValidationError("invalid_arguments", "list insert index out of range", true);
      }
      list.splice(at, 0, value);
      return { ...volume, keyResults: list };
    });
    return { ...document, volumes };
  }

  if (name === "delete_list_item") {
    const { target } = parseArgs(DeleteListItemArgsSchema, args);
    const index = target.index;
    if (target.list === "pacingPrinciples") {
      if (index >= document.pacingPrinciples.length) {
        throw new DraftEditValidationError("target_deleted", "pacing item not found", false);
      }
      return {
        ...document,
        pacingPrinciples: document.pacingPrinciples.filter((_, i) => i !== index),
      };
    }
    const volumeIndex = document.volumes.findIndex((volume) => volume.id === target.volumeId);
    if (volumeIndex < 0) {
      throw new DraftEditValidationError("target_deleted", `Volume ${target.volumeId} not found`, false);
    }
    const volumes = document.volumes.map((volume, vIndex) => {
      if (vIndex !== volumeIndex) return volume;
      if (index >= volume.keyResults.length) {
        throw new DraftEditValidationError("target_deleted", "keyResult item not found", false);
      }
      return {
        ...volume,
        keyResults: volume.keyResults.filter((_, i) => i !== index),
      };
    });
    return { ...document, volumes };
  }

  throw new DraftEditValidationError("invalid_tool", `unsupported semantic tool ${name}`, false);
}

/**
 * Project a before/after canonical section rewrite into a replace_range
 * DraftAppliedEdit for stream/UI bookkeeping. The model still only sees
 * semantic tools; this is host-side op projection with a real minimal diff.
 */
function projectSemanticAsReplaceRange(
  scratch: DraftEditScratch,
  call: ToolCall,
  beforeText: string,
  afterText: string,
  beforeRevision: string,
  summary: string,
  issueIds: readonly string[],
): DraftAppliedEdit {
  const diff = minimalReplaceRange(beforeText, afterText);
  const afterRevision = scratch.revision;
  const lineStart = lineForOffset(beforeText, diff.charStart);
  const lineEnd = diff.charStart === diff.charEnd
    ? lineStart
    : lineForOffset(beforeText, Math.max(diff.charStart, diff.charEnd - 1));
  const applied: DraftAppliedEdit = {
    operation: {
      opId: `op-${String(scratch.nextOpIndex).padStart(6, "0")}`,
      toolCallId: call.id,
      attemptId: scratch.attemptId,
      baselineRevision: beforeRevision,
      issueIds: [...issueIds],
      summary,
      tool: "replace_range",
      range: { charStart: diff.charStart, charEnd: diff.charEnd },
      oldText: diff.oldText,
      newText: diff.newText,
    },
    beforeRevision,
    afterRevision,
    range: {
      baselineRevision: beforeRevision,
      charStart: diff.charStart,
      charEnd: diff.charEnd,
      lineStart,
      lineEnd,
    },
    stats: {
      added: [...diff.newText].length,
      removed: [...diff.oldText].length,
    },
  };
  scratch.nextOpIndex += 1;
  scratch.applied.push(applied);
  return applied;
}

function minimalReplaceRange(
  before: string,
  after: string,
): { charStart: number; charEnd: number; oldText: string; newText: string } {
  let start = 0;
  const minLen = Math.min(before.length, after.length);
  while (start < minLen && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start
    && endAfter > start
    && before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }
  return {
    charStart: start,
    charEnd: endBefore,
    oldText: before.slice(start, endBefore),
    newText: after.slice(start, endAfter),
  };
}

function lineForOffset(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

export function applySemanticBookBibleTool(
  scratch: DraftEditScratch,
  section: SemanticBookBibleSection,
  call: ToolCall,
  authz?: SemanticEditAuthorization,
): DraftAppliedEdit {
  if (call.name === "finish_revision") {
    throw new DraftEditValidationError(
      "not_an_edit_tool",
      "finish_revision does not mutate draft text",
      false,
    );
  }
  if (
    call.name !== "write_field"
    && call.name !== "insert_list_item"
    && call.name !== "delete_list_item"
  ) {
    throw new DraftEditValidationError(
      "invalid_tool",
      `unsupported semantic tool ${call.name}`,
      false,
    );
  }

  const args = (call.arguments ?? {}) as Record<string, unknown>;
  const contentHash = typeof args.contentHash === "string" ? args.contentHash : "";
  if (!contentHash) {
    throw new DraftEditValidationError(
      "invalid_arguments",
      "contentHash is required for semantic edits",
      true,
    );
  }
  assertContentHash(scratch.text, contentHash);

  const baselineRevision = typeof args.baselineRevision === "string" ? args.baselineRevision : "";
  if (!baselineRevision) {
    throw new DraftEditValidationError(
      "invalid_arguments",
      "baselineRevision is required for semantic edits",
      true,
    );
  }
  assertBaselineRevision(scratch, baselineRevision);

  // A structure mutation invalidates every numeric list-item identity in the session.
  // Allow stable field targets to continue, but fail closed on further index-sensitive work.
  const isListStructure =
    call.name === "insert_list_item" || call.name === "delete_list_item";
  const isListItemWrite = call.name === "write_field"
    && "list" in parseArgs(WriteFieldArgsSchema, args).target;
  if ((isListStructure || isListItemWrite) && scratch.semanticListMutated) {
    throw new DraftEditValidationError(
      "list_structure_locked",
      "session already applied a list-structure mutation; further index-sensitive list mutations are rejected",
      false,
    );
  }

  // Host authorization (when session issue target is known).
  let issueIds: readonly string[] = [];
  if (authz) {
    issueIds = assertAuthorizedMutation(call.name, args, authz);
  }

  const beforeText = scratch.text;
  const beforeRevision = scratch.revision;
  let nextText: string;
  let summary = typeof args.summary === "string" ? args.summary : "";

  if (section === "pendingHooks") {
    if (call.name !== "write_field") {
      throw new DraftEditValidationError(
        "invalid_tool",
        "Hook section only supports write_field + finish_revision",
        false,
      );
    }
    const parsedArgs = parseArgs(WriteFieldArgsSchema, args);
    summary = parsedArgs.summary;
    if (!authz) issueIds = parsedArgs.issueIds;
    const parsed = parseHookDocument(scratch.text);
    const nextDoc = mutateHooks(parsed.document, call.name, args);
    nextText = roundTripHooks(nextDoc);
  } else if (section === "storyFrame") {
    if (call.name !== "write_field") {
      throw new DraftEditValidationError(
        "invalid_tool",
        "Story Frame section only supports write_field + finish_revision",
        false,
      );
    }
    const parsedArgs = parseArgs(WriteFieldArgsSchema, args);
    summary = parsedArgs.summary;
    if (!authz) issueIds = parsedArgs.issueIds;
    const parsed = parseStoryFrameDocumentV2(scratch.text);
    if ("incomplete" in parsed.document && parsed.document.incomplete) {
      throw new DraftEditValidationError(
        "stale_content",
        "Story Frame document is incomplete; cannot apply semantic edit",
        false,
      );
    }
    const nextDoc = mutateStoryFrame(parsed.document as StoryFrameDocumentV2, call.name, args);
    nextText = roundTripStoryFrame(nextDoc);
  } else if (section === "codexEntries") {
    if (call.name !== "write_field") {
      throw new DraftEditValidationError(
        "invalid_tool",
        "codex_entries section only supports write_field + finish_revision",
        false,
      );
    }
    const parsedArgs = parseArgs(WriteFieldArgsSchema, args);
    summary = parsedArgs.summary;
    if (!authz) issueIds = parsedArgs.issueIds;
    if (parsedArgs.target.section !== "codex_entries") {
      throw new DraftEditValidationError(
        "invalid_semantic_target",
        "target is not a codex_entries character field",
        false,
      );
    }
    const parsed = parseArchitectCodexEntries(scratch.text);
    const nextDoc = mutateCodexCharacterField(
      parsed.document,
      parsedArgs.target,
      parsedArgs.value,
    );
    nextText = roundTripCodexEntries(nextDoc);
  } else {
    const parsed = parseVolumeMapDocument(scratch.text);
    if (call.name === "write_field") {
      const parsedArgs = parseArgs(WriteFieldArgsSchema, args);
      summary = parsedArgs.summary;
      if (!authz) issueIds = parsedArgs.issueIds;
    } else if (call.name === "insert_list_item") {
      const parsedArgs = parseArgs(InsertListItemArgsSchema, args);
      summary = parsedArgs.summary;
      if (!authz) issueIds = parsedArgs.issueIds;
    } else if (call.name === "delete_list_item") {
      const parsedArgs = parseArgs(DeleteListItemArgsSchema, args);
      summary = parsedArgs.summary;
      if (!authz) issueIds = parsedArgs.issueIds;
    } else {
      throw new DraftEditValidationError("invalid_tool", `unsupported semantic tool ${call.name}`, false);
    }
    const nextDoc = mutateVolume(parsed.document, call.name, args);
    nextText = roundTripVolume(nextDoc);
  }

  const afterRevision = draftRevision(nextText);
  if (afterRevision === beforeRevision) {
    throw new DraftEditValidationError("no_op_edit", "edit did not change scratch text", true);
  }
  scratch.text = nextText;
  scratch.revision = afterRevision;
  if (isListStructure) {
    scratch.semanticListMutated = true;
  }
  return projectSemanticAsReplaceRange(
    scratch,
    call,
    beforeText,
    nextText,
    beforeRevision,
    summary,
    issueIds,
  );
}

export async function executeSemanticBookBibleToolCall(
  scratch: DraftEditScratch,
  section: SemanticBookBibleSection,
  call: ToolCall,
  authz?: SemanticEditAuthorization,
): Promise<AgentToolResult> {
  try {
    if (call.name === "finish_revision") {
      const parsed = parseArgs(DraftFinishRevisionArgsSchema, call.arguments);
      const data = {
        kind: "finish-revision",
        fixedIssueIds: parsed.fixedIssueIds,
        summary: parsed.summary,
      };
      return {
        ok: true,
        content: JSON.stringify({ ok: true, ...data }),
        data,
      };
    }

    const edit = applySemanticBookBibleTool(scratch, section, call, authz);
    const data = {
      kind: "edit-applied",
      edit,
      revision: scratch.revision,
      contentHash: stableContentHash(scratch.text),
    };
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        kind: "edit-applied",
        opId: edit.operation.opId,
        revision: scratch.revision,
        contentHash: data.contentHash,
        applied: scratch.applied.map((entry) =>
          `${entry.operation.opId} ${entry.operation.tool}: ${entry.operation.summary}`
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
