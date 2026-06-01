import { describe, it, expect, vi } from 'vitest'

// Mock only getModel; keep the REAL getSupportedThinkingLevels so the test
// exercises pi-ai's actual level-filtering logic against a controlled model.
vi.mock('@earendil-works/pi-ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@earendil-works/pi-ai')>()
  return {
    ...actual,
    getModel: vi.fn((provider: string, slug: string) => {
      if (provider === 'opencode-go' && slug === 'deepseek-v4-flash') {
        return {
          id: slug,
          reasoning: true,
          // low/medium/minimal map to null -> pi-ai drops them
          thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', xhigh: 'max' },
        }
      }
      if (provider === 'openai' && slug === 'gpt-5') {
        return { id: slug, reasoning: true, thinkingLevelMap: { off: null } }
      }
      if (provider === 'custom' && slug === 'plain-chat') {
        return { id: slug, reasoning: false }
      }
      return undefined
    }),
  }
})

import { supportedThinkingLevels } from './reasoning-capability.js'

describe('supportedThinkingLevels', () => {
  it('applies the OC override for opencode-go deepseek-v4 (low/medium now offered)', () => {
    expect(supportedThinkingLevels('opencode-go', 'deepseek-v4-flash')).toEqual([
      'off',
      'low',
      'medium',
      'high',
      'xhigh',
    ])
  })

  it('returns levels for a model whose off maps to null (gpt-5: always reasons)', () => {
    expect(supportedThinkingLevels('openai', 'gpt-5')).toEqual([
      'minimal',
      'low',
      'medium',
      'high',
    ])
  })

  it('returns ["off"] for a reasoning:false model', () => {
    expect(supportedThinkingLevels('custom', 'plain-chat')).toEqual(['off'])
  })

  it('returns [] when pi-ai has no entry for the (provider, slug) pair', () => {
    expect(supportedThinkingLevels('nope', 'unknown-model')).toEqual([])
  })
})
