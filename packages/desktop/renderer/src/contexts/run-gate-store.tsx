/**
 * SP-D Phase 3 (6a) — per-runId gate store provider.
 *
 * ADDITIVE per-runId gate state (see gate-slice-reducer.ts). Subscribes to the
 * same already-runId-keyed gate events `use-begin-chapter` listens to, but
 * keeps a `Map<runId, RunGateSlice>` so a gate is retained + resolvable for
 * ANY run (staged / completed / non-current), which the single-run hook drops.
 * `use-begin-chapter` is untouched (still drives the drawer/theatre current
 * run); `ReviewBoard` consumes THIS store via `useRunGateFor(view.runId)`.
 *
 * No begin()-time buffer replay is needed (unlike the single-run hook):
 * gate-bearing events (revise/continuity/gate-auto-approved/phase/staged)
 * create a slice on first sight regardless of which run is "current".
 * Lifecycle/decision events (resume/terminal/story-conflict-decisions) are
 * no-ops when the slice is absent — they never fabricate a ghost-run slice.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { onRendererRunPurged } from "../utils/run-purge-notification";
import {
  emptySlice,
  reduceReviseGate,
  reduceContinuityGate,
  reduceGateAutoApproved,
  reducePhase,
  reduceStaged,
  reduceRunEndedStaged,
  reduceResumeRunning,
  reduceTerminal,
  reduceStoryConflictDecisions,
  reduceRemove,
  type RunGateSlice,
} from "./gate-slice-reducer";

type GateMap = ReadonlyMap<string, RunGateSlice>;
type ConflictSets = ReadonlyMap<string, ReadonlySet<string>>;

export interface RunGateForValue {
  readonly state: RunGateSlice;
  readonly present: boolean;
  readonly rewrittenConflicts: ReadonlySet<string>;
  readonly dismissedConflicts: ReadonlySet<string>;
  readonly resolveRevise: (
    action: "skip" | "run" | "revert" | "revert-best",
    selectedIssueIds?: string[],
  ) => Promise<void>;
  readonly resolveStoryConflict: (
    warningId: string,
    action: "accept-new" | "rewrite-chapter",
  ) => Promise<void>;
  readonly revokeStoryConflict: (warningId: string) => Promise<void>;
  readonly dismissStoryConflict: (warningId: string) => void;
}

interface RunGateStoreValue {
  readonly gatesByRun: GateMap;
  readonly rewrittenByRun: ConflictSets;
  readonly dismissedByRun: ConflictSets;
  readonly resolveRevise: (
    runId: string,
    action: "skip" | "run" | "revert" | "revert-best",
    selectedIssueIds?: string[],
  ) => Promise<void>;
  readonly resolveStoryConflict: (
    runId: string,
    warningId: string,
    action: "accept-new" | "rewrite-chapter",
  ) => Promise<void>;
  readonly revokeStoryConflict: (runId: string, warningId: string) => Promise<void>;
  readonly dismissStoryConflict: (runId: string, warningId: string) => void;
}

const RunGateStoreContext = createContext<RunGateStoreValue | null>(null);

function addToSet(map: ConflictSets, runId: string, warningId: string): ConflictSets {
  const next = new Map(map);
  next.set(runId, new Set([...(next.get(runId) ?? []), warningId]));
  return next;
}

export function RunGateStoreProvider({
  children,
  initialGates,
  initialRewritten,
  initialDismissed,
}: {
  children: ReactNode;
  /** Test-only seed so component tests can populate slices without firing the
   *  full event stream. Production mounts leave these undefined. */
  initialGates?: GateMap;
  initialRewritten?: ConflictSets;
  initialDismissed?: ConflictSets;
}) {
  const [gatesByRun, setGates] = useState<GateMap>(() => initialGates ?? new Map());
  const [rewrittenByRun, setRewritten] = useState<ConflictSets>(() => initialRewritten ?? new Map());
  const [dismissedByRun, setDismissed] = useState<ConflictSets>(() => initialDismissed ?? new Map());

  useEffect(() => {
    const offs: Array<() => void> = [];
    const on = <T,>(
      sub: ((cb: (e: T) => void) => (() => void) | undefined) | undefined,
      cb: (e: T) => void,
    ) => {
      const off = sub?.(cb);
      if (off) offs.push(off);
    };
    const ev = window.muses?.events;

    on(ev?.onPipelinePhase, (p) => setGates((m) => reducePhase(m, p)));
    on(ev?.onReviseGatePending, (r) => {
      setGates((m) => reduceReviseGate(m, r));
      // fresh decision surface → reset this run's local conflict marks
      setRewritten((s) => {
        if (!s.has(r.runId)) return s;
        const n = new Map(s);
        n.delete(r.runId);
        return n;
      });
      setDismissed((s) => {
        if (!s.has(r.runId)) return s;
        const n = new Map(s);
        n.delete(r.runId);
        return n;
      });
    });
    on(window.muses?.continuityAudit?.onGateUpdated, (g) =>
      setGates((m) => reduceContinuityGate(m, g)),
    );
    on(ev?.onGateAutoApproved, (g) => setGates((m) => reduceGateAutoApproved(m, g)));
    on(ev?.onRunStaged, (e) => setGates((m) => reduceStaged(m, e)));
    on(ev?.onStageRetryStarted, (e) =>
      setGates((m) => reduceResumeRunning(m, { runId: e.runId, phase: e.stage, chapter: e.chapter })),
    );
    on(ev?.onStageResumeStarted, (e) =>
      setGates((m) => reduceResumeRunning(m, { runId: e.runId, phase: e.stage, chapter: e.chapter })),
    );
    on(ev?.onStageReleased, (e) =>
      setGates((m) => reduceResumeRunning(m, { runId: e.runId, phase: "extracting", chapter: e.chapter })),
    );
    on(ev?.onRunError, (e) =>
      setGates((m) => reduceTerminal(m, e.runId, e.message === "aborted" ? "aborted" : "errored")),
    );
    on(ev?.onRunCompleted, (c) => setGates((m) => reduceTerminal(m, c.runId, "completed")));
    on(ev?.onRunEnded, (e) => {
      if (e.kind !== "chapter") return;
      setGates((m) =>
        e.terminated === "staged"
          ? reduceRunEndedStaged(m, {
              runId: e.runId,
              phase: m.get(e.runId)?.phase ?? "idle",
              chapter: m.get(e.runId)?.chapter ?? 1,
            })
          : reduceTerminal(
              m,
              e.runId,
              e.terminated === "aborted" ? "aborted" : e.terminated === "errored" ? "errored" : "completed",
            ),
      );
    });
    const handlePurged = (e: { runId: string }) => setGates((m) => reduceRemove(m, e.runId));
    on(ev?.onRunPurged, handlePurged);
    offs.push(onRendererRunPurged(handlePurged));

    return () => {
      for (const off of offs) off();
    };
  }, []);

  const resolveRevise = useCallback<RunGateStoreValue["resolveRevise"]>(
    async (runId, action, selectedIssueIds) => {
      if (!runId) return;
      // Read chapter from the current slice BEFORE setState — never from a
      // setState updater side-effect (React may defer the updater; that was
      // fabricating chapter: 1 on legitimate gate recovery).
      const chapter = gatesByRun.get(runId)?.chapter;
      if (typeof chapter !== "number") {
        throw new Error(
          `pipeline:resolve-revise-gate: chapter identity is required for run ${runId}`,
        );
      }
      setGates((m) =>
        reduceResumeRunning(m, {
          runId,
          phase: m.get(runId)?.phase ?? "revising",
          chapter,
        }),
      );
      await window.muses?.pipeline.resolveReviseGate({
        runId,
        chapter,
        action,
        ...(action === "run" && selectedIssueIds ? { selectedIssueIds } : {}),
      });
    },
    [gatesByRun],
  );

  const resolveStoryConflict = useCallback<RunGateStoreValue["resolveStoryConflict"]>(
    async (runId, warningId, action) => {
      if (!runId) return;
      if (action === "rewrite-chapter") {
        const w = gatesByRun.get(runId)?.storyConflictWarnings.find((x) => x.id === warningId);
        const instruction = w
          ? `补写${w.subject}从${w.oldObject ?? "前一状态"}到${w.newObject ?? "本章状态"}的过渡`
          : "补写缺失的过渡桥段";
        try {
          await window.muses?.pipeline.resolveStoryConflict({ runId, warningId, action, instruction });
          setRewritten((s) => addToSet(s, runId, warningId));
        } catch (e) {
          console.error("resolveStoryConflict(rewrite-chapter) failed", e);
        }
        return;
      }
      try {
        const res = await window.muses?.pipeline.resolveStoryConflict({ runId, warningId, action });
        if (res) setGates((m) => reduceStoryConflictDecisions(m, runId, res.pendingDecisions));
      } catch (e) {
        console.error("resolveStoryConflict(accept-new) failed", e);
      }
    },
    [gatesByRun],
  );

  const revokeStoryConflict = useCallback<RunGateStoreValue["revokeStoryConflict"]>(
    async (runId, warningId) => {
      if (!runId) return;
      try {
        const res = await window.muses?.pipeline.resolveStoryConflict({ runId, warningId, action: "revoke" });
        if (res) setGates((m) => reduceStoryConflictDecisions(m, runId, res.pendingDecisions));
      } catch (e) {
        console.error("revokeStoryConflict failed", e);
      }
    },
    [],
  );

  const dismissStoryConflict = useCallback<RunGateStoreValue["dismissStoryConflict"]>(
    (runId, warningId) => setDismissed((s) => addToSet(s, runId, warningId)),
    [],
  );

  const value = useMemo<RunGateStoreValue>(
    () => ({
      gatesByRun,
      rewrittenByRun,
      dismissedByRun,
      resolveRevise,
      resolveStoryConflict,
      revokeStoryConflict,
      dismissStoryConflict,
    }),
    [gatesByRun, rewrittenByRun, dismissedByRun, resolveRevise, resolveStoryConflict, revokeStoryConflict, dismissStoryConflict],
  );

  return <RunGateStoreContext.Provider value={value}>{children}</RunGateStoreContext.Provider>;
}

function useRunGateStore(): RunGateStoreValue {
  const ctx = useContext(RunGateStoreContext);
  if (!ctx) throw new Error("useRunGateStore must be used within RunGateStoreProvider");
  return ctx;
}

/** Per-runId gate view, with resolve callbacks pre-bound to that runId. */
export function useRunGateFor(runId: string | null): RunGateForValue {
  const store = useRunGateStore();
  const id = runId ?? "";
  const slice = (runId ? store.gatesByRun.get(runId) : undefined) ?? emptySlice(id);
  const present = runId != null && store.gatesByRun.has(runId);
  const rewrittenConflicts = store.rewrittenByRun.get(id) ?? EMPTY_SET;
  const dismissedConflicts = store.dismissedByRun.get(id) ?? EMPTY_SET;
  return useMemo<RunGateForValue>(
    () => ({
      state: slice,
      present,
      rewrittenConflicts,
      dismissedConflicts,
      resolveRevise: (action, ids) => store.resolveRevise(id, action, ids),
      resolveStoryConflict: (warningId, action) => store.resolveStoryConflict(id, warningId, action),
      revokeStoryConflict: (warningId) => store.revokeStoryConflict(id, warningId),
      dismissStoryConflict: (warningId) => store.dismissStoryConflict(id, warningId),
    }),
    [store, id, slice, present, rewrittenConflicts, dismissedConflicts],
  );
}

/** All current gate slices — for the notification feed's cross-run aggregate. */
export function useAllRunGates(): ReadonlyArray<RunGateSlice> {
  const store = useRunGateStore();
  return useMemo(() => [...store.gatesByRun.values()], [store.gatesByRun]);
}

const EMPTY_SET: ReadonlySet<string> = new Set();
