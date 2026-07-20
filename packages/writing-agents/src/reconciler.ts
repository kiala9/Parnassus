/**
 * ReconcilerAgent — produces StatePatchProposal (not applied state).
 *
 * Reads the Extractor candidate pool + current RuntimeState. Returns
 * a delta + rationale wrapped in StatePatchProposal. The Pipeline does
 * NOT apply this automatically — user must `approve()`.
 */

import {
  type AgentName,
  type RuntimeState,
  type RuntimeStateDelta,
  type StatePatchProposal,
  computeRiskBrief,
  RuntimeStateDeltaSchema,
  StatePatchProposalSchema,
} from "@muses/writing-contracts";
import {
  attendNarrative,
  buildReconcilerCodexEmission,
  consistencyPreflight,
  generateDiffView,
  genId,
  nowIso,
  stripCodexOwnedRuntimeDelta,
  type CodexStore,
  resolveChars,
  resolveHooks,
  resolveSecrets,
  resolveSummaries,
  type NarrativeReadModel,
} from "@muses/writing-core";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";
import type { ExtractorOutput } from "./extractor.js";

export interface ReconcilerInput {
  readonly chapterNumber: number;
  readonly candidates: ExtractorOutput;
  readonly currentTruth: RuntimeState;
  readonly codexStore?: CodexStore;
  readonly readModel?: NarrativeReadModel;
  /** Host-owned SHA-256 of the exact prose currently under reconciliation. */
  readonly trustedEvidenceSourceHash?: string;
}

/**
 * P7-2 Ship 3b: at/below this many temporalFacts the reconciler prompt keeps
 * dumping the full currentTruth JSON (small-book behaviour, byte-identical to
 * pre-3b). At or above it, the dump is replaced by a bounded attention packet.
 */
const LARGE_LEDGER_FACT_THRESHOLD = 50;
/** Max facts the large-ledger attention packet may echo into the prompt. */
const PACKET_FACT_CAP = 40;

export class ReconcilerAgent extends BaseAgent<
  ReconcilerInput,
  StatePatchProposal
> {
  override readonly name: AgentName = "reconciler";

  /**
   * Codex-only boundary, checked BEFORE the prompt is built so a store-less run
   * is refused without ever reaching the model. Re-checked at parse time as
   * defence in depth. The old fallback silently emitted a full legacy runtime
   * delta (character/hook/secret included) instead of a Codex emission, which is
   * the dual-source fork this retirement removes.
   */
  private requireCodexStore(input: ReconcilerInput): NonNullable<ReconcilerInput["codexStore"]> {
    if (!input.codexStore) {
      throw new Error(
        "ReconcilerAgent: codexStore is required; refusing to emit a legacy runtime delta",
      );
    }
    return input.codexStore;
  }

  protected override buildUserMessage(input: ReconcilerInput): string {
    const codexStore = this.requireCodexStore(input);
    const lines = [
      `请对账第 ${input.chapterNumber} 章的事实候选与当前 truth files，产出一份 StatePatchProposal。`,
      ``,
      `严格按 prompt 指定的 JSON 格式输出。**你不读章节正文，只读下面的候选池 + 当前 truth。**`,
      ``,
      `## 候选池（Extractor 产出）`,
      "```json",
      JSON.stringify(input.candidates, null, 2),
      "```",
      ``,
      `## 当前 truth 摘要`,
      `- 当前章号：${input.currentTruth.worldClock.currentChapter}`,
      `- 角色数：${resolveChars(input.readModel, input.currentTruth).length}`,
      `- 活跃伏笔：${resolveHooks(input.readModel, input.currentTruth).filter((h) => h.status !== "resolved" && h.status !== "deferred").length}`,
      `- 已有摘要数：${resolveSummaries(input.readModel, input.currentTruth).length}`,
      ``,
    ];

    lines.push(
      `## Canonical Codex 目标（只按 name / aliases 引用，不要抄写 id/version）`,
      "```json",
      JSON.stringify(buildReconcilerCodexTargetSnapshot(codexStore), null, 2),
      "```",
      ``,
    );

    // P7-2 Ship 3b: for SMALL ledgers the full-JSON dump stays byte-for-byte
    // (existing reconciler behaviour/tests unchanged). For LARGE ledgers it
    // balloons the prompt, so we swap it for a bounded attention packet —
    // facts recalled per chapter-involved subject (capped) + a compact
    // characters/hooks/secrets listing — instead of the whole state tree.
    const temporalFacts = input.currentTruth.temporalFacts ?? [];
    if (temporalFacts.length < LARGE_LEDGER_FACT_THRESHOLD) {
      lines.push(
        `## 当前 truth 完整内容`,
        "```json",
        JSON.stringify(promptTruthSnapshot(input), null, 2),
        "```",
      );
    } else {
      lines.push(...buildAttentionPacket(input));
    }

    return lines.join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ReconcilerInput,
    ctx: AgentContext,
  ): StatePatchProposal {
    const parsed = extractJsonObject(raw) as {
      chapter?: unknown;
      delta?: unknown;
      codexMutations?: unknown;
      rationale?: unknown;
    };
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("ReconcilerAgent: response is not a JSON object");
    }
    // Defense-in-depth: prompt enumerates the legal enum values, but LLMs
    // still occasionally emit synonyms ("supporting", "active", "long-term").
    // Coerce to safe defaults before schema validation so a single bad enum
    // doesn't kill the entire reconcile phase. All coercions are logged into
    // `rationale` so the user can audit what the LLM tried to say.
    const coerceWarnings: string[] = [];
    coerceDeltaEnums(parsed.delta, coerceWarnings);

    const deltaResult = RuntimeStateDeltaSchema.safeParse(parsed.delta);
    if (!deltaResult.success) {
      throw new Error(
        `ReconcilerAgent: delta failed schema validation — ${deltaResult.error.message}`,
      );
    }
    const delta: RuntimeStateDelta = deltaResult.data;
    const existingUpsertCount = delta.temporalFactOps?.upsert.length ?? 0;
    const liftedDelta = liftTemporalFactCandidates(
      delta,
      input.candidates.temporalFacts,
      input.chapterNumber,
    );
    const liftedNewFacts = (liftedDelta.temporalFactOps?.upsert ?? []).slice(existingUpsertCount);
    const preflight = consistencyPreflight(
      liftedNewFacts,
      input.currentTruth,
      input.chapterNumber,
    );
    const enrichedDelta = markConflictingLiftedFacts(
      liftedDelta,
      preflight.conflictingNewFactIds,
    );
    const generatedAt = nowIso();
    // Defence in depth — the primary gate is in buildUserMessage, before the
    // model is ever called.
    const codexStore = this.requireCodexStore(input);
    const codexEmission = buildReconcilerCodexEmission({
      rawDrafts: parsed.codexMutations,
      entries: codexStore.list(),
      candidatePool: input.candidates as unknown as Readonly<Record<string, unknown>>,
      ...(input.candidates.evidenceCatalog
        ? { evidenceCatalog: input.candidates.evidenceCatalog }
        : {}),
      ...(input.trustedEvidenceSourceHash !== undefined
        ? { expectedEvidenceSourceHash: input.trustedEvidenceSourceHash }
        : {}),
      legacyRuntimeDelta: enrichedDelta,
      sourceChapter: input.chapterNumber,
      bookId: ctx.bookId,
      createdAt: generatedAt,
      generatedBy: { agent: this.name, model: ctx.route.model },
    });
    // Unconditional: characterOps / hookOps / secretOps are all Codex-owned, so
    // every proposal this agent emits is Codex-native. Approve asserts their
    // absence rather than translating them.
    const runtimeDelta = stripCodexOwnedRuntimeDelta(enrichedDelta);
    const baseRationale = typeof parsed.rationale === "string"
      ? parsed.rationale
      : "(no rationale supplied)";
    const rationale = coerceWarnings.length > 0
      ? `[reconciler coerced ${coerceWarnings.length} invalid enum value(s) before applying]\n${coerceWarnings.map((w) => `- ${w}`).join("\n")}\n\n${baseRationale}`
      : baseRationale;

    const diffView = generateDiffView(input.currentTruth, runtimeDelta);

    return StatePatchProposalSchema.parse({
      proposalId: genId("prop"),
      generatedAt,
      generatedBy: {
        agent: this.name,
        agentVersion: "0.0.1",
        promptVersion: this.promptVersion,
        model: ctx.route.model,
        provider: ctx.route.provider,
      },
      chapter: input.chapterNumber,
      jsonDelta: runtimeDelta,
      diffView,
      rationale,
      // Empty by default; Pipeline.reconcile() rewrites this after computing
      // the cross-version drift against the current state.
      crossVersionWarnings: [],
      storyConflictWarnings: preflight.warnings,
      // P7-2 Ship 3a: one-glance risk rollup derived from the same warnings.
      riskBrief: computeRiskBrief(preflight.warnings),
      codexEmission,
      decision: "pending",
    });
  }
}

function buildReconcilerCodexTargetSnapshot(store: CodexStore): unknown[] {
  return store
    .list()
    .filter((entry) => entry.status !== "archived")
    .map((entry) => {
      if (entry.kind === "character") {
        return {
          kind: entry.kind,
          name: entry.name,
          aliases: entry.aliases,
          currentLocation: entry.data.currentLocation,
          currentState: entry.data.currentState,
          knownInfo: entry.data.knownInfo,
          growthArc: entry.data.growthArc,
        };
      }
      if (entry.kind === "hook") {
        return {
          kind: entry.kind,
          name: entry.name,
          aliases: entry.aliases,
          description: entry.data.description,
          hookStatus: entry.data.hookStatus,
          lastAdvancedChapter: entry.data.lastAdvancedChapter,
          notes: entry.data.notes,
        };
      }
      if (entry.kind === "cheat") {
        return {
          kind: entry.kind,
          name: entry.name,
          aliases: entry.aliases,
          maxLevel: entry.data.maxLevel,
          currentLevel: entry.data.currentLevel,
          progress: entry.data.progress,
        };
      }
      return { kind: entry.kind, name: entry.name, aliases: entry.aliases };
    });
}

/**
 * P7-2 Ship 3a rollup — implementation moved to @muses/writing-contracts
 * (Component 5 v4) so the pipeline's 小CA re-check produces the identical
 * verdict. Re-exported here for existing consumers.
 */
export { computeRiskBrief } from "@muses/writing-contracts";


/**
 * P7-2 Ship 3b: build the bounded large-ledger packet that replaces the full
 * currentTruth JSON dump. Recalls live facts per chapter-involved subject via
 * the PM-2 attention sidecar (spoiler-safe `live_only`), caps the total at
 * PACKET_FACT_CAP, and appends compact characters / hooks / secrets listings so
 * the reconciler still sees the entity scaffolding without the whole state tree.
 * Returns the lines to splice into the user message.
 */

function promptTruthSnapshot(input: ReconcilerInput): RuntimeState {
  if (!input.readModel) return input.currentTruth;
  return {
    ...input.currentTruth,
    characters: resolveChars(input.readModel, input.currentTruth),
    hooks: resolveHooks(input.readModel, input.currentTruth),
    secrets: resolveSecrets(input.readModel, input.currentTruth),
    summaries: resolveSummaries(input.readModel, input.currentTruth),
  };
}

export function buildAttentionPacket(input: ReconcilerInput): string[] {
  const state = input.currentTruth;
  const temporalFacts = state.temporalFacts ?? [];
  const characters = resolveChars(input.readModel, state);
  const hooks = resolveHooks(input.readModel, state);
  const secrets = resolveSecrets(input.readModel, state);
  const attentionState: RuntimeState = { ...state, temporalFacts, characters, hooks, secrets };
  const atChapter = input.chapterNumber;

  // Subjects this chapter actually touches, from the extractor candidates.
  const subjects = [
    ...new Set(
      (input.candidates.temporalFacts ?? [])
        .map((c) => c.subject)
        .filter((s): s is string => typeof s === "string" && s.length > 0),
    ),
  ];

  // Recall live facts per subject, dedup by id, cap the total.
  // NOTE[P7-2-DEFER]: the 40-fact cap preserves current attention ordering;
  // smarter ordering is deferred.
  const seen = new Set<string>();
  const packetFacts: { subject: string; predicate: string; object: string; validFrom: number; validUntil: number | null; status: string }[] = [];
  for (const subject of subjects) {
    if (packetFacts.length >= PACKET_FACT_CAP) break;
    const recalled = attendNarrative(
      {
        subject,
        purpose: "context_compile",
        temporalScope: "live_only",
        atChapter,
        limit: PACKET_FACT_CAP,
      },
      attentionState,
      undefined,
      input.readModel,
    );
    for (const token of recalled) {
      if (packetFacts.length >= PACKET_FACT_CAP) break;
      const f = token.fact;
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      packetFacts.push({
        subject: f.subject,
        predicate: f.predicate,
        object: f.object,
        validFrom: f.validFrom,
        validUntil: f.validUntil,
        status: f.status,
      });
    }
  }

  const lines: string[] = [
    `## 相关事实（大型 ledger：仅注入与本章候选相关的事实，非完整 JSON）`,
    `- ledger 共 ${temporalFacts.length} 条事实；下列为按注意力召回的至多 ${PACKET_FACT_CAP} 条`,
  ];
  if (packetFacts.length === 0) {
    lines.push(`- （本章候选未命中任何在场事实）`);
  } else {
    for (const f of packetFacts) {
      const validity = f.validUntil === null
        ? `第${f.validFrom}章起`
        : `第${f.validFrom}-${f.validUntil}章`;
      lines.push(`- ${f.subject}·${f.predicate}·${f.object}（${validity}，${f.status}）`);
    }
  }

  // Compact entity scaffolding (names + key state), far smaller than full JSON.
  lines.push(``, `## 角色（精简）`);
  for (const c of characters) {
    const loc = c.currentLocation ? `@${c.currentLocation}` : "";
    const st = c.currentState ? `：${c.currentState}` : "";
    lines.push(`- ${c.name}（${c.role}）${loc}${st}`);
  }

  const activeHooks = hooks.filter(
    (h) => h.status !== "resolved" && h.status !== "deferred",
  );
  lines.push(``, `## 活跃伏笔（精简）`);
  if (activeHooks.length === 0) {
    lines.push(`- （无）`);
  } else {
    for (const h of activeHooks) {
      lines.push(`- [${h.status}] ${h.description}`);
    }
  }

  const liveSecrets = secrets.filter((s) => s.status === "hidden");
  if (liveSecrets.length > 0) {
    lines.push(``, `## 未揭示秘密（精简，勿泄漏给读者）`);
    for (const s of liveSecrets) {
      lines.push(`- ${s.text}（第${s.revealChapter}章揭示）`);
    }
  }

  return lines;
}

/**
 * PM-1: lift the Extractor's raw S-P-O candidates into the reconciler delta
 * as temporalFactOps.upsert, stamping id / validFrom / sourceChapter /
 * provenance / confidence. LLM-emitted temporalFactOps (expire/retract for
 * superseded facts) are preserved; lifts are appended. Returns a new delta.
 */
export function liftTemporalFactCandidates(
  delta: RuntimeStateDelta,
  candidates: ExtractorOutput["temporalFacts"],
  chapter: number,
  conflictingCandidateIds: ReadonlySet<string> = new Set(),
): RuntimeStateDelta {
  // `!candidates` tolerates a replayed/legacy ReconcilerInput whose extractor
  // candidates predate PM-1 (no temporalFacts field) — never throw on `.length`.
  if (!candidates || candidates.length === 0) return delta;
  const ops = delta.temporalFactOps ?? { upsert: [], retract: [], expire: [] };
  const lifted = candidates.map((c) => {
    const id = genId("tf");
    return {
      id,
      subject: c.subject,
      predicate: c.predicate,
      object: c.object,
      validFrom: chapter,
      validUntil: null,
      sourceChapter: chapter,
      provenance: "extracted" as const,
      confidence: 0.8,
      status: conflictingCandidateIds.has(id) ? "candidate" as const : "canonical" as const,
      ...(c.evidenceQuote !== undefined ? { evidenceQuote: c.evidenceQuote } : {}),
    };
  });
  return {
    ...delta,
    temporalFactOps: { ...ops, upsert: [...ops.upsert, ...lifted] },
  };
}

function markConflictingLiftedFacts(
  delta: RuntimeStateDelta,
  conflictingNewFactIds: ReadonlySet<string>,
): RuntimeStateDelta {
  if (conflictingNewFactIds.size === 0 || !delta.temporalFactOps) return delta;
  return {
    ...delta,
    temporalFactOps: {
      ...delta.temporalFactOps,
      upsert: delta.temporalFactOps.upsert.map((fact) =>
        conflictingNewFactIds.has(fact.id)
          ? { ...fact, status: "candidate" as const }
          : fact,
      ),
    },
  };
}

// ─── Enum coercion (defense-in-depth) ─────────────────────────────────────
// These mirror the z.enum values in @muses/writing-contracts and the
// "字段枚举" section in prompts/zh/reconciler.md. Keep them in sync.

const VALID_ROLES = new Set([
  "protagonist",
  "antagonist",
  "ally",
  "minor",
  "mentioned",
]);
const DEFAULT_ROLE = "minor";

const VALID_HOOK_STATUSES = new Set([
  "planted",
  "progressing",
  "pressured",
  "near_payoff",
  "resolved",
  "deferred",
]);
const DEFAULT_HOOK_STATUS = "planted";

const VALID_PAYOFF_TIMINGS = new Set([
  "immediate",
  "near-term",
  "mid-arc",
  "slow-burn",
  "endgame",
]);
const DEFAULT_PAYOFF_TIMING = "mid-arc";

/**
 * Mutates `delta` in place: rewrite any out-of-enum `role`/`status`/
 * `payoffTiming` values to safe defaults, pushing a human-readable warning
 * line into `warnings` for each coercion. No-op when delta is well-formed.
 */
export function coerceDeltaEnums(delta: unknown, warnings: string[]): void {
  if (typeof delta !== "object" || delta === null) return;
  const d = delta as Record<string, unknown>;

  const charOps = d.characterOps as { upsert?: unknown } | undefined;
  if (charOps && Array.isArray(charOps.upsert)) {
    for (let i = 0; i < charOps.upsert.length; i++) {
      const c = charOps.upsert[i];
      if (typeof c === "object" && c !== null && "role" in c) {
        const obj = c as Record<string, unknown>;
        if (typeof obj.role !== "string" || !VALID_ROLES.has(obj.role)) {
          warnings.push(
            `characterOps.upsert[${i}].role: ${JSON.stringify(obj.role)} → "${DEFAULT_ROLE}"`,
          );
          obj.role = DEFAULT_ROLE;
        }
      }
    }
  }

  const hookOps = d.hookOps as { upsert?: unknown } | undefined;
  if (hookOps && Array.isArray(hookOps.upsert)) {
    for (let i = 0; i < hookOps.upsert.length; i++) {
      const h = hookOps.upsert[i];
      if (typeof h !== "object" || h === null) continue;
      const obj = h as Record<string, unknown>;
      if ("status" in obj) {
        if (typeof obj.status !== "string" || !VALID_HOOK_STATUSES.has(obj.status)) {
          warnings.push(
            `hookOps.upsert[${i}].status: ${JSON.stringify(obj.status)} → "${DEFAULT_HOOK_STATUS}"`,
          );
          obj.status = DEFAULT_HOOK_STATUS;
        }
      }
      if ("payoffTiming" in obj) {
        if (
          typeof obj.payoffTiming !== "string" ||
          !VALID_PAYOFF_TIMINGS.has(obj.payoffTiming)
        ) {
          warnings.push(
            `hookOps.upsert[${i}].payoffTiming: ${JSON.stringify(obj.payoffTiming)} → "${DEFAULT_PAYOFF_TIMING}"`,
          );
          obj.payoffTiming = DEFAULT_PAYOFF_TIMING;
        }
      }
    }
  }
}
