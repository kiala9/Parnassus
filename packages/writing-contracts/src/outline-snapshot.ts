import { z } from "zod";

import { OutlineNodeSchema } from "./outline.js";

export const SnapshotTriggerSchema = z.enum(["auto", "manual"]);
export type SnapshotTrigger = z.infer<typeof SnapshotTriggerSchema>;

export const SnapshotOwnerKindSchema = z.enum(["node", "bible"]);
export type SnapshotOwnerKind = z.infer<typeof SnapshotOwnerKindSchema>;

export const OutlineContentRefSchema = z.object({
  chapterNumber: z.number().int().positive(),
  contentVersion: z.number().int().positive(),
});
export type OutlineContentRef = z.infer<typeof OutlineContentRefSchema>;

export const OutlineSnapshotPayloadSchema = z.object({
  node: OutlineNodeSchema,
  capturedNodeVersion: z.number().int().nonnegative(),
  contentRef: OutlineContentRefSchema.nullable(),
});
export type OutlineSnapshotPayload = z.infer<typeof OutlineSnapshotPayloadSchema>;

export const SnapshotRecordBaseSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  version: z.number().int().positive(),
  label: z.string(),
  trigger: SnapshotTriggerSchema,
  protected: z.boolean().default(false),
  takenAt: z.string(),
});

export const NodeSnapshotRecordSchema = SnapshotRecordBaseSchema.extend({
  ownerKind: z.literal("node"),
  payload: OutlineSnapshotPayloadSchema,
});
export type NodeSnapshotRecord = z.infer<typeof NodeSnapshotRecordSchema>;

export const SnapshotRecordSchema = NodeSnapshotRecordSchema;
export type SnapshotRecord = z.infer<typeof SnapshotRecordSchema>;
