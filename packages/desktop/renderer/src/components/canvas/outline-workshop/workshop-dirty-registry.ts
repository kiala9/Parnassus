/**
 * Workshop dirty-guard registry — module-level singleton.
 *
 * Purpose: satisfy guardrail #21 ("Workshop unmount/book switch with
 * dirtyNodeIds.size > 0 must prompt save/discard, not silently
 * discard"). The Workshop reducer owns dirtyNodeIds + editBuffers,
 * but the unmount trigger lives upstream — CanvasView re-keys the
 * provider on bookId change, useBook fires the IPC that flips bookId,
 * and neither path crosses through WorkshopTopBar.guardDirty.
 *
 * Solution: WorkshopProvider registers a guard function that reads
 * the live dirty count and runs window.confirm when dirty; every book
 * switch trigger (useBook.open / useBook.create / useBook.close) awaits
 * runWorkshopDirtyGuard() and aborts when it returns false. Only one
 * guard can be active at a time — there's only ever one
 * WorkshopProvider in the tree.
 *
 * Test injection: setWorkshopDirtyGuardForTesting / clearForTesting
 * let jsdom suites drive the registry without mounting the React tree.
 */

export type WorkshopDirtyGuard = () => Promise<boolean> | boolean

let activeGuard: WorkshopDirtyGuard | null = null

/**
 * Install the guard. Returns a deregister function the React effect
 * cleanup runs on unmount. The contract is "last-writer-wins": a new
 * registration replaces the prior guard so a stale provider can't
 * outlive the active one.
 */
export function registerWorkshopDirtyGuard(guard: WorkshopDirtyGuard): () => void {
  activeGuard = guard
  return () => {
    if (activeGuard === guard) {
      activeGuard = null
    }
  }
}

/**
 * Run the active guard. Returns true when:
 * - No guard registered (no Workshop mounted), OR
 * - Guard reports nothing dirty, OR
 * - User confirmed discard in the prompt.
 *
 * Returns false only when the user actively declined a discard prompt,
 * in which case the caller MUST abort the book switch / unmount.
 */
export async function runWorkshopDirtyGuard(): Promise<boolean> {
  if (!activeGuard) return true
  return Promise.resolve(activeGuard()).then(Boolean)
}

/**
 * Test-only helpers. Mark with the explicit "ForTesting" suffix so
 * a grep against accidental production callers stays loud.
 */
export function setWorkshopDirtyGuardForTesting(guard: WorkshopDirtyGuard | null): void {
  activeGuard = guard
}

export function clearWorkshopDirtyGuardForTesting(): void {
  activeGuard = null
}
