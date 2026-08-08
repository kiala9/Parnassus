// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ReviseGate } from './ReviseGate'
import { __resetGateDraftStore } from '../../hooks/use-gate-draft'

beforeEach(() => __resetGateDraftStore())

/** Gate controls stay disabled until async disk hydration completes. */
async function waitForReviseGateHydrated(): Promise<void> {
  const boxes = screen.queryAllByRole('checkbox')
  if (boxes.length > 0) {
    await waitFor(() => expect(boxes[0]).not.toBeDisabled())
    return
  }
  await waitFor(() => expect(screen.getByRole('button', { name: '接受现稿' })).not.toBeDisabled())
}

afterEach(() => {
  cleanup()
})

const SAMPLE_REPORT = {
  totalIssues: 3,
  passed: false,
  overallScore: 78,
  severityCounts: { block: 1, warn: 1, info: 1 },
  moduleResults: [
    { module: 'pacing', passed: false, issueCount: 2, topIssues: ['节奏过快', '场景跳跃'] },
    { module: 'voice', passed: true, issueCount: 0, topIssues: [] },
  ],
}

const PASSING_REPORT = {
  totalIssues: 2,
  passed: true,
  overallScore: 92,
  severityCounts: { block: 0, warn: 1, info: 1 },
  moduleResults: [
    { module: 'voice', passed: true, issueCount: 0, topIssues: [] },
  ],
}

describe('ReviseGate', () => {
  it('renders the audit summary with total issue count', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText(/共 3 个 issue/)).toBeInTheDocument()
  })

  it('renders module results with passed/failed indicators', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText('pacing')).toBeInTheDocument()
    expect(screen.getByText('voice')).toBeInTheDocument()
  })

  it('renders the new button label 接受现稿 (NOT 跳过)', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText('接受现稿')).toBeInTheDocument()
    expect(screen.queryByText('跳过')).not.toBeInTheDocument()
  })

  it('renders the 运行 Revise button', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText('运行 Revise')).toBeInTheDocument()
  })

  it('omits accept when the gate does not advertise skip', () => {
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        availableActions={['run', 'revert', 'revert-best']}
        onResolve={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: '接受现稿' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '运行 Revise' })).toBeInTheDocument()
  })

  it('calls onResolve with "skip" when 接受现稿 is clicked', async () => {
    const onResolve = vi.fn()
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={onResolve} />)
    await waitForReviseGateHydrated()
    fireEvent.click(screen.getByText('接受现稿'))
    expect(onResolve).toHaveBeenCalledWith('skip')
  })

  it('calls onResolve with "run" when 运行 Revise is clicked', async () => {
    const onResolve = vi.fn()
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={onResolve} />)
    await waitForReviseGateHydrated()
    fireEvent.click(screen.getByText('运行 Revise'))
    expect(onResolve).toHaveBeenCalledWith('run', undefined)
  })

  it('renders but disables actions while the background small-CA check is pending', async () => {
    const onResolve = vi.fn()
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        reviseIssues={[{
          id: 'a',
          severity: 'block',
          dimension: 'pacing',
          description: 'issue a',
        }]}
        {...({ smallCa: { status: 'pending', conflicts: 0 } } as any)}
        onResolve={onResolve}
      />,
    )
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeDisabled())

    expect(screen.getByText('等待小CA完成…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '接受现稿' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '运行 Revise' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '运行 Revise' }))
    expect(onResolve).not.toHaveBeenCalled()
  })

  it('renders a link back to Writer comments when audit issues exist', () => {
    const onOpenComments = vi.fn()
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        onResolve={() => {}}
        onOpenComments={onOpenComments}
      />,
    )
    const link = screen.getByRole('link', { name: '查看 Writer 输出评论' })
    expect(link).toHaveAttribute('href', '#stage-writing')
    fireEvent.click(link)
    expect(onOpenComments).toHaveBeenCalledTimes(1)
  })

  // revise-loop v2: verdict clarity + revert
  it('shows a ✓ 通过 verdict when the audit passed (no 硬伤)', () => {
    render(<ReviseGate runId="run-test" auditReport={PASSING_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText(/✓ 通过/)).toBeInTheDocument()
  })

  it('shows ✗ 未通过 + 硬伤数 when the audit failed', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.getByText(/✗ 未通过 · 1 硬伤/)).toBeInTheDocument()
  })

  it('does NOT offer 回到上一稿 when there is no previous round', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.queryByText('回到上一稿')).not.toBeInTheDocument()
  })

  it('offers 回到上一稿 + a degraded-trend note when a previous round was better', () => {
    const withPrev = { ...SAMPLE_REPORT, prev: { overallScore: 90, blockCount: 0 } }
    render(<ReviseGate runId="run-test" auditReport={withPrev as any} onResolve={() => {}} />)
    expect(screen.getByText('回到上一稿')).toBeInTheDocument()
    // block 0 → 1 (and 90 → 78) ⇒ flagged as "改稿后审稿变差"
    expect(screen.getByText(/改稿后审稿变差/)).toBeInTheDocument()
  })

  it('calls onResolve with "revert" when 回到上一稿 is clicked', async () => {
    const onResolve = vi.fn()
    const withPrev = { ...SAMPLE_REPORT, prev: { overallScore: 90, blockCount: 0 } }
    render(<ReviseGate runId="run-test" auditReport={withPrev as any} onResolve={onResolve} />)
    await waitForReviseGateHydrated()
    fireEvent.click(screen.getByText('回到上一稿'))
    expect(onResolve).toHaveBeenCalledWith('revert')
  })

  it('does NOT offer 回到最优稿 when there is no better earlier round', () => {
    render(<ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />)
    expect(screen.queryByText(/回到最优稿/)).not.toBeInTheDocument()
  })

  it('disables 接受现稿 and shows hint when continuity is not settled', () => {
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        continuitySettled={false}
        onResolve={() => {}}
      />,
    )
    const acceptBtn = screen.getByRole('button', { name: '接受现稿' })
    expect(acceptBtn).toBeDisabled()
    expect(screen.getByText('请先处理上方连贯性')).toBeInTheDocument()
  })

  it('shows a waiting-for-continuity hint when the continuity audit has not returned yet', () => {
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        continuitySettled={false}
        continuityGatePending={false}
        onResolve={() => {}}
      />,
    )
    const hint = screen.getByText('等待连续性审计返回…')
    expect(hint).toBeInTheDocument()
    expect(hint.className).toMatch(/is-waiting/) // passive → grey
    expect(screen.queryByText('请先处理上方连贯性')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '接受现稿' })).toBeDisabled()
  })

  it('keeps the handle-continuity hint when a continuity gate is pending above', () => {
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        continuitySettled={false}
        continuityGatePending={true}
        onResolve={() => {}}
      />,
    )
    const hint = screen.getByText('请先处理上方连贯性')
    expect(hint).toBeInTheDocument()
    expect(hint.className).toMatch(/is-action/) // actionable → orange
    expect(screen.queryByText(/等待连续性审计返回/)).not.toBeInTheDocument()
  })

  it('enables 接受现稿 when continuity is settled (default)', async () => {
    const onResolve = vi.fn()
    render(
      <ReviseGate
        runId="run-test"
        auditReport={SAMPLE_REPORT as any}
        continuitySettled={true}
        onResolve={onResolve}
      />,
    )
    await waitForReviseGateHydrated()
    const acceptBtn = screen.getByRole('button', { name: '接受现稿' })
    expect(acceptBtn).not.toBeDisabled()
    expect(screen.queryByText('请先处理上方连贯性')).not.toBeInTheDocument()
    fireEvent.click(acceptBtn)
    expect(onResolve).toHaveBeenCalledWith('skip')
  })

  describe('issue picker (P7-3 B4)', () => {
    const makeIssue = (id: string, severity: 'block' | 'warn' | 'info') => ({
      id,
      severity,
      dimension: 'pacing',
      description: `issue ${id}`,
    })

    it('renders checkboxes with block and warn pre-checked, info unchecked by default', async () => {
      const { container } = render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[
            makeIssue('a', 'block'),
            makeIssue('b', 'warn'),
            makeIssue('c', 'info'),
          ]}
          onResolve={() => {}}
        />,
      )
      await waitForReviseGateHydrated()
      const boxes = screen.getAllByRole('checkbox')
      expect(boxes).toHaveLength(3)
      expect(container.querySelectorAll('.c-selectable-item.c-selectable-item--issue')).toHaveLength(3)
      expect(boxes.every((box) => box.classList.contains('c-selectable-checkbox'))).toBe(true)
      expect(boxes[0]).toBeChecked()
      expect(boxes[1]).toBeChecked()
      expect(boxes[2]).not.toBeChecked()
      expect(screen.getByRole('button', { name: '运行 Revise' })).not.toBeDisabled()
    })

    it('defaults to ALL checked for info-only audits (D2)', async () => {
      render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[makeIssue('a', 'info'), makeIssue('b', 'info')]}
          onResolve={() => {}}
        />,
      )
      await waitForReviseGateHydrated()
      const boxes = screen.getAllByRole('checkbox')
      expect(boxes[0]).toBeChecked()
      expect(boxes[1]).toBeChecked()
      expect(screen.getByRole('button', { name: '运行 Revise' })).not.toBeDisabled()
    })

    it('forwards the picked subset on 运行 Revise and disables when none selected', async () => {
      const onResolve = vi.fn()
      render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[makeIssue('a', 'block'), makeIssue('b', 'info')]}
          onResolve={onResolve}
        />,
      )
      await waitForReviseGateHydrated()
      const boxes = screen.getAllByRole('checkbox')
      fireEvent.click(boxes[0]!)
      fireEvent.click(boxes[1]!)
      fireEvent.click(screen.getByRole('button', { name: '运行 Revise' }))
      expect(onResolve).toHaveBeenCalledWith('run', ['b'])

      fireEvent.click(boxes[1]!)
      expect(screen.getByRole('button', { name: '运行 Revise' })).toBeDisabled()
    })

    it('falls back to read-only .rev-issues when reviseIssues is empty', () => {
      const { container } = render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[]}
          onResolve={() => {}}
        />,
      )
      expect(container.querySelector('.rev-issues')).toBeInTheDocument()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
      expect(screen.getByText('节奏过快')).toBeInTheDocument()
    })

    it('falls back to read-only .rev-issues when reviseIssues is omitted', () => {
      const { container } = render(
        <ReviseGate runId="run-test" auditReport={SAMPLE_REPORT as any} onResolve={() => {}} />,
      )
      expect(container.querySelector('.rev-issues')).toBeInTheDocument()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    })
  })

  describe('user-added issues (SP1)', () => {
    it('renders the ✎ 改本章 tag for userAdded issues and default-checks them', () => {
      render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[
            {
              id: 'ui-1',
              severity: 'warn',
              dimension: '改本章',
              description: '补写林烬从木剑到黑钥匙的过渡',
              userAdded: true,
            },
          ]}
          onResolve={() => {}}
        />,
      )
      expect(screen.getByText(/✎ 改本章/)).toBeInTheDocument()
      expect(screen.getByText('补写林烬从木剑到黑钥匙的过渡')).toBeInTheDocument()
      expect(screen.getAllByRole('checkbox')[0]).toBeChecked()
    })

    it('renders the ✎ 连续性 tag for delegated continuity_patch issues and default-checks them', () => {
      render(
        <ReviseGate
          runId="run-test"
          auditReport={SAMPLE_REPORT as any}
          reviseIssues={[
            {
              id: 'ca-revise:ca-1:ci-1',
              severity: 'warn',
              dimension: '连续性',
              description: '角色状态前后不一致',
              userAdded: true,
              repairLevel: 'continuity_patch',
            },
          ]}
          onResolve={() => {}}
        />,
      )
      expect(screen.getByText(/✎ 连续性/)).toBeInTheDocument()
      expect(screen.getByText('角色状态前后不一致')).toBeInTheDocument()
      expect(screen.getAllByRole('checkbox')[0]).toBeChecked()
    })
  })

  it('offers 回到最优稿 (with the best score) and resolves "revert-best" when clicked', async () => {
    const onResolve = vi.fn()
    const withBest = {
      ...SAMPLE_REPORT,
      prev: { overallScore: 70, blockCount: 2 },
      best: { overallScore: 90, blockCount: 0 },
    }
    render(<ReviseGate runId="run-test" auditReport={withBest as any} onResolve={onResolve} />)
    await waitForReviseGateHydrated()
    const btn = screen.getByText(/回到最优稿/)
    expect(btn).toHaveTextContent('90分')
    fireEvent.click(btn)
    expect(onResolve).toHaveBeenCalledWith('revert-best')
  })
})
