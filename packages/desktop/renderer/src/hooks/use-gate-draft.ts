import { useCallback, useSyncExternalStore } from 'react'

/**
 * Per-run UI-draft state for the two pipeline gates. This is the UNSUBMITTED
 * half — checked-but-not-yet-run revise issues, a half-typed skip reason, and
 * per-issue notes. It lives at module scope (not inside the gate components),
 * so it survives the pipeline drawer unmounting on close and is restored when
 * the drawer reopens within the same session. Ship 2 will persist it to disk;
 * Ship 1 only lifts it out of the components.
 */
export interface GateDraft {
  /** Revise gate: issue ids the user has checked but not yet run. */
  reviseSelection: string[]
  /**
   * The issue-set signature (`id:severity|...`) the selection was made for.
   * When the audit round changes (new signature), ReviseGate re-seeds the
   * selection to its defaults; an unchanged signature keeps the user's picks.
   */
  reviseSelectionSig: string | null
  /**
   * Identity of the continuity surface the continuity draft fields belong to
   * (see continuitySurfaceSig). A new surface in the same run re-seeds the
   * continuity fields, exactly like reviseSelectionSig does for the selection.
   */
  continuitySig: string | null
  /** Continuity gate: skip-once reason draft. */
  continuitySkipReason: string
  /** Continuity gate: whether the skip-reason input is revealed. */
  continuityShowSkipInput: boolean
  /** Continuity gate: per-issue note drafts, keyed by issue id. */
  continuityNoteInputs: Record<string, string>
}

const EMPTY_DRAFT: GateDraft = {
  reviseSelection: [],
  reviseSelectionSig: null,
  continuitySig: null,
  continuitySkipReason: '',
  continuityShowSkipInput: false,
  continuityNoteInputs: {},
}

// A run with no id (gate shown before runId is known — should not happen in
// practice, since a parked gate implies a run) still needs a functional store,
// so it shares a synthetic key rather than no-op-ing the setters.
const NO_RUN_KEY = '__no_run__'
const keyFor = (runId: string | null): string =>
  runId && runId.length > 0 ? runId : NO_RUN_KEY

const store = new Map<string, GateDraft>()
const subscribers = new Set<() => void>()

function emit(): void {
  for (const fn of subscribers) fn()
}

function subscribe(fn: () => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

function readDraft(runId: string | null): GateDraft {
  return store.get(keyFor(runId)) ?? EMPTY_DRAFT
}

function patch(runId: string | null, p: Partial<GateDraft>): void {
  const key = keyFor(runId)
  store.set(key, { ...(store.get(key) ?? EMPTY_DRAFT), ...p })
  emit()
}

/**
 * Re-seed the continuity draft fields when the gate's surface changes.
 * Called from ContinuityAuditGate's render effect; no-op when the signature
 * already matches, so it never clobbers in-progress typing on re-renders.
 */
export function ensureContinuitySurface(runId: string | null, sig: string): void {
  if (readDraft(runId).continuitySig === sig) return
  patch(runId, {
    continuitySig: sig,
    continuitySkipReason: '',
    continuityShowSkipInput: false,
    continuityNoteInputs: {},
  })
}

/** Drop a run's draft (e.g. when the run ends — wired in Ship 2). */
export function clearGateDraft(runId: string): void {
  if (store.delete(keyFor(runId))) emit()
}

/** Test-only: wipe the whole store between tests. */
export function __resetGateDraftStore(): void {
  store.clear()
  emit()
}

export interface UseGateDraft extends GateDraft {
  setReviseSelection: (ids: string[], sig: string) => void
  setContinuitySkipReason: (reason: string) => void
  setContinuityShowSkipInput: (show: boolean) => void
  setContinuityNote: (issueId: string, value: string) => void
}

export function useGateDraft(runId: string | null): UseGateDraft {
  const draft = useSyncExternalStore(subscribe, () => readDraft(runId))

  const setReviseSelection = useCallback(
    (ids: string[], sig: string) => patch(runId, { reviseSelection: ids, reviseSelectionSig: sig }),
    [runId],
  )
  const setContinuitySkipReason = useCallback(
    (reason: string) => patch(runId, { continuitySkipReason: reason }),
    [runId],
  )
  const setContinuityShowSkipInput = useCallback(
    (show: boolean) => patch(runId, { continuityShowSkipInput: show }),
    [runId],
  )
  const setContinuityNote = useCallback(
    (issueId: string, value: string) =>
      patch(runId, {
        continuityNoteInputs: { ...readDraft(runId).continuityNoteInputs, [issueId]: value },
      }),
    [runId],
  )

  return {
    ...draft,
    setReviseSelection,
    setContinuitySkipReason,
    setContinuityShowSkipInput,
    setContinuityNote,
  }
}
