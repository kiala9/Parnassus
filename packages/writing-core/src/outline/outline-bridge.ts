import { StagedOutlineSchema } from "@muses/writing-contracts";
import type {
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
  StagedOutline,
} from "@muses/writing-contracts";

import { findByPipelineChapter, updateNode, updatePlanStatus } from "./outline-manager.js";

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
    status: "staged",
    stagedAtChapter: plan.usedContext.createdAtChapter ?? chapter,
    stagedAt: plan.createdAt,
  });
}

export function discoverOutlinePlan(
  doc: OutlineDocument,
  chapter: number,
): { staged: StagedOutline; planId: string; nodeId: string } | undefined {
  const node = findByPipelineChapter(doc, chapter);
  if (!node?.activePlanId) {
    return undefined;
  }

  const plan = doc.plans[node.activePlanId];
  if (!plan || plan.nodeId !== node.id || plan.status !== "approved") {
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
): OutlineDocument {
  const node = findByPipelineChapter(doc, chapter);
  if (!node) {
    return doc;
  }

  let updated = updateNode(doc, node.id, {
    contentStatus: "completed",
    wordCount,
  });
  if (node.activePlanId && updated.plans[node.activePlanId]?.status === "approved") {
    updated = updatePlanStatus(updated, node.activePlanId, "consumed");
  }

  return updated;
}
