import { randomUUID } from "node:crypto";

import { OPENING_CHAPTER_MAX, OutlineDocumentSchema } from "@muses/writing-contracts";
import type {
  CertificationRecord,
  ChapterSelfCheck,
  GoldenThreeScore,
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
  OutlineNodeSynopsis,
  PlanStatus,
  VolumeExpansion,
} from "@muses/writing-contracts";

export type OutlineNodePatch = Partial<
  Pick<
    OutlineNode,
    | "title"
    | "contentStatus"
    | "wordCount"
    | "label"
    | "pipelineChapter"
    | "activePlanId"
    | "latestCertificationId"
    | "targetChapterCount"
  >
>;

export function timestampAfter(...references: Array<string | undefined>): string {
  const now = new Date();
  const latestReference = references.reduce<number>((latest, reference) => {
    if (!reference) {
      return latest;
    }

    const time = Date.parse(reference);
    return Number.isNaN(time) ? latest : Math.max(latest, time);
  }, 0);

  if (now.getTime() <= latestReference) {
    return new Date(latestReference + 1).toISOString();
  }

  return now.toISOString();
}

export function validate(document: OutlineDocument): OutlineDocument {
  return OutlineDocumentSchema.parse(document);
}

export function stamp(document: OutlineDocument, updatedAt?: string): OutlineDocument {
  return {
    ...document,
    version: document.version + 1,
    updatedAt: updatedAt ?? timestampAfter(document.updatedAt),
  };
}

function insertChild(children: string[], childId: string, position?: number): string[] {
  if (position === undefined || !Number.isInteger(position) || position < 0 || position > children.length) {
    return [...children, childId];
  }

  return [...children.slice(0, position), childId, ...children.slice(position)];
}

export function collectSubtreeIds(document: OutlineDocument, nodeId: string): Set<string> {
  const ids = new Set<string>();
  const visit = (currentId: string): void => {
    if (ids.has(currentId)) {
      return;
    }

    ids.add(currentId);
    for (const childId of document.nodes[currentId]?.children ?? []) {
      visit(childId);
    }
  };

  visit(nodeId);
  return ids;
}

function findParentId(document: OutlineDocument, nodeId: string): string | undefined {
  return Object.values(document.nodes).find((node) => node.children.includes(nodeId))?.id;
}

export function getNode(document: OutlineDocument, nodeId: string): OutlineNode | undefined {
  return document.nodes[nodeId];
}

export function getChildren(document: OutlineDocument, nodeId: string): OutlineNode[] {
  return (document.nodes[nodeId]?.children ?? [])
    .map((childId) => document.nodes[childId])
    .filter((node): node is OutlineNode => node !== undefined);
}

export function getAncestors(document: OutlineDocument, nodeId: string): OutlineNode[] {
  const ancestors: OutlineNode[] = [];
  let currentId: string | undefined = nodeId;

  while (currentId) {
    const parentId = findParentId(document, currentId);
    if (!parentId) {
      break;
    }

    const parent = document.nodes[parentId];
    if (!parent) {
      break;
    }

    ancestors.push(parent);
    currentId = parentId;
  }

  return ancestors;
}

export function findByPipelineChapter(document: OutlineDocument, chapter: number): OutlineNode | undefined {
  return Object.values(document.nodes).find(
    (node) => node.type === "chapter" && node.pipelineChapter === chapter,
  );
}

export function createNode(
  document: OutlineDocument,
  parentId: string,
  input: Omit<OutlineNode, "id" | "createdAt" | "updatedAt">,
  position?: number,
): OutlineDocument {
  const parent = document.nodes[parentId];
  if (!parent) {
    throw new Error(`Parent node not found: ${parentId}`);
  }

  const now = timestampAfter(document.updatedAt);
  const nodeId = randomUUID();
  const node: OutlineNode = {
    ...input,
    id: nodeId,
    children: [...input.children],
    createdAt: now,
    updatedAt: now,
  };
  const updatedParent: OutlineNode = {
    ...parent,
    children: insertChild(parent.children, nodeId, position),
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [parentId]: updatedParent,
          [nodeId]: node,
        },
      },
      now,
    ),
  );
}

/** @internal Used by outline-proposals.ts applyProposalItems for in-memory folds. */
export function createNodeRaw(
  document: OutlineDocument,
  parentId: string,
  input: Omit<OutlineNode, "id" | "createdAt" | "updatedAt">,
  now: string,
  position?: number,
): { document: OutlineDocument; nodeId: string } {
  const parent = document.nodes[parentId];
  if (!parent) {
    throw new Error(`Parent node not found: ${parentId}`);
  }

  const nodeId = randomUUID();
  const node: OutlineNode = {
    ...input,
    id: nodeId,
    children: [...input.children],
    createdAt: now,
    updatedAt: now,
  };
  const updatedParent: OutlineNode = {
    ...parent,
    children: insertChild(parent.children, nodeId, position),
    updatedAt: now,
  };

  return {
    document: {
      ...document,
      nodes: {
        ...document.nodes,
        [parentId]: updatedParent,
        [nodeId]: node,
      },
    },
    nodeId,
  };
}

export function updateNode(
  document: OutlineDocument,
  nodeId: string,
  patch: OutlineNodePatch,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const updatedNode: OutlineNode = {
    ...node,
    version: node.version + 1,
    updatedAt: now,
  };
  if (patch.title !== undefined) {
    updatedNode.title = patch.title;
  }
  if (patch.contentStatus !== undefined) {
    updatedNode.contentStatus = patch.contentStatus;
  }
  if (patch.wordCount !== undefined) {
    updatedNode.wordCount = patch.wordCount;
  }
  if ("label" in patch) {
    updatedNode.label = patch.label;
  }
  if ("pipelineChapter" in patch) {
    updatedNode.pipelineChapter = patch.pipelineChapter;
  }
  if ("activePlanId" in patch) {
    updatedNode.activePlanId = patch.activePlanId;
  }
  if ("latestCertificationId" in patch) {
    updatedNode.latestCertificationId = patch.latestCertificationId;
  }
  if ("targetChapterCount" in patch) {
    updatedNode.targetChapterCount = patch.targetChapterCount;
  }

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

/** @internal Used by outline-proposals.ts applyProposalItems for in-memory folds. */
export function updateNodeRaw(
  document: OutlineDocument,
  nodeId: string,
  patch: OutlineNodePatch,
  now: string,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const updatedNode: OutlineNode = {
    ...node,
    version: node.version + 1,
    updatedAt: now,
  };
  if (patch.title !== undefined) {
    updatedNode.title = patch.title;
  }
  if (patch.contentStatus !== undefined) {
    updatedNode.contentStatus = patch.contentStatus;
  }
  if (patch.wordCount !== undefined) {
    updatedNode.wordCount = patch.wordCount;
  }
  if ("label" in patch) {
    updatedNode.label = patch.label;
  }
  if ("pipelineChapter" in patch) {
    updatedNode.pipelineChapter = patch.pipelineChapter;
  }
  if ("activePlanId" in patch) {
    updatedNode.activePlanId = patch.activePlanId;
  }
  if ("latestCertificationId" in patch) {
    updatedNode.latestCertificationId = patch.latestCertificationId;
  }
  if ("targetChapterCount" in patch) {
    updatedNode.targetChapterCount = patch.targetChapterCount;
  }

  return {
    ...document,
    nodes: {
      ...document.nodes,
      [nodeId]: updatedNode,
    },
  };
}

export function setVolumeExpansion(
  document: OutlineDocument,
  volumeId: string,
  expansion: VolumeExpansion,
): OutlineDocument {
  const node = document.nodes[volumeId];
  if (!node) {
    throw new Error(`Node not found: ${volumeId}`);
  }
  if (node.type !== "volume") {
    throw new Error(`setVolumeExpansion: node ${volumeId} is not a volume (type=${node.type})`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const updatedNode: OutlineNode = {
    ...node,
    expansion,
    version: node.version + 1,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [volumeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

/**
 * Persist a GoldenThreeScore onto an opening chapter. Annotation writes preserve
 * node.version and only advance document/node updatedAt.
 */
export function setOpeningScore(
  document: OutlineDocument,
  nodeId: string,
  score: GoldenThreeScore,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }
  if (node.type !== "chapter") {
    throw new Error(`setOpeningScore: node ${nodeId} is not a chapter (type=${node.type})`);
  }
  if (node.pipelineChapter === undefined || node.pipelineChapter > OPENING_CHAPTER_MAX) {
    throw new Error(
      `setOpeningScore: node ${nodeId} is not an opening chapter (pipelineChapter=${node.pipelineChapter}); openingScore is only valid for chapters 1-${OPENING_CHAPTER_MAX}`,
    );
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const updatedNode: OutlineNode = { ...node, openingScore: score, updatedAt: now };
  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

/**
 * Persist a ChapterSelfCheck onto any chapter. Annotation writes preserve
 * node.version so checkedAtVersion remains meaningful.
 */
export function setSelfCheck(
  document: OutlineDocument,
  nodeId: string,
  check: ChapterSelfCheck,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }
  if (node.type !== "chapter") {
    throw new Error(`setSelfCheck: node ${nodeId} is not a chapter (type=${node.type})`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const updatedNode: OutlineNode = { ...node, selfCheck: check, updatedAt: now };
  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

export function clearOpeningScore(
  document: OutlineDocument,
  nodeId: string,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const { openingScore: _openingScore, ...nodeWithoutOpeningScore } = node;
  const updatedNode: OutlineNode = { ...nodeWithoutOpeningScore, updatedAt: now };
  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

export function clearSelfCheck(
  document: OutlineDocument,
  nodeId: string,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const { selfCheck: _selfCheck, ...nodeWithoutSelfCheck } = node;
  const updatedNode: OutlineNode = { ...nodeWithoutSelfCheck, updatedAt: now };
  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

export function deleteNode(document: OutlineDocument, nodeId: string): OutlineDocument {
  if (nodeId === document.rootId) {
    throw new Error("Cannot delete root node");
  }

  if (!document.nodes[nodeId]) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const deletedIds = collectSubtreeIds(document, nodeId);
  const now = timestampAfter(document.updatedAt);
  const removedPlanIds = new Set(
    Object.entries(document.plans)
      .filter(([, plan]) => deletedIds.has(plan.nodeId))
      .map(([planId]) => planId),
  );
  const removedCertificationIds = new Set(
    Object.entries(document.certifications)
      .filter(([, certification]) => deletedIds.has(certification.nodeId))
      .map(([certificationId]) => certificationId),
  );
  const nodes = Object.fromEntries(
    Object.entries(document.nodes)
      .filter(([id]) => !deletedIds.has(id))
      .map(([id, node]) => {
        const nextNode: OutlineNode = {
          ...node,
          children: node.children.filter((childId) => !deletedIds.has(childId)),
        };
        if (nextNode.activePlanId && removedPlanIds.has(nextNode.activePlanId)) {
          delete nextNode.activePlanId;
        }
        if (
          nextNode.latestCertificationId &&
          removedCertificationIds.has(nextNode.latestCertificationId)
        ) {
          delete nextNode.latestCertificationId;
        }

        return [id, nextNode];
      }),
  );
  const plans = Object.fromEntries(
    Object.entries(document.plans).filter(([, plan]) => !deletedIds.has(plan.nodeId)),
  );
  const certifications = Object.fromEntries(
    Object.entries(document.certifications).filter(([, certification]) => !deletedIds.has(certification.nodeId)),
  );
  const codexLinks = Object.fromEntries(
    Object.entries(document.codexLinks).filter(([, link]) => !deletedIds.has(link.nodeId)),
  );

  return validate(
    stamp(
      {
        ...document,
        nodes,
        plans,
        certifications,
        codexLinks,
      },
      now,
    ),
  );
}

/** @internal Used by outline-proposals.ts applyProposalItems for in-memory folds. */
export function deleteNodeRaw(document: OutlineDocument, nodeId: string, now: string): OutlineDocument {
  if (nodeId === document.rootId) {
    throw new Error("Cannot delete root node");
  }

  if (!document.nodes[nodeId]) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const deletedIds = collectSubtreeIds(document, nodeId);
  const removedPlanIds = new Set(
    Object.entries(document.plans)
      .filter(([, plan]) => deletedIds.has(plan.nodeId))
      .map(([planId]) => planId),
  );
  const removedCertificationIds = new Set(
    Object.entries(document.certifications)
      .filter(([, certification]) => deletedIds.has(certification.nodeId))
      .map(([certificationId]) => certificationId),
  );
  const nodes = Object.fromEntries(
    Object.entries(document.nodes)
      .filter(([id]) => !deletedIds.has(id))
      .map(([id, node]) => {
        const nextChildren = node.children.filter((childId) => !deletedIds.has(childId));
        const nextNode: OutlineNode = {
          ...node,
          children: nextChildren,
          ...(nextChildren.length !== node.children.length ? { updatedAt: now } : {}),
        };
        if (nextNode.activePlanId && removedPlanIds.has(nextNode.activePlanId)) {
          delete nextNode.activePlanId;
        }
        if (
          nextNode.latestCertificationId &&
          removedCertificationIds.has(nextNode.latestCertificationId)
        ) {
          delete nextNode.latestCertificationId;
        }

        return [id, nextNode];
      }),
  );
  const plans = Object.fromEntries(
    Object.entries(document.plans).filter(([, plan]) => !deletedIds.has(plan.nodeId)),
  );
  const certifications = Object.fromEntries(
    Object.entries(document.certifications).filter(([, certification]) => !deletedIds.has(certification.nodeId)),
  );
  const codexLinks = Object.fromEntries(
    Object.entries(document.codexLinks).filter(([, link]) => !deletedIds.has(link.nodeId)),
  );

  return {
    ...document,
    nodes,
    plans,
    certifications,
    codexLinks,
  };
}

export function moveNode(
  document: OutlineDocument,
  nodeId: string,
  newParentId: string,
  position?: number,
): OutlineDocument {
  if (nodeId === document.rootId) {
    throw new Error("Cannot move root node");
  }

  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const newParent = document.nodes[newParentId];
  if (!newParent) {
    throw new Error(`Parent node not found: ${newParentId}`);
  }

  const now = timestampAfter(document.updatedAt);
  const nodes: Record<string, OutlineNode> = Object.fromEntries(
    Object.entries(document.nodes).map(([id, currentNode]) => [
      id,
      {
        ...currentNode,
        children: currentNode.children.filter((childId) => childId !== nodeId),
      },
    ]),
  );
  const parentAfterRemoval = nodes[newParentId];
  if (!parentAfterRemoval) {
    throw new Error(`Parent node not found: ${newParentId}`);
  }

  nodes[newParentId] = {
    ...parentAfterRemoval,
    children: insertChild(parentAfterRemoval.children, nodeId, position),
    updatedAt: now,
  };
  nodes[nodeId] = {
    ...node,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes,
      },
      now,
    ),
  );
}

/** @internal Used by outline-proposals.ts applyProposalItems for in-memory folds. */
export function moveNodeRaw(
  document: OutlineDocument,
  nodeId: string,
  newParentId: string,
  now: string,
  position?: number,
): OutlineDocument {
  if (nodeId === document.rootId) {
    throw new Error("Cannot move root node");
  }

  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const newParent = document.nodes[newParentId];
  if (!newParent) {
    throw new Error(`Parent node not found: ${newParentId}`);
  }

  const nodes: Record<string, OutlineNode> = Object.fromEntries(
    Object.entries(document.nodes).map(([id, currentNode]) => {
      const nextChildren = currentNode.children.filter((childId) => childId !== nodeId);
      return [
        id,
        {
          ...currentNode,
          children: nextChildren,
          ...(nextChildren.length !== currentNode.children.length ? { updatedAt: now } : {}),
        },
      ];
    }),
  );
  const parentAfterRemoval = nodes[newParentId];
  if (!parentAfterRemoval) {
    throw new Error(`Parent node not found: ${newParentId}`);
  }

  nodes[newParentId] = {
    ...parentAfterRemoval,
    children: insertChild(parentAfterRemoval.children, nodeId, position),
    updatedAt: now,
  };
  nodes[nodeId] = {
    ...node,
    updatedAt: now,
  };

  return {
    ...document,
    nodes,
  };
}

export function reorderChildren(
  document: OutlineDocument,
  parentId: string,
  newOrder: string[],
): OutlineDocument {
  const parent = document.nodes[parentId];
  if (!parent) {
    throw new Error(`Parent node not found: ${parentId}`);
  }

  const currentSet = new Set(parent.children);
  const nextSet = new Set(newOrder);
  if (newOrder.length !== parent.children.length || nextSet.size !== newOrder.length) {
    throw new Error(`newOrder must contain each child of ${parentId} exactly once`);
  }

  for (const childId of newOrder) {
    if (!currentSet.has(childId)) {
      throw new Error(`newOrder must contain each child of ${parentId} exactly once`);
    }
  }

  if (nextSet.size !== currentSet.size) {
    throw new Error(`newOrder must contain each child of ${parentId} exactly once`);
  }

  const now = timestampAfter(document.updatedAt, parent.updatedAt);
  const updatedParent: OutlineNode = {
    ...parent,
    children: [...newOrder],
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [parentId]: updatedParent,
        },
      },
      now,
    ),
  );
}

export type OutlineSynopsisPatch = Partial<OutlineNodeSynopsis>;
export type OutlineNodePlanInput = Omit<OutlineNodePlan, "id" | "createdAt" | "updatedAt">;

function certificationScopeFor(node: OutlineNode): CertificationRecord["scope"] {
  if (node.type === "book" || node.type === "volume") {
    return node.type;
  }

  return "chapter";
}

function supersedeLatestCertification(
  document: OutlineDocument,
  node: OutlineNode,
): OutlineDocument["certifications"] {
  const latestCertification = node.latestCertificationId
    ? document.certifications[node.latestCertificationId]
    : undefined;
  if (!latestCertification) {
    return document.certifications;
  }

  return {
    ...document.certifications,
    [latestCertification.id]: {
      ...latestCertification,
      supersededByEditId: latestCertification.supersededByEditId ?? randomUUID(),
    },
  };
}

export function updateSynopsis(
  document: OutlineDocument,
  nodeId: string,
  synopsisPatch: OutlineSynopsisPatch,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const nextSynopsis = {
    ...node.synopsis,
    ...synopsisPatch,
    constraints: synopsisPatch.constraints
      ? { ...node.synopsis.constraints, ...synopsisPatch.constraints }
      : node.synopsis.constraints,
  };
  const hasLatestCertification = node.latestCertificationId
    ? document.certifications[node.latestCertificationId] !== undefined
    : false;
  const shouldMarkStale =
    hasLatestCertification ||
    (node.synopsis.reviewState === "certified" && synopsisPatch.reviewState === undefined);
  const updatedNode: OutlineNode = {
    ...node,
    synopsis: {
      ...nextSynopsis,
      reviewState: shouldMarkStale ? "stale" : nextSynopsis.reviewState,
    },
    version: node.version + 1,
    updatedAt: now,
  };
  const certifications = hasLatestCertification
    ? supersedeLatestCertification(document, node)
    : document.certifications;

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
        certifications,
      },
      now,
    ),
  );
}

export function restoreSynopsis(
  document: OutlineDocument,
  nodeId: string,
  synopsis: OutlineNodeSynopsis,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const updatedNode: OutlineNode = {
    ...node,
    synopsis,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

export function certifySynopsis(
  document: OutlineDocument,
  nodeId: string,
  certifiedBy: string,
  notes?: string,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const certificationId = randomUUID();
  const certification: CertificationRecord = {
    id: certificationId,
    scope: certificationScopeFor(node),
    nodeId,
    outlineVersion: document.version,
    nodeVersion: node.version,
    certifiedBy,
    certifiedAt: now,
    ...(notes !== undefined ? { notes } : {}),
  };
  const updatedNode: OutlineNode = {
    ...node,
    synopsis: {
      ...node.synopsis,
      reviewState: "certified",
    },
    latestCertificationId: certificationId,
    updatedAt: now,
  };
  const proposalImpacts = Object.fromEntries(
    Object.entries(document.proposalImpacts).filter(([, impact]) => impact.affectedNodeId !== nodeId),
  );

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
        certifications: {
          ...document.certifications,
          [certificationId]: certification,
        },
        proposalImpacts,
      },
      now,
    ),
  );
}

export function markStale(document: OutlineDocument, nodeId: string): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const certifications = supersedeLatestCertification(document, node);
  const updatedNode: OutlineNode = {
    ...node,
    synopsis: {
      ...node.synopsis,
      reviewState: "stale",
    },
    version: node.version + 1,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
        certifications,
      },
      now,
    ),
  );
}

export function addPlan(
  document: OutlineDocument,
  nodeId: string,
  input: OutlineNodePlanInput,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }
  if (input.nodeId !== nodeId) {
    throw new Error(`Plan input nodeId ${input.nodeId} does not match node ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt);
  const planId = randomUUID();
  const plan: OutlineNodePlan = {
    ...input,
    id: planId,
    createdAt: now,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        plans: {
          ...document.plans,
          [planId]: plan,
        },
      },
      now,
    ),
  );
}

export function updatePlanStatus(
  document: OutlineDocument,
  planId: string,
  status: PlanStatus,
): OutlineDocument {
  const plan = document.plans[planId];
  if (!plan) {
    throw new Error(`Plan not found: ${planId}`);
  }

  const now = timestampAfter(document.updatedAt, plan.updatedAt);
  const updatedPlan: OutlineNodePlan = {
    ...plan,
    status,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        plans: {
          ...document.plans,
          [planId]: updatedPlan,
        },
      },
      now,
    ),
  );
}

export function setPlanDerivedVersion(
  document: OutlineDocument,
  planId: string,
  version: number,
): OutlineDocument {
  const plan = document.plans[planId];
  if (!plan) {
    throw new Error(`Plan not found: ${planId}`);
  }

  const now = timestampAfter(document.updatedAt, plan.updatedAt);
  const updatedPlan: OutlineNodePlan = {
    ...plan,
    derivedFromNodeVersion: version,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        plans: {
          ...document.plans,
          [planId]: updatedPlan,
        },
      },
      now,
    ),
  );
}

export function setActivePlan(
  document: OutlineDocument,
  nodeId: string,
  planId: string,
): OutlineDocument {
  const node = document.nodes[nodeId];
  if (!node) {
    throw new Error(`Node not found: ${nodeId}`);
  }

  const plan = document.plans[planId];
  if (!plan) {
    throw new Error(`Plan not found: ${planId}`);
  }
  if (plan.nodeId !== nodeId) {
    throw new Error(`Plan ${planId} does not belong to node ${nodeId}`);
  }

  const now = timestampAfter(document.updatedAt, node.updatedAt, plan.updatedAt);
  const updatedNode: OutlineNode = {
    ...node,
    activePlanId: planId,
    version: node.version + 1,
    updatedAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes: {
          ...document.nodes,
          [nodeId]: updatedNode,
        },
      },
      now,
    ),
  );
}

export function getActivePlan(
  document: OutlineDocument,
  nodeId: string,
): OutlineNodePlan | undefined {
  const activePlanId = document.nodes[nodeId]?.activePlanId;
  if (!activePlanId) {
    return undefined;
  }

  const plan = document.plans[activePlanId];
  return plan?.nodeId === nodeId ? plan : undefined;
}

export function getLatestCertification(
  document: OutlineDocument,
  nodeId: string,
): CertificationRecord | undefined {
  const latestCertificationId = document.nodes[nodeId]?.latestCertificationId;
  if (!latestCertificationId) {
    return undefined;
  }

  const certification = document.certifications[latestCertificationId];
  return certification?.nodeId === nodeId ? certification : undefined;
}
