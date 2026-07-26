/** Stable data contracts for deterministic BookBible section formats. */

import { z } from 'zod'
import type { ArchitectCodexEntries } from './foundation-draft.js'
import type { StoryFrameDocumentV2, StoryFramePartialDocument } from './story-frame.js'

export type HookDocumentStatus =
  | "planted"
  | "progressing"
  | "pressured"
  | "near_payoff"
  | "resolved"
  | "deferred";

export type HookPayoffTiming =
  | "immediate"
  | "near-term"
  | "mid-arc"
  | "slow-burn"
  | "endgame";

/** One row of the canonical pending-hooks document. */
export interface HookDocumentV1 {
  readonly id: string;
  readonly description: string;
  readonly type: string;
  readonly status: HookDocumentStatus;
  readonly startChapter: number;
  readonly lastAdvancedChapter: number;
  readonly expectedPayoff: string;
  readonly payoffTiming: HookPayoffTiming;
  readonly coreHook: boolean;
  readonly notes: string;
}

const nonEmpty = z.string().refine((value) => value.trim().length > 0, {
  message: "不得为空",
});

/** hook-codec ID_RE = /^H\d{3,}$/ — 序列化器的硬约束，不是建议。 */
export const HookDocumentV1Schema = z
  .object({
    id: z.string().regex(/^H\d{3,}$/, "hook id 必须形如 H001"),
    description: nonEmpty,
    type: nonEmpty,
    status: z.enum([
      "planted",
      "progressing",
      "pressured",
      "near_payoff",
      "resolved",
      "deferred",
    ]),
    startChapter: z.number().int().nonnegative(),
    lastAdvancedChapter: z.number().int().nonnegative(),
    expectedPayoff: nonEmpty,
    payoffTiming: z.enum(["immediate", "near-term", "mid-arc", "slow-burn", "endgame"]),
    coreHook: z.boolean(),
    notes: z.string(),
  })
  .strict();

export interface VolumeMapVolumeV1 {
  readonly id: string;
  readonly title: string;
  readonly theme: string;
  readonly emotionalArc: string;
  readonly objective: string;
  readonly keyResults: readonly string[];
  readonly bridgePromise: string;
  readonly irreversibleEvent: string;
}

export interface VolumeMapDocumentV1 {
  readonly volumes: readonly VolumeMapVolumeV1[];
  readonly pacingPrinciples: readonly string[];
}

export const VolumeMapVolumeV1Schema = z
  .object({
    id: nonEmpty,
    title: nonEmpty,
    theme: nonEmpty,
    emotionalArc: nonEmpty,
    objective: nonEmpty,
    keyResults: z.array(nonEmpty),
    bridgePromise: nonEmpty,
    irreversibleEvent: nonEmpty,
  })
  .strict();

export const VolumeMapDocumentV1Schema = z
  .object({
    volumes: z.array(VolumeMapVolumeV1Schema),
    pacingPrinciples: z.array(nonEmpty),
  })
  .strict();

export type HookDocumentField = Exclude<keyof HookDocumentV1, "id">;
export type VolumeMapField = Exclude<
  keyof VolumeMapVolumeV1,
  "id" | "keyResults"
>;

export interface HookSemanticTarget {
  readonly section: "pending_hooks";
  readonly recordId: string;
  readonly field: HookDocumentField;
}

export interface VolumeFieldSemanticTarget {
  readonly section: "volume_map";
  readonly volumeId: string;
  readonly field: VolumeMapField;
}

export interface VolumeListSemanticTarget {
  readonly section: "volume_map";
  readonly volumeId: string;
  readonly list: "keyResults";
  readonly index: number;
}

export interface PacingPrincipleSemanticTarget {
  readonly section: "volume_map";
  readonly list: "pacingPrinciples";
  readonly index: number;
}

/** Canonical StoryFrame target — import from story-frame (card-discriminated). */
export type { StoryFrameSemanticTarget as StoryFrameCardSemanticTarget } from "./story-frame.js";
import type { StoryFrameSemanticTarget } from "./story-frame.js";

/**
 * Writable scalar/string fields on a V2 Architect character codex entry.
 * Nested CharacterCodexData fields use a `data.` prefix. Array fields and
 * whole-entry create/delete are out of scope for the semantic Reviser tools.
 */
export const CODEX_CHARACTER_SEMANTIC_FIELDS = [
  "name",
  "description",
  "notes",
  "data.role",
  "data.currentLocation",
  "data.currentState",
  "data.contrastDetail",
  "data.legacyRoleContent",
] as const;
export type CodexCharacterSemanticField =
  (typeof CODEX_CHARACTER_SEMANTIC_FIELDS)[number];

/** First-class target for an individual V2 character entry field (draft only). */
export interface CodexCharacterSemanticTarget {
  readonly section: "codex_entries";
  readonly entryId: string;
  readonly kind: "character";
  readonly field: CodexCharacterSemanticField;
}

export type BookBibleSemanticTarget =
  | HookSemanticTarget
  | VolumeFieldSemanticTarget
  | VolumeListSemanticTarget
  | PacingPrincipleSemanticTarget
  | StoryFrameSemanticTarget
  | CodexCharacterSemanticTarget;

export interface FormatSourceRange {
  readonly from: number;
  readonly to: number;
  readonly line: number;
  readonly column: number;
}

export interface BookBibleFormatSourceMapEntry {
  readonly target: BookBibleSemanticTarget;
  readonly range: FormatSourceRange;
}

export interface BookBibleFormatSourceMap {
  /** Hash of the exact text whose offsets the entries address. */
  readonly contentHash: string;
  readonly entries: readonly BookBibleFormatSourceMapEntry[];
}

export type SectionRepairOperation =
  | { readonly kind: "remove_bom" }
  | { readonly kind: "normalize_newlines" }
  | { readonly kind: "remove_code_fence" }
  | { readonly kind: "normalize_header" }
  | { readonly kind: "normalize_separator" }
  | { readonly kind: "normalize_marker"; readonly marker: string }
  | { readonly kind: "insert_end_marker"; readonly marker: string }
  | { readonly kind: "normalize_list_marker"; readonly index: number }
  | {
      readonly kind: "normalize_enum";
      readonly recordId?: string;
      readonly field: "status" | "payoffTiming";
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly kind: "normalize_boolean";
      readonly recordId?: string;
      readonly field: "coreHook";
      readonly before: string;
      readonly after: boolean;
    }
  | {
      readonly kind: "normalize_integer";
      readonly recordId?: string;
      readonly field: "startChapter" | "lastAdvancedChapter";
      readonly before: string;
      readonly after: number;
    }
  | {
      readonly kind: "assign_id";
      readonly section: "pending_hooks" | "volume_map";
      readonly id: string;
      readonly index: number;
    };

export interface FormatDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly field?: string;
  readonly recordId?: string;
  readonly volumeId?: string;
  readonly range?: FormatSourceRange;
}

interface SectionRepairCommon {
  readonly diagnostics: readonly FormatDiagnostic[];
  readonly sourceMap: BookBibleFormatSourceMap;
  readonly operations: readonly SectionRepairOperation[];
  readonly beforeHash: string;
  readonly afterHash: string;
}

export type DeepPartial<T> = T extends readonly (infer Item)[]
  ? readonly DeepPartial<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]?: DeepPartial<T[Key]> }
    : T;

export type SectionRepairResult<T> =
  | (SectionRepairCommon & {
      readonly status: "valid";
      readonly document: T;
      readonly canonical: string;
    })
  | (SectionRepairCommon & {
      readonly status: "repaired";
      readonly document: T;
      readonly canonical: string;
      readonly originalSource: string;
    })
  | (SectionRepairCommon & {
      readonly status: "needs_input" | "invalid";
      readonly document?: T;
      readonly canonical?: string;
      readonly partialDocument?: DeepPartial<T>;
      readonly originalSource: string;
    });

export type BookBibleSectionFormatReport<T = unknown> = SectionRepairResult<T> & {
  readonly section: "pending_hooks" | "volume_map" | "story_frame" | "codex_entries";
};

export interface BookBibleFormatReport {
  readonly status: "valid" | "repaired" | "needs_input" | "invalid";
  readonly pendingHooks: BookBibleSectionFormatReport<readonly HookDocumentV1[]>;
  readonly volumeMap: BookBibleSectionFormatReport<VolumeMapDocumentV1>;
  /** V2-only; absent from V1 reports for wire compatibility. */
  readonly storyFrame?: BookBibleSectionFormatReport<
    StoryFrameDocumentV2 | StoryFramePartialDocument
  >;
  /** V2-only strict JSON validation report. */
  readonly codexEntries?: BookBibleSectionFormatReport<ArchitectCodexEntries>;
}
