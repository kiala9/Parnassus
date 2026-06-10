import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, 'pipeline-handlers.ts'), 'utf8')

describe('pipeline handler wiring', () => {
  it('registers drafts:read-attempt through the active book root', () => {
    expect(source).toContain("'drafts:read-attempt'")
    expect(source).toContain('handleDraftsReadAttempt(current.summary.path, current.summary.bookId, input)')
  })
})
