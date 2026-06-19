import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
  PromptTemplateSidecarSchema,
  type PromptRevision,
  type PromptRevisionTrigger,
  type PromptTemplateSidecar,
  type PromptVariable,
} from '@muses/writing-contracts'
import type { Prompt } from '../../shared/ipc-contract'

export interface PromptTemplateStoreOptions {
  sidecarPath: string
  promptsRoot: string
}

export interface PromptTemplateProjection extends Prompt {
  revision: number
  variables: PromptVariable[]
  updatedAt: string
}

export interface PromptTemplateStore {
  readSidecar(): PromptTemplateSidecar
  getMeta(promptId: string): { revision: number; variables: PromptVariable[]; updatedAt: string }
  bumpRevision(
    promptId: string,
    body: string,
    opts: { trigger: PromptRevisionTrigger; label?: string; baselineBody?: string },
  ): number
  setVariables(promptId: string, variables: PromptVariable[]): void
  clear(promptId: string): void
  readRevisions(promptId: string): PromptRevision[]
  getRevisionBody(promptId: string, revision: number): string | null
  restoreRevision(promptId: string, revision: number): { body: string } | null
  projectTemplates(prompts: Prompt[]): PromptTemplateProjection[]
  onUpdate(promptId: string, oldBody: string, newBody: string): void
  onAddCustom(promptId: string, body: string): void
  onDeleteCustom(promptId: string): void
  onReset(promptId: string): void
}

const DEFAULT_SIDECAR: PromptTemplateSidecar = {
  schemaVersion: 1,
  meta: {},
  revisions: {},
}

export function createPromptTemplateStore(
  options: PromptTemplateStoreOptions,
): PromptTemplateStore {
  function readSidecar(): PromptTemplateSidecar {
    if (!existsSync(options.sidecarPath)) return cloneSidecar(DEFAULT_SIDECAR)
    try {
      const parsed = JSON.parse(readFileSync(options.sidecarPath, 'utf-8')) as unknown
      const result = PromptTemplateSidecarSchema.safeParse(parsed)
      if (result.success) return result.data
    } catch {
      return cloneSidecar(DEFAULT_SIDECAR)
    }
    return cloneSidecar(DEFAULT_SIDECAR)
  }

  function writeSidecar(shape: PromptTemplateSidecar): void {
    mkdirSync(path.dirname(options.sidecarPath), { recursive: true })
    const tmpPath = `${options.sidecarPath}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(shape, null, 2)}\n`, 'utf-8')
    renameSync(tmpPath, options.sidecarPath)
  }

  function appendRevision(
    sidecar: PromptTemplateSidecar,
    promptId: string,
    revision: number,
    body: string,
    opts: { trigger: PromptRevisionTrigger; label?: string; changedAt: string },
  ): void {
    const next: PromptRevision = {
      revision,
      body,
      changedAt: opts.changedAt,
      trigger: opts.trigger,
    }
    if (opts.label !== undefined) next.label = opts.label
    sidecar.revisions[promptId] = [
      ...(sidecar.revisions[promptId] ?? []),
      next,
    ]
  }

  return {
    readSidecar,

    getMeta(promptId) {
      const meta = readSidecar().meta[promptId]
      return meta
        ? {
            revision: meta.revision,
            variables: meta.variables ?? [],
            updatedAt: meta.updatedAt,
          }
        : { revision: 1, variables: [], updatedAt: '' }
    },

    bumpRevision(promptId, body, opts) {
      const sidecar = readSidecar()
      const now = new Date().toISOString()
      const existingMeta = sidecar.meta[promptId]
      const variables = existingMeta?.variables ?? []
      let revision: number

      if (!existingMeta && opts.baselineBody !== undefined) {
        appendRevision(sidecar, promptId, 1, opts.baselineBody, {
          trigger: opts.trigger,
          changedAt: now,
        })
        revision = 2
      } else if (!existingMeta) {
        revision = 1
      } else {
        revision = existingMeta.revision + 1
      }

      appendRevision(sidecar, promptId, revision, body, {
        trigger: opts.trigger,
        changedAt: now,
        ...(opts.label !== undefined ? { label: opts.label } : {}),
      })
      sidecar.meta[promptId] = {
        revision,
        variables,
        updatedAt: now,
      }
      writeSidecar(sidecar)
      return revision
    },

    setVariables(promptId, variables) {
      const sidecar = readSidecar()
      const now = new Date().toISOString()
      const existingMeta = sidecar.meta[promptId]
      sidecar.meta[promptId] = {
        revision: existingMeta?.revision ?? 1,
        variables,
        updatedAt: now,
      }
      writeSidecar(sidecar)
    },

    clear(promptId) {
      const sidecar = readSidecar()
      delete sidecar.meta[promptId]
      delete sidecar.revisions[promptId]
      writeSidecar(sidecar)
    },

    readRevisions(promptId) {
      return [...(readSidecar().revisions[promptId] ?? [])]
        .sort((a, b) => a.revision - b.revision)
    },

    getRevisionBody(promptId, revision) {
      return this.readRevisions(promptId).find((r) => r.revision === revision)?.body ?? null
    },

    restoreRevision(promptId, revision) {
      const body = this.getRevisionBody(promptId, revision)
      return body === null ? null : { body }
    },

    projectTemplates(prompts) {
      const sidecar = readSidecar()
      return prompts.map((prompt) => {
        const meta = sidecar.meta[prompt.id]
        return {
          ...prompt,
          revision: meta?.revision ?? 1,
          variables: meta?.variables ?? [],
          updatedAt: meta?.updatedAt ?? promptMtime(options.promptsRoot, prompt.filePath),
        }
      })
    },

    onUpdate(promptId, oldBody, newBody) {
      this.bumpRevision(promptId, newBody, {
        trigger: 'auto',
        baselineBody: oldBody,
      })
    },

    onAddCustom(promptId, body) {
      this.bumpRevision(promptId, body, { trigger: 'auto' })
    },

    onDeleteCustom(promptId) {
      this.clear(promptId)
    },

    onReset(promptId) {
      this.clear(promptId)
    },
  }
}

function cloneSidecar(shape: PromptTemplateSidecar): PromptTemplateSidecar {
  return {
    schemaVersion: 1,
    meta: { ...shape.meta },
    revisions: Object.fromEntries(
      Object.entries(shape.revisions).map(([key, revisions]) => [key, [...revisions]]),
    ),
  }
}

function promptMtime(promptsRoot: string, filePath: string): string {
  try {
    return statSync(path.join(promptsRoot, filePath)).mtime.toISOString()
  } catch {
    return ''
  }
}
