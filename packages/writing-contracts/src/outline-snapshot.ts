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

export const BibleRevisionSourceSchema = z.enum(["architect", "manual", "ai-revise", "user-live-edit"]);
export type BibleRevisionSource = z.infer<typeof BibleRevisionSourceSchema>;

export const BibleSnapshotPayloadSchema = z.object({
  content: z.string(),
  source: BibleRevisionSourceSchema,
  baseRevision: z.number().int().nonnegative().optional(),
  diffStats: z.object({
    added: z.number().int(),
    removed: z.number().int(),
  }).optional(),
});
export type BibleSnapshotPayload = z.infer<typeof BibleSnapshotPayloadSchema>;

export const BibleSnapshotRecordSchema = SnapshotRecordBaseSchema.extend({
  ownerKind: z.literal("bible"),
  payload: BibleSnapshotPayloadSchema,
});
export type BibleSnapshotRecord = z.infer<typeof BibleSnapshotRecordSchema>;

export const SnapshotRecordSchema = z.discriminatedUnion("ownerKind", [
  NodeSnapshotRecordSchema,
  BibleSnapshotRecordSchema,
]);
export type SnapshotRecord = z.infer<typeof SnapshotRecordSchema>;
