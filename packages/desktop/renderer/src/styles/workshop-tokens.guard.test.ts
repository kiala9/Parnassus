// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const read = (name: string) => readFileSync(join(here, name), 'utf8')

/**
 * Build the set of custom properties DEFINED across the project token sheets.
 * A `var(--x)` reference to a property outside this set silently degrades:
 *  - bare `var(--x)` with no fallback -> `initial` (transparent / unset)
 *  - `var(--x)` with no fallback inside `color-mix()` -> the WHOLE declaration
 *    is invalidated and the property falls back to `initial`.
 */
function definedTokens(): Set<string> {
  const sheets = ['tokens.css', 'workshop-tokens.css', 'globals.css', 'workshop.css', 'p1-additions.css']
  const defs = new Set<string>()
  for (const sheet of sheets) {
    const css = read(sheet)
    for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
      if (m[1]) defs.add(m[1])
    }
  }
  return defs
}

/**
 * Collect every `var(--token ...)` reference in workshop.css together with
 * whether it carries a fallback (a comma inside the var()).
 */
function varRefs(css: string): Array<{ token: string; hasFallback: boolean; index: number }> {
  const refs: Array<{ token: string; hasFallback: boolean; index: number }> = []
  for (const m of css.matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/gi)) {
    const token = m[1]
    if (!token) continue
    refs.push({ token, hasFallback: m[2] === ',', index: m.index ?? 0 })
  }
  return refs
}

describe('workshop.css token guard', () => {
  const defs = definedTokens()
  const css = read('workshop.css')
  const refs = varRefs(css)

  it('uses no fallback-less custom property that the project never defines', () => {
    const offenders = refs
      .filter((r) => !r.hasFallback && !defs.has(r.token))
      .map((r) => r.token)
    expect(offenders, `fallback-less undefined tokens (silently -> initial): ${[...new Set(offenders)].join(', ')}`).toEqual([])
  })

  it('every theme surface/font token referenced is actually defined (no hidden hardcoded-hex fallbacks)', () => {
    // These tokens were referenced via fallback chains that masked their
    // absence (var(--panel-2, var(--color-panel-2, #342d2a)) etc). For a
    // theme-aware UI they must resolve to a real defined token.
    for (const token of ['--surface-bg', '--surface-float', '--panel-2', '--color-panel-2', '--font-serif']) {
      const used = css.includes(`var(${token}`) || css.includes(`var( ${token}`)
      if (used) {
        expect(defs.has(token), `${token} is referenced in workshop.css but defined nowhere`).toBe(true)
      }
    }
  })
})
