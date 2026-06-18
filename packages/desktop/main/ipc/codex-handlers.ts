import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  CodexStore,
  checkCodexInternalIntegrity,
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
  getBookRoot: (bookId: string) => string
  /** Current RuntimeState for codex:seed; null when no book is active. */
  getRuntimeState: (bookId: string) => RuntimeState | null
}

export class CodexHandlers {
  private stores = new Map<string, CodexStore>()
  constructor(private readonly deps: CodexHandlersDeps) {}

  /** Lazily load + cache one CodexStore per book (keeps the in-memory index). */
  private store(bookId: string): CodexStore {
    let s = this.stores.get(bookId)
    if (!s) {
      s = CodexStore.load(this.deps.getBookRoot(bookId))
      this.stores.set(bookId, s)
    }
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
   * First-open seeding. Writes migrated Codex entries from RuntimeState.
   * Does NOT flip RuntimeState.codexSeeded or switch the Composer — that is
   * S3 (pipeline integration). Safe + idempotent (seedCodexFromRuntime skips
   * already-present deterministic ids).
   *
   * DEVIATION (tuna-approved, 2026-06-18): seedCodexFromRuntime (S2) has not
   * landed yet. This handler is stubbed to {seeded:0} + no broadcast until S2
   * backfills the real call. When S2 lands, replace the body with:
   *   const state = this.deps.getRuntimeState(bookId);
   *   if (!state) return { seeded: 0 };
   *   const { seeded } = seedCodexFromRuntime(state, this.store(bookId));
   *   if (seeded > 0) this.emit(e, bookId, "seed");
   *   return { seeded };
   */
  seed(_e: IpcMainInvokeEvent, _bookId: string): { seeded: number } {
    return { seeded: 0 }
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
