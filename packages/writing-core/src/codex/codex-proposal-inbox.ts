/**
 * P9·PROPOSAL-REVIEW Slice A — pure inbox planner.
 * No IO / random / clock. Callers persist `writes`.
 */
import type {
  CodexChangeProposal,
  CodexMutationIntent,
  CodexProposalFieldDelta,
} from "@muses/writing-contracts";
import { normalizeCodexEntityName } from "./reconciler-target-resolver.js";

const ARCHIVE_PATH = "$archive";
const RECONCILER_AGENT = "reconciler";

export type CodexProposalInboxKey = string;

export type CodexProposalInboxOutcome =
  | {
      readonly kind: "insert";
      readonly key: CodexProposalInboxKey;
      readonly pendingId: string;
      readonly supersededIds: readonly [];
    }
  | {
      readonly kind: "merge";
      readonly key: CodexProposalInboxKey;
      readonly pendingId: string;
      readonly supersededIds: readonly string[];
    }
  | {
      readonly kind: "supersede";
      readonly key: CodexProposalInboxKey;
      readonly pendingId: string;
      readonly supersededIds: readonly string[];
    }
  | {
      readonly kind: "noop";
      readonly key: CodexProposalInboxKey;
      readonly pendingId: string;
      readonly supersededIds: readonly [];
    };

export interface PlanCodexProposalInboxResult {
  /** Immutable proposals the host must create/update (stable createdAt/id order). */
  readonly writes: readonly CodexChangeProposal[];
  readonly outcome: CodexProposalInboxOutcome;
}

/** One sequential plan step result (includes resolved pending after that step). */
export interface PlanCodexProposalInboxBatchItem extends PlanCodexProposalInboxResult {
  readonly pending: CodexChangeProposal;
}

/**
 * Pure sequential batch plan over an existing snapshot + ordered incoming.
 * Zero IO / zero store mutation. Caller persists `finalWrites` once.
 */
export interface PlanCodexProposalInboxBatchResult {
  /** One result per incoming, in input order. */
  readonly results: readonly PlanCodexProposalInboxBatchItem[];
  /**
   * Deduped final write set after sequential planning (id → last write wins),
   * sorted by createdAt then id. Includes superseded history rows and the
   * final pending for each key. Canonical for serialization.
   */
  readonly finalWrites: readonly CodexChangeProposal[];
}

type ResolvedProposal = {
  readonly key: CodexProposalInboxKey;
  readonly proposedFingerprint: string;
};

/**
 * Plan durable writes for one incoming pending proposal against an existing
 * proposal snapshot. Non-pending history never participates in key matching.
 * Only `generatedBy.agent === "reconciler"` pendings coalesce; Architect /
 * other agents are ignored. Any same-book malformed reconciler pending fails
 * loudly. Same-id collisions with different content fail loudly; identical
 * same-id payloads are idempotent no-ops.
 */
/**
 * Sequential batch planner used by CodexProposalStore.upsertIncomingBatch and
 * future manifest UoW. Clones all inputs into a pure working map — callers'
 * arrays/objects are never mutated.
 *
 * Rules match single-item `planCodexProposalInbox` applied in order:
 * one pending per entry/path, same-value evidence merge, different-value
 * supersede, cross-book / duplicate fail-closed.
 *
 * Batch-level guards beyond the single planner:
 * - existing: duplicate ids with identical content are collapsed; different
 *   content fail closed (no Map last-write-wins).
 * - bookId: existing∪incoming must be a single book (including length-1 incoming).
 * - incoming id fingerprints: even when a same-value merge absorbs an incoming
 *   id into another pending, the donor id+canonical content is remembered so a
 *   later different payload for that id throws (never silent supersede).
 */
export function planCodexProposalInboxBatch(
  existing: readonly CodexChangeProposal[],
  incoming: readonly CodexChangeProposal[],
): PlanCodexProposalInboxBatchResult {
  assertBatchBookIdUnity(existing, incoming);

  // Pure working snapshot — never alias caller objects.
  // Deduplicate existing ids; conflict on divergent content.
  const working = new Map<string, CodexChangeProposal>();
  for (const proposal of existing) {
    const cloned = structuredClone(proposal);
    const prior = working.get(cloned.id);
    if (prior) {
      if (proposalContentFingerprint(prior) === proposalContentFingerprint(cloned)) {
        continue; // identical full proposal — collapse
      }
      throw new Error(
        `planCodexProposalInboxBatch: existing duplicate id ${cloned.id} with different content`,
      );
    }
    working.set(cloned.id, cloned);
  }

  /** Incoming ids seen in this batch → content fingerprint (survives merge-absorb). */
  const batchIncomingFingerprints = new Map<string, string>();
  const mergedWrites = new Map<string, CodexChangeProposal>();
  const results: PlanCodexProposalInboxBatchItem[] = [];

  for (const rawIncoming of incoming) {
    // Clone each incoming so sequential plan cannot alias caller refs.
    const stepIncoming = structuredClone(rawIncoming);
    const fingerprint = proposalContentFingerprint(stepIncoming);
    const priorIncomingFp = batchIncomingFingerprints.get(stepIncoming.id);
    if (priorIncomingFp !== undefined && priorIncomingFp !== fingerprint) {
      throw new Error(
        `planCodexProposalInboxBatch: incoming id ${stepIncoming.id} already used in this batch with different content`,
      );
    }
    // Record fingerprint even when this id will be merge-absorbed (not left as pending).
    batchIncomingFingerprints.set(stepIncoming.id, fingerprint);

    const planned = planCodexProposalInbox(listProposalsFromMap(working), stepIncoming);
    for (const write of planned.writes) {
      const cloned = structuredClone(write);
      mergedWrites.set(cloned.id, cloned);
      working.set(cloned.id, structuredClone(cloned));
    }
    const pending = resolveBatchPending(planned, working);
    results.push({
      writes: planned.writes.map((item) => structuredClone(item)),
      outcome: structuredClone(planned.outcome) as CodexProposalInboxOutcome,
      pending: structuredClone(pending),
    });
  }

  const finalWrites = [...mergedWrites.values()]
    .map((p) => structuredClone(p))
    .sort(compareCreatedAtThenId);

  return { results, finalWrites };
}

function assertBatchBookIdUnity(
  existing: readonly CodexChangeProposal[],
  incoming: readonly CodexChangeProposal[],
): void {
  let bookId: string | undefined;
  for (const proposal of existing) {
    if (bookId === undefined) {
      bookId = proposal.bookId;
    } else if (proposal.bookId !== bookId) {
      throw new Error(
        `planCodexProposalInboxBatch: mixed bookId in existing (${bookId} vs ${proposal.bookId})`,
      );
    }
  }
  for (const proposal of incoming) {
    if (bookId === undefined) {
      bookId = proposal.bookId;
    } else if (proposal.bookId !== bookId) {
      throw new Error(
        `planCodexProposalInboxBatch: mixed bookId in batch (${bookId} vs ${proposal.bookId})`,
      );
    }
  }
}

export function planCodexProposalInbox(
  existing: readonly CodexChangeProposal[],
  incoming: CodexChangeProposal,
): PlanCodexProposalInboxResult {
  if (incoming.status !== "pending") {
    throw new Error("planCodexProposalInbox: incoming status must be pending");
  }

  // Architect / other agents never coalesce against reconciler pendings.
  // Same-id integrity still applies; malformed reconciler pendings still fail loud.
  if (!isReconcilerProposal(incoming)) {
    assertNoMalformedReconcilerPendings(existing, incoming.bookId);
    return planNonReconcilerIncoming(existing, incoming);
  }

  const resolved = resolveIncoming(incoming);
  assertSameIdSemantics(existing, incoming, resolved);
  const sameKeyPending = collectSameKeyReconcilerPendings(existing, incoming, resolved);

  const existingSameId = existing.find((proposal) => proposal.id === incoming.id);
  if (existingSameId) {
    return {
      writes: [],
      outcome: {
        kind: "noop",
        key: resolved.key,
        pendingId: existingSameId.id,
        supersededIds: [],
      },
    };
  }

  if (sameKeyPending.length === 0) {
    const write = cloneProposal(incoming);
    return {
      writes: sortWrites([write]),
      outcome: {
        kind: "insert",
        key: resolved.key,
        pendingId: write.id,
        supersededIds: [],
      },
    };
  }

  const hasDifferentValue = sameKeyPending.some(
    (item) => item.resolved.proposedFingerprint !== resolved.proposedFingerprint,
  );

  if (hasDifferentValue) {
    const superseded = sameKeyPending.map((item) =>
      markSuperseded(item.proposal, incoming.createdAt)
    );
    const writes = sortWrites([...superseded, cloneProposal(incoming)]);
    assertUniqueWriteIds(writes);
    return {
      writes,
      outcome: {
        kind: "supersede",
        key: resolved.key,
        pendingId: incoming.id,
        supersededIds: sortIds(superseded.map((item) => item.id)),
      },
    };
  }

  const ordered = [...sameKeyPending].sort((a, b) =>
    compareCreatedAtThenId(a.proposal, b.proposal)
  );
  const survivor = ordered[0]!;
  const absorbed = ordered.slice(1);
  const merged = mergeSameValuePending(
    survivor.proposal,
    [...absorbed.map((item) => item.proposal), incoming],
  );
  const superseded = absorbed.map((item) =>
    markSuperseded(item.proposal, incoming.createdAt)
  );
  const writes = sortWrites([merged, ...superseded]);
  assertUniqueWriteIds(writes);
  return {
    writes,
    outcome: {
      kind: "merge",
      key: resolved.key,
      pendingId: merged.id,
      supersededIds: sortIds(superseded.map((item) => item.id)),
    },
  };
}

function planNonReconcilerIncoming(
  existing: readonly CodexChangeProposal[],
  incoming: CodexChangeProposal,
): PlanCodexProposalInboxResult {
  const prior = existing.find((proposal) => proposal.id === incoming.id);
  if (prior) {
    if (proposalContentFingerprint(prior) === proposalContentFingerprint(incoming)) {
      return {
        writes: [],
        outcome: {
          kind: "noop",
          key: nonReconcilerOutcomeKey(incoming),
          pendingId: prior.id,
          supersededIds: [],
        },
      };
    }
    throw new Error(
      `planCodexProposalInbox: incoming id ${incoming.id} already exists with different content`,
    );
  }
  const write = cloneProposal(incoming);
  return {
    writes: sortWrites([write]),
    outcome: {
      kind: "insert",
      key: nonReconcilerOutcomeKey(incoming),
      pendingId: write.id,
      supersededIds: [],
    },
  };
}

function nonReconcilerOutcomeKey(incoming: CodexChangeProposal): CodexProposalInboxKey {
  try {
    return resolveProposalKeyAndValue(incoming).key;
  } catch {
    return inboxKey(["$agent", incoming.bookId, incoming.id]);
  }
}

function assertNoMalformedReconcilerPendings(
  existing: readonly CodexChangeProposal[],
  bookId: string,
): void {
  for (const proposal of existing) {
    if (proposal.bookId !== bookId) continue;
    if (!isReconcilerProposal(proposal)) continue;
    if (proposal.status !== "pending") continue;
    try {
      resolveProposalKeyAndValue(proposal);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `planCodexProposalInbox: reconciler pending ${proposal.id} is malformed (${detail})`,
      );
    }
  }
}

function assertSameIdSemantics(
  existing: readonly CodexChangeProposal[],
  incoming: CodexChangeProposal,
  incomingResolved: ResolvedProposal,
): void {
  const prior = existing.find((proposal) => proposal.id === incoming.id);
  if (!prior) return;

  if (proposalContentFingerprint(prior) === proposalContentFingerprint(incoming)) {
    return;
  }

  let priorResolved: ResolvedProposal | null = null;
  try {
    if (prior.status === "pending" && isReconcilerProposal(prior)) {
      priorResolved = resolveProposalKeyAndValue(prior);
    }
  } catch {
    priorResolved = null;
  }

  const priorKey = priorResolved?.key;
  const priorValue = priorResolved?.proposedFingerprint;
  throw new Error(
    `planCodexProposalInbox: incoming id ${incoming.id} already exists with different content` +
      (priorKey && priorKey !== incomingResolved.key
        ? ` (key ${priorKey} vs ${incomingResolved.key})`
        : priorValue && priorValue !== incomingResolved.proposedFingerprint
          ? " (different proposed value)"
          : ""),
  );
}

function proposalContentFingerprint(proposal: CodexChangeProposal): string {
  return stableJson({
    bookId: proposal.bookId,
    status: proposal.status,
    intents: proposal.intents,
    fieldDeltas: proposal.fieldDeltas ?? [],
    rationale: proposal.rationale ?? null,
    generatedBy: proposal.generatedBy ?? null,
  });
}

function collectSameKeyReconcilerPendings(
  existing: readonly CodexChangeProposal[],
  incoming: CodexChangeProposal,
  incomingResolved: ResolvedProposal,
): Array<{ proposal: CodexChangeProposal; resolved: ResolvedProposal }> {
  const matched: Array<{ proposal: CodexChangeProposal; resolved: ResolvedProposal }> = [];
  for (const proposal of existing) {
    if (proposal.bookId !== incoming.bookId) continue;
    if (!isReconcilerProposal(proposal)) continue;
    if (proposal.status !== "pending") continue;

    let resolved: ResolvedProposal;
    try {
      resolved = resolveProposalKeyAndValue(proposal);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `planCodexProposalInbox: reconciler pending ${proposal.id} is malformed (${detail})`,
      );
    }

    if (resolved.key === incomingResolved.key) {
      matched.push({ proposal, resolved });
    }
  }
  return matched;
}

function isReconcilerProposal(proposal: CodexChangeProposal): boolean {
  return proposal.generatedBy?.agent === RECONCILER_AGENT;
}

function resolveIncoming(incoming: CodexChangeProposal): ResolvedProposal {
  if (incoming.status !== "pending") {
    throw new Error("planCodexProposalInbox: incoming status must be pending");
  }
  return resolveProposalKeyAndValue(incoming);
}

function resolveProposalKeyAndValue(proposal: CodexChangeProposal): ResolvedProposal {
  if (proposal.intents.length !== 1) {
    throw new Error("planCodexProposalInbox: proposal must carry exactly one intent");
  }
  const intent = proposal.intents[0]!;
  const fieldPath = intentLogicalFieldPath(intent);
  assertFieldConsistency(proposal, intent, fieldPath);

  if (intent.action === "update") {
    return {
      key: inboxKey(["update", proposal.bookId, intent.id, fieldPath]),
      proposedFingerprint: proposedFingerprintForIntent(intent),
    };
  }
  if (intent.action === "archive") {
    return {
      key: inboxKey(["archive", proposal.bookId, intent.id, ARCHIVE_PATH]),
      proposedFingerprint: proposedFingerprintForIntent(intent),
    };
  }
  return {
    key: inboxKey([
      "create",
      proposal.bookId,
      intent.entry.kind,
      normalizeCodexEntityName(intent.entry.name),
    ]),
    proposedFingerprint: proposedFingerprintForIntent(intent),
  };
}

/** Collision-safe logical key: JSON tuple (no NUL / delimiter joining). */
function inboxKey(parts: readonly unknown[]): CodexProposalInboxKey {
  return JSON.stringify(parts);
}

function intentLogicalFieldPath(intent: CodexMutationIntent): string {
  if (intent.action === "archive") return ARCHIVE_PATH;
  if (intent.action === "create") return "$create";
  if (intent.patch.ops.length !== 1) {
    throw new Error("planCodexProposalInbox: update intent must carry exactly one patch op");
  }
  return intent.patch.ops[0]!.field;
}

function assertFieldConsistency(
  proposal: CodexChangeProposal,
  intent: CodexMutationIntent,
  fieldPath: string,
): void {
  if (intent.action === "update") {
    const evidenceField = intent.evidence.field;
    if (evidenceField !== undefined && evidenceField !== fieldPath) {
      throw new Error(
        `planCodexProposalInbox: evidence.field ${evidenceField} does not match op field ${fieldPath}`,
      );
    }
  }
  for (const delta of proposal.fieldDeltas ?? []) {
    const expected = intent.action === "create" ? "$create" : fieldPath;
    if (delta.field !== expected) {
      throw new Error(
        `planCodexProposalInbox: fieldDelta.field ${delta.field} does not match logical path ${expected}`,
      );
    }
  }
}

function proposedFingerprintForIntent(intent: CodexMutationIntent): string {
  if (intent.action === "archive") {
    return stableJson({ action: "archive" });
  }
  if (intent.action === "create") {
    const entry = intent.entry;
    return stableJson({
      kind: entry.kind,
      name: normalizeCodexEntityName(entry.name),
      aliases: [...(entry.aliases ?? [])].map(normalizeCodexEntityName).sort(compareCodeUnit),
      tags: [...(entry.tags ?? [])].map(normalizeCodexEntityName).sort(compareCodeUnit),
      data: entry.data,
      description: entry.description ?? null,
      notes: entry.notes ?? null,
    });
  }
  const op = intent.patch.ops[0]!;
  if (op.op === "unset") {
    return stableJson({ op: "unset", field: op.field });
  }
  return stableJson({ op: op.op, field: op.field, value: op.value });
}

function mergeSameValuePending(
  survivor: CodexChangeProposal,
  donors: readonly CodexChangeProposal[],
): CodexChangeProposal {
  const all = [survivor, ...donors];
  const survivorIntent = survivor.intents[0]!;
  const refs = uniqueStrings(all.flatMap((proposal) =>
    proposal.intents[0]!.evidence.refs ?? []
  ));
  const notes = uniqueStrings(all.map((proposal) => proposal.intents[0]!.evidence.note));
  const mergedEvidence = {
    ...survivorIntent.evidence,
    refs,
    note: notes.join("\n"),
  };
  const mergedIntent = {
    ...survivorIntent,
    evidence: mergedEvidence,
  } as CodexMutationIntent;

  const fieldDeltas = mergeFieldDeltas(all.flatMap((proposal) => proposal.fieldDeltas ?? []));

  // Omit decidedAt entirely (do not emit decidedAt: undefined).
  const { decidedAt: _omit, ...rest } = survivor;
  return cloneProposal({
    ...rest,
    intents: [mergedIntent],
    fieldDeltas,
    status: "pending",
  });
}

function mergeFieldDeltas(
  deltas: readonly CodexProposalFieldDelta[],
): CodexProposalFieldDelta[] {
  if (deltas.length === 0) return [];
  const byField = new Map<string, CodexProposalFieldDelta[]>();
  for (const delta of deltas) {
    const group = byField.get(delta.field) ?? [];
    group.push(delta);
    byField.set(delta.field, group);
  }
  return [...byField.entries()]
    .sort(([a], [b]) => compareCodeUnit(a, b))
    .map(([field, group]) => {
      const first = group[0]!;
      const evidence = uniqueStrings(group.map((item) => item.evidence)).join("\n");
      return {
        field,
        base: first.base,
        proposed: first.proposed,
        evidence,
      };
    });
}

function markSuperseded(
  proposal: CodexChangeProposal,
  decidedAt: string,
): CodexChangeProposal {
  return cloneProposal({
    ...proposal,
    status: "superseded",
    decidedAt,
  });
}

function assertUniqueWriteIds(writes: readonly CodexChangeProposal[]): void {
  const seen = new Set<string>();
  for (const write of writes) {
    if (seen.has(write.id)) {
      throw new Error(
        `planCodexProposalInbox: duplicate write id ${write.id} would erase history`,
      );
    }
    seen.add(write.id);
  }
}

function sortWrites(writes: readonly CodexChangeProposal[]): CodexChangeProposal[] {
  return [...writes].sort(compareCreatedAtThenId);
}

function compareCreatedAtThenId(
  a: CodexChangeProposal,
  b: CodexChangeProposal,
): number {
  const byTime = compareCodeUnit(a.createdAt, b.createdAt);
  if (byTime !== 0) return byTime;
  return compareCodeUnit(a.id, b.id);
}

function sortIds(ids: readonly string[]): string[] {
  return [...ids].sort(compareCodeUnit);
}

/** Raw UTF-16 code-unit total order (locale-independent). */
function compareCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function listProposalsFromMap(
  proposals: ReadonlyMap<string, CodexChangeProposal>,
): CodexChangeProposal[] {
  return [...proposals.values()]
    .sort(compareCreatedAtThenId)
    .map((proposal) => structuredClone(proposal));
}

function resolveBatchPending(
  planned: PlanCodexProposalInboxResult,
  working: ReadonlyMap<string, CodexChangeProposal>,
): CodexChangeProposal {
  if (planned.outcome.kind === "noop") {
    const pending = working.get(planned.outcome.pendingId);
    if (!pending) {
      throw new Error(
        `planCodexProposalInboxBatch: noop pending ${planned.outcome.pendingId} missing from working snapshot`,
      );
    }
    return pending;
  }
  const pending = planned.writes.find((item) => item.status === "pending")
    ?? working.get(planned.outcome.pendingId);
  if (!pending) {
    throw new Error("planCodexProposalInboxBatch: planner returned no pending proposal");
  }
  return pending;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function cloneProposal(proposal: CodexChangeProposal): CodexChangeProposal {
  return structuredClone(proposal);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort(compareCodeUnit).map((key) =>
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    ).join(",")}}`;
  }
  return JSON.stringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
