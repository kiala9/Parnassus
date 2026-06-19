import { BrowserWindow, ipcMain, shell } from 'electron'
import path from 'node:path'
import type { IpcRequest, IpcResponse, RoleBindings } from '../../shared/ipc-contract'
import { createPromptStore } from '../prompts/prompt-store'
import { createRoleBindingsStore } from '../prompts/role-bindings-store'
import type { PromptTemplateStore } from '../prompts/prompt-template-store'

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
  templateStore: PromptTemplateStore
}

let store: ReturnType<typeof createPromptStore> | null = null

/** Accessor for the singleton prompt store (used by editor-prompt handlers). */
export function getPromptStore(): NonNullable<typeof store> {
  if (!store) throw new Error('prompt store not initialized')
  return store
}
let bindings: ReturnType<typeof createRoleBindingsStore> | null = null
let templateStore: PromptTemplateStore | null = null

function requireStores(): {
  store: NonNullable<typeof store>
  bindings: NonNullable<typeof bindings>
  templateStore: NonNullable<typeof templateStore>
} {
  if (!store || !bindings || !templateStore) {
    throw new Error('prompts IPC handlers are not wired')
  }
  return { store, bindings, templateStore }
}

export async function wirePromptsHandlers(
  options: WirePromptsHandlersOptions,
): Promise<void> {
  store = createPromptStore(options)
  bindings = createRoleBindingsStore({
    storePath: path.join(options.userDataDir, 'parnassus-prompts.json'),
  })
  templateStore = options.templateStore
  await store.init()

  ipcMain.handle('prompts:list', async (): Promise<IpcResponse['prompts:list']> => {
    const { store: promptStore, bindings: bindingsStore } = requireStores()
    const prompts = await promptStore.list()
    const roleBindings = bindingsStore.get()
    return { prompts, roleBindings }
  })

  ipcMain.handle('prompts:list-templates', async (): Promise<IpcResponse['prompts:list-templates']> => {
    const {
      store: promptStore,
      bindings: bindingsStore,
      templateStore: promptTemplateStore,
    } = requireStores()
    const prompts = await promptStore.list()
    const roleBindings = bindingsStore.get()
    return { prompts: promptTemplateStore.projectTemplates(prompts), roleBindings }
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
      const { store: promptStore, templateStore: promptTemplateStore } = requireStores()
      const old = await promptStore.get(input.id)
      if (!old) throw new Error(`prompts:update: not found: ${input.id}`)
      const out = await promptStore.update(input.id, input.body, input.metaPatch)
      promptTemplateStore.onUpdate(input.id, old.body, input.body)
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
      const { store: promptStore, templateStore: promptTemplateStore } = requireStores()
      const out = await promptStore.addCustom(input)
      promptTemplateStore.onAddCustom(out.id, out.body)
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
      const {
        store: promptStore,
        bindings: bindingsStore,
        templateStore: promptTemplateStore,
      } = requireStores()
      const roleBindings = bindingsStore.get()
      for (const role of ['system', 'plan', 'sideChat'] as const) {
        if (roleBindings[role] === input.id) {
          bindingsStore.set(role, DEFAULT_ROLE_BINDINGS[role])
        }
      }
      await promptStore.deleteCustom(input.id)
      promptTemplateStore.onDeleteCustom(input.id)
      broadcastPromptsChanged()
    },
  )

  ipcMain.handle(
    'prompts:reset',
    async (
      _e,
      input: IpcRequest['prompts:reset'],
    ): Promise<IpcResponse['prompts:reset']> => {
      const { store: promptStore, templateStore: promptTemplateStore } = requireStores()
      const out = await promptStore.reset(input.id)
      promptTemplateStore.onReset(input.id)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:read-revisions',
    async (
      _e,
      input: IpcRequest['prompts:read-revisions'],
    ): Promise<IpcResponse['prompts:read-revisions']> => {
      const { templateStore: promptTemplateStore } = requireStores()
      return promptTemplateStore.readRevisions(input.promptId)
    },
  )

  ipcMain.handle(
    'prompts:restore-revision',
    async (
      _e,
      input: IpcRequest['prompts:restore-revision'],
    ): Promise<IpcResponse['prompts:restore-revision']> => {
      const { store: promptStore, templateStore: promptTemplateStore } = requireStores()
      const restored = promptTemplateStore.restoreRevision(input.promptId, input.revision)
      if (!restored) {
        throw new Error(
          `prompts:restore-revision: revision not found: ${input.promptId}#${input.revision}`,
        )
      }
      const out = await promptStore.update(input.promptId, restored.body)
      broadcastPromptsChanged()
      return out
    },
  )

  ipcMain.handle(
    'prompts:update-template-variables',
    async (
      _e,
      input: IpcRequest['prompts:update-template-variables'],
    ): Promise<IpcResponse['prompts:update-template-variables']> => {
      const { store: promptStore, templateStore: promptTemplateStore } = requireStores()
      const prompt = await promptStore.get(input.promptId)
      if (!prompt) {
        throw new Error(`prompts:update-template-variables: not found: ${input.promptId}`)
      }
      promptTemplateStore.setVariables(input.promptId, input.variables)
      const [projected] = promptTemplateStore.projectTemplates([prompt])
      if (!projected) {
        throw new Error(`prompts:update-template-variables: projection failed: ${input.promptId}`)
      }
      broadcastPromptsChanged()
      return projected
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
