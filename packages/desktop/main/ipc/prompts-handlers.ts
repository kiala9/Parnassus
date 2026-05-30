import { BrowserWindow, ipcMain, shell } from 'electron'
import path from 'node:path'
import type { IpcRequest, IpcResponse, RoleBindings } from '../../shared/ipc-contract'
import { createPromptStore } from '../prompts/prompt-store'
import { createRoleBindingsStore } from '../prompts/role-bindings-store'

const DEFAULT_ROLE_BINDINGS: RoleBindings = {
  system: 'system-default',
  plan: 'plan-mode',
  sideChat: 'side-chat',
}

function broadcastPromptsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('event:prompts-changed', undefined)
  }
}

export interface WirePromptsHandlersOptions {
  userDataDir: string
  builtinDir: string
}

let store: ReturnType<typeof createPromptStore> | null = null

/** Accessor for the singleton prompt store (used by editor-prompt handlers). */
export function getPromptStore(): NonNullable<typeof store> {
  if (!store) throw new Error('prompt store not initialized')
  return store
}
let bindings: ReturnType<typeof createRoleBindingsStore> | null = null

function requireStores(): {
  store: NonNullable<typeof store>
  bindings: NonNullable<typeof bindings>
} {
  if (!store || !bindings) {
    throw new Error('prompts IPC handlers are not wired')
  }
  return { store, bindings }
}

export async function wirePromptsHandlers(
  options: WirePromptsHandlersOptions,
): Promise<void> {
  store = createPromptStore(options)
  bindings = createRoleBindingsStore({
    storePath: path.join(options.userDataDir, 'parnassus-prompts.json'),
  })
  await store.init()

  ipcMain.handle('prompts:list', async (): Promise<IpcResponse['prompts:list']> => {
    const { store: promptStore, bindings: bindingsStore } = requireStores()
    const prompts = await promptStore.list()
    const roleBindings = bindingsStore.get()
    return { prompts, roleBindings }
  })

  ipcMain.handle(
    'prompts:get',
    async (
      _e,
      input: IpcRequest['prompts:get'],
    ): Promise<IpcResponse['prompts:get']> => {
      const { store: promptStore } = requireStores()
      const prompt = await promptStore.get(input.id)
      if (!prompt) throw new Error(`prompts:get: not found: ${input.id}`)
      return prompt
    },
  )

  ipcMain.handle(
    'prompts:update',
    async (
      _e,
      input: IpcRequest['prompts:update'],
    ): Promise<IpcResponse['prompts:update']> => {
      const { store: promptStore } = requireStores()
      const out = await promptStore.update(input.id, input.body, input.metaPatch)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:add-custom',
    async (
      _e,
      input: IpcRequest['prompts:add-custom'],
    ): Promise<IpcResponse['prompts:add-custom']> => {
      const { store: promptStore } = requireStores()
      const out = await promptStore.addCustom(input)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:delete-custom',
    async (
      _e,
      input: IpcRequest['prompts:delete-custom'],
    ): Promise<IpcResponse['prompts:delete-custom']> => {
      const { store: promptStore, bindings: bindingsStore } = requireStores()
      const roleBindings = bindingsStore.get()
      for (const role of ['system', 'plan', 'sideChat'] as const) {
        if (roleBindings[role] === input.id) {
          bindingsStore.set(role, DEFAULT_ROLE_BINDINGS[role])
        }
      }
      await promptStore.deleteCustom(input.id)
      broadcastPromptsChanged()
    },
  )

  ipcMain.handle(
    'prompts:reset',
    async (
      _e,
      input: IpcRequest['prompts:reset'],
    ): Promise<IpcResponse['prompts:reset']> => {
      const { store: promptStore } = requireStores()
      const out = await promptStore.reset(input.id)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:set-role-binding',
    async (
      _e,
      input: IpcRequest['prompts:set-role-binding'],
    ): Promise<IpcResponse['prompts:set-role-binding']> => {
      const { store: promptStore, bindings: bindingsStore } = requireStores()
      const prompt = await promptStore.get(input.promptId)
      if (!prompt) {
        throw new Error(`prompts:set-role-binding: prompt not found: ${input.promptId}`)
      }
      const out = bindingsStore.set(input.role, input.promptId)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:reveal-in-folder',
    async (
      _e,
      input: IpcRequest['prompts:reveal-in-folder'],
    ): Promise<IpcResponse['prompts:reveal-in-folder']> => {
      const { store: promptStore } = requireStores()
      const absolutePath = await promptStore.absolutePathOf(input.id)
      if (absolutePath) shell.showItemInFolder(absolutePath)
    },
  )
}
