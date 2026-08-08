import type {
  AuditReport,
  CheckpointProductKind,
  Phase1GuardrailSnapshot,
  PipelinePhase,
  RunStageCheckpoint,
  StatePatchProposal,
} from "@muses/writing-contracts";
import { Phase1GuardrailSnapshotSchema } from "@muses/writing-contracts";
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
  readonly phase1Guardrail?: Phase1GuardrailSnapshot;
  readonly rehydrate: {
    chapter: number;
    targetPhase: PipelinePhase;
    chapterTitle?: string;
    chapterText?: string;
    extractorCandidates?: unknown;
    reconcilerProposal?: StatePatchProposal;
    auditReport?: AuditReport;
  };
  readonly continuation?: { stage: PipelinePhase; partialOutput: string; partialAttemptId?: string };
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

export function latestPhase1GuardrailFromArchive(
  store: RunArchiveStore,
  runId: string,
  chapter: number,
): Phase1GuardrailSnapshot | undefined {
  let latest: Phase1GuardrailSnapshot | undefined;
  for (const event of store.readEvents(runId)) {
    if (event.type !== "phase1-guardrail") continue;
    const snapshot = Phase1GuardrailSnapshotSchema.parse(event.snapshot);
    if (snapshot.runId !== runId || snapshot.chapter !== chapter) {
      throw new Error(
        `retry: Phase -1 guardrail identity mismatch for ${runId} chapter ${chapter}`,
      );
    }
    latest = snapshot;
  }
  return latest;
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
  const phase1Guardrail = latestPhase1GuardrailFromArchive(
    store,
    runId,
    meta.chapter,
  );

  const planProduct = product("plan") as { body?: string } | undefined;
  const composerProduct = product("composer-context");
  const writerProduct = product("chapter-draft") as
    | { chapterTitle?: string; chapterText?: string }
    | undefined;
  const extractorProduct = product("extractor-output");
  const recoveryReviseInput = fromStage === "revising"
    ? revisingRecoveryInputFromGateSurface(meta.staged?.gateSurface)
    : undefined;
  const auditProduct = (
    product("audit-report") as AuditReport | undefined
  )
    ?? latestAuditReportFromEvents(store, runId, meta.chapter)
    ?? auditReportFromRecoveryReviseInput(runId, meta.chapter, recoveryReviseInput);

  const need = (cond: boolean, what: string): void => {
    if (!cond) {
      throw new Error(`retry: missing required checkpoint (${what}) for stage ${fromStage}`);
    }
  };

  // Component 5 v3 audit-first order: planning → composing → writing →
  // auditing → revising → (post-accept) extracting → reconciling.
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
    case "auditing":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      break;
    case "revising":
      need(planProduct?.body !== undefined, "plan");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(auditProduct !== undefined, "audit-report");
      break;
    case "extracting":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(auditProduct !== undefined, "audit-report");
      break;
    case "reconciling":
      need(planProduct?.body !== undefined, "plan");
      need(composerProduct !== undefined, "composer-context");
      need(writerProduct?.chapterText !== undefined, "chapter-draft");
      need(auditProduct !== undefined, "audit-report");
      need(extractorProduct !== undefined, "extractor-output");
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
  if (fromStage === "reconciling") {
    if (extractorProduct !== undefined) {
      rehydrate.extractorCandidates = extractorProduct;
    }
  }
  // v3: a retry from auditing re-derives extract/reconcile in the
  // post-accept 后处理 — no candidates/proposal rehydration needed there.
  if (fromStage === "revising" || fromStage === "extracting" || fromStage === "reconciling") {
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
    ...(phase1Guardrail !== undefined ? { phase1Guardrail } : {}),
    rehydrate,
    products,
    ...(fromStage === "revising"
      ? { recoveryReviseInput }
      : {}),
  };
}

function latestAuditReportFromEvents(
  store: RunArchiveStore,
  runId: string,
  chapter: number,
): AuditReport | undefined {
  let latest: AuditReport | undefined;
  for (const event of store.readEvents(runId)) {
    if (event.type === "audit-report" && event.report.chapter === chapter) {
      latest = event.report;
    }
  }
  return latest;
}

function auditReportFromRecoveryReviseInput(
  runId: string,
  chapter: number,
  input: unknown,
): AuditReport | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as {
    mode?: unknown;
    issues?: unknown;
    instruction?: unknown;
  };
  if (typeof record.mode !== "string") return undefined;
  if (record.mode === "instruct" && typeof record.instruction !== "string") {
    return undefined;
  }
  const issues = Array.isArray(record.issues)
    ? record.issues as AuditReport["issues"]
    : [];
  return {
    reportId: `recovered-revising-audit:${runId}`,
    generatedAt: new Date(0).toISOString(),
    chapter,
    passed: !issues.some((issue) => issue.severity === "block"),
    issues,
    summary: "Recovered from staged reviser input because audit checkpoint was unavailable.",
    generatedBy: {
      agent: { name: "auditor", version: "recovered" },
      promptRef: {
        agent: "auditor",
        version: "recovered",
        language: "zh",
        domain: "webnovel",
      },
      model: "recovered",
      provider: "archive",
    },
  };
}

function revisingRecoveryInputFromGateSurface(surface: unknown): unknown | undefined {
  if (!surface || typeof surface !== "object") return undefined;
  const record = surface as { kind?: unknown; reviseInput?: unknown };
  if (record.kind !== "revising-recovery") return undefined;
  return record.reviseInput;
}
