/**
 * C3: durable Oracle artifact on toolCall segment survives JSON round-trip
 * (session file reopen) — never reverse-parse from resultText.
 */
import { describe, expect, it } from 'vitest'
import type { ChatSegment } from '../../shared/session'
import type { OracleReport, OracleReportArtifact } from '@muses/writing-contracts'

const report: OracleReport = {
  id: 'r-reopen',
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
  headline: '可重开的报告标题',
  trends: ['趋势一足够长', '趋势二足够长', '趋势三足够长'],
  titles: [{ title: '书A', rank: 1, sourceIds: ['s1'], genreTags: [] }],
  opportunities: [],
  risks: [],
  recommendations: ['对标三本'],
  openers: [],
  sources: [{ id: 's1', title: '榜' }],
  runMeta: {
    provider: 'xai',
    model: 'grok-4.20-multi-agent',
    authMode: 'api_key',
    researchMode: 'live',
    usedServerTools: ['web_search'],
    agentCount: 4,
  },
}

const artifact: OracleReportArtifact = { kind: 'oracle-report', report }

describe('Oracle artifact reopen (durable segment)', () => {
  it('JSON round-trip keeps artifact; resultText non-JSON does not block report', () => {
    const segment: Extract<ChatSegment, { kind: 'toolCall' }> = {
      kind: 'toolCall',
      toolCallId: 'tc-oracle-1',
      agent: 'oracle',
      summary: '番茄 玄幻',
      args: { input: report.input },
      state: 'done',
      resultText: '<<<not-json-prose-headline-only>>>',
      artifact,
    }

    const reopened = JSON.parse(JSON.stringify(segment)) as typeof segment
    expect(reopened.artifact?.kind).toBe('oracle-report')
    expect(reopened.artifact?.report.headline).toBe('可重开的报告标题')
    expect(reopened.artifact?.report.runMeta.usedServerTools).toEqual(['web_search'])
    expect(reopened.resultText).not.toMatch(/\{/)
    // Consumers must read artifact, not parse resultText
    expect(() => JSON.parse(reopened.resultText!)).toThrow()
  })

  it('session messages array preserves nested artifact', () => {
    const messages = [
      {
        id: 'm1',
        role: 'assistant' as const,
        content: '',
        createdAt: report.generatedAt,
        segments: [
          {
            kind: 'toolCall' as const,
            toolCallId: 'tc-1',
            agent: 'oracle' as const,
            summary: 'scan',
            args: {},
            state: 'done' as const,
            resultText: report.headline,
            artifact,
          },
        ],
      },
    ]
    const round = JSON.parse(JSON.stringify({ messages })) as typeof messages extends never
      ? never
      : { messages: typeof messages }
    const seg = round.messages[0]!.segments[0]!
    expect(seg.artifact?.report.id).toBe('r-reopen')
    expect(seg.artifact?.report.sources[0]?.id).toBe('s1')
  })
})
