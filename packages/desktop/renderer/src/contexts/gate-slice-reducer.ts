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

/**
 * Rebuild the renderable gate fields from a persisted `gateSurface` (P2's
 * GateSurfaceSchema). Unlike the single-run hook — which cleared gates on
 * stage because the drawer could not host a staged gate — SP-D renders staged
 * gates in ReviewBoard, so a staged run's gate must be hydrated from the
 * surface the run parked with. The renderer only needs enough to draw the
 * cards + call resolve(runId); the actual staged resolution is P2's backend
 * (pipelineForOrRehydrate → re-enter → resolve).
 */
type GateFields = Pick<
  RunGateSlice,
  "reviseGate" | "continuityGate" | "storyConflictWarnings" | "storyConflictDecisions" | "continuitySettled" | "continuityAuditDue"
>;

export function hydrateGateSurface(surface: unknown): Partial<GateFields> {
  if (!surface || typeof surface !== "object") return {};
  const s = surface as Record<string, unknown>;
  // Variant: coexisting-gates
  if (s.kind === "coexisting-gates") {
    const revise = (s.reviseGate ?? null) as ReviseGateEvent | null;
    return {
      reviseGate: revise,
      continuityGate: (s.continuityGate ?? null) as ContinuityGateEvent | null,
      ...(typeof s.continuitySettled === "boolean" ? { continuitySettled: s.continuitySettled } : {}),
      ...(revise ? reviseDerived(revise) : {}),
    };
  }
  // Variant: revising-recovery — mid-revise input, no decision gate to render.
  if (s.kind === "revising-recovery") return {};
  // Variant: revise-gate (structural — the surface IS a ReviseGateEvent).
  if (Array.isArray(s.reviseIssues)) {
    const revise = surface as ReviseGateEvent;
    return { reviseGate: revise, ...reviseDerived(revise) };
  }
  // Variant: continuity-gate (structural — pending + source).
  if ("pending" in s && "source" in s) {
    return { continuityGate: surface as ContinuityGateEvent };
  }
  return {};
}

function reviseDerived(gate: ReviseGateEvent): Partial<GateFields> {
  return {
    storyConflictWarnings: gate.storyConflictWarnings,
    storyConflictDecisions: gate.pendingDecisions ?? [],
    continuitySettled: gate.continuitySettled,
    continuityAuditDue: gate.continuityAuditDue,
  };
}

/**
 * run-staged → status staged. If the event carries a persisted `gateSurface`
 * (P2), hydrate the renderable gate from it so ReviewBoard can show + resolve
 * the staged gate; otherwise clear (no parked decision gate).
 */
export function reduceStaged(
  map: GateMap,
  e: {
    readonly runId: string;
    readonly phase: string;
    readonly chapter: number | null;
    readonly gateSurface?: unknown;
  },
): GateMap {
  const hydrated = hydrateGateSurface(e.gateSurface);
  return upsert(map, e.runId, (s) => ({
    ...s,
    status: "staged",
    phase: e.phase,
    chapter: e.chapter,
    reviseGate: null,
    continuityGate: null,
    continuityAuditDue: false,
    ...hydrated,
  }));
}

/**
 * run-ended(terminated='staged') — the generic terminal event that fires right
 * AFTER `event:run-staged`. It carries NO gateSurface, so it must NOT re-run
 * the clear-then-hydrate reduceStaged (that would wipe the gate onRunStaged just
 * hydrated — luga F1). `event:run-staged` is the authoritative staged event; this
 * only ensures status is staged, preserving an already-hydrated gate, and creates
 * a minimal staged slice as a fallback when onRunStaged was never seen.
 */
export function reduceRunEndedStaged(
  map: GateMap,
  e: { readonly runId: string; readonly phase: string; readonly chapter: number | null },
): GateMap {
  if (map.has(e.runId)) {
    return upsert(map, e.runId, (s) => ({ ...s, status: "staged" }));
  }
  return upsert(map, e.runId, (s) => ({
    ...s,
    status: "staged",
    phase: e.phase,
    chapter: e.chapter,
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

/** Keep at most this many terminal (completed/errored/aborted) slices; older
 *  ones are evicted to bound the map on long sessions (luga F3). Terminal slices
 *  have cleared gates, so eviction is safe — a re-view finds no gate anyway. */
const TERMINAL_SLICE_CAP = 50;

function evictOldTerminalSlices(map: GateMap): GateMap {
  const isTerminal = (s: RunGateSlice) =>
    s.status === "completed" || s.status === "errored" || s.status === "aborted";
  const terminalIds = [...map.entries()].filter(([, s]) => isTerminal(s)).map(([id]) => id);
  if (terminalIds.length <= TERMINAL_SLICE_CAP) return map;
  const drop = terminalIds.slice(0, terminalIds.length - TERMINAL_SLICE_CAP);
  const next = new Map(map);
  for (const id of drop) next.delete(id);
  return next;
}

/** Terminal (completed / errored / aborted) → set status, drop gates, then
 *  bound the terminal-slice count (F3). */
export function reduceTerminal(
  map: GateMap,
  runId: string,
  status: Extract<RunStatus, "completed" | "errored" | "aborted">,
): GateMap {
  if (!map.has(runId)) return map;
  const updated = upsert(map, runId, (s) => ({
    ...s,
    status,
    reviseGate: null,
    continuityGate: null,
  }));
  return evictOldTerminalSlices(updated);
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
