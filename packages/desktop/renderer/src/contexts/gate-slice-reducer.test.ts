import { describe, it, expect } from "vitest";
import type { RendererEvents } from "../../../shared/ipc-contract";
import {
  emptySlice,
  reduceReviseGate,
  reduceContinuityGate,
  reduceGateAutoApproved,
  reducePhase,
  reduceStaged,
  reduceRunEndedStaged,
  hydrateGateSurface,
  reduceResumeRunning,
  reduceTerminal,
  reduceStoryConflictDecisions,
  reduceRemove,
  type RunGateSlice,
} from "./gate-slice-reducer";

type ReviseGateEvent = RendererEvents["event:revise-gate-pending"];
type ContinuityGateEvent = RendererEvents["event:continuity-audit-gate"];

const EMPTY: ReadonlyMap<string, RunGateSlice> = new Map();

function reviseGate(runId: string, chapter = 1): ReviseGateEvent {
  return {
    runId,
    chapter,
    auditReport: { totalIssues: 2 },
    reviseIssues: [{ id: "i1", userAdded: false }],
    storyConflictWarnings: [{ id: "w1" }],
    pendingDecisions: [],
    riskBrief: { riskLevel: "low", reasons: [] },
    continuityAuditDue: false,
    continuitySettled: true,
  } as unknown as ReviseGateEvent;
}

function continuityGate(runId: string, chapter = 1): ContinuityGateEvent {
  return {
    runId,
    chapter,
    phase: "awaiting_continuity_acceptance",
    pending: { reviewId: "r1" },
  } as unknown as ContinuityGateEvent;
}

describe("gate-slice-reducer — per-runId isolation", () => {
  it("keeps separate slices per runId; a second run does not clobber the first", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("run-A", 5));
    map = reduceReviseGate(map, reviseGate("run-B", 9));
    expect(map.size).toBe(2);
    expect(map.get("run-A")?.chapter).toBe(5);
    expect(map.get("run-B")?.chapter).toBe(9);
    expect(map.get("run-A")?.reviseGate?.runId).toBe("run-A");
    expect(map.get("run-B")?.reviseGate?.runId).toBe("run-B");
  });

  it("staging run-A does not touch run-B's live gates (no cross-run drop)", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("run-A"));
    map = reduceReviseGate(map, reviseGate("run-B"));
    map = reduceStaged(map, { runId: "run-A", phase: "auditing", chapter: 1 });
    expect(map.get("run-A")?.status).toBe("staged");
    expect(map.get("run-A")?.reviseGate).toBeNull();
    // run-B untouched — the single-run reducer would have had no entry for B at all.
    expect(map.get("run-B")?.status).toBe("awaiting-revise-decision");
    expect(map.get("run-B")?.reviseGate).not.toBeNull();
  });
});

describe("gate-slice-reducer — per-event transforms", () => {
  it("reduceReviseGate sets decision surface", () => {
    const s = reduceReviseGate(EMPTY, reviseGate("r")).get("r")!;
    expect(s.status).toBe("awaiting-revise-decision");
    expect(s.phase).toBe("awaiting_decisions");
    expect(s.storyConflictWarnings).toHaveLength(1);
  });

  it("reduceContinuityGate attaches the gate and keeps awaiting-revise status", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reduceContinuityGate(map, continuityGate("r"));
    const s = map.get("r")!;
    expect(s.continuityGate?.runId).toBe("r");
    expect(s.status).toBe("awaiting-revise-decision");
  });

  it("reducePhase completed flips terminal and drops gates", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reducePhase(map, { runId: "r", phase: "completed", chapter: 1 });
    const s = map.get("r")!;
    expect(s.status).toBe("completed");
    expect(s.reviseGate).toBeNull();
    expect(s.continuityGate).toBeNull();
  });

  it("reducePhase awaiting_continuity_acceptance clears a live reviseGate (legacy park)", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reducePhase(map, { runId: "r", phase: "awaiting_continuity_acceptance", chapter: 1 });
    expect(map.get("r")?.reviseGate).toBeNull();
    expect(map.get("r")?.status).toBe("running");
  });

  it("reduceGateAutoApproved refreshes conflict warnings, no-op without them", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    const before = map;
    map = reduceGateAutoApproved(map, { runId: "r" });
    expect(map).toBe(before); // undefined warnings → identity
    map = reduceGateAutoApproved(map, { runId: "r", storyConflictWarnings: [] });
    expect(map.get("r")?.storyConflictWarnings).toHaveLength(0);
  });

  it("reduceStoryConflictDecisions updates only an existing run", () => {
    const missing = reduceStoryConflictDecisions(EMPTY, "ghost", [{ warningId: "w1", action: "accept-new" }]);
    expect(missing.size).toBe(0);
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reduceStoryConflictDecisions(map, "r", [{ warningId: "w1", action: "accept-new" }]);
    expect(map.get("r")?.storyConflictDecisions).toHaveLength(1);
  });

  it("reduceTerminal on unknown run is a no-op identity", () => {
    const out = reduceTerminal(EMPTY, "ghost", "completed");
    expect(out).toBe(EMPTY);
  });

  it("reduceResumeRunning clears stale gates and returns to running", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reduceResumeRunning(map, { runId: "r", phase: "revising", chapter: 1 });
    const s = map.get("r")!;
    expect(s.status).toBe("running");
    expect(s.phase).toBe("revising");
    expect(s.reviseGate).toBeNull();
    expect(reduceResumeRunning(EMPTY, { runId: "ghost", phase: "x", chapter: 1 })).toBe(EMPTY);
  });

  it("reduceRemove drops the slice", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reduceRemove(map, "r");
    expect(map.has("r")).toBe(false);
  });

  it("reduceStaged with no gateSurface clears gates (parked, no decision)", () => {
    let map = reduceReviseGate(EMPTY, reviseGate("r"));
    map = reduceStaged(map, { runId: "r", phase: "auditing", chapter: 1 });
    expect(map.get("r")?.status).toBe("staged");
    expect(map.get("r")?.reviseGate).toBeNull();
  });

  it("reduceStaged hydrates a revise-gate surface (staged gate renderable)", () => {
    const surface = {
      runId: "r",
      chapter: 3,
      reviseIssues: [{ id: "i1" }],
      storyConflictWarnings: [{ id: "w1" }],
      pendingDecisions: [{ warningId: "w1", action: "accept-new" }],
      continuitySettled: false,
      continuityAuditDue: true,
    };
    const map = reduceStaged(EMPTY, { runId: "r", phase: "awaiting_decisions", chapter: 3, gateSurface: surface });
    const s = map.get("r")!;
    expect(s.status).toBe("staged");
    expect(s.reviseGate).not.toBeNull();
    expect(s.storyConflictWarnings).toHaveLength(1);
    expect(s.storyConflictDecisions).toHaveLength(1);
    expect(s.continuitySettled).toBe(false);
  });

  it("reduceStaged hydrates a continuity-gate surface", () => {
    const surface = { pending: { reviewId: "rv" }, source: "sidecar", phase: "awaiting_continuity_acceptance" };
    const map = reduceStaged(EMPTY, { runId: "r", phase: "x", chapter: 1, gateSurface: surface });
    expect(map.get("r")?.continuityGate).not.toBeNull();
    expect(map.get("r")?.reviseGate).toBeNull();
  });

  it("reduceStaged hydrates coexisting-gates surface (both)", () => {
    const surface = {
      kind: "coexisting-gates",
      reviseGate: { reviseIssues: [], storyConflictWarnings: [{ id: "w" }], continuitySettled: true, continuityAuditDue: false },
      continuityGate: { pending: {}, source: "serial-gate" },
      continuitySettled: true,
    };
    const map = reduceStaged(EMPTY, { runId: "r", phase: "x", chapter: 1, gateSurface: surface });
    expect(map.get("r")?.reviseGate).not.toBeNull();
    expect(map.get("r")?.continuityGate).not.toBeNull();
  });

  it("reduceStaged with revising-recovery surface renders no decision gate", () => {
    const surface = { kind: "revising-recovery", reviseInput: { foo: 1 } };
    const map = reduceStaged(EMPTY, { runId: "r", phase: "revising", chapter: 1, gateSurface: surface });
    expect(map.get("r")?.reviseGate).toBeNull();
    expect(map.get("r")?.continuityGate).toBeNull();
  });

  it("F1: onRunStaged(surface) then run-ended(staged) does NOT clear the hydrated gate", () => {
    // Real backend sequence: event:run-staged carries gateSurface, then the
    // generic run-ended('staged') fires WITHOUT it. reduceRunEndedStaged must
    // preserve the gate reduceStaged just hydrated (regression: onRunEnded used
    // to re-run reduceStaged with no surface and wipe it — luga F1).
    const surface = { runId: "r", chapter: 3, reviseIssues: [{ id: "i1" }], storyConflictWarnings: [], continuitySettled: true, continuityAuditDue: false };
    let map = reduceStaged(EMPTY, { runId: "r", phase: "awaiting_decisions", chapter: 3, gateSurface: surface });
    expect(map.get("r")?.reviseGate).not.toBeNull();
    map = reduceRunEndedStaged(map, { runId: "r", phase: "auditing", chapter: 3 });
    expect(map.get("r")?.status).toBe("staged");
    expect(map.get("r")?.reviseGate).not.toBeNull(); // preserved, not wiped
  });

  it("reduceRunEndedStaged creates a minimal staged slice when absent (fallback)", () => {
    const map = reduceRunEndedStaged(EMPTY, { runId: "r", phase: "auditing", chapter: 2 });
    expect(map.get("r")?.status).toBe("staged");
    expect(map.get("r")?.reviseGate).toBeNull();
    expect(map.get("r")?.chapter).toBe(2);
  });

  it("F3: reduceTerminal evicts oldest terminal slices beyond the cap", () => {
    let map: ReadonlyMap<string, RunGateSlice> = new Map();
    // create + terminate 60 runs
    for (let i = 0; i < 60; i++) {
      map = reduceReviseGate(map, reviseGate(`run-${i}`));
      map = reduceTerminal(map, `run-${i}`, "completed");
    }
    const terminal = [...map.values()].filter((s) => s.status === "completed");
    expect(terminal.length).toBeLessThanOrEqual(50);
    // oldest evicted, newest kept
    expect(map.has("run-0")).toBe(false);
    expect(map.has("run-59")).toBe(true);
  });

  it("hydrateGateSurface returns empty for junk", () => {
    expect(hydrateGateSurface(null)).toEqual({});
    expect(hydrateGateSurface(42)).toEqual({});
    expect(hydrateGateSurface({ nonsense: true })).toEqual({});
  });

  it("emptySlice defaults to running/idle with no gates", () => {
    const s = emptySlice("x");
    expect(s.status).toBe("running");
    expect(s.reviseGate).toBeNull();
    expect(s.continuitySettled).toBe(true);
  });
});
