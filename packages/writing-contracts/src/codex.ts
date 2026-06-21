import { z } from "zod";
import { HookStatusSchema } from "./state.js";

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

export const CodexEntrySourceSchema = z.enum(["manual", "extracted", "migrated"]);
export type CodexEntrySource = z.infer<typeof CodexEntrySourceSchema>;

export const CodexLinkSchema = z.object({
  targetId: z.string(),
  role: z.string(),
  note: z.string().optional(),
});
export type CodexLink = z.infer<typeof CodexLinkSchema>;

const baseCodexShape = {
  id: z.string(),
  name: z.string(),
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

export const CharacterVoiceSchema = z.object({
  catchphrases: z.array(z.string()).optional(),
  dialectHints: z.array(z.string()).optional(),
  forbiddenWords: z.array(z.string()).optional(),
  sentenceLength: z.enum(["short", "medium", "long", "mixed"]).optional(),
  formalityLevel: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]).optional(),
});

export const CharacterGrowthArcSchema = z.object({
  initialFlaw: z.string(),
  currentStage: z.string(),
  milestoneChapters: z.array(z.number().int()).default([]),
});

export const CharacterCodexDataSchema = z.object({
  role: CodexCharacterRoleSchema,
  contrastDetail: z.string().optional(),
  motivation: z.object({ surface: z.string(), hidden: z.string() }).optional(),
  weaknesses: z.array(z.string()).optional(),
  blindSpots: z.array(z.string()).optional(),
  quirkAllowlist: z.array(z.string()).optional(),
  signatureTics: z.array(z.string()).optional(),
  voice: CharacterVoiceSchema.optional(),
  growthArc: CharacterGrowthArcSchema.optional(),
  legacyRoleContent: z.string().optional(),
  currentLocation: z.string().optional(),
  currentState: z.string().optional(),
  knownInfo: z.array(z.string()).default([]),
  unknownInfo: z.array(z.string()).default([]),
});

export const WorldRuleCodexDataSchema = z.object({
  ruleType: z.enum(["power_ceiling", "cost_rule", "prohibition", "genre_contract", "general"]),
  scope: z.enum(["universal", "regional", "factional"]),
  constraints: z.array(z.string()).default([]),
  forbiddenAbilities: z.array(z.string()).optional(),
  raw: z.string().optional(),
});

export const CheatCodexDataSchema = z.object({
  cheatType: z.enum(["system", "innate", "acquired", "bestowed"]),
  maxLevel: z.number().int().positive(),
  abilities: z.array(z.string()).default([]),
  usageConstraints: z.array(z.string()).default([]),
  sideEffects: z.array(z.string()).optional(),
});

export const HookCodexDataSchema = z.object({
  description: z.string(),
  type: z.string().default("mystery"),
  startChapter: z.number().int().nonnegative(),
  expectedPayoff: z.string().optional(),
  payoffTiming: z.enum(["immediate", "near-term", "mid-arc", "slow-burn", "endgame"]).optional(),
  promoted: z.boolean().optional(),
  coreHook: z.boolean().optional(),
  dependsOn: z.array(z.string()).optional(),
  lastAdvancedChapter: z.number().int().nonnegative().optional(),
  notes: z.string().optional(),
  hookStatus: HookStatusSchema.optional(),
});

export const SecretCodexDataSchema = z.object({
  text: z.string(),
  secretKind: z.enum(["culprit", "trick", "motive", "identity", "other"]),
  status: z.enum(["hidden", "revealed", "retracted"]),
  clues: z.array(z.object({
    id: z.string(),
    text: z.string(),
    plantedChapter: z.number().int().nonnegative(),
    misleading: z.boolean().optional(),
  })).default([]),
  revealChapter: z.number().int().nonnegative().optional(),
});

export const GlossaryCodexDataSchema = z.object({
  fields: z.record(z.string(), z.string()),
});

export const CharacterCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("character"),
  data: CharacterCodexDataSchema,
});
export const WorldRuleCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("world_rule"),
  data: WorldRuleCodexDataSchema,
});
export const CheatCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("cheat"),
  data: CheatCodexDataSchema,
});
export const HookCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("hook"),
  data: HookCodexDataSchema,
});
export const SecretCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("secret"),
  data: SecretCodexDataSchema,
});
export const GlossaryCodexEntrySchema = z.object({
  ...baseCodexShape,
  kind: z.literal("glossary"),
  data: GlossaryCodexDataSchema,
});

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
  id: z.string().optional(),
  name: z.string(),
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
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("character"),
    data: CharacterCodexDataSchema,
  }),
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("world_rule"),
    data: WorldRuleCodexDataSchema,
  }),
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("cheat"),
    data: CheatCodexDataSchema,
  }),
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("hook"),
    data: HookCodexDataSchema,
  }),
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("secret"),
    data: SecretCodexDataSchema,
  }),
  z.object({
    ...baseCodexInputShape,
    kind: z.literal("glossary"),
    data: GlossaryCodexDataSchema,
  }),
]);
export type CodexEntryInput = z.input<typeof CodexEntryInputSchema>;

const codexPatchBaseSchema = z.object({
  name: z.string(),
  aliases: z.array(z.string()),
  tags: z.array(z.string()),
  status: CodexEntryStatusSchema,
  revealChapter: z.number().int().nonnegative(),
  visibilityRange: z.tuple([z.number(), z.number()]),
}).partial();

export const CodexEntryPatchSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("character"),
    base: codexPatchBaseSchema.optional(),
    data: CharacterCodexDataSchema.partial().optional(),
  }),
  z.object({
    kind: z.literal("hook"),
    base: codexPatchBaseSchema.optional(),
    data: HookCodexDataSchema.partial().optional(),
  }),
]);
export type CodexEntryPatch = z.input<typeof CodexEntryPatchSchema>;

export const CodexOpSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("upsert"), entry: CodexEntryInputSchema }),
  z.object({ type: z.literal("patch"), id: z.string(), patch: CodexEntryPatchSchema }),
  z.object({ type: z.literal("archive"), id: z.string() }),
]);
export type CodexOp = z.input<typeof CodexOpSchema>;
