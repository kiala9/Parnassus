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
      const parsed = JSON.parse(raw) as UiState
      // Defensive: ensure both fields present even if file was hand-edited
      return {
        openTabs: Array.isArray(parsed.openTabs) ? parsed.openTabs : [],
        activeTabId: parsed.activeTabId ?? null,
      }
    } catch {
      return EMPTY_UI_STATE
    }
  }

  write(scope: UiStateScope, state: UiState): void {
    const path = this.pathFor(scope)
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private pathFor(scope: UiStateScope): string {
    if (scope.kind === 'scratch') return this.scratchPath
    return join(scope.bookRoot, '.swarm', 'ui-state.json')
  }
}
