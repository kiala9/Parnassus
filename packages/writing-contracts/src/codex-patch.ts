/**
 * P9·CONTRACT REOPEN-2 — truly typed Codex entry patches.
 * Reuses canonical schemas from codex.ts (single source of truth for enums/nested shapes).
 * Safe: codex.ts does not import this module (no ESM TDZ cycle).
 */
import { z } from "zod";
import {
  HookStatusSchema,
  SecretKindSchema,
  SecretStatusSchema,
} from "./state.js";
import {
  CharacterGrowthArcSchema,
  CharacterVoiceSchema,
  CheatTypeSchema,
  CodexCharacterRoleSchema,
  CodexEntryNameSchema,
  CodexEntryStatusSchema,
  CodexLinkSchema,
  HookPayoffTimingSchema,
  SecretClueSchema,
  WorldRuleScopeSchema,
  WorldRuleTypeSchema,
} from "./codex.js";

function setOp<F extends string, V extends z.ZodTypeAny>(field: F, valueSchema: V) {
  return z
    .object({
      op: z.literal("set"),
      field: z.literal(field),
      value: valueSchema,
    })
    .strict();
}
function unsetOp<F extends string>(field: F) {
  return z
    .object({ op: z.literal("unset"), field: z.literal(field) })
    .strict();
}
function appendOp<F extends string, V extends z.ZodTypeAny>(field: F, valueSchema: V) {
  return z
    .object({
      op: z.literal("appendUnique"),
      field: z.literal(field),
      value: valueSchema,
    })
    .strict();
}

export const CharacterCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  setOp("data.role", CodexCharacterRoleSchema),
  setOp("data.contrastDetail", z.string()),
  setOp(
    "data.motivation",
    z.object({ surface: z.string(), hidden: z.string() }).strict(),
  ),
  setOp("data.weaknesses", z.array(z.string())),
  setOp("data.blindSpots", z.array(z.string())),
  setOp("data.quirkAllowlist", z.array(z.string())),
  setOp("data.signatureTics", z.array(z.string())),
  setOp("data.voice", CharacterVoiceSchema),
  setOp("data.growthArc", CharacterGrowthArcSchema),
  setOp("data.growthArc.currentStage", z.string()),
  setOp("data.behavioralConstraints", z.array(z.string())),
  setOp("data.legacyRoleContent", z.string()),
  setOp("data.currentLocation", z.string()),
  setOp("data.currentState", z.string()),
  setOp("data.knownInfo", z.array(z.string())),
  setOp("data.unknownInfo", z.array(z.string())),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  unsetOp("data.contrastDetail"),
  unsetOp("data.motivation"),
  unsetOp("data.weaknesses"),
  unsetOp("data.blindSpots"),
  unsetOp("data.quirkAllowlist"),
  unsetOp("data.signatureTics"),
  unsetOp("data.voice"),
  unsetOp("data.growthArc"),
  unsetOp("data.legacyRoleContent"),
  unsetOp("data.currentLocation"),
  unsetOp("data.currentState"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("legacyKeys", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("data.weaknesses", z.string()),
  appendOp("data.blindSpots", z.string()),
  appendOp("data.quirkAllowlist", z.string()),
  appendOp("data.signatureTics", z.string()),
  appendOp("data.behavioralConstraints", z.string()),
  appendOp("data.knownInfo", z.string()),
  appendOp("data.unknownInfo", z.string()),
]);

export const HookCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("data.description", z.string()),
  setOp("data.type", z.string()),
  setOp("data.startChapter", z.number().int().nonnegative()),
  setOp("data.expectedPayoff", z.string()),
  setOp("data.payoffTiming", HookPayoffTimingSchema),
  setOp("data.promoted", z.boolean()),
  setOp("data.coreHook", z.boolean()),
  setOp("data.dependsOn", z.array(z.string())),
  setOp("data.lastAdvancedChapter", z.number().int().nonnegative()),
  setOp("data.notes", z.string()),
  setOp("data.hookStatus", HookStatusSchema),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  unsetOp("data.expectedPayoff"),
  unsetOp("data.payoffTiming"),
  unsetOp("data.promoted"),
  unsetOp("data.coreHook"),
  unsetOp("data.dependsOn"),
  unsetOp("data.lastAdvancedChapter"),
  unsetOp("data.notes"),
  unsetOp("data.hookStatus"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("legacyKeys", z.string()),
  appendOp("data.dependsOn", z.string()),

  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("legacyKeys", z.string()),
]);

export const SecretCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("data.text", z.string()),
  setOp("data.secretKind", SecretKindSchema),
  setOp("data.status", SecretStatusSchema),
  setOp("data.clues", z.array(SecretClueSchema)),
  setOp("data.revealChapter", z.number().int().nonnegative()),
  setOp("data.authorApproved", z.boolean()),
  setOp("data.revealSchedule", z.string()),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  unsetOp("data.revealChapter"),
  unsetOp("data.revealSchedule"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("legacyKeys", z.string()),
  appendOp("data.clues", SecretClueSchema),

  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("legacyKeys", z.string()),
]);

export const WorldRuleCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("data.ruleType", WorldRuleTypeSchema),
  setOp("data.scope", WorldRuleScopeSchema),
  setOp("data.constraints", z.array(z.string())),
  setOp("data.forbiddenAbilities", z.array(z.string())),
  setOp("data.raw", z.string()),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  unsetOp("data.forbiddenAbilities"),
  unsetOp("data.raw"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("legacyKeys", z.string()),
  appendOp("data.constraints", z.string()),
  appendOp("data.forbiddenAbilities", z.string()),

  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("legacyKeys", z.string()),
]);

export const CheatCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("data.cheatType", CheatTypeSchema),
  setOp("data.maxLevel", z.number().int().positive()),
  setOp("data.currentLevel", z.number().int().nonnegative()),
  setOp("data.progress", z.string()),
  setOp("data.abilities", z.array(z.string())),
  setOp("data.usageConstraints", z.array(z.string())),
  setOp("data.sideEffects", z.array(z.string())),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  unsetOp("data.sideEffects"),
  unsetOp("data.currentLevel"),
  unsetOp("data.progress"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("legacyKeys", z.string()),
  appendOp("data.abilities", z.string()),
  appendOp("data.usageConstraints", z.string()),
  appendOp("data.sideEffects", z.string()),

  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("legacyKeys", z.string()),
]);

export const GlossaryCodexFieldOpSchema = z.union([
  setOp("name", CodexEntryNameSchema),
  setOp("status", CodexEntryStatusSchema),
  setOp("description", z.string()),
  setOp("notes", z.string()),
  setOp("data.fields", z.record(z.string(), z.string())),
  unsetOp("description"),
  unsetOp("notes"),
  unsetOp("revealChapter"),
  unsetOp("visibilityRange"),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),

  setOp("aliases", z.array(z.string())),
  setOp("tags", z.array(z.string())),
  setOp("revealChapter", z.number().int().nonnegative()),
  setOp("visibilityRange", z.tuple([z.number(), z.number()])),
  setOp("links", z.array(CodexLinkSchema)),
  setOp("legacyKeys", z.array(z.string())),
  appendOp("aliases", z.string()),
  appendOp("tags", z.string()),
  appendOp("links", CodexLinkSchema),
  appendOp("legacyKeys", z.string()),
]);

export const CharacterCodexEntryPatchSchema = z
  .object({ kind: z.literal("character"), ops: z.array(CharacterCodexFieldOpSchema).min(1) })
  .strict();
export const HookCodexEntryPatchSchema = z
  .object({ kind: z.literal("hook"), ops: z.array(HookCodexFieldOpSchema).min(1) })
  .strict();
export const SecretCodexEntryPatchSchema = z
  .object({ kind: z.literal("secret"), ops: z.array(SecretCodexFieldOpSchema).min(1) })
  .strict();
export const WorldRuleCodexEntryPatchSchema = z
  .object({ kind: z.literal("world_rule"), ops: z.array(WorldRuleCodexFieldOpSchema).min(1) })
  .strict();
export const CheatCodexEntryPatchSchema = z
  .object({ kind: z.literal("cheat"), ops: z.array(CheatCodexFieldOpSchema).min(1) })
  .strict();
export const GlossaryCodexEntryPatchSchema = z
  .object({ kind: z.literal("glossary"), ops: z.array(GlossaryCodexFieldOpSchema).min(1) })
  .strict();

export const CodexEntryPatchSchema = z.discriminatedUnion("kind", [
  CharacterCodexEntryPatchSchema,
  HookCodexEntryPatchSchema,
  SecretCodexEntryPatchSchema,
  WorldRuleCodexEntryPatchSchema,
  CheatCodexEntryPatchSchema,
  GlossaryCodexEntryPatchSchema,
]);
export type CodexEntryPatch = z.infer<typeof CodexEntryPatchSchema>;
export type CodexFieldPatchOp = CodexEntryPatch["ops"][number];

export const CodexFieldPatchOpSchema = z.union([
  CharacterCodexFieldOpSchema,
  HookCodexFieldOpSchema,
  SecretCodexFieldOpSchema,
  WorldRuleCodexFieldOpSchema,
  CheatCodexFieldOpSchema,
  GlossaryCodexFieldOpSchema,
]);

export const CODEX_PATCH_FORBIDDEN_FIELDS = [
  "id",
  "kind",
  "version",
  "source",
  "sourceChapter",
  "createdAt",
  "updatedAt",
] as const;
