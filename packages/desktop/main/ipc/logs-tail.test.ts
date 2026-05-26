import { describe, expect, it } from 'vitest'
// Note: recordToLine is private; we test via behavior. Two options:
// (a) export recordToLine for testing
// (b) test only via integration (jsonl → chokidar → broadcast)
// Pick (a) — minimal export expansion for test isolation.

import { recordToLine } from './logs-tail'

describe('logs-tail recordToLine (P4-2 T1)', () => {
  it('populates src from rec.agent and strips agent prefix from text', () => {
    const out = recordToLine({
      ts: '2026-05-26T14:32:08.123Z',
      level: 'info',
      msg: 'drafted plan',
      agent: 'architect',
    })
    expect(out.src).toBe('architect')
    expect(out.text).toBe('drafted plan')
    expect(out.text).not.toMatch(/architect/)
  })

  it('defaults src to "system" when agent missing', () => {
    const out = recordToLine({
      ts: '2026-05-26T14:31:55.000Z',
      level: 'info',
      msg: 'opened book',
    })
    expect(out.src).toBe('system')
  })

  it('preserves time/level/text fallbacks from existing logic', () => {
    const out = recordToLine({
      ts: '2026-05-26T14:29:11.000Z',
      level: 'warn',
      type: 'reindex',
    })
    expect(out.time).toBe('14:29:11')
    expect(out.level).toBe('warn')
    expect(out.text).toBe('reindex')
    expect(out.src).toBe('system')
  })

  it('coerces unknown level to info', () => {
    const out = recordToLine({
      ts: '2026-05-26T14:00:00.000Z',
      level: 'critical',
      msg: 'panic',
    })
    expect(out.level).toBe('info')
  })
})
