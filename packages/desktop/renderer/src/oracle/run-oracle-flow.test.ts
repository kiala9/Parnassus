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
    const openSession = vi.fn(async () => true)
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

  it('await deferred openSession success before runInSession (#102615)', async () => {
    let resolveOpen!: (v: boolean) => void
    const openPromise = new Promise<boolean>((r) => {
      resolveOpen = r
    })
    const order: string[] = []
    const openSession = vi.fn(() => {
      order.push('open-start')
      return openPromise.then((v) => {
        order.push('open-done')
        return v
      })
    })
    const runInSession = vi.fn(async () => {
      order.push('run')
      return {
        ok: true as const,
        artifact,
        reportHeadline: 'headline',
        toolCallId: 'tc-1',
        messageId: 'm1',
        runId: 'run-1',
      }
    })
    const api = mockApi({ openSession, runInSession })
    const pending = runOracleWithConsent(input, api, null)
    await Promise.resolve()
    expect(openSession).toHaveBeenCalled()
    expect(runInSession).not.toHaveBeenCalled()
    resolveOpen(true)
    const result = await pending
    expect(result.ok).toBe(true)
    expect(order).toEqual(['open-start', 'open-done', 'run'])
    expect(runInSession).toHaveBeenCalledTimes(1)
  })

  it('openSession false fail-closed — no runInSession (#102615)', async () => {
    const openSession = vi.fn(async () => false)
    const runInSession = vi.fn()
    const api = mockApi({ openSession, runInSession })
    const result = await runOracleWithConsent(input, api, null)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('no_session')
    expect(result.error).toMatch(/openSession declined/)
    expect(runInSession).not.toHaveBeenCalled()
  })

  it('openSession reject fail-closed — no runInSession (#102615)', async () => {
    const openSession = vi.fn(async () => {
      throw new Error('dirty guard')
    })
    const runInSession = vi.fn()
    const api = mockApi({ openSession, runInSession })
    const result = await runOracleWithConsent(input, api, null)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('no_session')
    expect(result.error).toMatch(/dirty guard/)
    expect(runInSession).not.toHaveBeenCalled()
  })

  it('ensureOracleSessionId reuses active tab', async () => {
    const api = mockApi()
    const r = await ensureOracleSessionId('sess-active', api)
    expect(r).toEqual({ sessionId: 'sess-active', created: false })
    expect(api.createScratch).not.toHaveBeenCalled()
  })

  it('ensureOracleSessionId awaits openSession true', async () => {
    let resolveOpen!: (v: boolean) => void
    const openSession = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolveOpen = r
        }),
    )
    const api = mockApi({ openSession })
    const pending = ensureOracleSessionId(null, api)
    await Promise.resolve()
    expect(openSession).toHaveBeenCalled()
    resolveOpen(true)
    await expect(pending).resolves.toEqual({
      sessionId: 'session-new-abc',
      created: true,
    })
  })

  it('ensureOracleSessionId rejects when openSession returns false', async () => {
    const api = mockApi({ openSession: vi.fn(async () => false) })
    await expect(ensureOracleSessionId(null, api)).rejects.toThrow(/openSession declined/)
  })

  it('missing openSession fail-closed before createScratch (#102850 A)', async () => {
    const createScratch = vi.fn(async () => ({
      id: 'session-hidden',
      title: 'Oracle',
      bookId: null,
      scope: 'scratch' as const,
      pinned: false,
      updatedAt: new Date().toISOString(),
      messageCount: 0,
    }))
    const runInSession = vi.fn()
    // omit openSession (defaultApi shape) — must not create hidden scratch
    const api = mockApi({ createScratch, runInSession })
    expect(api.openSession).toBeUndefined()
    await expect(ensureOracleSessionId(null, api)).rejects.toThrow(/openSession unavailable/)
    expect(createScratch).not.toHaveBeenCalled()

    const result = await runOracleWithConsent(input, api, null)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('no_session')
    expect(result.error).toMatch(/openSession unavailable/)
    expect(createScratch).not.toHaveBeenCalled()
    expect(runInSession).not.toHaveBeenCalled()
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

  it('parse before openSession; run uses pinned parse input (#102986)', async () => {
    const order: string[] = []
    const pinnedInput: OracleInput = {
      ...input,
      bookId: 'book-active',
      genre: '玄幻',
      query: '当前书题材扫描',
    }
    const parseSlash = vi.fn(async () => {
      order.push('parse')
      return { ok: true as const, input: pinnedInput }
    })
    const createScratch = vi.fn(async () => {
      order.push('create')
      return {
        id: 'session-new-abc',
        title: 'Oracle',
        bookId: null,
        scope: 'scratch' as const,
        pinned: false,
        updatedAt: new Date().toISOString(),
        messageCount: 0,
      }
    })
    const openSession = vi.fn(async () => {
      order.push('open')
      return true
    })
    const runInSession = vi.fn(async (payload: {
      sessionId: string
      input: OracleInput
      userText: string
    }) => {
      order.push('run')
      expect(payload.input).toEqual(pinnedInput)
      expect(payload.input.bookId).toBe('book-active')
      return {
        ok: true as const,
        artifact: { ...artifact, report: { ...artifact.report, input: pinnedInput } },
        reportHeadline: 'headline',
        toolCallId: 'tc-1',
        messageId: 'm1',
        runId: 'run-1',
      }
    })
    const api = mockApi({ parseSlash, createScratch, openSession, runInSession })
    // no-tab path: parse while book still active, then open may close book
    const result = await runOracleFromSlash('/oracle', api, null)
    expect(result.ok).toBe(true)
    expect(order).toEqual(['parse', 'create', 'open', 'run'])
    expect(parseSlash).toHaveBeenCalledWith('/oracle')
    expect(runInSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-new-abc',
        input: pinnedInput,
      }),
    )
  })
})
