// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, 'CodexScreen.css'), 'utf8')

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^{}]*)\\}`))
  if (!match) throw new Error(`missing rule ${selector}`)
  return match[1]!.replace(/\s+/g, '')
}

describe('CodexScreen scroll contract', () => {
  it('shell is bounded by main.canvas (never grows with content)', () => {
    const body = ruleBody('.codex-screen.app')
    expect(body).toContain('flex:1 1 auto'.replace(/\s+/g, ''))
    expect(body).toContain('min-height:0')
    expect(body).not.toContain('min-height:100%')
  })

  it('two-pane grid allows children to shrink', () => {
    const body = ruleBody('.codex-two')
    expect(body).toContain('min-height:0')
    expect(css).not.toContain('min-height: 620px')
  })

  it('rail owns an independent vertical scroll chain', () => {
    const body = ruleBody('.codex-rail')
    expect(body).toContain('min-height:0')
    expect(body).toContain('overflow-y:auto')
    expect(body).toContain('overscroll-behavior:contain')
  })

  it('detail owns an independent scroll chain', () => {
    const body = ruleBody('.codex-detail')
    expect(body).toContain('min-height:0')
    expect(body).toContain('overflow:auto')
    expect(body).toContain('overscroll-behavior:contain')
  })
})
