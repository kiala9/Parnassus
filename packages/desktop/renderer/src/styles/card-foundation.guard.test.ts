// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url)) // renderer/src/styles
const srcRoot = join(here, '..') // renderer/src
const read = (name: string) => readFileSync(join(here, name), 'utf8')

// portable recursive file walk (Node API-version independent)
function walk(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}
const SRC_FILES = walk(srcRoot)
// All custom properties DEFINED across EVERY .css under renderer/src (all-imported-CSS).
const ALL_DEFS = (() => {
  const defs = new Set<string>()
  for (const p of SRC_FILES) {
    if (!p.endsWith('.css')) continue
    for (const m of readFileSync(p, 'utf8').matchAll(/(--[a-z0-9-]+)\s*:/gi)) if (m[1]) defs.add(m[1])
  }
  return defs
})()

const tokens = read('tokens.css')

const CARD_TOKENS: Record<string, string> = {
  '--card-bg': 'var(--color-panel)',
  '--card-bg-inset': 'var(--color-panel-muted)',
  '--card-border': 'var(--border-default)',
  '--card-radius': 'var(--r-lg)',
  '--card-radius-inline': 'var(--r-md)',
  '--card-shadow': 'var(--shadow-sm)',
  '--card-pad': '14px',
  '--card-rail-w': '3px',
}

describe('SP-A: --card-* duplicated into :root (additive)', () => {
  it('defines all 8 --card-* in tokens.css with unchanged values', () => {
    for (const [name, value] of Object.entries(CARD_TOKENS)) {
      const re = new RegExp(`${name}\\s*:\\s*${value.replace(/[()]/g, '\\$&')}\\s*;`)
      expect(re.test(tokens), `${name}: ${value} missing from tokens.css`).toBe(true)
    }
  })

  it('leaves .agk-board definitions untouched (additive, not a move)', () => {
    const p1 = readFileSync(join(here, 'p1-additions.css'), 'utf8')
    const block = p1.match(/^\.agk-board\s*\{([\s\S]*?)\}/m)
    expect(block, '.agk-board rule not found').not.toBeNull()
    for (const name of Object.keys(CARD_TOKENS)) {
      expect(block![1].includes(`${name}:`), `.agk-board must STILL define ${name} (SP-A removes nothing)`).toBe(true)
    }
  })
})

describe('SP-A: --status-* family', () => {
  const BASE: Record<string, string> = {
    '--status-success': 'var(--accent-green)',
    '--status-fail': 'var(--accent-red)',
    '--status-warn': 'var(--accent-amber)',
    '--status-info': 'var(--accent-blue)',
    '--status-neutral': 'var(--text-4)',
  }
  it('defines the 5 base status tokens as aliases to accent/text tokens', () => {
    for (const [name, value] of Object.entries(BASE)) {
      const re = new RegExp(`${name}\\s*:\\s*${value.replace(/[()]/g, '\\$&')}\\s*;`)
      expect(re.test(tokens), `${name}: ${value} missing`).toBe(true)
    }
  })
  it('defines all 5 -soft variants via color-mix derived from the matching --status-* base', () => {
    for (const base of Object.keys(BASE)) {
      const re = new RegExp(`${base}-soft\\s*:\\s*color-mix\\(in srgb,\\s*var\\(${base}\\)`)
      expect(re.test(tokens), `${base}-soft must be color-mix(in srgb, var(${base}) ...)`).toBe(true)
    }
  })
})

describe('SP-A: --glass-bg-notify', () => {
  it('is defined as an alias to --glass-bg', () => {
    expect(/--glass-bg-notify\s*:\s*var\(--glass-bg\)\s*;/.test(tokens)).toBe(true)
  })
  it('carries no blur (blur is a consumer-side backdrop-filter)', () => {
    const m = tokens.match(/--glass-bg-notify\s*:[^;}]*;/)
    expect(m, '--glass-bg-notify not found').not.toBeNull()
    expect(/blur/i.test(m![0]), '--glass-bg-notify must not contain blur').toBe(false)
  })
})

describe('SP-A: .c-selectable-item atom', () => {
  const g = () => read('globals.css')
  it('defines .c-selectable-item with its own layout (display)', () => {
    const m = g().match(/\.c-selectable-item\s*\{[^}]*\}/)
    expect(m, '.c-selectable-item not defined').not.toBeNull()
    expect(/display\s*:/.test(m![0]), '.c-selectable-item must declare its own display layout').toBe(true)
  })
  it('paints selection state from --brand / --brand-soft', () => {
    const m = g().match(/\.c-selectable-item\.is-selected\s*\{[^}]*\}/)
    expect(m, '.c-selectable-item.is-selected not defined').not.toBeNull()
    expect(/var\(--brand\b/.test(m![0]) && /var\(--brand-soft\)/.test(m![0])).toBe(true)
  })
  it('does NOT add a checkbox-painting rule for .c-selectable-checkbox (hook only; paint = .rev-pick-box)', () => {
    // selector-aware: also catches pseudo (:checked) and compound (.x.c-selectable-checkbox) selectors
    const re = /[^{}]*\.c-selectable-checkbox(?![-\w])[^{}]*\{[^}]*(appearance|background-image)\s*:/
    expect(re.test(g()), '.c-selectable-checkbox must not declare appearance/background-image').toBe(false)
  })
})

describe('SP-A: .card-badge atom', () => {
  const g = () => read('globals.css')
  const MODS = ['success', 'fail', 'warn', 'info', 'neutral']
  it('defines the base .card-badge rule', () => {
    expect(/\.card-badge(?![-\w])\s*\{/.test(g()), '.card-badge base rule missing').toBe(true)
  })
  it('defines all 5 modifiers: color+border from --status-X, background from the MATCHING --status-X-soft', () => {
    for (const mod of MODS) {
      const m = g().match(new RegExp(`\\.card-badge--${mod}\\s*\\{([^}]*)\\}`))
      expect(m, `.card-badge--${mod} missing`).not.toBeNull()
      const body = m![1]
      expect(new RegExp(`color\\s*:\\s*var\\(--status-${mod}\\)`).test(body), `${mod}: color must be var(--status-${mod})`).toBe(true)
      expect(new RegExp(`border-color\\s*:\\s*var\\(--status-${mod}\\)`).test(body), `${mod}: border-color must be var(--status-${mod})`).toBe(true)
      expect(new RegExp(`background\\s*:\\s*var\\(--status-${mod}-soft\\)`).test(body), `${mod}: background must be var(--status-${mod}-soft) (not a mismatched -soft)`).toBe(true)
    }
  })
})
