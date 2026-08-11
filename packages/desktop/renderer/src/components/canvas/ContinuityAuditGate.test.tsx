// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ContinuityAuditGate } from './ContinuityAuditGate'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const PENDING_REVIEW_NO_ACCEPTANCES = {
  issues: [
    {
      id: 'iss-1',
      severity: 'block',
      kind: 'consistency',
      title: 'Character alive contradiction',
      description: 'Character was dead in chapter 3 but alive in chapter 5.',
      evidence: [
        { chapter: 3, quote: 'died', source: 'chapter' },
        { chapter: 5, quote: 'alive again', source: 'chapter' },
      ],
      suggestedAction: 'Fix it'
    },
    {
      id: 'iss-2',
      severity: 'warn',
      kind: 'theme',
      title: 'Theme divergence',
      description: 'Theme deviates slightly.',
      evidence: [],
      suggestedAction: 'Align'
    },
    {
      id: 'iss-3',
      severity: 'info',
      kind: 'suggestion',
      title: 'Better transitions',
      description: 'Add more transition sentences.',
      evidence: [],
      suggestedAction: 'Smooth out'
    }
  ],
  acceptances: [],
  chapterRange: { from: 3, to: 5 }
}

const PENDING_REVIEW_WITH_ACCEPTANCES = {
  issues: [
    {
      id: 'iss-1',
      severity: 'block',
      kind: 'consistency',
      title: 'Character alive contradiction',
      description: 'Character was dead in chapter 3 but alive in chapter 5.',
      evidence: [
        { chapter: 3, quote: 'died', source: 'chapter' },
        { chapter: 5, quote: 'alive again', source: 'chapter' },
      ],
      suggestedAction: 'Fix it'
    },
    {
      id: 'iss-2',
      severity: 'warn',
      kind: 'theme',
      title: 'Theme divergence',
      description: 'Theme deviates slightly.',
      evidence: [],
      suggestedAction: 'Align'
    }
  ],
  acceptances: [
    {
      issueId: 'iss-1',
      decision: 'accepted',
      acceptedAtChapter: 5,
      createdAt: '2026-06-06T00:00:00.000Z'
    },
    {
      issueId: 'iss-2',
      decision: 'accepted',
      acceptedAtChapter: 5,
      createdAt: '2026-06-06T00:00:00.000Z'
    }
  ],
  chapterRange: { from: 3, to: 5 }
}

const FAILURE_PENDING = {
  failureClass: 'timeout',
  reason: 'Request timed out after 30s',
  chapterRange: { from: 3, to: 5 }
}

const LENGTH_FAIL = {
  coverage: 'AVAILABLE' as const,
  contract: {
    target: 2500,
    minAcceptable: 2125,
    metric: 'CJK_CONTENT_CHARS' as const,
    includePunctuation: false,
    countingPolicyVersion: 'cjk-content-chars-v1',
  },
  actualCount: 2071,
  subjectHash: 'short-draft',
  valid: false as const,
  violation: { code: 'LENGTH_FAIL' as const, evidenceSpans: [], overridePolicy: 'NEVER' as const },
}

const expectNoStatusGlyphs = (element: Element) => {
  expect(element).not.toHaveTextContent(/[✓✗]/)
  expect(element.querySelector('svg')).toBeInTheDocument()
}

describe('ContinuityAuditGate', () => {
  let mockResolveGate: any

  beforeEach(() => {
    mockResolveGate = vi.fn().mockResolvedValue(undefined)
    ;(window as any).muses = {
      continuityAudit: {
        resolveGate: mockResolveGate
      }
    }
  })

  it('renders block, warn and info issues correctly', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />
    )

    expect(screen.getByText('Character alive contradiction')).toBeInTheDocument()
    expect(screen.getByText('Theme divergence')).toBeInTheDocument()
    expect(screen.getByText('Better transitions')).toBeInTheDocument()
    expect(screen.getByText('上次审计：第 2 章')).toBeInTheDocument()
    const blockedStatus = screen.getByText(/未通过 · 剩 2 风险未确认/).closest('.cag-status-badge')
    expect(blockedStatus).toBeInTheDocument()
    expectNoStatusGlyphs(blockedStatus!)
  })

  it('does not auto-approve (and renders no 继续 button) while blocking issues remain', async () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />
    )

    expect(screen.queryByRole('button', { name: '继续' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('逐条处理上方风险后闸门自动放行')).toBeInTheDocument())
    expect(mockResolveGate).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'approve' }))
  })

  it('auto-approves once all block and warn issues are accepted', async () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_WITH_ACCEPTANCES}
      />
    )

    expect(screen.queryByRole('button', { name: '继续' })).not.toBeInTheDocument()
    const passStatus = screen.getByText(/通过 · 风险已确认/).closest('.cag-status-badge')
    expect(passStatus).toBeInTheDocument()
    expectNoStatusGlyphs(passStatus!)
    await waitFor(() =>
      expect(mockResolveGate).toHaveBeenCalledWith(
        expect.objectContaining({ runId: 'run-123', chapter: 5, action: 'approve' }),
      ),
    )
    expect(mockResolveGate.mock.calls.filter((c: any[]) => c[0]?.action === 'approve')).toHaveLength(1)
  })

  it('does not auto-approve an accepted continuity review while LENGTH_FAIL is current', async () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_WITH_ACCEPTANCES}
        lengthValidation={LENGTH_FAIL}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'LENGTH_FAIL当前 2071 · 最低 2125 · cjk-content-chars-v1',
    )
    expect(screen.getByText(/LENGTH_FAIL 需先通过 Revise 或回退修复/)).toBeInTheDocument()
    await waitFor(() => expect(mockResolveGate).not.toHaveBeenCalled())
  })

  it('keeps retry but removes skip-once from a failed continuity gate under LENGTH_FAIL', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={FAILURE_PENDING}
        lengthValidation={LENGTH_FAIL}
      />,
    )

    expect(screen.getByRole('button', { name: '重试审计' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /本次跳过/ })).not.toBeInTheDocument()
  })

  it('calls resolveGate with accept-issue and optional note when accept clicked', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />
    )

    // Note inputs (block + warn issues each have one; target the first = block)
    const noteInput = screen.getAllByPlaceholderText('添加批注/裁决说明 (可选)...')[0]!
    fireEvent.change(noteInput, { target: { value: 'Accept this risk for now' } })

    const acceptButtons = screen.getAllByRole('button', { name: '接受风险' })
    fireEvent.click(acceptButtons[0]!) // Accept the block issue

    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'accept-issue',
      issueId: 'iss-1',
      note: 'Accept this risk for now'
    })
  })

  it('calls resolveGate with revoke-issue when an accepted issue is un-accepted (Q2)', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_WITH_ACCEPTANCES}
      />
    )

    const revokeButtons = screen.getAllByRole('button', { name: '撤销' })
    fireEvent.click(revokeButtons[0]!) // un-accept the first (block) issue

    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'revoke-issue',
      issueId: 'iss-1'
    })
  })

  it('calls resolveGate with accept-all-warn when bulk accept warns clicked', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />
    )

    const bulkAcceptBtn = screen.getByRole('button', { name: '全部接受' })
    fireEvent.click(bulkAcceptBtn)

    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'accept-all-warn'
    })
  })

  it('delegates a block issue to reviser via IPC', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_decisions"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />,
    )

    fireEvent.click(screen.getAllByRole('button', { name: '交给 reviser 改' })[0]!)

    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'delegate-to-reviser',
      issueId: 'iss-1',
    })
  })

  it('renders delegated rows without accept-risk controls and supports revoke-delegation', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_decisions"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
        delegatedContinuityIssueIds={['iss-1']}
      />,
    )

    expect(screen.getByText('✎ 已交给 reviser')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '接受风险' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: '交给 reviser 改' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '撤回' }))
    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'revoke-delegation',
      issueId: 'iss-1',
    })
  })

  // 遗老 incident guard: evidence anchored entirely upstream (truth/summary/
  // earlier chapters) cannot be fixed by revising this chapter — the delegate
  // button renders disabled with an explanation instead of burning rounds.
  it('disables delegation when all evidence is upstream of the current chapter', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={31}
        phase="awaiting_decisions"
        pending={{
          issues: [{
            id: 'iss-up',
            severity: 'block',
            kind: 'direct_contradiction',
            title: '遗老结局状态直接冲突',
            description: '摘要与真相切片冲突',
            evidence: [
              { chapter: 30, quote: '遗老 逃出 塔基暗梯', source: 'truth' },
              { chapter: 21, quote: '遗老被碾碎', source: 'summary' },
            ],
            suggestedAction: '核实遗老结局',
          }],
          acceptances: [],
          chapterRange: { from: 22, to: 31 },
        }}
      />,
    )

    const btn = screen.getByRole('button', { name: '本章改不动' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('title', expect.stringContaining('证据全部来自上游'))
    expect(screen.queryByRole('button', { name: '交给 reviser 改' })).not.toBeInTheDocument()
    // Accept-with-note stays available as the intended path.
    expect(screen.getByRole('button', { name: '接受风险' })).toBeInTheDocument()
  })

  it('does not render delegate controls on info issues', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_decisions"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
      />,
    )

    expect(screen.queryAllByRole('button', { name: '交给 reviser 改' })).toHaveLength(2)
    expect(screen.queryByText('Better transitions')?.closest('.cag-issue-card')).not.toHaveClass(
      'cag-issue-delegated',
    )
  })

  it('hides accept-all-warn when warns are delegated and excludes delegated from header count', () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_decisions"
        pending={PENDING_REVIEW_NO_ACCEPTANCES}
        delegatedContinuityIssueIds={['iss-2']}
      />,
    )

    expect(screen.queryByRole('button', { name: '全部接受' })).not.toBeInTheDocument()
    expect(screen.getByText(/未通过 · 剩 1 风险未确认/)).toBeInTheDocument()
  })

  it('shows a handed-to-reviser resting state (neutral header, no dead 继续) when all blocking issues are delegated', () => {
    const { container } = render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_decisions"
        pending={{
          issues: [
            {
              id: 'iss-1',
              severity: 'warn',
              kind: 'theme',
              title: 'Theme divergence',
              description: 'Theme deviates slightly.',
              evidence: [],
              suggestedAction: 'Align',
            },
          ],
          acceptances: [],
          chapterRange: { from: 3, to: 5 },
        }}
        delegatedContinuityIssueIds={['iss-1']}
      />,
    )

    // Neutral "已交给 reviser" resting header — not the alarming 未通过 / 风险未确认.
    expect(container.querySelector('.cag-status-delegated')).toBeInTheDocument()
    expect(screen.queryByText(/风险未确认/)).not.toBeInTheDocument()
    expect(screen.queryByText(/未通过 · 待 reviser 处理/)).not.toBeInTheDocument()
    // The dead 继续 button is gone; a hint points to the revise gate below.
    expect(screen.queryByRole('button', { name: '继续' })).not.toBeInTheDocument()
    expect(screen.getByText(/在下方运行 Revise/)).toBeInTheDocument()
  })

  it('renders failure state and handles retry / skip actions', async () => {
    render(
      <ContinuityAuditGate
        runId="run-123"
        chapter={5}
        phase="awaiting_continuity_acceptance"
        pending={FAILURE_PENDING}
      />
    )

    const failedStatus = screen.getByText(/运行异常/).closest('.cag-status-badge')
    expect(failedStatus).toBeInTheDocument()
    expectNoStatusGlyphs(failedStatus!)
    expect(screen.getByText(/连续性审计运行失败/)).toBeInTheDocument()
    expect(screen.getByText('Request timed out after 30s')).toBeInTheDocument()

    // Retry
    const retryBtn = screen.getByRole('button', { name: '重试审计' })
    fireEvent.click(retryBtn)
    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'retry'
    })

    // Skip once - first click opens input
    const skipBtn = screen.getByRole('button', { name: '接受风险·本次跳过' })
    fireEvent.click(skipBtn)

    // Skip input is displayed
    const skipInput = screen.getByLabelText('跳过原因 (必填):') as HTMLInputElement
    expect(skipInput).toBeInTheDocument()

    // Confirm button is disabled because reason is empty
    const confirmSkipBtn = screen.getByRole('button', { name: '确认跳过本次审计' })
    expect(confirmSkipBtn).toBeDisabled()

    // Fill reason
    fireEvent.change(skipInput, { target: { value: 'API is down' } })
    expect(confirmSkipBtn).toBeEnabled()

    // Click confirm
    fireEvent.click(confirmSkipBtn)
    expect(mockResolveGate).toHaveBeenCalledWith({
      runId: 'run-123',
      chapter: 5,
      action: 'skip-once',
      reason: 'API is down'
    })
  })
})
