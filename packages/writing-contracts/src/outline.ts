import { z } from "zod";

export const NodeTypeSchema = z.enum(["book", "volume", "chapter", "scene", "note"]);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const ContentStatusSchema = z.enum(["planned", "drafted", "revised", "completed"]);
export type ContentStatus = z.infer<typeof ContentStatusSchema>;

export const ReviewStateSchema = z.enum(["ai_draft", "human_draft", "edited", "certified", "stale"]);
export type ReviewState = z.infer<typeof ReviewStateSchema>;

export const BeatKindSchema = z.enum([
  "premise",
  "conflict",
  "hook",
  "turn",
  "climax",
  "payoff",
  "reveal",
  "escalation",
  "custom",
]);
export type BeatKind = z.infer<typeof BeatKindSchema>;

export const ProvenanceSchema = z.object({
  source: z.enum(["human", "outliner", "outliner-edited"]),
  sourceModel: z.string().optional(),
  sourcePromptId: z.string().optional(),
  acceptedAt: z.string().optional(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const BeatSchema = z.object({
  id: z.string(),
  kind: BeatKindSchema,
  label: z.string().optional(),
  text: z.string(),
  codexLinkIds: z.array(z.string()).default([]),
  requiredForPlan: z.boolean().optional(),
  provenance: ProvenanceSchema,
});
export type Beat = z.infer<typeof BeatSchema>;

export const OutlineSynopsisConstraintsSchema = z.object({
  targetWords: z.number().int().positive().optional(),
  mustInclude: z.array(z.string()).default([]),
  mustAvoid: z.array(z.string()).default([]),
  pov: z.string().optional(),
  timeRange: z.string().optional(),
});
export type OutlineSynopsisConstraints = z.infer<typeof OutlineSynopsisConstraintsSchema>;

export const OutlineNodeSynopsisSchema = z.object({
  synopsisTemplate: z.string().default("chapter-default"),
  summary: z.string().default(""),
  beats: z.array(BeatSchema).default([]),
  constraints: OutlineSynopsisConstraintsSchema.prefault({}),
  reviewState: ReviewStateSchema.default("human_draft"),
});
export type OutlineNodeSynopsis = z.infer<typeof OutlineNodeSynopsisSchema>;

export const OutlineCodexLinkSchema = z.object({
  id: z.string(),
  nodeId: z.string(),
  beatId: z.string().optional(),
  entryId: z.string(),
  role: z.string(),
  sourceSpan: z.string().optional(),
  resolvedName: z.string(),
  entryVersion: z.string().optional(),
  visibilityRange: z.tuple([z.number(), z.number()]).optional(),
  revealChapter: z.number().int().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutlineCodexLink = z.infer<typeof OutlineCodexLinkSchema>;

export const OutlineNodeSchema = z.object({
  id: z.string(),
  type: NodeTypeSchema,
  version: z.number().int().nonnegative().default(0),
  title: z.string(),
  synopsis: OutlineNodeSynopsisSchema.prefault({}),
  contentStatus: ContentStatusSchema.default("planned"),
  provenance: ProvenanceSchema,
  children: z.array(z.string()).default([]),
  pipelineChapter: z.number().int().positive().optional(),
  wordCount: z.number().int().nonnegative().default(0),
  activePlanId: z.string().optional(),
  latestCertificationId: z.string().optional(),
  label: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutlineNode = z.infer<typeof OutlineNodeSchema>;

export const UsedContextSchema = z.object({
  bibleSections: z.array(z.string()).default([]),
  codexEntryIds: z.array(z.string()).default([]),
  neighborNodes: z.array(z.object({ nodeId: z.string(), version: z.number() })).default([]),
  chapterSummaries: z.array(z.object({ nodeId: z.string(), hash: z.string() })).default([]),
  userPromptId: z.string().optional(),
  createdAtChapter: z.number().int().optional(),
});
export type UsedContext = z.infer<typeof UsedContextSchema>;

export const PlanStatusSchema = z.enum(["draft", "approved", "consumed", "stale"]);
export type PlanStatus = z.infer<typeof PlanStatusSchema>;

export const OutlineNodePlanSchema = z.object({
  id: z.string(),
  nodeId: z.string(),
  memo: z.string(),
  goal: z.string(),
  threadRefs: z.array(z.string()).default([]),
  brief: z.string().optional(),
  status: PlanStatusSchema.default("draft"),
  derivedFromNodeVersion: z.number().int(),
  resolvedCodexSnapshot: z.record(z.string(), z.string()).default({}),
  usedContext: UsedContextSchema.prefault({}),
  source: z.enum(["planner", "legacy-staged-outline"]),
  legacyStatus: z.string().optional(),
  isGoldenOpening: z.boolean().optional(),
  chapterTag: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutlineNodePlan = z.infer<typeof OutlineNodePlanSchema>;

export const CertificationRecordSchema = z.object({
  id: z.string(),
  scope: z.enum(["chapter", "volume", "book"]),
  nodeId: z.string(),
  outlineVersion: z.number().int(),
  nodeVersion: z.number().int(),
  certifiedBy: z.string(),
  certifiedAt: z.string(),
  notes: z.string().optional(),
  supersededByEditId: z.string().optional(),
});
export type CertificationRecord = z.infer<typeof CertificationRecordSchema>;

export const ProposalStatusSchema = z.enum(["pending", "accepted", "rejected", "expired"]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const OutlinerProposalItemSchema = z.object({
  kind: z.enum(["create", "update", "delete", "move"]),
  targetNodeId: z.string().optional(),
  targetBeatId: z.string().optional(),
  oldSnapshot: z.unknown().optional(),
  patch: z.unknown(),
  reason: z.string(),
  destructive: z.boolean(),
  canApply: z.boolean(),
  notes: z.string().optional(),
});
export type OutlinerProposalItem = z.infer<typeof OutlinerProposalItemSchema>;

export const OutlinerProposalSchema = z.object({
  id: z.string(),
  status: ProposalStatusSchema.default("pending"),
  items: z.array(OutlinerProposalItemSchema).default([]),
  usedContext: UsedContextSchema.prefault({}),
  sourceModel: z.string().optional(),
  sourcePromptId: z.string().optional(),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
});
export type OutlinerProposal = z.infer<typeof OutlinerProposalSchema>;

export const SynopsisTemplateSchema = z.object({
  id: z.string(),
  label: z.string(),
  nodeType: NodeTypeSchema,
  requiredBeats: z.array(BeatKindSchema).default([]),
  optionalBeats: z.array(BeatKindSchema).default([]),
});
export type SynopsisTemplate = z.infer<typeof SynopsisTemplateSchema>;

const OutlineDocumentBaseSchema = z.object({
  schemaVersion: z.literal(1),
  bookId: z.string(),
  version: z.number().int().nonnegative().default(0),
  rootId: z.string(),
  nodes: z.record(z.string(), OutlineNodeSchema).default({}),
  plans: z.record(z.string(), OutlineNodePlanSchema).default({}),
  certifications: z.record(z.string(), CertificationRecordSchema).default({}),
  proposals: z.record(z.string(), OutlinerProposalSchema).default({}),
  codexLinks: z.record(z.string(), OutlineCodexLinkSchema).default({}),
  synopsisTemplates: z.record(z.string(), SynopsisTemplateSchema).default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const addCustomIssue = (ctx: z.RefinementCtx, message: string): void => {
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    message,
  });
};

const nodeTypeRank: Record<Exclude<NodeType, "note">, number> = {
  book: 0,
  volume: 1,
  chapter: 2,
  scene: 3,
};

const isValidChildType = (parentType: NodeType, childType: NodeType): boolean => {
  if (childType === "note") {
    return true;
  }
  if (parentType === "note") {
    return false;
  }

  return nodeTypeRank[childType] > nodeTypeRank[parentType];
};

export const OutlineDocumentSchema = OutlineDocumentBaseSchema.superRefine((document, ctx) => {
  const root = document.nodes[document.rootId];
  if (!root) {
    addCustomIssue(ctx, `rootId must reference an existing node: ${document.rootId}`);
  } else if (root.type !== "book") {
    addCustomIssue(ctx, "root node must be type book");
  }

  const parentByChildId = new Map<string, string>();
  const chapterByPipelineChapter = new Map<number, string>();

  for (const [nodeId, node] of Object.entries(document.nodes)) {
    const seenChildren = new Set<string>();

    for (const childId of node.children) {
      if (seenChildren.has(childId)) {
        addCustomIssue(ctx, `node ${nodeId} children must not contain duplicate child ${childId}`);
      }
      seenChildren.add(childId);

      const child = document.nodes[childId];
      if (!child) {
        addCustomIssue(ctx, `child ${childId} referenced by ${nodeId} must exist`);
        continue;
      }

      const existingParentId = parentByChildId.get(childId);
      if (existingParentId && existingParentId !== nodeId) {
        addCustomIssue(ctx, `node ${childId} must have at most one parent`);
      } else {
        parentByChildId.set(childId, nodeId);
      }

      if (!isValidChildType(node.type, child.type)) {
        addCustomIssue(
          ctx,
          `node ${childId} of type ${child.type} cannot be a child of ${nodeId} type ${node.type}`,
        );
      }
    }

    if (node.type === "chapter" && node.pipelineChapter !== undefined) {
      const existingChapterId = chapterByPipelineChapter.get(node.pipelineChapter);
      if (existingChapterId && existingChapterId !== nodeId) {
        addCustomIssue(
          ctx,
          `pipelineChapter ${node.pipelineChapter} must be unique across chapter nodes`,
        );
      } else {
        chapterByPipelineChapter.set(node.pipelineChapter, nodeId);
      }
    }

    if (node.activePlanId && !document.plans[node.activePlanId]) {
      addCustomIssue(
        ctx,
        `activePlanId ${node.activePlanId} on node ${nodeId} must reference an existing plan`,
      );
    }

    if (node.latestCertificationId && !document.certifications[node.latestCertificationId]) {
      addCustomIssue(
        ctx,
        `latestCertificationId ${node.latestCertificationId} on node ${nodeId} must reference an existing certification`,
      );
    }
  }

  for (const [linkId, link] of Object.entries(document.codexLinks)) {
    const node = document.nodes[link.nodeId];
    if (!node) {
      addCustomIssue(ctx, `codexLink ${linkId} must reference an existing node ${link.nodeId}`);
      continue;
    }

    if (link.beatId) {
      const hasBeat = node.synopsis.beats.some((beat) => beat.id === link.beatId);
      if (!hasBeat) {
        addCustomIssue(ctx, `codexLink ${linkId} beatId ${link.beatId} must exist on node ${link.nodeId}`);
      }
    }
  }

  for (const [nodeId, node] of Object.entries(document.nodes)) {
    for (const beat of node.synopsis.beats) {
      for (const linkId of beat.codexLinkIds) {
        const link = document.codexLinks[linkId];
        if (!link) {
          addCustomIssue(ctx, `beat ${beat.id} on node ${nodeId} references missing codexLink ${linkId}`);
          continue;
        }

        if (link.nodeId !== nodeId) {
          addCustomIssue(
            ctx,
            `beat ${beat.id} on node ${nodeId} codexLink ${linkId} must reference the same node`,
          );
        }

        if (link.beatId && link.beatId !== beat.id) {
          addCustomIssue(
            ctx,
            `beat ${beat.id} on node ${nodeId} codexLink ${linkId} beatId must match when set`,
          );
        }
      }
    }
  }

  if (!root) {
    return;
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (nodeId: string): void => {
    if (visiting.has(nodeId)) {
      addCustomIssue(ctx, `cycle detected at node ${nodeId}`);
      return;
    }

    if (visited.has(nodeId)) {
      return;
    }

    const node = document.nodes[nodeId];
    if (!node) {
      return;
    }

    visiting.add(nodeId);
    for (const childId of node.children) {
      visit(childId);
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
  };

  for (const nodeId of Object.keys(document.nodes)) {
    visit(nodeId);
  }
});
export type OutlineDocument = z.infer<typeof OutlineDocumentSchema>;
