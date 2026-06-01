// Three-way reconciliation for the chapter editor: given the merge base (what
// the buffer was last synced to), the current buffer, the freshly-read disk
// content, and what THIS mount last wrote, decide whether to adopt the disk
// content, keep the buffer, or surface an external-conflict banner.
//
// Replaces the previous global `selfWrittenFingerprints` Map, which leaked
// across editor remounts (a stale fingerprint suppressed the legitimate initial
// load → editor showed empty until an Electron restart) and was compared against
// a stale `content` closure (every autosave looked like an external edit).

export interface ReconcileInput {
  /** Content the buffer was last synced to (merge base). null = never loaded. */
  base: string | null
  /** Current editor buffer (user edits). */
  local: string
  /** Freshly-read disk content. */
  incoming: string
  /** Content THIS mount last wrote to disk (echo marker). null = nothing written. */
  lastWritten: string | null
}

export type ReconcileAction =
  | { action: 'load'; nextBase: string } // adopt `incoming` into the buffer
  | { action: 'keep'; nextBase: string } // leave the buffer as-is, advance base
  | { action: 'conflict' } //               disk + buffer diverged → banner

export function reconcileEditorContent(input: ReconcileInput): ReconcileAction {
  const { base, local, incoming, lastWritten } = input
  // Never loaded yet (fresh mount / just switched files): always adopt disk so a
  // leftover write from a prior mount can never leave the editor blank.
  if (base === null) return { action: 'load', nextBase: incoming }
  // Disk unchanged from our base: nothing to do.
  if (incoming === base) return { action: 'keep', nextBase: base }
  // Disk changed, but it is the echo of our own write: keep the buffer (the user
  // may have typed more since the write was issued) and advance the base.
  if (lastWritten !== null && incoming === lastWritten) {
    return { action: 'keep', nextBase: incoming }
  }
  // Disk changed and the buffer has no unsaved edits beyond the base: adopt disk.
  if (local === base) return { action: 'load', nextBase: incoming }
  // Disk changed AND the buffer has unsaved edits: genuine external conflict.
  return { action: 'conflict' }
}
