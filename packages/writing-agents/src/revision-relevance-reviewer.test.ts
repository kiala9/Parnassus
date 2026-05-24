import { describe, it, expect } from 'vitest'
import { parseRelevanceResult } from './revision-relevance-reviewer'

describe('parseRelevanceResult', () => {
  it('parses clean JSON', () => {
    const raw = '{"passed": true, "rationale": "补强了角色 flag"}'
    expect(parseRelevanceResult(raw)).toEqual({
      passed: true,
      rationale: '补强了角色 flag',
    })
  })

  it('strips ```json fences', () => {
    const raw = '```json\n{"passed": false, "rationale": "改动散乱"}\n```'
    expect(parseRelevanceResult(raw)).toEqual({
      passed: false,
      rationale: '改动散乱',
    })
  })

  it('strips bare ``` fences', () => {
    const raw = '```\n{"passed": true, "rationale": "OK"}\n```'
    expect(parseRelevanceResult(raw)).toEqual({ passed: true, rationale: 'OK' })
  })

  it('throws on missing passed field', () => {
    expect(() =>
      parseRelevanceResult('{"rationale": "no passed"}'),
    ).toThrow(/shape invalid/)
  })

  it('throws on non-boolean passed', () => {
    expect(() =>
      parseRelevanceResult('{"passed": "yes", "rationale": "x"}'),
    ).toThrow(/shape invalid/)
  })

  it('throws on malformed JSON with raw excerpt', () => {
    expect(() => parseRelevanceResult('not json at all {{{')).toThrow(/parse failed/)
  })

  it('truncates rationale > 30 chars with ellipsis', () => {
    const longRationale = '一'.repeat(45)
    const raw = `{"passed": true, "rationale": "${longRationale}"}`
    const result = parseRelevanceResult(raw)
    expect(result.rationale.length).toBe(31)  // 30 chars + …
    expect(result.rationale).toBe('一'.repeat(30) + '…')
  })

  it('keeps rationale ≤ 30 chars untouched', () => {
    const raw = '{"passed": true, "rationale": "短理由"}'
    expect(parseRelevanceResult(raw).rationale).toBe('短理由')
  })
})
