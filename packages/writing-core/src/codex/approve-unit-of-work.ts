/**
 * Pure two-phase approve UoW planner (P9).
 *
 * Stage A — codex mutations only (checkpoint → route → AUTO), so Pipeline can
 * project runtime from `finalEntries` before a ChapterSnapshot exists.
 * Stage B — file records + coordinator prepareInput from Stage A + proposals +
 * finalized snapshot/basis.
 *
 * Zero IO. Never aliases caller-owned inputs or returned nested objects.
 */
import { createHash } from "node:crypto";
import type {
  CodexAutoJournalEntry,
  CodexChangeProposal,
  CodexEntry,
  CodexEntrySource,
  CodexKind,
  CodexMutationIntent,
  CodexOp,
  RuntimeStateDelta,
} from "@muses/writing-contracts";
import {
  planCodexMutationBatch,
  planCodexOpBatch,
  type CodexMutationBatchPlanSuccess,
  type CodexMutationIdFactory,
  type CodexMutationTransition,
} from "./fs-codex-store.js";
import { buildCodexAutoJournal } from "./codex-auto-journal.js";
import { planCodexProposalInboxBatch } from "./codex-proposal-inbox.js";
import { classifyReconcilerIntent } from "./reconciliation-policy.js";
import {
  mergeTransactionFileRecords,
  planChapterContentVersionFileRecords,
  planChapterSnapshotAuxiliaryFileRecords,
  planChapterSnapshotFileRecords,
  planCodexAutoJournalFileRecords,
  planCodexEntryFileRecords,
  planProposalFileRecords,
} from "./book-transaction-file-plan.js";
import type { BookTransactionPrepareInput } from "./book-transaction-manifest-store.js";
import type { ChapterSnapshot } from "../snapshot/snapshot-store.js";
import type { ChapterContentVersionBasis } from "../snapshot/chapter-content-version-store.js";

export class ApproveUnitOfWorkPlanError extends Error {
  readonly code: string;
  readonly batchError?: unknown;
  constructor(code: string, message: string, batchError?: unknown) {
    super(message);
    this.name = "ApproveUnitOfWorkPlanError";
    this.code = code;
    if (batchError !== undefined) this.batchError = batchError;
  }
}

/** Brands authentic Stage A results from this module (forged clones rejected). */
const authenticStageAResults = new WeakSet<object>();


export interface PlanApproveCodexChangesArgs {
  readonly bookId: string;
  readonly txId: string;
  readonly createdAt: string;
  readonly currentEntries: readonly CodexEntry[];
  /** Checkpoint OCC ops (may be empty). Planned at most once. */
  readonly checkpointOps: readonly CodexOp[];
  /** Proposal runtime delta — routed only when checkpointOps is non-empty. */
  readonly runtimeDelta: RuntimeStateDelta;
  /** AUTO intents — update-only; create/archive rejected at preflight. */
  readonly autoIntents: readonly CodexMutationIntent[];
  readonly journalProvenance?: {
    readonly agent?: string;
    readonly source?: CodexEntrySource;
    readonly note?: string;
  };
  readonly proposalId?: string;
  /** Default source stamp for checkpoint/routed op creates. */
  readonly opSource?: CodexEntrySource;
  /** Default source stamp for AUTO mutation batch. */
  readonly autoSource?: CodexEntrySource;
}

/**
 * Stage A result carries identity binding fields so Stage B can refuse a
 * forged/mismatched handoff (bookId/txId/createdAt/chapter).
 */
export interface PlanApproveCodexChangesResult {
  readonly bookId: string;
  readonly txId: string;
  readonly createdAt: string;
  /** Chapter from runtimeDelta; Stage B requires snapshot.chapter === this. */
  readonly chapter: number;
  readonly finalEntries: CodexEntry[];
  readonly transitions: CodexMutationTransition[];
  /** Deterministic unique ids (first-seen order across checkpoint/routed/AUTO). */
  readonly changedIds: string[];
  readonly journal: CodexAutoJournalEntry | null;
  /** Actual AUTO intents that produced writes (never synthetic CodexOp→intent). */
  readonly changedAutoIntents: CodexMutationIntent[];
  /** Routed ops planned against post-checkpoint entries (empty when no checkpoint). */
  readonly routedOps: CodexOp[];
  /** Runtime delta after optional route (passthrough when checkpointOps empty). */
  readonly runtimeDelta: RuntimeStateDelta;
}

export interface PlanApproveUnitOfWorkArgs {
  readonly bookId: string;
  readonly txId: string;
  readonly createdAt: string;
  readonly stageA: PlanApproveCodexChangesResult;
  readonly existingProposals: readonly CodexChangeProposal[];
  readonly incomingProposals: readonly CodexChangeProposal[];
  readonly snapshot: ChapterSnapshot;
  readonly contentVersionBasis?: ChapterContentVersionBasis;
}

export interface PlanApproveUnitOfWorkResult {
  readonly prepareInput: BookTransactionPrepareInput;
  readonly finalEntries: CodexEntry[];
  readonly changedIds: string[];
  readonly transitions: CodexMutationTransition[];
  readonly journal: CodexAutoJournalEntry | null;
  readonly proposalOutcomes: ReturnType<
    typeof planCodexProposalInboxBatch
  >["results"];
}

/**
 * Deterministic anonymous-create ids for approve retries.
 * Shared ordinal across checkpoint + routed (+ AUTO) plans for one txId.
 */
export function createApproveCodexIdFactory(txId: string): CodexMutationIdFactory {
  assertSafeTxId(txId);
  let ordinal = 0;
  return (kind: CodexKind): string => {
    const n = ordinal++;
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new ApproveUnitOfWorkPlanError(
        "id_ordinal_overflow",
        "createApproveCodexIdFactory: create ordinal overflow",
      );
    }
    const hash = createHash("sha256");
    hash.update("approve-create-v1");
    writeLengthPrefixedUtf8(hash, txId);
    writeU32(hash, n);
    writeLengthPrefixedUtf8(hash, kind);
    // 32 hex chars — compact, filesystem-safe, stable across retries.
    const digest = hash.digest("hex").slice(0, 32);
    return `codex:${kind}:${digest}`;
  };
}

/**
 * Stage A: plan checkpoint (once) → optional route → AUTO.
 * Does not require ChapterSnapshot.
 */
export function planApproveCodexChanges(
  args: PlanApproveCodexChangesArgs,
): PlanApproveCodexChangesResult {
  assertNonEmptyString(args.bookId, "bookId");
  assertSafeTxId(args.txId);
  assertNonEmptyString(args.createdAt, "createdAt");
  assertChapter(args.runtimeDelta.chapter, "runtimeDelta.chapter");
  assertAutoUpdateOnly(args.autoIntents);

  const currentSnapshot = structuredClone(args.currentEntries) as CodexEntry[];
  const checkpointOps = structuredClone(args.checkpointOps) as CodexOp[];
  const runtimeDeltaIn = structuredClone(args.runtimeDelta) as RuntimeStateDelta;
  const autoIntents = structuredClone(args.autoIntents) as CodexMutationIntent[];
  const chapter = runtimeDeltaIn.chapter;

  const idFactory = createApproveCodexIdFactory(args.txId);
  const opSource = args.opSource ?? "extracted";
  const autoSource = args.autoSource ?? "reconciler";

  const transitions: CodexMutationTransition[] = [];
  const changedIdsRaw: string[] = [];
  let working: CodexEntry[] = currentSnapshot.map((e) => structuredClone(e));

  // RETIRE-b T9: the legacy delta→Codex bridge is retired. Every proposal
  // reaching approve is Codex-native — the reconciler strips these buckets
  // unconditionally and nothing else in production emits them.
  //
  // UNCONDITIONAL, and deliberately outside the checkpointOps branch below: the
  // old routing only ran when checkpointOps was non-empty, so a legacy delta
  // arriving with an EMPTY checkpoint would sail past and become runtimeDeltaOut
  // untouched. This has to gate every ingress, not just the one the bridge used
  // to cover.
  //
  // Asserted on ABSENCE, not emptiness: `characterOps: { upsert: [] }` means an
  // emitter ran and produced nothing this chapter — exactly the run where a
  // tolerant check would hide a regression that silently drops ops on the next.
  for (const bucket of ["characterOps", "hookOps", "secretOps"] as const) {
    if ((runtimeDeltaIn as Record<string, unknown>)[bucket] !== undefined) {
      throw new ApproveUnitOfWorkPlanError(
        "legacy_bucket_present",
        `planApproveCodexChanges: runtimeDelta.${bucket} is Codex-owned and must be absent; `
          + "the legacy delta-routing bridge was retired in RETIRE-b T9",
      );
    }
  }

  // Always empty since T9 retired the routing step. Kept only because
  // `routedOps` is part of the PlanApproveCodexChangesResult contract below.
  const routedOps: CodexOp[] = [];
  const runtimeDeltaOut: RuntimeStateDelta = runtimeDeltaIn;
  if (runtimeDeltaOut.chapter !== chapter) {
    throw new ApproveUnitOfWorkPlanError(
      "chapter_mismatch",
      `planApproveCodexChanges: runtimeDelta.chapter ${runtimeDeltaOut.chapter} !== ${chapter}`,
    );
  }

  if (checkpointOps.length > 0) {
    const checkpointPlan = requireOpPlan(
      planCodexOpBatch(
        working,
        checkpointOps,
        opSource,
        args.createdAt,
        idFactory,
      ),
      "checkpoint",
    );
    appendPlan(transitions, changedIdsRaw, checkpointPlan);
    working = checkpointPlan.finalEntries.map((e) => structuredClone(e));
  }

  // Classify every AUTO intent (per patch op) against post-checkpoint/route
  // entries *before* mutation no-op filtering — AUTHOR_LOCK / PROPOSE / REJECT
  // (including glossary no-ops) fail closed.
  assertAutoIntentsClassified(working, autoIntents);

  const autoPlan = requireMutationPlan(
    planCodexMutationBatch(
      working,
      autoIntents,
      autoSource,
      args.createdAt,
      idFactory,
    ),
    "auto",
  );
  appendPlan(transitions, changedIdsRaw, autoPlan);
  const finalEntries = autoPlan.finalEntries.map((e) => structuredClone(e));
  const changedIds = uniquePreserveOrder(changedIdsRaw);

  const changedAutoIntents = selectChangedAutoIntents(
    autoIntents,
    autoPlan.changedIds,
  );

  let journal: CodexAutoJournalEntry | null = null;
  if (autoPlan.transitions.length > 0) {
    const updatePairs = autoPlan.transitions
      .filter((t): t is CodexMutationTransition & { before: CodexEntry } => t.before != null)
      .map((t) => ({
        before: structuredClone(t.before),
        after: structuredClone(t.after),
        intent: changedAutoIntents.find(
          (intent) => intent.action === "update" && intent.id === t.after.id,
        ),
      }))
      .filter((row): row is {
        before: CodexEntry;
        after: CodexEntry;
        intent: Extract<CodexMutationIntent, { action: "update" }>;
      } => row.intent != null);

    if (updatePairs.length > 0) {
      if (!args.journalProvenance) {
        throw new ApproveUnitOfWorkPlanError(
          "missing_provenance",
          "planApproveCodexChanges: journalProvenance required when AUTO updates change entries",
        );
      }
      journal = buildCodexAutoJournal({
        bookId: args.bookId,
        txId: args.txId,
        intents: updatePairs.map((row) => structuredClone(row.intent)),
        before: updatePairs.map((row) => row.before),
        after: updatePairs.map((row) => row.after),
        appliedAt: args.createdAt,
        provenance: args.journalProvenance,
        ...(args.proposalId !== undefined ? { proposalId: args.proposalId } : {}),
      });
    }
  }

  const result: PlanApproveCodexChangesResult = {
    bookId: args.bookId,
    txId: args.txId,
    createdAt: args.createdAt,
    chapter,
    finalEntries,
    transitions: transitions.map((t) => ({
      before: t.before ? structuredClone(t.before) : null,
      after: structuredClone(t.after),
    })),
    changedIds,
    journal: journal ? structuredClone(journal) : null,
    changedAutoIntents: changedAutoIntents.map((intent) => structuredClone(intent)),
    routedOps: structuredClone(routedOps) as CodexOp[],
    runtimeDelta: structuredClone(runtimeDeltaOut) as RuntimeStateDelta,
  };
  return brandAndFreezeStageA(result);
}

/**
 * Stage B: compose durable file records + prepareInput from Stage A + snapshot.
 */
export function planApproveUnitOfWork(
  args: PlanApproveUnitOfWorkArgs,
): PlanApproveUnitOfWorkResult {
  assertNonEmptyString(args.bookId, "bookId");
  assertSafeTxId(args.txId);
  assertNonEmptyString(args.createdAt, "createdAt");

  // Brand check BEFORE any clone — structural clones / forged objects fail.
  assertAuthenticStageA(args.stageA);
  assertStageACoherence(args.stageA);
  assertStageABinding(args.stageA, args);

  const stageA = cloneStageA(args.stageA);

  const existingProposals = structuredClone(args.existingProposals) as CodexChangeProposal[];
  const incomingProposals = structuredClone(args.incomingProposals) as CodexChangeProposal[];
  assertProposalBookIds(existingProposals, args.bookId, "existing");
  assertProposalBookIds(incomingProposals, args.bookId, "incoming");

  const snapshot = structuredClone(args.snapshot) as ChapterSnapshot;
  if (snapshot.chapter !== stageA.chapter) {
    throw new ApproveUnitOfWorkPlanError(
      "chapter_mismatch",
      `planApproveUnitOfWork: snapshot.chapter ${snapshot.chapter} !== stageA.chapter ${stageA.chapter}`,
    );
  }

  const basis = args.contentVersionBasis
    ? structuredClone(args.contentVersionBasis) as ChapterContentVersionBasis
    : undefined;

  const codexFiles = planCodexEntryFileRecords(stageA.transitions);
  const journalFiles = stageA.journal
    ? planCodexAutoJournalFileRecords(stageA.journal)
    : [];

  const proposalBatch = planCodexProposalInboxBatch(
    existingProposals,
    incomingProposals,
  );
  const proposalFiles = planProposalFileRecords(proposalBatch.finalWrites);

  // When basis carries a legacy (unpadded) chapterDir, auxiliary files must
  // use the same dir — never default to padded and split the chapter folder.
  const snapshotFiles = basis
    ? mergeTransactionFileRecords([
      planChapterContentVersionFileRecords(snapshot, basis).files,
      planChapterSnapshotAuxiliaryFileRecords(snapshot, basis.chapterDir),
    ])
    : planChapterSnapshotFileRecords(snapshot);

  const files = mergeTransactionFileRecords([
    codexFiles,
    journalFiles,
    proposalFiles,
    snapshotFiles,
  ]);

  const prepareInput: BookTransactionPrepareInput = {
    id: args.txId,
    bookId: args.bookId,
    createdAt: args.createdAt,
    intents: stageA.changedAutoIntents.map((intent) => structuredClone(intent)),
    files: files.map((file) => structuredClone(file)),
  };

  return {
    prepareInput,
    finalEntries: stageA.finalEntries.map((e) => structuredClone(e)),
    changedIds: [...stageA.changedIds],
    transitions: stageA.transitions.map((t) => ({
      before: t.before ? structuredClone(t.before) : null,
      after: structuredClone(t.after),
    })),
    journal: stageA.journal ? structuredClone(stageA.journal) : null,
    proposalOutcomes: proposalBatch.results.map((item) => structuredClone(item)),
  };
}

function cloneStageA(
  stageA: PlanApproveCodexChangesResult,
): PlanApproveCodexChangesResult {
  return {
    bookId: stageA.bookId,
    txId: stageA.txId,
    createdAt: stageA.createdAt,
    chapter: stageA.chapter,
    finalEntries: stageA.finalEntries.map((e) => structuredClone(e)),
    transitions: stageA.transitions.map((t) => ({
      before: t.before ? structuredClone(t.before) : null,
      after: structuredClone(t.after),
    })),
    changedIds: [...stageA.changedIds],
    journal: stageA.journal ? structuredClone(stageA.journal) : null,
    changedAutoIntents: stageA.changedAutoIntents.map((intent) =>
      structuredClone(intent)
    ),
    routedOps: structuredClone(stageA.routedOps) as CodexOp[],
    runtimeDelta: structuredClone(stageA.runtimeDelta) as RuntimeStateDelta,
  };
}

function assertStageABinding(
  stageA: PlanApproveCodexChangesResult,
  args: PlanApproveUnitOfWorkArgs,
): void {
  if (stageA.bookId !== args.bookId) {
    throw new ApproveUnitOfWorkPlanError(
      "identity_mismatch",
      `planApproveUnitOfWork: stageA.bookId (${stageA.bookId}) !== args.bookId (${args.bookId})`,
    );
  }
  if (stageA.txId !== args.txId) {
    throw new ApproveUnitOfWorkPlanError(
      "identity_mismatch",
      `planApproveUnitOfWork: stageA.txId (${stageA.txId}) !== args.txId (${args.txId})`,
    );
  }
  if (stageA.createdAt !== args.createdAt) {
    throw new ApproveUnitOfWorkPlanError(
      "identity_mismatch",
      `planApproveUnitOfWork: stageA.createdAt (${stageA.createdAt}) !== args.createdAt (${args.createdAt})`,
    );
  }
  if (stageA.runtimeDelta.chapter !== stageA.chapter) {
    throw new ApproveUnitOfWorkPlanError(
      "chapter_mismatch",
      `planApproveUnitOfWork: stageA.runtimeDelta.chapter ${stageA.runtimeDelta.chapter} !== stageA.chapter ${stageA.chapter}`,
    );
  }
}

function assertProposalBookIds(
  proposals: readonly CodexChangeProposal[],
  bookId: string,
  label: string,
): void {
  for (const proposal of proposals) {
    if (proposal.bookId !== bookId) {
      throw new ApproveUnitOfWorkPlanError(
        "foreign_proposal",
        `planApproveUnitOfWork: ${label} proposal ${proposal.id} bookId ${proposal.bookId} !== ${bookId}`,
      );
    }
  }
}

function assertAutoUpdateOnly(intents: readonly CodexMutationIntent[]): void {
  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i]!;
    if (intent.action !== "update") {
      throw new ApproveUnitOfWorkPlanError(
        "invalid_auto_intent",
        `planApproveCodexChanges: autoIntents[${i}] action=${intent.action}; only update is allowed`,
      );
    }
  }
}

/**
 * Every AUTO intent must classify as AUTO for each patch op against the
 * current base entry, before mutation planning / no-op filtering.
 */
function assertAutoIntentsClassified(
  entries: readonly CodexEntry[],
  intents: readonly CodexMutationIntent[],
): void {
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i]!;
    if (intent.action !== "update") {
      throw new ApproveUnitOfWorkPlanError(
        "non_auto_intent",
        `planApproveCodexChanges: autoIntents[${i}] action=${intent.action} is not AUTO`,
      );
    }
    const baseEntry = byId.get(intent.id) ?? null;
    const ops = intent.patch.ops;
    if (!ops || ops.length === 0) {
      // Empty patch still classified (glossary/secret AUTHOR_LOCK etc.).
      const classified = classifyReconcilerIntent({ intent, baseEntry });
      if (classified.decision !== "AUTO") {
        throw new ApproveUnitOfWorkPlanError(
          "non_auto_intent",
          `planApproveCodexChanges: autoIntents[${i}] decision=${classified.decision} (${classified.reason})`,
        );
      }
      continue;
    }
    for (let opIndex = 0; opIndex < ops.length; opIndex++) {
      const singleOpIntent: CodexMutationIntent = {
        ...intent,
        patch: {
          kind: intent.patch.kind,
          ops: [ops[opIndex]!],
        } as typeof intent.patch,
      };
      const classified = classifyReconcilerIntent({
        intent: singleOpIntent,
        baseEntry,
      });
      if (classified.decision !== "AUTO") {
        throw new ApproveUnitOfWorkPlanError(
          "non_auto_intent",
          `planApproveCodexChanges: autoIntents[${i}] op[${opIndex}] decision=${classified.decision} (${classified.reason})`,
        );
      }
    }
  }
}

function brandAndFreezeStageA(
  result: PlanApproveCodexChangesResult,
): PlanApproveCodexChangesResult {
  const frozen = deepFreeze(result);
  authenticStageAResults.add(frozen as object);
  return frozen;
}

function assertAuthenticStageA(stageA: PlanApproveCodexChangesResult): void {
  if (!authenticStageAResults.has(stageA as object)) {
    throw new ApproveUnitOfWorkPlanError(
      "forged_stage_a",
      "planApproveUnitOfWork: stageA must be an authentic planApproveCodexChanges result (forged/cloned objects rejected)",
    );
  }
}

function assertStageACoherence(stageA: PlanApproveCodexChangesResult): void {
  if (stageA.journal) {
    if (stageA.journal.bookId !== stageA.bookId) {
      throw new ApproveUnitOfWorkPlanError(
        "journal_identity_mismatch",
        `planApproveUnitOfWork: journal.bookId ${stageA.journal.bookId} !== stageA.bookId ${stageA.bookId}`,
      );
    }
    if (stageA.journal.txId !== stageA.txId) {
      throw new ApproveUnitOfWorkPlanError(
        "journal_identity_mismatch",
        `planApproveUnitOfWork: journal.txId ${stageA.journal.txId} !== stageA.txId ${stageA.txId}`,
      );
    }
  }

  const finalById = new Map(stageA.finalEntries.map((e) => [e.id, e]));
  for (let i = 0; i < stageA.changedAutoIntents.length; i++) {
    const intent = stageA.changedAutoIntents[i]!;
    if (intent.action !== "update") {
      throw new ApproveUnitOfWorkPlanError(
        "invalid_auto_intent",
        `planApproveUnitOfWork: changedAutoIntents[${i}] action=${intent.action}; only update is allowed`,
      );
    }
    if (!finalById.has(intent.id)) {
      throw new ApproveUnitOfWorkPlanError(
        "incoherent_stage_a",
        `planApproveUnitOfWork: changedAutoIntents[${i}] id ${intent.id} missing from finalEntries`,
      );
    }
    if (!stageA.changedIds.includes(intent.id)) {
      throw new ApproveUnitOfWorkPlanError(
        "incoherent_stage_a",
        `planApproveUnitOfWork: changedAutoIntents[${i}] id ${intent.id} missing from changedIds`,
      );
    }
    const matchedTransition = stageA.transitions.some(
      (t) => t.after.id === intent.id && t.before != null,
    );
    if (!matchedTransition) {
      throw new ApproveUnitOfWorkPlanError(
        "incoherent_stage_a",
        `planApproveUnitOfWork: changedAutoIntents[${i}] id ${intent.id} has no update transition`,
      );
    }
  }

  for (const id of stageA.changedIds) {
    if (!finalById.has(id)) {
      throw new ApproveUnitOfWorkPlanError(
        "incoherent_stage_a",
        `planApproveUnitOfWork: changedId ${id} missing from finalEntries`,
      );
    }
  }
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  const obj = value as object;
  for (const key of Reflect.ownKeys(obj)) {
    const child = (obj as Record<PropertyKey, unknown>)[key];
    if (child !== null && typeof child === "object") {
      deepFreeze(child);
    }
  }
  return Object.freeze(value);
}

function appendPlan(
  transitions: CodexMutationTransition[],
  changedIds: string[],
  plan: CodexMutationBatchPlanSuccess,
): void {
  for (const transition of plan.transitions) {
    transitions.push({
      before: transition.before ? structuredClone(transition.before) : null,
      after: structuredClone(transition.after),
    });
  }
  for (const id of plan.changedIds) changedIds.push(id);
}

function uniquePreserveOrder(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function requireOpPlan(
  plan: ReturnType<typeof planCodexOpBatch>,
  label: string,
): CodexMutationBatchPlanSuccess {
  if (!plan.ok) {
    throw new ApproveUnitOfWorkPlanError(
      plan.error.code,
      `planApproveCodexChanges(${label}): ${plan.error.code}: ${plan.error.message}`,
      plan.error,
    );
  }
  return plan;
}

function requireMutationPlan(
  plan: ReturnType<typeof planCodexMutationBatch>,
  label: string,
): CodexMutationBatchPlanSuccess {
  if (!plan.ok) {
    throw new ApproveUnitOfWorkPlanError(
      plan.error.code,
      `planApproveCodexChanges(${label}): ${plan.error.code}: ${plan.error.message}`,
      plan.error,
    );
  }
  return plan;
}

function selectChangedAutoIntents(
  intents: readonly CodexMutationIntent[],
  changedIds: readonly string[],
): CodexMutationIntent[] {
  // Preflight guarantees update-only; match by id in intent order.
  const selected: CodexMutationIntent[] = [];
  let changedIndex = 0;
  for (const intent of intents) {
    if (changedIndex >= changedIds.length) break;
    if (intent.action !== "update") {
      throw new ApproveUnitOfWorkPlanError(
        "invalid_auto_intent",
        "planApproveCodexChanges: non-update AUTO intent leaked past preflight",
      );
    }
    if (intent.id !== changedIds[changedIndex]) continue;
    selected.push(structuredClone(intent));
    changedIndex += 1;
  }
  if (changedIndex !== changedIds.length) {
    throw new ApproveUnitOfWorkPlanError(
      "auto_intent_mismatch",
      "planApproveCodexChanges: AUTO changedIds do not align with intents",
    );
  }
  return selected;
}

function assertNonEmptyString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ApproveUnitOfWorkPlanError(
      "invalid_field",
      `approve planner: ${field} must be a non-empty string`,
    );
  }
}

function assertChapter(value: unknown, field: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new ApproveUnitOfWorkPlanError(
      "invalid_chapter",
      `approve planner: ${field} must be a non-negative safe integer, got ${String(value)}`,
    );
  }
}

/**
 * Reject unpaired UTF-16 surrogates so Buffer UTF-8 encoding cannot collapse
 * distinct txIds (e.g. lone D800 vs U+FFFD) into the same hash input.
 */
function assertSafeTxId(txId: unknown): asserts txId is string {
  assertNonEmptyString(txId, "txId");
  // ManifestStore-safe: reject path separators / traversal / ADS / NUL early.
  if (
    txId.includes("/")
    || txId.includes("\\")
    || txId.includes("..")
    || txId.includes(":")
    || txId.includes("\0")
  ) {
    throw new ApproveUnitOfWorkPlanError(
      "invalid_txId",
      `createApproveCodexIdFactory: txId is not ManifestStore-safe: ${JSON.stringify(txId)}`,
    );
  }
  for (let i = 0; i < txId.length; i++) {
    const code = txId.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= txId.length) {
        throw new ApproveUnitOfWorkPlanError(
          "invalid_txId",
          "createApproveCodexIdFactory: txId contains unpaired high surrogate",
        );
      }
      const low = txId.charCodeAt(i + 1);
      if (low < 0xdc00 || low > 0xdfff) {
        throw new ApproveUnitOfWorkPlanError(
          "invalid_txId",
          "createApproveCodexIdFactory: txId contains unpaired high surrogate",
        );
      }
      i += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new ApproveUnitOfWorkPlanError(
        "invalid_txId",
        "createApproveCodexIdFactory: txId contains unpaired low surrogate",
      );
    }
  }
}

function writeLengthPrefixedUtf8(
  hash: ReturnType<typeof createHash>,
  value: string,
): void {
  const bytes = Buffer.from(value, "utf8");
  writeU32(hash, bytes.length);
  hash.update(bytes);
}

function writeU32(hash: ReturnType<typeof createHash>, value: number): void {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  hash.update(buf);
}
