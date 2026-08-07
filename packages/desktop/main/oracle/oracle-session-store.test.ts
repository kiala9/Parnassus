/**
 * Real SessionStore disk write + reopen for Oracle artifact / pending segments.
 * Join-gate #98375 item (6).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionStore } from '../sessions/session-store'
import type { ChatSegment } from '../../shared/session'
import type { OracleReport, OracleReportArtifact } from '@muses/writing-contracts'

const report: OracleReport = {
  id: 'r-disk',
  generatedAt: '2026-07-19T00:00:00.000Z',
  agent: 'oracle',
  input: {
    query: '番茄 玄幻',
    platform: 'tomato',
    board: 'bestseller',
    timeWindow: 'week',
    intent: 'topic_scan',
    language: 'zh',
  },
  headline: '磁盘可重开标题',
  trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
  titles: [{ title: '书A', rank: 1, sourceIds: ['s1'], genreTags: [] }],
  opportunities: [],
  risks: [],
  recommendations: ['对标'],
  openers: [],
  sources: [{ id: 's1', title: '榜' }],
  runMeta: {
    provider: 'xai',
    model: 'grok-4.20-multi-agent',
    authMode: 'api_key',
    researchMode: 'live',
    usedServerTools: ['web_search'],
  },
}

const artifact: OracleReportArtifact = { kind: 'oracle-report', report }

describe('Oracle SessionStore disk reopen', () => {
  let root: string
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('pending toolCall segment survives write + new store reopen', () => {
    root = mkdtempSync(join(tmpdir(), 'oracle-sess-'))
    const store = new SessionStore({ scratchRoot: root })
    const ref = store.createScratch({ title: 'Oracle pending' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: ref.id,
      scope: 'scratch',
      userText: '/oracle',
    })
    const pending: ChatSegment = {
      kind: 'toolCall',
      toolCallId: 'tc-p',
      agent: 'oracle',
      summary: '市场神谕：扫榜',
      args: {
        consentPreview: {
          track: 'xAI 联网研究',
          agentCount: 4,
          quotaWarning: '额度警告',
          summary: 'sum',
        },
      },
      state: 'pending',
    }
    store.patchPendingAssistantSegments({
      id: ref.id,
      scope: 'scratch',
      assistantMsgId,
      segments: [pending],
    })

    const reopened = new SessionStore({ scratchRoot: root })
    const session = reopened.read({ id: ref.id, scope: 'scratch' })
    expect(session).toBeTruthy()
    const msg = session!.messages.find((m) => m.id === assistantMsgId)
    // Ship 3: a brand-new store instance means the in-memory stream died with
    // the last process, so the message normalizes as a crash orphan
    // (pending:false + aborted:true + recovered:true). The durable toolCall
    // SEGMENT itself still survives the reopen without reverse-parse.
    expect(msg?.pending).toBe(false)
    expect(msg?.aborted).toBe(true)
    expect(msg?.recovered).toBe(true)
    const seg = msg?.segments?.[0] as Extract<ChatSegment, { kind: 'toolCall' }> | undefined
    expect(seg?.state).toBe('pending')
    expect(seg?.agent).toBe('oracle')
    expect((seg?.args as { consentPreview?: { agentCount?: number } })?.consentPreview?.agentCount).toBe(4)
  })

  it('done artifact + non-JSON resultText survives new-store reopen', () => {
    root = mkdtempSync(join(tmpdir(), 'oracle-sess-'))
    const store = new SessionStore({ scratchRoot: root })
    const ref = store.createScratch({ title: 'Oracle done' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: ref.id,
      scope: 'scratch',
      userText: '/oracle',
    })
    const done: ChatSegment = {
      kind: 'toolCall',
      toolCallId: 'tc-d',
      agent: 'oracle',
      summary: '市场神谕：扫榜',
      args: {},
      state: 'done',
      resultText: '<<<not-json-prose>>>',
      artifact,
    }
    store.finalizePendingAssistant({
      id: ref.id,
      scope: 'scratch',
      assistantMsgId,
      segments: [done],
      outcome: { kind: 'ok' },
    })

    const reopened = new SessionStore({ scratchRoot: root })
    const session = reopened.read({ id: ref.id, scope: 'scratch' })
    const msg = session!.messages.find((m) => m.id === assistantMsgId)
    expect(msg?.pending).toBe(false)
    const seg = msg?.segments?.[0] as Extract<ChatSegment, { kind: 'toolCall' }>
    expect(seg.resultText).toBe('<<<not-json-prose>>>')
    expect(() => JSON.parse(seg.resultText!)).toThrow()
    expect(seg.artifact?.kind).toBe('oracle-report')
    expect(seg.artifact?.report.headline).toBe('磁盘可重开标题')
    expect(seg.artifact?.report.runMeta.usedServerTools).toEqual(['web_search'])
  })
})
