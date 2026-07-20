/**
 * Continuity gate helpers (p7-2-ad Ship 3) — pure assembly + cache builders.
 *
 * The Pipeline gate (pipeline.ts) uses these to build the bounded auditor packet
 * (spec §9) and to record durable cache entries (spec §11). Kept pure so they
 * are unit-testable without a pipeline/runtime.
 */

import {
  continuityBlockingIssues,
  isContinuitySettled,
  type ContinuityAuditCacheEntry,
  type ContinuityAuditFailureClass,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type ContinuityAuditorInput,
  type ContinuityModelTrace,
  type CodexEntry,
  type ContinuityPreflightSignal,
  type Hook,
  type RuntimeState,
  type StoryConflictWarning,
} from "@muses/writing-contracts";
import { isCodexRevealed } from "../codex/codex-select.js";
import { renderCodexBookRules } from "../codex/codex-render.js";
import { genId, nowIso } from "../util/id.js";
import { resolveChars, resolveHooks, resolveSummaries, type NarrativeReadModel } from "../memory/read-model.js";

/**
 * Thrown by the continuity auditor's parser so the gate can record a
 * fail-closed cache entry with the right failureClass (spec §8). Lives in core
 * (not agents) so the gate — which catches it — can read `.failureClass`
 * without core depending on agents. The agent re-exports it.
 */
export class ContinuityAuditError extends Error {
  readonly failureClass: ContinuityAuditFailureClass;
  constructor(failureClass: ContinuityAuditFailureClass, message: string) {
    super(message);
    this.name = "ContinuityAuditError";
    this.failureClass = failureClass;
  }
}

/** Minimal, decoupled projection of a deterministic preflight signal (§11). */
export function projectPreflightSignal(
  w: StoryConflictWarning,
): ContinuityPreflightSignal {
  return {
    id: w.id,
    kind: w.kind,
    severity: w.severity,
    subject: w.subject,
    predicateFamily: w.predicateFamily,
    chapters: [...w.chapters],
    ...(w.explanation ? { explanation: w.explanation } : {}),
  };
}

/**
 * Render a compact bounded truth slice for the auditor (characters/hooks/facts).
 * `?? []` tolerates pre-p7-2-ad truth.json hydrated via the raw
 * `JSON.parse() as RuntimeState` cast (no Zod default) — same landmine class the
 * apply-delta carry-forward guards against; without it an existing book's first
 * due gate would throw before runContinuityGate's fail-closed try, deadlocking.
 */
export function renderTruthExcerpt(
  state: RuntimeState,
  range: { from: number; to: number },
  readModel?: NarrativeReadModel,
): string {
  const lines: string[] = [];
  const characters = resolveChars(readModel, state);
  if (characters.length > 0) {
    lines.push(
      `角色：${characters
        .map((c) => (c.tags && c.tags.length > 0 ? `${c.name}[${c.tags.join("/")}]` : c.name))
        .join("、")}`,
    );
  }
  const activeHooks = resolveHooks(readModel, state).filter(
    (h: Hook) => h.status !== "resolved" && h.status !== "deferred",
  );
  if (activeHooks.length > 0) {
    lines.push(`活跃伏笔：${activeHooks.map((h) => `${h.id}=${h.status}`).join(", ")}`);
  }
  // Recent canonical facts that overlap or precede the window (long-range memory).
  // Each fact carries its evidenceQuote (truncated) — the bare triple loses
  // source nuance the auditor needs to cross-examine (遗老 incident: the
  // triple said 遗老 while the quote said 遗老们, and the dropped 们 turned an
  // entity-aliasing slip into an unfixable direct_contradiction block).
  const facts = (state.temporalFacts ?? [])
    .filter((f) => f.sourceChapter <= range.to)
    .slice(-24)
    .map((f) => {
      const triple = `第${f.sourceChapter}章 ${f.subject} ${f.predicate} ${f.object}`;
      const quote = f.evidenceQuote?.trim();
      if (!quote) return triple;
      const clipped = quote.length > 60 ? `${quote.slice(0, 60)}…` : quote;
      return `${triple}（原文：${clipped}）`;
    });
  if (facts.length > 0) {
    lines.push(`近期事实：`);
    for (const f of facts) lines.push(`- ${f}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(无)";
}

/**
 * Assemble the bounded auditor packet. `recalledFacts` are computed by the
 * caller (attention recall) and injected so this stays pure + decoupled from
 * the retrieval layer.
 */
export function buildContinuityAuditorInput(
  state: RuntimeState,
  chapterRange: { from: number; to: number },
  opts: {
    readonly preflightWarnings: ReadonlyArray<StoryConflictWarning>;
    readonly recalledFacts: ReadonlyArray<{ readonly chapter: number; readonly text: string }>;
    /**
     * Canonical Codex entries. Book rules are read from the world_rule entry
     * here rather than from `state.bookBible.bookRules`; omitting them yields an
     * empty rules block rather than silently falling back to the legacy prose.
     */
    readonly codex?: readonly CodexEntry[];
  },
  readModel?: NarrativeReadModel,
): ContinuityAuditorInput {
  const summaries = resolveSummaries(readModel, state)
    .filter((s) => s.chapter >= chapterRange.from && s.chapter <= chapterRange.to)
    .map((s) =>
      // Forward consolidation provenance so the auditor renders a range, not a
      // single chapter (else a 10-chapter volume summary reads as one chapter →
      // false timeline_drift). Plain chapter entries stay `{ chapter, text }`.
      s.kind === "consolidated"
        ? {
            chapter: s.chapter,
            text: s.events,
            kind: s.kind,
            ...(s.coversRange ? { coversRange: s.coversRange } : {}),
          }
        : { chapter: s.chapter, text: s.events },
    );

  const priorUnresolvedIssues: ContinuityAuditIssue[] = (state.continuityAuditReviews ?? [])
    .filter((r) => !isContinuitySettled(r))
    .flatMap((r) => continuityBlockingIssues(r) as ContinuityAuditIssue[]);

  return {
    chapterRange,
    summaries,
    truthExcerpt: renderTruthExcerpt(state, chapterRange, readModel),
    recalledFacts: [...opts.recalledFacts],
    // Revealed as of the last chapter in the audited window — that is what a
    // reader reaching the end of this range is allowed to know.
    bookRules: renderCodexBookRules(
      (opts.codex ?? []).filter(
        (e) => e.status !== "archived" && isCodexRevealed(e, chapterRange.to),
      ),
    ),
    priorUnresolvedIssues,
  };
}

/** Cache entry for a valid review (spec §11) — preserves preflight signals. */
export function buildValidContinuityCacheEntry(
  review: ContinuityAuditReview,
  preflightWarnings: ReadonlyArray<StoryConflictWarning>,
  cacheId?: string,
): ContinuityAuditCacheEntry {
  return {
    cacheId: cacheId ?? genId("cac"),
    reviewId: review.reviewId,
    chapterRange: review.chapterRange,
    outcome: "valid",
    modelTrace: review.modelTrace,
    preflightSignals: preflightWarnings.map(projectPreflightSignal),
    curatorParseStatus: "unparsed",
    proposalIds: [],
    createdAt: nowIso(),
  };
}

/** Cache entry for a fail-closed or skip-once run (spec §8). */
export function buildClosedContinuityCacheEntry(args: {
  readonly cacheId?: string;
  readonly chapterRange: { from: number; to: number };
  readonly outcome: "failed" | "skipped";
  readonly failureClass: ContinuityAuditFailureClass;
  readonly reason?: string;
  readonly modelTrace?: ContinuityModelTrace;
}): ContinuityAuditCacheEntry {
  return {
    cacheId: args.cacheId ?? genId("cac"),
    chapterRange: args.chapterRange,
    outcome: args.outcome,
    failureClass: args.failureClass,
    ...(args.reason !== undefined ? { reason: args.reason } : {}),
    ...(args.modelTrace !== undefined ? { modelTrace: args.modelTrace } : {}),
    preflightSignals: [],
    curatorParseStatus: "unparsed",
    proposalIds: [],
    createdAt: nowIso(),
  };
}
