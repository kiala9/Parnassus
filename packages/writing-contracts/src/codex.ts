import { z } from "zod";
import {
  HookStatusSchema,
  SecretKindSchema,
  SecretStatusSchema,
} from "./state.js";

export const CodexKindSchema = z.enum([
  "character",
  "hook",
  "secret",
  "world_rule",
  "cheat",
  "glossary",
]);
export type CodexKind = z.infer<typeof CodexKindSchema>;

export const CodexEntryStatusSchema = z.enum(["draft", "active", "archived"]);
export type CodexEntryStatus = z.infer<typeof CodexEntryStatusSchema>;

/**
 * Canonical entry sources only. `proposal` is never a canonical source —
 * proposals stay in CodexChangeProposal until accepted (P9·CONTRACT).
 */
export const CodexEntrySourceSchema = z.enum([
  "manual",
  "extracted",
  "migrated",
  "architect",
  "reconciler",
]);
export type CodexEntrySource = z.infer<typeof CodexEntrySourceSchema>;

/** Non-empty canonical entry id (entry / input / link target). */
export const CodexEntryIdSchema = z.string().min(1);
export type CodexEntryId = z.infer<typeof CodexEntryIdSchema>;

export const CodexLinkSchema = z
  .object({
    targetId: CodexEntryIdSchema,
    role: z.string(),
    note: z.string().optional(),
  })
  .strict();
export type CodexLink = z.infer<typeof CodexLinkSchema>;

/** Shared non-empty name invariant (canonical + input + patch set name). */
export const CodexEntryNameSchema = z.string().min(1);
export type CodexEntryName = z.infer<typeof CodexEntryNameSchema>;

/** Hook payoff timing — shared with patch set ops (type alias avoids index re-export clash). */
export const HookPayoffTimingSchema = z.enum([
  "immediate",
  "near-term",
  "mid-arc",
  "slow-burn",
  "endgame",
]);
export type CodexHookPayoffTiming = z.infer<typeof HookPayoffTimingSchema>;

/** Codex secret clue — re-exported shape for patch SSOT (id non-empty). */
export const SecretClueSchema = z
  .object({
    id: CodexEntryIdSchema,
    text: z.string(),
    plantedChapter: z.number().int().nonnegative(),
    misleading: z.boolean().optional(),
  })
  .strict();
export type SecretClue = z.infer<typeof SecretClueSchema>;

export const WorldRuleTypeSchema = z.enum([
  "power_ceiling",
  "cost_rule",
  "prohibition",
  "genre_contract",
  "general",
]);
export type WorldRuleType = z.infer<typeof WorldRuleTypeSchema>;

export const WorldRuleScopeSchema = z.enum(["universal", "regional", "factional"]);
export type WorldRuleScope = z.infer<typeof WorldRuleScopeSchema>;

export const CheatTypeSchema = z.enum(["system", "innate", "acquired", "bestowed"]);
export type CheatType = z.infer<typeof CheatTypeSchema>;

const baseCodexShape = {
  id: CodexEntryIdSchema,
  name: CodexEntryNameSchema,
  version: z.number().int().positive(),
  aliases: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  status: CodexEntryStatusSchema.default("active"),
  revealChapter: z.number().int().nonnegative().optional(),
  visibilityRange: z.tuple([z.number(), z.number()]).optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
  links: z.array(CodexLinkSchema).default([]),
  source: CodexEntrySourceSchema.default("manual"),
  sourceChapter: z.number().int().nonnegative().optional(),
  legacyKeys: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
};

export const CodexCharacterRoleSchema = z.enum([
  "protagonist",
  "antagonist",
  "ally",
  "minor",
  "mentioned",
]);

export const CharacterVoiceSchema = z
  .object({
    catchphrases: z.array(z.string()).optional(),
    dialectHints: z.array(z.string()).optional(),
    forbiddenWords: z.array(z.string()).optional(),
    sentenceLength: z.enum(["short", "medium", "long", "mixed"]).optional(),
    formalityLevel: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)])
      .optional(),
  })
  .strict();

export const CharacterGrowthMilestoneSchema = z
  .object({
    chapter: z.number().int().nonnegative(),
    /** Growth stage the character should have entered by this chapter. */
    stage: z.string().optional(),
    /** One-line contract: what this chapter must deliver. Never blank —
     * a milestone marker may not exist without its contract. */
    promise: z.string().refine((v) => v.trim().length > 0, {
      message: "promise must be non-empty",
    }),
    /** Backfilled as writing progresses; absent while unverified. */
    status: z.enum(["planned", "hit", "slipped"]).optional(),
  })
  .strict();

export const CharacterGrowthArcSchema = z
  .object({
    initialFlaw: z.string(),
    currentStage: z.string(),
    milestoneChapters: z.array(z.number().int()).default([]),
    /**
     * Verifiable milestone contracts. Optional for backward compatibility —
     * legacy data carries only bare `milestoneChapters`.
     */
    milestones: z.array(CharacterGrowthMilestoneSchema).optional(),
  })
  .strict();

export const CharacterCodexDataSchema = z
  .object({
    role: CodexCharacterRoleSchema,
    contrastDetail: z.string().optional(),
    motivation: z.object({ surface: z.string(), hidden: z.string() }).strict().optional(),
    weaknesses: z.array(z.string()).optional(),
    blindSpots: z.array(z.string()).optional(),
    quirkAllowlist: z.array(z.string()).optional(),
    signatureTics: z.array(z.string()).optional(),
    voice: CharacterVoiceSchema.optional(),
    growthArc: CharacterGrowthArcSchema.optional(),
    /** Hard behavioral locks (from book_rules / architect). Stable array; missing → []. */
    behavioralConstraints: z.array(z.string()).default([]),
    legacyRoleContent: z.string().optional(),
    currentLocation: z.string().optional(),
    currentState: z.string().optional(),
    knownInfo: z.array(z.string()).default([]),
    unknownInfo: z.array(z.string()).default([]),
  })
  .strict();

export const WorldRuleCodexDataSchema = z
  .object({
    ruleType: WorldRuleTypeSchema,
    scope: WorldRuleScopeSchema,
    constraints: z.array(z.string()).default([]),
    forbiddenAbilities: z.array(z.string()).optional(),
    raw: z.string().optional(),
  })
  .strict();

export const CheatCodexDataSchema = z
  .object({
    cheatType: CheatTypeSchema,
    maxLevel: z.number().int().positive(),
    /** Current progress level (writer / reconciler). */
    currentLevel: z.number().int().nonnegative().optional(),
    /** Free-text progress note. */
    progress: z.string().optional(),
    abilities: z.array(z.string()).default([]),
    usageConstraints: z.array(z.string()).default([]),
    sideEffects: z.array(z.string()).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.currentLevel !== undefined && d.currentLevel > d.maxLevel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "currentLevel must be <= maxLevel",
        path: ["currentLevel"],
      });
    }
  });

export const HookCodexDataSchema = z
  .object({
    description: z.string(),
    type: z.string().default("mystery"),
    startChapter: z.number().int().nonnegative(),
    expectedPayoff: z.string().optional(),
    payoffTiming: HookPayoffTimingSchema.optional(),
    promoted: z.boolean().optional(),
    coreHook: z.boolean().optional(),
    dependsOn: z.array(z.string()).optional(),
    lastAdvancedChapter: z.number().int().nonnegative().optional(),
    notes: z.string().optional(),
    hookStatus: HookStatusSchema.optional(),
  })
  .strict();

/**
 * Secret — author approval + reveal schedule gate finalization.
 * Generated secrets may be unapproved; finalize requires authorApproved + non-blank schedule.
 */
export const SecretCodexDataSchema = z
  .object({
    text: z.string(),
    secretKind: SecretKindSchema,
    status: SecretStatusSchema,
    clues: z.array(SecretClueSchema).default([]),
    revealChapter: z.number().int().nonnegative().optional(),
    /** Author confirmation gate — false for generated drafts. */
    authorApproved: z.boolean().default(false),
    /** Reveal schedule note / chapter plan (required non-blank when authorApproved). */
    revealSchedule: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.authorApproved) {
      const schedule = data.revealSchedule?.trim() ?? "";
      if (schedule.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "authorApproved secrets require a non-blank revealSchedule",
          path: ["revealSchedule"],
        });
      }
    }
  });

export const GlossaryCodexDataSchema = z
  .object({
    fields: z.record(z.string(), z.string()),
  })
  .strict();

export const CharacterCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("character"),
    data: CharacterCodexDataSchema,
  })
  .strict();
export const WorldRuleCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("world_rule"),
    data: WorldRuleCodexDataSchema,
  })
  .strict();
export const CheatCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("cheat"),
    data: CheatCodexDataSchema,
  })
  .strict();
export const HookCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("hook"),
    data: HookCodexDataSchema,
  })
  .strict();
export const SecretCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("secret"),
    data: SecretCodexDataSchema,
  })
  .strict();
export const GlossaryCodexEntrySchema = z
  .object({
    ...baseCodexShape,
    kind: z.literal("glossary"),
    data: GlossaryCodexDataSchema,
  })
  .strict();

export const CodexEntrySchema = z.discriminatedUnion("kind", [
  CharacterCodexEntrySchema,
  WorldRuleCodexEntrySchema,
  CheatCodexEntrySchema,
  HookCodexEntrySchema,
  SecretCodexEntrySchema,
  GlossaryCodexEntrySchema,
]);
export type CodexEntry = z.infer<typeof CodexEntrySchema>;

export type CharacterCodexEntry = z.infer<typeof CharacterCodexEntrySchema>;
export type WorldRuleCodexEntry = z.infer<typeof WorldRuleCodexEntrySchema>;
export type CheatCodexEntry = z.infer<typeof CheatCodexEntrySchema>;
export type HookCodexEntry = z.infer<typeof HookCodexEntrySchema>;
export type SecretCodexEntry = z.infer<typeof SecretCodexEntrySchema>;
export type GlossaryCodexEntry = z.infer<typeof GlossaryCodexEntrySchema>;

export interface BaseCodexEntry {
  id: string;
  kind: CodexKind;
  name: string;
  version: number;
  aliases: string[];
  tags: string[];
  status: CodexEntryStatus;
  revealChapter?: number;
  visibilityRange?: [number, number];
  description?: string;
  notes?: string;
  links: CodexLink[];
  source: CodexEntrySource;
  sourceChapter?: number;
  legacyKeys: string[];
  createdAt: string;
  updatedAt: string;
}

const baseCodexInputShape = {
  id: CodexEntryIdSchema.optional(),
  name: CodexEntryNameSchema,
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

export const CodexEntryInputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("character"),
      data: CharacterCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("world_rule"),
      data: WorldRuleCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("cheat"),
      data: CheatCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("hook"),
      data: HookCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("secret"),
      data: SecretCodexDataSchema,
    })
    .strict(),
  z
    .object({
      ...baseCodexInputShape,
      kind: z.literal("glossary"),
      data: GlossaryCodexDataSchema,
    })
    .strict(),
]);
export type CodexEntryInput = z.input<typeof CodexEntryInputSchema>;


/** OCC / batch failure codes. */
export const CodexBatchErrorCodeSchema = z.enum([
  "missing_id",
  "kind_mismatch",
  "version_mismatch",
  "schema",
  "duplicate_id",
  "orphan_secret",
  "unknown",
]);
export type CodexBatchErrorCode = z.infer<typeof CodexBatchErrorCodeSchema>;

export const CodexBatchErrorSchema = z
  .object({
    code: CodexBatchErrorCodeSchema,
    message: z.string(),
    id: z.string().optional(),
    expectedVersion: z.number().optional(),
    actualVersion: z.number().optional(),
  })
  .strict();
export type CodexBatchError = z.infer<typeof CodexBatchErrorSchema>;

/** Readiness blocker when corrupt canonical entry retained forensically. */
export const CodexReadinessBlockerSchema = z
  .object({
    code: z.enum(["corrupt_entry", "forensic_retained", "version_gap", "generation_blocked"]),
    message: z.string(),
    entryId: z.string().optional(),
    forensicPath: z.string().optional(),
  })
  .strict();
export type CodexReadinessBlocker = z.infer<typeof CodexReadinessBlockerSchema>;
