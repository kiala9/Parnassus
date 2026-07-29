/**
 * P9·CONTRACT REOPEN-2 — StoryFrameDocumentV2 four fixed typed cards.
 * Semantic target is card-discriminated so invalid field pairs are rejected.
 */
import { z } from "zod";
import { SynopsisSubmissionSchema } from "./synopsis.js";

export const STORY_FRAME_CARD_ORDER = [
  "theme_tone",
  "conflict_stakes",
  "stage_layers",
  "ending_objective",
] as const;
export type StoryFrameCardId = (typeof STORY_FRAME_CARD_ORDER)[number];
export const StoryFrameCardIdSchema = z.enum(STORY_FRAME_CARD_ORDER);

export const StoryFrameThemeToneCardSchema = z
  .object({
    id: z.literal("theme_tone"),
    theme: z.string().min(1),
    tone: z.string().min(1),
    emotionalPromise: z.string().min(1),
    protagonistDirection: z.string().min(1),
  })
  .strict();
export type StoryFrameThemeToneCard = z.infer<typeof StoryFrameThemeToneCardSchema>;

export const StoryFrameConflictStakesCardSchema = z
  .object({
    id: z.literal("conflict_stakes"),
    coreConflict: z.string().min(1),
    stakes: z.string().min(1),
    protagonistEntryId: z.string().min(1),
    opponentEntryIds: z.array(z.string().min(1)).min(2),
  })
  .strict();
export type StoryFrameConflictStakesCard = z.infer<typeof StoryFrameConflictStakesCardSchema>;

export const StoryFrameStageLayersCardSchema = z
  .object({
    id: z.literal("stage_layers"),
    frontstage: z.string().min(1),
    backstage: z.string().min(1),
  })
  .strict();
export type StoryFrameStageLayersCard = z.infer<typeof StoryFrameStageLayersCardSchema>;

export const StoryFrameEndingObjectiveCardSchema = z
  .object({
    id: z.literal("ending_objective"),
    finalImage: z.string().min(1),
    objective: z.string().min(1),
  })
  .strict();
export type StoryFrameEndingObjectiveCard = z.infer<typeof StoryFrameEndingObjectiveCardSchema>;

export const StoryFrameCardSchema = z.discriminatedUnion("id", [
  StoryFrameThemeToneCardSchema,
  StoryFrameConflictStakesCardSchema,
  StoryFrameStageLayersCardSchema,
  StoryFrameEndingObjectiveCardSchema,
]);
export type StoryFrameCard = z.infer<typeof StoryFrameCardSchema>;

export const StoryFrameDocumentV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    cards: z.tuple([
      StoryFrameThemeToneCardSchema,
      StoryFrameConflictStakesCardSchema,
      StoryFrameStageLayersCardSchema,
      StoryFrameEndingObjectiveCardSchema,
    ]),
  })
  .strict();
export type StoryFrameDocumentV2 = z.infer<typeof StoryFrameDocumentV2Schema>;

/**
 * Architect's Story Frame delivery. `synopsis` remains optional only so
 * interrupted drafts from the former combined protocol can still resume; new
 * generation assigns reader-facing copy to the standalone Synopsis agent.
 */
export const StoryFrameSubmissionSchema = z
  .object({
    synopsis: SynopsisSubmissionSchema.optional(),
    storyFrameDocument: StoryFrameDocumentV2Schema,
  })
  .strict();
export type StoryFrameSubmission = z.infer<typeof StoryFrameSubmissionSchema>;

/** Streaming partial cards — only that card's fields allowed; all content fields optional. */
export const StoryFrameThemeTonePartialCardSchema = z
  .object({
    id: z.literal("theme_tone"),
    theme: z.string().min(1).optional(),
    tone: z.string().min(1).optional(),
    emotionalPromise: z.string().min(1).optional(),
    protagonistDirection: z.string().min(1).optional(),
  })
  .strict();
export const StoryFrameConflictStakesPartialCardSchema = z
  .object({
    id: z.literal("conflict_stakes"),
    coreConflict: z.string().min(1).optional(),
    stakes: z.string().min(1).optional(),
    protagonistEntryId: z.string().min(1).optional(),
    opponentEntryIds: z.array(z.string().min(1)).optional(),
  })
  .strict();
export const StoryFrameStageLayersPartialCardSchema = z
  .object({
    id: z.literal("stage_layers"),
    frontstage: z.string().min(1).optional(),
    backstage: z.string().min(1).optional(),
  })
  .strict();
export const StoryFrameEndingObjectivePartialCardSchema = z
  .object({
    id: z.literal("ending_objective"),
    finalImage: z.string().min(1).optional(),
    objective: z.string().min(1).optional(),
  })
  .strict();

export const StoryFramePartialCardSchema = z.discriminatedUnion("id", [
  StoryFrameThemeTonePartialCardSchema,
  StoryFrameConflictStakesPartialCardSchema,
  StoryFrameStageLayersPartialCardSchema,
  StoryFrameEndingObjectivePartialCardSchema,
]);
export type StoryFramePartialCard = z.infer<typeof StoryFramePartialCardSchema>;

/**
 * Streaming partial document — typed per-card partials, max 4, unique ids,
 * and strictly non-decreasing STORY_FRAME_CARD_ORDER.
 */
export const StoryFramePartialDocumentSchema = z
  .object({
    schemaVersion: z.literal(2),
    incomplete: z.literal(true),
    cards: z.array(StoryFramePartialCardSchema).max(4),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    let lastIdx = -1;
    for (let i = 0; i < doc.cards.length; i++) {
      const card = doc.cards[i]!;
      if (seen.has(card.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate card ${card.id}`,
          path: ["cards", i, "id"],
        });
      }
      seen.add(card.id);
      const idx = STORY_FRAME_CARD_ORDER.indexOf(card.id);
      if (idx < 0 || idx <= lastIdx) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "cards out of canonical order",
          path: ["cards", i],
        });
      }
      lastIdx = idx;
    }
  });
export type StoryFramePartialDocument = z.infer<typeof StoryFramePartialDocumentSchema>;

export const STORY_FRAME_CARD_FIELDS: Record<StoryFrameCardId, readonly string[]> = {
  theme_tone: ["theme", "tone", "emotionalPromise", "protagonistDirection"],
  conflict_stakes: ["coreConflict", "stakes", "protagonistEntryId", "opponentEntryIds"],
  stage_layers: ["frontstage", "backstage"],
  ending_objective: ["finalImage", "objective"],
};

/** Card-discriminated semantic target — invalid pairs like theme_tone/objective rejected. */
export const StoryFrameSemanticTargetSchema = z.discriminatedUnion("cardId", [
  z
    .object({
      section: z.literal("story_frame"),
      cardId: z.literal("theme_tone"),
      field: z.enum(["theme", "tone", "emotionalPromise", "protagonistDirection"]),
    })
    .strict(),
  z
    .object({
      section: z.literal("story_frame"),
      cardId: z.literal("conflict_stakes"),
      field: z.enum(["coreConflict", "stakes", "protagonistEntryId", "opponentEntryIds"]),
    })
    .strict(),
  z
    .object({
      section: z.literal("story_frame"),
      cardId: z.literal("stage_layers"),
      field: z.enum(["frontstage", "backstage"]),
    })
    .strict(),
  z
    .object({
      section: z.literal("story_frame"),
      cardId: z.literal("ending_objective"),
      field: z.enum(["finalImage", "objective"]),
    })
    .strict(),
]);
export type StoryFrameSemanticTarget = z.infer<typeof StoryFrameSemanticTargetSchema>;
export type StoryFrameFieldName = StoryFrameSemanticTarget["field"];

export function isCompleteStoryFrameDocument(
  doc: StoryFrameDocumentV2 | StoryFramePartialDocument,
): doc is StoryFrameDocumentV2 {
  if ("incomplete" in doc && doc.incomplete) return false;
  return StoryFrameDocumentV2Schema.safeParse(doc).success;
}
