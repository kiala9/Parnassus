import type {
  AuditReport,
  CheckpointProductKind,
  PipelinePhase,
  RunStageCheckpoint,
  StatePatchProposal,
} from "@muses/writing-contracts";
import type { RunArchiveStore } from "@muses/writing-core";

/** Minimum chapterText length (chars) for a writer draft to be releasable. */
export const RELEASE_HARD_FLOOR = 500;

/** A draft is releasable when it has non-empty content above the hard floor. */
export function isReleasableDraft(
  product: unknown,
): product is { chapterTitle: string; chapterText: string } {
  if (!product || typeof product !== "object") return false;
  const text = (product as { chapterText?: unknown }).chapterText;
  return typeof text === "string" && text.length >= RELEASE_HARD_FLOOR;
}

/** Highest-attempt checkpoint for a productKind (order-independent). */
export function latestCheckpoint(
  checkpoints: readonly RunStageCheckpoint[],
  productKind: CheckpointProductKind,
): RunStageCheckpoint | undefined {
  let best: RunStageCheckpoint | undefined;
  for (const cp of checkpoints) {
    if (cp.productKind !== productKind) continue;
    if (!best || cp.attempt > best.attempt) best = cp;
  }
  return best;
}

/** Reconstruct the text emitted for a stage before failure from events.jsonl. */
export function extractStagePartial(
  store: RunArchiveStore,
  runId: string,
  stage: PipelinePhase,
): string {
  const events = store.readEvents(runId);
  let startIdx = 0;
  for (const [i, event] of events.entries()) {
    if (
      (event.type === "stage-retry-started" || event.type === "stage-resume-started")
      && event.stage === stage
    ) {
      startIdx = i + 1;
    }
  }

  let out = "";
  for (const event of events.slice(startIdx)) {
    if (event.type === "delta" && event.stage === stage && event.kind === "text") {
      out += event.text;
    }
  }
  return out;
}

export interface ResumePlan {
  readonly runId: string;
  readonly chapter: number;
  readonly fromStage: PipelinePhase;
  readonly targetPhase: PipelinePhase;
  readonly rehydrate: {
    chapter: number;
    targetPhase: PipelinePhase;
    chapterTitle?: string;
    chapterText?: string;
    extractorCandidates?: unknown;
    reconcilerProposal?: StatePatchProposal;
    auditReport?: AuditReport;
  };
  readonly continuation?: { stage: PipelinePhase; partialOutput: string };
  /** Inputs the live downstream stages need, reconstructed from checkpoints. */
  readonly products: {
    memo?: string;
    composerOutput?: unknown;
    chapterTitle?: string;
    chapterText?: string;
    extractorCandidates?: unknown;
  };
  readonly recoveryReviseInput?: unknown;
}

const TARGET_PHASE: Partial<Record<PipelinePhase, PipelinePhase>> = {
  planning: "idle",
  composing: "awaiting_compose",
  writing: "awaiting_write",
  extracting: "awaiting_review",
  reconciling: "awaiting_reconcile",
  auditing: "awaiting_audit",
  revising: "awaiting_decisions",
};

export function stageProductKind(stage: PipelinePhase): CheckpointProductKind {
  switch (stage) {
    case "planning":
      return "plan";
    case "composing":
      return "composer-context";
    case "writing":
      return "chapter-draft";
    case "extracting":
      return "extractor-output";
    case "reconciling":
      return "reconciler-proposal";
    case "auditing":
      return "audit-report";
    case "revising":
      return "revision-draft";
    default:
      throw new Error(`retry: no productKind for stage ${stage}`);
  }
}

export function buildResumeFromCheckpoints(
  store: RunArchiveStore,
  runId: string,
  fromStage: PipelinePhase,
): ResumePlan {
  const meta = store.readMeta(runId);
  const checkpoints = store.readCheckpoints(runId);
  const product = (kind: CheckpointProductKind): unknown => {
    const cp = latestCheckpoint(checkpoints, kind);
    return cp ? store.readCheckpointProduct(runId, cp.productRef) : undefined;
  };
  const targetPhase = TARGET_PHASE[fromStage];
  if (!targetPhase) {
    throw new Error(`retry: stage "${fromStage}" is not retriable`);
  }

  const planProduct = product("plan") as { body?: string } | undefined;
  const composerProduct = product("composer-context");
  const writerProduct = product("chapter-draft") as
    | { chapterTitle?: string; chapterText?: string }
    | undefined;
  const extractorProduct = product("extractor-output");
  const reconcilerProduct = product("reconciler-proposal") as StatePatchProposal | undefined;
  const auditProduct = product("audit-report") as AuditReport | undefined;

  const need = (cond: boolean, what: string): void => {
    if (!cond) {
      throw new Error(`retry: missing required checkpoint (${what}) for stage ${fromStage}`);
    }
  };

  switch (fromStage) {
    case "planning":
      break;
    case "composing":
      need(planProduct?.body !== undefined, "plan");
      break;
    case "writing":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      break;
    case "extracting":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      break;
    case "reconciling":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(extractorProduct !== undefined, "extractor-output");
      break;
    case "auditing":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(extractorProduct !== undefined, "extractor-output");
      need(reconcilerProduct !== undefined, "reconciler-proposal");
      break;
    case "revising":
      need(planProduct?.body !== undefined, "plan");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(auditProduct !== undefined, "audit-report");
      break;
    default:
      throw new Error(`retry: stage "${fromStage}" is not retriable`);
  }

  const rehydrate: ResumePlan["rehydrate"] = { chapter: meta.chapter, targetPhase };
  if (
    fromStage === "extracting"
    || fromStage === "reconciling"
    || fromStage === "auditing"
    || fromStage === "revising"
  ) {
    if (writerProduct?.chapterTitle !== undefined) {
      rehydrate.chapterTitle = writerProduct.chapterTitle;
    }
    if (writerProduct?.chapterText !== undefined) {
      rehydrate.chapterText = writerProduct.chapterText;
    }
  }
  if (fromStage === "reconciling" || fromStage === "auditing") {
    if (extractorProduct !== undefined) {
      rehydrate.extractorCandidates = extractorProduct;
    }
  }
  if (fromStage === "auditing") {
    if (reconcilerProduct !== undefined) {
      rehydrate.reconcilerProposal = reconcilerProduct;
    }
  }
  if (fromStage === "revising") {
    if (auditProduct !== undefined) {
      rehydrate.auditReport = auditProduct;
    }
  }

  const products: ResumePlan["products"] = {};
  if (planProduct?.body !== undefined) products.memo = planProduct.body;
  if (composerProduct !== undefined) products.composerOutput = composerProduct;
  if (writerProduct?.chapterTitle !== undefined) products.chapterTitle = writerProduct.chapterTitle;
  if (writerProduct?.chapterText !== undefined) products.chapterText = writerProduct.chapterText;
  if (extractorProduct !== undefined) products.extractorCandidates = extractorProduct;

  return {
    runId,
    chapter: meta.chapter,
    fromStage,
    targetPhase,
    rehydrate,
    products,
    ...(fromStage === "revising"
      ? { recoveryReviseInput: revisingRecoveryInputFromGateSurface(meta.staged?.gateSurface) }
      : {}),
  };
}

function revisingRecoveryInputFromGateSurface(surface: unknown): unknown | undefined {
  if (!surface || typeof surface !== "object") return undefined;
  const record = surface as { kind?: unknown; reviseInput?: unknown };
  if (record.kind !== "revising-recovery") return undefined;
  return record.reviseInput;
}
