import type {
  OutlineDocument,
  PlanStatus,
  ReviewState,
} from "@muses/writing-contracts";

// Implementations are added task-by-task in this batch.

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
