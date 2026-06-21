import { randomUUID } from "node:crypto";

import type {
  DraftProposal,
  DraftProposalItem,
  DeletedBundle,
  OutlinerProposal,
  OutlinerProposalItem,
  OutlineDocument,
  OutlineNode,
  OutlineNodeSynopsis,
  PlanStatus,
  ProposalMode,
  ReviewState,
  TransactionJournal,
  UndoRecord,
} from "@muses/writing-contracts";

import {
  collectSubtreeIds,
  createNodeRaw,
  deleteNodeRaw,
  moveNodeRaw,
  stamp,
  timestampAfter,
  validate,
} from "./outline-manager.js";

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
    ...(draft.volumeComplete !== undefined ? { volumeComplete: draft.volumeComplete } : {}),
    createdAt: now,
  };

  // Fix ②: a new run supersedes any still-pending proposals from prior
  // runs. Without this, pending proposals accumulate forever in the
  // persisted document and their ghosts stack at the same timeline anchor
  // (overlapping into garbled text). The author acts on the latest run;
  // older un-actioned proposals are cancelled rather than left to pile up.
  // Only pending proposals are touched — resolved/expired ones keep their
  // prior resolution.
  const supersededProposals: Record<string, OutlinerProposal> = {};
  for (const [id, prior] of Object.entries(document.proposals)) {
    supersededProposals[id] =
      prior.status === "pending"
        ? { ...prior, status: "resolved", resolution: "cancelled", resolvedAt: now }
        : prior;
  }

  return validate(
    stamp(
      {
        ...document,
        proposals: {
          ...supersededProposals,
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

function topoSort(items: OutlinerProposalItem[]): OutlinerProposalItem[] {
  const itemMap = new Map(items.map((item) => [item.id, item]));
  const result: OutlinerProposalItem[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (id: string): void => {
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      throw new Error(`Dependency cycle detected involving item ${id}`);
    }

    const item = itemMap.get(id);
    if (!item) {
      return;
    }

    visiting.add(id);
    for (const depId of item.dependsOn) {
      visit(depId);
    }
    visiting.delete(id);
    visited.add(id);
    result.push(item);
  };

  for (const item of items) {
    visit(item.id);
  }

  return result;
}

function patchRecord(patch: unknown): Record<string, unknown> {
  return isRecord(patch) ? patch : {};
}

function defaultSynopsisFor(type: OutlineNode["type"]): OutlineNodeSynopsis {
  return {
    synopsisTemplate: type === "volume" ? "volume-default" : "chapter-default",
    summary: "",
    beats: [],
    constraints: { mustInclude: [], mustAvoid: [] },
    reviewState: "ai_draft",
  };
}

function createInputFromPatch(patch: Record<string, unknown>): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  const type = (
    patch.type === "book" ||
    patch.type === "volume" ||
    patch.type === "chapter" ||
    patch.type === "scene" ||
    patch.type === "note"
  )
    ? patch.type
    : "chapter";
  const synopsis = isRecord(patch.synopsis)
    ? patch.synopsis as OutlineNodeSynopsis
    : defaultSynopsisFor(type);

  return {
    type,
    version: 0,
    title: typeof patch.title === "string" ? patch.title : "",
    synopsis,
    contentStatus: "planned",
    provenance: { source: "outliner" },
    children: [],
    wordCount: Number.isInteger(patch.wordCount) && Number(patch.wordCount) >= 0
      ? Number(patch.wordCount)
      : 0,
    ...(Number.isInteger(patch.pipelineChapter) && Number(patch.pipelineChapter) > 0
      ? { pipelineChapter: Number(patch.pipelineChapter) }
      : {}),
  };
}

function clonePreviousNode(node: OutlineNode): OutlineNode {
  return {
    ...node,
    synopsis: {
      ...node.synopsis,
      beats: node.synopsis.beats.map((beat) => ({
        ...beat,
        codexLinkIds: [...beat.codexLinkIds],
        provenance: { ...beat.provenance },
      })),
      constraints: {
        ...node.synopsis.constraints,
        mustInclude: [...node.synopsis.constraints.mustInclude],
        mustAvoid: [...node.synopsis.constraints.mustAvoid],
      },
    },
    children: [...node.children],
    provenance: { ...node.provenance },
  };
}

function mergeSynopsisPatch(node: OutlineNode, patch: Record<string, unknown>): OutlineNodeSynopsis {
  if (!isRecord(patch.synopsis)) {
    return { ...node.synopsis, reviewState: "ai_draft" };
  }

  const synopsisPatch = patch.synopsis;
  const constraints = isRecord(synopsisPatch.constraints)
    ? { ...node.synopsis.constraints, ...synopsisPatch.constraints }
    : node.synopsis.constraints;

  return {
    ...node.synopsis,
    ...synopsisPatch,
    constraints,
    beats: Array.isArray(synopsisPatch.beats)
      ? synopsisPatch.beats as OutlineNodeSynopsis["beats"]
      : node.synopsis.beats,
    reviewState: "ai_draft",
  };
}

function findParent(document: OutlineDocument, nodeId: string): OutlineNode | undefined {
  return Object.values(document.nodes).find((node) => node.children.includes(nodeId));
}

function captureDeletedBundle(document: OutlineDocument, targetId: string): DeletedBundle {
  const subtreeIds = collectSubtreeIds(document, targetId);
  const subtree = [...subtreeIds].map((id) => document.nodes[id]).filter((node): node is OutlineNode => node !== undefined);
  const plans = Object.values(document.plans).filter((plan) => subtreeIds.has(plan.nodeId));
  const certifications = Object.values(document.certifications).filter((certification) => subtreeIds.has(certification.nodeId));
  const codexLinks = Object.values(document.codexLinks).filter((link) => subtreeIds.has(link.nodeId));
  const parent = findParent(document, targetId);
  const removedPlanIds = new Set(plans.map((plan) => plan.id));
  const removedCertificationIds = new Set(certifications.map((certification) => certification.id));
  const clearedRefs: DeletedBundle["clearedRefs"] = [];

  for (const [nodeId, node] of Object.entries(document.nodes)) {
    if (subtreeIds.has(nodeId)) {
      continue;
    }
    if (node.activePlanId && removedPlanIds.has(node.activePlanId)) {
      clearedRefs.push({ nodeId, field: "activePlanId", value: node.activePlanId });
    }
    if (node.latestCertificationId && removedCertificationIds.has(node.latestCertificationId)) {
      clearedRefs.push({ nodeId, field: "latestCertificationId", value: node.latestCertificationId });
    }
  }

  return {
    deletedRootId: targetId,
    subtree,
    plans,
    certifications,
    codexLinks,
    parentId: parent?.id ?? "",
    positionInParent: parent ? parent.children.indexOf(targetId) : 0,
    clearedRefs,
  };
}

function findAppliedVolumeExpandParentId(
  proposal: OutlinerProposal,
  results: readonly ApplyItemResult[],
  tempIdMap: Readonly<Record<string, string>>,
  document: OutlineDocument,
): string | undefined {
  const volumeParentIds = new Set<string>();
  const appliedIds = new Set(results
    .filter((result) => result.status === "applied")
    .map((result) => result.itemId));

  for (const item of proposal.items) {
    if (item.kind !== "create" || !appliedIds.has(item.id)) {
      continue;
    }
    const patch = patchRecord(item.patch);
    const rawParentId = typeof patch.parentId === "string" ? patch.parentId : undefined;
    if (!rawParentId) {
      continue;
    }
    const parentId = rawParentId.startsWith("temp:") ? tempIdMap[rawParentId] : rawParentId;
    if (parentId && document.nodes[parentId]?.type === "volume") {
      volumeParentIds.add(parentId);
    }
  }

  return volumeParentIds.size === 1 ? [...volumeParentIds][0] : undefined;
}

function applyVolumeExpansionState(
  document: OutlineDocument,
  volumeId: string,
  expansion: NonNullable<OutlineNode["expansion"]>,
  now: string,
): OutlineDocument {
  const volume = document.nodes[volumeId];
  if (!volume || volume.type !== "volume") {
    return document;
  }

  return {
    ...document,
    nodes: {
      ...document.nodes,
      [volumeId]: {
        ...volume,
        expansion,
        version: volume.version + 1,
        updatedAt: now,
      },
    },
  };
}

export function applyProposalItems(
  document: OutlineDocument,
  proposalId: string,
  itemIds: string[],
  expectedVersion: number,
): ApplyResult {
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
  const applyId = randomUUID();
  const selectedIds = new Set(itemIds);
  const skippedIds = new Set(proposal.items.filter((item) => !selectedIds.has(item.id)).map((item) => item.id));
  const sortedItems = topoSort(proposal.items.filter((item) => selectedIds.has(item.id)));
  const results: ApplyItemResult[] = [];
  const itemRecords: UndoRecord[] = [];
  const priorItemStatuses: TransactionJournal["priorItemStatuses"] = {};
  const tempIdMap: Record<string, string> = {};
  const changedNodeIds: string[] = [];
  let doc = document;

  for (const item of proposal.items) {
    priorItemStatuses[item.id] = item.status;
  }

  for (const item of sortedItems) {
    const blockedBy = item.dependsOn.find((depId) => skippedIds.has(depId));
    if (blockedBy) {
      skippedIds.add(item.id);
      results.push({ itemId: item.id, status: "skipped", reason: `dependency ${blockedBy} was skipped` });
      continue;
    }

    const targetId = item.targetNodeId?.startsWith("temp:")
      ? tempIdMap[item.targetNodeId]
      : item.targetNodeId;
    const { canApply, notes } = computeCanApply(item.kind, item.destructive, targetId, doc);
    if (!canApply) {
      skippedIds.add(item.id);
      results.push({ itemId: item.id, status: "conflict", reason: notes ?? "Validation matrix conflict" });
      continue;
    }

    try {
      const patch = patchRecord(item.patch);
      switch (item.kind) {
        case "create": {
          const rawParentId = typeof patch.parentId === "string" ? patch.parentId : doc.rootId;
          const parentId = rawParentId.startsWith("temp:") ? tempIdMap[rawParentId] : rawParentId;
          if (!parentId) {
            skippedIds.add(item.id);
            results.push({ itemId: item.id, status: "conflict", reason: `Unknown temp parent ref: ${rawParentId}` });
            continue;
          }

          const createResult = createNodeRaw(doc, parentId, createInputFromPatch(patch), now);
          doc = createResult.document;
          if (item.tempRef) {
            tempIdMap[item.tempRef] = createResult.nodeId;
          }
          changedNodeIds.push(createResult.nodeId);
          itemRecords.push({ itemId: item.id, kind: "create", createdNodeId: createResult.nodeId });
          results.push({ itemId: item.id, status: "applied" });
          break;
        }

        case "update": {
          if (!targetId || !doc.nodes[targetId]) {
            skippedIds.add(item.id);
            results.push({ itemId: item.id, status: "failed", reason: `Target node not found: ${targetId}` });
            break;
          }

          const node = doc.nodes[targetId];
          const previousNode = clonePreviousNode(node);
          const updatedNode: OutlineNode = {
            ...node,
            ...(typeof patch.title === "string" ? { title: patch.title } : {}),
            synopsis: mergeSynopsisPatch(node, patch),
            provenance: node.provenance.source === "human"
              ? { ...node.provenance, source: "outliner-edited" }
              : node.provenance,
            version: node.version + 1,
            updatedAt: now,
          };
          doc = { ...doc, nodes: { ...doc.nodes, [targetId]: updatedNode } };
          changedNodeIds.push(targetId);
          itemRecords.push({ itemId: item.id, kind: "update", resolvedTargetNodeId: targetId, previousNode });
          results.push({ itemId: item.id, status: "applied" });
          break;
        }

        case "delete": {
          if (!targetId || !doc.nodes[targetId]) {
            skippedIds.add(item.id);
            results.push({ itemId: item.id, status: "failed", reason: `Target node not found: ${targetId}` });
            break;
          }

          const deletedBundle = captureDeletedBundle(doc, targetId);
          doc = deleteNodeRaw(doc, targetId, now);
          changedNodeIds.push(targetId);
          itemRecords.push({ itemId: item.id, kind: "delete", resolvedTargetNodeId: targetId, deletedBundle });
          results.push({ itemId: item.id, status: "applied" });
          break;
        }

        case "move": {
          if (!targetId || !doc.nodes[targetId]) {
            skippedIds.add(item.id);
            results.push({ itemId: item.id, status: "failed", reason: `Target node not found: ${targetId}` });
            break;
          }

          const rawNewParentId = typeof patch.newParentId === "string" ? patch.newParentId : undefined;
          const newParentId = rawNewParentId?.startsWith("temp:")
            ? tempIdMap[rawNewParentId]
            : rawNewParentId;
          const position = typeof patch.position === "number" ? patch.position : undefined;
          if (!newParentId || !doc.nodes[newParentId]) {
            skippedIds.add(item.id);
            results.push({ itemId: item.id, status: "conflict", reason: `Move target parent not found: ${newParentId ?? rawNewParentId}` });
            break;
          }

          const previousParent = findParent(doc, targetId);
          const previousPosition = previousParent ? previousParent.children.indexOf(targetId) : 0;
          doc = moveNodeRaw(doc, targetId, newParentId, now, position);
          changedNodeIds.push(targetId);
          itemRecords.push({
            itemId: item.id,
            kind: "move",
            resolvedTargetNodeId: targetId,
            previousParentId: previousParent?.id,
            previousPosition,
          });
          results.push({ itemId: item.id, status: "applied" });
          break;
        }
      }
    } catch (error) {
      skippedIds.add(item.id);
      results.push({
        itemId: item.id,
        status: "failed",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  let cascadeUndo: TransactionJournal["cascadeUndo"] = { staledNodes: [], staledPlans: [], addedImpactIds: [] };
  if (changedNodeIds.length > 0) {
    const cascadeResult = cascadeMarkStaleRaw(doc, changedNodeIds, proposalId);
    doc = cascadeResult.document;
    cascadeUndo = cascadeResult.cascadeDelta;
  }

  let volumeExpansionUndo: TransactionJournal["volumeExpansionUndo"];
  if (proposal.mode === "volume-expand" && proposal.volumeComplete !== undefined) {
    const volumeId = findAppliedVolumeExpandParentId(proposal, results, tempIdMap, doc);
    if (volumeId) {
      const priorExpansion = doc.nodes[volumeId]?.expansion;
      volumeExpansionUndo = {
        volumeId,
        ...(priorExpansion !== undefined ? { priorExpansion } : {}),
      };
      doc = applyVolumeExpansionState(
        doc,
        volumeId,
        proposal.volumeComplete ? "complete" : "expanding",
        now,
      );
    }
  }

  const journal: TransactionJournal = {
    proposalId,
    applyId,
    appliedAtVersion: 0,
    expiresAt: new Date(Date.now() + 8000).toISOString(),
    itemRecords,
    cascadeUndo,
    priorItemStatuses,
    tempIdMap,
    ...(volumeExpansionUndo !== undefined ? { volumeExpansionUndo } : {}),
  };

  const updatedItems: OutlinerProposalItem[] = proposal.items.map((item) => {
    const result = results.find((candidate) => candidate.itemId === item.id);
    if (result) {
      return {
        ...item,
        status: result.status,
        ...(result.status === "applied" ? { appliedAt: now } : {}),
      };
    }
    return selectedIds.has(item.id) ? item : { ...item, status: "skipped" };
  });
  const updatedProposal: OutlinerProposal = {
    ...proposal,
    status: "resolved",
    resolution: "accepted",
    resolvedAt: now,
    items: updatedItems,
  };

  doc = validate(
    stamp(
      {
        ...doc,
        proposals: { ...doc.proposals, [proposalId]: updatedProposal },
        transactionJournals: { ...doc.transactionJournals, [applyId]: journal },
      },
      now,
    ),
  );

  const finalJournal: TransactionJournal = {
    ...journal,
    appliedAtVersion: doc.version,
  };
  doc = {
    ...doc,
    transactionJournals: {
      ...doc.transactionJournals,
      [applyId]: finalJournal,
    },
  };

  return {
    document: doc,
    results,
    applyId,
    impactSet: cascadeUndo.addedImpactIds,
  };
}

export function revertProposal(
  document: OutlineDocument,
  proposalId: string,
  expectedVersion: number,
): OutlineDocument {
  if (document.version !== expectedVersion) {
    throw new Error(`Version mismatch: expected ${expectedVersion}, got ${document.version}`);
  }

  const journalEntry = Object.entries(document.transactionJournals)
    .find(([, journal]) => journal.proposalId === proposalId);
  if (!journalEntry) {
    throw new Error(`No transaction journal found for proposal ${proposalId}`);
  }

  const [journalId, journal] = journalEntry;
  if (document.version !== journal.appliedAtVersion) {
    throw new Error("已有后续改动，无法一键撤销");
  }

  const proposal = document.proposals[proposalId];
  if (!proposal) {
    throw new Error(`Proposal not found: ${proposalId}`);
  }

  const now = timestampAfter(document.updatedAt);
  let nodes = { ...document.nodes };
  let plans = { ...document.plans };
  let certifications = { ...document.certifications };
  let codexLinks = { ...document.codexLinks };
  let proposalImpacts = { ...document.proposalImpacts };

  for (const record of [...journal.itemRecords].reverse()) {
    switch (record.kind) {
      case "create": {
        if (record.createdNodeId) {
          for (const [nodeId, node] of Object.entries(nodes)) {
            if (node.children.includes(record.createdNodeId)) {
              nodes[nodeId] = {
                ...node,
                children: node.children.filter((childId) => childId !== record.createdNodeId),
              };
            }
          }
          delete nodes[record.createdNodeId];
        }
        break;
      }

      case "update": {
        if (record.previousNode) {
          nodes[record.previousNode.id] = record.previousNode;
        }
        break;
      }

      case "delete": {
        const bundle = record.deletedBundle;
        if (bundle) {
          for (const node of bundle.subtree) {
            nodes[node.id] = node;
          }
          const parent = bundle.parentId ? nodes[bundle.parentId] : undefined;
          if (parent) {
            const children = parent.children.filter((childId) => childId !== bundle.deletedRootId);
            children.splice(bundle.positionInParent, 0, bundle.deletedRootId);
            nodes[bundle.parentId] = { ...parent, children };
          }
          for (const plan of bundle.plans) {
            plans[plan.id] = plan;
          }
          for (const certification of bundle.certifications) {
            certifications[certification.id] = certification;
          }
          for (const link of bundle.codexLinks) {
            codexLinks[link.id] = link;
          }
          for (const ref of bundle.clearedRefs) {
            const refNode = nodes[ref.nodeId];
            if (refNode) {
              nodes[ref.nodeId] = { ...refNode, [ref.field]: ref.value };
            }
          }
        }
        break;
      }

      case "move": {
        const nodeId = record.resolvedTargetNodeId;
        if (nodeId && record.previousParentId !== undefined && record.previousPosition !== undefined) {
          for (const [currentId, node] of Object.entries(nodes)) {
            if (node.children.includes(nodeId)) {
              nodes[currentId] = {
                ...node,
                children: node.children.filter((childId) => childId !== nodeId),
              };
            }
          }
          const parent = nodes[record.previousParentId];
          if (parent) {
            const children = [...parent.children];
            children.splice(record.previousPosition, 0, nodeId);
            nodes[record.previousParentId] = { ...parent, children };
          }
        }
        break;
      }
    }
  }

  for (const staled of journal.cascadeUndo.staledNodes) {
    const staledNode = nodes[staled.nodeId];
    if (staledNode) {
      nodes[staled.nodeId] = {
        ...staledNode,
        synopsis: { ...staledNode.synopsis, reviewState: staled.priorReviewState },
        version: staled.priorVersion,
      };
    }
  }
  for (const staled of journal.cascadeUndo.staledPlans) {
    const plan = plans[staled.planId];
    if (plan) {
      plans[staled.planId] = { ...plan, status: staled.priorStatus };
    }
  }
  for (const impactId of journal.cascadeUndo.addedImpactIds) {
    delete proposalImpacts[impactId];
  }

  if (journal.volumeExpansionUndo) {
    const { volumeId, priorExpansion } = journal.volumeExpansionUndo;
    const volume = nodes[volumeId];
    if (volume?.type === "volume") {
      const baseVolume = {
        ...volume,
        version: volume.version + 1,
        updatedAt: now,
      };
      if (priorExpansion !== undefined) {
        nodes[volumeId] = { ...baseVolume, expansion: priorExpansion };
      } else {
        const { expansion: _removed, ...withoutExpansion } = baseVolume;
        void _removed;
        nodes[volumeId] = withoutExpansion;
      }
    }
  }

  const restoredItems: OutlinerProposalItem[] = proposal.items.map((item) => {
    const priorStatus = journal.priorItemStatuses[item.id] ?? item.status;
    const nextItem: OutlinerProposalItem = { ...item, status: priorStatus };
    delete nextItem.appliedAt;
    return nextItem;
  });

  const remainingJournals = Object.fromEntries(
    Object.entries(document.transactionJournals).filter(([id]) => id !== journalId),
  );
  const updatedProposal: OutlinerProposal = {
    ...proposal,
    resolution: "reverted",
    items: restoredItems,
  };

  return validate(
    stamp(
      {
        ...document,
        nodes,
        plans,
        certifications,
        codexLinks,
        proposalImpacts,
        proposals: { ...document.proposals, [proposalId]: updatedProposal },
        transactionJournals: remainingJournals,
      },
      now,
    ),
  );
}

export function acknowledgeImpact(
  document: OutlineDocument,
  impactId: string,
  expectedVersion: number,
): OutlineDocument {
  return acknowledgeImpacts(document, [impactId], expectedVersion);
}

export function acknowledgeImpacts(
  document: OutlineDocument,
  impactIds: string[],
  expectedVersion: number,
): OutlineDocument {
  if (document.version !== expectedVersion) {
    throw new Error(`Version mismatch: expected ${expectedVersion}, got ${document.version}`);
  }

  for (const impactId of impactIds) {
    if (!document.proposalImpacts[impactId]) {
      throw new Error(`Proposal impact not found: ${impactId}`);
    }
  }

  const now = timestampAfter(document.updatedAt);
  const proposalImpacts = { ...document.proposalImpacts };
  for (const impactId of impactIds) {
    const impact = document.proposalImpacts[impactId];
    if (!impact) {
      throw new Error(`Proposal impact not found: ${impactId}`);
    }
    proposalImpacts[impactId] = {
      ...impact,
      reviewedAt: now,
    };
  }

  return validate(
    stamp(
      {
        ...document,
        proposalImpacts,
      },
      now,
    ),
  );
}

export function pruneResolvedProposals(document: OutlineDocument): OutlineDocument {
  const activeJournalProposalIds = new Set(
    Object.values(document.transactionJournals).map((journal) => journal.proposalId),
  );
  const proposalsWithUnreviewedImpacts = new Set(
    Object.values(document.proposalImpacts)
      .filter((impact) => impact.reviewedAt === undefined)
      .map((impact) => impact.sourceProposalId),
  );
  const prunedProposalIds = new Set<string>();

  for (const [proposalId, proposal] of Object.entries(document.proposals)) {
    if (proposal.status !== "resolved" || activeJournalProposalIds.has(proposalId)) {
      continue;
    }

    if (proposal.resolution === "accepted" && proposalsWithUnreviewedImpacts.has(proposalId)) {
      continue;
    }

    prunedProposalIds.add(proposalId);
  }

  if (prunedProposalIds.size === 0) {
    return document;
  }

  const proposals = Object.fromEntries(
    Object.entries(document.proposals).filter(([proposalId]) => !prunedProposalIds.has(proposalId)),
  );
  const proposalImpacts = Object.fromEntries(
    Object.entries(document.proposalImpacts).filter(([, impact]) => !prunedProposalIds.has(impact.sourceProposalId)),
  );
  const now = timestampAfter(document.updatedAt);

  return validate(
    stamp(
      {
        ...document,
        proposals,
        proposalImpacts,
      },
      now,
    ),
  );
}
