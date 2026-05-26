import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'node:fs/promises'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'

export function wireDialogHandlers(): void {
  ipcMain.handle(
    'dialog:pick-folder',
    async (e): Promise<IpcResponse['dialog:pick-folder']> => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const result = win
        ? await dialog.showOpenDialog(win, {
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            properties: ['openDirectory', 'createDirectory'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { path: null }
      }
      return { path: result.filePaths[0]! }
    },
  )

  ipcMain.handle(
    'dialog:save-text-file',
    async (
      _e,
      input: IpcRequest['dialog:save-text-file'],
    ): Promise<IpcResponse['dialog:save-text-file']> => {
      const win = BrowserWindow.getFocusedWindow()
      if (!win) return { path: null }
      const result = await dialog.showSaveDialog(win, {
        ...(input.defaultName !== undefined ? { defaultPath: input.defaultName } : {}),
        filters: input.filters ?? [
          { name: 'Text', extensions: ['txt'] },
          { name: 'All', extensions: ['*'] },
        ],
      })
      if (result.canceled || !result.filePath) return { path: null }
      await writeFile(result.filePath, input.content, 'utf-8')
      return { path: result.filePath }
    },
  )
}
