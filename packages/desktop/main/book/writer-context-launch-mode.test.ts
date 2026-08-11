import { describe, expect, it } from 'vitest'
import { resolveWriterContextLaunchModeV0 } from './writer-context-launch-mode'

describe('Writer-context host launch mode', () => {
  it('defaults missing and old archive configuration to LEGACY', () => {
    expect(resolveWriterContextLaunchModeV0(undefined)).toBe('LEGACY')
  })

  it.each(['LEGACY', 'SHADOW', 'FORMAL_CANARY'] as const)(
    'accepts the exact code-owned %s mode',
    (mode) => expect(resolveWriterContextLaunchModeV0(mode)).toBe(mode),
  )

  it.each(['', 'formal_canary', 'FORMAL', ' FORMAL_CANARY '])(
    'fails startup closed for unknown config %j',
    (mode) => expect(() => resolveWriterContextLaunchModeV0(mode)).toThrow(/Invalid MUSES_WRITER_CONTEXT_LAUNCH_MODE/),
  )
})
