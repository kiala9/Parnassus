import { z } from "zod";
import { ChapterSummarySchema } from "./state.js";

export const NodeTypeSchema = z.enum(["book", "volume", "chapter", "scene", "note"]);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const ContentStatusSchema = z.enum(["planned", "drafted", "revised", "completed"]);
export type ContentStatus = z.infer<typeof ContentStatusSchema>;

export const VolumeExpansionSchema = z.enum(["expanding", "complete"]);
export type VolumeExpansion = z.infer<typeof VolumeExpansionSchema>;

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

export const OPENING_CHAPTER_MAX = 3;

export const GoldenThreeScoreSchema = z.object({
  attentionHook: z.number().min(0).max(10),
  infoGranularity: z.number().min(0).max(10),
  refractionFocus: z.number().min(0).max(10),
  emotionalImpact: z.number().min(0).max(10),
  presenceImmersion: z.number().min(0).max(10),
  settingMaterialization: z.number().min(0).max(10),
  subtractionPrinciple: z.number().min(0).max(10),
  genrePromiseDelivery: z.number().min(0).max(10),
  protagonistAppeal: z.number().min(0).max(10),
  suspenseDensity: z.number().min(0).max(10),
  totalScore: z.number().min(0).max(100),
  scoredAt: z.string(),
  scoredBy: z.enum(["auditor-agent", "human"]),
});
export type GoldenThreeScore = z.infer<typeof GoldenThreeScoreSchema>;

export const ChapterRoleSchema = z.enum([
  "setup",
  "buildup",
  "climax",
  "transition",
  "denouement",
  "filler",
]);
export type ChapterRole = z.infer<typeof ChapterRoleSchema>;

export const ChapterSelfCheckSchema = z.object({
  coreSummary: z.string(),
  infoPoints: z.array(z.string()).default([]),
  plantedHooks: z.array(z.string()).default([]),
  resolvedHooks: z.array(z.string()).default([]),
  chapterRole: ChapterRoleSchema,
  checkedAtVersion: z.number().int().nonnegative(),
  checkedBy: z.enum(["extractor-agent", "human"]),
});
export type ChapterSelfCheck = z.infer<typeof ChapterSelfCheckSchema>;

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
  expansion: VolumeExpansionSchema.optional(),
  targetChapterCount: z.number().int().positive().optional(),
  wordCount: z.number().int().nonnegative().default(0),
  activePlanId: z.string().optional(),
  latestCertificationId: z.string().optional(),
  label: z.string().optional(),
  openingScore: GoldenThreeScoreSchema.optional(),
  selfCheck: ChapterSelfCheckSchema.optional(),
  aiSummary: ChapterSummarySchema.optional(),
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
  wordBudget: z.number().int().positive().optional(),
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

// -- Proposal Status --
export const ProposalStatusSchema = z.enum(["pending", "resolved", "expired"]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const ProposalResolutionSchema = z.enum(["accepted", "rejected", "cancelled", "reverted"]);
export type ProposalResolution = z.infer<typeof ProposalResolutionSchema>;

export const ProposalModeSchema = z.enum(["cold-start", "volume-expand", "single-chapter", "chapter-create", "restructure"]);
export type ProposalMode = z.infer<typeof ProposalModeSchema>;

export const ItemStatusSchema = z.enum(["pending", "applied", "skipped", "conflict", "failed", "reverted"]);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

// -- DiffPreview (server-derived) --
export const DiffPreviewSchema = z.object({
  summary: z.string(),
  affectedNodeIds: z.array(z.string()).default([]),
  fromPath: z.string().optional(),
  toPath: z.string().optional(),
});
export type DiffPreview = z.infer<typeof DiffPreviewSchema>;

// -- DraftProposal (agent output, normalized by addProposal) --
export const DraftProposalItemSchema = z.object({
  agentItemId: z.string(),
  tempId: z.string().optional(),
  kind: z.enum(["create", "update", "delete", "move"]),
  targetNodeId: z.string().optional(),
  patch: z.unknown(),
  reason: z.string(),
  destructive: z.boolean().default(false),
  dependsOn: z.array(z.string()).default([]),
});
export type DraftProposalItem = z.infer<typeof DraftProposalItemSchema>;

export const DraftProposalSchema = z.object({
  items: z.array(DraftProposalItemSchema),
  usedContext: UsedContextSchema.optional(),
  sourceModel: z.string().optional(),
  rationale: z.string().optional(),
  volumeComplete: z.boolean().optional(),
});
export type DraftProposal = z.infer<typeof DraftProposalSchema>;

// -- OutlinerProposal (canonical, server-owned) --
export const OutlinerProposalItemSchema = z.object({
  id: z.string(),
  kind: z.enum(["create", "update", "delete", "move"]),
  targetNodeId: z.string().optional(),
  targetBeatId: z.string().optional(),
  tempRef: z.string().optional(),
  patch: z.unknown(),
  reason: z.string(),
  destructive: z.boolean(),
  canApply: z.boolean(),
  notes: z.string().optional(),
  status: ItemStatusSchema.default("pending"),
  appliedAt: z.string().optional(),
  dependsOn: z.array(z.string()).default([]),
  diffPreview: DiffPreviewSchema.optional(),
});
export type OutlinerProposalItem = z.infer<typeof OutlinerProposalItemSchema>;

export const OutlinerProposalSchema = z.object({
  id: z.string(),
  status: ProposalStatusSchema.default("pending"),
  resolution: ProposalResolutionSchema.optional(),
  mode: ProposalModeSchema,
  baseDocumentVersion: z.number().int().nonnegative(),
  items: z.array(OutlinerProposalItemSchema).default([]),
  usedContext: UsedContextSchema.prefault({}),
  sourceModel: z.string().optional(),
  sourcePromptId: z.string().optional(),
  volumeComplete: z.boolean().optional(),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
});
export type OutlinerProposal = z.infer<typeof OutlinerProposalSchema>;

// -- UndoRecord (per-item state capture at apply time) --
export const ClearedRefSchema = z.object({
  nodeId: z.string(),
  field: z.enum(["activePlanId", "latestCertificationId"]),
  value: z.string(),
});

export const DeletedBundleSchema = z.object({
  deletedRootId: z.string(),
  subtree: z.array(OutlineNodeSchema),
  plans: z.array(OutlineNodePlanSchema),
  certifications: z.array(CertificationRecordSchema),
  codexLinks: z.array(OutlineCodexLinkSchema),
  parentId: z.string(),
  positionInParent: z.number().int().nonnegative(),
  clearedRefs: z.array(ClearedRefSchema),
});
export type DeletedBundle = z.infer<typeof DeletedBundleSchema>;

export const UndoRecordSchema = z.object({
  itemId: z.string(),
  kind: z.enum(["create", "update", "delete", "move"]),
  resolvedTargetNodeId: z.string().optional(),
  createdNodeId: z.string().optional(),
  deletedBundle: DeletedBundleSchema.optional(),
  previousNode: OutlineNodeSchema.optional(),
  previousParentId: z.string().optional(),
  previousPosition: z.number().int().nonnegative().optional(),
});
export type UndoRecord = z.infer<typeof UndoRecordSchema>;

export const CascadeUndoSchema = z.object({
  staledNodes: z.array(z.object({
    nodeId: z.string(),
    priorReviewState: ReviewStateSchema,
    priorVersion: z.number().int(),
  })),
  staledPlans: z.array(z.object({
    planId: z.string(),
    priorStatus: PlanStatusSchema,
  })),
  addedImpactIds: z.array(z.string()),
});
export type CascadeUndo = z.infer<typeof CascadeUndoSchema>;

export const VolumeExpansionUndoSchema = z.object({
  volumeId: z.string(),
  priorExpansion: VolumeExpansionSchema.optional(),
});
export type VolumeExpansionUndo = z.infer<typeof VolumeExpansionUndoSchema>;

export const TransactionJournalSchema = z.object({
  proposalId: z.string(),
  applyId: z.string(),
  appliedAtVersion: z.number().int().nonnegative(),
  expiresAt: z.string(),
  itemRecords: z.array(UndoRecordSchema),
  cascadeUndo: CascadeUndoSchema,
  priorItemStatuses: z.record(z.string(), ItemStatusSchema),
  tempIdMap: z.record(z.string(), z.string()).default({}),
  volumeExpansionUndo: VolumeExpansionUndoSchema.optional(),
});
export type TransactionJournal = z.infer<typeof TransactionJournalSchema>;

// -- ProposalImpact (cascade badge) --
export const ProposalImpactSeveritySchema = z.enum(["auto-staled", "needs-review"]);

export const ProposalImpactSchema = z.object({
  id: z.string(),
  sourceProposalId: z.string(),
  sourceNodeId: z.string(),
  affectedNodeId: z.string(),
  severity: ProposalImpactSeveritySchema,
  reason: z.string(),
  createdAt: z.string(),
  reviewedAt: z.string().optional(),
});
export type ProposalImpact = z.infer<typeof ProposalImpactSchema>;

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
  transactionJournals: z.record(z.string(), TransactionJournalSchema).default({}),
  proposalImpacts: z.record(z.string(), ProposalImpactSchema).default({}),
  codexLinks: z.record(z.string(), OutlineCodexLinkSchema).default({}),
  synopsisTemplates: z.record(z.string(), SynopsisTemplateSchema).default({}),
  consolidationSummaries: z.array(ChapterSummarySchema).optional(),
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

    if (
      node.openingScore !== undefined &&
      (node.type !== "chapter" ||
        node.pipelineChapter === undefined ||
        node.pipelineChapter > OPENING_CHAPTER_MAX)
    ) {
      addCustomIssue(
        ctx,
        `node ${nodeId}: openingScore is only valid on an opening chapter (type=chapter, pipelineChapter 1-${OPENING_CHAPTER_MAX})`,
      );
    }
    if (node.selfCheck !== undefined && node.type !== "chapter") {
      addCustomIssue(ctx, `node ${nodeId}: selfCheck is only valid on a chapter node`);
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
