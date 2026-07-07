// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { RunArchiveEvent, RunMeta } from '@muses/writing-contracts'
import { reduceBoardsView } from './boards-view'
import { ReviewBoard } from './ReviewBoard'

afterEach(cleanup)

const META: RunMeta = {
  runId: 'r1', chapter: 21, bookId: 'b1', startedAt: 0,
  status: 'running', recordingComplete: true,
}

const ev = {
  attemptCommitted(seq: number, attemptId: string, revision: string, over: Record<string, unknown> = {}): RunArchiveEvent {
    return {
      type: 'draft-attempt', t: seq, runId: 'r1', chapter: 21, attemptId, seq,
      agent: 'writer', stage: 'writing', status: 'committed', revision, issueIds: [], ...over,
    } as RunArchiveEvent
  },
}

const stage = (t: number, s: string, agent: string): RunArchiveEvent =>
  ({ type: 'stage-entered', t, stage: s, agent } as RunArchiveEvent)
const stageExited = (t: number, s: string): RunArchiveEvent =>
  ({ type: 'stage-exited', t, stage: s } as RunArchiveEvent)
const delta = (t: number, s: string, agent: string, kind: 'text' | 'thinking', text: string): RunArchiveEvent =>
  ({ type: 'delta', t, stage: s, agent, kind, text } as RunArchiveEvent)

const auditReport = (
  t: number,
  issues: Array<{ id: string; severity: 'block' | 'warn' | 'info'; description: string; anchor?: { line: number } }>,
): RunArchiveEvent => ({
  type: 'audit-report',
  t,
  report: {
    reportId: `a${t}`,
    generatedAt: '',
    chapter: 21,
    passed: false,
    issues: issues.map((i) => ({
      ...i,
      dimension: '连续性',
      ...(i.anchor ? { anchor: { matchQuality: 'exact' as const, line: i.anchor.line, charStart: 0, charEnd: 1 } } : {}),
    })),
    summary: '',
    generatedBy: {
      agent: { name: 'auditor', version: '1' },
      promptRef: { agent: 'auditor', version: '1', language: 'zh', domain: 'webnovel' },
      model: 'm',
      provider: 'p',
    },
  },
} as RunArchiveEvent)

function buildReviewView(): ReturnType<typeof reduceBoardsView> {
  return reduceBoardsView([
    ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
    auditReport(1, [
      { id: 'i1', severity: 'warn', description: '锚点问题一', anchor: { line: 3 } },
      { id: 'i2', severity: 'block', description: '锚点问题二', anchor: { line: 7 } },
      { id: 'i3', severity: 'info', description: '无锚点问题' },
    ]),
    ev.attemptCommitted(2, 'attempt-000002', 'sha256:b', {
      agent: 'reviser', stage: 'revising', parentAttemptId: 'attempt-000001',
    }),
    auditReport(3, [{ id: 'i4', severity: 'warn', description: '新稿问题', anchor: { line: 2 } }]),
    stage(4, 'extracting', 'extractor'),
    delta(5, 'extracting', 'extractor', 'thinking', 'AAAAA'),
    stage(6, 'reconciling', 'reconciler'),
    delta(7, 'reconciling', 'reconciler', 'thinking', 'BBBB'),
    stage(8, 'auditing', 'auditor-consistency'),
    delta(9, 'auditing', 'auditor-consistency', 'thinking', 'CCCCC'),
  ], META)
}

/** TBO Ship5 T3: 审核历史 folds closed by default — non-current rounds only
 *  render after opening the fold. */
function openHistory(): void {
  const btn = screen.queryByRole('button', { name: /审核历史/ })
  if (btn) fireEvent.click(btn)
}

describe('ReviewBoard', () => {
  it('shows plain 审核 label for legacy audits without againstAttemptId', () => {
    const view = reduceBoardsView([
      stage(0, 'writing', 'writer'),
      delta(1, 'writing', 'writer', 'text', '文'),
      stageExited(2, 'writing'),
      auditReport(3, [{ id: 'i1', severity: 'warn', description: 'legacy issue', anchor: { line: 1 } }]),
    ], META)

    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    expect(screen.getByText('第 1 轮审核')).toBeInTheDocument()
    expect(screen.queryByText(/旧档/)).not.toBeInTheDocument()
    expect(screen.queryByText('已过期')).not.toBeInTheDocument()
  })

  // Component 5 v4: extraction runs as a background chain (off the audit
  // cadence), so extraction-stage chips live in their own 后台抽取 strip and
  // the audit stream groups per audit pass (ch27 feedback 2026-06-12: the
  // extractor-led grouping dumped every audit card into one giant 第 1 轮).
  it('separates extraction chips into the background strip; audits group per pass', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      stage(1, 'extracting', 'extractor'),
      delta(2, 'extracting', 'extractor', 'thinking', 'AA'),
      auditReport(3, [{ id: 'i1', severity: 'warn', description: '第一轮问题', anchor: { line: 3 } }]),
      stage(4, 'extracting', 'extractor'),
      delta(5, 'extracting', 'extractor', 'thinking', 'BB'),
      auditReport(6, [{ id: 'i2', severity: 'warn', description: '第二轮问题', anchor: { line: 5 } }]),
    ], META)

    const { container } = render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    // extraction chips are NOT interleaved with audit cards anymore; TBO
    // Ship5 T4: they fold behind a one-line strip
    const strip = container.querySelector('.tx-review-extraction')
    expect(strip).not.toBeNull()
    const stripHead = screen.getByRole('button', { name: /事实抽取/ })
    // no stage-exited in this view → the chain reads as still running
    expect(stripHead.textContent).toMatch(/进行中 · 2 段/)
    fireEvent.click(stripHead)
    expect(strip!.querySelectorAll('.tx-review-stage')).toHaveLength(2)
    // each audit pass is its own numbered group
    expect(screen.getByText('第 1 轮审核')).toBeInTheDocument()
    expect(screen.getByText('第 2 轮审核')).toBeInTheDocument()
    expect(screen.getAllByText(/审核 · 对稿1/)).toHaveLength(2)
  })

  it('groups each auditor pass (block + report) into its own round', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      stage(1, 'auditing', 'auditor'),
      delta(2, 'auditing', 'auditor', 'thinking', 'AA'),
      auditReport(3, [{ id: 'i1', severity: 'warn', description: '第一轮问题', anchor: { line: 3 } }]),
      stage(4, 'auditing', 'auditor'),
      delta(5, 'auditing', 'auditor', 'thinking', 'BB'),
      auditReport(6, [{ id: 'i2', severity: 'warn', description: '第二轮问题', anchor: { line: 5 } }]),
    ], META)

    const { container } = render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    const groups = [...container.querySelectorAll('.tx-review-round')]
    expect(groups).toHaveLength(2)
    expect(groups[0]!.textContent).toContain('第 1 轮审核')
    expect(groups[0]!.textContent).toContain('第一轮问题')
    expect(groups[0]!.textContent).not.toContain('第二轮问题')
    expect(groups[1]!.textContent).toContain('第 2 轮审核')
    expect(groups[1]!.textContent).toContain('第二轮问题')
  })

  // boss bug 2026-07-02: round 1 audit died on a rate-limited provider (no
  // report), the retry pass opened「第 2 轮审核」— a failed pass must not
  // consume a round number.
  it('folds a failed auditor pass (no report) into the retry round instead of numbering it', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      stage(1, 'auditing', 'auditor'),
      delta(2, 'auditing', 'auditor', 'thinking', 'AA'),
      // provider error → run staged; retry re-enters auditing
      stage(5, 'auditing', 'auditor'),
      delta(6, 'auditing', 'auditor', 'thinking', 'BB'),
      auditReport(7, [{ id: 'i1', severity: 'warn', description: '重试后问题', anchor: { line: 3 } }]),
    ], META)

    const { container } = render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    const groups = [...container.querySelectorAll('.tx-review-round')]
    expect(groups).toHaveLength(1)
    expect(groups[0]!.textContent).toContain('第 1 轮审核')
    expect(screen.queryByText('第 2 轮审核')).not.toBeInTheDocument()
  })

  it('stamps audit cards with 对稿N and stale tag on superseded head', () => {
    const view = buildReviewView()
    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    expect(screen.getByText(/审核 · 对稿1/)).toBeInTheDocument()
    expect(screen.getByText('已过期')).toBeInTheDocument()
    expect(document.querySelector('.tx-audit-report.is-stale')).toBeInTheDocument()

    expect(screen.getByText(/审核 · 对稿2/)).toBeInTheDocument()
    expect(screen.queryAllByText('已过期')).toHaveLength(1)
  })

  it('renders issue severity, description, and anchor line', () => {
    const view = buildReviewView()
    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    expect(screen.getByText('锚点问题一')).toBeInTheDocument()
    expect(screen.getByText('L3')).toBeInTheDocument()
    expect(screen.getByText('锚点问题二')).toBeInTheDocument()
    expect(screen.getByText('L7')).toBeInTheDocument()
    expect(screen.getByText('无锚点问题')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '跳正文' })).toHaveLength(3)
  })

  // TBO Ship1 B2: computeAnchor miss (matchQuality 'none') surfaces as a
  // low-confidence badge; located issues (exact/fuzzy) never show it.
  it('shows 证据未锚定 badge only when the issue anchor matchQuality is none', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      {
        ...auditReport(1, [{ id: 'i1', severity: 'warn', description: '定位到的问题', anchor: { line: 3 } }]),
      },
    ], META)
    const audit = view.review.audits[0]!
    ;(audit.report.issues as unknown as Array<Record<string, unknown>>).push({
      id: 'i-none',
      severity: 'warn',
      dimension: '连续性',
      description: '证据意译的问题',
      anchor: { matchQuality: 'none' },
    })

    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    const badges = screen.getAllByText('证据未锚定')
    expect(badges).toHaveLength(1)
    expect(badges[0]!.className).toContain('card-badge--neutral')
    expect(screen.getByText('证据意译的问题')).toBeInTheDocument()
  })

  it('renders extractor/reconciler stage chips with thinking tokens', () => {
    const view = buildReviewView()
    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()
    // TBO Ship5 T4: extraction chips sit behind the one-line strip
    fireEvent.click(screen.getByRole('button', { name: /事实抽取/ }))

    expect(screen.getByText('extractor')).toBeInTheDocument()
    expect(screen.getByText('reconciler')).toBeInTheDocument()
    expect(screen.getAllByText(/思考 · \d+ tok/)).toHaveLength(3)
  })

  it('renders continuity sidecar chip with gate hint', () => {
    const view = buildReviewView()
    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    expect(screen.getByText('auditor-consistency')).toBeInTheDocument()
    expect(screen.getByText('结果见连续性闸门')).toBeInTheDocument()
  })

  it('shows 本轮无任何评论 when an audit report has zero issues', () => {
    const view = reduceBoardsView([
      ev.attemptCommitted(0, 'attempt-000001', 'sha256:a'),
      stage(1, 'extracting', 'extractor'),
      auditReport(2, []),
    ], META)

    render(<ReviewBoard view={view} onJumpToProse={vi.fn()} />)
    openHistory()

    expect(screen.getByText('本轮无任何评论')).toBeInTheDocument()
    expect(document.querySelector('.tx-review-issues')).not.toBeInTheDocument()
  })
})
