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
