import { describe, expect, it } from 'vitest'
import { OracleAgent } from './oracle.js'
import type { OracleInput } from '@muses/writing-contracts'

const input: OracleInput = {
  query: '番茄 玄幻',
  platform: 'tomato',
  board: 'bestseller',
  timeWindow: 'week',
  intent: 'topic_scan',
  language: 'zh',
}

describe('OracleAgent', () => {
  it('parses JSON fence into validated report with actual runMeta', () => {
    const agent = new OracleAgent()
    const raw = `说明文字
\`\`\`json
{
  "headline": "番茄玄幻本周偏升级流",
  "trends": ["A趋势足够长", "B趋势足够长", "C趋势足够长"],
  "titles": [{ "title": "书A", "rank": 1, "sourceIds": ["s1"] }],
  "recommendations": ["先看三本对标"],
  "sources": [{ "id": "s1", "title": "番茄榜" }]
}
\`\`\`
`
    const report = agent.parseReport(raw, input, {
      provider: 'xai',
      model: 'grok-4',
      authMode: 'api_key',
      researchMode: 'live',
      agentCount: 4,
      usedServerTools: ['web_search'],
    })
    expect(report.agent).toBe('oracle')
    expect(report.runMeta.agentCount).toBe(4)
    expect(report.runMeta.usedServerTools).toEqual(['web_search'])
    expect(report.titles[0]?.sourceIds).toContain('s1')
  })

  it('degrades gracefully when model returns prose only', () => {
    const agent = new OracleAgent()
    const report = agent.parseReport('纯文本没有 JSON', input, {
      provider: 'xai',
      model: 'm',
      authMode: 'unknown',
      researchMode: 'offline',
      usedServerTools: [],
    })
    expect(report.trends.length).toBeGreaterThanOrEqual(3)
    expect(report.recommendations.length).toBeGreaterThanOrEqual(1)
  })
})
