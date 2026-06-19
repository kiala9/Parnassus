import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
  PromptBindingStoreShapeSchema,
  type PromptBindingEntry,
  type PromptBindingStoreShape,
} from '@muses/writing-contracts'

export interface PromptBindingStoreOptions {
  storePath: string
}

export interface PromptBindingListEntry extends PromptBindingEntry {
  entryId: string
}

export interface PromptBindingStore {
  list(): PromptBindingListEntry[]
  read(entryId: string): PromptBindingListEntry | null
  set(entryId: string, input: { bookId: string; enabledPromptIds: string[] }): void
  remove(entryId: string): void
  raw(): PromptBindingStoreShape
}

const DEFAULT_SHAPE: PromptBindingStoreShape = {
  schemaVersion: 1,
  bindings: {},
}

export function createPromptBindingStore(
  options: PromptBindingStoreOptions,
): PromptBindingStore {
  function readShape(): PromptBindingStoreShape {
    if (!existsSync(options.storePath)) return cloneShape(DEFAULT_SHAPE)
    try {
      const parsed = JSON.parse(readFileSync(options.storePath, 'utf-8')) as unknown
      const result = PromptBindingStoreShapeSchema.safeParse(parsed)
      if (result.success) return result.data
    } catch {
      return cloneShape(DEFAULT_SHAPE)
    }
    return cloneShape(DEFAULT_SHAPE)
  }

  function writeShape(shape: PromptBindingStoreShape): void {
    mkdirSync(path.dirname(options.storePath), { recursive: true })
    const tmpPath = `${options.storePath}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(shape, null, 2)}\n`, 'utf-8')
    renameSync(tmpPath, options.storePath)
  }

  return {
    list() {
      const shape = readShape()
      return Object.entries(shape.bindings).map(([entryId, entry]) => ({
        entryId,
        ...entry,
      }))
    },

    read(entryId) {
      const entry = readShape().bindings[entryId]
      if (!entry) return null
      return { entryId, ...entry }
    },

    set(entryId, input) {
      const shape = readShape()
      const now = new Date().toISOString()
      shape.bindings[entryId] = {
        bookId: input.bookId,
        enabledPromptIds: input.enabledPromptIds,
        updatedAt: now,
      }
      writeShape(shape)
    },

    remove(entryId) {
      const shape = readShape()
      if (!shape.bindings[entryId]) return
      delete shape.bindings[entryId]
      writeShape(shape)
    },

    raw() {
      return readShape()
    },
  }
}

function cloneShape(shape: PromptBindingStoreShape): PromptBindingStoreShape {
  return {
    schemaVersion: 1,
    bindings: { ...shape.bindings },
  }
}
