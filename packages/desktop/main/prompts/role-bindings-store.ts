import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { RoleBindings } from '../../shared/ipc-contract'

interface StoreShape {
  schemaVersion: 1
  roleBindings: RoleBindings
}

const DEFAULTS: RoleBindings = {
  system: 'system-default',
  plan: 'plan-mode',
  sideChat: 'side-chat',
}

export interface RoleBindingsStoreOptions {
  storePath: string                       // absolute path to parnassus-prompts.json
}

export function createRoleBindingsStore(options: RoleBindingsStoreOptions) {
  function read(): StoreShape {
    if (!existsSync(options.storePath)) {
      return { schemaVersion: 1, roleBindings: { ...DEFAULTS } }
    }
    try {
      const raw = readFileSync(options.storePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoreShape>
      const rb = (parsed.roleBindings ?? {}) as Partial<RoleBindings>
      return {
        schemaVersion: 1,
        roleBindings: {
          system: typeof rb.system === 'string' && rb.system ? rb.system : DEFAULTS.system,
          plan: typeof rb.plan === 'string' && rb.plan ? rb.plan : DEFAULTS.plan,
          sideChat: typeof rb.sideChat === 'string' && rb.sideChat ? rb.sideChat : DEFAULTS.sideChat,
        },
      }
    } catch {
      return { schemaVersion: 1, roleBindings: { ...DEFAULTS } }
    }
  }

  function write(shape: StoreShape): void {
    mkdirSync(path.dirname(options.storePath), { recursive: true })
    writeFileSync(options.storePath, `${JSON.stringify(shape, null, 2)}\n`, 'utf-8')
  }

  return {
    get(): RoleBindings {
      return read().roleBindings
    },
    set(role: keyof RoleBindings, promptId: string): RoleBindings {
      const cur = read()
      cur.roleBindings[role] = promptId
      write(cur)
      return { ...cur.roleBindings }
    },
    setAll(rb: RoleBindings): RoleBindings {
      write({ schemaVersion: 1, roleBindings: { ...rb } })
      return { ...rb }
    },
  }
}

export type RoleBindingsStore = ReturnType<typeof createRoleBindingsStore>
