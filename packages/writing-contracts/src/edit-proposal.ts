import { z } from "zod";

import { OutlineContentRefSchema } from "./outline-snapshot.js";

export const BibleEditSectionSchema = z.enum([
  "storyFrame",
  "volumeMap",
  "roles",
  "bookRules",
  "pendingHooks",
]);
export type BibleEditSection = z.infer<typeof BibleEditSectionSchema>;

export const EditAnchorSchema = z.object({
  before: z.string(),
  oldText: z.string(),
  after: z.string(),
});
export type EditAnchor = z.infer<typeof EditAnchorSchema>;

export const EditBaseRefSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bible"),
    revision: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal("node"),
    contentRef: OutlineContentRefSchema,
    nodeVersion: z.number().int().nonnegative(),
    textHash: z.string().optional(),
  }),
]);
export type EditBaseRef = z.infer<typeof EditBaseRefSchema>;

export const EditProposalTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bible"),
    section: BibleEditSectionSchema,
  }),
  z.object({
    kind: z.literal("node"),
    nodeId: z.string(),
    chapterNumber: z.number().int().positive(),
  }),
]);
export type EditProposalTarget = z.infer<typeof EditProposalTargetSchema>;

export const EditRangeSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
}).superRefine((range, ctx) => {
  if (range.end < range.start) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["end"],
      message: "range.end must be >= range.start",
    });
  }
});
export type EditRange = z.infer<typeof EditRangeSchema>;

export const EditSegmentUndoSchema = z.object({
  appliedAt: z.string(),
  ownerHashBefore: z.string(),
  ownerHashAfter: z.string(),
  rangeBefore: EditRangeSchema,
  rangeAfter: EditRangeSchema,
  oldText: z.string(),
  newText: z.string(),
  nodeContentRef: OutlineContentRefSchema.optional(),
  bibleRevision: z.number().int().nonnegative().optional(),
});
export type EditSegmentUndo = z.infer<typeof EditSegmentUndoSchema>;

export const EditSegmentStatusSchema = z.enum([
  "pending",
  "applied",
  "conflict",
  "failed",
  "reverted",
  "skipped",
  "rejected",
]);
export type EditSegmentStatus = z.infer<typeof EditSegmentStatusSchema>;

export const EditSegmentSchema = z.object({
  id: z.string(),
  anchor: EditAnchorSchema,
  newText: z.string(),
  status: EditSegmentStatusSchema.default("pending"),
  reason: z.string().optional(),
  undo: EditSegmentUndoSchema.optional(),
  appliedAt: z.string().optional(),
});
export type EditSegment = z.infer<typeof EditSegmentSchema>;

export const EditProposalStatusSchema = z.enum([
  "pending",
  "partially-applied",
  "applied",
  "resolved",
  "cancelled",
  "rejected",
]);
export type EditProposalStatus = z.infer<typeof EditProposalStatusSchema>;

export const EditProposalSchema = z.object({
  id: z.string(),
  target: EditProposalTargetSchema,
  baseRef: EditBaseRefSchema,
  status: EditProposalStatusSchema.default("pending"),
  segments: z.array(EditSegmentSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  baseOwnerHash: z.string().optional(),
  lastAppliedHash: z.string().optional(),
  latestNodeContentRef: OutlineContentRefSchema.optional(),
  latestBibleRevision: z.number().int().nonnegative().optional(),
  lastAppliedAt: z.string().optional(),
}).superRefine((proposal, ctx) => {
  if (proposal.target.kind !== proposal.baseRef.kind) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["baseRef", "kind"],
      message: "target.kind must match baseRef.kind",
    });
  }
});
export type EditProposal = z.infer<typeof EditProposalSchema>;
