/**
 * P9·SEED "Later" — keyed by book-open identity (bookId + lastOpenedAt).
 * No global currentBookId/openEpoch — multiple useBook callers cannot bounce epoch.
 * Close→reopen updates lastOpenedAt → new identity → card resurfaces.
 */

const laterByOpenKey = new Set<string>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function seedOpenIdentityKey(bookId: string, lastOpenedAt: string): string {
  return `${bookId}::${lastOpenedAt}`
}

export function subscribeSeedLater(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function hideSeedForOpen(bookId: string, lastOpenedAt: string): void {
  laterByOpenKey.add(seedOpenIdentityKey(bookId, lastOpenedAt))
  notify()
}

export function isSeedHiddenForOpen(bookId: string, lastOpenedAt: string): boolean {
  return laterByOpenKey.has(seedOpenIdentityKey(bookId, lastOpenedAt))
}

/** Test helper — reset module state between tests. */
export function __resetSeedLaterForTests(): void {
  laterByOpenKey.clear()
}
