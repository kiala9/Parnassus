import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { IpcResponse } from '../../shared/ipc-contract'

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
}
