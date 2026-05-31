import { describe, it, expect } from 'vitest'
import { stampAnchors } from './auditor.js'
import type { AuditIssue } from '@muses/writing-contracts'

const prose = ['平静的一行。', '他冷笑一声，转身离去。', '尾声。'].join('\n')

describe('stampAnchors', () => {
  it('attaches an exact anchor when evidence is found', () => {
    const issues: AuditIssue[] = [
      { id: 'i1', severity: 'warn', dimension: 'OOC', description: 'x', evidence: '他冷笑一声，转身离去。' },
    ]
    const out = stampAnchors(issues, prose)
    expect(out[0]!.anchor?.line).toBe(2)
    expect(out[0]!.anchor?.matchQuality).toBe('exact')
  })

  it('stamps none when evidence missing/absent', () => {
    const issues: AuditIssue[] = [{ id: 'i2', severity: 'info', dimension: 'X', description: 'y' }]
    expect(stampAnchors(issues, prose)[0]!.anchor?.matchQuality).toBe('none')
  })
})
