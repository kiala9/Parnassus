import { describe, expect, it } from 'vitest'
import type { OracleReport } from '@muses/writing-contracts'
import type { ChatMessage } from '../../shared/session'
import {
  ORACLE_CONTEXT_MAX_CHARS,
  messageContentForModel,
  serializeOracleReportForContext,
} from './oracle-context'

function report(overrides: Partial<OracleReport> = {}): OracleReport {
  return {
    id: 'oracle-report-1',
    generatedAt: '2026-07-29T00:00:00.000Z',
    agent: 'oracle',
    input: {
      query: '无职转生同人 新书榜',
      platform: 'qidian',
      genre: '轻小说',
      board: 'new_book',
      timeWindow: 'week',
      intent: 'benchmark',
      language: 'zh',
    },
    headline: '异世界成长题材仍有空间，但开篇必须更快兑现差异点',
    trends: ['成长线前置', '学院篇仍然拥挤', '家庭关系成为留存支点'],
    titles: [{
      title: '对标书甲',
      author: '作者甲',
      platform: '起点',
      rank: 3,
      genreTags: ['轻小说', '异世界'],
      hook: '用职业错位制造首章冲突',
      whyItMatters: '证明读者愿意接受慢成长，但不接受慢信息',
      sourceIds: ['src-1'],
    }],
    opportunities: ['把魔法体系的认知差做成首个付费钩子'],
    risks: ['学院篇同质化严重'],
    recommendations: ['前三章明确主角不可替代的能力边界'],
    openers: [{
      angle: '从一次失败的魔法实验切入',
      audience: '异世界成长读者',
      avoid: '不要先讲完整世界史',
    }],
    sources: [{
      id: 'src-1',
      title: '起点新书榜',
      url: 'https://example.com/qidian-new',
      publisher: '起点中文网',
      note: '榜单快照',
    }],
    runMeta: {
      provider: 'xai',
      model: 'grok-4.2',
      authMode: 'oauth',
      researchMode: 'live',
      agentCount: 4,
      usedServerTools: ['web_search', 'x_search'],
    },
    narrative: 'RAW_PROVIDER_BLOB_SHOULD_NOT_ENTER_FOLLOWUP_CONTEXT',
    ...overrides,
  }
}

function assistantMessage(reports: OracleReport[], content = ''): ChatMessage {
  return {
    id: 'msg-1',
    role: 'assistant',
    content,
    createdAt: '2026-07-29T00:00:00.000Z',
    segments: reports.map((item, index) => ({
      kind: 'toolCall' as const,
      toolCallId: `tool-${index}`,
      agent: 'oracle' as const,
      summary: '市场神谕',
      args: {},
      state: 'done' as const,
      artifact: { kind: 'oracle-report' as const, report: item },
    })),
  }
}

describe('Oracle follow-up context', () => {
  it('serializes the structured report with citations but excludes raw narrative', () => {
    const context = serializeOracleReportForContext(report())

    expect(context).toContain('<market_oracle_report>')
    expect(context).toContain('异世界成长题材仍有空间')
    expect(context).toContain('[src-1]')
    expect(context).toContain('https://example.com/qidian-new')
    expect(context).toContain('x_search')
    expect(context).not.toContain('RAW_PROVIDER_BLOB_SHOULD_NOT_ENTER_FOLLOWUP_CONTEXT')
  })

  it('keeps generated context within the hard character budget', () => {
    const huge = '很长的市场情报'.repeat(2_000)
    const context = serializeOracleReportForContext(report({
      opportunities: Array.from({ length: 100 }, () => huge),
      risks: Array.from({ length: 100 }, () => huge),
      sources: Array.from({ length: 100 }, (_, index) => ({
        id: `src-${index}`,
        title: huge,
        url: `https://example.com/${index}`,
        note: huge,
      })),
    }))

    expect(context.length).toBeLessThanOrEqual(ORACLE_CONTEXT_MAX_CHARS)
    expect(context).toContain('已为')
  })

  it('expands artifacts only for model history and deduplicates report ids', () => {
    const item = report()
    const expanded = messageContentForModel(assistantMessage([item, item], '先前文字结论'))
    const untouched: ChatMessage = {
      id: 'msg-user',
      role: 'user',
      content: '继续分析',
      createdAt: '2026-07-29T00:00:00.000Z',
    }

    expect(expanded).toContain('先前文字结论')
    expect(expanded.match(/<market_oracle_report>/g)).toHaveLength(1)
    expect(messageContentForModel(untouched)).toBe('继续分析')
  })
})
