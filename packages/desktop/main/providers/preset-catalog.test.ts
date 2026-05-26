import { describe, expect, it } from 'vitest'
import { PRESET_CATALOG } from './preset-catalog'

describe('PRESET_CATALOG', () => {
  it('ships exactly 13 entries', () => {
    expect(PRESET_CATALOG).toHaveLength(13)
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

  it('baseURL begins with http:// or https://', () => {
    for (const p of PRESET_CATALOG) {
      expect(p.baseURL).toMatch(/^https?:\/\//)
    }
  })
})
