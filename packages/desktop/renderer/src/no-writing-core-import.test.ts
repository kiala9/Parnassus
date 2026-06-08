import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'

/**
 * Guard: the renderer must NEVER import @muses/writing-core.
 *
 * writing-core's barrel re-exports node-only modules (util/id → node:crypto),
 * which Vite externalizes for the browser — a runtime import crashes the
 * renderer with "Module node:crypto has been externalized". Pure helpers the
 * renderer needs (e.g. computeAnchor) live in the browser-safe
 * @muses/writing-contracts instead. This test pins that convention so a stray
 * `import … from '@muses/writing-core'` can never silently ship again.
 *
 * See renderer/src/utils/model-classes.ts for the same constraint.
 */
const SRC_ROOT = dirname(fileURLToPath(import.meta.url))
const WRITING_CORE = /from\s+['"]@muses\/writing-core['"]/

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      out.push(...walk(full))
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|spec)\./.test(entry)) {
      // Only shipped source ships to the browser; test files run in node
      // (vitest) and never enter the renderer bundle, so they're exempt.
      out.push(full)
    }
  }
  return out
}

describe('renderer import hygiene', () => {
  it('no renderer source imports @muses/writing-core (use @muses/writing-contracts)', () => {
    const offenders = walk(SRC_ROOT)
      .filter((file) => WRITING_CORE.test(readFileSync(file, 'utf-8')))
      .map((file) => relative(SRC_ROOT, file))
    expect(offenders).toEqual([])
  })
})
