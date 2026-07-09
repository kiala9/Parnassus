// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url)) // renderer/src/styles
const css = readFileSync(join(here, 'fault-surface.css'), 'utf8')

/** Body of the first rule whose selector list matches `selector` exactly. */
function ruleBody(selector: string): string {
  const re = new RegExp(`(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm')
  const m = css.match(re)
  expect(m, `rule ${selector} not found in fault-surface.css`).toBeTruthy()
  return m![2]!
}

/**
 * Incident reel height-collapse regression.
 *
 * `.run-fault-list` is a bounded (`max-height`) column flex container with
 * `overflow-y: auto`. Flex items default to `flex-shrink: 1`, so once the
 * faults exceed the box the browser SHRINKS every item instead of overflowing:
 * `scrollHeight === clientHeight`, the scrollbar never appears, and each
 * `.run-fault-item` squashes to ~9px — a bare rail line, its content clipped by
 * its own `overflow: hidden`.
 *
 * Measured (headless Chrome, real stylesheet): 2 faults → 90px/item;
 * 17 faults → 9px/item, `scrollable === false`.
 *
 * The item must therefore opt out of shrinking.
 */
describe('incident reel: fault items never shrink inside the bounded scroll list', () => {
  it('.run-fault-list stays a bounded, scrollable column flex container', () => {
    const body = ruleBody('.run-fault-list')
    expect(body).toMatch(/flex-direction:\s*column/)
    expect(body).toMatch(/max-height:/)
    expect(body).toMatch(/overflow-y:\s*auto/)
  })

  it('.run-fault-item opts out of flex shrinking', () => {
    const body = ruleBody('.run-fault-item')
    // `flex-shrink: 0` or a `flex` shorthand whose shrink component is 0.
    const shrinkZero =
      /flex-shrink:\s*0\b/.test(body) || /flex:\s*\d+(\.\d+)?\s+0\b/.test(body)
    expect(
      shrinkZero,
      '.run-fault-item must set flex-shrink: 0, otherwise many faults collapse each row to a ~9px line',
    ).toBe(true)
  })
})
