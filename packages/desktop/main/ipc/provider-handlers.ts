import { ipcMain, BrowserWindow } from 'electron'
import { providerStore } from '../providers/provider-store'
import { createClientFromProfile } from '../providers/openai-like-provider-factory'
import type {
  IpcRequest,
  IpcResponse,
} from '../../shared/ipc-contract'

/**
 * Fire event:provider-changed to all renderer windows after every mutation.
 * useProviders subscribes so all hook instances (titlebar ProviderBadge,
 * CanvasView's hasActiveProvider banner, settings ProviderList,
 * BeginChapterButton) stay in sync without each owner manually invoking refresh.
 */
function broadcastProviderChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('event:provider-changed', null)
  }
}

export function wireProviderHandlers(): void {
  ipcMain.handle(
    'provider:list',
    async (): Promise<IpcResponse['provider:list']> => providerStore.list(),
  )

  ipcMain.handle(
    'provider:add',
    async (_e, profile: IpcRequest['provider:add']): Promise<IpcResponse['provider:add']> => {
      const saved = providerStore.add(profile)
      broadcastProviderChanged()
      return saved
    },
  )

  ipcMain.handle('provider:remove', async (_e, input: IpcRequest['provider:remove']) => {
    providerStore.remove(input.id)
    broadcastProviderChanged()
  })

  ipcMain.handle('provider:set-active', async (_e, input: IpcRequest['provider:set-active']) => {
    providerStore.setActive(input.id)
    broadcastProviderChanged()
  })

  ipcMain.handle(
    'provider:test',
    async (_e, input: IpcRequest['provider:test']): Promise<IpcResponse['provider:test']> => {
      const profile = providerStore
        .listWithKeys()
        .find((p) => p.id === input.id)
      if (!profile) {
        return { ok: false, latencyMs: 0, error: 'profile not found' }
      }
      const client = createClientFromProfile(profile)
      const t0 = Date.now()
      try {
        const r = await client.chat(
          [{ role: 'user', content: 'ping' }],
          {
            provider: 'openai-like',
            model: profile.defaultModel,
            temperature: 0,
          },
        )
        const latencyMs = Date.now() - t0
        return r.content
          ? { ok: true, latencyMs, modelEcho: profile.defaultModel }
          : {
              ok: true,
              latencyMs,
              modelEcho: profile.defaultModel,
              error: 'empty content',
            }
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - t0,
          error: e instanceof Error ? e.message : String(e),
        }
      }
    },
  )
}
