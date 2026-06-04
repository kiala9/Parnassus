import type { Decision, RuntimeStateDelta, TemporalFact } from "@muses/writing-contracts";

export interface RecordDecisionArgs {
  text: string;
  kind: "narrative" | "process";
  rationale?: string;
  fact?: { subject: string; predicate: string; object: string };
  supersedes?: string;
}

export interface BuildDecisionDeltaContext {
  decisionId: string;
  factId: string;
  decidedAtChapter: number;
  sessionId: string;
  turnIndex?: number;
  createdAt: string; // ISO 8601
  /** the prior decision being superseded, if any — used to expire its fact. */
  supersededDecision?: Decision;
}

export interface BuiltDecisionDelta {
  decision: Decision;
  delta: RuntimeStateDelta;
}

/**
 * Pure: turn recordDecision tool args into a Decision + the RuntimeStateDelta
 * that persists it. Narrative decisions WITH a fact triple project an authored
 * TemporalFact (so PM-2/3/4 honour them); process decisions (or narrative
 * without a triple) live only in the decisions bucket. A `supersedes` ref flips
 * the old decision to "superseded" and expires its projected fact (if any).
 */
export function buildDecisionDelta(
  args: RecordDecisionArgs,
  ctx: BuildDecisionDeltaContext,
): BuiltDecisionDelta {
  const projects = args.kind === "narrative" && !!args.fact;

  const decision: Decision = {
    id: ctx.decisionId,
    text: args.text,
    kind: args.kind,
    status: "active",
    decidedAtChapter: ctx.decidedAtChapter,
    sessionId: ctx.sessionId,
    createdAt: ctx.createdAt,
    ...(args.rationale ? { rationale: args.rationale } : {}),
    ...(args.supersedes ? { supersedes: args.supersedes } : {}),
    ...(ctx.turnIndex !== undefined ? { turnIndex: ctx.turnIndex } : {}),
    ...(projects ? { projectedFactId: ctx.factId } : {}),
  };

  const delta: RuntimeStateDelta = {
    chapter: ctx.decidedAtChapter,
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
    decisionOps: {
      upsert: [decision],
      setStatus: args.supersedes ? [{ id: args.supersedes, status: "superseded" }] : [],
    },
  };

  const expireOld = ctx.supersededDecision?.projectedFactId
    ? [{ id: ctx.supersededDecision.projectedFactId, until: ctx.decidedAtChapter }]
    : [];

  if (projects && args.fact) {
    const projectedFact: TemporalFact = {
      id: ctx.factId,
      subject: args.fact.subject,
      predicate: args.fact.predicate,
      object: args.fact.object,
      validFrom: ctx.decidedAtChapter,
      validUntil: null,
      sourceChapter: ctx.decidedAtChapter,
      provenance: "authored",
      confidence: 1,
      status: "canonical",
    };
    delta.temporalFactOps = { upsert: [projectedFact], retract: [], expire: expireOld };
  } else if (expireOld.length > 0) {
    delta.temporalFactOps = { upsert: [], retract: [], expire: expireOld };
  }

  return { decision, delta };
}
