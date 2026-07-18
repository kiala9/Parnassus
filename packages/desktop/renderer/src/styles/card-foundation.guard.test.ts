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

const GLASS_FILTER_TOKENS: Record<string, string> = {
  '--glass-filter-control': 'blur(4px)',
  '--glass-filter-panel': 'blur(18px) saturate(1.2)',
  '--glass-filter-overlay': 'blur(22px) saturate(1.5)',
  '--glass-filter-card': 'blur(28px) saturate(1.8)',
  '--glass-filter-notify': 'blur(28px) saturate(1.55)',
}

describe('SP-J: --card-* canonical in :root', () => {
  it('defines all 8 --card-* in tokens.css with unchanged values', () => {
    for (const [name, value] of Object.entries(CARD_TOKENS)) {
      const re = new RegExp(`${name}\\s*:\\s*${value.replace(/[()]/g, '\\$&')}\\s*;`)
      expect(re.test(tokens), `${name}: ${value} missing from tokens.css`).toBe(true)
    }
  })

  it('removes the obsolete .agk-board token copies', () => {
    const p1 = readFileSync(join(here, 'p1-additions.css'), 'utf8')
    const block = p1.match(/^\.agk-board\s*\{([\s\S]*?)\}/m)
    expect(block, '.agk-board rule not found').not.toBeNull()
    for (const name of Object.keys(CARD_TOKENS)) {
      expect((block![1] ?? '').includes(`${name}:`), `.agk-board must not redefine ${name}`).toBe(false)
    }
  })
})

describe('SP-J: --status-* family', () => {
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

describe('SP-J: shared glass material roles', () => {
  it('is defined as an alias to --glass-bg', () => {
    expect(/--glass-bg-notify\s*:\s*var\(--glass-bg\)\s*;/.test(tokens)).toBe(true)
  })
  it('carries no blur (blur is a consumer-side backdrop-filter)', () => {
    const m = tokens.match(/--glass-bg-notify\s*:[^;}]*;/)
    expect(m, '--glass-bg-notify not found').not.toBeNull()
    expect(/blur/i.test(m![0]), '--glass-bg-notify must not contain blur').toBe(false)
  })
  it('pins the five role filter values', () => {
    for (const [name, value] of Object.entries(GLASS_FILTER_TOKENS)) {
      const re = new RegExp(`${name}\\s*:\\s*${value.replace(/[().]/g, '\\$&')}\\s*;`)
      expect(re.test(tokens), `${name}: ${value} missing`).toBe(true)
    }
  })
})

describe('SP-J: .c-selectable-item atom', () => {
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
  it('owns the checkbox paint on .c-selectable-checkbox', () => {
    const base = g().match(/\.c-selectable-checkbox\s*\{([^}]*)\}/)
    expect(base, '.c-selectable-checkbox base rule missing').not.toBeNull()
    expect(/appearance\s*:\s*none/.test(base![1] ?? '')).toBe(true)
    const checked = g().match(/\.c-selectable-checkbox:checked\s*\{([^}]*)\}/)
    expect(checked, '.c-selectable-checkbox:checked rule missing').not.toBeNull()
    expect(/background-image\s*:/.test(checked![1] ?? '')).toBe(true)
  })
  it('keeps the ReviseGate issue row chrome quiet', () => {
    const issue = g().match(/\.c-selectable-item--issue\s*\{([^}]*)\}/)
    expect(issue, '.c-selectable-item--issue rule missing').not.toBeNull()
    expect(/background\s*:\s*transparent/.test(issue![1] ?? '')).toBe(true)
    expect(/border-color\s*:\s*var\(--border\)/.test(issue![1] ?? '')).toBe(true)

    const selected = g().match(/\.c-selectable-item--issue\.is-selected\s*\{([^}]*)\}/)
    expect(selected, '.c-selectable-item--issue.is-selected rule missing').not.toBeNull()
    expect(/background\s*:\s*transparent/.test(selected![1] ?? '')).toBe(true)
  })
})

describe('SP-J: .card-badge atom', () => {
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

// Label backreferences enforce that every SP-A / SP-J BEGIN sentinel closes
// with the same phase and label. The body is capture group 3.
const SHARED_REGION = /\/\*\s*SP-(A|J):([\w-]+)\s+BEGIN[\s\S]*?\*\/([\s\S]*?)\/\*\s*SP-\1:\2\s+END\s*\*\//g
function sharedVarRefs(css: string): string[] {
  const refs: string[] = []
  for (const block of css.matchAll(SHARED_REGION)) {
    for (const v of (block[3] ?? '').matchAll(/var\(\s*(--[a-z0-9-]+)\s*[,)]/gi)) {
      if (v[1]) refs.push(v[1])
    }
  }
  return refs
}

interface CssRule {
  readonly selector: string
  readonly body: string
}

function cssRules(css: string): CssRule[] {
  const out: CssRule[] = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '').trim()
    if (selector) out.push({ selector, body: match[2] ?? '' })
  }
  return out
}

function ruleBodies(css: string, wanted: string): string[] {
  const bodies: string[] = []
  for (const rule of cssRules(css)) {
    if (rule.selector.split(',').map((part) => part.trim()).includes(wanted)) bodies.push(rule.body)
  }
  return bodies
}

function ruleBody(css: string, wanted: string): string | null {
  const bodies = ruleBodies(css, wanted)
  return bodies.length > 0 ? bodies.join('\n') : null
}

function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    if (match[1] && match[2]) out.set(match[1], match[2].trim())
  }
  return out
}

function tokenBlock(source: string, pattern: RegExp, label: string): string {
  const match = source.match(pattern)
  expect(match, `${label} token block missing`).not.toBeNull()
  return match?.[1] ?? ''
}

const ROOT_DEFS = declarations(tokenBlock(tokens, /:root\s*\{([\s\S]*?)\}/, ':root'))
const DARK_DEFS = declarations(tokenBlock(tokens, /:root\s*,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\}/, 'dark'))
const LIGHT_DEFS = declarations(tokenBlock(tokens, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/, 'light'))

function themeDefs(overrides: Map<string, string>): Map<string, string> {
  return new Map([...ROOT_DEFS, ...overrides])
}

function tokenResolves(name: string, defs: Map<string, string>, seen = new Set<string>()): boolean {
  if (seen.has(name)) return false
  const value = defs.get(name)
  if (value === undefined) return false
  const nextSeen = new Set(seen).add(name)
  for (const ref of value.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
    if (!ref[1] || !tokenResolves(ref[1], defs, nextSeen)) return false
  }
  return true
}

const STATUS_TOKENS = ['success', 'fail', 'warn', 'info', 'neutral']
  .flatMap((tone) => [`--status-${tone}`, `--status-${tone}-soft`])
const SHARED_CONTRACT_TOKENS = [
  ...Object.keys(CARD_TOKENS),
  ...STATUS_TOKENS,
  '--glass-bg-notify',
  ...Object.keys(GLASS_FILTER_TOKENS),
]

describe('SP-J: shared tokens resolve in both themes', () => {
  it('resolves every SP-A / SP-J sentinel var reference', () => {
    const refs = [...sharedVarRefs(read('tokens.css')), ...sharedVarRefs(read('globals.css'))]
    expect(refs.length, 'expected matched SP-A / SP-J sentinel regions').toBeGreaterThan(0)
    const undefinedRefs = [...new Set(refs.filter((token) => !ALL_DEFS.has(token)))]
    expect(undefinedRefs, `undefined shared token refs: ${undefinedRefs.join(', ')}`).toEqual([])
  })

  it.each([
    ['dark', themeDefs(DARK_DEFS)],
    ['light', themeDefs(LIGHT_DEFS)],
  ] as const)('%s resolves every card/status/glass contract token', (_theme, defs) => {
    for (const token of SHARED_CONTRACT_TOKENS) {
      expect(tokenResolves(token, defs), `${token} does not resolve`).toBe(true)
    }
  })
})

const REQUIRED_CONSUMERS: Record<string, readonly string[]> = {
  'components/canvas/ReviseGate.tsx': ['c-selectable-item', 'c-selectable-item--issue', 'c-selectable-checkbox'],
  'components/right-sidebar/transcript/boards/ReviseGatePicker.tsx': ['c-selectable-item', 'c-selectable-checkbox'],
  'components/settings/RunsKanbanPage.tsx': ['c-status-dot--info', 'c-status-dot--warn', 'c-status-dot--success'],
  'components/canvas/ToolCallCard.tsx': ['card-badge', 'BADGE_BY_STATE'],
  'components/edit-proposals/EditProposalPanel.tsx': ['card-badge', 'STATUS_BADGE'],
  'components/canvas/outline-workshop/StagedReviewPanel.tsx': ['card-badge', 'RESULT_BADGE'],
  'components/right-sidebar/transcript/boards/EditOpCard.tsx': ['card-badge', 'STATE_BADGE'],
  'components/right-sidebar/transcript/boards/StageStatusBadge.tsx': ['card-badge--info', 'card-badge--warn', 'card-badge--success'],
  'components/bookshelf/BookshelfCard.tsx': ['card-badge--success'],
  'components/right-sidebar/transcript/boards/ReviewBoard.tsx': ['card-badge--neutral'],
  'components/canvas/PlannerFilmCard.tsx': ['card-badge--neutral', 'card-badge--warn'],
  'styles/console.css': ['--glass-bg-notify', '--glass-filter-notify'],
  'styles/fault-surface.css': ['--status-warn', '--status-fail', '--glass-filter-notify'],
}

describe('SP-J: required consumers stay migrated', () => {
  it('pins every required atom/token consumer', () => {
    for (const [suffix, needles] of Object.entries(REQUIRED_CONSUMERS)) {
      const file = SRC_FILES.find((path) => path.replace(/\\/g, '/').endsWith(suffix))
      expect(file, `required consumer ${suffix} not found`).toBeTruthy()
      const source = readFileSync(file!, 'utf8')
      for (const needle of needles) {
        expect(source.includes(needle), `${suffix} must consume ${needle}`).toBe(true)
      }
    }
  })

  it('keeps retired selectors and duplicate tokens out of shipped renderer source', () => {
    const retired: ReadonlyArray<readonly [string, RegExp]> = [
      ['rev-pick-row', /\.rev-pick-row(?![-\w])/],
      ['rev-pick-box', /\.rev-pick-box(?![-\w])/],
      ['agk-col-dot', /\.agk-col-dot(?![-\w])/],
      ['edit-proposal-badge', /\.edit-proposal-badge(?![-\w])/],
      ['tx-stage-status', /\.tx-stage-status(?![-\w])/],
      ['tx-op state chip', /\.tx-op-chip[^{}]*\.is-state-/],
      ['staged-result dot modifier', /\.ow-staged-result\.(?:applied|skipped|conflict|failed)/],
      ['bsc-badge', /\.bsc-badge(?![-\w])/],
      ['tc-tag', /\.tc-tag(?![-\w])/],
      ['bare status-dot', /\.status-dot(?![-\w])/],
      ['kb glass duplicate', /--kb-glass[\w-]*/],
      ['kb shadow duplicate', /--kb-shadow(?![-\w])/],
      ['workshop status duplicate', /--ow-status-[\w-]+/],
      ['toolcall success duplicate', /--tc-ok(?![-\w])/],
      ['console success-soft duplicate', /--accent-green-soft(?![-\w])/],
    ]
    const offenders: string[] = []
    for (const path of SRC_FILES) {
      if (!/\.(tsx?|css|html)$/.test(path)) continue
      if (path.replace(/\\/g, '/').endsWith('styles/card-foundation.guard.test.ts')) continue
      const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const [label, pattern] of retired) {
        if (pattern.test(source)) offenders.push(`${path} :: ${label}`)
      }
    }
    expect(offenders, `retired visual contracts returned:\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('SP-J: material and geometry normalization', () => {
  it('routes every backdrop-filter through a role token (or explicit none fallback)', () => {
    const offenders: string[] = []
    for (const path of SRC_FILES.filter((file) => file.endsWith('.css'))) {
      const source = readFileSync(path, 'utf8')
      for (const match of source.matchAll(/(?:-webkit-)?backdrop-filter\s*:\s*([^;}\n]+)/g)) {
        const value = (match[1] ?? '').trim()
        if (value === 'none' || /^var\(--glass-filter-(?:control|panel|overlay|card|notify)\)$/.test(value)) continue
        offenders.push(`${path} :: ${value}`)
      }
    }
    expect(offenders, `raw/unknown backdrop filters:\n${offenders.join('\n')}`).toEqual([])
  })

  it('keeps SP card rules off raw 10/14px radii and 2.5px rails', () => {
    const offenders: string[] = []
    const cardSelector = /\.(?:aw|ow|agk|tx|pf|chc|toolcard|edit-proposal|bsc|c-selectable|card-badge)[-\w]*/
    const nonRailBorderAllowlist = new Set(['.pf-spin'])
    for (const path of SRC_FILES.filter((file) => file.endsWith('.css'))) {
      for (const rule of cssRules(readFileSync(path, 'utf8'))) {
        if (!cardSelector.test(rule.selector)) continue
        if (/border-radius\s*:[^;}]*\b(?:10|14)px\b/.test(rule.body)) {
          offenders.push(`${path} :: ${rule.selector} :: raw radius`)
        }
        if (/(?:border-(?:left|right)(?:-width)?|width)\s*:\s*2\.5px\b/.test(rule.body)) {
          offenders.push(`${path} :: ${rule.selector} :: 2.5px rail`)
        }
        if (/border\s*:\s*2\.5px\b/.test(rule.body)) {
          const selectors = rule.selector.split(',').map((part) => part.trim())
          if (!selectors.every((selector) => nonRailBorderAllowlist.has(selector))) {
            offenders.push(`${path} :: ${rule.selector} :: 2.5px border shorthand`)
          }
        }
      }
    }
    expect(offenders, `card geometry drift:\n${offenders.join('\n')}`).toEqual([])
  })

  it('keeps the ChapterCard review rail on --card-rail-w in source and engaged mirrors', () => {
    for (const file of ['workshop.css', 'engaged-cards.css']) {
      const body = ruleBody(read(file), '.ow-beat-card')
      expect(body, `${file}: .ow-beat-card missing`).not.toBeNull()
      expect(/border-left\s*:\s*var\(--card-rail-w\)/.test(body ?? ''), `${file}: review rail drifted`).toBe(true)
    }
  })
})

function rawGreenValues(body: string): string[] {
  const values: string[] = []
  const colors = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/gi
  for (const match of body.matchAll(colors)) {
    const literal = match[0]
    let rgb: number[]
    if (literal.startsWith('#')) {
      let hex = literal.slice(1)
      if (hex.length === 3) hex = [...hex].map((part) => `${part}${part}`).join('')
      rgb = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
    } else {
      rgb = (literal.match(/\d+/g) ?? []).slice(0, 3).map(Number)
    }
    const [red = 0, green = 0, blue = 0] = rgb
    if (green >= 90 && green - red >= 30 && green - blue >= 20) values.push(literal)
  }
  return values
}

describe('SP-J: lifecycle green policy', () => {
  const fixedAuditPrefixes = ['.aw-dim', '.aw-diff-stats', '.aw-relevance']
  const nonLifecycleGreenSelectors: Record<string, readonly string[]> = {
    // Canonical palette/provenance definitions, not consumer lifecycle paint.
    'styles/tokens.css': [':root', '[data-theme="dark"]', '[data-theme="light"]'],
    'styles/workshop-tokens.css': [':root', '[data-theme="dark"]', '[data-theme="light"]'],
    // Diff/addition, connection health, and content-type identity axes.
    'styles/globals.css': [
      '.edit-proposal-diff ins',
      '.mcp-on',
      '.rs-diff-add',
      '.tx-plan',
      '.tx-diff-row.is-add',
      '.tx-diff-row.is-add .tx-diff-marker',
    ],
    // Provider/OAuth health and prompt-editor identity axes.
    'styles/p1-additions.css': [
      '.provider-badge-dot',
      '.prov-test-ok',
      '.prov-dot-enabled-ok',
      '.prov-status-dot',
      '.prov-oauth-btn-success',
      '.prov-oauth-success',
      '.prom-tag-editor',
    ],
  }

  it('allows raw green only on explicit audit, token, health, diff, and identity axes', () => {
    const offenders: string[] = []
    const seenAudit = new Set<string>()
    const seenNonLifecycle = new Set<string>()
    for (const path of SRC_FILES.filter((file) => file.endsWith('.css'))) {
      const relativePath = path.replace(/\\/g, '/').split('/renderer/src/')[1] ?? ''
      for (const rule of cssRules(readFileSync(path, 'utf8'))) {
        if (rawGreenValues(rule.body).length === 0) continue
        for (const selector of rule.selector.split(',').map((part) => part.trim())) {
          const prefix = fixedAuditPrefixes.find((candidate) => selector.includes(candidate))
          if (prefix) {
            seenAudit.add(prefix)
            continue
          }
          if (nonLifecycleGreenSelectors[relativePath]?.includes(selector)) {
            seenNonLifecycle.add(`${relativePath} :: ${selector}`)
            continue
          }
          offenders.push(`${path} :: ${selector}`)
        }
      }
    }
    expect(offenders, `raw green escaped the audit allowlist:\n${offenders.join('\n')}`).toEqual([])
    expect([...seenAudit].sort()).toEqual([...fixedAuditPrefixes].sort())
    const expectedNonLifecycle = Object.entries(nonLifecycleGreenSelectors)
      .flatMap(([file, selectors]) => selectors.map((selector) => `${file} :: ${selector}`))
      .sort()
    expect([...seenNonLifecycle].sort()).toEqual(expectedNonLifecycle)
  })

  it('pins lifecycle success rules to --status-success', () => {
    const required: Record<string, readonly string[]> = {
      'globals.css': [
        '.tc-glyph.ok',
        '.tc-todo li.done::before',
        '.toolcard.done',
        '.tx-op-row.is-applied .tx-op-pip',
        '.rev-verdict-pass',
        '.cag-status-pass',
        '.cag-toast.success',
      ],
      'engaged-cards.css': [
        '.prd-phase-done .prd-phase-icon',
        '.prd-mod-ok',
        '.rev-mod-ok .rev-mod-count',
        '.rev-verdict-pass',
        '.rev-revert-best',
        '.aw-audit-pass',
        '.aw-marker-btn-accept',
        '.aw-marker-status-accepted',
        '.aw-audit-overall.aw-audit-pass',
        '.aw-marker-status-done',
        '.aw-working-diff-pass',
        '.aw-working-diff-added',
        '.aw-working-diff-pass .aw-working-diff-verdict',
        '.tx-audit-empty',
      ],
      'p1-additions.css': [
        '.aw-draft-score[data-band="green"] .aw-draft-score-value',
        '.aw-draft-score-meter[data-band="green"]',
        '.prov-model-test-ok',
        '.aw-hook-chip[data-tone="status"]',
      ],
      'console.css': ['.cc-ncard.cc-tone-good .cc-nico', '.cc-prow.is-done .cc-num'],
    }
    for (const [file, selectors] of Object.entries(required)) {
      const css = read(file)
      for (const selector of selectors) {
        const bodies = ruleBodies(css, selector)
        expect(bodies, `${file}: ${selector} missing`).not.toHaveLength(0)
        expect(
          bodies.some((body) => body.includes('var(--status-success)')),
          `${file}: ${selector} bypasses --status-success`,
        ).toBe(true)
        const bypasses = bodies.filter((body) => rawGreenValues(body).length > 0 || body.includes('var(--accent-green)'))
        expect(bypasses, `${file}: ${selector} retains a non-status lifecycle green`).toEqual([])
      }
    }

    const bookshelf = readFileSync(join(srcRoot, 'components/bookshelf/bookshelf.css'), 'utf8')
    for (const selector of ['.dif-indexed-icon', '.dif-done']) {
      const bodies = ruleBodies(bookshelf, selector)
      expect(bodies, `bookshelf.css: ${selector} missing`).not.toHaveLength(0)
      expect(
        bodies.some((body) => body.includes('var(--status-success)')),
        `bookshelf.css: ${selector} bypasses success`,
      ).toBe(true)
      const bypasses = bodies.filter((body) => rawGreenValues(body).length > 0 || body.includes('var(--accent-green)'))
      expect(bypasses, `bookshelf.css: ${selector} retains a non-status lifecycle green`).toEqual([])
    }
  })

  it('pins the Runs Kanban failure rail to --status-fail', () => {
    const body = ruleBody(read('p1-additions.css'), '.agk-card[data-lane="failed"]::before')
    expect(body, 'p1-additions.css: failed Kanban rail missing').not.toBeNull()
    expect(body?.includes('var(--status-fail)'), 'failed Kanban rail bypasses --status-fail').toBe(true)
    expect(body?.includes('var(--accent-red)'), 'failed Kanban rail retains the accent alias').toBe(false)
  })
})

describe('SP-J: c-status-dot atom', () => {
  const g = read('globals.css')
  it('defines the shared status dot and the Runs Kanban modifiers', () => {
    expect(/\.c-status-dot\s*\{/.test(g), 'c-status-dot base missing').toBe(true)
    for (const mod of ['info', 'warn', 'success']) {
      expect(new RegExp(`\\.c-status-dot--${mod}\\s*\\{`).test(g), `c-status-dot--${mod} missing`).toBe(true)
    }
    expect(/\.status-dot\s*\{/.test(g), 'no bare .status-dot class').toBe(false)
  })
})
