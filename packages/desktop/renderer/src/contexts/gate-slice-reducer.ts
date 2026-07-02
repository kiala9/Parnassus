/**
 * SP-D Phase 3 (6a) — per-runId gate-state reducer.
 *
 * The single-run `use-begin-chapter` reducer filters every event by
 * `s.runId === e.runId ? transform : s`, so events for any run other than the
 * one "current" run are silently dropped (luga F1/F2). ReviewBoard needs to
 * render + resolve gates for staged/completed runs that are NOT the current
 * run, so this module maintains a `Map<runId, RunGateSlice>` instead: every
 * gate-bearing event (all already runId-keyed) updates the entry for ITS
 * runId, creating a slice on first sight.
 *
 * This is ADDITIVE — it does not touch `use-begin-chapter` (which stays the
 * single-run full-state hook for the drawer/theatre). The gate broadcast
 * events already carry runId, so the store subscribes to the same events and
 * projects only the gate-relevant slice. Pure functions here; the React
 * provider (run-gate-store.tsx) wires subscriptions to these.
 */
import type { RiskBrief, StoryConflictWarning } from "@muses/writing-contracts";
import type { RendererEvents } from "../../../shared/ipc-contract";
import type { RunStatus } from "../hooks/use-begin-chapter";

type ReviseGateEvent = RendererEvents["event:revise-gate-pending"];
type ContinuityGateEvent = RendererEvents["event:continuity-audit-gate"];

/** The gate-relevant projection of a run, keyed by runId in the store. */
export interface RunGateSlice {
  readonly runId: string;
  readonly status: RunStatus;
  readonly phase: string;
  readonly chapter: number | null;
  readonly reviseGate: ReviseGateEvent | null;
  readonly continuityGate: ContinuityGateEvent | null;
  readonly storyConflictWarnings: ReadonlyArray<StoryConflictWarning>;
  readonly storyConflictDecisions: ReadonlyArray<{
    readonly warningId: string;
    readonly action: "accept-new";
  }>;
  readonly riskBrief: RiskBrief;
  readonly continuityAuditDue: boolean;
  readonly continuitySettled: boolean;
}

const LOW_RISK_BRIEF: RiskBrief = { riskLevel: "low", reasons: [] };

export function emptySlice(runId: string): RunGateSlice {
  return {
    runId,
    status: "running",
    phase: "idle",
    chapter: null,
    reviseGate: null,
    continuityGate: null,
    storyConflictWarnings: [],
    storyConflictDecisions: [],
    riskBrief: LOW_RISK_BRIEF,
    continuityAuditDue: false,
    continuitySettled: true,
  };
}

type GateMap = ReadonlyMap<string, RunGateSlice>;

/** Copy-on-write update of one run's slice (creating it on first sight). */
function upsert(
  map: GateMap,
  runId: string,
  patch: (slice: RunGateSlice) => RunGateSlice,
): GateMap {
  const next = new Map(map);
  const prev = next.get(runId) ?? emptySlice(runId);
  next.set(runId, patch(prev));
  return next;
}

/** revise-gate-pending → mirror use-begin-chapter's withReviseGateState. */
export function reduceReviseGate(map: GateMap, gate: ReviseGateEvent): GateMap {
  return upsert(map, gate.runId, (s) => ({
    ...s,
    status: "awaiting-revise-decision",
    phase: "awaiting_decisions",
    chapter: gate.chapter,
    reviseGate: gate,
    storyConflictWarnings: gate.storyConflictWarnings,
    storyConflictDecisions: gate.pendingDecisions ?? [],
    riskBrief: gate.riskBrief,
    continuityAuditDue: gate.continuityAuditDue,
    continuitySettled: gate.continuitySettled,
  }));
}

/** continuity-audit-gate → mirror withContinuityGateState. */
export function reduceContinuityGate(
  map: GateMap,
  gate: ContinuityGateEvent,
): GateMap {
  return upsert(map, gate.runId, (s) => ({
    ...s,
    status: s.status === "awaiting-revise-decision" ? s.status : "running",
    phase: gate.phase,
    chapter: gate.chapter,
    continuityGate: gate,
  }));
}

/** gate-auto-approved → refresh conflict surface (mirror hook lines 300-313). */
export function reduceGateAutoApproved(
  map: GateMap,
  g: {
    readonly runId: string;
    readonly storyConflictWarnings?: ReadonlyArray<StoryConflictWarning>;
    readonly riskBrief?: RiskBrief;
  },
): GateMap {
  if (g.storyConflictWarnings === undefined) return map;
  return upsert(map, g.runId, (s) => ({
    ...s,
    storyConflictWarnings: g.storyConflictWarnings ?? s.storyConflictWarnings,
    riskBrief: g.riskBrief ?? s.riskBrief,
  }));
}

/** pipeline-phase → mirror hook lines 251-284 (legacy-park + terminal fallback). */
export function reducePhase(
  map: GateMap,
  p: { readonly runId: string; readonly phase: string; readonly chapter: number | null },
): GateMap {
  return upsert(map, p.runId, (s) => {
    if (p.phase === "awaiting_continuity_acceptance" && !s.continuityGate) {
      return { ...s, status: "running", reviseGate: null, phase: p.phase, chapter: p.chapter };
    }
    if (
      p.phase === "completed" &&
      (s.status === "running" ||
        s.status === "awaiting-revise-decision" ||
        s.status === "aborting")
    ) {
      return {
        ...s,
        status: "completed",
        phase: p.phase,
        chapter: p.chapter,
        reviseGate: null,
        continuityGate: null,
      };
    }
    return { ...s, phase: p.phase, chapter: p.chapter };
  });
}

/** run-staged → status staged, clear live gates (mirror hook 367-378). */
export function reduceStaged(
  map: GateMap,
  e: { readonly runId: string; readonly phase: string; readonly chapter: number | null },
): GateMap {
  return upsert(map, e.runId, (s) => ({
    ...s,
    status: "staged",
    phase: e.phase,
    chapter: e.chapter,
    reviseGate: null,
    continuityGate: null,
    continuityAuditDue: false,
  }));
}

/** stage-retry / stage-resume / stage-released → back to running, drop stale
 *  gates (mirror hook 385-434: a resumed/retried/released run must not keep a
 *  live gate from before the interruption). */
export function reduceResumeRunning(
  map: GateMap,
  e: { readonly runId: string; readonly phase: string; readonly chapter: number | null },
): GateMap {
  if (!map.has(e.runId)) return map;
  return upsert(map, e.runId, (s) => ({
    ...s,
    status: "running",
    phase: e.phase,
    chapter: e.chapter,
    reviseGate: null,
    continuityGate: null,
  }));
}

/** Terminal (completed / errored / aborted) → set status, drop gates. */
export function reduceTerminal(
  map: GateMap,
  runId: string,
  status: Extract<RunStatus, "completed" | "errored" | "aborted">,
): GateMap {
  if (!map.has(runId)) return map;
  return upsert(map, runId, (s) => ({
    ...s,
    status,
    reviseGate: null,
    continuityGate: null,
  }));
}

/** story-conflict decisions refresh (accept-new / revoke IPC return). */
export function reduceStoryConflictDecisions(
  map: GateMap,
  runId: string,
  decisions: ReadonlyArray<{ readonly warningId: string; readonly action: "accept-new" }>,
): GateMap {
  if (!map.has(runId)) return map;
  return upsert(map, runId, (s) => ({ ...s, storyConflictDecisions: decisions }));
}

/** run-purged / hard reset → drop the run's slice entirely. */
export function reduceRemove(map: GateMap, runId: string): GateMap {
  if (!map.has(runId)) return map;
  const next = new Map(map);
  next.delete(runId);
  return next;
}
