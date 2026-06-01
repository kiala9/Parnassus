// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { AuditCard } from './AuditCard.js'
import { StageMark } from './StageMark.js'
import { ProseLines } from './ProseLines.js'
import { RunProseFlow } from './RunProseFlow.js'
import type { AuditIssue } from '@muses/writing-contracts'

const issue: AuditIssue = { id: 'i', severity: 'block', dimension: 'OOC', description: '断剑来历冲突' }

afterEach(cleanup)

describe('transcript presentational', () => {
  it('AuditCard shows a hazard pill + comment', () => {
    render(<AuditCard issue={issue} />)
    expect(screen.getByText('block')).toBeInTheDocument()
    expect(screen.getByText('断剑来历冲突')).toBeInTheDocument()
  })

  it('StageMark renders agent label + anchor id', () => {
    const { container } = render(<StageMark stage="writing" agent="writer" anchorId="stage-writing-0" />)
    expect(container.querySelector('#stage-writing-0')).toBeTruthy()
    expect(screen.getByText(/writer/)).toBeInTheDocument()
  })

  it('ProseLines renders bare lines with data-line and no bubble class', () => {
    const { container } = render(<ProseLines lines={['第一行', '第二行']} />)
    const rows = container.querySelectorAll('.tx-line')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.getAttribute('data-line')).toBe('1')
    expect(rows[0]!.querySelector('.tx-line-no')).toHaveTextContent('1')
    expect(container.querySelector('.rs-chat-bubble')).toBeNull()
  })

  it('ProseLines marks a flagged line', () => {
    const { container } = render(<ProseLines lines={['a', 'b']} flaggedLines={[2]} />)
    expect(container.querySelectorAll('.tx-line')[1]!.className).toContain('tx-line-flag')
  })

  it('ProseLines renders markdown line markers as formatted content', () => {
    const { container } = render(<ProseLines lines={['## 当前任务', '---', '- HO06', '**重点**推进']} />)
    expect(screen.getByText('当前任务')).toBeInTheDocument()
    expect(screen.queryByText('## 当前任务')).not.toBeInTheDocument()
    expect(container.querySelector('.tx-line-h2')).toBeInTheDocument()
    expect(container.querySelector('.tx-line-plan-section')).toBeInTheDocument()
    expect(container.querySelector('.tx-line-hr')).toBeInTheDocument()
    expect(screen.getByText('HO06')).toBeInTheDocument()
    expect(container.querySelector('.tx-md-bullet')).toHaveTextContent('•')
    expect(screen.queryByText('-')).not.toBeInTheDocument()
    expect(screen.getByText('重点').tagName).toBe('STRONG')
  })

  it('ProseLines renders writer section sentinels as fixed markers, including CHAPTER_END', () => {
    const { container } = render(
      <ProseLines
        lines={[
          '=== CHAPTER_TITLE ===',
          '碎瓦与锈痕',
          '=== CHAPTER_CONTENT ===',
          '正文',
          '=== CHAPTER_END ===',
        ]}
      />,
    )
    expect(container.querySelectorAll('.tx-line-sentinel')).toHaveLength(3)
    expect(screen.getByText('CHAPTER TITLE')).toBeInTheDocument()
    expect(screen.getByText('CHAPTER CONTENT')).toBeInTheDocument()
    expect(screen.getByText('CHAPTER END')).toBeInTheDocument()
    expect(screen.getByText('碎瓦与锈痕').closest('.tx-line')).toHaveClass('tx-line-chapter-title')
    expect(screen.queryByText('=== CHAPTER_END ===')).not.toBeInTheDocument()
  })

  it('ProseLines treats planner hook ledger headings as structured lanes', () => {
    const { container } = render(
      <ProseLines
        lines={[
          '## 本章 hook 账',
          'open:',
          '- [new] 油纸包被挪位 || 说明暗处有人关注',
          '',
          'advance:',
          '- H010 "七号门被动过" → 林秋亲眼看到门锁纹动痕迹',
        ]}
      />,
    )
    expect(screen.getByText('本章 hook 账').closest('.tx-line')).toHaveClass('tx-line-hook-heading')
    expect(screen.getByText('open').closest('.tx-line')).toHaveClass('tx-line-hook-lane', 'tx-hook-lane-open')
    expect(screen.getByText('advance').closest('.tx-line')).toHaveClass('tx-line-hook-lane', 'tx-hook-lane-advance')
    expect(container.querySelectorAll('.tx-md-bullet')).toHaveLength(2)
    expect(container.querySelectorAll('.tx-md-bullet')[0]).toHaveTextContent('•')
  })

  it('RunProseFlow places unlocated comments at the top of the writer content', () => {
    const { container } = render(
      <RunProseFlow
        live={false}
        view={{
          runId: 'r1',
          chapter: 10,
          status: 'running',
          recordingComplete: false,
          totals: { issues: { block: 1, warn: 0, info: 0 } },
          unplacedIssues: [{ issue }],
          stages: [
            {
              stage: 'writing',
              agent: 'writer',
              anchorId: 'stage-writing-0',
              textLines: ['第一行正文', '第二行正文'],
              hasThinking: false,
              thinkingTokens: 0,
              inlineIssues: [],
              meta: {},
              running: false,
            },
          ],
        }}
      />,
    )
    const unplaced = container.querySelector('.tx-unplaced')!
    const prose = container.querySelector('.tx-prose')!
    expect(unplaced.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Bug 5: format adaptation
  it('ProseLines renders reviser section sentinels as markers, not raw === text', () => {
    const { container } = render(
      <ProseLines
        lines={[
          '=== MODE_CONFIRMED ===',
          'auto',
          '=== FIXED_ISSUES ===',
          '- issue-b1: 修了',
          '=== REVISED_CONTENT ===',
          '正文',
          '=== REVISION_END ===',
          '=== NOTES ===',
          '- 备注',
        ]}
      />,
    )
    expect(screen.getByText('MODE CONFIRMED')).toBeInTheDocument()
    expect(screen.getByText('FIXED ISSUES')).toBeInTheDocument()
    expect(screen.getByText('REVISED CONTENT')).toBeInTheDocument()
    expect(screen.getByText('NOTES')).toBeInTheDocument()
    expect(screen.queryByText('=== FIXED_ISSUES ===')).not.toBeInTheDocument()
    // non-chapter sentinels get the muted "section" variant
    expect(container.querySelector('.tx-line-sentinel-section')).toBeInTheDocument()
  })

  it('ProseLines groups the plan frontmatter into a meta panel with rendered threadRefs', () => {
    const { container } = render(
      <ProseLines
        lines={[
          '---',
          'chapter: 11',
          'chapterTag: buildup',
          'threadRefs:',
          '  - H03',
          '  - S004',
          '---',
          '## 当前任务',
        ]}
      />,
    )
    // all 7 frontmatter lines (delimiters + body) are grouped into the panel
    expect(container.querySelectorAll('.tx-line-plan-meta')).toHaveLength(7)
    // indented threadRefs render as bullets, not raw "  - H03"
    expect(screen.getByText('H03')).toBeInTheDocument()
    expect(screen.queryByText('- H03')).not.toBeInTheDocument()
    // content after the frontmatter is NOT swallowed into the meta panel
    expect(screen.getByText('当前任务').closest('.tx-line')).not.toHaveClass('tx-line-plan-meta')
  })

  it('StageMark gives the reviser its own tone, distinct from the writer', () => {
    const { container } = render(
      <StageMark stage="revising" agent="reviser" anchorId="stage-revising-0" />,
    )
    expect(container.querySelector('.tx-tone-reviser')).toBeInTheDocument()
    expect(container.querySelector('.tx-tone-writer')).toBeNull()
  })
})
