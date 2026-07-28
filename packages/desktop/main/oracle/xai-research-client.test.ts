import { describe, expect, it, vi } from 'vitest'
import {
  ORACLE_MULTI_AGENT_MODEL,
  ORACLE_X_SEARCH_MODEL,
  buildXaiResearchPayload,
  extractResearchMetadata,
  isMultiAgentResearchModel,
  isOracleOauthRetryCategory,
  resolveOracleResearchModel,
  runXaiResearch,
  validateResponsesBody,
} from './xai-research-client'

describe('buildXaiResearchPayload (official REST)', () => {
  it('includes system+user, hosted web_search, include sources, store:false; no agent_count', () => {
    const body = buildXaiResearchPayload({
      model: 'grok-3',
      systemPrompt: 'SYS',
      userMessage: 'USER',
      enableWebSearch: true,
    })
    expect(body.model).toBe('grok-3')
    expect(body.input).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'USER' },
    ])
    expect(body.tools).toEqual([{ type: 'web_search' }])
    expect(body.include).toEqual(['web_search_call.action.sources'])
    expect(body.store).toBe(false)
    expect(body).not.toHaveProperty('agent_count')
    expect(body).not.toHaveProperty('text')
    // non multi-agent model: no reasoning.effort
    expect(body.reasoning).toBeUndefined()
  })

  it('multi-agent model gets reasoning.effort (REST), not top-level agent_count', () => {
    const body = buildXaiResearchPayload({
      model: ORACLE_MULTI_AGENT_MODEL,
      systemPrompt: 's',
      userMessage: 'u',
      multiAgent: true,
      reasoningEffort: 'medium',
    })
    expect(body.model).toBe(ORACLE_MULTI_AGENT_MODEL)
    expect(body.reasoning).toEqual({ effort: 'medium' })
    expect(body).not.toHaveProperty('agent_count')
  })

  it('optional x_search', () => {
    const body = buildXaiResearchPayload({
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      enableWebSearch: true,
      enableXSearch: true,
    })
    expect(body.model).toBe(ORACLE_X_SEARCH_MODEL)
    expect(body.tools).toEqual([{ type: 'web_search' }, { type: 'x_search' }])
    expect(body.text).toMatchObject({
      format: {
        type: 'json_schema',
        name: 'oracle_report',
        strict: true,
      },
    })
  })

  it('Grok 4 hosted research requests a strict Oracle report schema', () => {
    const body = buildXaiResearchPayload({
      model: 'grok-4.5',
      systemPrompt: 's',
      userMessage: 'u',
      enableWebSearch: true,
    })
    const text = body.text as {
      format?: { schema?: { required?: string[]; properties?: Record<string, unknown> } }
    }
    expect(text.format?.schema?.required).toEqual(
      expect.arrayContaining(['headline', 'trends', 'recommendations', 'sources']),
    )
    expect(text.format?.schema?.properties).toHaveProperty('titles')
    expect(text.format?.schema?.properties).not.toHaveProperty('runMeta')
  })

  it('resolveOracleResearchModel gates multi-agent slug', () => {
    expect(resolveOracleResearchModel('grok-3', true)).toBe(ORACLE_MULTI_AGENT_MODEL)
    expect(resolveOracleResearchModel('grok-3', false)).toBe('grok-3')
    expect(isMultiAgentResearchModel(ORACLE_MULTI_AGENT_MODEL)).toBe(true)
  })
})

describe('extractResearchMetadata', () => {
  it('never labels plain text-only response as live; ignores request tools echo', () => {
    const meta = extractResearchMetadata({
      tools: [{ type: 'web_search' }], // request echo — must NOT count
      output: [{ type: 'output_text', text: 'hello offline knowledge' }],
    })
    expect(meta.text).toContain('hello')
    expect(meta.usedServerTools).toEqual([])
    expect(meta.researchMode).toBe('partial') // text without executed tools
  })

  it('does NOT treat type:web_search / type:x_search as executed calls (only *_call)', () => {
    const meta = extractResearchMetadata({
      output: [
        { type: 'web_search' }, // request-shaped — not executed
        { type: 'x_search' },
        { type: 'output_text', text: 'noise' },
      ],
    })
    expect(meta.usedServerTools).toEqual([])
    expect(meta.researchMode).not.toBe('live')
  })

  it('derives live mode + tools + sources only from observed call output', () => {
    const meta = extractResearchMetadata({
      agent_count: 4, // only if response reports it
      output: [
        {
          type: 'web_search_call',
          status: 'completed',
          action: {
            sources: [{ id: 's1', title: '番茄榜', url: 'https://example.com/b' }],
          },
        },
        {
          type: 'output_text',
          text: '榜单摘要',
          annotations: [{ title: '起点', url: 'https://example.com/a' }],
        },
      ],
    })
    expect(meta.usedServerTools).toContain('web_search')
    expect(meta.agentCount).toBe(4)
    expect(meta.researchMode).toBe('live')
    expect(meta.sources.some((s) => s.title === '番茄榜' || s.title === '起点')).toBe(true)
    expect(meta.searchLifecycle.some((x) => x.includes('web_search'))).toBe(true)
  })

  it('does not count failed/in_progress hosted calls as executed (#99797)', () => {
    const meta = extractResearchMetadata({
      output: [
        { type: 'web_search_call', status: 'failed', action: { sources: [{ id: 'x', title: 'x', url: 'https://x' }] } },
        { type: 'web_search_call', status: 'in_progress' },
        { type: 'x_search_call', status: 'in_progress' },
        { type: 'output_text', text: 'no live tools' },
      ],
    })
    expect(meta.usedServerTools).toEqual([])
    expect(meta.researchMode).not.toBe('live')
    expect(meta.searchLifecycle.some((x) => x.includes('failed'))).toBe(true)
    expect(meta.searchLifecycle.some((x) => x.includes('in_progress'))).toBe(true)
  })

  it('counts only completed hosted calls as executed (#99797)', () => {
    const meta = extractResearchMetadata({
      output: [
        { type: 'web_search_call', status: 'failed' },
        {
          type: 'web_search_call',
          status: 'completed',
          action: { sources: [{ id: 's1', title: 'ok', url: 'https://ok.example' }] },
        },
        { type: 'output_text', text: 'done' },
      ],
    })
    expect(meta.usedServerTools).toEqual(['web_search'])
    expect(meta.researchMode).toBe('live')
    expect(meta.sources.some((s) => s.url === 'https://ok.example')).toBe(true)
  })

  it('offline when empty response', () => {
    const meta = extractResearchMetadata({})
    expect(meta.researchMode).toBe('offline')
    expect(meta.usedServerTools).toEqual([])
    expect(meta.agentCount).toBeUndefined()
  })

  it('top-level string citation URLs become canonical sources (#99480/#99567)', () => {
    const meta = extractResearchMetadata({
      status: 'completed',
      citations: [
        'https://example.com/a',
        'https://example.com/b',
        'https://example.com/a', // dedupe by url
        '  ',
      ],
      output: [{ type: 'output_text', text: '摘要' }],
    })
    expect(meta.sources.length).toBe(2)
    expect(meta.sources.every((s) => s.url?.startsWith('https://'))).toBe(true)
    expect(meta.annotations).toContain('https://example.com/a')
    expect(meta.annotations).toContain('https://example.com/b')
  })
})

describe('runXaiResearch', () => {
  it('sends Bearer REST payload and extracts actual metadata', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body.tools).toEqual([{ type: 'web_search' }])
      expect(body.input).toEqual([
        { role: 'system', content: 'ORACLE_SYS' },
        { role: 'user', content: '扫榜' },
      ])
      expect(body.store).toBe(false)
      expect(body).not.toHaveProperty('agent_count')
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-xai')
      return new Response(
        JSON.stringify({
          status: 'completed',
          agent_count: 4,
          output: [
            { type: 'web_search_call', status: 'completed', action: { sources: [{ id: 's1', title: '榜', url: 'https://x.test' }] } },
            { type: 'output_text', text: '本周趋势…' },
          ],
        }),
        { status: 200 },
      )
    })

    const out = await runXaiResearch({
      apiKey: 'sk-xai',
      baseURL: 'https://api.x.ai/v1',
      model: 'grok-3',
      systemPrompt: 'ORACLE_SYS',
      userMessage: '扫榜',
      multiAgent: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.usedServerTools).toContain('web_search')
      expect(out.agentCount).toBe(4)
      expect(out.researchMode).toBe('live')
      expect(out.text).toContain('本周')
      expect(out.requestModel).toBe('grok-3')
    }
  })

  it('multi-agent request uses grok-4.20-multi-agent + reasoning.effort', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body.model).toBe(ORACLE_MULTI_AGENT_MODEL)
      expect(body.reasoning).toEqual({ effort: 'medium' })
      expect(body).not.toHaveProperty('agent_count')
      return new Response(
        JSON.stringify({
          status: 'completed',
          output: [{ type: 'output_text', text: 'ok' }],
        }),
        { status: 200 },
      )
    })
    const out = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'grok-3',
      systemPrompt: 's',
      userMessage: 'u',
      multiAgent: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(out.ok).toBe(true)
    if (out.ok) expect(out.requestModel).toBe(ORACLE_MULTI_AGENT_MODEL)
  })

  it('classifies 403 as permission (retryable) and 401 as auth (not)', async () => {
    const mk = (status: number, body: string) =>
      vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch

    const perm = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      fetchImpl: mk(403, 'forbidden'),
    })
    expect(perm.ok).toBe(false)
    if (!perm.ok) {
      expect(perm.errorCategory).toBe('permission')
      expect(isOracleOauthRetryCategory(perm.errorCategory)).toBe(true)
    }

    const auth = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      fetchImpl: mk(401, 'unauthorized'),
    })
    expect(auth.ok).toBe(false)
    if (!auth.ok) {
      expect(auth.errorCategory).toBe('auth')
      expect(isOracleOauthRetryCategory(auth.errorCategory)).toBe(false)
    }
  })

  it('quota wording wins on 429', async () => {
    const out = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      fetchImpl: vi.fn(async () => new Response('insufficient_quota', { status: 429 })) as unknown as typeof fetch,
    })
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.errorCategory).toBe('quota')
      expect(isOracleOauthRetryCategory('quota')).toBe(true)
    }
  })

  it('validateResponsesBody rejects failed/incomplete 2xx shapes (captured fixtures)', () => {
    const failed = validateResponsesBody({
      status: 'failed',
      error: { code: 'insufficient_quota', message: 'quota exceeded for multi-agent' },
      output: [{ type: 'output_text', text: 'x' }],
    })
    expect(failed.ok).toBe(false)
    if (!failed.ok) {
      expect(failed.errorCategory).toBe('quota')
      expect(isOracleOauthRetryCategory(failed.errorCategory)).toBe(true)
    }

    const incomplete = validateResponsesBody({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [{ type: 'output_text', text: 'x' }],
    })
    expect(incomplete.ok).toBe(false)
    if (!incomplete.ok) expect(incomplete.errorCategory).toBe('protocol')

    const perm = validateResponsesBody({
      status: 'failed',
      error: { message: 'permission denied for hosted web_search' },
      output: [{ type: 'output_text', text: 'x' }],
    })
    expect(perm.ok).toBe(false)
    if (!perm.ok) {
      expect(perm.errorCategory).toBe('permission')
      expect(isOracleOauthRetryCategory(perm.errorCategory)).toBe(true)
    }

    const ok = validateResponsesBody({
      status: 'completed',
      output: [{ type: 'output_text', text: 'hi' }],
    })
    expect(ok.ok).toBe(true)

    // Omitted / non-completed status is NOT success (#99480)
    expect(validateResponsesBody({ output: [{ type: 'output_text', text: 'hi' }] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'in_progress', output: [{ type: 'output_text', text: 'hi' }] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'queued', output: [{ type: 'output_text', text: 'hi' }] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'completed', output: [] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'completed', output: [null] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'completed', output: [{ type: 'web_search_call', status: 'completed' }] }).ok).toBe(false)
    expect(validateResponsesBody({ status: 'completed', output: [{ foo: 1 }] }).ok).toBe(false)
    // Whitespace-only / string message.content are NOT extractor-readable (#100649)
    expect(validateResponsesBody({
      status: 'completed',
      output: [{ type: 'output_text', text: '   \n\t  ' }],
    }).ok).toBe(false)
    expect(validateResponsesBody({
      status: 'completed',
      output: [{ type: 'message', content: 'hello as bare string' }],
    }).ok).toBe(false)
    expect(validateResponsesBody({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '   ' }] }],
    }).ok).toBe(false)
    expect(validateResponsesBody({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'readable' }] }],
    }).ok).toBe(true)
    expect(validateResponsesBody('completed').ok).toBe(false)
    expect(validateResponsesBody([{ status: 'completed' }]).ok).toBe(false)
  })

  it('runXaiResearch fails on HTTP 200 + status:failed quota body (enables OAuth fallback)', async () => {
    const out = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: 'failed',
            error: { code: 'insufficient_quota', message: 'You exceeded your current quota' },
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    })
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.errorCategory).toBe('quota')
      expect(isOracleOauthRetryCategory(out.errorCategory)).toBe(true)
    }
  })

  it('rejects non-2xx statuses (including 3xx) with classification', async () => {
    const out = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      fetchImpl: vi.fn(async () => new Response('redirect', { status: 302 })) as unknown as typeof fetch,
    })
    expect(out.ok).toBe(false)
    if (!out.ok) {
      expect(out.error).toMatch(/HTTP 302/)
      expect(out.errorCategory).toBe('protocol')
    }
  })

  it('aborts fetch when signal aborts', async () => {
    const ac = new AbortController()
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      // Simulate abort mid-flight
      expect(init?.signal).toBeDefined()
      ac.abort()
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      throw err
    })
    const out = await runXaiResearch({
      apiKey: 'k',
      baseURL: 'https://api.x.ai/v1',
      model: 'm',
      systemPrompt: 's',
      userMessage: 'u',
      signal: ac.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.errorCategory).toBe('network')
  })
})

describe('retry matrix helpers', () => {
  it('only quota and permission are oauth-retryable', () => {
    expect(isOracleOauthRetryCategory('quota')).toBe(true)
    expect(isOracleOauthRetryCategory('permission')).toBe(true)
    for (const c of ['auth', 'network', 'protocol', 'rate-limit', 'unsupported'] as const) {
      expect(isOracleOauthRetryCategory(c)).toBe(false)
    }
  })
})
