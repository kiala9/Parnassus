import { BrowserWindow, ipcMain } from 'electron'
import { providerStore } from '../providers/provider-store'
import { RouterConfigSchema, type RouterConfig } from '@muses/writing-contracts'

function broadcastRoutingUpdated(config: RouterConfig): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:routing-updated', config)
  }
}

export function registerRoutingHandlers(): void {
  ipcMain.handle('routing:get', async () => {
    return providerStore.getRoutingConfig()
  })

  ipcMain.handle('routing:set', async (_evt, payload: unknown) => {
    const cfg = RouterConfigSchema.parse(payload)
    providerStore.setRoutingConfig(cfg)
    broadcastRoutingUpdated(cfg)
    return { ok: true }
  })
}
