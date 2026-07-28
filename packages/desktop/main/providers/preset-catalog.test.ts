import { describe, expect, it } from 'vitest'
import { PRESET_CATALOG } from './preset-catalog'

describe('PRESET_CATALOG', () => {
  it('ships exactly 16 entries (incl. xai + antigravity)', () => {
    expect(PRESET_CATALOG).toHaveLength(16)
  })

  it('every entry has unique id', () => {
    const ids = PRESET_CATALOG.map((p) => p.id)
    const seen = new Set(ids)
    expect(seen.size).toBe(ids.length)
  })

  it('envVar is uppercase ALPHA_NUM_UNDER or empty', () => {
    for (const p of PRESET_CATALOG) {
      if (p.envVar === '') {
        expect(p.requiresApiKey).toBe(false)
        continue
      }
      expect(p.envVar).toMatch(/^[A-Z][A-Z0-9_]*$/)
    }
  })

  it('letter is single uppercase or lowercase character', () => {
    for (const p of PRESET_CATALOG) {
      expect(p.letter).toHaveLength(1)
    }
  })

  it('tone is a non-empty CSS color string', () => {
    for (const p of PRESET_CATALOG) {
      expect(p.tone.length).toBeGreaterThan(0)
      // accept oklch(...), #rrggbb, or rgb(...) — basic sanity
      expect(p.tone).toMatch(/^(oklch\(|#|rgb\()/)
    }
  })

  it('every defaultModels entry has non-empty slug + name + capabilities array', () => {
    for (const p of PRESET_CATALOG) {
      for (const m of p.defaultModels) {
        expect(m.slug.length).toBeGreaterThan(0)
        expect(m.name.length).toBeGreaterThan(0)
        expect(Array.isArray(m.capabilities)).toBe(true)
      }
    }
  })

  it('builtin models expose structured profile data for composer menus', () => {
    const openai = PRESET_CATALOG.find((p) => p.id === 'openai')!
    const gpt5 = openai.defaultModels.find((m) => m.slug === 'gpt-5')!
    expect(gpt5.profile).toEqual({
      contextTokens: 400000,
      reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
    })

    const anthropic = PRESET_CATALOG.find((p) => p.id === 'anthropic')!
    expect(anthropic.defaultModels.slice(0, 4).map((model) => model.slug)).toEqual([
      'claude-opus-5',
      'claude-fable-5',
      'claude-sonnet-5',
      'claude-opus-4-8',
    ])
    expect(anthropic.defaultModels[0]?.profile).toMatchObject({
      contextTokens: 1000000,
      maxOutputTokens: 128000,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      adaptiveThinking: true,
      inputModalities: ['text', 'image', 'pdf'],
    })

    const deepseek = PRESET_CATALOG.find((p) => p.id === 'deepseek')!
    const reasoner = deepseek.defaultModels.find((m) => m.slug === 'deepseek-reasoner')!
    expect(reasoner.profile?.reasoningEfforts).toEqual(['low', 'medium', 'high'])
    expect(reasoner.profile?.contextTokens).toBe(64000)

    const opencodeGo = PRESET_CATALOG.find((p) => p.id === 'opencode-go')!
    const dsv4Flash = opencodeGo.defaultModels.find((m) => m.slug === 'deepseek-v4-flash')!
    const dsv4Pro = opencodeGo.defaultModels.find((m) => m.slug === 'deepseek-v4-pro')!
    expect(dsv4Flash.profile?.reasoningEfforts).toEqual(['default', 'low', 'medium', 'high', 'max'])
    expect(dsv4Pro.profile?.reasoningEfforts).toEqual(['default', 'low', 'medium', 'high', 'max'])
    expect(dsv4Flash.profile?.contextTokens).toBe(1000000)
    expect(dsv4Pro.profile?.contextTokens).toBe(200000)

    const xai = PRESET_CATALOG.find((p) => p.id === 'xai')!
    const multiAgent = xai.defaultModels.find((m) => m.slug === 'grok-4.20-multi-agent')!
    const grok45 = xai.defaultModels.find((m) => m.slug === 'grok-4.5')!
    expect(multiAgent.profile).toEqual({
      contextTokens: 1000000,
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
    })
    expect(multiAgent.capabilities).toContain('多智能体')
    expect(grok45.profile).toEqual({
      contextTokens: 500000,
      reasoningEfforts: ['low', 'medium', 'high'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
    })
  })

  it('uses the verified OpenCode Go OpenAI-compatible endpoint', () => {
    const opencodeGo = PRESET_CATALOG.find((p) => p.id === 'opencode-go')!
    expect(opencodeGo.baseURL).toBe('https://opencode.ai/zen/go/v1')
  })

  it('baseURL begins with http:// or https://', () => {
    for (const p of PRESET_CATALOG) {
      expect(p.baseURL).toMatch(/^https?:\/\//)
    }
  })

  // P5-5 T1: openai gets oauthProviderKey in that ship.
  // Anthropic is added by the Anthropic provider project.
  it('openai preset has oauthProviderKey: "openai-codex" (P5-5)', () => {
    const openai = PRESET_CATALOG.find((p) => p.id === 'openai')!
    expect(openai.oauthProviderKey).toBe('openai-codex')
  })

  it('non-OAuth presets do NOT have oauthProviderKey set', () => {
    const oauthPresetIds = new Set(['openai', 'anthropic', 'xai', 'antigravity'])
    for (const p of PRESET_CATALOG) {
      if (oauthPresetIds.has(p.id)) continue
      expect(p.oauthProviderKey).toBeUndefined()
    }
  })

  it('includes an Anthropic preset wired for OAuth (Claude Pro/Max)', () => {
    const anthropic = PRESET_CATALOG.find((p) => p.id === 'anthropic')
    expect(anthropic).toBeDefined()
    expect(anthropic!.oauthProviderKey).toBe('anthropic')
    expect(anthropic!.baseURL).toBe('https://api.anthropic.com')
    expect(anthropic!.envVar).toBe('ANTHROPIC_API_KEY')
    // Seeded with at least one Claude model (full list arrives via getModels).
    expect(anthropic!.defaultModels.length).toBeGreaterThan(0)
  })

  it('xai preset is OAuth-wired to oauthProviderKey "xai"', () => {
    const xai = PRESET_CATALOG.find((p) => p.id === 'xai')
    expect(xai).toBeDefined()
    expect(xai!.oauthProviderKey).toBe('xai')
    expect(xai!.baseURL).toMatch(/^https?:\/\//)
  })

  it('antigravity preset is OAuth-wired to oauthProviderKey "google-antigravity"', () => {
    const antigravity = PRESET_CATALOG.find((p) => p.id === 'antigravity')
    expect(antigravity).toBeDefined()
    expect(antigravity!.oauthProviderKey).toBe('google-antigravity')
    expect(antigravity!.baseURL).toMatch(/^https?:\/\//)
  })
})
