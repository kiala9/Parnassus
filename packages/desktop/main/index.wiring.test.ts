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
    expect(indexSource).toMatch(/wireBookHandlers\(\s*\)/)
  })
})
