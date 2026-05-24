import { ipcMain } from 'electron'
import { settingsStore } from '../stores/settings-store'
import type { IpcRequest, Theme } from '../../shared/ipc-contract'

export function wireSettingsHandlers(): void {
  ipcMain.handle('settings:get-theme', async (): Promise<Theme> => {
    return settingsStore.get('theme')
  })

  ipcMain.handle(
    'settings:set-theme',
    async (_e, input: IpcRequest['settings:set-theme']): Promise<void> => {
      settingsStore.set('theme', input.theme)
    },
  )
}
