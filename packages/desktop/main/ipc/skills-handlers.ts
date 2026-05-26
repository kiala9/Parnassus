import { BrowserWindow, ipcMain, shell } from 'electron'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import { createSkillStore } from '../skills/skill-store'

function broadcastSkillsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('event:skills-changed', undefined)
  }
}

export interface WireSkillsHandlersOptions {
  userDataDir: string
  builtinDir: string
}

let store: ReturnType<typeof createSkillStore> | null = null

function requireStore(): NonNullable<typeof store> {
  if (!store) throw new Error('skills IPC handlers are not wired')
  return store
}

export async function wireSkillsHandlers(options: WireSkillsHandlersOptions): Promise<void> {
  store = createSkillStore(options)
  await store.init()

  ipcMain.handle('skills:list', async (): Promise<IpcResponse['skills:list']> => {
    return requireStore().list()
  })

  ipcMain.handle(
    'skills:get',
    async (_e, input: IpcRequest['skills:get']): Promise<IpcResponse['skills:get']> => {
      const sk = await requireStore().get(input.name)
      if (!sk) throw new Error(`skills:get: not found: ${input.name}`)
      return sk
    },
  )

  ipcMain.handle(
    'skills:update',
    async (_e, input: IpcRequest['skills:update']): Promise<IpcResponse['skills:update']> => {
      const out = await requireStore().update(input.name, input.body, input.metaPatch)
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:add-custom',
    async (_e, input: IpcRequest['skills:add-custom']): Promise<IpcResponse['skills:add-custom']> => {
      const out = await requireStore().addCustom({
        name: input.name,
        label: input.label,
        description: input.description,
        body: input.body,
        ...(input.short ? { short: input.short } : {}),
        ...(input.triggers ? { triggers: input.triggers } : {}),
        ...(input.tools ? { tools: input.tools } : {}),
      })
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:delete-custom',
    async (_e, input: IpcRequest['skills:delete-custom']): Promise<IpcResponse['skills:delete-custom']> => {
      await requireStore().deleteCustom(input.name)
      broadcastSkillsChanged()
    },
  )

  ipcMain.handle(
    'skills:set-enabled',
    async (_e, input: IpcRequest['skills:set-enabled']): Promise<IpcResponse['skills:set-enabled']> => {
      // Boolean-only path: input.enabled === true coercion ignores any injection attempts
      const out = await requireStore().setEnabled(input.name, input.enabled === true)
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:reveal-in-folder',
    async (_e, input: IpcRequest['skills:reveal-in-folder']): Promise<IpcResponse['skills:reveal-in-folder']> => {
      const abs = await requireStore().absolutePathOf(input.name)
      if (abs) shell.showItemInFolder(abs)
    },
  )
}
