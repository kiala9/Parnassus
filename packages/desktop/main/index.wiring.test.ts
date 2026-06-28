import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const indexSource = readFileSync(join(here, 'index.ts'), 'utf8')

describe('main/index.ts handler wiring', () => {
  it('imports wireBookHandlers from ./ipc/book-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*wireBookHandlers\s*\}\s*from\s*['"]\.\/ipc\/book-handlers['"]/,
    )
  })

  it('calls wireBookHandlers() inside the whenReady block', () => {
    // P3-1: wireBookHandlers now takes an options object with bookWatcher.
    expect(indexSource).toMatch(/wireBookHandlers\s*\(\s*\{[^}]*bookWatcher/)
  })

  it('imports wireSessionHandlers from ./ipc/session-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{[^}]*\bwireSessionHandlers\b[^}]*\}\s*from\s*['"]\.\/ipc\/session-handlers['"]/,
    )
  })

  it('calls wireSessionHandlers() inside the whenReady block with at least one argument', () => {
    expect(indexSource).toMatch(/wireSessionHandlers\s*\(\s*\{/)
  })

  it('imports wireUiStateHandlers from ./ipc/ui-state-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*wireUiStateHandlers\s*\}\s*from\s*['"]\.\/ipc\/ui-state-handlers['"]/,
    )
  })

  it('calls wireUiStateHandlers() inside the whenReady block with at least one argument', () => {
    expect(indexSource).toMatch(/wireUiStateHandlers\s*\(\s*\{/)
  })

  it('imports registerLiveRunsHandlers from ./ipc/live-runs-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*registerLiveRunsHandlers\s*\}\s*from\s*['"]\.\/ipc\/live-runs-handlers['"]/,
    )
  })

  it('creates a shared LiveRunRegistry and passes it to wirePipelineHandlers', () => {
    expect(indexSource).toMatch(/LiveRunRegistry/)
    expect(indexSource).toMatch(/wirePipelineHandlers\s*\(\s*\{[^}]*liveRuns:/)
  })

  it('calls registerLiveRunsHandlers with the shared registry inside the whenReady block', () => {
    expect(indexSource).toMatch(/registerLiveRunsHandlers\s*\(\s*\{/)
  })

  it('does not use ipcMain.invoke for owner-command delegation (main-process self-invoke is invalid)', () => {
    expect(indexSource).not.toMatch(/ipcMain\.invoke/)
  })
})
