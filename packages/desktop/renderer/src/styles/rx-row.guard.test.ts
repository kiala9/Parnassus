// @vitest-environment node
/**
 * RX row v2 — pin the premises behind PILL_MAX_CHARS = 24 (spec §5.3).
 *
 * ≤24 on delete/insert ⇒ expandable false ⇒ no chevron, no evidence.
 * If any premise below breaks, short pills can be silently ellipsized with
 * no way for the user to open them (dead information, not a style regression).
 *
 * ≤24 safety also depends on .tx-th gutter + .tx-op-row indent ≈ 266px chip
 * row width. Re-measure with headless Chrome (scrollWidth vs clientWidth;
 * 27 full-width chars start clipping) after changing thread / op-row padding.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { summarizeOp } from '../components/right-sidebar/transcript/boards/edit-op-summary'
import type { EditOpCard } from '../components/right-sidebar/transcript/boards/boards-view'

const here = dirname(fileURLToPath(import.meta.url)) // renderer/src/styles
const css = readFileSync(join(here, 'globals.css'), 'utf8')

/** Body of the first rule whose selector matches exactly. */
function ruleBody(selector: string): string {
  const re = new RegExp(
    `(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
    'm',
  )
  const m = css.match(re)
  expect(m, `rule ${selector} not found in globals.css`).toBeTruthy()
  return m![2]!
}

const delCard = (text: string): EditOpCard => {
  const { newSnippet: _n, ...c } = {
    opId: 'g',
    seq: 1,
    attemptId: 'a',
    state: 'applied' as const,
    tool: 'delete' as const,
    issueIds: [] as string[],
    summary: 'g',
    oldSnippet: text,
  }
  return c
}

describe('rx-row guard: 24-char pill premises (spec §5.3)', () => {
  it('1. .tx-op-chips wraps so a long pill can take a full row', () => {
    const body = ruleBody('.tx-op-chips')
    expect(body).toMatch(/flex-wrap:\s*wrap/)
  })

  it('2. .tx-op-chip font size is 9.5px (24 full-width chars fit 266px)', () => {
    const body = ruleBody('.tx-op-chip')
    expect(body).toMatch(/font:\s*[^;]*9\.5px/)
  })

  it('3. .tx-op-chip.is-iss is flex:none and never ellipsized', () => {
    const body = ruleBody('.tx-op-chip.is-iss')
    expect(body).toMatch(/flex:\s*none/)
    expect(body, 'co-belonging chips must not be truncated').not.toMatch(/text-overflow/)
    expect(body, 'co-belonging chips must not be max-width clipped').not.toMatch(/max-width/)
  })

  it('4. .is-del / .is-ins ellipsize (they yield width to is-iss)', () => {
    for (const sel of ['.tx-op-chip.is-del', '.tx-op-chip.is-ins']) {
      const body = ruleBody(sel)
      expect(body, sel).toMatch(/overflow:\s*hidden/)
      expect(body, sel).toMatch(/text-overflow:\s*ellipsis/)
    }
  })

  it('5. behavior: 24-char delete not expandable; 25-char is', () => {
    const s24 = summarizeOp(delCard('甲'.repeat(24)))
    expect(s24.expandable).toBe(false)
    expect(s24.pills[0]!.truncated).toBe(false)

    const s25 = summarizeOp(delCard('甲'.repeat(25)))
    expect(s25.expandable).toBe(true)
    expect(s25.pills[0]!.truncated).toBe(true)
  })
})
