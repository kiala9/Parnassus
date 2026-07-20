/**
 * Durable ensure seam for the legacy Codex migration.
 *
 * The pure planner owns migration policy. This module only freezes one planner
 * attempt into a deterministic BookTransactionCoordinator request, commits the
 * Codex transitions + lossless archive + meta marker as one UoW, then reloads
 * the in-memory Codex holder and reports fresh disk truth.
 */
import { createHash } from "node:crypto";
import type {
  CodexMutationIntent,
  CodexReadinessBlocker,
  RuntimeState,
} from "@muses/writing-contracts";
import {
  mergeTransactionFileRecords,
  planCodexEntryFileRecords,
} from "./book-transaction-file-plan.js";
import type {
  BookTransactionPrepareFileInput,
  BookTransactionPrepareInput,
} from "./book-transaction-manifest-store.js";
import {
  type BookTransactionCoordinator,
  type BookTransactionCoordinatorResult,
} from "./book-transaction-coordinator.js";
import {
  CODEX_MIGRATION_META_RELATIVE_PATH,
  CodexMigrationMetaSchema,
  CodexMigrationMetaStore,
  type CodexMigrationMeta,
  type CodexMigrationMetaBlocker,
} from "./codex-migration-meta.js";
import { type CodexStore } from "./fs-codex-store.js";
import {
  planLegacyCodexMigration,
  type LegacyCodexMigrationArchivePayload,
  type LegacyCodexMigrationOutcome,
  type PlanLegacyCodexMigrationResult,
} from "./legacy-codex-migration.js";

const TRANSACTION_ID_PREFIX = "legacy-codex-migration-";

export type LegacyCodexMigrationReadinessBlocker =
  | CodexReadinessBlocker
  | CodexMigrationMetaBlocker;

export interface EnsureLegacyCodexMigrationInput {
  readonly bookRoot: string;
  readonly bookId: string;
  readonly foundationVersion: 1 | 2;
  readonly state: RuntimeState;
  readonly codexStore: Pick<
    CodexStore,
    "list" | "listReadinessBlockers" | "reloadFromDisk"
  >;
  readonly coordinator: Pick<BookTransactionCoordinator, "execute">;
  /** Frozen attempt timestamp. Callers must reuse it for an exact retry. */
  readonly now: string;
}

export interface EnsureLegacyCodexMigrationResult {
  /** The plan whose exact contents were committed (or skipped if complete). */
  readonly attemptPlan: PlanLegacyCodexMigrationResult;
  /** Plan recomputed from post-commit Codex + meta disk truth. */
  readonly plan: PlanLegacyCodexMigrationResult;
  /** Strictly parsed post-commit (or already-current) migration meta. */
  readonly meta: CodexMigrationMeta;
  readonly readinessBlockers: readonly LegacyCodexMigrationReadinessBlocker[];
  readonly readyForGeneration: boolean;
  readonly transactionId: string | null;
  readonly transaction: BookTransactionCoordinatorResult | null;
}

export interface LegacyCodexMigrationTransactionIdentityInput {
  readonly bookId: string;
  readonly outcome: Exclude<LegacyCodexMigrationOutcome, "already_complete">;
  readonly createdAt: string;
  readonly intents: readonly CodexMutationIntent[];
  readonly files: readonly BookTransactionPrepareFileInput[];
}

function sortJsonKeys(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  const source = value as Record<string, unknown>;
  const out = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(source).sort()) {
    Object.defineProperty(out, key, {
      value: sortJsonKeys(source[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function stableJson(value: unknown, space?: number): string {
  let nativeJson: string | undefined;
  try {
    nativeJson = JSON.stringify(value);
  } catch (error) {
    throw new Error(
      `legacy Codex migration serializer: non-JSON input: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (nativeJson === undefined) {
    throw new Error("legacy Codex migration serializer: non-JSON root value");
  }
  return JSON.stringify(sortJsonKeys(JSON.parse(nativeJson) as unknown), null, space);
}

function stablePrettyJson(value: unknown): string {
  return `${stableJson(value, 2)}\n`;
}

/** Stable, lossless JSON record for the planner's archive payload. */
export function serializeLegacyCodexMigrationArchive(
  archive: LegacyCodexMigrationArchivePayload,
): string {
  return stablePrettyJson(archive);
}

/** Strict meta validation plus stable JSON bytes for the final UoW marker. */
export function serializeLegacyCodexMigrationMeta(meta: unknown): string {
  return stablePrettyJson(CodexMigrationMetaSchema.parse(meta));
}

function canonicalFileIdentity(
  file: BookTransactionPrepareFileInput,
): unknown {
  if ("content" in file) {
    const content = file.content;
    return {
      path: file.path,
      tombstone: false,
      content:
        typeof content === "string"
          ? { encoding: "utf8", value: content }
          : { encoding: "base64", value: Buffer.from(content).toString("base64") },
    };
  }
  return {
    path: file.path,
    tombstone: true,
    tombstoneKind: file.tombstoneKind ?? "file",
  };
}

/**
 * Hash the complete frozen attempt identity, not only its source fingerprint.
 * Thus a repaired same-source needs_input -> ready attempt gets a distinct id.
 */
export function legacyCodexMigrationTransactionId(
  input: LegacyCodexMigrationTransactionIdentityInput,
): string {
  const identity = {
    schemaVersion: 1,
    kind: "legacy_codex_migration",
    bookId: input.bookId,
    outcome: input.outcome,
    createdAt: input.createdAt,
    intents: input.intents,
    files: input.files.map(canonicalFileIdentity),
  };
  const digest = createHash("sha256")
    .update(stableJson(identity), "utf8")
    .digest("hex");
  return `${TRANSACTION_ID_PREFIX}${digest}`;
}

function assertAttemptMeta(
  plan: PlanLegacyCodexMigrationResult,
): CodexMigrationMeta {
  const meta = CodexMigrationMetaSchema.parse(plan.meta);
  const expectedStatus = plan.outcome === "needs_input" ? "needs_input" : "complete";
  if (meta.status !== expectedStatus) {
    throw new Error(
      `ensureLegacyCodexMigration: ${plan.outcome} plan produced meta.status=${meta.status}`,
    );
  }
  if (
    meta.sourceFingerprint !== plan.sourceFingerprint
    || meta.archiveRef !== plan.archiveRef
  ) {
    throw new Error(
      "ensureLegacyCodexMigration: plan meta does not match source/archive identity",
    );
  }
  return meta;
}

function assertFreshMeta(
  loaded: CodexMigrationMeta | null,
  expected: CodexMigrationMeta,
): CodexMigrationMeta {
  if (loaded === null) {
    throw new Error(
      `ensureLegacyCodexMigration: committed ${CODEX_MIGRATION_META_RELATIVE_PATH} is missing`,
    );
  }
  const meta = CodexMigrationMetaSchema.parse(loaded);
  if (
    serializeLegacyCodexMigrationMeta(meta)
    !== serializeLegacyCodexMigrationMeta(expected)
  ) {
    throw new Error(
      `ensureLegacyCodexMigration: committed ${CODEX_MIGRATION_META_RELATIVE_PATH} does not match attempt`,
    );
  }
  return meta;
}

function readiness(
  meta: CodexMigrationMeta,
  codexBlockers: readonly CodexReadinessBlocker[],
  plan: PlanLegacyCodexMigrationResult,
): {
  readonly readinessBlockers: readonly LegacyCodexMigrationReadinessBlocker[];
  readonly readyForGeneration: boolean;
} {
  const readinessBlockers: LegacyCodexMigrationReadinessBlocker[] = [
    ...codexBlockers.map((blocker) => structuredClone(blocker)),
    ...meta.blockers.map((blocker) => structuredClone(blocker)),
    ...plan.blockers.map((blocker) => structuredClone(blocker)),
  ];
  const planReady =
    plan.outcome === "already_complete" || plan.outcome === "ready";
  return {
    readinessBlockers,
    readyForGeneration:
      meta.status === "complete"
      && meta.blockers.length === 0
      && planReady
      && plan.blockers.length === 0
      && codexBlockers.length === 0,
  };
}

/**
 * Resolve the exact transition set for a durable attempt.
 *
 * A ready zero-intent plan legitimately has no mutation plan. Any ready plan
 * that claims intents without a successful mutation plan is inconsistent and
 * must fail before coordinator.execute.
 */
export function legacyCodexMigrationAttemptTransitions(
  plan: PlanLegacyCodexMigrationResult,
) {
  if (plan.outcome !== "ready") return [];
  if (plan.mutationPlan === null) {
    if (plan.intents.length === 0) return [];
    throw new Error(
      "ensureLegacyCodexMigration: ready plan with intents is missing mutationPlan",
    );
  }
  if (!plan.mutationPlan.ok) {
    throw new Error(
      `ensureLegacyCodexMigration: ready mutationPlan failed: ${plan.mutationPlan.error.code}: ${plan.mutationPlan.error.message}`,
    );
  }
  return plan.mutationPlan.transitions;
}

function planFromCurrent(
  input: EnsureLegacyCodexMigrationInput,
  currentMeta: CodexMigrationMeta | null,
): PlanLegacyCodexMigrationResult {
  return planLegacyCodexMigration({
    bookId: input.bookId,
    foundationVersion: input.foundationVersion,
    state: input.state,
    entries: input.codexStore.list(),
    readinessBlockers: input.codexStore.listReadinessBlockers(),
    currentMeta,
    now: input.now,
  });
}

/** Ensure legacy Codex migration state through one durable transaction UoW. */
export function ensureLegacyCodexMigration(
  input: EnsureLegacyCodexMigrationInput,
): EnsureLegacyCodexMigrationResult {
  if (typeof input.now !== "string" || input.now.length === 0) {
    throw new Error("ensureLegacyCodexMigration: now must be a non-empty string");
  }

  const metaStore = new CodexMigrationMetaStore({ bookRoot: input.bookRoot });
  const currentMeta = metaStore.load();
  const attemptPlan = planFromCurrent(input, currentMeta);
  const attemptMeta = assertAttemptMeta(attemptPlan);

  if (attemptPlan.outcome === "already_complete") {
    const freshMeta = assertFreshMeta(metaStore.load(), attemptMeta);
    input.codexStore.reloadFromDisk();
    const plan = planFromCurrent(input, freshMeta);
    const codexBlockers = input.codexStore.listReadinessBlockers();
    return {
      attemptPlan,
      plan,
      meta: structuredClone(freshMeta),
      ...readiness(freshMeta, codexBlockers, plan),
      transactionId: null,
      transaction: null,
    };
  }

  const transitions = legacyCodexMigrationAttemptTransitions(attemptPlan);
  const entryFiles = planCodexEntryFileRecords(transitions);
  const archiveFile: BookTransactionPrepareFileInput = {
    path: attemptPlan.archiveRef,
    content: serializeLegacyCodexMigrationArchive(attemptPlan.archive),
  };
  const metaFile: BookTransactionPrepareFileInput = {
    path: CODEX_MIGRATION_META_RELATIVE_PATH,
    content: serializeLegacyCodexMigrationMeta(attemptMeta),
  };
  // Meta is deliberately the final record: it is the durable completion marker.
  const files = mergeTransactionFileRecords([
    entryFiles,
    [archiveFile],
    [metaFile],
  ]);
  const intents = attemptPlan.intents.map((intent) => structuredClone(intent));
  const transactionId = legacyCodexMigrationTransactionId({
    bookId: input.bookId,
    outcome: attemptPlan.outcome,
    createdAt: input.now,
    intents,
    files,
  });
  const prepareInput: BookTransactionPrepareInput = {
    id: transactionId,
    bookId: input.bookId,
    intents,
    createdAt: input.now,
    files,
  };

  // No reload belongs in a finally block: execute failure must leave the
  // caller's in-memory Codex holder untouched for an exact retry.
  const transaction = input.coordinator.execute(prepareInput);
  const freshMeta = assertFreshMeta(metaStore.load(), attemptMeta);
  input.codexStore.reloadFromDisk();
  const plan = planFromCurrent(input, freshMeta);
  const codexBlockers = input.codexStore.listReadinessBlockers();
  return {
    attemptPlan,
    plan,
    meta: structuredClone(freshMeta),
    ...readiness(freshMeta, codexBlockers, plan),
    transactionId,
    transaction,
  };
}
