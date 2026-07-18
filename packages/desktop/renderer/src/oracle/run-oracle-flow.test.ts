// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  ensureOracleSessionId,
  runOracleFromSkill,
  runOracleFromSlash,
  runOracleWithConsent,
  type OracleFlowApi,
} from './run-oracle-flow'
import type { OracleInput, OracleReportArtifact } from '@muses/writing-contracts'

const input: OracleInput = {
  query: '扫榜',
  platform: 'tomato',
  board: 'bestseller',
  timeWindow: 'week',
  intent: 'topic_scan',
  language: 'zh',
}

const artifact: OracleReportArtifact = {
  kind: 'oracle-report',
  report: {
    id: 'r1',
    generatedAt: new Date().toISOString(),
    agent: 'oracle',
    input,
    headline: 'headline',
    trends: ['a足够', 'b足够', 'c足够'],
    titles: [],
    opportunities: [],
    risks: [],
    recommendations: ['go'],
    openers: [],
    sources: [],
    runMeta: {
      provider: 'xai',
      model: 'm',
      authMode: 'api_key',
      researchMode: 'offline',
      usedServerTools: [],
    },
  },
}

function mockApi(over: Partial<OracleFlowApi> = {}): OracleFlowApi {
  return {
    parseSlash: vi.fn(async () => ({ ok: true as const, input })),
    consentPreview: vi.fn(async () => ({
      track: 'xAI',
      agentCount: 4,
      quotaWarning: 'warn',
      summary: 'sum',
    })),
    runInSession: vi.fn(async () => ({
      ok: true as const,
      artifact,
      reportHeadline: 'headline',
      toolCallId: 'tc-1',
      messageId: 'm1',
      runId: 'run-1',
    })),
    createScratch: vi.fn(async () => ({
      id: 'session-new-abc',
      title: 'Oracle',
      bookId: null,
      scope: 'scratch' as const,
      pinned: false,
      updatedAt: new Date().toISOString(),
      messageCount: 0,
    })),
    ...over,
  }
}

describe('runOracle flow (session-only)', () => {
  it('decline short-circuits on session path', async () => {
    const api = mockApi({
      runInSession: vi.fn(async () => ({
        ok: false as const,
        error: 'user declined',
        code: 'consent_declined',
        consent: 'decline' as const,
      })),
    })
    const result = await runOracleWithConsent(input, api, 'sess-1')
    expect(result.consent).toBe('decline')
  })

  it('accept uses runInSession with sessionId', async () => {
    const api = mockApi()
    const result = await runOracleWithConsent(input, api, 'sess-1')
    expect(result.ok).toBe(true)
    expect(result.runId).toBe('run-1')
    expect(api.runInSession).toHaveBeenCalledWith({
      sessionId: 'sess-1',
      input,
      userText: expect.stringContaining('oracle'),
    })
  })

  it('no session creates scratch and opens it (never confirm fallback)', async () => {
    const openSession = vi.fn()
    const api = mockApi({ openSession })
    const result = await runOracleWithConsent(input, api, null)
    expect(api.createScratch).toHaveBeenCalled()
    expect(openSession).toHaveBeenCalled()
    expect(result.ok).toBe(true)
    expect(result.sessionId).toBe('session-new-abc')
    expect(api.runInSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-new-abc' }),
    )
  })

  it('ensureOracleSessionId reuses active tab', async () => {
    const api = mockApi()
    const r = await ensureOracleSessionId('sess-active', api)
    expect(r).toEqual({ sessionId: 'sess-active', created: false })
    expect(api.createScratch).not.toHaveBeenCalled()
  })

  it('skill trigger maps to session flow', async () => {
    const api = mockApi()
    const result = await runOracleFromSkill('/扫榜', api, 'sess-1')
    expect(api.parseSlash).toHaveBeenCalled()
    expect(result.ok).toBe(true)
  })

  it('slash parse then session consent', async () => {
    const api = mockApi()
    const result = await runOracleFromSlash('/扫榜 番茄', api, 'sess-1')
    expect(api.parseSlash).toHaveBeenCalledWith('/扫榜 番茄')
    expect(result.ok).toBe(true)
  })
})
