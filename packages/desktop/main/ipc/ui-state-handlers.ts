import { ipcMain } from 'electron'
import type {
  IpcRequest,
  IpcResponse,
} from '../../shared/ipc-contract'
import type { UiStateStore } from '../sessions/ui-state-store'

interface BookManagerLike {
  getCurrent(): { summary: { path: string; bookId: string } } | null
}

export interface UiStateHandlersDeps {
  store: UiStateStore
  bookManager: BookManagerLike
  /**
   * Optional broader lookup: bookId → bookRoot, consulting both the in-memory
   * `bookManager.current` AND the persisted `bookStore.recent` list. When
   * provided, used in preference to the legacy "current must match" check —
   * which is needed for cross-book ui-state operations like the pre-write
   * technique in App.openSessionFromSidebar case D (write target book's
   * ui-state BEFORE actually switching scope to it).
   */
  resolveBookRoot?: (bookId: string) => string | null
}

export class UiStateHandlers {
  constructor(private readonly deps: UiStateHandlersDeps) {}

  async read(input: IpcRequest['ui-state:read']): Promise<IpcResponse['ui-state:read']> {
    if (input.scope.kind === 'scratch') {
      return this.deps.store.read({ kind: 'scratch' })
    }
    const bookRoot = this.resolveBookRoot(input.scope.bookId)
    return this.deps.store.read({ kind: 'book', bookRoot })
  }

  async write(input: IpcRequest['ui-state:write']): Promise<void> {
    if (input.scope.kind === 'scratch') {
      this.deps.store.write({ kind: 'scratch' }, input.state)
      return
    }
    const bookRoot = this.resolveBookRoot(input.scope.bookId)
    this.deps.store.write({ kind: 'book', bookRoot }, input.state)
  }

  private resolveBookRoot(bookId: string): string {
    // Prefer caller-injected lookup if available (broader: current + recent).
    if (this.deps.resolveBookRoot) {
      const path = this.deps.resolveBookRoot(bookId)
      if (path !== null) return path
      throw new Error(`No book matching ${bookId} in current or recent`)
    }
    // Legacy fallback: current-only check (kept for tests that don't inject).
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== bookId) {
      throw new Error(`No active book matching ${bookId}`)
    }
    return current.summary.path
  }
}

export function wireUiStateHandlers(deps: UiStateHandlersDeps): void {
  const h = new UiStateHandlers(deps)
  ipcMain.handle('ui-state:read', (_e, input: IpcRequest['ui-state:read']) => h.read(input))
  ipcMain.handle('ui-state:write', (_e, input: IpcRequest['ui-state:write']) => h.write(input))
}
