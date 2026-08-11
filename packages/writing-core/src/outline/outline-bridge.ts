import { StagedOutlineSchema } from "@muses/writing-contracts";
import type {
  ChapterSummary,
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
  StagedOutline,
} from "@muses/writing-contracts";

import { createNode, findByPipelineChapter, updateNode, updatePlanStatus } from "./outline-manager.js";

export interface ApplyChapterApprovalOptions {
  readonly createIfMissing?: boolean | undefined;
  readonly summary?: ChapterSummary | undefined;
  readonly title?: string | undefined;
}

function definedNonEmpty(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) {
    return undefined;
  }

  return value;
}

function requirePipelineChapter(node: OutlineNode): number {
  if (node.pipelineChapter === undefined) {
    throw new Error(`Outline node ${node.id} has no pipelineChapter`);
  }

  return node.pipelineChapter;
}

export function convertPlanToStagedOutline(plan: OutlineNodePlan, node: OutlineNode): StagedOutline {
  const chapter = requirePipelineChapter(node);
  return StagedOutlineSchema.parse({
    chapter,
    memo: plan.memo,
    goal: plan.goal,
    isGoldenOpening: plan.isGoldenOpening ?? false,
    ...(definedNonEmpty(plan.chapterTag) !== undefined ? { chapterTag: plan.chapterTag } : {}),
    threadRefs: [...plan.threadRefs],
    ...(definedNonEmpty(plan.brief) !== undefined ? { brief: plan.brief } : {}),
    ...(plan.wordBudget !== undefined ? { wordBudget: plan.wordBudget } : {}),
    status: "staged",
    stagedAtChapter: plan.usedContext.createdAtChapter ?? chapter,
    stagedAt: plan.createdAt,
  });
}

export interface DiscoverOutlinePlanOptions {
  /**
   * Honor the active plan regardless of status. Set when the user
   * explicitly confirmed reuse (用旧计划 in the pre-launch gate) — a
   * consumed plan from a previously completed chapter, or a stale one,
   * is exactly what they saw and accepted. Without this flag only an
   * approved plan is discovered (implicit promotion path).
   */
  readonly reuse?: boolean;
}

export function discoverOutlinePlan(
  doc: OutlineDocument,
  chapter: number,
  options: DiscoverOutlinePlanOptions = {},
): { staged: StagedOutline; planId: string; nodeId: string } | undefined {
  const node = findByPipelineChapter(doc, chapter);
  if (!node?.activePlanId) {
    return undefined;
  }

  const plan = doc.plans[node.activePlanId];
  if (!plan || plan.nodeId !== node.id) {
    return undefined;
  }
  if (plan.status !== "approved" && !options.reuse) {
    return undefined;
  }

  return {
    staged: convertPlanToStagedOutline(plan, node),
    planId: node.activePlanId,
    nodeId: node.id,
  };
}

export function applyChapterApproval(
  doc: OutlineDocument,
  chapter: number,
  wordCount: number,
  options: ApplyChapterApprovalOptions = {},
): OutlineDocument {
  const node = findByPipelineChapter(doc, chapter);
  if (!node) {
    if (!options.createIfMissing) {
      return doc;
    }
    return createBackfilledApprovedChapter(doc, chapter, wordCount, options.summary);
  }

  const titleTrim = options.title?.trim();
  let updated = updateNode(doc, node.id, {
    contentStatus: "completed",
    wordCount,
    ...(titleTrim ? { title: titleTrim } : {}),
  });
  if (node.activePlanId && updated.plans[node.activePlanId]?.status === "approved") {
    updated = updatePlanStatus(updated, node.activePlanId, "consumed");
  }

  return updated;
}

function createBackfilledApprovedChapter(
  doc: OutlineDocument,
  chapter: number,
  wordCount: number,
  summary?: ChapterSummary,
): OutlineDocument {
  const parent = chooseBackfillParent(doc, chapter);
  if (!parent) {
    return doc;
  }

  const title = summary?.title?.trim() || `第${chapter}章`;
  const synopsisSummary = summary?.events?.trim() ?? "";
  return createNode(
    doc,
    parent.parentId,
    {
      type: "chapter",
      version: 0,
      title,
      synopsis: {
        synopsisTemplate: "chapter-default",
        summary: synopsisSummary,
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: summary ? "certified" : "human_draft",
      },
      contentStatus: "completed",
      provenance: { source: "outliner" },
      children: [],
      pipelineChapter: chapter,
      wordCount,
    },
    parent.position,
  );
}

function chooseBackfillParent(
  doc: OutlineDocument,
  chapter: number,
): { parentId: string; position?: number | undefined } | undefined {
  const parentByChild = new Map<string, { parentId: string; index: number }>();
  for (const parent of Object.values(doc.nodes)) {
    parent.children.forEach((childId, index) => {
      parentByChild.set(childId, { parentId: parent.id, index });
    });
  }

  const chapters = Object.values(doc.nodes)
    .filter((node): node is OutlineNode & { pipelineChapter: number } =>
      node.type === "chapter" && node.pipelineChapter !== undefined,
    )
    .sort((a, b) => a.pipelineChapter - b.pipelineChapter);
  const previous = chapters.filter((node) => node.pipelineChapter < chapter).at(-1);
  if (previous) {
    const parent = parentByChild.get(previous.id);
    if (parent) return { parentId: parent.parentId, position: parent.index + 1 };
  }
  const next = chapters.find((node) => node.pipelineChapter > chapter);
  if (next) {
    const parent = parentByChild.get(next.id);
    if (parent) return { parentId: parent.parentId, position: parent.index };
  }

  const root = doc.nodes[doc.rootId];
  if (!root) return undefined;
  const firstVolumeId = root.children.find((childId) => doc.nodes[childId]?.type === "volume");
  return { parentId: firstVolumeId ?? doc.rootId };
}
