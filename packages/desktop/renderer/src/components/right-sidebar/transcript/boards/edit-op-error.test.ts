import { describe, expect, it } from 'vitest'
import { humanError } from './edit-op-error'

describe('humanError', () => {
  it.each([
    ['old_text_mismatch', '原文没对上'],
    ['ambiguous_old_text', '原文有多处匹配'],
    ['no_op_edit', '改了等于没改'],
    ['invalid_arguments', '参数不合法'],
    ['invalid_tool', '工具用错'],
    ['not_an_edit_tool', '工具用错'],
  ])('maps known code %s -> %s', (code, expected) => {
    expect(humanError(code)).toBe(expected)
  })

  it('returns unknown codes unchanged (real path: guard_failed is not in the six-value union)', () => {
    expect(humanError('guard_failed')).toBe('guard_failed')
  })
})
