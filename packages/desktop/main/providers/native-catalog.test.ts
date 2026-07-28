import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchAnthropicModels,
  fetchOpenaiLikeModels,
  modelsEndpointUrl,
  modelsEndpointUrlGeneric,
  modelsEndpointUrlOfficial,
} from './native-catalog'
import { classifyCatalogError } from './catalog-errors'
import { enrichLiveModels, manifestFallbackDescriptors } from './model-manifest'
import type { CatalogResult } from '../../shared/catalog-types'
import { buildLiveCatalogResult } from './native-catalog'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('modelsEndpointUrl baseURL normalization', () => {
  it('official: does not double /v1', () => {
    expect(modelsEndpointUrlOfficial('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/models',
    )
    expect(modelsEndpointUrl('https://api.openai.com/v1/')).toBe(
      'https://api.openai.com/v1/models',
    )
    expect(modelsEndpointUrlOfficial('https://api.x.ai/v1')).toBe('https://api.x.ai/v1/models')
  })

  it('official: adds /v1 when missing', () => {
    expect(modelsEndpointUrlOfficial('https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/models',
    )
  })

  it('generic custom proxy: no forced /v1', () => {
    expect(modelsEndpointUrlGeneric('https://proxy.example/api/openai')).toBe(
      'https://proxy.example/api/openai/models',
    )
    expect(modelsEndpointUrlGeneric('https://proxy.example/api/openai/')).toBe(
      'https://proxy.example/api/openai/models',
    )
  })
})

describe('fetchOpenaiLikeModels (OpenAI + xAI Bearer)', () => {
  it('sends Authorization Bearer and parses data[].id', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ object: 'list', data: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const result = await fetchOpenaiLikeModels({
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
    })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.slugs).toEqual(['gpt-5', 'gpt-5-mini'])
    const call0 = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(call0[0]).toBe('https://api.openai.com/v1/models')
    expect((call0[1].headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
  })

  it('classifies 401 as auth failure shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Invalid API key', { status: 401 })),
    )
    const result = await fetchOpenaiLikeModels({
      baseURL: 'https://api.x.ai/v1',
      apiKey: 'bad',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('auth')
      expect(result.error).toContain('401')
    }
  })

  it('HTTP 200 with malformed JSON is protocol (not network)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json{', { status: 200 })),
    )
    const result = await fetchOpenaiLikeModels({
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('protocol')
      expect(result.error).toMatch(/JSON decode/i)
    }
  })
})

describe('fetchAnthropicModels headers + after_id pagination', () => {
  it('sends x-api-key + anthropic-version and walks after_id until has_more false', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'claude-opus-4-7' }],
            has_more: true,
            last_id: 'claude-opus-4-7',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'claude-sonnet-4-6' }],
            has_more: false,
          }),
          { status: 200 },
        ),
      )
    vi.stubGlobal('fetch', fetchSpy)

    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slugs).toEqual(['claude-opus-4-7', 'claude-sonnet-4-6'])
    }
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    const first = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    const headers = first[1].headers as Record<string, string>
    expect(headers['x-api-key']).toBe('sk-ant-test')
    expect(headers['anthropic-version']).toBeTruthy()
    expect(first[0]).toBe('https://api.anthropic.com/v1/models')
    const secondUrl = (fetchSpy.mock.calls[1] as unknown as [string])[0]
    expect(secondUrl).toContain('after_id=claude-opus-4-7')
  })

  it('uses Claude OAuth bearer + identity headers without leaking x-api-key', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [{
              id: 'claude-sonnet-5',
              display_name: 'Claude Sonnet 5',
              max_input_tokens: 1000000,
              max_tokens: 128000,
              capabilities: {
                effort: {
                  supported: true,
                  low: { supported: true },
                  medium: { supported: true },
                  high: { supported: true },
                  xhigh: { supported: true },
                  max: { supported: true },
                },
                thinking: {
                  supported: true,
                  types: {
                    adaptive: { supported: true },
                    enabled: { supported: false },
                  },
                },
                image_input: { supported: true },
                pdf_input: { supported: true },
              },
            }],
            has_more: false,
          }),
          { status: 200 },
        ),
    )
    vi.stubGlobal('fetch', fetchSpy)

    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-oat-test',
      authMode: 'oauth',
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slugs).toEqual(['claude-sonnet-5'])
      expect(result.descriptors?.[0]).toMatchObject({
        slug: 'claude-sonnet-5',
        displayName: 'Claude Sonnet 5',
        contextWindow: 1000000,
        maxOutput: 128000,
        reasoning: true,
        reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        adaptiveThinking: true,
        modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
        metadataStatus: 'complete',
        source: 'live',
      })
    }
    const call = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    const headers = call[1].headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer sk-ant-oat-test')
    expect(headers['x-api-key']).toBeUndefined()
    expect(headers['anthropic-beta']).toContain('oauth-2025-04-20')
    expect(headers['user-agent']).toMatch(/^claude-cli\//)
    expect(headers['x-app']).toBe('cli')
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true')
  })

  it('protocol failure when has_more without cursor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ data: [{ id: 'claude-a' }], has_more: true }),
            { status: 200 },
          ),
      ),
    )
    // no last_id and empty data for next cursor fallback - data has id so last data id works
    // Force missing cursor: empty data with has_more
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [], has_more: true }), { status: 200 }),
      ),
    )
    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('protocol')
      expect(result.error).toMatch(/without cursor/i)
    }
  })

  it('protocol failure when cursor repeats', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: [{ id: 'same-cursor' }],
              has_more: true,
              last_id: 'same-cursor',
            }),
            { status: 200 },
          ),
      ),
    )
    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
    })
    // first page advances afterId to same-cursor; second page same cursor → repeated
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('protocol')
      expect(result.error).toMatch(/repeated cursor/i)
    }
  })

  it('HTTP 200 with malformed JSON is protocol (not network)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<<<', { status: 200 })),
    )
    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('protocol')
      expect(result.error).toMatch(/JSON decode/i)
    }
  })

  it('protocol failure when page cap exhausted with has_more', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string) => {
        const url = String(_url)
        const match = /after_id=page-(\d+)/.exec(url)
        const n = match ? Number(match[1]) + 1 : 0
        return new Response(
          JSON.stringify({
            data: [{ id: `page-${n}` }],
            has_more: true,
            last_id: `page-${n}`,
          }),
          { status: 200 },
        )
      }),
    )
    const result = await fetchAnthropicModels({
      baseURL: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
      maxPages: 3,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCategory).toBe('protocol')
      expect(result.error).toMatch(/max pages/i)
    }
  })
})

describe('buildLiveCatalogResult live∪enrich / fallback', () => {
  it('live success uses exact live IDs with enrichment and no leakage', () => {
    const result: CatalogResult = buildLiveCatalogResult({
      providerId: 'openai',
      transport: 'openai-responses',
      live: { ok: true, slugs: ['gpt-5', 'totally-new'], latencyMs: 12 },
    })
    expect(result.status).toBe('live')
    if (result.status === 'live') {
      expect(result.models.map((m) => m.slug).sort()).toEqual(
        ['gpt-5', 'totally-new'].sort(),
      )
      expect(result.models.some((m) => m.slug === 'gpt-5-mini')).toBe(false)
      const unknown = result.models.find((m) => m.slug === 'totally-new')!
      expect(unknown.metadataStatus).toBe('partial')
      expect(unknown.source).toBe('live')
    }
  })

  it('live success dedupes repeated IDs into a usable set', () => {
    const result = buildLiveCatalogResult({
      providerId: 'openai',
      transport: 'openai-responses',
      live: {
        ok: true,
        slugs: ['gpt-5', 'totally-new', 'gpt-5', 'totally-new'],
        latencyMs: 8,
      },
    })
    expect(result.status).toBe('live')
    if (result.status === 'live') {
      expect(result.models.map((m) => m.slug)).toEqual(['gpt-5', 'totally-new'])
    }
  })

  it('live failure returns manifest fallback + warning + category', () => {
    const result = buildLiveCatalogResult({
      providerId: 'xai',
      transport: 'openai-responses',
      live: {
        ok: false,
        error: 'HTTP 401: no',
        errorCategory: 'auth',
        latencyMs: 5,
      },
    })
    expect(result.status).toBe('fallback')
    if (result.status === 'fallback') {
      expect(result.errorCategory).toBe('auth')
      expect(result.warnings.some((w) => /live/i.test(w) || /fallback/i.test(w))).toBe(true)
      expect(result.models.length).toBeGreaterThan(0)
      expect(result.models.every((m) => m.source === 'manifest')).toBe(true)
    }
  })

  it('classifyCatalogError covers the public set', () => {
    const cats = [
      classifyCatalogError({ status: 401 }),
      classifyCatalogError({ status: 403 }),
      classifyCatalogError({ status: 429 }),
      classifyCatalogError({ status: 402, body: 'quota' }),
      classifyCatalogError({ networkError: new Error('net') }),
      classifyCatalogError({ protocolError: 'bad' }),
      classifyCatalogError({ status: 404 }),
    ]
    expect(new Set(cats).size).toBeGreaterThanOrEqual(6)
  })

  it('enrichLiveModels and fallback helpers stay aligned', () => {
    const live = enrichLiveModels('anthropic', ['claude-sonnet-4-6'], 'anthropic-messages')
    expect(live[0]?.metadataStatus).toBe('complete')
    const fb = manifestFallbackDescriptors('anthropic')
    expect(fb.some((m) => m.slug === 'claude-sonnet-4-6')).toBe(true)
  })
})
