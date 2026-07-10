// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, 'p1-additions.css'), 'utf8')

function draftStripTransitionDeclarations(source: string): string[] {
  const declarations: string[] = []
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1] ?? ''
    const body = match[2] ?? ''
    if (!/\.aw-(?:draft|drafts|version|strip|scroll)-/.test(selector)) continue
    for (const transition of body.matchAll(/transition(?:-property)?\s*:\s*([^;}]*)/g)) {
      declarations.push(transition[1] ?? '')
    }
  }
  return declarations
}

describe('DraftStrip motion contract', () => {
  it('never transitions layout-bearing width or grid properties', () => {
    const declarations = draftStripTransitionDeclarations(css)
    expect(declarations.length).toBeGreaterThan(0)
    for (const declaration of declarations) {
      expect(declaration).not.toMatch(
        /\b(?:all|width|flex-basis|grid-template(?:-(?:columns|rows|areas))?)\b/,
      )
    }
  })

  it('covers strip selector aliases and shorthand escape hatches', () => {
    const unsafe = draftStripTransitionDeclarations(`
      .aw-drafts-strip { transition: all 200ms ease; }
      .aw-strip-shell { transition: grid-template 200ms ease; }
      .aw-scroll-button { transition-property: width; }
    `)
    expect(unsafe).toEqual(['all 200ms ease', 'grid-template 200ms ease', 'width'])
  })

  it('keeps an immediate reduced-motion path', () => {
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.aw-draft-card\s*\{\s*transition:\s*none\s*\}/,
    )
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.aw-drafts-strip\s*\{\s*scroll-behavior:\s*auto\s*\}/,
    )
  })
})
