// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useEffect, type ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  MarkerIssue,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import { AuditPanel } from './AuditPanel'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'

const content: BookBibleDraftEditableContent = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
}

const issue: MarkerIssue = {
  id: 'role-motive',
  dimension: '角色驱动力',
  severity: 'block',
  section: 'roles',
  evidence: '闻潮生仍缺少即时压力',
  description: '明确闻潮生隐瞒潮历的代价',
  suggestion: '补足必须行动的即时压力。',
  anchor: {
    line: 1,
    charStart: 0,
    charEnd: 2,
    matchQuality: 'exact',
  },
}

const markerResult: MarkerResult = {
  issues: [issue],
  runId: 'marker-run',
  generatedAt: '2026-07-14T00:00:00.000Z',
  model: 'test-model',
  provider: 'test-provider',
  promptRef: 'test-prompt',
  markerStatus: 'complete',
}

function makeDraft(overallFeedback = '结构骨架立得住，但角色驱动力和长线回收仍偏薄。'): BookBibleDraftWithDiff {
  const auditReport = {
    passed: false,
    totalScore: 72,
    dimensions: [
      { name: '世界一致性（世界观是否内洽）', score: 82, feedback: '世界规则自洽。' },
      { name: '角色驱动力', score: 68, feedback: '角色仍缺少即时压力。' },
      { name: '长线承载力', score: 55, feedback: '卷间因果需要补齐。' },
    ],
    overallFeedback,
    revisionRelevance: {
      passed: true,
      rationale: '改动集中于上一轮点名问题。',
      diffStats: [{ field: 'roles' as const, added: 31, removed: 12 }],
    },
  }
  return {
    index: 4,
    parentIndex: 3,
    status: 'audited',
    createdAt: '2026-07-14T00:00:00.000Z',
    activeRevision: 3,
    revisions: [
      {
        version: 3,
        label: '角色声口修订',
        content,
        createdAt: '2026-07-14T00:00:00.000Z',
        source: 'manual',
        baseRevision: 2,
        auditReport,
        markerResult,
      },
    ],
    architectOutput: content,
    auditReport,
    diffAgainstParent: [
      { field: 'storyFrame', added: 44, removed: 8 },
      { field: 'roles', added: 31, removed: 12 },
    ],
  }
}

function LoadMarkers({ children }: { children: ReactNode }) {
  const { dispatch } = useMarkerRevision()
  useEffect(() => {
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 4,
      revision: 3,
      markerResult,
      issueStates: { [issue.id]: 'open' },
    })
  }, [dispatch])
  return children
}

function renderPanel(
  presentation: 'full' | 'preview' = 'full',
  overallFeedback?: string,
) {
  return render(
    <MarkerRevisionProvider>
      <LoadMarkers>
        <AuditPanel
          draft={makeDraft(overallFeedback)}
          activeRevision={3}
          running={false}
          runningLabel={null}
          bookId="book-1"
          presentation={presentation}
          workingDiffStats={[{ field: 'roles', added: 31, removed: 12 }]}
          workingHarnessResult={{ passed: false, reason: '改动不足' }}
        />
      </LoadMarkers>
    </MarkerRevisionProvider>,
  )
}

afterEach(cleanup)

describe('AuditPanel integrated mockup parity', () => {
  it('mirrors the v4 audit contract into the final cascade owner', () => {
    const stylesRoot = join(process.cwd(), 'renderer/src/styles')
    const sourceCss = readFileSync(join(stylesRoot, 'p1-additions.css'), 'utf8')
      .replace(/\r\n/g, '\n')
    const engagedCss = readFileSync(join(stylesRoot, 'engaged-cards.css'), 'utf8')
      .replace(/\r\n/g, '\n')
    const sentinel = '/* G3 — AuditPanel integrated v4 visual parity.'
    const sourceStart = sourceCss.indexOf(sentinel)
    const engagedStart = engagedCss.indexOf(sentinel)
    const sourceEnd = sourceCss.indexOf('/* D3 Task 5', sourceStart)
    const engagedEnd = engagedCss.indexOf(
      '/* ═══════════════════════════════════════════════════════════════════\n * UNIQUE SHELL',
      engagedStart,
    )

    expect(sourceStart).toBeGreaterThan(-1)
    expect(engagedStart).toBeGreaterThan(-1)
    expect(sourceCss.slice(sourceStart, sourceEnd).trim()).toBe(
      engagedCss.slice(engagedStart, engagedEnd).trim(),
    )
    expect(engagedCss).toContain('container-type:inline-size')
    expect(engagedCss).toContain('.aw-dim-track::after')
    expect(engagedCss).toContain('.aw-audit-panel.aw-audit-glass>.aw-marker-batch-bar')
    expect(engagedCss).toMatch(
      /\.aw-audit-surface\s*\{[^}]*flex:0 0 auto/,
    )
  })

  it('renders the glass header, parent diff, score rail, dimension tracks, summary, and footer hierarchy', async () => {
    const { container } = renderPanel()

    const panel = container.querySelector('.aw-audit-panel')!
    expect(panel).toHaveClass('aw-audit-glass')
    expect(within(panel as HTMLElement).getByRole('heading', { name: 'Audit' })).toBeInTheDocument()
    expect(within(panel as HTMLElement).getByText('架构师 · 大纲评审')).toBeInTheDocument()
    expect(within(panel as HTMLElement).getByText('第 4 稿 · v3')).toBeInTheDocument()

    const diff = within(panel as HTMLElement).getByRole('region', { name: '与父稿差异' })
    expect(diff).toHaveClass('aw-diff-stats-card')
    expect(within(diff).getByText('与父稿差异 · 第 3 稿')).toBeInTheDocument()
    expect(diff.querySelectorAll('.aw-diff-stats-field')).toHaveLength(2)
    expect(diff.querySelector('.aw-diff-stats-bi-bar')).not.toBeNull()

    const main = panel.querySelector('.aw-audit-main')!
    expect(main.querySelector(':scope > .aw-audit-score-rail')).not.toBeNull()
    expect(main.querySelector(':scope > .aw-audit-dims')).not.toBeNull()
    expect(within(main as HTMLElement).getByText('72')).toHaveClass('aw-audit-score-value')
    expect(within(main as HTMLElement).getByText('/ 100')).toBeInTheDocument()
    expect(within(main as HTMLElement).getByText('需修订')).toBeInTheDocument()

    const roleRow = screen.getByRole('button', { name: /角色驱动力/ })
    expect(roleRow.querySelector('.aw-dim-rail')).not.toBeNull()
    expect(roleRow.querySelector('.aw-dim-track')).not.toBeNull()
    expect(roleRow.querySelector('.aw-dim-fill')).toHaveStyle({ width: '68%' })
    expect(roleRow.querySelector('.aw-dim-score')).toHaveTextContent('68')
    expect(roleRow.querySelector('.aw-dim-issue-count')).toHaveTextContent('1')

    const worldRow = screen.getByRole('button', { name: /世界一致性/ })
    const worldTitle = worldRow.querySelector('.aw-dim-name')
    expect(worldTitle).toHaveTextContent('世界一致性')
    expect(worldTitle).toHaveAttribute('title', '世界观是否内洽')
    expect(worldTitle?.querySelector('.aw-dim-subtitle')).toBeNull()

    expect(panel.querySelector('blockquote.aw-audit-summary')).toHaveTextContent('结构骨架立得住')
    expect(panel.querySelector('.aw-audit-summary-by')).toHaveTextContent('Auditor · 架构师总评')
    expect(panel.querySelector('.aw-audit-foot')).toHaveTextContent('1 项低于 60')
    expect(panel.querySelector('.aw-audit-foot')).toHaveTextContent('Reviewer · v3')
  })

  it('keeps the dimension accordion and compact marker actions wired inside the new hierarchy', async () => {
    const { container } = renderPanel()
    const roleRow = await screen.findByRole('button', { name: /角色驱动力/ })

    fireEvent.click(roleRow)

    expect(roleRow).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelector('.aw-dim-detail')).not.toBeNull()
    expect(screen.getByText('标注 · 1 项')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /明确闻潮生隐瞒潮历的代价/ })).toBeInTheDocument()
  })

  it('keeps preview read-only while retaining the same score and dimension visual skeleton', () => {
    const { container } = renderPanel('preview')

    expect(container.querySelector('.aw-audit-score-rail')).not.toBeNull()
    expect(container.querySelector('.aw-audit-dims')).not.toBeNull()
    expect(container.querySelector('.aw-working-diff')).toBeNull()
    expect(container.querySelector('.aw-marker-section')).toBeNull()
    expect(container.querySelector('.aw-marker-batch-bar')).toBeNull()
  })

  it('keeps long overall feedback compact until the reader asks to expand it', () => {
    const longFeedback = '这是一段需要保留全文的架构师总评。'.repeat(18)
    const { container } = renderPanel('full', longFeedback)
    const summary = container.querySelector('.aw-audit-summary')!
    const copy = summary.querySelector('.aw-audit-summary-copy')!

    expect(summary).toHaveAttribute('data-expanded', 'false')
    expect(copy).toHaveTextContent(longFeedback)

    const toggle = within(summary as HTMLElement).getByRole('button', { name: '展开总评' })
    fireEvent.click(toggle)

    expect(summary).toHaveAttribute('data-expanded', 'true')
    expect(toggle).toHaveAccessibleName('收起总评')
  })

  it('uses the mockup surface hierarchy for editing, marker workshop, and relevance', () => {
    const { container } = renderPanel()

    const working = within(container).getByRole('region', { name: '编辑中改动' })
    expect(within(working).getByText('编辑中改动 · 未保存')).toBeInTheDocument()
    expect(within(working).getByText('改动不足')).toBeInTheDocument()
    expect(working.querySelector('.aw-audit-surface-head')).not.toBeNull()
    expect(working.querySelector('.aw-audit-surface-body')).not.toBeNull()

    const marker = within(container).getByRole('region', { name: '标注工房 — 已完成' })
    expect(within(marker).getByText('标注工房')).toBeInTheDocument()
    expect(within(marker).getByText('待保存')).toBeInTheDocument()
    expect(within(marker).getByText('阻塞 1')).toBeInTheDocument()
    expect(within(marker).getByText('当前正文有未保存改动')).toBeInTheDocument()
    expect(within(marker).queryByRole('button', { name: '刷新' })).toBeNull()

    const relevance = within(container).getByRole('region', { name: '修订针对性' })
    expect(within(relevance).getByText('修订针对性')).toBeInTheDocument()
    expect(within(relevance).getByText('切中')).toBeInTheDocument()
    expect(relevance.querySelector('.aw-audit-surface-head')).not.toBeNull()
    expect(relevance.querySelector('.aw-audit-surface-body')).not.toBeNull()
  })

  it('keeps the batch bar outside the scrolling audit body', async () => {
    const { container } = renderPanel()
    const roleRow = await screen.findByRole('button', { name: /角色驱动力/ })
    fireEvent.click(roleRow)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择此项' }))

    const panel = container.querySelector('.aw-audit-panel')!
    const body = panel.querySelector(':scope > .aw-audit-body')!
    const batch = panel.querySelector(':scope > .aw-marker-batch-bar')
    expect(batch).not.toBeNull()
    expect(body.querySelector('.aw-marker-batch-bar')).toBeNull()
  })
})
