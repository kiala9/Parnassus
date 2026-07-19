/**
 * P9 Provider/Oracle Join Gate — production-path matrix gaps only.
 * Existing coverage (quota retry, no network retry, artifact reopen, book-pin,
 * unicode slash, skill/sidebar flow) is inventoried in the join report;
 * this file adds the smallest missing join assertions.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  resolveOracleRoute,
  OracleRunner,
  type OracleRunnerDeps,
} from './oracle-runner'
import type { ProviderProfile } from '../../shared/ipc-contract'
import type { XaiResearchOutcome } from './xai-research-client'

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

const baseInput = {
  query: '番茄 玄幻',
  platform: 'tomato' as const,
  board: 'bestseller' as const,
  timeWindow: 'week' as const,
  intent: 'topic_scan' as const,
  language: 'zh' as const,
}

describe('P9 Provider/Oracle Join Gate', () => {
  it('API-key permission → currently selected xAI OAuth exactly once + degraded runMeta', async () => {
    let calls = 0
    const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
      calls += 1
      if (calls === 1) {
        expect(req.apiKey).toBe('api-key-secret')
        return { ok: false, error: 'HTTP 403 forbidden', errorCategory: 'permission' }
      }
      expect(req.apiKey).toBe('oauth-selected-only')
      return {
        ok: true,
        text: 'ok',
        usedServerTools: ['web_search'],
        agentCount: 3,
        sources: [{ id: 's1', title: '榜' }],
        annotations: [],
        searchLifecycle: ['output:web_search_call'],
        researchMode: 'live',
        raw: {},
        requestModel: 'grok-3',
      }
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'api-key-secret',
          authMode: 'api_key',
          activeOauthAccountRef: 'ref-selected',
          oauthTokenRef: 'ref-selected',
        }),
        // Decoy OAuth account — must never be used
        profile({
          id: 'xai-decoy',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'ref-other',
          oauthTokenRef: 'ref-other',
        }),
      ],
      researchFn: researchFn as never,
      oauthStore: {
        get: (ref: string) => {
          if (ref === 'ref-selected') {
            return { refresh: 'r', access: 'oauth-selected-only', expires: Date.now() + 60_000 }
          }
          if (ref === 'ref-other') {
            return { refresh: 'r2', access: 'oauth-OTHER', expires: Date.now() + 60_000 }
          }
          return undefined
        },
        refresh: vi.fn(),
      } as never,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    expect(result.ok).toBe(true)
    expect(researchFn).toHaveBeenCalledTimes(2)
    if (result.ok) {
      expect(result.route.oauthAccountRef).toBe('ref-selected')
      expect(result.route.oauthAccountRef).not.toBe('ref-other')
      expect(result.report.runMeta.degraded).toBe(true)
      expect(result.report.runMeta.degradeReason).toMatch(/permission/)
      // Response-derived metadata preserved
      expect(result.report.runMeta.usedServerTools).toEqual(['web_search'])
      expect(result.report.runMeta.agentCount).toBe(3)
      expect(result.artifact.kind).toBe('oracle-report')
    }
  })

  it('selected OAuth ref missing credentials → no silent account rotation', async () => {
    const researchFn = vi.fn(async (req: { apiKey: string }): Promise<XaiResearchOutcome> => {
      // First call API key fails with quota; fallback should try selected ref and fail closed
      // (not rotate to ref-other).
      if (req.apiKey === 'api-key-secret') {
        return { ok: false, error: 'quota', errorCategory: 'quota' }
      }
      // If we ever reach another account, fail the test
      throw new Error(`unexpected apiKey rotation to ${req.apiKey}`)
    })
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'api-key-secret',
          authMode: 'api_key',
          activeOauthAccountRef: 'ref-deleted',
          oauthTokenRef: 'ref-deleted',
        }),
        profile({
          id: 'xai-other',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'ref-other',
          oauthTokenRef: 'ref-other',
        }),
      ],
      researchFn: researchFn as never,
      oauthStore: {
        get: (ref: string) => {
          // selected ref is gone; other account still valid — must NOT be used
          if (ref === 'ref-other') {
            return { refresh: 'r', access: 'oauth-OTHER', expires: Date.now() + 60_000 }
          }
          return undefined
        },
        refresh: vi.fn(),
      } as never,
    })
    const result = await runner.run({ input: baseInput, consentAccepted: true })
    // Fallback resolves route to selected ref, but invokeRoute fails on missing token
    // → overall failure; never calls research with OTHER account.
    expect(result.ok).toBe(false)
    // Exact-call assertion (#102986): only the initial API-key attempt; no OAuth research call.
    expect(researchFn).toHaveBeenCalledTimes(1)
    expect(researchFn).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'api-key-secret' }),
    )
    const keys = (researchFn.mock.calls as unknown as Array<[{ apiKey: string }]>).map(
      (c) => c[0]!.apiKey,
    )
    expect(keys.every((k) => k === 'api-key-secret')).toBe(true)
    expect(keys).not.toContain('oauth-OTHER')
  })

  it('selected ref only: resolveOracleRoute prefers activeOauthAccountRef over first oauthTokenRef', () => {
    const deps: OracleRunnerDeps = {
      listProfiles: () => [
        profile({
          id: 'xai-a',
          presetId: 'xai',
          authMode: 'oauth',
          useOauth: true,
          // listed first but only has legacy token ref — not the selected account
          oauthTokenRef: 'ref-old',
        }),
        profile({
          id: 'xai-b',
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
    expect(r?.profile.id).toBe('xai-b')
    expect(r?.oauthAccountRef).toBe('ref-selected')
  })

  it('network failure never triggers OAuth fallback even with selected ref present', async () => {
    const researchFn = vi.fn(async (): Promise<XaiResearchOutcome> => ({
      ok: false,
      error: 'ECONNRESET',
      errorCategory: 'network',
    }))
    const runner = new OracleRunner({
      listProfiles: () => [
        profile({
          id: 'xai',
          presetId: 'xai',
          apiKey: 'k',
          authMode: 'api_key',
          activeOauthAccountRef: 'ref-sel',
          oauthTokenRef: 'ref-sel',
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
  })
})
