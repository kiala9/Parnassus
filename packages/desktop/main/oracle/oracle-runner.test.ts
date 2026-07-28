import { describe, expect, it, vi } from 'vitest'
import {
  buildOracleConsentPreview,
  resolveOracleRoute,
  OracleRunner,
  ORACLE_OAUTH_DEFAULT_MODEL,
  type OracleRunnerDeps,
} from './oracle-runner'
import type { ProviderProfile } from '../../shared/ipc-contract'
import {
  ORACLE_MULTI_AGENT_MODEL,
  type XaiResearchOutcome,
} from './xai-research-client'

function profile(over: Partial<ProviderProfile> & Pick<ProviderProfile, 'id'>): ProviderProfile {
  return {
    label: over.id,
    kind: 'preset',
    presetId: over.presetId ?? over.id,
    baseURL: 'https://api.x.ai/v1',
    apiKeySource: 'manual',
    apiKey: '',
    models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
    temperature: 0.7,
    isEnabled: true,
    ...over,
  }
}

describe('resolveOracleRoute precedence', () => {
  it('1. explicit routingConfig.agents.oracle wins', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk' }),
        profile({ id: 'openai', presetId: 'openai', apiKey: 'ok', baseURL: 'https://api.openai.com/v1' }),
      ],
      getRoutingOracle: () => ({ provider: 'openai', model: 'gpt-5' }),
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).toBe('explicit-routing')
    expect(r?.profile.id).toBe('openai')
    expect(r?.modelSlug).toBe('gpt-5')
  })

  it('1b. no-primary oracle models do not become explicit-routing (#100047)', () => {
    // Simulate selectExplicitOracleRouting: no primary → getRoutingOracle undefined
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({ id: 'openai', presetId: 'openai', apiKey: 'ok', baseURL: 'https://api.openai.com/v1' }),
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk' }),
      ],
      // models exist but none primary — must NOT promote models[0]
      getRoutingOracle: () => undefined,
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).not.toBe('explicit-routing')
    expect(r?.kind).toBe('xai-api-key')
  })

  it('1c. disabled explicit provider does not execute as explicit', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'openai',
          presetId: 'openai',
          apiKey: 'ok',
          baseURL: 'https://api.openai.com/v1',
          isEnabled: false,
        }),
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk' }),
      ],
      getRoutingOracle: () => ({ provider: 'openai', model: 'gpt-5', temperature: 0.1 }),
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).not.toBe('explicit-routing')
    expect(r?.kind).toBe('xai-api-key')
  })

  it('2. xAI API-key before OAuth; default model is multi-agent (#99237)', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'xai-oauth',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'r1',
          oauthTokenRef: 'r1',
        }),
        profile({
          id: 'xai-key',
          presetId: 'xai',
          authMode: 'api_key',
          apiKey: 'xai-secret',
          models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
        }),
      ],
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).toBe('xai-api-key')
    expect(r?.rail).toBe('xai-research')
    expect(r?.modelSlug).toBe('grok-4.20-multi-agent')
  })

  it('3. xAI OAuth binds selected account ref', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'xai-oauth',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'ref-selected',
          oauthTokenRef: 'ref-selected',
        }),
      ],
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).toBe('xai-oauth')
    expect(r?.oauthAccountRef).toBe('ref-selected')
  })

  it('OAuth empty model list uses grok-3 single-agent default, not multi-agent (#99422)', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'xai-oauth',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'ref-empty-models',
          oauthTokenRef: 'ref-empty-models',
          models: [], // migrated / empty list
        }),
      ],
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).toBe('xai-oauth')
    expect(r?.modelSlug).toBe('grok-3')
    expect(r?.modelSlug).toBe(ORACLE_OAUTH_DEFAULT_MODEL)
    expect(r?.modelSlug).not.toBe(ORACLE_MULTI_AGENT_MODEL)
    expect(r?.modelSlug).not.toMatch(/multi-agent/)
  })

  it('4. global offline uses routing defaults (never profiles[0] masquerade)', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({ id: 'deepseek', presetId: 'deepseek', apiKey: 'dk', baseURL: 'https://api.deepseek.com/v1' }),
        profile({ id: 'other', presetId: 'openai', apiKey: 'ok', baseURL: 'https://api.openai.com/v1' }),
      ],
      getRoutingDefaults: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).toBe('global-offline')
    expect(r?.profile.id).toBe('deepseek')
    expect(r?.modelSlug).toBe('deepseek-chat')
    expect(r?.rail).toBe('offline')
  })

  it('4b. unavailable routing default does not fall back to profiles[0]', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({ id: 'deepseek', presetId: 'deepseek', apiKey: 'dk', baseURL: 'https://api.deepseek.com/v1' }),
      ],
      getRoutingDefaults: () => ({ provider: 'missing-provider', model: 'm' }),
    }
    expect(resolveOracleRoute(deps)).toBeNull()
  })

  it('4c. without routing defaults, non-xAI profiles do not invent a global offline route', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({ id: 'deepseek', presetId: 'deepseek', apiKey: 'dk', baseURL: 'https://api.deepseek.com/v1' }),
      ],
    }
    expect(resolveOracleRoute(deps)).toBeNull()
  })

  it('5. none when empty', () => {
    expect(resolveOracleRoute({ listProfiles: () => [] })).toBeNull()
  })

  it('env API-key profile is eligible when env value is nonempty (#98961)', () => {
    const prev = process.env.XAI_API_KEY_ROUTE_TEST
    process.env.XAI_API_KEY_ROUTE_TEST = 'present-value'
    try {
      const deps: OracleRunnerDeps = {
        listProfiles: () => [
          profile({
            id: 'xai',
            presetId: 'xai',
            authMode: 'api_key',
            apiKeySource: 'env',
            apiKeyEnv: 'XAI_API_KEY_ROUTE_TEST',
            apiKey: '', // empty inline — env value makes it eligible
          }),
        ],
      }
      const r = resolveOracleRoute(deps)
      expect(r?.kind).toBe('xai-api-key')
      expect(r?.authMode).toBe('api_key')
      expect(r?.rail).toBe('xai-research')
      // Route must not embed secret values
      expect(JSON.stringify(r)).not.toContain('present-value')
    } finally {
      if (prev !== undefined) process.env.XAI_API_KEY_ROUTE_TEST = prev
      else delete process.env.XAI_API_KEY_ROUTE_TEST
    }
  })

  it('explicit env-backed xAI route gets authMode api_key not unknown (#98891)', () => {
    const prev = process.env.XAI_API_KEY_ROUTE_TEST
    process.env.XAI_API_KEY_ROUTE_TEST = 'present-value'
    try {
      const deps: OracleRunnerDeps = {
        listProfiles: () => [
          profile({
            id: 'xai',
            presetId: 'xai',
            authMode: 'api_key',
            apiKeySource: 'env',
            apiKeyEnv: 'XAI_API_KEY_ROUTE_TEST',
            apiKey: '',
          }),
        ],
        getRoutingOracle: () => ({ provider: 'xai', model: 'grok-3' }),
      }
      const r = resolveOracleRoute(deps)
      expect(r?.kind).toBe('explicit-routing')
      expect(r?.authMode).toBe('api_key')
      expect(r?.rail).toBe('xai-research')
    } finally {
      if (prev !== undefined) process.env.XAI_API_KEY_ROUTE_TEST = prev
      else delete process.env.XAI_API_KEY_ROUTE_TEST
    }
  })

  it('env profile without apiKeyEnv name is not API-key eligible', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          authMode: 'api_key',
          apiKeySource: 'env',
          apiKey: '',
          // no apiKeyEnv
        }),
      ],
    }
    const r = resolveOracleRoute(deps)
    expect(r?.kind).not.toBe('xai-api-key')
  })
})

describe('env API-key run behavior', () => {
  const baseInput = {
    query: '番茄 玄幻',
    platform: 'tomato' as const,
    board: 'bestseller' as const,
    timeWindow: 'week' as const,
    intent: 'topic_scan' as const,
    language: 'zh' as const,
  }

  it('empty env is NOT api-key eligible; selects OAuth ref without empty bearer (#98961)', async () => {
    const prev = process.env.XAI_API_KEY_ORACLE_TEST
    delete process.env.XAI_API_KEY_ORACLE_TEST
    try {
      const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
        expect(req.apiKey).not.toBe('')
        expect(req.apiKey).toBe('oauth-tok')
        return {
          ok: true,
          text: 'ok',
          usedServerTools: [],
          sources: [],
          annotations: [],
          searchLifecycle: [],
          researchMode: 'partial',
          raw: {},
          requestModel: 'grok-3',
        }
      })
      const list = () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          authMode: 'api_key',
          apiKeySource: 'env',
          apiKeyEnv: 'XAI_API_KEY_ORACLE_TEST',
          apiKey: '',
          activeOauthAccountRef: 'ref-sel',
          oauthTokenRef: 'ref-sel',
        }),
      ]
      // Not xai-api-key when env empty
      expect(resolveOracleRoute({ listProfiles: list })?.kind).toBe('xai-oauth')
      expect(resolveOracleRoute({ listProfiles: list })?.oauthAccountRef).toBe('ref-sel')

      const runner = new OracleRunner({
        listProfiles: list,
        researchFn: researchFn as never,
        oauthStore: {
          get: (ref: string) =>
            ref === 'ref-sel'
              ? { refresh: 'r', access: 'oauth-tok', expires: Date.now() + 60_000 }
              : undefined,
          refresh: vi.fn(),
        } as never,
      })
      const result = await runner.run({ input: baseInput, consentAccepted: true })
      expect(result.ok).toBe(true)
      expect(researchFn).toHaveBeenCalled()
      for (const c of researchFn.mock.calls as unknown as Array<[{ apiKey: string }]>) {
        expect(c[0]!.apiKey.length).toBeGreaterThan(0)
      }
    } finally {
      if (prev !== undefined) process.env.XAI_API_KEY_ORACLE_TEST = prev
      else delete process.env.XAI_API_KEY_ORACLE_TEST
    }
  })

  it('env API-key present is used by research path', async () => {
    const prev = process.env.XAI_API_KEY_ORACLE_TEST
    process.env.XAI_API_KEY_ORACLE_TEST = 'env-secret-value'
    try {
      const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
        expect(req.apiKey).toBe('env-secret-value')
        return {
          ok: true,
          text: 'ok',
          usedServerTools: [],
          sources: [],
          annotations: [],
          searchLifecycle: [],
          researchMode: 'partial',
          raw: {},
          requestModel: 'm',
        }
      })
      const runner = new OracleRunner({
        listProfiles: () => [
          profile({
            id: 'xai',
            presetId: 'xai',
            authMode: 'api_key',
            apiKeySource: 'env',
            apiKeyEnv: 'XAI_API_KEY_ORACLE_TEST',
            apiKey: '',
          }),
        ],
        researchFn: researchFn as never,
      })
      const result = await runner.run({ input: baseInput, consentAccepted: true })
      expect(result.ok).toBe(true)
      expect(researchFn).toHaveBeenCalled()
      if (result.ok) expect(result.route.authMode).toBe('api_key')
    } finally {
      if (prev !== undefined) process.env.XAI_API_KEY_ORACLE_TEST = prev
      else delete process.env.XAI_API_KEY_ORACLE_TEST
    }
  })

  it('quota on env api_key still allows OAuth retry when selected ref present', async () => {
    const prev = process.env.XAI_API_KEY_ORACLE_TEST
    process.env.XAI_API_KEY_ORACLE_TEST = 'env-key'
    try {
      let calls = 0
      const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
        calls += 1
        if (calls === 1) {
          expect(req.apiKey).toBe('env-key')
          return { ok: false, error: 'quota', errorCategory: 'quota' }
        }
        expect(req.apiKey).toBe('oauth-tok')
        return {
          ok: true,
          text: 'ok',
          usedServerTools: [],
          sources: [],
          annotations: [],
          searchLifecycle: [],
          researchMode: 'partial',
          raw: {},
          requestModel: 'm',
        }
      })
      const runner = new OracleRunner({
        listProfiles: () => [
          profile({
            id: 'xai',
            presetId: 'xai',
            authMode: 'api_key',
            apiKeySource: 'env',
            apiKeyEnv: 'XAI_API_KEY_ORACLE_TEST',
            apiKey: '',
            activeOauthAccountRef: 'ref-sel',
            oauthTokenRef: 'ref-sel',
          }),
        ],
        researchFn: researchFn as never,
        oauthStore: {
          get: (ref: string) =>
            ref === 'ref-sel'
              ? { refresh: 'r', access: 'oauth-tok', expires: Date.now() + 60_000 }
              : undefined,
          refresh: vi.fn(),
        } as never,
      })
      const result = await runner.run({ input: baseInput, consentAccepted: true })
      expect(researchFn).toHaveBeenCalledTimes(2)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.route.authMode).toBe('oauth')
        expect(result.report.runMeta.degraded).toBe(true)
      }
    } finally {
      if (prev !== undefined) process.env.XAI_API_KEY_ORACLE_TEST = prev
      else delete process.env.XAI_API_KEY_ORACLE_TEST
    }
  })
})

describe('OracleRunner research metadata + retry matrix', () => {
  const baseInput = {
    query: '番茄 玄幻',
    platform: 'tomato' as const,
    board: 'bestseller' as const,
    timeWindow: 'week' as const,
    intent: 'topic_scan' as const,
    language: 'zh' as const,
  }

  it('does not fabricate web_search on offline rail (AgentRuntime bound model)', async () => {
    const executeGeneric = vi.fn(async (req: {
      agent: string
      route: { provider: string; model: string; temperature: number; maxTokens?: number; matched: boolean }
      messages: unknown[]
    }) => {
      expect(req.agent).toBe('oracle')
      expect(req.route.provider).toBe('deepseek')
      expect(req.route.model).toBe('deepseek-chat')
      expect(req.route.matched).toBe(false)
      expect(req.route.temperature).toBe(0.2)
      expect(req.route.maxTokens).toBe(1024)
      return { content: 'bound-model offline synthesis', sessionId: 'sess-1' }
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'deepseek',
          presetId: 'deepseek',
          apiKey: 'dk',
          baseURL: 'https://x',
          temperature: 0.9, // must NOT win over routing defaults
          maxTokens: 4096,
        }),
      ],
      getRoutingDefaults: () => ({
        provider: 'deepseek',
        model: 'deepseek-chat',
        temperature: 0.2,
        maxTokens: 1024,
      }),
      executeGeneric: executeGeneric as never,
      researchFn: vi.fn(async () => {
        throw new Error('should not call research on offline')
      }),
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    expect(executeGeneric).toHaveBeenCalledTimes(1)
    if (result.ok) {
      expect(result.usedServerTools).toEqual([])
      expect(result.report.runMeta.researchMode).toBe('offline')
      expect(result.report.runMeta.model).toBe('deepseek-chat')
      expect(result.route.matched).toBe(false)
      expect(result.route.temperature).toBe(0.2)
      expect(result.artifact.kind).toBe('oracle-report')
    }
  })

  it('global-offline omits maxTokens when defaults omit it — no profile fallback (#102132)', async () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'deepseek',
          presetId: 'deepseek',
          apiKey: 'dk',
          baseURL: 'https://x',
          maxTokens: 4096,
        }),
      ],
      getRoutingDefaults: () => ({
        provider: 'deepseek',
        model: 'deepseek-chat',
        temperature: 0.2,
        // maxTokens intentionally omitted — Router.fallback() parity
      }),
    }
    const resolved = resolveOracleRoute(deps)
    expect(resolved?.kind).toBe('global-offline')
    expect(resolved?.maxTokens).toBeUndefined()
    expect('maxTokens' in (resolved ?? {})).toBe(false)

    const executeGeneric = vi.fn(async (req: {
      route: { maxTokens?: number; matched: boolean }
    }) => {
      expect(req.route.matched).toBe(false)
      expect(req.route.maxTokens).toBeUndefined()
      expect(Object.prototype.hasOwnProperty.call(req.route, 'maxTokens')).toBe(false)
      return { content: 'offline no maxTokens', sessionId: 'sess-mt' }
    })
    const runner = new OracleRunner({
      ...deps,
      executeGeneric: executeGeneric as never,
      researchFn: vi.fn(async () => {
        throw new Error('should not call research on offline')
      }),
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    expect(executeGeneric).toHaveBeenCalledTimes(1)
    if (result.ok) {
      expect(result.route.maxTokens).toBeUndefined()
      expect('maxTokens' in result.route).toBe(false)
    }
  })

  it('explicit offline routing uses matched:true and ModelRoute temperature (#99819)', async () => {
    const executeGeneric = vi.fn(async (req: {
      route: {
        matched: boolean
        temperature: number
        maxTokens?: number
        model: string
        retries?: { max: number; on: string }
        reasoningEffort?: string
      }
    }) => {
      expect(req.route.matched).toBe(true)
      expect(req.route.temperature).toBe(0.35)
      expect(req.route.maxTokens).toBe(800)
      expect(req.route.model).toBe('deepseek-chat')
      expect(req.route.retries).toEqual({ max: 2, on: 'timeout' })
      expect(req.route.reasoningEffort).toBe('high')
      return { content: 'explicit offline', sessionId: 'sess-2' }
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'deepseek',
          presetId: 'deepseek',
          apiKey: 'dk',
          baseURL: 'https://x',
          temperature: 0.99,
        }),
      ],
      getRoutingOracle: () => ({
        provider: 'deepseek',
        model: 'deepseek-chat',
        temperature: 0.35,
        maxTokens: 800,
        retries: { max: 2, on: 'timeout' },
        reasoningEffort: 'high',
      }),
      executeGeneric: executeGeneric as never,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.route.kind).toBe('explicit-routing')
      expect(result.route.matched).toBe(true)
      expect(result.route.temperature).toBe(0.35)
      expect(result.route.retries).toEqual({ max: 2, on: 'timeout' })
      expect(result.route.reasoningEffort).toBe('high')
    }
  })

  it('uses observed research metadata only (never invent live tools)', async () => {
    const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: JSON.stringify({
        headline: '本周玄幻热度观察',
        trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
        recommendations: ['先对标三本'],
        sources: [{ id: 's1', title: '榜' }],
        titles: [{ title: '书A', rank: 1, sourceIds: ['s1'] }],
      }),
      usedServerTools: ['web_search'],
      agentCount: 4,
      sources: [{ id: 's1', title: '榜', url: 'https://x.test' }],
      annotations: [],
      searchLifecycle: ['root.output:web_search'],
      researchMode: 'live',
      raw: { agent_count: 4 },
      requestModel: 'grok-4.20-multi-agent',
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk', authMode: 'api_key' }),
      ],
      researchFn,
      loadSystemPrompt: () => 'ORACLE_SYSTEM_PROMPT_MARKER',
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    expect(researchFn).toHaveBeenCalled()
    const calls = researchFn.mock.calls as unknown as Array<[{ systemPrompt: string; userMessage: string }]>
    expect(calls.length).toBeGreaterThan(0)
    const call = calls[0]![0]
    expect(call.systemPrompt).toContain('ORACLE_SYSTEM_PROMPT_MARKER')
    expect(call.userMessage.length).toBeGreaterThan(0)
    if (result.ok) {
      expect(result.usedServerTools).toEqual(['web_search'])
      expect(result.agentCount).toBe(4)
      expect(result.report.runMeta.researchMode).toBe('live')
    }
  })

  it('preserves structured-parse failure as degraded partial even when transport was live', async () => {
    const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: '这不是 OracleReport JSON',
      usedServerTools: ['web_search'],
      sources: [{ id: 'observed-1', title: '真实来源', url: 'https://example.com/live' }],
      annotations: [],
      searchLifecycle: ['output:web_search_call:completed'],
      researchMode: 'live',
      raw: {},
      requestModel: ORACLE_MULTI_AGENT_MODEL,
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk', authMode: 'api_key' }),
      ],
      researchFn,
    })

    const result = await runner.run({ input: baseInput, consentAccepted: true })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.report.headline).toBe('Oracle 报告整理失败')
      expect(result.report.runMeta.researchMode).toBe('partial')
      expect(result.report.runMeta.degraded).toBe(true)
      expect(result.report.runMeta.degradeReason).toContain('structured validation')
      expect(result.report.sources).toHaveLength(1)
    }
  })

  it('single-profile: api_key mode + selected OAuth ref fallback (no second profile)', async () => {
    // Real ProviderStore shape: one xAI preset, authMode api_key, keeps activeOauthAccountRef.
    let calls = 0
    const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
      calls += 1
      if (calls === 1) {
        expect(req.apiKey).toBe('xk-api') // first attempt uses API key path
        return { ok: false, error: 'quota exceeded', errorCategory: 'quota' }
      }
      expect(req.apiKey).toBe('oauth-access') // second uses selected OAuth ref token
      return {
        ok: true,
        text: 'ok',
        usedServerTools: ['web_search'],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'live',
        raw: {},
        requestModel: 'grok-4.20-multi-agent',
      }
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'xk-api',
          authMode: 'api_key',
          activeOauthAccountRef: 'ref-only',
          oauthTokenRef: 'ref-only',
        }),
      ],
      researchFn: researchFn as never,
      oauthStore: {
        get: (ref: string) =>
          ref === 'ref-only'
            ? { refresh: 'r', access: 'oauth-access', expires: Date.now() + 60_000 }
            : undefined,
        refresh: vi.fn(),
      } as never,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(researchFn).toHaveBeenCalledTimes(2)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.route.oauthAccountRef).toBe('ref-only')
      expect(result.route.authMode).toBe('oauth')
      expect(result.report.runMeta.degraded).toBe(true)
      // Same profile id — no account rotation
      expect(result.route.profile.id).toBe('xai')
    }
  })

  it('passes adapter-validated baseUrl (not profile.baseURL) to researchFn', async () => {
    const researchFn = vi.fn(async (req: { baseURL: string }): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: 'ok',
      usedServerTools: [],
      sources: [],
      annotations: [],
      searchLifecycle: [],
      researchMode: 'partial',
      raw: {},
      requestModel: 'm',
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'xk',
          authMode: 'api_key',
          // Poisoned profile baseURL — research must ignore it
          baseURL: 'https://evil.example/v1',
        }),
      ],
      researchFn: researchFn as never,
    })
    await runner.run({ input: baseInput, consentAccepted: true })
    const call = (researchFn.mock.calls as unknown as Array<[{ baseURL: string }]>)[0]![0]
    expect(call.baseURL).toBe('https://api.x.ai/v1')
    expect(call.baseURL).not.toContain('evil')
  })

  it('does not retry for auth/network/rate-limit/protocol (single profile with OAuth ref)', async () => {
    for (const cat of ['auth', 'network', 'rate-limit', 'protocol'] as const) {
      const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
        ok: false,
        error: cat,
        errorCategory: cat,
      }))
      const runner = new OracleRunner({
        listProfiles: () => [
          profile({
            id: 'xai',
            presetId: 'xai',
            apiKey: 'xk',
            authMode: 'api_key',
            activeOauthAccountRef: 'r1',
            oauthTokenRef: 'r1',
          }),
        ],
        researchFn,
        oauthStore: {
          get: () => ({ refresh: 'r', access: 'oa', expires: Date.now() + 60_000 }),
          refresh: vi.fn(),
        } as never,
      })
      const result = await runner.run({ input: baseInput, consentAccepted: true })
      expect(researchFn).toHaveBeenCalledTimes(1)
      expect(result.ok).toBe(false)
    }
  })

  it('requires consent', async () => {
    const runner = new OracleRunner({
      listProfiles: () => [profile({ id: 'xai', presetId: 'xai', apiKey: 'k' })],
    })
    const result = await runner.run({ input: baseInput, consentAccepted: false })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('consent_required')
  })

  it('hard timeout rejects with timeout code and aborts provider signal', async () => {
    vi.useFakeTimers()
    try {
      let providerSignal: AbortSignal | undefined
      const researchFn = vi.fn(
        (req: { signal?: AbortSignal }) => {
          providerSignal = req.signal
          return new Promise<XaiResearchOutcome>(() => {
            /* never resolves */
          })
        },
      )
      const runner = new OracleRunner({
        listProfiles: () => [profile({ id: 'xai', presetId: 'xai', apiKey: 'k' })],
        researchFn: researchFn as never,
        timeoutMs: 50,
      })
      const p = runner.run({ input: baseInput, consentAccepted: true })
      await vi.advanceTimersByTimeAsync(50)
      const result = await p
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.code).toBe('timeout')
      expect(providerSignal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('external cancel is distinct from hard timeout', async () => {
    const researchFn = vi.fn(
      (req: { signal?: AbortSignal }) =>
        new Promise<XaiResearchOutcome>((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          })
        }),
    )
    const runner = new OracleRunner({
      listProfiles: () => [profile({ id: 'xai', presetId: 'xai', apiKey: 'k' })],
      researchFn: researchFn as never,
      timeoutMs: 60_000,
    })
    const ac = new AbortController()
    const p = runner.run({ input: baseInput, consentAccepted: true, signal: ac.signal })
    await Promise.resolve()
    ac.abort()
    const result = await p
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('cancelled')
  })

  it('cancel aborts in-flight researchFn via signal (I4)', async () => {
    let sawAbort = false
    const researchFn = vi.fn(
      (req: { signal?: AbortSignal }) =>
        new Promise<XaiResearchOutcome>((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => {
            sawAbort = true
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          })
        }),
    )
    const runner = new OracleRunner({
      listProfiles: () => [profile({ id: 'xai', presetId: 'xai', apiKey: 'k' })],
      researchFn: researchFn as never,
    })
    const ac = new AbortController()
    const p = runner.run({ input: baseInput, consentAccepted: true, signal: ac.signal })
    // allow researchFn to register
    await Promise.resolve()
    ac.abort()
    const result = await p
    expect(sawAbort).toBe(true)
    expect(result.ok).toBe(false)
  })

  it('default API-key route/request uses grok-4.20-multi-agent (#99237)', async () => {
    const researchFn = vi.fn(async (req: {
      model: string
      multiAgent?: boolean
      enableXSearch?: boolean
    }): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: 'ok',
      usedServerTools: [],
      sources: [],
      annotations: [],
      searchLifecycle: [],
      researchMode: 'partial',
      raw: {},
      requestModel: req.model,
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'xk',
          authMode: 'api_key',
          // firstEnabled would be grok-3 — default rail must still pin multi-agent
          models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
        }),
      ],
      researchFn: researchFn as never,
    })
    const route = resolveOracleRoute({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'xk',
          authMode: 'api_key',
          models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
        }),
      ],
    })
    expect(route?.modelSlug).toBe('grok-4.20-multi-agent')
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    const call = (researchFn.mock.calls as unknown as Array<[{
      enableXSearch?: boolean
      multiAgent?: boolean
      model: string
    }]>)[0]![0]
    expect(call.multiAgent).toBe(true)
    expect(call.model).toBe('grok-4.20-multi-agent')
    expect(call.enableXSearch).toBe(false)
    if (result.ok) expect(result.report.runMeta.model).toBe('grok-4.20-multi-agent')
  })

  it('OAuth research enables x_search and upgrades a legacy grok-3 profile to Grok 4.5', async () => {
    const researchFn = vi.fn(async (req: {
      model: string
      multiAgent?: boolean
      enableXSearch?: boolean
    }): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: JSON.stringify({
        headline: '跨平台热度扫描完成',
        trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
        recommendations: ['结合 X 讨论复核题材热度'],
        sources: [],
      }),
      usedServerTools: ['web_search', 'x_search'],
      sources: [],
      annotations: [],
      searchLifecycle: [
        'output:web_search_call:completed',
        'output:x_search_call:completed',
      ],
      researchMode: 'live',
      raw: {},
      requestModel: req.model,
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'xai-oauth-1',
          oauthTokenRef: 'xai-oauth-1',
          models: [{ slug: 'grok-3', name: 'Grok 3', enabled: true }],
        }),
      ],
      researchFn: researchFn as never,
      oauthStore: {
        get: () => ({ refresh: 'refresh', access: 'oauth-access', expires: Date.now() + 60_000 }),
        refresh: vi.fn(),
      } as never,
    })

    const result = await runner.run({ input: baseInput, consentAccepted: true })
    const call = (researchFn.mock.calls as unknown as Array<[{
      enableXSearch?: boolean
      multiAgent?: boolean
      model: string
    }]>)[0]![0]

    expect(call.enableXSearch).toBe(true)
    expect(call.model).toBe('grok-4.5')
    expect(call.multiAgent).toBe(false)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.report.runMeta.authMode).toBe('oauth')
      expect(result.report.runMeta.model).toBe('grok-4.5')
      expect(result.report.runMeta.usedServerTools).toEqual(['web_search', 'x_search'])
    }
  })

  it('explicit routing can select non-multi-agent model; runMeta uses requestModel (#99237)', async () => {
    const researchFn = vi.fn(async (req: {
      model: string
      multiAgent?: boolean
      store?: boolean
      systemPrompt: string
    }): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: 'ok',
      usedServerTools: [],
      sources: [],
      annotations: [],
      searchLifecycle: [],
      researchMode: 'partial',
      raw: {},
      requestModel: req.model,
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'xk',
          authMode: 'api_key',
          models: [
            { slug: 'grok-3', name: 'Grok 3', enabled: true },
            { slug: 'grok-4.20-multi-agent', name: 'MA', enabled: true },
          ],
        }),
      ],
      // Real explicit-routing — not accidental default
      getRoutingOracle: () => ({ provider: 'xai', model: 'grok-3' }),
      researchFn: researchFn as never,
      loadSystemPrompt: () => 'PACKAGED_ORACLE_PROMPT',
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(researchFn).toHaveBeenCalled()
    const call = (researchFn.mock.calls as unknown as Array<[{
      multiAgent?: boolean
      model: string
      systemPrompt: string
      store?: boolean
    }]>)[0]![0]
    expect(call.multiAgent).toBe(false)
    expect(call.model).toBe('grok-3')
    expect(call.systemPrompt).toContain('PACKAGED_ORACLE_PROMPT')
    expect(call.store).toBe(false)
    if (result.ok) {
      expect(result.route.kind).toBe('explicit-routing')
      expect(result.report.runMeta.model).toBe('grok-3')
    }
  })

  it('transport sources are canonical; fabricated model sources discarded (#99003)', async () => {
    const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: JSON.stringify({
        headline: '本周玄幻热度观察足够长',
        trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
        recommendations: ['先对标'],
        sources: [{ id: 'fake', title: 'fabricated' }],
        titles: [
          { title: '坏榜书', rank: 1, sourceIds: ['fake'] },
          { title: '好榜书', rank: 2, sourceIds: ['obs-1'] },
        ],
      }),
      usedServerTools: ['web_search'],
      sources: [{ id: 'obs-1', title: '真实来源', url: 'https://example.com/real' }],
      annotations: [],
      searchLifecycle: [],
      researchMode: 'live',
      raw: {},
      requestModel: 'grok-3',
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk', authMode: 'api_key' }),
      ],
      researchFn,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.report.sources.map((s) => s.id)).toEqual(['obs-1'])
      expect(result.report.sources.some((s) => s.id === 'fake')).toBe(false)
      // ranked with only fake source stripped
      expect(result.report.titles.some((t) => t.title === '坏榜书')).toBe(false)
      const good = result.report.titles.find((t) => t.title === '好榜书')
      expect(good?.sourceIds).toEqual(['obs-1'])
    }
  })

  it('remaps model sourceIds to canonical observed ids via shared URL (#99694)', async () => {
    const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
      ok: true,
      text: JSON.stringify({
        headline: '本周玄幻热度观察足够长',
        trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
        recommendations: ['先对标'],
        // Both ids present so Zod parse passes; only s1 shares URL with transport.
        sources: [
          { id: 's1', title: '番茄榜', url: 'https://e.example/board' },
          { id: 's-fake', title: 'fabricated' },
        ],
        titles: [
          { title: '榜一书', rank: 1, sourceIds: ['s1'] },
          { title: '无证据书', rank: 2, sourceIds: ['s-fake'] },
        ],
      }),
      usedServerTools: ['web_search'],
      sources: [{ id: 'src-1', title: '番茄榜', url: 'https://e.example/board' }],
      annotations: [],
      searchLifecycle: [],
      researchMode: 'live',
      raw: {},
      requestModel: 'grok-3',
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({ id: 'xai', presetId: 'xai', apiKey: 'xk', authMode: 'api_key' }),
      ],
      researchFn,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.report.sources.map((s) => s.id)).toEqual(['src-1'])
      expect(result.report.sources.some((s) => s.id === 's1')).toBe(false)
      const kept = result.report.titles.find((t) => t.title === '榜一书')
      expect(kept?.sourceIds).toEqual(['src-1'])
      expect(result.report.titles.some((t) => t.title === '无证据书')).toBe(false)
    }
  })

  it('OAuth 401 refresh once same ref then retry (#98973)', async () => {
    let calls = 0
    const refresh = vi.fn(async () => ({
      refresh: 'r2',
      access: 'fresh-access',
      expires: Date.now() + 60_000,
    }))
    const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
      calls += 1
      if (calls === 1) {
        expect(req.apiKey).toBe('stale-access')
        return { ok: false, error: 'HTTP 401', errorCategory: 'auth' }
      }
      expect(req.apiKey).toBe('fresh-access')
      return {
        ok: true,
        text: 'ok',
        usedServerTools: [],
        sources: [],
        annotations: [],
        searchLifecycle: [],
        researchMode: 'partial',
        raw: {},
        requestModel: 'grok-3',
      }
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'ref-1',
          oauthTokenRef: 'ref-1',
        }),
      ],
      researchFn: researchFn as never,
      oauthStore: {
        get: () => ({ refresh: 'r1', access: 'stale-access', expires: Date.now() + 60_000 }),
        refresh,
      } as never,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('ref-1', { failedApiKey: 'stale-access' })
    expect(researchFn).toHaveBeenCalledTimes(2)
  })
})

describe('oracle consent preview', () => {
  it('shows research track, default 4 agents, quota warning', () => {
    const preview = buildOracleConsentPreview({
      query: '扫榜',
      platform: 'tomato',
      board: 'bestseller',
      timeWindow: 'week',
      intent: 'topic_scan',
      language: 'zh',
    })
    expect(preview.agentCount).toBe(4)
    expect(preview.quotaWarning).toMatch(/额度/)
  })
})
