import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  CodexStore,
  checkCodexInternalIntegrity,
  seedCodexFromRuntime,
} from '@muses/writing-core'
import type {
  CodexEntry,
  CodexEntryInput,
  RuntimeState,
} from '@muses/writing-contracts'
import type {
  CodexHistoryRef,
  CodexIntegrityReport,
  CodexChangeReason,
} from '../../shared/ipc-contract.js'

export interface CodexHandlersDeps {
  /**
   * Returns the single CodexStore instance held by BookManager for the
   * current book (the same instance injected into the Pipeline). null when
   * no book is open or bookId does not match the current book. CodexHandlers
   * MUST NOT self-load a separate store — a second instance would diverge
   * from the Pipeline's in-memory index (renderer edits invisible to the
   * Composer/Writer).
   */
  getCodexStore: (bookId: string) => CodexStore | null
  /** Current RuntimeState for codex:seed; null when no book is active. */
  getRuntimeState: (bookId: string) => RuntimeState | null
  /**
   * Flip RuntimeState.codexSeeded to true + persist (via Pipeline's
   * snapshotStore). Called after a successful seed so the Composer/Planner
   * role source switches from legacy bookBible.roles to the Codex (HR5).
   */
  markCodexSeeded: (bookId: string) => void
}

export class CodexHandlers {
  constructor(private readonly deps: CodexHandlersDeps) {}

  /** Resolve the BookManager-owned store for the current book. */
  private store(bookId: string): CodexStore {
    const s = this.deps.getCodexStore(bookId)
    if (!s) throw new Error(`codex: no active book store for ${bookId}`)
    return s
  }

  private emit(
    e: IpcMainInvokeEvent,
    bookId: string,
    reason: CodexChangeReason,
    id?: string,
  ): void {
    e.sender.send('event:codex-changed', { bookId, id, reason })
  }

  list(bookId: string): CodexEntry[] {
    return this.store(bookId).list()
  }

  read(bookId: string, id: string): CodexEntry | null {
    return this.store(bookId).get(id)
  }

  upsert(e: IpcMainInvokeEvent, bookId: string, entry: CodexEntryInput): CodexEntry {
    const saved = this.store(bookId).upsert(entry, 'manual')
    this.emit(e, bookId, 'upsert', saved.id)
    return saved
  }

  delete(
    e: IpcMainInvokeEvent,
    bookId: string,
    id: string,
  ): { deleted: boolean; report: CodexIntegrityReport } {
    const { deleted, internalDangling } = this.store(bookId).delete(id)
    if (deleted) this.emit(e, bookId, 'delete', id)
    return { deleted, report: { internalDangling } }
  }

  history(bookId: string, id: string): CodexHistoryRef[] {
    return this.store(bookId).history(id)
  }

  integrity(bookId: string): CodexIntegrityReport {
    return { internalDangling: checkCodexInternalIntegrity(this.store(bookId)) }
  }

  /**
   * First-open seeding. Writes migrated Codex entries from RuntimeState into
   * the BookManager-owned store, then flips codexSeeded=true + persists via
   * Pipeline so the Composer/Planner switches from legacy roles to the Codex
   * (HR5). Safe + idempotent (seedCodexFromRuntime skips already-present
   * deterministic ids; markCodexSeeded is a no-op when already seeded).
   */
  seed(e: IpcMainInvokeEvent, bookId: string): { seeded: number } {
    const state = this.deps.getRuntimeState(bookId)
    if (!state) return { seeded: 0 }
    const { seeded } = seedCodexFromRuntime(state, this.store(bookId))
    if (seeded > 0) {
      this.emit(e, bookId, 'seed')
      this.deps.markCodexSeeded(bookId)
    }
    return { seeded }
  }
}

export function wireCodexHandlers(deps: CodexHandlersDeps): CodexHandlers {
  const h = new CodexHandlers(deps)
  ipcMain.handle('codex:list', (_e, i: { bookId: string }) => h.list(i.bookId))
  ipcMain.handle('codex:read', (_e, i: { bookId: string; id: string }) => h.read(i.bookId, i.id))
  ipcMain.handle('codex:upsert', (e, i: { bookId: string; entry: CodexEntryInput }) =>
    h.upsert(e, i.bookId, i.entry),
  )
  ipcMain.handle('codex:delete', (e, i: { bookId: string; id: string }) => h.delete(e, i.bookId, i.id))
  ipcMain.handle('codex:history', (_e, i: { bookId: string; id: string }) => h.history(i.bookId, i.id))
  ipcMain.handle('codex:seed', (e, i: { bookId: string }) => h.seed(e, i.bookId))
  ipcMain.handle('codex:integrity', (_e, i: { bookId: string }) => h.integrity(i.bookId))
  return h
}
