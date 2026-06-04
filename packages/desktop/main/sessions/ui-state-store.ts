import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { UiState } from '../../shared/session'
import { EMPTY_UI_STATE } from '../../shared/session'

export interface UiStateStoreOptions {
  /** Absolute path to ~/.parnassus/scratch-ui-state.json */
  scratchPath: string
}

/**
 * Internal scope used by UiStateStore. Differs from IPC-level ScopeRef:
 * the store needs the filesystem path, not the logical bookId. The handler
 * layer translates.
 */
export type UiStateScope = { kind: 'scratch' } | { kind: 'book'; bookRoot: string }

export class UiStateStore {
  private readonly scratchPath: string

  constructor(opts: UiStateStoreOptions) {
    this.scratchPath = opts.scratchPath
  }

  read(scope: UiStateScope): UiState {
    const path = this.pathFor(scope)
    if (!existsSync(path)) return EMPTY_UI_STATE
    try {
      const raw = readFileSync(path, 'utf8')
      const parsed = JSON.parse(raw) as Partial<UiState>
      const out: UiState = {
        openTabs: Array.isArray(parsed.openTabs) ? parsed.openTabs : [],
        activeTabId: parsed.activeTabId ?? null,
      }
      // P3-2: passthrough optional editorTabs slice. Defensive — only accept
      // it if shape matches; malformed legacy hand-edits get dropped silently.
      const et = parsed.editorTabs
      if (
        et &&
        typeof et === 'object' &&
        Array.isArray((et as { openFiles?: unknown }).openFiles)
      ) {
        const openFiles = (et as {
          openFiles: Array<{ id?: unknown; relPath?: unknown; title?: unknown }>
        }).openFiles
          .filter(
            (f) => typeof f?.id === 'string' && typeof f?.relPath === 'string',
          )
          .map((f) => {
            const title = typeof f.title === 'string' ? f.title.trim() : ''
            return {
              id: f.id as string,
              relPath: f.relPath as string,
              ...(title ? { title } : {}),
            }
          })
        const activeFileId =
          typeof (et as { activeFileId?: unknown }).activeFileId === 'string'
            ? ((et as { activeFileId: string }).activeFileId)
            : null
        out.editorTabs = { openFiles, activeFileId }
      }
      return out
    } catch {
      return EMPTY_UI_STATE
    }
  }

  write(scope: UiStateScope, patch: Partial<UiState>): void {
    const existing = this.read(scope)
    const merged: UiState = { ...existing, ...patch }
    const path = this.pathFor(scope)
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private pathFor(scope: UiStateScope): string {
    if (scope.kind === 'scratch') return this.scratchPath
    return join(scope.bookRoot, '.swarm', 'ui-state.json')
  }
}
