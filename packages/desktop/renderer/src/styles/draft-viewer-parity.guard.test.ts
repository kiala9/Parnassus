// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../../../..')
const css = readFileSync(join(here, 'p1-additions.css'), 'utf8')
const mockup = readFileSync(
  join(repoRoot, 'designs/picker-codesign/cards/codex-draftstrip-focus-window-v4-audit-glass.html'),
  'utf8',
)

const MOCKUP_SHA = '5a29e459a3ba48f1d7ae0f5fce81e54b9d657493ca1451f2a7e208ea96c73287'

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
    expect(createHash('sha256').update(mockup).digest('hex')).toBe(MOCKUP_SHA)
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
  it('ports the shell and fixed three-zone header declarations', () => {
    expectDeclarations('.aw-body', [
      'grid-template-columns:minmax(0,1.4fr) minmax(300px,1fr)',
      'gap:8px',
      'padding:10px 16px 12px',
    ])
    expectDeclarations('.aw-draft-viewer', [
      'min-width:0',
      'border:1px solid var(--brand-border)',
      'border-radius:var(--r-lg)',
      'repeating-linear-gradient(115deg,rgba(255,255,255,.014) 0 2px,transparent 2px 8px)',
      'box-shadow:0 8px 24px rgba(0,0,0,.36)',
    ])
    expectDeclarations('.aw-deck-head', [
      'height:58px',
      'grid-template-columns:170px minmax(250px,1fr) 138px',
      'gap:11px',
      'padding:7px 11px',
      'border-bottom:1px solid var(--border)',
    ])
    expectDeclarations('.aw-viewer-number', ['font:700 28px/.9 var(--font-mono)'])
    expectDeclarations('.aw-viewer-score', [
      'color:var(--gold)',
      'font:700 17px/1 var(--font-mono)',
    ])
  })

  it('removes the old glass overlay and compensating viewer margin', () => {
    expect(css).not.toMatch(/\.aw-draft-viewer::before\s*\{/)
    expect(ruleBody(css, '.aw-draft-viewer')).not.toMatch(/(?:^|;)margin:/)
  })
})
