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
      expect((block![1] ?? '').includes(`${name}:`), `.agk-board must STILL define ${name} (SP-A removes nothing)`).toBe(true)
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
      const body = m![1] ?? ''
      expect(new RegExp(`color\\s*:\\s*var\\(--status-${mod}\\)`).test(body), `${mod}: color must be var(--status-${mod})`).toBe(true)
      expect(new RegExp(`border-color\\s*:\\s*var\\(--status-${mod}\\)`).test(body), `${mod}: border-color must be var(--status-${mod})`).toBe(true)
      expect(new RegExp(`background\\s*:\\s*var\\(--status-${mod}-soft\\)`).test(body), `${mod}: background must be var(--status-${mod}-soft) (not a mismatched -soft)`).toBe(true)
    }
  })
})

// SP-A sentinel region: label backreference (\1) enforces matched BEGIN/END labels; body is group 2.
const SP_A_REGION = /\/\*\s*SP-A:([\w-]+)\s+BEGIN[\s\S]*?\*\/([\s\S]*?)\/\*\s*SP-A:\1\s+END\s*\*\//g
function spaVarRefs(css: string): string[] {
  const refs: string[] = []
  for (const block of css.matchAll(SP_A_REGION)) {
    for (const v of (block[2] ?? '').matchAll(/var\(\s*(--[a-z0-9-]+)\s*[,)]/gi)) if (v[1]) refs.push(v[1])
  }
  return refs
}
// TBO Ship3 (spec 2026-07-05 §Ship3, kole GREEN): the film card/head sections
// consume SP-A status tokens + card-badge by design (B7 archive card is the
// badge's ratified solid-shell consumer). Their sentinel regions are stripped
// the same way SP-A's are — a stray consumer OUTSIDE the marked regions in
// these files is still caught.
const TBO_S3_REGION = /\/\*\s*TBO-S3:([\w-]+)\s+BEGIN[\s\S]*?\*\/([\s\S]*?)\/\*\s*TBO-S3:\1\s+END\s*\*\//g
function stripSpaRegions(css: string): string {
  return css.replace(SP_A_REGION, '').replace(TBO_S3_REGION, '')
}

describe('SP-A: every token referenced by SP-A additions is defined (no silent initial)', () => {
  it('all var() inside SP-A sentinel regions (tokens.css + globals.css) resolve to a defined token', () => {
    const refs = [...spaVarRefs(read('tokens.css')), ...spaVarRefs(read('globals.css'))]
    expect(refs.length, 'expected to find SP-A sentinel regions with var() refs').toBeGreaterThan(0)
    const undefd = [...new Set(refs.filter((t) => !ALL_DEFS.has(t)))]
    expect(undefd, `undefined tokens referenced by SP-A: ${undefd.join(', ')}`).toEqual([])
  })
})

describe('SP-A: no shipped consumer of the new atoms/tokens', () => {
  const NEEDLES = ['c-selectable', 'card-badge', '--status-', '--glass-bg-notify']
  const TEST_FILE = 'styles/card-foundation.guard.test.ts'
  // SP-B's revise picker is the ONE ratified consumer of the c-selectable atom
  // (built to the transcript-boards-cinema mockup, T6 4e1deec7). The atom exists
  // precisely for selectable lists, so reusing it beats duplicating its CSS. This is
  // a NARROW per-needle sanction — NOT a silenced guard: ReviseGatePicker is still
  // scanned for every OTHER needle (card-badge / --status- / --glass-bg-notify), and
  // every OTHER file is still forbidden from consuming any new atom/token (= SP-J work).
  const SANCTIONED: Record<string, ReadonlySet<string>> = {
    'transcript/boards/ReviseGatePicker.tsx': new Set(['c-selectable']),
    'styles/console.css': new Set(['--glass-bg-notify']),
    // Run fault surfaces (vune v4.1 incident reel, boss-ratified 2026-07-03 —
    // streaming/2026-07-02-staged-error-presentation.md E8): the ticker/chip/
    // modal palette rides --status-warn/--status-fail. Confined to its own
    // sheet so this stays a one-file, one-needle sanction.
    'styles/fault-surface.css': new Set(['--status-']),
    // TBO Ship1 B2 (spec 2026-07-05-transcript-board-overhaul-design.md,
    // plan T6, niza GREEN): the 证据未锚定 low-confidence badge on ReviewBoard
    // issues is the card-badge atom's first ratified consumer. Other files
    // remain forbidden (= SP-J work); ReviewBoard is still scanned for
    // every other needle. Also touches globals.css only via the badge's
    // pre-existing SP-A classes — no new CSS.
    'transcript/boards/ReviewBoard.tsx': new Set(['card-badge']),
    // …and its test asserting that badge renders.
    'transcript/boards/ReviewBoard.test.tsx': new Set(['card-badge']),
    // TBO Ship3 B7 (spec §Ship3, boss E18 + kole GREEN E19): the planner film
    // card's terminal archive shell is the card-badge atom's ratified
    // solid-shell consumer (已存档 neutral / 部分完成 warn). Same narrow
    // per-needle sanction: PlannerFilmCard is still scanned for every other
    // needle; its CSS lives inside globals.css TBO-S3 sentinel regions.
    'canvas/PlannerFilmCard.tsx': new Set(['card-badge']),
    'canvas/PlannerFilmCard.test.tsx': new Set(['card-badge']),
  }
  // Scope = renderer shipped source (renderer/src). designs/ mocks live outside this
  // tree (not scanned); non-CSS main/preload carry no CSS class/token consumer.
  it('no consumer of c-selectable / card-badge / --status- / --glass-bg-notify outside SP-A sentinel regions (save the ratified SP-B picker)', () => {
    const offenders: string[] = []
    for (const p of SRC_FILES) {
      if (!/\.(tsx?|css|html)$/.test(p)) continue
      const norm = p.replace(/\\/g, '/')
      if (norm.endsWith(TEST_FILE)) continue // the guard itself
      let text = readFileSync(p, 'utf8')
      // tokens.css + globals.css ARE SP-A-editable: legitimate occurrences live ONLY
      // inside SP-A sentinel regions. Strip those, scan the remainder — so a stray
      // consumer added INSIDE these files is still caught (not whole-file excluded).
      if (norm.endsWith('styles/tokens.css') || norm.endsWith('styles/globals.css')) text = stripSpaRegions(text)
      for (const needle of NEEDLES) {
        if (!text.includes(needle)) continue
        const sanctioned = Object.entries(SANCTIONED).some(
          ([suffix, needles]) => norm.endsWith(suffix) && needles.has(needle),
        )
        if (sanctioned) continue
        offenders.push(`${p} :: ${needle}`)
      }
    }
    expect(offenders, `unexpected SP-A consumer outside sentinel regions (= SP-J work):\n${offenders.join('\n')}`).toEqual([])
  })

  // Guard-of-the-guard: a sanction that points at a file no longer consuming the
  // atom would silently rot into a hole. Pin that every SANCTIONED (file, needle)
  // pair is non-vacuous — the file exists AND still contains that needle today.
  it('every SANCTIONED entry is non-vacuous (file exists and still consumes the needle)', () => {
    for (const [suffix, needles] of Object.entries(SANCTIONED)) {
      const file = SRC_FILES.find((p) => p.replace(/\\/g, '/').endsWith(suffix))
      expect(file, `sanctioned file ${suffix} not found (stale allowlist entry)`).toBeTruthy()
      const text = readFileSync(file!, 'utf8')
      for (const needle of needles) {
        expect(text.includes(needle), `${suffix} no longer consumes ${needle} — drop the stale sanction`).toBe(true)
      }
    }
  })
})

describe('SP-A: dot convention is documentation-only (no dot class added)', () => {
  const g = read('globals.css')
  it('does not define a status-dot / card-dot class', () => {
    expect(/\.c-status-dot\s*\{/.test(g), 'no status-dot class in SP-A (→ SP-J)').toBe(false)
    expect(/\.status-dot\s*\{/.test(g), 'no bare .status-dot class').toBe(false)
  })
})
