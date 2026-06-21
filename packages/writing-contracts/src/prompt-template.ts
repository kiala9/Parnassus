import { z } from "zod";

export const PromptVariableSchema = z.object({
  name: z.string(),
  required: z.boolean().default(false),
  description: z.string().optional(),
  defaultValue: z.string().optional(),
});
export type PromptVariable = z.infer<typeof PromptVariableSchema>;

export const PromptRevisionTriggerSchema = z.enum(["manual", "auto"]);
export type PromptRevisionTrigger = z.infer<typeof PromptRevisionTriggerSchema>;

export const PromptRevisionSchema = z.object({
  revision: z.number().int().positive(),
  body: z.string(),
  label: z.string().optional(),
  changedAt: z.string(),
  trigger: PromptRevisionTriggerSchema,
});
export type PromptRevision = z.infer<typeof PromptRevisionSchema>;

export const PromptTemplateSidecarSchema = z.object({
  schemaVersion: z.literal(1),
  meta: z.record(z.string(), z.object({
    revision: z.number().int().positive(),
    variables: z.array(PromptVariableSchema).optional(),
    updatedAt: z.string(),
  })),
  revisions: z.record(z.string(), z.array(PromptRevisionSchema)),
});
export type PromptTemplateSidecar = z.infer<typeof PromptTemplateSidecarSchema>;

export const PromptBindingEntrySchema = z.object({
  bookId: z.string(),
  enabledPromptIds: z.array(z.string()).default([]),
  updatedAt: z.string(),
});
export type PromptBindingEntry = z.infer<typeof PromptBindingEntrySchema>;

export const PromptBindingStoreShapeSchema = z.object({
  schemaVersion: z.literal(1),
  bindings: z.record(z.string(), PromptBindingEntrySchema),
});
export type PromptBindingStoreShape = z.infer<typeof PromptBindingStoreShapeSchema>;
