/**
 * P9·CONTRACT — Foundation draft union (Architect output shape).
 *
 * V1: undiscriminated five-string draft (storyFrame/volumeMap/roles/bookRules/pendingHooks).
 * V2: schemaVersion 2 + only story_frame, volume_map, codex_entries, pending_hooks.
 */
import { z } from "zod";
import { ArchitectOpeningContractSchema } from "./synopsis.js";
import {
  CharacterCodexDataSchema,
  CheatCodexDataSchema,
  CodexEntrySourceSchema,
  CodexEntryStatusSchema,
  CodexLinkSchema,
  GlossaryCodexDataSchema,
  SecretCodexDataSchema,
  WorldRuleCodexDataSchema,
} from "./codex.js";

/** V1 Architect foundation — five prose/string sections, no schemaVersion. */
export const FoundationDraftV1Schema = z
  .object({
    storyFrame: z.string(),
    volumeMap: z.string(),
    roles: z.string(),
    bookRules: z.string(),
    pendingHooks: z.string(),
  })
  .strict();
export type FoundationDraftV1 = z.infer<typeof FoundationDraftV1Schema>;

/**
 * Allowed kinds in Architect V2 codex_entries.
 * Hooks must come only from pending_hooks (not codex_entries).
 */
export const ARCHITECT_CODEX_KINDS = [
  "character",
  "world_rule",
  "cheat",
  "glossary",
  "secret",
] as const;
export type ArchitectCodexKind = (typeof ARCHITECT_CODEX_KINDS)[number];

/** Strict shared base — id required; reject unknown keys. */
const architectBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  status: CodexEntryStatusSchema.optional(),
  revealChapter: z.number().int().nonnegative().optional(),
  visibilityRange: z.tuple([z.number(), z.number()]).optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
  links: z.array(CodexLinkSchema).optional(),
  source: CodexEntrySourceSchema.optional(),
  sourceChapter: z.number().int().nonnegative().optional(),
  legacyKeys: z.array(z.string()).optional(),
};

/**
 * Architect draft entry — explicit stable id; strict per-kind objects;
 * only character/world_rule/cheat/glossary/secret.
 */
export const ArchitectCodexEntryInputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...architectBase,
      kind: z.literal("character"),
      data: CharacterCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...architectBase,
      kind: z.literal("world_rule"),
      data: WorldRuleCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...architectBase,
      kind: z.literal("cheat"),
      data: CheatCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...architectBase,
      kind: z.literal("glossary"),
      data: GlossaryCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...architectBase,
      kind: z.literal("secret"),
      data: SecretCodexDataSchema,
    })
    .strict(),
]);
export type ArchitectCodexEntryInput = z.input<typeof ArchitectCodexEntryInputSchema>;

export const ArchitectCodexEntriesSchema = z.array(ArchitectCodexEntryInputSchema);
export type ArchitectCodexEntries = z.infer<typeof ArchitectCodexEntriesSchema>;

/**
 * V2 foundation — four canonical document sections plus Architect-owned
 * opening contract metadata.
 *
 * `synopsis` is optional on read for persisted V2 compatibility. New
 * Architect output and finalization enforce a non-empty synopsis separately.
 */
export const FoundationDraftV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    synopsis: z.string().optional(),
    opening_contract: ArchitectOpeningContractSchema.optional(),
    story_frame: z.string(),
    volume_map: z.string(),
    codex_entries: ArchitectCodexEntriesSchema,
    pending_hooks: z.string(),
  })
  .strict();
export type FoundationDraftV2 = z.infer<typeof FoundationDraftV2Schema>;

export type FoundationDraft = FoundationDraftV1 | FoundationDraftV2;

/**
 * Real V1 | V2 union (not z.custom): returns parsed/defaulted output.
 * V2 when schemaVersion===2; otherwise V1 five-string (must not carry schemaVersion).
 */
export const FoundationDraftSchema = z.union([
  FoundationDraftV2Schema,
  FoundationDraftV1Schema.superRefine((val, ctx) => {
    // V1 arm must not include schemaVersion (undiscriminated five-string only).
    // Zod object strip already drops unknown keys under non-strict... V1 is .strict()
    // so schemaVersion would fail strict parse if present — this refine is defensive
    // for callers that cast.
    void val;
    void ctx;
  }),
]);

/**
 * Parse helper: prefer V2 when schemaVersion===2; otherwise V1.
 * Throws if V1 payload incorrectly carries schemaVersion.
 */
export function parseFoundationDraft(raw: unknown): FoundationDraft {
  if (raw && typeof raw === "object" && (raw as { schemaVersion?: unknown }).schemaVersion === 2) {
    return FoundationDraftV2Schema.parse(raw);
  }
  if (raw && typeof raw === "object" && "schemaVersion" in (raw as object)) {
    throw new Error("FoundationDraft V1 must not include schemaVersion");
  }
  return FoundationDraftV1Schema.parse(raw);
}

export function isFoundationDraftV2(d: FoundationDraft): d is FoundationDraftV2 {
  return typeof d === "object" && d !== null && "schemaVersion" in d && d.schemaVersion === 2;
}
