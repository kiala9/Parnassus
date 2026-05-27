import { describe, expect, it, vi, afterEach } from 'vitest'
import type { ProviderProfile } from '../../shared/ipc-contract'
import { fetchUpstreamModels } from './model-fetcher'

const baseProfile: ProviderProfile = {
  id: 'p1',
  label: 'P1',
  kind: 'custom',
  baseURL: 'https://api.example.com/v1',
  apiKeySource: 'manual',
  apiKey: 'sk-test',
  models: [],
  temperature: 0.7,
  isEnabled: true,
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fetchUpstreamModels', () => {
  it('returns slugs from OpenAI-compat response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ object: 'list', data: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )
    const result = await fetchUpstreamModels(baseProfile)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slugs).toEqual(['gpt-5', 'gpt-5-mini'])
      expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    }
  })

  it('sends Authorization: Bearer when apiKey is real', async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    await fetchUpstreamModels(baseProfile)
    const init = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
  })

  it('omits Authorization when apiKey is *** sentinel', async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    await fetchUpstreamModels({ ...baseProfile, apiKey: '***' })
    const init = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('omits Authorization when apiKey is empty', async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    await fetchUpstreamModels({ ...baseProfile, apiKey: '' })
    const init = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('returns error for non-2xx status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Invalid API key', { status: 401 })),
    )
    const result = await fetchUpstreamModels(baseProfile)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('HTTP 401')
  })

  it('returns error when response shape is invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('{"weird":true}', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    )
    const result = await fetchUpstreamModels(baseProfile)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('data')
  })

  it('catches network exception', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      }),
    )
    const result = await fetchUpstreamModels(baseProfile)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('ECONNREFUSED')
  })

  it('strips trailing slash from baseURL', async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    await fetchUpstreamModels({ ...baseProfile, baseURL: 'https://api.example.com/v1/' })
    expect((fetchSpy.mock.calls[0] as unknown as [string])[0]).toBe('https://api.example.com/v1/models')
  })
})
