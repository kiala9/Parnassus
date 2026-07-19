import { createHash } from "node:crypto";
import {
  CodexChangeProposalSchema,
  CodexEntryInputSchema,
  CodexMutationIntentSchema,
  ReconcilerCodexEmissionSchema,
  ReconcilerCodexMutationDraftSchema,
  RuntimeStateDeltaSchema,
  type CodexEntry,
  type ReconcilerCodexDiagnostic,
  type ReconcilerCodexEmission,
  type ReconcilerCodexMutationDraft,
  type RuntimeStateDelta,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import {
  normalizeCodexEntityName,
  resolveReconcilerCodexTarget,
} from "./reconciler-target-resolver.js";

export interface ReconcilerEvidenceCatalogRecord {
  readonly ref: string;
  readonly category: string;
  readonly index: number;
  readonly quote: string;
}

export interface BuildReconcilerCodexEmissionInput {
  readonly rawDrafts: unknown;
  readonly entries: readonly CodexEntry[];
  readonly candidatePool: Readonly<Record<string, unknown>>;
  readonly evidenceCatalog?: readonly ReconcilerEvidenceCatalogRecord[];
  /** SHA-256 of the exact prose currently being reconciled, supplied by host. */
  readonly expectedEvidenceSourceHash?: string;
  /** Used only to diagnose legacy seeded output that bypassed codexMutations. */
  readonly legacyRuntimeDelta?: RuntimeStateDelta;
  readonly sourceChapter: number;
  readonly bookId: string;
  readonly createdAt: string;
  readonly generatedBy?: {
    readonly agent: string;
    readonly model?: string;
  };
}

type ValidatedEvidence = {
  readonly refs: string[];
  readonly quotes: string[];
  readonly categories: string[];
  readonly candidates: ReadonlyArray<Record<string, unknown>>;
  readonly targetIdentities: string[];
};

type IntentCandidate = {
  readonly key: string;
  readonly proposedKey: string;
  readonly intent: EmittedIntent;
  readonly target: string;
  readonly refs: string[];
};

type EmittedIntent = ReconcilerCodexEmission["intents"][number];

const EVIDENCE_REF_RE = /^([A-Za-z][A-Za-z0-9]*)\/(0|[1-9]\d*)$/u;
export const MAX_RECONCILER_EVIDENCE_QUOTE_CHARS = 240;

export function hashReconcilerEvidenceSource(chapterText: string): string {
  return createHash("sha256").update(chapterText).digest("hex");
}

export function isReconcilerEvidenceQuoteSpan(quote: string): boolean {
  const trimmed = quote.trim();
  if (
    trimmed.length === 0
    || Array.from(trimmed).length > MAX_RECONCILER_EVIDENCE_QUOTE_CHARS
    || /[\r\n]/u.test(trimmed)
  ) {
    return false;
  }
  const sentenceEnds = [...trimmed.matchAll(/[。！？!?]+|\.+|…+/gu)];
  return sentenceEnds.length === 0
    || (
      sentenceEnds.length === 1
      && sentenceEnds[0]!.index! + sentenceEnds[0]![0].length === trimmed.length
    );
}

export function hashReconcilerEvidenceArtifact(
  candidatePool: Readonly<Record<string, unknown>>,
  evidenceCatalog: readonly ReconcilerEvidenceCatalogRecord[],
): string {
  const artifactPool = Object.fromEntries(
    Object.entries(candidatePool).filter(([key]) =>
      key !== "rawResponse"
      && key !== "evidenceCatalog"
      && key !== "evidenceArtifactHash"
    ),
  );
  return createHash("sha256")
    .update(stableJson({ candidatePool: artifactPool, evidenceCatalog }))
    .digest("hex");
}

/**
 * Resolve and validate every model-side draft independently. Invalid drafts
 * become diagnostics, never a batch-wide parse failure and never a write.
 */
export function buildReconcilerCodexEmission(
  input: BuildReconcilerCodexEmissionInput,
): ReconcilerCodexEmission {
  const diagnostics: ReconcilerCodexDiagnostic[] = [];
  const candidates: IntentCandidate[] = [];
  const draftProposals: ReconcilerCodexEmission["draftProposals"] = [];
  const rawItems = normalizeRawDrafts(
    input.rawDrafts,
    diagnostics,
    input.legacyRuntimeDelta,
  );

  for (let candidateIndex = 0; candidateIndex < rawItems.length; candidateIndex += 1) {
    const raw = rawItems[candidateIndex];
    const parsed = ReconcilerCodexMutationDraftSchema.safeParse(raw);
    if (!parsed.success) {
      diagnostics.push({
        code: "invalid_candidate",
        candidateIndex,
        message: parsed.error.issues.map((issue) => issue.message).join("; "),
        candidateIds: [],
        refs: rawEvidenceRefs(raw),
        ...rawTarget(raw),
      });
      continue;
    }

    const draft = parsed.data;
    if (draft.action === "create") {
      const evidence = validateEvidence(
        draft.evidence.refs,
        input,
        {
          action: draft.action,
          kind: draft.entry.kind,
          target: draft.entry.name,
          draft,
        },
      );
      if (!evidence.ok) {
        diagnostics.push({
          code: "missing_evidence",
          kind: draft.entry.kind,
          target: draft.entry.name,
          candidateIndex,
          message: evidence.message,
          candidateIds: [],
          refs: [...draft.evidence.refs],
        });
        continue;
      }
      const create = buildCreateProposal(draft, evidence.value, input, candidateIndex);
      if (!create.ok) {
        diagnostics.push(create.diagnostic);
      } else {
        draftProposals.push(create.proposal);
      }
      continue;
    }

    const resolution = resolveReconcilerCodexTarget(input.entries, {
      kind: draft.kind,
      name: draft.target,
    });
    if (resolution.status === "ambiguous") {
      diagnostics.push({
        code: "ambiguous_target",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        message: `target ${draft.target} resolves to multiple canonical entries`,
        candidateIds: [...resolution.candidateIds],
        refs: [...draft.evidence.refs],
      });
      continue;
    }
    if (resolution.status === "missing") {
      diagnostics.push({
        code: "unresolved_target",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        message: `target ${draft.target} did not resolve by canonical name or unique alias`,
        candidateIds: [],
        refs: [...draft.evidence.refs],
      });
      continue;
    }

    const entry = input.entries.find((item) => item.id === resolution.entryId);
    if (!entry) {
      diagnostics.push({
        code: "unresolved_target",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        message: `resolved entry ${resolution.entryId} is absent from the emission snapshot`,
        candidateIds: [],
        refs: [...draft.evidence.refs],
      });
      continue;
    }

    const evidence = validateEvidence(
      draft.evidence.refs,
      input,
      {
        action: draft.action,
        kind: draft.kind,
        target: draft.target,
        draft,
        entry,
      },
    );
    if (!evidence.ok) {
      diagnostics.push({
        code: "missing_evidence",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        message: evidence.message,
        candidateIds: [],
        refs: [...draft.evidence.refs],
      });
      continue;
    }

    if (draft.action === "archive") {
      if (!archiveEvidenceConsistent(entry.kind, evidence.value)) {
        diagnostics.push({
          code: "missing_evidence",
          kind: draft.kind,
          target: draft.target,
          candidateIndex,
          message: entry.kind === "hook"
            ? "hook resolution/deferral must update data.hookStatus, not archive the hook"
            : "archive requires kind-specific explicit removal/death evidence",
          candidateIds: [],
          refs: [...draft.evidence.refs],
        });
        continue;
      }
      const intent = CodexMutationIntentSchema.parse({
        action: "archive",
        id: entry.id,
        kind: entry.kind,
        expectedVersion: entry.version,
        baseVersion: entry.version,
        evidence: hostEvidence(evidence.value, "status", entry.status, "archived"),
        sourceChapter: input.sourceChapter,
      });
      candidates.push({
        key: `${entry.id}\u0000archive`,
        proposedKey: "archived",
        intent,
        target: draft.target,
        refs: [...draft.evidence.refs],
      });
      continue;
    }

    const op = draft.patch.ops[0]!;
    let preview: ReturnType<typeof applyCodexEntryPatch>;
    try {
      preview = applyCodexEntryPatch(entry, draft.patch);
    } catch (error) {
      diagnostics.push({
        code: "invalid_candidate",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        field: op.field,
        message: `patch preview failed: ${errorMessage(error)}`,
        candidateIds: [],
        refs: [...draft.evidence.refs],
      });
      continue;
    }
    if (!preview.changed) continue;

    const base = readField(entry, op.field);
    const proposed = readField(preview.entry, op.field);
    if (!proposedValueConsistent(
      entry.kind,
      op,
      proposed,
      evidence.value,
      input.sourceChapter,
      input.entries,
    )) {
      diagnostics.push({
        code: "missing_evidence",
        kind: draft.kind,
        target: draft.target,
        candidateIndex,
        field: op.field,
        message: `evidence does not support proposed value for ${op.field}`,
        candidateIds: [],
        refs: [...draft.evidence.refs],
      });
      continue;
    }
    const intent = CodexMutationIntentSchema.parse({
      action: "update",
      id: entry.id,
      kind: entry.kind,
      expectedVersion: entry.version,
      baseVersion: entry.version,
      patch: draft.patch,
      evidence: hostEvidence(evidence.value, op.field, base, proposed),
      sourceChapter: input.sourceChapter,
    });
    candidates.push({
      key: `${entry.id}\u0000${op.field}`,
      proposedKey: op.op === "appendUnique" && "value" in op
        ? `append:${stableJson(op.value)}`
        : stableJson(proposed),
      intent,
      target: draft.target,
      refs: [...draft.evidence.refs],
    });
  }

  const intents = coalesceIntentCandidates(candidates, diagnostics);
  const coalescedCreates = coalesceCreateProposals(draftProposals, diagnostics);
  return ReconcilerCodexEmissionSchema.parse({
    intents,
    draftProposals: rejectCrossCreateClaimConflicts(coalescedCreates, diagnostics),
    diagnostics,
  });
}

/** Remove every Codex-owned compatibility bucket from a seeded-book delta. */
export function stripCodexOwnedRuntimeDelta(
  delta: RuntimeStateDelta,
): RuntimeStateDelta {
  const stripped: Record<string, unknown> = { ...delta };
  delete stripped.characterOps;
  delete stripped.hookOps;
  delete stripped.secretOps;
  delete stripped.bookBiblePatch;
  delete stripped.ruleWritebackPatchOps;
  return RuntimeStateDeltaSchema.parse(stripped);
}

function normalizeRawDrafts(
  rawDrafts: unknown,
  diagnostics: ReconcilerCodexDiagnostic[],
  legacyRuntimeDelta?: RuntimeStateDelta,
): unknown[] {
  if (legacyRuntimeDelta && hasCodexOwnedRuntimeChanges(legacyRuntimeDelta)) {
    diagnostics.push({
      code: "unsupported_change",
      message: "seeded reconciler emitted legacy Codex-owned runtime changes alongside codexMutations",
      candidateIds: [],
      refs: [],
    });
  }
  if (rawDrafts === undefined) {
    return [];
  }
  if (Array.isArray(rawDrafts)) return rawDrafts;
  diagnostics.push({
    code: "invalid_candidate",
    message: "codexMutations must be an array",
    candidateIds: [],
    refs: [],
  });
  return [];
}

function hasCodexOwnedRuntimeChanges(delta: RuntimeStateDelta): boolean {
  return (
    (delta.characterOps?.upsert.length ?? 0) > 0
    || (delta.characterOps?.remove.length ?? 0) > 0
    || (delta.hookOps?.upsert.length ?? 0) > 0
    || (delta.hookOps?.mention.length ?? 0) > 0
    || (delta.hookOps?.resolve.length ?? 0) > 0
    || (delta.hookOps?.defer.length ?? 0) > 0
    || (delta.secretOps?.upsert.length ?? 0) > 0
    || (delta.secretOps?.setStatus.length ?? 0) > 0
    || delta.bookBiblePatch !== undefined
    || (delta.ruleWritebackPatchOps?.upsert.length ?? 0) > 0
    || (delta.ruleWritebackPatchOps?.setStatus.length ?? 0) > 0
  );
}

function validateEvidence(
  refs: readonly string[],
  input: BuildReconcilerCodexEmissionInput,
  mutation: {
    readonly action: ReconcilerCodexMutationDraft["action"];
    readonly kind: CodexEntry["kind"];
    readonly target: string;
    readonly draft: ReconcilerCodexMutationDraft;
    readonly entry?: CodexEntry;
  },
): { ok: true; value: ValidatedEvidence } | { ok: false; message: string } {
  if (input.candidatePool.chapter !== input.sourceChapter) {
    return {
      ok: false,
      message: `candidate chapter does not match trusted source chapter ${input.sourceChapter}`,
    };
  }
  const candidateHash = input.candidatePool.evidenceSourceHash;
  if (input.expectedEvidenceSourceHash === undefined) {
    return { ok: false, message: "host did not supply a trusted evidence source hash" };
  }
  if (
    typeof candidateHash !== "string"
    || candidateHash !== input.expectedEvidenceSourceHash
  ) {
    return { ok: false, message: "evidence catalog does not match the current chapter prose" };
  }
  const catalogRecords = input.evidenceCatalog ?? [];
  const candidateArtifactHash = input.candidatePool.evidenceArtifactHash;
  if (
    typeof candidateArtifactHash !== "string"
    || candidateArtifactHash !== hashReconcilerEvidenceArtifact(
      input.candidatePool,
      catalogRecords,
    )
  ) {
    return { ok: false, message: "evidence candidate artifact failed integrity validation" };
  }
  const catalog = new Map(catalogRecords.map((item) => [item.ref, item]));
  const targetIdentities = [
    mutation.target,
    mutation.entry?.name,
    ...(mutation.entry?.aliases ?? []),
  ].filter((value): value is string => typeof value === "string")
    .filter((value, index, values) => values.indexOf(value) === index);
  const resolved: Array<{
    ref: string;
    quote: string;
    category: string;
    candidate: Record<string, unknown>;
  }> = [];

  for (const ref of [...new Set(refs)]) {
    const match = EVIDENCE_REF_RE.exec(ref);
    if (!match) return { ok: false, message: `invalid evidence ref ${ref}` };
    const category = match[1]!;
    const index = Number(match[2]);
    const record = catalog.get(ref);
    if (
      !record ||
      record.category !== category ||
      record.index !== index ||
      !isReconcilerEvidenceQuoteSpan(record.quote) ||
      !isAssertiveEvidenceSpan(record.quote) ||
      quoteFramesTargetAsNonAssertion(record.quote, targetIdentities)
    ) {
      return { ok: false, message: `unverified evidence ref ${ref}` };
    }
    const section = input.candidatePool[category];
    const rawCandidate = Array.isArray(section) ? section[index] : undefined;
    if (!isRecord(rawCandidate)) {
      return { ok: false, message: `evidence ref ${ref} does not point to a candidate object` };
    }
    const rawQuote = rawCandidate.evidenceQuote;
    if (typeof rawQuote !== "string" || rawQuote.trim() !== record.quote.trim()) {
      return { ok: false, message: `evidence ref ${ref} quote does not match host catalog` };
    }
    if (!candidateMatchesTarget(
      rawCandidate,
      mutation.kind,
      mutation.target,
      category,
      mutation.entry,
    )) {
      return { ok: false, message: `evidence ref ${ref} does not match target ${mutation.target}` };
    }
    if (!quoteSupportsTargetIdentity(record.quote, mutation.target, mutation.entry)) {
      return { ok: false, message: `evidence ref ${ref} quote does not identify target ${mutation.target}` };
    }
    if (
      mutation.entry
      && requiresSingleTargetEvidence(mutation)
      && quoteMentionsOtherCanonicalTarget(record.quote, mutation.entry, input.entries)
    ) {
      return {
        ok: false,
        message: `evidence ref ${ref} mentions another canonical ${mutation.kind} target`,
      };
    }
    if (!categoryCompatible(mutation.action, mutation.kind, mutation.draft, category)) {
      return { ok: false, message: `evidence category ${category} cannot support this mutation` };
    }
    resolved.push({ ref, quote: record.quote.trim(), category, candidate: rawCandidate });
  }
  if (resolved.length === 0) return { ok: false, message: "mutation has no verified evidence" };

  return {
    ok: true,
    value: {
      refs: resolved.map((item) => item.ref),
      quotes: resolved.map((item) => item.quote),
      categories: resolved.map((item) => item.category),
      candidates: resolved.map((item) => item.candidate),
      targetIdentities,
    },
  };
}

function quoteSupportsTargetIdentity(
  quote: string,
  target: string,
  entry?: CodexEntry,
): boolean {
  return [target, entry?.name, ...(entry?.aliases ?? [])]
    .filter((value): value is string => typeof value === "string")
    .some((value) => quoteSupportsIdentity(quote, value));
}

function requiresSingleTargetEvidence(mutation: {
  readonly action: ReconcilerCodexMutationDraft["action"];
  readonly kind: CodexEntry["kind"];
  readonly draft: ReconcilerCodexMutationDraft;
}): boolean {
  if (mutation.action === "archive") return true;
  if (mutation.action !== "update" || mutation.draft.action !== "update") return false;
  if (mutation.kind !== "character") return true;
  const field = mutation.draft.patch.ops[0]?.field;
  return field === "data.currentLocation"
    || field === "data.currentState"
    || field === "data.growthArc.currentStage";
}

function quoteMentionsOtherCanonicalTarget(
  quote: string,
  targetEntry: CodexEntry,
  entries: readonly CodexEntry[],
): boolean {
  return entries.some((entry) =>
    entry.id !== targetEntry.id
    && entry.kind === targetEntry.kind
    && [entry.name, ...entry.aliases].some((identity) => {
      if (!quoteSupportsIdentity(quote, identity)) return false;
      const resolution = resolveReconcilerCodexTarget(entries, {
        kind: entry.kind,
        name: identity,
      });
      return resolution.status === "resolved" && resolution.entryId === entry.id;
    })
  );
}

function buildCreateProposal(
  draft: Extract<ReconcilerCodexMutationDraft, { action: "create" }>,
  evidence: ValidatedEvidence,
  input: BuildReconcilerCodexEmissionInput,
  candidateIndex: number,
):
  | { ok: true; proposal: ReconcilerCodexEmission["draftProposals"][number] }
  | { ok: false; diagnostic: ReconcilerCodexDiagnostic } {
  const kind = draft.entry.kind;
  const resolutions = [draft.entry.name, ...(draft.entry.aliases ?? [])].map((name) => ({
    name,
    resolution: resolveReconcilerCodexTarget(input.entries, { kind, name }),
  }));
  const ambiguousIds = [...new Set(resolutions.flatMap(({ resolution }) =>
    resolution.status === "ambiguous" ? [...resolution.candidateIds] : [],
  ))].sort((a, b) => a.localeCompare(b));
  if (ambiguousIds.length > 0) {
    return {
      ok: false,
      diagnostic: {
        code: "ambiguous_target",
        kind,
        target: draft.entry.name,
        candidateIndex,
        message: "new entity name/alias is ambiguous with canonical Codex",
        candidateIds: ambiguousIds,
        refs: [...draft.evidence.refs],
      },
    };
  }
  const resolvedIds = [...new Set(resolutions.flatMap(({ resolution }) =>
    resolution.status === "resolved" ? [resolution.entryId] : [],
  ))].sort((a, b) => a.localeCompare(b));
  if (resolvedIds.length > 0) {
    return {
      ok: false,
      diagnostic: {
        code: "unsupported_change",
        kind,
        target: draft.entry.name,
        candidateIndex,
        message: `create name/alias already exists as ${resolvedIds.join(", ")}`,
        candidateIds: resolvedIds,
        refs: [...draft.evidence.refs],
      },
    };
  }
  if (!createValuesConsistent(
    draft.entry,
    evidence,
    input.sourceChapter,
    input.entries,
  )) {
    return {
      ok: false,
      diagnostic: {
        code: "missing_evidence",
        kind,
        target: draft.entry.name,
        candidateIndex,
        message: "evidence does not support the proposed new entity fields",
        candidateIds: [],
        refs: [...draft.evidence.refs],
      },
    };
  }

  const id = stableCreateId(kind, draft.entry.name);
  if (input.entries.some((entry) => entry.id === id)) {
    return {
      ok: false,
      diagnostic: {
        code: "conflicting_candidate",
        kind,
        target: draft.entry.name,
        candidateIndex,
        message: `derived id ${id} collides with an unrelated canonical entry`,
        candidateIds: [id],
        refs: [...draft.evidence.refs],
      },
    };
  }

  const entry = CodexEntryInputSchema.parse(
    kind === "character"
      ? {
          kind,
          id,
          name: draft.entry.name,
          aliases: draft.entry.aliases ?? [],
          tags: draft.entry.tags ?? [],
          status: "draft",
          source: "reconciler",
          sourceChapter: input.sourceChapter,
          data: {
            role: draft.entry.data.role ?? "minor",
            ...(draft.entry.data.contrastDetail !== undefined
              ? { contrastDetail: draft.entry.data.contrastDetail }
              : {}),
            ...(draft.entry.data.currentLocation !== undefined
              ? { currentLocation: draft.entry.data.currentLocation }
              : {}),
            ...(draft.entry.data.currentState !== undefined
              ? { currentState: draft.entry.data.currentState }
              : {}),
            knownInfo: draft.entry.data.knownInfo ?? [],
          },
        }
      : {
          kind,
          id,
          name: draft.entry.name,
          aliases: draft.entry.aliases ?? [],
          tags: draft.entry.tags ?? [],
          status: "draft",
          source: "reconciler",
          sourceChapter: input.sourceChapter,
          data: {
            description: draft.entry.data.description,
            type: draft.entry.data.type ?? "mystery",
            startChapter: draft.entry.data.startChapter ?? input.sourceChapter,
          },
        },
  );
  const mutationEvidence = hostEvidence(evidence, "create", undefined, entry);
  const intent = CodexMutationIntentSchema.parse({
    action: "create",
    entry,
    expectedVersion: null,
    baseVersion: null,
    evidence: mutationEvidence,
    sourceChapter: input.sourceChapter,
  });
  const digest = id.slice(id.lastIndexOf(":") + 1);
  return {
    ok: true,
    proposal: CodexChangeProposalSchema.parse({
      id: `recon-draft-${input.sourceChapter}-${digest}`,
      bookId: input.bookId,
      intents: [intent],
      rationale: `New ${kind} observed in chapter ${input.sourceChapter}`,
      status: "pending",
      fieldDeltas: [],
      createdAt: input.createdAt,
      generatedBy: input.generatedBy,
    }),
  };
}

function coalesceIntentCandidates(
  candidates: readonly IntentCandidate[],
  diagnostics: ReconcilerCodexDiagnostic[],
): EmittedIntent[] {
  const byKey = new Map<string, IntentCandidate[]>();
  for (const candidate of candidates) {
    const group = byKey.get(candidate.key) ?? [];
    group.push(candidate);
    byKey.set(candidate.key, group);
  }
  const output: EmittedIntent[] = [];
  for (const group of byKey.values()) {
    if (group.every((candidate) => isAppendUniqueIntent(candidate.intent))) {
      const first = group[0]!;
      const firstIntent = first.intent;
      if (firstIntent.action !== "update") continue;
      const appendOps: Array<{
        op: "appendUnique";
        field: string;
        value: unknown;
      }> = [];
      for (const candidate of group) {
        const intent = candidate.intent;
        if (intent.action !== "update") continue;
        const op = intent.patch.ops[0];
        if (op?.op === "appendUnique") appendOps.push(op);
      }
      const uniqueOps = [...new Map(
        appendOps.map((op) => [stableJson(op.value), op]),
      ).values()];
      const base = firstIntent.evidence.base;
      const proposed = Array.isArray(base) ? [...base] : [];
      for (const op of uniqueOps) {
        if (!proposed.some((value) => stableJson(value) === stableJson(op.value))) {
          proposed.push(op.value);
        }
      }
      const refs = [...new Set(group.flatMap((candidate) => candidate.intent.evidence.refs))];
      const notes = [...new Set(group.map((candidate) => candidate.intent.evidence.note))];
      output.push(CodexMutationIntentSchema.parse({
        ...firstIntent,
        patch: { kind: firstIntent.kind, ops: uniqueOps },
        evidence: {
          ...firstIntent.evidence,
          refs,
          note: notes.join("\n"),
          proposed,
        },
      }));
      continue;
    }
    const proposed = new Set(group.map((candidate) => candidate.proposedKey));
    if (proposed.size > 1) {
      const first = group[0]!;
      diagnostics.push({
        code: "conflicting_candidate",
        kind: intentKind(first.intent),
        target: first.target,
        field: intentField(first.intent),
        message: "multiple evidence-backed drafts propose different values for one entry/path",
        candidateIds: [],
        refs: [...new Set(group.flatMap((candidate) => candidate.refs))],
      });
      continue;
    }
    const first = group[0]!;
    const refs = [...new Set(group.flatMap((candidate) => candidate.intent.evidence.refs))];
    const notes = [...new Set(group.map((candidate) => candidate.intent.evidence.note))];
    output.push({
      ...first.intent,
      evidence: {
        ...first.intent.evidence,
        refs,
        note: notes.join("\n"),
      },
    } as EmittedIntent);
  }
  return output;
}

function isAppendUniqueIntent(intent: EmittedIntent): boolean {
  return (
    intent.action === "update"
    && intent.patch.ops.length === 1
    && intent.patch.ops[0]?.op === "appendUnique"
  );
}

function coalesceCreateProposals(
  proposals: readonly ReconcilerCodexEmission["draftProposals"][number][],
  diagnostics: ReconcilerCodexDiagnostic[],
): ReconcilerCodexEmission["draftProposals"] {
  const byId = new Map<string, ReconcilerCodexEmission["draftProposals"]>();
  for (const proposal of proposals) {
    const group = byId.get(proposal.id) ?? [];
    group.push(proposal);
    byId.set(proposal.id, group);
  }
  const output: ReconcilerCodexEmission["draftProposals"] = [];
  for (const group of byId.values()) {
    const shapes = new Set(group.map((proposal) => {
      const intent = proposal.intents[0]!;
      return intent.action === "create" ? stableJson(intent.entry) : stableJson(intent);
    }));
    if (shapes.size > 1) {
      const intent = group[0]!.intents[0]!;
      diagnostics.push({
        code: "conflicting_candidate",
        kind: intentKind(intent),
        target: intent.action === "create" ? intent.entry.name : undefined,
        message: "multiple drafts propose different definitions for one new entity",
        candidateIds: [],
        refs: [...new Set(group.flatMap((proposal) => proposal.intents[0]!.evidence.refs))],
      });
      continue;
    }
    const first = group[0]!;
    const intent = first.intents[0]!;
    const refs = [...new Set(group.flatMap((proposal) => proposal.intents[0]!.evidence.refs))];
    const notes = [...new Set(group.map((proposal) => proposal.intents[0]!.evidence.note))];
    output.push({
      ...first,
      intents: [{
        ...intent,
        evidence: { ...intent.evidence, refs, note: notes.join("\n") },
      } as EmittedIntent],
    });
  }
  return output;
}

function rejectCrossCreateClaimConflicts(
  proposals: readonly ReconcilerCodexEmission["draftProposals"][number][],
  diagnostics: ReconcilerCodexDiagnostic[],
): ReconcilerCodexEmission["draftProposals"] {
  const claims = new Map<string, Set<string>>();
  for (const proposal of proposals) {
    const intent = proposal.intents[0];
    if (!intent || intent.action !== "create") continue;
    for (const claim of [intent.entry.name, ...(intent.entry.aliases ?? [])]) {
      const key = `${intent.entry.kind}\u0000${normalizeCodexEntityName(claim)}`;
      const owners = claims.get(key) ?? new Set<string>();
      owners.add(proposal.id);
      claims.set(key, owners);
    }
  }
  const conflicted = new Set<string>();
  for (const owners of claims.values()) {
    if (owners.size > 1) owners.forEach((id) => conflicted.add(id));
  }
  if (conflicted.size === 0) return [...proposals];

  for (const proposal of proposals) {
    if (!conflicted.has(proposal.id)) continue;
    const intent = proposal.intents[0];
    diagnostics.push({
      code: "conflicting_candidate",
      ...(intent ? { kind: intentKind(intent) } : {}),
      ...(intent?.action === "create" ? { target: intent.entry.name } : {}),
      message: "new entity name/alias is also claimed by another create proposal",
      candidateIds: [...conflicted].filter((id) => id !== proposal.id).sort(),
      refs: intent ? [...intent.evidence.refs] : [],
    });
  }
  return proposals.filter((proposal) => !conflicted.has(proposal.id));
}

function hostEvidence(
  evidence: ValidatedEvidence,
  field: string,
  base: unknown,
  proposed: unknown,
) {
  return {
    note: evidence.quotes.map((quote) => `“${quote}”`).join("\n"),
    refs: [...evidence.refs],
    field,
    ...(base !== undefined ? { base } : {}),
    ...(proposed !== undefined ? { proposed } : {}),
  };
}

function candidateMatchesTarget(
  candidate: Record<string, unknown>,
  kind: string,
  target: string,
  category: string,
  entry?: CodexEntry,
): boolean {
  const identities = new Set(
    [
      target,
      entry?.id,
      entry?.name,
      ...(entry?.aliases ?? []),
      ...(entry?.legacyKeys ?? []),
      ...(entry?.legacyKeys ?? []).map((key) => key.split(/[/:]/u).at(-1)),
    ]
      .filter((value): value is string => typeof value === "string")
      .map(normalizeCodexEntityName)
      .filter((value) => value.length > 0),
  );
  if (identities.size === 0) return false;

  const keys = kind === "character"
    ? new Set([
        "character",
        "characterName",
        "characterId",
        "subject",
        "actor",
        "who",
        ...(category === "relationshipChanges" ? ["from", "to"] : []),
      ])
    : kind === "hook"
      ? new Set(["hookId", "hook", "name", "target", "description", "subject"])
      : kind === "cheat"
        ? new Set(["cheatId", "cheat", "resource", "name", "target", "subject"])
        : new Set(["name", "target", "subject", "entity"]);
  return Object.entries(candidate).some(([key, value]) =>
    keys.has(key)
    && typeof value === "string"
    && identities.has(normalizeCodexEntityName(value))
  );
}

function categoryCompatible(
  action: ReconcilerCodexMutationDraft["action"],
  kind: string,
  draft: ReconcilerCodexMutationDraft,
  category: string,
): boolean {
  if (action === "create") {
    return kind === "character"
      ? new Set([
          "characterActions",
          "locationChanges",
          "relationshipChanges",
          "emotionChanges",
          "informationFlow",
          "physicalState",
          "temporalFacts",
        ]).has(category)
      : new Set(["plotThreadActivity", "timeMarkers", "temporalFacts"]).has(category);
  }
  if (action === "archive") {
    return new Set(["characterActions", "plotThreadActivity", "temporalFacts"]).has(category);
  }
  const field = draft.action === "update" ? draft.patch.ops[0]!.field : "";
  if (kind === "character") {
    if (field === "data.currentLocation") return category === "locationChanges" || category === "temporalFacts";
    if (field === "data.currentState") {
      return new Set(["characterActions", "emotionChanges", "physicalState", "temporalFacts"]).has(category);
    }
    if (field === "data.knownInfo" || field === "data.unknownInfo") {
      return category === "informationFlow" || category === "temporalFacts";
    }
    return new Set([
      "characterActions",
      "relationshipChanges",
      "emotionChanges",
      "physicalState",
      "temporalFacts",
    ]).has(category);
  }
  if (kind === "hook") {
    return new Set(["plotThreadActivity", "timeMarkers", "temporalFacts"]).has(category);
  }
  if (kind === "cheat") {
    return category === "resourceChanges" || category === "temporalFacts";
  }
  if (kind === "secret") {
    return new Set(["informationFlow", "plotThreadActivity", "temporalFacts"]).has(category);
  }
  return category === "temporalFacts";
}

function proposedValueConsistent(
  kind: CodexEntry["kind"],
  op: { readonly op: string; readonly field: string; readonly value?: unknown },
  proposed: unknown,
  evidence: ValidatedEvidence,
  sourceChapter: number,
  entries: readonly CodexEntry[],
): boolean {
  if (op.op === "unset") {
    return unsetEvidenceConsistent(op.field, evidence);
  }
  const claimed = op.op === "appendUnique" ? op.value : proposed;
  return evidenceSupportsValue(
    kind,
    op.field,
    claimed,
    evidence,
    sourceChapter,
    entries,
  );
}

type EvidenceValue = {
  readonly value: unknown;
  readonly derived: boolean;
  readonly anchor?: unknown;
};

function evidenceSupportsValue(
  kind: CodexEntry["kind"],
  field: string,
  claimed: unknown,
  evidence: ValidatedEvidence,
  sourceChapter: number,
  entries: readonly CodexEntry[],
): boolean {
  const leaves = scalarLeaves(claimed);
  if (leaves.length === 0) return false;
  return leaves.every((leaf) => evidence.candidates.some((candidate, index) => {
    const category = evidence.categories[index]!;
    const quote = evidence.quotes[index]!;
    return fieldEvidenceValues(kind, field, candidate, category, sourceChapter).some((supported) =>
      scalarLeaves(supported.value).some((supportedLeaf) =>
        scalarKey(supportedLeaf) === scalarKey(leaf)
        && (
          supported.derived
            ? supported.anchor !== undefined
              && quoteSupportsTargetAndValue(
                quote,
                evidence.targetIdentities,
                supported.anchor,
                kind,
                field,
                candidate,
                entries,
              )
            : quoteSupportsTargetAndValue(
                quote,
                evidence.targetIdentities,
                supportedLeaf,
                kind,
                field,
                candidate,
                entries,
              )
        )
      )
    );
  }));
}

function fieldEvidenceValues(
  kind: CodexEntry["kind"],
  field: string,
  candidate: Record<string, unknown>,
  category: string,
  sourceChapter: number,
): EvidenceValue[] {
  const direct = (...keys: string[]): EvidenceValue[] => keys
    .filter((key) => candidate[key] !== undefined)
    .map((key) => ({ value: candidate[key], derived: false }));
  const temporalObject = (predicate: RegExp): EvidenceValue[] => (
    category === "temporalFacts"
    && typeof candidate.predicate === "string"
    && predicate.test(candidate.predicate)
    && candidate.object !== undefined
  ) ? [{ value: candidate.object, derived: false }] : [];

  if (kind === "character") {
    if (field === "data.currentLocation") {
      return [...direct("to", "currentLocation", "location"), ...temporalObject(/位于|位置|抵达|进入|location/iu)];
    }
    if (field === "data.currentState") {
      const keys = category === "emotionChanges"
        ? ["after", "currentState", "state"]
        : ["change", "after", "currentState", "state"];
      return [...direct(...keys), ...temporalObject(/状态|受伤|恢复|疲劳|state/iu)];
    }
    if (field === "data.knownInfo") {
      return [...direct("learned", "knownInfo", "information"), ...temporalObject(/知晓|得知|知道|learn/iu)];
    }
    if (field === "data.unknownInfo") {
      return direct("unknown", "unknownInfo", "unaware");
    }
    if (field === "data.growthArc.currentStage") {
      return direct("currentStage", "growthStage");
    }
  }

  if (kind === "hook") {
    if (field === "data.hookStatus") {
      const values = direct("hookStatus", "status");
      const eventKind = candidate.kind;
      if (eventKind === "advanced") {
        values.push({ value: "progressing", derived: true, anchor: candidate.progress });
      }
      if (eventKind === "resolved") {
        values.push({ value: "resolved", derived: true, anchor: candidate.resolution });
      }
      return values;
    }
    if (field === "data.lastAdvancedChapter") {
      const values = direct("lastAdvancedChapter", "chapter");
      if (candidate.kind === "advanced") {
        values.push({ value: sourceChapter, derived: true, anchor: candidate.progress });
      }
      return values;
    }
    if (field === "data.notes" || field === "notes") {
      return direct("notes", "progress", "resolution");
    }
    if (field === "data.description" || field === "description") {
      return direct("description");
    }
  }

  if (kind === "cheat") {
    if (field === "data.currentLevel") return direct("currentLevel", "level");
    if (field === "data.progress") return direct("progress");
  }

  const tail = field.split(".").at(-1)!;
  return direct(field, tail);
}

function createValuesConsistent(
  entry: Extract<ReconcilerCodexMutationDraft, { action: "create" }>["entry"],
  evidence: ValidatedEvidence,
  sourceChapter: number,
  entries: readonly CodexEntry[],
): boolean {
  if (!evidence.quotes.some((quote) => quoteSupportsIdentity(quote, entry.name))) return false;
  const explicitChecks: Array<{ field: string; value: unknown }> = [];
  if ((entry.aliases?.length ?? 0) > 0) explicitChecks.push({ field: "aliases", value: entry.aliases });
  if ((entry.tags?.length ?? 0) > 0) explicitChecks.push({ field: "tags", value: entry.tags });

  if (entry.kind === "character") {
    if (entry.data.role !== undefined && entry.data.role !== "minor") {
      explicitChecks.push({ field: "data.role", value: entry.data.role });
    }
    for (const field of ["contrastDetail", "currentLocation", "currentState"] as const) {
      if (entry.data[field] !== undefined) {
        explicitChecks.push({ field: `data.${field}`, value: entry.data[field] });
      }
    }
    if ((entry.data.knownInfo?.length ?? 0) > 0) {
      explicitChecks.push({ field: "data.knownInfo", value: entry.data.knownInfo });
    }
  } else {
    if (normalizeEvidenceText(entry.data.description) !== normalizeEvidenceText(entry.name)) {
      explicitChecks.push({ field: "data.description", value: entry.data.description });
    }
    if (entry.data.type !== undefined && entry.data.type !== "mystery") {
      explicitChecks.push({ field: "data.type", value: entry.data.type });
    }
    if (entry.data.startChapter !== undefined && entry.data.startChapter !== sourceChapter) {
      explicitChecks.push({ field: "data.startChapter", value: entry.data.startChapter });
    }
  }
  return explicitChecks.every(({ field, value }) =>
    evidenceSupportsValue(
      entry.kind,
      field,
      value,
      evidence,
      sourceChapter,
      entries,
    )
  );
}

function unsetEvidenceConsistent(field: string, evidence: ValidatedEvidence): boolean {
  const tail = field.split(".").at(-1)!;
  return evidence.candidates.some((candidate, index) => {
    const explicit = [candidate[field], candidate[tail]].some((value) =>
      value === null
      || value === ""
      || value === false
      || (typeof value === "string" && /^(removed|cleared|unset|none|移除|清除|失去|不再)$/iu.test(value.trim()))
    );
    return explicit && quoteHasTargetClauseMatching(
      evidence.quotes[index]!,
      evidence.targetIdentities,
      /removed|cleared|unset|lost|nolonger|移除|清除|失去|不再|消失/iu,
      "unset",
    );
  });
}

function archiveEvidenceConsistent(
  kind: CodexEntry["kind"],
  evidence: ValidatedEvidence,
): boolean {
  if (kind === "hook") return false;
  return evidence.candidates.some((candidate, index) => {
    const quote = evidence.quotes[index]!;
    const explicitValues = [candidate.status, candidate.action, candidate.result, candidate.predicate];
    if (kind === "character") {
      const explicit = candidate.dead === true
        || candidate.departed === true
        || explicitValues.some((value) =>
          typeof value === "string"
          && /^(dead|departed|permanently_left|死亡|永久离场|永久离开)$/iu.test(value.trim())
        );
      return explicit && quoteHasTargetClauseMatching(
        quote,
        evidence.targetIdentities,
        /死亡|死去|身亡|永久.{0,4}(离场|离开)|不再归来|dead|died|permanent/iu,
        "archive",
      );
    }
    const explicit = candidate.archive === true
      || candidate.removed === true
      || explicitValues.some((value) =>
        typeof value === "string" && /^(archived|removed|移除|归档)$/iu.test(value.trim())
      );
    return explicit && quoteHasTargetClauseMatching(
      quote,
      evidence.targetIdentities,
      /归档|移除|废除|不再存在|archived|removed/iu,
      "archive",
    );
  });
}

function quoteHasTargetClauseMatching(
  quote: string,
  targetIdentities: readonly string[],
  pattern: RegExp,
  counterMode: "archive" | "unset",
): boolean {
  if (!isSingleAssertiveEvidenceSpan(quote)) return false;
  return evidenceClauses(quote).some((clause) =>
    isAssertiveEvidenceClause(clause)
    && targetBeginsEvidenceClause(clause, targetIdentities)
    && targetIdentities.some((identity) =>
      normalizedLeadingTargetTails(clause, [identity]).some((tail) => {
        const directPattern = new RegExp(
          `^${DIRECT_ASSERTION_PREFIX}(?:${pattern.source})`,
          pattern.flags,
        );
        const match = directPattern.exec(tail);
        return match !== null
          && isClosedMutationEvidenceRemainder(
            match[0],
            tail.slice(match[0].length),
            counterMode,
          );
      })
    )
  );
}

function quoteSupportsTargetAndValue(
  quote: string,
  targetIdentities: readonly string[],
  value: unknown,
  kind: CodexEntry["kind"],
  field: string,
  candidate: Readonly<Record<string, unknown>>,
  entries: readonly CodexEntry[],
): boolean {
  if (!isSingleAssertiveEvidenceSpan(quote)) return false;
  return evidenceClauses(quote).some((clause) =>
    targetIdentities.some((identity) => quoteSupportsIdentity(clause, identity))
    && quoteSupportsValue(clause, value)
    && fieldRelationSupported(
      kind,
      field,
      clause,
      targetIdentities,
      value,
      candidate,
      entries,
    )
  );
}

function fieldRelationSupported(
  kind: CodexEntry["kind"],
  field: string,
  clause: string,
  targetIdentities: readonly string[],
  value: unknown,
  candidate: Readonly<Record<string, unknown>>,
  entries: readonly CodexEntry[],
): boolean {
  if (!isAssertiveEvidenceClause(clause)) return false;
  const valueLeaves = scalarLeaves(value);
  if (valueLeaves.length !== 1) return true;
  const compactValue = normalizeEvidenceText(String(valueLeaves[0]));
  if (compactValue.length === 0) return false;
  // Canonical scalar mutations consume one atomic assertion value. A value
  // containing coordination/contrast is a mini-narrative whose final state
  // cannot be established by literal host checks; fail closed and leave it in
  // diagnostics/proposal review instead of guessing which conjunct wins.
  if (!isAtomicAssertionValue(compactValue, kind, field)) return false;
  const compactClause = normalizeEvidenceText(clause);
  const identities = targetIdentities
    .map(normalizeEvidenceText)
    .filter((identity) => identity.length > 0);
  if (
    kind === "character"
    && field === "data.knownInfo"
    && !knownInfoClaimSupportsAcquisition(compactValue, identities, entries)
  ) {
    return false;
  }
  const targetMustLead = !(
    kind === "character"
    && (field === "data.knownInfo" || field === "aliases")
  );
  if (targetMustLead && !targetBeginsEvidenceClause(clause, targetIdentities)) {
    return false;
  }
  // For canonical state/progression fields, relation matching must be anchored
  // to the subject occurrence that actually opens the clause. Looking at every
  // later occurrence lets frames such as `林秋梦见林秋进入皇城` borrow the first
  // name as a subject while matching the relation against the imagined copy.
  const tails = normalizedLeadingTargetTails(clause, targetIdentities);
  const tailsContainingValue = tails.filter((tail) =>
    normalizedEvidenceValueTokens(value).some((token) => tail.includes(token))
  );
  const requiresClosedAssertion = (
    kind === "character"
    && (field === "data.currentLocation" || field === "data.currentState")
  ) || (
    kind === "hook"
    && new Set([
      "data.hookStatus",
      "data.lastAdvancedChapter",
      "data.notes",
      "notes",
    ]).has(field)
  ) || (
    kind === "cheat"
    && (field === "data.currentLevel" || field === "data.progress")
  );
  // The proposed value is model-controlled too. It cannot make an unrealized
  // quote look closed by swallowing its qualifier (`皇城的行动最终失败`,
  // `裂开前`, `……告终在即`) into the value itself.
  if (
    requiresClosedAssertion
    && hasUnrealizedOrFailedFraming(compactValue, kind, field)
  ) {
    return false;
  }
  if (
    tailsContainingValue.length > 0
    && !tailsContainingValue.some((tail) =>
      tailContainsRealizedValue(tail, value, requiresClosedAssertion)
    )
  ) {
    return false;
  }

  // A value identical to the canonical target is useful for shallow create
  // fields (for example a new Hook whose description is its observed name).
  // It is not sufficient for temporal character or Cheat progression facts.
  const valueIsTargetIdentity = identities.includes(compactValue);

  if (kind === "character" && field === "data.currentLocation") {
    return tails.some((tail) => {
      const destination = escapeRegExp(compactValue);
      const notOutsideDestination = "(?!外|之外|附近|周边|外围|边缘|方向|途中|路上|上空|地下|以北|以南|以东|以西|门口|门外|门前)";
      if (new RegExp(
        `${destination}(?:的)?(?:计划|念头|设想|尝试|企图|意图|预案|申请|请求|提议|命令|失败|未遂|被否决|被驳回|被拒绝|被取消|被阻止|被打断)`,
        "iu",
      ).test(tail)) {
        return false;
      }
      return new RegExp(
        `^${DIRECT_ASSERTION_PREFIX}(?:抵达|到达|进入|走进|踏进|来到|回到|前往|身在|位于|留在|驻扎|落脚|arrived|entered|reached|wentto|returnedto|stayedat)(?:了)?${destination}${notOutsideDestination}`,
        "iu",
      ).test(tail)
        || new RegExp(
          `^${DIRECT_ASSERTION_PREFIX}(?:在|于|at|in)${destination}${notOutsideDestination}`,
          "iu",
        ).test(tail);
    });
  }
  if (kind === "character" && field === "data.currentState") {
    const state = escapeRegExp(compactValue);
    return tails.some((tail) =>
      new RegExp(`^${DIRECT_ASSERTION_PREFIX}的?${state}`, "iu").test(tail)
      || new RegExp(
        `^${DIRECT_ASSERTION_PREFIX}(?:的?(?:左|右)?(?:肩|臂|手|腿|膝|胸|腹|背|头|额|脸|眼|脚|腕|踝|腰|颈|喉|心口))?(?:已经|变得|显得|处于|陷入|呈现|感到|看起来)*${state}`,
        "iu",
      ).test(tail)
    );
  }
  if (kind === "character" && field === "data.knownInfo") {
    return tails.some((tail) => {
      const learned = escapeRegExp(compactValue);
      return new RegExp(
        `^${DIRECT_ASSERTION_PREFIX}(?:得知|知道|知晓|听说|听见|获悉|发现|明白|learned|knew|heard|discovered)(?:了)?${learned}(?:了)?$`,
        "iu",
      ).test(tail);
    }) || clauseHasDirectTellEvidence(
      compactClause,
      identities,
      compactValue,
      candidate,
      entries,
    );
  }
  if (kind === "character" && field === "data.growthArc.currentStage") {
    return tails.some((tail) => new RegExp(
      `^${DIRECT_ASSERTION_PREFIX}(?:决定|开始|转而|选择|变得|确认|立志|decided|began|became|confirmed)(?:要|将|去|继续)?${escapeRegExp(compactValue)}(?:了)?$`,
      "iu",
    ).test(tail));
  }

  if (kind === "cheat" && field === "data.currentLevel") {
    const level = typeof value === "number" && value >= 0 && value <= 10
      ? `(?:${String(value)}|${CHINESE_NUMERALS[value]})`
      : escapeRegExp(compactValue);
    return tails.some((tail) => new RegExp(
        `^${DIRECT_ASSERTION_PREFIX}(?:的?等级)?(?:(?:从|由)(?:第)?(?:[0-9零一二三四五六七八九十]+)级)?(?:升至|晋升至|提升至|提升到|达到|升到|降至|降低到|回落至|变为|level(?:rose|fell|reached|is))(?:了)?(?:第)?${level}(?:级)?$`,
      "iu",
    ).test(tail));
  }

  if (kind === "cheat") {
    if (valueIsTargetIdentity) return false;
    return tails.some((tail) => new RegExp(
      `^${DIRECT_ASSERTION_PREFIX}(?:(?:的)?(?:进度|状态|能力|限制|副作用|说明|描述)(?:达到|升至|推进到|变为|是|为|包括)?)?${escapeRegExp(compactValue)}(?:了)?$`,
      "iu",
    ).test(tail));
  }

  if (kind === "hook") {
    if (valueIsTargetIdentity) return false;
    if (
      /(?:保持原状|原封不动|仍旧如此|照旧|不变|(?:全?无|零|毫无|没有|未有|并无|不见|未见|未发生).{0,3}(?:变化|改变|进展|推进))/u.test(compactValue)
      || tails.some((tail) => /^(?:(?:中|里|内|上|下|的))*(?:仍|仍然|还|依旧|照旧|尚|继续)?(?:在|存在|摆在|放在|留在)/u.test(tail))
    ) {
      return false;
    }
    if (
      new Set([
        "data.hookStatus",
        "data.lastAdvancedChapter",
        "data.notes",
        "notes",
      ]).has(field)
      && !/(?:露出|显露|浮出|冒出|出现|新增|多出|多了|增加|少了|裂开|打开|解开|推进|(?:发生|出现|产生|有所)改变|改变为|(?:发生|出现|产生|有所)变化|留下|压着|发现|揭开|浮现|传来|响起|解下|扔回|告终|完成|兑现|消失|断裂|烧毁|reveal|appear|discover|resolve|complete|advance|change)/iu.test(compactValue)
    ) {
      return false;
    }
    return tails.some((tail) => new RegExp(
      `^(?:${HOOK_ASSERTION_PREFIX}的?|以)${escapeRegExp(compactValue)}(?:告终)?$`,
      "iu",
    ).test(tail));
  }

  if (kind === "character") {
    if (field === "aliases") {
      const alias = escapeRegExp(compactValue);
      return identities.some((identity) => {
        const target = escapeRegExp(identity);
        return new RegExp(
          `^(?:(?:自称|化名|别名|又名)${alias}的?${target}|${target}(?:自称|化名|别名为?|又名)${alias})(?:了)?$`,
          "iu",
        ).test(compactClause);
      });
    }
    if (valueIsTargetIdentity) return false;
    return tails.some((tail) => new RegExp(
      `^${DIRECT_ASSERTION_PREFIX}(?:(?:的)?(?:名称|角色|标签|动机|弱点|盲点|口头禅|行为约束|说明|描述|状态)(?:变为|是|为|包括)?)?${escapeRegExp(compactValue)}(?:了)?$`,
      "iu",
    ).test(tail));
  }

  if (valueIsTargetIdentity) return true;
  return tails.some((tail) => new RegExp(
    `^${DIRECT_ASSERTION_PREFIX}(?:(?:的)?(?:状态|说明|描述|内容|定义|范围|规则|术语)(?:变为|是|为|包括)?)?${escapeRegExp(compactValue)}(?:了)?$`,
    "iu",
  ).test(tail));
}

const DIRECT_ASSERTION_PREFIX = "(?:(?:已|已经|终于|仍|仍然|仍旧|正|正在|随后|随即|当即|再次|重新|独自|亲自|也|又|却|便|就|刚|刚刚|目前|此刻|现在|确实|果然|悄然|迅速|缓缓|立刻|马上|has|now|finally|still|then))*";
const HOOK_ASSERTION_PREFIX = "(?:(?:中|里|内|上|下|已|已经|终于|再次|重新|又|随后|随即|当即|now|finally|again))*";

function isAssertiveEvidenceClause(clause: string): boolean {
  return !/(?:并未|并没有|并不|没有|未曾|尚未|从未|并非|不是|不曾|未能|未(?!来)|不(?:在|是|受|知|晓|懂|明白|决定|进入|抵达|到达|露出|显示|升至|降至|拥有|存在|死亡|死去|离开)|差点|险些|几乎|试图|企图|打算|想要|准备|假装|佯装|仿佛|似乎|可能|也许|或许|^若|^待|^听说|^听闻|只要|一旦|如果|假如|倘若|假设|万一|除非|即使|哪怕|有人说|传言|传闻|据说|据传|相传|谣言|误传|假消息|被否认|被否定|被驳斥|纯属|\bnot\b|\bnever\b|did\s+not|does\s+not|isn['’]?t|wasn['’]?t|almost|nearly|pretend(?:ed|s|ing)?|try(?:ing|ied)?\s+to|plan(?:ned|s|ning)?\s+to|\bif\b|\bunless\b|\brumou?r\b|\breportedly\b|\ballegedly\b)/iu.test(clause);
}

function isAssertiveEvidenceSpan(quote: string): boolean {
  const trimmed = quote.trim();
  if (
    /[?？]/u.test(trimmed)
    || /(?:是否|难道|莫非|可曾|有没有|究竟|何曾)/u.test(trimmed)
    || /(?:吗|么|呢)(?:[。！!]*)$/u.test(trimmed)
  ) {
    return false;
  }
  const clauses = evidenceClauses(trimmed);
  return clauses.length > 0 && clauses.every(isAssertiveEvidenceClause);
}

function isSingleAssertiveEvidenceSpan(quote: string): boolean {
  // Mutation evidence is a short exact span, not a mini-summary. Requiring one
  // clause at the final relation check prevents an earlier matching assertion
  // from hiding a later reversal (`进入皇城，随后又离开`) while retaining richer
  // diagnostics gathered from the complete extractor record.
  return isAssertiveEvidenceSpan(quote) && evidenceClauses(quote).length === 1;
}

function quoteFramesTargetAsNonAssertion(
  quote: string,
  targetIdentities: readonly string[],
): boolean {
  const compactQuote = normalizeEvidenceText(quote);
  return targetIdentities.some((rawIdentity) => {
    const identity = normalizeEvidenceText(rawIdentity);
    if (identity.length === 0) return false;
    const target = escapeRegExp(identity);
    return new RegExp(
      `(?:据称|听说|听闻|声称|宣称|表示|报道称|报道|消息称|传称|说)${target}|(?:只要|待|待到|等到|距离)${target}`,
      "iu",
    ).test(compactQuote);
  });
}

function normalizedEvidenceValueTokens(value: unknown): string[] {
  const leaves = scalarLeaves(value);
  if (leaves.length !== 1) return [];
  const leaf = leaves[0]!;
  if (typeof leaf === "number") {
    const tokens = [`${String(leaf)}级`, String(leaf)];
    if (leaf >= 0 && leaf <= 10) {
      const numeral = CHINESE_NUMERALS[leaf];
      if (numeral !== undefined) tokens.unshift(`${numeral}级`, numeral);
    }
    return [...new Set(tokens.map(normalizeEvidenceText).filter(Boolean))];
  }
  return [normalizeEvidenceText(String(leaf))].filter(Boolean);
}

function tailContainsRealizedValue(
  tail: string,
  value: unknown,
  requireClosedAssertion: boolean,
): boolean {
  const presentTokens = normalizedEvidenceValueTokens(value)
    .filter((token) => tail.includes(token));
  if (presentTokens.length === 0) return false;
  // Bind closure to the first value occurrence after the target. Looking for
  // any later closed occurrence lets an earlier reversed transition borrow a
  // repeated word (`进入皇城后离开皇城`) as proof of the original relation.
  const occurrence = presentTokens
    .map((token) => ({ token, index: tail.indexOf(token) }))
    .sort((left, right) =>
      left.index - right.index || right.token.length - left.token.length
    )[0]!;
  const suffix = tail.slice(occurrence.index + occurrence.token.length);
  const closed = /^(?:级)?(?:了|告终|成功|完成|完毕|后|之后|以后|以来|至今)?$/u.test(suffix);
  const unrealized = /^(?:级)?(?:(?:告终)?(?:前|之前|以前|前夕)|(?:在即|即将|将要|快要)|(?:距离)?(?:实现|完成)?只剩(?:一步|一线)|(?:的)?(?:计划|念头|设想|尝试|企图|意图|预案|申请|请求|提议|命令|行动)(?:最终|最后)?(?:被)?(?:否决|驳回|拒绝|取消|阻止|打断|搁置|失败)?|(?:最终|最后)?失败|未遂|被(?:否决|驳回|拒绝|取消|阻止|打断|搁置))/u.test(suffix);
  return requireClosedAssertion ? closed : !unrealized;
}

function hasUnrealizedOrFailedFraming(
  value: string,
  kind: CodexEntry["kind"],
  field: string,
): boolean {
  const compact = normalizeEvidenceText(value);
  if (compact.length === 0 || !isAssertiveEvidenceClause(compact)) return true;
  if (
    /(?:在即|即将|将要|快要|尚待|有待|只剩(?:一步|一线)|(?:的)?(?:计划|念头|设想|尝试|企图|意图|预案|申请|请求|提议|命令|行动)(?:最终|最后)?(?:被)?(?:否决|驳回|拒绝|取消|阻止|打断|搁置|失败)?|(?:最终|最后)失败|未遂|被(?:否决|驳回|拒绝|取消|阻止|打断|搁置))/u.test(compact)
  ) {
    return true;
  }
  // A destination may legitimately be named “殿前/门前”. Free-form state and
  // Hook progress values, however, cannot end in a temporal “before” frame.
  return !(kind === "character" && field === "data.currentLocation")
    && /(?:告终|完成|完毕|裂开|打开|解开|推进|抵达|进入|升至|提升|达到)?(?:前|之前|以前|前夕)$/u.test(compact);
}

/**
 * Reject a later frame that cancels the apparent assertion. This is applied
 * both to model-controlled values and to the prose remaining after an
 * unset/archive evidence match, so the canonical write reflects the final
 * state of the cited span rather than an intermediate event.
 */
function isAtomicAssertionValue(
  text: string,
  kind?: CodexEntry["kind"],
  field?: string,
): boolean {
  const compact = normalizeEvidenceText(text);
  if (compact.length === 0) return false;
  if (kind === "character" && field === "data.currentLocation") {
    return isAtomicLocationValue(compact);
  }
  // These Codex fields are contract-level free strings. Their field-specific
  // relation checks bind the whole assertion; do not scan ordinary lexical
  // uses of connector characters inside the claimed value (`术后`, `战后`,
  // `王后`, `三年后`) as if they were a second proposition.
  if (kind === "character" && field === "data.currentState") {
    return isAtomicCharacterStateValue(compact);
  }
  if (kind === "character" && field === "data.growthArc.currentStage") {
    const stage = compact.replace(/(?:并肩|并州)/gu, "");
    return Array.from(compact).length <= 48
      && !/(?:并|且|却|但|然而|反而|不过|只是|实则|其实|随后|随即|继而|然后|转而|接着|后来|结果|最终|于是|从而|乃至|以至|再度|立即|立刻|当即|马上|很快|片刻|不久|顷刻|瞬间)/u.test(stage);
  }
  if (kind === "character" && field === "data.knownInfo") {
    return Array.from(compact).length <= 48;
  }
  // Connector characters may lead proper nouns (`并州`, `后山`) but a
  // connector appearing after an already-established value starts another
  // proposition. Positional detection avoids a suffix-based “looks like a
  // place” escape hatch: `皇城并返回后山` is still composite and rejected.
  const lexicalNeutral = compact.replace(/(?:并州|并肩|却月|后山|皇后|背后)/gu, "");
  if (/(?:并|且|却|但|又|后|然而|反而|不过|只是|实则|其实|原来|随后|随即|继而|然后|转眼|旋即|接着|后来|结果|最终|于是|从而|乃至|以至|再度|立即|立刻|当即|马上|很快|片刻|不久|顷刻|瞬间)/u.test(lexicalNeutral)) {
    return false;
  }
  if (kind === "hook") {
    return Array.from(compact).length <= 80
      && !/(?:重启|重开|重新开启|恢复原状|宣告无效)$/u.test(compact)
      && (!/(?:告终|完成|兑现|解决)/u.test(compact)
        || /(?:告终|完成|兑现|解决)$/u.test(compact));
  }
  return true;
}

function isAtomicCharacterStateValue(compact: string): boolean {
  if (Array.from(compact).length > 40) return false;
  // currentState is also a contract-level free string. Reject a compact span
  // only when it contains both an adverse transition and its recovery/counter
  // transition; otherwise the relation matcher still has to bind the exact
  // value to a direct target-led assertion. This admits explicit truths such
  // as `左臂麻木` without accepting `受伤痊愈` as the final state.
  const hasAdverseTransition = /(?:受伤|负伤|裂开|流血|骨折|中毒|失明|虚弱|疲惫|昏迷|死亡|死去|陷入)/u.test(compact);
  const hasRecoveryTransition = /(?:苏醒|醒来|恢复|康复|痊愈|治愈|复活|摆脱)/u.test(compact);
  return !(hasAdverseTransition && hasRecoveryTransition);
}

function knownInfoClaimSupportsAcquisition(
  compactValue: string,
  targetIdentities: readonly string[],
  entries: readonly CodexEntry[],
): boolean {
  if (!/(?:忘记|忘了|遗忘|不再记得|不记得|不知|未知)/u.test(compactValue)) {
    return true;
  }
  const targets = new Set(targetIdentities);
  // A memory-loss predicate is valid learned content only when the value
  // explicitly starts with a different, uniquely canonical character subject
  // (`王五已经忘记密道`). An elided subject (`密道已忘记一半`) is ambiguous with
  // the target losing the knowledge and therefore cannot become AUTO truth.
  return entries.some((entry) =>
    entry.kind === "character"
    && [entry.name, ...entry.aliases].some((identity) => {
      const normalized = normalizeEvidenceText(identity);
      if (normalized.length === 0 || targets.has(normalized)) return false;
      const resolution = resolveReconcilerCodexTarget(entries, {
        kind: "character",
        name: identity,
      });
      return resolution.status === "resolved"
        && resolution.entryId === entry.id
        && compactValue.startsWith(normalized);
    })
  );
}

function clauseHasDirectTellEvidence(
  compactClause: string,
  targetIdentities: readonly string[],
  compactValue: string,
  candidate: Readonly<Record<string, unknown>>,
  entries: readonly CodexEntry[],
): boolean {
  const targets = [...new Set(targetIdentities)]
    .filter((identity) => identity.length > 0)
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp)
    .join("|");
  if (targets.length === 0) return false;

  const rawSource = candidate.source;
  if (typeof rawSource !== "string" || rawSource.trim().length === 0) return false;
  const sourceResolution = resolveReconcilerCodexTarget(entries, {
    kind: "character",
    name: rawSource,
  });
  if (sourceResolution.status !== "resolved") return false;

  const source = normalizeEvidenceText(rawSource);
  const normalizedTargets = targetIdentities.map(normalizeEvidenceText).filter(Boolean);
  if (
    source.length === 0
    || normalizedTargets.includes(source)
    || !/^[\p{L}\p{N}]{1,32}$/u.test(source)
  ) {
    return false;
  }

  // The extractor supplies a structured source. Requiring that uniquely
  // resolved identity to open the clause makes this a direct
  // source→tell→target assertion. Nested/prevented speech cannot manufacture
  // a speaker by choosing an arbitrary prose prefix.
  const learned = escapeRegExp(compactValue);
  return new RegExp(
    `^${escapeRegExp(source)}(?:(?:告诉|告知|通知|提醒)(?:${targets})(?:说|说道|提到|透露|说明)?|(?:对|向)(?:${targets})(?:说|说道|提到|透露|说明)|(?:told|informed)(?:${targets})(?:that)?)${learned}(?:了)?$`,
    "iu",
  ).test(compactClause);
}

function isAtomicLocationValue(compact: string): boolean {
  if (
    Array.from(compact).length > 24
    || !/^[\p{L}\p{N}]+$/u.test(compact)
    || !/(?:州|城|镇|村|县|郡|国|京|境|域|山|谷|原|林|坡|岸|岛|洲|河|湖|海|府|殿|宫|门|关|营|寨|庄|港|站|院|屋|室|房|楼|阁|塔|巷|街|路|桥|台|园|场|洞|窟|寺|观|家|店|馆|地|处|内|外)$/u.test(compact)
  ) {
    return false;
  }
  const lexicalNeutral = compact.replace(/(?:并州|却月|后山|皇后)/gu, "");
  return !/(?:并|且|却|但|又|后|立即|当即|马上|很快|随后|随即|继而|然后|转眼|旋即|接着|后来|结果|最终|进入|离开|离去|返回|回到|抵达|到达|前往|来到|走进|走出|踏进|退出|撤离|逃离|赶往|迁往|转移|移动|身在|位于|留在|驻扎|落脚|出发|启程|路过|经过|重返)/u.test(lexicalNeutral);
}

function isClosedMutationEvidenceRemainder(
  matched: string,
  remainder: string,
  mode: "archive" | "unset",
): boolean {
  const compactMatch = normalizeEvidenceText(matched);
  const compact = normalizeEvidenceText(remainder);
  if (mode === "archive") {
    if (/^(?:了|告终)?$/u.test(compact)) return true;
    if (
      /(?:死亡|死去|身亡|dead|died)/iu.test(compactMatch)
      && /^后(?:灵魂|魂魄|尸身|遗体)(?:离开躯体|离体|消散|倒下|被安葬)$/u.test(compact)
    ) {
      return true;
    }
    return /(?:永久|permanent)/iu.test(compactMatch)
      && compact.length > 0
      && Array.from(compact).length <= 24
      && isAtomicAssertionValue(compact)
      && !/(?:返回|回到|恢复|复活|苏醒|重返|重开|开启|撤销|取消)/u.test(compact);
  }
  if (/^(?:了)?$/u.test(compact)) return true;
  if (/(?:失去|lost|removed|cleared|unset)/iu.test(compactMatch)) {
    return /^(?:了)?(?:落脚处|住处|居所|位置|所在|踪迹|联系|资格|能力|记忆|意识|视力|听力|身份|姓名|称号)(?:后(?:离开|退出|远离).{1,16})?$/u.test(compact);
  }
  if (/(?:不再|nolonger)/iu.test(compactMatch)) {
    return /^(?:身在|位于|留在|驻扎于|拥有|持有|记得|知道).{1,24}$/u.test(compact)
      && isAtomicAssertionValue(compact);
  }
  // `消失/移除/清除` is complete only when the match consumes the assertion.
  return false;
}

function targetBeginsEvidenceClause(
  clause: string,
  targetIdentities: readonly string[],
): boolean {
  const compactClause = normalizeEvidenceText(clause);
  return targetIdentities.some((identity) => {
    const compactIdentity = normalizeEvidenceText(identity);
    return compactIdentity.length > 0 && compactClause.startsWith(compactIdentity);
  });
}

function normalizedLeadingTargetTails(
  clause: string,
  targetIdentities: readonly string[],
): string[] {
  const compactClause = normalizeEvidenceText(clause);
  const tails = targetIdentities.flatMap((rawIdentity) => {
    const identity = normalizeEvidenceText(rawIdentity);
    return identity.length > 0 && compactClause.startsWith(identity)
      ? [compactClause.slice(identity.length)]
      : [];
  });
  return [...new Set(tails)];
}

function evidenceClauses(quote: string): string[] {
  return quote
    .split(/[，,；;：:。！？!?]|\.+|…+|—+|–+/u)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0);
}

function quoteSupportsIdentity(quote: string, identity: string): boolean {
  const normalizedIdentity = identity.normalize("NFKC").toLocaleLowerCase().trim();
  const compactIdentity = normalizeEvidenceText(normalizedIdentity);
  if (compactIdentity.length === 0) return false;
  if (Array.from(compactIdentity).length > 1) {
    return quoteSupportsValue(quote, normalizedIdentity);
  }
  const escaped = escapeRegExp(normalizedIdentity);
  return new RegExp(
    `(?:^|[\\s\\p{P}\\p{S}])${escaped}(?:$|[\\s\\p{P}\\p{S}])`,
    "iu",
  ).test(quote.normalize("NFKC"));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function quoteSupportsValue(quote: string, value: unknown): boolean {
  if (typeof value === "number") {
    const normalized = normalizeEvidenceText(quote);
    const arabic = new RegExp(`(^|\\D)${String(value)}(\\D|$)`, "u");
    return arabic.test(normalized)
      || (value >= 0 && value <= 10 && normalized.includes(`${CHINESE_NUMERALS[value]}级`));
  }
  if (typeof value === "boolean") {
    // No generic boolean phrase is specific enough to bind an arbitrary field.
    return false;
  }
  if (typeof value !== "string") {
    const leaves = scalarLeaves(value);
    return leaves.length > 0 && leaves.every((leaf) => quoteSupportsValue(quote, leaf));
  }
  const haystack = normalizeEvidenceText(quote);
  const needle = normalizeEvidenceText(value);
  if (needle.length === 0) return false;
  return haystack.includes(needle);
}

const CHINESE_NUMERALS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"] as const;

function normalizeEvidenceText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");
}

function scalarLeaves(value: unknown): Array<string | number | boolean> {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return [value];
  }
  if (Array.isArray(value)) return value.flatMap(scalarLeaves);
  if (isRecord(value)) return Object.values(value).flatMap(scalarLeaves);
  return [];
}

function scalarKey(value: string | number | boolean): string {
  return typeof value === "string"
    ? `s:${normalizeCodexEntityName(value)}`
    : `${typeof value}:${String(value)}`;
}

function readField(entry: CodexEntry, field: string): unknown {
  let current: unknown = entry;
  for (const segment of field.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function stableCreateId(kind: "character" | "hook", name: string): string {
  const digest = createHash("sha256")
    .update(`${kind}\u0000${normalizeCodexEntityName(name)}`)
    .digest("hex")
    .slice(0, 16);
  return `codex:${kind}:reconciler-${digest}`;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function rawEvidenceRefs(raw: unknown): string[] {
  if (!isRecord(raw) || !isRecord(raw.evidence) || !Array.isArray(raw.evidence.refs)) return [];
  return raw.evidence.refs.filter((ref): ref is string => typeof ref === "string");
}

function rawTarget(raw: unknown): { target?: string; kind?: CodexEntry["kind"] } {
  if (!isRecord(raw)) return {};
  const target = typeof raw.target === "string" && raw.target.length > 0 ? raw.target : undefined;
  const kind = typeof raw.kind === "string" && [
    "character", "hook", "secret", "world_rule", "cheat", "glossary",
  ].includes(raw.kind)
    ? raw.kind as CodexEntry["kind"]
    : undefined;
  return { ...(target ? { target } : {}), ...(kind ? { kind } : {}) };
}

function intentKind(intent: EmittedIntent): CodexEntry["kind"] {
  return intent.action === "create" ? intent.entry.kind : intent.kind;
}

function intentField(intent: EmittedIntent): string | undefined {
  if (intent.action === "update") return intent.patch.ops[0]?.field;
  return intent.action;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
