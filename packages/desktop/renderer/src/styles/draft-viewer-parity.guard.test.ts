// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../../../..')
const css = readFileSync(join(here, 'p1-additions.css'), 'utf8')
const engagedCss = readFileSync(join(here, 'engaged-cards.css'), 'utf8')
const globals = readFileSync(join(here, 'globals.css'), 'utf8')
const sectionRewrite = readFileSync(
  join(
    here,
    '../components/canvas/architect-workshop/useSectionRewrite.ts',
  ),
  'utf8',
)
const mockup = readFileSync(
  join(repoRoot, 'designs/picker-codesign/cards/codex-draftstrip-focus-window-v4-audit-glass.html'),
  'utf8',
)

const MOCKUP_REPO_PATH =
  'designs/picker-codesign/cards/codex-draftstrip-focus-window-v4-audit-glass.html'

/**
 * Frozen contract = the COMMITTED design asset. Uncommitted worktree buffers
 * (an in-flight design iteration) intentionally do not move the pin — when the
 * owner commits, the pin breaks and must be re-pinned consciously. Selector
 * assertions still read the worktree copy so local damage is caught. Fails
 * hard when the checkout is not a git repo — never falls back to the worktree.
 */
function readCommittedMockup(): string {
  try {
    return execFileSync('git', ['show', `HEAD:${MOCKUP_REPO_PATH}`], {
      encoding: 'utf8',
      cwd: repoRoot,
    })
  } catch (error) {
    throw new Error(
      'draft-viewer-parity guard requires a git checkout (.git present) ' +
        `to read the committed mockup HEAD:${MOCKUP_REPO_PATH}; ` +
        'refusing to fall back to the worktree copy. ' +
        `Cause: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
const committedMockup = readCommittedMockup()

const MOCKUP_SHA = 'f270de9778bed6317229494b9858c2b6b7088cd779372fa484a104627f1432a5'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalize(value: string): string {
  return value.replace(/\s+/g, '')
}

function ruleBody(source: string, selector: string): string {
  const match = source.match(new RegExp(`${escapeRegExp(selector)}\\s*\\{([^{}]*)\\}`))
  expect(match, `missing rule ${selector}`).not.toBeNull()
  return normalize(match?.[1] ?? '')
}

function expectDeclarations(selector: string, declarations: readonly string[]): void {
  const body = ruleBody(css, selector)
  for (const declaration of declarations) {
    expect(body, `${selector} missing ${declaration}`).toContain(normalize(declaration))
  }
}

describe('G1R Draft Viewer frozen source', () => {
  it('pins the selected mockup and its required source selectors', () => {
    expect(createHash('sha256').update(committedMockup.replace(/\r\n/g, '\n')).digest('hex')).toBe(MOCKUP_SHA)
    for (const selector of [
      '.cvo-workshop-body',
      '.cvo-viewer',
      '.cvo-deck-head',
      '.cvo-slide-head',
      '.cvo-slide-grid',
      '.cvo-section-edge',
    ]) {
      expect(mockup).toContain(selector)
    }
  })
})

describe('G1R Draft Viewer header port', () => {
  it('ports the shell and a centered header with symmetric control budgets', () => {
    expectDeclarations('.aw-body', [
      'grid-template-columns:minmax(0,1fr)',
      'gap:8px',
      'padding:10px 16px 12px',
    ])
    expectDeclarations('.aw-draft-viewer', [
      'container-name:draft-viewer',
      'container-type:inline-size',
      'min-width:0',
      'border:1px solid var(--brand-border)',
      'border-radius:var(--r-lg)',
      'repeating-linear-gradient(115deg,rgba(255,255,255,.014) 0 2px,transparent 2px 8px)',
      'box-shadow:0 8px 24px rgba(0,0,0,.36)',
    ])
    expectDeclarations('.aw-deck-head', [
      'height:58px',
      'grid-template-columns:minmax(152px,1fr) minmax(280px,480px) minmax(152px,1fr)',
      'gap:8px',
      'padding:7px 11px',
      'border-bottom:1px solid var(--border)',
    ])
    expectDeclarations('.aw-section-progress', [
      'width:min(100%,480px)',
      'justify-self:center',
    ])
    expectDeclarations('.aw-deck-controls', [
      'min-width:0',
      'display:flex',
      'justify-content:flex-end',
      'gap:8px',
    ])
    expectDeclarations('.aw-section-toolbar-host', [
      'min-width:0',
      'display:flex',
      'justify-content:flex-end',
    ])
    expectDeclarations('.aw-viewer-state', [
      'min-width:96px',
      'justify-content:flex-end',
    ])
    expectDeclarations('.aw-viewer-status-chip', ['flex:0 0 auto'])
    expectDeclarations('.aw-viewer-number', ['font:700 28px/.9 var(--font-mono)'])
    expectDeclarations('.aw-viewer-score', [
      'flex:0 0 auto',
      'color:var(--gold)',
      'font:700 17px/1 var(--font-mono)',
    ])
    expectDeclarations('.aw-actions-header .aw-btn', [
      'height:24px',
      'padding:0 8px',
      'border-color:var(--border)',
      'font:500 11.5px/1 var(--font-sans)',
    ])
    expectDeclarations('.aw-actions-header .aw-btn-primary', [
      'height:28px',
      'padding:0 12px',
      'font-weight:600',
    ])
  })

  it('keeps edit-only reel controls on the right vignette instead of in layout flow', () => {
    expectDeclarations('.aw-volume-reel-controls', [
      'position:absolute',
      'top:6px',
      'right:7px',
      'isolation:isolate',
      'display:flex',
      'align-items:flex-start',
      'justify-content:flex-end',
      'max-width:calc(100% - 68px)',
    ])
    expectDeclarations('.aw-volume-reel-controls::before', [
      'inset:-7px -7px -7px -28px',
      'background:color-mix(in srgb,var(--color-panel) 48%,transparent)',
      // Tokenized in a3e4cf8c: raw blur(8px) saturate(112%) → the control
      // glass role token (card-foundation.guard rejects raw backdrop values;
      // the two guards must agree on the same declaration).
      'backdrop-filter:var(--glass-filter-control)',
      'mask-image:radial-gradient(ellipse 100% 105% at 100% 50%,#000 24%,rgba(0,0,0,.78) 54%,transparent 100%)',
    ])
    expectDeclarations('.aw-volume-reel-head .aw-volume-add', [
      'flex:0 0 auto',
      'margin:-6px 0 0',
    ])
  })

  it('removes the old glass overlay and compensating viewer margin', () => {
    expect(css).not.toMatch(/\.aw-draft-viewer::before\s*\{/)
    expect(ruleBody(css, '.aw-draft-viewer')).not.toMatch(/(?:^|;)margin:/)
  })
})

describe('G1R Draft Viewer slide and edge port', () => {
  it('ports the content-only slide frame declarations', () => {
    expectDeclarations('.aw-section-slide', [
      'height:100%',
      'flex:0 0 100%',
      'padding:8px 49px 10px',
    ])
    expect(css).not.toMatch(/\.aw-section-header\s*\{/)
    expectDeclarations('.aw-slide-grid', [
      'position:relative',
      'grid-template-columns:minmax(0,1fr)',
      'border:1px solid var(--border)',
      'border-radius:var(--r-md)',
      'background:rgba(21,17,15,.58)',
    ])
    expectDeclarations('.aw-section-canvas', [
      'overflow:auto',
      'padding:12px 13px',
    ])
    expectDeclarations('.aw-section-edge', ['width:41px', 'height:128px', 'gap:7px'])
    expectDeclarations('.aw-edge-label', ['writing-mode:vertical-rl'])
  })

  it('rejects approximate wrappers and layout-bearing transitions', () => {
    expect(css).not.toMatch(/\.aw-slide-main\s*\{/)
    expect(css).not.toMatch(/display\s*:\s*contents/)
    for (const transition of css.matchAll(
      /(\.aw-(?:section|slide|deck|comment|marker|volume)[^{}]*)\{[^{}]*transition(?:-property)?\s*:\s*([^;}]+)/g,
    )) {
      if ((transition[1] ?? '').includes('.aw-volume-card')) continue
      expect(transition[2] ?? '').not.toMatch(
        /\b(?:all|width|flex-basis|grid-template|left|right)\b/,
      )
    }
  })
})

describe('G1 rail AI-active action pulse', () => {
  it('defines a reduced-motion-safe pulse for the rail AI button', () => {
    expect(css).toMatch(
      /\.aw-marker-card-rail\s+\.aw-marker-btn-primary(?:\.is-ai-active|\[data-ai-active="true"\])/,
    )
    expect(css).toContain('animation:aw-rail-ai-pulse')
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:reduce\)[\s\S]*?\.aw-marker-card-rail\s+\.aw-marker-btn-primary[\s\S]*?animation:none/,
    )
  })
})

describe('G1 flattened reading surface', () => {
  it('ports direct-film section content and CM host density', () => {
    expectDeclarations('.aw-section-content', [
      'padding:0',
      'overflow:visible',
      'border:0',
      'border-radius:0',
      'background:transparent',
      'font:400 10px/1.62 var(--font-sans)',
      'color:var(--text-2)',
    ])
    expectDeclarations('.aw-cm-host', [
      'padding:0',
      'border:0',
      'background:transparent',
    ])
    expectDeclarations('.aw-cm-host[data-editable="true"]', [
      'padding:10px 11px',
      'border:1px solid var(--brand-border)',
      'border-radius:var(--r-sm)',
      'background:var(--color-app)',
    ])
  })

  it('keeps live-preview tables on the 9px direct-film scale', () => {
    expectDeclarations('.aw-cm-host .cm-lp-table-row', ['font-size:9px'])
    expectDeclarations('.aw-cm-host .cm-lp-table', ['font:400 9px/1.55 var(--font-sans)'])
    expectDeclarations('.aw-cm-host .cm-lp-table thead th', ['padding:3px 6px'])
    expectDeclarations('.aw-cm-host .cm-lp-table tbody td', ['padding:3px 6px'])
    expectDeclarations('.aw-cm-host .cm-lp-table-wrap', ['overflow-x:auto'])
    expect(ruleBody(css, '.aw-cm-host .cm-lp-table-row')).not.toMatch(/font-size:13px/)
    expect(ruleBody(css, '.aw-cm-host .cm-lp-table')).not.toMatch(/font:400 13px/)
    expect(ruleBody(css, '.aw-cm-host .cm-lp-table-wrap')).not.toMatch(
      /overflow-y:(?:auto|scroll)/,
    )
  })

  it('rejects nested vertical scrollers on content surfaces', () => {
    for (const selector of [
      '.aw-section-content',
      '.aw-cm-host',
      '.aw-role-card',
      '.aw-bookrules-form',
    ]) {
      const body = ruleBody(css, selector)
      expect(body, selector).not.toMatch(/overflow-y:(?:auto|scroll)/)
    }
  })
})

describe('G1 adaptive comment rail bands', () => {
  it('uses container queries instead of viewport display:none', () => {
    expect(css).not.toMatch(
      /@media\s*\(max-width:1100px\)[^{]*\{[^}]*\.aw-comment-rail\s*\{[^}]*display\s*:\s*none/s,
    )
    expect(css).toContain('@container draft-viewer (max-width:519px)')
    expect(css).toContain('@container draft-viewer (min-width:520px) and (max-width:759px)')
    expect(css).toContain('@container draft-viewer (min-width:760px)')
  })

  it('keeps overlay base and docks the wide rail only while explicitly pinned', () => {
    const overlay = ruleBody(css, '.aw-comment-rail')
    expect(overlay).toContain(normalize('position:absolute'))
    expect(overlay).toContain(normalize('inset:7px 7px 7px auto'))
    expect(overlay).toContain(normalize('visibility:hidden'))
    expect(overlay).toMatch(/opacity|transform/)

    expect(css).toMatch(
      /@container draft-viewer \(min-width:760px\)[\s\S]*?\.aw-slide-grid:has\(> \.aw-comment-rail\[data-pinned="true"\]\)\{[^}]*grid-template-columns:minmax\(0,1fr\) 205px/,
    )
    expect(css).toMatch(
      /@container draft-viewer \(min-width:760px\)[\s\S]*?\.aw-comment-rail\[data-pinned="true"\]\{[^}]*position:relative/,
    )
    expect(css).toMatch(
      /@container draft-viewer \(min-width:760px\)[\s\S]*?\.aw-comment-rail\[data-pinned="true"\]\{[^}]*visibility:visible/,
    )
    expect(css).toMatch(
      /@container draft-viewer \(min-width:760px\)[\s\S]*?\.aw-comment-rail\[data-pinned="true"\]\{[^}]*transform:none/,
    )
    expect(css).not.toMatch(
      /@container draft-viewer \(min-width:760px\)[\s\S]*?\.aw-comment-rail-pin\{[^}]*display:none/,
    )
  })

  it('opens the overlay with a short composited glide and respects reduced motion', () => {
    expectDeclarations('.aw-comment-rail', [
      'transform:translate3d(22px,0,0)',
      'backface-visibility:hidden',
      'will-change:transform,opacity',
      'contain:paint',
      'opacity 180ms cubic-bezier(.2,.7,.2,1)',
      'transform 260ms cubic-bezier(.16,1,.3,1)',
      'visibility 0s linear 260ms',
    ])
    expectDeclarations('.aw-comment-rail[data-open="true"]', [
      'transform:translate3d(0,0,0)',
      'transition-delay:0s',
    ])
    expect(css).toMatch(
      /@media \(prefers-reduced-motion:reduce\)\{[^}]*\.aw-comment-rail\{[^}]*transition:none/s,
    )
  })

  it('hides section edges and reclaims their 49px gutters below 760cqi', () => {
    expect(css).toMatch(
      /@container draft-viewer \(max-width:759px\)[\s\S]*?\.aw-section-slide\{[^}]*padding-inline:0/,
    )
    expect(css).toMatch(
      /@container draft-viewer \(max-width:759px\)[\s\S]*?\.aw-section-edge\{[^}]*display:none/,
    )
  })

  it('C1: every section shares one glass overlay shell before immersive pinning', () => {
    expectDeclarations('.aw-comment-rail', [
      'inset:7px 7px 7px auto',
      'height:auto',
      'border:1px solid color-mix(in srgb, var(--text-3) 24%, transparent)',
      'border-radius:var(--r-md)',
      'color-mix(in srgb,var(--color-panel) 70%,transparent)',
      '-webkit-backdrop-filter:var(--glass-filter-panel)',
      'backdrop-filter:var(--glass-filter-panel)',
    ])
    expect(css).not.toMatch(
      /\.aw-section-slide\[data-section="[^"]+"\] \.aw-comment-rail\{/,
    )
    // immersive band kills blur and restores the mockup solid:
    // Match the full min-width:760px container (single-level nested braces).
    const immersive = css.match(
      /@container draft-viewer \(min-width:760px\)\{(?:[^{}]|\{[^{}]*\})*\}/,
    )![0]
    expect(immersive).toContain('backdrop-filter:none')
    expect(immersive).toContain('-webkit-backdrop-filter:none')
    expect(immersive).toContain('background:rgba(28,25,23,.72)')
    // reduced-transparency fallback exists:
    expect(css).toMatch(
      /@media \(prefers-reduced-transparency: ?reduce\)\{[^}]*\.aw-comment-rail\{[^}]*backdrop-filter:none/s,
    )
  })
})

describe('Task 6 rail responsive density', () => {
  it('centers rail action labels and keeps them on one line', () => {
    expectDeclarations('.aw-marker-rail-actions .aw-marker-btn', [
      'justify-content:center',
      'white-space:nowrap',
    ])
  })

  it('keeps every CJK-bearing rail declaration at or above 10px', () => {
    const CJK_RAIL_SELECTORS = [
      '.aw-marker-card-rail .aw-marker-badge',
      '.aw-marker-card-rail .aw-marker-dim',
      '.aw-marker-card-rail .aw-marker-desc',
      '.aw-marker-card-rail .aw-marker-sugg',
      '.aw-marker-rail-actions .aw-marker-btn',
    ]

    for (const selector of CJK_RAIL_SELECTORS) {
      const body = ruleBody(css, selector)
      const sizes = [
        ...body.matchAll(/font:\d{3}([\d.]+)px/g),
        ...body.matchAll(/font-size:([\d.]+)px/g),
      ]
      expect(sizes.length, `${selector} declares no font size`).toBeGreaterThan(0)
      for (const match of sizes) {
        expect(Number(match[1]), `${selector} ${match[0]}`).toBeGreaterThanOrEqual(10)
      }
    }
  })
})

describe('Task 7 version drawer row geometry', () => {
  it('uses fixed rows instead of distributing available drawer height', () => {
    expectDeclarations('.aw-version-drawer .aw-version-row', [
      'flex:0 0 auto',
      'min-height:34px',
    ])
    expect(css).not.toMatch(/\.aw-version-drawer \.aw-version-row\{[^}]*flex:1/s)
  })
})

describe('Task 7 volume map selector geometry', () => {
  it('turns the reel controls into anchored corner HUDs over a full-height deck', () => {
    expect(normalize(css)).toMatch(
      /(?:^|\})\.aw-volume-deck\{[^}]*position:relative;[^}]*grid-template-rows:minmax\(0,1fr\);gap:0/,
    )
    expectDeclarations('.aw-volume-reel-head', [
      'position:absolute',
      'z-index:3',
      'inset:0 0 auto',
      'pointer-events:none',
    ])
    expectDeclarations('.aw-volume-reel-head::before', [
      'left:-13px',
      'transparent 76%',
    ])
    expect(normalize(css)).toMatch(
      /\}\.aw-volume-reel-head::after\{[^}]*right:-13px;[^}]*transparent76%/,
    )
    expectDeclarations('.aw-volume-reel-head > *', [
      'position:relative',
    ])
    expectDeclarations('.aw-volume-reel-controls', [
      'position:absolute',
      'right:7px',
      'pointer-events:auto',
    ])
    expectDeclarations('.aw-volume-reel-nav', ['pointer-events:auto'])
    expectDeclarations('.aw-volume-reel-head .aw-volume-add', ['pointer-events:auto'])
    expectDeclarations('.aw-volume-card:not(.is-active) .aw-volume-selector', [
      'padding-top:39px',
    ])
  })

  it('ports the v4 focus-window reel geometry', () => {
    expectDeclarations('.aw-volume-reel', [
      'display:flex',
      'align-items:stretch',
      'gap:6px',
      'overflow-x:auto',
      'overflow-y:hidden',
      'padding:1px 1px 2px',
      'cursor:grab',
      'touch-action:pan-y',
    ])
    expectDeclarations('.aw-volume-card', [
      'flex:0 0 58px',
      'width:58px',
      'grid-template-columns:58px 0fr',
    ])
    expectDeclarations('.aw-volume-card.is-active', [
      'flex-basis:clamp(344px,calc(100% - 178px),440px)',
      'grid-template-columns:58px minmax(0,1fr)',
    ])
    expectDeclarations('.aw-volume-selector', [
      'width:58px',
      'flex-direction:column',
      'padding:10px 6px 9px',
    ])
    expect(normalize(css)).toMatch(
      /\.aw-volume-panel-body,\.aw-volume-card-body\{[^}]*gap:12px;[^}]*overflow:auto;[^}]*padding:12px11px/,
    )
    expectDeclarations('.aw-volume-panel-body .aw-volume-context-value', [
      'font:500 9.2px/1.56 var(--font-sans)',
    ])
    expectDeclarations('.aw-volume-panel-body .aw-volume-label', [
      'margin-bottom:6px',
      'font:700 9.8px/1.1 var(--font-mono)',
    ])
    expectDeclarations('.aw-volume-objective', [
      'font:400 9.6px/1.58 var(--font-sans)',
    ])
    expectDeclarations('.aw-volume-panel-body .aw-volume-objective.aw-volume-inline-block', [
      'font:400 9.6px/1.58 var(--font-sans)',
    ])
    expectDeclarations('.aw-volume-block-group[data-kind="objective"] .aw-volume-block', [
      'font:400 9px/1.45 var(--font-sans)',
    ])
    expectDeclarations('.aw-volume-kr', [
      'gap:7px',
      'font:400 8.8px/1.52 var(--font-sans)',
    ])
  })

  it('pins cascade-sensitive volume vocabulary against generic content rules', () => {
    expectDeclarations('.aw-volume-map .aw-volume-block p', [
      'margin:0 0 4px',
      'color:inherit',
      'text-indent:0',
    ])
    expectDeclarations('.aw-volume-map .aw-volume-block ol', [
      'margin:0',
      'padding-left:14px',
    ])
    expectDeclarations('.aw-volume-map .aw-volume-copy strong', [
      'font:650 9px/1.15 var(--font-serif)',
      'writing-mode:vertical-rl',
    ])
    expectDeclarations('.aw-volume-map .aw-volume-pacing p', ['margin:0'])
  })

  it('flattens the active card under the narrow container band', () => {
    expect(css).toMatch(
      /@container draft-viewer \(max-width:519px\)[\s\S]*?\.aw-volume-card\.is-active\{[^}]*flex-basis:calc\(100% - 8px\)/,
    )
    expect(css).toMatch(
      /@container draft-viewer \(max-width:519px\)[\s\S]*?\.aw-volume-facts\{[^}]*grid-template-columns:minmax\(0,1fr\)/,
    )
  })

  it('keeps the orphan legacy projection on its horizontal selector geometry', () => {
    expectDeclarations('.aw-volume-map:not([data-editable]) .aw-volume-card', [
      'flex:0 0 92px',
      'display:block',
      'box-shadow:none',
    ])
    expectDeclarations('.aw-volume-map:not([data-editable]) .aw-volume-card-body', [
      'display:grid',
      'grid-template-columns:minmax(0,1.1fr) minmax(145px,.9fr)',
      'overflow:visible',
    ])
    expectDeclarations('.aw-volume-map:not([data-editable]) .aw-volume-copy strong', [
      'writing-mode:horizontal-tb',
      'font:650 8.5px/1.15 var(--font-serif)',
    ])
  })
})

describe('Task 7 hook compact accordion geometry', () => {
  it('ports the v4 summary, chip, detail, and active-chevron hierarchy', () => {
    expectDeclarations('.aw-hook-form-card', [
      'overflow:hidden',
      'border:1px solid var(--border-subtle)',
      'border-radius:var(--r-sm)',
    ])
    expectDeclarations('.aw-hook-summary', [
      'grid-template-columns:31px minmax(0,1fr) 10px',
      'padding:7px 8px',
    ])
    expectDeclarations('.aw-hook-id', [
      'color:var(--gold)',
      'font:700 7.5px/1 var(--font-mono)',
    ])
    expectDeclarations('.aw-hook-chip', [
      'border-radius:var(--r-pill)',
      'font:600 6.5px/1 var(--font-mono)',
    ])
    expectDeclarations('.aw-hook-detail', [
      'grid-template-columns:minmax(0,1fr) auto',
      'padding:0 8px 8px 46px',
    ])
    expectDeclarations('.aw-hook-form-card.is-active .aw-hook-form-chevron', [
      'transform:rotate(90deg)',
    ])
  })
})

describe('D3 Task 5 audit preview island CSS', () => {
  it('declares fixed island geometry + overscroll containment in p1-additions', () => {
    const island = ruleBody(css, '.aw-audit-island')
    expect(island).toContain(normalize('position:fixed'))
    expect(island).toContain(normalize('overscroll-behavior:none'))
    expect(island).not.toMatch(/transition/)
    const body = ruleBody(css, '.aw-audit-island .aw-audit-body')
    expect(body).toContain(normalize('overscroll-behavior:contain'))
  })

  it('mirrors the direct-child panel shell override in both cascade owners', () => {
    for (const source of [css, engagedCss]) {
      const body = ruleBody(source, '.aw-audit-island>.aw-audit-panel')
      expect(body).toContain(normalize('margin:0'))
      expect(body).toContain(normalize('min-height:0'))
    }
  })
})

describe('D3 Task 6 single body and audit pane fit', () => {
  it('retires the workshop audit column and its old viewport stack rule', () => {
    expectDeclarations('.aw-body', ['grid-template-columns:minmax(0,1fr)'])
    expect(css).not.toMatch(/@media\s*\(max-width:1100px\)[^{]*\{[^}]*\.aw-body/s)
  })

  it('pins the transcript audit pane shell in both cascade owners', () => {
    for (const source of [css, engagedCss]) {
      expect(source).toMatch(/\.rs-audit-host \.aw-audit-panel\{[^}]*margin:0/s)
    }
  })

  it('keeps the transcript host clipped so the audit body owns vertical scroll', () => {
    expect(globals).toMatch(/\.rs-audit-host\{[^}]*overflow:hidden/s)
    expect(globals).not.toMatch(/\.rs-audit-host\{[^}]*overflow-y:auto/s)
  })

  it('distinguishes the on-board audit trigger from its idle treatment', () => {
    expectDeclarations('.aw-header-audit-btn[aria-pressed="true"]', [
      'background:rgb(53,36,33)',
    ])
  })
})

describe('D2 Task 4 inline issue card film port', () => {
  it('ports slot geometry, engaged film card, and single rail pulse owner', () => {
    expectDeclarations('.aw-cm-issue-card-slot', [
      'width:100%',
      'display:grid',
      'justify-items:start',
      'padding:8px 6px 2px 16px',
    ])
    for (const decl of [
      'width:min(365px,100%)',
      'padding:11px',
      'border-radius:var(--r-md)',
      'animation:aw-inline-comment-in var(--t-base) var(--ease-out)',
    ]) {
      expect(engagedCss).toMatch(
        new RegExp(
          `\\.aw-marker-card\\{[^}]*${decl.replace(/[().,*+?[\]{}|^$\\/-]/g, '\\$&')}`,
          's',
        ),
      )
    }
    expect(engagedCss).toMatch(/\.aw-marker-card::before\{[^}]*transform:rotate\(45deg\)/s)
    expect(engagedCss).toMatch(/@keyframes aw-inline-comment-in/)
    expect(engagedCss).toMatch(
      /@media \(prefers-reduced-motion:reduce\)\{[^}]*\.aw-marker-card\{[^}]*animation:none/s,
    )
    expect(engagedCss).toMatch(
      /\.aw-marker-card\[data-ai-active="true"\]\{[^}]*background:linear-gradient/s,
    )
    expect(engagedCss).toMatch(
      /\.aw-marker-card\[data-ai-active="true"\]\{[^}]*box-shadow:0 0 0 1px/s,
    )
    // Single live pulse owner remains the rail contract in p1.
    expect(css).toContain('animation:aw-rail-ai-pulse')
    expect(css).toMatch(/@keyframes aw-rail-ai-pulse/)
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:reduce\)[\s\S]*?\.aw-marker-card-rail\s+\.aw-marker-btn-primary[\s\S]*?animation:none/,
    )
    expect(css).not.toContain('aw-ai-active-pulse')
    expect(engagedCss).not.toContain('aw-ai-active-pulse')
    // Deletions in the engaged owner; CompactCard keeps section-tag CSS.
    expect(engagedCss).not.toContain('.aw-marker-sugg-toggle')
    expect(engagedCss).toContain('.aw-marker-section-tag')
    expect(engagedCss).not.toMatch(/\.aw-marker-card\.aw-marker-has-stream/)
    expect(engagedCss).not.toMatch(/\.aw-marker-stream(?:-|\{)/)
    expect(engagedCss).not.toContain('.aw-marker-actions-stream')
  })
})

describe('D2 Task 2 shared section rewrite primitives', () => {
  it('owns the ported rx-toolbar vocabulary in globals', () => {
    expect(globals).toContain('.rx-toolbar')
    expect(globals).toContain(
      '/* ported verbatim from feat/gui-rewrite 606f5d64 (p1-additions L898-976) — unify into one shared file at branch integration */',
    )

    const rxToolbarOwner = /(?:^|[{};,])\s*\.rx-toolbar(?![-_a-zA-Z0-9])/m
    const p1WithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')

    // Ancestor-context overrides may target the shared toolbar, but p1 must
    // never re-own the base selector or any vocabulary beneath that owner.
    expect('.aw-rewrite-slot .rx-toolbar{position:relative}').not.toMatch(rxToolbarOwner)
    expect('.rx-toolbar{display:flex}').toMatch(rxToolbarOwner)
    expect('.rx-toolbar .rx-btn{display:inline-flex}').toMatch(rxToolbarOwner)
    expect(p1WithoutComments).not.toMatch(rxToolbarOwner)
  })

  it('keeps the Workshop adapter independent from editor-only rewrite hosts', () => {
    // Scan import lines only — a prose comment that merely mentions one of
    // these names (e.g. e0658021's RedactionToolbar vocabulary note) is not a
    // coupling. The guard exists to block actual module dependencies.
    const importLines = sectionRewrite
      .split('\n')
      .filter((line) => /^\s*(import\b|export\s+\{?.*\bfrom\b|.*\brequire\s*\()/.test(line))
      .join('\n')
    expect(importLines).not.toMatch(
      /use-editor-rewrite|EditorRewriteOverlay|EditorDivision|RedactionToolbar/,
    )
  })
})
