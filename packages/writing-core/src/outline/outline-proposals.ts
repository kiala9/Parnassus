import { randomUUID } from "node:crypto";

import type {
  DraftProposal,
  DraftProposalItem,
  OutlinerProposal,
  OutlinerProposalItem,
  OutlineDocument,
  OutlineNode,
  PlanStatus,
  ProposalMode,
  ReviewState,
} from "@muses/writing-contracts";

import { collectSubtreeIds, stamp, timestampAfter, validate } from "./outline-manager.js";

export type ApplyItemResult = {
  itemId: string;
  status: "applied" | "skipped" | "conflict" | "failed";
  reason?: string;
};

export type ApplyResult = {
  document: OutlineDocument;
  results: ApplyItemResult[];
  applyId: string;
  impactSet: string[];
};

export type CascadeResult = {
  document: OutlineDocument;
  impactSet: string[];
  cascadeDelta: {
    staledNodes: Array<{ nodeId: string; priorReviewState: ReviewState; priorVersion: number }>;
    staledPlans: Array<{ planId: string; priorStatus: PlanStatus }>;
    addedImpactIds: string[];
  };
};

type ProposalItemKind = "create" | "update" | "delete" | "move";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSlimBeat(beat: unknown): unknown {
  if (!isRecord(beat)) {
    return beat;
  }

  return {
    ...beat,
    id: randomUUID(),
    codexLinkIds: [],
    requiredForPlan: false,
    provenance: { source: "outliner" as const },
  };
}

function normalizeProposalPatch(patch: unknown): unknown {
  if (!isRecord(patch)) {
    return patch;
  }

  const synopsis = patch.synopsis;
  if (!isRecord(synopsis) || !Array.isArray(synopsis.beats)) {
    return { ...patch };
  }

  return {
    ...patch,
    synopsis: {
      ...synopsis,
      beats: synopsis.beats.map((beat) => normalizeSlimBeat(beat)),
    },
  };
}

function collectStructuralTempRefs(patch: unknown): string[] {
  const refs: string[] = [];
  if (!isRecord(patch)) {
    return refs;
  }

  for (const key of ["parentId", "newParentId"]) {
    const value = patch[key];
    if (typeof value === "string" && value.startsWith("temp:")) {
      refs.push(value);
    }
  }

  return refs;
}

// Shared validation matrix helper used by addProposal and apply-time validation.
export function computeCanApply(
  kind: ProposalItemKind,
  destructive: boolean,
  targetNodeId: string | undefined,
  doc: OutlineDocument,
): { canApply: boolean; notes?: string } {
  if (kind === "create") {
    return { canApply: true };
  }

  if (!targetNodeId) {
    return { canApply: false, notes: "targetNodeId required for non-create items" };
  }

  const node = doc.nodes[targetNodeId];
  if (!node) {
    return { canApply: false, notes: `Target node not found: ${targetNodeId}` };
  }

  const { reviewState } = node.synopsis;
  const { source } = node.provenance;
  const { contentStatus } = node;

  if (kind === "delete") {
    if (reviewState === "certified" && !destructive) {
      return { canApply: false, notes: "Certified node requires destructive flag for delete" };
    }
    if (reviewState === "ai_draft" && source === "human" && !destructive) {
      return { canApply: false, notes: "Human-owned ai_draft node requires destructive flag for delete" };
    }
    if ((reviewState === "human_draft" || reviewState === "edited") && !destructive) {
      return { canApply: false, notes: "Human-owned node requires destructive flag for delete" };
    }
    return { canApply: true };
  }

  if (kind === "move") {
    if (reviewState === "certified" && !destructive) {
      return { canApply: false, notes: "Certified node requires destructive flag for move" };
    }
    return { canApply: true };
  }

  if (reviewState === "certified") {
    return { canApply: false, notes: "Cannot update certified node; re-open editing first" };
  }
  if (
    (reviewState === "human_draft" || reviewState === "edited") &&
    contentStatus !== "planned"
  ) {
    return { canApply: false, notes: "Cannot update human-edited node that already has written content" };
  }

  return { canApply: true };
}

function computeDiffPreview(
  item: DraftProposalItem,
  doc: OutlineDocument,
): OutlinerProposalItem["diffPreview"] {
  const target = item.targetNodeId ? doc.nodes[item.targetNodeId] : undefined;
  const targetName = target?.title ?? item.targetNodeId ?? "(new node)";

  switch (item.kind) {
    case "create":
      return { summary: "Create outline node", affectedNodeIds: [] };
    case "update":
      return { summary: `Update "${targetName}" outline`, affectedNodeIds: item.targetNodeId ? [item.targetNodeId] : [] };
    case "delete":
      return { summary: `Delete "${targetName}"`, affectedNodeIds: item.targetNodeId ? [item.targetNodeId] : [] };
    case "move": {
      const fromParent = target
        ? Object.values(doc.nodes).find((node) => node.children.includes(target.id))
        : undefined;
      return {
        summary: `Move "${targetName}"`,
        affectedNodeIds: item.targetNodeId ? [item.targetNodeId] : [],
        fromPath: fromParent?.title,
      };
    }
  }
}

export function addProposal(
  document: OutlineDocument,
  draft: DraftProposal,
  mode: ProposalMode,
  baseDocumentVersion: number,
): OutlineDocument {
  const now = timestampAfter(document.updatedAt);
  const proposalId = randomUUID();

  const agentIdToStableId = new Map<string, string>();
  for (const item of draft.items) {
    agentIdToStableId.set(item.agentItemId, randomUUID());
  }

  const agentIdByTempId = new Map<string, string>();
  for (const item of draft.items) {
    if (item.tempId) {
      agentIdByTempId.set(item.tempId, item.agentItemId);
    }
  }

  const items: OutlinerProposalItem[] = draft.items.map((draftItem) => {
    const stableId = agentIdToStableId.get(draftItem.agentItemId);
    if (!stableId) {
      throw new Error(`Missing stable ID for proposal item ${draftItem.agentItemId}`);
    }

    const normalizedPatch = normalizeProposalPatch(draftItem.patch);
    const tempRefs = new Set(collectStructuralTempRefs(normalizedPatch));
    if (draftItem.targetNodeId?.startsWith("temp:")) {
      tempRefs.add(draftItem.targetNodeId);
    }

    const explicitDeps = draftItem.dependsOn
      .map((agentId) => agentIdToStableId.get(agentId))
      .filter((id): id is string => id !== undefined);

    const autoDeps = new Set<string>();
    for (const tempRef of tempRefs) {
      const sourceAgentId = agentIdByTempId.get(tempRef);
      const stableDep = sourceAgentId ? agentIdToStableId.get(sourceAgentId) : undefined;
      if (stableDep && stableDep !== stableId) {
        autoDeps.add(stableDep);
      }
    }

    const unknownTempRef = [...tempRefs].find((tempRef) => !agentIdByTempId.has(tempRef));
    const isKnownTempTarget = draftItem.targetNodeId?.startsWith("temp:") &&
      agentIdByTempId.has(draftItem.targetNodeId);
    const { canApply, notes } = isKnownTempTarget
      ? { canApply: true, notes: undefined }
      : computeCanApply(draftItem.kind, draftItem.destructive, draftItem.targetNodeId, document);

    const finalCanApply = unknownTempRef ? false : canApply;
    const finalNotes = unknownTempRef ? `Unknown temp reference: ${unknownTempRef}` : notes;

    return {
      id: stableId,
      kind: draftItem.kind,
      ...(draftItem.targetNodeId ? { targetNodeId: draftItem.targetNodeId } : {}),
      ...(draftItem.tempId ? { tempRef: draftItem.tempId } : {}),
      patch: normalizedPatch,
      reason: draftItem.reason,
      destructive: draftItem.destructive,
      canApply: finalCanApply,
      ...(finalNotes ? { notes: finalNotes } : {}),
      status: "pending",
      dependsOn: [...new Set([...explicitDeps, ...autoDeps])],
      diffPreview: computeDiffPreview(draftItem, document),
    };
  });

  const proposal: OutlinerProposal = {
    id: proposalId,
    status: "pending",
    mode,
    baseDocumentVersion,
    items,
    usedContext: draft.usedContext ?? {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    ...(draft.sourceModel ? { sourceModel: draft.sourceModel } : {}),
    createdAt: now,
  };

  return validate(
    stamp(
      {
        ...document,
        proposals: {
          ...document.proposals,
          [proposalId]: proposal,
        },
      },
      now,
    ),
  );
}

export function resolveProposal(
  document: OutlineDocument,
  proposalId: string,
  resolution: "rejected" | "cancelled",
  expectedVersion: number,
): OutlineDocument {
  if (document.version !== expectedVersion) {
    throw new Error(`Version mismatch: expected ${expectedVersion}, got ${document.version}`);
  }

  const proposal = document.proposals[proposalId];
  if (!proposal) {
    throw new Error(`Proposal not found: ${proposalId}`);
  }

  if (proposal.status !== "pending") {
    throw new Error(`Proposal ${proposalId} is already ${proposal.status}`);
  }

  const now = timestampAfter(document.updatedAt);
  const updatedProposal: OutlinerProposal = {
    ...proposal,
    status: "resolved",
    resolution,
    resolvedAt: now,
    items: proposal.items.map((item) => ({
      ...item,
      status: item.status === "pending" ? "skipped" : item.status,
    })),
  };

  return validate(
    stamp(
      {
        ...document,
        proposals: {
          ...document.proposals,
          [proposalId]: updatedProposal,
        },
      },
      now,
    ),
  );
}

function buildImpact(
  sourceProposalId: string | undefined,
  sourceNodeId: string | undefined,
  affectedNodeId: string,
  now: string,
) {
  const impactId = randomUUID();
  return {
    impactId,
    impact: {
      id: impactId,
      sourceProposalId: sourceProposalId ?? "",
      sourceNodeId: sourceNodeId ?? "",
      affectedNodeId,
      severity: "needs-review" as const,
      reason: "Upstream outline changed",
      createdAt: now,
    },
  };
}

export function cascadeMarkStaleRaw(
  document: OutlineDocument,
  changedNodeIds: string[],
  sourceProposalId?: string,
): CascadeResult {
  const downstreamIds = new Set<string>();
  const sourceByDownstreamId = new Map<string, string>();
  const sourceDistanceByDownstreamId = new Map<string, number>();
  const parentByChildId = new Map<string, string>();

  for (const node of Object.values(document.nodes)) {
    for (const childId of node.children) {
      parentByChildId.set(childId, node.id);
    }
  }

  const distanceFromChangedNode = (changedId: string, nodeId: string): number | undefined => {
    let currentId: string | undefined = nodeId;
    let distance = 0;
    while (currentId) {
      if (currentId === changedId) {
        return distance;
      }
      currentId = parentByChildId.get(currentId);
      distance += 1;
    }
    return undefined;
  };

  for (const changedId of changedNodeIds) {
    const subtreeIds = collectSubtreeIds(document, changedId);
    for (const id of subtreeIds) {
      if (id !== changedId) {
        downstreamIds.add(id);
        const distance = distanceFromChangedNode(changedId, id);
        const existingDistance = sourceDistanceByDownstreamId.get(id);
        if (distance !== undefined && (existingDistance === undefined || distance < existingDistance)) {
          sourceDistanceByDownstreamId.set(id, distance);
          sourceByDownstreamId.set(id, changedId);
        }
      }
    }
  }

  const now = timestampAfter(document.updatedAt);
  let plans = { ...document.plans };
  const staledNodes: CascadeResult["cascadeDelta"]["staledNodes"] = [];
  const addedImpactIds: string[] = [];
  let nodes = { ...document.nodes };
  let proposalImpacts = { ...document.proposalImpacts };
  const mutatedNodeIds = new Set(changedNodeIds);

  for (const nodeId of downstreamIds) {
    const node = nodes[nodeId];
    if (!node) {
      continue;
    }

    const { reviewState } = node.synopsis;
    const { contentStatus } = node;

    if (contentStatus === "drafted" || contentStatus === "revised" || contentStatus === "completed") {
      const { impactId, impact } = buildImpact(sourceProposalId, sourceByDownstreamId.get(nodeId), nodeId, now);
      proposalImpacts = { ...proposalImpacts, [impactId]: impact };
      addedImpactIds.push(impactId);
      continue;
    }

    if (reviewState === "certified") {
      const { impactId, impact } = buildImpact(sourceProposalId, sourceByDownstreamId.get(nodeId), nodeId, now);
      proposalImpacts = { ...proposalImpacts, [impactId]: impact };
      addedImpactIds.push(impactId);
      continue;
    }

    if (reviewState === "ai_draft") {
      mutatedNodeIds.add(nodeId);
      staledNodes.push({ nodeId, priorReviewState: reviewState, priorVersion: node.version });
      nodes = {
        ...nodes,
        [nodeId]: {
          ...node,
          synopsis: { ...node.synopsis, reviewState: "stale" },
          version: node.version + 1,
          updatedAt: now,
        },
      };
      continue;
    }

    if (reviewState === "human_draft" || reviewState === "edited") {
      const { impactId, impact } = buildImpact(sourceProposalId, sourceByDownstreamId.get(nodeId), nodeId, now);
      proposalImpacts = { ...proposalImpacts, [impactId]: impact };
      addedImpactIds.push(impactId);
    }
  }

  const staledPlans: CascadeResult["cascadeDelta"]["staledPlans"] = [];
  for (const [planId, plan] of Object.entries(plans)) {
    if (mutatedNodeIds.has(plan.nodeId) && (plan.status === "draft" || plan.status === "approved")) {
      staledPlans.push({ planId, priorStatus: plan.status });
      plans[planId] = { ...plan, status: "stale", updatedAt: now };
    }
  }

  if (downstreamIds.size === 0 && staledPlans.length === 0) {
    return {
      document,
      impactSet: [],
      cascadeDelta: { staledNodes: [], staledPlans, addedImpactIds: [] },
    };
  }

  return {
    document: downstreamIds.size === 0
      ? { ...document, plans }
      : { ...document, nodes, plans, proposalImpacts },
    impactSet: addedImpactIds,
    cascadeDelta: { staledNodes, staledPlans, addedImpactIds },
  };
}

export function cascadeMarkStale(
  document: OutlineDocument,
  changedNodeIds: string[],
  sourceProposalId?: string,
): CascadeResult {
  const result = cascadeMarkStaleRaw(document, changedNodeIds, sourceProposalId);
  if (result.document === document) {
    return result;
  }

  const now = timestampAfter(document.updatedAt);
  return {
    ...result,
    document: validate(stamp(result.document, now)),
  };
}
