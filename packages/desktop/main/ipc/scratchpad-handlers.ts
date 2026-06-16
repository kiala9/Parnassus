import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { createEmptyScratchpad, loadScratchpad, saveScratchpad } from '@muses/writing-core'
import type { ScratchpadDocument } from '@muses/writing-contracts'

export interface ScratchpadHandlersDeps {
  getBookRoot: (bookId: string) => string
}

interface ScratchpadLoadInput {
  bookId: string
}

interface ScratchpadSaveInput {
  bookId: string
  notes: string
}

interface ScratchpadChangedPayload {
  bookId: string
  doc: ScratchpadDocument
}

export function wireScratchpadHandlers(deps: ScratchpadHandlersDeps): void {
  ipcMain.handle('scratchpad:load', async (_event: IpcMainInvokeEvent, input: ScratchpadLoadInput): Promise<ScratchpadDocument> => {
    const existing = await loadScratchpad(deps.getBookRoot(input.bookId))
    return existing ?? createEmptyScratchpad()
  })

  ipcMain.handle('scratchpad:save', async (event: IpcMainInvokeEvent, input: ScratchpadSaveInput): Promise<ScratchpadDocument> => {
    const doc: ScratchpadDocument = {
      schemaVersion: 1,
      notes: input.notes,
      updatedAt: new Date().toISOString(),
    }

    await saveScratchpad(deps.getBookRoot(input.bookId), doc)
    const payload: ScratchpadChangedPayload = { bookId: input.bookId, doc }
    event.sender.send('scratchpad:changed', payload)
    return doc
  })
}
