import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p)
  }
  return acc
}

describe('no raw boardsTranscriptEnabled read outside BoardsModeProvider', () => {
  it('only boards-mode.tsx calls boardsTranscriptEnabled', () => {
    const root = join(__dirname, '..') // renderer/src
    const offenders = walk(root)
      .filter(
        (f) =>
          !f.endsWith('boards-mode.tsx') &&
          !f.endsWith('boards-flag.ts') &&
          !f.endsWith('no-raw-flag-read.test.ts')
      )
      .filter((f) => readFileSync(f, 'utf8').includes('boardsTranscriptEnabled('))
    expect(offenders).toEqual([])
  })
})
