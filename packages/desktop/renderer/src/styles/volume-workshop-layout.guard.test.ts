// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, 'p1-additions.css'), 'utf8')

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'm'))
  expect(match, `rule ${selector} not found in p1-additions.css`).toBeTruthy()
  return match![1]!
}

describe('Volume Workshop content-driven edit layout', () => {
  it('lets narrative textareas grow without creating nested scroll regions', () => {
    const autosize = ruleBody('.aw-volume-autosize')

    expect(autosize).toMatch(/field-sizing:\s*content/)
    expect(autosize).toMatch(/overflow:\s*hidden/)
    expect(autosize).toMatch(/resize:\s*none/)
    expect(autosize).not.toMatch(/max-height/)
  })

  it('makes the panel body scroll instead of shrinking its content groups', () => {
    expect(ruleBody('.aw-volume-panel-body>*')).toMatch(/flex-shrink:\s*0/)
  })

  it('resets the multiline KR control instead of inheriting native textarea chrome', () => {
    const keyResult = ruleBody('.aw-volume-panel-body .aw-volume-inline-kr')

    expect(keyResult).toMatch(/border:\s*0/)
    expect(keyResult).toMatch(/outline:\s*none/)
    expect(keyResult).toMatch(/margin:\s*0/)
    expect(keyResult).toMatch(/display:\s*block/)
  })

  it('keeps view and edit modes on the same minimum vertical rhythm', () => {
    expect(ruleBody('.aw-volume-context-value')).toMatch(/min-height:\s*2\.9em/)
    expect(ruleBody('.aw-volume-objective')).toMatch(/min-height:\s*2\.96em/)
    expect(css).toMatch(
      /\.aw-volume-fact p,\s*\.aw-volume-fact \.aw-volume-inline-block\s*\{[^}]*min-height:\s*2\.84em/,
    )
    expect(css).not.toMatch(/textarea\.aw-volume-context-value\s*\{/)
  })
})
