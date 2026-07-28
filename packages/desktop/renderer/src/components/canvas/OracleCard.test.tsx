// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { OracleCard } from './OracleCard'
import type { ChatSegment } from '../../../../shared/session'
import type { OracleReport } from '@muses/writing-contracts'

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

const sampleReport: OracleReport = {
  id: 'r1',
  generatedAt: new Date().toISOString(),
  agent: 'oracle',
  input: {
    query: '番茄 玄幻',
    platform: 'tomato',
    board: 'bestseller',
    timeWindow: 'week',
    intent: 'topic_scan',
    language: 'zh',
  },
  headline: '本周玄幻偏升级流',
  trends: ['趋势A足够长', '趋势B足够长', '趋势C足够长'],
  titles: [{ title: '示例书', rank: 1, sourceIds: ['s1'], genreTags: [] }],
  opportunities: [],
  risks: [],
  recommendations: ['先对标三本'],
  openers: [],
  sources: [{ id: 's1', title: '番茄榜', url: 'https://example.com' }],
  runMeta: {
    provider: 'xai',
    model: 'grok-3',
    authMode: 'api_key',
    researchMode: 'live',
    agentCount: 4,
    usedServerTools: ['web_search'],
  },
}

function seg(over: Partial<ToolCallSegment> = {}): ToolCallSegment {
  return {
    kind: 'toolCall',
    toolCallId: 'tc-1',
    agent: 'oracle',
    summary: '番茄 玄幻 本周',
    args: {},
    state: 'running',
    ...over,
  }
}

describe('OracleCard', () => {
  it('running shows film chrome with localized market-oracle label', () => {
    render(<OracleCard segment={seg({ state: 'running' })} />)
    expect(screen.getByText('市场神谕')).toBeTruthy()
    expect(screen.getByText('番茄 玄幻 本周')).toBeTruthy()
  })

  it('done shows archive badge and expands structured report sections', () => {
    render(
      <OracleCard
        segment={seg({
          state: 'done',
          resultText: 'not-json-prose',
          artifact: { kind: 'oracle-report', report: sampleReport },
        })}
      />,
    )
    expect(screen.getByText('已出报告')).toBeTruthy()
    fireEvent.click(screen.getByText('查看报告'))
    expect(screen.getByTestId('oracle-report-sections')).toBeTruthy()
    expect(screen.getByText('趋势')).toBeTruthy()
    expect(screen.getByText('建议')).toBeTruthy()
    expect(screen.getByText('来源')).toBeTruthy()
    expect(screen.getByText(/番茄榜/)).toBeTruthy()
    expect(screen.getByText(/web_search/)).toBeTruthy()
  })

  it('renders from artifact even when resultText is non-JSON', () => {
    render(
      <OracleCard
        segment={seg({
          state: 'done',
          resultText: '<<<not json>>>',
          artifact: { kind: 'oracle-report', report: sampleReport },
        })}
      />,
    )
    expect(screen.getAllByText(/本周玄幻偏升级流/).length).toBeGreaterThan(0)
  })

  it('done with artifact prefers report.headline over JSON resultText (#100094)', () => {
    const { container } = render(
      <OracleCard
        segment={seg({
          state: 'done',
          resultText: JSON.stringify({ runId: 'r1', artifact: { kind: 'oracle-report' } }),
          artifact: { kind: 'oracle-report', report: sampleReport },
        })}
      />,
    )
    expect(screen.getAllByText('本周玄幻偏升级流').length).toBeGreaterThan(0)
    const text = container.textContent ?? ''
    expect(text).toContain('本周玄幻偏升级流')
    expect(text).not.toMatch(/\{"runId"/)
  })

  it('done without artifact shows failed archive, not 已出报告 (#99012)', () => {
    const { container } = render(
      <OracleCard
        segment={seg({
          state: 'done',
          resultText: 'ERROR: quota exceeded',
        })}
      />,
    )
    expect(screen.getByTestId('oracle-failed-card')).toBeTruthy()
    expect(screen.getByText('运行失败')).toBeTruthy()
    expect(screen.getByText(/ERROR: quota exceeded/)).toBeTruthy()
    expect(container.querySelectorAll('.card-badge').length).toBe(1)
    expect(container.querySelector('.card-badge')?.textContent).toBe('运行失败')
    expect(container.querySelector('.pf-act-expand')).toBeNull()
  })

  it('running with runId shows cancel control (#98946 A)', () => {
    const { container } = render(<OracleCard segment={seg({ state: 'running', runId: 'oracle-run-1' })} />)
    const cancel = screen.getByTestId('oracle-cancel')
    expect(cancel).toBeTruthy()
    expect(cancel.parentElement?.classList.contains('oracle-live-actions')).toBe(true)
    expect(container.querySelector('.pf-archive-acts [data-testid="oracle-cancel"]')).toBeNull()
  })

  it('offline mode shows 未联网推断 badge', () => {
    render(
      <OracleCard
        segment={seg({
          state: 'done',
          artifact: {
            kind: 'oracle-report',
            report: {
              ...sampleReport,
              runMeta: { ...sampleReport.runMeta, researchMode: 'offline', usedServerTools: [] },
            },
          },
        })}
      />,
    )
    expect(screen.getByText('未联网推断')).toBeTruthy()
  })

  it('parse recovery is labeled as failed assembly and never presented as a finished report', () => {
    const { container } = render(
      <OracleCard
        segment={seg({
          state: 'done',
          artifact: {
            kind: 'oracle-report',
            report: {
              ...sampleReport,
              headline: '{"headline":"raw transport text"}',
              risks: ['输出未通过结构化校验'],
              narrative: 'raw transport text',
              runMeta: {
                ...sampleReport.runMeta,
                researchMode: 'partial',
                degraded: true,
                degradeReason: 'model output failed OracleReport structured validation',
              },
            },
          },
        })}
      />,
    )
    const card = within(container)
    expect(card.getByText('报告整理失败')).toBeTruthy()
    expect(card.getAllByText('检索已完成，报告整理失败').length).toBeGreaterThan(0)
    expect(card.queryByText('已出报告')).toBeNull()
    expect(card.queryByText('{"headline":"raw transport text"}')).toBeNull()
  })

  it('shows a bounded source preview and collapses the remainder', () => {
    const sources = Array.from({ length: 10 }, (_, i) => ({
      id: `s${i + 1}`,
      title: `来源 ${i + 1}`,
      url: `https://source-${i + 1}.example/item`,
    }))
    const { container } = render(
      <OracleCard
        segment={seg({
          state: 'done',
          artifact: {
            kind: 'oracle-report',
            report: {
              ...sampleReport,
              titles: [],
              sources,
            },
          },
        })}
      />,
    )
    const card = within(container)
    fireEvent.click(card.getByText('查看报告'))
    expect(card.getByText('其余 2 条来源')).toBeTruthy()
    expect(card.getByText('来源 1')).toBeTruthy()
  })
})
