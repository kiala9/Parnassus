import { describe, it, expect } from 'vitest'
import type { ProviderProfile } from '../../shared/ipc-contract'
import {
  reasoningLookupKey,
  effortsForModel,
  lowestEffort,
  resolveDefaultReasoningLevel,
} from './reasoning-efforts'

function profile(over: Partial<ProviderProfile>): ProviderProfile {
  return {
    id: 'p',
    label: 'P',
    kind: 'preset',
    baseURL: 'https://x/v1',
    apiKeySource: 'manual',
    apiKey: 'k',
    models: [],
    temperature: 0.7,
    isEnabled: true,
    ...over,
  }
}

describe('reasoningLookupKey', () => {
  it('preset → presetId', () => {
    expect(reasoningLookupKey(profile({ kind: 'preset', presetId: 'openai' }))).toBe('openai')
  })
  it('OAuth profile → preset oauthProviderKey (anthropic)', () => {
    const p = profile({ kind: 'preset', presetId: 'anthropic', useOauth: true, oauthTokenRef: 't1' })
    expect(reasoningLookupKey(p)).toBe('anthropic')
  })
  it('custom → undefined (pi-ai has no entry)', () => {
    expect(reasoningLookupKey(profile({ kind: 'custom' }))).toBeUndefined()
  })
})

describe('effortsForModel (complete live metadata, then pi-ai)', () => {
  it('keeps all effort levels from a complete Anthropic Models API entry', () => {
    const p = profile({
      presetId: 'anthropic',
      models: [{
        slug: 'claude-opus-5',
        name: 'Claude Opus 5',
        enabled: true,
        metadataStatus: 'complete',
        profile: {
          reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
      }],
    })
    expect(effortsForModel(p, 'claude-opus-5')).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ])
  })

  it('opencode-go deepseek-v4-flash → [low, medium, high, xhigh] (OC override restores low/medium)', () => {
    const p = profile({ presetId: 'opencode-go', baseURL: 'https://opencode.ai/zen/go/v1' })
    expect(effortsForModel(p, 'deepseek-v4-flash')).toEqual(['low', 'medium', 'high', 'xhigh'])
  })
  it('openai gpt-5 → [minimal, low, medium, high]', () => {
    const p = profile({ presetId: 'openai' })
    expect(effortsForModel(p, 'gpt-5')).toEqual(['minimal', 'low', 'medium', 'high'])
  })
  it('falls back to the model hand-declared list when pi-ai has no entry', () => {
    // deepseek-reasoner is absent from pi-ai's registry under this key.
    const p = profile({
      presetId: 'deepseek',
      models: [
        { slug: 'deepseek-reasoner', name: 'R', enabled: true, profile: { reasoningEfforts: ['low', 'medium', 'high'] } },
      ],
    })
    expect(effortsForModel(p, 'deepseek-reasoner')).toEqual(['low', 'medium', 'high'])
  })
  it('custom provider with no pi-ai entry and no hand-list → []', () => {
    const p = profile({ kind: 'custom', models: [{ slug: 'mystery', name: 'M', enabled: true }] })
    expect(effortsForModel(p, 'mystery')).toEqual([])
  })
})

describe('lowestEffort', () => {
  it('dsv4 → low (lowest meaningful, OC override restores low/medium)', () => {
    const p = profile({ presetId: 'opencode-go' })
    expect(lowestEffort(p, 'deepseek-v4-flash')).toBe('low')
  })
  it('gpt-5 → minimal', () => {
    expect(lowestEffort(profile({ presetId: 'openai' }), 'gpt-5')).toBe('minimal')
  })
  it('non-reasoning model → undefined', () => {
    const p = profile({ kind: 'custom', models: [{ slug: 'plain', name: 'P', enabled: true }] })
    expect(lowestEffort(p, 'plain')).toBeUndefined()
  })
})

describe('resolveDefaultReasoningLevel (默认 = auto-on lowest)', () => {
  it('explicit none stays none (off)', () => {
    expect(resolveDefaultReasoningLevel('none', profile({ presetId: 'opencode-go' }), 'deepseek-v4-flash')).toBe('none')
  })
  it('explicit level passes through', () => {
    expect(resolveDefaultReasoningLevel('high', profile({ presetId: 'openai' }), 'gpt-5')).toBe('high')
  })
  it('undefined on a reasoning model → lowest supported (auto-on)', () => {
    expect(resolveDefaultReasoningLevel(undefined, profile({ presetId: 'opencode-go' }), 'deepseek-v4-flash')).toBe('low')
  })
  it("'default' on a reasoning model → lowest supported", () => {
    expect(resolveDefaultReasoningLevel('default', profile({ presetId: 'openai' }), 'gpt-5')).toBe('minimal')
  })
  it('undefined on a non-reasoning model → default (no param)', () => {
    const p = profile({ kind: 'custom', models: [{ slug: 'plain', name: 'P', enabled: true }] })
    expect(resolveDefaultReasoningLevel(undefined, p, 'plain')).toBe('default')
  })
})
