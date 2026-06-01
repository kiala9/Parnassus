// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { AuditCard } from './AuditCard.js'
import { StageMark } from './StageMark.js'
import { ProseLines } from './ProseLines.js'
import { RunProseFlow } from './RunProseFlow.js'
import { PlanCards, PlanSkeleton } from './PlanCards.js'
import { parsePlanMemo } from './plan-memo.js'
import type { RunView, StageView } from './run-view.js'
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

  // Plan cards: planner memo → structured cards
  const MINI_MEMO = [
    '---',
    'chapter: 15',
    'goal: 林秋试探赵四',
    'chapterTag: buildup',
    'threadRefs:',
    '  - H004',
    '---',
    '',
    '## 当前任务',
    '林秋主动接触赵四。',
    '',
    '## 本章 hook 账',
    'advance:',
    '- H004 "赵四的监视" → 定性为监视者（planted → pressured）',
    '',
    '## 不要做',
    '1. 不要揭露赵四背景（留悬念）。',
  ].join('\n')

  const plannerStage = (running: boolean, lines: string[]): StageView => ({
    stage: 'planning',
    agent: 'planner',
    anchorId: 'stage-planning-0',
    textLines: lines,
    hasThinking: false,
    thinkingTokens: 0,
    inlineIssues: [],
    meta: {},
    running,
  })

  const wrapView = (stage: StageView): RunView => ({
    runId: 'r',
    chapter: 15,
    status: 'completed',
    recordingComplete: true,
    stages: [stage],
    totals: { issues: { block: 0, warn: 0, info: 0 } },
    unplacedIssues: [],
  })

  it('PlanCards renders goal, tags, thread chips, hook badge and guardrail', () => {
    const plan = parsePlanMemo(MINI_MEMO)!
    render(<PlanCards plan={plan} />)
    expect(screen.getByText('林秋试探赵四')).toBeInTheDocument()
    expect(screen.getByText('buildup')).toBeInTheDocument()
    // H004 appears both as a thread-ref chip and as the hook id
    expect(screen.getAllByText('H004').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('pressured')).toBeInTheDocument()
    expect(screen.getByText(/不要揭露赵四背景/)).toBeInTheDocument()
  })

  it('PlanSkeleton renders a busy placeholder', () => {
    const { container } = render(<PlanSkeleton />)
    expect(container.querySelector('.tx-plan-skeleton')).toBeTruthy()
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
  })

  it('RunProseFlow renders plan cards for a completed planner stage', () => {
    render(<RunProseFlow view={wrapView(plannerStage(false, MINI_MEMO.split('\n')))} live={false} />)
    expect(screen.getByText('Chapter Plan')).toBeInTheDocument()
    expect(screen.getByText('林秋试探赵四')).toBeInTheDocument()
  })

  it('RunProseFlow shows the skeleton while the planner stage is the running tail', () => {
    const { container } = render(
      <RunProseFlow view={wrapView(plannerStage(true, MINI_MEMO.split('\n')))} live />,
    )
    expect(container.querySelector('.tx-plan-skeleton')).toBeTruthy()
    expect(screen.queryByText('Chapter Plan')).not.toBeInTheDocument()
  })

  // Regression: live runs never emit stage-exited, so the planner stage stays
  // running:true for the whole run. Once a later stage exists the planner is no
  // longer the tail and must render cards (not stay stuck on the skeleton).
  it('RunProseFlow renders plan cards for a running planner that is no longer the tail', () => {
    const writer: StageView = {
      stage: 'writing',
      agent: 'writer',
      anchorId: 'stage-writing-1',
      textLines: ['正文第一行'],
      hasThinking: false,
      thinkingTokens: 0,
      inlineIssues: [],
      meta: {},
      running: true,
    }
    const view: RunView = {
      runId: 'r',
      chapter: 15,
      status: 'running',
      recordingComplete: true,
      stages: [plannerStage(true, MINI_MEMO.split('\n')), writer],
      totals: { issues: { block: 0, warn: 0, info: 0 } },
      unplacedIssues: [],
    }
    const { container } = render(<RunProseFlow view={view} live />)
    expect(container.querySelector('.tx-plan-skeleton')).toBeNull()
    expect(screen.getByText('Chapter Plan')).toBeInTheDocument()
    expect(screen.getByText('林秋试探赵四')).toBeInTheDocument()
  })

  it('RunProseFlow falls back to ProseLines when a planner memo is malformed', () => {
    const { container } = render(
      <RunProseFlow view={wrapView(plannerStage(false, ['没有 frontmatter 的乱码', '第二行']))} live={false} />,
    )
    expect(container.querySelector('.tx-prose')).toBeTruthy()
    expect(container.querySelector('.tx-plan')).toBeNull()
    expect(container.querySelector('[data-line="1"]')).toBeTruthy()
  })
})
