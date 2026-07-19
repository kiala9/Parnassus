/**
 * P9·CONTRACT REOPEN-2 — Writer-facing Codex context package.
 * Required top-level slots: hardRules, selectedCharacters, cheats, glossary, trace.
 * All nested schemas strict; trace enforces token accounting.
 */
import { z } from "zod";
import {
  CharacterGrowthArcSchema,
  CharacterVoiceSchema,
  CheatCodexDataSchema,
  CodexCharacterRoleSchema,
  CodexKindSchema,
} from "./codex.js";

/** Included-trace rows (kind typed; reason/path optional diagnostics). */
export const WriterCodexTraceRecordSchema = z
  .object({
    id: z.string().min(1),
    /** Typed to the six canonical Codex kinds (rejects free-form strings). */
    kind: CodexKindSchema,
    tokens: z.number().int().nonnegative(),
    reason: z.string().optional(),
    path: z.string().optional(),
    field: z.string().optional(),
  })
  .strict();
export type WriterCodexTraceRecord = z.infer<typeof WriterCodexTraceRecordSchema>;

/**
 * Dropped-trace rows require reason + path or field at the type level
 * (compile-time + runtime).
 */
const WriterCodexTraceDroppedBase = {
  id: z.string().min(1),
  kind: CodexKindSchema,
  tokens: z.number().int().nonnegative(),
  reason: z.string().min(1),
} as const;

export const WriterCodexTraceDroppedRecordSchema = z.union([
  z
    .object({
      ...WriterCodexTraceDroppedBase,
      path: z.string().min(1),
      field: z.string().optional(),
    })
    .strict(),
  z
    .object({
      ...WriterCodexTraceDroppedBase,
      field: z.string().min(1),
      path: z.string().optional(),
    })
    .strict(),
]);
export type WriterCodexTraceDroppedRecord = z.infer<typeof WriterCodexTraceDroppedRecordSchema>;

export const WriterCodexTraceSchema = z
  .object({
    budgetTokens: z.number().int().nonnegative(),
    usedTokens: z.number().int().nonnegative(),
    included: z.array(WriterCodexTraceRecordSchema).default([]),
    dropped: z.array(WriterCodexTraceDroppedRecordSchema).default([]),
  })
  .strict()
  .superRefine((t, ctx) => {
    if (t.usedTokens > t.budgetTokens) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "usedTokens must be <= budgetTokens",
        path: ["usedTokens"],
      });
    }
    const sumIncluded = t.included.reduce((s, r) => s + r.tokens, 0);
    if (sumIncluded > t.usedTokens) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sum(included.tokens) must be <= usedTokens",
        path: ["included"],
      });
    }
  });
export type WriterCodexTrace = z.infer<typeof WriterCodexTraceSchema>;

export const WriterCodexCharacterSlotSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    role: CodexCharacterRoleSchema.optional(),
    motivation: z
      .object({
        surface: z.string(),
        hidden: z.string(),
      })
      .strict()
      .optional(),
    voice: CharacterVoiceSchema.optional(),
    weaknesses: z.array(z.string()).default([]),
    blindSpots: z.array(z.string()).default([]),
    quirkAllowlist: z.array(z.string()).default([]),
    signatureTics: z.array(z.string()).default([]),
    growthCurrentStage: z.string().optional(),
    growthArc: CharacterGrowthArcSchema.optional(),
    behavioralConstraints: z.array(z.string()).default([]),
    /** Lossless V1 role profile after migration; absent for native V2 roles. */
    legacyRoleContent: z.string().optional(),
    excerpt: z.string().optional(),
  })
  .strict();
export type WriterCodexCharacterSlot = z.infer<typeof WriterCodexCharacterSlotSchema>;

export const WriterCodexGlossarySlotSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    fields: z.record(z.string(), z.string()),
    excerpt: z.string().optional(),
  })
  .strict();
export type WriterCodexGlossarySlot = z.infer<typeof WriterCodexGlossarySlotSchema>;

export const WriterCodexCheatSlotSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    definition: CheatCodexDataSchema,
    constraints: z.array(z.string()).default([]),
    sideEffects: z.array(z.string()).default([]),
    excerpt: z.string().optional(),
  })
  .strict();
export type WriterCodexCheatSlot = z.infer<typeof WriterCodexCheatSlotSchema>;

export const WriterCodexContextSchema = z
  .object({
    hardRules: z.array(z.string()).default([]),
    selectedCharacters: z.array(WriterCodexCharacterSlotSchema).default([]),
    cheats: z.array(WriterCodexCheatSlotSchema).default([]),
    glossary: z.array(WriterCodexGlossarySlotSchema).default([]),
    trace: WriterCodexTraceSchema,
  })
  .strict();
export type WriterCodexContext = z.infer<typeof WriterCodexContextSchema>;
