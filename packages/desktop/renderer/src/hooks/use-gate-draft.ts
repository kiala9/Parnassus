import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { GateDraftPayload } from '../../../shared/ipc-contract'

/**
 * Per-run UI-draft state for the two pipeline gates. This is the UNSUBMITTED
 * half — checked-but-not-yet-run revise issues, a half-typed skip reason, and
 * per-issue notes. It lives at module scope (not inside the gate components),
 * so it survives the pipeline drawer unmounting on close and is restored when
 * the drawer reopens within the same session. Ship 2 persists it to disk.
 */
/** See GateDraftPayload in shared/ipc-contract.ts — single source of shape. */
export type GateDraft = GateDraftPayload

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

/** Debounce window for draft → disk writes; keystroke-level events collapse. */
const SAVE_DEBOUNCE_MS = 400
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
// Keys whose draft was edited locally this session — a late disk read must not clobber them.
const locallyEdited = new Set<string>()
// Per-key disk hydration lifecycle. Gates defer mount-time seeding until 'done',
// so seeding cannot race the async read and shadow (then overwrite) a saved draft.
const hydration = new Map<string, 'pending' | 'done'>()

function isHydrated(runId: string | null): boolean {
  const key = keyFor(runId)
  return key === NO_RUN_KEY || hydration.get(key) === 'done' // no disk file behind NO_RUN_KEY
}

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

function scheduleSave(runId: string | null): void {
  const key = keyFor(runId)
  if (key === NO_RUN_KEY) return // nothing durable to key the file by
  const pending = saveTimers.get(key)
  if (pending) clearTimeout(pending)
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key)
      const draft = store.get(key)
      if (!draft) return
      void window.muses?.gateDraft?.save(key, draft).catch(() => {
        // best-effort: a failed draft write must never surface to the user
      })
    }, SAVE_DEBOUNCE_MS),
  )
}

/**
 * One-shot per-run hydration from disk. Local state wins: if the store gained
 * an entry (user typed) before the read resolves, the disk copy is dropped.
 */
export async function hydrateGateDraft(runId: string | null): Promise<void> {
  const key = keyFor(runId)
  if (key === NO_RUN_KEY || hydration.has(key)) return
  hydration.set(key, 'pending')
  try {
    const draft = await window.muses?.gateDraft?.read(key)
    if (draft && !store.has(key) && !locallyEdited.has(key)) {
      store.set(key, { ...EMPTY_DRAFT, ...draft })
    }
  } catch {
    // unreadable draft → start fresh
  } finally {
    hydration.set(key, 'done')
    emit() // wake gates waiting on `hydrated` to run their deferred seeding
  }
}

function patch(runId: string | null, p: Partial<GateDraft>): void {
  const key = keyFor(runId)
  store.set(key, { ...(store.get(key) ?? EMPTY_DRAFT), ...p })
  locallyEdited.add(key) // user edits win over an in-flight disk read
  emit()
  scheduleSave(runId)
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

/** Drop a run's draft locally AND on disk (run ended / decision consumed). */
export function clearGateDraft(runId: string): void {
  const key = keyFor(runId)
  const timer = saveTimers.get(key)
  if (timer) {
    clearTimeout(timer)
    saveTimers.delete(key)
  }
  locallyEdited.delete(key)
  hydration.delete(key)
  void window.muses?.gateDraft?.clear(key).catch(() => {})
  if (store.delete(key)) emit()
}

/** Test-only: wipe the whole store between tests. */
export function __resetGateDraftStore(): void {
  for (const t of saveTimers.values()) clearTimeout(t)
  saveTimers.clear()
  locallyEdited.clear()
  hydration.clear()
  store.clear()
  emit()
}

export interface UseGateDraft extends GateDraft {
  /** False while this run's draft is still being read from disk. Gates MUST NOT
   *  run mount-time seeding (default selection / surface reset) until true. */
  hydrated: boolean
  setReviseSelection: (ids: string[], sig: string) => void
  setContinuitySkipReason: (reason: string) => void
  setContinuityShowSkipInput: (show: boolean) => void
  setContinuityNote: (issueId: string, value: string) => void
}

export function useGateDraft(runId: string | null): UseGateDraft {
  const draft = useSyncExternalStore(subscribe, () => readDraft(runId))
  const hydrated = useSyncExternalStore(subscribe, () => isHydrated(runId))

  useEffect(() => {
    void hydrateGateDraft(runId)
  }, [runId])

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
    hydrated,
    setReviseSelection,
    setContinuitySkipReason,
    setContinuityShowSkipInput,
    setContinuityNote,
  }
}
