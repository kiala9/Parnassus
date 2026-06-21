import { ipcMain } from 'electron'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import type { PromptBindingStore } from '../prompts/prompt-binding-store'
import type { BookshelfStore } from '../book/bookshelf-store'

export interface WirePromptBindingHandlersOptions {
  store: PromptBindingStore
  bookshelfStore: BookshelfStore
}

export function wirePromptBindingHandlers(
  options: WirePromptBindingHandlersOptions,
): void {
  const { store, bookshelfStore } = options

  ipcMain.handle(
    'prompt-binding:list',
    async (): Promise<IpcResponse['prompt-binding:list']> => {
      return store.list()
    },
  )

  ipcMain.handle(
    'prompt-binding:set',
    async (
      _e,
      input: IpcRequest['prompt-binding:set'],
    ): Promise<IpcResponse['prompt-binding:set']> => {
      if (!bookshelfStore.read(input.entryId)) {
        console.warn(
          `[prompt-binding:set] entryId ${input.entryId} not found in bookshelf index - binding stored anyway for rebuild validation`,
        )
      }
      store.set(input.entryId, {
        bookId: input.bookId,
        enabledPromptIds: input.enabledPromptIds,
      })
      const entry = store.read(input.entryId)
      if (!entry) throw new Error(`[prompt-binding:set] failed to read back entry: ${input.entryId}`)
      return entry
    },
  )

  ipcMain.handle(
    'prompt-binding:remove',
    async (
      _e,
      input: IpcRequest['prompt-binding:remove'],
    ): Promise<IpcResponse['prompt-binding:remove']> => {
      store.remove(input.entryId)
    },
  )
}
