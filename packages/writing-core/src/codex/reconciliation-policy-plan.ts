/**
 * P9·RECON-POLICY — pure planner over a typed ReconcilerCodexEmission.
 * Classifies each intent, merges AUTO updates per entry, emits PROPOSE
 * proposals unique per book+entry/path, and surfaces AUTHOR_LOCK/REJECT as
 * diagnostics. No IO.
 */
import { createHash } from "node:crypto";
import {
  CodexChangeProposalSchema,
  CodexEntrySchema,
  CodexMutationIntentSchema,
  ReconcilerCodexDiagnosticSchema,
  ReconcilerCodexEmissionSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexMutationIntent,
  type ReconcilerCodexDiagnostic,
  type ReconcilerCodexEmission,
} from "@muses/writing-contracts";
import {
  classifyReconcilerIntent,
  type ClassifyReconcilerIntentResult,
} from "./reconciliation-policy.js";

export interface PlanReconciliationPolicyArgs {
  readonly bookId: string;
  readonly emission: ReconcilerCodexEmission;
  readonly entries: readonly CodexEntry[];
  /** Stable wall-clock supplied by host (no Date.now inside). */
  readonly createdAt: string;
  readonly generatedBy?: {
    readonly agent: string;
    readonly model?: string;
  };
}

export interface ReconciliationPolicyPlan {
  /** Merged AUTO update intents (at most one per entry id). */
  readonly autoIntents: readonly CodexMutationIntent[];
  /** PROPOSE + draftProposals, unique per book+entry/path. */
  readonly pendingProposals: readonly CodexChangeProposal[];
  /** AUTHOR_LOCK / REJECT / merge conflicts + original emission diagnostics. */
  readonly diagnostics: readonly ReconcilerCodexDiagnostic[];
}

export class ReconciliationPolicyPlanError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ReconciliationPolicyPlanError";
    this.code = code;
  }
}

/**
 * Plan policy disposition of a reconciler emission against current entries.
 */
export function planReconciliationPolicy(
  args: PlanReconciliationPolicyArgs,
): ReconciliationPolicyPlan {
  const bookId = requireNonBlank(args.bookId, "invalid_bookId", "bookId");
  const createdAt = requireNonBlank(
    args.createdAt,
    "invalid_createdAt",
    "createdAt",
  );
  const generatedBy = normalizeGeneratedBy(args.generatedBy);

  const emission = ReconcilerCodexEmissionSchema.parse(args.emission);
  const byId = indexEntries(args.entries);

  const autoBuckets = new Map<string, AutoBucket>();
  const proposeItems: ProposeItem[] = [];
  const diagnostics: ReconcilerCodexDiagnostic[] = [
    ...emission.diagnostics.map((d) => ReconcilerCodexDiagnosticSchema.parse(d)),
  ];

  for (let i = 0; i < emission.intents.length; i++) {
    const intent = emission.intents[i]!;
    const baseEntry =
      intent.action === "create" ? null : (byId.get(intent.id) ?? null);

    const classified = classifyReconcilerIntent({ intent, baseEntry });
    routeClassified({
      intent,
      classified,
      index: i,
      autoBuckets,
      proposeItems,
      diagnostics,
    });
  }

  // Merge AUTO buckets
  const autoIntents: CodexMutationIntent[] = [];
  const sortedBuckets = [...autoBuckets.values()].sort((a, b) =>
    cmpRaw(a.entryId, b.entryId),
  );
  for (const bucket of sortedBuckets) {
    const merged = mergeAutoBucket(bucket);
    if (merged.ok === false) {
      diagnostics.push(
        parseDiagnostic({
          code: "conflicting_candidate",
          kind: bucket.kind,
          target: bucket.entryId,
          ...(merged.field !== undefined ? { field: merged.field } : {}),
          message: merged.message,
          refs: bucket.refs,
        }),
      );
      continue;
    }
    autoIntents.push(CodexMutationIntentSchema.parse(merged.intent));
  }

  // Build candidate pending proposals (PROPOSE + drafts), then uniquify by key
  const proposeCandidates: PendingCandidate[] = proposeItems.map((item) => ({
    key: logicalPendingKey(bookId, item.pathKey),
    pathKey: item.pathKey,
    fingerprint: fingerprintProposedValue(item.intent),
    proposal: buildProposeProposal({
      bookId,
      createdAt,
      generatedBy,
      item,
    }),
    refs: [...(item.intent.evidence.refs ?? [])],
    notes: [item.intent.evidence.note],
  }));

  const draftCandidates: PendingCandidate[] = emission.draftProposals.map(
    (raw) => {
      if (raw.bookId !== bookId) {
        throw new ReconciliationPolicyPlanError(
          "draft_bookId_mismatch",
          `draft proposal ${raw.id} bookId ${raw.bookId} !== args.bookId ${bookId}`,
        );
      }
      const proposal = CodexChangeProposalSchema.parse({
        ...raw,
        status: "pending",
        bookId,
      });
      const pathKey = pathKeyFromProposal(proposal);
      return {
        key: logicalPendingKey(bookId, pathKey),
        pathKey,
        fingerprint: fingerprintProposalContent(proposal),
        proposal,
        refs: collectProposalRefs(proposal),
        notes: collectProposalNotes(proposal),
      };
    },
  );

  const { proposals: pendingProposals, diagnostics: uniqDiags } =
    uniquifyPending([...proposeCandidates, ...draftCandidates]);
  diagnostics.push(...uniqDiags);

  pendingProposals.sort((a, b) => {
    const c = cmpRaw(a.createdAt, b.createdAt);
    return c !== 0 ? c : cmpRaw(a.id, b.id);
  });

  return {
    autoIntents,
    pendingProposals,
    diagnostics,
  };
}

// ── entries ────────────────────────────────────────────────────────────

function indexEntries(entries: readonly CodexEntry[]): Map<string, CodexEntry> {
  const byId = new Map<string, CodexEntry>();
  for (let i = 0; i < entries.length; i++) {
    const parsed = CodexEntrySchema.safeParse(entries[i]);
    if (!parsed.success) {
      throw new ReconciliationPolicyPlanError(
        "invalid_entry",
        `entries[${i}] failed CodexEntrySchema: ${parsed.error.message}`,
      );
    }
    const e = parsed.data;
    if (byId.has(e.id)) {
      throw new ReconciliationPolicyPlanError(
        "duplicate_entry_id",
        `duplicate entry id ${e.id}`,
      );
    }
    byId.set(e.id, e);
  }
  return byId;
}

// ── routing ────────────────────────────────────────────────────────────

type AutoBucket = {
  entryId: string;
  kind: Extract<CodexMutationIntent, { action: "update" }>["kind"];
  expectedVersion: number;
  baseVersion: number;
  sourceChapter: number;
  ops: Array<{ field: string; op: string; value?: unknown; fingerprint: string }>;
  evidenceNotes: string[];
  refs: string[];
  poisoned: boolean;
  poisonMessage?: string;
  poisonField?: string;
};

type ProposeItem = {
  sortKey: string;
  intent: CodexMutationIntent;
  pathKey: string;
};

type PendingCandidate = {
  key: string;
  pathKey: string;
  fingerprint: string;
  proposal: CodexChangeProposal;
  refs: string[];
  notes: string[];
};

function routeClassified(args: {
  intent: CodexMutationIntent;
  classified: ClassifyReconcilerIntentResult;
  index: number;
  autoBuckets: Map<string, AutoBucket>;
  proposeItems: ProposeItem[];
  diagnostics: ReconcilerCodexDiagnostic[];
}): void {
  const { intent, classified, index, autoBuckets, proposeItems, diagnostics } =
    args;

  if (classified.decision === "AUTO") {
    if (intent.action !== "update") {
      diagnostics.push(
        parseDiagnostic({
          code: "unsupported_change",
          message: `AUTO decision on non-update intent (${intent.action}) at ${index}: ${classified.reason}`,
          target: intent.action === "create" ? intent.entry.name : intent.id,
          refs: intent.evidence.refs ?? [],
        }),
      );
      return;
    }
    absorbAuto(autoBuckets, intent);
    return;
  }

  if (classified.decision === "PROPOSE") {
    const pathKey = proposePathKey(intent);
    proposeItems.push({
      sortKey: pathKey,
      intent,
      pathKey,
    });
    return;
  }

  const code =
    classified.decision === "AUTHOR_LOCK"
      ? "unsupported_change"
      : classified.reason.includes("missing_evidence")
        ? "missing_evidence"
        : classified.reason.includes("missing_base")
            || classified.reason.includes("unresolved")
          ? "unresolved_target"
          : classified.reason.includes("conflict")
              || classified.reason.includes("mismatch")
            ? "conflicting_candidate"
            : "unsupported_change";

  const field = intent.action === "update" ? firstField(intent) : undefined;
  diagnostics.push(
    parseDiagnostic({
      code,
      kind: intent.action === "create" ? intent.entry.kind : intent.kind,
      target: intent.action === "create" ? intent.entry.name : intent.id,
      ...(field !== undefined ? { field } : {}),
      message: `${classified.decision}: ${classified.reason}`,
      refs: intent.evidence.refs ?? [],
    }),
  );
}

function absorbAuto(
  buckets: Map<string, AutoBucket>,
  intent: Extract<CodexMutationIntent, { action: "update" }>,
): void {
  let bucket = buckets.get(intent.id);
  if (!bucket) {
    bucket = {
      entryId: intent.id,
      kind: intent.kind,
      expectedVersion: intent.expectedVersion,
      baseVersion: intent.baseVersion,
      sourceChapter: intent.sourceChapter,
      ops: [],
      evidenceNotes: [],
      refs: [],
      poisoned: false,
    };
    buckets.set(intent.id, bucket);
  } else if (
    bucket.expectedVersion !== intent.expectedVersion
    || bucket.baseVersion !== intent.baseVersion
    || bucket.kind !== intent.kind
  ) {
    bucket.poisoned = true;
    bucket.poisonMessage = `AUTO merge OCC/version conflict for ${bucket.entryId}`;
  } else if (bucket.sourceChapter !== intent.sourceChapter) {
    bucket.poisoned = true;
    bucket.poisonMessage = `AUTO merge sourceChapter conflict for ${bucket.entryId} (${bucket.sourceChapter} vs ${intent.sourceChapter})`;
  }

  for (const op of intent.patch.ops) {
    const value =
      op.op === "set" || op.op === "appendUnique" ? op.value : undefined;
    bucket.ops.push({
      field: op.field,
      op: op.op,
      value,
      fingerprint: fingerprintOp(op.field, op.op, value),
    });
  }
  bucket.evidenceNotes.push(intent.evidence.note);
  for (const r of intent.evidence.refs ?? []) {
    if (!bucket.refs.includes(r)) bucket.refs.push(r);
  }
}

function mergeAutoBucket(
  bucket: AutoBucket,
):
  | { ok: true; intent: CodexMutationIntent }
  | { ok: false; field?: string; message: string } {
  if (bucket.poisoned) {
    return {
      ok: false,
      message: bucket.poisonMessage ?? `AUTO merge conflict for ${bucket.entryId}`,
    };
  }

  const byField = new Map<string, string>();
  const mergedOps: Array<{
    op: "set" | "unset" | "appendUnique";
    field: string;
    value?: unknown;
  }> = [];

  for (const op of bucket.ops) {
    const prev = byField.get(op.field);
    if (prev !== undefined) {
      if (prev !== op.fingerprint) {
        return {
          ok: false,
          field: op.field,
          message: `AUTO merge conflicting path ${op.field} on ${bucket.entryId}`,
        };
      }
      continue;
    }
    byField.set(op.field, op.fingerprint);
    if (op.op === "set") {
      mergedOps.push({ op: "set", field: op.field, value: op.value });
    } else if (op.op === "appendUnique") {
      mergedOps.push({
        op: "appendUnique",
        field: op.field,
        value: op.value,
      });
    } else if (op.op === "unset") {
      mergedOps.push({ op: "unset", field: op.field });
    } else {
      return {
        ok: false,
        field: op.field,
        message: `AUTO merge unsupported op ${op.op} on ${op.field}`,
      };
    }
  }

  if (mergedOps.length === 0) {
    return {
      ok: false,
      message: `AUTO merge produced empty ops for ${bucket.entryId}`,
    };
  }

  mergedOps.sort((a, b) => cmpRaw(a.field, b.field));

  const note = dedupeJoin(bucket.evidenceNotes, " | ");
  const intent: CodexMutationIntent = {
    action: "update",
    id: bucket.entryId,
    kind: bucket.kind,
    expectedVersion: bucket.expectedVersion,
    baseVersion: bucket.baseVersion,
    patch: {
      kind: bucket.kind,
      ops: mergedOps as never,
    },
    evidence: {
      note: note || "auto",
      refs: [...bucket.refs].sort(cmpRaw),
    },
    sourceChapter: bucket.sourceChapter,
  };
  return { ok: true, intent };
}

// ── pending uniqueness ─────────────────────────────────────────────────

function uniquifyPending(candidates: readonly PendingCandidate[]): {
  proposals: CodexChangeProposal[];
  diagnostics: ReconcilerCodexDiagnostic[];
} {
  const groups = new Map<string, PendingCandidate[]>();
  for (const c of candidates) {
    const list = groups.get(c.key) ?? [];
    list.push(c);
    groups.set(c.key, list);
  }

  const proposals: CodexChangeProposal[] = [];
  const diagnostics: ReconcilerCodexDiagnostic[] = [];

  const keys = [...groups.keys()].sort(cmpRaw);
  for (const key of keys) {
    const group = groups.get(key)!;
    const fingerprints = new Set(group.map((g) => g.fingerprint));
    if (fingerprints.size > 1) {
      const target = group[0]!.pathKey;
      const field = fieldFromPathKey(group[0]!.pathKey);
      diagnostics.push(
        parseDiagnostic({
          code: "conflicting_candidate",
          message: `pending key conflict for ${key}: ${fingerprints.size} distinct values`,
          target,
          ...(field !== undefined ? { field } : {}),
          refs: uniqueSorted(group.flatMap((g) => g.refs)),
        }),
      );
      continue; // no proposal for this path
    }
    // same value — merge evidence into first (stable by id)
    const ordered = [...group].sort((a, b) =>
      cmpRaw(a.proposal.id, b.proposal.id),
    );
    const survivor = ordered[0]!;
    const merged = mergeEvidenceIntoProposal(
      survivor.proposal,
      ordered.slice(1),
    );
    proposals.push(merged);
  }

  return { proposals, diagnostics };
}

function mergeEvidenceIntoProposal(
  base: CodexChangeProposal,
  others: readonly PendingCandidate[],
): CodexChangeProposal {
  if (others.length === 0) return base;

  const notes = [base.intents[0]?.evidence.note ?? ""];
  const refs = [...(base.intents[0]?.evidence.refs ?? [])];
  const fieldEvidence = [...(base.fieldDeltas ?? []).map((d) => d.evidence)];

  for (const o of others) {
    notes.push(...o.notes);
    for (const r of o.refs) {
      if (!refs.includes(r)) refs.push(r);
    }
    for (const d of o.proposal.fieldDeltas ?? []) {
      if (d.evidence && !fieldEvidence.includes(d.evidence)) {
        fieldEvidence.push(d.evidence);
      }
    }
  }

  const note = dedupeJoin(notes, " | ") || "merged";
  const sortedRefs = uniqueSorted(refs);

  const intents = base.intents.map((intent, i) => {
    if (i !== 0) return intent;
    return CodexMutationIntentSchema.parse({
      ...intent,
      evidence: {
        ...intent.evidence,
        note,
        refs: sortedRefs,
      },
    });
  });

  const fieldDeltas = (base.fieldDeltas ?? []).map((d, i) =>
    i === 0
      ? {
          ...d,
          evidence: dedupeJoin([d.evidence, ...fieldEvidence], " | ") || d.evidence,
        }
      : d,
  );

  return CodexChangeProposalSchema.parse({
    ...base,
    intents,
    fieldDeltas,
  });
}

// ── PROPOSE build ──────────────────────────────────────────────────────

function buildProposeProposal(args: {
  bookId: string;
  createdAt: string;
  generatedBy: { agent: string; model?: string };
  item: ProposeItem;
}): CodexChangeProposal {
  const { bookId, createdAt, generatedBy, item } = args;
  const intent = CodexMutationIntentSchema.parse(item.intent);
  const id = stableProposalId(
    bookId,
    item.pathKey,
    fingerprintProposedValue(intent),
  );

  const fieldDeltas =
    intent.action === "update" && intent.patch.ops.length === 1
      ? [
          {
            field: intent.patch.ops[0]!.field,
            base: intent.evidence.base ?? null,
            proposed:
              intent.patch.ops[0]!.op === "set"
              || intent.patch.ops[0]!.op === "appendUnique"
                ? intent.patch.ops[0]!.value
                : null,
            evidence: intent.evidence.note,
          },
        ]
      : [];

  return CodexChangeProposalSchema.parse({
    id,
    bookId,
    intents: [intent],
    status: "pending",
    fieldDeltas,
    createdAt,
    generatedBy: {
      agent: generatedBy.agent,
      ...(generatedBy.model !== undefined ? { model: generatedBy.model } : {}),
    },
  });
}

function proposePathKey(intent: CodexMutationIntent): string {
  // Length-safe segments (no bare NUL join)
  if (intent.action === "update") {
    const field = firstField(intent) ?? "$multi";
    return encodeSegments(["update", intent.id, field]);
  }
  if (intent.action === "archive") {
    return encodeSegments(["archive", intent.id, "$archive"]);
  }
  return encodeSegments(["create", intent.entry.kind, intent.entry.name]);
}

function pathKeyFromProposal(proposal: CodexChangeProposal): string {
  const intent = proposal.intents[0];
  if (!intent) {
    throw new ReconciliationPolicyPlanError(
      "empty_proposal_intents",
      `proposal ${proposal.id} has no intents`,
    );
  }
  return proposePathKey(intent);
}

function fieldFromPathKey(pathKey: string): string | undefined {
  const parts = decodeSegments(pathKey);
  if (parts[0] === "update" && parts[2]) return parts[2];
  return undefined;
}

function logicalPendingKey(bookId: string, pathKey: string): string {
  return encodeSegments([bookId, pathKey]);
}

// ── encoding / sort / hash ─────────────────────────────────────────────

/** Raw UTF-16 code-unit total order (locale-independent). */
function cmpRaw(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Length-prefixed segments — collision-safe vs bare NUL joins. */
function encodeSegments(parts: readonly string[]): string {
  return parts.map((p) => `${p.length}:${p}`).join("|");
}

function decodeSegments(encoded: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < encoded.length) {
    if (i > 0) {
      if (encoded[i] !== "|") break;
      i += 1;
    }
    const colon = encoded.indexOf(":", i);
    if (colon < 0) break;
    const len = Number(encoded.slice(i, colon));
    if (!Number.isInteger(len) || len < 0) break;
    const start = colon + 1;
    out.push(encoded.slice(start, start + len));
    i = start + len;
  }
  return out;
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort(cmpRaw)) sorted[k] = obj[k];
      return sorted;
    }
    return v;
  });
}

function fingerprintOp(field: string, op: string, value: unknown): string {
  return stableJson({ op, field, value });
}

/**
 * Proposed-value identity for uniqueness.
 * - update/archive: structural op identity (not evidence)
 * - create: full canonical entry proposal payload (aliases/tags/description/
 *   notes/status/source/sourceChapter/links/data/…), excluding evidence and
 *   proposal-level id/createdAt so distinct drafts are not false-merged
 */
function fingerprintProposedValue(intent: CodexMutationIntent): string {
  if (intent.action === "update") {
    return stableJson({
      action: "update",
      id: intent.id,
      kind: intent.kind,
      ops: intent.patch.ops,
    });
  }
  if (intent.action === "archive") {
    return stableJson({ action: "archive", id: intent.id, kind: intent.kind });
  }
  // create — full entry payload; never include intent.evidence
  const e = intent.entry;
  return stableJson({
    action: "create",
    kind: e.kind,
    name: e.name,
    aliases: e.aliases ?? [],
    tags: e.tags ?? [],
    status: e.status ?? null,
    source: e.source ?? null,
    sourceChapter: e.sourceChapter ?? null,
    description: e.description ?? null,
    notes: e.notes ?? null,
    links: e.links ?? [],
    legacyKeys: e.legacyKeys ?? [],
    revealChapter: e.revealChapter ?? null,
    visibilityRange: e.visibilityRange ?? null,
    data: e.data,
  });
}

function fingerprintProposalContent(proposal: CodexChangeProposal): string {
  const intent = proposal.intents[0];
  if (!intent) return stableJson({ empty: true });
  return fingerprintProposedValue(intent);
}

function stableProposalId(
  bookId: string,
  pathKey: string,
  fingerprint: string,
): string {
  const digest = createHash("sha256")
    .update(stableJson(["recon-propose", bookId, pathKey, fingerprint]))
    .digest("hex")
    .slice(0, 20);
  return `proposal:recon:${digest}`;
}

// ── small helpers ──────────────────────────────────────────────────────

function firstField(
  intent: Extract<CodexMutationIntent, { action: "update" }>,
): string | undefined {
  return intent.patch.ops[0]?.field;
}

function requireNonBlank(
  value: string | undefined,
  code: string,
  label: string,
): string {
  if (value === undefined || value.trim().length === 0) {
    throw new ReconciliationPolicyPlanError(code, `${label} must be non-blank`);
  }
  return value;
}

function normalizeGeneratedBy(
  generatedBy: PlanReconciliationPolicyArgs["generatedBy"],
): { agent: string; model?: string } {
  if (generatedBy === undefined) {
    return { agent: "reconciler" };
  }
  const agent = generatedBy.agent;
  if (agent === undefined || agent.trim().length === 0) {
    throw new ReconciliationPolicyPlanError(
      "invalid_generatedBy",
      "generatedBy.agent must be non-blank when generatedBy is provided",
    );
  }
  return {
    agent,
    ...(generatedBy.model !== undefined ? { model: generatedBy.model } : {}),
  };
}

function collectProposalRefs(proposal: CodexChangeProposal): string[] {
  const refs: string[] = [];
  for (const intent of proposal.intents) {
    for (const r of intent.evidence.refs ?? []) refs.push(r);
  }
  return refs;
}

function collectProposalNotes(proposal: CodexChangeProposal): string[] {
  return proposal.intents.map((i) => i.evidence.note);
}

function uniqueSorted(items: readonly string[]): string[] {
  return [...new Set(items)].sort(cmpRaw);
}

function dedupeJoin(parts: readonly string[], sep: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join(sep);
}

function parseDiagnostic(
  partial: {
    code: ReconcilerCodexDiagnostic["code"];
    message: string;
    kind?: ReconcilerCodexDiagnostic["kind"];
    target?: string;
    field?: string;
    refs?: readonly string[];
    candidateIds?: readonly string[];
  },
): ReconcilerCodexDiagnostic {
  return ReconcilerCodexDiagnosticSchema.parse({
    code: partial.code,
    message: partial.message,
    ...(partial.kind !== undefined ? { kind: partial.kind } : {}),
    ...(partial.target !== undefined ? { target: partial.target } : {}),
    ...(partial.field !== undefined ? { field: partial.field } : {}),
    refs: [...(partial.refs ?? [])],
    candidateIds: [...(partial.candidateIds ?? [])],
  });
}
