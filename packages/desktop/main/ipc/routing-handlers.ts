import { BrowserWindow, ipcMain } from 'electron'
import { providerStore } from '../providers/provider-store'
import { RouterConfigSchema, type RouterConfig } from '@muses/writing-contracts'

function broadcastRoutingUpdated(config: RouterConfig): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:routing-updated', config)
  }
}

function parseRoutingConfigPayload(payload: unknown): RouterConfig {
  return RouterConfigSchema.parse(payload)
}

export function registerRoutingHandlers(): void {
  ipcMain.handle('routing:get', async () => {
    return providerStore.getRoutingConfig()
  })

  ipcMain.handle('routing:set', async (_evt, payload: unknown) => {
    const cfg = parseRoutingConfigPayload(payload)
    providerStore.setRoutingConfig(cfg)
    broadcastRoutingUpdated(cfg)
    return { ok: true }
  })
}
