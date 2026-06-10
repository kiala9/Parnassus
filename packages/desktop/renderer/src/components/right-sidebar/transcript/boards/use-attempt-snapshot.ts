// Permanent per-(bookId, chapter, attemptId) snapshot cache. Attempt content is
// immutable (DraftStore attempts are write-once), so a successful fetch is
// cached forever at module scope; failures are NOT cached (retry on remount).
// Legacy synthetic ids (legacy-*) have no DraftStore entity — never fetched.
import { useEffect, useSyncExternalStore } from 'react'

export type SnapshotState =
  | { state: 'idle'; lines: null }
  | { state: 'loading'; lines: null }
  | { state: 'ready'; lines: string[] }
  | { state: 'error'; lines: null }

const cache = new Map<string, string[]>()
const pending = new Set<string>()
const errors = new Set<string>()
const stateByKey = new Map<string, SnapshotState>()
const subs = new Set<() => void>()

const IDLE: SnapshotState = { state: 'idle', lines: null }

const emit = (): void => { for (const fn of subs) fn() }
const sub = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn) } }
const keyOf = (bookId: string, chapter: number, attemptId: string): string =>
  `${bookId}::${chapter}::${attemptId}`
const fetchable = (attemptId: string | null): attemptId is string =>
  attemptId !== null && attemptId.length > 0 && !attemptId.startsWith('legacy-')

function snapshotFor(bookId: string, chapter: number, attemptId: string | null): SnapshotState {
  if (!fetchable(attemptId)) return IDLE
  const key = keyOf(bookId, chapter, attemptId)
  const hit = cache.get(key)
  if (hit) {
    const existing = stateByKey.get(key)
    if (existing?.state === 'ready' && existing.lines === hit) return existing
    const next: SnapshotState = { state: 'ready', lines: hit }
    stateByKey.set(key, next)
    return next
  }
  if (errors.has(key)) {
    const existing = stateByKey.get(key)
    if (existing?.state === 'error') return existing
    const next: SnapshotState = { state: 'error', lines: null }
    stateByKey.set(key, next)
    return next
  }
  const existing = stateByKey.get(key)
  if (existing?.state === 'loading') return existing
  const next: SnapshotState = { state: 'loading', lines: null }
  stateByKey.set(key, next)
  return next
}

export function __resetSnapshotCache(): void {
  cache.clear()
  pending.clear()
  errors.clear()
  stateByKey.clear()
  emit()
}

async function fetchSnapshot(bookId: string, chapter: number, attemptId: string): Promise<void> {
  const key = keyOf(bookId, chapter, attemptId)
  if (cache.has(key) || pending.has(key)) return
  pending.add(key)
  errors.delete(key)
  stateByKey.delete(key)
  emit()
  try {
    const res = await window.muses?.drafts?.readAttempt({ bookId, chapter, attemptId })
    if (res) {
      const lines = res.text.replace(/\n$/, '').split('\n')
      cache.set(key, lines)
      stateByKey.set(key, { state: 'ready', lines })
    } else {
      errors.add(key)
      stateByKey.set(key, { state: 'error', lines: null })
    }
  } catch {
    errors.add(key)
    stateByKey.set(key, { state: 'error', lines: null })
  } finally {
    pending.delete(key)
    emit()
  }
}

export function useAttemptSnapshot(bookId: string, chapter: number, attemptId: string | null): SnapshotState {
  const snap = useSyncExternalStore(
    sub,
    () => snapshotFor(bookId, chapter, attemptId),
    () => snapshotFor(bookId, chapter, attemptId),
  )
  useEffect(() => {
    if (fetchable(attemptId)) void fetchSnapshot(bookId, chapter, attemptId)
  }, [bookId, chapter, attemptId])
  return snap
}
