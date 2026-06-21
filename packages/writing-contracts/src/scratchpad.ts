import { z } from "zod";

export const ScratchpadDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  notes: z.string().default(""),
  updatedAt: z.string(),
});
export type ScratchpadDocument = z.infer<typeof ScratchpadDocumentSchema>;
