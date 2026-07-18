import { describe, expect, it } from 'vitest'
import {
  OracleInputSchema,
  OracleReportSchema,
  OracleReportArtifactSchema,
} from './oracle.js'
import { AgentNameSchema } from './agent.js'

function baseReport(over: Record<string, unknown> = {}) {
  return {
    id: 'orc-1',
    generatedAt: new Date().toISOString(),
    agent: 'oracle' as const,
    input: { query: '番茄 玄幻 本周' },
    headline: '本周番茄玄幻热度集中在升级流变体',
    trends: ['趋势A', '趋势B', '趋势C'],
    titles: [
      {
        title: '示例书',
        rank: 1,
        sourceIds: ['s1'],
        genreTags: ['玄幻'],
      },
    ],
    recommendations: ['先对标三本再定切入点'],
    sources: [{ id: 's1', title: '番茄新书榜' }],
    runMeta: {
      provider: 'xai',
      model: 'grok-4',
      authMode: 'api_key' as const,
      researchMode: 'live' as const,
      agentCount: 4,
      usedServerTools: ['web_search'],
    },
    ...over,
  }
}

describe('Oracle contracts', () => {
  it('AgentNameSchema accepts oracle', () => {
    expect(AgentNameSchema.parse('oracle')).toBe('oracle')
  })

  it('parses OracleInput with defaults', () => {
    const parsed = OracleInputSchema.parse({ query: '扫榜' })
    expect(parsed.platform).toBe('unspecified')
    expect(parsed.timeWindow).toBe('week')
    expect(parsed.language).toBe('zh')
  })

  it('accepts valid report; headline max 120; trends 3-7', () => {
    expect(OracleReportSchema.parse(baseReport()).headline.length).toBeLessThanOrEqual(120)
    expect(() =>
      OracleReportSchema.parse(baseReport({ trends: ['only-one', 'two'] })),
    ).toThrow()
    expect(() =>
      OracleReportSchema.parse(
        baseReport({ headline: '字'.repeat(121) }),
      ),
    ).toThrow()
  })

  it('requires source ids and valid title sourceIds', () => {
    expect(() =>
      OracleReportSchema.parse(
        baseReport({
          sources: [{ title: 'no-id' }],
        }),
      ),
    ).toThrow()
    expect(() =>
      OracleReportSchema.parse(
        baseReport({
          titles: [{ title: 'X', rank: 2, sourceIds: [] }],
        }),
      ),
    ).toThrow()
    expect(() =>
      OracleReportSchema.parse(
        baseReport({
          titles: [{ title: 'X', rank: 2, sourceIds: ['missing'] }],
        }),
      ),
    ).toThrow()
  })

  it('artifact envelope is structured oracle-report', () => {
    const report = OracleReportSchema.parse(baseReport())
    const art = OracleReportArtifactSchema.parse({ kind: 'oracle-report', report })
    expect(art.kind).toBe('oracle-report')
    expect(art.report.agent).toBe('oracle')
  })

  it('runMeta researchMode enum', () => {
    for (const mode of ['live', 'partial', 'offline'] as const) {
      expect(
        OracleReportSchema.parse(
          baseReport({
            runMeta: {
              provider: 'xai',
              model: 'm',
              authMode: 'unknown',
              researchMode: mode,
              usedServerTools: [],
            },
          }),
        ).runMeta.researchMode,
      ).toBe(mode)
    }
  })
})
